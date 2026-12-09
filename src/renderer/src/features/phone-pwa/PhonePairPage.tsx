import { AppLogo } from "@crewbot/brand";
import type { PhoneRemoteDevicePersistence } from "@crewbot/contracts/ipc";
import { parsePairingFragment } from "@crewbot/phone-e2e";
import {
  Alert,
  AlertActions,
  AlertContent,
  AlertDescription,
  AlertIcon,
  AlertTitle,
  ArrowLeft,
  Button,
  CircleCheck,
  Field,
  Globe2,
  Heading,
  Input,
  RadioGroup,
  ShieldCheck,
  SlidingTabs,
  Spinner,
  Text,
  Textarea,
  TriangleAlert,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createMemo, createSignal, onCleanup, Show } from "solid-js";
import { defaultWebDeviceName, detectClientOs, type PairedHostCredentials } from "./phone-credentials";
import {
  formatShortCodeInput,
  normalizeShortCode,
  type PairErrorKind,
  PhonePairError,
  type RelayLinkFactory,
  redeemPairingPayload,
  redeemShortCodeViaRelay,
  type ShortCodeApprovalInfo,
} from "./phone-pairing";

export type PhonePairTab = "code" | "link";

export interface PhonePairPageProps {
  /** True when the app is automatically redeeming a `#pair=...` URL fragment on startup. */
  autoPairing?: boolean;
  autoPairingHostName?: string | null;
  /** Non-null when returning from a revoked device session. */
  revoked?: boolean;
  /** Initial error kind from a failed startup `#pair` redemption. */
  initialError?: PairErrorKind | "invalid_link" | null;
  /** Default active pairing tab (defaults to 6-character code). */
  initialTab?: PhonePairTab;
  /** Show a back action when adding an additional host while at least one host is already paired. */
  canCancel?: boolean;
  onCancel?: () => void;
  onPaired: (credentials: PairedHostCredentials) => void;
  onToggleLanguage: () => void;
  /** Test seam for injecting fetch / RelayLink / origin detection. */
  fetchImpl?: typeof fetch;
  createRelayLink?: RelayLinkFactory;
  currentOrigin?: string;
}

type UiPairError = PairErrorKind | "invalid_link" | "invalid_code";

function resolveDefaultRelayUrl(currentOrigin?: string): string {
  const candidate = currentOrigin ?? (typeof window !== "undefined" ? window.location.origin : "");
  if (!candidate) return "";
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return `${parsed.protocol}//${parsed.host}`;
    }
  } catch {
    // Ignore non-HTTP origins such as opaque/file URLs.
  }
  return "";
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function PhonePairPage(props: PhonePairPageProps) {
  const { t } = useText();
  const [activeTab, setActiveTab] = createSignal<PhonePairTab>(props.initialTab ?? "code");
  const [shortCodeInput, setShortCodeInput] = createSignal("");
  const [relayUrl, setRelayUrl] = createSignal(resolveDefaultRelayUrl(props.currentOrigin));
  const [pairLink, setPairLink] = createSignal("");
  const [deviceName, setDeviceName] = createSignal(defaultWebDeviceName());
  const [trustMode, setTrustMode] = createSignal<PhoneRemoteDevicePersistence>("temporary");
  const [busy, setBusy] = createSignal(false);
  const [waitingApproval, setWaitingApproval] = createSignal<ShortCodeApprovalInfo | null>(null);
  const [errorKind, setErrorKind] = createSignal<UiPairError | null>(props.initialError ?? null);
  const [revokedDismissed, setRevokedDismissed] = createSignal(false);
  const revokedBannerVisible = () => Boolean(props.revoked) && !revokedDismissed();

  let codeInputRef: HTMLInputElement | undefined;
  let linkInputRef: HTMLTextAreaElement | undefined;
  let activeAbort: AbortController | null = null;

  onCleanup(() => {
    activeAbort?.abort();
    activeAbort = null;
  });

  const parsedLink = createMemo(() => {
    const raw = pairLink().trim();
    return raw ? parsePairingFragment(raw) : null;
  });

  const activeErrorMessage = createMemo(() => {
    const kind = errorKind() ?? props.initialError ?? null;
    if (!kind) return null;
    switch (kind) {
      case "expired":
        return t("phonePwa.pair.error.expired");
      case "invalid":
        return t("phonePwa.pair.error.invalid");
      case "invalid_link":
        return t("phonePwa.pair.error.invalidLink");
      case "invalid_code":
        return t("phonePwa.pair.error.invalidCode");
      case "rejected":
        return t("phonePwa.pair.error.rejected");
      case "timeout":
        return t("phonePwa.pair.error.timeout");
      case "rate_limited":
        return t("phonePwa.pair.error.rateLimited");
      case "unreachable":
        return t("phonePwa.pair.error.unreachable");
      default:
        return t("phonePwa.pair.error.failed");
    }
  });

  const canSubmit = createMemo(() => {
    if (busy()) return false;
    if (activeTab() === "code") {
      return shortCodeInput().trim().length > 0 && relayUrl().trim().length > 0;
    }
    return pairLink().trim().length > 0;
  });

  function cancelPendingRequest(): void {
    activeAbort?.abort();
    activeAbort = null;
    setWaitingApproval(null);
    setBusy(false);
  }

  async function handleSubmitCode(): Promise<void> {
    const normalized = normalizeShortCode(shortCodeInput());
    if (!normalized) {
      setErrorKind("invalid_code");
      return;
    }
    const controller = new AbortController();
    activeAbort?.abort();
    activeAbort = controller;
    setBusy(true);
    setErrorKind(null);
    setWaitingApproval(null);
    try {
      const credentials = await redeemShortCodeViaRelay({
        relayBaseUrl: relayUrl(),
        shortCode: normalized,
        deviceName: deviceName(),
        deviceType: "browser",
        persistence: trustMode(),
        clientOs: detectClientOs(),
        signal: controller.signal,
        ...(props.fetchImpl ? { fetchImpl: props.fetchImpl } : {}),
        ...(props.createRelayLink ? { createRelayLink: props.createRelayLink } : {}),
        onWaitingForApproval: (info) => {
          if (!controller.signal.aborted) {
            setWaitingApproval(info);
          }
        },
      });
      if (!controller.signal.aborted) {
        setWaitingApproval(null);
        props.onPaired(credentials);
      }
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        return;
      }
      setWaitingApproval(null);
      setErrorKind(error instanceof PhonePairError ? error.kind : "failed");
    } finally {
      if (activeAbort === controller) {
        activeAbort = null;
      }
      setBusy(false);
    }
  }

  async function handleSubmitLink(): Promise<void> {
    const payload = parsedLink();
    if (!payload) {
      setErrorKind("invalid_link");
      return;
    }
    const controller = new AbortController();
    activeAbort?.abort();
    activeAbort = controller;
    setBusy(true);
    setErrorKind(null);
    try {
      const credentials = await redeemPairingPayload(payload, {
        deviceName: deviceName(),
        deviceType: "browser",
        persistence: trustMode(),
        clientOs: detectClientOs(),
        signal: controller.signal,
        ...(props.fetchImpl ? { fetchImpl: props.fetchImpl } : {}),
        ...(props.createRelayLink ? { createRelayLink: props.createRelayLink } : {}),
      });
      if (!controller.signal.aborted) {
        props.onPaired(credentials);
      }
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        return;
      }
      setErrorKind(error instanceof PhonePairError ? error.kind : "failed");
    } finally {
      if (activeAbort === controller) {
        activeAbort = null;
      }
      setBusy(false);
    }
  }

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault();
    if (activeTab() === "code") {
      void handleSubmitCode();
    } else {
      void handleSubmitLink();
    }
  }

  function focusPairAgain(): void {
    setRevokedDismissed(true);
    setErrorKind(null);
    queueMicrotask(() => {
      if (activeTab() === "code") {
        codeInputRef?.focus();
      } else {
        linkInputRef?.focus();
      }
    });
  }

  return (
    <main class="phone-pair-screen">
      <div class="phone-pair-topbar">
        <div class="phone-pair-topbar-start">
          <Show when={props.canCancel && props.onCancel}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="phone-pair-back-button"
              onClick={() => {
                cancelPendingRequest();
                props.onCancel?.();
              }}
            >
              <ArrowLeft aria-hidden="true" />
              <span>{t("phonePwa.pair.cancelAddHost")}</span>
            </Button>
          </Show>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          class="phone-pair-lang-button"
          aria-label={t("phonePwa.language.toggleLabel")}
          onClick={() => props.onToggleLanguage()}
        >
          <Globe2 aria-hidden="true" />
          <span>{t("phonePwa.language.toggle")}</span>
        </Button>
      </div>

      <div class="phone-pair-shell">
        <header class="phone-pair-header">
          <AppLogo variant="production" size={56} class="phone-pair-logo" />
          <Heading as="h1" size="lg" class="phone-pair-title">
            {props.autoPairing ? t("phonePwa.pair.autoPairingTitle") : t("phonePwa.pair.heading")}
          </Heading>
          <Text as="p" variant="body-sm" tone="secondary" class="phone-pair-subtitle">
            {props.autoPairing
              ? props.autoPairingHostName
                ? t("phonePwa.pair.autoPairingDescription", { name: props.autoPairingHostName })
                : t("phonePwa.pair.autoPairingGeneric")
              : t("phonePwa.pair.subtitle")}
          </Text>
        </header>

        <Show
          when={!props.autoPairing}
          fallback={
            <div class="phone-pair-loading" role="status" aria-live="polite">
              <Spinner size="md" />
            </div>
          }
        >
          <Show when={revokedBannerVisible()}>
            <Alert tone="danger" report={false} role="alert" class="phone-pair-alert">
              <AlertIcon>
                <TriangleAlert />
              </AlertIcon>
              <AlertContent>
                <AlertTitle>{t("phonePwa.revoked.title")}</AlertTitle>
                <AlertDescription>{t("phonePwa.revoked.description")}</AlertDescription>
              </AlertContent>
              <AlertActions>
                <Button type="button" variant="outline" size="sm" onClick={focusPairAgain}>
                  {t("phonePwa.revoked.action")}
                </Button>
              </AlertActions>
            </Alert>
          </Show>

          <Show
            when={waitingApproval()}
            fallback={
              <section class="phone-pair-surface" aria-label={t("phonePwa.pair.heading")}>
                <form class="phone-pair-form" onSubmit={handleSubmit}>
                  <SlidingTabs.Root
                    value={activeTab()}
                    onChange={(next) => {
                      if (next === "code" || next === "link") {
                        setActiveTab(next);
                        setErrorKind(null);
                      }
                    }}
                    class="phone-pair-tabs-root"
                  >
                    <SlidingTabs.List class="phone-pair-tabs-list">
                      <SlidingTabs.Trigger value="code" class="phone-pair-tabs-trigger">
                        {t("phonePwa.pair.tabCode")}
                      </SlidingTabs.Trigger>
                      <SlidingTabs.Trigger value="link" class="phone-pair-tabs-trigger">
                        {t("phonePwa.pair.tabLink")}
                      </SlidingTabs.Trigger>
                    </SlidingTabs.List>

                    <SlidingTabs.ContentSlot class="phone-pair-tabs-slot">
                      <SlidingTabs.Content value="code">
                        <div class="phone-pair-tab-fields">
                          <Field label={t("phonePwa.pair.codeLabel")} description={t("phonePwa.pair.codeDescription")}>
                            <Input
                              ref={codeInputRef}
                              type="text"
                              autocomplete="off"
                              spellcheck={false}
                              maxlength={7}
                              class="phone-pair-code-input"
                              value={shortCodeInput()}
                              placeholder={t("phonePwa.pair.codePlaceholder")}
                              onValueChange={(value) => {
                                setShortCodeInput(formatShortCodeInput(value));
                                setErrorKind(null);
                              }}
                            />
                          </Field>

                          <Field label={t("phonePwa.pair.relayUrlLabel")}>
                            <Input
                              type="url"
                              autocomplete="off"
                              spellcheck={false}
                              value={relayUrl()}
                              placeholder={t("phonePwa.pair.relayUrlPlaceholder")}
                              onValueChange={(value) => {
                                setRelayUrl(value);
                                setErrorKind(null);
                              }}
                            />
                          </Field>
                        </div>
                      </SlidingTabs.Content>

                      <SlidingTabs.Content value="link">
                        <div class="phone-pair-tab-fields">
                          <div class="phone-pair-recommend-pill">
                            <ShieldCheck aria-hidden="true" />
                            <span>{t("phonePwa.pair.linkRecommended")}</span>
                          </div>

                          <Field label={t("phonePwa.pair.linkLabel")} description={t("phonePwa.pair.linkDescription")}>
                            <Textarea
                              ref={linkInputRef}
                              rows={3}
                              class="phone-pair-link-input"
                              spellcheck={false}
                              value={pairLink()}
                              placeholder={t("phonePwa.pair.linkPlaceholder")}
                              onValueChange={(value) => {
                                setPairLink(value);
                                setErrorKind(null);
                              }}
                            />
                          </Field>

                          <Show when={parsedLink()}>
                            {(parsed) => (
                              <div class="phone-pair-lan-pill">
                                <CircleCheck aria-hidden="true" />
                                <span>
                                  {t("phonePwa.pair.linkDetected", { name: parsed().hostName || parsed().hostId })}
                                </span>
                              </div>
                            )}
                          </Show>
                        </div>
                      </SlidingTabs.Content>
                    </SlidingTabs.ContentSlot>
                  </SlidingTabs.Root>

                  <Field label={t("phonePwa.pair.deviceNameLabel")}>
                    <Input
                      type="text"
                      maxlength={64}
                      value={deviceName()}
                      placeholder={t("phonePwa.pair.deviceNamePlaceholder")}
                      onValueChange={setDeviceName}
                    />
                  </Field>

                  <RadioGroup.Root
                    class="phone-pair-trust-group"
                    value={trustMode()}
                    onChange={(next) => {
                      if (next === "temporary" || next === "personal") {
                        setTrustMode(next);
                      }
                    }}
                  >
                    <RadioGroup.Label class="phone-pair-trust-label">{t("phonePwa.pair.trustLabel")}</RadioGroup.Label>
                    <div class="phone-pair-trust-options">
                      <RadioGroup.Item value="temporary" class="phone-pair-trust-option">
                        <RadioGroup.ItemInput class="sr-only" />
                        <RadioGroup.ItemControl class="phone-pair-trust-control">
                          <RadioGroup.ItemIndicator class="phone-pair-trust-dot" />
                        </RadioGroup.ItemControl>
                        <RadioGroup.ItemLabel class="phone-pair-trust-text">
                          {t("phonePwa.pair.trustTemporary")}
                        </RadioGroup.ItemLabel>
                      </RadioGroup.Item>

                      <RadioGroup.Item value="personal" class="phone-pair-trust-option">
                        <RadioGroup.ItemInput class="sr-only" />
                        <RadioGroup.ItemControl class="phone-pair-trust-control">
                          <RadioGroup.ItemIndicator class="phone-pair-trust-dot" />
                        </RadioGroup.ItemControl>
                        <RadioGroup.ItemLabel class="phone-pair-trust-text">
                          {t("phonePwa.pair.trustPersonal")}
                        </RadioGroup.ItemLabel>
                      </RadioGroup.Item>
                    </div>
                  </RadioGroup.Root>

                  <Show when={activeErrorMessage()}>
                    {(message) => (
                      <Alert tone="danger" report={false} role="alert" class="phone-pair-alert">
                        <AlertIcon>
                          <TriangleAlert />
                        </AlertIcon>
                        <AlertContent>
                          <AlertDescription>{message()}</AlertDescription>
                        </AlertContent>
                      </Alert>
                    )}
                  </Show>

                  <Button
                    type="submit"
                    fullWidth
                    size="lg"
                    class="phone-pair-submit"
                    disabled={!canSubmit()}
                    loading={busy()}
                    loadingLabel={t("phonePwa.pair.submitting")}
                  >
                    {activeTab() === "code" ? t("phonePwa.pair.submitCode") : t("phonePwa.pair.submitLink")}
                  </Button>
                </form>
              </section>
            }
          >
            {(waiting) => (
              <section
                class="phone-pair-surface phone-pair-waiting"
                role="status"
                aria-live="polite"
                aria-label={t("phonePwa.pair.waitingTitle")}
              >
                <div class="phone-pair-waiting-head">
                  <Spinner size="md" />
                  <Heading as="h2" size="sm" class="phone-pair-waiting-title">
                    {t("phonePwa.pair.waitingTitle")}
                  </Heading>
                  <Text as="p" variant="body-sm" tone="secondary" class="phone-pair-waiting-host">
                    {t("phonePwa.pair.waitingHost", { name: waiting().hostName })}
                  </Text>
                </div>

                <div class="phone-pair-sas-card">
                  <ShieldCheck class="phone-pair-sas-icon" aria-hidden="true" />
                  <div class="phone-pair-sas-code">
                    {t("phonePwa.pair.waitingFingerprint", { fingerprint: waiting().fingerprint })}
                  </div>
                </div>

                <Button type="button" variant="outline" fullWidth onClick={cancelPendingRequest}>
                  {t("phonePwa.pair.waitingCancel")}
                </Button>
              </section>
            )}
          </Show>

          <footer class="phone-pair-guide">
            <Text as="p" variant="label-sm" tone="secondary" class="phone-pair-guide-title">
              {t("phonePwa.pair.guideTitle")}
            </Text>
            <ol class="phone-pair-guide-steps">
              <li>
                <Text variant="caption" tone="muted">
                  {t("phonePwa.pair.guideStep1")}
                </Text>
              </li>
              <li>
                <Text variant="caption" tone="muted">
                  {t("phonePwa.pair.guideStep2")}
                </Text>
              </li>
            </ol>
          </footer>
        </Show>
      </div>
    </main>
  );
}
