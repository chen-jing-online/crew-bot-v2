import { FEISHU_DEVELOPER_CONSOLE_URL, FEISHU_ORCHESTRATOR_AVATAR } from "@crewbot/contracts/feishu-app";
import type { ConnectFeishuAppInput, FeishuQrDomain, MessagingConnection } from "@crewbot/contracts/ipc";
import type { AppTextKey } from "@crewbot/i18n";
import { Button, ExternalLink, Field, Input, ItemGroup, SettingsSection } from "@crewbot/ui";
import { createEffect, createSignal, For, Match, onCleanup, Show, Switch, untrack } from "solid-js";
import { useText } from "../../text";
import { FeishuTile } from "./brand-marks";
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

export type FeishuIntegrationAgent = ChannelAgent;
export type FeishuOrchestratorChoice = ChannelOrchestratorChoice;
export type FeishuOrchestratorModels = ChannelOrchestratorModels;

export interface FeishuIntegrationPanelProps extends IntegrationPageSlots {
  /** Every agent on this computer. */
  agents: FeishuIntegrationAgent[];
  /** The connected Feishu apps. */
  connections: MessagingConnection[];
  /** True while an action runs. Every button waits for it. */
  busy: boolean;
  models?: FeishuOrchestratorModels | undefined;
  /** Resolves `true` when Feishu accepted the credentials and the app is connected. */
  onConnectApp: (input: ConnectFeishuAppInput) => Promise<boolean>;
  onDisconnectApp: (workspaceId: string) => void;
  /** Disconnects every app. */
  onDisconnectAll: () => void;
  onReconnect: (workspaceId: string) => void;
  onSetEnabled: (workspaceId: string, enabled: boolean) => void;
  onAddOrchestrator: (choice: FeishuOrchestratorChoice | null) => void;
  /** Opens the Feishu developer console in the browser. */
  onOpenConsole?: (() => void) | undefined;
  /** Local desktop QR onboarding session and actions; absent on Web/remote clients. */
  qrOnboarding?: ChannelQrOnboarding | undefined;
  /** Why the last read of the apps failed. */
  loadError?: string | null | undefined;
  /** Reads the apps again. */
  onRetry?: (() => void) | undefined;
}

const FEISHU_TEXT = {
  title: "connector.feishu.title",
  description: "connector.feishu.description",
  connect: "connector.feishu.connect",
  attentionTitle: "connector.feishu.attentionTitle",
  attentionDescription: "connector.feishu.attentionDescription",
  disconnectAllTitle: "connector.feishu.disconnectAllTitle",
  disconnect: "connector.feishu.disconnectApp",
  reconnect: "connector.feishu.reconnect",
  pause: "connector.feishu.pause",
  resume: "connector.feishu.resume",
  rowAction: "connector.feishu.rowAction",
  addAgent: "connector.feishu.addAgent",
  orchestratorTitle: "connector.feishu.orchestratorTitle",
  orchestratorDescription: "connector.feishu.orchestratorDescription",
  orchestratorNone: "connector.feishu.orchestratorNone",
  orchestratorNoneDescription: "connector.feishu.orchestratorNoneDescription",
  note: "connector.feishu.mentionNote",
  connectStepBrowser: "connector.feishu.connectStepBrowser",
  connectStepAllow: "connector.feishu.connectStepPick",
  connectStepReturn: "connector.feishu.connectStepReturn",
  connectWaiting: "connector.feishu.connectWaiting",
  orchestratorName: "connector.feishu.orchestratorName",
  orchestratorRole: "connector.feishu.orchestratorRole",
  orchestratorDoesReceive: "connector.feishu.orchestratorDoesReceive",
  orchestratorDoesDelegate: "connector.feishu.orchestratorDoesDelegate",
  orchestratorDoesAnswer: "connector.feishu.orchestratorDoesAnswer",
  orchestratorModel: "connector.feishu.orchestratorModel",
  removeEffectKept: "connector.feishu.removeEffectKept",
  removeEffectDeleted: "connector.feishu.removeEffectDeleted",
  keep: "connector.feishu.keep",
  close: "connector.feishu.close",
} as const satisfies ChannelText;

const STATE_HELP: Partial<Record<MessagingConnection["state"], AppTextKey>> = {
  invalid_token: "connector.feishu.helpInvalid",
  secret_storage_unavailable: "connector.feishu.helpError",
  error: "connector.feishu.helpError",
};

/** The one orchestrator agent of all Feishu apps, when it still exists. */
export function feishuOrchestrator<Agent extends { id: string }>(
  connections: readonly MessagingConnection[],
  agents: readonly Agent[],
): Agent | null {
  for (const connection of connections) {
    const agent = agents.find((candidate) => candidate.id === connection.orchestratorAgentId);
    if (agent) return agent;
  }
  return null;
}

/** The state of the whole Feishu integration, for the page header and the Marketplace. */
export function feishuIntegrationState(
  connections: readonly MessagingConnection[],
  agents: readonly { id: string }[],
  loadError?: string | null,
): ChannelState {
  if (messagingStateUnknown({ connections, loadError })) return { ...UNKNOWN_STATUS, attention: 0 };
  const orchestrator = feishuOrchestrator(connections, agents);
  const attention = connections.filter(
    (connection) => channelRowKind(connection) === "attention" || !orchestrator,
  ).length;
  if (attention > 0) return { status: "attention", label: "connector.feishu.statusAttention", attention };
  if (connections.length === 0) return { status: "idle", label: "marketplace.app.notConnected", attention };
  return { status: "connected", label: "connector.feishu.statusConnected", attention };
}

type DialogStart = "app" | "agent";

/**
 * Marketplace > Apps > Feishu. Each connection is one self-built app of the user's tenant, which
 * this computer reaches over Feishu's long connection with the app's own App ID and App Secret. One
 * Feishu Orchestrator agent receives the messages of all apps, asks the team and answers.
 */
export function FeishuIntegrationPanel(props: FeishuIntegrationPanelProps) {
  const { t, format } = useText();
  const [dialogOpen, setDialogOpen] = createSignal(false);
  const [dialogStart, setDialogStart] = createSignal<DialogStart>("app");
  const [disconnecting, setDisconnecting] = createSignal<MessagingConnection | null>(null);
  const orchestrator = () => feishuOrchestrator(props.connections, props.agents);
  const disconnectAllSummary = () =>
    t(
      orchestrator() === null
        ? "connector.feishu.disconnectAllSummary"
        : "connector.feishu.disconnectAllSummaryOrchestrator",
    );
  const note = (connection: MessagingConnection) => {
    if (connection.retryAt)
      return t("connector.feishu.retryAt", {
        time: format.date(new Date(connection.retryAt), { hour: "numeric", minute: "2-digit" }),
      });
    const help = STATE_HELP[connection.state];
    return help ? t(help) : t("connector.feishu.appDescription");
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
      text={FEISHU_TEXT}
      logo={<FeishuTile />}
      state={feishuIntegrationState(props.connections, props.agents, props.loadError)}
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
            title={t("connector.feishu.appsTitle")}
            actions={
              <Button type="button" size="sm" variant="outline" disabled={props.busy} onClick={() => openDialog("app")}>
                {t("connector.feishu.addApp")}
              </Button>
            }
          >
            <ItemGroup class="settings-modal-card">
              <For each={props.connections}>
                {(connection) => (
                  <ChannelConnectionRow
                    text={FEISHU_TEXT}
                    logo={<FeishuTile />}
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
            text={FEISHU_TEXT}
            avatar={FEISHU_ORCHESTRATOR_AVATAR}
            agents={orchestratorList(orchestrator())}
            busy={props.busy}
            onAddAgent={() => openDialog("agent")}
          />
        </>
      }
    >
      <FeishuConnectDialog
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
        text={FEISHU_TEXT}
        logo={<FeishuTile />}
        connection={disconnecting()}
        title={t("connector.feishu.disconnectTitle", { app: disconnectingName() })}
        description={t("connector.feishu.disconnectDescription")}
        effect={t("connector.feishu.disconnectEffect", { app: disconnectingName() })}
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

function orchestratorList(agent: FeishuIntegrationAgent | null): FeishuIntegrationAgent[] {
  return agent ? [agent] : [];
}

/** 0 connects the app, 1 adds the orchestrator, and 2 is done. */
type ConnectStep = 0 | 1 | 2;

/**
 * Connects Feishu in two steps: the app's App ID and App Secret, which main checks with Feishu, and
 * then the orchestrator of the connected apps.
 */
export function FeishuConnectDialog(props: {
  open: boolean;
  start: DialogStart;
  connections: readonly MessagingConnection[];
  agents: readonly { id: string }[];
  busy: boolean;
  models?: FeishuOrchestratorModels | undefined;
  qrOnboarding?: ChannelQrOnboarding | undefined;
  initialMode?: ChannelConnectMode | undefined;
  initialFeishuDomain?: FeishuQrDomain | undefined;
  onConnectApp: (input: ConnectFeishuAppInput) => Promise<boolean>;
  onAddOrchestrator: (choice: FeishuOrchestratorChoice | null) => void;
  onOpenConsole?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useText();
  const [appId, setAppId] = createSignal("");
  const [appSecret, setAppSecret] = createSignal("");
  const [waiting, setWaiting] = createSignal(false);
  /** The app this dialog connected, by its App ID. */
  const [connected, setConnected] = createSignal<string | null>(null);
  const [choice, setChoice] = createSignal<FeishuOrchestratorChoice | null>(null);
  const [mode, setMode] = createSignal<ChannelConnectMode>(props.qrOnboarding ? (props.initialMode ?? "qr") : "manual");
  const [feishuDomain, setFeishuDomain] = createSignal<FeishuQrDomain>(props.initialFeishuDomain ?? "feishu");
  createEffect(
    () => props.open,
    (open) => {
      if (!open) return;
      setAppId("");
      setAppSecret("");
      setWaiting(false);
      setConnected(null);
      setChoice(props.models?.initial ?? null);
      const nextDomain = props.initialFeishuDomain ?? "feishu";
      setFeishuDomain(nextDomain);
      const nextMode: ChannelConnectMode = props.qrOnboarding ? (props.initialMode ?? "qr") : "manual";
      setMode(nextMode);
      if (
        props.start === "app" &&
        nextMode === "qr" &&
        props.qrOnboarding &&
        untrack(() => props.qrOnboarding?.state.status) === "idle"
      ) {
        props.qrOnboarding.onStart({ feishuDomain: nextDomain });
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
    return feishuOrchestrator(props.connections, props.agents) ? 2 : 1;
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
          title: t("connector.feishu.connectTitle"),
          description: isQrMode()
            ? t("connector.qr.dialogDescription", {
                app: feishuDomain() === "lark" ? "Lark" : t("connector.feishu.title"),
              })
            : t("connector.feishu.connectDescription"),
        };
      case 1:
        return {
          title: t("connector.feishu.agentStepTitle"),
          description: t("connector.feishu.agentStepDescription", { app: app() }),
        };
      case 2:
        return {
          title: t("connector.feishu.doneTitle", { app: app() }),
          description: t("connector.feishu.mentionNote"),
        };
    }
  };
  const steps = () => [t("connector.feishu.stepApp"), t("connector.feishu.stepAgent")];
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
      props.qrOnboarding?.onStart({ feishuDomain: feishuDomain() });
    }
  };
  const changeFeishuDomain = (next: FeishuQrDomain) => {
    if (next === feishuDomain()) return;
    setFeishuDomain(next);
    if (mode() === "qr") props.qrOnboarding?.onStart({ feishuDomain: next });
  };
  return (
    <WizardDialog
      open={props.open}
      closeLabel={t("connector.feishu.close")}
      onClose={props.onClose}
      dismissible={!(step() === 0 && isQrMode() && qrStatus() === "waiting")}
      logo={<FeishuTile />}
      link={dialogLink()}
      title={copy().title}
      description={copy().description}
      stepper={<Stepper steps={steps()} current={step()} label={t("connector.feishu.connect")} />}
      footer={
        <Switch>
          <Match when={step() === 0 && isQrMode()}>
            <ChannelQrFooterActions
              status={qrStatus()}
              onRegenerate={() => props.qrOnboarding?.onStart({ feishuDomain: feishuDomain() })}
              onSwitchManual={() => switchMode("manual")}
            />
          </Match>
          <Match when={step() === 0}>
            <Button type="button" size="sm" variant="outline" onClick={() => props.onOpenConsole?.()}>
              <ExternalLink size={14} aria-hidden="true" />
              {t("connector.feishu.openConsole")}
            </Button>
            <Button type="button" size="sm" loading={waiting()} disabled={!canConnect()} onClick={connect}>
              {t("connector.feishu.connectApp")}
            </Button>
          </Match>
          <Match when={step() === 1}>
            <Button type="button" size="sm" loading={props.busy} onClick={() => props.onAddOrchestrator(choice())}>
              {t("connector.feishu.addAgent")}
            </Button>
          </Match>
          <Match when={step() === 2}>
            <Button type="button" size="sm" onClick={props.onClose}>
              {t("connector.feishu.done")}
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
                <ChannelConnectChecklist text={FEISHU_TEXT} waiting={waiting()} />
                <Field label={t("connector.feishu.appIdLabel")} required>
                  <Input
                    autocomplete="off"
                    spellcheck={false}
                    placeholder={t("connector.feishu.appIdPlaceholder")}
                    value={appId()}
                    onValueChange={setAppId}
                  />
                </Field>
                <Field
                  label={t("connector.feishu.appSecretLabel")}
                  description={t("connector.feishu.appSecretHint")}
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
            {(qr) => (
              <ChannelQrConnectView
                platform="feishu"
                state={qr().state}
                feishuDomain={feishuDomain()}
                onFeishuDomainChange={changeFeishuDomain}
              />
            )}
          </Show>
        </Match>
        <Match when={step() === 1}>
          <ChannelOrchestratorStep
            text={FEISHU_TEXT}
            avatar={FEISHU_ORCHESTRATOR_AVATAR}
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

export { FEISHU_DEVELOPER_CONSOLE_URL };
