import { DINGTALK_DEVELOPER_CONSOLE_URL } from "@crewbot/contracts/dingtalk-app";
import type { DingTalkOverview, MessagingDesktopApi } from "@crewbot/contracts/ipc";
import { currentText } from "@crewbot/ui/text";
import { createSignal, untrack } from "solid-js";
import {
  type ConnectorAnalyticsAction,
  type ConnectorController,
  createConnectorActions,
  type MessagingConnectorOptions,
} from "./connector-controller";
import { type ConnectorQrPort, createConnectorQrOnboarding, localConnectorQrPort } from "./connector-qr-controller";

/** The DingTalk requests of this computer. Only this computer runs an app's Stream connection. */
export type DingTalkPort = Pick<
  MessagingDesktopApi,
  | "getDingTalkOverview"
  | "connectDingTalkApp"
  | "disconnectDingTalkApp"
  | "reconnectDingTalkApp"
  | "setDingTalkEnabled"
  | "addDingTalkOrchestrator"
> & {
  /** Opens a page in the user's browser. */
  openPage: (url: string) => Promise<void>;
  /** Local-only direct-HTTPS QR onboarding IPC; absent on Web/remote clients. */
  qr?: ConnectorQrPort | undefined;
};

/** This computer's DingTalk, through main. Read on each call: tests and stories replace `window.crewbot`. */
export const dingtalkPort = (): DingTalkPort => ({
  getDingTalkOverview: () => window.crewbot.messaging.getDingTalkOverview(),
  connectDingTalkApp: (input) => window.crewbot.messaging.connectDingTalkApp(input),
  disconnectDingTalkApp: (input) => window.crewbot.messaging.disconnectDingTalkApp(input),
  reconnectDingTalkApp: (input) => window.crewbot.messaging.reconnectDingTalkApp(input),
  setDingTalkEnabled: (input) => window.crewbot.messaging.setDingTalkEnabled(input),
  addDingTalkOrchestrator: (input) => window.crewbot.messaging.addDingTalkOrchestrator(input),
  openPage: async (url) => {
    await window.crewbot.openUrl(url);
  },
  qr: localConnectorQrPort(),
});

/** How often a page reads the apps while it shows: a connection changes state on its own. */
const POLL_MS = 3_000;

/** The DingTalk apps of this computer. Main sends no event for an app, so a page that shows them calls `watch`. */
export function createDingTalkConnector(
  port: () => DingTalkPort,
  options: MessagingConnectorOptions,
): ConnectorController {
  const [loaded, setLoaded] = createSignal<{ overview: DingTalkOverview | null; error: string | null } | null>(null);
  const overview = () => loaded()?.overview ?? null;
  const actions = createConnectorActions("connector.dingtalk.actionFailed", "dingtalk");
  let reads = 0;

  const reload = () => {
    const read = ++reads;
    void port()
      .getDingTalkOverview()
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
  const qrOnboarding = createConnectorQrOnboarding("dingtalk", () => port().qr, {
    reload,
    disposed: actions.disposed,
  });

  const connections = () => overview()?.connections ?? [];
  return {
    id: "dingtalk",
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
      id: "dingtalk",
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
                return port().connectDingTalkApp(input);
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
        onDisconnectApp: (workspaceId) => run(() => port().disconnectDingTalkApp({ workspaceId }), "disconnected"),
        onDisconnectAll: () => {
          const workspaceIds = untrack(connections).map((connection) => connection.workspaceId);
          run(async () => {
            for (const workspaceId of workspaceIds) await port().disconnectDingTalkApp({ workspaceId });
          }, "disconnected");
        },
        onReconnect: (workspaceId) => run(() => port().reconnectDingTalkApp({ workspaceId }), "connect_started"),
        onSetEnabled: (workspaceId, enabled) =>
          run(() => port().setDingTalkEnabled({ workspaceId, enabled }), enabled ? "enabled" : "disabled"),
        onAddOrchestrator: (choice) =>
          run(async () => {
            const { sectionId } = await port().addDingTalkOrchestrator({ ...(choice ?? {}) });
            if (sectionId) options.onOrchestratorSection?.(sectionId);
          }),
        onOpenConsole: () => {
          void port()
            .openPage(DINGTALK_DEVELOPER_CONSOLE_URL)
            .catch(() => undefined);
        },
      },
    },
  };
}
