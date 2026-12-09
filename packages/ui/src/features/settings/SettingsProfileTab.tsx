import { INPUT_LIMITS } from "@crewbot/contracts/input-limits";
import {
  type CentralAuthUser,
  type ClientAgentSummary,
  type HostAnalytics,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  type PasswordCodeChallenge,
  type SetPasswordInput,
} from "@crewbot/contracts/ipc";
import { isLocalAccount } from "@crewbot/contracts/personal-local-mode";
import { type ProfileStats, profileStats } from "@crewbot/team-client/profile-stats";
import {
  Button,
  Camera,
  Check,
  ConfirmDialog,
  ErrorReference,
  Input,
  Lock,
  Monitor,
  Smartphone,
  Tabs,
  Text,
  UserAvatar,
} from "@crewbot/ui";
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  createUniqueId,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js";
import { useText } from "../../text";
import { OtpInput } from "../account/OtpInput";
import { ProfileActivity, type ProfileActivityPhase } from "./ProfileActivity";
import type { AccountSession, SettingsProfileStore } from "./stores/profile-store";

/** The host's report of the past year, and the agents it names. */
export interface ProfileActivityState {
  phase: ProfileActivityPhase;
  report: HostAnalytics | null;
  agents: readonly ClientAgentSummary[];
  errorReference: string | null;
  onRetry: () => void;
  /** Draws the image that the Share dialog shows. The Share button is hidden without it. */
  onCreateShareImage?: ((stats: ProfileStats) => Promise<Blob>) | undefined;
}

export interface SettingsProfileTabProps {
  store: SettingsProfileStore;
  account: CentralAuthUser;
  canListSessions: boolean;
  canRevokeSession: boolean;
  /** Signs this computer out of the account. The button is hidden without it. */
  onSignOut?: (() => Promise<void>) | undefined;
  /** Requests an 8-character email code for password setup or change without signing out. */
  onRequestPasswordCode?: (() => Promise<PasswordCodeChallenge>) | undefined;
  /** Sets or changes the account's password after identity verification. */
  onSetPassword?: ((input: SetPasswordInput) => Promise<void>) | undefined;
  /** Opens the password verification drawer initially (for isolated Storybook states). */
  defaultPasswordExpanded?: boolean | undefined;
  /** The activity of this computer. Nothing shows without it. */
  activity?: ProfileActivityState | undefined;
}

type PasswordVerifyMethod = "current" | "code";

interface PasswordFormState {
  expanded: boolean;
  method: PasswordVerifyMethod;
  currentPassword: string;
  code: string;
  challenge: PasswordCodeChallenge | null;
  sendingCode: boolean;
  newPassword: string;
  confirmPassword: string;
  saving: boolean;
  error: string | null;
  savedNotice: boolean;
}

const SIGNED_IN_DATE_FORMAT: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

const PASSWORD_SAVED_NOTICE_MS = 3_000;
const RESEND_FALLBACK_MS = 60_000;

function maskEmail(email: string): string {
  const [localPart, domain] = email.split("@");
  if (!localPart || !domain) return email;
  return `${localPart.slice(0, 1)}•••@${domain}`;
}

function cleanVerificationCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^0-9A-Z]/gu, "")
    .slice(0, 8);
}

export function SettingsProfileTab(props: SettingsProfileTabProps) {
  const { t, format, errorMessage } = useText();
  const displayNameId = createUniqueId();
  const currentPasswordId = createUniqueId();
  const newPasswordId = createUniqueId();
  const confirmPasswordId = createUniqueId();

  const [signingOut, setSigningOut] = createSignal(false);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = createSignal(false);
  const [signOutError, setSignOutError] = createSignal<string | null>(null);
  const [photoBusy, setPhotoBusy] = createSignal(false);
  const [photoError, setPhotoError] = createSignal<string | null>(null);
  let photoInput: HTMLInputElement | undefined;
  let passwordBlockElement: HTMLDivElement | undefined;
  /** The session that the Disconnect confirmation is open for. */
  const [disconnectTarget, setDisconnectTarget] = createSignal<string | null>(null);
  const [now, setNow] = createSignal(Date.now());

  const hasPassword = () => props.account.hasPassword === true;
  const local = () => isLocalAccount(props.account);

  const [passwordForm, setPasswordForm] = createStore<PasswordFormState>({
    expanded: Boolean(untrack(() => props.defaultPasswordExpanded)),
    method: untrack(hasPassword) ? "current" : "code",
    currentPassword: "",
    code: "",
    challenge: null,
    sendingCode: false,
    newPassword: "",
    confirmPassword: "",
    saving: false,
    error: null,
    savedNotice: false,
  });

  let passwordSavedTimer: ReturnType<typeof setTimeout> | undefined;
  let countdownTimer: ReturnType<typeof setInterval> | undefined;

  function clearPasswordSavedTimer(): void {
    if (passwordSavedTimer === undefined) return;
    clearTimeout(passwordSavedTimer);
    passwordSavedTimer = undefined;
  }

  function clearCountdownTimer(): void {
    if (countdownTimer === undefined) return;
    clearInterval(countdownTimer);
    countdownTimer = undefined;
  }

  onCleanup(() => {
    clearPasswordSavedTimer();
    clearCountdownTimer();
  });

  // Sync verification mode when `account.hasPassword` changes (for example after initial password setup).
  createEffect(
    () => hasPassword(),
    (accountHasPassword) => {
      if (!accountHasPassword) {
        setPasswordForm((state) => {
          state.method = "code";
        });
      }
    },
  );

  // Tick every second only while a resend cooldown is active.
  createEffect(
    () => passwordForm.challenge?.resendAt ?? 0,
    (resendAt) => {
      clearCountdownTimer();
      if (resendAt <= Date.now()) return;
      setNow(Date.now());
      countdownTimer = setInterval(() => {
        const current = Date.now();
        setNow(current);
        if (current >= resendAt) clearCountdownTimer();
      }, 1_000);
    },
  );

  // Keep the full verification form and its action buttons visible when expanded inside the settings pane.
  createEffect(
    () => passwordForm.expanded,
    (expanded) => {
      if (!expanded) return;
      requestAnimationFrame(() => {
        passwordBlockElement?.scrollIntoView?.({ block: "nearest" });
      });
    },
  );

  const effectiveVerifyMethod = (): PasswordVerifyMethod => (hasPassword() ? passwordForm.method : "code");
  const resendSeconds = () => {
    const resendAt = passwordForm.challenge?.resendAt ?? 0;
    return Math.max(0, Math.ceil((resendAt - now()) / 1_000));
  };

  const passwordTooShort = () =>
    passwordForm.newPassword.length > 0 && passwordForm.newPassword.length < PASSWORD_MIN_LENGTH;
  const passwordSameAsCurrent = () =>
    effectiveVerifyMethod() === "current" &&
    passwordForm.currentPassword.length > 0 &&
    passwordForm.newPassword.length > 0 &&
    passwordForm.newPassword === passwordForm.currentPassword;
  const passwordMismatch = () =>
    passwordForm.confirmPassword.length > 0 && passwordForm.newPassword !== passwordForm.confirmPassword;

  const passwordValidationAlert = () => {
    if (passwordTooShort()) return t("account.login.beta.passwordTooShort");
    if (passwordSameAsCurrent()) return t("settings.profile.password.sameAsCurrent");
    if (passwordMismatch()) return t("account.login.beta.passwordsDiffer");
    return null;
  };

  const canSubmitPassword = () => {
    if (passwordForm.saving) return false;
    if (
      passwordForm.newPassword.length < PASSWORD_MIN_LENGTH ||
      passwordForm.newPassword.length > PASSWORD_MAX_LENGTH ||
      passwordForm.newPassword !== passwordForm.confirmPassword
    ) {
      return false;
    }
    if (effectiveVerifyMethod() === "current") {
      return passwordForm.currentPassword.length > 0 && passwordForm.newPassword !== passwordForm.currentPassword;
    }
    return Boolean(passwordForm.challenge?.challengeId) && cleanVerificationCode(passwordForm.code).length === 8;
  };

  function openPasswordForm(): void {
    clearPasswordSavedTimer();
    setPasswordForm((state) => {
      state.expanded = true;
      state.method = hasPassword() ? "current" : "code";
      state.error = null;
      state.savedNotice = false;
    });
  }

  function closePasswordForm(): void {
    setPasswordForm((state) => {
      state.expanded = false;
      state.currentPassword = "";
      state.code = "";
      state.newPassword = "";
      state.confirmPassword = "";
      state.error = null;
    });
  }

  function switchVerifyMethod(next: PasswordVerifyMethod): void {
    if (!hasPassword() && next === "current") return;
    setPasswordForm((state) => {
      state.method = next;
      state.error = null;
    });
  }

  async function requestVerificationCode(): Promise<void> {
    const requestCode = props.onRequestPasswordCode;
    if (!requestCode || passwordForm.sendingCode || resendSeconds() > 0) return;
    setPasswordForm((state) => {
      state.sendingCode = true;
      state.error = null;
    });
    try {
      const challenge = await requestCode();
      const resendAt = challenge.resendAt > Date.now() ? challenge.resendAt : Date.now() + RESEND_FALLBACK_MS;
      setNow(Date.now());
      setPasswordForm((state) => {
        state.challenge = { ...challenge, resendAt };
        state.code = "";
      });
    } catch (cause) {
      setPasswordForm((state) => {
        state.error = errorMessage(cause, t("settings.profile.password.codeSendFailed"));
      });
    } finally {
      setPasswordForm((state) => {
        state.sendingCode = false;
      });
    }
  }

  async function savePassword(onSetPassword: (input: SetPasswordInput) => Promise<void>): Promise<void> {
    if (!canSubmitPassword()) return;
    setPasswordForm((state) => {
      state.saving = true;
      state.error = null;
    });
    try {
      const payload: SetPasswordInput =
        effectiveVerifyMethod() === "current"
          ? { currentPassword: passwordForm.currentPassword, newPassword: passwordForm.newPassword }
          : {
              challengeId: passwordForm.challenge?.challengeId ?? "",
              code: cleanVerificationCode(passwordForm.code),
              newPassword: passwordForm.newPassword,
            };
      await onSetPassword(payload);
      clearPasswordSavedTimer();
      setPasswordForm((state) => {
        state.expanded = false;
        state.currentPassword = "";
        state.code = "";
        state.challenge = null;
        state.newPassword = "";
        state.confirmPassword = "";
        state.error = null;
        state.savedNotice = true;
      });
      passwordSavedTimer = setTimeout(() => {
        passwordSavedTimer = undefined;
        setPasswordForm((state) => {
          state.savedNotice = false;
        });
      }, PASSWORD_SAVED_NOTICE_MS);
    } catch (cause) {
      setPasswordForm((state) => {
        state.error = errorMessage(cause, t("settings.profile.password.failed"));
      });
    } finally {
      setPasswordForm((state) => {
        state.saving = false;
      });
    }
  }

  const displayName = () => {
    const trimmed = props.account.name?.trim();
    if (trimmed) return trimmed;
    if (local()) return t("settings.profile.localMode.title");
    return props.account.email.split("@")[0] || props.account.email;
  };

  const avatarBusy = () => photoBusy() || props.store.state.avatar.busy;

  const stats = createMemo(() => {
    const activity = props.activity;
    return activity?.report ? profileStats(activity.report, activity.agents) : null;
  });

  const sessionSignedInTime = (timestamp: number) => format.date(timestamp, SIGNED_IN_DATE_FORMAT);

  function sessionActiveLabel(timestamp: number): string {
    const elapsedMs = Math.max(0, Date.now() - timestamp);
    const minutes = Math.floor(elapsedMs / 60_000);
    if (minutes < 2) return t("settings.profile.sessions.activeJustNow");
    if (minutes < 60) return t("settings.profile.sessions.activeMinutesAgo", { minutes: format.number(minutes) });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return t("settings.profile.sessions.activeHoursAgo", { hours: format.number(hours) });
    const days = Math.floor(hours / 24);
    return t("settings.profile.sessions.activeDaysAgo", { days: format.number(days) });
  }

  function DeviceIcon(itemProps: { session: AccountSession }) {
    return (
      <span class="profile-row-icon" aria-hidden="true">
        <Show when={itemProps.session.kind === "mobile"} fallback={<Monitor />}>
          <Smartphone />
        </Show>
      </span>
    );
  }

  async function pickPhoto(file: File | undefined) {
    if (!file || avatarBusy()) return;
    setPhotoBusy(true);
    setPhotoError(null);
    props.store.clearAvatarError();
    let image: Awaited<ReturnType<typeof props.store.processAvatarFile>> | undefined;
    try {
      image = await props.store.processAvatarFile(file);
    } catch (cause) {
      setPhotoError(errorMessage(cause, t("settings.profile.photo.processFailed")));
      return;
    } finally {
      setPhotoBusy(false);
      if (photoInput) photoInput.value = "";
    }
    await props.store.updateAvatar(image);
  }

  async function confirmSignOut(onSignOut: () => Promise<void>) {
    if (signingOut()) return;
    setSigningOut(true);
    setSignOutError(null);
    try {
      await onSignOut();
      setSignOutConfirmOpen(false);
    } catch (cause) {
      setSignOutError(errorMessage(cause, t("account.menu.signOutFailed")));
      setSignOutConfirmOpen(false);
    } finally {
      setSigningOut(false);
    }
  }

  const showSessionsBlock = () =>
    !local() &&
    props.canListSessions &&
    (props.store.state.sessions.items.length > 0 ||
      props.store.state.sessions.loading ||
      Boolean(props.store.state.sessions.error));

  function CodeVerificationField() {
    return (
      <div class="profile-field">
        <span class="profile-field-label">
          {passwordForm.challenge
            ? t("settings.profile.password.codeSentTo", { email: maskEmail(props.account.email) })
            : t("settings.profile.password.codePrompt", { email: maskEmail(props.account.email) })}
        </span>
        <div class="profile-code-row">
          <div class="profile-otp-wrap">
            <OtpInput
              alphanumeric
              value={passwordForm.code}
              label={t("account.otp.label")}
              status={passwordForm.error ? "error" : "idle"}
              disabled={passwordForm.saving}
              onChange={(value) => {
                setPasswordForm((state) => {
                  state.code = value;
                  state.error = null;
                });
              }}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="profile-secondary-btn"
            disabled={passwordForm.sendingCode || resendSeconds() > 0 || !props.onRequestPasswordCode}
            loading={passwordForm.sendingCode}
            onClick={() => void requestVerificationCode()}
          >
            {resendSeconds() > 0
              ? t("settings.profile.password.resendIn", { seconds: format.number(resendSeconds()) })
              : passwordForm.challenge
                ? t("settings.profile.password.resendCode")
                : t("settings.profile.password.sendCode")}
          </Button>
        </div>
        <Show when={passwordForm.challenge?.developmentCode}>
          {(devCode) => <p class="profile-password-hint">{t("account.login.developmentCode", { code: devCode() })}</p>}
        </Show>
      </div>
    );
  }

  return (
    <div class="profile-center">
      <Show when={props.activity && props.activity.phase !== "unsupported" ? props.activity : null}>
        {(activity) => (
          <div class="profile-activity-block">
            <ProfileActivity
              phase={activity().phase}
              stats={stats()}
              errorReference={activity().errorReference}
              onRetry={activity().onRetry}
            />
          </div>
        )}
      </Show>

      <h2 class="profile-heading">{t("settings.profile.account.title")}</h2>

      {/* 1. Profile Hero Card */}
      <section class="profile-hero-card" data-settings-row="settings.profile.photo.title">
        <Input
          ref={(element) => {
            photoInput = element;
          }}
          class="sr-only"
          type="file"
          aria-label={t("settings.profile.photo.upload")}
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => void pickPhoto(event.currentTarget.files?.[0])}
        />

        <Button
          type="button"
          variant="ghost"
          class="profile-hero-avatar-btn"
          aria-label={props.account.avatarUrl ? t("settings.profile.photo.edit") : t("settings.profile.photo.add")}
          disabled={avatarBusy()}
          onClick={() => photoInput?.click()}
        >
          <UserAvatar
            user={props.account}
            class={local() ? "profile-hero-avatar profile-hero-avatar-local" : "profile-hero-avatar"}
            decorative
          />
          <span class="profile-hero-camera-badge" aria-hidden="true">
            <Camera />
          </span>
        </Button>

        <div class="profile-hero-meta">
          <div class="profile-hero-title-row">
            <span class="profile-hero-name">{displayName()}</span>
            <Show
              when={!local()}
              fallback={
                <span class="profile-status-pill profile-status-pill-local">
                  {t("settings.profile.badge.localAccount")}
                </span>
              }
            >
              <span class="profile-status-pill profile-status-pill-verified">
                <Check class="profile-status-pill-icon" aria-hidden="true" />
                {t("settings.profile.badge.verifiedEmail")}
              </span>
            </Show>
          </div>
          <span class="profile-hero-sub">
            {local() ? t("settings.profile.localMode.heroSubtitle") : props.account.email}
          </span>
          <Show when={photoError() ?? props.store.state.avatar.error}>
            {(message) => (
              <p role="alert" class="profile-inline-error">
                {message()}
              </p>
            )}
          </Show>
        </div>

        <div class="profile-hero-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="profile-secondary-btn"
            disabled={avatarBusy()}
            onClick={() => photoInput?.click()}
          >
            {t("settings.profile.photo.change")}
          </Button>
          <Show when={Boolean(props.account.avatarUrl)}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="profile-ghost-btn"
              disabled={avatarBusy()}
              onClick={() => void props.store.updateAvatar(null)}
            >
              {t("common.remove")}
            </Button>
          </Show>
        </div>
      </section>

      {/* 2. Basic Info (Display Name) */}
      <h3 class="profile-section-heading">{t("settings.profile.basic.title")}</h3>
      <div class="profile-group-card">
        <div class="profile-row" data-settings-row="settings.profile.name.title">
          <div class="profile-row-copy">
            <label for={displayNameId} class="profile-row-title">
              {t("settings.profile.name.title")}
            </label>
            <span class="profile-row-desc">
              {t("settings.profile.name.rule", {
                min: INPUT_LIMITS.profileNameMin,
                max: INPUT_LIMITS.profileName,
              })}
            </span>
            <Show when={props.store.visibleNameError()}>
              {(message) => (
                <p role="alert" class="profile-inline-error">
                  {message()}
                </p>
              )}
            </Show>
          </div>

          <div class="profile-name-controls">
            <Show when={props.store.state.profile.savedNotice}>
              <span role="status" class="profile-saved-status">
                <Check class="profile-saved-icon" aria-hidden="true" />
                {t("settings.profile.name.saved")}
              </span>
            </Show>
            <Input
              id={displayNameId}
              ref={(element) => props.store.registerNameInput(element)}
              class="profile-name-input"
              value={props.store.state.profile.name}
              maxlength={INPUT_LIMITS.profileName}
              autocomplete="name"
              aria-invalid={props.store.visibleNameError() ? "true" : undefined}
              disabled={props.store.state.profile.busy}
              onValueChange={props.store.updateName}
              onBlur={props.store.markTouchedIfDirty}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.isComposing) {
                  event.preventDefault();
                  void props.store.saveName();
                }
              }}
            />
            <Button
              type="button"
              size="sm"
              class="profile-primary-btn"
              disabled={!props.store.canSaveName()}
              loading={props.store.state.profile.busy}
              onClick={() => void props.store.saveName()}
            >
              {t("common.save")}
            </Button>
          </div>
        </div>
      </div>

      {/* 3. Account & Security */}
      <h3 class="profile-section-heading">{t("settings.profile.security.title")}</h3>
      <Show
        when={!local()}
        fallback={
          <div class="profile-group-card">
            <div class="profile-row" data-settings-row="settings.profile.localMode.title">
              <span class="profile-row-icon" aria-hidden="true">
                <Lock />
              </span>
              <div class="profile-row-copy">
                <span class="profile-row-title">{t("settings.profile.localMode.cardTitle")}</span>
                <span class="profile-row-desc">{t("settings.profile.localMode.description")}</span>
              </div>
            </div>
          </div>
        }
      >
        <div class="profile-group-card">
          <div class="profile-row" data-settings-row="settings.profile.email.title">
            <div class="profile-row-copy">
              <span class="profile-row-title">{t("settings.profile.email.title")}</span>
              <span class="profile-row-desc">{t("settings.profile.email.description")}</span>
            </div>
            <span class="profile-readonly-email">{props.account.email}</span>
          </div>

          <Show when={props.onSetPassword}>
            {(onSetPassword) => (
              <div
                ref={(element) => {
                  passwordBlockElement = element;
                }}
                class="profile-password-block"
                data-settings-row="settings.profile.password.title"
              >
                <div class="profile-row">
                  <div class="profile-row-copy">
                    <span class="profile-row-title">
                      {hasPassword() ? t("settings.profile.password.title") : t("settings.profile.password.setTitle")}
                    </span>
                    <Show
                      when={passwordForm.savedNotice}
                      fallback={
                        <span class="profile-row-desc">
                          {hasPassword()
                            ? t("settings.profile.password.verifyHint")
                            : t("settings.profile.password.unsetHint")}
                        </span>
                      }
                    >
                      <span role="status" class="profile-saved-status">
                        <Check class="profile-saved-icon" aria-hidden="true" />
                        {t("settings.profile.password.saved")}
                      </span>
                    </Show>
                  </div>

                  <Show
                    when={passwordForm.expanded}
                    fallback={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        class="profile-secondary-btn"
                        onClick={openPasswordForm}
                      >
                        {hasPassword()
                          ? t("settings.profile.password.changeAction")
                          : t("settings.profile.password.setAction")}
                      </Button>
                    }
                  >
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="profile-ghost-btn"
                      onClick={closePasswordForm}
                    >
                      {t("settings.profile.password.collapse")}
                    </Button>
                  </Show>
                </div>

                <Show when={passwordForm.expanded}>
                  <div class="profile-password-expand">
                    <Show when={hasPassword()} fallback={<CodeVerificationField />}>
                      <Tabs.Root
                        value={effectiveVerifyMethod()}
                        onChange={(value) => switchVerifyMethod(value === "code" ? "code" : "current")}
                        class="profile-verify-tabs"
                      >
                        <Tabs.List class="profile-verify-seg">
                          <Tabs.Trigger value="current" class="profile-verify-seg-item">
                            {t("settings.profile.password.verifyByCurrent")}
                          </Tabs.Trigger>
                          <Tabs.Trigger value="code" class="profile-verify-seg-item">
                            {t("settings.profile.password.verifyByCode")}
                          </Tabs.Trigger>
                        </Tabs.List>

                        <Tabs.Content value="current" class="profile-verify-panel">
                          <div class="profile-field">
                            <label for={currentPasswordId} class="profile-field-label">
                              {t("settings.profile.password.current")}
                            </label>
                            <Input
                              id={currentPasswordId}
                              type="password"
                              autocomplete="current-password"
                              class="profile-field-input"
                              placeholder={t("settings.profile.password.currentPlaceholder")}
                              maxlength={PASSWORD_MAX_LENGTH}
                              value={passwordForm.currentPassword}
                              aria-invalid={passwordForm.error ? "true" : undefined}
                              disabled={passwordForm.saving}
                              onValueChange={(value) => {
                                setPasswordForm((state) => {
                                  state.currentPassword = value;
                                  state.error = null;
                                });
                              }}
                            />
                          </div>
                        </Tabs.Content>

                        <Tabs.Content value="code" class="profile-verify-panel">
                          <CodeVerificationField />
                        </Tabs.Content>
                      </Tabs.Root>
                    </Show>

                    <Show when={passwordForm.error}>
                      {(err) => (
                        <p role="alert" class="profile-inline-error">
                          {err()}
                        </p>
                      )}
                    </Show>

                    <div class="profile-password-grid">
                      <div class="profile-field">
                        <label for={newPasswordId} class="profile-field-label">
                          {t("settings.profile.password.new")}
                        </label>
                        <Input
                          id={newPasswordId}
                          type="password"
                          autocomplete="new-password"
                          class="profile-field-input"
                          placeholder={t("account.login.beta.passwordRule")}
                          maxlength={PASSWORD_MAX_LENGTH}
                          value={passwordForm.newPassword}
                          aria-invalid={passwordTooShort() || passwordSameAsCurrent() ? "true" : undefined}
                          disabled={passwordForm.saving}
                          onValueChange={(value) => {
                            setPasswordForm((state) => {
                              state.newPassword = value;
                              state.error = null;
                            });
                          }}
                        />
                      </div>

                      <div class="profile-field">
                        <label for={confirmPasswordId} class="profile-field-label">
                          {t("settings.profile.password.again")}
                        </label>
                        <Input
                          id={confirmPasswordId}
                          type="password"
                          autocomplete="new-password"
                          class="profile-field-input"
                          placeholder={t("settings.profile.password.againPlaceholder")}
                          maxlength={PASSWORD_MAX_LENGTH}
                          value={passwordForm.confirmPassword}
                          aria-invalid={passwordMismatch() ? "true" : undefined}
                          disabled={passwordForm.saving}
                          onValueChange={(value) => {
                            setPasswordForm((state) => {
                              state.confirmPassword = value;
                              state.error = null;
                            });
                          }}
                        />
                      </div>
                    </div>

                    <Show when={passwordValidationAlert()}>
                      {(validationMessage) => (
                        <p role="alert" class="profile-inline-error">
                          {validationMessage()}
                        </p>
                      )}
                    </Show>

                    <p class="profile-password-hint">
                      <span>{t("settings.profile.password.ruleHint")}</span>
                      <br />
                      <span>{t("settings.profile.password.otherDevicesHint")}</span>
                    </p>

                    <div class="profile-password-actions">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="profile-ghost-btn"
                        disabled={passwordForm.saving}
                        onClick={closePasswordForm}
                      >
                        {t("common.cancel")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        class="profile-primary-btn"
                        disabled={!canSubmitPassword()}
                        loading={passwordForm.saving}
                        onClick={() => void savePassword(onSetPassword())}
                      >
                        {t("settings.profile.password.save")}
                      </Button>
                    </div>
                  </div>
                </Show>
              </div>
            )}
          </Show>
        </div>
      </Show>

      {/* 4. Signed-in Devices & Sign Out */}
      <Show when={showSessionsBlock()}>
        <div data-settings-row="settings.profile.sessions.title">
          <h3 class="profile-section-heading">{t("settings.profile.sessions.title")}</h3>

          <Show when={props.store.state.sessions.error}>
            {(error) => (
              <div class="profile-sessions-error-bar">
                <Text role="alert" class="profile-inline-error">
                  {error().message}
                  <ErrorReference reference={error().reference} />
                </Text>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="profile-secondary-btn"
                  disabled={props.store.state.sessions.loading}
                  onClick={() => void props.store.refreshSessions()}
                >
                  {t("settings.profile.sessions.refresh")}
                </Button>
              </div>
            )}
          </Show>

          <Show
            when={props.store.state.sessions.items.length > 0}
            fallback={
              <Show when={props.store.state.sessions.loading}>
                <div class="profile-group-card">
                  <div class="profile-row">
                    <span class="profile-row-desc" role="status">
                      {t("settings.profile.sessions.loading")}
                    </span>
                  </div>
                </div>
              </Show>
            }
          >
            <div class="profile-group-card">
              <For each={props.store.state.sessions.items}>
                {(session) => (
                  <div class="profile-device-row">
                    <DeviceIcon session={session} />
                    <div class="profile-device-copy">
                      <div class="profile-device-title-row">
                        <span class="profile-device-name">{session.name}</span>
                        <Show when={session.current}>
                          <span class="profile-current-device-pill">{t("settings.profile.sessions.currentBadge")}</span>
                        </Show>
                      </div>
                      <span class="profile-device-meta">
                        {t("settings.profile.sessions.meta", {
                          signedIn: sessionSignedInTime(session.connectedAt),
                          active: sessionActiveLabel(session.lastActiveAt),
                        })}
                      </span>
                    </div>
                    <Show when={!session.current && props.canRevokeSession}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="profile-ghost-btn"
                        aria-label={t("settings.profile.sessions.disconnectLabel", {
                          name: session.name,
                          signedIn: sessionSignedInTime(session.connectedAt),
                        })}
                        disabled={Boolean(props.store.state.sessions.revokingId)}
                        onClick={() => setDisconnectTarget(session.sessionId)}
                      >
                        {props.store.state.sessions.revokingId === session.sessionId
                          ? t("settings.disconnect.pending")
                          : t("settings.profile.sessions.signOutDevice")}
                      </Button>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <ConfirmDialog
            open={disconnectTarget() !== null}
            onCancel={() => setDisconnectTarget(null)}
            onConfirm={async () => {
              const sessionId = disconnectTarget();
              if (sessionId === null) return;
              await props.store.revokeSession(sessionId);
              setDisconnectTarget(null);
            }}
            title={t("settings.profile.sessions.disconnectConfirm.title")}
            description={t("settings.profile.sessions.disconnectConfirm.description")}
            confirmLabel={t("settings.profile.sessions.signOutDevice")}
            pendingLabel={t("settings.disconnect.pending")}
          />
        </div>
      </Show>

      <Show when={!local() && props.onSignOut}>
        {(onSignOut) => (
          <>
            <div class="profile-signout-row">
              <span class="profile-signout-hint">{t("settings.profile.signOut.hint")}</span>
              <Button
                type="button"
                variant="destructive-ghost"
                size="sm"
                class="profile-signout-btn"
                disabled={signingOut()}
                onClick={() => setSignOutConfirmOpen(true)}
              >
                {signingOut() ? t("account.menu.signingOut") : t("settings.profile.signOut")}
              </Button>
            </div>
            <Show when={signOutError()}>
              {(message) => (
                <p role="alert" class="profile-inline-error">
                  {message()}
                </p>
              )}
            </Show>
            <ConfirmDialog
              open={signOutConfirmOpen()}
              tone="destructive"
              onCancel={() => setSignOutConfirmOpen(false)}
              onConfirm={() => confirmSignOut(onSignOut())}
              title={t("settings.profile.signOut.confirmTitle")}
              description={t("settings.profile.signOut.confirmDescription")}
              confirmLabel={t("settings.profile.signOut")}
              pendingLabel={t("account.menu.signingOut")}
            />
          </>
        )}
      </Show>
    </div>
  );
}
