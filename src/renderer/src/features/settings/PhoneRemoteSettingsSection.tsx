import {
  DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC,
  type PhoneRemoteDeviceType,
  type PhoneRemotePairingSession,
  type PhoneRemoteRelayState,
  type PhoneRemoteStatus,
  type PhoneRemoteTestNotificationResult,
  type PhoneRemoteTestRelayResult,
} from "@crewbot/contracts/ipc";
import {
  Alert,
  AlertContent,
  AlertDescription,
  Badge,
  Bell,
  Button,
  Check,
  Copy,
  Field,
  Globe2,
  Heading,
  Input,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Monitor,
  QrCode,
  QrCodeIcon,
  Radio,
  RefreshCw,
  SettingsSection,
  ShieldCheck,
  Smartphone,
  Spinner,
  SwitchField,
  Text,
  Trash2,
  Wifi,
  X,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { getDesktopPhoneRemoteApi, type PhoneRemoteApi } from "./phone-remote-port";
import "./phone-remote-settings.css";

export interface PhoneRemoteSettingsSectionProps {
  api?: PhoneRemoteApi;
}

function relayBadgeVariant(
  state: PhoneRemoteRelayState,
): "success-light" | "warning-light" | "destructive-light" | "secondary" {
  if (state === "connected") return "success-light";
  if (state === "connecting" || state === "reconnecting") return "warning-light";
  if (state === "error") return "destructive-light";
  return "secondary";
}

function relayStateMessageKey(state: PhoneRemoteRelayState) {
  switch (state) {
    case "disabled":
      return "phoneRemote.relayState.disabled" as const;
    case "disconnected":
      return "phoneRemote.relayState.disconnected" as const;
    case "connecting":
      return "phoneRemote.relayState.connecting" as const;
    case "connected":
      return "phoneRemote.relayState.connected" as const;
    case "reconnecting":
      return "phoneRemote.relayState.reconnecting" as const;
    case "error":
      return "phoneRemote.relayState.error" as const;
  }
}

function deviceTypeBadgeKey(deviceType: PhoneRemoteDeviceType) {
  switch (deviceType) {
    case "browser":
      return "phoneRemote.deviceType.browser" as const;
    case "desktop":
      return "phoneRemote.deviceType.desktop" as const;
    default:
      return "phoneRemote.deviceType.mobile" as const;
  }
}

function remainingSeconds(pairing: PhoneRemotePairingSession | null, nowMs: number): number {
  if (!pairing) return 0;
  const diff = Date.parse(pairing.expiresAt) - nowMs;
  return Number.isFinite(diff) ? Math.max(0, Math.ceil(diff / 1_000)) : 0;
}

function formatDeviceTimestamp(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(parsed));
  } catch {
    return iso;
  }
}

function parseQuietSeconds(raw: string): number {
  const parsed = Number.parseInt(raw.trim(), 10);
  if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 600) {
    return parsed;
  }
  return DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC;
}

export function PhoneRemoteSettingsSection(props: PhoneRemoteSettingsSectionProps = {}): JSX.Element {
  const { t } = useText();
  const resolveApi = (): PhoneRemoteApi | null => props.api ?? getDesktopPhoneRemoteApi();

  const [status, setStatus] = createSignal<PhoneRemoteStatus | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null);
  const [noticeMessage, setNoticeMessage] = createSignal<string | null>(null);

  const [relayUrlDraft, setRelayUrlDraft] = createSignal("");
  const [relaySecretDraft, setRelaySecretDraft] = createSignal("");
  const [clearSecretPending, setClearSecretPending] = createSignal(false);
  const [pwaBaseUrlDraft, setPwaBaseUrlDraft] = createSignal("");
  const [hostNameDraft, setHostNameDraft] = createSignal("");

  const [notificationsEnabledDraft, setNotificationsEnabledDraft] = createSignal(true);
  const [quietWindowSecDraft, setQuietWindowSecDraft] = createSignal(String(DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC));
  const [imFallbackEnabledDraft, setImFallbackEnabledDraft] = createSignal(true);
  const [ntfyUrlDraft, setNtfyUrlDraft] = createSignal("");
  const [ntfyTokenDraft, setNtfyTokenDraft] = createSignal("");
  const [clearNtfyTokenPending, setClearNtfyTokenPending] = createSignal(false);
  const [barkUrlDraft, setBarkUrlDraft] = createSignal("");

  const [formHydrated, setFormHydrated] = createSignal(false);

  const [toggling, setToggling] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [testing, setTesting] = createSignal(false);
  const [testResult, setTestResult] = createSignal<PhoneRemoteTestRelayResult | null>(null);
  const [testingNotification, setTestingNotification] = createSignal(false);
  const [testNotificationResult, setTestNotificationResult] = createSignal<PhoneRemoteTestNotificationResult | null>(
    null,
  );
  const [startingPairing, setStartingPairing] = createSignal(false);
  const [revokingId, setRevokingId] = createSignal<string | null>(null);
  const [revokingAll, setRevokingAll] = createSignal(false);
  const [copiedTarget, setCopiedTarget] = createSignal<"pair" | "lan" | null>(null);
  const [nowMs, setNowMs] = createSignal(Date.now());

  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

  const hydrateDraftFromStatus = (next: PhoneRemoteStatus): void => {
    setRelayUrlDraft(next.config.relayUrl ?? "");
    setPwaBaseUrlDraft(next.config.pwaBaseUrl ?? "");
    setHostNameDraft(next.config.hostName ?? "");
    setRelaySecretDraft("");
    setClearSecretPending(false);

    const notifications = next.config.notifications;
    setNotificationsEnabledDraft(notifications?.enabled ?? true);
    setQuietWindowSecDraft(String(notifications?.desktopQuietWindowSec ?? DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC));
    setImFallbackEnabledDraft(notifications?.imFallbackEnabled ?? true);
    setNtfyUrlDraft(notifications?.ntfyUrl ?? "");
    setNtfyTokenDraft("");
    setClearNtfyTokenPending(false);
    setBarkUrlDraft(notifications?.barkUrl ?? "");

    setFormHydrated(true);
  };

  const applyStatus = (next: PhoneRemoteStatus, syncForm = false): void => {
    setStatus(next);
    if (syncForm || !formHydrated()) {
      hydrateDraftFromStatus(next);
    }
  };

  createEffect(
    () => resolveApi(),
    (api) => {
      if (!api) {
        setLoading(false);
        return;
      }
      let active = true;
      const unsubscribe = api.onStatusChanged((next) => {
        if (active) applyStatus(next, false);
      });

      void api
        .getStatus()
        .then((initial) => {
          if (!active) return;
          applyStatus(initial, true);
          setErrorMessage(null);
        })
        .catch((error: unknown) => {
          if (!active) return;
          setErrorMessage(error instanceof Error ? error.message : t("phoneRemote.errorFallback"));
        })
        .finally(() => {
          if (active) setLoading(false);
        });

      return () => {
        active = false;
        unsubscribe();
        if (copyResetTimer !== null) clearTimeout(copyResetTimer);
      };
    },
  );

  createEffect(
    () => status()?.pairing?.expiresAt ?? null,
    (expiresAt) => {
      if (!expiresAt) return;
      setNowMs(Date.now());
      const interval = setInterval(() => {
        setNowMs(Date.now());
      }, 1_000);
      return () => clearInterval(interval);
    },
  );

  const countdownSeconds = createMemo(() => remainingSeconds(status()?.pairing ?? null, nowMs()));

  const isNotificationsDirty = createMemo(() => {
    const current = status();
    if (!current) return false;
    const saved = current.config.notifications;
    const savedEnabled = saved?.enabled ?? true;
    const savedQuietSec = saved?.desktopQuietWindowSec ?? DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC;
    const savedImFallback = saved?.imFallbackEnabled ?? true;
    const savedNtfyUrl = saved?.ntfyUrl ?? "";
    const savedBarkUrl = saved?.barkUrl ?? "";

    return (
      notificationsEnabledDraft() !== savedEnabled ||
      parseQuietSeconds(quietWindowSecDraft()) !== savedQuietSec ||
      imFallbackEnabledDraft() !== savedImFallback ||
      ntfyUrlDraft().trim() !== savedNtfyUrl ||
      barkUrlDraft().trim() !== savedBarkUrl ||
      ntfyTokenDraft().trim().length > 0 ||
      clearNtfyTokenPending()
    );
  });

  const isDirty = createMemo(() => {
    const current = status();
    if (!current) return false;
    return (
      relayUrlDraft().trim() !== (current.config.relayUrl ?? "") ||
      pwaBaseUrlDraft().trim() !== (current.config.pwaBaseUrl ?? "") ||
      hostNameDraft().trim() !== (current.config.hostName ?? "") ||
      relaySecretDraft().trim().length > 0 ||
      clearSecretPending() ||
      isNotificationsDirty()
    );
  });

  const handleToggleEnabled = async (enabled: boolean): Promise<void> => {
    const api = resolveApi();
    if (!api || toggling()) return;
    setToggling(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const next = await api.setEnabled({ enabled });
      applyStatus(next, false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : t("phoneRemote.errorFallback"));
    } finally {
      setToggling(false);
    }
  };

  const handleSaveConfig = async (): Promise<void> => {
    const api = resolveApi();
    if (!api || saving()) return;
    setSaving(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    setTestResult(null);
    setTestNotificationResult(null);
    try {
      const trimmedSecret = relaySecretDraft().trim();
      const trimmedNtfyToken = ntfyTokenDraft().trim();
      const next = await api.saveConfig({
        relayUrl: relayUrlDraft().trim() || null,
        ...(clearSecretPending()
          ? { relaySecret: null }
          : trimmedSecret.length > 0
            ? { relaySecret: trimmedSecret }
            : {}),
        pwaBaseUrl: pwaBaseUrlDraft().trim() || null,
        hostName: hostNameDraft().trim() || null,
        notifications: {
          enabled: notificationsEnabledDraft(),
          desktopQuietWindowSec: parseQuietSeconds(quietWindowSecDraft()),
          ntfyUrl: ntfyUrlDraft().trim() || null,
          ...(clearNtfyTokenPending()
            ? { ntfyToken: null }
            : trimmedNtfyToken.length > 0
              ? { ntfyToken: trimmedNtfyToken }
              : {}),
          barkUrl: barkUrlDraft().trim() || null,
          imFallbackEnabled: imFallbackEnabledDraft(),
        },
      });
      applyStatus(next, true);
      setNoticeMessage(t("phoneRemote.configSaved"));
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : t("phoneRemote.errorFallback"));
    } finally {
      setSaving(false);
    }
  };

  const handleTestRelay = async (): Promise<void> => {
    const api = resolveApi();
    const relayUrl = relayUrlDraft().trim();
    if (!api || testing() || !relayUrl) return;
    setTesting(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    setTestResult(null);
    try {
      const trimmedSecret = relaySecretDraft().trim();
      const result = await api.testRelay({
        relayUrl,
        ...(clearSecretPending()
          ? { relaySecret: null }
          : trimmedSecret.length > 0
            ? { relaySecret: trimmedSecret }
            : {}),
      });
      setTestResult(result);
    } catch (error) {
      setTestResult({
        ok: false,
        latencyMs: null,
        node: null,
        error: error instanceof Error ? error.message : t("phoneRemote.errorFallback"),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSendTestNotification = async (): Promise<void> => {
    const api = resolveApi();
    if (!api || testingNotification()) return;
    setTestingNotification(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    setTestNotificationResult(null);
    try {
      const result = await api.sendTestNotification();
      setTestNotificationResult(result);
    } catch (error) {
      setTestNotificationResult({
        ok: false,
        deliveredChannels: [],
        error: error instanceof Error ? error.message : t("phoneRemote.errorFallback"),
      });
    } finally {
      setTestingNotification(false);
    }
  };

  const handleStartPairing = async (): Promise<void> => {
    const api = resolveApi();
    if (!api || startingPairing()) return;
    setStartingPairing(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const pairing = await api.startPairing();
      const current = status();
      if (current) {
        setStatus({ ...current, pairing });
      }
      setNowMs(Date.now());
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : t("phoneRemote.errorFallback"));
    } finally {
      setStartingPairing(false);
    }
  };

  const handleCancelPairing = async (): Promise<void> => {
    const api = resolveApi();
    if (!api) return;
    setErrorMessage(null);
    try {
      const next = await api.cancelPairing();
      applyStatus(next, false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : t("phoneRemote.errorFallback"));
    }
  };

  const handleRevokeDevice = async (deviceId: string): Promise<void> => {
    const api = resolveApi();
    if (!api || revokingId()) return;
    setRevokingId(deviceId);
    setErrorMessage(null);
    try {
      const next = await api.revokeDevice({ deviceId });
      applyStatus(next, false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : t("phoneRemote.errorFallback"));
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeAll = async (): Promise<void> => {
    const api = resolveApi();
    if (!api || revokingAll()) return;
    setRevokingAll(true);
    setErrorMessage(null);
    try {
      const next = await api.revokeAllDevices();
      applyStatus(next, false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : t("phoneRemote.errorFallback"));
    } finally {
      setRevokingAll(false);
    }
  };

  const copyText = async (value: string, target: "pair" | "lan"): Promise<void> => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedTarget(target);
      if (copyResetTimer !== null) clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        setCopiedTarget(null);
      }, 2_000);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  return (
    <SettingsSection title={t("phoneRemote.title")} description={t("phoneRemote.subtitle")}>
      <Show when={!loading()} fallback={<Spinner size="sm" />}>
        <Show when={status()}>
          {(current) => (
            <div class="phone-remote-stack">
              <SwitchField
                label={t("phoneRemote.enableLabel")}
                description={t("phoneRemote.enableDescription")}
                checked={current().config.enabled}
                disabled={toggling()}
                onChange={(checked) => void handleToggleEnabled(checked)}
              />

              <Show when={errorMessage()}>
                {(message) => (
                  <Alert tone="danger">
                    <AlertContent>
                      <AlertDescription>{message()}</AlertDescription>
                    </AlertContent>
                  </Alert>
                )}
              </Show>

              <Show when={noticeMessage()}>
                {(message) => (
                  <Alert tone="success">
                    <AlertContent>
                      <AlertDescription>{message()}</AlertDescription>
                    </AlertContent>
                  </Alert>
                )}
              </Show>

              <div class="phone-remote-status-strip">
                <div class="phone-remote-status-row">
                  <span class="phone-remote-status-label">
                    <Wifi size={14} aria-hidden="true" />
                    <span>{t("phoneRemote.statusLan")}</span>
                  </span>
                  <div class="phone-remote-status-value">
                    <Show
                      when={current().lanUrl}
                      fallback={<Badge variant="secondary">{t("phoneRemote.statusLanOff")}</Badge>}
                    >
                      {(lanUrl) => (
                        <>
                          <span class="phone-remote-mono">{lanUrl()}</span>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => void copyText(lanUrl(), "lan")}
                            aria-label={t("phoneRemote.copyLanUrl")}
                          >
                            <Show when={copiedTarget() === "lan"} fallback={<Copy size={12} aria-hidden="true" />}>
                              <Check size={12} aria-hidden="true" />
                            </Show>
                          </Button>
                        </>
                      )}
                    </Show>
                  </div>
                </div>

                <div class="phone-remote-status-row">
                  <span class="phone-remote-status-label">
                    <Radio size={14} aria-hidden="true" />
                    <span>{t("phoneRemote.statusRelay")}</span>
                  </span>
                  <div class="phone-remote-status-value">
                    <Badge variant={relayBadgeVariant(current().relayState)}>
                      {t(relayStateMessageKey(current().relayState))}
                    </Badge>
                    <Show when={current().relayError}>
                      {(detail) => (
                        <Text variant="caption" tone="danger">
                          {detail()}
                        </Text>
                      )}
                    </Show>
                  </div>
                </div>

                <Show when={current().keyFingerprint}>
                  {(fingerprint) => (
                    <div class="phone-remote-status-row">
                      <span class="phone-remote-status-label">
                        <ShieldCheck size={14} aria-hidden="true" />
                        <span>{t("phoneRemote.statusFingerprint")}</span>
                      </span>
                      <span class="phone-remote-mono">{fingerprint()}</span>
                    </div>
                  )}
                </Show>
              </div>

              <div class="phone-remote-subsection">
                <Heading as="h4" size="sm">
                  {t("phoneRemote.configTitle")}
                </Heading>

                <div class="phone-remote-form-grid">
                  <Field label={t("phoneRemote.relayUrlLabel")} description={t("phoneRemote.relayUrlHint")}>
                    <Input
                      type="url"
                      value={relayUrlDraft()}
                      placeholder={t("phoneRemote.relayUrlPlaceholder")}
                      onValueChange={(value) => {
                        setRelayUrlDraft(value);
                        setTestResult(null);
                      }}
                    />
                  </Field>

                  <Field label={t("phoneRemote.relaySecretLabel")} description={t("phoneRemote.relaySecretHint")}>
                    <div class="phone-remote-secret-row">
                      <Input
                        class="phone-remote-secret-input"
                        type="password"
                        autocomplete="off"
                        value={relaySecretDraft()}
                        placeholder={
                          current().config.hasRelaySecret && !clearSecretPending()
                            ? t("phoneRemote.relaySecretSavedPlaceholder")
                            : t("phoneRemote.relaySecretPlaceholder")
                        }
                        onValueChange={(value) => {
                          setRelaySecretDraft(value);
                          if (value.trim().length > 0) setClearSecretPending(false);
                          setTestResult(null);
                        }}
                      />
                      <Show when={current().config.hasRelaySecret && !clearSecretPending()}>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setRelaySecretDraft("");
                            setClearSecretPending(true);
                          }}
                        >
                          {t("phoneRemote.clearSecret")}
                        </Button>
                      </Show>
                    </div>
                  </Field>

                  <Field label={t("phoneRemote.pwaBaseUrlLabel")} description={t("phoneRemote.pwaBaseUrlHint")}>
                    <Input
                      type="url"
                      value={pwaBaseUrlDraft()}
                      placeholder={t("phoneRemote.pwaBaseUrlPlaceholder")}
                      onValueChange={(value) => setPwaBaseUrlDraft(value)}
                    />
                  </Field>

                  <Field label={t("phoneRemote.hostNameLabel")}>
                    <Input
                      type="text"
                      value={hostNameDraft()}
                      placeholder={t("phoneRemote.hostNamePlaceholder")}
                      onValueChange={(value) => setHostNameDraft(value)}
                    />
                  </Field>
                </div>

                <div class="phone-remote-actions">
                  <Button
                    size="sm"
                    disabled={!isDirty() || saving()}
                    loading={saving()}
                    loadingLabel={t("phoneRemote.savingConfig")}
                    onClick={() => void handleSaveConfig()}
                  >
                    {t("phoneRemote.saveConfig")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!relayUrlDraft().trim() || testing()}
                    loading={testing()}
                    loadingLabel={t("phoneRemote.testingRelay")}
                    onClick={() => void handleTestRelay()}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    <span>{t("phoneRemote.testRelay")}</span>
                  </Button>
                </div>

                <Show when={testResult()}>
                  {(result) => (
                    <Alert tone={result().ok ? "success" : "danger"}>
                      <AlertContent>
                        <AlertDescription>
                          {result().ok
                            ? result().node
                              ? t("phoneRemote.testRelayOk", {
                                  node: result().node ?? "",
                                  latencyMs: String(result().latencyMs ?? 0),
                                })
                              : t("phoneRemote.testRelayOkUnnamed", {
                                  latencyMs: String(result().latencyMs ?? 0),
                                })
                            : t("phoneRemote.testRelayFailed", {
                                error: result().error ?? t("phoneRemote.errorFallback"),
                              })}
                        </AlertDescription>
                      </AlertContent>
                    </Alert>
                  )}
                </Show>
              </div>

              <div class="phone-remote-subsection">
                <div class="phone-remote-subsection-header">
                  <div class="phone-remote-subsection-intro">
                    <Heading as="h4" size="sm">
                      {t("phoneRemote.pairingTitle")}
                    </Heading>
                    <Text variant="caption" tone="muted">
                      {t("phoneRemote.pairingDescription")}
                    </Text>
                  </div>
                  <Show when={!current().pairing}>
                    <Button
                      size="sm"
                      disabled={!current().config.enabled || startingPairing()}
                      loading={startingPairing()}
                      loadingLabel={t("phoneRemote.startingPairing")}
                      onClick={() => void handleStartPairing()}
                    >
                      <QrCodeIcon size={14} aria-hidden="true" />
                      <span>{t("phoneRemote.startPairing")}</span>
                    </Button>
                  </Show>
                </div>

                <Show when={current().pairing}>
                  {(pairing) => (
                    <div class="phone-remote-pairing-panel">
                      <div class="phone-remote-qr-frame">
                        <QrCode value={pairing().qrUrl} size={172} label={t("phoneRemote.qrLabel")} />
                      </div>
                      <div class="phone-remote-pairing-details">
                        <Text variant="caption" tone="muted">
                          {t("phoneRemote.shortCodeLabel")}
                        </Text>
                        <div class="phone-remote-code-tiles">
                          <For each={[...pairing().pairingCode]}>
                            {(char) =>
                              char === "-" ? (
                                <span class="phone-remote-code-separator" aria-hidden="true">
                                  -
                                </span>
                              ) : (
                                <span class="phone-remote-code-tile">{char}</span>
                              )
                            }
                          </For>
                        </div>
                        <Show when={current().keyFingerprint}>
                          {(fingerprint) => (
                            <Text variant="caption" tone="muted" class="phone-remote-mono">
                              {t("phoneRemote.pairingFingerprint", { fingerprint: fingerprint() })}
                            </Text>
                          )}
                        </Show>
                        <Text variant="caption" tone="muted">
                          {t("phoneRemote.expiresIn", { seconds: String(countdownSeconds()) })}
                        </Text>
                        <div class="phone-remote-actions">
                          <Button size="sm" variant="outline" onClick={() => void copyText(pairing().qrUrl, "pair")}>
                            <Show when={copiedTarget() === "pair"} fallback={<Copy size={14} aria-hidden="true" />}>
                              <Check size={14} aria-hidden="true" />
                            </Show>
                            <span>
                              {copiedTarget() === "pair" ? t("phoneRemote.copied") : t("phoneRemote.copyWebLink")}
                            </span>
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => void handleCancelPairing()}>
                            <X size={14} aria-hidden="true" />
                            <span>{t("phoneRemote.cancelPairing")}</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </Show>
              </div>

              <div class="phone-remote-subsection">
                <div class="phone-remote-subsection-header">
                  <div class="phone-remote-device-meta">
                    <Heading as="h4" size="sm">
                      {t("phoneRemote.devicesTitle")}
                    </Heading>
                    <Badge variant="secondary">
                      {t("phoneRemote.devicesCount", { count: String(current().devices.length) })}
                    </Badge>
                  </div>
                  <Show when={current().devices.length > 0}>
                    <Button
                      size="xs"
                      variant="destructive-ghost"
                      loading={revokingAll()}
                      onClick={() => void handleRevokeAll()}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                      <span>{t("phoneRemote.revokeAll")}</span>
                    </Button>
                  </Show>
                </div>

                <Text variant="caption" tone="muted">
                  {t("phoneRemote.browserAutoRevokeHint")}
                </Text>

                <Show
                  when={current().devices.length > 0}
                  fallback={
                    <div class="phone-remote-empty">
                      <Smartphone size={16} aria-hidden="true" />
                      <Text variant="caption" tone="muted">
                        {t("phoneRemote.devicesEmpty")}
                      </Text>
                    </div>
                  }
                >
                  <ItemGroup>
                    <For each={current().devices}>
                      {(device) => (
                        <Item size="compact">
                          <ItemMedia>
                            {device.deviceType === "browser" ? (
                              <Globe2 size={16} aria-hidden="true" />
                            ) : device.deviceType === "desktop" ? (
                              <Monitor size={16} aria-hidden="true" />
                            ) : (
                              <Smartphone size={16} aria-hidden="true" />
                            )}
                          </ItemMedia>
                          <ItemContent>
                            <ItemTitle>
                              <span class="phone-remote-device-meta">
                                <span>{device.name}</span>
                                <Show when={device.deviceType}>
                                  {(type) => (
                                    <Badge variant={type() === "browser" ? "primary-light" : "secondary"}>
                                      {t(deviceTypeBadgeKey(type()))}
                                    </Badge>
                                  )}
                                </Show>
                                <Show when={device.persistence === "temporary"}>
                                  <Badge variant="warning-light">{t("phoneRemote.devicePersistence.temporary")}</Badge>
                                </Show>
                                <Badge variant={device.connected ? "success-light" : "secondary"}>
                                  {device.connected ? t("phoneRemote.deviceOnline") : t("phoneRemote.deviceOffline")}
                                </Badge>
                                <Show when={device.lastRoute}>
                                  {(route) => (
                                    <Badge variant="info-light">
                                      {route() === "lan" ? t("phoneRemote.routeLan") : t("phoneRemote.routeRelay")}
                                    </Badge>
                                  )}
                                </Show>
                              </span>
                            </ItemTitle>
                            <ItemDescription>
                              {device.lastSeenAt
                                ? t("phoneRemote.lastSeen", { time: formatDeviceTimestamp(device.lastSeenAt) })
                                : t("phoneRemote.pairedAt", { time: formatDeviceTimestamp(device.pairedAt) })}
                            </ItemDescription>
                          </ItemContent>
                          <ItemActions>
                            <Button
                              size="xs"
                              variant="destructive-ghost"
                              loading={revokingId() === device.id}
                              onClick={() => void handleRevokeDevice(device.id)}
                            >
                              <Trash2 size={12} aria-hidden="true" />
                              <span>{t("phoneRemote.revokeDevice")}</span>
                            </Button>
                          </ItemActions>
                        </Item>
                      )}
                    </For>
                  </ItemGroup>
                </Show>
              </div>

              <div class="phone-remote-subsection">
                <div class="phone-remote-subsection-intro">
                  <Heading as="h4" size="sm">
                    {t("phoneRemote.notifications.title")}
                  </Heading>
                  <Text variant="caption" tone="muted">
                    {t("phoneRemote.notifications.description")}
                  </Text>
                </div>

                <SwitchField
                  label={t("phoneRemote.notifications.enableLabel")}
                  description={t("phoneRemote.notifications.enableDescription")}
                  checked={notificationsEnabledDraft()}
                  onChange={(checked) => {
                    setNotificationsEnabledDraft(checked);
                    setTestNotificationResult(null);
                  }}
                />

                <div class="phone-remote-form-grid">
                  <Field
                    label={t("phoneRemote.notifications.quietWindowLabel")}
                    description={t("phoneRemote.notifications.quietWindowHint")}
                  >
                    <Input
                      class="phone-remote-quiet-input"
                      type="number"
                      min="0"
                      max="600"
                      value={quietWindowSecDraft()}
                      onValueChange={(value) => setQuietWindowSecDraft(value)}
                    />
                  </Field>

                  <SwitchField
                    label={t("phoneRemote.notifications.imFallbackLabel")}
                    description={t("phoneRemote.notifications.imFallbackDescription")}
                    checked={imFallbackEnabledDraft()}
                    onChange={(checked) => setImFallbackEnabledDraft(checked)}
                  />

                  <Field label={t("phoneRemote.notifications.ntfyUrlLabel")}>
                    <Input
                      type="url"
                      value={ntfyUrlDraft()}
                      placeholder={t("phoneRemote.notifications.ntfyUrlPlaceholder")}
                      onValueChange={(value) => {
                        setNtfyUrlDraft(value);
                        setTestNotificationResult(null);
                      }}
                    />
                  </Field>

                  <Field label={t("phoneRemote.notifications.ntfyTokenLabel")}>
                    <div class="phone-remote-secret-row">
                      <Input
                        class="phone-remote-secret-input"
                        type="password"
                        autocomplete="off"
                        value={ntfyTokenDraft()}
                        placeholder={
                          current().config.notifications?.hasNtfyToken && !clearNtfyTokenPending()
                            ? t("phoneRemote.notifications.ntfyTokenSavedPlaceholder")
                            : t("phoneRemote.notifications.ntfyTokenPlaceholder")
                        }
                        onValueChange={(value) => {
                          setNtfyTokenDraft(value);
                          if (value.trim().length > 0) setClearNtfyTokenPending(false);
                          setTestNotificationResult(null);
                        }}
                      />
                      <Show when={current().config.notifications?.hasNtfyToken && !clearNtfyTokenPending()}>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setNtfyTokenDraft("");
                            setClearNtfyTokenPending(true);
                          }}
                        >
                          {t("phoneRemote.notifications.clearNtfyToken")}
                        </Button>
                      </Show>
                    </div>
                  </Field>

                  <Field label={t("phoneRemote.notifications.barkUrlLabel")}>
                    <Input
                      type="url"
                      value={barkUrlDraft()}
                      placeholder={t("phoneRemote.notifications.barkUrlPlaceholder")}
                      onValueChange={(value) => {
                        setBarkUrlDraft(value);
                        setTestNotificationResult(null);
                      }}
                    />
                  </Field>
                </div>

                <div class="phone-remote-actions">
                  <Show when={isNotificationsDirty()}>
                    <Button
                      size="sm"
                      disabled={saving()}
                      loading={saving()}
                      loadingLabel={t("phoneRemote.savingConfig")}
                      onClick={() => void handleSaveConfig()}
                    >
                      {t("phoneRemote.saveConfig")}
                    </Button>
                  </Show>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={testingNotification()}
                    loading={testingNotification()}
                    loadingLabel={t("phoneRemote.notifications.testingAction")}
                    onClick={() => void handleSendTestNotification()}
                  >
                    <Bell size={14} aria-hidden="true" />
                    <span>{t("phoneRemote.notifications.testAction")}</span>
                  </Button>
                </div>

                <Show when={testNotificationResult()}>
                  {(result) => (
                    <Alert
                      tone={!result().ok ? "danger" : result().deliveredChannels.length > 0 ? "success" : "warning"}
                    >
                      <AlertContent>
                        <AlertDescription>
                          {!result().ok
                            ? t("phoneRemote.notifications.testFailed", {
                                error: result().error ?? t("phoneRemote.errorFallback"),
                              })
                            : result().deliveredChannels.length > 0
                              ? t("phoneRemote.notifications.testSuccess", {
                                  channels: result().deliveredChannels.join(", "),
                                })
                              : t("phoneRemote.notifications.testEmpty")}
                        </AlertDescription>
                      </AlertContent>
                    </Alert>
                  )}
                </Show>
              </div>
            </div>
          )}
        </Show>
      </Show>
    </SettingsSection>
  );
}
