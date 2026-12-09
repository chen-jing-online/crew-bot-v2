import type { MessagingDesktopApi, QQOverview } from "@crewbot/contracts/ipc";
import { QQ_DEVELOPER_CONSOLE_URL } from "@crewbot/contracts/qq-app";
import { currentText } from "@crewbot/ui/text";
import { createSignal, untrack } from "solid-js";
import {
  type ConnectorAnalyticsAction,
  type ConnectorController,
  createConnectorActions,
  type MessagingConnectorOptions,
} from "./connector-controller";
import { type ConnectorQrPort, createConnectorQrOnboarding, localConnectorQrPort } from "./connector-qr-controller";

/** The QQ requests of this computer. Only this computer runs a robot's gateway connection. */
export type QQPort = Pick<
  MessagingDesktopApi,
  "getQQOverview" | "connectQQRobot" | "disconnectQQRobot" | "reconnectQQRobot" | "setQQEnabled" | "addQQOrchestrator"
> & {
  /** Opens a page in the user's browser. */
  openPage: (url: string) => Promise<void>;
  /** Local-only direct-HTTPS QR onboarding IPC; absent on Web/remote clients. */
  qr?: ConnectorQrPort | undefined;
};

/** This computer's QQ, through main. Read on each call: tests and stories replace `window.crewbot`. */
export const qqPort = (): QQPort => ({
  getQQOverview: () => window.crewbot.messaging.getQQOverview(),
  connectQQRobot: (input) => window.crewbot.messaging.connectQQRobot(input),
  disconnectQQRobot: (input) => window.crewbot.messaging.disconnectQQRobot(input),
  reconnectQQRobot: (input) => window.crewbot.messaging.reconnectQQRobot(input),
  setQQEnabled: (input) => window.crewbot.messaging.setQQEnabled(input),
  addQQOrchestrator: (input) => window.crewbot.messaging.addQQOrchestrator(input),
  openPage: async (url) => {
    await window.crewbot.openUrl(url);
  },
  qr: localConnectorQrPort(),
});

/** How often a page reads the apps while it shows: a connection changes state on its own. */
const POLL_MS = 3_000;

/** The QQ apps of this computer. Main sends no event for an app, so a page that shows them calls `watch`. */
export function createQQConnector(port: () => QQPort, options: MessagingConnectorOptions): ConnectorController {
  const [loaded, setLoaded] = createSignal<{ overview: QQOverview | null; error: string | null } | null>(null);
  const overview = () => loaded()?.overview ?? null;
  const actions = createConnectorActions("connector.qq.actionFailed", "qq");
  let reads = 0;

  const reload = () => {
    const read = ++reads;
    void port()
      .getQQOverview()
      .then((next) => {
        if (actions.disposed() || read !== reads) return;
        setLoaded({ overview: next, error: null });
      })
      .catch((error: unknown) => {
        if (actions.disposed() || read !== reads) return;
        const { t, errorMessage } = currentText();
        setLoaded({ overview: untrack(overview), error: errorMessage(error, t("connector.readFailed")) });
      });
  };
  const run = (action: () => Promise<unknown>, track?: ConnectorAnalyticsAction) =>
    actions.run(action, { settled: reload, ...(track ? { track } : {}) });
  const qrOnboarding = createConnectorQrOnboarding("qq", () => port().qr, {
    reload,
    disposed: actions.disposed,
  });

  const connections = () => overview()?.connections ?? [];
  return {
    id: "qq",
    ready: () => loaded() !== null,
    available: () => true,
    busy: actions.busy,
    reload,
    watch: () => {
      reload();
      const timer = setInterval(reload, POLL_MS);
      return () => clearInterval(timer);
    },
    detail: {
      id: "qq",
      props: {
        get agents() {
          return options.agents();
        },
        get connections() {
          return connections();
        },
        get busy() {
          return actions.busy();
        },
        get models() {
          return options.models?.();
        },
        get qrOnboarding() {
          return qrOnboarding();
        },
        get loadError() {
          return loaded()?.error ?? null;
        },
        onRetry: reload,
        // The dialog shows its own wait; a failure shows the toast and keeps the dialog on the form.
        onConnectApp: (input) =>
          new Promise<boolean>((resolve) => {
            let ok = false;
            let started = false;
            actions.run(
              () => {
                started = true;
                return port().connectQQRobot(input);
              },
              {
                track: "connect_started",
                done: () => {
                  ok = true;
                },
                settled: () => {
                  reload();
                  resolve(ok);
                },
              },
            );
            // Another action runs: this one did not start.
            if (!started) resolve(false);
          }),
        onDisconnectApp: (workspaceId) => run(() => port().disconnectQQRobot({ workspaceId }), "disconnected"),
        onDisconnectAll: () => {
          const workspaceIds = untrack(connections).map((connection) => connection.workspaceId);
          run(async () => {
            for (const workspaceId of workspaceIds) await port().disconnectQQRobot({ workspaceId });
          }, "disconnected");
        },
        onReconnect: (workspaceId) => run(() => port().reconnectQQRobot({ workspaceId }), "connect_started"),
        onSetEnabled: (workspaceId, enabled) =>
          run(() => port().setQQEnabled({ workspaceId, enabled }), enabled ? "enabled" : "disabled"),
        onAddOrchestrator: (choice) =>
          run(async () => {
            const { sectionId } = await port().addQQOrchestrator({ ...(choice ?? {}) });
            if (sectionId) options.onOrchestratorSection?.(sectionId);
          }),
        onOpenConsole: () => {
          void port()
            .openPage(QQ_DEVELOPER_CONSOLE_URL)
            .catch(() => undefined);
        },
      },
    },
  };
}
