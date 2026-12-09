import type { ConnectQQRobotInput, MessagingConnection } from "@crewbot/contracts/ipc";
import { QQ_DEVELOPER_CONSOLE_URL, QQ_ORCHESTRATOR_AVATAR } from "@crewbot/contracts/qq-app";
import type { AppTextKey } from "@crewbot/i18n";
import { Button, ExternalLink, Field, Input, ItemGroup, SettingsSection } from "@crewbot/ui";
import { createEffect, createSignal, For, Match, onCleanup, Show, Switch, untrack } from "solid-js";
import { useText } from "../../text";
import { QQTile } from "./brand-marks";
import {
  type ChannelAgent,
  ChannelConnectChecklist,
  ChannelConnectionRow,
  ChannelDisconnectDialog,
  type ChannelOrchestratorChoice,
  type ChannelOrchestratorModels,
  ChannelOrchestratorSection,
  ChannelOrchestratorStep,
  ChannelPage,
  type ChannelState,
  type ChannelText,
  channelRowKind,
  messagingStateUnknown,
} from "./ChannelParts";
import {
  type ChannelConnectMode,
  ChannelConnectModeTabs,
  ChannelQrConnectView,
  ChannelQrFooterActions,
  type ChannelQrOnboarding,
} from "./ChannelQrConnectView";
import { type IntegrationPageSlots, Stepper, UNKNOWN_STATUS, WizardDialog, type WizardLink } from "./IntegrationLayout";

export type QQIntegrationAgent = ChannelAgent;
export type QQOrchestratorChoice = ChannelOrchestratorChoice;
export type QQOrchestratorModels = ChannelOrchestratorModels;

export interface QQIntegrationPanelProps extends IntegrationPageSlots {
  /** Every agent on this computer. */
  agents: QQIntegrationAgent[];
  /** The connected QQ apps. */
  connections: MessagingConnection[];
  /** True while an action runs. Every button waits for it. */
  busy: boolean;
  models?: QQOrchestratorModels | undefined;
  /** Resolves `true` when QQ accepted the credentials and the app is connected. */
  onConnectApp: (input: ConnectQQRobotInput) => Promise<boolean>;
  onDisconnectApp: (workspaceId: string) => void;
  /** Disconnects every app. */
  onDisconnectAll: () => void;
  onReconnect: (workspaceId: string) => void;
  onSetEnabled: (workspaceId: string, enabled: boolean) => void;
  onAddOrchestrator: (choice: QQOrchestratorChoice | null) => void;
  /** Opens the QQ developer console in the browser. */
  onOpenConsole?: (() => void) | undefined;
  /** Local desktop QR onboarding session and actions; absent on Web/remote clients. */
  qrOnboarding?: ChannelQrOnboarding | undefined;
  /** Why the last read of the apps failed. */
  loadError?: string | null | undefined;
  /** Reads the apps again. */
  onRetry?: (() => void) | undefined;
}

const QQ_TEXT = {
  title: "connector.qq.title",
  description: "connector.qq.description",
  connect: "connector.qq.connect",
  attentionTitle: "connector.qq.attentionTitle",
  attentionDescription: "connector.qq.attentionDescription",
  disconnectAllTitle: "connector.qq.disconnectAllTitle",
  disconnect: "connector.qq.disconnectApp",
  reconnect: "connector.qq.reconnect",
  pause: "connector.qq.pause",
  resume: "connector.qq.resume",
  rowAction: "connector.qq.rowAction",
  addAgent: "connector.qq.addAgent",
  orchestratorTitle: "connector.qq.orchestratorTitle",
  orchestratorDescription: "connector.qq.orchestratorDescription",
  orchestratorNone: "connector.qq.orchestratorNone",
  orchestratorNoneDescription: "connector.qq.orchestratorNoneDescription",
  note: "connector.qq.mentionNote",
  connectStepBrowser: "connector.qq.connectStepBrowser",
  connectStepAllow: "connector.qq.connectStepPick",
  connectStepReturn: "connector.qq.connectStepReturn",
  connectWaiting: "connector.qq.connectWaiting",
  orchestratorName: "connector.qq.orchestratorName",
  orchestratorRole: "connector.qq.orchestratorRole",
  orchestratorDoesReceive: "connector.qq.orchestratorDoesReceive",
  orchestratorDoesDelegate: "connector.qq.orchestratorDoesDelegate",
  orchestratorDoesAnswer: "connector.qq.orchestratorDoesAnswer",
  orchestratorModel: "connector.qq.orchestratorModel",
  removeEffectKept: "connector.qq.removeEffectKept",
  removeEffectDeleted: "connector.qq.removeEffectDeleted",
  keep: "connector.qq.keep",
  close: "connector.qq.close",
} as const satisfies ChannelText;

const STATE_HELP: Partial<Record<MessagingConnection["state"], AppTextKey>> = {
  invalid_token: "connector.qq.helpInvalid",
  secret_storage_unavailable: "connector.qq.helpError",
  error: "connector.qq.helpError",
};

/** The one orchestrator agent of all QQ apps, when it still exists. */
export function qqOrchestrator<Agent extends { id: string }>(
  connections: readonly MessagingConnection[],
  agents: readonly Agent[],
): Agent | null {
  for (const connection of connections) {
    const agent = agents.find((candidate) => candidate.id === connection.orchestratorAgentId);
    if (agent) return agent;
  }
  return null;
}

/** The state of the whole QQ integration, for the page header and the Marketplace. */
export function qqIntegrationState(
  connections: readonly MessagingConnection[],
  agents: readonly { id: string }[],
  loadError?: string | null,
): ChannelState {
  if (messagingStateUnknown({ connections, loadError })) return { ...UNKNOWN_STATUS, attention: 0 };
  const orchestrator = qqOrchestrator(connections, agents);
  const attention = connections.filter(
    (connection) => channelRowKind(connection) === "attention" || !orchestrator,
  ).length;
  if (attention > 0) return { status: "attention", label: "connector.qq.statusAttention", attention };
  if (connections.length === 0) return { status: "idle", label: "marketplace.app.notConnected", attention };
  return { status: "connected", label: "connector.qq.statusConnected", attention };
}

type DialogStart = "app" | "agent";

/**
 * Marketplace > Apps > QQ. Each connection is one official QQ robot, which
 * this computer reaches over QQ's WebSocket gateway with the robot's own AppID and AppSecret. One
 * QQ Orchestrator agent receives the messages of all apps, asks the team and answers.
 */
export function QQIntegrationPanel(props: QQIntegrationPanelProps) {
  const { t, format } = useText();
  const [dialogOpen, setDialogOpen] = createSignal(false);
  const [dialogStart, setDialogStart] = createSignal<DialogStart>("app");
  const [disconnecting, setDisconnecting] = createSignal<MessagingConnection | null>(null);
  const orchestrator = () => qqOrchestrator(props.connections, props.agents);
  const disconnectAllSummary = () =>
    t(orchestrator() === null ? "connector.qq.disconnectAllSummary" : "connector.qq.disconnectAllSummaryOrchestrator");
  const note = (connection: MessagingConnection) => {
    if (connection.retryAt)
      return t("connector.qq.retryAt", {
        time: format.date(new Date(connection.retryAt), { hour: "numeric", minute: "2-digit" }),
      });
    const help = STATE_HELP[connection.state];
    return help ? t(help) : t("connector.qq.appDescription");
  };
  const disconnectingName = () => disconnecting()?.workspaceName ?? "";
  const openDialog = (start: DialogStart) => {
    setDialogStart(start);
    setDialogOpen(true);
  };
  const closeDialog = () => {
    setDialogOpen(false);
    if (dialogStart() === "app") props.qrOnboarding?.onCancel();
  };
  onCleanup(() => {
    if (dialogOpen() && dialogStart() === "app") props.qrOnboarding?.onCancel();
  });

  return (
    <ChannelPage
      text={QQ_TEXT}
      logo={<QQTile />}
      state={qqIntegrationState(props.connections, props.agents, props.loadError)}
      connections={props.connections}
      unknown={messagingStateUnknown(props)}
      busy={props.busy}
      loadError={props.loadError}
      onRetry={props.onRetry}
      onConnect={() => openDialog("app")}
      disconnectAllSummary={disconnectAllSummary()}
      onDisconnectAll={props.onDisconnectAll}
      tagline={props.tagline}
      intro={props.intro}
      details={props.details}
      sections={
        <>
          <SettingsSection
            title={t("connector.qq.appsTitle")}
            actions={
              <Button type="button" size="sm" variant="outline" disabled={props.busy} onClick={() => openDialog("app")}>
                {t("connector.qq.addApp")}
              </Button>
            }
          >
            <ItemGroup class="settings-modal-card">
              <For each={props.connections}>
                {(connection) => (
                  <ChannelConnectionRow
                    text={QQ_TEXT}
                    logo={<QQTile />}
                    connection={connection}
                    note={note(connection)}
                    busy={props.busy}
                    // Wrong credentials come back only with a new connect.
                    canReconnect={connection.state !== "invalid_token"}
                    onReconnect={() => props.onReconnect(connection.workspaceId)}
                    onSetEnabled={(enabled) => props.onSetEnabled(connection.workspaceId, enabled)}
                    onDisconnect={() => setDisconnecting(connection)}
                  />
                )}
              </For>
            </ItemGroup>
          </SettingsSection>

          <ChannelOrchestratorSection
            text={QQ_TEXT}
            avatar={QQ_ORCHESTRATOR_AVATAR}
            agents={orchestratorList(orchestrator())}
            busy={props.busy}
            onAddAgent={() => openDialog("agent")}
          />
        </>
      }
    >
      <QQConnectDialog
        open={dialogOpen()}
        start={dialogStart()}
        connections={props.connections}
        agents={props.agents}
        busy={props.busy}
        models={props.models}
        qrOnboarding={props.qrOnboarding}
        onConnectApp={props.onConnectApp}
        onAddOrchestrator={props.onAddOrchestrator}
        onOpenConsole={props.onOpenConsole}
        onClose={closeDialog}
      />
      <ChannelDisconnectDialog
        text={QQ_TEXT}
        logo={<QQTile />}
        connection={disconnecting()}
        title={t("connector.qq.disconnectTitle", { app: disconnectingName() })}
        description={t("connector.qq.disconnectDescription")}
        effect={t("connector.qq.disconnectEffect", { app: disconnectingName() })}
        deletesOrchestrator={props.connections.length === 1 && orchestrator() !== null}
        onConfirm={(workspaceId) => {
          setDisconnecting(null);
          props.onDisconnectApp(workspaceId);
        }}
        onClose={() => setDisconnecting(null)}
      />
    </ChannelPage>
  );
}

function orchestratorList(agent: QQIntegrationAgent | null): QQIntegrationAgent[] {
  return agent ? [agent] : [];
}

/** 0 connects the app, 1 adds the orchestrator, and 2 is done. */
type ConnectStep = 0 | 1 | 2;

/**
 * Connects QQ in two steps: the robot's AppID and AppSecret, which main checks with QQ, and
 * then the orchestrator of the connected apps.
 */
export function QQConnectDialog(props: {
  open: boolean;
  start: DialogStart;
  connections: readonly MessagingConnection[];
  agents: readonly { id: string }[];
  busy: boolean;
  models?: QQOrchestratorModels | undefined;
  qrOnboarding?: ChannelQrOnboarding | undefined;
  initialMode?: ChannelConnectMode | undefined;
  onConnectApp: (input: ConnectQQRobotInput) => Promise<boolean>;
  onAddOrchestrator: (choice: QQOrchestratorChoice | null) => void;
  onOpenConsole?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useText();
  const [appId, setAppId] = createSignal("");
  const [appSecret, setAppSecret] = createSignal("");
  const [waiting, setWaiting] = createSignal(false);
  /** The app this dialog connected, by its AppID. */
  const [connected, setConnected] = createSignal<string | null>(null);
  const [choice, setChoice] = createSignal<QQOrchestratorChoice | null>(null);
  const [mode, setMode] = createSignal<ChannelConnectMode>(props.qrOnboarding ? (props.initialMode ?? "qr") : "manual");
  createEffect(
    () => props.open,
    (open) => {
      if (!open) return;
      setAppId("");
      setAppSecret("");
      setWaiting(false);
      setConnected(null);
      setChoice(props.models?.initial ?? null);
      const nextMode: ChannelConnectMode = props.qrOnboarding ? (props.initialMode ?? "qr") : "manual";
      setMode(nextMode);
      if (
        props.start === "app" &&
        nextMode === "qr" &&
        props.qrOnboarding &&
        untrack(() => props.qrOnboarding?.state.status) === "idle"
      ) {
        props.qrOnboarding.onStart();
      }
    },
  );
  createEffect(
    () => ({
      open: props.open,
      status: props.qrOnboarding?.state.status,
      workspaceId: props.qrOnboarding?.state.workspaceId ?? null,
    }),
    ({ open, status, workspaceId }) => {
      if (!open || status !== "connected" || !workspaceId) return;
      setConnected(workspaceId);
    },
  );
  const current = () => {
    const id = connected();
    if (id) return props.connections.find((connection) => connection.workspaceId === id) ?? null;
    return props.start === "agent" ? (props.connections[0] ?? null) : null;
  };
  const step = (): ConnectStep => {
    if (!current()) return 0;
    return qqOrchestrator(props.connections, props.agents) ? 2 : 1;
  };
  const isQrMode = () => Boolean(props.qrOnboarding) && mode() === "qr";
  const qrStatus = () => props.qrOnboarding?.state.status ?? "idle";
  const dialogLink = (): WizardLink => {
    if (step() === 2) return "connected";
    if (step() === 0 && isQrMode() && (qrStatus() === "failed" || qrStatus() === "expired")) return "broken";
    return "connecting";
  };
  const app = () => current()?.workspaceName ?? "";
  const copy = () => {
    switch (step()) {
      case 0:
        return {
          title: t("connector.qq.connectTitle"),
          description: isQrMode()
            ? t("connector.qr.dialogDescription", { app: t("connector.qq.title") })
            : t("connector.qq.connectDescription"),
        };
      case 1:
        return {
          title: t("connector.qq.agentStepTitle"),
          description: t("connector.qq.agentStepDescription", { app: app() }),
        };
      case 2:
        return {
          title: t("connector.qq.doneTitle", { app: app() }),
          description: t("connector.qq.mentionNote"),
        };
    }
  };
  const steps = () => [t("connector.qq.stepApp"), t("connector.qq.stepAgent")];
  const canConnect = () => appId().trim().length > 0 && appSecret().trim().length > 0 && !waiting();
  const connect = () => {
    if (!canConnect()) return;
    const input = { appId: appId().trim(), appSecret: appSecret().trim() };
    setWaiting(true);
    void props.onConnectApp(input).then((ok) => {
      setWaiting(false);
      if (!ok) return;
      setAppSecret("");
      setConnected(input.appId);
    });
  };
  const switchMode = (next: ChannelConnectMode) => {
    if (next === mode()) return;
    setMode(next);
    if (next === "manual") {
      props.qrOnboarding?.onCancel();
    } else {
      props.qrOnboarding?.onStart();
    }
  };
  return (
    <WizardDialog
      open={props.open}
      closeLabel={t("connector.qq.close")}
      onClose={props.onClose}
      dismissible={!(step() === 0 && isQrMode() && qrStatus() === "waiting")}
      logo={<QQTile />}
      link={dialogLink()}
      title={copy().title}
      description={copy().description}
      stepper={<Stepper steps={steps()} current={step()} label={t("connector.qq.connect")} />}
      footer={
        <Switch>
          <Match when={step() === 0 && isQrMode()}>
            <ChannelQrFooterActions
              status={qrStatus()}
              onRegenerate={() => props.qrOnboarding?.onStart()}
              onSwitchManual={() => switchMode("manual")}
            />
          </Match>
          <Match when={step() === 0}>
            <Button type="button" size="sm" variant="outline" onClick={() => props.onOpenConsole?.()}>
              <ExternalLink size={14} aria-hidden="true" />
              {t("connector.qq.openConsole")}
            </Button>
            <Button type="button" size="sm" loading={waiting()} disabled={!canConnect()} onClick={connect}>
              {t("connector.qq.connectApp")}
            </Button>
          </Match>
          <Match when={step() === 1}>
            <Button type="button" size="sm" loading={props.busy} onClick={() => props.onAddOrchestrator(choice())}>
              {t("connector.qq.addAgent")}
            </Button>
          </Match>
          <Match when={step() === 2}>
            <Button type="button" size="sm" onClick={props.onClose}>
              {t("connector.qq.done")}
            </Button>
          </Match>
        </Switch>
      }
    >
      <Switch>
        <Match when={step() === 0}>
          <Show when={props.qrOnboarding}>
            <ChannelConnectModeTabs mode={mode()} onChange={switchMode} />
          </Show>
          <Show
            when={isQrMode() ? props.qrOnboarding : undefined}
            fallback={
              <>
                <ChannelConnectChecklist text={QQ_TEXT} waiting={waiting()} />
                <Field label={t("connector.qq.appIdLabel")} required>
                  <Input
                    autocomplete="off"
                    spellcheck={false}
                    placeholder={t("connector.qq.appIdPlaceholder")}
                    value={appId()}
                    onValueChange={setAppId}
                  />
                </Field>
                <Field label={t("connector.qq.appSecretLabel")} description={t("connector.qq.appSecretHint")} required>
                  <Input
                    type="password"
                    autocomplete="off"
                    spellcheck={false}
                    value={appSecret()}
                    onValueChange={setAppSecret}
                  />
                </Field>
              </>
            }
          >
            {(qr) => <ChannelQrConnectView platform="qq" state={qr().state} />}
          </Show>
        </Match>
        <Match when={step() === 1}>
          <ChannelOrchestratorStep
            text={QQ_TEXT}
            avatar={QQ_ORCHESTRATOR_AVATAR}
            models={props.models}
            choice={choice()}
            busy={props.busy}
            onChoose={setChoice}
          />
        </Match>
      </Switch>
    </WizardDialog>
  );
}

export { QQ_DEVELOPER_CONSOLE_URL };
