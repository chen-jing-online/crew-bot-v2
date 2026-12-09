import { type AgentProviderId, isKeyOnlyProvider, isKnownAgentProvider } from "@crewbot/contracts/agent-providers";
import {
  type AgentModelChoice,
  agentPermissionLevel,
  agentPermissionUpdate,
  type CentralAuthUser,
  DEFAULT_AGENT_ACCESS,
  sameAgentModelChoice,
  type UpdateAgentAdminSettingsInput,
  type UpdateAgentInput,
} from "@crewbot/contracts/ipc";
import { BROWSER_PROFILES_CAPABILITY } from "@crewbot/contracts/team-protocol/browser-profiles-v1";
import { CONVERSATION_UNREAD_FROM_CAPABILITY } from "@crewbot/contracts/team-protocol/conversation-unread-from-v1";
import { MESSAGE_DELETE_CAPABILITY } from "@crewbot/contracts/team-protocol/message-delete-v1";
import { MESSAGE_PINS_CAPABILITY } from "@crewbot/contracts/team-protocol/message-pins-v1";
import { hasVisibleToasts } from "@crewbot/ui";
import type { AgentMessage } from "@crewbot/ui/data";
import type { UsageLimitAskCardProps } from "@crewbot/ui/features/conversation/BackupModels";
import { unloadedHistory } from "@crewbot/ui/features/conversation/ChatScrollRail";
import type { ConversationHeaderMenu } from "@crewbot/ui/features/conversation/ConversationHeader";
import { sidebarAgentWaits } from "@crewbot/ui/features/sidebar/sidebar-agent-states";
import { useText } from "@crewbot/ui/text";
import { createMemo } from "solid-js";
import { appPort } from "../../app-port";
import { ProviderSignInDialogs } from "../../components/ProviderSignInDialogs";
import { useNavigation } from "../../navigation";
import { usePlatform } from "../../platform";
import { useProviders } from "../../providers";
import { quitShortcutHintShown } from "../../quit-shortcut-hint";
import { createScopeGuard } from "../../scope-lifetime";
import { useTurns } from "../../turns";
import { turnsPort } from "../../turns-port";
import { useAuth } from "../account/account-context";
import { useAgentActions } from "../agents/agent-actions";
import { attentionKey } from "../agents/agent-runtime-snapshot";
import { agentThreadAttention } from "../agents/agent-thread-attention";
import { useAgents } from "../agents/agents-context";
import { agentsPort } from "../agents/agents-port";
import { withHostAccountUsage } from "../agents/host-provider-accounts";
import { createRemoteAgentAdmin, updateRemoteAgent } from "../agents/remote-agent-admin";
import { useBrowserTabs } from "../browser/browser-context";
import { useChannels } from "../channels/channels-context";
import { useConnectors } from "../connectors/connectors-context";
import { useCustomAgents } from "../custom-agents/custom-agents-context";
import { remoteMcpSignIn, serverCanAdminister, serverSupportsCapability } from "../servers/server-capabilities";
import { createServerResponseStyle } from "../servers/server-personality";
import { useServerScope } from "../servers/server-scope";
import { useServerSettings } from "../servers/server-settings";
import { useServers } from "../servers/servers-context";
import { useSettings } from "../settings/settings-context";
import { useSidebar } from "../sidebar/sidebar-context";
import { isReaderAuthor } from "../team/reader-identity";
import { usePresence } from "../team/team-context";
import { useUsage } from "../usage/usage-context";
import { useWindowPage } from "../window/window-page-context";
import { Conversation } from "./Conversation";
import { useConversation } from "./conversation-context";
import { useConversationController } from "./conversation-controller-context";
import { messagePromptRequestKey, promptRequestKey } from "./conversation-keys";
import {
  createAgentMessageDeleteAccess,
  desktopAgentMessageDeleteAccess,
  readerCanDeleteMessage,
} from "./message-delete-access";
import { trackUsageLimitShown, usageLimitAskFrom } from "./usage-limit-ask";

/**
 * The transcript of the active Agent, with everything the composer needs to send
 * to it. The widest pane by props because `Conversation` is where the browser,
 * the queue, prompts, approvals and search all surface, and each of those is a
 * domain of its own.
 *
 * Everything here is a projection of the active Agent, so the whole component
 * reads `activeAgent()` and hands `Conversation` the slice for that id. It stays
 * mounted across an Agent change on purpose - `Conversation` owns the scroll and
 * composer state that survives one - which is why the id is read per prop
 * rather than captured once.
 */

export function WorkspaceConversation(props: { account: () => CentralAuthUser }) {
  const scopeIsCurrent = createScopeGuard();
  const serverScope = useServerScope();
  const platform = usePlatform();
  const connectors = useConnectors();
  const { activeServer, activeServerId, activeServerSupportsCapability, joinServerOpen } = useServers();
  const { pinnedSidebarItems, pinSidebarItem, unpinSidebarItem, sidebarLayout, mutateSidebarLayout } = useSidebar();
  const { deleteAgent } = useAgentActions();
  const { serverSettingsOpen, openServerSettings, openMcpSignIn, serverSettingsTargetId, serverSettingsMcpSignIns } =
    useServerSettings();
  const {
    appSettingsOpen,
    skillsMarketplaceOpen,
    setSkillsMarketplaceOpen,
    setPendingPluginSlug,
    setPendingPluginConnect,
    agentAutoApproves,
    generalSettings,
    openNotificationLevels,
  } = useSettings();
  const {
    providerRuntimeStatuses,
    providerRuntimeDownloadsAvailable,
    downloadProviderRuntime,
    cancelProviderRuntimeDownload,
    providerAdminServerId,
    connection,
    activeCustomProviders,
  } = useProviders();
  /**
   * The composer's sign-ins: Connect, and the code from the ⋯ menu. The dialog shows here only while
   * this surface started it: Settings shows its own for the sign-ins it starts.
   */
  const connectFromComposer = async (provider: AgentProviderId) => {
    // A key-only provider, such as Inception, signs in only with a key, which the server's Providers
    // settings take.
    const server = activeServer();
    if (isKeyOnlyProvider(provider) && server) openServerSettings(server.id, null, "providers");
    else await connection.connect(provider, "composer");
  };
  const signInWithCode = (provider: AgentProviderId) => connection.alternative(provider, "composer");
  const responseStyle = createServerResponseStyle(activeServer, window.crewbot.hostAdmin);
  const { customAgents } = useCustomAgents();
  const {
    agentStatus,
    hostAccountLimits,
    agentList,
    agentListConnecting,
    activeAgent,
    setActiveAgentId,
    userPausedAgentIds,
    modelOptions,
    settingsRequest,
    updateAgent,
    setAgentAvatar,
  } = useAgents();
  const {
    contextStates,
    activeQueue,
    activeWaits,
    activeRoutineIds,
    activeRoutines,
    pendingPrompts,
    approvals,
    approvalOfThread,
    activeTurns,
    turnProgress,
    turnStepLines,
    answerPrompt,
    respondToApproval,
    respondToApprovalRequest,
    respondToBrowserTakeover,
    cancelQueuedMessage,
    cancelWait,
    steerQueuedMessage,
    sendQueuedMessageNow,
    updateQueuedMessage,
    reorderQueue,
    stopActiveTurn,
    usageLimits,
    usageLimitedModels,
    waitedUsageLimits,
    setWaitedUsageLimits,
    failedModels,
    queues,
  } = useTurns();
  const {
    activeMessages,
    conversations,
    sendMessage,
    markAgentMessagesRead,
    markAgentMessagesUnread,
    deleteAgentMessage,
    messagePins,
    loadOlderAgentMessages,
    loadLatestAgentMessages,
    searchAgentMessages,
    setTeamTyping,
    presentPromptResolution,
  } = useConversation();
  const sendConversationMessage: typeof sendMessage = (
    body,
    attachmentDraftIds,
    replyToMessageId,
    target,
    clientMessageId,
    voiceRecordingDraftId,
    selectedKbIds,
  ) => {
    const id = target?.agentId ?? activeAgent()?.id;
    if (id && !platform.chatWindow) setActiveAgentId(id);
    return sendMessage(
      body,
      attachmentDraftIds,
      replyToMessageId,
      target,
      clientMessageId,
      voiceRecordingDraftId,
      selectedKbIds,
    );
  };
  const {
    browserTabs,
    activeBrowserTabId,
    browserVisibilitySuspended,
    browserControlState,
    activateBrowserTab,
    closeBrowserTab,
  } = useBrowserTabs();
  /** A joined host's workspace or open conversation is still loading, so the composer says "Connecting…". */
  const remoteLoading = () =>
    activeServer()?.kind === "remote" && (!serverScope.loaded() || !conversations[activeAgent()?.id ?? ""]?.loaded);
  /**
   * A named function, not a ternary in the prop: a ternary prop makes a memo on each read, and the Effort select
   * of a model picker reads this status in an effect callback, where a new memo halts the renderer.
   */
  const panelAgentStatus = () => (remoteLoading() ? { ...agentStatus(), phase: "starting" as const } : agentStatus());
  const usage = useUsage();
  const windowPage = useWindowPage();
  // The composer never asks for usage itself. It reads the dock's reading, which is scoped to the
  // active agent's provider and model and cleared on a switch, because a second request would hit
  // the provider's rate-limit endpoint for a card the user may never see.
  const auth = useAuth();
  const { teamPresence, currentTeamMember } = usePresence();
  const { selectAgent, openAgentMessage, messageFocusRequest, globalSearchOpen, chatHistory } = useNavigation();
  const channels = useChannels();
  const conversationController = useConversationController();
  /** The open channels, for "Send to channel" on a message. The text waits in the channel's composer. */
  const sendToChannel = () => {
    if (!channels.supported()) return;
    const open = channels.state.channels.filter((channel) => !channel.archived);
    if (open.length === 0) return;
    return {
      channels: open.map((channel) => ({ id: channel.id, name: channel.name })),
      onSend: (channelId: string, text: string) => {
        conversationController.appendChannelText({ serverId: activeServer()?.id ?? "local", channelId }, text);
        void channels.open(channelId);
      },
    };
  };

  // The waits of the agents that this agent asked, by the same rules as the sidebar's "Needs you".
  const agentWaits = createMemo(() =>
    sidebarAgentWaits({
      agentIds: agentList().map((agent) => agent.id),
      ...agentThreadAttention({ agents: agentList(), pendingPrompts: pendingPrompts(), approvals: approvals() }),
      usageLimits: usageLimits(),
    }),
  );

  const activeApproval = createMemo(() => {
    const agent = activeAgent();
    return agent ? approvalOfThread(agent.id, agent.threadId) : undefined;
  });

  /**
   * Access and auto-approve of a joined server's agent, read from its host. Null for this
   * computer's agents, for a member, and for a host without `agent-admin-v1`.
   */
  const remoteAgentAdmin = createRemoteAgentAdmin(() => {
    const server = activeServer();
    const agent = activeAgent();
    return server && agent ? { server, agentId: agent.id, updatedAt: agent.updatedAt ?? null } : null;
  });
  const remoteAgentSettings = remoteAgentAdmin.settings;

  /** A new chat with the active agent, on this computer or on a host that serves `context-reset-v1`. */
  const clearActiveAgentContext = createMemo(() => {
    const agent = activeAgent();
    const server = activeServer();
    if (!agent || !server || !serverSupportsCapability(server, "context-reset-v1")) return undefined;
    return () => turnsPort().agent.clearContext(agent.id, server.id);
  });

  /** This computer, an owner or admin, or a member with manage access to the agent. */
  const deletesAnyAgentMessage = createAgentMessageDeleteAccess(desktopAgentMessageDeleteAccess(activeServer));

  /**
   * "Delete history" of the active agent's own chat: on this computer, or on a host that serves
   * `chat-history-v1`, for a reader who can delete any message of the chat.
   */
  const deleteActiveAgentHistory = createMemo(() => {
    const agent = activeAgent();
    const server = activeServer();
    if (!agent || !server || !serverSupportsCapability(server, "chat-history-v1")) return undefined;
    if (!deletesAnyAgentMessage(agent.id)) return undefined;
    return async () => {
      await turnsPort().agent.deleteHistory(agent.id, server.id);
      // A window around a search result keeps the messages that an empty snapshot does not name, so
      // the chat reads its latest page again.
      await loadLatestAgentMessages(agent.id);
    };
  });

  /** "Compact now", on this computer or on a host that serves `context-compact-v1`. */
  const compactActiveAgentContext = createMemo(() => {
    const agent = activeAgent();
    const server = activeServer();
    if (!agent || !server || !serverSupportsCapability(server, "context-compact-v1")) return undefined;
    return () => turnsPort().agent.compactContext(agent.id, server.id);
  });

  /** The Team API agent summary has no access, so a joined server's agent shows the host's answer. */
  const conversationAgent = createMemo(() => {
    const agent = activeAgent();
    const settings = remoteAgentSettings();
    const automation = remoteAgentAdmin.automation();
    const busyMessageMode = remoteAgentAdmin.busyMessageMode();
    const backupModels = remoteAgentAdmin.backupModels();
    const usageLimitReturn = remoteAgentAdmin.usageLimitReturn();
    const quickAcknowledgement = remoteAgentAdmin.quickAcknowledgement();
    const fastMode = remoteAgentAdmin.fastMode();
    const ultrafast = remoteAgentAdmin.ultrafast();
    const computerUse = remoteAgentAdmin.computerUse();
    const allowNewChat = remoteAgentAdmin.allowNewChat();
    return agent
      ? {
          ...agent,
          ...(settings ? { access: settings.access } : {}),
          ...(activeServer()?.kind === "remote" && automation !== undefined ? { allowAutomation: automation } : {}),
          ...(activeServer()?.kind === "remote" && busyMessageMode ? { busyMessageMode } : {}),
          ...(activeServer()?.kind === "remote" && backupModels ? { backupModels } : {}),
          ...(activeServer()?.kind === "remote" && usageLimitReturn ? { usageLimitReturn } : {}),
          ...(activeServer()?.kind === "remote" && quickAcknowledgement !== undefined ? { quickAcknowledgement } : {}),
          ...(activeServer()?.kind === "remote" && typeof fastMode === "boolean" ? { fastMode, ultrafast } : {}),
          ...(activeServer()?.kind === "remote" && computerUse !== undefined ? { computerUse } : {}),
          ...(activeServer()?.kind === "remote" && allowNewChat !== undefined ? { allowNewChat } : {}),
        }
      : agent;
  });
  /**
   * Who may change an agent's Permissions level: this computer for its own agents, and an owner or
   * admin of a joined server whose host has answered. The level belongs to the computer that runs
   * the agent, so a remote change is written on that host.
   */
  const permissionsEditable = () => activeServer()?.kind === "local" || remoteAgentSettings() !== null;

  /** The agent is named by the caller, because an approval card can outlive a switch to another agent. */
  async function writeAgentPermissions(input: UpdateAgentAdminSettingsInput): Promise<void> {
    if (activeServer()?.kind === "local") await agentsPort().agent.updateAgentAdminSettings(input);
    else await remoteAgentAdmin.update(input);
  }

  /** Read from the local preference, or from the host. Unknown until a host answers. */
  const activeAgentAutoApproves = () =>
    activeServer()?.kind === "local" ? agentAutoApproves(activeAgent()?.id ?? "") : remoteAgentAdmin.autoApproves();

  /** "Always allow" moves an agent at Ask first to Full access. Other levels have nothing to move to. */
  const alwaysAllowApproval = createMemo(() => {
    const agent = conversationAgent();
    const approval = activeApproval();
    const autoApprove = activeAgentAutoApproves();
    if (!agent || !approval || !permissionsEditable() || autoApprove === undefined) return undefined;
    const access = agent.access ?? DEFAULT_AGENT_ACCESS;
    if (agentPermissionLevel({ access, autoApprove }) !== "ask") return undefined;
    // This card is answered first: the grant answers every card that still waits, so an answer sent
    // after it would find this one gone.
    return async () => {
      if (!(await respondToApprovalRequest(agent.id, approval.requestId, "accept"))) return false;
      if (!scopeIsCurrent()) return true;
      await writeAgentPermissions(agentPermissionUpdate(agent.id, "full"));
      return true;
    };
  });

  /** Whether this window runs the sign-in of the agent's provider: on this computer, or on a server it administers. */
  const composerSignIn = () => {
    const provider = conversationAgent()?.provider;
    return provider !== undefined && isKnownAgentProvider(provider) && connection.connectKind(provider) !== null;
  };
  /** Whether the composer offers the code sign-in for the agent's provider, when its Connect is slow or fails. */
  const composerCodeSignIn = () => {
    const provider = conversationAgent()?.provider;
    return (
      composerSignIn() &&
      provider !== undefined &&
      isKnownAgentProvider(provider) &&
      connection.alternativeKind(provider) === "code"
    );
  };

  /** Access of a joined server's agent goes to its host; every other field keeps the Team API route. */
  async function updateConversationAgent(agentId: string, updates: Omit<UpdateAgentInput, "agentId">): Promise<void> {
    if (activeServer()?.kind === "local") return updateAgent(agentId, updates);
    await updateRemoteAgent(remoteAgentAdmin, { agentId, ...updates }, ({ agentId: id, ...rest }) =>
      updateAgent(id, rest),
    );
  }

  /**
   * Provider downloads run on the computer the agents run on: this one, or a host the account
   * administers over `providers-v1`.
   */
  const providerDownloads = createMemo(
    () =>
      (activeServer()?.kind === "local" || providerAdminServerId() !== undefined) &&
      providerRuntimeDownloadsAvailable(),
  );
  /** Custom endpoints are added in the Providers section that this computer, or an administered host, shows. */
  const manageProviders = createMemo(() => activeServer()?.kind === "local" || providerAdminServerId() !== undefined);
  const openProviderSettings = (trigger: HTMLElement) => {
    const server = activeServer();
    if (server) openServerSettings(server.id, trigger, "providers");
  };
  /** The named browser profiles live on the computer that runs the agents: this one, or a host an admin manages. */
  const manageBrowserProfiles = createMemo(() => serverCanAdminister(activeServer(), BROWSER_PROFILES_CAPABILITY));
  const openBrowserProfileSettings = (trigger: HTMLElement) => {
    const server = activeServer();
    if (server) openServerSettings(server.id, trigger, "browser-profiles");
  };
  /** The browser sign-in opens on this computer, so it stays local. */
  const localProviderDownloads = createMemo(
    () => activeServer()?.kind === "local" && providerRuntimeDownloadsAvailable(),
  );

  /** Whether a usage limit holds this model and account now. */
  const usageLimited = (choice: AgentModelChoice) =>
    usageLimitedModels().some((limited) => sameAgentModelChoice(limited, choice));
  /** Whether a provider error holds this model and account now, so that a switch passes over it. */
  const providerFailed = (choice: AgentModelChoice) =>
    failedModels().some((failed) => sameAgentModelChoice(failed, choice));

  /** Whether the reader is the sender `senderId`: a member on a joined server, or anyone on this computer. */
  const isOwnSender = (senderId: string) => {
    const state = auth.centralAuth();
    return isReaderAuthor(senderId, {
      memberId: currentTeamMember()?.id ?? null,
      accountUserId: state.status === "signed_in" ? state.user.id : null,
      onOwnComputer: activeServer()?.kind === "local",
    });
  };
  /** The host deletes messages only with `message-delete-v1`. This computer always can. */
  const messageDeleteSupported = () => activeServerSupportsCapability(MESSAGE_DELETE_CAPABILITY);
  /** Whether the reader may delete `message` in the active agent's chat or side threads. */
  const canDeleteAgentMessage = (message: AgentMessage) =>
    readerCanDeleteMessage(message, {
      deleteAny: deletesAnyAgentMessage(activeAgent()?.id),
      isOwnSender,
    });
  const deleteActiveAgentMessage = (messageId: string) => {
    const agentId = activeAgent()?.id;
    return agentId ? deleteAgentMessage(agentId, messageId) : Promise.resolve();
  };
  /** The Delete action of the active agent's chat. A host without `message-delete-v1` has none. */
  const deleteMessageAction = () => (messageDeleteSupported() ? deleteActiveAgentMessage : undefined);
  /** Pin and Unpin of the active server. A host without `message-pins-v1` has none; this computer always has. */
  const messagePinsAction = () => (activeServerSupportsCapability(MESSAGE_PINS_CAPABILITY) ? messagePins : undefined);
  const { t } = useText();
  const activeBrowserTakeover = createMemo(() => {
    const agent = activeAgent();
    const threadId = agent?.threadId;
    const event = agent && threadId ? pendingPrompts()[attentionKey(agent.id, threadId)] : undefined;
    return event?.type === "browser-takeover-requested" && event.request.threadId === threadId
      ? event.request
      : undefined;
  });
  const activePrompt = createMemo(() => {
    const agent = activeAgent();
    const threadId = agent?.threadId;
    const event = agent && threadId ? pendingPrompts()[attentionKey(agent.id, threadId)] : undefined;
    return event?.type === "prompt" && event.threadId === threadId ? event : undefined;
  });

  // The timeline leaves the waiting prompt's message out, so its block is read here.
  const activePromptUiBlock = createMemo(() => {
    const agent = activeAgent();
    const prompt = activePrompt();
    if (!agent || !prompt) return undefined;
    const requestKey = promptRequestKey(prompt.turnId, prompt.requestId);
    const messages = conversations[agent.id]?.messages;
    return (messages ?? []).findLast((message) => messagePromptRequestKey(message) === requestKey)?.uiBlock;
  });
  /**
   * A usage limit holds the active agent's queued message. The chat asks where to send it, unless the
   * agent switches by itself to a saved backup model that is ready. The usage limits of a joined
   * server's agents come from its host (`agent-usage-limit-v1`).
   */
  const usageLimitsShown = () => serverSupportsCapability(activeServer(), "agent-usage-limit-v1");
  const usageLimitAskFor = usageLimitAskFrom({
    // On a joined server, the same levels decide Delete of any message: an owner or admin, or a member
    // with manage access to the agent.
    available: (agentId) =>
      usageLimitsShown() && (activeServer()?.kind !== "remote" || deletesAnyAgentMessage(agentId)),
    // On a joined server, only an owner or admin saves the backup models of an agent.
    rememberable: () => serverCanAdminister(activeServer(), "agent-backup-models-v1"),
    usageLimits,
    waited: waitedUsageLimits,
    wait: (agentId, resetsAt) => setWaitedUsageLimits((current) => ({ ...current, [agentId]: resetsAt })),
    modelOptions,
    providers: () => agentStatus().providers,
    limited: usageLimited,
    update: updateConversationAgent,
  });
  const usageLimitAsk = createMemo((): UsageLimitAskCardProps | undefined => {
    // A joined server's agent has its backup models from the host, when the reader can read them.
    const agent = conversationAgent();
    if (!agent || !queues()[agent.id]?.deliveries.some((delivery) => delivery.status === "queued")) return undefined;
    return usageLimitAskFor(agent);
  });
  trackUsageLimitShown(() => {
    const ask = usageLimitAsk();
    const agent = activeAgent();
    return ask && agent ? { agentId: agent.id, ask } : undefined;
  });

  const headerMenu = createMemo((): ConversationHeaderMenu | undefined => {
    const agent = activeAgent();
    if (!agent) return undefined;
    const pinnedRef: { kind: "agent"; id: string } = { kind: "agent", id: agent.id };
    const pinned = pinnedSidebarItems().some((item) => item.kind === "agent" && item.id === agent.id);
    const layoutMutable = activeServerSupportsCapability("sidebar-layout");
    const sections = sidebarLayout().sections.map((section) => ({ id: section.id, name: section.name }));
    const assigned = sidebarLayout().agentAssignments[agent.id];
    const currentSectionId = assigned && sections.some((section) => section.id === assigned) ? assigned : null;
    return {
      pinned,
      onTogglePin: () => (pinned ? unpinSidebarItem(pinnedRef) : pinSidebarItem(pinnedRef)),
      sections: layoutMutable ? sections : undefined,
      currentSectionId,
      onMoveToSection: layoutMutable
        ? (sectionId) => {
            void mutateSidebarLayout({ type: "assign", agentId: agent.id, sectionId }).catch(() => undefined);
          }
        : undefined,
      onDelete: () => deleteAgent(agent.id),
      onOpenWindow:
        !platform.landingPreview && !platform.chatWindow
          ? () => void appPort().openChatWindow({ serverId: activeServerId(), agentId: agent.id })
          : undefined,
    };
  });

  const previousChat = () => chatHistory.previous();
  const previousChatName = () => {
    const previous = previousChat();
    if (!previous) return undefined;
    if (previous.kind === "agent") return agentList().find((entry) => entry.id === previous.id)?.name;
    if (previous.kind === "channel") return channels.state.channels.find((entry) => entry.id === previous.id)?.name;
    return teamPresence().members.find((member) => member.id === previous.id)?.name ?? undefined;
  };

  return (
    <>
      <Conversation
        headerMenu={headerMenu()}
        contextState={contextStates()[activeAgent()?.id ?? ""]}
        platform={platform.appInfo()?.platform}
        onOpenMarketplace={() => setSkillsMarketplaceOpen(true)}
        connectors={connectors.active}
        onOpenMarketplaceApp={(request) => {
          setPendingPluginConnect(request.connect);
          setPendingPluginSlug(request.appId);
          setSkillsMarketplaceOpen(true);
        }}
        // The server settings sign in as their MCP panel does: on this computer, or through a host that
        // relays its sign-in page.
        onOpenMcpSignIn={(() => {
          const server = activeServer();
          if (!server || (server.kind === "remote" && !remoteMcpSignIn(server))) return undefined;
          return (mcpServerId: string, trigger: HTMLElement | null) => openMcpSignIn(server.id, mcpServerId, trigger);
        })()}
        mcpSignedIn={(mcpServerId) =>
          serverSettingsTargetId() === activeServer()?.id && serverSettingsMcpSignIns()[mcpServerId]?.signedIn === true
        }
        onOpenUsage={(trigger) => usage.openUsage(activeServer()?.id ?? "local", trigger, activeAgent()?.id)}
        agentStatus={panelAgentStatus()}
        agentsConnecting={agentListConnecting() || (remoteLoading() && activeServer()?.state === "online")}
        accountUsage={withHostAccountUsage(auth.accountUsage(), hostAccountLimits())}
        providerRuntimeStatuses={providerDownloads() ? providerRuntimeStatuses() : undefined}
        customProviders={activeCustomProviders()}
        // The custom agents are this computer's. A joined host's picker counts its own from its models.
        customAgents={activeServer()?.kind === "local" ? customAgents() : undefined}
        onDownloadProvider={providerDownloads() ? downloadProviderRuntime : undefined}
        onCancelProviderDownload={providerDownloads() ? cancelProviderRuntimeDownload : undefined}
        onConnectProvider={localProviderDownloads() || providerAdminServerId() ? connectFromComposer : undefined}
        canConnectProvider={(provider) => connection.connectKind(provider) !== null}
        onSignInProvider={composerSignIn() ? connectFromComposer : undefined}
        onSignInWithCodeProvider={composerCodeSignIn() ? signInWithCode : undefined}
        onManageProviders={manageProviders() ? openProviderSettings : undefined}
        onManageBrowserProfiles={manageBrowserProfiles() ? openBrowserProfileSettings : undefined}
        onOpenNotificationSettings={openNotificationLevels}
        agent={conversationAgent()}
        agents={agentList()}
        mentionAgents={agentList().filter((agent) => !userPausedAgentIds().has(agent.id))}
        availableRoutineIds={activeRoutineIds()}
        routines={activeRoutines()}
        modelOptions={modelOptions()}
        messages={activeMessages()}
        messageReferences={activeAgent() ? (conversations[activeAgent()?.id ?? ""]?.references ?? {}) : {}}
        missingMessageReferences={activeAgent() ? conversations[activeAgent()?.id ?? ""]?.missingReferences : undefined}
        unreadCount={activeAgent() ? (conversations[activeAgent()?.id ?? ""]?.read?.unreadCount ?? 0) : 0}
        firstUnreadMessageId={
          activeAgent() ? (conversations[activeAgent()?.id ?? ""]?.read?.firstUnreadMessageId ?? null) : null
        }
        loaded={activeAgent() ? conversations[activeAgent()?.id ?? ""]?.loaded === true : false}
        hasOlder={
          activeServerSupportsCapability("conversation-pagination") && activeAgent()
            ? (conversations[activeAgent()?.id ?? ""]?.page?.hasOlder ?? false)
            : false
        }
        unloadedHistory={activeAgent() ? unloadedHistory(conversations[activeAgent()?.id ?? ""]?.page) : undefined}
        discontinuous={activeAgent() ? conversations[activeAgent()?.id ?? ""]?.windowMode === "around" : false}
        loadingOlder={activeAgent() ? conversations[activeAgent()?.id ?? ""]?.olderLoading === true : false}
        olderError={activeAgent() ? (conversations[activeAgent()?.id ?? ""]?.olderError ?? null) : null}
        queue={activeQueue()}
        browserTabs={browserTabs()}
        activeBrowserTabId={activeBrowserTabId()}
        browserVisibilitySuspended={browserVisibilitySuspended()}
        workspaceCovered={windowPage.conversationCovered()}
        browserControlState={browserControlState()}
        server={activeServer()}
        responseStyle={responseStyle()}
        presence={teamPresence()}
        currentUserEmail={props.account().email}
        isOwnSender={isOwnSender}
        // The browser shows in the main window only.
        browserEnabled={
          !platform.landingPreview && !platform.chatWindow && activeServerSupportsCapability("browser-control")
        }
        openLinksInBrowser={generalSettings().externalLinkTarget.kind === "crewbot"}
        prompt={activePrompt()}
        promptUiBlock={activePromptUiBlock()}
        approval={activeApproval()}
        usageLimitAsk={usageLimitAsk()}
        usageLimited={usageLimitsShown() ? usageLimited : undefined}
        providerFailed={usageLimitsShown() ? providerFailed : undefined}
        browserTakeover={activeBrowserTakeover()}
        activeTurnId={activeAgent() ? activeTurns()[activeAgent()?.id ?? ""] : null}
        activityDetail={activeAgent() ? turnProgress()[activeAgent()?.id ?? ""]?.detail : undefined}
        activityRunning={activeAgent() ? turnProgress()[activeAgent()?.id ?? ""]?.running : undefined}
        activityKind={activeAgent() ? turnProgress()[activeAgent()?.id ?? ""]?.activity : undefined}
        turnStepLines={turnStepLines()}
        skillsMarketplaceOpen={skillsMarketplaceOpen()}
        mcpSettingsOpen={serverSettingsOpen() || skillsMarketplaceOpen()}
        globalOverlayOpen={
          globalSearchOpen() ||
          joinServerOpen() ||
          serverSettingsOpen() ||
          appSettingsOpen() ||
          skillsMarketplaceOpen() ||
          hasVisibleToasts() ||
          quitShortcutHintShown()
        }
        settingsRequest={settingsRequest()}
        messageFocusRequest={messageFocusRequest()}
        onSelectAgent={selectAgent}
        onSelectHomeAgent={(agentId) => {
          selectAgent(agentId);
        }}
        onReturnToPreviousConversation={previousChat() ? () => chatHistory.goBack() : undefined}
        returnToPreviousConversationLabel={
          previousChatName() ? `${t("conversation.header.backToChat")}: ${previousChatName()}` : undefined
        }
        agentWaits={agentWaits()}
        onUpdateAgent={updateConversationAgent}
        onSetAgentAvatar={setAgentAvatar}
        onSendMessage={sendConversationMessage}
        onOpenKnowledgeTarget={
          activeServer()?.kind === "local" ? (target) => windowPage.openKnowledge(null, target) : undefined
        }
        onMarkRead={() => markAgentMessagesRead()}
        // A joined server marks one message unread only through `conversation-unread-from-v1`.
        onMarkUnread={
          activeServerSupportsCapability(CONVERSATION_UNREAD_FROM_CAPABILITY)
            ? (messageId) => {
                const agentId = activeAgent()?.id;
                return agentId ? markAgentMessagesUnread(agentId, messageId) : Promise.resolve();
              }
            : undefined
        }
        onDeleteMessage={deleteMessageAction()}
        canDeleteMessage={canDeleteAgentMessage}
        messagePins={messagePinsAction()}
        sendToChannel={sendToChannel()}
        onLoadOlder={() => void loadOlderAgentMessages()}
        onLoadLatest={() => (activeAgent() ? loadLatestAgentMessages(activeAgent()?.id ?? "") : Promise.resolve())}
        onSearchMessages={(query) =>
          activeAgent()
            ? searchAgentMessages(activeAgent()?.id ?? "", query)
            : Promise.resolve({ messageIds: [], total: 0 })
        }
        onOpenSearchMessage={async (messageId) => {
          const agentId = activeAgent()?.id;
          if (agentId) await openAgentMessage(agentId, messageId);
        }}
        onTypingChange={setTeamTyping}
        onAnswerPrompt={(answers, options) => answerPrompt(answers, options)}
        onPromptResolutionPresented={presentPromptResolution}
        onRespondToApproval={respondToApproval}
        onAlwaysAllowApproval={alwaysAllowApproval()}
        agentAutoApproves={activeAgentAutoApproves()}
        remoteBackupModelsLoaded={remoteAgentAdmin.backupModels() !== undefined}
        remotePlanCardLoaded={remoteAgentAdmin.quickAcknowledgement() !== undefined}
        remoteComputerUseLoaded={remoteAgentAdmin.computerUse() !== undefined}
        remoteNewChatLoaded={remoteAgentAdmin.allowNewChat() !== undefined}
        remoteBusyMessageModeLoaded={remoteAgentAdmin.busyMessageMode() !== undefined}
        onUpdateAgentPermissions={permissionsEditable() ? writeAgentPermissions : undefined}
        defaultBusyMessageMode={
          activeServer()?.kind === "remote"
            ? remoteAgentAdmin.defaultBusyMessageMode()
            : generalSettings().busyMessageMode
        }
        agentDefaults={generalSettings().agentDefaults}
        agentMemoryLimit={generalSettings().agentMemoryLimit}
        onClearAgentContext={clearActiveAgentContext()}
        onDeleteAgentHistory={deleteActiveAgentHistory()}
        onCompactAgentContext={compactActiveAgentContext()}
        onRespondToBrowserTakeover={(decision, options) => respondToBrowserTakeover(decision, undefined, options)}
        onCancelQueuedMessage={cancelQueuedMessage}
        waits={activeWaits()}
        onCancelWait={cancelWait}
        onSteerQueuedMessage={steerQueuedMessage}
        onSendQueuedMessageNow={sendQueuedMessageNow}
        onUpdateQueuedMessage={updateQueuedMessage}
        onReorderQueue={reorderQueue}
        onActivateBrowserTab={activateBrowserTab}
        onCloseBrowserTab={closeBrowserTab}
        onStop={stopActiveTurn}
      />
      <ProviderSignInDialogs api={connection} opener="composer" />
    </>
  );
}
