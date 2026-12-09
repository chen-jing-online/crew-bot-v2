import type {
  AccountUsage,
  AgentContextState,
  AgentDefaults,
  AgentEvent,
  AgentModelChoice,
  AgentProviderId,
  AgentStatus,
  AgentWait,
  AttachmentSummary,
  AvatarImageInput,
  BrowserControlState,
  BrowserTab,
  BusyMessageMode,
  ClientAgentModelOption,
  CustomAgentSummary,
  CustomProviderSummary,
  DraftAttachment,
  FilePreview,
  ProviderRuntimeStatus,
  QueueSnapshot,
  ResponseStyle,
  RoutineFields,
  ServerSummary,
  TeamPresenceSnapshot,
  UpdateAgentAdminSettingsInput,
  UpdateAgentInput,
  WorkspaceDirectory,
} from "@crewbot/contracts/ipc";
import type { ConversationUiBlock } from "@crewbot/contracts/ui-blocks";
import type { AgentMessage, AgentProfile } from "@crewbot/ui/data";
import type { BrowserViewRuntime } from "@crewbot/ui/features/browser/BrowserLiveView";
import type { ChannelWorker } from "@crewbot/ui/features/channels/ChannelActivityIndicator";
import type { AwaitingReplyItem } from "@crewbot/ui/features/conversation/AwaitingReplies";
import type { UsageLimitAskCardProps } from "@crewbot/ui/features/conversation/BackupModels";
import type { ChatMessageAuthor } from "@crewbot/ui/features/conversation/ChatMessageRow";
import type { UnloadedHistory } from "@crewbot/ui/features/conversation/ChatScrollRail";
import type { ConversationHeaderMenu } from "@crewbot/ui/features/conversation/ConversationHeader";
import type { SidePanelPane } from "@crewbot/ui/features/conversation/SidePanel";
import type { KnowledgeDeepLinkTarget, KnowledgePort } from "@crewbot/ui/features/knowledge/knowledge-port";
import type { SidebarAgentWait } from "@crewbot/ui/features/sidebar/sidebar-agent-states";
import type { JSX } from "@solidjs/web";
import type { ConnectorRegistry } from "../connectors/connector-registry";
import type { ConversationRuntime } from "./conversation-runtime";
import type { TurnStepLines } from "./turn-step-lines";

/**
 * What a conversation is, as data. These live apart from `ConversationView.tsx`
 * because fifteen of this feature's modules - the scope, the controller, the
 * draft logic and every store - name one of these types and none of them render
 * anything. Reading them from the entry component made `conversation-scope.ts`
 * and `ConversationView.tsx` import each other: a cycle `noImportCycles` lets
 * through only because one direction is `import type`.
 */

/** Opens an agent's settings panel. A `routine` opens that routine's settings in it; `"new"` starts a routine. */
export interface AgentSettingsRequest {
  agentId: string;
  nonce: number;
  routine?: { routineId: string; name: string } | "new";
}

/** The conversation that a draft, an error or a send belongs to. For a channel, `agentId` is the channel id. */
export interface ConversationTarget {
  agentId: string;
  serverId: string;
}

/** What was said so far in a recording, and the conversation it is dictated into. */
export interface VoiceLiveTranscript extends ConversationTarget {
  text: string;
  /** The side thread draft that the recording is dictated into. Undefined for the agent's own chat. */
  threadKey?: string | undefined;
}

/** A browser takeover that an agent's turn waits for. */
export type BrowserTakeoverRequest = Extract<AgentEvent, { type: "browser-takeover-requested" }>["request"];

/** How an answer to a prompt reports a failure. */
export interface PromptAnswerOptions {
  /**
   * Gets the error of an answer that failed, for a card that shows it itself. Without it the app
   * reports the failure in the conversation (desktop) or the answer throws (web client).
   */
  onError?: ((error: unknown) => void) | undefined;
}

/**
 * A channel in the conversation view: a chat that people and several agents share. The view reads it
 * once, when it opens, so a view is a channel view or an agent view for all of its life, and the agent
 * view reads nothing of it.
 *
 * With a channel, `agent` is undefined. A person's message has `author: "you"` and its `senderMember`;
 * an agent's message has `author: "agent"` and its `senderAgentId`. The prompt, approval and takeover
 * props are the newest ones of the agents that work in the channel. `activeTurnId` is set while work
 * runs that Stop ends.
 *
 * The components are slots of the renderer's channel feature, which reads the channel store.
 */
export interface ConversationChannelSource {
  /** The channel id. The composer target of the channel has it as its `agentId`. */
  id: string;
  name: () => string;
  /** An archived channel takes no message and no answer. */
  readOnly: () => boolean;
  /** The agent that wrote an agent row, with the name the channel keeps for it. */
  author: (message: AgentMessage) => ChatMessageAuthor;
  /** A person's message that this user sent, not another member's. */
  ownMessage: (message: AgentMessage) => boolean;
  /** The agents that work now. */
  workers: () => ChannelWorker[];
  /** The threads of the members in this channel. The Browser pane shows the tabs that they own. */
  memberThreadIds: () => ReadonlySet<string>;
  /**
   * The member thread that a new tab of the Browser pane goes to: the browser member of the Browser
   * setting, else the lead, else the first member. Null when no member can use the browser here, or
   * when that member has no thread in the channel yet.
   */
  browserOwner: () => { agentId: string; threadId: string } | null;
  /** The turns of the workers that run now, whose steps show under the activity line. */
  workingTurns: () => readonly string[];
  /** The agent that the prompt, approval or takeover on screen comes from. */
  interactionAgentName: () => string | undefined;
  /** The agents that a lead asked and that did not reply yet. */
  awaitingReplies: () => readonly AwaitingReplyItem[];
  /** Stops the sub-task of an awaiting row, with the run below it. It does nothing while the channel is read-only. */
  stopAwaitingReply?: ((taskId: string) => void) | undefined;
  HeaderTitle: (props: { onOpenSettings: () => void }) => JSX.Element;
  SettingsPane: (props: ConversationChannelSettingsPaneProps) => JSX.Element;
  /** Shows above the composer: the stopped tasks, and why the channel cannot work. */
  AboveComposer: () => JSX.Element;
  /** Shows in place of the transcript while the channel has no message. */
  EmptyState: () => JSX.Element;
}

export interface ConversationChannelSettingsPaneProps {
  maxWidth: () => number;
  onWidthChange: (width: number) => void;
  onClose: () => void;
}

export interface ConversationProps {
  /** A channel, in place of an agent. Read once, when the view opens. */
  channel?: ConversationChannelSource | undefined;
  contextState?: AgentContextState | undefined;
  runtime?: ConversationRuntime | undefined;
  notice?: JSX.Element | undefined;
  onOpenUsage?: ((trigger: HTMLButtonElement) => void) | undefined;
  onOpenMarketplace?: (() => void) | undefined;
  /**
   * Opens Marketplace at one app, from a suggestion card. `connect` is true only when the person
   * pressed Connect or Install on the card: the page then starts the connect step.
   */
  onOpenMarketplaceApp?: ((request: { appId: string; connect: boolean }) => void) | undefined;
  /** The connectors of the server on screen, which a suggestion card for a connector reads. */
  connectors?: ConnectorRegistry | undefined;
  /**
   * Opens Server settings, MCP, and signs in to the row that an agent's sign-in card names. Absent
   * where this client cannot sign in for the server on screen; the card then says where to sign in.
   */
  onOpenMcpSignIn?: ((mcpServerId: string, trigger: HTMLElement | null) => void) | undefined;
  /** Whether the server on screen holds a sign-in for an MCP row, as Server settings last read it. */
  mcpSignedIn?: ((mcpServerId: string) => boolean) | undefined;
  platform?: import("@crewbot/contracts/ipc").AppInfo["platform"] | undefined;

  agentStatus: AgentStatus;
  /** A joined server's agents are still on their way, so the composer says that it connects. */
  agentsConnecting?: boolean | undefined;
  /**
   * The plan windows for the active agent's provider and model, when the account usage has them.
   * The composer reads them for one thing only: a window at 100% means the next send is refused by
   * the provider, so the notice has to say so before the user writes the message.
   */
  accountUsage?: AccountUsage | null | undefined;
  providerRuntimeStatuses?: Partial<Record<AgentProviderId, ProviderRuntimeStatus>> | undefined;
  /**
   * The endpoints of the active server, so both model pickers can tell a custom model from an
   * OpenCode one. It travels as a prop rather than through `useCustomProviders()`, the same
   * path `providerRuntimeStatuses` above already takes.
   */
  customProviders?: readonly CustomProviderSummary[] | undefined;
  /** The user's own ACP agents on this computer, for the model picker's Custom tab. */
  customAgents?: readonly CustomAgentSummary[] | undefined;
  onDownloadProvider?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onCancelProviderDownload?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onConnectProvider?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  canConnectProvider?: ((provider: AgentProviderId) => boolean) | undefined;
  /**
   * Take the user to the provider's sign-in. Separate from `onConnectProvider`, which is the
   * managed-download path and is withheld when downloads are unavailable: a signed-out provider
   * needs a way in whether or not crew bot manages its CLI.
   */
  onSignInProvider?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  /** The code sign-in, for a provider that has one, when the browser sign-in is slow or fails. */
  onSignInWithCodeProvider?: ((provider: AgentProviderId) => void) | undefined;
  /** Open the Providers section of this server's settings, where the user adds an endpoint. */
  onManageProviders?: ((trigger: HTMLElement) => void) | undefined;
  /**
   * Open the Browser profiles section of the settings of the server that runs the agent. Absent for
   * a member, and for a host without `browser-profiles-v1`.
   */
  onManageBrowserProfiles?: ((trigger: HTMLElement) => void) | undefined;
  /** Opens the notification settings at a server, where the user changes the level of its agents. */
  onOpenNotificationSettings?: ((serverId: string, trigger: HTMLElement) => void) | undefined;
  agent: AgentProfile | undefined;
  agents: AgentProfile[];
  /**
   * The agents that the composer offers for a mention. Absent means `agents`. A hidden agent gets no
   * messages, so the desktop leaves it out; the timeline still names it from `agents`.
   */
  mentionAgents?: AgentProfile[] | undefined;
  availableRoutineIds?: readonly string[] | undefined;
  /** The agent's routines, for the chat card of a routine the agent created or changed. */
  routines?: readonly RoutineFields[] | undefined;
  modelOptions: ClientAgentModelOption[];
  messages: readonly AgentMessage[];
  messageReferences?: Record<string, AgentMessage> | undefined;
  /** The quoted originals that the host no longer has. Their replies show a note in place of the quote. */
  missingMessageReferences?: Readonly<Record<string, true>> | undefined;
  unreadCount: number;
  firstUnreadMessageId: string | null;
  loaded: boolean;
  hasOlder?: boolean | undefined;
  /** The messages above the loaded page, for the scroll rail. Absent when the host does not count them. */
  unloadedHistory?: UnloadedHistory | undefined;
  discontinuous?: boolean | undefined;
  loadingOlder?: boolean | undefined;
  olderError?: string | null | undefined;
  activeTurnId: string | null | undefined;
  activityDetail?: string | undefined;
  /** A tool step of the running turn still runs, so a long silence is work, not a wait for the provider. */
  activityRunning?: boolean | undefined;
  /** What the running tool step does, as the host's `turn-progress` names it, for the agent's avatar. */
  activityKind?: string | undefined;
  /** The host's progress lines of the newest turns, by turn, for the steps of each turn. */
  turnStepLines?: TurnStepLines | undefined;
  skillsMarketplaceOpen?: boolean | undefined;
  /**
   * True while a surface that can add or remove one of the host's MCP servers is open: the server
   * settings and the marketplace, where a plugin installs its app. The composer reads the
   * list again when the last of them closes, so a server added there can be tagged without a
   * restart.
   */
  mcpSettingsOpen?: boolean | undefined;
  globalOverlayOpen: boolean;
  settingsRequest: AgentSettingsRequest | null;
  messageFocusRequest: { agentId: string; messageId: string; nonce: number } | null;
  queue: QueueSnapshot | undefined;
  /** The agent's open waits. Absent where the host does not keep them. */
  waits?: readonly AgentWait[] | undefined;
  /** Header dropdown actions reused from sidebar controls. */
  headerMenu?: ConversationHeaderMenu | undefined;
  browserTabs: BrowserTab[];
  activeBrowserTabId: string | null;
  browserVisibilitySuspended: boolean;
  /**
   * The workspace content is covered by a panel above it, the Usage report today.
   * The conversation stays mounted, so its document-level keyboard listeners are
   * still registered; `inert` on the covered markup does not reach them.
   */
  workspaceCovered?: boolean | undefined;
  browserControlState: BrowserControlState;
  /** Optional browser stream adapter for a non-Electron client. */
  browserRuntime?: BrowserViewRuntime | undefined;
  server: ServerSummary | undefined;
  /**
   * The response style of the server (Server settings → Personality). A "natural" server shows what
   * the agent says between its steps as messages of their own. Undefined until the host answers.
   */
  responseStyle?: ResponseStyle | undefined;
  presence: TeamPresenceSnapshot;
  currentUserEmail: string;
  /**
   * Is the stamped sender of a message the reader? Only another person's message draws a face and a
   * name; a message with no sender is the reader's own, as every message was before senders.
   */
  isOwnSender: (senderId: string) => boolean;
  browserEnabled?: boolean | undefined;
  /** Settings → General sends links in chats to the built-in browser, when it shows. */
  openLinksInBrowser?: boolean | undefined;
  prompt: Extract<AgentEvent, { type: "prompt" }> | undefined;
  /**
   * The interactive block of `prompt`'s message, when the agent asked with one. The prompt then draws
   * as the block's card; without it, as the prompt's questions.
   */
  promptUiBlock?: ConversationUiBlock | undefined;
  approval: Extract<AgentEvent, { type: "approval" }>["approval"] | undefined;
  /** A usage limit holds the agent's queued message on this computer. The chat asks where to send it. */
  usageLimitAsk?: UsageLimitAskCardProps | undefined;
  /** Whether a usage limit holds this model and account now. Absent for a joined server. */
  usageLimited?: ((choice: AgentModelChoice) => boolean) | undefined;
  /** Whether a provider error holds this model and account now, for the backup models page. */
  providerFailed?: ((choice: AgentModelChoice) => boolean) | undefined;
  /** The takeover of the open thread: of a side thread while one is open, else of the agent's own chat. */
  browserTakeover: BrowserTakeoverRequest | undefined;
  /** Opens an agent. With `tabId`, the agent opens at that thread tab, not at the tab it showed last. */
  onSelectAgent: (agentId: string, tabId?: string) => void;
  /** Switches the target agent on the Home stage and starts a fresh draft thread when needed. */
  onSelectHomeAgent?: ((agentId: string) => void) | undefined;
  /** Returns to the previous conversation from an empty new-agent home view when chat history exists. */
  onReturnToPreviousConversation?: (() => void) | undefined;
  /** Optional accessible label and tooltip for returning to the previous conversation. */
  returnToPreviousConversationLabel?: string | undefined;
  /**
   * What stops each agent in its own chat: a question, an approval, a browser takeover or a usage
   * limit. The waiting block names it for each agent that this agent asked.
   */
  agentWaits?: Record<string, SidebarAgentWait> | undefined;
  onUpdateAgent: (agentId: string, updates: Omit<UpdateAgentInput, "agentId">) => Promise<void>;
  onSetAgentAvatar: (agentId: string, image: AvatarImageInput | null) => Promise<void>;
  /**
   * Sends one message. `clientMessageId` names it for the host, so a retry with the same id
   * returns the first receipt; the answer carries the host's id for the message, or why it failed.
   * `voiceRecordingDraftId` names what the user said, when a voice turn sends the message.
   */
  onSendMessage: (
    body: string,
    attachmentDraftIds: string[],
    replyToMessageId: string | null,
    target?: ConversationTarget,
    clientMessageId?: string,
    voiceRecordingDraftId?: string,
    selectedKbIds?: string[],
  ) => Promise<SendMessageResult>;
  /** Knowledge base adapter for composer KB picking, citation previews, and agent default KB settings. */
  knowledge?: KnowledgePort | undefined;
  /** Navigates from a right-panel citation preview to the Knowledge Base workbench page. */
  onOpenKnowledgeTarget?: ((target: KnowledgeDeepLinkTarget) => void) | undefined;
  onMarkRead: () => Promise<void>;
  /** Marks an agent message and the messages after it unread. Without it, the message menu has no such item. */
  onMarkUnread?: ((messageId: string) => Promise<void>) | undefined;
  /**
   * Deletes a message after the reader confirms. A failure throws, and the dialog shows it. Without it,
   * the message menu has no Delete item.
   */
  onDeleteMessage?: ((messageId: string) => Promise<void>) | undefined;
  /** Whether the reader can delete a message. Without it, every finished message can. */
  canDeleteMessage?: ((message: AgentMessage) => boolean) | undefined;
  /**
   * The pinned messages of the agent's chats on the host. Absent where the host cannot pin: the header
   * then has no pin button, and the message menu has no Pin item.
   */
  messagePins?: ConversationMessagePins | undefined;
  /**
   * The open channels that a message of this agent chat can go to. Each one opens with the text in its
   * composer. Without it, the message menu has no such item.
   */
  sendToChannel?:
    | { channels: { id: string; name: string }[]; onSend: (channelId: string, text: string) => void }
    | undefined;
  onLoadOlder?: (() => void) | undefined;
  onLoadLatest?: (() => Promise<void>) | undefined;
  onSearchMessages?: ((query: string) => Promise<{ messageIds: string[]; total: number }>) | undefined;
  onOpenSearchMessage?: ((messageId: string) => Promise<void>) | undefined;
  onTypingChange: (agentId: string, typing: boolean) => void;
  onAnswerPrompt: (answers: Record<string, string[]>, options?: PromptAnswerOptions) => Promise<boolean>;
  onPromptResolutionPresented?: ((agentId: string, turnId: string, requestId: string | number) => void) | undefined;
  onRespondToApproval: (decision: "accept" | "decline") => Promise<boolean>;
  /**
   * Moves an agent at Ask first to Full access and accepts the request in hand. Absent at any other
   * level, and where the user may not change the agent's Permissions.
   */
  onAlwaysAllowApproval?: (() => Promise<boolean>) | undefined;
  /**
   * Whether this agent acts without asking at Full access. Unknown while a remote host has not
   * answered. Together with the agent's access it gives the Permissions level.
   */
  agentAutoApproves?: boolean | undefined;
  /** Whether a joined server's host answered with the agent's backup models: owners and admins only. */
  remoteBackupModelsLoaded?: boolean | undefined;
  /** Whether a joined server's host answered with the agent's plan card setting: owners and admins only. */
  remotePlanCardLoaded?: boolean | undefined;
  /** Whether a joined server's host answered with the agent's Computer Use setting: owners and admins only. */
  remoteComputerUseLoaded?: boolean | undefined;
  /** Whether a joined server's host answered with the agent's new chat setting: owners and admins only. */
  remoteNewChatLoaded?: boolean | undefined;
  /** Whether a joined server's host answered with the agent's busy-message mode: owners and admins only. */
  remoteBusyMessageModeLoaded?: boolean | undefined;
  /**
   * The default an agent without its own busy-message setting follows: this computer's for a local
   * agent, the host's for an agent of a joined server.
   */
  defaultBusyMessageMode?: BusyMessageMode | undefined;
  /** The account defaults an agent without its own value follows. Local agents only. */
  agentDefaults?: AgentDefaults | undefined;
  /** The app memory cap. Local agents only. */
  agentMemoryLimit?: number | undefined;
  /** Writes the agent's Permissions level. Absent where the user may not change it. */
  onUpdateAgentPermissions?: ((input: UpdateAgentAdminSettingsInput) => Promise<void>) | undefined;
  /** Starts a new chat with the agent. Absent when its host does not serve `context-reset-v1`. */
  onClearAgentContext?: (() => Promise<void>) | undefined;
  /** "Delete history" of the agent's own chat. Only this computer has it. */
  onDeleteAgentHistory?: (() => Promise<void>) | undefined;
  /** Compacts the agent's context now. The context ring offers it only where crew bot compacts. */
  onCompactAgentContext?: (() => Promise<void>) | undefined;
  /** Answers `browserTakeover`. */
  onRespondToBrowserTakeover: (decision: "complete" | "cancel", options?: PromptAnswerOptions) => Promise<boolean>;
  onCancelQueuedMessage: (deliveryId: string) => void;
  onCancelWait?: ((waitId: string) => void) | undefined;
  onSteerQueuedMessage: (deliveryId: string) => void;
  /**
   * Puts a queued message first and stops the turn, for an agent whose provider cannot steer.
   * Absent where the host does not offer it.
   */
  onSendQueuedMessageNow?: ((deliveryId: string) => void) | undefined;
  onUpdateQueuedMessage: (
    deliveryId: string,
    text: string,
    keepAttachmentIds: string[],
    attachmentDraftIds: string[],
    target?: ConversationTarget,
  ) => Promise<boolean>;
  onReorderQueue: (deliveryIds: string[]) => void;
  onActivateBrowserTab: (tabId: string) => void;
  onCloseBrowserTab: (tabId: string) => void | Promise<void>;
  onStop: () => void;
}

/** `messageId` is the conversation message the host stored: the delivery id of the receipt. */
/** `reference`: the failure's support reference, when it has one. */
export type SendMessageResult = { messageId: string } | { error: string; reference?: string | null };

export interface ComposerDraft {
  text: string;
  attachments: DraftAttachment[];
  replyToMessageId: string | null;
  /**
   * Three-state per-turn KB selection (`undefined` = inherit defaults, `[]` = explicit cancel,
   * `[...ids]` = explicit mount list).
   */
  selectedKbIds?: string[] | undefined;
}

/**
 * What the file preview panel is showing. A shared or workspace file is named by its path, which
 * the main process reads; an attachment is named by its record, because its bytes arrive over
 * `previewUrl` and "open externally" goes through the attachment handler instead of a path.
 */
type SidebarFilePreviewSource =
  | { kind: "shared"; path: string }
  /**
   * `agentId` is the agent whose workspace holds the path. In a channel it is the agent that wrote
   * the link, not the channel. `folder` is the folder view the file was opened from, so the panel
   * can go back to it.
   */
  | { kind: "workspace"; agentId: string; path: string; folder?: string | undefined }
  | { kind: "attachment"; attachment: AttachmentSummary };

export type SidebarFilePreview =
  | { ownerAgentId: string; source: SidebarFilePreviewSource; preview: FilePreview; directory?: undefined }
  | {
      ownerAgentId: string;
      source: { kind: "workspace-folder"; agentId: string; path: string };
      preview: null;
      directory: WorkspaceDirectory;
    };

/**
 * What the right side of a chat shows. Each side panel pane is a mode with the same name, so a new
 * pane in `SIDE_PANEL_PANES` is a mode too.
 */
export type RightPanelMode =
  | "none"
  /** The side panel with no open pane. It lists the panes it can open. */
  | "side-panel"
  | SidePanelPane
  /** The browser over the window, outside the side panel. */
  | "browser-expanded"
  /** The browser in picture in picture, outside the side panel. */
  | "browser-pip"
  | "file-preview"
  | "knowledge-preview";

export type { SidePanelPane };

/**
 * Reads and changes the pins of an agent. Each call resolves with the new list.
 * `subscribe` calls `changed` when a pin of the agent changes on the host, and returns the stop.
 */
export interface ConversationMessagePins {
  list: (agentId: string) => Promise<import("@crewbot/contracts/ipc").PinnedMessagesSnapshot>;
  set: (
    input: import("@crewbot/contracts/ipc").SetMessagePinnedInput,
  ) => Promise<import("@crewbot/contracts/ipc").PinnedMessagesSnapshot>;
  subscribe: (agentId: string, changed: () => void) => () => void;
}
