import {
  agentAutomationAllowed,
  type ConversationSubagentStatus,
  canPreviewAttachment,
  DEFAULT_AGENT_DEFAULTS,
  LOCAL_SERVER_ID,
  type ServerSummary,
} from "@crewbot/contracts/ipc";
import { AGENT_MEMORY_LIMIT_CAPABILITY } from "@crewbot/contracts/team-protocol/agent-memory-limit-v1";
import { AGENT_NOTIFICATION_LEVELS_CAPABILITY } from "@crewbot/contracts/team-protocol/agent-notification-levels-v1";
import { BROWSER_PROFILES_CAPABILITY } from "@crewbot/contracts/team-protocol/browser-profiles-v1";
import { ROUTINE_RUN_COMMAND_CAPABILITY } from "@crewbot/contracts/team-protocol/routine-run-command-v1";
import type { AppTextKey } from "@crewbot/i18n";
import { classifyFailure } from "@crewbot/telemetry";
import { BookOpen, IconButton, X } from "@crewbot/ui";
import { SETTINGS_PANEL_DEFAULT, SETTINGS_PANEL_MAX } from "@crewbot/ui/components/SettingsPanel";
import { browserNewTabUrl } from "@crewbot/ui/features/browser/browser-suggestions";
import {
  CONVERSATION_MIN_WIDTH,
  type RightPanelResizerProps,
  SIDE_PANEL_DEFAULT_WIDTH,
  SIDE_PANEL_MAX_WIDTH,
  SIDE_PANEL_MIN_WIDTH,
  SIDE_PANEL_RESIZER_WIDTH,
  SidePanelHeader,
  SidePanelLauncher,
  type SidePanelPane,
  type SidePanelRecentFileItem,
  SidePanelResizer,
  type SidePanelSubagentItem,
  type SidePanelTaskItem,
  type SidePanelThreadOrQuestionItem,
} from "@crewbot/ui/features/conversation/SidePanel";
import { SideQuestionPanel } from "@crewbot/ui/features/conversation/SideQuestionPanel";
import { SubagentPanel } from "@crewbot/ui/features/conversation/Subagents";
import { VoicePanel } from "@crewbot/ui/features/conversation/VoicePanel";
import { useText } from "@crewbot/ui/text";
import { actionToast } from "../../action-toast";
import { readPanelWidth, savePanelWidth } from "../../components/panel-width-storage";
import { deviceQuoteShortcut } from "../../send-shortcut-preference";
import { type AgentTemplatePublishCalls, agentTemplatesPort } from "../agent-templates/agent-templates-port";
import { canPublishAgentTemplate, createPublishAgent } from "../agent-templates/PublishAgent";
import { desktopBrowserProfileCalls } from "../browser/browser-profiles-port";
import type { AgentFilesOptions } from "../files/AgentFilesSettings";
import type { ChatFilesSource } from "../files/ChatFilesPanel";
import { canManageStorage, serverHasChannelStorage, serverHasStorage } from "../files/storage-usage";
import { serverCanAdminister, serverSupportsCapability } from "../servers/server-capabilities";
import { codexLiveAccess } from "../speech/codex-live-access";
import { speechPort } from "../speech/speech-port";
import { cycleSpeechSpeed, speechSpeed } from "../speech/speech-speed";
import { AgentRoutinesSettings } from "./AgentRoutinesSettings";
import { isChatVisualAppShortcut } from "./chat-visual-shortcuts";
import { htmlAttachmentPageHtml, htmlAttachmentPageUrl } from "./chat-visual-url";
import { useConversationController } from "./conversation-controller-context";
import { type AgentNotificationLevelCalls, conversationRuntime } from "./conversation-runtime";
import { useConversationViewScope } from "./conversation-scope";
import { agentSkillsMode } from "./installed-skills-source";
import { desktopChatEventRoutinesApi } from "./routine-webhooks-api";
import { agentRoutinesPort, eventRoutinesPort, type RoutineResultsCalls } from "./routines-port";
import { type CodexLivePort, createCodexLiveConversation } from "./stores/codex-live-conversation-store";
import type { VoiceConversationKind } from "./stores/voice-session-store";

const PANEL_STORAGE_KEY = "crewbot:browser-panel-width";
const SUBAGENT_STATE_LABELS: Record<ConversationSubagentStatus, AppTextKey> = {
  running: "chat.subagents.state.running",
  completed: "chat.subagents.state.completed",
  failed: "chat.subagents.state.failed",
  stopped: "chat.subagents.state.stopped",
};
const loadAgentSettingsPanel = () => import("./AgentSettingsPanel");

import { type HostFolderPick, HostFolderPicker } from "@crewbot/ui/features/conversation/HostFolderPicker";
import { Portal } from "@solidjs/web";
import { createEffect, createMemo, createSignal, Loading, lazy, onSettled, Show, untrack } from "solid-js";
import {
  agentFolderCalls,
  agentInstructionsCalls,
  browseHostFolders,
  type HostFolderPickFn,
  remoteAgentFolderCalls,
} from "./agent-folders-port";
import { conversationPort } from "./conversation-port";

/**
 * The voice conversation with the agent that is open when the pane opens. An agent on this computer,
 * or on a joined server with `live-voice-v1`, uses Codex live voice when the user turned it on in
 * Settings → Voice, whatever the agent's provider: the voice sends each request to the agent. A failed read of that setting keeps the conversation that
 * transcribes on this computer. A conversation that still runs from an earlier visit to the pane shows again.
 * The browser client has only Codex live voice: its runtime gives the port only when the user turned it on.
 */
function VoiceConversationPane(paneProps: { resizer: RightPanelResizerProps }) {
  const controller = useConversationController();
  const { props } = useConversationViewScope();
  const running = untrack(() => (props.agent ? controller.voiceSessions.running(props.agent.id) : null));
  const runtimeLive = untrack(() => props.runtime?.liveVoice);
  if (runtimeLive) {
    const liveKind: VoiceConversationKind = running ?? "codex-live";
    return <VoiceConversation kind={liveKind} port={runtimeLive} resizer={paneProps.resizer} />;
  }
  // Live voice runs in the Codex App Server of the agent's server. An older joined server cannot start
  // it, so its agents transcribe. Without a ChatGPT sign-in of that server's Codex, the voice transcribes.
  const codex = untrack(
    () =>
      (props.server?.kind !== "remote" || serverSupportsCapability(props.server, "live-voice-v1")) &&
      codexLiveAccess(props.agentStatus.providers) !== "signIn",
  );
  const [kind, setKind] = createSignal<VoiceConversationKind | null>(running ?? (codex ? null : "transcribed"));
  if (!running && codex)
    void speechPort()
      .voice.getSpeechSettings()
      .then(
        (settings) => setKind(settings.codexLive ? "codex-live" : "transcribed"),
        () => setKind("transcribed"),
      );
  return (
    <Show when={kind()} keyed>
      {(next) => <VoiceConversation kind={next} resizer={paneProps.resizer} />}
    </Show>
  );
}

function VoiceConversation(paneProps: {
  kind: VoiceConversationKind;
  port?: CodexLivePort;
  resizer: RightPanelResizerProps;
}) {
  const controller = useConversationController();
  const { props, startVoiceConversation, closeSidePanelPane } = useConversationViewScope();
  const agentId = untrack(() => props.agent?.id);
  if (!agentId) return null;
  const serverId = untrack(() => props.server?.id ?? LOCAL_SERVER_ID);
  const kind = untrack(() => paneProps.kind);
  const port = untrack(() => paneProps.port);
  // The conversation outlives this pane: another tab or chat keeps it, and closing the Voice tab ends it.
  const conversation = controller.voiceSessions.open(agentId, kind, () =>
    kind === "codex-live"
      ? createCodexLiveConversation({ agentId, serverId, ...(port ? { port } : {}) })
      : startVoiceConversation(agentId),
  );
  // Codex live voice speaks at the speed of the realtime model, so it has no speed button.
  const transcribed = kind === "transcribed";
  const replySpeed = () => (transcribed ? speechSpeed() : undefined);
  const cycleSpeed = transcribed ? cycleSpeechSpeed : undefined;
  return (
    <Show when={props.agent}>
      {(agent) => (
        <VoicePanel
          agent={agent()}
          phase={conversation.phase()}
          muted={conversation.muted()}
          heard={conversation.heard()}
          said={conversation.said()}
          levels={conversation.levels()}
          error={conversation.error()}
          onToggleMute={conversation.toggleMute}
          onInterrupt={conversation.interrupt}
          onEnd={() => closeSidePanelPane("voice")}
          speed={replySpeed()}
          onCycleSpeed={cycleSpeed}
          resizer={paneProps.resizer}
        />
      )}
    </Show>
  );
}

/** @internal Stable HMR boundary for conversation panels. */
export function ConversationPanels(panelProps: { onOpenUsage?: ((trigger: HTMLButtonElement) => void) | undefined }) {
  const controller = useConversationController();
  const {
    actingBrowserControl,
    agentReady,
    activateBrowserTab,
    activeBrowserTab,
    agentActivity,
    browserControlAgent,
    browserPanelWidth,
    browserSidebarOpen,
    browserExpandedOpen,
    browserTabs,
    closeShownSidePanelFile,
    closeBrowserTab,
    downloadSidebarFile,
    revealSidebarFile,
    conversationPanelElement,
    filePreviewOpen,
    filesOpen,
    knowledgePort,
    refreshKnowledgeBases,
    activeKnowledgeCitation,
    knowledgePreviewOpen,
    closeKnowledgeCitation,
    openBrowserAddress,
    openExternalMessageUrl,
    openRoutineRunMessage,
    openSharedFile,
    openSideQuestion,
    presentedQueueDeliveries,
    previewAttachment,
    openSidebarFileExternally,
    openWorkspaceFolder,
    openWorkspaceFolderEntry,
    previewQuoteId,
    previewFileKey,
    previewWorkspaceAgentId,
    quoteSelection,
    addPageText,
    setPageContext,
    sidebarFileBack,
    openSidebarFileBack,
    props,
    setActiveRightPanel,
    setBrowserPanelWidth,
    setSettingsPanelWidth,
    handleRoutineSettingsRequest,
    closeDirectRoutineSettings,
    sidebarFilePreview,
    settingsOpen,
    skillSettingsRequest,
    instructionsSettingsRequest,
    routineSettingsRequest,
    directRoutineAgentId,
    settingsModel,
    settingsProvider,
    settingsReasoning,
    updateRuntimeSettings,
    fastMode,
    ultrafast,
    fastModeChange,
    activeRightPanel,
    sidePanel,
    sidePanelOpen,
    setSidePanelMaximized,
    openSidePanelPane,
    toggleSidePanel,
    toggleSubagentPanel,
    closeSidePanelPane,
    openSidePanelFile,
    closeSidePanelFile,
    moveSidePanelFile,
    sideQuestion,
    setSideQuestionDraft,
    askSideQuestion,
    installedSkills,
    installedSkillsLoadFailed,
    mcpServers,
    voiceConversationAvailable,
    panelSubagentId,
    channel,
    replyJump,
  } = useConversationViewScope();
  const { t, errorMessage, format } = useText();
  /** The web client asks the host. Desktop asks main, which asks a joined server's host. */
  const publishCalls = (): AgentTemplatePublishCalls => {
    if (props.runtime?.admin) return props.runtime.admin.agentTemplates;
    const server = props.server;
    if (server?.kind !== "remote") return agentTemplatesPort().agentTemplates;
    const { agent } = agentTemplatesPort();
    return {
      preview: (agentId) => agent.previewAgentTemplate(agentId, server.id),
      publish: (input) => agent.publishAgentTemplate(input, server.id),
      unpublish: (agentId) => agent.unpublishAgentTemplate(agentId, server.id),
    };
  };
  const publishAgent = createPublishAgent((url) => void conversationRuntime(props).openUrl(url), publishCalls);
  // This computer reads the skills of its own agents from the workspace. A joined host publishes its
  // own agents, for an owner or admin, when it serves `agent-publish-v1`.
  // A remote agent's host resolves its settings, so the account defaults of this computer do not apply.
  const localAgentDefaults = () => (props.server?.kind === "local" ? props.agentDefaults : undefined);
  const localFolderCalls = agentFolderCalls();
  // An agent's folders are on the computer that runs it. A joined server serves them through
  // `agent-folders-v1` for an owner or admin, and the folder browser lists the folders of the host.
  const [folderPick, setFolderPick] = createSignal<
    (HostFolderPick & { serverId: string; agentId: string; done: (path: string | null) => void }) | null
  >(null);
  const finishFolderPick = (path: string | null) => {
    const pick = folderPick();
    setFolderPick(null);
    pick?.done(path);
  };
  // The web client gets the calls from its runtime, which gives them only for such a host and user.
  const webFolderApi = createMemo(() => props.runtime?.agentFolders);
  const folderServerId = createMemo(() => {
    if (props.runtime) return webFolderApi() ? props.server?.id : undefined;
    return props.server?.kind === "remote" && serverCanAdminister(props.server, "agent-folders-v1")
      ? props.server.id
      : undefined;
  });
  const folderCalls = createMemo(() => {
    if (!props.runtime && props.server?.kind === "local") return localFolderCalls;
    const serverId = folderServerId();
    if (serverId === undefined) return undefined;
    const api = webFolderApi();
    const pick: HostFolderPickFn = (agentId, mode, start) =>
      new Promise((done) => {
        // A pick that is still open closes as a cancel.
        folderPick()?.done(null);
        const agentName = props.agent?.id === agentId ? props.agent.name : "";
        setFolderPick({ mode, agentName, start, serverId, agentId, done });
      });
    return remoteAgentFolderCalls(serverId, pick, api);
  });
  const browsePickFolders = (path: string | null) => {
    const pick = folderPick();
    if (!pick) return Promise.reject(new Error(t("agentSettings.folders.browse.failed")));
    return browseHostFolders(pick.serverId, pick.agentId, path, webFolderApi());
  };
  const openInstructionsLink = (url: string) => void openExternalMessageUrl(url);
  const localInstructions = { ...agentInstructionsCalls(), openLink: openInstructionsLink };
  // The file on this computer, or on a joined server that lets an owner or admin edit it. The calls
  // follow the server id, so a new summary of the same server keeps the open page.
  const webInstructionsApi = createMemo(() => props.runtime?.agentInstructions);
  const instructionsServerId = createMemo(() => {
    if (props.runtime) return webInstructionsApi() ? props.server?.id : undefined;
    return props.server?.kind === "remote" && serverCanAdminister(props.server, "agent-instructions-v1")
      ? props.server.id
      : undefined;
  });
  const instructionsCalls = createMemo(() => {
    if (!props.runtime && props.server?.kind === "local") return localInstructions;
    const serverId = instructionsServerId();
    return serverId === undefined
      ? undefined
      : { ...agentInstructionsCalls(serverId, webInstructionsApi()), openLink: openInstructionsLink };
  });
  // A joined server's routine destinations, for an owner or admin. The web client gets the calls from its runtime.
  // Copy run command: this computer, or a joined host that serves `routine-run-command-v1` to this
  // owner or admin. The command runs in a shell on the host.
  const routineRunCommand = createMemo(() => {
    if (props.runtime) return props.runtime.routineRunCommand;
    return serverCanAdminister(props.server, ROUTINE_RUN_COMMAND_CAPABILITY)
      ? window.crewbot.agent.automationRunCommand
      : undefined;
  });
  const routineResultsServerId = createMemo((): string | RoutineResultsCalls | undefined => {
    if (props.runtime) return props.runtime.routineResultCalls;
    return props.server?.kind === "remote" && serverCanAdminister(props.server, "routine-results-v1")
      ? props.server.id
      : undefined;
  });
  // The memory cap of a joined server, for an owner or admin. It is read each time the settings open,
  // so a change in Server Settings shows there. A member sees no cap; the host still refuses a memory past it.
  const memoryLimitServerId = createMemo(() => {
    if (props.runtime) return props.runtime.agentMemoryLimit ? props.server?.id : undefined;
    return props.server?.kind === "remote" && serverCanAdminister(props.server, AGENT_MEMORY_LIMIT_CAPABILITY)
      ? props.server.id
      : undefined;
  });
  const readMemoryLimit = (serverId: string): Promise<number> => {
    const web = props.runtime?.agentMemoryLimit;
    if (props.runtime) return web ? web() : Promise.reject(new Error(t("conversation.panels.tryAgain")));
    return window.crewbot.hostAdmin.getAgentMemoryLimit(serverId).then(({ limit }) => limit);
  };
  const [remoteMemoryLimit, setRemoteMemoryLimit] = createSignal<{ serverId: string; limit: number } | null>(null);
  createEffect(
    () => (settingsOpen() ? memoryLimitServerId() : undefined),
    (serverId) => {
      if (serverId === undefined) return;
      let current = true;
      untrack(() => readMemoryLimit(serverId)).then(
        (limit) => {
          if (current) setRemoteMemoryLimit({ serverId, limit });
        },
        () => {},
      );
      return () => {
        current = false;
      };
    },
  );
  /** The cap that the memories page shows: this computer's, or the one read from the joined server. */
  const agentMemoryLimit = (): number | undefined => {
    if (props.server?.kind === "local") return props.agentMemoryLimit;
    const remote = remoteMemoryLimit();
    return remote && remote.serverId === memoryLimitServerId() ? remote.limit : undefined;
  };
  const canPublish = () =>
    canPublishAgentTemplate(props.server, Boolean(props.runtime), props.runtime?.admin !== undefined);
  // The web client asks the host directly; desktop goes through main for this computer and for a joined server.
  // The calls follow the server id, so a new summary of the same server keeps the loaded profiles.
  const browserProfileServerId = createMemo(() =>
    props.server && serverSupportsCapability(props.server, BROWSER_PROFILES_CAPABILITY) ? props.server.id : undefined,
  );
  const browserProfileCalls = createMemo(() => {
    if (props.runtime) return props.runtime.browserProfiles;
    const serverId = browserProfileServerId();
    return serverId === undefined ? undefined : desktopBrowserProfileCalls(serverId);
  });
  // Any member keeps an own level for each agent. The calls follow the server id, as above, and a
  // new server gets new calls, so its panel does not show the levels of the server before.
  const notificationLevelServerId = createMemo(() =>
    props.server && serverSupportsCapability(props.server, AGENT_NOTIFICATION_LEVELS_CAPABILITY)
      ? props.server.id
      : undefined,
  );
  const notificationLevelCalls = createMemo((): AgentNotificationLevelCalls | undefined => {
    const serverId = notificationLevelServerId();
    if (serverId === undefined) return undefined;
    const remote = props.runtime;
    if (remote) {
      const calls = remote.agentNotificationLevels;
      return calls ? { list: () => calls.list() } : undefined;
    }
    return {
      list: () => conversationPort().agent.listAgentNotificationLevels(serverId),
      subscribe: (listener) =>
        conversationPort().agent.onScopedEvent((scoped) => {
          if (scoped.serverId === serverId && scoped.event.type === "agent-notification-levels-changed")
            listener({ server: scoped.event.server, agents: scoped.event.agents });
        }),
    };
  });
  const openNotificationSettings = (trigger: HTMLElement) => {
    const serverId = props.server?.id;
    if (serverId) props.onOpenNotificationSettings?.(serverId, trigger);
  };
  /** Desktop reads storage through preload. The web client needs the storage calls of its runtime. */
  const storageReachable = () => !props.runtime || props.runtime.storageCalls !== undefined;
  let browserPreviewTrigger: HTMLButtonElement | undefined;
  /** The files of the chat, or of the channel. A chat without a thread has no files. */
  const filesSource = (): ChatFilesSource | undefined => {
    if (channel) return { scope: "channel", channelId: channel.id };
    const threadId = props.agent?.threadId;
    return threadId ? { scope: "conversation", conversationId: threadId } : undefined;
  };
  /** A joined server lists the files of a channel only with `storage-channel-v1`. */
  const filesServer = () => {
    const server = props.server;
    if (!storageReachable()) return undefined;
    if (channel) return serverHasChannelStorage(server) ? server : undefined;
    return serverHasStorage(server) ? server : undefined;
  };
  const filesTitle = () => channel?.name() ?? props.agent?.name ?? "this chat";
  /** A channel message shows in this view. An agent chat opens it as a search result does. */
  function showFileMessage(messageId: string) {
    if (channel) void replyJump.reveal(messageId, undefined, undefined);
    else void props.onOpenSearchMessage?.(messageId);
  }
  /**
   * A channel has a Browser pane while a member can open a tab there, or while its members' threads
   * have tabs. A member with no thread in the channel yet has no tab there.
   */
  const channelBrowserPane = () => !channel || channel.browserOwner() !== null || browserTabs().length > 0;
  /**
   * The panes this chat can open. The web client has a Files pane only when its runtime has the storage
   * calls, and a chat without a thread has no files.
   */
  const sidePanelPanes = createMemo((): SidePanelPane[] => [
    ...(props.browserEnabled !== false && channelBrowserPane() ? (["browser"] as const) : []),
    ...(filesServer() && filesSource() ? (["files"] as const) : []),
    ...(channel ? (["settings"] as const) : []),
    ...(props.agent && voiceConversationAvailable() ? (["voice"] as const) : []),
  ]);
  /** The subagent in the Subagent pane, from the newest turn that has it. */
  const panelSubagent = createMemo(() => {
    const subagentId = panelSubagentId();
    if (!subagentId) return undefined;
    for (let index = props.messages.length - 1; index >= 0; index -= 1) {
      const found = props.messages[index]?.subagents?.find((subagent) => subagent.id === subagentId);
      if (found) return found;
    }
    return undefined;
  });
  const settingsMaxWidth = () =>
    Math.min(
      SETTINGS_PANEL_MAX,
      Math.max(
        SETTINGS_PANEL_DEFAULT,
        (conversationPanelElement()?.clientWidth || window.innerWidth) -
          (CONVERSATION_MIN_WIDTH + SIDE_PANEL_RESIZER_WIDTH),
      ),
    );
  const availableSideWidth = () =>
    Math.max(
      200,
      (conversationPanelElement()?.clientWidth || window.innerWidth) -
        (CONVERSATION_MIN_WIDTH + SIDE_PANEL_RESIZER_WIDTH),
    );
  const sidePanelMinWidth = () => Math.min(SIDE_PANEL_MIN_WIDTH, availableSideWidth());
  const sidePanelMaxWidth = () => Math.min(SIDE_PANEL_MAX_WIDTH, Math.max(sidePanelMinWidth(), availableSideWidth()));
  const clampSidePanelWidth = (value: number) =>
    Math.round(Math.min(sidePanelMaxWidth(), Math.max(sidePanelMinWidth(), value)));
  const rightPanelResizer: RightPanelResizerProps = {
    get value() {
      return browserPanelWidth();
    },
    defaultValue: SIDE_PANEL_DEFAULT_WIDTH,
    min: sidePanelMinWidth,
    max: sidePanelMaxWidth,
    onResize: (width) => setBrowserPanelWidth(clampSidePanelWidth(width)),
    onResizeEnd: (width) => {
      const next = clampSidePanelWidth(width);
      setBrowserPanelWidth(next);
      savePanelWidth(PANEL_STORAGE_KEY, next);
    },
    onParentResize: () => {
      const preferred = readPanelWidth(
        PANEL_STORAGE_KEY,
        SIDE_PANEL_DEFAULT_WIDTH,
        sidePanelMinWidth(),
        SIDE_PANEL_MAX_WIDTH,
      );
      setBrowserPanelWidth(clampSidePanelWidth(preferred));
    },
    onReset: () => {
      window.localStorage.removeItem(PANEL_STORAGE_KEY);
      setBrowserPanelWidth(clampSidePanelWidth(SIDE_PANEL_DEFAULT_WIDTH));
    },
  };
  /** Agent settings > Files. */
  const agentFiles = (server: ServerSummary | undefined, agentId: string): AgentFilesOptions | undefined => {
    if (!storageReachable() || !serverHasStorage(server)) return undefined;
    return {
      serverId: server.id,
      calls: props.runtime?.storageCalls,
      canManage: canManageStorage(server),
      onOpenWorkspace:
        server.kind === "local"
          ? () =>
              void conversationPort()
                .storage.openLocation({ agentId })
                .catch((error) =>
                  actionToast.error(t("conversation.panels.openWorkspaceFailed"), {
                    ...{
                      description: errorMessage(error, t("conversation.panels.tryAgain")),
                    },
                    report: { operation: "turn", source: "action", cause_code: classifyFailure(error) },
                  }),
                )
          : undefined,
      onPreviewFile: (file) => void previewAttachment(file),
      onShowMessage: (messageId) => void openRoutineRunMessage(messageId),
      // The agent's chat is behind the settings, so closing them opens it.
      onOpenConversation: () => setActiveRightPanel("none"),
    };
  };
  createEffect(
    () => ({ expanded: browserExpandedOpen(), suspended: props.globalOverlayOpen }),
    ({ expanded, suspended }) => {
      if (!expanded || suspended) return;
      const frame = conversationPanelElement()?.closest<HTMLElement>(".app-frame");
      if (!frame) return;
      const wasInert = frame.inert;
      frame.inert = true;
      return () => {
        frame.inert = wasInert;
      };
    },
  );
  createEffect(browserSidebarOpen, (open, previous) => {
    if (open && previous === false) onSettled(() => browserPreviewTrigger?.focus());
  });
  /**
   * A plain accessor, not a conditional in the prop: the compiler makes that a memo, and the tabs read
   * it first in an effect callback when the last tab closes, which halts the reactive system.
   */
  const agentKnowledgeOptions = () => {
    const port = knowledgePort();
    if (!port) return undefined;
    return {
      port,
      onOpenWorkbench: props.onOpenKnowledgeTarget ? () => props.onOpenKnowledgeTarget?.({}) : undefined,
      onChanged: () => void refreshKnowledgeBases(),
    };
  };
  const selectedPane = () =>
    activeRightPanel() === "side-panel" || activeRightPanel() === "knowledge-preview" ? null : sidePanel().selected;
  /** The browser tabs that an agent acts in now. Their previews show the page more often. */
  const busyBrowserTabIds = createMemo(
    () => new Set(props.browserControlState.sessions.flatMap((session) => (session.tabId ? [session.tabId] : []))),
  );
  const launcherShown = () => activeRightPanel() === "side-panel";
  /** The file that shows, and whose tab is selected. */
  const shownFile = () => (filePreviewOpen() ? sidePanel().file : null);
  const directRoutinesPort = createMemo(() => {
    const agent = props.agent;
    if (!agent) return null;
    const localHost = props.server?.kind === "local";
    const legacy = agentRoutinesPort(
      agent.id,
      (
        localHost
          ? agentAutomationAllowed(agent, localAgentDefaults() ?? DEFAULT_AGENT_DEFAULTS)
          : agent.allowAutomation === true
      )
        ? routineRunCommand()
        : undefined,
      localHost,
      props.runtime?.routines,
      routineResultsServerId(),
      localHost || (props.server?.kind === "remote" && serverSupportsCapability(props.server, "routines-once-v1")),
    );
    const eventApi = desktopChatEventRoutinesApi(props.server, props.runtime) ?? props.runtime?.admin?.eventRoutines;
    return eventApi ? eventRoutinesPort({ kind: "agent", id: agent.id }, eventApi, legacy) : legacy;
  });
  /**
   * Plain accessors, not inline conditional props: Solid 2 compiles conditional JSX props into lazy
   * memos, which throw PRIMITIVE_IN_EFFECT_CALLBACK if first read inside an effect callback.
   */
  const directRoutineAgent = () => props.agent ?? undefined;
  const directRoutineSelectionRequest = () => {
    const request = routineSettingsRequest();
    return request && request.agentId === props.agent?.id ? request : null;
  };
  const directRoutineOpenRun = () => (props.onOpenSearchMessage ? openRoutineRunMessage : undefined);
  const [searchFocusRequest, setSearchFocusRequest] = createSignal(0);
  const actingSidePanelAgentName = () =>
    actingBrowserControl() ? (browserControlAgent()?.name ?? t("conversation.header.agentFallback")) : undefined;
  const hasOpenSideTabs = () => sidePanel().panes.length + sidePanel().files.length > 0;
  const closeAllSidePanelTabs = () => {
    for (const file of [...sidePanel().files]) closeSidePanelFile(file.key);
    for (const pane of [...sidePanel().panes]) closeSidePanelPane(pane);
    setActiveRightPanel("side-panel");
  };
  const recentFileItems = createMemo((): SidePanelRecentFileItem[] => {
    const items: SidePanelRecentFileItem[] = [];
    const seen = new Set<string>();
    for (const file of [...sidePanel().files].reverse()) {
      seen.add(file.key);
      items.push({
        id: `tab:${file.key}`,
        name: file.name,
        folder: file.folder,
        meta: t("conversation.sidePanel.status.openTab"),
        onSelect: () => openSidePanelFile(file.key),
      });
    }
    for (let index = props.messages.length - 1; index >= 0; index -= 1) {
      const attachments = props.messages[index]?.attachments;
      if (!attachments) continue;
      for (const attachment of attachments) {
        if (!canPreviewAttachment(attachment)) continue;
        const key = `attachment\u0000${attachment.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          id: `attachment:${attachment.id}`,
          name: attachment.name,
          folder: false,
          meta: format.fileSize(attachment.size),
          onSelect: () => void previewAttachment(attachment),
        });
      }
    }
    return items;
  });
  const subagentItems = createMemo((): SidePanelSubagentItem[] => {
    const items: SidePanelSubagentItem[] = [];
    const seen = new Set<string>();
    for (let index = props.messages.length - 1; index >= 0; index -= 1) {
      const list = props.messages[index]?.subagents;
      if (!list) continue;
      for (let subIndex = list.length - 1; subIndex >= 0; subIndex -= 1) {
        const subagent = list[subIndex];
        if (!subagent || seen.has(subagent.id)) continue;
        seen.add(subagent.id);
        items.push({
          id: subagent.id,
          title: subagent.title,
          status: subagent.status,
          meta: t(SUBAGENT_STATE_LABELS[subagent.status]),
          onSelect: () => toggleSubagentPanel(subagent.id),
        });
      }
    }
    return items;
  });
  const threadAndQuestionItems = createMemo((): SidePanelThreadOrQuestionItem[] => {
    const items: SidePanelThreadOrQuestionItem[] = [];
    for (const exchange of [...sideQuestion().exchanges].reverse()) {
      const answering = exchange.answer === null;
      items.push({
        id: `question:${exchange.id}`,
        title: exchange.question,
        kind: "question",
        active: answering,
        meta: t(answering ? "conversation.sidePanel.status.answering" : "conversation.sidePanel.status.answered"),
        onSelect: () => openSidePanelPane("question"),
      });
    }
    return items;
  });
  const taskItems = createMemo((): SidePanelTaskItem[] => {
    const items: SidePanelTaskItem[] = [];
    for (const delivery of presentedQueueDeliveries()) {
      if (delivery.status !== "queued" && delivery.status !== "starting") continue;
      const label =
        delivery.text.trim() ||
        delivery.attachments.map((attachment) => attachment.name).join(", ") ||
        t("queue.attachment");
      items.push({
        id: `queue:${delivery.id}`,
        title: label,
        kind: "queued",
        meta: t("conversation.sidePanel.status.queued"),
      });
    }
    for (const wait of props.waits ?? []) {
      const label = wait.note?.trim() || wait.requestText.trim();
      if (!label) continue;
      items.push({
        id: `wait:${wait.id}`,
        title: label,
        kind: "waiting",
        meta: t("conversation.sidePanel.status.waiting"),
      });
    }
    return items;
  });
  return (
    <>
      <HostFolderPicker request={folderPick()} browse={browsePickFolders} onDone={finishFolderPick} />
      <Show when={sidePanelOpen()}>
        <SidePanelHeader
          panes={sidePanel().panes}
          selected={selectedPane()}
          overviewSelected={launcherShown()}
          available={sidePanelPanes()}
          maximized={sidePanel().maximized}
          settingsLabel={channel ? t("channel.settings.title") : undefined}
          actingAgentName={actingSidePanelAgentName()}
          onSelect={openSidePanelPane}
          onSelectOverview={() => setActiveRightPanel("side-panel")}
          onFocusSearch={() => {
            setActiveRightPanel("side-panel");
            setSearchFocusRequest((current) => current + 1);
          }}
          onClose={closeSidePanelPane}
          files={{
            items: sidePanel().files,
            selectedKey: shownFile(),
            onSelect: openSidePanelFile,
            onClose: closeSidePanelFile,
            onMove: moveSidePanelFile,
          }}
          onToggleMaximized={() => setSidePanelMaximized(!sidePanel().maximized)}
          onCollapse={toggleSidePanel}
          onNewBrowserTab={() => {
            // The new tab shows in the Browser pane, so the pane comes to the front first.
            openSidePanelPane("browser");
            void openBrowserAddress(browserNewTabUrl(), true);
          }}
        />
      </Show>

      <Show when={launcherShown()}>
        <aside
          id="side-panel-overview"
          class="browser-panel side-panel-empty"
          aria-label={t("conversation.sidePanel.label")}
        >
          <SidePanelResizer {...rightPanelResizer} controls="side-panel-overview" />
          <SidePanelLauncher
            available={sidePanelPanes()}
            settingsLabel={channel ? t("channel.settings.title") : undefined}
            onOpen={openSidePanelPane}
            onOpenUrl={(url) => {
              openSidePanelPane("browser");
              void openBrowserAddress(url, true);
            }}
            onOpenSideQuestion={!channel && props.agent ? () => openSideQuestion() : undefined}
            onOpenAgentSettings={!channel && props.agent ? () => setActiveRightPanel("settings") : undefined}
            onCloseAllTabs={hasOpenSideTabs() ? closeAllSidePanelTabs : undefined}
            onCollapse={toggleSidePanel}
            onViewAllFiles={sidePanelPanes().includes("files") ? () => openSidePanelPane("files") : undefined}
            searchFocusRequest={searchFocusRequest()}
            recentFiles={recentFileItems()}
            subagents={subagentItems()}
            threadsAndQuestions={threadAndQuestionItems()}
            tasks={taskItems()}
          />
        </aside>
      </Show>

      <Show when={filePreviewOpen() && sidebarFilePreview()}>
        {(file) => {
          const attached = () => {
            const source = file().source;
            return source.kind === "attachment" ? source.attachment : null;
          };
          return (
            <Loading>
              <FilePreviewPanel
                allowExternalOpen={!props.runtime}
                macWindowControls={props.platform === "darwin"}
                preview={file().preview}
                directory={file().directory ?? null}
                agents={props.agents}
                defaultWidth={() => SIDE_PANEL_DEFAULT_WIDTH}
                maxWidth={sidePanelMaxWidth}
                onWidthChange={setBrowserPanelWidth}
                onOpenLink={(url) => void openExternalMessageUrl(url)}
                onOpenSharedFile={(path) => openSharedFile(path, "here")}
                onOpenWorkspaceFile={previewWorkspaceAgentId() ? openWorkspaceFolderEntry : undefined}
                onOpenWorkspaceFolder={openWorkspaceFolder}
                onBack={sidebarFileBack() === null ? undefined : openSidebarFileBack}
                sourceUrl={attached()?.previewUrl ?? null}
                pageUrl={htmlAttachmentPageUrl(attached()) ?? file().preview?.pageUrl}
                pageHtml={props.runtime?.visualPage ? htmlAttachmentPageHtml(attached(), file().preview) : undefined}
                fileKey={previewFileKey()}
                selectionQuoteId={previewQuoteId()}
                // A page quotes as a passage of its file, so the quote opens the page again.
                onPageQuote={(text) => {
                  const quoteId = previewQuoteId();
                  if (quoteId) quoteSelection(quoteId, text);
                }}
                // The page state goes with the message that holds the page, as in the chat.
                onPageContext={(text) => {
                  const id = attached()?.id;
                  const message = id && props.messages.find((item) => item.attachments?.some((file) => file.id === id));
                  if (message) setPageContext(message, text);
                }}
                onPageMessage={addPageText}
                isPageAppShortcut={isChatVisualAppShortcut}
                quoteShortcut={deviceQuoteShortcut(props.platform)}
                onOpenExternally={openSidebarFileExternally}
                onDownload={downloadSidebarFile}
                /* A browser cannot show a file in the file manager. */
                onReveal={props.runtime ? undefined : revealSidebarFile}
                onClose={closeShownSidePanelFile}
              />
            </Loading>
          );
        }}
      </Show>

      <Show when={knowledgePreviewOpen() && activeKnowledgeCitation()}>
        {(citation) => {
          const initialPage = () => citation().pageStart;
          const initialMode = () => {
            const page = initialPage();
            return page !== null && page > 0 ? ("file" as const) : ("chunks" as const);
          };
          return (
            <aside
              id="knowledge-citation-panel"
              class="browser-panel kb-citation-side-panel"
              aria-label={t("knowledgeChat.cite.panelTitle")}
            >
              <SidePanelResizer {...rightPanelResizer} controls="knowledge-citation-panel" />
              <header class="kb-citation-side-header">
                <div class="kb-citation-side-heading">
                  <BookOpen class="kb-inline-icon" aria-hidden="true" />
                  <h2 class="kb-citation-side-title" title={citation().docTitle}>
                    {citation().docTitle}
                  </h2>
                </div>
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  label={t("knowledgeChat.cite.panelClose")}
                  onClick={() => closeKnowledgeCitation()}
                >
                  <X aria-hidden="true" />
                </IconButton>
              </header>
              <div class="kb-citation-side-body">
                <Show
                  when={knowledgePort()}
                  fallback={
                    <div class="kb-citation-side-empty">
                      <p class="kb-muted-copy">{t("knowledgeChat.cite.previewUnavailable")}</p>
                    </div>
                  }
                >
                  {(port) => (
                    <Loading>
                      <KnowledgeDocumentPreviewBody
                        port={port()}
                        docId={citation().docId}
                        filename={citation().docTitle}
                        initialMode={initialMode()}
                        initialPage={initialPage()}
                        highlightChunkId={citation().chunkId}
                        onOpenLink={(url) => void openExternalMessageUrl(url)}
                        onOpenInKnowledge={
                          props.onOpenKnowledgeTarget
                            ? () =>
                                props.onOpenKnowledgeTarget?.({
                                  kbId: citation().kbId,
                                  docId: citation().docId,
                                  page: initialPage() ?? undefined,
                                  chunkId: citation().chunkId,
                                  mode: initialMode(),
                                })
                            : undefined
                        }
                      />
                    </Loading>
                  )}
                </Show>
              </div>
            </aside>
          );
        }}
      </Show>

      <Show when={filesOpen() && filesServer()}>
        {(server) => (
          <Show when={filesSource()}>
            {(source) => (
              <Loading>
                <ChatFilesPanel
                  serverId={server().id}
                  source={source()}
                  conversationTitle={filesTitle()}
                  canManage={canManageStorage(server())}
                  onClose={() => closeSidePanelPane("files")}
                  onPreviewFile={(file) => void previewAttachment(file)}
                  onShowMessage={showFileMessage}
                  resizer={rightPanelResizer}
                  calls={props.runtime?.storageCalls}
                />
              </Loading>
            )}
          </Show>
        )}
      </Show>

      <Show when={activeRightPanel() === "question" && props.agent}>
        {(agent) => (
          <SideQuestionPanel
            agent={agent()}
            agents={props.agents}
            exchanges={sideQuestion().exchanges}
            skills={installedSkills()}
            skillsLoadFailed={installedSkillsLoadFailed()}
            mcpServers={mcpServers()}
            error={sideQuestion().error}
            draft={sideQuestion().draft}
            focusRequest={sideQuestion().focusRequest}
            onDraftChange={setSideQuestionDraft}
            onAsk={askSideQuestion}
            onClosePanel={() => closeSidePanelPane("question")}
            onOpenLink={(url) => void openExternalMessageUrl(url)}
            macWindowControls={props.platform === "darwin"}
            resizer={rightPanelResizer}
          />
        )}
      </Show>

      {/* Keyed, so another agent or server gets its own conversation; closing the Voice tab ends it. */}
      <Show
        when={
          activeRightPanel() === "voice" &&
          voiceConversationAvailable() &&
          props.agent &&
          `${props.server?.id ?? "local"}:${props.agent.id}`
        }
        keyed
      >
        <VoiceConversationPane resizer={rightPanelResizer} />
      </Show>

      <Show when={activeRightPanel() === "subagent"}>
        <SubagentPanel
          subagent={panelSubagent()}
          agentName={props.agent?.name ?? ""}
          onClosePanel={() => closeSidePanelPane("subagent")}
          resizer={rightPanelResizer}
        />
      </Show>

      <Show when={browserSidebarOpen() || browserExpandedOpen()}>
        <BrowserPreviewSidebar
          tabs={browserTabs()}
          busyTabIds={busyBrowserTabIds()}
          hidden={browserExpandedOpen()}
          suspended={props.browserVisibilitySuspended || props.globalOverlayOpen}
          contextKey={`${props.server?.id ?? "local"}:${props.agent?.id ?? ""}`}
          defaultWidth={() => SIDE_PANEL_DEFAULT_WIDTH}
          maxWidth={sidePanelMaxWidth}
          onWidthChange={setBrowserPanelWidth}
          capturePreview={props.runtime?.browser.capturePreview}
          onOpenTab={(tabId, trigger) => {
            browserPreviewTrigger = trigger;
            if (activeBrowserTab()?.id !== tabId) activateBrowserTab(tabId);
            setActiveRightPanel("browser-expanded");
          }}
          onCloseTab={(tabId) => void closeBrowserTab(tabId)}
          onNewTab={() => void openBrowserAddress(browserNewTabUrl(), true)}
        />
      </Show>

      <Show when={browserSidebarOpen() || browserExpandedOpen()}>
        <Portal>
          <div class="ui-dialog-overlay browser-expanded-backdrop" hidden={!browserExpandedOpen()} aria-hidden="true" />
          <BrowserFullViewAdapter />
        </Portal>
      </Show>

      {channel ? (
        <Show when={settingsOpen()}>
          <channel.SettingsPane
            maxWidth={settingsMaxWidth}
            onWidthChange={setSettingsPanelWidth}
            onClose={() => closeSidePanelPane("settings")}
          />
        </Show>
      ) : null}
      <Show when={settingsOpen() && props.agent}>
        {(agent) => (
          <Loading>
            <AgentSettingsPanel
              remoteClient={Boolean(props.runtime)}
              localHost={props.server?.kind === "local"}
              routinesOnce={
                props.server?.kind === "remote" && serverSupportsCapability(props.server, "routines-once-v1")
              }
              routineResultsServerId={routineResultsServerId()}
              routineRunCommand={routineRunCommand()}
              folders={folderCalls()}
              knowledge={agentKnowledgeOptions()}
              instructionsFile={instructionsCalls()}
              sessionSettingsEditable={serverCanAdminister(props.server, "agent-session-settings-v1")}
              adminCalls={props.runtime?.admin}
              skillCatalog={props.runtime?.skillCatalog}
              skillsMarketplaceOpen={props.skillsMarketplaceOpen}
              workspaceCovered={props.workspaceCovered}
              onAddFromMarketplace={
                serverCanAdminister(props.server, "skills-admin-v1") ? props.onOpenMarketplace : undefined
              }
              skillsMode={agentSkillsMode(props.server, props.runtime)}
              skillsServerId={props.server?.id}
              previewWorkspaceFile={(path) =>
                conversationRuntime(props).agent.previewWorkspaceFile({ agentId: agent().id, path })
              }
              tablesVisible={
                (!props.runtime || props.runtime.admin !== undefined) &&
                serverCanAdminister(props.server, "shared-tables-v1")
              }
              autoApprove={props.agentAutoApproves}
              onUpdatePermissions={props.onUpdateAgentPermissions}
              computerUseEditable={props.server?.kind === "local" || props.remoteComputerUseLoaded === true}
              automationEditable={
                props.server?.kind === "local" ||
                (serverCanAdminister(props.server, "agent-host-settings-v1") && agent().allowAutomation !== undefined)
              }
              busyMessageModeEditable={props.server?.kind === "local" || props.remoteBusyMessageModeLoaded === true}
              busyMessageDefaultIsHost={props.server?.kind === "remote"}
              newChatEditable={props.server?.kind === "local" || props.remoteNewChatLoaded === true}
              quickAcknowledgementEditable={props.server?.kind === "local" || props.remotePlanCardLoaded === true}
              // The same speed and Speed select as the model picker of the chat header.
              fastMode={fastMode()}
              ultrafast={ultrafast()}
              onFastModeChange={fastModeChange()}
              backupModelsEditable={props.server?.kind === "local" || props.remoteBackupModelsLoaded === true}
              usageLimited={props.usageLimited}
              providerFailed={props.providerFailed}
              defaultBusyMessageMode={props.defaultBusyMessageMode}
              agentDefaults={localAgentDefaults()}
              memoryLimit={agentMemoryLimit()}
              agents={props.agents}
              onStartNewChat={props.onClearAgentContext}
              onDeleteHistory={props.onDeleteAgentHistory}
              onCreateSkill={
                serverCanAdminister(props.server, "skills-admin-v1") &&
                agentReady() &&
                !controller.submitting() &&
                controller.voicePhase() === "idle" &&
                !controller.editingDeliveryId()
                  ? () => {
                      if (!props.agent || !props.server) return;
                      controller.startSkillCreation({ serverId: props.server.id, agentId: props.agent.id });
                      setActiveRightPanel("none");
                    }
                  : undefined
              }
              onTrySkill={
                serverCanAdminister(props.server, "skills-admin-v1") &&
                agentReady() &&
                !controller.submitting() &&
                controller.voicePhase() === "idle" &&
                !controller.editingDeliveryId()
                  ? (skill) => {
                      if (!props.agent || !props.server) return;
                      controller.appendSkillExample({ serverId: props.server.id, agentId: props.agent.id }, skill);
                      setActiveRightPanel("none");
                    }
                  : undefined
              }
              onOpenUsage={panelProps.onOpenUsage}
              onPublish={canPublish() ? () => publishAgent.open(agent().id) : undefined}
              agent={agent()}
              runtimeSettings={{
                provider: settingsProvider(),
                model: settingsModel(),
                reasoningEffort: settingsReasoning(),
              }}
              agentStatus={props.agentStatus}
              providerRuntimeStatuses={props.providerRuntimeStatuses}
              customProviders={props.customProviders}
              customAgents={props.customAgents}
              onDownloadProvider={props.onDownloadProvider}
              onCancelProviderDownload={props.onCancelProviderDownload}
              onConnectProvider={props.onConnectProvider}
              canConnectProvider={props.canConnectProvider}
              onManageProviders={props.onManageProviders}
              browserProfileCalls={
                serverCanAdminister(props.server, BROWSER_PROFILES_CAPABILITY) ? browserProfileCalls() : undefined
              }
              onManageBrowserProfiles={props.onManageBrowserProfiles}
              notificationLevelCalls={notificationLevelCalls()}
              serverNotificationLevel={props.server?.notificationLevel}
              onOpenNotificationSettings={
                props.onOpenNotificationSettings && props.server ? openNotificationSettings : undefined
              }
              modelOptions={props.modelOptions}
              working={agentActivity() === "Working"}
              maxWidth={settingsMaxWidth}
              onClose={() => (channel ? closeSidePanelPane("settings") : setActiveRightPanel("none"))}
              onWidthChange={setSettingsPanelWidth}
              onUpdateAgent={props.onUpdateAgent}
              onUpdateRuntimeSettings={updateRuntimeSettings}
              onSetAgentAvatar={props.onSetAgentAvatar}
              skillSelectionRequest={skillSettingsRequest()?.agentId === agent().id ? skillSettingsRequest() : null}
              instructionsRequest={
                instructionsSettingsRequest()?.agentId === agent().id ? instructionsSettingsRequest() : null
              }
              onOpenRoutineRun={props.onOpenSearchMessage ? openRoutineRunMessage : undefined}
              files={agentFiles(props.server, agent().id)}
              eventRoutines={desktopChatEventRoutinesApi(props.server, props.runtime)}
              routines={props.runtime?.routines}
              memoriesApi={props.runtime?.agentMemories}
            />
          </Loading>
        )}
      </Show>

      <Show
        when={
          !channel &&
          props.agent &&
          directRoutineAgentId() === props.agent.id &&
          (!props.runtime || props.runtime.routines !== undefined) &&
          directRoutinesPort()
        }
      >
        {(port) => (
          <AgentRoutinesSettings
            entryMode="direct"
            agent={directRoutineAgent()}
            port={port()}
            onCountChange={() => undefined}
            onClose={closeDirectRoutineSettings}
            selectionRequest={directRoutineSelectionRequest()}
            onSelectionRequestHandled={handleRoutineSettingsRequest}
            onOpenRun={directRoutineOpenRun()}
          />
        )}
      </Show>

      {publishAgent.dialog()}
    </>
  );
}

const AgentSettingsPanel = lazy(loadAgentSettingsPanel);
const BrowserFullViewAdapter = lazy(() => import("./BrowserFullViewAdapter"));
const FilePreviewPanel = lazy(() => import("./FilePreviewPanel"));
const ChatFilesPanel = lazy(() => import("../files/ChatFilesPanel"));
const KnowledgeDocumentPreviewBody = lazy(() =>
  import("@crewbot/ui/features/knowledge/KnowledgeDocumentPreview").then((module) => ({
    default: module.KnowledgeDocumentPreviewBody,
  })),
);

const BrowserPreviewSidebar = lazy(() => import("./BrowserPreviewSidebar"));
