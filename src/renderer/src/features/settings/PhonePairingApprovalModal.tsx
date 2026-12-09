import type {
  PhoneRemoteDeviceType,
  PhoneRemotePendingPairingApproval,
  PhoneRemoteStatus,
} from "@crewbot/contracts/ipc";
import { Alert, AlertContent, AlertDescription, Badge, Button, Clock3, Dialog, ShieldCheck, Text } from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { getDesktopPhoneRemoteApi, type PhoneRemoteApi } from "./phone-remote-port";
import "./phone-remote-settings.css";

export interface PhonePairingApprovalModalProps {
  api?: PhoneRemoteApi;
}

function deviceTypeMessageKey(deviceType: PhoneRemoteDeviceType) {
  switch (deviceType) {
    case "browser":
      return "phoneRemote.deviceType.browser" as const;
    case "desktop":
      return "phoneRemote.deviceType.desktop" as const;
    default:
      return "phoneRemote.deviceType.mobile" as const;
  }
}

function computeRemainingSeconds(expiresAt: string | null, nowMs: number): number {
  if (!expiresAt) return 0;
  const diff = Date.parse(expiresAt) - nowMs;
  return Number.isFinite(diff) ? Math.max(0, Math.ceil(diff / 1_000)) : 0;
}

export function PhonePairingApprovalModal(props: PhonePairingApprovalModalProps = {}): JSX.Element {
  const { t } = useText();
  const resolveApi = (): PhoneRemoteApi | null => props.api ?? getDesktopPhoneRemoteApi();

  const [status, setStatus] = createSignal<PhoneRemoteStatus | null>(null);
  const [nowMs, setNowMs] = createSignal(Date.now());
  const [submitting, setSubmitting] = createSignal<"allow" | "reject" | null>(null);
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null);

  const pending = createMemo<PhoneRemotePendingPairingApproval | null>(() => status()?.pendingPairingApproval ?? null);

  createEffect(
    () => resolveApi(),
    (api) => {
      if (!api) return;
      let active = true;
      let receivedPush = false;
      const unsubscribe = api.onStatusChanged((next) => {
        if (!active) return;
        receivedPush = true;
        setStatus(next);
        if (!next.pendingPairingApproval) {
          setErrorMessage(null);
        }
      });

      void api
        .getStatus()
        .then((initial) => {
          if (active && !receivedPush) setStatus(initial);
        })
        .catch(() => undefined);

      return () => {
        active = false;
        unsubscribe();
      };
    },
  );

  createEffect(
    () => pending()?.requestId ?? null,
    (requestId) => {
      setErrorMessage(null);
      if (!requestId) return;
      setNowMs(Date.now());
      const timer = setInterval(() => {
        setNowMs(Date.now());
      }, 1_000);
      return () => clearInterval(timer);
    },
  );

  const secondsLeft = createMemo(() => computeRemainingSeconds(pending()?.expiresAt ?? null, nowMs()));

  async function handleDecision(decision: "allow" | "reject"): Promise<void> {
    const api = resolveApi();
    const request = pending();
    if (!api || !request || submitting() !== null) return;
    setSubmitting(decision);
    setErrorMessage(null);
    try {
      const next =
        decision === "allow"
          ? await api.approvePairingRequest({ requestId: request.requestId })
          : await api.rejectPairingRequest({ requestId: request.requestId });
      setStatus(next);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : t("phoneRemote.errorFallback"));
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <Dialog.Root
      open={pending() !== null}
      onOpenChange={(open) => {
        if (!open && submitting() === null) {
          void handleDecision("reject");
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="phone-remote-approval-overlay">
          <Dialog.Content class="phone-remote-approval-dialog" onInteractOutside={(event) => event.preventDefault()}>
            <Show when={pending()}>
              {(request) => {
                const deviceTypeLabel = () => t(deviceTypeMessageKey(request().deviceType));
                return (
                  <div class="phone-remote-approval-body">
                    <header class="phone-remote-approval-header">
                      <span class="phone-remote-approval-icon" aria-hidden="true">
                        <ShieldCheck size={20} />
                      </span>
                      <div class="phone-remote-approval-heading">
                        <Dialog.Title as="h2" class="phone-remote-approval-title">
                          {t("phoneRemote.approvalModal.title")}
                        </Dialog.Title>
                        <Dialog.Description class="phone-remote-approval-summary">
                          {t("phoneRemote.approvalModal.summary", {
                            deviceType: deviceTypeLabel(),
                            clientOs: request().clientOs,
                            fingerprint: request().fingerprint,
                          })}
                        </Dialog.Description>
                      </div>
                    </header>

                    <div class="phone-remote-approval-meta-row">
                      <Text variant="caption" tone="muted">
                        {t("phoneRemote.approvalModal.deviceLabel")}
                      </Text>
                      <div class="phone-remote-device-meta">
                        <Text as="strong" variant="label">
                          {request().deviceName}
                        </Text>
                        <Badge variant={request().deviceType === "browser" ? "primary-light" : "secondary"}>
                          {deviceTypeLabel()}
                        </Badge>
                        <Badge variant="secondary">{request().clientOs}</Badge>
                      </div>
                    </div>

                    <div class="phone-remote-approval-sas-box">
                      <Text variant="caption" tone="secondary">
                        {t("phoneRemote.approvalModal.fingerprintLabel")}
                      </Text>
                      <div class="phone-remote-approval-sas">{request().fingerprint}</div>
                      <Text variant="caption" tone="muted">
                        {t("phoneRemote.approvalModal.fingerprintHint")}
                      </Text>
                    </div>

                    <div class="phone-remote-approval-countdown">
                      <Clock3 size={14} aria-hidden="true" />
                      <Text variant="caption" tone="muted">
                        {t("phoneRemote.approvalModal.expiresIn", { seconds: String(secondsLeft()) })}
                      </Text>
                    </div>

                    <Show when={errorMessage()}>
                      {(message) => (
                        <Alert tone="danger" role="alert">
                          <AlertContent>
                            <AlertDescription>{message()}</AlertDescription>
                          </AlertContent>
                        </Alert>
                      )}
                    </Show>

                    <footer class="phone-remote-approval-actions">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={submitting() !== null}
                        loading={submitting() === "reject"}
                        onClick={() => void handleDecision("reject")}
                      >
                        {t("phoneRemote.approvalModal.reject")}
                      </Button>
                      <Button
                        type="button"
                        variant="default"
                        disabled={submitting() !== null}
                        loading={submitting() === "allow"}
                        onClick={() => void handleDecision("allow")}
                      >
                        {t("phoneRemote.approvalModal.allow")}
                      </Button>
                    </footer>
                  </div>
                );
              }}
            </Show>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
