import type {
  ConnectorQrPlatform,
  ConnectorQrState,
  FeishuQrDomain,
  MessagingDesktopApi,
} from "@crewbot/contracts/ipc";
import { type ChannelQrOnboarding, CONNECTOR_QR_IDLE } from "@crewbot/ui/features/connectors/ConnectorDetailPanel";
import { currentText } from "@crewbot/ui/text";
import { createSignal, onCleanup, untrack } from "solid-js";

/** Local-only QR onboarding IPC methods on `window.crewbot.messaging`. */
export type ConnectorQrPort = Pick<
  MessagingDesktopApi,
  "startConnectorQrOnboarding" | "getConnectorQrState" | "cancelConnectorQrOnboarding"
>;

/** Reads the local QR onboarding IPC methods when available on this desktop host; absent on Web/remote. */
export function localConnectorQrPort(): ConnectorQrPort | undefined {
  const messaging = window.crewbot?.messaging;
  if (
    !messaging ||
    typeof messaging.startConnectorQrOnboarding !== "function" ||
    typeof messaging.getConnectorQrState !== "function" ||
    typeof messaging.cancelConnectorQrOnboarding !== "function"
  ) {
    return undefined;
  }
  return {
    startConnectorQrOnboarding: (input) => messaging.startConnectorQrOnboarding(input),
    getConnectorQrState: () => messaging.getConnectorQrState(),
    cancelConnectorQrOnboarding: () => messaging.cancelConnectorQrOnboarding(),
  };
}

const QR_POLL_MS = 1_000;

function isPollingStatus(status: ConnectorQrState["status"]): boolean {
  return status === "starting" || status === "waiting" || status === "connecting";
}

/**
 * Polls the main process's local QR onboarding session for one IM platform while its connect dialog
 * is open. Mirrors `createWhatsAppConnector`'s polling lifecycle and cleans up on cancel or disposal.
 */
export function createConnectorQrOnboarding(
  platform: ConnectorQrPlatform,
  readPort: () => ConnectorQrPort | undefined,
  options: { reload: () => void; disposed: () => boolean },
): () => ChannelQrOnboarding | undefined {
  const [state, setState] = createSignal<ConnectorQrState>(CONNECTOR_QR_IDLE);
  let attempt = 0;
  let started = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  const stopPolling = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  onCleanup(() => {
    stopPolling();
    if (started && untrack(state).status !== "connected") {
      started = false;
      void readPort()
        ?.cancelConnectorQrOnboarding()
        .catch(() => undefined);
    }
  });

  const applyState = (next: ConnectorQrState, current: number) => {
    if (options.disposed() || current !== attempt) return;
    if (next.platform !== null && next.platform !== platform) return;
    setState(next);
    if (isPollingStatus(next.status)) return;
    stopPolling();
    if (next.status === "connected") {
      started = false;
      options.reload();
    }
  };

  const start = (input?: { feishuDomain?: FeishuQrDomain }) => {
    const port = readPort();
    if (!port) return;
    const current = ++attempt;
    stopPolling();
    started = true;
    setState({
      ...CONNECTOR_QR_IDLE,
      platform,
      status: "starting",
    });
    void port
      .startConnectorQrOnboarding({
        platform,
        ...(input?.feishuDomain ? { feishuDomain: input.feishuDomain } : {}),
      })
      .then((next) => {
        applyState(next, current);
        if (options.disposed() || current !== attempt || !isPollingStatus(next.status)) return;
        timer = setInterval(() => {
          const livePort = readPort();
          if (!livePort) {
            stopPolling();
            return;
          }
          void livePort.getConnectorQrState().then(
            (polled) => applyState(polled, current),
            () => undefined,
          );
        }, QR_POLL_MS);
      })
      .catch((error: unknown) => {
        if (options.disposed() || current !== attempt) return;
        stopPolling();
        const { t, errorMessage } = currentText();
        setState({
          ...CONNECTOR_QR_IDLE,
          platform,
          status: "failed",
          error: errorMessage(error, t("connector.qr.failedFallback")),
        });
      });
  };

  const cancel = () => {
    attempt += 1;
    stopPolling();
    const status = untrack(state).status;
    setState(CONNECTOR_QR_IDLE);
    if (!started) return;
    started = false;
    if (status !== "connected") {
      void readPort()
        ?.cancelConnectorQrOnboarding()
        .catch(() => undefined);
    }
  };

  const controller: ChannelQrOnboarding = {
    get state() {
      return state();
    },
    onStart: start,
    onCancel: cancel,
  };

  return () => (readPort() ? controller : undefined);
}
