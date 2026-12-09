import { INPUT_LIMITS } from "@crewbot/contracts/input-limits";
import type { AppVariant, CentralAuthIssue, CentralAuthState } from "@crewbot/contracts/ipc";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@crewbot/contracts/ipc";
import { normalizeEmailAddress, normalizeOneTimeCode } from "@crewbot/contracts/validation";
import { TRANSLATED_LOCALES, type TranslatedLocale } from "@crewbot/i18n";
import { appLanguageOption } from "@crewbot/i18n/languages";
import {
  ArrowLeft,
  Button,
  Check,
  ChevronDown,
  CircleAlert,
  CloudOff,
  DropdownMenu,
  ErrorReference,
  Eye,
  EyeOff,
  Globe2,
  Input,
  Lock,
  RefreshCw,
  SlidingTabs,
} from "@crewbot/ui";
import { errorReference, type UserErrorDetails } from "@crewbot/user-errors";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import { useText } from "../../text";
import { StickAppLogo } from "../agents/stick/StickAppLogo";
import { OtpInput, type OtpInputStatus } from "./OtpInput";

interface AccountLoginProps {
  variant: AppVariant;
  state: CentralAuthState;
  onRetry: () => Promise<void>;
  onRequestEmailCode: (email: string) => Promise<void>;
  onVerifyEmailCode: (challengeId: string, code: string) => Promise<void>;
  onReset: () => Promise<void>;
  /** Opens the company sign-in page again: in the browser on desktop, in this tab on the web. */
  onOpenCompanySignIn?: () => Promise<void>;
  /** A choice under the send button, such as the analytics box of the web app. */
  consent?: JSX.Element;
  /** Fine print under the lock line, such as the Terms of Service notice of the web app. */
  notice?: JSX.Element;
  /** The language the screen is in. The top-right language dropdown displays and changes it. */
  language?: TranslatedLocale;
  /** Switches the active app language inline without leaving the sign-in screen. */
  onSelectLanguage?: ((language: TranslatedLocale) => void) | undefined;
  /** Fallback handler when a host still provides a modal/step language callback. */
  onChangeLanguage?: (() => void) | undefined;
  /** Kept for caller compatibility; rendered title always comes from localized welcome copy. */
  productName?: string | undefined;
  /**
   * A self-hosted school account service: a new address registers with an invite code, and an
   * account can sign in with a password or reset a forgotten one. Without it the screen is the
   * email-code sign-in alone.
   */
  beta?: AccountLoginBeta | undefined;
}

export interface AccountLoginBeta {
  onRequestCode: (email: string, inviteCode: string | undefined, purpose: "auth" | "reset_password") => Promise<void>;
  onSignInWithPassword: (email: string, password: string) => Promise<void>;
  onResetPassword: (input: { email: string; challengeId: string; code: string; newPassword: string }) => Promise<void>;
}

/** How the email step signs in on a school account service. */
type BetaMode = "code" | "password" | "reset";

/** The issues of a school account service, shown in the app's language rather than the service's English. */
function betaIssueKey(code: string) {
  switch (code) {
    case "invite_code_required":
      return "account.login.beta.inviteRequired";
    case "invalid_invite_code":
    case "invite_code_exhausted":
      return "account.login.beta.inviteInvalid";
    case "invalid_credentials":
      return "account.login.beta.invalidCredentials";
    case "account_locked":
      return "account.login.beta.accountLocked";
    case "invalid_password":
      return "account.login.beta.passwordTooShort";
    case "rate_limited":
      return "account.login.beta.rateLimited";
    default:
      return undefined;
  }
}
const INVITE_ISSUES = new Set(["invite_code_required", "invalid_invite_code", "invite_code_exhausted"]);

type PendingAction = "retry" | "send" | "check" | "verify" | "resend" | "reset" | "company" | "password";
type LoginStep = "email" | "code" | "company";
type LoginTransition = "none" | "forward" | "back";

const FIELD_ISSUES = new Set([
  "invalid_email",
  "invalid_sign_in_code",
  "sign_in_code_expired",
  "too_many_code_attempts",
]);
const NEW_CODE_ISSUES = new Set(["sign_in_code_expired", "too_many_code_attempts"]);
const UNCERTAIN_EMAIL_DELIVERY_ISSUES = new Set([
  "email_delivery_pending",
  "email_delivery_timeout",
  "email_delivery_unknown",
]);

const EMAIL_PLACEHOLDER = "name@example.com";
const EMAIL_MARKER = "\u0000";
const LANGUAGE_MENU_ORDER: readonly TranslatedLocale[] = [
  "zh",
  "en",
  ...TRANSLATED_LOCALES.filter((locale) => locale !== "zh" && locale !== "en"),
];

export function AccountLogin(props: AccountLoginProps) {
  const { t, sourceText } = useText();
  const [email, setEmail] = createSignal("");
  const [code, setCode] = createSignal("");
  const [presentedEmailError, setPresentedEmailError] = createSignal<string | null>(null);
  const [emailErrorActive, setEmailErrorActive] = createSignal(false);
  const [codeError, setCodeError] = createSignal<string | null>(null);
  const [localError, setLocalError] = createSignal<UserErrorDetails | null>(null);
  const [pendingAction, setPendingAction] = createSignal<PendingAction | null>(null);
  const [issueVisible, setIssueVisible] = createSignal(true);
  const [issueBlockedUntil, setIssueBlockedUntil] = createSignal(0);
  const [now, setNow] = createSignal(Date.now());
  const [loginTransition, setLoginTransition] = createSignal<LoginTransition>("none");
  const [betaMode, setBetaMode] = createSignal<BetaMode>("code");
  const [inviteCode, setInviteCode] = createSignal("");
  const [inviteOpen, setInviteOpen] = createSignal(false);
  const [password, setPassword] = createSignal("");
  const [showPassword, setShowPassword] = createSignal(false);
  const [newPassword, setNewPassword] = createSignal("");
  const [showNewPassword, setShowNewPassword] = createSignal(false);
  const [newPasswordAgain, setNewPasswordAgain] = createSignal("");
  const [showNewPasswordAgain, setShowNewPasswordAgain] = createSignal(false);
  let emailInput: HTMLInputElement | undefined;
  let inviteInput: HTMLInputElement | undefined;
  let emailMessageTimer: number | undefined;

  onCleanup(clearEmailErrorTimers);

  const countdownUntil = createMemo(() => {
    const resendAt = props.state.status === "code_sent" ? props.state.resendAvailableAt : 0;
    return Math.max(resendAt, issueBlockedUntil());
  });

  createEffect(
    () => countdownUntil(),
    (until) => {
      setNow(Date.now());
      if (until <= Date.now()) return;
      const clock = window.setInterval(() => {
        setNow(Date.now());
        if (Date.now() >= until) window.clearInterval(clock);
      }, 1_000);
      return () => window.clearInterval(clock);
    },
  );

  const codeSent = () => props.state.status === "code_sent";
  const verified = () => props.state.status === "signed_in";
  const companySignIn = () => (props.state.status === "company_sign_in" ? props.state : undefined);
  const loginStep = (): LoginStep => (companySignIn() ? "company" : codeSent() || verified() ? "code" : "email");
  const challenge = () => (props.state.status === "code_sent" ? props.state : undefined);
  const connecting = () => props.state.status === "loading";
  const keyringChanged = () => props.state.status === "signed_out" && props.state.reason === "keyring_changed";
  const currentIssue = (): CentralAuthIssue | undefined => {
    if (props.state.status === "error") return props.state.issue;
    return props.state.status === "code_sent" || props.state.status === "company_sign_in"
      ? props.state.issue
      : undefined;
  };
  const displayedIssue = () => (issueVisible() ? currentIssue() : undefined);
  const unavailable = () => props.state.status === "error" && props.state.issue.code === "auth_api_unavailable";
  const unavailableIssue = () => (unavailable() && props.state.status === "error" ? props.state.issue : undefined);
  const codeNeedsReplacement = () => {
    const issue = currentIssue();
    return Boolean(issue && NEW_CODE_ISSUES.has(issue.code));
  };
  const resendAvailableIn = () => {
    if (props.state.status !== "code_sent") return 0;
    return secondsUntil(Math.max(props.state.resendAvailableAt, issueBlockedUntil()), now());
  };
  const emailRetryIn = () => {
    const issue = currentIssue();
    return issue?.retryAfterSeconds ? secondsUntil(issueBlockedUntil(), now()) : 0;
  };
  const emailDeliveryUncertain = () => {
    const issue = displayedIssue();
    return Boolean(issue && UNCERTAIN_EMAIL_DELIVERY_ISSUES.has(issue.code));
  };
  const emailSubmitLabel = () => {
    const retryIn = emailRetryIn();
    if (emailDeliveryUncertain()) {
      return retryIn > 0
        ? t("account.login.checkAgainIn", { time: formatTimer(retryIn) })
        : t("account.login.checkDelivery");
    }
    return retryIn > 0 ? t("account.login.tryAgainIn", { time: formatTimer(retryIn) }) : t("account.login.c6.continue");
  };
  const emailBusy = () =>
    pendingAction() === "send" || pendingAction() === "check" || props.state.status === "signing_in";
  const codeBusy = () => pendingAction() === "verify";
  const resendBusy = () => pendingAction() === "resend";
  const issueText = (issue: CentralAuthIssue): string => {
    const key = props.beta ? betaIssueKey(issue.code) : undefined;
    return key ? t(key) : sourceText(issue.message);
  };
  const inviteIssue = () => {
    const issue = displayedIssue();
    return props.beta && issue && INVITE_ISSUES.has(issue.code) ? issue : undefined;
  };
  const passwordReady = () => password().length >= PASSWORD_MIN_LENGTH;
  const newPasswordMismatch = () => newPasswordAgain().length > 0 && newPassword() !== newPasswordAgain();
  const newPasswordReady = () =>
    newPassword().length >= PASSWORD_MIN_LENGTH && newPassword() === newPasswordAgain() && code().length > 0;
  const formIssue = createMemo(() => {
    const issue = displayedIssue();
    return issue && !FIELD_ISSUES.has(issue.code) && !inviteIssue() ? issue : undefined;
  });
  const displayedCodeError = () => {
    const visibleIssue = displayedIssue();
    const issue = currentIssue();
    if (codeError()) return codeError();
    if (visibleIssue?.code === "invalid_sign_in_code") return sourceText(visibleIssue.message);
    return issue && NEW_CODE_ISSUES.has(issue.code) ? sourceText(issue.message) : null;
  };
  const companyDescriptionParts = () => {
    const [before = "", after = ""] = t("account.login.companyDescription", { email: EMAIL_MARKER }).split(
      EMAIL_MARKER,
    );
    return [before, after] as const;
  };
  const codeSentParts = () => {
    const [before = "", after = ""] = t("account.login.codeSent", { email: EMAIL_MARKER }).split(EMAIL_MARKER);
    return [before, after] as const;
  };
  const languageMenuShown = () =>
    Boolean((props.onSelectLanguage || props.onChangeLanguage) && !connecting() && pendingAction() === null);
  const currentLocale = (): TranslatedLocale => props.language ?? "en";
  const otpStatus = (): OtpInputStatus => {
    if (verified()) return "success";
    if (codeBusy()) return "verifying";
    if (displayedCodeError()) return "error";
    return "idle";
  };

  createEffect(
    () => loginStep(),
    (step, previousStep) => {
      if (!previousStep || step === previousStep) return;
      setLoginTransition(step === "email" ? "back" : "forward");
    },
  );

  createEffect(
    () => currentIssue(),
    (issue) => {
      setNow(Date.now());
      setIssueVisible(true);
      setIssueBlockedUntil(issue?.retryAfterSeconds ? Date.now() + issue.retryAfterSeconds * 1_000 : 0);
      if (issue?.code === "invalid_email") showEmailError(sourceText(issue.message));
      if (props.beta && issue && INVITE_ISSUES.has(issue.code)) {
        setBetaMode("code");
        setInviteOpen(true);
        queueMicrotask(() => inviteInput?.focus());
      }
    },
  );

  createEffect(
    () => (props.state.status === "code_sent" ? props.state.challengeId : null),
    (challengeId, previousChallengeId) => {
      if (!challengeId) return;
      setNow(Date.now());
      if (!previousChallengeId || challengeId === previousChallengeId) return;
      setCode("");
      setCodeError(null);
    },
  );

  createEffect(
    () => props.state.status,
    (status, previousStatus) => {
      if (status === previousStatus) return;
      if (status === "signed_out" || (status === "error" && !unavailable())) {
        queueMicrotask(() => emailInput?.focus());
      }
    },
  );

  function validateEmail(value: string): string | null {
    if (!value.trim()) return t("account.login.emailRequired");
    return normalizeEmailAddress(value) ? null : t("account.login.emailInvalid");
  }

  function clearEmailErrorTimers(): void {
    if (emailMessageTimer !== undefined) window.clearTimeout(emailMessageTimer);
    emailMessageTimer = undefined;
  }

  function hideEmailError(): void {
    clearEmailErrorTimers();
    setEmailErrorActive(false);
    setPresentedEmailError(null);
  }

  function showEmailError(message: string): void {
    clearEmailErrorTimers();
    setPresentedEmailError(message);
    setEmailErrorActive(true);
  }

  function showActionError(error: unknown, message: string, keepIssue: boolean): void {
    if (keepIssue && displayedIssue()) return;
    setLocalError({ message, reference: errorReference(error) });
  }

  function handleEmailInput(value: string): void {
    setEmail(value);
    setIssueVisible(false);
    setLocalError(null);
    hideEmailError();
  }

  function handleCodeInput(value: string): void {
    setCode(value);
    setIssueVisible(false);
    setLocalError(null);
    setCodeError(null);
  }

  async function submitEmail(): Promise<void> {
    if (pendingAction() || emailBusy() || emailRetryIn() > 0) return;
    const validationError = validateEmail(email());
    if (validationError) {
      showEmailError(validationError);
      emailInput?.focus();
      return;
    }
    const normalizedEmail = normalizeEmailAddress(email());
    if (!normalizedEmail) return;
    const action: PendingAction = emailDeliveryUncertain() ? "check" : "send";
    setEmail(normalizedEmail);
    setIssueVisible(false);
    setLocalError(null);
    setPendingAction(action);
    try {
      if (props.beta) {
        const purpose = betaMode() === "reset" ? "reset_password" : "auth";
        await props.beta.onRequestCode(normalizedEmail, inviteCode().trim() || undefined, purpose);
      } else {
        await props.onRequestEmailCode(normalizedEmail);
      }
    } catch (error) {
      showActionError(error, t("account.login.sendFailed"), true);
    } finally {
      setPendingAction(null);
    }
  }

  async function submitCode(value = code()): Promise<void> {
    if (props.state.status !== "code_sent" || pendingAction() || codeBusy() || codeNeedsReplacement()) return;
    const normalizedCode = normalizeOneTimeCode(value);
    if (!normalizedCode) {
      setCodeError(t("account.login.codeIncomplete"));
      return;
    }
    setCodeError(null);
    setIssueVisible(false);
    setLocalError(null);
    setPendingAction("verify");
    try {
      await props.onVerifyEmailCode(props.state.challengeId, formatCode(normalizedCode));
    } catch (error) {
      showActionError(error, t("account.login.verifyFailed"), true);
    } finally {
      setPendingAction(null);
    }
  }

  async function resendCode(): Promise<void> {
    if (props.state.status !== "code_sent" || pendingAction() || resendBusy() || resendAvailableIn() > 0) return;
    setIssueVisible(false);
    setLocalError(null);
    setPendingAction("resend");
    try {
      if (props.beta) {
        const purpose = betaMode() === "reset" ? "reset_password" : "auth";
        await props.beta.onRequestCode(props.state.email, inviteCode().trim() || undefined, purpose);
      } else {
        await props.onRequestEmailCode(props.state.email);
      }
    } catch (error) {
      showActionError(error, t("account.login.resendFailed"), true);
    } finally {
      setPendingAction(null);
    }
  }

  async function retryConnection(): Promise<void> {
    if (pendingAction()) return;
    setPendingAction("retry");
    setLocalError(null);
    try {
      await props.onRetry();
    } catch (error) {
      showActionError(error, t("account.login.stillUnreachable"), false);
    } finally {
      setPendingAction(null);
    }
  }

  async function openCompanySignIn(): Promise<void> {
    if (pendingAction() || !props.onOpenCompanySignIn) return;
    setPendingAction("company");
    setIssueVisible(false);
    setLocalError(null);
    try {
      await props.onOpenCompanySignIn();
    } catch (error) {
      showActionError(error, t("account.login.companyOpenFailed"), false);
    } finally {
      setPendingAction(null);
    }
  }

  async function submitPassword(): Promise<void> {
    if (!props.beta || pendingAction() || emailBusy() || emailRetryIn() > 0) return;
    const validationError = validateEmail(email());
    if (validationError) {
      showEmailError(validationError);
      emailInput?.focus();
      return;
    }
    const normalizedEmail = normalizeEmailAddress(email());
    if (!normalizedEmail || !passwordReady()) return;
    setEmail(normalizedEmail);
    setIssueVisible(false);
    setLocalError(null);
    setPendingAction("password");
    try {
      await props.beta.onSignInWithPassword(normalizedEmail, password());
    } catch (error) {
      showActionError(error, t("account.login.beta.signInFailed"), true);
    } finally {
      setPendingAction(null);
    }
  }

  async function submitNewPassword(): Promise<void> {
    if (!props.beta || props.state.status !== "code_sent" || pendingAction() || !newPasswordReady()) return;
    const normalizedCode = normalizeOneTimeCode(code());
    if (!normalizedCode) {
      setCodeError(t("account.login.codeIncomplete"));
      return;
    }
    setCodeError(null);
    setIssueVisible(false);
    setLocalError(null);
    setPendingAction("verify");
    try {
      await props.beta.onResetPassword({
        email: props.state.email,
        challengeId: props.state.challengeId,
        code: formatCode(normalizedCode),
        newPassword: newPassword(),
      });
    } catch (error) {
      showActionError(error, t("account.login.beta.resetFailed"), true);
    } finally {
      setPendingAction(null);
    }
  }

  function chooseBetaMode(mode: BetaMode): void {
    setBetaMode(mode);
    setIssueVisible(false);
    setLocalError(null);
    setPassword("");
    setShowPassword(false);
    setNewPassword("");
    setShowNewPassword(false);
    setNewPasswordAgain("");
    setShowNewPasswordAgain(false);
  }

  async function resetEmail(): Promise<void> {
    if (pendingAction()) return;
    setPendingAction("reset");
    setLocalError(null);
    try {
      await props.onReset();
      setCode("");
      setCodeError(null);
      setIssueVisible(false);
    } catch (error) {
      showActionError(error, t("account.login.resetFailed"), false);
    } finally {
      setPendingAction(null);
    }
  }

  function renderErrorAlert(message: string, reference?: string | null): JSX.Element {
    return (
      <p class="account-login-error" role="alert">
        <CircleAlert size={14} class="account-login-error-icon" aria-hidden="true" />
        <span class="account-login-error-copy">
          {message}
          <Show when={reference}>
            <ErrorReference reference={reference} />
          </Show>
        </span>
      </p>
    );
  }

  return (
    <main class="account-login-screen">
      <Show when={languageMenuShown()}>
        <div class="account-login-topbar">
          <Show
            when={props.onSelectLanguage}
            fallback={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="account-login-lang-trigger"
                lang={appLanguageOption(currentLocale()).lang}
                aria-label={t("account.language.change")}
                onClick={() => props.onChangeLanguage?.()}
              >
                <Globe2 size={14} aria-hidden="true" />
                <span>{appLanguageOption(currentLocale()).label}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </Button>
            }
          >
            {(selectLanguage) => (
              <DropdownMenu.Root placement="bottom-end" gutter={6}>
                <DropdownMenu.Trigger
                  class="ui-button ui-button-ghost ui-button-sm account-login-lang-trigger"
                  lang={appLanguageOption(currentLocale()).lang}
                  aria-label={t("account.language.change")}
                >
                  <Globe2 size={14} aria-hidden="true" />
                  <span>{appLanguageOption(currentLocale()).label}</span>
                  <ChevronDown size={14} aria-hidden="true" />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    class="ui-action-menu account-login-lang-menu"
                    aria-label={t("account.login.c6.languageLabel")}
                  >
                    <For each={LANGUAGE_MENU_ORDER}>
                      {(option) => (
                        <DropdownMenu.Item
                          class="account-login-lang-item"
                          lang={appLanguageOption(option).lang}
                          onSelectAfterClose={() => selectLanguage()(option)}
                        >
                          <span class="account-login-lang-code">{option.toUpperCase()}</span>
                          <span class="account-login-lang-name">{appLanguageOption(option).label}</span>
                          <Show when={option === currentLocale()}>
                            <Check size={14} class="account-login-lang-check" aria-hidden="true" />
                          </Show>
                        </DropdownMenu.Item>
                      )}
                    </For>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )}
          </Show>
        </div>
      </Show>

      <Show
        when={!connecting()}
        fallback={
          <div class="account-login-shell account-login-shell-centered">
            <section class="account-login account-login-connecting" role="status" aria-live="polite">
              <StickAppLogo variant={props.variant} class="account-login-mark is-breathing" />
              <p class="account-login-connecting-text">{t("account.login.connectingSecurely")}</p>
            </section>
          </div>
        }
      >
        <div class="account-login-shell" data-unavailable={unavailableIssue() ? "" : undefined}>
          <div class="account-login-spacer account-login-spacer-top" aria-hidden="true" />
          <Show when={unavailableIssue()}>
            {(issue) => (
              <section
                class="account-login account-login-unavailable"
                aria-labelledby="account-login-unavailable-title"
                aria-describedby="account-login-unavailable-description"
              >
                <CloudOff size={32} class="account-login-unavailable-icon" aria-hidden="true" />
                <h1 id="account-login-unavailable-title" class="account-login-unavailable-title">
                  {t("account.login.c6.unavailableTitle")}
                </h1>
                <p id="account-login-unavailable-description" class="account-login-unavailable-description">
                  {sourceText(issue().message)}
                </p>
                <Show when={localError()}>{(failure) => renderErrorAlert(failure().message, failure().reference)}</Show>
                <Button
                  variant="default"
                  type="button"
                  class="account-login-retry-btn"
                  disabled={pendingAction() === "retry"}
                  onClick={() => void retryConnection()}
                >
                  <Show when={pendingAction() === "retry"} fallback={t("common.tryAgain")}>
                    <span class="account-login-button-spinner" aria-hidden="true" />
                    {t("common.connecting")}
                  </Show>
                </Button>
                <ErrorReference reference={issue().reference} />
              </section>
            )}
          </Show>
          <Show when={!unavailableIssue()}>
            <section
              class="account-login"
              data-step={loginStep()}
              data-transition={loginTransition()}
              aria-labelledby="account-login-title"
              aria-describedby="account-login-description"
            >
              <div class="account-login-header">
                <StickAppLogo variant={props.variant} interactive class="account-login-mark" />
                <h1 id="account-login-title" class="account-login-serif-title">
                  {verified()
                    ? t("account.login.signedInTitle")
                    : companySignIn()
                      ? t("account.login.companyTitle")
                      : codeSent()
                        ? t("account.login.checkInboxTitle")
                        : t("account.login.signInTitle")}
                </h1>
                <p id="account-login-description" class="account-login-description">
                  <Show
                    when={!companySignIn()}
                    fallback={
                      <>
                        {companyDescriptionParts()[0]}
                        <strong>{companySignIn()?.email}</strong>
                        {companyDescriptionParts()[1]}
                      </>
                    }
                  >
                    <Show
                      when={challenge() || verified()}
                      fallback={
                        keyringChanged()
                          ? t("account.login.keyringChangedDescription")
                          : betaMode() === "reset"
                            ? t("account.login.beta.resetIntro")
                            : t("account.login.c6.signInSubtitle")
                      }
                    >
                      {verified() ? (
                        t("account.login.codeAccepted")
                      ) : (
                        <>
                          {codeSentParts()[0]}
                          <strong>{challenge()?.email}</strong>
                          {codeSentParts()[1]}
                        </>
                      )}
                    </Show>
                  </Show>
                </p>
              </div>

              <Show when={companySignIn()}>
                <div
                  class="account-login-form"
                  data-auth-panel="company"
                  aria-busy={pendingAction() ? "true" : "false"}
                >
                  <Show
                    when={formIssue()}
                    fallback={
                      <div class="account-login-loader" role="status" aria-live="polite">
                        <span class="account-login-spinner" aria-hidden="true" />
                        <span>{t("account.login.companyWaiting")}</span>
                      </div>
                    }
                  >
                    {(issue) => renderErrorAlert(sourceText(issue().message), issue().reference)}
                  </Show>
                  <Show when={localError()}>
                    {(failure) => renderErrorAlert(failure().message, failure().reference)}
                  </Show>
                  <Show when={props.onOpenCompanySignIn}>
                    <Button
                      variant="default"
                      type="button"
                      class="account-login-primary"
                      disabled={pendingAction() !== null}
                      onClick={() => void openCompanySignIn()}
                    >
                      <Show when={pendingAction() === "company"} fallback={t("account.login.companyOpenAgain")}>
                        <span class="account-login-button-spinner" aria-hidden="true" />
                        {t("account.login.companyOpening")}
                      </Show>
                    </Button>
                  </Show>
                  <div class="account-login-code-actions">
                    <Button
                      type="button"
                      class="account-login-code-action account-login-code-action-change"
                      variant="ghost"
                      size="sm"
                      disabled={pendingAction() !== null}
                      data-cuelume-tap="navigate"
                      onClick={() => void resetEmail()}
                    >
                      <ArrowLeft size={14} aria-hidden="true" />
                      {t("account.login.companyUseAnotherEmail")}
                    </Button>
                  </div>
                </div>
              </Show>

              <Show when={!companySignIn()}>
                <Show
                  when={challenge() || verified()}
                  fallback={
                    <form
                      class="account-login-form"
                      data-auth-panel="email"
                      aria-busy={emailBusy() ? "true" : "false"}
                      novalidate
                      onSubmit={(event) => {
                        event.preventDefault();
                        void (props.beta && betaMode() === "password" ? submitPassword() : submitEmail());
                      }}
                    >
                      <Show when={props.beta && betaMode() !== "reset"}>
                        <SlidingTabs.Root
                          value={betaMode()}
                          onChange={(value: string) => chooseBetaMode(value === "password" ? "password" : "code")}
                        >
                          <SlidingTabs.List class="account-login-modes" aria-label={t("account.login.beta.modes")}>
                            <SlidingTabs.Trigger value="code">
                              {t("account.login.c6.codeModeShort")}
                            </SlidingTabs.Trigger>
                            <SlidingTabs.Trigger value="password">
                              {t("account.login.c6.passwordModeShort")}
                            </SlidingTabs.Trigger>
                          </SlidingTabs.List>
                        </SlidingTabs.Root>
                      </Show>

                      <div class={`account-login-field${emailErrorActive() ? " is-error" : ""}`}>
                        <label class="account-login-label" for="account-email">
                          {t("account.login.email")}
                        </label>
                        <Input
                          ref={(element) => (emailInput = element)}
                          class={`account-login-input${emailErrorActive() ? " is-error" : ""}`}
                          id="account-email"
                          type="email"
                          autocomplete="email"
                          autocapitalize="none"
                          inputmode="email"
                          spellcheck={false}
                          placeholder={EMAIL_PLACEHOLDER}
                          maxlength={INPUT_LIMITS.email}
                          value={email()}
                          aria-invalid={emailErrorActive() ? "true" : undefined}
                          aria-describedby={emailErrorActive() ? "account-email-error" : undefined}
                          autofocus
                          onBlur={() => {
                            const value = untrack(email);
                            const validationError = value.trim() ? validateEmail(value) : null;
                            if (validationError) showEmailError(validationError);
                            else hideEmailError();
                          }}
                          onValueChange={handleEmailInput}
                        />
                        <Show when={emailErrorActive() && presentedEmailError()}>
                          {(msg) => (
                            <p id="account-email-error" class="account-login-error" role="alert">
                              <CircleAlert size={14} class="account-login-error-icon" aria-hidden="true" />
                              <span class="account-login-error-copy">{msg()}</span>
                            </p>
                          )}
                        </Show>
                      </div>

                      <Show when={props.beta && betaMode() === "code"}>
                        <Show
                          when={inviteOpen() || inviteIssue()}
                          fallback={
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              class="account-login-invite-toggle"
                              onClick={() => {
                                setInviteOpen(true);
                                queueMicrotask(() => inviteInput?.focus());
                              }}
                            >
                              {t("account.login.c6.inviteToggle")}
                            </Button>
                          }
                        >
                          <div class={`account-login-field${inviteIssue() ? " is-error" : ""}`}>
                            <div class="account-login-label-row">
                              <label class="account-login-label" for="account-invite">
                                {t("account.login.c6.inviteLabel")}
                              </label>
                              <span class="account-login-label-hint">{t("account.login.c6.inviteShortHint")}</span>
                            </div>
                            <Input
                              ref={(element) => (inviteInput = element)}
                              class={`account-login-input${inviteIssue() ? " is-error" : ""}`}
                              id="account-invite"
                              type="text"
                              autocomplete="off"
                              autocapitalize="characters"
                              spellcheck={false}
                              placeholder={t("account.login.c6.inviteShortPlaceholder")}
                              maxlength={64}
                              value={inviteCode()}
                              aria-invalid={inviteIssue() ? "true" : undefined}
                              onValueChange={(value) => {
                                setInviteCode(value);
                                setIssueVisible(false);
                              }}
                            />
                            <Show when={inviteIssue()}>
                              {(issue) => renderErrorAlert(issueText(issue()), issue().reference)}
                            </Show>
                          </div>
                        </Show>
                      </Show>

                      <Show when={props.beta && betaMode() === "password"}>
                        <div class="account-login-field">
                          <label class="account-login-label" for="account-password">
                            {t("account.login.beta.password")}
                          </label>
                          <div class="account-login-password-wrap">
                            <Input
                              class="account-login-input account-login-input-password"
                              id="account-password"
                              type={showPassword() ? "text" : "password"}
                              autocomplete="current-password"
                              placeholder={t("account.login.beta.password")}
                              maxlength={PASSWORD_MAX_LENGTH}
                              value={password()}
                              onValueChange={(value) => {
                                setPassword(value);
                                setIssueVisible(false);
                              }}
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              class="account-login-password-toggle"
                              aria-label={
                                showPassword() ? t("account.login.c6.hidePassword") : t("account.login.c6.showPassword")
                              }
                              onClick={() => setShowPassword((value) => !value)}
                            >
                              <Show when={showPassword()} fallback={<Eye size={16} aria-hidden="true" />}>
                                <EyeOff size={16} aria-hidden="true" />
                              </Show>
                            </Button>
                          </div>
                        </div>
                      </Show>

                      <Show when={formIssue()}>
                        {(issue) => renderErrorAlert(issueText(issue()), issue().reference)}
                      </Show>
                      <Show when={localError()}>
                        {(failure) => renderErrorAlert(failure().message, failure().reference)}
                      </Show>

                      <Button
                        variant="default"
                        type="submit"
                        class="account-login-primary"
                        disabled={
                          emailBusy() ||
                          pendingAction() === "password" ||
                          !email().trim() ||
                          emailRetryIn() > 0 ||
                          (props.beta !== undefined && betaMode() === "password" && !passwordReady())
                        }
                      >
                        <Show
                          when={!(props.beta && betaMode() === "password")}
                          fallback={
                            <Show
                              when={pendingAction() === "password" || emailBusy()}
                              fallback={t("account.login.beta.signIn")}
                            >
                              <span class="account-login-button-spinner" aria-hidden="true" />
                              {t("account.login.beta.signingIn")}
                            </Show>
                          }
                        >
                          <Show when={emailBusy()} fallback={emailSubmitLabel()}>
                            <span class="account-login-button-spinner" aria-hidden="true" />
                            {pendingAction() === "check"
                              ? t("account.login.checkingDelivery")
                              : t("account.login.sendingCode")}
                          </Show>
                        </Show>
                      </Button>

                      <Show when={!props.beta || betaMode() === "code"}>
                        <p class="account-login-note">{t("account.login.c6.codeSentNote")}</p>
                      </Show>

                      <Show when={props.beta && betaMode() === "password"}>
                        <Button
                          type="button"
                          class="account-login-link-btn"
                          variant="ghost"
                          size="sm"
                          disabled={pendingAction() !== null}
                          onClick={() => chooseBetaMode("reset")}
                        >
                          {t("account.login.beta.forgot")}
                        </Button>
                      </Show>
                      <Show when={props.beta && betaMode() === "reset"}>
                        <Button
                          type="button"
                          class="account-login-link-btn"
                          variant="ghost"
                          size="sm"
                          disabled={pendingAction() !== null}
                          data-cuelume-tap="navigate"
                          onClick={() => chooseBetaMode("password")}
                        >
                          <ArrowLeft size={14} aria-hidden="true" />
                          {t("account.login.beta.backToPassword")}
                        </Button>
                      </Show>
                      {props.consent}
                    </form>
                  }
                >
                  <div
                    class="account-login-form"
                    data-auth-panel="code"
                    aria-busy={codeBusy() || resendBusy() ? "true" : "false"}
                  >
                    <OtpInput
                      value={code()}
                      status={otpStatus()}
                      hint={t("account.login.codeHint")}
                      errorMessage={displayedCodeError()}
                      successMessage={t("account.login.verified")}
                      disabled={codeNeedsReplacement() || resendBusy()}
                      autofocus
                      onChange={handleCodeInput}
                      onComplete={(value) => {
                        if (!(props.beta && betaMode() === "reset")) void submitCode(value);
                      }}
                    />

                    <Show when={props.beta && betaMode() === "reset" && !verified()}>
                      <div class="account-login-field">
                        <label class="account-login-label" for="account-new-password">
                          {t("account.login.beta.newPassword")}
                        </label>
                        <div class="account-login-password-wrap">
                          <Input
                            class="account-login-input account-login-input-password"
                            id="account-new-password"
                            type={showNewPassword() ? "text" : "password"}
                            autocomplete="new-password"
                            placeholder={t("account.login.beta.passwordRule")}
                            maxlength={PASSWORD_MAX_LENGTH}
                            value={newPassword()}
                            onValueChange={setNewPassword}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            class="account-login-password-toggle"
                            aria-label={
                              showNewPassword()
                                ? t("account.login.c6.hidePassword")
                                : t("account.login.c6.showPassword")
                            }
                            onClick={() => setShowNewPassword((value) => !value)}
                          >
                            <Show when={showNewPassword()} fallback={<Eye size={16} aria-hidden="true" />}>
                              <EyeOff size={16} aria-hidden="true" />
                            </Show>
                          </Button>
                        </div>
                      </div>
                      <div class={`account-login-field${newPasswordMismatch() ? " is-error" : ""}`}>
                        <label class="account-login-label" for="account-new-password-again">
                          {t("account.login.beta.newPasswordAgain")}
                        </label>
                        <div class="account-login-password-wrap">
                          <Input
                            class={`account-login-input account-login-input-password${newPasswordMismatch() ? " is-error" : ""}`}
                            id="account-new-password-again"
                            type={showNewPasswordAgain() ? "text" : "password"}
                            autocomplete="new-password"
                            placeholder={t("account.login.beta.newPasswordAgain")}
                            maxlength={PASSWORD_MAX_LENGTH}
                            value={newPasswordAgain()}
                            aria-invalid={newPasswordMismatch() ? "true" : undefined}
                            onValueChange={setNewPasswordAgain}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            class="account-login-password-toggle"
                            aria-label={
                              showNewPasswordAgain()
                                ? t("account.login.c6.hidePassword")
                                : t("account.login.c6.showPassword")
                            }
                            onClick={() => setShowNewPasswordAgain((value) => !value)}
                          >
                            <Show when={showNewPasswordAgain()} fallback={<Eye size={16} aria-hidden="true" />}>
                              <EyeOff size={16} aria-hidden="true" />
                            </Show>
                          </Button>
                        </div>
                        <Show when={newPasswordMismatch()}>
                          {renderErrorAlert(t("account.login.beta.passwordsDiffer"))}
                        </Show>
                      </div>
                      <Button
                        variant="default"
                        type="button"
                        class="account-login-primary"
                        disabled={pendingAction() !== null || !newPasswordReady()}
                        onClick={() => void submitNewPassword()}
                      >
                        <Show when={codeBusy()} fallback={t("account.login.beta.resetAndSignIn")}>
                          <span class="account-login-button-spinner" aria-hidden="true" />
                          {t("account.login.beta.signingIn")}
                        </Show>
                      </Button>
                    </Show>

                    <Show when={challenge()?.developmentCode}>
                      {(developmentCode) => (
                        <p class="account-login-development-code">
                          {t("account.login.developmentCode", { code: developmentCode() })}
                        </p>
                      )}
                    </Show>
                    <Show when={formIssue()}>{(issue) => renderErrorAlert(issueText(issue()), issue().reference)}</Show>
                    <Show when={localError()}>
                      {(failure) => renderErrorAlert(failure().message, failure().reference)}
                    </Show>

                    <Show
                      when={!verified()}
                      fallback={
                        <Button variant="default" type="button" class="account-login-primary" disabled>
                          <span class="account-login-button-spinner" aria-hidden="true" />
                          {t("account.login.verified")}
                        </Button>
                      }
                    >
                      <Show
                        when={codeNeedsReplacement()}
                        fallback={
                          <Show when={!props.beta || betaMode() !== "reset"}>
                            <Button
                              variant="default"
                              type="button"
                              class="account-login-primary"
                              disabled={
                                pendingAction() !== null ||
                                normalizeOneTimeCode(code()) === null ||
                                codeBusy() ||
                                resendBusy()
                              }
                              onClick={() => void submitCode()}
                            >
                              <Show when={codeBusy()} fallback={t("account.login.c6.continue")}>
                                <span class="account-login-button-spinner" aria-hidden="true" />
                                {t("account.otp.verifying")}
                              </Show>
                            </Button>
                          </Show>
                        }
                      >
                        <Button
                          variant="default"
                          type="button"
                          class="account-login-primary"
                          disabled={pendingAction() !== null || resendAvailableIn() > 0}
                          onClick={() => void resendCode()}
                        >
                          <Show
                            when={resendBusy()}
                            fallback={
                              resendAvailableIn() > 0
                                ? t("account.login.sendNewCodeIn", { time: formatTimer(resendAvailableIn()) })
                                : t("account.login.sendNewCode")
                            }
                          >
                            <span class="account-login-button-spinner" aria-hidden="true" />
                            {t("account.login.sendingNewCode")}
                          </Show>
                        </Button>
                      </Show>

                      <div class="account-login-code-actions">
                        <Button
                          type="button"
                          class="account-login-code-action account-login-code-action-change"
                          variant="ghost"
                          size="sm"
                          disabled={pendingAction() !== null}
                          data-cuelume-tap="navigate"
                          onClick={() => void resetEmail()}
                        >
                          <ArrowLeft size={14} aria-hidden="true" />
                          {t("account.login.changeEmail")}
                        </Button>
                        <Show when={!codeNeedsReplacement()}>
                          <Button
                            type="button"
                            class="account-login-code-action account-login-code-action-resend"
                            variant="ghost"
                            size="sm"
                            disabled={pendingAction() !== null || resendAvailableIn() > 0}
                            loading={resendBusy()}
                            loadingLabel={t("common.sending")}
                            onClick={() => void resendCode()}
                          >
                            <RefreshCw size={14} aria-hidden="true" />
                            {resendAvailableIn() > 0
                              ? t("account.login.resendIn", { time: formatTimer(resendAvailableIn()) })
                              : t("account.login.resend")}
                          </Button>
                        </Show>
                      </div>
                    </Show>
                  </div>
                </Show>
              </Show>
            </section>
          </Show>

          <div class="account-login-spacer account-login-spacer-bottom" aria-hidden="true" />
          <footer class="account-login-footer">
            <p class="account-login-local-data">
              <Lock size={12} aria-hidden="true" />
              <span>{t("account.login.localData")}</span>
            </p>
            {props.notice}
          </footer>
        </div>
      </Show>
    </main>
  );
}

function formatCode(value: string): string {
  const compact = normalizeOneTimeCode(value) ?? value.replaceAll("-", "");
  return compact.length > 4 ? `${compact.slice(0, 4)}-${compact.slice(4)}` : compact;
}

function secondsUntil(timestamp: number, now: number): number {
  return Math.max(0, Math.ceil((timestamp - now) / 1_000));
}

function formatTimer(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${remainder.toString().padStart(2, "0")}`;
}
