import { DINGTALK_DEVELOPER_CONSOLE_URL, DINGTALK_ORCHESTRATOR_AVATAR } from "@crewbot/contracts/dingtalk-app";
import type { ConnectDingTalkAppInput, MessagingConnection } from "@crewbot/contracts/ipc";
import type { AppTextKey } from "@crewbot/i18n";
import { Button, ExternalLink, Field, Input, ItemGroup, SettingsSection } from "@crewbot/ui";
import { createEffect, createSignal, For, Match, onCleanup, Show, Switch, untrack } from "solid-js";
import { useText } from "../../text";
import { DingTalkTile } from "./brand-marks";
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

export type DingTalkIntegrationAgent = ChannelAgent;
export type DingTalkOrchestratorChoice = ChannelOrchestratorChoice;
export type DingTalkOrchestratorModels = ChannelOrchestratorModels;

export interface DingTalkIntegrationPanelProps extends IntegrationPageSlots {
  /** Every agent on this computer. */
  agents: DingTalkIntegrationAgent[];
  /** The connected DingTalk apps. */
  connections: MessagingConnection[];
  /** True while an action runs. Every button waits for it. */
  busy: boolean;
  models?: DingTalkOrchestratorModels | undefined;
  /** Resolves `true` when DingTalk accepted the credentials and the app is connected. */
  onConnectApp: (input: ConnectDingTalkAppInput) => Promise<boolean>;
  onDisconnectApp: (workspaceId: string) => void;
  /** Disconnects every app. */
  onDisconnectAll: () => void;
  onReconnect: (workspaceId: string) => void;
  onSetEnabled: (workspaceId: string, enabled: boolean) => void;
  onAddOrchestrator: (choice: DingTalkOrchestratorChoice | null) => void;
  /** Opens the DingTalk developer console in the browser. */
  onOpenConsole?: (() => void) | undefined;
  /** Local desktop QR onboarding session and actions; absent on Web/remote clients. */
  qrOnboarding?: ChannelQrOnboarding | undefined;
  /** Why the last read of the apps failed. */
  loadError?: string | null | undefined;
  /** Reads the apps again. */
  onRetry?: (() => void) | undefined;
}

const DINGTALK_TEXT = {
  title: "connector.dingtalk.title",
  description: "connector.dingtalk.description",
  connect: "connector.dingtalk.connect",
  attentionTitle: "connector.dingtalk.attentionTitle",
  attentionDescription: "connector.dingtalk.attentionDescription",
  disconnectAllTitle: "connector.dingtalk.disconnectAllTitle",
  disconnect: "connector.dingtalk.disconnectApp",
  reconnect: "connector.dingtalk.reconnect",
  pause: "connector.dingtalk.pause",
  resume: "connector.dingtalk.resume",
  rowAction: "connector.dingtalk.rowAction",
  addAgent: "connector.dingtalk.addAgent",
  orchestratorTitle: "connector.dingtalk.orchestratorTitle",
  orchestratorDescription: "connector.dingtalk.orchestratorDescription",
  orchestratorNone: "connector.dingtalk.orchestratorNone",
  orchestratorNoneDescription: "connector.dingtalk.orchestratorNoneDescription",
  note: "connector.dingtalk.mentionNote",
  connectStepBrowser: "connector.dingtalk.connectStepBrowser",
  connectStepAllow: "connector.dingtalk.connectStepPick",
  connectStepReturn: "connector.dingtalk.connectStepReturn",
  connectWaiting: "connector.dingtalk.connectWaiting",
  orchestratorName: "connector.dingtalk.orchestratorName",
  orchestratorRole: "connector.dingtalk.orchestratorRole",
  orchestratorDoesReceive: "connector.dingtalk.orchestratorDoesReceive",
  orchestratorDoesDelegate: "connector.dingtalk.orchestratorDoesDelegate",
  orchestratorDoesAnswer: "connector.dingtalk.orchestratorDoesAnswer",
  orchestratorModel: "connector.dingtalk.orchestratorModel",
  removeEffectKept: "connector.dingtalk.removeEffectKept",
  removeEffectDeleted: "connector.dingtalk.removeEffectDeleted",
  keep: "connector.dingtalk.keep",
  close: "connector.dingtalk.close",
} as const satisfies ChannelText;

const STATE_HELP: Partial<Record<MessagingConnection["state"], AppTextKey>> = {
  invalid_token: "connector.dingtalk.helpInvalid",
  secret_storage_unavailable: "connector.dingtalk.helpError",
  error: "connector.dingtalk.helpError",
};

/** The one orchestrator agent of all DingTalk apps, when it still exists. */
export function dingtalkOrchestrator<Agent extends { id: string }>(
  connections: readonly MessagingConnection[],
  agents: readonly Agent[],
): Agent | null {
  for (const connection of connections) {
    const agent = agents.find((candidate) => candidate.id === connection.orchestratorAgentId);
    if (agent) return agent;
  }
  return null;
}

/** The state of the whole DingTalk integration, for the page header and the Marketplace. */
export function dingtalkIntegrationState(
  connections: readonly MessagingConnection[],
  agents: readonly { id: string }[],
  loadError?: string | null,
): ChannelState {
  if (messagingStateUnknown({ connections, loadError })) return { ...UNKNOWN_STATUS, attention: 0 };
  const orchestrator = dingtalkOrchestrator(connections, agents);
  const attention = connections.filter(
    (connection) => channelRowKind(connection) === "attention" || !orchestrator,
  ).length;
  if (attention > 0) return { status: "attention", label: "connector.dingtalk.statusAttention", attention };
  if (connections.length === 0) return { status: "idle", label: "marketplace.app.notConnected", attention };
  return { status: "connected", label: "connector.dingtalk.statusConnected", attention };
}

type DialogStart = "app" | "agent";

/**
 * Marketplace > Apps > DingTalk. Each connection is one internal app of the user's organization, which
 * this computer reaches over DingTalk's Stream mode with the app's own Client ID and Client Secret. One
 * DingTalk Orchestrator agent receives the messages of all apps, asks the team and answers.
 */
export function DingTalkIntegrationPanel(props: DingTalkIntegrationPanelProps) {
  const { t, format } = useText();
  const [dialogOpen, setDialogOpen] = createSignal(false);
  const [dialogStart, setDialogStart] = createSignal<DialogStart>("app");
  const [disconnecting, setDisconnecting] = createSignal<MessagingConnection | null>(null);
  const orchestrator = () => dingtalkOrchestrator(props.connections, props.agents);
  const disconnectAllSummary = () =>
    t(
      orchestrator() === null
        ? "connector.dingtalk.disconnectAllSummary"
        : "connector.dingtalk.disconnectAllSummaryOrchestrator",
    );
  const note = (connection: MessagingConnection) => {
    if (connection.retryAt)
      return t("connector.dingtalk.retryAt", {
        time: format.date(new Date(connection.retryAt), { hour: "numeric", minute: "2-digit" }),
      });
    const help = STATE_HELP[connection.state];
    return help ? t(help) : t("connector.dingtalk.appDescription");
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
      text={DINGTALK_TEXT}
      logo={<DingTalkTile />}
      state={dingtalkIntegrationState(props.connections, props.agents, props.loadError)}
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
            title={t("connector.dingtalk.appsTitle")}
            actions={
              <Button type="button" size="sm" variant="outline" disabled={props.busy} onClick={() => openDialog("app")}>
                {t("connector.dingtalk.addApp")}
              </Button>
            }
          >
            <ItemGroup class="settings-modal-card">
              <For each={props.connections}>
                {(connection) => (
                  <ChannelConnectionRow
                    text={DINGTALK_TEXT}
                    logo={<DingTalkTile />}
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
            text={DINGTALK_TEXT}
            avatar={DINGTALK_ORCHESTRATOR_AVATAR}
            agents={orchestratorList(orchestrator())}
            busy={props.busy}
            onAddAgent={() => openDialog("agent")}
          />
        </>
      }
    >
      <DingTalkConnectDialog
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
        text={DINGTALK_TEXT}
        logo={<DingTalkTile />}
        connection={disconnecting()}
        title={t("connector.dingtalk.disconnectTitle", { app: disconnectingName() })}
        description={t("connector.dingtalk.disconnectDescription")}
        effect={t("connector.dingtalk.disconnectEffect", { app: disconnectingName() })}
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

function orchestratorList(agent: DingTalkIntegrationAgent | null): DingTalkIntegrationAgent[] {
  return agent ? [agent] : [];
}

/** 0 connects the app, 1 adds the orchestrator, and 2 is done. */
type ConnectStep = 0 | 1 | 2;

/**
 * Connects DingTalk in two steps: the app's Client ID and Client Secret, which main checks with DingTalk, and
 * then the orchestrator of the connected apps.
 */
export function DingTalkConnectDialog(props: {
  open: boolean;
  start: DialogStart;
  connections: readonly MessagingConnection[];
  agents: readonly { id: string }[];
  busy: boolean;
  models?: DingTalkOrchestratorModels | undefined;
  qrOnboarding?: ChannelQrOnboarding | undefined;
  initialMode?: ChannelConnectMode | undefined;
  onConnectApp: (input: ConnectDingTalkAppInput) => Promise<boolean>;
  onAddOrchestrator: (choice: DingTalkOrchestratorChoice | null) => void;
  onOpenConsole?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useText();
  const [appId, setAppId] = createSignal("");
  const [appSecret, setAppSecret] = createSignal("");
  const [waiting, setWaiting] = createSignal(false);
  /** The app this dialog connected, by its Client ID. */
  const [connected, setConnected] = createSignal<string | null>(null);
  const [choice, setChoice] = createSignal<DingTalkOrchestratorChoice | null>(null);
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
    return dingtalkOrchestrator(props.connections, props.agents) ? 2 : 1;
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
          title: t("connector.dingtalk.connectTitle"),
          description: isQrMode()
            ? t("connector.qr.dialogDescription", { app: t("connector.dingtalk.title") })
            : t("connector.dingtalk.connectDescription"),
        };
      case 1:
        return {
          title: t("connector.dingtalk.agentStepTitle"),
          description: t("connector.dingtalk.agentStepDescription", { app: app() }),
        };
      case 2:
        return {
          title: t("connector.dingtalk.doneTitle", { app: app() }),
          description: t("connector.dingtalk.mentionNote"),
        };
    }
  };
  const steps = () => [t("connector.dingtalk.stepApp"), t("connector.dingtalk.stepAgent")];
  const canConnect = () => appId().trim().length > 0 && appSecret().trim().length > 0 && !waiting();
  const connect = () => {
    if (!canConnect()) return;
    const input = { clientId: appId().trim(), clientSecret: appSecret().trim() };
    setWaiting(true);
    void props.onConnectApp(input).then((ok) => {
      setWaiting(false);
      if (!ok) return;
      setAppSecret("");
      setConnected(input.clientId);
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
      closeLabel={t("connector.dingtalk.close")}
      onClose={props.onClose}
      dismissible={!(step() === 0 && isQrMode() && qrStatus() === "waiting")}
      logo={<DingTalkTile />}
      link={dialogLink()}
      title={copy().title}
      description={copy().description}
      stepper={<Stepper steps={steps()} current={step()} label={t("connector.dingtalk.connect")} />}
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
              {t("connector.dingtalk.openConsole")}
            </Button>
            <Button type="button" size="sm" loading={waiting()} disabled={!canConnect()} onClick={connect}>
              {t("connector.dingtalk.connectApp")}
            </Button>
          </Match>
          <Match when={step() === 1}>
            <Button type="button" size="sm" loading={props.busy} onClick={() => props.onAddOrchestrator(choice())}>
              {t("connector.dingtalk.addAgent")}
            </Button>
          </Match>
          <Match when={step() === 2}>
            <Button type="button" size="sm" onClick={props.onClose}>
              {t("connector.dingtalk.done")}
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
                <ChannelConnectChecklist text={DINGTALK_TEXT} waiting={waiting()} />
                <Field label={t("connector.dingtalk.appIdLabel")} required>
                  <Input
                    autocomplete="off"
                    spellcheck={false}
                    placeholder={t("connector.dingtalk.appIdPlaceholder")}
                    value={appId()}
                    onValueChange={setAppId}
                  />
                </Field>
                <Field
                  label={t("connector.dingtalk.appSecretLabel")}
                  description={t("connector.dingtalk.appSecretHint")}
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
            {(qr) => <ChannelQrConnectView platform="dingtalk" state={qr().state} />}
          </Show>
        </Match>
        <Match when={step() === 1}>
          <ChannelOrchestratorStep
            text={DINGTALK_TEXT}
            avatar={DINGTALK_ORCHESTRATOR_AVATAR}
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

export { DINGTALK_DEVELOPER_CONSOLE_URL };
