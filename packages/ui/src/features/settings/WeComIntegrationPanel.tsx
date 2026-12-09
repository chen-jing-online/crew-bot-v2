import type { ConnectWeComRobotInput, MessagingConnection } from "@crewbot/contracts/ipc";
import { WECOM_DEVELOPER_CONSOLE_URL, WECOM_ORCHESTRATOR_AVATAR } from "@crewbot/contracts/wecom-app";
import type { AppTextKey } from "@crewbot/i18n";
import { Button, ExternalLink, Field, Input, ItemGroup, SettingsSection } from "@crewbot/ui";
import { createEffect, createSignal, For, Match, onCleanup, Show, Switch, untrack } from "solid-js";
import { useText } from "../../text";
import { WeComTile } from "./brand-marks";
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

export type WeComIntegrationAgent = ChannelAgent;
export type WeComOrchestratorChoice = ChannelOrchestratorChoice;
export type WeComOrchestratorModels = ChannelOrchestratorModels;

export interface WeComIntegrationPanelProps extends IntegrationPageSlots {
  /** Every agent on this computer. */
  agents: WeComIntegrationAgent[];
  /** The connected WeCom apps. */
  connections: MessagingConnection[];
  /** True while an action runs. Every button waits for it. */
  busy: boolean;
  models?: WeComOrchestratorModels | undefined;
  /** Resolves `true` when WeCom accepted the credentials and the app is connected. */
  onConnectApp: (input: ConnectWeComRobotInput) => Promise<boolean>;
  onDisconnectApp: (workspaceId: string) => void;
  /** Disconnects every app. */
  onDisconnectAll: () => void;
  onReconnect: (workspaceId: string) => void;
  onSetEnabled: (workspaceId: string, enabled: boolean) => void;
  onAddOrchestrator: (choice: WeComOrchestratorChoice | null) => void;
  /** Opens the WeCom developer console in the browser. */
  onOpenConsole?: (() => void) | undefined;
  /** Local desktop QR onboarding session and actions; absent on Web/remote clients. */
  qrOnboarding?: ChannelQrOnboarding | undefined;
  /** Why the last read of the apps failed. */
  loadError?: string | null | undefined;
  /** Reads the apps again. */
  onRetry?: (() => void) | undefined;
}

const WECOM_TEXT = {
  title: "connector.wecom.title",
  description: "connector.wecom.description",
  connect: "connector.wecom.connect",
  attentionTitle: "connector.wecom.attentionTitle",
  attentionDescription: "connector.wecom.attentionDescription",
  disconnectAllTitle: "connector.wecom.disconnectAllTitle",
  disconnect: "connector.wecom.disconnectApp",
  reconnect: "connector.wecom.reconnect",
  pause: "connector.wecom.pause",
  resume: "connector.wecom.resume",
  rowAction: "connector.wecom.rowAction",
  addAgent: "connector.wecom.addAgent",
  orchestratorTitle: "connector.wecom.orchestratorTitle",
  orchestratorDescription: "connector.wecom.orchestratorDescription",
  orchestratorNone: "connector.wecom.orchestratorNone",
  orchestratorNoneDescription: "connector.wecom.orchestratorNoneDescription",
  note: "connector.wecom.mentionNote",
  connectStepBrowser: "connector.wecom.connectStepBrowser",
  connectStepAllow: "connector.wecom.connectStepPick",
  connectStepReturn: "connector.wecom.connectStepReturn",
  connectWaiting: "connector.wecom.connectWaiting",
  orchestratorName: "connector.wecom.orchestratorName",
  orchestratorRole: "connector.wecom.orchestratorRole",
  orchestratorDoesReceive: "connector.wecom.orchestratorDoesReceive",
  orchestratorDoesDelegate: "connector.wecom.orchestratorDoesDelegate",
  orchestratorDoesAnswer: "connector.wecom.orchestratorDoesAnswer",
  orchestratorModel: "connector.wecom.orchestratorModel",
  removeEffectKept: "connector.wecom.removeEffectKept",
  removeEffectDeleted: "connector.wecom.removeEffectDeleted",
  keep: "connector.wecom.keep",
  close: "connector.wecom.close",
} as const satisfies ChannelText;

const STATE_HELP: Partial<Record<MessagingConnection["state"], AppTextKey>> = {
  invalid_token: "connector.wecom.helpInvalid",
  secret_storage_unavailable: "connector.wecom.helpError",
  error: "connector.wecom.helpError",
};

/** The one orchestrator agent of all WeCom apps, when it still exists. */
export function wecomOrchestrator<Agent extends { id: string }>(
  connections: readonly MessagingConnection[],
  agents: readonly Agent[],
): Agent | null {
  for (const connection of connections) {
    const agent = agents.find((candidate) => candidate.id === connection.orchestratorAgentId);
    if (agent) return agent;
  }
  return null;
}

/** The state of the whole WeCom integration, for the page header and the Marketplace. */
export function wecomIntegrationState(
  connections: readonly MessagingConnection[],
  agents: readonly { id: string }[],
  loadError?: string | null,
): ChannelState {
  if (messagingStateUnknown({ connections, loadError })) return { ...UNKNOWN_STATUS, attention: 0 };
  const orchestrator = wecomOrchestrator(connections, agents);
  const attention = connections.filter(
    (connection) => channelRowKind(connection) === "attention" || !orchestrator,
  ).length;
  if (attention > 0) return { status: "attention", label: "connector.wecom.statusAttention", attention };
  if (connections.length === 0) return { status: "idle", label: "marketplace.app.notConnected", attention };
  return { status: "connected", label: "connector.wecom.statusConnected", attention };
}

type DialogStart = "app" | "agent";

/**
 * Marketplace > Apps > WeCom. Each connection is one smart robot of the user's organization, which
 * this computer reaches over WeCom's long connection with the robot's own Bot ID and Secret. One
 * WeCom Orchestrator agent receives the messages of all apps, asks the team and answers.
 */
export function WeComIntegrationPanel(props: WeComIntegrationPanelProps) {
  const { t, format } = useText();
  const [dialogOpen, setDialogOpen] = createSignal(false);
  const [dialogStart, setDialogStart] = createSignal<DialogStart>("app");
  const [disconnecting, setDisconnecting] = createSignal<MessagingConnection | null>(null);
  const orchestrator = () => wecomOrchestrator(props.connections, props.agents);
  const disconnectAllSummary = () =>
    t(
      orchestrator() === null
        ? "connector.wecom.disconnectAllSummary"
        : "connector.wecom.disconnectAllSummaryOrchestrator",
    );
  const note = (connection: MessagingConnection) => {
    if (connection.retryAt)
      return t("connector.wecom.retryAt", {
        time: format.date(new Date(connection.retryAt), { hour: "numeric", minute: "2-digit" }),
      });
    const help = STATE_HELP[connection.state];
    return help ? t(help) : t("connector.wecom.appDescription");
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
      text={WECOM_TEXT}
      logo={<WeComTile />}
      state={wecomIntegrationState(props.connections, props.agents, props.loadError)}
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
            title={t("connector.wecom.appsTitle")}
            actions={
              <Button type="button" size="sm" variant="outline" disabled={props.busy} onClick={() => openDialog("app")}>
                {t("connector.wecom.addApp")}
              </Button>
            }
          >
            <ItemGroup class="settings-modal-card">
              <For each={props.connections}>
                {(connection) => (
                  <ChannelConnectionRow
                    text={WECOM_TEXT}
                    logo={<WeComTile />}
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
            text={WECOM_TEXT}
            avatar={WECOM_ORCHESTRATOR_AVATAR}
            agents={orchestratorList(orchestrator())}
            busy={props.busy}
            onAddAgent={() => openDialog("agent")}
          />
        </>
      }
    >
      <WeComConnectDialog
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
        text={WECOM_TEXT}
        logo={<WeComTile />}
        connection={disconnecting()}
        title={t("connector.wecom.disconnectTitle", { app: disconnectingName() })}
        description={t("connector.wecom.disconnectDescription")}
        effect={t("connector.wecom.disconnectEffect", { app: disconnectingName() })}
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

function orchestratorList(agent: WeComIntegrationAgent | null): WeComIntegrationAgent[] {
  return agent ? [agent] : [];
}

/** 0 connects the app, 1 adds the orchestrator, and 2 is done. */
type ConnectStep = 0 | 1 | 2;

/**
 * Connects WeCom in two steps: the robot's Bot ID and Secret, which main checks with WeCom, and
 * then the orchestrator of the connected apps.
 */
export function WeComConnectDialog(props: {
  open: boolean;
  start: DialogStart;
  connections: readonly MessagingConnection[];
  agents: readonly { id: string }[];
  busy: boolean;
  models?: WeComOrchestratorModels | undefined;
  qrOnboarding?: ChannelQrOnboarding | undefined;
  initialMode?: ChannelConnectMode | undefined;
  onConnectApp: (input: ConnectWeComRobotInput) => Promise<boolean>;
  onAddOrchestrator: (choice: WeComOrchestratorChoice | null) => void;
  onOpenConsole?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useText();
  const [appId, setAppId] = createSignal("");
  const [appSecret, setAppSecret] = createSignal("");
  const [waiting, setWaiting] = createSignal(false);
  /** The app this dialog connected, by its Bot ID. */
  const [connected, setConnected] = createSignal<string | null>(null);
  const [choice, setChoice] = createSignal<WeComOrchestratorChoice | null>(null);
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
    return wecomOrchestrator(props.connections, props.agents) ? 2 : 1;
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
          title: t("connector.wecom.connectTitle"),
          description: isQrMode()
            ? t("connector.qr.dialogDescription", { app: t("connector.wecom.title") })
            : t("connector.wecom.connectDescription"),
        };
      case 1:
        return {
          title: t("connector.wecom.agentStepTitle"),
          description: t("connector.wecom.agentStepDescription", { app: app() }),
        };
      case 2:
        return {
          title: t("connector.wecom.doneTitle", { app: app() }),
          description: t("connector.wecom.mentionNote"),
        };
    }
  };
  const steps = () => [t("connector.wecom.stepApp"), t("connector.wecom.stepAgent")];
  const canConnect = () => appId().trim().length > 0 && appSecret().trim().length > 0 && !waiting();
  const connect = () => {
    if (!canConnect()) return;
    const input = { botId: appId().trim(), secret: appSecret().trim() };
    setWaiting(true);
    void props.onConnectApp(input).then((ok) => {
      setWaiting(false);
      if (!ok) return;
      setAppSecret("");
      setConnected(input.botId);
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
      closeLabel={t("connector.wecom.close")}
      onClose={props.onClose}
      dismissible={!(step() === 0 && isQrMode() && qrStatus() === "waiting")}
      logo={<WeComTile />}
      link={dialogLink()}
      title={copy().title}
      description={copy().description}
      stepper={<Stepper steps={steps()} current={step()} label={t("connector.wecom.connect")} />}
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
              {t("connector.wecom.openConsole")}
            </Button>
            <Button type="button" size="sm" loading={waiting()} disabled={!canConnect()} onClick={connect}>
              {t("connector.wecom.connectApp")}
            </Button>
          </Match>
          <Match when={step() === 1}>
            <Button type="button" size="sm" loading={props.busy} onClick={() => props.onAddOrchestrator(choice())}>
              {t("connector.wecom.addAgent")}
            </Button>
          </Match>
          <Match when={step() === 2}>
            <Button type="button" size="sm" onClick={props.onClose}>
              {t("connector.wecom.done")}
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
                <ChannelConnectChecklist text={WECOM_TEXT} waiting={waiting()} />
                <Field label={t("connector.wecom.appIdLabel")} required>
                  <Input
                    autocomplete="off"
                    spellcheck={false}
                    placeholder={t("connector.wecom.appIdPlaceholder")}
                    value={appId()}
                    onValueChange={setAppId}
                  />
                </Field>
                <Field
                  label={t("connector.wecom.appSecretLabel")}
                  description={t("connector.wecom.appSecretHint")}
                  required
                >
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
            {(qr) => <ChannelQrConnectView platform="wecom" state={qr().state} />}
          </Show>
        </Match>
        <Match when={step() === 1}>
          <ChannelOrchestratorStep
            text={WECOM_TEXT}
            avatar={WECOM_ORCHESTRATOR_AVATAR}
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

export { WECOM_DEVELOPER_CONSOLE_URL };
