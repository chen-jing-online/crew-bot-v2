import type {
  AcpRegistryEntry,
  AcpRegistryInstallation,
  AcpRegistryInstallInput,
  AcpRegistryOperation,
} from "./ipc-acp-registry";
import type { AgentAccessChange, AgentAccessSnapshot } from "./ipc-agent-access";
import type {
  AgentSessionSettings,
  ResetAgentSessionSettingInput,
  SetAgentSessionSettingInput,
} from "./ipc-agent-session-settings";
import type { MarketplaceCatalogPlugin } from "./ipc-plugins";
import type { ServerAuditLog } from "./ipc-server-audit";
// The one channel list. Each endpoint holds its wire value, the group it belongs to, and whether it
// is a request the renderer invokes or an event the main process sends. That is what lets a
// registrar bind its handlers as an object keyed by endpoint, so a channel with no handler, and a
// handler for a channel that was never declared, are both compile errors instead of a runtime
// rejection nobody sees until a user hits the feature.
//
// A group is the unit one registrar implements in full. Where a wire prefix spans several registrars
// - `agent:` has four - it is split into one group per registrar, because the exhaustiveness a group
// buys is only worth having when a single object literal can satisfy it.

//
// An endpoint also names what crosses the wire: the payload the renderer sends and the result main
// answers, or the payload of an event. The main binder and the preload read both from here, so a
// change on one side is a type error on the other. The types are phantom members: they exist only
// for the checker, and the runtime value is still `{ kind, channel }`.

import type { AgentProviderRef, DownloadableProviderId, ManagedProviderId } from "./agent-providers";
import type { AppAppearancePreference, SetAppAppearancePreferenceInput } from "./app-appearance";
import type { AppInterfaceSizePreference, SetAppInterfaceSizePreferenceInput } from "./app-interface-size";
import type { AppLanguagePreference, SetAppLanguagePreferenceInput } from "./app-language";
import type { AppLogoColorPreference, SetAppLogoColorPreferenceInput } from "./app-logo-color";
import type {
  AddedAgent,
  AgentAdminSettings,
  AgentBackupModelSettings,
  AgentDefaultsOverview,
  AgentFastModeSettings,
  AgentHostSettings,
  AgentNewChatSettings,
  AgentPlanCardSettings,
  SetAgentDefaultChoiceInput,
  UpdateAgentAdminSettingsInput,
  UpdateAgentBackupModelsInput,
  UpdateAgentDefaultsInput,
  UpdateAgentFastModeInput,
  UpdateAgentHostSettingsInput,
  UpdateAgentNewChatInput,
  UpdateAgentPlanCardInput,
} from "./ipc-agent-admin";
import type { AgentAnalytics, AgentAnalyticsInput } from "./ipc-agent-analytics";
import type { AgentIpcRequest, ScopedAgentEvent } from "./ipc-agent-events";
import type {
  AddAgentFolderInput,
  AgentExclusionChange,
  AgentFolderBrowse,
  AgentFolderChange,
  AgentFolderInput,
  AgentFolderList,
  BrowseAgentFoldersInput,
  ChooseAgentFolderInput,
} from "./ipc-agent-folders";
import type { AvatarColor, ClientAgentModelOption } from "./ipc-agent-identity";
import type { AgentInstructionsFile, SaveAgentInstructionsInput } from "./ipc-agent-instructions";
import type {
  AgentMemory,
  AgentMemoryLimitPreference,
  AgentMemorySelectionState,
  CreateAgentMemoryInput,
  DeleteAgentMemoryInput,
  HostAgentMemoryLimit,
  HostBrowsingMemory,
  HostMemoryReview,
  SetAgentMemoryInclusionInput,
  UpdateAgentMemoryInput,
} from "./ipc-agent-memories";
import type { AgentNotificationLevelsSnapshot, SetAgentNotificationLevelInput } from "./ipc-agent-notification-levels";
import type {
  AgentProfileDraft,
  GenerateAgentProfileInput,
  SaveAgentProfileInput,
  SaveAgentProfileResult,
} from "./ipc-agent-profile";
import type { AgentRuntimeSnapshot } from "./ipc-agent-runtime";
import type { AskSideQuestionInput } from "./ipc-agent-side-question";
import type {
  AccountUsage,
  AgentProviderId,
  AgentStatus,
  ConnectProviderAccountInput,
  HostProviderAccounts,
  ProviderApiKeyState,
  ProviderCodeLoginStart,
  ProviderHostSignInStatus,
  ProviderUsageResetOutcome,
  ProviderUsageResets,
  RemoveProviderAccountInput,
  RenameProviderAccountInput,
  ResetProviderUsageInput,
  SetProviderAccountPoolInput,
  SetProviderApiKeyInput,
  SubmitProviderCodeLoginInput,
} from "./ipc-agent-status";
import type {
  AgentTemplateDetail,
  AgentTemplatePreview,
  AgentTemplatePublication,
  InstallAgentTemplateInput,
  InstallAgentTemplateResult,
  PublishAgentTemplateInput,
} from "./ipc-agent-templates";
import type { AgentWaitsSnapshot, CancelAgentWaitInput } from "./ipc-agent-waits";
import type {
  AgentDefaults,
  AvatarImageInput,
  ClientAgentSummary,
  CreateAgentInput,
  DuplicateAgentResult,
  SetAgentAvatarInput,
  UpdateAgentInput,
} from "./ipc-agents";
import type {
  AppInfo,
  AppSetupState,
  BackgroundProcess,
  BetaEmailCodeInput,
  CentralAuthState,
  ChatWindowTarget,
  CompanySignInScimToken,
  CompanySignInSettings,
  ComputerUseHighlightPlacement,
  ComputerUsePermissionApp,
  ComputerUseState,
  ExportResult,
  ExternalDestination,
  HostDefaultProvider,
  HostUpdateSettingsChange,
  HostUpdateStatus,
  IdleRestartTarget,
  MacAutomationResult,
  MacAutomationTarget,
  MacPermissionId,
  PasswordCodeChallenge,
  PasswordSignInInput,
  ProviderRuntimeSnapshot,
  ResetPasswordInput,
  SaveSetupInput,
  SentMessageStats,
  SetCompanySignInEnabledInput,
  SetPasswordInput,
  TestCompanySignInInput,
  TestCompanySignInResult,
  UpdatePreference,
  UpdatePreferenceChange,
  UpdateRestartMode,
  UpdateStatus,
  VerifyEmailCodeInput,
} from "./ipc-app-auth";
import type { AppBehaviorPreference, AppBehaviorPreferenceChange } from "./ipc-app-behavior";
import type {
  ApprovalAutomationPreference,
  RespondToApprovalInput,
  RespondToBrowserTakeoverInput,
} from "./ipc-approvals";
import type {
  AttachmentDataInput,
  AttachmentDownloadProgress,
  AttachmentImportProgress,
  ChooseAttachmentsInput,
  DownloadAttachmentsInput,
  DraftAttachment,
  FilePreview,
  ImportAttachmentsInput,
  OpenAttachmentInput,
  OpenSharedFileInput,
  OpenWorkspaceFileInput,
  PreviewSharedFileInput,
  PreviewWorkspaceFileInput,
  WorkspaceDirectory,
} from "./ipc-attachments";
import type {
  BrowserBounds,
  BrowserControlState,
  BrowserDisplayState,
  BrowserLiveViewEvent,
  BrowserLocalSignInEnd,
  BrowserLocalSignInFinish,
  BrowserLocalSignInInput,
  BrowserLocalSignInResult,
  BrowserNavigateInput,
  BrowserOpenInput,
  BrowserPictureInPictureEvent,
  BrowserPreview,
  BrowserTab,
  BrowserTeachStep,
  BrowserTeachStopInput,
  BrowserVisibilityInput,
} from "./ipc-browser";
import type { BrowserDockAction, BrowserDockFrame, BrowserDockPresentation } from "./ipc-browser-dock";
import type {
  AgentBrowserProfile,
  BrowserProfileList,
  BrowserProfileSummary,
  BrowserTabProfile,
  ClearBrowserDataInput,
  UpdateAgentBrowserProfileInput,
  UpdateBrowserProfileInput,
} from "./ipc-browser-profiles";
import type {
  BrowserComputerSharing,
  BrowserProxyList,
  BrowserProxySummary,
  DeleteBrowserProxyInput,
  SaveBrowserProxyInput,
  SetBrowserProfileProxyInput,
} from "./ipc-browser-proxies";
import type { LocalBrowserSecretResponse } from "./ipc-browser-secret";
import type {
  ChannelMemory,
  CreateChannelMemoryInput,
  DeleteChannelMemoryInput,
  UpdateChannelMemoryInput,
} from "./ipc-channel-memories";
import type {
  ChannelRoutine,
  ChannelRoutineRun,
  CreateChannelRoutineInput,
  DeleteChannelRoutineInput,
  ListChannelRoutineRunsInput,
  TestChannelRoutineInput,
  UpdateChannelRoutineInput,
} from "./ipc-channel-routines";
import type {
  Channel,
  ChannelCommand,
  ChannelPage,
  ChannelReadInput,
  ChannelSummary,
  DeleteChannelMessageInput,
  SetChannelImageInput,
} from "./ipc-chat-channels";
import type { ClaudeCompactWindowSetting } from "./ipc-claude-compact-window";
import type { ClaudeUserSetupSetting } from "./ipc-claude-user-setup";
import type {
  ConversationFileSearchPage,
  ConversationPage,
  ConversationReadState,
  ConversationSearchPage,
  ConversationWithReadState,
  DeleteConversationMessageInput,
  MarkConversationReadInput,
  MarkConversationUnreadInput,
  ReadConversationPageInput,
  RespondToPromptInput,
  SearchConversationFilesInput,
  SearchConversationMessagesInput,
  SendMessageInput,
  SetMessageReactionInput,
} from "./ipc-conversations";
import type {
  CheckCustomAgentInput,
  CustomAgentCheckResult,
  CustomAgentResult,
  CustomAgentSummary,
  CustomAgentUsage,
  DeleteCustomAgentInput,
  DetectedAcpAgent,
  SaveCustomAgentInput,
} from "./ipc-custom-agents";
import type {
  CustomProviderResult,
  CustomProviderSummary,
  DeleteCustomProviderInput,
  SaveCustomProviderInput,
  UpdateCustomProviderInput,
} from "./ipc-custom-providers";
import type {
  EventActivity,
  EventRoutine,
  EventRoutineRef,
  EventRoutineRun,
  EventStatus,
  ListEventActivityInput,
  ListEventRoutineRunsInput,
  ListEventRoutinesInput,
  SaveEventRoutineInput,
  SaveEventRoutineResult,
  SetWebhookSecretInput,
  WebhookSecret,
  WebhookTestResult,
} from "./ipc-events";
import type {
  ExternalLinkBrowser,
  ExternalLinkBrowsers,
  ExternalLinkFallback,
  ExternalLinkPreference,
} from "./ipc-external-links";
import type { GitHubConnectorRepositories, GitHubConnectorStatus } from "./ipc-github-connector";
import type { GithubSkillSource } from "./ipc-github-skills";
import type { HiddenAgentsSnapshot, SetAgentHiddenInput } from "./ipc-hidden-agents";
import type { HostAnalytics, HostAnalyticsInput } from "./ipc-host-analytics";
import type { HostPersonality } from "./ipc-host-personality";
import type { HostReleaseStatus } from "./ipc-host-release";
import type { HostTimezoneSettings } from "./ipc-host-timezone";
import type { HostTurnLimits, HostTurnLimitsInput } from "./ipc-host-turn-limits";
import type { LibraryFolderAction, LibraryFoldersSnapshot } from "./ipc-library-folders";
import type { MachineAlertSettings, MachineMetrics } from "./ipc-machine-resources";
import type {
  AgentPublicationPreview,
  AgentSubmission,
  InstallMarketplaceAgentInput,
  InstallMarketplaceAgentResult,
  MarketplaceAgentDetail,
  MarketplaceAgentPage,
  MarketplaceAgentQuery,
  MarketplaceCatalogRefreshResult,
  SubmitMarketplaceAgentInput,
} from "./ipc-marketplace-agents";
import type { McpAccessSnapshot, SetMcpAccessInput } from "./ipc-mcp-access";
import type {
  CancelMcpSignInInput,
  McpServerConfig,
  McpSignInAppInput,
  McpSignInAppState,
  McpSignInState,
  McpTestResult,
  RemoveMcpServerInput,
  SaveMcpServerInput,
  SaveMcpSignInAppInput,
  SetMcpServerEnabledInput,
  SignOutMcpServerInput,
  TestMcpServerInput,
} from "./ipc-mcp-servers";
import type { PinnedMessagesSnapshot, SetMessagePinnedInput } from "./ipc-message-pins";
import type {
  AddDirectMessagingOrchestratorInput,
  AddMessagingOrchestratorResult,
  ConnectDingTalkAppInput,
  ConnectFeishuAppInput,
  ConnectorQrState,
  ConnectQQRobotInput,
  ConnectWeComRobotInput,
  DingTalkOverview,
  FeishuOverview,
  MessagingWorkspaceInput,
  QQOverview,
  SetMessagingEnabledInput,
  StartConnectorQrInput,
  WeComOverview,
} from "./ipc-messaging";
import type { ProviderModelVisibility, ProviderModelVisibilityChange } from "./ipc-model-visibility";
import type {
  NotificationOpenedEvent,
  NotificationPreference,
  WorkflowNotificationOpenedEvent,
} from "./ipc-notifications";
import type {
  PhoneRemoteDevice,
  PhoneRemotePairingApprovalDecisionInput,
  PhoneRemotePairingSession,
  PhoneRemoteStatus,
  PhoneRemoteTestNotificationResult,
  PhoneRemoteTestRelayInput,
  PhoneRemoteTestRelayResult,
  RevokePhoneRemoteDeviceInput,
  SavePhoneRemoteConfigInput,
  SetPhoneRemoteEnabledInput,
} from "./ipc-phone-remote";
import type { PromptCacheTtl, PromptCacheTtlSetting } from "./ipc-prompt-cache";
import type {
  CustomEndpointProviderId,
  ProviderCustomEndpointSummary,
  SetProviderCustomEndpointInput,
} from "./ipc-provider-custom-endpoints";
import type {
  DetectedModelServer,
  DiscoverModelsInput,
  DiscoverModelsResult,
  ProviderDetectionSettings,
} from "./ipc-provider-detection";
import type {
  AcknowledgeFailedTurnInput,
  BusyMessageModePreference,
  CancelQueuedMessageInput,
  EditQueuedMessageInput,
  InterruptTurnInput,
  QueuedMessageReceipt,
  QueueSnapshot,
  ReorderQueueInput,
  SteerQueuedMessageInput,
  UpdateQueuedMessageInput,
} from "./ipc-queue";
import type {
  RemoteNetworkRoutePreference,
  RemoteNetworkRouteState,
  RemoteSessionReusePreference,
} from "./ipc-remote-sessions";
import type {
  ConnectRoutineFlowInput,
  DisconnectRoutineFlowInput,
  RemoveRoutineFlowPositionInput,
  RoutineFlowCanvas,
  RoutineFlowLink,
  SaveRoutineFlowPositionInput,
  UpdateRoutineFlowLinkInput,
} from "./ipc-routine-flows";
import type {
  ResendRoutineResultInput,
  RoutineResultConnectionOption,
  RoutineResultDelivery,
  RoutineResultDestination,
  RoutineResultRoutineInput,
  SetRoutineResultDestinationInput,
} from "./ipc-routine-results";
import type {
  CreateRoutineInput,
  DeleteRoutineInput,
  ListRoutineRunsInput,
  Routine,
  RoutineCalendar,
  RoutineCalendarInput,
  RoutineRun,
  TestRoutineInput,
  UpdateRoutineInput,
} from "./ipc-routines";
import type { DeleteSharedTableInput, SharedTable } from "./ipc-shared-tables";
import type { SidebarLayoutAction, SidebarLayoutSnapshot } from "./ipc-sidebar-layout";
import type { SetSidebarPinsInput, SidebarPinsSnapshot } from "./ipc-sidebar-pins";
import type {
  CreateLocalSkillInput,
  HostSkillLearning,
  InstalledSkill,
  InstallLocalSkillInput,
  InstallSkillInput,
  LocalSkillRevisionInput,
  MarketplaceSkillDetail,
  MarketplaceSkillPage,
  MarketplaceSkillQuery,
  ReviseLocalSkillInput,
  SaveSkillSuggestionInput,
  SaveSkillSuggestionResult,
  SetEnabledSkillInput,
  SkillPackagePreview,
  SkillSubmission,
  SubmitSkillInput,
  UninstallSkillInput,
} from "./ipc-skills";
import type {
  ClearStorageInput,
  DeleteStoredFileInput,
  GetStorageUsageInput,
  OpenStorageLocationInput,
  OpenStoredFileInput,
  ProviderRuntimeDownload,
  RemovableRuntimes,
  StorageDisk,
  StorageUsage,
} from "./ipc-storage";
import type {
  ConfigureHostInput,
  CreateTeamInviteInput,
  DirectConversationPage,
  DirectConversationReadState,
  DirectConversationSnapshot,
  DirectMessage,
  DirectThreadSummary,
  DirectTypingInput,
  HostStatus,
  InvitePreview,
  InviteSummary,
  JoinServerInput,
  LoginServerInput,
  MarkDirectReadInput,
  ReadDirectConversationPageInput,
  ReorderServersInput,
  ScopedDirectMessageEvent,
  ScopedDirectTypingEvent,
  ScopedTeamPresenceSnapshot,
  SendDirectMessageInput,
  ServerSummary,
  SetServerMutedInput,
  SetServerNotificationLevelInput,
  SetTeamTypingInput,
  TeamInviteSummary,
  TeamMemberSummary,
  TeamPresenceSnapshot,
  TeamSessionSummary,
  UpdateHostIdentityInput,
  UpdateTeamMemberInput,
} from "./ipc-team-host";
import type { VaultImportResult, VaultSaveInput, VaultSecretRequest, VaultState, VaultTwoStepCodes } from "./ipc-vault";
import type {
  SpeechApiKeyInput,
  SpeechAudio,
  SpeechInput,
  SpeechModelStatus,
  SpeechSettings,
  VoiceApiKeyInput,
  VoiceLiveEvent,
  VoiceLiveSession,
  VoiceLiveStart,
  VoiceLiveStop,
  VoiceModelRequest,
  VoiceModelStatus,
  VoiceServerConnection,
  VoiceServerProbe,
  VoiceServerSave,
  VoiceServerSettings,
  VoiceSettings,
  VoiceStream,
  VoiceStreamAudio,
  VoiceStreamTranscript,
  VoiceTranscriptionInput,
  VoiceTranscriptionResult,
} from "./ipc-voice";
import type {
  WorkflowGitHubCatalog,
  WorkflowGitHubHistory,
  WorkflowGitHubLastEventInput,
  WorkflowGitHubRepositoryInput,
  WorkflowGitHubRepositoryOptions,
} from "./ipc-workflow-github";
import type {
  CreateWorkflowInput,
  DecideWorkflowStepInput,
  RenameWorkflowInput,
  RetryWorkflowStepInput,
  RunWorkflowStepInput,
  SaveWorkflowGraphInput,
  StartWorkflowRunInput,
  WorkflowDetail,
  WorkflowGraph,
  WorkflowMediaCredits,
  WorkflowMediaProviders,
  WorkflowRunDetail,
  WorkflowRunPage,
  WorkflowRunsInput,
  WorkflowSaveResult,
  WorkflowStep,
  WorkflowSummary,
  WorkflowTriggerInput,
  WorkflowVersion,
  WorkflowVersionInput,
  WorkflowWebhookSecret,
} from "./ipc-workflows";
import type {
  AclAuditEntry,
  BotKbAcl,
  ChannelKbPolicy,
  CreateKnowledgeBaseInput,
  CreateKnowledgeFolderInput,
  CreateKnowledgeNoteInput,
  DownloadOnnxModelInput,
  EmbeddingProbeResult,
  ImportKnowledgeFilesInput,
  ImportKnowledgeFromLibraryInput,
  KnowledgeBase,
  KnowledgeBlobInfo,
  KnowledgeChunk,
  KnowledgeDocProgressEvent,
  KnowledgeDocument,
  KnowledgeDocumentPreview,
  KnowledgeEngineSettings,
  KnowledgeKbBindings,
  KnowledgeSearchTestInput,
  KnowledgeSearchTestResult,
  KnowledgeTocNode,
  ListAclAuditLogsInput,
  ListKnowledgeDocumentChunksInput,
  ListKnowledgeDocumentsInput,
  MoveKnowledgeDocumentsInput,
  MoveKnowledgeDocumentsResult,
  OnnxDownloadProgress,
  OnnxModelPreset,
  OnnxRuntimeStatus,
  ReindexAllInput,
  ReindexAllResult,
  RenameKnowledgeDocumentInput,
  RevokeKbBindingInput,
  SetBotKbsInput,
  SetChannelKbPolicyInput,
  TestEmbeddingInput,
  UpdateKnowledgeBaseInput,
  UpdateKnowledgeEngineSettingsInput,
  UpdateKnowledgeNoteInput,
} from "./knowledge";
import type {
  ApplyBuildPlanInput,
  KbBuilderCancelInput,
  KbBuilderCancelResult,
  KbBuilderEvent,
  KbBuilderSendInput,
  KbBuilderSendResult,
  KbBuildProgressEvent,
  KbBuildRun,
  KbBuildRunDetail,
  KbBuildRunIdInput,
  KbEnvironmentReport,
  KbInspectEnvInput,
  KbScanResult,
  KbScanSourceInput,
  KbSmokeVerifyInput,
  KbSmokeVerifyResult,
  KbUndoBuildRunResult,
} from "./knowledge-builder";
import type { MarketplaceListingLink } from "./marketplace-links";

declare const payloadType: unique symbol;
declare const resultType: unique symbol;
declare const untypedBrand: unique symbol;
declare const serverArgument: unique symbol;

/**
 * The payload and result of an endpoint that has no types. The main binder and the preload accept
 * anything for it. Only `browserInput.sendLiveViewInput` uses it: see the comment at that endpoint.
 */
export interface Untyped {
  readonly [untypedBrand]: true;
}

/**
 * How the preload scopes a request to a server. `payload` wraps the first argument as
 * `AgentIpcRequest.payload`; `empty` sends a `null` payload. The server is the trailing argument, or
 * the selected server when the caller leaves it out. An unscoped request has no `scope`.
 */
export type ServerScope = "payload" | "empty";

/** Whether the renderer must name the server of a scoped request. It is a type only. */
export type ServerArgument = "optional" | "required";

export interface RequestEndpoint<Channel extends string = string, Payload = unknown, Result = unknown> {
  readonly kind: "request";
  readonly channel: Channel;
  readonly scope?: ServerScope;
  readonly [payloadType]?: Payload;
  readonly [resultType]?: Result;
}

export interface ScopedRequestEndpoint<
  Channel extends string = string,
  Inner = unknown,
  Result = unknown,
  Server extends ServerArgument = ServerArgument,
> extends RequestEndpoint<Channel, AgentIpcRequest<Inner>, Result> {
  readonly scope: ServerScope;
  readonly [serverArgument]?: Server;
}

export interface EventEndpoint<Channel extends string = string, Payload = unknown> {
  readonly kind: "event";
  readonly channel: Channel;
  readonly [payloadType]?: Payload;
}

export type IpcEndpoint = RequestEndpoint | EventEndpoint;
export type IpcEndpointGroup = Readonly<Record<string, IpcEndpoint>>;

// Curried, because explicit type arguments turn off inference for the rest: `request<P, R>(channel)`
// would widen the channel to `string`, and the literal is what shows the wire value in the type.
// A request with no payload takes `undefined`: main receives that when the preload sends nothing.
// A server-scoped payload does not compile here: without `scope`, the preload would not wrap it.
function request<Payload, Result>(): <Channel extends string>(
  channel: Channel & ([Payload] extends [AgentIpcRequest<unknown>] ? never : unknown),
) => RequestEndpoint<Channel, Payload, Result> {
  return (channel) => ({ kind: "request", channel });
}

// Main receives `AgentIpcRequest<Inner>`; the renderer passes `Inner` and, last, a server.
function scopedRequest<Inner, Result, Server extends ServerArgument = "optional">(): <Channel extends string>(
  channel: Channel,
) => ScopedRequestEndpoint<Channel, Inner, Result, Server> {
  return (channel) => ({ kind: "request", channel, scope: "payload" });
}

// A scoped request that carries nothing but the server: main receives `AgentIpcRequest<null>`.
function scopedQuery<Result, Server extends ServerArgument = "optional">(): <Channel extends string>(
  channel: Channel,
) => ScopedRequestEndpoint<Channel, null, Result, Server> {
  return (channel) => ({ kind: "request", channel, scope: "empty" });
}

function event<Payload>(): <Channel extends string>(channel: Channel) => EventEndpoint<Channel, Payload> {
  return (channel) => ({ kind: "event", channel });
}

function untypedRequest<Channel extends string>(channel: Channel): RequestEndpoint<Channel, Untyped, Untyped> {
  return { kind: "request", channel };
}

export const IPC_ENDPOINTS = {
  app: {
    getAppInfo: request<undefined, AppInfo>()("app:get-info"),
    getSetupState: request<undefined, AppSetupState>()("app:get-setup-state"),
    saveSetup: request<SaveSetupInput, AppSetupState>()("app:save-setup"),
    // A joined owner or admin can set the default provider of this computer (`provider-default-v1`),
    // so main tells the window.
    setupState: event<AppSetupState>()("app:setup-state"),
    getApprovalAutomation: request<undefined, ApprovalAutomationPreference>()("app:get-approval-automation"),
    // A remote owner or admin can change a grant from a phone or the web client, so main tells the
    // window instead of the window only reading the value at start.
    approvalAutomation: event<ApprovalAutomationPreference>()("app:approval-automation"),
    getBusyMessageModePreference: request<undefined, BusyMessageModePreference>()("app:get-busy-message-mode"),
    getAgentDefaults: request<undefined, AgentDefaults>()("app:get-agent-defaults"),
    getAgentMemoryLimitPreference: request<undefined, AgentMemoryLimitPreference>()("app:get-agent-memory-limit"),
    // Server settings set the limit of this computer (`hostAdmin.setAgentMemoryLimit`), here or from a
    // joined admin, so main tells the window.
    agentMemoryLimitPreference: event<AgentMemoryLimitPreference>()("app:agent-memory-limit"),
    getRemoteSessionReusePreference: request<undefined, RemoteSessionReusePreference>()("app:get-remote-session-reuse"),
    setRemoteSessionReusePreference: request<RemoteSessionReusePreference, RemoteSessionReusePreference>()(
      "app:set-remote-session-reuse",
    ),
    getRemoteNetworkRoute: request<undefined, RemoteNetworkRouteState>()("app:get-remote-network-route"),
    setRemoteNetworkRoute: request<RemoteNetworkRoutePreference, RemoteNetworkRouteState>()(
      "app:set-remote-network-route",
    ),
    getAppBehaviorPreference: request<undefined, AppBehaviorPreference>()("app:get-behavior-preference"),
    setAppBehaviorPreference: request<AppBehaviorPreferenceChange, AppBehaviorPreference>()(
      "app:set-behavior-preference",
    ),
    getAppLanguagePreference: request<undefined, AppLanguagePreference>()("app:get-language-preference"),
    setAppLanguagePreference: request<SetAppLanguagePreferenceInput, AppLanguagePreference>()(
      "app:set-language-preference",
    ),
    // Every window draws its own text, so the choice is broadcast rather than returned: the
    // Dynamic Island overlay has no Settings of its own and would otherwise stay in the old
    // language until it was next recreated.
    appLanguagePreference: event<AppLanguagePreference>()("app:language-preference"),
    getAppLogoColorPreference: request<undefined, AppLogoColorPreference>()("app:get-logo-color-preference"),
    setAppLogoColorPreference: request<SetAppLogoColorPreferenceInput, AppLogoColorPreference>()(
      "app:set-logo-color-preference",
    ),
    // Every window draws the logo, and the Dynamic Island has no Settings of its own, so the choice
    // is broadcast in the same way as the language.
    appLogoColorPreference: event<AppLogoColorPreference>()("app:logo-color-preference"),
    getAppAppearancePreference: request<undefined, AppAppearancePreference>()("app:get-appearance-preference"),
    setAppAppearancePreference: request<SetAppAppearancePreferenceInput, AppAppearancePreference>()(
      "app:set-appearance-preference",
    ),
    // Sent to every window, because each window applies the choice to its own page.
    appAppearancePreference: event<AppAppearancePreference>()("app:appearance-preference"),
    // The font family names of this computer, for the font choices in Settings. Main reads them,
    // so the renderer needs no font access permission.
    listInstalledFonts: request<undefined, string[]>()("app:list-installed-fonts"),
    getAppInterfaceSizePreference: request<undefined, AppInterfaceSizePreference>()(
      "app:get-interface-size-preference",
    ),
    setAppInterfaceSizePreference: request<SetAppInterfaceSizePreferenceInput, AppInterfaceSizePreference>()(
      "app:set-interface-size-preference",
    ),
    // The zoom shortcuts and the View menu change the size in main, so main tells the window, and
    // Settings shows the new size.
    appInterfaceSizePreference: event<AppInterfaceSizePreference>()("app:interface-size-preference"),
    // The native Preferences menu item and its shortcut live in main, while the dialog lives in
    // the renderer, so the menu click is broadcast rather than handled: every window opens its
    // own Settings.
    openSettings: event<undefined>()("app:open-settings"),
    // The native Check for Updates menu item opens the Updates tab, because only that tab shows
    // the check and its result.
    openUpdateSettings: event<undefined>()("app:open-update-settings"),
    openExternal: request<ExternalDestination, void>()("app:open-external"),
    // Read only. The social toast asks for it to know how long and how much the user used crew bot.
    getSentMessageStats: request<undefined, SentMessageStats>()("app:get-sent-message-stats"),
    openUrl: request<string, void>()("app:open-url"),
    getExternalLinkPreference: request<undefined, ExternalLinkPreference>()("app:get-external-link-preference"),
    setExternalLinkPreference: request<ExternalLinkPreference, ExternalLinkPreference>()(
      "app:set-external-link-preference",
    ),
    // The browsers that the setting lists. Only macOS tells which applications open web pages.
    listExternalLinkBrowsers: request<undefined, ExternalLinkBrowsers>()("app:list-external-link-browsers"),
    // The file dialog of "Other app…". Null when the user closed the dialog.
    chooseExternalLinkApp: request<undefined, ExternalLinkBrowser | null>()("app:choose-external-link-app"),
    // A page can open from main with no window action, such as a sign-in page, so main tells the
    // window when the chosen browser did not start.
    externalLinkFallback: event<ExternalLinkFallback>()("app:external-link-fallback"),
    // A chat in a window of its own, for a second display. A chat that has a window already brings
    // that window to the front.
    openChatWindow: request<ChatWindowTarget, void>()("app:open-chat-window"),
    getChatWindows: request<undefined, ChatWindowTarget[]>()("app:get-chat-windows"),
    // The main window marks each chat that has a window, so main tells it when one opens or closes.
    chatWindows: event<ChatWindowTarget[]>()("app:chat-windows"),
    // Main reads `Cmd + Q` before the page does, so it tells the window when to show the hint that
    // the key must be held or pressed twice. The hint names the local agents that work, which a quit
    // stops, and is empty when the user guards every quit and no agent works. Null removes it.
    quitShortcutHint: event<ClientAgentSummary[] | null>()("app:quit-shortcut-hint"),
  },
  maintenance: {
    exportData: request<undefined, ExportResult>()("maintenance:export-data"),
    exportDiagnostics: request<undefined, ExportResult>()("maintenance:export-diagnostics"),
  },
  providers: {
    setProviderOn: request<{ provider: AgentProviderId; on: boolean }, AgentStatus>()("app:set-provider-on"),
    connectProvider: request<AgentProviderId, AgentStatus>()("app:connect-provider"),
    /**
     * Connects a provider whose descriptor has `mainlandChinaSignInSite`, with an account of that
     * site. `connectProvider` signs in with the global site.
     */
    connectProviderInMainlandChina: request<AgentProviderId, AgentStatus>()("app:connect-provider-mainland-china"),
    /** Ends the sign-in that `connectProvider` started and that still waits for the browser. */
    cancelProviderSignIn: request<AgentProviderId, AgentStatus>()("app:cancel-provider-sign-in"),
    /**
     * `automatic`: the app asks, not the user. A provider that crew bot stopped starting after failed
     * starts in a row then stays stopped; only a refresh the user asks for starts it again.
     */
    refreshAgentProviders: request<{ automatic: boolean } | undefined, AgentStatus>()("app:refresh-agent-providers"),
    /**
     * Restarts one provider's process after the turns that run on it end, and reads its version,
     * account and models again. It answers when the restart is scheduled; the provider's status has
     * `restartPending` until it is done. `cancelProviderRestart` removes one that still waits.
     */
    restartProvider: request<AgentProviderId, AgentStatus>()("app:restart-provider"),
    cancelProviderRestart: request<AgentProviderId, AgentStatus>()("app:cancel-provider-restart"),
    /**
     * `installed`: runs the CLI the user installed, also when crew bot's copy is newer; false runs the
     * newer of the two. The provider restarts when its turns end. Only a provider of this computer.
     */
    chooseInstalledCli: request<{ provider: ManagedProviderId; installed: boolean }, AgentStatus>()(
      "app:choose-installed-cli",
    ),
    /**
     * Runs the provider CLI's own updater, for a CLI the user installed themselves. It is their copy,
     * so the version they end on is whatever that updater fetches, which owes nothing to the version
     * crew bot pins for the runtime it manages.
     */
    updateProviderCli: request<ManagedProviderId, AgentStatus>()("app:update-provider-cli"),
    /**
     * Stores the optional API key a provider's paid catalog needs, and reconnects the provider.
     *
     * The key only ever travels towards main. There is no getter for it, and
     * `getProviderApiKeyState` answers with a status, because a renderer that can read a key back
     * puts it in every crash report, export and screenshot that follows.
     */
    setProviderApiKey: request<SetProviderApiKeyInput, AgentStatus>()("app:set-provider-api-key"),
    clearProviderApiKey: request<AgentProviderId, AgentStatus>()("app:clear-provider-api-key"),
    getProviderApiKeyState: request<AgentProviderId, ProviderApiKeyState>()("app:get-provider-api-key-state"),
    /**
     * Starts a sign-in the user finishes on another device, for a provider whose backend driver has
     * one: Codex, Grok, Cursor, Cline, Kimi and Muse, and Claude on Linux. A pasted code goes to
     * `providerAdmin.submitCodeLogin` with `LOCAL_SERVER_ID`. Cancel it with
     * `cancelProviderCodeLogin`; leaving it running holds one provider process open until the code
     * expires.
     */
    startProviderCodeLogin: request<AgentProviderId, ProviderCodeLoginStart>()("app:start-provider-code-login"),
    /** Abandons a code sign-in: the provider is told, the code is dead, and the provider goes idle. */
    cancelProviderCodeLogin: request<AgentProviderId, AgentStatus>()("app:cancel-provider-code-login"),
    /**
     * Signs one more account of a provider in through the browser, or signs a signed-out one in
     * again. It answers when the sign-in starts; the account's status tells how it ends. Removing a
     * `connecting` account cancels its sign-in.
     */
    connectProviderAccount: request<ConnectProviderAccountInput, AgentStatus>()("app:connect-provider-account"),
    /** Stops a `connecting` account's sign-in: a new account goes, another one shows as signed out. */
    cancelProviderAccountSignIn: request<RemoveProviderAccountInput, AgentStatus>()(
      "app:cancel-provider-account-sign-in",
    ),
    renameProviderAccount: request<RenameProviderAccountInput, AgentStatus>()("app:rename-provider-account"),
    removeProviderAccount: request<RemoveProviderAccountInput, AgentStatus>()("app:remove-provider-account"),
    /** Turns the pool of a provider's accounts on or off. The provider's agents then use its pick. */
    setProviderAccountPool: request<SetProviderAccountPoolInput, AgentStatus>()("app:set-provider-account-pool"),
    /** Signs the provider's own sign-in out, in the home folder that a terminal CLI shares. */
    signOutProvider: request<AgentProviderId, AgentStatus>()("app:sign-out-provider"),
    /** The usage reset credits of each connected account of a provider. It reads the usage of each. */
    providerUsageResets: request<AgentProviderId, ProviderUsageResets[]>()("app:provider-usage-resets"),
    /** Spends one usage reset credit of an account. A reset ends the usage limit that holds its agents. */
    resetProviderUsage: request<ResetProviderUsageInput, ProviderUsageResetOutcome>()("app:reset-provider-usage"),
    /**
     * Local-only custom API endpoint override for Claude Code, Codex, or Hermes.
     * The plaintext API key travels only on `setProviderCustomEndpoint` and never comes back.
     */
    getProviderCustomEndpoint: request<CustomEndpointProviderId, ProviderCustomEndpointSummary | null>()(
      "app:get-provider-custom-endpoint",
    ),
    setProviderCustomEndpoint: request<SetProviderCustomEndpointInput, ProviderCustomEndpointSummary>()(
      "app:set-provider-custom-endpoint",
    ),
    clearProviderCustomEndpoint: request<CustomEndpointProviderId, null>()("app:clear-provider-custom-endpoint"),
  },
  providerRuntimes: {
    getStatus: request<undefined, ProviderRuntimeSnapshot>()("provider-runtimes:get-status"),
    download: request<DownloadableProviderId, ProviderRuntimeSnapshot>()("provider-runtimes:download"),
    cancel: request<DownloadableProviderId, ProviderRuntimeSnapshot>()("provider-runtimes:cancel"),
    /** What `removeDownload` frees now: nothing while the provider is on. */
    measureDownload: request<ManagedProviderId, ProviderRuntimeDownload>()("provider-runtimes:measure-download"),
    /** Removes the downloaded CLI of a provider that is off. Rejects while it is on or downloading. */
    removeDownload: request<ManagedProviderId, ProviderRuntimeSnapshot>()("provider-runtimes:remove-download"),
    /** Asks each provider's upstream for its latest release. Rejects when no source answered. */
    checkForUpdates: request<undefined, ProviderRuntimeSnapshot>()("provider-runtimes:check-for-updates"),
    event: event<ProviderRuntimeSnapshot>()("provider-runtimes:event"),
  },
  voice: {
    /** The status of the model in use. */
    getModelStatus: request<undefined, VoiceModelStatus>()("voice:get-model-status"),
    /** One status for each model in `VOICE_MODELS`, in the same order. */
    getModelStatuses: request<undefined, VoiceModelStatus[]>()("voice:get-model-statuses"),
    /** Downloads the model in use when it is missing. Answers when it is ready or failed. */
    prepareModel: request<undefined, VoiceModelStatus>()("voice:prepare-model"),
    /** Downloads one model. Answers when it is ready, failed, or cancelled. */
    downloadModel: request<VoiceModelRequest, VoiceModelStatus>()("voice:download-model"),
    /** Stops a download. The model is missing again; a later download starts from the first file not complete. */
    cancelModelDownload: request<VoiceModelRequest, VoiceModelStatus>()("voice:cancel-model-download"),
    /**
     * Deletes a downloaded model from this computer and stops its download first. Answers its status,
     * which is missing. Rejects a cloud model, and rejects while a transcription runs.
     */
    removeModel: request<VoiceModelRequest, VoiceModelStatus>()("voice:remove-model"),
    getSettings: request<undefined, VoiceSettings>()("voice:get-settings"),
    setSettings: request<VoiceSettings, VoiceSettings>()("voice:set-settings"),
    transcribe: request<VoiceTranscriptionInput, VoiceTranscriptionResult>()("voice:transcribe"),
    /**
     * Saves or removes the API key of a dictation provider. Answers the status of that provider's
     * model in use, or of its first model.
     */
    setApiKey: request<VoiceApiKeyInput, VoiceModelStatus>()("voice:set-api-key"),
    /**
     * Opens a streamed dictation with the cloud model in use. Answers when the provider accepted it.
     * A new stream ends the one before it.
     */
    startStream: request<undefined, VoiceStream>()("voice:start-stream"),
    appendStream: request<VoiceStreamAudio, void>()("voice:append-stream"),
    /** Ends the audio and answers the whole text. */
    finishStream: request<VoiceStream, VoiceTranscriptionResult>()("voice:finish-stream"),
    /** Ends a stream and drops its text. */
    cancelStream: request<VoiceStream, void>()("voice:cancel-stream"),
    modelStatus: event<VoiceModelStatus>()("voice:model-status"),
    /** The text of a stream so far. It can change until `finishStream` answers. */
    streamTranscript: event<VoiceStreamTranscript>()("voice:stream-transcript"),
    getSpeechSettings: request<undefined, SpeechSettings>()("voice:get-speech-settings"),
    setSpeechSettings: request<SpeechSettings, SpeechSettings>()("voice:set-speech-settings"),
    /** The status of the model in the settings. A cloud model is ready when its provider's key is saved. */
    getSpeechModelStatus: request<undefined, SpeechModelStatus>()("voice:get-speech-model-status"),
    /**
     * Saves or removes (null) the key of a provider that reads replies aloud. The ElevenLabs key is
     * the same key that ElevenLabs dictation uses. Answers the status of the model in the settings.
     */
    setSpeechApiKey: request<SpeechApiKeyInput, SpeechModelStatus>()("voice:set-speech-api-key"),
    /** Downloads the speech model. Answers when it is ready, failed, or cancelled. */
    downloadSpeechModel: request<undefined, SpeechModelStatus>()("voice:download-speech-model"),
    cancelSpeechModelDownload: request<undefined, SpeechModelStatus>()("voice:cancel-speech-model-download"),
    /** Deletes the speech model from this computer. Answers its status, which is missing. */
    removeSpeechModel: request<undefined, SpeechModelStatus>()("voice:remove-speech-model"),
    /** Reads one part of a reply aloud with the voice in the settings. The model must be ready. */
    speak: request<SpeechInput, SpeechAudio>()("voice:speak"),
    /**
     * Loads the speech model before a reply needs it, so its first part starts sooner. Answers when
     * the model is loaded. It does nothing when the model is not downloaded.
     */
    warmSpeech: request<undefined, void>()("voice:warm-speech"),
    /**
     * Keeps a voice turn's recording as an attachment draft of this computer's host. A message names it
     * in `voiceRecordingDraftId`, so the chat can play it again; the agent gets only the text.
     */
    keepRecording: request<VoiceTranscriptionInput, DraftAttachment>()("voice:keep-recording"),
    speechModelStatus: event<SpeechModelStatus>()("voice:speech-model-status"),
    /** The user's own voice server, or null. While a route is on, `transcribe` or `speak` uses it. */
    getServer: request<undefined, VoiceServerSettings | null>()("voice:get-server"),
    /** Lists the models and voices of a server, before the user saves it. */
    probeServer: request<VoiceServerConnection, VoiceServerProbe>()("voice:probe-server"),
    setServer: request<VoiceServerSave, VoiceServerSettings | null>()("voice:set-server"),
    serverSettings: event<VoiceServerSettings | null>()("voice:server-settings"),
    /**
     * Starts Codex live voice in the chat of an agent on this computer, or on a joined server with
     * `live-voice-v1`. Answers the WebRTC answer when OpenAI accepted the offer. A new session ends the
     * one before it on the same server.
     */
    startLive: scopedRequest<VoiceLiveStart, VoiceLiveSession>()("voice:start-live"),
    /** Ends a live voice session. It does nothing when the session ended already. */
    stopLive: request<VoiceLiveStop, void>()("voice:stop-live"),
    liveEvent: event<VoiceLiveEvent>()("voice:live-event"),
  },
  /**
   * The dock over a local page. The main renderer publishes it and does its actions; the overlay view
   * above the page shows it and reports the space and the glass it needs.
   */
  browserDock: {
    /** Null hides the overlay. */
    publishPresentation: request<BrowserDockPresentation | null, void>()("browser-dock:publish-presentation"),
    getPresentation: request<undefined, BrowserDockPresentation | null>()("browser-dock:get-presentation"),
    presentation: event<BrowserDockPresentation | null>()("browser-dock:presentation"),
    performAction: request<BrowserDockAction, void>()("browser-dock:perform-action"),
    action: event<BrowserDockAction>()("browser-dock:action"),
    setFrame: request<BrowserDockFrame, void>()("browser-dock:set-frame"),
    /** Whether the overlay shows the dock over the page. While it does, the dock in the renderer is inert. */
    shown: event<boolean>()("browser-dock:shown"),
  },
  computerUse: {
    getState: request<undefined, ComputerUseState>()("computer-use:get-state"),
    openPermissionPane: request<MacPermissionId, ComputerUseState>()("computer-use:open-permission-pane"),
    closePermissionHelp: request<undefined, void>()("computer-use:close-permission-help"),
    getPermissionApp: request<undefined, ComputerUsePermissionApp | null>()("computer-use:get-permission-app"),
    startPermissionAppDrag: request<undefined, void>()("computer-use:start-permission-app-drag"),
    revealPermissionApp: request<undefined, void>()("computer-use:reveal-permission-app"),
    highlightPlacement: event<ComputerUseHighlightPlacement>()("computer-use:highlight-placement"),
  },
  macAutomation: {
    /** Sends one harmless Apple Event to each app, so macOS shows its Automation prompts now. */
    request: request<readonly MacAutomationTarget[], MacAutomationResult[]>()("mac-automation:request"),
  },
  // The programs that agents left running on the named server: this computer, or a joined server
  // with `background-processes-v1`. `list` answers null where crew bot cannot find them (Windows). `stop`
  // takes the id of one, and ends it with its children. The server is required, so Settings on this
  // computer does not follow the selected server.
  backgroundProcesses: {
    list: scopedQuery<BackgroundProcess[] | null, "required">()("background-processes:list"),
    stop: scopedRequest<string, void, "required">()("background-processes:stop"),
  },
  skills: {
    localList: request<undefined, MarketplaceSkillDetail[]>()("skills:local-list"),
    localGet: request<LocalSkillRevisionInput, MarketplaceSkillDetail>()("skills:local-get"),
    localCreate: request<CreateLocalSkillInput, MarketplaceSkillDetail>()("skills:local-create"),
    localRevise: request<ReviseLocalSkillInput, MarketplaceSkillDetail>()("skills:local-revise"),
    localInstall: request<InstallLocalSkillInput, InstalledSkill>()("skills:local-install"),

    list: request<MarketplaceSkillQuery | undefined, MarketplaceSkillPage>()("skills:list"),
    get: request<string, MarketplaceSkillDetail>()("skills:get"),
    // The skill a shared link names, by its slug.
    getBySlug: request<string, MarketplaceSkillDetail>()("skills:get-by-slug"),
    listMine: request<undefined, SkillSubmission[]>()("skills:list-mine"),
    choosePackage: request<undefined, SkillPackagePreview | null>()("skills:choose-package"),
    submit: request<SubmitSkillInput, SkillSubmission>()("skills:submit"),
    listInstalled: request<string, InstalledSkill[]>()("skills:list-installed"),
    install: request<InstallSkillInput, InstalledSkill>()("skills:install"),
    uninstall: request<UninstallSkillInput, void>()("skills:uninstall"),
    setEnabled: request<SetEnabledSkillInput, InstalledSkill>()("skills:set-enabled"),
  },
  // No event channel: the renderer is the only writer, and the models a saved endpoint adds arrive
  // through the ready `status` event the provider restart already emits.
  customProviders: {
    list: request<undefined, CustomProviderSummary[]>()("custom-providers:list"),
    save: request<SaveCustomProviderInput, CustomProviderResult>()("custom-providers:save"),
    delete: request<DeleteCustomProviderInput, CustomProviderResult>()("custom-providers:delete"),
    // This computer only. `providerAdmin` has no edit, so a joined admin cannot reach a stored key
    // through a changed address.
    update: request<UpdateCustomProviderInput, CustomProviderResult>()("custom-providers:update"),
  },
  // Local model servers and ACP agents on this computer. Main makes every request, and a scan sends
  // no key. A joined host is never scanned.
  // The computer that runs the agents of a server looks: this one, or a joined server's host for an
  // owner or admin (`provider-detection-v1`). The server is required, so a scan never follows the
  // selected server by mistake.
  providerDetection: {
    scanModelServers: scopedQuery<DetectedModelServer[], "required">()("provider-detection:scan-model-servers"),
    discoverModels: scopedRequest<DiscoverModelsInput, DiscoverModelsResult, "required">()(
      "provider-detection:discover-models",
    ),
    getSettings: scopedQuery<ProviderDetectionSettings, "required">()("provider-detection:get-settings"),
    setSettings: scopedRequest<ProviderDetectionSettings, ProviderDetectionSettings, "required">()(
      "provider-detection:set-settings",
    ),
    // Looks for known agent command names only. It starts no file.
    scanAgents: scopedQuery<DetectedAcpAgent[], "required">()("provider-detection:scan-agents"),
  },
  // The user's own ACP agents, on this computer only: no Team API route and no `providerAdmin` entry.
  // Environment values travel only towards main.
  acpRegistry: {
    search: scopedRequest<string, AcpRegistryEntry[]>()("acp-registry:search"),
    installed: scopedQuery<AcpRegistryInstallation[]>()("acp-registry:installed"),
    status: scopedQuery<AcpRegistryOperation[]>()("acp-registry:status"),
    install: scopedRequest<AcpRegistryInstallInput, CustomAgentResult>()("acp-registry:install"),
    cancel: scopedRequest<string, void>()("acp-registry:cancel"),
    remove: scopedRequest<string, void>()("acp-registry:remove"),
  },
  // The server is required: this computer's list must not follow a server switch. A joined server's
  // owner or admin reaches the host's agents through `custom-agents-v1`. That contract has no trial
  // start and no usage answers, so `check` and `usage` reach this computer only.
  customAgents: {
    list: scopedQuery<CustomAgentSummary[], "required">()("custom-agents:list"),
    save: scopedRequest<SaveCustomAgentInput, CustomAgentResult, "required">()("custom-agents:save"),
    delete: scopedRequest<DeleteCustomAgentInput, CustomAgentResult, "required">()("custom-agents:delete"),
    check: request<CheckCustomAgentInput, CustomAgentCheckResult>()("custom-agents:check"),
    // The answers of the agents that have a usage prompt. An agent with no answer is not listed.
    usage: request<undefined, CustomAgentUsage[]>()("custom-agents:usage"),
  },
  // The providers of the computer that runs the agents. `providers`, `providerRuntimes` and
  // `customProviders` reach this computer only; these take the server, so a remote admin reaches the
  // host. As there, a key only travels towards the host, and no result carries one.
  providerAdmin: {
    startCodeLogin: scopedRequest<AgentProviderId, ProviderCodeLoginStart, "required">()(
      "provider-admin:start-code-login",
    ),
    // The code of a `paste` sign-in. The result is the status; how the sign-in ends arrives as one.
    submitCodeLogin: scopedRequest<SubmitProviderCodeLoginInput, AgentStatus, "required">()(
      "provider-admin:submit-code-login",
    ),
    cancelCodeLogin: scopedRequest<AgentProviderId, AgentStatus, "required">()("provider-admin:cancel-code-login"),
    // A sign-in in the browser of a joined server's host, which the live view shows
    // (`provider-host-sign-in-v1`). How it ends also arrives as the host's status.
    startHostSignIn: scopedRequest<AgentProviderId, void, "required">()("provider-admin:start-host-sign-in"),
    hostSignInStatus: scopedRequest<AgentProviderId, ProviderHostSignInStatus, "required">()(
      "provider-admin:host-sign-in-status",
    ),
    cancelHostSignIn: scopedRequest<AgentProviderId, AgentStatus, "required">()("provider-admin:cancel-host-sign-in"),
    // The accounts of a joined server's host's providers (`provider-accounts-v1`). The host's status,
    // agent list and usage do not carry them, so the renderer adds them to its copy. An account signs
    // in on the host's page, as `startHostSignIn` does; the account's state tells how it ended.
    accounts: scopedQuery<HostProviderAccounts, "required">()("provider-admin:accounts"),
    accountUsage: scopedQuery<AccountUsage, "required">()("provider-admin:account-usage"),
    startAccountSignIn: scopedRequest<ConnectProviderAccountInput, void, "required">()(
      "provider-admin:start-account-sign-in",
    ),
    accountSignInStatus: scopedRequest<AgentProviderId, ProviderHostSignInStatus, "required">()(
      "provider-admin:account-sign-in-status",
    ),
    cancelAccountSignIn: scopedRequest<AgentProviderId, void, "required">()("provider-admin:cancel-account-sign-in"),
    // The provider that a new agent of a joined server's host starts on (`provider-default-v1`).
    // This computer's own is `app.saveSetup`.
    hostDefaultProvider: scopedQuery<HostDefaultProvider, "required">()("provider-admin:host-default-provider"),
    setHostDefaultProvider: scopedRequest<SaveSetupInput, HostDefaultProvider, "required">()(
      "provider-admin:set-host-default-provider",
    ),
    renameAccount: scopedRequest<RenameProviderAccountInput, void, "required">()("provider-admin:rename-account"),
    removeAccount: scopedRequest<RemoveProviderAccountInput, void, "required">()("provider-admin:remove-account"),
    // The pool of a joined server's host's accounts (`provider-account-pool-v1`).
    setAccountPool: scopedRequest<SetProviderAccountPoolInput, void, "required">()("provider-admin:set-account-pool"),
    // The usage reset credits of a joined server's host's accounts, and the reset that spends one
    // (`provider-usage-reset-v1`).
    usageResets: scopedRequest<AgentProviderId, ProviderUsageResets[], "required">()("provider-admin:usage-resets"),
    resetUsage: scopedRequest<ResetProviderUsageInput, ProviderUsageResetOutcome, "required">()(
      "provider-admin:reset-usage",
    ),
    // Signs a joined server's host's own sign-in of a provider out (`provider-sign-out-v1`).
    signOut: scopedRequest<AgentProviderId, void, "required">()("provider-admin:sign-out"),
    getApiKeyState: scopedRequest<AgentProviderId, ProviderApiKeyState, "required">()(
      "provider-admin:get-api-key-state",
    ),
    setApiKey: scopedRequest<SetProviderApiKeyInput, AgentStatus, "required">()("provider-admin:set-api-key"),
    clearApiKey: scopedRequest<AgentProviderId, AgentStatus, "required">()("provider-admin:clear-api-key"),
    getRuntimes: scopedQuery<ProviderRuntimeSnapshot, "required">()("provider-admin:get-runtimes"),
    downloadRuntime: scopedRequest<DownloadableProviderId, ProviderRuntimeSnapshot, "required">()(
      "provider-admin:download-runtime",
    ),
    cancelRuntime: scopedRequest<DownloadableProviderId, ProviderRuntimeSnapshot, "required">()(
      "provider-admin:cancel-runtime",
    ),
    checkRuntimeUpdates: scopedQuery<ProviderRuntimeSnapshot, "required">()("provider-admin:check-runtime-updates"),
    listCustomProviders: scopedQuery<CustomProviderSummary[], "required">()("provider-admin:list-custom-providers"),
    saveCustomProvider: scopedRequest<SaveCustomProviderInput, CustomProviderResult, "required">()(
      "provider-admin:save-custom-provider",
    ),
    updateCustomProvider: scopedRequest<UpdateCustomProviderInput, CustomProviderResult, "required">()(
      "provider-admin:update-custom-provider",
    ),
    deleteCustomProvider: scopedRequest<DeleteCustomProviderInput, CustomProviderResult, "required">()(
      "provider-admin:delete-custom-provider",
    ),
    // The built-in providers that a joined server's host has off, and the switch that turns one off or on
    // (`provider-use-v1`). This computer's own switch is `providers.setProviderOn`; its status carries `off`.
    providerUse: scopedQuery<AgentProviderId[], "required">()("provider-admin:provider-use"),
    setProviderUse: scopedRequest<{ provider: AgentProviderId; on: boolean }, AgentProviderId[], "required">()(
      "provider-admin:set-provider-use",
    ),
  },
  messaging: {
    getFeishuOverview: request<undefined, FeishuOverview>()("messaging:get-feishu-overview"),
    connectFeishuApp: request<ConnectFeishuAppInput, void>()("messaging:connect-feishu-app"),
    disconnectFeishuApp: request<MessagingWorkspaceInput, void>()("messaging:disconnect-feishu-app"),
    reconnectFeishuApp: request<MessagingWorkspaceInput, void>()("messaging:reconnect-feishu-app"),
    setFeishuEnabled: request<SetMessagingEnabledInput, void>()("messaging:set-feishu-enabled"),
    addFeishuOrchestrator: request<AddDirectMessagingOrchestratorInput, AddMessagingOrchestratorResult>()(
      "messaging:add-feishu-orchestrator",
    ),
    getDingTalkOverview: request<undefined, DingTalkOverview>()("messaging:get-dingtalk-overview"),
    connectDingTalkApp: request<ConnectDingTalkAppInput, void>()("messaging:connect-dingtalk-app"),
    disconnectDingTalkApp: request<MessagingWorkspaceInput, void>()("messaging:disconnect-dingtalk-app"),
    reconnectDingTalkApp: request<MessagingWorkspaceInput, void>()("messaging:reconnect-dingtalk-app"),
    setDingTalkEnabled: request<SetMessagingEnabledInput, void>()("messaging:set-dingtalk-enabled"),
    addDingTalkOrchestrator: request<AddDirectMessagingOrchestratorInput, AddMessagingOrchestratorResult>()(
      "messaging:add-dingtalk-orchestrator",
    ),
    getQQOverview: request<undefined, QQOverview>()("messaging:get-qq-overview"),
    connectQQRobot: request<ConnectQQRobotInput, void>()("messaging:connect-qq-robot"),
    disconnectQQRobot: request<MessagingWorkspaceInput, void>()("messaging:disconnect-qq-robot"),
    reconnectQQRobot: request<MessagingWorkspaceInput, void>()("messaging:reconnect-qq-robot"),
    setQQEnabled: request<SetMessagingEnabledInput, void>()("messaging:set-qq-enabled"),
    addQQOrchestrator: request<AddDirectMessagingOrchestratorInput, AddMessagingOrchestratorResult>()(
      "messaging:add-qq-orchestrator",
    ),
    getWeComOverview: request<undefined, WeComOverview>()("messaging:get-wecom-overview"),
    connectWeComRobot: request<ConnectWeComRobotInput, void>()("messaging:connect-wecom-robot"),
    disconnectWeComRobot: request<MessagingWorkspaceInput, void>()("messaging:disconnect-wecom-robot"),
    reconnectWeComRobot: request<MessagingWorkspaceInput, void>()("messaging:reconnect-wecom-robot"),
    setWeComEnabled: request<SetMessagingEnabledInput, void>()("messaging:set-wecom-enabled"),
    addWeComOrchestrator: request<AddDirectMessagingOrchestratorInput, AddMessagingOrchestratorResult>()(
      "messaging:add-wecom-orchestrator",
    ),
    startConnectorQrOnboarding: request<StartConnectorQrInput, ConnectorQrState>()("messaging:start-connector-qr"),
    getConnectorQrState: request<undefined, ConnectorQrState>()("messaging:get-connector-qr-state"),
    cancelConnectorQrOnboarding: request<undefined, void>()("messaging:cancel-connector-qr"),
  },
  // The server name, logo, timezone, agent memory limit and app update of one server's host. `host.updateIdentity` and `update`
  // reach this computer only; these take the server, so a remote admin reaches the host. The
  // identity result is the server as the list shows it after the change.
  hostAdmin: {
    updateIdentity: scopedRequest<UpdateHostIdentityInput, ServerSummary, "required">()("host-admin:update-identity"),
    /**
     * Changes the server key. On a joined server only the owner can, through `host-key-rotation-v1`.
     * Paired devices follow the handover that both keys sign.
     */
    rotateHostKey: scopedQuery<void, "required">()("host-admin:rotate-host-key"),
    /**
     * Restarts a self-hosted server now, through `host-restart-v1`. Running agent turns stop. A hosted
     * server and a server on this computer restart through `hostedServers` and `localServers`.
     */
    restartHost: scopedQuery<void, "required">()("host-admin:restart-host"),
    getReleaseStatus: scopedQuery<HostReleaseStatus | null, "required">()("host-admin:get-release-status"),
    checkRelease: scopedQuery<HostReleaseStatus, "required">()("host-admin:check-release"),
    getUpdateStatus: scopedQuery<HostUpdateStatus, "required">()("host-admin:get-update-status"),
    checkForUpdate: scopedQuery<HostUpdateStatus, "required">()("host-admin:check-for-update"),
    startUpdate: scopedRequest<UpdateRestartMode, HostUpdateStatus, "required">()("host-admin:start-update"),
    cancelUpdate: scopedQuery<HostUpdateStatus, "required">()("host-admin:cancel-update"),
    setUpdateSettings: scopedRequest<HostUpdateSettingsChange, HostUpdateStatus, "required">()(
      "host-admin:set-update-settings",
    ),
    // The server timezone. `null` is automatic: the host system zone.
    getTimezone: scopedQuery<HostTimezoneSettings, "required">()("host-admin:get-timezone"),
    setTimezone: scopedRequest<string | null, HostTimezoneSettings, "required">()("host-admin:set-timezone"),
    getTurnLimits: scopedQuery<HostTurnLimits, "required">()("host-admin:get-turn-limits"),
    setTurnLimits: scopedRequest<HostTurnLimitsInput, HostTurnLimits, "required">()("host-admin:set-turn-limits"),
    // The server personality: how the server's agents talk while they work. Any member can read it;
    // only an owner or admin can set it.
    getPersonality: scopedQuery<HostPersonality, "required">()("host-admin:get-personality"),
    setPersonality: scopedRequest<HostPersonality, HostPersonality, "required">()("host-admin:set-personality"),
    // How many memories each agent of the server can keep, and the values its host permits.
    getAgentMemoryLimit: scopedQuery<HostAgentMemoryLimit, "required">()("host-admin:get-agent-memory-limit"),
    setAgentMemoryLimit: scopedRequest<number, HostAgentMemoryLimit, "required">()("host-admin:set-agent-memory-limit"),
    // How many completed turns of one conversation pass between two background memory reviews of the
    // server's agents (`0` is off), and the values its host permits.
    getMemoryReview: scopedQuery<HostMemoryReview, "required">()("host-admin:get-memory-review"),
    setMemoryReview: scopedRequest<number, HostMemoryReview, "required">()("host-admin:set-memory-review"),
    // What the background memory reviews of the server's agents do when a chat teaches a skill, and
    // the values its host permits.
    getSkillLearning: scopedQuery<HostSkillLearning, "required">()("host-admin:get-skill-learning"),
    setSkillLearning: scopedRequest<string, HostSkillLearning, "required">()("host-admin:set-skill-learning"),
    // Whether the server learns how sites work from what people do in agent tabs they hold
    // (`browsing-memory-v1`).
    getBrowsingMemory: scopedQuery<HostBrowsingMemory, "required">()("host-admin:get-browsing-memory"),
    setBrowsingMemory: scopedRequest<boolean, HostBrowsingMemory, "required">()("host-admin:set-browsing-memory"),
    // The machine alert levels and the member who gets the alert (`machine-resources-v1`).
    getMachineAlerts: scopedQuery<MachineAlertSettings, "required">()("host-admin:get-machine-alerts"),
    setMachineAlerts: scopedRequest<MachineAlertSettings, MachineAlertSettings, "required">()(
      "host-admin:set-machine-alerts",
    ),
    getPromptCacheTtl: scopedQuery<PromptCacheTtlSetting, "required">()("host-admin:get-prompt-cache-ttl"),
    setPromptCacheTtl: scopedRequest<PromptCacheTtl, PromptCacheTtlSetting, "required">()(
      "host-admin:set-prompt-cache-ttl",
    ),
    // Whether the Claude agents of the server load the Claude Code setup of the host's user
    // (`claude-user-setup-v1`). An owner or admin sets it.
    getClaudeUserSetup: scopedQuery<ClaudeUserSetupSetting, "required">()("host-admin:get-claude-user-setup"),
    setClaudeUserSetup: scopedRequest<boolean, ClaudeUserSetupSetting, "required">()(
      "host-admin:set-claude-user-setup",
    ),
    // The size at which Claude Code compacts the chats of the server's agents
    // (`claude-compact-window-v1`). `null` is Claude Code's own size. An owner or admin sets it.
    getClaudeCompactWindow: scopedQuery<ClaudeCompactWindowSetting, "required">()(
      "host-admin:get-claude-compact-window",
    ),
    setClaudeCompactWindow: scopedRequest<number | null, ClaudeCompactWindowSetting, "required">()(
      "host-admin:set-claude-compact-window",
    ),
    // The models that the model picker of the server shows for one provider. An owner or admin sets them.
    getModelVisibility: scopedRequest<AgentProviderRef, ProviderModelVisibility, "required">()(
      "host-admin:get-model-visibility",
    ),
    setModelVisibility: scopedRequest<ProviderModelVisibilityChange, ProviderModelVisibility, "required">()(
      "host-admin:set-model-visibility",
    ),
    // The roles of the server and the level each gives for each agent. A member reads only `mine`.
    getAgentAccess: scopedQuery<AgentAccessSnapshot, "required">()("host-admin:get-agent-access"),
    setAgentAccess: scopedRequest<AgentAccessChange, AgentAccessSnapshot, "required">()("host-admin:set-agent-access"),
    // The changes to members, roles and agent access of the server, newest first (`server-audit-v1`).
    getAuditLog: scopedQuery<ServerAuditLog, "required">()("host-admin:get-audit-log"),
  },
  // The built-in GitHub connection of this computer. The token stays in main; every answer is the
  // status only. The `host*` endpoints reach the connection of a joined server (`connectors-v1`): the
  // host runs the device flow, and main opens its GitHub pages in this computer's browser.
  githubConnector: {
    status: request<undefined, GitHubConnectorStatus>()("github-connector:status"),
    connect: request<undefined, GitHubConnectorStatus>()("github-connector:connect"),
    cancel: request<undefined, GitHubConnectorStatus>()("github-connector:cancel"),
    disconnect: request<undefined, GitHubConnectorStatus>()("github-connector:disconnect"),
    repositories: request<undefined, GitHubConnectorRepositories>()("github-connector:repositories"),
    openVerification: request<undefined, void>()("github-connector:open-verification"),
    openInstall: request<undefined, void>()("github-connector:open-install"),
    changed: event<GitHubConnectorStatus>()("github-connector:changed"),
    hostStatus: scopedQuery<GitHubConnectorStatus, "required">()("github-connector:host-status"),
    hostConnect: scopedQuery<GitHubConnectorStatus, "required">()("github-connector:host-connect"),
    hostCancel: scopedQuery<GitHubConnectorStatus, "required">()("github-connector:host-cancel"),
    hostDisconnect: scopedQuery<GitHubConnectorStatus, "required">()("github-connector:host-disconnect"),
    hostRepositories: scopedQuery<GitHubConnectorRepositories, "required">()("github-connector:host-repositories"),
    hostOpenVerification: scopedQuery<void, "required">()("github-connector:host-open-verification"),
    hostOpenInstall: scopedQuery<void, "required">()("github-connector:host-open-install"),
  },
  // The Vault of this computer. Lists carry no password, card number or security code: `reveal`
  // returns one when the user asks, and `copy` writes one to the clipboard in main. The `host*`
  // endpoints do the same for one server: a joined server answers through `vault-v1`, to an owner
  // or admin. It has no CSV import, as the file is on this computer. `codes` returns the current
  // two-step code of each login that has a key; the key never comes to the renderer.
  vault: {
    list: request<undefined, VaultState>()("vault:list"),
    save: request<VaultSaveInput, VaultState>()("vault:save"),
    delete: request<string, VaultState>()("vault:delete"),
    reveal: request<VaultSecretRequest, string>()("vault:reveal"),
    copy: request<VaultSecretRequest, void>()("vault:copy"),
    importCsv: request<undefined, VaultImportResult>()("vault:import-csv"),
    reset: request<undefined, VaultState>()("vault:reset"),
    codes: request<undefined, VaultTwoStepCodes>()("vault:codes"),
    changed: event<VaultState>()("vault:changed"),
    hostList: scopedQuery<VaultState, "required">()("vault:host-list"),
    hostSave: scopedRequest<VaultSaveInput, VaultState, "required">()("vault:host-save"),
    hostDelete: scopedRequest<string, VaultState, "required">()("vault:host-delete"),
    hostReveal: scopedRequest<VaultSecretRequest, string, "required">()("vault:host-reveal"),
    hostCopy: scopedRequest<VaultSecretRequest, void, "required">()("vault:host-copy"),
    hostReset: scopedQuery<VaultState, "required">()("vault:host-reset"),
    hostCodes: scopedQuery<VaultTwoStepCodes, "required">()("vault:host-codes"),
    /** Opens the file dialog on this computer; a joined server adds the logins through `vault-import-v1`. */
    hostImportCsv: scopedQuery<VaultImportResult, "required">()("vault:host-import-csv"),
  },
  // Servers that the desktop app starts on this computer, each with its own data. Each one is in the
  // server list as a joined server with `thisComputer`. `create` takes the name; the others take the
  // server id. A server, in server mode or hosted, has none and refuses these.
  localServers: {
    create: request<string, ServerSummary>()("local-servers:create"),
    restart: request<string, void>()("local-servers:restart"),
    delete: request<string, void>()("local-servers:delete"),
  },
  marketplaceAgents: {
    list: request<MarketplaceAgentQuery | undefined, MarketplaceAgentPage>()("marketplace-agents:list"),
    get: request<string, MarketplaceAgentDetail>()("marketplace-agents:get"),
    // The agent a shared link names: the approved version, else the one that waits for its first
    // review, with `pending`. Only a link opens it; the catalog reads `get`.
    getListing: request<string, MarketplaceAgentDetail>()("marketplace-agents:get-listing"),
    listMine: request<undefined, AgentSubmission[]>()("marketplace-agents:list-mine"),
    preview: request<string, AgentPublicationPreview>()("marketplace-agents:preview"),
    submit: request<SubmitMarketplaceAgentInput, AgentSubmission>()("marketplace-agents:submit"),
    install: request<InstallMarketplaceAgentInput, InstallMarketplaceAgentResult>()("marketplace-agents:install"),
  },
  // Link-only agent templates. `takePendingLink` and `openLink` carry an id from an
  // `crewbot://agents/<id>` link; there is no endpoint that installs from a link without the dialog.
  agentTemplates: {
    preview: request<string, AgentTemplatePreview>()("agent-templates:preview"),
    publish: request<PublishAgentTemplateInput, AgentTemplatePublication>()("agent-templates:publish"),
    unpublish: request<string, void>()("agent-templates:unpublish"),
    get: request<string, AgentTemplateDetail>()("agent-templates:get"),
    install: request<InstallAgentTemplateInput, InstallAgentTemplateResult>()("agent-templates:install"),
    takePendingLink: request<undefined, string | null>()("agent-templates:take-pending-link"),
    openLink: event<string>()("agent-templates:open-link"),
  },
  auth: {
    getState: request<undefined, CentralAuthState>()("auth:get-state"),
    retry: request<undefined, CentralAuthState>()("auth:retry"),
    requestEmailCode: request<string, CentralAuthState>()("auth:request-email-code"),
    verifyEmailCode: request<VerifyEmailCodeInput, CentralAuthState>()("auth:verify-email-code"),
    requestBetaEmailCode: request<BetaEmailCodeInput, CentralAuthState>()("auth:request-beta-email-code"),
    requestPasswordCode: request<undefined, PasswordCodeChallenge>()("auth:request-password-code"),
    signInWithPassword: request<PasswordSignInInput, CentralAuthState>()("auth:sign-in-with-password"),
    setPassword: request<SetPasswordInput, void>()("auth:set-password"),
    resetPassword: request<ResetPasswordInput, CentralAuthState>()("auth:reset-password"),
    updateName: request<string, CentralAuthState>()("auth:update-name"),
    updateAvatar: request<AvatarImageInput | null, CentralAuthState>()("auth:update-avatar"),
    updateChatColor: request<AvatarColor | null, CentralAuthState>()("auth:update-chat-color"),
    logout: request<undefined, CentralAuthState>()("auth:logout"),
    // Company sign-in. `openCompanySignIn` opens the provider page again for the email in the state.
    openCompanySignIn: request<undefined, CentralAuthState>()("auth:open-company-sign-in"),
    // The setup of a server that the user owns, by server id. `testCompanySignIn` waits for the browser.
    getCompanySignIn: request<string, CompanySignInSettings>()("auth:company-sign-in:get"),
    testCompanySignIn: request<TestCompanySignInInput, TestCompanySignInResult>()("auth:company-sign-in:test"),
    cancelCompanySignInTest: request<undefined, void>()("auth:company-sign-in:cancel-test"),
    setCompanySignInEnabled: request<SetCompanySignInEnabledInput, CompanySignInSettings>()(
      "auth:company-sign-in:set-enabled",
    ),
    removeCompanySignIn: request<string, CompanySignInSettings>()("auth:company-sign-in:remove"),
    createCompanySignInScimToken: request<string, CompanySignInScimToken>()("auth:company-sign-in:create-scim-token"),
    revokeCompanySignInScimToken: request<string, CompanySignInSettings>()("auth:company-sign-in:revoke-scim-token"),
    event: event<CentralAuthState>()("auth:event"),
  },
  update: {
    getStatus: request<undefined, UpdateStatus>()("update:get-status"),
    check: request<undefined, UpdateStatus>()("update:check"),
    download: request<undefined, UpdateStatus>()("update:download"),
    install: request<undefined, void>()("update:install"),
    getPreference: request<undefined, UpdatePreference>()("update:get-preference"),
    setPreference: request<UpdatePreferenceChange, UpdatePreference>()("update:set-preference"),
    cancelScheduledRestart: request<undefined, UpdateStatus>()("update:cancel-scheduled-restart"),
    // The user of this computer restarts crew bot, or installs the update, when no work runs.
    restartWhenIdle: request<IdleRestartTarget, UpdateStatus>()("update:restart-when-idle"),
    cancelIdleRestart: request<undefined, UpdateStatus>()("update:cancel-idle-restart"),
    event: event<UpdateStatus>()("update:event"),
    // A preference that an admin of a joined server changed on this computer.
    preference: event<UpdatePreference>()("update:preference-event"),
  },
  notifications: {
    getPreference: request<undefined, NotificationPreference>()("notifications:get-preference"),
    setPreference: request<NotificationPreference, NotificationPreference>()("notifications:set-preference"),
    // Shows one OS notification now, even when the window has focus, so the user can check that the
    // operating system lets crew bot show them.
    test: request<undefined, void>()("notifications:test"),
    // Opens the operating system page where the user allows crew bot notifications. It rejects on a
    // system that has no such page.
    openSettings: request<undefined, void>()("notifications:open-settings"),
    opened: event<NotificationOpenedEvent>()("notifications:opened-event"),
    workflowOpened: event<WorkflowNotificationOpenedEvent>()("notifications:workflow-opened-event"),
  },
  agent: {
    getStatus: scopedQuery<AgentStatus>()("agent:get-status"),
    /**
     * The local runtime snapshot, which the window reads after it subscribes to agent events. Main
     * drops an event while the page loads, so a snapshot event cannot do this. A joined server answers
     * null and sends its snapshot on its event stream.
     */
    getRuntimeSnapshot: scopedQuery<AgentRuntimeSnapshot | null>()("agent:get-runtime-snapshot"),
    getAnalytics: scopedRequest<AgentAnalyticsInput, AgentAnalytics | null, "required">()("agent:get-analytics"),
    getHostAnalytics: scopedRequest<HostAnalyticsInput, HostAnalytics | null, "required">()("host:get-analytics"),
    getUsage: scopedRequest<string | undefined, AccountUsage>()("agent:get-usage"),
    listModels: scopedQuery<ClientAgentModelOption[]>()("agent:list-models"),
    listAgents: scopedQuery<ClientAgentSummary[]>()("agent:list"),
    readAgentSessionSettings: scopedRequest<string, AgentSessionSettings>()("agent:session-settings:read"),
    setAgentSessionSetting: scopedRequest<SetAgentSessionSettingInput, AgentSessionSettings>()(
      "agent:session-settings:set",
    ),
    resetAgentSessionSetting: scopedRequest<ResetAgentSessionSettingInput, AgentSessionSettings>()(
      "agent:session-settings:reset",
    ),
    listInstalledSkills: scopedRequest<string, InstalledSkill[]>()("agent:list-installed-skills"),
    listChannels: scopedQuery<ChannelSummary[]>()("agent:channels:list"),
    readChannel: scopedRequest<ChannelReadInput, ChannelPage>()("agent:channels:read"),
    channelCommand: scopedRequest<ChannelCommand, Channel>()("agent:channels:command"),
    deleteChannel: scopedRequest<string, void>()("agent:channels:delete"),
    // A joined server takes it through `message-delete-v1`.
    deleteChannelMessage: scopedRequest<DeleteChannelMessageInput, void>()("agent:channels:delete-message"),
    // Only this computer keeps a channel image. A joined server has no route for it.
    setChannelImage: scopedRequest<SetChannelImageInput, Channel>()("agent:channels:set-image"),
    /** "New conversation": the members of the channel forget its earlier messages. */
    clearChannelContext: scopedRequest<string, void>()("agent:channels:clear-context"),
    /** "Delete history": the messages of the channel go, and its members forget them. */
    deleteChannelHistory: scopedRequest<string, void>()("agent:channels:delete-history"),
    /** Compacts the channel session of each member now. */
    compactChannelContext: scopedRequest<string, void>()("agent:channels:compact-context"),
    getSidebarLayout: scopedQuery<SidebarLayoutSnapshot>()("agent:get-sidebar-layout"),
    mutateSidebarLayout: scopedRequest<SidebarLayoutAction, SidebarLayoutSnapshot>()("agent:mutate-sidebar-layout"),
    // The user's own pinned chats. A joined server answers through `sidebar-pins-v1`.
    getSidebarPins: scopedQuery<SidebarPinsSnapshot>()("agent:sidebar-pins:get"),
    setSidebarPins: scopedRequest<SetSidebarPinsInput, SidebarPinsSnapshot>()("agent:sidebar-pins:set"),
    seedSidebarPins: scopedRequest<SetSidebarPinsInput, SidebarPinsSnapshot>()("agent:sidebar-pins:seed"),
    // A joined server answers through `agent-hidden-v1`. A server without it has no hidden agents.
    listHiddenAgents: scopedQuery<HiddenAgentsSnapshot>()("agent:hidden:list"),
    setAgentHidden: scopedRequest<SetAgentHiddenInput, HiddenAgentsSnapshot>()("agent:hidden:set"),
    // The user's own level for each agent. A joined server answers through `agent-notification-levels-v1`.
    listAgentNotificationLevels: scopedQuery<AgentNotificationLevelsSnapshot>()("agent:notification-levels:list"),
    setAgentNotificationLevel: scopedRequest<SetAgentNotificationLevelInput, AgentNotificationLevelsSnapshot>()(
      "agent:notification-levels:set",
    ),
    generateProfile: scopedRequest<GenerateAgentProfileInput, AgentProfileDraft>()("agent:generate-profile"),
    saveProfile: scopedRequest<SaveAgentProfileInput, SaveAgentProfileResult>()("agent:save-profile"),
    // Only the computer that runs the agent answers. A joined server has no route for it.
    askSideQuestion: scopedRequest<AskSideQuestionInput, string>()("agent:ask-side-question"),
    // A joined server answers through `skill-learning-v1`; without it, `saved: false`.
    saveSkillSuggestion: scopedRequest<SaveSkillSuggestionInput, SaveSkillSuggestionResult>()(
      "agent:save-skill-suggestion",
    ),
    createAgent: scopedRequest<CreateAgentInput, ClientAgentSummary>()("agent:create"),
    duplicateAgent: scopedRequest<string, DuplicateAgentResult>()("agent:duplicate"),
    updateAgent: scopedRequest<UpdateAgentInput, ClientAgentSummary>()("agent:update"),
    setAvatar: scopedRequest<SetAgentAvatarInput, ClientAgentSummary>()("agent:set-avatar"),
    deleteAgent: scopedRequest<string, void>()("agent:delete"),
    readConversation: scopedRequest<string, ConversationWithReadState>()("agent:read-conversation"),
    readConversationPage: scopedRequest<ReadConversationPageInput, ConversationPage>()("agent:read-conversation-page"),
    searchConversationMessages: scopedRequest<SearchConversationMessagesInput, ConversationSearchPage>()(
      "agent:search-conversation-messages",
    ),
    // A joined server answers through `conversation-file-search-v1`.
    searchConversationFiles: scopedRequest<SearchConversationFilesInput, ConversationFileSearchPage>()(
      "agent:search-conversation-files",
    ),
    listConversationReads: scopedQuery<Record<string, ConversationReadState>>()("agent:list-conversation-reads"),
    markConversationRead: scopedRequest<MarkConversationReadInput, ConversationReadState>()(
      "agent:mark-conversation-read",
    ),
    // Local only: the Team API unread route marks the whole chat, not from one message.
    markConversationUnread: scopedRequest<MarkConversationUnreadInput, ConversationReadState>()(
      "agent:mark-conversation-unread",
    ),
    sendMessage: scopedRequest<SendMessageInput, QueuedMessageReceipt>()("agent:send-message"),
    setMessageReaction: scopedRequest<SetMessageReactionInput, void>()("agent:set-message-reaction"),
    // A joined server takes it through `message-delete-v1`.
    deleteConversationMessage: scopedRequest<DeleteConversationMessageInput, void>()(
      "agent:delete-conversation-message",
    ),
    listQueue: scopedRequest<string, QueueSnapshot>()("agent:list-queue"),
    listWaits: scopedRequest<string, AgentWaitsSnapshot>()("agent:list-waits"),
    cancelWait: scopedRequest<CancelAgentWaitInput, void>()("agent:cancel-wait"),
    // The pins of all chats of an agent. A joined server takes both through `message-pins-v1`.
    listPinnedMessages: scopedRequest<string, PinnedMessagesSnapshot>()("agent:list-pinned-messages"),
    setMessagePinned: scopedRequest<SetMessagePinnedInput, PinnedMessagesSnapshot>()("agent:set-message-pinned"),
    acknowledgeFailedTurn: scopedRequest<AcknowledgeFailedTurnInput, void>()("agent:acknowledge-failed-turn"),
    cancelQueuedMessage: scopedRequest<CancelQueuedMessageInput, void>()("agent:cancel-queued-message"),
    steerQueuedMessage: scopedRequest<SteerQueuedMessageInput, void>()("agent:steer-queued-message"),
    editQueuedMessage: scopedRequest<EditQueuedMessageInput, QueueSnapshot>()("agent:edit-queued-message"),
    updateQueuedMessage: scopedRequest<UpdateQueuedMessageInput, void>()("agent:update-queued-message"),
    reorderQueue: scopedRequest<ReorderQueueInput, void>()("agent:reorder-queue"),
    interrupt: scopedRequest<InterruptTurnInput, void>()("agent:interrupt"),
    clearContext: scopedRequest<string, void>()("agent:clear-context"),
    /** "Delete history": the messages of the agent's own chat go, and the agent forgets them. */
    deleteHistory: scopedRequest<string, void>()("agent:delete-history"),
    compactContext: scopedRequest<string, void>()("agent:compact-context"),
    respondToPrompt: scopedRequest<RespondToPromptInput, void>()("agent:respond-to-prompt"),
    respondToApproval: scopedRequest<RespondToApprovalInput, void>()("agent:respond-to-approval"),
    respondToBrowserSecret: scopedRequest<LocalBrowserSecretResponse, void>()("agent:respond-to-browser-secret"),
    respondToBrowserTakeover: scopedRequest<RespondToBrowserTakeoverInput, void>()("agent:respond-to-browser-takeover"),
    scopedEvent: event<ScopedAgentEvent>()("agent:event"),
  },
  agentMemories: {
    getMemorySelection: scopedRequest<string, AgentMemorySelectionState | null>()("agent:get-memory-selection"),
    setMemoryInclusion: scopedRequest<SetAgentMemoryInclusionInput, AgentMemorySelectionState>()(
      "agent:set-memory-inclusion",
    ),
    listMemories: scopedRequest<string, AgentMemory[]>()("agent:list-memories"),
    createMemory: scopedRequest<CreateAgentMemoryInput, AgentMemory>()("agent:create-memory"),
    updateMemory: scopedRequest<UpdateAgentMemoryInput, AgentMemory>()("agent:update-memory"),
    deleteMemory: scopedRequest<DeleteAgentMemoryInput, void>()("agent:delete-memory"),
    clearMemories: scopedRequest<string, void>()("agent:clear-memories"),
  },
  sharedTables: {
    // Shared tables are not scoped to an agent: there is no `agentId` on either call. The list is
    // every table in the one shared database, and the user's delete is not owner-gated.
    listTables: scopedQuery<SharedTable[]>()("shared:list-tables"),
    deleteTable: scopedRequest<DeleteSharedTableInput, void>()("shared:delete-table"),
  },
  agentRoutines: {
    listRoutines: scopedRequest<string, Routine[]>()("agent:list-routines"),
    createRoutine: scopedRequest<CreateRoutineInput, Routine>()("agent:create-routine"),
    updateRoutine: scopedRequest<UpdateRoutineInput, Routine>()("agent:update-routine"),
    deleteRoutine: scopedRequest<DeleteRoutineInput, void>()("agent:delete-routine"),
    testRoutine: scopedRequest<TestRoutineInput, RoutineRun>()("agent:test-routine"),
    listRoutineRuns: scopedRequest<ListRoutineRunsInput, RoutineRun[]>()("agent:list-routine-runs"),
    /** The shell command a local script uses to run the routine. It names the token file, not the token. */
    automationRunCommand: scopedRequest<TestRoutineInput, string>()("agent:automation-run-command"),
    // Every routine of the host, of agents and channels, with its runs in a range.
    routineCalendar: scopedRequest<RoutineCalendarInput, RoutineCalendar>()("agent:routine-calendar"),
  },
  channelMemories: {
    listChannelMemories: scopedRequest<string, ChannelMemory[]>()("agent:channel-memories:list"),
    createChannelMemory: scopedRequest<CreateChannelMemoryInput, ChannelMemory>()("agent:channel-memories:create"),
    updateChannelMemory: scopedRequest<UpdateChannelMemoryInput, ChannelMemory>()("agent:channel-memories:update"),
    deleteChannelMemory: scopedRequest<DeleteChannelMemoryInput, void>()("agent:channel-memories:delete"),
    clearChannelMemories: scopedRequest<string, void>()("agent:channel-memories:clear"),
  },
  channelRoutines: {
    listChannelRoutines: scopedRequest<string, ChannelRoutine[]>()("agent:channel-routines:list"),
    createChannelRoutine: scopedRequest<CreateChannelRoutineInput, ChannelRoutine>()("agent:channel-routines:create"),
    updateChannelRoutine: scopedRequest<UpdateChannelRoutineInput, ChannelRoutine>()("agent:channel-routines:update"),
    deleteChannelRoutine: scopedRequest<DeleteChannelRoutineInput, void>()("agent:channel-routines:delete"),
    testChannelRoutine: scopedRequest<TestChannelRoutineInput, ChannelRoutineRun>()("agent:channel-routines:test"),
    listChannelRoutineRuns: scopedRequest<ListChannelRoutineRunsInput, ChannelRoutineRun[]>()(
      "agent:channel-routines:runs",
    ),
  },
  /**
   * Routine flows: an agent routine's answer handed on from agent to agent, and the canvas that shows
   * it. A joined server answers through `routine-flows-v1` when it supports it. The agent event
   * `routine-flows-changed` says which canvas changed.
   */
  routineFlows: {
    canvas: scopedRequest<string, RoutineFlowCanvas>()("routine-flows:canvas"),
    savePosition: scopedRequest<SaveRoutineFlowPositionInput, void>()("routine-flows:save-position"),
    removePosition: scopedRequest<RemoveRoutineFlowPositionInput, void>()("routine-flows:remove-position"),
    connect: scopedRequest<ConnectRoutineFlowInput, RoutineFlowLink>()("routine-flows:connect"),
    disconnect: scopedRequest<DisconnectRoutineFlowInput, void>()("routine-flows:disconnect"),
    updateLink: scopedRequest<UpdateRoutineFlowLinkInput, RoutineFlowLink>()("routine-flows:update-link"),
  },
  /**
   * Workflows: graphs of steps drawn on a canvas, their versions and their runs. The agent event
   * `workflows-changed` says which workflow changed. A joined server answers through `workflows-v1`
   * when it supports it.
   */
  workflows: {
    list: scopedQuery<WorkflowSummary[]>()("workflows:list"),
    get: scopedRequest<string, WorkflowDetail>()("workflows:get"),
    create: scopedRequest<CreateWorkflowInput, WorkflowDetail>()("workflows:create"),
    rename: scopedRequest<RenameWorkflowInput, WorkflowSummary>()("workflows:rename"),
    delete: scopedRequest<string, void>()("workflows:delete"),
    saveGraph: scopedRequest<SaveWorkflowGraphInput, WorkflowSaveResult>()("workflows:save-graph"),
    versions: scopedRequest<string, WorkflowVersion[]>()("workflows:versions"),
    versionGraph: scopedRequest<WorkflowVersionInput, WorkflowGraph>()("workflows:version-graph"),
    restoreVersion: scopedRequest<WorkflowVersionInput, WorkflowDetail>()("workflows:restore-version"),
    startRun: scopedRequest<StartWorkflowRunInput, WorkflowRunDetail>()("workflows:start-run"),
    runStep: scopedRequest<RunWorkflowStepInput, WorkflowStep>()("workflows:run-step"),
    stopStep: scopedRequest<string, void>()("workflows:stop-step"),
    stopRun: scopedRequest<string, void>()("workflows:stop-run"),
    retryStep: scopedRequest<RetryWorkflowStepInput, WorkflowStep>()("workflows:retry-step"),
    decide: scopedRequest<DecideWorkflowStepInput, void>()("workflows:decide"),
    runs: scopedRequest<WorkflowRunsInput, WorkflowRunPage>()("workflows:runs"),
    run: scopedRequest<string, WorkflowRunDetail>()("workflows:run"),
    /** Makes a new signing secret for a webhook trigger; the first one also makes its address. */
    rotateWebhookSecret: scopedRequest<WorkflowTriggerInput, WorkflowWebhookSecret>()(
      "workflows:rotate-webhook-secret",
    ),
    /** The repositories of the host's GitHub connection. A joined server gives them only to an owner or admin. */
    githubCatalog: scopedQuery<WorkflowGitHubCatalog>()("workflows:github-catalog"),
    /** The labels and people of one repository. A joined server gives them only to an owner or admin. */
    githubOptions: scopedRequest<WorkflowGitHubRepositoryInput, WorkflowGitHubRepositoryOptions>()(
      "workflows:github-options",
    ),
    githubHistory: scopedRequest<string, WorkflowGitHubHistory>()("workflows:github-history"),
    /** Runs a GitHub trigger with the newest item that matches it, as GitHub has it now. */
    githubRunLastEvent: scopedRequest<WorkflowGitHubLastEventInput, WorkflowRunDetail>()(
      "workflows:github-run-last-event",
    ),
    /**
     * Keeps an attachment draft (a PNG, JPEG or WebP picture) as a picture of the host for an asset
     * step, and answers its file id. The draft goes away. A joined server answers through
     * `workflows-media-v1`.
     */
    keepPicture: scopedRequest<string, string>()("workflows:keep-picture"),
    /**
     * Whether the host can use Sunra for an image step now. A joined server answers through
     * `workflows-sunra-v1`; an older one has no Sunra.
     */
    mediaProviders: scopedQuery<WorkflowMediaProviders>()("workflows:media-providers"),
    /**
     * The credits that the host's Sunra sign-in can spend now. A joined server answers through
     * `workflows-sunra-v1`; an older one has none.
     */
    mediaCredits: scopedQuery<WorkflowMediaCredits>()("workflows:media-credits"),
  },
  /**
   * Routine results: an agent routine's answer sent on to a messaging place. Only this computer's host
   * keeps a destination, so the group has no remote route. The agent event `routines-changed` says
   * when a destination or a delivery changed.
   */
  // A joined server's owner or admin reads the connections and the destination through
  // `routine-results-v1`. That contract keeps the deliveries and a second send on the host's own
  // computer, so `deliveries` and `resend` reach this computer only.
  routineResults: {
    options: scopedQuery<RoutineResultConnectionOption[], "required">()("routine-results:options"),
    destination: scopedRequest<RoutineResultRoutineInput, RoutineResultDestination | null, "required">()(
      "routine-results:destination",
    ),
    setDestination: scopedRequest<SetRoutineResultDestinationInput, RoutineResultDestination | null, "required">()(
      "routine-results:set-destination",
    ),
    deliveries: request<RoutineResultRoutineInput, RoutineResultDelivery[]>()("routine-results:deliveries"),
    resend: request<ResendRoutineResultInput, void>()("routine-results:resend"),
  },
  agentAttachments: {
    /** Imports bytes only. Disk paths remain private to the preload's attachmentImports group. */
    importAttachmentData: scopedRequest<AttachmentDataInput[], DraftAttachment[]>()("agent:import-attachment-data"),
    chooseAttachments: scopedRequest<ChooseAttachmentsInput, DraftAttachment[]>()("agent:choose-attachments"),
    discardDraftAttachment: scopedRequest<string, void>()("agent:discard-draft-attachment"),
    downloadAttachments: scopedRequest<DownloadAttachmentsInput, void>()("agent:download-attachments"),
    openAttachment: scopedRequest<OpenAttachmentInput, void>()("agent:open-attachment"),
    /** Stops the download of an attachment. Its open or save then answers without a file. */
    stopAttachmentDownload: scopedRequest<string, void>()("agent:stop-attachment-download"),
    attachmentDownload: event<AttachmentDownloadProgress>()("agent:attachment-download"),
    openSharedFile: scopedRequest<OpenSharedFileInput, void>()("agent:open-shared-file"),
    openWorkspaceFile: scopedRequest<OpenWorkspaceFileInput, void>()("agent:open-workspace-file"),
    previewSharedFile: scopedRequest<PreviewSharedFileInput, FilePreview>()("agent:preview-shared-file"),
    previewWorkspaceFile: scopedRequest<PreviewWorkspaceFileInput, FilePreview>()("agent:preview-workspace-file"),
    /** Releases only this client's temporary HTML bytes, never a file on a host. */
    releaseFilePreview: request<string, void>()("agent:release-file-preview"),
    listWorkspaceDirectory: scopedRequest<OpenWorkspaceFileInput, WorkspaceDirectory>()(
      "agent:list-workspace-directory",
    ),
  },
  // The folders an agent can change besides its workspace. On a joined server the host serves them
  // through `agent-folders-v1`, for an owner or admin. The native picker shows only this computer, so
  // for a joined server the renderer lists host folders with `browseAgentFolders` and then adds one.
  agentFolders: {
    listAgentFolders: scopedRequest<string, AgentFolderList>()("agent:folders:list"),
    // Opens the folder picker in main. Only for an agent on this computer.
    chooseAgentFolder: request<ChooseAgentFolderInput, AgentFolderChange>()("agent:folders:choose"),
    // A dropped or browsed folder, or the Undo of a removal. The host checks each path as it checks a
    // picked one. `replace` puts the folder in the place of a folder that is gone.
    addAgentFolder: scopedRequest<AddAgentFolderInput, AgentFolderChange>()("agent:folders:add"),
    removeAgentFolder: scopedRequest<AgentFolderInput, AgentFolderChange>()("agent:folders:remove"),
    // Folders in those that the agent must not change. The picker opens in main; add is the Undo.
    chooseAgentExclusion: request<string, AgentExclusionChange>()("agent:folders:exclusions:choose"),
    addAgentExclusion: scopedRequest<AgentFolderInput, AgentExclusionChange>()("agent:folders:exclusions:add"),
    removeAgentExclusion: scopedRequest<AgentFolderInput, AgentExclusionChange>()("agent:folders:exclusions:remove"),
    browseAgentFolders: scopedRequest<BrowseAgentFoldersInput, AgentFolderBrowse>()("agent:folders:browse"),
  },
  // The instruction file at the root of an agent's workspace. On a joined server the host reads and
  // saves it through `agent-instructions-v1`, for an owner or admin.
  agentInstructions: {
    readAgentInstructions: scopedRequest<string, AgentInstructionsFile>()("agent:instructions:read"),
    saveAgentInstructions: scopedRequest<SaveAgentInstructionsInput, AgentInstructionsFile>()(
      "agent:instructions:save",
    ),
    // Main finds the file from the agent id: the page never names a path to show. Only this computer
    // shows a file, so a joined server has no reveal.
    revealAgentInstructions: request<string, void>()("agent:instructions:reveal"),
  },
  // Not part of `agentAttachments`: the preload sends the paths of dropped and pasted files, and the
  // renderer must never name a path to import. So this group is never bridged to the renderer.
  attachmentImports: {
    importAttachments: scopedRequest<ImportAttachmentsInput, DraftAttachment[]>()("agent:import-attachments"),
    importProgress: event<AttachmentImportProgress>()("agent:attachment-import-progress"),
  },
  browser: {
    open: request<BrowserOpenInput, BrowserTab>()("browser:open"),
    activate: request<string, void>()("browser:activate"),
    navigate: request<BrowserNavigateInput, void>()("browser:navigate"),
    reload: request<string, void>()("browser:reload"),
    stop: request<string, void>()("browser:stop"),
    close: request<string, void>()("browser:close"),
    takeControl: request<string, void>()("browser:take-control"),
    releaseControl: request<string, void>()("browser:release-control"),
    // A person shows a task in an agent's tab (`browser-teach-v1`). Start takes the tab; stop gives
    // it back and, with `save`, answers the recorded steps.
    startTeach: request<string, void>()("browser:teach-start"),
    stopTeach: request<BrowserTeachStopInput, BrowserTeachStep[]>()("browser:teach-stop"),
    listTabs: request<undefined, BrowserTab[]>()("browser:list-tabs"),
    getDisplayState: request<undefined, BrowserDisplayState>()("browser:get-display-state"),
    getControlState: request<undefined, BrowserControlState>()("browser:get-control-state"),
    capturePreview: request<string, BrowserPreview>()("browser:capture-preview"),
    setVisible: request<BrowserVisibilityInput, void>()("browser:set-visible"),
    startLiveView: request<string, void>()("browser:start-live-view"),
    stopLiveView: request<undefined, void>()("browser:stop-live-view"),
    liveViewEvent: event<BrowserLiveViewEvent>()("browser:live-view-event"),
    displayState: event<BrowserDisplayState>()("browser:display-state-event"),
    openPictureInPicture: request<BrowserBounds | undefined, BrowserBounds>()("browser:picture-in-picture-open"),
    closePictureInPicture: request<undefined, void>()("browser:picture-in-picture-close"),
    dockPictureInPicture: request<undefined, void>()("browser:picture-in-picture-dock"),
    hidePictureInPicture: request<undefined, void>()("browser:picture-in-picture-hide"),
    pictureInPictureEvent: event<BrowserPictureInPictureEvent>()("browser:picture-in-picture-event"),
    // Resolves when the local sign-in window closes, or when the site in it looks signed in.
    openLocalSignIn: request<BrowserLocalSignInInput, BrowserLocalSignInEnd>()("browser:local-sign-in-open"),
    finishLocalSignIn: request<BrowserLocalSignInFinish, BrowserLocalSignInResult | null>()(
      "browser:local-sign-in-finish",
    ),
  },
  // Not part of `browser`, so that group can be bridged: this is the one untyped endpoint. The renderer
  // sends `BrowserLiveViewInput` and main reads the wire `BrowserViewInput`, which differ on purpose
  // (see `ipc-browser.ts`); main's wire decoder fills the rest.
  browserInput: {
    sendLiveViewInput: untypedRequest("browser:send-live-view-input"),
  },
  servers: {
    list: request<undefined, ServerSummary[]>()("servers:list"),
    select: request<string, ServerSummary[]>()("servers:select"),
    reorder: request<ReorderServersInput, ServerSummary[]>()("servers:reorder"),
    setMuted: request<SetServerMutedInput, ServerSummary[]>()("servers:set-muted"),
    setNotificationLevel: request<SetServerNotificationLevelInput, ServerSummary[]>()("servers:set-notification-level"),
    join: request<JoinServerInput, ServerSummary>()("servers:join"),
    previewInvite: request<JoinServerInput, InvitePreview>()("servers:preview-invite"),
    takePendingInvite: request<undefined, string | null>()("servers:take-pending-invite"),
    login: request<LoginServerInput, ServerSummary>()("servers:login"),
    retryConnection: request<string, ServerSummary>()("servers:retry-connection"),
    remove: request<string, void>()("servers:remove"),
    getPresence: request<undefined, TeamPresenceSnapshot>()("servers:get-presence"),
    getPresenceFor: request<string, TeamPresenceSnapshot>()("servers:get-presence-for"),
    refreshIdentity: request<string, ServerSummary>()("servers:refresh-identity"),
    listMembers: request<string, TeamMemberSummary[]>()("servers:list-members"),
    updateMember: scopedRequest<UpdateTeamMemberInput, TeamMemberSummary, "required">()("servers:update-member"),
    removeMember: scopedRequest<string, void, "required">()("servers:remove-member"),
    listInvites: request<string, TeamInviteSummary[]>()("servers:list-invites"),
    revokeInvite: scopedRequest<string, void, "required">()("servers:revoke-invite"),
    createInvite: scopedRequest<CreateTeamInviteInput, InviteSummary, "required">()("servers:create-invite"),
    setTyping: request<SetTeamTypingInput, void>()("servers:set-typing"),
    scopedPresence: event<ScopedTeamPresenceSnapshot>()("servers:presence"),
    listDirectThreads: request<undefined, DirectThreadSummary[]>()("servers:list-direct-threads"),
    readDirectConversation: request<string, DirectConversationSnapshot>()("servers:read-direct-conversation"),
    readDirectConversationPage: request<ReadDirectConversationPageInput, DirectConversationPage>()(
      "servers:read-direct-conversation-page",
    ),
    sendDirectMessage: request<SendDirectMessageInput, DirectMessage>()("servers:send-direct-message"),
    markDirectRead: request<MarkDirectReadInput, DirectConversationReadState>()("servers:mark-direct-read"),
    setDirectTyping: request<DirectTypingInput, void>()("servers:set-direct-typing"),
    scopedDirectMessage: event<ScopedDirectMessageEvent>()("servers:direct-message"),
    scopedDirectTyping: event<ScopedDirectTypingEvent>()("servers:direct-typing"),
    event: event<ServerSummary[]>()("servers:event"),
    invite: event<string>()("servers:invite"),
  },
  // Access and auto-approve of one agent, read and written on the computer that runs it. A joined
  // server answers only an owner or admin, and only when it advertises `agent-admin-v1`.
  agentAdmin: {
    getAgentHostSettings: scopedRequest<string, AgentHostSettings>()("agent:admin:get-host-settings"),
    updateAgentHostSettings: scopedRequest<UpdateAgentHostSettingsInput, AgentHostSettings>()(
      "agent:admin:update-host-settings",
    ),
    // Backup models: `agent-backup-models-v1` on a joined server.
    getAgentBackupModels: scopedRequest<string, AgentBackupModelSettings>()("agent:admin:get-backup-models"),
    updateAgentBackupModels: scopedRequest<UpdateAgentBackupModelsInput, AgentBackupModelSettings>()(
      "agent:admin:update-backup-models",
    ),
    // Whether the agent starts a new chat itself: `agent-new-chat-v1` on a joined server.
    getAgentNewChat: scopedRequest<string, AgentNewChatSettings>()("agent:admin:get-new-chat"),
    updateAgentNewChat: scopedRequest<UpdateAgentNewChatInput, AgentNewChatSettings>()("agent:admin:update-new-chat"),
    // Publishing an agent as a link-only template. On a joined server the host publishes with its own
    // account (`agent-publish-v1`), for an owner or admin.
    previewAgentTemplate: scopedRequest<string, AgentTemplatePreview>()("agent:admin:preview-template"),
    publishAgentTemplate: scopedRequest<PublishAgentTemplateInput, AgentTemplatePublication>()(
      "agent:admin:publish-template",
    ),
    unpublishAgentTemplate: scopedRequest<string, void>()("agent:admin:unpublish-template"),
    // Plan card before long tasks: `agent-plan-card-v1` on a joined server.
    getAgentPlanCard: scopedRequest<string, AgentPlanCardSettings>()("agent:admin:get-plan-card"),
    updateAgentPlanCard: scopedRequest<UpdateAgentPlanCardInput, AgentPlanCardSettings>()(
      "agent:admin:update-plan-card",
    ),
    // Fast mode: `agent-fast-mode-v1` on a joined server. A member can change it, as the model and
    // effort. The remote model list carries the fast tiers of the host.
    getAgentFastMode: scopedRequest<string, AgentFastModeSettings>()("agent:admin:get-fast-mode"),
    updateAgentFastMode: scopedRequest<UpdateAgentFastModeInput, AgentFastModeSettings>()(
      "agent:admin:update-fast-mode",
    ),
    // Browser profiles of the computer that runs the agents, and the profile of one agent.
    listBrowserProfiles: scopedQuery<BrowserProfileList>()("agent:admin:list-browser-profiles"),
    createBrowserProfile: scopedRequest<string, BrowserProfileSummary>()("agent:admin:create-browser-profile"),
    updateBrowserProfile: scopedRequest<UpdateBrowserProfileInput, BrowserProfileSummary>()(
      "agent:admin:edit-browser-profile",
    ),
    clearBrowserData: scopedRequest<ClearBrowserDataInput, void>()("agent:admin:clear-browser-data"),
    deleteBrowserProfile: scopedRequest<string, void>()("agent:admin:delete-browser-profile"),
    getAgentBrowserProfile: scopedRequest<string, AgentBrowserProfile>()("agent:admin:get-browser-profile"),
    updateAgentBrowserProfile: scopedRequest<UpdateAgentBrowserProfileInput, AgentBrowserProfile>()(
      "agent:admin:update-browser-profile",
    ),
    // Server Settings › Agents: the agent defaults of this computer. `agent-defaults-v1` on a joined server.
    getAgentDefaultsOverview: scopedQuery<AgentDefaultsOverview, "required">()("agent:admin:get-agent-defaults"),
    updateAgentDefaultsOverview: scopedRequest<UpdateAgentDefaultsInput, AgentDefaultsOverview, "required">()(
      "agent:admin:update-agent-defaults",
    ),
    setAgentDefaultChoice: scopedRequest<SetAgentDefaultChoiceInput, AgentDefaultsOverview, "required">()(
      "agent:admin:set-agent-default-choice",
    ),
    // Saved proxies of the named browser profiles: `browser-proxies-v1` on a joined server.
    listBrowserProxies: scopedQuery<BrowserProxyList | null>()("agent:admin:list-browser-proxies"),
    saveBrowserProxy: scopedRequest<SaveBrowserProxyInput, BrowserProxySummary>()("agent:admin:save-browser-proxy"),
    deleteBrowserProxy: scopedRequest<DeleteBrowserProxyInput, void>()("agent:admin:delete-browser-proxy"),
    setBrowserProfileProxy: scopedRequest<SetBrowserProfileProxyInput, void>()("agent:admin:set-browser-profile-proxy"),
    // Whether this app shares its connection with a joined server (`browser-egress-v1`). Null for
    // this computer's own server and for a host without the capability. Turning it on also adds this
    // member's computer to the proxies of the host.
    getBrowserComputerSharing: scopedQuery<BrowserComputerSharing | null>()("agent:admin:get-browser-computer-sharing"),
    setBrowserComputerSharing: scopedRequest<BrowserComputerSharing, void>()(
      "agent:admin:set-browser-computer-sharing",
    ),
    listBrowserTabProfiles: scopedQuery<BrowserTabProfile[]>()("agent:admin:list-browser-tab-profiles"),
    getAgentAdminSettings: scopedRequest<string, AgentAdminSettings>()("agent:admin:get-settings"),
    updateAgentAdminSettings: scopedRequest<UpdateAgentAdminSettingsInput, AgentAdminSettings>()(
      "agent:admin:update-settings",
    ),
    // The skills of one agent, on the computer that runs it. The `skills` group reads and writes
    // this computer only; these take the server, so a remote admin reaches the host.
    listAgentSkills: scopedRequest<string, InstalledSkill[], "required">()("agent:admin:list-skills"),
    installAgentSkill: scopedRequest<InstallSkillInput, InstalledSkill, "required">()("agent:admin:install-skill"),
    uninstallAgentSkill: scopedRequest<UninstallSkillInput, void, "required">()("agent:admin:uninstall-skill"),
    setAgentSkillEnabled: scopedRequest<SetEnabledSkillInput, InstalledSkill, "required">()(
      "agent:admin:set-skill-enabled",
    ),
    // The skills under a link to a public GitHub repository, read by the computer that installs them.
    readGithubSkills: scopedRequest<string, GithubSkillSource, "required">()("agent:admin:read-github-skills"),
    // A new agent from a marketplace listing or a shared template, added on the computer that runs
    // it. The `marketplaceAgents` and `agentTemplates` installs stay for this computer.
    addMarketplaceAgent: scopedRequest<InstallMarketplaceAgentInput, AddedAgent, "required">()(
      "agent:admin:add-marketplace-agent",
    ),
    addTemplateAgent: scopedRequest<InstallAgentTemplateInput, AddedAgent, "required">()(
      "agent:admin:add-template-agent",
    ),
  },
  // A separate group, not part of `servers`: a group is what one registrar covers in full, and
  // `servers` is bound against `RemoteServerManager` while these are bound against `AgentService`.
  mcpServers: {
    // Every MCP method names its server, because the settings modal can be open for a server the user
    // has not switched to. Each mutation answers with the whole list, so the panel never merges.
    listMcpServers: scopedQuery<McpServerConfig[], "required">()("servers:mcp:list"),
    saveMcpServer: scopedRequest<SaveMcpServerInput, McpServerConfig[], "required">()("servers:mcp:save"),
    removeMcpServer: scopedRequest<RemoveMcpServerInput, McpServerConfig[], "required">()("servers:mcp:remove"),
    setMcpServerEnabled: scopedRequest<SetMcpServerEnabledInput, McpServerConfig[], "required">()(
      "servers:mcp:set-enabled",
    ),
    // A test connects once and reports what it found. Nothing is stored, and no agent uses it.
    testMcpServer: scopedRequest<TestMcpServerInput, McpTestResult, "required">()("servers:mcp:test"),
    // A test never opens a browser; a sign-in does, and answers once the browser came back and the
    // server took the token. On a remote server the page opens in the host's browser, and the panel
    // shows that tab: `mcpSignInPage` names it while the sign-in waits.
    signInMcpServer: scopedRequest<TestMcpServerInput, McpTestResult, "required">()("servers:mcp:sign-in"),
    mcpSignInPage: scopedRequest<CancelMcpSignInInput, string | null, "required">()("servers:mcp:sign-in-page"),
    cancelMcpSignIn: scopedRequest<CancelMcpSignInInput, void, "required">()("servers:mcp:cancel-sign-in"),
    signOutMcpServer: scopedRequest<SignOutMcpServerInput, McpSignInState[], "required">()("servers:mcp:sign-out"),
    listMcpSignIns: scopedQuery<McpSignInState[], "required">()("servers:mcp:list-sign-ins"),
    // The OAuth app an administrator registered for a saved http row, and the exact callback address.
    // The client secret goes in and never comes back.
    mcpSignInApp: scopedRequest<McpSignInAppInput, McpSignInAppState, "required">()("servers:mcp:sign-in-app"),
    saveMcpSignInApp: scopedRequest<SaveMcpSignInAppInput, McpSignInAppState, "required">()(
      "servers:mcp:save-sign-in-app",
    ),
    removeMcpSignInApp: scopedRequest<McpSignInAppInput, McpSignInAppState, "required">()(
      "servers:mcp:remove-sign-in-app",
    ),
    // Which agents get an MCP server, and the level of each role for it (`mcp-access-v1`). A set
    // replaces the entry of one MCP server and answers with the whole snapshot.
    getMcpAccess: scopedQuery<McpAccessSnapshot, "required">()("servers:mcp:get-access"),
    setMcpAccess: scopedRequest<SetMcpAccessInput, McpAccessSnapshot, "required">()("servers:mcp:set-access"),
  },
  // Bound against the storage service, not `AgentService`, so it is its own group.
  storage: {
    getUsage: scopedRequest<GetStorageUsageInput, StorageUsage | null, "required">()("storage:get-usage"),
    // Free and total disk space with no scan, for the sidebar storage card. Null before `storage-disk-v1`.
    getDisk: scopedQuery<StorageDisk | null, "required">()("storage:get-disk"),
    // Disk, memory, and CPU of the machine, for Server settings > Storage. Null before `machine-resources-v1`.
    getMachineMetrics: scopedQuery<MachineMetrics | null, "required">()("storage:get-machine-metrics"),
    deleteFile: scopedRequest<DeleteStoredFileInput, void, "required">()("storage:delete-file"),
    clear: scopedRequest<ClearStorageInput, void, "required">()("storage:clear"),
    openFile: scopedRequest<OpenStoredFileInput, void, "required">()("storage:open-file"),
    openLocation: request<OpenStorageLocationInput, void>()("storage:open-location"),
    // The folders of the Library. Null before `library-folders-v1`: the Library then shows no folders.
    getLibraryFolders: scopedQuery<LibraryFoldersSnapshot | null, "required">()("storage:get-library-folders"),
    /** Applies one folder change and answers the new snapshot. */
    changeLibraryFolders: scopedRequest<LibraryFolderAction, LibraryFoldersSnapshot, "required">()(
      "storage:change-library-folders",
    ),
    // Local only, like `openLocation`: a server removes its own old provider CLI versions.
    getRemovableRuntimes: request<undefined, RemovableRuntimes>()("storage:get-removable-runtimes"),
    /** Removes the old versions no instance uses now and the downloads it named, and answers what is left. */
    removeRemovableRuntimes: request<undefined, RemovableRuntimes>()("storage:remove-removable-runtimes"),
  },
  // The plugin deep link, its own group because its registrar holds the pending link rather than a
  // service. `takePendingListing` is what a window that finished loading after the link arrived
  // asks for; `openListing` is the same slug pushed to a window that was already there.
  plugins: {
    listCatalog: request<undefined, MarketplaceCatalogPlugin[]>()("plugins:list-catalog"),
    takePendingListing: request<undefined, string | null>()("plugins:take-pending-listing"),
    openListing: event<string>()("plugins:open-listing"),
  },
  // The Marketplace agent and skill deep link, as `plugins`: the registrar holds the pending link.
  // There is no endpoint that adds from a link; adding is still a press of Add on the listing page.
  marketplace: {
    takePendingListing: request<undefined, MarketplaceListingLink | null>()("marketplace:take-pending-listing"),
    refreshCatalog: request<undefined, MarketplaceCatalogRefreshResult>()("marketplace:refresh-catalog"),
    openListing: event<MarketplaceListingLink>()("marketplace:open-listing"),
  },
  host: {
    getStatus: request<undefined, HostStatus>()("host:get-status"),
    configure: request<ConfigureHostInput, HostStatus>()("host:configure"),
    updateIdentity: request<UpdateHostIdentityInput, HostStatus>()("host:update-identity"),
    /** Changes this computer's server key. Paired devices follow a handover that both keys sign. */
    rotateIdentityKey: request<undefined, HostStatus>()("host:rotate-identity-key"),
    getPresence: request<undefined, TeamPresenceSnapshot>()("host:get-presence"),
    start: request<undefined, HostStatus>()("host:start"),
    stop: request<undefined, HostStatus>()("host:stop"),
    listMembers: request<undefined, TeamMemberSummary[]>()("host:list-members"),
    createInvite: request<CreateTeamInviteInput, InviteSummary>()("host:create-invite"),
    listInvites: request<undefined, TeamInviteSummary[]>()("host:list-invites"),
    revokeInvite: request<string, void>()("host:revoke-invite"),
    updateMember: request<UpdateTeamMemberInput, TeamMemberSummary>()("host:update-member"),
    removeMember: request<string, void>()("host:remove-member"),
    listSessions: request<undefined, TeamSessionSummary[]>()("host:list-sessions"),
    revokeSession: request<string, void>()("host:revoke-session"),
    event: event<HostStatus>()("host:event"),
  },
  events: {
    getStatus: scopedQuery<EventStatus, "required">()("events:get-status"),
    listRoutines: scopedRequest<ListEventRoutinesInput, EventRoutine[], "required">()("events:list-routines"),
    saveRoutine: scopedRequest<SaveEventRoutineInput, SaveEventRoutineResult, "required">()("events:save-routine"),
    deleteRoutine: scopedRequest<EventRoutineRef, void, "required">()("events:delete-routine"),
    testRoutine: scopedRequest<EventRoutineRef, void, "required">()("events:test-routine"),
    rotateSecret: scopedRequest<EventRoutineRef, WebhookSecret, "required">()("events:rotate-secret"),
    setSecret: scopedRequest<SetWebhookSecretInput, void, "required">()("events:set-secret"),
    sendTestEvent: scopedRequest<EventRoutineRef, WebhookTestResult, "required">()("events:send-test-event"),
    listActivity: scopedRequest<ListEventActivityInput, EventActivity[], "required">()("events:list-activity"),
    listRoutineRuns: scopedRequest<ListEventRoutineRunsInput, EventRoutineRun[], "required">()(
      "events:list-routine-runs",
    ),
  },
  phoneRemote: {
    getStatus: request<undefined, PhoneRemoteStatus>()("phone-remote:get-status"),
    setEnabled: request<SetPhoneRemoteEnabledInput, PhoneRemoteStatus>()("phone-remote:set-enabled"),
    saveConfig: request<SavePhoneRemoteConfigInput, PhoneRemoteStatus>()("phone-remote:save-config"),
    testRelay: request<PhoneRemoteTestRelayInput, PhoneRemoteTestRelayResult>()("phone-remote:test-relay"),
    startPairing: request<undefined, PhoneRemotePairingSession>()("phone-remote:start-pairing"),
    cancelPairing: request<undefined, PhoneRemoteStatus>()("phone-remote:cancel-pairing"),
    approvePairingRequest: request<PhoneRemotePairingApprovalDecisionInput, PhoneRemoteStatus>()(
      "phone-remote:approve-pairing-request",
    ),
    rejectPairingRequest: request<PhoneRemotePairingApprovalDecisionInput, PhoneRemoteStatus>()(
      "phone-remote:reject-pairing-request",
    ),
    listDevices: request<undefined, PhoneRemoteDevice[]>()("phone-remote:list-devices"),
    revokeDevice: request<RevokePhoneRemoteDeviceInput, PhoneRemoteStatus>()("phone-remote:revoke-device"),
    revokeAllDevices: request<undefined, PhoneRemoteStatus>()("phone-remote:revoke-all-devices"),
    sendTestNotification: request<undefined, PhoneRemoteTestNotificationResult>()(
      "phone-remote:send-test-notification",
    ),
    statusChanged: event<PhoneRemoteStatus>()("phone-remote:status-changed"),
  },
  knowledge: {
    listBases: request<undefined, KnowledgeBase[]>()("knowledge:list-bases"),
    createBase: request<CreateKnowledgeBaseInput, KnowledgeBase>()("knowledge:create-base"),
    updateBase: request<UpdateKnowledgeBaseInput, KnowledgeBase>()("knowledge:update-base"),
    deleteBase: request<string, void>()("knowledge:delete-base"),

    listDocuments: request<ListKnowledgeDocumentsInput, KnowledgeDocument[]>()("knowledge:list-documents"),
    createFolder: request<CreateKnowledgeFolderInput, KnowledgeDocument>()("knowledge:create-folder"),
    pickFiles: request<undefined, string[]>()("knowledge:pick-files"),
    pickDirectory: request<undefined, string | null>()("knowledge:pick-directory"),
    importFiles: request<ImportKnowledgeFilesInput, KnowledgeDocument[]>()("knowledge:import-files"),
    importFromLibrary: request<ImportKnowledgeFromLibraryInput, KnowledgeDocument[]>()("knowledge:import-from-library"),
    createNote: request<CreateKnowledgeNoteInput, KnowledgeDocument>()("knowledge:create-note"),
    updateNote: request<UpdateKnowledgeNoteInput, KnowledgeDocument>()("knowledge:update-note"),
    moveDocuments: request<MoveKnowledgeDocumentsInput, MoveKnowledgeDocumentsResult>()("knowledge:move-documents"),
    renameDocument: request<RenameKnowledgeDocumentInput, KnowledgeDocument>()("knowledge:rename-document"),
    deleteDocument: request<string, void>()("knowledge:delete-document"),
    rebuildDocument: request<string, KnowledgeDocument>()("knowledge:rebuild-document"),
    refreshDocument: request<string, KnowledgeDocument>()("knowledge:refresh-document"),
    getDocumentPreview: request<string, KnowledgeDocumentPreview>()("knowledge:get-document-preview"),
    listDocumentChunks: request<ListKnowledgeDocumentChunksInput, KnowledgeChunk[]>()("knowledge:list-document-chunks"),
    getDocumentToc: request<string, KnowledgeTocNode[]>()("knowledge:get-document-toc"),
    getDocumentBlobInfo: request<string, KnowledgeBlobInfo>()("knowledge:get-document-blob-info"),

    searchTest: request<KnowledgeSearchTestInput, KnowledgeSearchTestResult>()("knowledge:search-test"),

    getEngineSettings: request<undefined, KnowledgeEngineSettings>()("knowledge:get-engine-settings"),
    updateEngineSettings: request<UpdateKnowledgeEngineSettingsInput, KnowledgeEngineSettings>()(
      "knowledge:update-engine-settings",
    ),
    testEmbedding: request<TestEmbeddingInput | undefined, EmbeddingProbeResult>()("knowledge:test-embedding"),
    reindexAll: request<ReindexAllInput | undefined, ReindexAllResult>()("knowledge:reindex-all"),

    listOnnxPresets: request<undefined, OnnxModelPreset[]>()("knowledge:list-onnx-presets"),
    getOnnxStatus: request<undefined, OnnxRuntimeStatus>()("knowledge:get-onnx-status"),
    downloadOnnxModel: request<DownloadOnnxModelInput, OnnxRuntimeStatus>()("knowledge:download-onnx-model"),
    cancelOnnxDownload: request<string, void>()("knowledge:cancel-onnx-download"),
    deleteOnnxModel: request<string, void>()("knowledge:delete-onnx-model"),

    getBotKbs: request<string, BotKbAcl[]>()("knowledge:get-bot-kbs"),
    setBotKbs: request<SetBotKbsInput, BotKbAcl[]>()("knowledge:set-bot-kbs"),
    listChannelPolicies: request<undefined, ChannelKbPolicy[]>()("knowledge:list-channel-policies"),
    setChannelPolicy: request<SetChannelKbPolicyInput, ChannelKbPolicy>()("knowledge:set-channel-policy"),
    getKbBindings: request<string, KnowledgeKbBindings>()("knowledge:get-kb-bindings"),
    revokeKbBinding: request<RevokeKbBindingInput, void>()("knowledge:revoke-kb-binding"),
    listAuditLogs: request<ListAclAuditLogsInput | undefined, AclAuditEntry[]>()("knowledge:list-audit-logs"),

    builderSend: request<KbBuilderSendInput, KbBuilderSendResult>()("knowledge:builder-send"),
    builderCancel: request<KbBuilderCancelInput, KbBuilderCancelResult>()("knowledge:builder-cancel"),
    scanSource: request<KbScanSourceInput, KbScanResult>()("knowledge:scan-source"),
    inspectEnv: request<KbInspectEnvInput, KbEnvironmentReport>()("knowledge:inspect-env"),
    applyBuildPlan: request<ApplyBuildPlanInput, KbBuildRunDetail>()("knowledge:apply-build-plan"),
    getBuildRun: request<KbBuildRunIdInput, KbBuildRunDetail>()("knowledge:get-build-run"),
    resumeBuildRun: request<KbBuildRunIdInput, KbBuildRunDetail>()("knowledge:resume-build-run"),
    cancelBuildRun: request<KbBuildRunIdInput, KbBuildRun>()("knowledge:cancel-build-run"),
    undoBuildRun: request<KbBuildRunIdInput, KbUndoBuildRunResult>()("knowledge:undo-build-run"),
    verifyBuild: request<KbSmokeVerifyInput, KbSmokeVerifyResult>()("knowledge:verify-build"),

    docProgress: event<KnowledgeDocProgressEvent>()("knowledge:doc-progress"),
    onnxDownloadProgress: event<OnnxDownloadProgress>()("knowledge:onnx-download-progress"),
    buildProgress: event<KbBuildProgressEvent>()("knowledge:build-progress"),
    builderEvent: event<KbBuilderEvent>()("knowledge:builder-event"),
  },
} as const;

export type IpcEndpoints = typeof IPC_ENDPOINTS;

/**
 * Where each group sits on `window.crewbot`. The empty path is the top level, and several groups can
 * share one path: the agent groups are spread into `agent`. Null keeps a group off the page; only the
 * preload calls it. A new group does not compile until it has a place here, so the author decides
 * what the page can call. `CrewBotDesktopApi`, the built-preload verifier and the test harness all
 * read this table; the preload and the preview mock are checked against it through the type.
 */
export const IPC_GROUP_PATHS = {
  app: "",
  maintenance: "maintenance",
  providers: "",
  providerRuntimes: "providerRuntimes",
  voice: "voice",
  browserDock: "browserDock",
  computerUse: "computerUse",
  macAutomation: "macAutomation",
  backgroundProcesses: "backgroundProcesses",
  skills: "skills",
  customProviders: "customProviders",
  providerDetection: "providerDetection",
  customAgents: "customAgents",
  acpRegistry: "acpRegistry",
  providerAdmin: "providerAdmin",
  messaging: "messaging",
  hostAdmin: "hostAdmin",
  githubConnector: "githubConnector",
  vault: "vault",
  routineFlows: "routineFlows",
  workflows: "workflows",
  routineResults: "routineResults",
  localServers: "localServers",
  marketplaceAgents: "marketplaceAgents",
  agentTemplates: "agentTemplates",
  auth: "auth",
  update: "update",
  notifications: "notifications",
  agent: "agent",
  agentMemories: "agent",
  sharedTables: "agent",
  agentRoutines: "agent",
  channelMemories: "agent",
  channelRoutines: "agent",
  agentAttachments: "agent",
  agentFolders: "agent",
  agentInstructions: "agent",
  // The preload calls it from its own drop, paste, and file input handlers.
  attachmentImports: null,
  browser: "browser",
  browserInput: "browser",
  servers: "servers",
  agentAdmin: "agent",
  mcpServers: "agent",
  storage: "storage",
  plugins: "plugins",
  marketplace: "marketplace",
  host: "host",
  events: "events",
  phoneRemote: "phoneRemote",
  knowledge: "knowledge",
} as const satisfies { readonly [Group in keyof IpcEndpoints]: string | null };

export type IpcGroupName = keyof IpcEndpoints;
type IpcGroupPaths = typeof IPC_GROUP_PATHS;

// What a typed endpoint looks like to the renderer. A payload that may be `undefined` is an optional
// argument. A server-scoped payload loses its scope and takes the server last instead, because the
// preload builds the scope; left out, it is the selected server. A scope that carries nothing takes
// only the server.
type OptionalArgs<Payload> = [Payload] extends [undefined]
  ? []
  : undefined extends Payload
    ? [input?: Exclude<Payload, undefined>]
    : [input: Payload];

type ServerArgs<Server> = [Server] extends ["required"] ? [serverId: string] : [serverId?: string];

type ScopedArgs<Inner, Server> = [Inner] extends [null]
  ? ServerArgs<Server>
  : [...OptionalArgs<Inner>, ...ServerArgs<Server>];

/**
 * The `CrewBotDesktopApi` signature of a typed request, so a method that passes its input straight
 * through takes its types from the endpoint instead of repeating them. An untyped endpoint is `never`.
 */
export type Invoke<Endpoint> =
  Endpoint extends ScopedRequestEndpoint<string, infer Inner, infer Result, infer Server>
    ? (...args: ScopedArgs<Inner, Server>) => Promise<Result>
    : Endpoint extends RequestEndpoint<string, infer Payload, infer Result>
      ? [Payload] extends [Untyped]
        ? never
        : (...args: OptionalArgs<Payload>) => Promise<Result>
      : never;

/** The `CrewBotDesktopApi` subscription to a typed event. It answers the unsubscribe call. */
export type Subscribe<Endpoint> =
  Endpoint extends EventEndpoint<string, infer Payload>
    ? (listener: [Payload] extends [undefined] ? () => void : (payload: Payload) => void) => () => void
    : never;

type MethodName<Key extends string, Endpoint> = Endpoint extends EventEndpoint ? `on${Capitalize<Key>}` : Key;

/**
 * The `CrewBotDesktopApi` surface of a group whose methods pass straight through: a request keeps
 * its key, and an event is `on` and the key. The preload builds it with `bridgeGroup`, so a new
 * endpoint in such a group needs no line in `ipc-desktop-apis.ts`.
 */
export type GroupApi<Group extends IpcEndpointGroup> = {
  -readonly [Key in keyof Group & string as MethodName<Key, Group[Key]>]: Group[Key] extends EventEndpoint
    ? Subscribe<Group[Key]>
    : Invoke<Group[Key]>;
};

type GroupsAt<Path extends string> = {
  [Group in IpcGroupName]: IpcGroupPaths[Group] extends Path ? Group : never;
}[IpcGroupName];

type UnionToIntersection<Union> = (Union extends unknown ? (value: Union) => void : never) extends (
  value: infer Intersection,
) => void
  ? Intersection
  : never;

// Distributes over a union of groups, one `GroupApi` each.
type GroupApis<Group extends IpcGroupName> = Group extends IpcGroupName ? GroupApi<IpcEndpoints[Group]> : never;

/** Every group at one path of `window.crewbot`, as one surface: `PathApi<"agent">` is all nine agent groups. */
export type PathApi<Path extends string> = UnionToIntersection<GroupApis<GroupsAt<Path>>>;

type NestedPath = Exclude<IpcGroupPaths[IpcGroupName], "" | null>;

/**
 * `window.crewbot` as `IPC_GROUP_PATHS` lays it out, with every method passed straight through.
 * `CrewBotDesktopApi` is this, except for the few members the preload writes by hand.
 */
export type BridgedDesktopApi = PathApi<""> & { [Path in NestedPath]: PathApi<Path> };

/** The runtime twin of `GroupApi`'s method names, for the preload bridge and the test harness. */
export function groupApiMethodName(key: string, endpoint: IpcEndpoint): string {
  return endpoint.kind === "event" ? `on${key.charAt(0).toUpperCase()}${key.slice(1)}` : key;
}
