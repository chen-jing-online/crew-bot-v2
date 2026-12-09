// Drives the real `TeamApiServer` on a loopback port over HTTP, as a remote client does. The team
// store and the direct-message store are the real ones on temporary files. The agent service, the
// mailbox and the browser are small in-memory stand-ins that record each call, so a check can show
// that a refused request did not reach them. The checks cover the protocol and auth gates, sign-in
// and account tickets, the admin-only routes, the host's Bitwarden connection over a fake `bw`, the
// host's WhatsApp numbers over a stand-in messaging service (`whatsapp-connector-v1`), the
// host's password managers (`password-managers-v1`) over the real engine with a stand-in Proton
// Pass driver and the real Bitwarden adapter, the
// host's Vault (`vault-v1`, its API keys through `vault-v2`, the agents of each item through `vault-v4`, and the CSV import of `vault-import-v1`)
// over the real service and store,
// where each routine runs (`routine-run-place-v1`) over stand-in routine records,
// a password that an admin saves from the secure card (`browser-secret-vault-v1`),
// a transfer file larger than one part, sent and read in parts (`instance-transfer-chunks-v1`),
// direct-message isolation, agents hidden from an older
// protocol, the queue routes, message delete (`message-delete-v1`) under the agent roles, the attachment and file routes with their size limits,
// a Grok Bot export sent in parts (`agent-import-v2`) to the real import service, and the error
// codes. Writes .crewbot-build/team-api-routes-e2e/report.json.
// Run: `bun run test:team-api-routes` (the preload gives the server's import graph an `electron`).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, parse, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ATTACHMENT_LIMITS, INPUT_LIMITS } from "@crewbot/contracts/input-limits";
import {
  AGENT_PROVIDERS,
  type AgentEvent,
  type AgentModelId,
  type AgentModelOption,
  type AgentProviderId,
  type AgentStatus,
  type AgentSummary,
  type AttachmentDataInput,
  type CentralAuthUser,
  CHANNEL_CHATS_CAPABILITY,
  type ChannelRoutine,
  type ConversationMessage,
  type CustomAgentResult,
  type CustomAgentSummary,
  type CustomProviderResult,
  type CustomProviderSummary,
  DEFAULT_AGENT_DEFAULTS,
  decodeHostProviderAccountModels,
  decodeHostProviderAccountPools,
  type HiddenAgentsSnapshot,
  type LibraryFolderAction,
  type PinnedMessagesSnapshot,
  type ProviderAccountPool,
  type ProviderDetectionSettings,
  type QueueSnapshot,
  type Routine,
  type RoutineResultConnectionOption,
  type RoutineResultDestination,
  STORAGE_CAPABILITY,
  type StorageUsage,
  type StoredFileRow,
  type UpdateChannelRoutineInput,
  type UpdateRoutineInput,
  type VoiceLiveEvent,
  withHostProviderAccountModels,
} from "@crewbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@crewbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@crewbot/contracts/team-api-routes";
import { TEAM_PROTOCOL_V1_WEBSOCKET } from "@crewbot/contracts/team-protocol";
import {
  AGENT_BACKUP_MODELS_CAPABILITY,
  AGENT_BACKUP_MODELS_ROUTES,
} from "@crewbot/contracts/team-protocol/agent-backup-models-v1";
import { AGENT_COLORS_CAPABILITY, AGENT_COLORS_ROUTES } from "@crewbot/contracts/team-protocol/agent-colors-v1";
import { AGENT_DEFAULTS_CAPABILITY, AGENT_DEFAULTS_ROUTES } from "@crewbot/contracts/team-protocol/agent-defaults-v1";
import {
  AGENT_FAST_MODE_CAPABILITY,
  AGENT_FAST_MODE_ROUTES,
} from "@crewbot/contracts/team-protocol/agent-fast-mode-v1";
import { AGENT_FOLDERS_CAPABILITY, AGENT_FOLDERS_ROUTES } from "@crewbot/contracts/team-protocol/agent-folders-v1";
import { AGENT_HIDDEN_CAPABILITY, AGENT_HIDDEN_ROUTES } from "@crewbot/contracts/team-protocol/agent-hidden-v1";
import {
  AGENT_INSTRUCTIONS_CAPABILITY,
  AGENT_INSTRUCTIONS_ROUTES,
} from "@crewbot/contracts/team-protocol/agent-instructions-v1";
import { AGENT_NEW_CHAT_CAPABILITY, AGENT_NEW_CHAT_ROUTES } from "@crewbot/contracts/team-protocol/agent-new-chat-v1";
import {
  AGENT_NOTIFICATION_LEVELS_CAPABILITY,
  AGENT_NOTIFICATION_LEVELS_ROUTES,
} from "@crewbot/contracts/team-protocol/agent-notification-levels-v1";
import {
  AGENT_PLAN_CARD_CAPABILITY,
  AGENT_PLAN_CARD_ROUTES,
} from "@crewbot/contracts/team-protocol/agent-plan-card-v1";
import { AGENT_SPEED_CAPABILITY, AGENT_SPEED_ROUTES } from "@crewbot/contracts/team-protocol/agent-speed-v1";
import {
  AGENT_USAGE_LIMIT_CAPABILITY,
  AGENT_USAGE_LIMIT_ROUTES,
} from "@crewbot/contracts/team-protocol/agent-usage-limit-v1";
import {
  AGENT_WAITS_CAPABILITY,
  AGENT_WAITS_REQUEST_TEXT_LIMIT,
  AGENT_WAITS_ROUTES,
} from "@crewbot/contracts/team-protocol/agent-waits-v1";
import {
  BACKGROUND_PROCESS_COMMAND_LIMIT,
  BACKGROUND_PROCESSES_CAPABILITY,
  BACKGROUND_PROCESSES_ROUTES,
} from "@crewbot/contracts/team-protocol/background-processes-v1";
import {
  BROWSER_PROFILES_CAPABILITY,
  BROWSER_PROFILES_ROUTES,
} from "@crewbot/contracts/team-protocol/browser-profiles-v1";
import {
  BROWSER_SECRET_VAULT_CAPABILITY,
  BROWSER_SECRET_VAULT_ROUTES,
} from "@crewbot/contracts/team-protocol/browser-secret-vault-v1";
import {
  BROWSER_TEACH_CAPABILITY,
  BROWSER_TEACH_ROUTES,
  decodeBrowserTeachSteps,
} from "@crewbot/contracts/team-protocol/browser-teach-v1";
import {
  BROWSING_MEMORY_CAPABILITY,
  BROWSING_MEMORY_ROUTES,
} from "@crewbot/contracts/team-protocol/browsing-memory-v1";
import {
  CHANNEL_PICTURE_CAPABILITY,
  CHANNEL_PICTURE_ROUTES,
} from "@crewbot/contracts/team-protocol/channel-picture-v1";
import { CHANNEL_ROUTES } from "@crewbot/contracts/team-protocol/channels-v1";
import { CHAT_COLORS_CAPABILITY, CHAT_COLORS_ROUTES } from "@crewbot/contracts/team-protocol/chat-colors-v1";
import { CHAT_HISTORY_CAPABILITY, CHAT_HISTORY_ROUTES } from "@crewbot/contracts/team-protocol/chat-history-v1";
import {
  CLAUDE_COMPACT_WINDOW_CAPABILITY,
  CLAUDE_COMPACT_WINDOW_CODECS,
  CLAUDE_COMPACT_WINDOW_ROUTES,
} from "@crewbot/contracts/team-protocol/claude-compact-window-v1";
import {
  CLAUDE_USER_SETUP_CAPABILITY,
  CLAUDE_USER_SETUP_CODECS,
  CLAUDE_USER_SETUP_ROUTES,
} from "@crewbot/contracts/team-protocol/claude-user-setup-v1";
import { CODEX_API_KEY_CAPABILITY } from "@crewbot/contracts/team-protocol/codex-api-key-v1";
import {
  CONTEXT_COMPACT_CAPABILITY,
  CONTEXT_COMPACT_ROUTES,
  ContextCompactRefusedError,
} from "@crewbot/contracts/team-protocol/context-compact-v1";
import { ContextResetBusyError } from "@crewbot/contracts/team-protocol/context-reset-v1";
import {
  CONVERSATION_UNREAD_FROM_CAPABILITY,
  CONVERSATION_UNREAD_FROM_ROUTE,
} from "@crewbot/contracts/team-protocol/conversation-unread-from-v1";
import { AGENT_HIDDEN_WORK_CAPABILITY } from "@crewbot/contracts/team-protocol/current";
import {
  CUSTOM_AGENTS_CAPABILITY,
  CUSTOM_AGENTS_CODECS,
  CUSTOM_AGENTS_ROUTES,
} from "@crewbot/contracts/team-protocol/custom-agents-v1";
import {
  CUSTOM_PROVIDER_EDIT_CAPABILITY,
  CUSTOM_PROVIDER_EDIT_CODECS,
  CUSTOM_PROVIDER_EDIT_ROUTES,
} from "@crewbot/contracts/team-protocol/custom-provider-edit-v1";
import {
  CUSTOM_PROVIDER_HARNESS_CAPABILITY,
  CUSTOM_PROVIDER_HARNESS_CODECS,
  CUSTOM_PROVIDER_HARNESS_ROUTES,
} from "@crewbot/contracts/team-protocol/custom-provider-harness-v1";
import { GITHUB_SKILLS_CAPABILITY, GITHUB_SKILLS_ROUTES } from "@crewbot/contracts/team-protocol/github-skills-v1";
import {
  HOST_KEY_ROTATION_CAPABILITY,
  HOST_KEY_ROTATION_ROUTES,
} from "@crewbot/contracts/team-protocol/host-key-rotation-v1";
import { HOST_RESTART_CAPABILITY, HOST_RESTART_ROUTES } from "@crewbot/contracts/team-protocol/host-restart-v1";
import {
  HOST_TURN_LIMITS_CAPABILITY,
  HOST_TURN_LIMITS_ROUTES,
} from "@crewbot/contracts/team-protocol/host-turn-limits-v1";
import {
  LIBRARY_FOLDERS_CAPABILITY,
  LIBRARY_FOLDERS_ROUTES,
} from "@crewbot/contracts/team-protocol/library-folders-v1";
import {
  LIVE_VOICE_CAPABILITY,
  LIVE_VOICE_ROUTES,
  type LiveVoiceEvent,
  liveVoiceEvent,
} from "@crewbot/contracts/team-protocol/live-voice-v1";
import { LOCAL_SERVERS_CAPABILITY, LOCAL_SERVERS_ROUTES } from "@crewbot/contracts/team-protocol/local-servers-v1";
import {
  MACHINE_RESOURCES_CAPABILITY,
  MACHINE_RESOURCES_ROUTES,
  type MachineAlertEvent,
  machineAlertEvent,
} from "@crewbot/contracts/team-protocol/machine-resources-v1";
import { MEMORY_REVIEW_CAPABILITY, MEMORY_REVIEW_ROUTES } from "@crewbot/contracts/team-protocol/memory-review-v1";
import { MESSAGE_DELETE_CAPABILITY, MESSAGE_DELETE_ROUTES } from "@crewbot/contracts/team-protocol/message-delete-v1";
import { MESSAGE_PINS_CAPABILITY, MESSAGE_PINS_ROUTES } from "@crewbot/contracts/team-protocol/message-pins-v1";
import {
  PROVIDER_ACCOUNT_MODELS_CAPABILITY,
  PROVIDER_ACCOUNT_MODELS_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-account-models-v1";
import {
  PROVIDER_ACCOUNT_POOL_CAPABILITY,
  PROVIDER_ACCOUNT_POOL_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-account-pool-v1";
import {
  PROVIDER_DEFAULT_CAPABILITY,
  PROVIDER_DEFAULT_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-default-v1";
import {
  PROVIDER_DETECTION_CAPABILITY,
  PROVIDER_DETECTION_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-detection-v1";
import {
  PROVIDER_USAGE_RESET_CAPABILITY,
  PROVIDER_USAGE_RESET_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-usage-reset-v1";
import {
  PROVIDER_USE_CAPABILITY,
  PROVIDER_USE_CODECS,
  PROVIDER_USE_ROUTES,
} from "@crewbot/contracts/team-protocol/provider-use-v1";
import { PROVIDERS_ADMIN_CAPABILITY, PROVIDERS_ADMIN_ROUTES } from "@crewbot/contracts/team-protocol/providers-v1";
import { PROVIDERS_V5_CAPABILITY, PROVIDERS_V5_ROUTES } from "@crewbot/contracts/team-protocol/providers-v5";
import { PROVIDERS_V8_CAPABILITY, PROVIDERS_V8_ROUTES } from "@crewbot/contracts/team-protocol/providers-v8";
import { QueueEditRejectedError, TEAM_QUEUE_EDIT_CAPABILITY } from "@crewbot/contracts/team-protocol/queue-edit-v1";
import {
  ROUTINE_RESULTS_CAPABILITY,
  ROUTINE_RESULTS_ROUTES,
} from "@crewbot/contracts/team-protocol/routine-results-v1";
import {
  decodeRoutineRunCommandResponse,
  ROUTINE_RUN_COMMAND_CAPABILITY,
  ROUTINE_RUN_COMMAND_ROUTES,
} from "@crewbot/contracts/team-protocol/routine-run-command-v1";
import { ROUTINES_ONCE_CAPABILITY, ROUTINES_ONCE_ROUTES } from "@crewbot/contracts/team-protocol/routines-once-v1";
import { SIDE_QUESTION_CAPABILITY, SIDE_QUESTION_ROUTES } from "@crewbot/contracts/team-protocol/side-question-v1";
import { teamSideRouteCodec } from "@crewbot/contracts/team-protocol/side-routes";
import { SIDEBAR_PINS_CAPABILITY, SIDEBAR_PINS_ROUTES } from "@crewbot/contracts/team-protocol/sidebar-pins-v1";
import { SKILL_LEARNING_CAPABILITY, SKILL_LEARNING_ROUTES } from "@crewbot/contracts/team-protocol/skill-learning-v1";
import { SKILLS_ADMIN_CAPABILITY, SKILLS_ADMIN_ROUTES } from "@crewbot/contracts/team-protocol/skills-admin-v1";
import { STORAGE_DISK_CAPABILITY, STORAGE_DISK_ROUTES } from "@crewbot/contracts/team-protocol/storage-disk-v1";
import {
  STORAGE_USER_FILES_CAPABILITY,
  STORAGE_USER_FILES_ROUTES,
} from "@crewbot/contracts/team-protocol/storage-user-files-v1";
import { STORAGE_ROUTES } from "@crewbot/contracts/team-protocol/storage-v1";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_CAPABILITIES_HEADER,
  TEAM_PROTOCOL_VERSION_HEADER,
} from "@crewbot/contracts/team-protocol/v1";
import { TEAM_LONG_CAPABILITY_LISTS_CAPABILITY, TEAM_PROTOCOL_V9 } from "@crewbot/contracts/team-protocol/v9";
import { VAULT_IMPORT_CAPABILITY, VAULT_IMPORT_ROUTES } from "@crewbot/contracts/team-protocol/vault-import-v1";
import { VAULT_CAPABILITY, VAULT_ROUTES } from "@crewbot/contracts/team-protocol/vault-v1";
import { VAULT_V2_CAPABILITY, VAULT_V2_ROUTES } from "@crewbot/contracts/team-protocol/vault-v2";
import { VAULT_V3_CAPABILITY, VAULT_V3_ROUTES } from "@crewbot/contracts/team-protocol/vault-v3";
import { VAULT_V4_CAPABILITY, VAULT_V4_ROUTES } from "@crewbot/contracts/team-protocol/vault-v4";
import { parseTwoStepKey, twoStepCode } from "@crewbot/contracts/two-step-code";
import { sourceText } from "@crewbot/i18n/source";
import { createCrewBotLogger } from "@crewbot/logging";
import { RoutineInputError } from "@crewbot/team-client/routine-schedule";
import { Effect } from "effect";
import { SteerUnsupportedError } from "../src/backend/agent/queue-controls";
import { AgentLifecycleFailed } from "../src/backend/agent-service";
import { AgentWaitError } from "../src/backend/agent-waits/agent-wait-store";
import { BrowserProfileStore } from "../src/backend/browser-profiles/browser-profile-store";
import { BrowserProxyStore } from "../src/backend/browser-profiles/browser-proxy-store";
import type { BrowserTabSession } from "../src/backend/browser-state";
import { ChannelImages } from "../src/backend/channel-images";
import { ChannelService } from "../src/backend/channel-service";
import { CrewBotDatabase } from "../src/backend/crewbot-database";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { LIBRARY_FOLDERS_FILE, LibraryFoldersStore } from "../src/backend/library-folders-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { MessageDeleteRefused } from "../src/backend/message-delete";
import { MessagePinRefused } from "../src/backend/message-pins";
import { RoutineResultError } from "../src/backend/routine-results/routine-results";
import type { OwnedRoutineRecord } from "../src/backend/routine-store";
import { TeamChatStore } from "../src/backend/team-chat-store";
import type { AgentAccessState } from "../src/main/agent-access-store";
import { createAgentDefaultsPreferenceStore } from "../src/main/agent-defaults-preference-store";
import { createAgentDefaultsSettings } from "../src/main/agent-defaults-settings";
import { createAgentFolders } from "../src/main/agent-folders";
import { createAgentHostSettings } from "../src/main/agent-host-settings";
import { createAgentInstructionsFiles } from "../src/main/agent-instructions-files";
import { AgentNotificationLevelStore } from "../src/main/agent-notification-level-store";
import { createBrowserProfileService } from "../src/main/browser-profile-service";
import { BrowsingMemoryPreferenceStore } from "../src/main/browsing-memory-preference-store";
import { BusyMessageModePreferenceStore } from "../src/main/busy-message-mode-preference-store";
import {
  claudeCompactWindowControl,
  createClaudeCompactWindowPreferenceStore,
} from "../src/main/claude-compact-window-preference-store";
import {
  claudeUserSetupControl,
  createClaudeUserSetupPreferenceStore,
} from "../src/main/claude-user-setup-preference-store";
import { createCustomProviderChanges } from "../src/main/custom-provider-changes";
import { CustomProviderStore } from "../src/main/custom-provider-store";
import { githubSkillSource } from "../src/main/github-skill-source";
import { HostTurnLimitsPreferenceStore } from "../src/main/host-turn-limits-preference-store";
import { LibraryFoldersService, type LibraryFoldersSources } from "../src/main/library-folders-service";
import { MachineAlertMonitor, MachineAlertPreferenceStore } from "../src/main/machine-alerts";
import { MemoryReviewPreferenceStore } from "../src/main/memory-review-preference-store";
import { ProviderAccountsHost } from "../src/main/provider-accounts-host";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";
import { SidebarPinStore } from "../src/main/sidebar-pin-store";
import { SkillLearningPreferenceStore } from "../src/main/skill-learning-preference-store";
import { SkillMarketplaceFailure, type SkillMarketplaceService } from "../src/main/skill-marketplace-service";
import type {
  TeamApiAgentAccess,
  TeamApiAgents,
  TeamApiBrowser,
  TeamApiConnectors,
  TeamApiLiveVoice,
  TeamApiMailbox,
} from "../src/main/team-api/dependencies";
import { isPeerHiddenProvider } from "../src/main/team-api/provider-visibility";
import { TeamApiServer } from "../src/main/team-api-server";
import { TeamStore } from "../src/main/team-store";
import { VaultService } from "../src/main/vault-service";
import { VaultStore } from "../src/main/vault-store";

const OUT = resolve(import.meta.dirname, "../.crewbot-build/team-api-routes-e2e");
const APP_VERSION = "0.43.0";
const MIB = 1024 * 1024;

interface Check {
  name: string;
  passed: boolean;
  detail: unknown;
}

/** A parsed JSON response body. `JSON.parse` gives only these values. */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

interface Reply {
  status: number;
  body: Json;
  text: string;
  headers: Headers;
}

interface ReplySummary {
  status: number;
  body: Json;
}

interface CallOptions {
  /** Another host of the same team store. The main host has no channels. */
  base?: string;
  token?: string;
  json?: unknown;
  bytes?: Uint8Array<ArrayBuffer>;
  protocol?: number | null;
  capabilities?: string[];
  headers?: Record<string, string>;
}

interface RecordedCall {
  method: string;
  args: readonly unknown[];
}

mkdirSync(OUT, { recursive: true });
const root = mkdtempSync(join(tmpdir(), "crewbot-team-api-routes-"));
const agentDefaultsPath = join(root, "agent-defaults.json");
const agentDefaultsPreferences = createAgentDefaultsPreferenceStore(agentDefaultsPath);
const busyMessageModePreferences = new BusyMessageModePreferenceStore(join(root, "busy-message-mode.json"));
// The real turn limits file. The memory of this stand-in host sets an automatic limit of 8.
const hostTurnLimitsPath = join(root, "host-turn-limits.json");
const hostTurnLimits = new HostTurnLimitsPreferenceStore(hostTurnLimitsPath, () => 8);
await runCauseEffect(hostTurnLimits.load());
const checks: Check[] = [];
const calls: RecordedCall[] = [];
const logged: string[] = [];
// The uploads that reached `prepareImportedAttachments`, with their bytes.
const uploads: AttachmentDataInput[] = [];
let clock = Date.now();
const routineResultOptions: RoutineResultConnectionOption[] = [
  {
    connectionId: "feishu-acme",
    platform: "feishu",
    connectionName: "Acme",
    places: [{ id: "C0123", name: "general" }],
    placesFailed: false,
  },
];
let routineDestination: RoutineResultDestination | null = null;
// Where the host's scan looks: on, with no more addresses or folders.
let detectionSettings: ProviderDetectionSettings = { enabled: true, addresses: [], folders: [], hiddenIds: [] };
/** What the host's scan finds: one model server and one ACP agent command. */
const DETECTED_SERVER = {
  id: "ollama",
  name: "Ollama",
  baseUrl: "http://127.0.0.1:11434/v1",
  models: [{ id: "llama3" }],
};
const DETECTED_AGENT = { id: "gemini", name: "Gemini CLI", command: "/usr/local/bin/gemini", args: ["--acp"] };
// The setup choice of the host: Codex with its own default model.
let providerDefault: { provider: AgentProviderId | null; model: AgentModelId | null } = {
  provider: "codex",
  model: null,
};

function check(name: string, passed: boolean, detail: unknown = null): void {
  checks.push({ name, passed, detail });
}

function record(method: string, ...args: unknown[]): void {
  calls.push({ method, args });
}

function callsOf(method: string): readonly (readonly unknown[])[] {
  return calls.filter((call) => call.method === method).map((call) => call.args);
}

function parseJson(text: string): Json {
  const value: Json = JSON.parse(text);
  return value;
}

function objectKeys(value: Json | undefined): string[] {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? Object.keys(value) : [];
}

function field(value: Json | undefined, ...path: (string | number)[]): Json | undefined {
  let current = value;
  for (const key of path) {
    if (current === undefined || current === null || typeof current !== "object") return undefined;
    if (Array.isArray(current)) current = typeof key === "number" ? current[key] : undefined;
    else current = typeof key === "string" ? current[key] : undefined;
  }
  return current;
}

function list(value: Json | undefined): Json[] {
  return Array.isArray(value) ? value : [];
}

/** The disks of a browse name the disk of the home folder. */
function startDisk(volumes: Json | undefined): boolean {
  const root = parse(realpathSync(homedir())).root;
  return list(volumes).some((volume) => field(volume, "path") === root);
}

// A Codex model with fast and Ultrafast tiers, a Codex model without a tier, and a Claude model with a
// fast tier. The fast-mode models route lists only the first, with no Ultrafast tier; the speed route
// lists the first and the Claude model.
const FAST_MODE_MODELS: AgentModelOption[] = [
  {
    provider: "codex",
    id: "gpt-fast",
    name: "GPT Fast",
    description: "",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["medium"],
    fastServiceTier: "priority",
    ultrafastServiceTier: "ultrafast",
  },
  {
    provider: "claude",
    id: "claude-fast",
    name: "Claude Fast",
    description: "",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["medium"],
    fastServiceTier: "fast",
  },
  {
    provider: "codex",
    id: "gpt-standard",
    name: "GPT Standard",
    description: "",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["medium"],
  },
];

function unused(name: string): () => never {
  return () => {
    throw new Error(`${name} is not used by the Team API routes E2E run.`);
  };
}

// The fake secret is put together at run time so that a secret scanner does not read it as a real key.
const FAKE_SECRET = ["sk", "ant", "e2e", "fake0000000000000000"].join("-");

// Files that the fake mailbox and the fake file resolvers point at.
const files = join(root, "files");
mkdirSync(files, { recursive: true });
const attachmentPath = join(files, "report one.txt");
const attachmentBytes = "attachment bytes for the download check\n";
writeFileSync(attachmentPath, attachmentBytes);
const sharedPath = join(files, "shared.txt");
writeFileSync(sharedPath, "shared file bytes\n");
const workspacePath = join(files, "notes.md");
writeFileSync(workspacePath, "# workspace notes\n");

function agent(id: string, name: string, provider: AgentProviderId, model: string): AgentSummary {
  return {
    id,
    name,
    title: "",
    description: "",
    notifications: true,
    provider,
    model,
    reasoningEffort: "medium",
    threadId: null,
    workspacePath: join(root, "workspaces", id),
    preview: "",
    updatedAt: null,
    avatarSeed: id,
    avatarHue: null,
    avatarUrl: null,
  };
}

// `agent-oc` uses OpenCode, which protocol 3 does not know; `agent-pi` uses Pi, which protocols
// below 7 do not know. The server hides each one from a client on such a protocol.
const agents = [
  agent("agent-ada", "Ada", "claude", "claude-sonnet-4-5"),
  agent("agent-oc", "Oscar", "opencode", "anthropic/claude-sonnet-4-5"),
  agent("agent-pi", "Pia", "pi", "anthropic/claude-sonnet-4-5"),
];

function queueSnapshot(agentId: string): QueueSnapshot {
  return {
    agentId,
    deliveries: [
      {
        id: "delivery-1",
        messageId: "message-1",
        recipientAgentId: agentId,
        sender: { kind: "user" },
        text: "queued text",
        attachments: [],
        replyToMessageId: null,
        status: "queued",
        position: 1,
        turnId: null,
        error: null,
        createdAt: new Date(0).toISOString(),
      },
    ],
  };
}

// The provider keys that the fake host keeps.
const providerKeys = new Set<string>();
// Whether the fake host's Codex logged in with an OpenAI API key (`codex-api-key-v1`).
let codexOnKey = false;
// `provider-use-v1`: the providers that are off. An agent uses Claude, so the host refuses to turn it off.
const offProviders = new Set<string>();
const NO_STATUS: AgentStatus = {
  phase: "ready",
  cliVersion: null,
  auth: { kind: "unknown" },
  capabilities: { chat: "ready", browser: "unavailable", computerUse: "unavailable" },
  message: null,
  fullAccess: true,
};

/** The fake host's provider rows. The released status routes drop `apiKeyInUse` and `off`. */
function providerStatus(): AgentStatus {
  return {
    ...NO_STATUS,
    providers: (["codex", "claude", "grok"] as const).map((id) => ({
      id,
      state: "available" as const,
      version: null,
      message: null,
      ...(id === "codex" && codexOnKey ? { apiKeyInUse: true } : {}),
      ...(offProviders.has(id) ? { off: true } : {}),
    })),
  };
}

/**
 * The Gemini accounts of the fake host for `provider-account-models-v1`: the own sign-in, a second
 * account whose plan serves Gemini 4 Argon, and a third account that lists no model of its own.
 */
const ULTRA_ACCOUNT = "a00000000000000a1";
const FREE_ACCOUNT = "a00000000000000f2";
const ARGON_MODEL: AgentModelOption = {
  provider: "antigravity",
  id: "gemini-4-argon",
  name: "Gemini 4 Argon",
  description: "Ultra plan model",
  defaultReasoningEffort: "high",
  supportedReasoningEfforts: ["low", "high"],
  listing: "new",
};
/** The fake host's Gemini pool (`provider-account-pool-v1`): off until the pool update route turns it on. */
let antigravityPool: ProviderAccountPool | undefined;
function accountModelsStatus(): AgentStatus {
  const account = (id: string, models?: AgentModelOption[]) => ({
    id,
    label: null,
    email: null,
    state: "connected" as const,
    message: null,
    ...(models ? { models } : {}),
  });
  return {
    ...NO_STATUS,
    providers: [
      {
        id: "antigravity",
        state: "available",
        version: null,
        message: null,
        accounts: [account("default"), account(ULTRA_ACCOUNT, [ARGON_MODEL]), account(FREE_ACCOUNT, [])],
        ...(antigravityPool ? { accountPool: antigravityPool } : {}),
      },
    ],
  };
}

let hidden: HiddenAgentsSnapshot = { agents: [{ agentId: "agent-pi", hiddenAt: new Date(0).toISOString() }] };

// The host's agent event listener. Only a chat colour change (`chat-colors-v1`) sends an event in this run.
const agentEventListeners = new Set<(event: AgentEvent, memberId?: string) => void>();
// The roles of this host. Empty roles give every member `manage`, as a host without roles does; the
// message delete checks set "everyone" to a lower level for one agent.
let accessLevels: AgentAccessState = { revision: 0, everyone: {}, roles: [] };
/** The host's access listener. Only the live voice check sends a change in this run. */
const accessListeners = new Set<(serverId: string, state: AgentAccessState) => void>();
const agentAccess: TeamApiAgentAccess = {
  get: () => accessLevels,
  levels: () => accessLevels,
  subscribe: (listener) => {
    accessListeners.add(listener);
    return () => accessListeners.delete(listener);
  },
  set: unused("agentAccess.set"),
  copyAgent: unused("agentAccess.copyAgent"),
};

// The Library folders of this host (`library-folders-v1`): the real store on a file in the temporary
// folder, and the real service. Only the host scan is a stand-in. `libraryHostFiles` holds each file
// that the host has, with its agent. `libraryScannedFiles` holds what the kept scan result knows:
// `invalidate` makes the next scan read the host again, as the cache of the real service does.
const libraryHostFiles = new Map<string, string | null>([
  ["file-ada-1", "agent-ada"],
  ["file-ada-2", "agent-ada"],
  ["file-oc-1", "agent-oc"],
]);
let libraryScannedFiles = new Map(libraryHostFiles);
const libraryStorePath = join(root, LIBRARY_FOLDERS_FILE);
const libraryStore = new LibraryFoldersStore(libraryStorePath);
function libraryScan(): StorageUsage {
  const scannedAt = new Date(0).toISOString();
  return {
    scope: "host",
    agentId: null,
    conversationId: null,
    scannedAt,
    freeBytes: null,
    breakdown: [],
    agents: [],
    conversations: [],
    files: [...libraryScannedFiles].map(
      ([id, agentId]): StoredFileRow => ({
        id,
        name: `${id}.txt`,
        size: 1,
        kind: "file",
        mimeType: "text/plain",
        previewKind: "none",
        previewUrl: null,
        source: "attachment",
        agentId,
        conversation: null,
        messageId: null,
        createdAt: scannedAt,
        status: "available",
        deletable: true,
      }),
    ),
    truncated: false,
  };
}
const libraryStorage: LibraryFoldersSources["storage"] = {
  usage: (input) =>
    Effect.sync(() => {
      record("libraryScan", input);
      return libraryScan();
    }),
  invalidate: () => {
    record("libraryInvalidate");
    libraryScannedFiles = new Map(libraryHostFiles);
  },
};
const libraryFolders = new LibraryFoldersService({
  store: libraryStore,
  storage: libraryStorage,
  agents: () => agents,
});

// The routine records of `agent-ada` for `routine-run-place-v1`: a schedule routine, a webhook routine
// and a `once` routine, all in the agent's chat. A save records its input and keeps the new place.
const routineRecordTimes = { createdAt: "2026-11-01T08:00:00.000Z", updatedAt: "2026-11-01T08:00:00.000Z" };
let routineRecords: OwnedRoutineRecord[] = [
  {
    id: "routine-ada",
    ownerId: "agent-ada",
    name: "Morning report",
    instruction: "Report the overnight changes.",
    active: true,
    timezone: "Europe/Warsaw",
    limitPolicy: "wait",
    missedPolicy: "skip",
    runIn: "chat",
    trigger: {
      kind: "schedule",
      id: "trigger-ada",
      routineId: "routine-ada",
      schedule: { kind: "daily", time: "08:00" },
      nextRunAt: "2026-11-08T07:00:00.000Z",
      ...routineRecordTimes,
    },
    ...routineRecordTimes,
  },
  {
    id: "routine-hook",
    ownerId: "agent-ada",
    name: "Deploy watch",
    instruction: "Check each deploy.",
    active: true,
    timezone: "Europe/Warsaw",
    runIn: "chat",
    trigger: {
      kind: "webhook",
      routeId: "route-hook",
      url: "https://hooks.example.test/route-hook",
      eventType: "deploy",
      filters: [],
      ...routineRecordTimes,
    },
    ...routineRecordTimes,
  },
  {
    id: "routine-once",
    ownerId: "agent-ada",
    name: "Launch day check",
    instruction: "Check the launch.",
    active: true,
    timezone: "Europe/Warsaw",
    runIn: "chat",
    trigger: {
      kind: "schedule",
      id: "trigger-once",
      routineId: "routine-once",
      schedule: { kind: "once", date: "2026-12-01", time: "09:00" },
      nextRunAt: "2026-12-01T08:00:00.000Z",
      ...routineRecordTimes,
    },
    ...routineRecordTimes,
  },
];
// The routines of `channel-once` for `routines-once-v1`: a daily routine that the released channel
// routes show, and a `once` routine that only the new routes show.
let channelRoutineRecords: ChannelRoutine[] = [
  {
    id: "channel-routine-daily",
    channelId: "channel-once",
    name: "Daily status",
    instruction: "Post the status.",
    active: true,
    timezone: "Europe/Warsaw",
    trigger: {
      id: "trigger-channel-daily",
      routineId: "channel-routine-daily",
      schedule: { kind: "daily", time: "09:00" },
      nextRunAt: "2026-11-08T08:00:00.000Z",
      ...routineRecordTimes,
    },
    ...routineRecordTimes,
  },
  {
    id: "channel-routine-once",
    channelId: "channel-once",
    name: "Launch post",
    instruction: "Post the launch notes.",
    active: true,
    timezone: "Europe/Warsaw",
    trigger: {
      id: "trigger-channel-once",
      routineId: "channel-routine-once",
      schedule: { kind: "once", date: "2026-12-02", time: "10:00" },
      nextRunAt: "2026-12-02T09:00:00.000Z",
      ...routineRecordTimes,
    },
    ...routineRecordTimes,
  },
];

/** A schedule routine record as the routine API gives it. A webhook routine is not one. */
function agentRoutineOf(routine: OwnedRoutineRecord): Routine {
  if (routine.trigger.kind !== "schedule") throw new RoutineInputError(sourceText("error.backend.routineGone"));
  const { kind: _kind, ...trigger } = routine.trigger;
  const { ownerId, trigger: _record, ...fields } = routine;
  return { ...fields, agentId: ownerId, trigger };
}

/** The fields that a routine update sets. A field that the update leaves out keeps its value. */
function routineChanges(input: UpdateRoutineInput | UpdateChannelRoutineInput) {
  return {
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.instruction === undefined ? {} : { instruction: input.instruction }),
    ...(input.active === undefined ? {} : { active: input.active }),
    ...(input.limitPolicy === undefined ? {} : { limitPolicy: input.limitPolicy }),
    ...(input.missedPolicy === undefined ? {} : { missedPolicy: input.missedPolicy }),
  };
}

/** The pins that the fake host answers: one pin by default, or the given messages. */
function pinnedSnapshot(agentId: string, messageIds: string[] = ["message-pinned"]): PinnedMessagesSnapshot {
  return {
    agentId,
    pins: messageIds.map((messageId) => ({
      messageId,
      taskId: "task-1",
      threadTitle: "Release checklist",
      pinnedAt: "2026-11-11T08:00:00.000Z",
      pinnedBy: { kind: "agent", agentId },
      author: "agent",
      sender: null,
      senderAgentId: null,
      createdAt: "2026-11-10T08:00:00.000Z",
      text: "Staging is ready for review.",
    })),
  };
}

const fakeAgents: TeamApiAgents = {
  on: (_event, listener) => {
    agentEventListeners.add(listener);
  },
  off: (_event, listener) => {
    agentEventListeners.delete(listener);
  },
  preferredProvider: () => "claude",
  newAgentProvider: () => "claude",
  getStatus: () => {
    throw new Error(`The status backend failed with ${FAKE_SECRET}.`);
  },
  listAgents: () => agents,
  listWaits: (agentId) => {
    record("listWaits", agentId);
    return {
      agentId,
      waits: [
        {
          id: "wait-open",
          agentId,
          note: "Waits for the nightly build.",
          requestMessageId: "message-wait",
          // Longer than the contract carries, so the host must cut it.
          requestText: "r".repeat(AGENT_WAITS_REQUEST_TEXT_LIMIT + 50),
          routineId: null,
          createdAt: "2026-11-05T07:00:00.000Z",
          wokenAt: null,
          wakeDeliveryId: null,
        },
      ],
    };
  },
  cancelWait: (agentId, waitId) => {
    record("cancelWait", agentId, waitId);
    if (waitId !== "wait-open") throw new AgentWaitError(sourceText("error.backend.agentWaitGone"));
  },
  listPinnedMessages: (agentId) => {
    record("listPinnedMessages", agentId);
    return pinnedSnapshot(agentId);
  },
  setMessagePinned: (input, pinner) => {
    record("setMessagePinned", input, pinner);
    if (input.messageId === "message-gone") return Effect.fail(new MessagePinRefused({ reason: "not-found" }));
    if (input.messageId === "message-over-limit") return Effect.fail(new MessagePinRefused({ reason: "limit" }));
    return Effect.succeed(pinnedSnapshot(input.agentId, input.pinned ? [input.messageId] : []));
  },
  listQueue: (agentId) => {
    record("listQueue", agentId);
    return queueSnapshot(agentId);
  },
  acknowledgeFailedTurn: (agentId, turnId) => record("acknowledgeFailedTurn", agentId, turnId),
  cancelQueuedMessage: (agentId, deliveryId) => Effect.sync(() => record("cancelQueuedMessage", agentId, deliveryId)),
  steerQueuedMessage: (input) => {
    record("steerQueuedMessage", input);
    // OpenCode defers steering: the queue keeps the message and refuses the steer.
    if (input.agentId === "agent-oc")
      return Effect.fail(
        new AgentLifecycleFailed({ operation: "steerQueuedMessage", cause: new SteerUnsupportedError() }),
      );
    return Effect.void;
  },
  updateQueuedMessage: (input, sender) => Effect.sync(() => record("updateQueuedMessage", input, sender)),
  editQueuedMessage: (agentId, input, sender) => {
    record("editQueuedMessage", agentId, input, sender);
    if (input.editId === "edit-rejected") {
      return Effect.fail(
        new AgentLifecycleFailed({
          operation: "editQueuedMessage",
          cause: new QueueEditRejectedError("another editor holds this message."),
        }),
      );
    }
    return Effect.succeed(queueSnapshot(agentId));
  },
  reorderQueue: (input) => {
    record("reorderQueue", input);
    // An order of a side thread that names a message that left its queue is stale.
    if (input.deliveryIds.includes("delivery-stale"))
      return Effect.fail(
        new AgentLifecycleFailed({
          operation: "reorderQueue",
          cause: new Error(sourceText("error.backend.queueOrderStale")),
        }),
      );
    return Effect.void;
  },
  interrupt: (agentId, turnId) => Effect.sync(() => record("interrupt", agentId, turnId)),
  prepareImportedAttachments: (paths, data) =>
    Effect.sync(() => {
      record("prepareImportedAttachments", paths, data);
      uploads.push(...data);
      return data.map((item, index) => ({
        id: `draft-${index + 1}`,
        name: item.name,
        size: item.bytes.length,
        kind: "file",
        mimeType: item.mimeType,
        previewKind: "none",
        previewUrl: null,
      }));
    }),
  discardDraftAttachment: (id) => Effect.sync(() => record("discardDraftAttachment", id)),
  resolveSharedFile: (path) =>
    Effect.sync(() => {
      record("resolveSharedFile", path);
      return path === "big.bin"
        ? { path: sharedPath, name: "big.bin", size: ATTACHMENT_LIMITS.fileBytes + 1 }
        : { path: sharedPath, name: "shared.txt", size: readFileSync(sharedPath).length };
    }),
  resolveWorkspaceFile: (agentId, path) =>
    Effect.sync(() => {
      record("resolveWorkspaceFile", agentId, path);
      return path === "big.bin"
        ? { path: workspacePath, name: "big.bin", size: ATTACHMENT_LIMITS.fileBytes + 1, insideWorkspace: true }
        : { path: workspacePath, name: "notes.md", size: readFileSync(workspacePath).length, insideWorkspace: true };
    }),
  resolveLocalWorkspaceFile: (agentId, path) =>
    Effect.sync(() => {
      record("resolveLocalWorkspaceFile", agentId, path);
      return {
        path: workspacePath,
        name: "notes.md",
        size: readFileSync(workspacePath).length,
        insideWorkspace: false,
      };
    }),
  deleteAgent: (agentId) => Effect.sync(() => record("deleteAgent", agentId)),
  // Only `agent-usage-limit-v1` reads the snapshot in this run: a usage limit holds Ada and the hidden Pi.
  getRuntimeSnapshot: () => ({
    agents: [],
    activeTurns: [],
    work: [],
    latestMessages: [],
    attentionComplete: true,
    pendingPrompts: [],
    pendingApprovals: [],
    pendingBrowserTakeovers: [],
    failedTurns: [],
    usageLimits: [
      { agentId: "agent-ada", resetsAt: 1_900_000_000 },
      { agentId: "agent-pi", resetsAt: null },
    ],
    usageLimitedModels: [
      { provider: "claude", model: "claude-sonnet-4-5" },
      { provider: "pi", model: "anthropic/claude-sonnet-4-5" },
    ],
    failedModels: [{ provider: "codex", model: "gpt-5", providerAccountId: "a0123456789abcdef" }],
  }),
  getUsage: unused("getUsage"),
  getAnalytics: unused("getAnalytics"),
  getHostAnalytics: unused("getHostAnalytics"),
  listModels: unused("listModels"),
  sidebarChatIds: unused("sidebarChatIds"),
  listConversationReads: unused("listConversationReads"),
  generateProfile: unused("generateProfile"),
  askSideQuestion: (input) => {
    record("askSideQuestion", input);
    if (input.question === "busy?")
      return Effect.fail(
        new AgentLifecycleFailed({
          operation: "ask side question",
          cause: new Error(sourceText("error.agent.sideQuestionBusy")),
        }),
      );
    return Effect.succeed(`Answer to ${input.question}`);
  },
  saveSkillSuggestion: (input) => {
    record("saveSkillSuggestion", input);
    return Effect.succeed({ saved: input.messageId === "suggestion-1" });
  },
  saveProfile: unused("saveProfile"),
  createAgent: unused("createAgent"),
  committedAgentDuplication: unused("committedAgentDuplication"),
  duplicateAgent: unused("duplicateAgent"),
  commitAgentDuplication: unused("commitAgentDuplication"),
  // Only an exact colour (`agent-colors-v1`), a chat colour (`chat-colors-v1`) or a move at a usage
  // limit (`agent-usage-limit-v1`) reaches this writer in this run. A chat colour change sends
  // `agents-changed`, as the agent service does.
  updateAgent: (input) =>
    Effect.sync(() => {
      record(
        input.leaveUsageLimit
          ? "updateAgentModel"
          : input.chatColor === undefined
            ? "updateAgentColor"
            : "updateAgentChatColor",
        input,
      );
      const target = agents.find((item) => item.id === input.agentId);
      if (!target) throw new Error("Agent not found.");
      if (input.avatarColor === null) delete target.avatarColor;
      else if (input.avatarColor !== undefined) target.avatarColor = input.avatarColor;
      if (input.chatColor === null) delete target.chatColor;
      else if (input.chatColor !== undefined) target.chatColor = input.chatColor;
      if (input.chatColor !== undefined)
        for (const listener of agentEventListeners) listener({ type: "agents-changed", agents });
      return target;
    }),
  getMemorySelection: unused("getMemorySelection"),
  setMemoryInclusion: unused("setMemoryInclusion"),
  listMemories: unused("listMemories"),
  createMemory: unused("createMemory"),
  updateMemory: unused("updateMemory"),
  deleteMemory: unused("deleteMemory"),
  clearMemories: unused("clearMemories"),
  // The released routine routes and `routines-once-v1` read and write the schedule routine records.
  listRoutines: (agentId) =>
    routineRecords
      .filter((routine) => routine.ownerId === agentId && routine.trigger.kind === "schedule")
      .map(agentRoutineOf),
  createRoutine: (input) => {
    record("createRoutine", input);
    const { agentId, schedule, limitPolicy, missedPolicy, runIn, ...fields } = input;
    const id = `routine-new-${routineRecords.length + 1}`;
    const created: OwnedRoutineRecord = {
      id,
      ownerId: agentId,
      ...fields,
      limitPolicy: limitPolicy ?? "wait",
      missedPolicy: missedPolicy ?? "skip",
      runIn: runIn ?? "chat",
      trigger: {
        kind: "schedule",
        id: `trigger-${id}`,
        routineId: id,
        schedule,
        nextRunAt: "2026-12-05T09:00:00.000Z",
        ...routineRecordTimes,
      },
      ...routineRecordTimes,
    };
    routineRecords = [...routineRecords, created];
    return agentRoutineOf(created);
  },
  // A run place change (`routine-run-place-v1`), and each change of `routines-once-v1`.
  updateRoutine: (input, options) => {
    record("updateRoutine", input, options);
    const current = routineRecords.find(
      (routine) => routine.ownerId === input.agentId && routine.id === input.routineId,
    );
    if (current?.trigger.kind !== "schedule") throw new RoutineInputError(sourceText("error.backend.routineGone"));
    const saved: OwnedRoutineRecord = {
      ...current,
      ...routineChanges(input),
      ...(input.runIn ? { runIn: input.runIn } : {}),
      trigger: input.schedule ? { ...current.trigger, schedule: input.schedule } : current.trigger,
    };
    routineRecords = routineRecords.map((routine) => (routine.id === input.routineId ? saved : routine));
    return agentRoutineOf(saved);
  },
  deleteRoutine: unused("deleteRoutine"),
  testRoutine: unused("testRoutine"),
  listRoutineRuns: unused("listRoutineRuns"),
  listChannelMemories: unused("listChannelMemories"),
  createChannelMemory: unused("createChannelMemory"),
  updateChannelMemory: unused("updateChannelMemory"),
  deleteChannelMemory: unused("deleteChannelMemory"),
  clearChannelMemories: unused("clearChannelMemories"),
  listChannelRoutines: (channelId) => channelRoutineRecords.filter((routine) => routine.channelId === channelId),
  createChannelRoutine: (input) => {
    record("createChannelRoutine", input);
    const { channelId, schedule, limitPolicy, missedPolicy, ...fields } = input;
    const id = `channel-routine-new-${channelRoutineRecords.length + 1}`;
    const created: ChannelRoutine = {
      id,
      channelId,
      ...fields,
      limitPolicy: limitPolicy ?? "wait",
      missedPolicy: missedPolicy ?? "skip",
      trigger: {
        id: `trigger-${id}`,
        routineId: id,
        schedule,
        nextRunAt: "2026-12-06T09:00:00.000Z",
        ...routineRecordTimes,
      },
      ...routineRecordTimes,
    };
    channelRoutineRecords = [...channelRoutineRecords, created];
    return created;
  },
  updateChannelRoutine: (input) => {
    record("updateChannelRoutine", input);
    const current = channelRoutineRecords.find(
      (routine) => routine.channelId === input.channelId && routine.id === input.routineId,
    );
    if (!current) throw new RoutineInputError(sourceText("error.backend.routineGone"));
    const saved: ChannelRoutine = {
      ...current,
      ...routineChanges(input),
      trigger: input.schedule ? { ...current.trigger, schedule: input.schedule } : current.trigger,
    };
    channelRoutineRecords = channelRoutineRecords.map((routine) => (routine.id === input.routineId ? saved : routine));
    return saved;
  },
  deleteChannelRoutine: unused("deleteChannelRoutine"),
  testChannelRoutine: unused("testChannelRoutine"),
  listChannelRoutineRuns: unused("listChannelRoutineRuns"),
  setAvatar: unused("setAvatar"),
  resolveAvatar: unused("resolveAvatar"),
  readConversation: unused("readConversation"),
  readConversationFor: unused("readConversationFor"),
  // The chat of each agent shows every message but `message-gone`. A page around a message starts with it.
  readConversationPageFor: (agentId, memberId, anchor, limit, options) => {
    record("readConversationPageFor", agentId, memberId, anchor, limit, options);
    const shown = anchor?.type === "around" && anchor.messageId !== "message-gone";
    return Effect.succeed({
      agentId,
      threadId: `thread-${agentId}`,
      activeTurnId: null,
      revision: 1,
      messages:
        shown && anchor?.type === "around"
          ? [
              {
                id: anchor.messageId,
                author: "assistant",
                text: "Reply",
                createdAt: "2026-11-05T08:00:00.000Z",
                status: "completed",
                // A memory review's skill question, for the skill-learning-v1 projection.
                ...(anchor.messageId === "skill-question"
                  ? { itemType: "skill-suggestion:create", skillSuggestion: { name: "Weekly report" } }
                  : {}),
              },
            ]
          : [],
      references: {},
      pageInfo: { hasOlder: false, olderCursor: null },
    });
  },
  // Ada has one hit in her own chat; Pi has one in his own chat.
  searchConversationMessages: (query, agentId, cursor, limit) => {
    record("searchConversationMessages", query, agentId, cursor, limit);
    const hit = (id: string): ConversationMessage => ({
      id,
      author: "assistant",
      text: `Found ${query}`,
      createdAt: "2026-11-05T08:00:00.000Z",
      status: "completed",
    });
    const results = [
      { agentId: "agent-ada", message: hit("hit-chat") },
      { agentId: "agent-pi", message: hit("hit-pi") },
    ].filter((result) => !agentId || result.agentId === agentId);
    return { results, total: results.length, nextCursor: null };
  },
  searchConversationFiles: unused("searchConversationFiles"),
  markConversationRead: unused("markConversationRead"),
  // The mark moves to the message shown before `fromMessageId`, which this fake names `before-<id>`.
  markConversationUnread: (agentId, memberId, fromMessageId, options) => {
    record("markConversationUnread", agentId, memberId, fromMessageId, options);
    return Effect.succeed({
      unreadCount: 2,
      firstUnreadMessageId: fromMessageId ?? null,
      throughMessageId: fromMessageId ? `before-${fromMessageId}` : null,
    });
  },
  listWorkspaceDirectory: unused("listWorkspaceDirectory"),
  sendMessage: unused("sendMessage"),
  setMessageReaction: unused("setMessageReaction"),
  // A member owns `message-of-<member id>`. `message-gone` is not shown and `message-busy` is in a
  // running turn, as the agent service answers them.
  deleteConversationMessage: (input, access) => {
    record("deleteConversationMessage", input, access);
    if (input.messageId === "message-gone") return Effect.fail(new MessageDeleteRefused({ reason: "not-found" }));
    if (input.messageId === "message-busy") return Effect.fail(new MessageDeleteRefused({ reason: "busy" }));
    if (!access.deleteAny && input.messageId !== `message-of-${access.memberId}`)
      return Effect.fail(new MessageDeleteRefused({ reason: "forbidden" }));
    return Effect.void;
  },
  clearAgentContext: unused("clearAgentContext"),
  // `agent-oc` has work that runs, as the agent service answers it.
  deleteAgentHistory: (agentId) => {
    record("deleteAgentHistory", agentId);
    if (agentId === "agent-oc")
      return Effect.fail(
        new AgentLifecycleFailed({
          operation: "delete agent history",
          cause: new ContextResetBusyError(sourceText("error.agent.waitBeforeDeleteHistory")),
        }),
      );
    return Effect.succeed(undefined);
  },
  // This host has no channel service, so no channel route reaches these.
  clearChannelContext: unused("clearChannelContext"),
  compactChannelContext: unused("compactChannelContext"),
  deleteChannelHistory: unused("deleteChannelHistory"),
  compactAgentContext: (agentId) => {
    record("compactAgentContext", agentId);
    if (agentId === "agent-oc")
      return Effect.fail(
        new AgentLifecycleFailed({
          operation: "compact agent context",
          cause: new ContextCompactRefusedError(sourceText("error.agent.waitBeforeCompactContext")),
        }),
      );
    return Effect.void;
  },
  agentIdForRequest: () => undefined,
  respondToPrompt: unused("respondToPrompt"),
  respondToApproval: unused("respondToApproval"),
  respondToBrowserSecret: (input) => Effect.sync(() => record("respondToBrowserSecret", input)),
  respondToBrowserTakeover: unused("respondToBrowserTakeover"),
};

const mailbox: TeamApiMailbox = {
  resolveAttachment: (id) =>
    Effect.succeed(id === "att-1" ? { path: attachmentPath, mimeType: "text/plain", name: "report one.txt" } : null),
};

// What a member did in the tab while the host recorded: a page, then a click. No step has typed text.
const TEACH_STEPS: ReturnType<TeamApiBrowser["stopTeach"]> = [
  { kind: "page", host: "shop.example", path: "/orders", title: "Orders" },
  { kind: "click", host: "shop.example", path: "/orders", role: "button", name: "Export" },
];

// The holders whose browser control a route gave back, so a session end can be checked.
const releasedHolders: Parameters<TeamApiBrowser["releaseUserControlHeldBy"]>[0][] = [];
const releasedSession = (sessionId: string | undefined) =>
  releasedHolders.some((holder) => holder.kind === "session" && holder.sessionId === sessionId);

const browser: TeamApiBrowser = {
  listTabs: unused("listTabs"),
  getControlState: unused("getControlState"),
  open: unused("open"),
  activate: unused("activate"),
  navigate: unused("navigate"),
  reload: unused("reload"),
  stop: unused("stop"),
  takeUserControl: unused("takeUserControl"),
  releaseUserControl: unused("releaseUserControl"),
  // The holder of a recording is one session of a member.
  startTeach: (tabId, holder) => {
    record("startTeach", tabId, holder.kind, holder.kind === "member" && holder.sessionId.length > 0);
    return Effect.void;
  },
  stopTeach: (tabId, holder, save) => {
    record("stopTeach", tabId, holder, save);
    return save ? TEACH_STEPS : [];
  },
  releaseUserControlHeldBy: (holder) => {
    releasedHolders.push(holder);
  },
  close: unused("close"),
  capturePreview: unused("capturePreview"),
  setVisible: unused("setVisible"),
  getDisplayState: unused("getDisplayState"),
  loadUrl: unused("loadUrl"),
  // Only the browser-profiles tab route asks. `tab-private` holds an administrator's MCP sign-in.
  isPrivate: (tabId) => tabId === "tab-private",
  startView: unused("startView"),
  dispatchViewInput: unused("dispatchViewInput"),
  copyViewSelection: unused("copyViewSelection"),
  importSignIn: unused("importSignIn"),
};

// Account tickets that the fake account service redeems. Anything else is a ticket it refuses.
const accountUsers: Record<string, CentralAuthUser> = {
  "ticket-bob": { id: "account-bob", email: "bob@example.com", name: "Bob", avatarUrl: null },
  "ticket-stranger": { id: "account-stranger", email: "stranger@example.com", name: null, avatarUrl: null },
};
const redeemedServerIds: string[] = [];

// The host's Bitwarden connection: the real service and store, over a fake `bw` that keeps the state
// that the real CLI keeps in its data folder (the server and the sign-in) and records each call.
/** Reversible, and the stored file holds no secret in plain text. */
const fakeCipher = {
  encrypt: (value: string) => Buffer.from(Buffer.from(value, "utf8").toString("hex"), "utf8"),
  decrypt: (value: Buffer) => Buffer.from(value.toString("utf8"), "hex").toString("utf8"),
};
const connectors: TeamApiConnectors = {
  github: {
    status: unused("github.status"),
    pages: unused("github.pages"),
    connect: unused("github.connect"),
    cancel: unused("github.cancel"),
    disconnect: unused("github.disconnect"),
    repositories: unused("github.repositories"),
  },
};
// The host's Vault: the real service and store, over the same reversible cipher.
const vaultFile = join(root, "crewbot-vault-v1.json");
const vault = new VaultService({ store: new VaultStore(vaultFile, fakeCipher), canPersist: () => true });
await Effect.runPromise(vault.load());
const VAULT_PASSWORD = "e2e-vault-password-7f3c";
const VAULT_API_KEY = "e2e-vault-api-key-91d2";
/** A two-step setup key as a site shows it: grouped and in lower case. The host saves it in upper case. */
const VAULT_TWO_STEP_KEY = "e2ev ault twos tepk ey23";
const VAULT_TWO_STEP_SECRET = "E2EVAULTTWOSTEPKEY23";

const store = new TeamStore(join(root, "team.json"));
// The real alert store and member check, over a fixed reading of a nearly full machine.
const machineMetrics = {
  diskUsedBytes: 61 * 1024 ** 3,
  diskFreeBytes: 3 * 1024 ** 3,
  diskTotalBytes: 64 * 1024 ** 3,
  memoryAvailableBytes: 2 * 1024 ** 3,
  memoryTotalBytes: 16 * 1024 ** 3,
  cpuPercent: 37,
  cpuMillicores: 1500,
  checkedAt: "2026-10-27T12:00:00.000Z",
};
const machineAlertStore = new MachineAlertPreferenceStore(join(root, "machine-alerts.json"));
// Codex live voice as the agent service runs it for a member: each start records its owner and
// answers the offer, and the test sends the transcript and the end as the service does.
const liveVoiceListeners = new Set<(event: VoiceLiveEvent, memberId: string | null) => void>();
let liveVoiceStarts = 0;
/** Wakes the test that waits for the host to stop a voice by itself. */
let liveVoiceStopped: (() => void) | null = null;
const liveVoice: TeamApiLiveVoice = {
  startLiveVoice: (input, voice, owner) => {
    record("startLiveVoice", input, voice, owner?.memberId ?? null, owner?.sender?.id ?? null);
    if (input.sdp === "offer-without-sign-in")
      return Effect.fail(
        new AgentLifecycleFailed({
          operation: "startLiveVoice",
          cause: new Error(sourceText("error.voice.live.signIn")),
        }),
      );
    liveVoiceStarts += 1;
    return Effect.succeed({ sessionId: `voice-${liveVoiceStarts}`, sdp: `answer to ${input.sdp}` });
  },
  stopLiveVoice: (sessionId, memberId) =>
    Effect.sync(() => {
      record("stopLiveVoice", sessionId, memberId);
      liveVoiceStopped?.();
    }),
  subscribe: (listener) => {
    liveVoiceListeners.add(listener);
    return () => liveVoiceListeners.delete(listener);
  },
};
// The real memory review store on a temporary file, as the host keeps it.
const memoryReviewFile = join(root, "memory-review.json");
const ROTATED_HOST_KEY = "-----BEGIN PUBLIC KEY-----\nrotated-e2e\n-----END PUBLIC KEY-----\n";
/** The account service refuses the next handover, as when it holds another key for the host. */
let refuseHostKeyRotation = false;
/** The servers that the stand-in of `LocalServers` runs. */
const localServerList: { serverId: string; name: string; published: boolean }[] = [];
const memoryReview = new MemoryReviewPreferenceStore(memoryReviewFile);
// The real GitHub skill reader over a fake GitHub: one public repository, `acme/skills`, with two
// skill folders, a skill folder inside one of them, and a folder with no skill.
const GITHUB_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const GITHUB_SKILL_FILES: Record<string, string> = {
  "skills/pdf/SKILL.md": "---\nname: pdf\ndescription: Read and fill PDF forms.\n---\n\n# PDF\n",
  "skills/pdf/reference.md": "# Reference\n",
  "skills/docx/SKILL.md": "---\nname: docx\ndescription: Write Word documents.\n---\n\n# DOCX\n",
  "skills/docx/nested/SKILL.md": "---\nname: nested\ndescription: A skill inside a skill.\n---\n",
  "docs/guide.md": "# Guide\n",
};
const githubFetches: string[] = [];
const githubReader = githubSkillSource(async (url) => {
  githubFetches.push(url);
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const commit = /^https:\/\/api\.github\.com\/repos\/acme\/skills\/commits\/(HEAD|main)$/u.exec(url);
  if (commit) return json(200, { sha: GITHUB_COMMIT, commit: { committer: { date: "2026-11-01T10:00:00Z" } } });
  if (url === `https://api.github.com/repos/acme/skills/git/trees/${GITHUB_COMMIT}?recursive=1`)
    return json(200, {
      tree: Object.entries(GITHUB_SKILL_FILES).map(([path, text]) => ({ type: "blob", path, size: text.length })),
    });
  const raw = `https://raw.githubusercontent.com/acme/skills/${GITHUB_COMMIT}/`;
  const file = url.startsWith(raw) ? GITHUB_SKILL_FILES[url.slice(raw.length)] : undefined;
  if (file !== undefined) return new Response(file);
  return json(404, { message: "Not Found" });
});
// The host's skill service: the real GitHub read, and an install that records the id it gets.
const githubSkillsAdmin: Pick<
  SkillMarketplaceService,
  "listInstalled" | "install" | "uninstall" | "setEnabled" | "readGithub"
> = {
  readGithub: (link) =>
    githubReader.read(link).pipe(Effect.mapError((error) => new SkillMarketplaceFailure({ cause: error.cause }))),
  listInstalled: () => Effect.succeed([]),
  install: (input) =>
    Effect.sync(() => {
      record("installSkill", input);
      return {
        skillId: input.skillId,
        slug: "pdf",
        name: "pdf",
        installedVersion: 1,
        availableVersion: 1,
        state: "installed" as const,
      };
    }),
  uninstall: (input) => Effect.sync(() => record("uninstallSkill", input)),
  setEnabled: () => Effect.die(new Error("Not used.")),
};

// The real skill learning store on a temporary file, as the host keeps it.
const skillLearningFile = join(root, "skill-learning.json");
const skillLearning = new SkillLearningPreferenceStore(skillLearningFile);
// The real browsing memory store on a temporary file, as the host keeps it.
const browsingMemoryFile = join(root, "browsing-memory.json");
const browsingMemory = new BrowsingMemoryPreferenceStore(browsingMemoryFile);
// The real store of the levels that each member chose for each agent, on a temporary file.
const agentLevelsFile = join(root, "agent-notification-levels.json");
const agentLevels = new AgentNotificationLevelStore(agentLevelsFile);
// The real store of the chats that each member pinned, on a temporary file.
const sidebarPinsFile = join(root, "sidebar-pins.json");
const sidebarPinStore = new SidebarPinStore(sidebarPinsFile);
// The host's endpoints in memory. The one on Pi has a header and a context window that stay on the host.
let customEndpoints: CustomProviderSummary[] = [
  {
    id: "spark",
    name: "DGX Spark",
    baseUrl: "http://spark.local:8080/v1",
    hasApiKey: false,
    headerNames: ["X-Tenant"],
    models: [{ id: "qwen3-coder", name: "Qwen3 Coder", contextWindow: 131072 }],
    harness: "pi",
  },
];
const customEndpointResult = (): CustomProviderResult => ({ providers: customEndpoints, restart: "not-running" });
// The host's custom agents in memory. An environment value stays here; a summary names the variable only.
let customAgentList: CustomAgentSummary[] = [
  {
    id: "goose",
    name: "Goose",
    command: "goose",
    args: ["acp"],
    envNames: ["GOOSE_PROVIDER"],
    usagePrompt: null,
    resolvedCommand: "/usr/local/bin/goose",
  },
];
const customAgentResult = (): CustomAgentResult => ({ agents: customAgentList, restart: "not-running" });
const readMachine = () =>
  Effect.sync(() => {
    record("machineMetrics");
    return machineMetrics;
  });
const machine = new MachineAlertMonitor({
  read: readMachine,
  display: readMachine,
  store: machineAlertStore,
  members: () => store.listMembers(),
  onError: (message) => logged.push(message),
});
const database = new CrewBotDatabase(join(root, "user-data"));
let server: TeamApiServer | null = null;
let channelHost: TeamApiServer | null = null;
let channelService: ChannelService | null = null;

try {
  await runCauseEffect(store.initialize());
  const OWNER_PASSWORD = "owner-password-e2e";
  await runCauseEffect(store.configure("E2E Server", "owner", OWNER_PASSWORD));
  await runCauseEffect(database.initialize());
  const owner = await runCauseEffect(store.login("owner", OWNER_PASSWORD));
  const serverId = store.getIdentity()?.serverId;
  assert.ok(serverId, "The team store has no identity after configure.");

  // The real profile service over the test database. The host's open profile tabs are one list.
  const profileTabs: { tabId: string; tabSession: BrowserTabSession }[] = [];
  const inSession = (left: BrowserTabSession, right: BrowserTabSession) =>
    left.kind === "profile" && right.kind === "profile"
      ? left.profileId === right.profileId
      : left.kind === "agent" && right.kind === "agent" && left.key === right.key;
  const browserProfiles = createBrowserProfileService({
    store: new BrowserProfileStore(database),
    proxies: new BrowserProxyStore(database),
    // The script saves no proxy password, so the cipher only has to exist.
    cipher: { canPersist: () => true, encrypt: (value) => Buffer.from(value, "utf8") },
    agents: {
      listAgents: () => agents,
      updateAgent: (input) =>
        Effect.sync(() => {
          record("updateAgentBrowserProfile", input);
          const target = agents.find((item) => item.id === input.agentId);
          if (!target) throw new Error("Agent not found.");
          if (typeof input.browserProfileId === "string") target.browserProfileId = input.browserProfileId;
          else if (input.ownBrowserSession !== undefined) {
            delete target.browserProfileId;
            target.ownBrowserSession = input.ownBrowserSession;
          }
          return target;
        }),
    },
    browser: {
      tabIdsInSession: (tabSession) =>
        profileTabs.filter((tab) => inSession(tab.tabSession, tabSession)).map((tab) => tab.tabId),
      listTabSessions: () => profileTabs.map((tab) => ({ ...tab })),
      close: (tabId) =>
        Effect.sync(() => {
          record("closeProfileTab", tabId);
          profileTabs.splice(
            profileTabs.findIndex((tab) => tab.tabId === tabId),
            1,
          );
        }),
      proxyFailure: () => null,
      forgetProxyFailure: () => undefined,
      clearTabSession: (tabSession) => Effect.sync(() => record("clearTabSession", tabSession)),
      releaseProfileProxy: () => Effect.void,
    },
  });

  await Effect.runPromise(libraryStore.initialize());
  server = new TeamApiServer({
    appVersion: APP_VERSION,
    libraryFolders,
    store,
    agents: fakeAgents,
    agentAccess,
    mailbox,
    browser,
    chat: new TeamChatStore(database),
    // The real host-settings service, over an agent writer that records each change.
    admin: {
      skills: githubSkillsAdmin,
      customAgents: {
        list: () => Effect.succeed(customAgentList),
        save: (input) =>
          Effect.sync(() => {
            record("saveCustomAgent", input.id, input.env);
            const { env, ...agent } = input;
            customAgentList = [
              ...customAgentList.filter((saved) => saved.id !== input.id),
              { ...agent, envNames: env.map(({ name }) => name), resolvedCommand: null },
            ];
            return customAgentResult();
          }),
        remove: (id) =>
          Effect.sync(() => {
            customAgentList = customAgentList.filter((saved) => saved.id !== id);
            return customAgentResult();
          }),
      },
      // The real folder checks on temporary folders, over an agent writer that records each change.
      folders: createAgentFolders({
        service: {
          listAgents: () => agents,
          sharedRoot: join(root, "crew bot", "Shared"),
          updateAgent: (input) =>
            Effect.sync(() => {
              record("updateAgentFolders", input);
              const target = agents.find((item) => item.id === input.agentId);
              if (!target) throw new Error("Agent not found.");
              if (input.additionalFolders) target.additionalFolders = input.additionalFolders;
              if (input.excludedFolders) target.excludedFolders = input.excludedFolders;
              return target;
            }),
        },
        userDataPath: join(root, "user-data"),
      }),
      // The real instruction file in a temporary workspace, over an agent that records each save.
      instructions: createAgentInstructionsFiles({
        listAgents: () => agents,
        instructionsSaving: (agentId, text) => {
          record("instructionsSaving", agentId, text);
          return (written) => record("instructionsSaved", agentId, written);
        },
      }),
      agentHost: createAgentHostSettings({
        agents: {
          listAgents: () => agents,
          updateAgent: (input) =>
            Effect.sync(() => {
              record("updateAgent", input);
              const target = agents.find((item) => item.id === input.agentId);
              if (!target) throw new Error("Agent not found.");
              if (input.backupModels === null) delete target.backupModels;
              else if (input.backupModels) target.backupModels = input.backupModels;
              if (input.allowNewChat === null) delete target.allowNewChat;
              else if (input.allowNewChat !== undefined) target.allowNewChat = input.allowNewChat;
              if (input.quickAcknowledgement === null) delete target.quickAcknowledgement;
              else if (input.quickAcknowledgement !== undefined)
                target.quickAcknowledgement = input.quickAcknowledgement;
              if (input.fastMode !== undefined) {
                target.fastMode = input.fastMode;
                // As the agent store: a `fastMode` change without `ultrafast: true` turns Ultrafast off.
                if (input.fastMode && input.ultrafast) target.ultrafast = true;
                else delete target.ultrafast;
              }
              return target;
            }),
          listModels: () => FAST_MODE_MODELS,
        },
        busyMessageMode: { get: () => ({ mode: "queue" }) },
        agentDefaults: { get: () => DEFAULT_AGENT_DEFAULTS },
      }),
      // The real preference files in the temporary folder, over agents that record each write.
      agentDefaults: createAgentDefaultsSettings({
        agents: {
          listAgents: () => agents,
          updateAgent: (input) =>
            Effect.sync(() => {
              record("updateAgent", input);
              const target = agents.find((item) => item.id === input.agentId);
              if (!target) throw new Error("Agent not found.");
              if (input.allowAutomation === null) delete target.allowAutomation;
              else if (input.allowAutomation !== undefined) target.allowAutomation = input.allowAutomation;
              if (input.busyMessageMode === null) delete target.busyMessageMode;
              else if (input.busyMessageMode !== undefined) target.busyMessageMode = input.busyMessageMode;
              return target;
            }),
          agentDefaultsChanged: (previous) => record("agentDefaultsChanged", previous),
        },
        agentDefaults: agentDefaultsPreferences,
        busyMessageMode: busyMessageModePreferences,
      }),
      memoryReview,
      skillLearning,
      browsingMemory,
      // A stand-in for `HostService.rotateIdentityKey`; `host-key-rotation-e2e.ts` checks the real
      // signing. This checks the gate and that a refused request never reaches the host.
      hostKey: {
        rotate: () =>
          refuseHostKeyRotation
            ? Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.host.keyRotationRefused")) }))
            : Effect.sync(() => {
                record("rotateHostKey");
                return { publicKey: ROTATED_HOST_KEY };
              }),
      },
      // A stand-in for the server-mode restart, which closes the app under its service manager. This
      // checks the gate and that a refused request never reaches the host.
      restart: { request: (memberId) => record("restartHost", memberId) },
      turnLimits: hostTurnLimits,
      // A stand-in for `LocalServers`; `local-servers-e2e.ts` starts real children. This checks the gate
      // and the wire, and that a refused request never reaches the desktop app.
      localServers: {
        list: () => Effect.sync(() => ({ servers: [...localServerList], limit: 5 })),
        create: (name) =>
          name.trim().length < INPUT_LIMITS.serverNameMin
            ? Effect.fail(
                new RemoteWorkflowError({
                  cause: new Error(
                    sourceText("error.team.serverNameLength", {
                      min: INPUT_LIMITS.serverNameMin,
                      max: INPUT_LIMITS.serverName,
                    }),
                  ),
                }),
              )
            : Effect.sync(() => {
                record("createLocalServer", name);
                const server = { serverId: `local-server-${localServerList.length + 1}`, name, published: true };
                localServerList.push(server);
                return server;
              }),
        delete: (serverId) =>
          Effect.suspend(() => {
            const index = localServerList.findIndex((server) => server.serverId === serverId);
            if (index < 0)
              return Effect.fail(
                new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.localServerNotFound")) }),
              );
            record("deleteLocalServer", serverId);
            localServerList.splice(index, 1);
            return Effect.void;
          }),
      },
      // The setup file in memory. The host writes it and tells the agent service, as `saveSetup` does.
      defaultProvider: {
        get: () => Effect.sync(() => providerDefault),
        set: (input) =>
          Effect.sync(() => {
            record("setDefaultProvider", input);
            providerDefault = { provider: input.preferredProvider, model: input.preferredModel };
            return providerDefault;
          }),
      },
      // A routine results service over one agent routine. The host's own name of the connection wins.
      routineResults: {
        options: () => Effect.succeed(routineResultOptions),
        destination: (input) =>
          input.agentId === "agent-ada" && input.routineId === "routine-ada"
            ? Effect.succeed(routineDestination)
            : Effect.fail({ cause: new RoutineResultError(sourceText("error.backend.routineGone")) }),
        setDestination: (input) =>
          Effect.suspend(() => {
            record("setRoutineResultDestination", input);
            if (input.agentId !== "agent-ada" || input.routineId !== "routine-ada")
              return Effect.fail({ cause: new RoutineResultError(sourceText("error.backend.routineGone")) });
            routineDestination = input.destination
              ? { ...input.destination, platform: "feishu", connectionName: "Acme" }
              : null;
            return Effect.succeed(routineDestination);
          }),
      },
      // The real switch over a file of the test folder; a change records the provider status event.
      claudeUserSetup: claudeUserSetupControl(
        createClaudeUserSetupPreferenceStore(join(root, "claude-user-setup.json")),
        () => record("claudeUserSetupChanged"),
      ),
      // The real size over a file of the test folder; a change records the provider status event.
      claudeCompactWindow: claudeCompactWindowControl(
        createClaudeCompactWindowPreferenceStore(join(root, "claude-compact-window.json")),
        () => record("claudeCompactWindowChanged"),
      ),
      // The host's scan: one model server, one agent, and a model list that echoes no key.
      providerDetection: {
        detection: {
          scanModelServers: () =>
            Effect.sync(() => {
              record("scanModelServers");
              return [DETECTED_SERVER];
            }),
          scanAgents: () =>
            Effect.sync(() => {
              record("scanAgents");
              return [DETECTED_AGENT];
            }),
          discoverModels: (input) =>
            Effect.sync(() => {
              record("discoverModels", input);
              return { models: [{ id: "llama3" }] };
            }),
        },
        settings: {
          get: () => detectionSettings,
          set: (next) =>
            Effect.sync(() => {
              record("setDetectionSettings", next);
              detectionSettings = next;
              return detectionSettings;
            }),
        },
      },
      // The run command of the agent service: Local scripts on for Ada only, one routine.
      routineRunCommand: {
        listAgents: () => agents,
        automationRunCommand: (input) => {
          record("automationRunCommand", input);
          if (input.agentId !== "agent-ada") throw new Error(sourceText("error.agent.automationOff"));
          if (input.routineId !== "routine-ada") throw new Error(sourceText("error.backend.routineGone"));
          return `crewbot-run ${input.agentId} ${input.routineId}`;
        },
      },
      // A credential store in memory. The service runs the change as the host's does.
      providers: {
        service: {
          startProviderCodeLogin: unused("providers.startProviderCodeLogin"),
          submitProviderCodeLogin: unused("providers.submitProviderCodeLogin"),
          cancelProviderCodeLogin: unused("providers.cancelProviderCodeLogin"),
          changeProviderCredential: (provider, change) => {
            record("changeProviderCredential", provider);
            return change().pipe(Effect.as(NO_STATUS));
          },
          clearProviderCredential: (_provider, change) => change().pipe(Effect.as(NO_STATUS)),
          // Codex keeps the key in its own login, so the host passes it to the CLI, not to the key store.
          signInCodexWithApiKey: (key) =>
            Effect.sync(() => {
              record("signInCodexWithApiKey", key);
              codexOnKey = true;
              return NO_STATUS;
            }),
          // The released status routes drop `apiKeyInUse`, so `apiKeyState` reads it here for Codex.
          getStatus: () => providerStatus(),
          setProviderOn: (provider, on) => {
            record("setProviderOn", `${provider}:${on}`);
            if (!on && provider === "claude")
              return Effect.fail(
                new AgentLifecycleFailed({
                  operation: "setProviderOn",
                  cause: new Error(sourceText("error.provider.inUse", { provider: "Claude" })),
                }),
              );
            return Effect.sync(() => {
              if (on) offProviders.delete(provider);
              else offProviders.add(provider);
              return providerStatus();
            });
          },
        },
        credentials: {
          status: (provider) => (providerKeys.has(provider) ? "saved" : "missing"),
          set: (provider, key) =>
            Effect.sync(() => {
              record("setProviderKey", provider, key);
              providerKeys.add(provider);
            }),
          clear: (provider) =>
            Effect.sync(() => {
              record("clearProviderKey", provider);
              providerKeys.delete(provider);
            }),
        },
        runtimes: {
          getStatus: unused("providers.runtimes.getStatus"),
          download: unused("providers.runtimes.download"),
          cancel: unused("providers.runtimes.cancel"),
          checkForUpdates: unused("providers.runtimes.checkForUpdates"),
          // Pi is ready for DeepSeek. For Inception it is still to come.
          startKeyProviderCli: (provider) =>
            Effect.sync(() => {
              record("startKeyProviderCli", provider);
              return provider === "inception";
            }),
        },
        customProviders: {
          list: () => customEndpoints,
          save: (input) =>
            Effect.sync(() => {
              record("saveCustomProvider", input.id, input.harness);
              const { apiKey, headers, harness, ...endpoint } = input;
              customEndpoints = [
                ...customEndpoints,
                {
                  ...endpoint,
                  hasApiKey: apiKey !== null,
                  headerNames: headers.map(({ name }) => name),
                  harness: harness ?? "opencode",
                },
              ];
              return customEndpointResult();
            }),
          // Records the input that the route gives to the merge, which the real changes run.
          peerUpdate: (input) =>
            Effect.sync(() => {
              record("peerUpdateCustomProvider", input);
              customEndpoints = customEndpoints.map((endpoint) =>
                endpoint.id === input.id ? { ...endpoint, name: input.name } : endpoint,
              );
              return customEndpointResult();
            }),
          remove: (id) =>
            Effect.sync(() => {
              customEndpoints = customEndpoints.filter((endpoint) => endpoint.id !== id);
              return customEndpointResult();
            }),
        },
        pasteSignIn: false,
      },
    },
    connectors,
    vault,
    browserProfiles,
    machine,
    // The host lists what an adopted program reported, with the command line already redacted.
    backgroundProcesses: {
      list: () =>
        Effect.sync(() => {
          record("listBackgroundProcesses");
          return [
            {
              id: "4242-1700000000",
              pid: 4242,
              command: `node server.js --token [redacted] ${"x".repeat(BACKGROUND_PROCESS_COMMAND_LIMIT)}`,
              startedAt: 1_700_000_000_000,
              ports: [5173],
              agentId: "agent-ada",
            },
          ];
        }),
      stop: (id) => Effect.sync(() => record("stopBackgroundProcess", id)),
    },
    liveVoice,
    // The disk of the host answers here, and the host scan and a file delete for the Library folders
    // check; clearing a cache is not part of this run.
    storage: {
      usage: (input) =>
        Effect.sync(() => {
          record("storageUsage", input);
          return libraryScan();
        }),
      deleteFile: (fileId) =>
        Effect.sync(() => {
          record("deleteStoredFile", fileId);
          libraryHostFiles.delete(fileId);
          return undefined;
        }),
      clear: unused("storage.clear"),
      disk: () =>
        Effect.sync(() => {
          record("disk");
          return { freeBytes: 2 * 1024 ** 3, totalBytes: 64 * 1024 ** 3 };
        }),
      // As a hosted server: the host measures the files of its user (`du`) for the plan storage.
      diskUse: () =>
        Effect.sync(() => {
          record("diskUse");
          return { freeBytes: 2 * 1024 ** 3, totalBytes: 64 * 1024 ** 3, userBytes: 5 * 1024 ** 3 };
        }),
    },
    // The real host service over a fake status: only the models and pool routes run in this run.
    providerAccounts: new ProviderAccountsHost({
      service: {
        getStatus: accountModelsStatus,
        // As the backend: an unknown account is dropped, and the pool uses its first account that is not left out.
        setProviderAccountPool: (provider, enabled, leftOut) =>
          Effect.sync(() => {
            record("setProviderAccountPool", { provider, enabled, leftOut });
            const known = ["default", ULTRA_ACCOUNT, FREE_ACCOUNT];
            const out = leftOut.filter((id) => known.includes(id));
            antigravityPool = enabled
              ? { leftOut: out, inUse: known.find((id) => !out.includes(id)) ?? null }
              : undefined;
            return accountModelsStatus();
          }),
        getProviderAccountUsage: unused("providerAccounts.getProviderAccountUsage"),
        listAgents: () => [],
        updateAgent: unused("providerAccounts.updateAgent"),
        signInProviderAccountOnHost: unused("providerAccounts.signInProviderAccountOnHost"),
        renameProviderAccount: unused("providerAccounts.renameProviderAccount"),
        removeProviderAccount: unused("providerAccounts.removeProviderAccount"),
      },
      browser: {
        openPrivate: unused("providerAccounts.openPrivate"),
        privateTab: unused("providerAccounts.privateTab"),
        close: unused("providerAccounts.close"),
      },
    }),
    // The host's own sign-in has two usage reset credits; a reset spends one.
    providerUsageResets: {
      providerUsageResets: (provider) =>
        Effect.sync(() => {
          record("providerUsageResets", provider);
          return [{ provider, accountId: "default", available: 2 }];
        }),
      resetProviderUsage: (provider, accountId) =>
        Effect.sync(() => {
          record("resetProviderUsage", { provider, accountId });
          return "reset" as const;
        }),
    },
    sidebarPins: {
      snapshot: (memberId, hiddenIds) => sidebarPinStore.snapshot(memberId, hiddenIds),
      set: (memberId, items, hiddenIds) => sidebarPinStore.set(memberId, items, hiddenIds),
      seed: (memberId, items, hiddenIds) => sidebarPinStore.seed(memberId, items, hiddenIds),
      subscribe: (listener) => sidebarPinStore.subscribe(listener),
    },
    agentNotificationLevels: {
      snapshot: (memberId, hiddenIds) => agentLevels.snapshot(memberId, hiddenIds),
      set: (memberId, input) => agentLevels.set(memberId, input),
      setServer: (memberId, level) => agentLevels.setServer(memberId, level),
      subscribe: (listener) => agentLevels.subscribe(listener),
    },
    hiddenAgents: {
      listHiddenAgents: () => hidden,
      setAgentHidden: (input) =>
        Effect.sync(() => {
          record("setAgentHidden", input);
          const others = hidden.agents.filter((entry) => entry.agentId !== input.agentId);
          hidden = {
            agents: input.hidden
              ? [...others, { agentId: input.agentId, hiddenAt: new Date(clock).toISOString() }]
              : others,
          };
          return hidden;
        }),
    },
    redeemCentralTicket: (ticket, id) =>
      Effect.sync(() => {
        redeemedServerIds.push(id);
        return accountUsers[ticket] ?? null;
      }),
    now: () => clock,
    logger: createCrewBotLogger("team-api-e2e", (line) => logged.push(line)),
  });
  const port = await Effect.runPromise(server.start());
  const base = `http://127.0.0.1:${port}`;

  function protocolHeaders(options: CallOptions): Record<string, string> {
    const protocol = options.protocol === undefined ? 7 : options.protocol;
    return {
      ...(protocol === null
        ? {}
        : {
            [TEAM_PROTOCOL_VERSION_HEADER]: String(protocol),
            [TEAM_APP_VERSION_HEADER]: APP_VERSION,
            [TEAM_CAPABILITIES_HEADER]: (
              options.capabilities ?? [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY]
            ).join(","),
          }),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...options.headers,
    };
  }

  async function call(method: string, path: string, options: CallOptions = {}): Promise<Reply> {
    const headers = protocolHeaders(options);
    let body: string | Uint8Array<ArrayBuffer> | null = null;
    if (options.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.json);
    } else if (options.bytes) body = options.bytes;
    const response = await fetch(`${options.base ?? base}${path}`, { method, headers, body });
    const text = await response.text();
    let parsed: Json = null;
    if (response.headers.get("content-type")?.startsWith("application/json")) parsed = parseJson(text);
    return { status: response.status, body: parsed, text, headers: response.headers };
  }

  /** One raw request with a declared length, for the body limits that `fetch` cannot reach. */
  function rawCall(
    path: string,
    token: string,
    contentLength: number,
    body: Uint8Array | null,
    options: CallOptions = {},
  ): Promise<ReplySummary> {
    return new Promise((resolveCall, rejectCall) => {
      const request = httpRequest(
        {
          host: "127.0.0.1",
          port,
          method: "POST",
          path,
          headers: {
            ...protocolHeaders({ ...options, token }),
            "Content-Type": "application/octet-stream",
            "Content-Length": String(contentLength),
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () => {
            request.destroy();
            const text = Buffer.concat(chunks).toString("utf8");
            resolveCall({ status: response.statusCode ?? 0, body: text ? parseJson(text) : null });
          });
        },
      );
      request.on("error", rejectCall);
      if (body) request.end(body);
      else request.flushHeaders();
    });
  }

  function errorIs(reply: Reply, status: number, message: string): boolean {
    return reply.status === status && field(reply.body, "error") === message;
  }

  function summary(reply: Reply): ReplySummary {
    return { status: reply.status, body: reply.body ?? reply.text.slice(0, 200) };
  }

  // ---- Protocol gate ----
  {
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: null });
    check(
      "compatibility answers without protocol headers and names the supported range",
      compatibility.status === 200 &&
        field(compatibility.body, "protocol", "minimum") === 1 &&
        field(compatibility.body, "protocol", "maximum") === TEAM_PROTOCOL_V9,
      summary(compatibility),
    );
    const noHeaders = await call("GET", TEAM_API_ROUTES.identity, { protocol: null });
    check(
      "a request without protocol headers gets 426 client_update_required",
      noHeaders.status === 426 && field(noHeaders.body, "code") === "client_update_required",
      summary(noHeaders),
    );
    const badHeader = await call("GET", TEAM_API_ROUTES.identity, {
      headers: { [TEAM_PROTOCOL_VERSION_HEADER]: "7.5" },
    });
    check(
      "a protocol header that is not an integer gets 400 protocol_error",
      badHeader.status === 400 && field(badHeader.body, "code") === "protocol_error",
      summary(badHeader),
    );
    const newer = await call("GET", TEAM_API_ROUTES.identity, { protocol: TEAM_PROTOCOL_V9 + 1 });
    check(
      "a newer protocol gets 426 host_update_required with the client version",
      newer.status === 426 &&
        field(newer.body, "code") === "host_update_required" &&
        field(newer.body, "client", "protocol") === TEAM_PROTOCOL_V9 + 1,
      summary(newer),
    );
    const zero = await call("GET", TEAM_API_ROUTES.identity, { protocol: 0 });
    check(
      "protocol 0 is not a valid protocol header and gets 400 protocol_error",
      zero.status === 400 && field(zero.body, "code") === "protocol_error",
      summary(zero),
    );
    const identity = await call("GET", TEAM_API_ROUTES.identity);
    check(
      "identity answers without a token and names this server",
      identity.status === 200 && field(identity.body, "serverId") === serverId,
      summary(identity),
    );
  }

  // ---- Join with an invitation and with an account ticket ----
  const adminInvite = await runCauseEffect(store.createInvite("admin"));
  const memberInvite = await runCauseEffect(store.createInvite("member"));
  const ADA_PASSWORD = "ada-password-e2e-1";
  const adaJoin = await call("POST", TEAM_API_ROUTES.join.server, {
    json: { inviteToken: adminInvite.token, username: "ada", password: ADA_PASSWORD },
  });
  const adaToken = field(adaJoin.body, "sessionToken");
  const adaId = field(adaJoin.body, "member", "id");
  check(
    "join with an admin invitation gives 201 and an admin session",
    adaJoin.status === 201 && typeof adaToken === "string" && field(adaJoin.body, "member", "role") === "admin",
    { status: adaJoin.status, role: field(adaJoin.body, "member", "role") },
  );
  assert.ok(typeof adaToken === "string" && typeof adaId === "string", "ada did not join.");

  const reuse = await call("POST", TEAM_API_ROUTES.join.server, {
    json: { inviteToken: adminInvite.token, username: "ada2", password: ADA_PASSWORD },
  });
  check(
    "a used invitation is refused with inviteInvalid",
    errorIs(reuse, 400, sourceText("error.team.inviteInvalid")),
    summary(reuse),
  );

  const unknownTicket = await call("POST", TEAM_API_ROUTES.join.account, {
    json: { inviteToken: memberInvite.token, accountTicket: "ticket-unknown" },
  });
  check(
    "join with a ticket that the account service refuses gives 401 signInRequired",
    errorIs(unknownTicket, 401, sourceText("error.team.signInRequired")),
    summary(unknownTicket),
  );
  const bobJoin = await call("POST", TEAM_API_ROUTES.join.account, {
    json: { inviteToken: memberInvite.token, accountTicket: "ticket-bob" },
  });
  const bobToken = field(bobJoin.body, "sessionToken");
  const bobId = field(bobJoin.body, "member", "id");
  check(
    "join with an account ticket gives 201 and a member with the account email",
    bobJoin.status === 201 &&
      field(bobJoin.body, "member", "role") === "member" &&
      field(bobJoin.body, "member", "email") === "bob@example.com",
    { status: bobJoin.status, role: field(bobJoin.body, "member", "role") },
  );
  check(
    "the ticket is redeemed for this server only",
    redeemedServerIds.length > 0 && redeemedServerIds.every((id) => id === serverId),
    { redeemedServerIds, serverId },
  );
  assert.ok(typeof bobToken === "string" && typeof bobId === "string", "bob did not join.");

  const seatInvite = await runCauseEffect(store.createInvite("member"));
  const fourth = await call("POST", TEAM_API_ROUTES.join.server, {
    json: { inviteToken: seatInvite.token, username: "carol", password: "carol-password-e2e" },
  });
  check(
    "a fourth member is refused with memberLimit",
    errorIs(fourth, 400, sourceText("error.team.memberLimit", { limit: 3 })) && store.listMembers().length === 3,
    summary(fourth),
  );

  // ---- Sign-in, rate limit, account sign-in, logout ----
  {
    const results: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await call("POST", TEAM_API_ROUTES.auth.login, {
        json: { username: "owner", password: "not-the-owner-password" },
      });
      results.push(wrong.status);
    }
    const blocked = await call("POST", TEAM_API_ROUTES.auth.login, {
      json: { username: "owner", password: OWNER_PASSWORD },
    });
    check(
      "five wrong passwords give loginIncorrect, then the correct password gets 429",
      results.every((status) => status === 400) &&
        errorIs(blocked, 429, sourceText("error.team.tooManySignInAttempts")) &&
        field(blocked.body, "sessionToken") === undefined,
      { results, blocked: summary(blocked) },
    );
    const otherUser = await call("POST", TEAM_API_ROUTES.auth.login, {
      json: { username: "ada", password: ADA_PASSWORD },
    });
    check(
      "the limit of one user name does not block another user name",
      otherUser.status === 200 && typeof field(otherUser.body, "sessionToken") === "string",
      { status: otherUser.status },
    );
    clock += 15 * 60 * 1_000 + 1;
    const afterWindow = await call("POST", TEAM_API_ROUTES.auth.login, {
      json: { username: "owner", password: OWNER_PASSWORD },
    });
    check(
      "after the 15 minute window the owner signs in again",
      afterWindow.status === 200 && field(afterWindow.body, "member", "role") === "owner",
      { status: afterWindow.status },
    );

    const adaSecond = field(otherUser.body, "sessionToken");
    assert.ok(typeof adaSecond === "string", "ada has no second session.");
    const adaSecondSession = store.authenticateSession(adaSecond)?.sessionId;
    const logout = await call("POST", TEAM_API_ROUTES.auth.logout, { token: adaSecond, json: {} });
    const afterLogout = await call("GET", TEAM_API_ROUTES.me, { token: adaSecond });
    const firstStill = await call("GET", TEAM_API_ROUTES.me, { token: adaToken });
    check(
      "logout ends only that session and gives back the browser control of that session",
      logout.status === 204 &&
        errorIs(afterLogout, 401, sourceText("error.team.authenticationRequired")) &&
        firstStill.status === 200 &&
        releasedSession(adaSecondSession),
      {
        logout: logout.status,
        afterLogout: afterLogout.status,
        firstStill: firstStill.status,
        released: releasedSession(adaSecondSession),
      },
    );
  }

  const bobSessionsBefore = new Set(store.listSessions().map((session) => session.id));
  const accountLogin = await call("POST", TEAM_API_ROUTES.auth.account, { json: { accountTicket: "ticket-bob" } });
  const bobSecond = field(accountLogin.body, "sessionToken");
  check(
    "account sign-in with a member ticket gives a session for that member",
    accountLogin.status === 200 && field(accountLogin.body, "member", "id") === bobId && typeof bobSecond === "string",
    { status: accountLogin.status },
  );
  assert.ok(typeof bobSecond === "string", "bob has no account session.");
  const bobSecondSession = store
    .listSessions()
    .find((session) => !bobSessionsBefore.has(session.id) && session.memberId === bobId);
  const stranger = await call("POST", TEAM_API_ROUTES.auth.account, { json: { accountTicket: "ticket-stranger" } });
  check(
    "account sign-in for an account that is not a member gives accountNotMember",
    errorIs(stranger, 400, sourceText("error.team.accountNotMember")) &&
      field(stranger.body, "sessionToken") === undefined,
    summary(stranger),
  );
  const refusedTicket = await call("POST", TEAM_API_ROUTES.auth.account, { json: { accountTicket: "ticket-unknown" } });
  check(
    "account sign-in with a refused ticket gives 401 signInRequired",
    errorIs(refusedTicket, 401, sourceText("error.team.signInRequired")),
    summary(refusedTicket),
  );

  // ---- Auth gate ----
  {
    const required = sourceText("error.team.authenticationRequired");
    const noToken = await call("GET", TEAM_API_ROUTES.me);
    const unknownPath = await call("GET", "/v1/no-such-route");
    const shortToken = await call("GET", TEAM_API_ROUTES.me, { headers: { Authorization: "Bearer short" } });
    const unknownToken = await call("GET", TEAM_API_ROUTES.me, { token: "A".repeat(43) });
    const basic = await call("GET", TEAM_API_ROUTES.me, { headers: { Authorization: `Basic ${bobToken}` } });
    check(
      "no token, a malformed token, an unknown token and a non-bearer scheme all get 401",
      [noToken, shortToken, unknownToken, basic].every((reply) => errorIs(reply, 401, required)),
      [noToken, shortToken, unknownToken, basic].map((reply) => reply.status),
    );
    check(
      "an unknown route without a token gets 401, not 404",
      errorIs(unknownPath, 401, required),
      summary(unknownPath),
    );
    const me = await call("GET", TEAM_API_ROUTES.me, { token: bobToken });
    check(
      "me returns the caller and no credential fields",
      me.status === 200 &&
        field(me.body, "id") === bobId &&
        field(me.body, "role") === "member" &&
        !/password|salt|hash|token/iu.test(objectKeys(me.body).join(",")),
      summary(me),
    );
    const notFound = await call("GET", "/v1/no-such-route", { token: bobToken });
    const wrongMethod = await call("PUT", TEAM_API_ROUTES.me, { token: bobToken, json: {} });
    check(
      "an unknown route and a wrong method with a token get 404 routeNotFound",
      errorIs(notFound, 404, sourceText("error.team.routeNotFound")) &&
        errorIs(wrongMethod, 404, sourceText("error.team.routeNotFound")),
      { notFound: notFound.status, wrongMethod: wrongMethod.status },
    );
    const events = await call("GET", TEAM_API_ROUTES.events, { token: bobToken });
    const remoteMac = await call("GET", TEAM_API_ROUTES.host.remoteMac, { token: bobToken });
    check(
      "events over HTTP and the removed host route get 426",
      events.status === 426 &&
        errorIs(remoteMac, 426, sourceText("error.team.updateRequired")) &&
        field(remoteMac.body, "code") === "protocol_mismatch",
      [summary(events), summary(remoteMac)],
    );
  }

  // ---- Admin-only routes: a member is refused and nothing changes ----
  {
    const adminRequired = sourceText("error.team.adminRequired");
    const membersBefore = JSON.stringify(store.listMembers());
    const invitesBefore = store.listInvites().length;
    const sessionsBefore = store.listSessions().length;
    const ownerSession = store.authenticateSession(owner.sessionToken)?.sessionId ?? "";
    const memberAttempts = [
      await call("GET", TEAM_API_ROUTES.team.members, { token: bobToken }),
      await call("PATCH", TEAM_API_ROUTES.team.member(adaId), { token: bobToken, json: { disabled: true } }),
      await call("DELETE", TEAM_API_ROUTES.team.member(adaId), { token: bobToken }),
      await call("POST", TEAM_API_ROUTES.team.invites, { token: bobToken, json: { role: "admin" } }),
      await call("GET", TEAM_API_ROUTES.team.invites, { token: bobToken }),
      await call("DELETE", TEAM_API_ROUTES.team.invite(seatInvite.id), { token: bobToken }),
      await call("GET", TEAM_API_ROUTES.team.sessions, { token: bobToken }),
      await call("DELETE", TEAM_API_ROUTES.team.session(ownerSession), { token: bobToken }),
    ];
    check(
      "a member gets 403 adminRequired on every member, invitation and session admin route",
      memberAttempts.every((reply) => errorIs(reply, 403, adminRequired)),
      memberAttempts.map((reply) => reply.status),
    );
    check(
      "the refused admin requests changed no member, invitation or session",
      JSON.stringify(store.listMembers()) === membersBefore &&
        store.listInvites().length === invitesBefore &&
        store.listSessions().length === sessionsBefore,
      {
        members: store.listMembers().length,
        invites: store.listInvites().length,
        sessions: store.listSessions().length,
      },
    );
    const sessionsList = await call("GET", TEAM_API_ROUTES.team.sessions, { token: bobToken });
    check(
      "the refused session list does not include any session data",
      !sessionsList.text.includes(ownerSession) && !sessionsList.text.includes(String(bobId)),
      summary(sessionsList),
    );

    const members = await call("GET", TEAM_API_ROUTES.team.members, { token: adaToken });
    check("an admin lists the three members", members.status === 200 && list(members.body).length === 3, {
      status: members.status,
      count: list(members.body).length,
    });
    const invite = await call("POST", TEAM_API_ROUTES.team.invites, { token: adaToken, json: { role: "member" } });
    check(
      "an invitation without the invite service gets 503 inviteServiceUnavailable",
      errorIs(invite, 503, sourceText("error.team.inviteServiceUnavailable")),
      summary(invite),
    );
    const ownerId = store.getOwnerMemberId() ?? "";
    const changeOwner = await call("PATCH", TEAM_API_ROUTES.team.member(ownerId), {
      token: adaToken,
      json: { role: "member" },
    });
    const badRole = await call("PATCH", TEAM_API_ROUTES.team.member(bobId), {
      token: adaToken,
      json: { role: "owner" },
    });
    const badDisabled = await call("PATCH", TEAM_API_ROUTES.team.member(bobId), {
      token: adaToken,
      json: { disabled: "yes" },
    });
    check(
      "an admin cannot change the owner and gets 400 for an invalid role or disabled value",
      errorIs(changeOwner, 400, sourceText("error.team.ownerCannotChange")) &&
        badRole.status === 400 &&
        badDisabled.status === 400 &&
        store.getMember(ownerId)?.role === "owner" &&
        store.getMember(bobId)?.role === "member",
      [summary(changeOwner), summary(badRole), summary(badDisabled)],
    );
    const revokeOwner = await call("DELETE", TEAM_API_ROUTES.team.session(ownerSession), { token: adaToken });
    check(
      "an admin cannot end a session of the owner",
      errorIs(revokeOwner, 400, sourceText("error.team.ownerCannotChange")) &&
        store.authenticateSession(owner.sessionToken) !== null,
      summary(revokeOwner),
    );
    const revokeBob = await call("DELETE", TEAM_API_ROUTES.team.session(bobSecondSession?.id ?? "missing"), {
      token: adaToken,
    });
    const revokedUse = await call("GET", TEAM_API_ROUTES.me, { token: bobSecond });
    const bobFirst = await call("GET", TEAM_API_ROUTES.me, { token: bobToken });
    check(
      "an admin ends one session of a member; that token gets 401, the other session stays, and the browser control of that session is given back",
      revokeBob.status === 204 &&
        revokedUse.status === 401 &&
        bobFirst.status === 200 &&
        releasedSession(bobSecondSession?.id),
      {
        revoke: revokeBob.status,
        revokedUse: revokedUse.status,
        bobFirst: bobFirst.status,
        released: releasedSession(bobSecondSession?.id),
      },
    );
  }

  // ---- Direct messages stay between the two members ----
  {
    const ownerId = store.getOwnerMemberId() ?? "";
    const privateText = "owner to ada: private plan";
    const sent = await call("POST", TEAM_API_ROUTES.direct.messages, {
      token: owner.sessionToken,
      json: { memberId: adaId, text: privateText, clientMessageId: "client-message-1" },
    });
    const adaView = await call("GET", TEAM_API_ROUTES.direct.conversation(ownerId), { token: adaToken });
    check(
      "a direct message reaches its recipient",
      sent.status === 201 &&
        adaView.status === 200 &&
        list(field(adaView.body, "messages")).some((message) => field(message, "text") === privateText),
      { sent: sent.status, adaView: adaView.status },
    );
    const bobThreads = await call("GET", TEAM_API_ROUTES.direct.threads, { token: bobToken });
    const bobWithOwner = await call("GET", TEAM_API_ROUTES.direct.conversation(ownerId), { token: bobToken });
    const bobWithAda = await call("GET", TEAM_API_ROUTES.direct.conversation(adaId), { token: bobToken });
    const bobPage = await call("GET", TEAM_API_ROUTES.direct.conversationPage(ownerId), { token: bobToken });
    check(
      "a third member does not see the direct message in threads, conversations or pages",
      [bobThreads, bobWithOwner, bobWithAda, bobPage].every(
        (reply) => reply.status === 200 && !reply.text.includes(privateText),
      ) && list(bobThreads.body).length === 0,
      [bobThreads, bobWithOwner, bobWithAda, bobPage].map((reply) => reply.status),
    );
    const loggedBefore = logged.length;
    const toSelf = await call("POST", TEAM_API_ROUTES.direct.messages, {
      token: bobToken,
      json: { memberId: bobId, text: "hello me", clientMessageId: "client-message-2" },
    });
    const toStranger = await call("POST", TEAM_API_ROUTES.direct.messages, {
      token: bobToken,
      json: { memberId: "not-a-member", text: "hello stranger", clientMessageId: "client-message-3" },
    });
    const withStranger = await call("GET", TEAM_API_ROUTES.direct.conversation("not-a-member"), { token: bobToken });
    const threadsAfter = await call("GET", TEAM_API_ROUTES.direct.threads, { token: bobToken });
    const unavailable = sourceText("error.team.directRecipientUnavailable");
    check(
      "a direct message to oneself gets 400; to someone not on the team, 404; nothing is stored",
      errorIs(toSelf, 400, sourceText("error.team.directMessageSelf")) &&
        errorIs(toStranger, 404, unavailable) &&
        errorIs(withStranger, 404, unavailable) &&
        threadsAfter.status === 200 &&
        list(threadsAfter.body).length === 0,
      {
        toSelf: summary(toSelf),
        toStranger: summary(toStranger),
        withStranger: summary(withStranger),
        threadsAfter: summary(threadsAfter),
      },
    );
    check(
      "the refused direct messages are client errors and write no error log line",
      logged.slice(loggedBefore).every((line) => !line.includes("Team API request failed")),
      { lines: logged.slice(loggedBefore) },
    );
  }

  // ---- Agents hidden from an older protocol ----
  {
    const notFound = sourceText("error.team.agentNotFound");
    const ids = (reply: Reply) => list(reply.body).map((item) => field(item, "id"));
    const v3 = await call("GET", TEAM_API_ROUTES.agents.all, { token: bobToken, protocol: 3 });
    const v6 = await call("GET", TEAM_API_ROUTES.agents.all, { token: bobToken, protocol: 6 });
    const v7 = await call("GET", TEAM_API_ROUTES.agents.all, { token: bobToken });
    const v8 = await call("GET", TEAM_API_ROUTES.agents.all, { token: bobToken, protocol: 8 });
    check(
      "the agent list leaves out the agents whose provider the client protocol does not know",
      isDeepStrictEqual(ids(v3), ["agent-ada"]) &&
        isDeepStrictEqual(ids(v6), ["agent-ada", "agent-oc"]) &&
        isDeepStrictEqual(ids(v7), ["agent-ada", "agent-oc", "agent-pi"]) &&
        isDeepStrictEqual(ids(v8), ["agent-ada", "agent-oc", "agent-pi"]),
      { v3: ids(v3), v6: ids(v6), v7: ids(v7), v8: ids(v8) },
    );
    // Each frozen list is the released vocabulary of its protocol. Protocol 8 and later hide none.
    const hiddenBy = (protocol: number) =>
      AGENT_PROVIDERS.filter((provider) => isPeerHiddenProvider(provider, protocol));
    // The released vocabulary of each protocol, written out again here so that a change to the host
    // copy fails this check. A provider added later is hidden below protocol 8 with no edit here.
    const known1 = ["codex", "claude", "grok"];
    const known4 = [...known1, "opencode"];
    const known5 = [...known4, "antigravity", "acp"];
    const known6 = [...known5, "cursor", "cline"];
    const known7 = [...known6, "pi", "muse"];
    const known: Record<number, readonly string[] | null> = {
      1: known1,
      2: known1,
      3: known1,
      4: known4,
      5: known5,
      6: known6,
      7: known7,
      8: null,
      9: null,
    };
    const hiddenRows = Object.entries(known).map(([protocol, names]) => ({
      protocol: Number(protocol),
      hidden: hiddenBy(Number(protocol)),
      expected: names === null ? [] : AGENT_PROVIDERS.filter((provider) => !names.includes(provider)),
    }));
    check(
      "the frozen provider lists hide each provider that a protocol below 8 does not know, and protocol 8 hides none",
      hiddenRows.every((row) => isDeepStrictEqual(row.hidden, row.expected)),
      hiddenRows,
    );
    const listQueueCalls = callsOf("listQueue").length;
    const pathV3 = await call("GET", TEAM_API_ROUTES.agent.queue("agent-oc"), { token: bobToken, protocol: 3 });
    const pathV6 = await call("GET", TEAM_API_ROUTES.agent.queue("agent-pi"), { token: bobToken, protocol: 6 });
    const queryV6 = await call("GET", `${TEAM_API_ROUTES.workspaceFiles}?botId=agent-pi&path=notes.md`, {
      token: bobToken,
      protocol: 6,
    });
    check(
      "a hidden agent in the path or in the botId query gets 404 agentNotFound and reaches no service",
      [pathV3, pathV6, queryV6].every((reply) => errorIs(reply, 404, notFound)) &&
        callsOf("listQueue").length === listQueueCalls &&
        callsOf("resolveWorkspaceFile").length === 0,
      [summary(pathV3), summary(pathV6), summary(queryV6)],
    );
    const pathV7 = await call("GET", TEAM_API_ROUTES.agent.queue("agent-pi"), { token: bobToken });
    check("the same agent is reachable on protocol 7", pathV7.status === 200, summary(pathV7));

    const readHidden = await call("POST", AGENT_HIDDEN_ROUTES.read, { token: bobToken, json: {} });
    const readHiddenV6 = await call("POST", AGENT_HIDDEN_ROUTES.read, { token: bobToken, json: {}, protocol: 6 });
    check(
      "a member reads the hidden agents, without the agents that the client protocol does not know",
      readHidden.status === 200 &&
        isDeepStrictEqual(
          list(field(readHidden.body, "agents")).map((item) => field(item, "agentId")),
          ["agent-pi"],
        ) &&
        readHiddenV6.status === 200 &&
        list(field(readHiddenV6.body, "agents")).length === 0,
      [summary(readHidden), summary(readHiddenV6)],
    );
    const hiddenWorkV9 = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const hiddenWorkV8 = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises agent-hidden-work to a protocol 9 peer only",
      list(field(hiddenWorkV9.body, "capabilities")).includes(AGENT_HIDDEN_WORK_CAPABILITY) &&
        !list(field(hiddenWorkV8.body, "capabilities")).includes(AGENT_HIDDEN_WORK_CAPABILITY),
      [summary(hiddenWorkV9), list(field(hiddenWorkV8.body, "capabilities")).length],
    );
    const unsupported = await call("POST", AGENT_HIDDEN_ROUTES.read, { token: bobToken, json: {}, capabilities: [] });
    check(
      "the hidden-agent routes without the capability get 400 agentHideUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.agentHideUnsupported")),
      summary(unsupported),
    );
    const memberSet = await call("POST", AGENT_HIDDEN_ROUTES.set, {
      token: bobToken,
      json: { agentId: "agent-ada", hidden: true },
    });
    check(
      "a member cannot hide an agent",
      errorIs(memberSet, 403, sourceText("error.team.membersCannotHideAgents")) &&
        callsOf("setAgentHidden").length === 0,
      summary(memberSet),
    );
    const adminSetHidden = await call("POST", AGENT_HIDDEN_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-pi", hidden: false },
      protocol: 6,
    });
    check(
      "an admin cannot change an agent that the client protocol does not show",
      errorIs(adminSetHidden, 404, notFound) && callsOf("setAgentHidden").length === 0,
      summary(adminSetHidden),
    );
    const adminSet = await call("POST", AGENT_HIDDEN_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-ada", hidden: true },
    });
    check(
      "an admin hides an agent and gets the new list",
      adminSet.status === 200 &&
        list(field(adminSet.body, "agents")).some((item) => field(item, "agentId") === "agent-ada") &&
        isDeepStrictEqual(callsOf("setAgentHidden").at(-1), [{ agentId: "agent-ada", hidden: true }]),
      summary(adminSet),
    );

    const memberDelete = await call("DELETE", TEAM_API_ROUTES.agent.one("agent-ada"), { token: bobToken });
    check(
      "a member cannot delete an agent",
      errorIs(memberDelete, 403, sourceText("error.team.membersCannotDeleteAgents")) &&
        callsOf("deleteAgent").length === 0,
      summary(memberDelete),
    );
  }

  // ---- Backup models (agent-backup-models-v1) ----
  {
    const backupCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, AGENT_BACKUP_MODELS_CAPABILITY];
    const backupModels = {
      automatic: true,
      order: [
        { provider: "codex", model: "gpt-5.5" },
        { provider: "claude", model: "claude-opus-4-5", providerAccountId: "a0123456789abcdef" },
      ],
    };
    const adminRead = await call("POST", AGENT_BACKUP_MODELS_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      capabilities: backupCapabilities,
    });
    check(
      "an admin reads null backup models for an agent with none",
      adminRead.status === 200 && isDeepStrictEqual(adminRead.body, { backupModels: null, usageLimitReturn: null }),
      summary(adminRead),
    );
    const unsupported = await call("POST", AGENT_BACKUP_MODELS_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-ada" },
    });
    check(
      "the backup-model routes without the capability get 400 agentSettingsUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.agentSettingsUnsupported")),
      summary(unsupported),
    );
    const memberRead = await call("POST", AGENT_BACKUP_MODELS_ROUTES.settings, {
      token: bobToken,
      json: { agentId: "agent-ada" },
      capabilities: backupCapabilities,
    });
    const memberSet = await call("POST", AGENT_BACKUP_MODELS_ROUTES.update, {
      token: bobToken,
      json: { agentId: "agent-ada", backupModels },
      capabilities: backupCapabilities,
    });
    check(
      "a member cannot read or set backup models",
      errorIs(memberRead, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSet, 403, sourceText("error.team.adminRequired")) &&
        callsOf("updateAgent").length === 0,
      [summary(memberRead), summary(memberSet)],
    );
    const unknownProvider = await call("POST", AGENT_BACKUP_MODELS_ROUTES.update, {
      token: adaToken,
      json: { agentId: "agent-ada", backupModels: { automatic: false, order: [{ provider: "later", model: "m-1" }] } },
      capabilities: backupCapabilities,
    });
    const tooMany = await call("POST", AGENT_BACKUP_MODELS_ROUTES.update, {
      token: adaToken,
      json: {
        agentId: "agent-ada",
        backupModels: { automatic: false, order: Array.from({ length: 9 }, () => backupModels.order[0]) },
      },
      capabilities: backupCapabilities,
    });
    check(
      "the host refuses a provider it does not know and more than eight models, and writes nothing",
      unknownProvider.status === 400 && tooMany.status === 400 && callsOf("updateAgent").length === 0,
      [summary(unknownProvider), summary(tooMany)],
    );
    const adminSet = await call("POST", AGENT_BACKUP_MODELS_ROUTES.update, {
      token: adaToken,
      json: { agentId: "agent-ada", backupModels },
      capabilities: backupCapabilities,
    });
    const readBack = await call("POST", AGENT_BACKUP_MODELS_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      capabilities: backupCapabilities,
    });
    check(
      "an admin sets backup models through the agent writer and reads them back",
      adminSet.status === 200 &&
        isDeepStrictEqual(adminSet.body, { backupModels, usageLimitReturn: null }) &&
        isDeepStrictEqual(readBack.body, { backupModels, usageLimitReturn: null }) &&
        isDeepStrictEqual(callsOf("updateAgent").at(-1), [{ agentId: "agent-ada", backupModels }]),
      [summary(adminSet), summary(readBack)],
    );
    const ada = agents.find((item) => item.id === "agent-ada");
    const usageLimitReturn = {
      provider: "claude" as const,
      model: "claude-opus-4-5",
      reasoningEffort: "medium" as const,
    };
    if (ada) ada.usageLimitReturn = usageLimitReturn;
    const atLimit = await call("POST", AGENT_BACKUP_MODELS_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      capabilities: backupCapabilities,
    });
    if (ada) delete ada.usageLimitReturn;
    check(
      "an admin reads the model that the agent left for a usage limit",
      atLimit.status === 200 && isDeepStrictEqual(field(atLimit.body, "usageLimitReturn"), usageLimitReturn),
      summary(atLimit),
    );
    const adminClear = await call("POST", AGENT_BACKUP_MODELS_ROUTES.update, {
      token: adaToken,
      json: { agentId: "agent-ada", backupModels: null },
      capabilities: backupCapabilities,
    });
    const missing = await call("POST", AGENT_BACKUP_MODELS_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-none" },
      capabilities: backupCapabilities,
    });
    check(
      "an admin clears backup models, and an unknown agent gets 404",
      adminClear.status === 200 &&
        isDeepStrictEqual(adminClear.body, { backupModels: null, usageLimitReturn: null }) &&
        errorIs(missing, 404, sourceText("error.team.agentNotFound")),
      [summary(adminClear), summary(missing)],
    );
  }

  // ---- Host turn limits (host-turn-limits-v1) ----
  {
    const v9 = { capabilities: [HOST_TURN_LIMITS_CAPABILITY], protocol: TEAM_PROTOCOL_V9 };
    const automatic = { turnLimit: null, automaticTurnLimit: 8 };
    const adminRead = await call("POST", HOST_TURN_LIMITS_ROUTES.settings, { token: adaToken, json: {}, ...v9 });
    check(
      "an admin reads the automatic turn limits of a host with no choice",
      adminRead.status === 200 && isDeepStrictEqual(adminRead.body, automatic),
      summary(adminRead),
    );
    const unsupported = await call("POST", HOST_TURN_LIMITS_ROUTES.settings, { token: adaToken, json: {} });
    const memberRead = await call("POST", HOST_TURN_LIMITS_ROUTES.settings, { token: bobToken, json: {}, ...v9 });
    const memberSet = await call("POST", HOST_TURN_LIMITS_ROUTES.update, {
      token: bobToken,
      json: { turnLimit: 32 },
      ...v9,
    });
    check(
      "a member cannot read or set the turn limits, and a client without host-turn-limits-v1 gets 400",
      errorIs(unsupported, 400, sourceText("error.team.hostTurnLimitsUnsupported")) &&
        errorIs(memberRead, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSet, 403, sourceText("error.team.adminRequired")) &&
        isDeepStrictEqual(hostTurnLimits.get(), automatic),
      [summary(unsupported), summary(memberRead), summary(memberSet)],
    );
    const outOfRange = await Promise.all(
      [{ turnLimit: 0 }, { turnLimit: 129 }, { turnLimit: "infinite" }, { turnLimit: 2.5 }].map((json) =>
        call("POST", HOST_TURN_LIMITS_ROUTES.update, { token: adaToken, json, ...v9 }),
      ),
    );
    check(
      "the host refuses a turn limit outside 1 to 128 or unlimited, and saves nothing",
      outOfRange.every((reply) => reply.status === 400) &&
        isDeepStrictEqual(hostTurnLimits.get(), automatic) &&
        !existsSync(hostTurnLimitsPath),
      outOfRange.map(summary),
    );
    // Above the automatic limit: an owner or admin can choose any value in range.
    const adminSet = await call("POST", HOST_TURN_LIMITS_ROUTES.update, {
      token: adaToken,
      json: { turnLimit: 32 },
      ...v9,
    });
    const reloaded = new HostTurnLimitsPreferenceStore(hostTurnLimitsPath, () => 8);
    await runCauseEffect(reloaded.load());
    const chosen = { turnLimit: 32, automaticTurnLimit: 8 };
    check(
      "an admin sets limits above the automatic one, and the file keeps them",
      adminSet.status === 200 && isDeepStrictEqual(adminSet.body, chosen) && isDeepStrictEqual(reloaded.get(), chosen),
      summary(adminSet),
    );
    // Unlimited: no total even where the memory sets one.
    const unlimitedSet = await call("POST", HOST_TURN_LIMITS_ROUTES.update, {
      token: adaToken,
      json: { turnLimit: "unlimited" },
      ...v9,
    });
    const reloadedUnlimited = new HostTurnLimitsPreferenceStore(hostTurnLimitsPath, () => 8);
    await runCauseEffect(reloadedUnlimited.load());
    const unlimited = { turnLimit: "unlimited", automaticTurnLimit: 8 };
    check(
      "an admin sets no total limit, and the file keeps it",
      unlimitedSet.status === 200 &&
        isDeepStrictEqual(unlimitedSet.body, unlimited) &&
        isDeepStrictEqual(reloadedUnlimited.get(), unlimited) &&
        reloadedUnlimited.turnLimit() === "unlimited",
      summary(unlimitedSet),
    );
    const adminReset = await call("POST", HOST_TURN_LIMITS_ROUTES.update, {
      token: adaToken,
      json: { turnLimit: null },
      ...v9,
    });
    check(
      "an admin returns the limit to its default",
      adminReset.status === 200 && isDeepStrictEqual(adminReset.body, automatic),
      summary(adminReset),
    );
  }

  // ---- Agent folders (agent-folders-v1) ----
  {
    const capabilities = [AGENT_FOLDERS_CAPABILITY];
    const v9 = { capabilities, protocol: TEAM_PROTOCOL_V9 };
    const projects = join(root, "projects");
    mkdirSync(join(projects, "app", "build"), { recursive: true });
    mkdirSync(join(projects, ".hidden"), { recursive: true });
    mkdirSync(join(root, "workspaces", "agent-ada"), { recursive: true });
    mkdirSync(join(root, "crew bot", "Shared"), { recursive: true });
    writeFileSync(join(projects, "notes.txt"), "not a folder\n");
    const app = realpathSync(join(projects, "app"));
    const build = realpathSync(join(projects, "app", "build"));
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises agent-folders-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(AGENT_FOLDERS_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(AGENT_FOLDERS_CAPABILITY),
      [summary(compatibility), list(field(older.body, "capabilities")).length],
    );
    const writes = callsOf("updateAgentFolders").length;
    const unsupported = await call("POST", AGENT_FOLDERS_ROUTES.read, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      protocol: TEAM_PROTOCOL_V9,
    });
    check(
      "the folder routes without the capability get 400 agentFoldersUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.agentFoldersUnsupported")),
      summary(unsupported),
    );
    const memberRead = await call("POST", AGENT_FOLDERS_ROUTES.read, {
      token: bobToken,
      json: { agentId: "agent-ada" },
      ...v9,
    });
    const memberBrowse = await call("POST", AGENT_FOLDERS_ROUTES.browse, {
      token: bobToken,
      json: { agentId: "agent-ada", path: null },
      ...v9,
    });
    const memberAdd = await call("POST", AGENT_FOLDERS_ROUTES.add, {
      token: bobToken,
      json: { agentId: "agent-ada", path: app },
      ...v9,
    });
    check(
      "a member cannot read, browse or change the folders of an agent",
      errorIs(memberRead, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberBrowse, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberAdd, 403, sourceText("error.team.adminRequired")) &&
        callsOf("updateAgentFolders").length === writes,
      [summary(memberRead), summary(memberBrowse), summary(memberAdd)],
    );
    const browse = await call("POST", AGENT_FOLDERS_ROUTES.browse, {
      token: adaToken,
      json: { agentId: "agent-ada", path: projects },
      ...v9,
    });
    check(
      "an admin lists the folders in a host folder, without files and hidden folders",
      browse.status === 200 &&
        field(browse.body, "path") === realpathSync(projects) &&
        field(browse.body, "parentPath") === realpathSync(root) &&
        isDeepStrictEqual(field(browse.body, "entries"), [{ name: "app", path: app }]) &&
        field(browse.body, "truncated") === false,
      summary(browse),
    );
    const home = await call("POST", AGENT_FOLDERS_ROUTES.browse, {
      token: adaToken,
      json: { agentId: "agent-ada", path: null },
      ...v9,
    });
    const gone = await call("POST", AGENT_FOLDERS_ROUTES.browse, {
      token: adaToken,
      json: { agentId: "agent-ada", path: join(projects, "gone") },
      ...v9,
    });
    check(
      "a browse without a path lists the home folder, names the home folder and the start disk, and a missing folder gets 404 folderUnavailable",
      home.status === 200 &&
        field(home.body, "path") === realpathSync(homedir()) &&
        field(home.body, "home") === realpathSync(homedir()) &&
        startDisk(field(home.body, "volumes")) &&
        errorIs(gone, 404, sourceText("error.team.folderUnavailable")),
      [summary(home).status, field(home.body, "volumes"), summary(gone)],
    );
    const added = await call("POST", AGENT_FOLDERS_ROUTES.add, {
      token: adaToken,
      json: { agentId: "agent-ada", path: app },
      ...v9,
    });
    const readBack = await call("POST", AGENT_FOLDERS_ROUTES.read, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      ...v9,
    });
    check(
      "an admin adds a host folder through the agent writer and reads it back",
      added.status === 200 &&
        field(added.body, "outcome") === "added" &&
        isDeepStrictEqual(field(readBack.body, "folders"), [{ path: app, found: true }]) &&
        isDeepStrictEqual(callsOf("updateAgentFolders").at(-1), [{ agentId: "agent-ada", additionalFolders: [app] }]),
      [summary(added), summary(readBack)],
    );
    const covered = await call("POST", AGENT_FOLDERS_ROUTES.add, {
      token: adaToken,
      json: { agentId: "agent-ada", path: build },
      ...v9,
    });
    const userData = await call("POST", AGENT_FOLDERS_ROUTES.add, {
      token: adaToken,
      json: { agentId: "agent-ada", path: join(root, "user-data") },
      ...v9,
    });
    const file = await call("POST", AGENT_FOLDERS_ROUTES.add, {
      token: adaToken,
      json: { agentId: "agent-ada", path: join(projects, "notes.txt") },
      ...v9,
    });
    check(
      "the host does not add a folder in an added folder, the app data, or a file, and writes nothing",
      field(covered.body, "outcome") === "covered" &&
        field(covered.body, "coverage", "reason") === "in-folder" &&
        field(userData.body, "refusal") === "protected" &&
        field(file.body, "refusal") === "missing" &&
        callsOf("updateAgentFolders").length === writes + 1,
      [summary(covered), summary(userData), summary(file)],
    );
    const excluded = await call("POST", AGENT_FOLDERS_ROUTES.exclude, {
      token: adaToken,
      json: { agentId: "agent-ada", path: build },
      ...v9,
    });
    const outside = await call("POST", AGENT_FOLDERS_ROUTES.exclude, {
      token: adaToken,
      json: { agentId: "agent-ada", path: projects },
      ...v9,
    });
    const included = await call("POST", AGENT_FOLDERS_ROUTES.include, {
      token: adaToken,
      json: { agentId: "agent-ada", path: build },
      ...v9,
    });
    check(
      "an admin excludes a folder in an added folder and includes it again; a folder outside is refused",
      field(excluded.body, "outcome") === "excluded" &&
        isDeepStrictEqual(field(excluded.body, "list", "excluded"), [build]) &&
        field(outside.body, "refusal") === "outside" &&
        field(included.body, "outcome") === "included" &&
        isDeepStrictEqual(field(included.body, "list", "excluded"), []),
      [summary(excluded), summary(outside), summary(included)],
    );
    const removed = await call("POST", AGENT_FOLDERS_ROUTES.remove, {
      token: adaToken,
      json: { agentId: "agent-ada", path: app },
      ...v9,
    });
    check(
      "an admin removes the added folder",
      field(removed.body, "outcome") === "removed" &&
        isDeepStrictEqual(field(removed.body, "list", "folders"), []) &&
        isDeepStrictEqual(callsOf("updateAgentFolders").at(-1), [{ agentId: "agent-ada", additionalFolders: [] }]),
      summary(removed),
    );
    const missing = await call("POST", AGENT_FOLDERS_ROUTES.read, {
      token: adaToken,
      json: { agentId: "agent-none" },
      ...v9,
    });
    const hidden = await call("POST", AGENT_FOLDERS_ROUTES.add, {
      token: adaToken,
      json: { agentId: "agent-pi", path: app },
      capabilities,
      protocol: 6,
    });
    check(
      "an unknown agent and an agent that the client protocol does not show get 404, and the host writes nothing",
      errorIs(missing, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(hidden, 404, sourceText("error.team.agentNotFound")) &&
        callsOf("updateAgentFolders").length === writes + 4,
      [summary(missing), summary(hidden)],
    );
    const emptyPath = await call("POST", AGENT_FOLDERS_ROUTES.add, {
      token: adaToken,
      json: { agentId: "agent-ada", path: "" },
      ...v9,
    });
    check(
      "an empty folder path gets 400, and the host writes nothing",
      emptyPath.status === 400 && callsOf("updateAgentFolders").length === writes + 4,
      summary(emptyPath),
    );
  }

  // ---- Account models (provider-account-models-v1) ----
  {
    const v9 = { capabilities: [PROVIDER_ACCOUNT_MODELS_CAPABILITY], protocol: TEAM_PROTOCOL_V9 };
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises provider-account-models-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(PROVIDER_ACCOUNT_MODELS_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(PROVIDER_ACCOUNT_MODELS_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", PROVIDER_ACCOUNT_MODELS_ROUTES.list, {
      token: adaToken,
      json: {},
      protocol: TEAM_PROTOCOL_V9,
    });
    check(
      "the account models route without the capability gets 400 providersUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.providersUnsupported")),
      summary(unsupported),
    );
    const member = await call("POST", PROVIDER_ACCOUNT_MODELS_ROUTES.list, { token: bobToken, json: {}, ...v9 });
    check(
      "a member cannot read the account models",
      errorIs(member, 403, sourceText("error.team.adminRequired")),
      summary(member),
    );
    const admin = await call("POST", PROVIDER_ACCOUNT_MODELS_ROUTES.list, { token: adaToken, json: {}, ...v9 });
    const { provider: _provider, listing: _listing, ...argonOnWire } = ARGON_MODEL;
    check(
      "an admin reads the models of the second account only, without the provider and the listing",
      admin.status === 200 &&
        isDeepStrictEqual(admin.body, {
          providers: [{ provider: "antigravity", accounts: [{ accountId: ULTRA_ACCOUNT, models: [argonOnWire] }] }],
        }),
      summary(admin),
    );
    // The client decodes the answer and puts the models on the account, as the web client, a joined
    // desktop and mobile do before the model picker reads them.
    const merged = withHostProviderAccountModels(
      {
        providers: [
          {
            provider: "antigravity",
            accounts: ["default", ULTRA_ACCOUNT, FREE_ACCOUNT].map((id) => ({
              id,
              label: null,
              email: null,
              state: "connected" as const,
              message: null,
            })),
          },
        ],
        agents: [],
      },
      decodeHostProviderAccountModels(admin.body),
    );
    const { listing: _clientListing, ...argonOnClient } = ARGON_MODEL;
    check(
      "the client puts the models on the second account and leaves the others as they are",
      isDeepStrictEqual(
        merged.providers[0]?.accounts.map((account) => [account.id, account.models ?? null]),
        [
          ["default", null],
          [ULTRA_ACCOUNT, [argonOnClient]],
          [FREE_ACCOUNT, null],
        ],
      ),
      merged,
    );
  }

  // ---- Account pool (provider-account-pool-v1) ----
  {
    const v9 = { capabilities: [PROVIDER_ACCOUNT_POOL_CAPABILITY], protocol: TEAM_PROTOCOL_V9 };
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises provider-account-pool-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(PROVIDER_ACCOUNT_POOL_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(PROVIDER_ACCOUNT_POOL_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", PROVIDER_ACCOUNT_POOL_ROUTES.list, {
      token: adaToken,
      json: {},
      protocol: TEAM_PROTOCOL_V9,
    });
    check(
      "the pool route without the capability gets 400 providersUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.providersUnsupported")),
      summary(unsupported),
    );
    const writes = callsOf("setProviderAccountPool").length;
    const memberRead = await call("POST", PROVIDER_ACCOUNT_POOL_ROUTES.list, { token: bobToken, json: {}, ...v9 });
    const memberUpdate = await call("POST", PROVIDER_ACCOUNT_POOL_ROUTES.update, {
      token: bobToken,
      json: { provider: "antigravity", enabled: true, leftOut: [] },
      ...v9,
    });
    check(
      "a member cannot read or change the pool, and the host writes nothing",
      errorIs(memberRead, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberUpdate, 403, sourceText("error.team.adminRequired")) &&
        callsOf("setProviderAccountPool").length === writes,
      [summary(memberRead), summary(memberUpdate)],
    );
    const off = await call("POST", PROVIDER_ACCOUNT_POOL_ROUTES.list, { token: adaToken, json: {}, ...v9 });
    check(
      "with the pool off, the list has no pool",
      off.status === 200 && isDeepStrictEqual(off.body, { pools: [] }),
      summary(off),
    );
    const badAccount = await call("POST", PROVIDER_ACCOUNT_POOL_ROUTES.update, {
      token: adaToken,
      json: { provider: "antigravity", enabled: true, leftOut: ["not-an-account"] },
      ...v9,
    });
    check(
      "an account id that is not one gets 400, and the host writes nothing",
      badAccount.status === 400 && callsOf("setProviderAccountPool").length === writes,
      summary(badAccount),
    );
    const on = await call("POST", PROVIDER_ACCOUNT_POOL_ROUTES.update, {
      token: adaToken,
      json: { provider: "antigravity", enabled: true, leftOut: ["default"] },
      ...v9,
    });
    const pooled = await call("POST", PROVIDER_ACCOUNT_POOL_ROUTES.list, { token: adaToken, json: {}, ...v9 });
    const expected = { leftOut: ["default"], inUse: ULTRA_ACCOUNT };
    check(
      "an admin turns the pool on with one account left out, and the list gives the pool",
      on.status === 200 &&
        isDeepStrictEqual(callsOf("setProviderAccountPool").at(-1), [
          { provider: "antigravity", enabled: true, leftOut: ["default"] },
        ]) &&
        pooled.status === 200 &&
        isDeepStrictEqual(pooled.body, { pools: [{ provider: "antigravity", ...expected }] }),
      [summary(on), summary(pooled)],
    );
    // The client decodes the list and puts the pool on the accounts, as the web client, a joined
    // desktop and mobile do before the settings and the model picker read it.
    const decoded = { providers: [], agents: [], pools: decodeHostProviderAccountPools(pooled.body) };
    check(
      "the client decodes the pool",
      isDeepStrictEqual(decoded.pools, [{ provider: "antigravity", pool: expected }]),
      decoded,
    );
    const offAgain = await call("POST", PROVIDER_ACCOUNT_POOL_ROUTES.update, {
      token: adaToken,
      json: { provider: "antigravity", enabled: false, leftOut: [] },
      ...v9,
    });
    const cleared = await call("POST", PROVIDER_ACCOUNT_POOL_ROUTES.list, { token: adaToken, json: {}, ...v9 });
    check(
      "an admin turns the pool off again",
      offAgain.status === 200 && isDeepStrictEqual(cleared.body, { pools: [] }),
      [summary(offAgain), summary(cleared)],
    );
  }

  // ---- Agent instructions (agent-instructions-v1) ----
  {
    const capabilities = [AGENT_INSTRUCTIONS_CAPABILITY];
    const v9 = { capabilities, protocol: TEAM_PROTOCOL_V9 };
    const workspace = join(root, "workspaces", "agent-ada");
    mkdirSync(workspace, { recursive: true });
    const instructionsPath = join(workspace, "AGENTS.md");
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises agent-instructions-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(AGENT_INSTRUCTIONS_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(AGENT_INSTRUCTIONS_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", AGENT_INSTRUCTIONS_ROUTES.read, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      protocol: TEAM_PROTOCOL_V9,
    });
    check(
      "the instructions routes without the capability get 400 agentInstructionsUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.agentInstructionsUnsupported")),
      summary(unsupported),
    );
    const memberRead = await call("POST", AGENT_INSTRUCTIONS_ROUTES.read, {
      token: bobToken,
      json: { agentId: "agent-ada" },
      ...v9,
    });
    const memberSave = await call("POST", AGENT_INSTRUCTIONS_ROUTES.save, {
      token: bobToken,
      json: { agentId: "agent-ada", text: "# Member\n", expected: "" },
      ...v9,
    });
    check(
      "a member cannot read or save the instructions of an agent",
      errorIs(memberRead, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSave, 403, sourceText("error.team.adminRequired")) &&
        callsOf("instructionsSaving").length === 0 &&
        !existsSync(instructionsPath),
      [summary(memberRead), summary(memberSave)],
    );
    const empty = await call("POST", AGENT_INSTRUCTIONS_ROUTES.read, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      ...v9,
    });
    check(
      "an admin reads an instruction file that does not exist yet",
      empty.status === 200 && isDeepStrictEqual(empty.body, { fileName: "AGENTS.md", exists: false, text: "" }),
      summary(empty),
    );
    const saved = await call("POST", AGENT_INSTRUCTIONS_ROUTES.save, {
      token: adaToken,
      json: { agentId: "agent-ada", text: "# Ada\nAnswer in Polish.\n", expected: "" },
      ...v9,
    });
    const readBack = await call("POST", AGENT_INSTRUCTIONS_ROUTES.read, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      ...v9,
    });
    const file = { fileName: "AGENTS.md", exists: true, text: "# Ada\nAnswer in Polish.\n" };
    check(
      "an admin saves the file, the host writes it in the workspace, and a read gives the new text",
      saved.status === 200 &&
        isDeepStrictEqual(saved.body, file) &&
        isDeepStrictEqual(readBack.body, file) &&
        readFileSync(instructionsPath, "utf8") === file.text &&
        isDeepStrictEqual(callsOf("instructionsSaved"), [["agent-ada", true]]),
      [summary(saved), summary(readBack)],
    );
    const stale = await call("POST", AGENT_INSTRUCTIONS_ROUTES.save, {
      token: adaToken,
      json: { agentId: "agent-ada", text: "# Stale\n", expected: "" },
      ...v9,
    });
    check(
      "a save from a text that changed gets 409 with the host's sentence, and the file stays",
      errorIs(stale, 409, sourceText("error.agent.instructionsChanged")) &&
        readFileSync(instructionsPath, "utf8") === file.text,
      summary(stale),
    );
    const tooLong = await call("POST", AGENT_INSTRUCTIONS_ROUTES.save, {
      token: adaToken,
      json: { agentId: "agent-ada", text: "x".repeat(32_001), expected: file.text },
      ...v9,
    });
    check(
      "a text longer than the editor saves gets 400, and the file stays",
      tooLong.status === 400 && readFileSync(instructionsPath, "utf8") === file.text,
      summary(tooLong),
    );
    const missing = await call("POST", AGENT_INSTRUCTIONS_ROUTES.read, {
      token: adaToken,
      json: { agentId: "agent-none" },
      ...v9,
    });
    const hidden = await call("POST", AGENT_INSTRUCTIONS_ROUTES.read, {
      token: adaToken,
      json: { agentId: "agent-pi" },
      capabilities,
      protocol: 6,
    });
    check(
      "an unknown agent and an agent that the client protocol does not show get 404",
      errorIs(missing, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(hidden, 404, sourceText("error.team.agentNotFound")),
      [summary(missing), summary(hidden)],
    );
  }

  // ---- Exact agent colours (agent-colors-v1) ----
  {
    const colorCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, AGENT_COLORS_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises agent-colors-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(AGENT_COLORS_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(AGENT_COLORS_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", AGENT_COLORS_ROUTES.read, { token: bobToken, json: {} });
    check(
      "the colour routes without the capability get 400 agentColorsUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.agentColorsUnsupported")),
      summary(unsupported),
    );
    const empty = await call("POST", AGENT_COLORS_ROUTES.read, {
      token: bobToken,
      json: {},
      capabilities: colorCapabilities,
    });
    check(
      "a member reads an empty list when no agent has a colour",
      empty.status === 200 && isDeepStrictEqual(empty.body, { agents: [] }),
      summary(empty),
    );
    const writes = callsOf("updateAgentColor").length;
    const upperCase = await call("POST", AGENT_COLORS_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-ada", color: "#A1B2C3" },
      capabilities: colorCapabilities,
    });
    const extraField = await call("POST", AGENT_COLORS_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-ada", color: "#a1b2c3", avatarHue: 10 },
      capabilities: colorCapabilities,
    });
    const notShown = await call("POST", AGENT_COLORS_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-pi", color: "#a1b2c3" },
      capabilities: colorCapabilities,
      protocol: 6,
    });
    check(
      "a colour that is not lower-case #rrggbb, an unknown field, or an agent that the protocol does not show is refused, and nothing is written",
      upperCase.status === 400 &&
        extraField.status === 400 &&
        errorIs(notShown, 404, sourceText("error.team.agentNotFound")) &&
        callsOf("updateAgentColor").length === writes,
      [summary(upperCase), summary(extraField), summary(notShown)],
    );
    const set = await call("POST", AGENT_COLORS_ROUTES.set, {
      token: bobToken,
      json: { agentId: "agent-pi", color: "#a1b2c3" },
      capabilities: colorCapabilities,
    });
    const readBack = await call("POST", AGENT_COLORS_ROUTES.read, {
      token: adaToken,
      json: {},
      capabilities: colorCapabilities,
    });
    const readV6 = await call("POST", AGENT_COLORS_ROUTES.read, {
      token: adaToken,
      json: {},
      capabilities: colorCapabilities,
      protocol: 6,
    });
    const expected = { agents: [{ agentId: "agent-pi", color: "#a1b2c3" }] };
    check(
      "a member with manage access sets a colour through the agent writer, and the read leaves out an agent that the protocol does not show",
      set.status === 200 &&
        isDeepStrictEqual(set.body, expected) &&
        isDeepStrictEqual(readBack.body, expected) &&
        isDeepStrictEqual(callsOf("updateAgentColor").at(-1), [{ agentId: "agent-pi", avatarColor: "#a1b2c3" }]) &&
        readV6.status === 200 &&
        isDeepStrictEqual(readV6.body, { agents: [] }),
      [summary(set), summary(readBack), summary(readV6)],
    );
    const removed = await call("POST", AGENT_COLORS_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-pi", color: null },
      capabilities: colorCapabilities,
    });
    check(
      "a null colour removes the colour",
      removed.status === 200 &&
        isDeepStrictEqual(removed.body, { agents: [] }) &&
        isDeepStrictEqual(callsOf("updateAgentColor").at(-1), [{ agentId: "agent-pi", avatarColor: null }]),
      summary(removed),
    );
  }

  // ---- Agent chat colours (chat-colors-v1) ----
  {
    const chatCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, CHAT_COLORS_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises chat-colors-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(CHAT_COLORS_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(CHAT_COLORS_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const writes = callsOf("updateAgentChatColor").length;
    const unsupportedRead = await call("POST", CHAT_COLORS_ROUTES.read, { token: bobToken, json: {} });
    const unsupportedSet = await call("POST", CHAT_COLORS_ROUTES.set, {
      token: bobToken,
      json: { agentId: "agent-ada", color: "#a1b2c3" },
    });
    check(
      "the chat colour routes without the capability get 400 chatColorsUnsupported, and nothing is written",
      errorIs(unsupportedRead, 400, sourceText("error.team.chatColorsUnsupported")) &&
        errorIs(unsupportedSet, 400, sourceText("error.team.chatColorsUnsupported")) &&
        callsOf("updateAgentChatColor").length === writes,
      [summary(unsupportedRead), summary(unsupportedSet)],
    );
    const empty = await call("POST", CHAT_COLORS_ROUTES.read, {
      token: bobToken,
      json: {},
      capabilities: chatCapabilities,
    });
    check(
      "a member reads empty lists when no agent and no member has a chat colour",
      empty.status === 200 && isDeepStrictEqual(empty.body, { agents: [], members: [] }),
      summary(empty),
    );
    const upperCase = await call("POST", CHAT_COLORS_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-ada", color: "#A1B2C3" },
      capabilities: chatCapabilities,
    });
    const extraField = await call("POST", CHAT_COLORS_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-ada", color: "#a1b2c3", avatarColor: "#a1b2c3" },
      capabilities: chatCapabilities,
    });
    const notShown = await call("POST", CHAT_COLORS_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-pi", color: "#a1b2c3" },
      capabilities: chatCapabilities,
      protocol: 6,
    });
    check(
      "a chat colour that is not lower-case #rrggbb, an unknown field, or an agent that the protocol does not show is refused, and nothing is written",
      upperCase.status === 400 &&
        extraField.status === 400 &&
        errorIs(notShown, 404, sourceText("error.team.agentNotFound")) &&
        callsOf("updateAgentChatColor").length === writes,
      [summary(upperCase), summary(extraField), summary(notShown)],
    );
    const set = await call("POST", CHAT_COLORS_ROUTES.set, {
      token: bobToken,
      json: { agentId: "agent-pi", color: "#a1b2c3" },
      capabilities: chatCapabilities,
    });
    const readBack = await call("POST", CHAT_COLORS_ROUTES.read, {
      token: adaToken,
      json: {},
      capabilities: chatCapabilities,
    });
    const readV6 = await call("POST", CHAT_COLORS_ROUTES.read, {
      token: adaToken,
      json: {},
      capabilities: chatCapabilities,
      protocol: 6,
    });
    const expected = { agents: [{ agentId: "agent-pi", color: "#a1b2c3" }], members: [] };
    check(
      "a member with manage access sets a chat colour through the agent writer, the avatar colour does not change, and the read leaves out an agent that the protocol does not show",
      set.status === 200 &&
        isDeepStrictEqual(set.body, expected) &&
        isDeepStrictEqual(readBack.body, expected) &&
        isDeepStrictEqual(callsOf("updateAgentChatColor").at(-1), [{ agentId: "agent-pi", chatColor: "#a1b2c3" }]) &&
        agents.find((item) => item.id === "agent-pi")?.avatarColor === undefined &&
        readV6.status === 200 &&
        isDeepStrictEqual(readV6.body, { agents: [], members: [] }),
      [summary(set), summary(readBack), summary(readV6)],
    );
    const removed = await call("POST", CHAT_COLORS_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-pi", color: null },
      capabilities: chatCapabilities,
    });
    check(
      "a null chat colour removes the chat colour",
      removed.status === 200 &&
        isDeepStrictEqual(removed.body, { agents: [], members: [] }) &&
        isDeepStrictEqual(callsOf("updateAgentChatColor").at(-1), [{ agentId: "agent-pi", chatColor: null }]),
      summary(removed),
    );

    // The host sends the whole list when a socket declares the capability, and again after each change.
    const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
      TEAM_PROTOCOL_V1_WEBSOCKET,
      `crewbot-token.${bobToken}`,
    ]);
    const events: unknown[] = [];
    const waiters = new Set<() => void>();
    socket.addEventListener("message", (message) => {
      const value = JSON.parse(String(message.data));
      if (isDynamicRecord(value) && value.type === "chat-colors-changed") {
        events.push(value);
        for (const wake of waiters) wake();
      }
    });
    await new Promise<void>((resolveOpen, reject) => {
      socket.addEventListener("open", () => resolveOpen(), { once: true });
      socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
    });
    /** Whether the socket has `count` chat colour events before the deadline. */
    const received = (count: number) =>
      new Promise<boolean>((resolveReceived) => {
        if (events.length >= count) return resolveReceived(true);
        const timer = setTimeout(() => {
          waiters.delete(wake);
          resolveReceived(false);
        }, 5_000);
        const wake = () => {
          if (events.length < count) return;
          clearTimeout(timer);
          waiters.delete(wake);
          resolveReceived(true);
        };
        waiters.add(wake);
      });
    socket.send(
      JSON.stringify({ type: "agent-event-scope", includeConversations: false, capabilities: chatCapabilities }),
    );
    const declared = await received(1);
    await call("POST", CHAT_COLORS_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-ada", color: "#0a0b0c" },
      capabilities: chatCapabilities,
    });
    const changed = await received(2);
    socket.close();
    await call("POST", CHAT_COLORS_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-ada", color: null },
      capabilities: chatCapabilities,
    });
    check(
      "a socket gets the list when it declares chat-colors-v1, and the new list after a change",
      declared &&
        changed &&
        isDeepStrictEqual(events.slice(0, 2), [
          { type: "chat-colors-changed", agents: [], members: [] },
          { type: "chat-colors-changed", agents: [{ agentId: "agent-ada", color: "#0a0b0c" }], members: [] },
        ]),
      events,
    );
  }

  // ---- Agent new chats (agent-new-chat-v1) ----
  {
    const newChatCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, AGENT_NEW_CHAT_CAPABILITY];
    const writes = callsOf("updateAgent").length;
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises agent-new-chat-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(AGENT_NEW_CHAT_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(AGENT_NEW_CHAT_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const adminRead = await call("POST", AGENT_NEW_CHAT_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      capabilities: newChatCapabilities,
    });
    check(
      "an admin reads the host default for an agent without its own choice",
      adminRead.status === 200 &&
        isDeepStrictEqual(adminRead.body, { allowNewChat: DEFAULT_AGENT_DEFAULTS.allowNewChat }),
      summary(adminRead),
    );
    const unsupported = await call("POST", AGENT_NEW_CHAT_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-ada" },
    });
    check(
      "the new-chat routes without the capability get 400 agentSettingsUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.agentSettingsUnsupported")),
      summary(unsupported),
    );
    const memberRead = await call("POST", AGENT_NEW_CHAT_ROUTES.settings, {
      token: bobToken,
      json: { agentId: "agent-ada" },
      capabilities: newChatCapabilities,
    });
    const memberSet = await call("POST", AGENT_NEW_CHAT_ROUTES.update, {
      token: bobToken,
      json: { agentId: "agent-ada", allowNewChat: true },
      capabilities: newChatCapabilities,
    });
    const invalid = await call("POST", AGENT_NEW_CHAT_ROUTES.update, {
      token: adaToken,
      json: { agentId: "agent-ada", allowNewChat: null },
      capabilities: newChatCapabilities,
    });
    check(
      "a member cannot read or set new chats, a value that is not a boolean gets 400, and nothing is written",
      errorIs(memberRead, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSet, 403, sourceText("error.team.adminRequired")) &&
        invalid.status === 400 &&
        callsOf("updateAgent").length === writes,
      [summary(memberRead), summary(memberSet), summary(invalid)],
    );
    const results: boolean[] = [];
    for (const allowNewChat of [true, false]) {
      const adminSet = await call("POST", AGENT_NEW_CHAT_ROUTES.update, {
        token: adaToken,
        json: { agentId: "agent-ada", allowNewChat },
        capabilities: newChatCapabilities,
      });
      const readBack = await call("POST", AGENT_NEW_CHAT_ROUTES.settings, {
        token: adaToken,
        json: { agentId: "agent-ada" },
        capabilities: newChatCapabilities,
      });
      results.push(
        adminSet.status === 200 &&
          isDeepStrictEqual(adminSet.body, { allowNewChat }) &&
          isDeepStrictEqual(readBack.body, { allowNewChat }) &&
          isDeepStrictEqual(callsOf("updateAgent").at(-1), [{ agentId: "agent-ada", allowNewChat }]),
      );
    }
    check(
      "an admin turns new chats on and off through the agent writer and reads each value back",
      results.every(Boolean),
      results,
    );
    const missing = await call("POST", AGENT_NEW_CHAT_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-none" },
      capabilities: newChatCapabilities,
    });
    const hiddenSet = await call("POST", AGENT_NEW_CHAT_ROUTES.update, {
      token: adaToken,
      json: { agentId: "agent-pi", allowNewChat: true },
      capabilities: newChatCapabilities,
      protocol: 6,
    });
    check(
      "an unknown agent and an agent that the client protocol does not show get 404",
      errorIs(missing, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(hiddenSet, 404, sourceText("error.team.agentNotFound")) &&
        callsOf("updateAgent").length === writes + 2,
      [summary(missing), summary(hiddenSet)],
    );
  }

  // ---- Plan card before long tasks (agent-plan-card-v1) ----
  {
    const planCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, AGENT_PLAN_CARD_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises agent-plan-card-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(AGENT_PLAN_CARD_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(AGENT_PLAN_CARD_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const writes = callsOf("updateAgent").length;
    const adminRead = await call("POST", AGENT_PLAN_CARD_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      capabilities: planCapabilities,
    });
    check(
      "an admin reads the host default plan card setting of an agent without its own",
      adminRead.status === 200 &&
        isDeepStrictEqual(adminRead.body, { quickAcknowledgement: DEFAULT_AGENT_DEFAULTS.quickAcknowledgement }),
      summary(adminRead),
    );
    const unsupported = await call("POST", AGENT_PLAN_CARD_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-ada" },
    });
    check(
      "the plan card routes without the capability get 400 agentSettingsUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.agentSettingsUnsupported")),
      summary(unsupported),
    );
    const memberRead = await call("POST", AGENT_PLAN_CARD_ROUTES.settings, {
      token: bobToken,
      json: { agentId: "agent-ada" },
      capabilities: planCapabilities,
    });
    const memberSet = await call("POST", AGENT_PLAN_CARD_ROUTES.update, {
      token: bobToken,
      json: { agentId: "agent-ada", quickAcknowledgement: true },
      capabilities: planCapabilities,
    });
    check(
      "a member cannot read or set the plan card",
      errorIs(memberRead, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSet, 403, sourceText("error.team.adminRequired")) &&
        callsOf("updateAgent").length === writes,
      [summary(memberRead), summary(memberSet)],
    );
    const notBoolean = await call("POST", AGENT_PLAN_CARD_ROUTES.update, {
      token: adaToken,
      json: { agentId: "agent-ada", quickAcknowledgement: null },
      capabilities: planCapabilities,
    });
    check(
      "the host refuses a plan card value that is not a boolean, and writes nothing",
      notBoolean.status === 400 && callsOf("updateAgent").length === writes,
      summary(notBoolean),
    );
    const adminOn = await call("POST", AGENT_PLAN_CARD_ROUTES.update, {
      token: adaToken,
      json: { agentId: "agent-ada", quickAcknowledgement: true },
      capabilities: planCapabilities,
    });
    const readOn = await call("POST", AGENT_PLAN_CARD_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      capabilities: planCapabilities,
    });
    check(
      "an admin turns on the plan card through the agent writer and reads it back",
      adminOn.status === 200 &&
        isDeepStrictEqual(adminOn.body, { quickAcknowledgement: true }) &&
        isDeepStrictEqual(readOn.body, { quickAcknowledgement: true }) &&
        isDeepStrictEqual(callsOf("updateAgent").at(-1), [{ agentId: "agent-ada", quickAcknowledgement: true }]),
      [summary(adminOn), summary(readOn)],
    );
    const adminOff = await call("POST", AGENT_PLAN_CARD_ROUTES.update, {
      token: adaToken,
      json: { agentId: "agent-ada", quickAcknowledgement: false },
      capabilities: planCapabilities,
    });
    const missing = await call("POST", AGENT_PLAN_CARD_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-none" },
      capabilities: planCapabilities,
    });
    check(
      "an admin turns off the plan card, and an unknown agent gets 404",
      adminOff.status === 200 &&
        isDeepStrictEqual(adminOff.body, { quickAcknowledgement: false }) &&
        errorIs(missing, 404, sourceText("error.team.agentNotFound")),
      [summary(adminOff), summary(missing)],
    );
    const hiddenRead = await call("POST", AGENT_PLAN_CARD_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-pi" },
      capabilities: planCapabilities,
      protocol: 6,
    });
    const hiddenSet = await call("POST", AGENT_PLAN_CARD_ROUTES.update, {
      token: adaToken,
      json: { agentId: "agent-pi", quickAcknowledgement: true },
      capabilities: planCapabilities,
      protocol: 6,
    });
    check(
      "an admin cannot read or set the plan card of an agent that the client protocol does not show",
      errorIs(hiddenRead, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(hiddenSet, 404, sourceText("error.team.agentNotFound")) &&
        callsOf("updateAgent").length === writes + 2,
      [summary(hiddenRead), summary(hiddenSet)],
    );
  }

  // ---- Agent defaults (agent-defaults-v1) ----
  {
    const defaultsCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, AGENT_DEFAULTS_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises agent-defaults-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(AGENT_DEFAULTS_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(AGENT_DEFAULTS_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const writes = callsOf("updateAgent").length;
    const unsupported = await call("POST", AGENT_DEFAULTS_ROUTES.settings, { token: adaToken, json: {} });
    check(
      "the agent defaults routes without the capability get 400 agentSettingsUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.agentSettingsUnsupported")),
      summary(unsupported),
    );
    const memberRead = await call("POST", AGENT_DEFAULTS_ROUTES.settings, {
      token: bobToken,
      json: {},
      capabilities: defaultsCapabilities,
    });
    const memberUpdate = await call("POST", AGENT_DEFAULTS_ROUTES.update, {
      token: bobToken,
      json: { allowAutomation: true },
      capabilities: defaultsCapabilities,
    });
    const memberChoice = await call("POST", AGENT_DEFAULTS_ROUTES.choice, {
      token: bobToken,
      json: { agentIds: ["agent-ada"], setting: "allowAutomation", choice: "on" },
      capabilities: defaultsCapabilities,
    });
    check(
      "a member cannot read or change the agent defaults, and nothing is written",
      errorIs(memberRead, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberUpdate, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberChoice, 403, sourceText("error.team.adminRequired")) &&
        callsOf("updateAgent").length === writes &&
        !existsSync(agentDefaultsPath),
      [summary(memberRead), summary(memberUpdate), summary(memberChoice)],
    );
    const adminRead = await call("POST", AGENT_DEFAULTS_ROUTES.settings, {
      token: adaToken,
      json: {},
      capabilities: defaultsCapabilities,
    });
    const readAgents = list(field(adminRead.body, "agents"));
    check(
      "an admin reads the host defaults, the steer default and the own values of each agent",
      adminRead.status === 200 &&
        isDeepStrictEqual(field(adminRead.body, "defaults"), DEFAULT_AGENT_DEFAULTS) &&
        field(adminRead.body, "busyMessageMode") === "steer" &&
        readAgents.some((agent) => field(agent, "agentId") === "agent-ada"),
      summary(adminRead),
    );
    const hiddenRead = await call("POST", AGENT_DEFAULTS_ROUTES.settings, {
      token: adaToken,
      json: {},
      capabilities: defaultsCapabilities,
      protocol: 6,
    });
    check(
      "the read does not list an agent that the client protocol does not show",
      hiddenRead.status === 200 &&
        readAgents.some((agent) => field(agent, "agentId") === "agent-pi") &&
        !list(field(hiddenRead.body, "agents")).some((agent) => field(agent, "agentId") === "agent-pi"),
      summary(hiddenRead),
    );
    const invalid = await call("POST", AGENT_DEFAULTS_ROUTES.update, {
      token: adaToken,
      json: { planStartAfterMs: 1_234 },
      capabilities: defaultsCapabilities,
    });
    check(
      "the host refuses a plan start time outside the limits, and writes nothing",
      invalid.status === 400 && !existsSync(agentDefaultsPath) && callsOf("agentDefaultsChanged").length === 0,
      summary(invalid),
    );
    const update = await call("POST", AGENT_DEFAULTS_ROUTES.update, {
      token: adaToken,
      json: { allowAutomation: true, planStartAfterMs: null, automationRunsPerHour: 12, busyMessageMode: "queue" },
      capabilities: defaultsCapabilities,
    });
    const stored = existsSync(agentDefaultsPath) ? JSON.parse(readFileSync(agentDefaultsPath, "utf8")) : null;
    const expectedDefaults = {
      ...DEFAULT_AGENT_DEFAULTS,
      allowAutomation: true,
      planStartAfterMs: null,
      automationRunsPerHour: 12,
    };
    check(
      "an admin changes the defaults; the host saves them, keeps the other values and tells the agents once",
      update.status === 200 &&
        isDeepStrictEqual(field(update.body, "defaults"), expectedDefaults) &&
        field(update.body, "busyMessageMode") === "queue" &&
        isDeepStrictEqual(stored, { version: 1, ...expectedDefaults }) &&
        isDeepStrictEqual(busyMessageModePreferences.get(), { mode: "queue" }) &&
        isDeepStrictEqual(callsOf("agentDefaultsChanged"), [[DEFAULT_AGENT_DEFAULTS]]),
      [summary(update), stored],
    );
    const limitOnly = await call("POST", AGENT_DEFAULTS_ROUTES.update, {
      token: adaToken,
      json: { automationRunsPerHour: 20 },
      capabilities: defaultsCapabilities,
    });
    const sameMode = await call("POST", AGENT_DEFAULTS_ROUTES.update, {
      token: adaToken,
      json: { automationRunsPerHour: 20, busyMessageMode: "queue" },
      capabilities: defaultsCapabilities,
    });
    check(
      "each change tells the agents and the open clients (agents-changed); a request that changes nothing does not",
      limitOnly.status === 200 &&
        field(limitOnly.body, "defaults", "automationRunsPerHour") === 20 &&
        sameMode.status === 200 &&
        isDeepStrictEqual(callsOf("agentDefaultsChanged"), [[DEFAULT_AGENT_DEFAULTS], [expectedDefaults]]),
      [summary(limitOnly), summary(sameMode)],
    );
    const steer = await call("POST", AGENT_DEFAULTS_ROUTES.choice, {
      token: adaToken,
      json: { agentIds: ["agent-ada"], setting: "busyMessageMode", choice: "on" },
      capabilities: defaultsCapabilities,
    });
    const ownAda = (body: Json | undefined) =>
      list(field(body, "agents")).find((agent) => field(agent, "agentId") === "agent-ada");
    check(
      "an admin gives an agent its own steer value through the agent writer",
      steer.status === 200 &&
        field(ownAda(steer.body), "busyMessageMode") === "steer" &&
        isDeepStrictEqual(callsOf("updateAgent").at(-1), [{ agentId: "agent-ada", busyMessageMode: "steer" }]),
      summary(steer),
    );
    const followDefault = await call("POST", AGENT_DEFAULTS_ROUTES.choice, {
      token: adaToken,
      json: { agentIds: ["agent-ada"], setting: "busyMessageMode", choice: "default" },
      capabilities: defaultsCapabilities,
    });
    check(
      "the default choice removes the own value, so the agent follows the default again",
      followDefault.status === 200 &&
        field(ownAda(followDefault.body), "busyMessageMode") === null &&
        isDeepStrictEqual(callsOf("updateAgent").at(-1), [{ agentId: "agent-ada", busyMessageMode: null }]),
      summary(followDefault),
    );
    const before = callsOf("updateAgent").length;
    const missing = await call("POST", AGENT_DEFAULTS_ROUTES.choice, {
      token: adaToken,
      json: { agentIds: ["agent-ada", "agent-none"], setting: "allowAutomation", choice: "off" },
      capabilities: defaultsCapabilities,
    });
    const hiddenChoice = await call("POST", AGENT_DEFAULTS_ROUTES.choice, {
      token: adaToken,
      json: { agentIds: ["agent-pi"], setting: "allowAutomation", choice: "off" },
      capabilities: defaultsCapabilities,
      protocol: 6,
    });
    check(
      "a choice that names an unknown agent or an agent that the client protocol does not show gets 404 and writes nothing",
      errorIs(missing, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(hiddenChoice, 404, sourceText("error.team.agentNotFound")) &&
        callsOf("updateAgent").length === before,
      [summary(missing), summary(hiddenChoice)],
    );
  }

  // ---- Fast mode (agent-fast-mode-v1) ----
  {
    const fastCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, AGENT_FAST_MODE_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises agent-fast-mode-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(AGENT_FAST_MODE_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(AGENT_FAST_MODE_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const writes = callsOf("updateAgent").length;
    const unsupported = await call("POST", AGENT_FAST_MODE_ROUTES.settings, {
      token: bobToken,
      json: { agentId: "agent-ada" },
    });
    check(
      "the fast mode routes without the capability get 400 agentSettingsUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.agentSettingsUnsupported")),
      summary(unsupported),
    );
    const models = await call("POST", AGENT_FAST_MODE_ROUTES.models, {
      token: bobToken,
      json: {},
      capabilities: fastCapabilities,
    });
    check(
      "a member reads only the models that have a fast tier, with the tier id",
      models.status === 200 &&
        isDeepStrictEqual(models.body, {
          models: [{ provider: "codex", id: "gpt-fast", fastServiceTier: "priority" }],
        }),
      summary(models),
    );
    const unset = await call("POST", AGENT_FAST_MODE_ROUTES.settings, {
      token: bobToken,
      json: { agentId: "agent-ada" },
      capabilities: fastCapabilities,
    });
    check(
      "a member reads null for an agent whose fast mode was never set",
      unset.status === 200 && isDeepStrictEqual(unset.body, { fastMode: null }),
      summary(unset),
    );
    const notBoolean = await call("POST", AGENT_FAST_MODE_ROUTES.update, {
      token: bobToken,
      json: { agentId: "agent-ada", fastMode: null },
      capabilities: fastCapabilities,
    });
    check(
      "the host refuses a fast mode value that is not a boolean, and writes nothing",
      notBoolean.status === 400 && callsOf("updateAgent").length === writes,
      summary(notBoolean),
    );
    const memberOn = await call("POST", AGENT_FAST_MODE_ROUTES.update, {
      token: bobToken,
      json: { agentId: "agent-ada", fastMode: true },
      capabilities: fastCapabilities,
    });
    const readOn = await call("POST", AGENT_FAST_MODE_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      capabilities: fastCapabilities,
    });
    check(
      "a member turns on fast mode through the agent writer, and an admin reads it back",
      memberOn.status === 200 &&
        isDeepStrictEqual(memberOn.body, { fastMode: true }) &&
        isDeepStrictEqual(readOn.body, { fastMode: true }) &&
        isDeepStrictEqual(callsOf("updateAgent").at(-1), [{ agentId: "agent-ada", fastMode: true }]),
      [summary(memberOn), summary(readOn)],
    );
    const memberOff = await call("POST", AGENT_FAST_MODE_ROUTES.update, {
      token: bobToken,
      json: { agentId: "agent-ada", fastMode: false },
      capabilities: fastCapabilities,
    });
    const missing = await call("POST", AGENT_FAST_MODE_ROUTES.settings, {
      token: bobToken,
      json: { agentId: "agent-none" },
      capabilities: fastCapabilities,
    });
    check(
      "a member turns off fast mode, and an unknown agent gets 404",
      memberOff.status === 200 &&
        isDeepStrictEqual(memberOff.body, { fastMode: false }) &&
        errorIs(missing, 404, sourceText("error.team.agentNotFound")),
      [summary(memberOff), summary(missing)],
    );
    const hiddenSet = await call("POST", AGENT_FAST_MODE_ROUTES.update, {
      token: bobToken,
      json: { agentId: "agent-pi", fastMode: true },
      capabilities: fastCapabilities,
      protocol: 6,
    });
    check(
      "a member cannot set the fast mode of an agent that the client protocol does not show",
      errorIs(hiddenSet, 404, sourceText("error.team.agentNotFound")) && callsOf("updateAgent").length === writes + 2,
      summary(hiddenSet),
    );
  }

  // ---- Speed (agent-speed-v1) ----
  {
    const speedCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, AGENT_SPEED_CAPABILITY];
    const fastCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, AGENT_FAST_MODE_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises agent-speed-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(AGENT_SPEED_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(AGENT_SPEED_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const writes = callsOf("updateAgent").length;
    const unsupported = await call("POST", AGENT_SPEED_ROUTES.settings, {
      token: bobToken,
      json: { agentId: "agent-ada" },
      capabilities: fastCapabilities,
    });
    check(
      "the speed routes without the capability get 400 agentSettingsUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.agentSettingsUnsupported")),
      summary(unsupported),
    );
    const models = await call("POST", AGENT_SPEED_ROUTES.models, {
      token: bobToken,
      json: {},
      capabilities: speedCapabilities,
    });
    const fastModels = await call("POST", AGENT_FAST_MODE_ROUTES.models, {
      token: bobToken,
      json: {},
      capabilities: fastCapabilities,
    });
    check(
      "a member reads the models with a fast tier, with the Ultrafast tier and the Claude model; the older route keeps neither",
      models.status === 200 &&
        isDeepStrictEqual(models.body, {
          models: [
            { provider: "codex", id: "gpt-fast", fastServiceTier: "priority", ultrafastServiceTier: "ultrafast" },
            { provider: "claude", id: "claude-fast", fastServiceTier: "fast" },
          ],
        }) &&
        isDeepStrictEqual(fastModels.body, {
          models: [{ provider: "codex", id: "gpt-fast", fastServiceTier: "priority" }],
        }),
      [summary(models), summary(fastModels)],
    );
    const unknownSpeed = await call("POST", AGENT_SPEED_ROUTES.update, {
      token: bobToken,
      json: { agentId: "agent-ada", speed: "turbo" },
      capabilities: speedCapabilities,
    });
    check(
      "the host refuses a speed that is not standard, fast or ultrafast, and writes nothing",
      unknownSpeed.status === 400 && callsOf("updateAgent").length === writes,
      summary(unknownSpeed),
    );
    const ultra = await call("POST", AGENT_SPEED_ROUTES.update, {
      token: bobToken,
      json: { agentId: "agent-ada", speed: "ultrafast" },
      capabilities: speedCapabilities,
    });
    const readUltra = await call("POST", AGENT_SPEED_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      capabilities: speedCapabilities,
    });
    const readUltraOld = await call("POST", AGENT_FAST_MODE_ROUTES.settings, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      capabilities: fastCapabilities,
    });
    check(
      "a member sets Ultrafast through the agent writer; the speed route reads it, the older route reads fast mode on",
      ultra.status === 200 &&
        isDeepStrictEqual(ultra.body, { speed: "ultrafast" }) &&
        isDeepStrictEqual(readUltra.body, { speed: "ultrafast" }) &&
        isDeepStrictEqual(readUltraOld.body, { fastMode: true }) &&
        isDeepStrictEqual(callsOf("updateAgent").at(-1), [{ agentId: "agent-ada", fastMode: true, ultrafast: true }]),
      [summary(ultra), summary(readUltra), summary(readUltraOld)],
    );
    const oldFast = await call("POST", AGENT_FAST_MODE_ROUTES.update, {
      token: bobToken,
      json: { agentId: "agent-ada", fastMode: true, ultrafast: true },
      capabilities: fastCapabilities,
    });
    const readFast = await call("POST", AGENT_SPEED_ROUTES.settings, {
      token: bobToken,
      json: { agentId: "agent-ada" },
      capabilities: speedCapabilities,
    });
    check(
      "the older fast-mode route sets only Fast, so Ultrafast ends",
      oldFast.status === 200 &&
        isDeepStrictEqual(callsOf("updateAgent").at(-1), [{ agentId: "agent-ada", fastMode: true }]) &&
        isDeepStrictEqual(readFast.body, { speed: "fast" }),
      [summary(oldFast), summary(readFast)],
    );
    const standard = await call("POST", AGENT_SPEED_ROUTES.update, {
      token: bobToken,
      json: { agentId: "agent-ada", speed: "standard" },
      capabilities: speedCapabilities,
    });
    const missing = await call("POST", AGENT_SPEED_ROUTES.settings, {
      token: bobToken,
      json: { agentId: "agent-none" },
      capabilities: speedCapabilities,
    });
    check(
      "a member sets Standard, and an unknown agent gets 404",
      standard.status === 200 &&
        isDeepStrictEqual(standard.body, { speed: "standard" }) &&
        isDeepStrictEqual(callsOf("updateAgent").at(-1), [{ agentId: "agent-ada", fastMode: false }]) &&
        errorIs(missing, 404, sourceText("error.team.agentNotFound")),
      [summary(standard), summary(missing)],
    );
    const hiddenSet = await call("POST", AGENT_SPEED_ROUTES.update, {
      token: bobToken,
      json: { agentId: "agent-pi", speed: "fast" },
      capabilities: speedCapabilities,
      protocol: 6,
    });
    check(
      "a member cannot set the speed of an agent that the client protocol does not show",
      errorIs(hiddenSet, 404, sourceText("error.team.agentNotFound")) && callsOf("updateAgent").length === writes + 3,
      summary(hiddenSet),
    );
  }

  // ---- Compact now (context-compact-v1) ----
  {
    const compactCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, CONTEXT_COMPACT_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises context-compact-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(CONTEXT_COMPACT_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(CONTEXT_COMPACT_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", CONTEXT_COMPACT_ROUTES.compact, {
      token: bobToken,
      json: { agentId: "agent-ada" },
    });
    check(
      "the compact routes without the capability get 400 contextCompactUnsupported, and compact nothing",
      errorIs(unsupported, 400, sourceText("error.team.contextCompactUnsupported")) &&
        callsOf("compactAgentContext").length === 0,
      summary(unsupported),
    );
    const chat = await call("POST", CONTEXT_COMPACT_ROUTES.compact, {
      token: bobToken,
      json: { agentId: "agent-ada" },
      capabilities: compactCapabilities,
    });
    check(
      "a member compacts the agent's chat, with an empty answer",
      chat.status === 200 &&
        isDeepStrictEqual(chat.body, {}) &&
        isDeepStrictEqual(callsOf("compactAgentContext"), [["agent-ada"]]),
      summary(chat),
    );
    const busy = await call("POST", CONTEXT_COMPACT_ROUTES.compact, {
      token: bobToken,
      json: { agentId: "agent-oc" },
      capabilities: compactCapabilities,
    });
    check(
      "a refused compaction gets 409 with the host's sentence",
      errorIs(busy, 409, sourceText("error.agent.waitBeforeCompactContext")),
      summary(busy),
    );
    const missing = await call("POST", CONTEXT_COMPACT_ROUTES.compact, {
      token: bobToken,
      json: { agentId: "agent-none" },
      capabilities: compactCapabilities,
    });
    const hidden = await call("POST", CONTEXT_COMPACT_ROUTES.compact, {
      token: bobToken,
      json: { agentId: "agent-pi" },
      capabilities: compactCapabilities,
      protocol: 6,
    });
    check(
      "an unknown agent, and an agent that the client protocol does not show, get 404 and compact nothing",
      errorIs(missing, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(hidden, 404, sourceText("error.team.agentNotFound")) &&
        callsOf("compactAgentContext").length === 2,
      [summary(missing), summary(hidden)],
    );
  }

  // ---- Delete history and channel context (chat-history-v1) ----
  {
    const historyCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, CHAT_HISTORY_CAPABILITY];
    const deletes = () => callsOf("deleteAgentHistory");
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises chat-history-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(CHAT_HISTORY_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(CHAT_HISTORY_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", CHAT_HISTORY_ROUTES.agentDelete, {
      token: bobToken,
      json: { agentId: "agent-ada" },
    });
    const unsupportedChannel = await call("POST", CHAT_HISTORY_ROUTES.channelClear, {
      token: bobToken,
      json: { channelId: "channel-1" },
    });
    check(
      "the routes without the capability get 400 historyDeleteUnsupported or channelContextUnsupported, and delete nothing",
      errorIs(unsupported, 400, sourceText("error.team.historyDeleteUnsupported")) &&
        errorIs(unsupportedChannel, 400, sourceText("error.team.channelContextUnsupported")) &&
        deletes().length === 0,
      [summary(unsupported), summary(unsupportedChannel)],
    );
    const deleted = await call("POST", CHAT_HISTORY_ROUTES.agentDelete, {
      token: bobToken,
      json: { agentId: "agent-ada" },
      capabilities: historyCapabilities,
    });
    check(
      "a member who manages the agent deletes the history of its chat, with an empty answer",
      deleted.status === 200 && isDeepStrictEqual(deleted.body, {}) && isDeepStrictEqual(deletes(), [["agent-ada"]]),
      summary(deleted),
    );
    const busy = await call("POST", CHAT_HISTORY_ROUTES.agentDelete, {
      token: bobToken,
      json: { agentId: "agent-oc" },
      capabilities: historyCapabilities,
    });
    check(
      "a delete while work runs gets 409 with the host's sentence",
      errorIs(busy, 409, sourceText("error.agent.waitBeforeDeleteHistory")),
      summary(busy),
    );
    accessLevels = { revision: 1, everyone: { "agent-ada": "chat" }, roles: [] };
    const chatOnly = await call("POST", CHAT_HISTORY_ROUTES.agentDelete, {
      token: bobToken,
      json: { agentId: "agent-ada" },
      capabilities: historyCapabilities,
    });
    const admin = await call("POST", CHAT_HISTORY_ROUTES.agentDelete, {
      token: adaToken,
      json: { agentId: "agent-ada" },
      capabilities: historyCapabilities,
    });
    accessLevels = { revision: 2, everyone: {}, roles: [] };
    check(
      "with chat on the agent, a member gets 403 agentManageDenied; an admin deletes the history",
      errorIs(chatOnly, 403, sourceText("error.team.agentManageDenied")) &&
        admin.status === 200 &&
        isDeepStrictEqual(deletes(), [["agent-ada"], ["agent-oc"], ["agent-ada"]]),
      [summary(chatOnly), summary(admin)],
    );
    const missing = await call("POST", CHAT_HISTORY_ROUTES.agentDelete, {
      token: bobToken,
      json: { agentId: "agent-none" },
      capabilities: historyCapabilities,
    });
    const hidden = await call("POST", CHAT_HISTORY_ROUTES.agentDelete, {
      token: bobToken,
      json: { agentId: "agent-pi" },
      capabilities: historyCapabilities,
      protocol: 6,
    });
    check(
      "an unknown agent, and an agent that the client protocol does not show, get 404 and delete nothing",
      errorIs(missing, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(hidden, 404, sourceText("error.team.agentNotFound")) &&
        deletes().length === 3,
      [summary(missing), summary(hidden)],
    );
    // This host has no channel service, so the channel routes answer as every channel route does.
    // `channel-notifications-e2e.ts` runs the real channel service.
    const channelRoutes = [
      CHAT_HISTORY_ROUTES.channelClear,
      CHAT_HISTORY_ROUTES.channelCompact,
      CHAT_HISTORY_ROUTES.channelDelete,
    ];
    const channel = await Promise.all(
      channelRoutes.map((route) =>
        call("POST", route, {
          token: bobToken,
          json: { channelId: "channel-1" },
          capabilities: [...historyCapabilities, CHANNEL_CHATS_CAPABILITY],
        }),
      ),
    );
    check(
      "the channel routes on a host without channels get 400 channelsUnsupported",
      channel.every((answer) => errorIs(answer, 400, sourceText("error.team.channelsUnsupported"))),
      channel.map(summary),
    );
  }

  // ---- Delete a message (message-delete-v1) ----
  {
    const deleteCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, MESSAGE_DELETE_CAPABILITY];
    const deletes = () => callsOf("deleteConversationMessage");
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises message-delete-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(MESSAGE_DELETE_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(MESSAGE_DELETE_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", MESSAGE_DELETE_ROUTES.agent, {
      token: bobToken,
      json: { agentId: "agent-ada", messageId: "message-1" },
    });
    check(
      "the delete routes without the capability get 400 messageDeleteUnsupported, and delete nothing",
      errorIs(unsupported, 400, sourceText("error.team.messageDeleteUnsupported")) && deletes().length === 0,
      summary(unsupported),
    );
    const chat = await call("POST", MESSAGE_DELETE_ROUTES.agent, {
      token: bobToken,
      json: { agentId: "agent-ada", messageId: "message-1" },
      capabilities: deleteCapabilities,
    });
    const task = await call("POST", MESSAGE_DELETE_ROUTES.task, {
      token: bobToken,
      json: { agentId: "agent-ada", taskId: "task-1", messageId: "message-2" },
      capabilities: deleteCapabilities,
    });
    check(
      "a member who manages the agent deletes any message of its chat and of one of its tasks, with an empty answer",
      chat.status === 200 &&
        isDeepStrictEqual(chat.body, {}) &&
        task.status === 200 &&
        isDeepStrictEqual(task.body, {}) &&
        isDeepStrictEqual(deletes(), [
          [
            { agentId: "agent-ada", messageId: "message-1" },
            { memberId: bobId, deleteAny: true },
          ],
          [
            { agentId: "agent-ada", taskId: "task-1", messageId: "message-2" },
            { memberId: bobId, deleteAny: true },
          ],
        ]),
      [summary(chat), summary(task), deletes()],
    );
    const busy = await call("POST", MESSAGE_DELETE_ROUTES.agent, {
      token: bobToken,
      json: { agentId: "agent-ada", messageId: "message-busy" },
      capabilities: deleteCapabilities,
    });
    const gone = await call("POST", MESSAGE_DELETE_ROUTES.task, {
      token: bobToken,
      json: { agentId: "agent-ada", taskId: "task-1", messageId: "message-gone" },
      capabilities: deleteCapabilities,
    });
    check(
      "a refused delete gets 409 for a running turn and 404 for a message that is not shown, with the host's sentence",
      errorIs(busy, 409, sourceText("error.backend.messageDeleteBusy")) &&
        errorIs(gone, 404, sourceText("error.backend.messageDeleteNotFound")),
      [summary(busy), summary(gone)],
    );
    accessLevels = { revision: 1, everyone: { "agent-ada": "chat" }, roles: [] };
    const before = deletes().length;
    const others = await call("POST", MESSAGE_DELETE_ROUTES.agent, {
      token: bobToken,
      json: { agentId: "agent-ada", messageId: "message-of-someone" },
      capabilities: deleteCapabilities,
    });
    const own = await call("POST", MESSAGE_DELETE_ROUTES.agent, {
      token: bobToken,
      json: { agentId: "agent-ada", messageId: `message-of-${bobId}` },
      capabilities: deleteCapabilities,
    });
    const admin = await call("POST", MESSAGE_DELETE_ROUTES.agent, {
      token: adaToken,
      json: { agentId: "agent-ada", messageId: "message-of-someone" },
      capabilities: deleteCapabilities,
    });
    check(
      "with chat on the agent, a member gets 403 for another message and deletes their own; an admin deletes any",
      errorIs(others, 403, sourceText("error.backend.messageDeleteForbidden")) &&
        own.status === 200 &&
        admin.status === 200 &&
        isDeepStrictEqual(deletes().slice(before), [
          [
            { agentId: "agent-ada", messageId: "message-of-someone" },
            { memberId: bobId, deleteAny: false },
          ],
          [
            { agentId: "agent-ada", messageId: `message-of-${bobId}` },
            { memberId: bobId, deleteAny: false },
          ],
          [
            { agentId: "agent-ada", messageId: "message-of-someone" },
            { memberId: adaId, deleteAny: true },
          ],
        ]),
      [summary(others), summary(own), summary(admin)],
    );
    accessLevels = { revision: 2, everyone: { "agent-ada": "view" }, roles: [] };
    const viewOnly = await call("POST", MESSAGE_DELETE_ROUTES.agent, {
      token: bobToken,
      json: { agentId: "agent-ada", messageId: `message-of-${bobId}` },
      capabilities: deleteCapabilities,
    });
    accessLevels = { revision: 3, everyone: {}, roles: [] };
    check(
      "a member who can only view the agent gets 403 agentViewOnly, and the host deletes nothing",
      errorIs(viewOnly, 403, sourceText("error.team.agentViewOnly")) && deletes().length === before + 3,
      summary(viewOnly),
    );
    const missing = await call("POST", MESSAGE_DELETE_ROUTES.agent, {
      token: bobToken,
      json: { agentId: "agent-none", messageId: "message-1" },
      capabilities: deleteCapabilities,
    });
    const hiddenAgent = await call("POST", MESSAGE_DELETE_ROUTES.task, {
      token: bobToken,
      json: { agentId: "agent-pi", taskId: "task-1", messageId: "message-1" },
      capabilities: deleteCapabilities,
      protocol: 6,
    });
    check(
      "an unknown agent, and an agent that the client protocol does not show, get 404 and delete nothing",
      errorIs(missing, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(hiddenAgent, 404, sourceText("error.team.agentNotFound")) &&
        deletes().length === before + 3,
      [summary(missing), summary(hiddenAgent)],
    );
    // This host has no channel service, so the channel route answers as every channel route does.
    // `channel-notifications-e2e.ts` runs the real channel service.
    const channel = await call("POST", MESSAGE_DELETE_ROUTES.channel, {
      token: bobToken,
      json: { channelId: "channel-1", messageId: "message-1" },
      capabilities: [...deleteCapabilities, CHANNEL_CHATS_CAPABILITY],
    });
    check(
      "the channel delete route on a host without channels gets 400 channelsUnsupported",
      errorIs(channel, 400, sourceText("error.team.channelsUnsupported")),
      summary(channel),
    );
  }

  // ---- Mark unread from a message (conversation-unread-from-v1) ----
  {
    const unreadCapabilities = [AGENT_HIDDEN_CAPABILITY, CONVERSATION_UNREAD_FROM_CAPABILITY];
    const marks = () => callsOf("markConversationUnread");
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises conversation-unread-from-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(CONVERSATION_UNREAD_FROM_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(CONVERSATION_UNREAD_FROM_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", CONVERSATION_UNREAD_FROM_ROUTE, {
      token: bobToken,
      json: { agentId: "agent-ada", fromMessageId: "message-1" },
    });
    check(
      "the route without the capability gets 400 markUnreadUnsupported, and marks nothing",
      errorIs(unsupported, 400, sourceText("error.team.markUnreadUnsupported")) && marks().length === 0,
      summary(unsupported),
    );
    accessLevels = { revision: 4, everyone: { "agent-ada": "view" }, roles: [] };
    const viewer = await call("POST", CONVERSATION_UNREAD_FROM_ROUTE, {
      token: bobToken,
      json: { agentId: "agent-ada", fromMessageId: "message-1" },
      capabilities: unreadCapabilities,
    });
    accessLevels = { revision: 5, everyone: {}, roles: [] };
    check(
      "a member who can view the agent marks a message unread for themselves and gets the new read state, with the markers that their client does not show",
      viewer.status === 200 &&
        isDeepStrictEqual(viewer.body, {
          unreadCount: 2,
          firstUnreadMessageId: "message-1",
          throughMessageId: "before-message-1",
        }) &&
        isDeepStrictEqual(marks(), [
          [
            "agent-ada",
            bobId,
            "message-1",
            {
              excludeRoutineEvents: true,
              excludeRoutineRunEvents: true,
              excludeHostedSiteEvents: true,
              excludeRoutineQuietAnswers: true,
            },
          ],
        ]),
      [summary(viewer), marks()],
    );
    const gone = await call("POST", CONVERSATION_UNREAD_FROM_ROUTE, {
      token: bobToken,
      json: { agentId: "agent-ada", fromMessageId: "message-gone" },
      capabilities: unreadCapabilities,
    });
    const missing = await call("POST", CONVERSATION_UNREAD_FROM_ROUTE, {
      token: bobToken,
      json: { agentId: "agent-none", fromMessageId: "message-1" },
      capabilities: unreadCapabilities,
    });
    const hiddenAgent = await call("POST", CONVERSATION_UNREAD_FROM_ROUTE, {
      token: bobToken,
      json: { agentId: "agent-pi", fromMessageId: "message-1" },
      capabilities: unreadCapabilities,
      protocol: 6,
    });
    check(
      "a message the chat does not show, an unknown agent, and a hidden agent get 404 and mark nothing",
      errorIs(gone, 404, sourceText("error.backend.readBoundaryUnavailable")) &&
        errorIs(missing, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(hiddenAgent, 404, sourceText("error.team.agentNotFound")) &&
        marks().length === 1,
      [summary(gone), summary(missing), summary(hiddenAgent)],
    );
    const malformed = await call("POST", CONVERSATION_UNREAD_FROM_ROUTE, {
      token: bobToken,
      json: { agentId: "agent-ada" },
      capabilities: unreadCapabilities,
    });
    check(
      "a body without fromMessageId fails the wire codec and marks nothing",
      malformed.status === 400 && marks().length === 1,
      summary(malformed),
    );
  }

  // ---- Memory review (memory-review-v1) ----
  {
    const capabilities = [MEMORY_REVIEW_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 7 });
    check(
      "the host advertises memory-review-v1",
      list(field(compatibility.body, "capabilities")).includes(MEMORY_REVIEW_CAPABILITY),
      summary(compatibility),
    );
    const adminRead = await call("POST", MEMORY_REVIEW_ROUTES.settings, { token: adaToken, json: {}, capabilities });
    check(
      "an admin reads the default memory review of 20 turns and the values the host permits",
      adminRead.status === 200 && isDeepStrictEqual(adminRead.body, { interval: 20, choices: [0, 10, 20, 40] }),
      summary(adminRead),
    );
    const unsupported = await call("POST", MEMORY_REVIEW_ROUTES.settings, { token: adaToken, json: {} });
    check(
      "the memory review routes without the capability get 400 memoryReviewUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.memoryReviewUnsupported")),
      summary(unsupported),
    );
    const memberRead = await call("POST", MEMORY_REVIEW_ROUTES.settings, { token: bobToken, json: {}, capabilities });
    const memberSet = await call("POST", MEMORY_REVIEW_ROUTES.update, {
      token: bobToken,
      json: { interval: 0 },
      capabilities,
    });
    const invalid = await call("POST", MEMORY_REVIEW_ROUTES.update, {
      token: adaToken,
      json: { interval: 15 },
      capabilities,
    });
    check(
      "a member cannot read or set the memory review, the host refuses a value it does not permit, and nothing is saved",
      errorIs(memberRead, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSet, 403, sourceText("error.team.adminRequired")) &&
        invalid.status === 400 &&
        memoryReview.get().interval === 20 &&
        !existsSync(memoryReviewFile),
      [summary(memberRead), summary(memberSet), summary(invalid)],
    );
    const off = await call("POST", MEMORY_REVIEW_ROUTES.update, {
      token: adaToken,
      json: { interval: 0 },
      capabilities,
    });
    const reloaded = new MemoryReviewPreferenceStore(memoryReviewFile);
    await runCauseEffect(reloaded.load());
    check(
      "an admin turns the memory review off; the host saves it and a restart reads it",
      off.status === 200 &&
        isDeepStrictEqual(off.body, { interval: 0, choices: [0, 10, 20, 40] }) &&
        memoryReview.get().interval === 0 &&
        reloaded.get().interval === 0,
      summary(off),
    );
    const on = await call("POST", MEMORY_REVIEW_ROUTES.update, {
      token: adaToken,
      json: { interval: 40 },
      capabilities,
    });
    check(
      "an admin turns the memory review on again at 40 turns",
      on.status === 200 && field(on.body, "interval") === 40 && memoryReview.get().interval === 40,
      summary(on),
    );
  }

  // ---- Skill learning (skill-learning-v1) ----
  {
    const capabilities = [SKILL_LEARNING_CAPABILITY];
    const choices = ["automatic", "ask", "off"];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises skill-learning-v1 on protocol 9 only",
      list(field(compatibility.body, "capabilities")).includes(SKILL_LEARNING_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(SKILL_LEARNING_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const adminRead = await call("POST", SKILL_LEARNING_ROUTES.settings, { token: adaToken, json: {}, capabilities });
    check(
      "an admin reads the default automatic skill learning and the values the host permits",
      adminRead.status === 200 && isDeepStrictEqual(adminRead.body, { mode: "automatic", choices }),
      summary(adminRead),
    );
    const unsupported = await call("POST", SKILL_LEARNING_ROUTES.settings, { token: adaToken, json: {} });
    check(
      "the skill learning routes without the capability get 400 skillLearningUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.skillLearningUnsupported")),
      summary(unsupported),
    );
    const memberRead = await call("POST", SKILL_LEARNING_ROUTES.settings, { token: bobToken, json: {}, capabilities });
    const memberSet = await call("POST", SKILL_LEARNING_ROUTES.update, {
      token: bobToken,
      json: { mode: "off" },
      capabilities,
    });
    const invalid = await call("POST", SKILL_LEARNING_ROUTES.update, {
      token: adaToken,
      json: { mode: "always" },
      capabilities,
    });
    check(
      "a member cannot read or set skill learning, the host refuses a value it does not permit, and nothing is saved",
      errorIs(memberRead, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSet, 403, sourceText("error.team.adminRequired")) &&
        invalid.status === 400 &&
        skillLearning.get().mode === "automatic" &&
        !existsSync(skillLearningFile),
      [summary(memberRead), summary(memberSet), summary(invalid)],
    );
    const off = await call("POST", SKILL_LEARNING_ROUTES.update, {
      token: adaToken,
      json: { mode: "off" },
      capabilities,
    });
    const reloaded = new SkillLearningPreferenceStore(skillLearningFile);
    await runCauseEffect(reloaded.load());
    check(
      "an admin turns skill learning off; the host saves it and a restart reads it",
      off.status === 200 &&
        isDeepStrictEqual(off.body, { mode: "off", choices }) &&
        skillLearning.get().mode === "off" &&
        reloaded.get().mode === "off",
      summary(off),
    );
    const ask = await call("POST", SKILL_LEARNING_ROUTES.update, {
      token: adaToken,
      json: { mode: "ask" },
      capabilities,
    });
    check(
      "an admin sets skill learning to ask first",
      ask.status === 200 && field(ask.body, "mode") === "ask" && skillLearning.get().mode === "ask",
      summary(ask),
    );

    // The skill name of a skill question reaches only a client with the capability.
    const skillPagePath = `${TEAM_API_ROUTES.agent.conversationPage("agent-ada")}?around=skill-question`;
    const namedPage = await call("GET", skillPagePath, { token: bobToken, protocol: TEAM_PROTOCOL_V9, capabilities });
    const plainPage = await call("GET", skillPagePath, { token: bobToken, protocol: TEAM_PROTOCOL_V9 });
    const pageQuestion = (reply: Reply) => list(field(reply.body, "messages"))[0];
    check(
      "a conversation page carries the skill name of a skill question only with skill-learning-v1",
      namedPage.status === 200 &&
        isDeepStrictEqual(field(pageQuestion(namedPage), "skillSuggestion"), { name: "Weekly report" }) &&
        field(pageQuestion(namedPage), "itemType") === "skill-suggestion:create" &&
        plainPage.status === 200 &&
        field(pageQuestion(plainPage), "itemType") === "skill-suggestion:create" &&
        field(pageQuestion(plainPage), "skillSuggestion") === undefined,
      [summary(namedPage), summary(plainPage)],
    );

    // A member presses Save on a suggestion card. The host writes the skill in the background.
    const saveUnsupported = await call("POST", SKILL_LEARNING_ROUTES.save, {
      token: bobToken,
      json: { agentId: "agent-ada", messageId: "suggestion-1" },
    });
    const saveMalformed = await call("POST", SKILL_LEARNING_ROUTES.save, {
      token: bobToken,
      json: { agentId: "agent-ada", messageId: "" },
      capabilities,
    });
    // Protocol 6 does not know Pi, so the host hides `agent-pi`.
    const saveHidden = await call("POST", SKILL_LEARNING_ROUTES.save, {
      token: bobToken,
      protocol: 6,
      json: { agentId: "agent-pi", messageId: "suggestion-1" },
      capabilities,
    });
    const saveMissing = await call("POST", SKILL_LEARNING_ROUTES.save, {
      token: bobToken,
      json: { agentId: "agent-gone", messageId: "suggestion-1" },
      capabilities,
    });
    accessLevels = { revision: 6, everyone: { "agent-ada": "view" }, roles: [] };
    const saveViewer = await call("POST", SKILL_LEARNING_ROUTES.save, {
      token: bobToken,
      json: { agentId: "agent-ada", messageId: "suggestion-1" },
      capabilities,
    });
    accessLevels = { revision: 7, everyone: {}, roles: [] };
    check(
      "a skill save without the capability, with a bad body, to a hidden or missing agent, or from a viewer reaches no agent",
      errorIs(saveUnsupported, 400, sourceText("error.team.skillLearningUnsupported")) &&
        saveMalformed.status === 400 &&
        errorIs(saveHidden, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(saveMissing, 404, sourceText("error.team.agentNotFound")) &&
        saveViewer.status === 403 &&
        callsOf("saveSkillSuggestion").length === 0,
      [
        summary(saveUnsupported),
        summary(saveMalformed),
        summary(saveHidden),
        summary(saveMissing),
        summary(saveViewer),
      ],
    );
    const saved = await call("POST", SKILL_LEARNING_ROUTES.save, {
      token: bobToken,
      json: { agentId: "agent-ada", messageId: "suggestion-1" },
      capabilities,
    });
    const notSaved = await call("POST", SKILL_LEARNING_ROUTES.save, {
      token: bobToken,
      json: { agentId: "agent-ada", messageId: "suggestion-2" },
      capabilities,
    });
    check(
      "a member with chat level saves a suggestion; the host gets the agent and message, and a host that cannot save says so",
      saved.status === 200 &&
        isDeepStrictEqual(saved.body, { saved: true }) &&
        notSaved.status === 200 &&
        isDeepStrictEqual(notSaved.body, { saved: false }) &&
        isDeepStrictEqual(callsOf("saveSkillSuggestion"), [
          [{ agentId: "agent-ada", messageId: "suggestion-1" }],
          [{ agentId: "agent-ada", messageId: "suggestion-2" }],
        ]),
      [summary(saved), summary(notSaved)],
    );
  }

  // ---- Skills from GitHub (github-skills-v1) ----
  {
    const capabilities = [SKILLS_ADMIN_CAPABILITY, GITHUB_SKILLS_CAPABILITY];
    const v9 = { protocol: TEAM_PROTOCOL_V9, capabilities };
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises github-skills-v1 on protocol 9 only",
      list(field(compatibility.body, "capabilities")).includes(GITHUB_SKILLS_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(GITHUB_SKILLS_CAPABILITY),
    );

    const read = await call("POST", GITHUB_SKILLS_ROUTES.read, {
      ...v9,
      token: adaToken,
      json: { link: "https://github.com/acme/skills" },
    });
    const skills = list(field(read.body, "skills"));
    const ids = skills.map((skill) => field(skill, "id"));
    check(
      "an admin reads a repository link: the host pins the commit and lists each top skill folder once",
      read.status === 200 &&
        field(read.body, "owner") === "acme" &&
        field(read.body, "repo") === "skills" &&
        field(read.body, "commit") === GITHUB_COMMIT &&
        field(read.body, "committedAt") === "2026-11-01T10:00:00Z" &&
        isDeepStrictEqual(ids, [
          `github:acme/skills@${GITHUB_COMMIT}:skills/docx`,
          `github:acme/skills@${GITHUB_COMMIT}:skills/pdf`,
        ]) &&
        field(skills[1], "description") === "Read and fill PDF forms." &&
        field(skills[1], "instructions") === "# PDF" &&
        isDeepStrictEqual(field(skills[1], "files"), ["SKILL.md", "reference.md"]),
      summary(read),
    );

    const fetchesBefore = githubFetches.length;
    const noCapability = await call("POST", GITHUB_SKILLS_ROUTES.read, {
      protocol: TEAM_PROTOCOL_V9,
      capabilities: [SKILLS_ADMIN_CAPABILITY],
      token: adaToken,
      json: { link: "https://github.com/acme/skills" },
    });
    const member = await call("POST", GITHUB_SKILLS_ROUTES.read, {
      ...v9,
      token: bobToken,
      json: { link: "https://github.com/acme/skills" },
    });
    check(
      "without the capability the read gets 400, a member gets 403, and the host does not contact GitHub",
      errorIs(noCapability, 400, sourceText("error.skill.githubHostTooOld")) &&
        errorIs(member, 403, sourceText("error.team.adminRequired")) &&
        githubFetches.length === fetchesBefore,
      { noCapability: summary(noCapability), member: summary(member) },
    );

    const missing = await call("POST", GITHUB_SKILLS_ROUTES.read, {
      ...v9,
      token: adaToken,
      json: { link: "https://github.com/acme/private" },
    });
    const empty = await call("POST", GITHUB_SKILLS_ROUTES.read, {
      ...v9,
      token: adaToken,
      json: { link: "https://github.com/acme/skills/tree/main/docs" },
    });
    const invalid = await call("POST", GITHUB_SKILLS_ROUTES.read, {
      ...v9,
      token: adaToken,
      json: { link: "https://example.com/acme/skills" },
    });
    check(
      "a missing repository, a folder with no SKILL.md and a link that is not GitHub get the admin's reason",
      errorIs(missing, 409, sourceText("error.skill.githubNotFound", { repository: "acme/private" })) &&
        errorIs(empty, 409, sourceText("error.skill.githubNoSkills", { folder: "acme/skills/docs" })) &&
        errorIs(invalid, 409, sourceText("error.skill.githubLinkInvalid")),
      { missing: summary(missing), empty: summary(empty), invalid: summary(invalid) },
    );

    const skillId = `github:acme/skills@${GITHUB_COMMIT}:skills/pdf`;
    const installsBefore = callsOf("installSkill").length;
    const oldClient = await call("POST", SKILLS_ADMIN_ROUTES.install, {
      protocol: TEAM_PROTOCOL_V9,
      capabilities: [SKILLS_ADMIN_CAPABILITY],
      token: adaToken,
      json: { agentId: "agent-ada", skillId },
    });
    const install = await call("POST", SKILLS_ADMIN_ROUTES.install, {
      ...v9,
      token: adaToken,
      json: { agentId: "agent-ada", skillId },
    });
    check(
      "skills-admin-v1 installs a GitHub skill id only for a client with github-skills-v1",
      errorIs(oldClient, 400, sourceText("error.skill.githubHostTooOld")) &&
        install.status === 200 &&
        field(install.body, "skillId") === skillId &&
        isDeepStrictEqual(callsOf("installSkill").slice(installsBefore), [[{ agentId: "agent-ada", skillId }]]),
      { oldClient: summary(oldClient), install: summary(install) },
    );
  }

  // ---- Teach a task (browser-teach-v1) ----
  {
    const capabilities = [BROWSER_TEACH_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises browser-teach-v1 on protocol 9 only",
      list(field(compatibility.body, "capabilities")).includes(BROWSER_TEACH_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(BROWSER_TEACH_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", BROWSER_TEACH_ROUTES.start, { token: bobToken, json: { tabId: "tab-1" } });
    check(
      "the teach routes without the capability get 400 browserTeachUnsupported",
      errorIs(unsupported, 400, sourceText("error.backend.browserTeachUnsupported")) &&
        callsOf("startTeach").length === 0,
      summary(unsupported),
    );
    const started = await call("POST", BROWSER_TEACH_ROUTES.start, {
      token: bobToken,
      json: { tabId: "tab-1" },
      capabilities,
    });
    const startCall = callsOf("startTeach").at(-1);
    check(
      "a member starts a recording; the host gets the tab and the member's session as the holder",
      started.status === 200 &&
        isDeepStrictEqual(started.body, {}) &&
        isDeepStrictEqual(startCall, ["tab-1", "member", true]),
      [summary(started), startCall],
    );
    const hidden = await call("POST", BROWSER_TEACH_ROUTES.start, {
      token: bobToken,
      json: { tabId: "tab-private" },
      capabilities,
    });
    check(
      "a member cannot record in a private tab",
      errorIs(hidden, 404, sourceText("error.backend.browserTabNotFound")) &&
        !callsOf("startTeach").some((args) => args[0] === "tab-private"),
      summary(hidden),
    );
    const noSave = await call("POST", BROWSER_TEACH_ROUTES.stop, {
      token: bobToken,
      json: { tabId: "tab-1" },
      capabilities,
    });
    const saved = await call("POST", BROWSER_TEACH_ROUTES.stop, {
      token: bobToken,
      json: { tabId: "tab-1", save: true },
      capabilities,
    });
    const discarded = await call("POST", BROWSER_TEACH_ROUTES.stop, {
      token: bobToken,
      json: { tabId: "tab-1", save: false },
      capabilities,
    });
    check(
      "stop needs `save`; a saved recording gives its steps, which the client decoder takes, and a discarded one gives none",
      noSave.status === 400 &&
        saved.status === 200 &&
        isDeepStrictEqual(decodeBrowserTeachSteps(saved.body), TEACH_STEPS) &&
        discarded.status === 200 &&
        isDeepStrictEqual(discarded.body, { steps: [] }) &&
        isDeepStrictEqual(
          callsOf("stopTeach").map((args) => [args[0], args[2]]),
          [
            ["tab-1", true],
            ["tab-1", false],
          ],
        ),
      [summary(noSave), summary(saved), summary(discarded)],
    );
  }

  // ---- Learn from my browsing (browsing-memory-v1) ----
  {
    const capabilities = [BROWSING_MEMORY_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises browsing-memory-v1 on protocol 9 only",
      list(field(compatibility.body, "capabilities")).includes(BROWSING_MEMORY_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(BROWSING_MEMORY_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const adminRead = await call("POST", BROWSING_MEMORY_ROUTES.settings, { token: adaToken, json: {}, capabilities });
    check(
      "an admin reads the default: learning from browsing is off",
      adminRead.status === 200 && isDeepStrictEqual(adminRead.body, { enabled: false }),
      summary(adminRead),
    );
    const unsupported = await call("POST", BROWSING_MEMORY_ROUTES.settings, { token: adaToken, json: {} });
    check(
      "the browsing memory routes without the capability get 400 browsingMemoryUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.browsingMemoryUnsupported")),
      summary(unsupported),
    );
    const memberRead = await call("POST", BROWSING_MEMORY_ROUTES.settings, { token: bobToken, json: {}, capabilities });
    const memberSet = await call("POST", BROWSING_MEMORY_ROUTES.update, {
      token: bobToken,
      json: { enabled: true },
      capabilities,
    });
    const invalid = await call("POST", BROWSING_MEMORY_ROUTES.update, {
      token: adaToken,
      json: { enabled: "yes" },
      capabilities,
    });
    check(
      "a member cannot read or set browsing memory, the host refuses a value that is not a boolean, and nothing is saved",
      errorIs(memberRead, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSet, 403, sourceText("error.team.adminRequired")) &&
        invalid.status === 400 &&
        !browsingMemory.get().enabled &&
        !existsSync(browsingMemoryFile),
      [summary(memberRead), summary(memberSet), summary(invalid)],
    );
    const on = await call("POST", BROWSING_MEMORY_ROUTES.update, {
      token: adaToken,
      json: { enabled: true },
      capabilities,
    });
    const reloaded = new BrowsingMemoryPreferenceStore(browsingMemoryFile);
    await runCauseEffect(reloaded.load());
    check(
      "an admin turns learning from browsing on; the host saves it and a restart reads it",
      on.status === 200 &&
        isDeepStrictEqual(on.body, { enabled: true }) &&
        browsingMemory.get().enabled &&
        reloaded.get().enabled,
      summary(on),
    );
    const off = await call("POST", BROWSING_MEMORY_ROUTES.update, {
      token: adaToken,
      json: { enabled: false },
      capabilities,
    });
    check(
      "an admin turns learning from browsing off again",
      off.status === 200 && isDeepStrictEqual(off.body, { enabled: false }) && !browsingMemory.get().enabled,
      summary(off),
    );
  }

  // ---- Server key change (host-key-rotation-v1) ----
  {
    const capabilities = [HOST_KEY_ROTATION_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises host-key-rotation-v1 to a protocol 9 peer and not to a protocol 8 peer",
      list(field(compatibility.body, "capabilities")).includes(HOST_KEY_ROTATION_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(HOST_KEY_ROTATION_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", HOST_KEY_ROTATION_ROUTES.rotate, { token: owner.sessionToken, json: {} });
    check(
      "the server key route without the capability gets 400 hostKeyRotationUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.hostKeyRotationUnsupported")),
      summary(unsupported),
    );
    const adminRotate = await call("POST", HOST_KEY_ROTATION_ROUTES.rotate, {
      token: adaToken,
      json: {},
      capabilities,
    });
    const memberRotate = await call("POST", HOST_KEY_ROTATION_ROUTES.rotate, {
      token: bobToken,
      json: {},
      capabilities,
    });
    check(
      "an admin and a member cannot change the server key, and the host does not start a change",
      errorIs(adminRotate, 403, sourceText("error.team.ownerRequired")) &&
        errorIs(memberRotate, 403, sourceText("error.team.ownerRequired")) &&
        callsOf("rotateHostKey").length === 0,
      [summary(adminRotate), summary(memberRotate)],
    );
    const ownerRotate = await call("POST", HOST_KEY_ROTATION_ROUTES.rotate, {
      token: owner.sessionToken,
      json: {},
      capabilities,
    });
    check(
      "the owner changes the server key and gets only the new public key",
      ownerRotate.status === 200 &&
        isDeepStrictEqual(ownerRotate.body, { publicKey: ROTATED_HOST_KEY }) &&
        callsOf("rotateHostKey").length === 1,
      summary(ownerRotate),
    );
    refuseHostKeyRotation = true;
    const refusedRotate = await call("POST", HOST_KEY_ROTATION_ROUTES.rotate, {
      token: owner.sessionToken,
      json: {},
      capabilities,
    });
    refuseHostKeyRotation = false;
    check(
      "a refused key change gives the owner 409 with the reason, not a host fault",
      errorIs(refusedRotate, 409, sourceText("error.host.keyRotationRefused")),
      summary(refusedRotate),
    );
  }

  // ---- Servers on the host computer (local-servers-v1) ----
  {
    const capabilities = [LOCAL_SERVERS_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises local-servers-v1 to a protocol 9 peer and not to a protocol 8 peer",
      list(field(compatibility.body, "capabilities")).includes(LOCAL_SERVERS_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(LOCAL_SERVERS_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", LOCAL_SERVERS_ROUTES.list, { token: owner.sessionToken, json: {} });
    check(
      "the local servers route without the capability gets 400 localServersUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.localServersUnsupported")),
      summary(unsupported),
    );
    const adminCreate = await call("POST", LOCAL_SERVERS_ROUTES.create, {
      token: adaToken,
      json: { name: "Admin studio" },
      capabilities,
    });
    const memberList = await call("POST", LOCAL_SERVERS_ROUTES.list, { token: bobToken, json: {}, capabilities });
    check(
      "an admin and a member cannot list or create servers on the host computer",
      errorIs(adminCreate, 403, sourceText("error.team.ownerRequired")) &&
        errorIs(memberList, 403, sourceText("error.team.ownerRequired")) &&
        callsOf("createLocalServer").length === 0,
      [summary(adminCreate), summary(memberList)],
    );
    const shortName = await call("POST", LOCAL_SERVERS_ROUTES.create, {
      token: owner.sessionToken,
      json: { name: "Lab" },
      capabilities,
    });
    check(
      "a name that the server name check refuses gives the owner 409 with the reason",
      errorIs(
        shortName,
        409,
        sourceText("error.team.serverNameLength", { min: INPUT_LIMITS.serverNameMin, max: INPUT_LIMITS.serverName }),
      ) && callsOf("createLocalServer").length === 0,
      summary(shortName),
    );
    const ownerCreate = await call("POST", LOCAL_SERVERS_ROUTES.create, {
      token: owner.sessionToken,
      json: { name: "Design studio" },
      capabilities,
    });
    const ownerList = await call("POST", LOCAL_SERVERS_ROUTES.list, {
      token: owner.sessionToken,
      json: {},
      capabilities,
    });
    const created = { serverId: "local-server-1", name: "Design studio", published: true };
    check(
      "the owner creates a server on the host computer and then lists it with the limit",
      ownerCreate.status === 200 &&
        isDeepStrictEqual(ownerCreate.body, created) &&
        ownerList.status === 200 &&
        isDeepStrictEqual(ownerList.body, { servers: [created], limit: 5 }) &&
        isDeepStrictEqual(callsOf("createLocalServer"), [["Design studio"]]),
      [summary(ownerCreate), summary(ownerList)],
    );
    const memberDelete = await call("POST", LOCAL_SERVERS_ROUTES.delete, {
      token: bobToken,
      json: { serverId: created.serverId },
      capabilities,
    });
    const unknownDelete = await call("POST", LOCAL_SERVERS_ROUTES.delete, {
      token: owner.sessionToken,
      json: { serverId: "not-on-this-computer" },
      capabilities,
    });
    check(
      "a member cannot delete a server on the host computer, and a server that is not there gets 409",
      errorIs(memberDelete, 403, sourceText("error.team.ownerRequired")) &&
        errorIs(unknownDelete, 409, sourceText("error.remote.localServerNotFound")) &&
        callsOf("deleteLocalServer").length === 0,
      [summary(memberDelete), summary(unknownDelete)],
    );
    const ownerDelete = await call("POST", LOCAL_SERVERS_ROUTES.delete, {
      token: owner.sessionToken,
      json: { serverId: created.serverId },
      capabilities,
    });
    const afterDelete = await call("POST", LOCAL_SERVERS_ROUTES.list, {
      token: owner.sessionToken,
      json: {},
      capabilities,
    });
    check(
      "the owner deletes a server on the host computer, and the list no longer has it",
      ownerDelete.status === 200 &&
        isDeepStrictEqual(ownerDelete.body, {}) &&
        isDeepStrictEqual(afterDelete.body, { servers: [], limit: 5 }) &&
        isDeepStrictEqual(callsOf("deleteLocalServer"), [[created.serverId]]),
      [summary(ownerDelete), summary(afterDelete)],
    );
  }

  // ---- Agent notification levels (agent-notification-levels-v1) ----
  {
    const capabilities = [AGENT_NOTIFICATION_LEVELS_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    check(
      "the host advertises agent-notification-levels-v1 to a protocol 9 peer",
      list(field(compatibility.body, "capabilities")).includes(AGENT_NOTIFICATION_LEVELS_CAPABILITY) &&
        list(field(compatibility.body, "capabilities")).includes(TEAM_LONG_CAPABILITY_LISTS_CAPABILITY),
      summary(compatibility),
    );
    // Protocols 7 and 8 read at most 128 capabilities, so their list leaves out the protocol 9 ones.
    for (const protocol of [7, 8]) {
      const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol });
      const names = list(field(older.body, "capabilities"));
      check(
        `a protocol ${protocol} peer gets at most 128 capabilities and none of protocol 9`,
        older.status === 200 &&
          names.length <= 128 &&
          !names.includes(AGENT_NOTIFICATION_LEVELS_CAPABILITY) &&
          !names.includes(TEAM_LONG_CAPABILITY_LISTS_CAPABILITY),
        `${names.length} capabilities`,
      );
    }
    const unsupported = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.read, { token: bobToken, json: {} });
    check(
      "the agent notification level routes without the capability get 400 agentNotificationLevelsUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.agentNotificationLevelsUnsupported")),
      summary(unsupported),
    );
    const memberSet = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.set, {
      token: bobToken,
      json: { agentId: "agent-ada", level: "nothing" },
      capabilities,
    });
    const memberRead = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.read, {
      token: bobToken,
      json: {},
      capabilities,
    });
    const adminRead = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.read, {
      token: adaToken,
      json: {},
      capabilities,
    });
    check(
      "a member sets a level for an agent; it is the member's own, and another member does not see it",
      memberSet.status === 200 &&
        isDeepStrictEqual(memberSet.body, { server: null, agents: [{ agentId: "agent-ada", level: "nothing" }] }) &&
        isDeepStrictEqual(memberRead.body, memberSet.body) &&
        adminRead.status === 200 &&
        isDeepStrictEqual(adminRead.body, { server: null, agents: [] }),
      [summary(memberSet), summary(memberRead), summary(adminRead)],
    );
    const missing = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.set, {
      token: bobToken,
      json: { agentId: "agent-none", level: "all" },
      capabilities,
    });
    const hiddenSet = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.set, {
      token: bobToken,
      json: { agentId: "agent-pi", level: "all" },
      capabilities,
      protocol: 6,
    });
    const invalid = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.set, {
      token: bobToken,
      json: { agentId: "agent-ada", level: "loud" },
      capabilities,
    });
    check(
      "an unknown agent and an agent that the client protocol does not show get 404, and a wrong level gets 400",
      errorIs(missing, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(hiddenSet, 404, sourceText("error.team.agentNotFound")) &&
        invalid.status === 400,
      [summary(missing), summary(hiddenSet), summary(invalid)],
    );
    // The file has one entry: the member that chose a level. A restart reads it.
    const saved = JSON.parse(readFileSync(agentLevelsFile, "utf8"));
    const memberKeys = isDynamicRecord(saved) && isDynamicRecord(saved.members) ? Object.keys(saved.members) : [];
    const reloaded = new AgentNotificationLevelStore(agentLevelsFile);
    await runCauseEffect(reloaded.load());
    const reloadedLevels = memberKeys.map((key) => reloaded.snapshot(key));
    const cleared = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.set, {
      token: bobToken,
      json: { agentId: "agent-ada", level: null },
      capabilities,
    });
    check(
      "the host keeps the level after a restart, and a null level removes it",
      memberKeys.length === 1 &&
        isDeepStrictEqual(reloadedLevels, [{ server: null, agents: [{ agentId: "agent-ada", level: "nothing" }] }]) &&
        cleared.status === 200 &&
        isDeepStrictEqual(cleared.body, { server: null, agents: [] }),
      [summary(cleared), reloadedLevels],
    );
    // The member's level of the whole server: their own, kept after a restart, and removed with null.
    const serverSet = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.server, {
      token: bobToken,
      json: { level: "needs-me" },
      capabilities,
    });
    const adminServerRead = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.read, {
      token: adaToken,
      json: {},
      capabilities,
    });
    const serverInvalid = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.server, {
      token: bobToken,
      json: { level: "loud" },
      capabilities,
    });
    const serverReloaded = new AgentNotificationLevelStore(agentLevelsFile);
    await runCauseEffect(serverReloaded.load());
    const keptServerLevels = memberKeys.map((key) => serverReloaded.serverLevel(key));
    const serverCleared = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.server, {
      token: bobToken,
      json: { level: null },
      capabilities,
    });
    check(
      "a member sets their own server level, another member does not see it, a restart keeps it, and null removes it",
      serverSet.status === 200 &&
        isDeepStrictEqual(serverSet.body, { server: "needs-me", agents: [] }) &&
        isDeepStrictEqual(adminServerRead.body, { server: null, agents: [] }) &&
        serverInvalid.status === 400 &&
        isDeepStrictEqual(keptServerLevels, ["needs-me"]) &&
        isDeepStrictEqual(serverCleared.body, { server: null, agents: [] }),
      [summary(serverSet), summary(adminServerRead), summary(serverInvalid), keptServerLevels, summary(serverCleared)],
    );

    // Changes that a member makes at the same time all stay, as two fast clicks or a desktop and a phone
    // do: each one builds on the one saved before it.
    const together = await Promise.all([
      call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.set, {
        token: bobToken,
        json: { agentId: "agent-ada", level: "nothing" },
        capabilities,
      }),
      call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.set, {
        token: bobToken,
        json: { agentId: "agent-oc", level: "all" },
        capabilities,
      }),
      call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.server, {
        token: bobToken,
        json: { level: "needs-me" },
        capabilities,
      }),
    ]);
    const afterTogether = await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.read, {
      token: bobToken,
      json: {},
      capabilities,
    });
    const togetherAgents = isDynamicRecord(afterTogether.body)
      ? list(afterTogether.body.agents).toSorted((left, right) =>
          String(isDynamicRecord(left) ? left.agentId : "").localeCompare(
            String(isDynamicRecord(right) ? right.agentId : ""),
          ),
        )
      : [];
    check(
      "level changes that a member makes at the same time all stay",
      together.every((reply) => reply.status === 200) &&
        isDynamicRecord(afterTogether.body) &&
        afterTogether.body.server === "needs-me" &&
        isDeepStrictEqual(togetherAgents, [
          { agentId: "agent-ada", level: "nothing" },
          { agentId: "agent-oc", level: "all" },
        ]),
      [together.map(summary), summary(afterTogether)],
    );
    for (const agentId of ["agent-ada", "agent-oc"])
      await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.set, {
        token: bobToken,
        json: { agentId, level: null },
        capabilities,
      });
    await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.server, {
      token: bobToken,
      json: { level: null },
      capabilities,
    });

    // A change on one device reaches the other devices of the same member at once, and no other member.
    const openLevelsSocket = async (token: string) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
        TEAM_PROTOCOL_V1_WEBSOCKET,
        `crewbot-token.${token}`,
      ]);
      const events: unknown[] = [];
      const waiters = new Set<() => void>();
      socket.addEventListener("message", (message) => {
        const value = JSON.parse(String(message.data));
        if (isDynamicRecord(value) && value.type === "agent-notification-levels-changed") {
          events.push(value);
          for (const wake of waiters) wake();
        }
      });
      await new Promise<void>((resolveOpen, reject) => {
        socket.addEventListener("open", () => resolveOpen(), { once: true });
        socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
      });
      socket.send(
        JSON.stringify({
          type: "agent-event-scope",
          includeConversations: false,
          capabilities: [AGENT_NOTIFICATION_LEVELS_CAPABILITY],
        }),
      );
      /** Whether a levels event came before the deadline. */
      const arrived = (deadlineMs: number) =>
        new Promise<boolean>((resolveArrived) => {
          if (events.length > 0) return resolveArrived(true);
          const timer = setTimeout(() => {
            waiters.delete(wake);
            resolveArrived(false);
          }, deadlineMs);
          const wake = () => {
            clearTimeout(timer);
            waiters.delete(wake);
            resolveArrived(true);
          };
          waiters.add(wake);
        });
      return { socket, events, arrived };
    };
    /**
     * Makes a change until the socket gets its event. The host reads the capabilities of the socket from
     * its first message, and no answer says that it did, so a change can come before it.
     */
    const changeUntilEvent = async (
      device: Awaited<ReturnType<typeof openLevelsSocket>>,
      change: () => Promise<unknown>,
    ) => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await change();
        if (await device.arrived(5_000)) return true;
      }
      return false;
    };
    const bobOther = await openLevelsSocket(bobToken);
    const adaDevice = await openLevelsSocket(adaToken);
    const bobGot = await changeUntilEvent(bobOther, () =>
      call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.server, { token: bobToken, json: { level: "all" }, capabilities }),
    );
    // Ada's own change is her first event: an event of bob would have come before it on her socket.
    const adaGot = await changeUntilEvent(adaDevice, () =>
      call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.set, {
        token: adaToken,
        json: { agentId: "agent-ada", level: "needs-me" },
        capabilities,
      }),
    );
    const bobEvents = [...bobOther.events].slice(0, 1);
    const adaEvents = [...adaDevice.events].slice(0, 1);
    bobOther.socket.close();
    adaDevice.socket.close();
    await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.server, {
      token: bobToken,
      json: { level: null },
      capabilities,
    });
    await call("POST", AGENT_NOTIFICATION_LEVELS_ROUTES.set, {
      token: adaToken,
      json: { agentId: "agent-ada", level: null },
      capabilities,
    });
    check(
      "a change of a member's levels reaches the other devices of that member at once, and no other member",
      bobGot &&
        adaGot &&
        isDeepStrictEqual(bobEvents, [{ type: "agent-notification-levels-changed", server: "all", agents: [] }]) &&
        isDeepStrictEqual(adaEvents, [
          {
            type: "agent-notification-levels-changed",
            server: null,
            agents: [{ agentId: "agent-ada", level: "needs-me" }],
          },
        ]),
      [bobEvents, adaEvents],
    );
  }

  // ---- Pinned chats (sidebar-pins-v1) ----
  {
    const capabilities = [SIDEBAR_PINS_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises sidebar-pins-v1 to a protocol 9 peer and not to a protocol 8 peer",
      list(field(compatibility.body, "capabilities")).includes(SIDEBAR_PINS_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(SIDEBAR_PINS_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", SIDEBAR_PINS_ROUTES.read, { token: bobToken, json: {} });
    check(
      "the pinned chats routes without the capability get 400 sidebarPinsUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.sidebarPinsUnsupported")),
      summary(unsupported),
    );
    const first = await call("POST", SIDEBAR_PINS_ROUTES.read, { token: bobToken, json: {}, capabilities });
    const seeded = await call("POST", SIDEBAR_PINS_ROUTES.seed, {
      token: bobToken,
      json: {
        items: [
          { kind: "agent", id: "agent-ada" },
          { kind: "channel", id: "channel-plans" },
        ],
      },
      capabilities,
    });
    const seededAgain = await call("POST", SIDEBAR_PINS_ROUTES.seed, {
      token: bobToken,
      json: { items: [{ kind: "agent", id: "agent-oc" }] },
      capabilities,
    });
    check(
      "a member without pins reads an empty list with no time, and the first seed saves the pins of the device once",
      first.status === 200 &&
        isDeepStrictEqual(first.body, { items: [], updatedAt: null }) &&
        seeded.status === 200 &&
        isDynamicRecord(seeded.body) &&
        isDeepStrictEqual(seeded.body.items, [
          { kind: "agent", id: "agent-ada" },
          { kind: "channel", id: "channel-plans" },
        ]) &&
        typeof seeded.body.updatedAt === "string" &&
        isDeepStrictEqual(seededAgain.body, seeded.body),
      [summary(first), summary(seeded), summary(seededAgain)],
    );
    const replaced = await call("POST", SIDEBAR_PINS_ROUTES.set, {
      token: bobToken,
      json: {
        items: [
          { kind: "channel", id: "channel-plans" },
          { kind: "agent", id: "agent-oc" },
          { kind: "agent", id: "agent-pi" },
        ],
      },
      capabilities,
    });
    const adminRead = await call("POST", SIDEBAR_PINS_ROUTES.read, { token: adaToken, json: {}, capabilities });
    check(
      "a member replaces their pins in a new order, and another member does not see them",
      replaced.status === 200 &&
        isDynamicRecord(replaced.body) &&
        isDeepStrictEqual(replaced.body.items, [
          { kind: "channel", id: "channel-plans" },
          { kind: "agent", id: "agent-oc" },
          { kind: "agent", id: "agent-pi" },
        ]) &&
        isDeepStrictEqual(adminRead.body, { items: [], updatedAt: null }),
      [summary(replaced), summary(adminRead)],
    );
    // A protocol 6 peer does not see the Pi agent: the read leaves its pin out, and a save keeps it.
    const olderRead = await call("POST", SIDEBAR_PINS_ROUTES.read, {
      token: bobToken,
      json: {},
      capabilities,
      protocol: 6,
    });
    const olderSet = await call("POST", SIDEBAR_PINS_ROUTES.set, {
      token: bobToken,
      json: { items: [{ kind: "agent", id: "agent-oc" }] },
      capabilities,
      protocol: 6,
    });
    const afterOlder = await call("POST", SIDEBAR_PINS_ROUTES.read, { token: bobToken, json: {}, capabilities });
    check(
      "a peer that cannot see an agent does not read its pin, and its save keeps that pin",
      isDynamicRecord(olderRead.body) &&
        isDeepStrictEqual(olderRead.body.items, [
          { kind: "channel", id: "channel-plans" },
          { kind: "agent", id: "agent-oc" },
        ]) &&
        isDynamicRecord(olderSet.body) &&
        isDeepStrictEqual(olderSet.body.items, [{ kind: "agent", id: "agent-oc" }]) &&
        isDynamicRecord(afterOlder.body) &&
        isDeepStrictEqual(afterOlder.body.items, [
          { kind: "agent", id: "agent-oc" },
          { kind: "agent", id: "agent-pi" },
        ]),
      [summary(olderRead), summary(olderSet), summary(afterOlder)],
    );
    const invalid = await Promise.all(
      [
        {
          items: [
            { kind: "agent", id: "agent-oc" },
            { kind: "agent", id: "agent-oc" },
          ],
        },
        { items: [{ kind: "workflow", id: "workflow-1" }] },
        { items: [], extra: true },
        { items: [{ kind: "agent", id: "" }] },
      ].map((json) => call("POST", SIDEBAR_PINS_ROUTES.set, { token: bobToken, json, capabilities })),
    );
    const afterInvalid = await call("POST", SIDEBAR_PINS_ROUTES.read, { token: bobToken, json: {}, capabilities });
    check(
      "a duplicate pin, an unknown kind, an extra field and an empty id get 400 and change nothing",
      invalid.every((reply) => reply.status === 400) && isDeepStrictEqual(afterInvalid.body, afterOlder.body),
      [invalid.map(summary), summary(afterInvalid)],
    );
    // The file has one entry: the member that pinned. A restart reads it.
    const saved = JSON.parse(readFileSync(sidebarPinsFile, "utf8"));
    const pinKeys = isDynamicRecord(saved) && isDynamicRecord(saved.members) ? Object.keys(saved.members) : [];
    const reloaded = new SidebarPinStore(sidebarPinsFile);
    await runCauseEffect(reloaded.load());
    check(
      "the host keeps the pins after a restart",
      pinKeys.length === 1 &&
        isDeepStrictEqual(
          pinKeys.map((key) => reloaded.snapshot(key)),
          [afterOlder.body],
        ),
      pinKeys.map((key) => reloaded.snapshot(key)),
    );

    // A change on one device reaches the other devices of the same member at once, and no other member.
    const openPinsSocket = async (token: string) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
        TEAM_PROTOCOL_V1_WEBSOCKET,
        `crewbot-token.${token}`,
      ]);
      const events: unknown[] = [];
      const waiters = new Set<() => void>();
      socket.addEventListener("message", (message) => {
        const value = JSON.parse(String(message.data));
        if (isDynamicRecord(value) && value.type === "sidebar-pins-changed") {
          events.push(value);
          for (const wake of waiters) wake();
        }
      });
      await new Promise<void>((resolveOpen, reject) => {
        socket.addEventListener("open", () => resolveOpen(), { once: true });
        socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
      });
      socket.send(JSON.stringify({ type: "agent-event-scope", includeConversations: false, capabilities }));
      const arrived = (deadlineMs: number) =>
        new Promise<boolean>((resolveArrived) => {
          if (events.length > 0) return resolveArrived(true);
          const timer = setTimeout(() => {
            waiters.delete(wake);
            resolveArrived(false);
          }, deadlineMs);
          const wake = () => {
            clearTimeout(timer);
            waiters.delete(wake);
            resolveArrived(true);
          };
          waiters.add(wake);
        });
      return { socket, events, arrived };
    };
    // The host reads the capabilities of the socket from its first message, and no answer says that it
    // did, so a change can come before it. Each attempt saves a different list, so each one is a change.
    const changeUntilEvent = async (
      device: Awaited<ReturnType<typeof openPinsSocket>>,
      token: string,
      lists: { kind: string; id: string }[][],
    ) => {
      for (const items of lists) {
        await call("POST", SIDEBAR_PINS_ROUTES.set, { token, json: { items }, capabilities });
        if (await device.arrived(5_000)) return items;
      }
      return null;
    };
    // A protocol 9 save replaces the pin of the Pi agent too, so the events below hold only what was sent.
    await call("POST", SIDEBAR_PINS_ROUTES.set, { token: bobToken, json: { items: [] }, capabilities });
    const bobOther = await openPinsSocket(bobToken);
    const adaDevice = await openPinsSocket(adaToken);
    // Channel pins: these sockets send no protocol capability, so the host leaves out the OpenCode agent.
    const bobLists = [
      [{ kind: "channel", id: "channel-bob-1" }],
      [{ kind: "channel", id: "channel-bob-2" }],
      [
        { kind: "channel", id: "channel-bob-1" },
        { kind: "channel", id: "channel-bob-2" },
      ],
    ];
    const bobSent = await changeUntilEvent(bobOther, bobToken, bobLists);
    const adaLists = [
      [{ kind: "channel", id: "channel-ada-1" }],
      [{ kind: "channel", id: "channel-ada-2" }],
      [
        { kind: "channel", id: "channel-ada-1" },
        { kind: "channel", id: "channel-ada-2" },
      ],
    ];
    const adaSent = await changeUntilEvent(adaDevice, adaToken, adaLists);
    const bobEvent = bobOther.events[0];
    const adaEvent = adaDevice.events[0];
    bobOther.socket.close();
    adaDevice.socket.close();
    check(
      "a change of a member's pins reaches the other devices of that member at once, and no other member",
      bobSent !== null &&
        adaSent !== null &&
        isDynamicRecord(bobEvent) &&
        // An event of an earlier attempt can come late, so the first event holds one of the sent lists.
        bobLists.some((items) => isDeepStrictEqual(bobEvent.items, items)) &&
        typeof bobEvent.updatedAt === "string" &&
        isDynamicRecord(adaEvent) &&
        // Ada's own change is her first event: an event of bob would have come before it on her socket.
        adaLists.some((items) => isDeepStrictEqual(adaEvent.items, items)),
      [bobEvent, adaEvent],
    );
  }

  // ---- A read mark change goes to the connections of its member only ----
  {
    const openInvalidationSocket = async (token: string) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
        TEAM_PROTOCOL_V1_WEBSOCKET,
        `crewbot-token.${token}`,
      ]);
      const revisions: number[] = [];
      const waiters = new Set<() => void>();
      socket.addEventListener("message", (message) => {
        const value = JSON.parse(String(message.data));
        if (isDynamicRecord(value) && value.type === "conversation-invalidated" && typeof value.revision === "number") {
          revisions.push(value.revision);
          for (const wake of waiters) wake();
        }
      });
      await new Promise<void>((resolveOpen, reject) => {
        socket.addEventListener("open", () => resolveOpen(), { once: true });
        socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
      });
      /** Whether the socket has the revision before the deadline. */
      const arrived = (revision: number) =>
        new Promise<boolean>((resolveArrived) => {
          if (revisions.includes(revision)) return resolveArrived(true);
          const timer = setTimeout(() => {
            waiters.delete(wake);
            resolveArrived(false);
          }, 5_000);
          const wake = () => {
            if (!revisions.includes(revision)) return;
            clearTimeout(timer);
            waiters.delete(wake);
            resolveArrived(true);
          };
          waiters.add(wake);
        });
      return { socket, revisions, arrived };
    };
    const emit = (revision: number, memberId?: string) => {
      for (const listener of agentEventListeners)
        listener({ type: "conversation-invalidated", agentId: "agent-ada", revision }, memberId);
    };
    const adaDevice = await openInvalidationSocket(adaToken);
    const bobDevice = await openInvalidationSocket(bobToken);
    // The host adds a socket to its clients after the upgrade, so an event to all members shows when both are in.
    emit(90_500);
    const ready = (await adaDevice.arrived(90_500)) && (await bobDevice.arrived(90_500));
    emit(90_501, adaId);
    // An event to all members after it: bob's socket would have the member event before this one.
    emit(90_502);
    const after = (await adaDevice.arrived(90_502)) && (await bobDevice.arrived(90_502));
    adaDevice.socket.close();
    bobDevice.socket.close();
    check(
      "an invalidation for one member reaches the connections of that member, and no other member",
      ready &&
        after &&
        isDeepStrictEqual(adaDevice.revisions, [90_500, 90_501, 90_502]) &&
        isDeepStrictEqual(bobDevice.revisions, [90_500, 90_502]),
      { ada: adaDevice.revisions, bob: bobDevice.revisions },
    );
  }

  // ---- Default provider (provider-default-v1) ----
  {
    const capabilities = [PROVIDER_DEFAULT_CAPABILITY];
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 7 });
    check(
      "the host advertises provider-default-v1",
      list(field(compatibility.body, "capabilities")).includes(PROVIDER_DEFAULT_CAPABILITY),
      summary(compatibility),
    );
    const adminRead = await call("POST", PROVIDER_DEFAULT_ROUTES.settings, { token: adaToken, json: {}, capabilities });
    check(
      "an admin reads the default provider of the host",
      adminRead.status === 200 && isDeepStrictEqual(adminRead.body, { provider: "codex", model: null }),
      summary(adminRead),
    );
    const unsupported = await call("POST", PROVIDER_DEFAULT_ROUTES.settings, { token: adaToken, json: {} });
    check(
      "the default-provider routes without the capability get 400 providerDefaultUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.providerDefaultUnsupported")),
      summary(unsupported),
    );
    const writes = callsOf("setDefaultProvider").length;
    const memberRead = await call("POST", PROVIDER_DEFAULT_ROUTES.settings, {
      token: bobToken,
      json: {},
      capabilities,
    });
    const memberSet = await call("POST", PROVIDER_DEFAULT_ROUTES.update, {
      token: bobToken,
      json: { provider: "claude", model: null },
      capabilities,
    });
    check(
      "a member cannot read or set the default provider",
      errorIs(memberRead, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSet, 403, sourceText("error.team.adminRequired")) &&
        callsOf("setDefaultProvider").length === writes,
      [summary(memberRead), summary(memberSet)],
    );
    const unknownProvider = await call("POST", PROVIDER_DEFAULT_ROUTES.update, {
      token: adaToken,
      json: { provider: "not-a-provider", model: null },
      capabilities,
    });
    const badModel = await call("POST", PROVIDER_DEFAULT_ROUTES.update, {
      token: adaToken,
      json: { provider: "claude", model: "bad model" },
      capabilities,
    });
    check(
      "the host refuses an unknown provider or an invalid model, and writes nothing",
      unknownProvider.status === 400 && badModel.status === 400 && callsOf("setDefaultProvider").length === writes,
      [summary(unknownProvider), summary(badModel)],
    );
    const hiddenSet = await call("POST", PROVIDER_DEFAULT_ROUTES.update, {
      token: adaToken,
      json: { provider: "deepseek", model: null },
      capabilities,
    });
    check(
      "a protocol 7 admin cannot set DeepSeek, which that protocol does not show",
      hiddenSet.status === 400 && callsOf("setDefaultProvider").length === writes,
      summary(hiddenSet),
    );
    const adminSet = await call("POST", PROVIDER_DEFAULT_ROUTES.update, {
      token: adaToken,
      json: { provider: "deepseek", model: null },
      capabilities,
      protocol: 8,
    });
    const readBack = await call("POST", PROVIDER_DEFAULT_ROUTES.settings, {
      token: adaToken,
      json: {},
      capabilities,
      protocol: 8,
    });
    const oldRead = await call("POST", PROVIDER_DEFAULT_ROUTES.settings, { token: adaToken, json: {}, capabilities });
    check(
      "a protocol 8 admin sets DeepSeek as the default and reads it back; protocol 7 reads no default",
      adminSet.status === 200 &&
        isDeepStrictEqual(adminSet.body, { provider: "deepseek", model: null }) &&
        isDeepStrictEqual(readBack.body, { provider: "deepseek", model: null }) &&
        isDeepStrictEqual(oldRead.body, { provider: null, model: null }) &&
        isDeepStrictEqual(callsOf("setDefaultProvider").at(-1), [
          { preferredProvider: "deepseek", preferredModel: null },
        ]),
      [summary(adminSet), summary(readBack), summary(oldRead)],
    );
  }

  // ---- Browser profiles (browser-profiles-v1) ----
  {
    const profileCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, BROWSER_PROFILES_CAPABILITY];
    const admin = (path: string, json: Json = {}, protocol?: number) =>
      call("POST", path, {
        token: adaToken,
        json,
        capabilities: profileCapabilities,
        ...(protocol === undefined ? {} : { protocol }),
      });
    const unsupported = await call("POST", BROWSER_PROFILES_ROUTES.list, { token: adaToken, json: {} });
    const unsupportedTabs = await call("POST", BROWSER_PROFILES_ROUTES.tabs, { token: bobToken, json: {} });
    check(
      "the browser-profiles routes without the capability get 400 agentSettingsUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.agentSettingsUnsupported")) &&
        errorIs(unsupportedTabs, 400, sourceText("error.team.agentSettingsUnsupported")),
      [summary(unsupported), summary(unsupportedTabs)],
    );
    const memberList = await call("POST", BROWSER_PROFILES_ROUTES.list, {
      token: bobToken,
      json: {},
      capabilities: profileCapabilities,
    });
    const memberCreate = await call("POST", BROWSER_PROFILES_ROUTES.create, {
      token: bobToken,
      json: { name: "Member profile" },
      capabilities: profileCapabilities,
    });
    const memberAssign = await call("POST", BROWSER_PROFILES_ROUTES.updateAgent, {
      token: bobToken,
      json: { agentId: "agent-ada", profile: { kind: "agent" } },
      capabilities: profileCapabilities,
    });
    check(
      "a member cannot list, create or assign browser profiles",
      errorIs(memberList, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberCreate, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberAssign, 403, sourceText("error.team.adminRequired")) &&
        callsOf("updateAgentBrowserProfile").length === 0,
      [summary(memberList), summary(memberCreate), summary(memberAssign)],
    );
    const empty = await admin(BROWSER_PROFILES_ROUTES.list);
    check(
      "an admin lists no profile, and every agent in the shared profile",
      empty.status === 200 &&
        isDeepStrictEqual(empty.body, { profiles: [], sharedAgentIds: ["agent-ada", "agent-oc", "agent-pi"] }),
      summary(empty),
    );
    const created = await admin(BROWSER_PROFILES_ROUTES.create, { name: "Client A" });
    const profileId = field(created.body, "id");
    const taken = await admin(BROWSER_PROFILES_ROUTES.create, { name: "client a" });
    const longName = await admin(BROWSER_PROFILES_ROUTES.create, { name: "x".repeat(61) });
    check(
      "an admin creates a profile; a used name gets 409 and a long name 400",
      created.status === 200 &&
        typeof profileId === "string" &&
        /^[0-9a-f]{32}$/.test(profileId) &&
        field(created.body, "name") === "Client A" &&
        isDeepStrictEqual(field(created.body, "agentIds"), []) &&
        errorIs(taken, 409, sourceText("error.backend.browserProfileNameTaken")) &&
        longName.status === 400,
      [summary(created), summary(taken), summary(longName)],
    );
    assert.ok(typeof profileId === "string", "The browser profile was not created.");
    const assigned = await admin(BROWSER_PROFILES_ROUTES.updateAgent, {
      agentId: "agent-ada",
      profile: { kind: "profile", profileId },
    });
    const readBack = await admin(BROWSER_PROFILES_ROUTES.agent, { agentId: "agent-ada" });
    const listed = await admin(BROWSER_PROFILES_ROUTES.list);
    check(
      "an admin moves an agent into the profile, and the list shows it there",
      assigned.status === 200 &&
        isDeepStrictEqual(assigned.body, { kind: "profile", profileId }) &&
        isDeepStrictEqual(readBack.body, { kind: "profile", profileId }) &&
        isDeepStrictEqual(field(listed.body, "profiles", 0, "agentIds"), ["agent-ada"]) &&
        isDeepStrictEqual(field(listed.body, "sharedAgentIds"), ["agent-oc", "agent-pi"]),
      [summary(assigned), summary(readBack), summary(listed)],
    );
    const unknownProfile = await admin(BROWSER_PROFILES_ROUTES.updateAgent, {
      agentId: "agent-oc",
      profile: { kind: "profile", profileId: "0".repeat(32) },
    });
    const unknownAgent = await admin(BROWSER_PROFILES_ROUTES.agent, { agentId: "agent-none" });
    const hiddenRead = await admin(BROWSER_PROFILES_ROUTES.agent, { agentId: "agent-pi" }, 6);
    const hiddenAssign = await admin(
      BROWSER_PROFILES_ROUTES.updateAgent,
      { agentId: "agent-pi", profile: { kind: "agent" } },
      6,
    );
    const olderList = await admin(BROWSER_PROFILES_ROUTES.list, {}, 6);
    check(
      "an unknown profile gets 409; an unknown agent, or one that the client protocol does not show, gets 404",
      errorIs(unknownProfile, 409, sourceText("error.backend.browserProfileNotFound")) &&
        errorIs(unknownAgent, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(hiddenRead, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(hiddenAssign, 404, sourceText("error.team.agentNotFound")) &&
        isDeepStrictEqual(field(olderList.body, "sharedAgentIds"), ["agent-oc"]) &&
        callsOf("updateAgentBrowserProfile").length === 1,
      [summary(unknownProfile), summary(unknownAgent), summary(hiddenRead), summary(hiddenAssign), summary(olderList)],
    );
    profileTabs.push(
      { tabId: "tab-open", tabSession: { kind: "profile", profileId } },
      { tabId: "tab-private", tabSession: { kind: "profile", profileId } },
    );
    const hue = field(created.body, "hue");
    const memberTabs = await call("POST", BROWSER_PROFILES_ROUTES.tabs, {
      token: bobToken,
      json: {},
      capabilities: profileCapabilities,
    });
    const adminTabs = await admin(BROWSER_PROFILES_ROUTES.tabs);
    check(
      "a member reads the profile label of the tabs they can see, and nothing of a private tab",
      memberTabs.status === 200 &&
        isDeepStrictEqual(memberTabs.body, { tabs: [{ tabId: "tab-open", name: "Client A", hue }] }) &&
        isDeepStrictEqual(
          list(field(adminTabs.body, "tabs")).map((tab) => field(tab, "tabId")),
          ["tab-open", "tab-private"],
        ),
      [summary(memberTabs), summary(adminTabs)],
    );
    const renamed = await admin(BROWSER_PROFILES_ROUTES.update, { profileId, name: "Client B", hue: 150 });
    const badHue = await admin(BROWSER_PROFILES_ROUTES.update, { profileId, hue: 7 });
    check(
      "an admin renames and recolors a profile; a color outside the list gets 400",
      renamed.status === 200 &&
        field(renamed.body, "name") === "Client B" &&
        field(renamed.body, "hue") === 150 &&
        field(renamed.body, "tabCount") === 2 &&
        badHue.status === 400,
      [summary(renamed), summary(badHue)],
    );
    const bothTargets = await admin(BROWSER_PROFILES_ROUTES.clear, { profileId, agentId: "agent-ada" });
    const cleared = await admin(BROWSER_PROFILES_ROUTES.clear, { profileId });
    check(
      "a clear closes the tabs of the profile and clears its session; a clear of two targets gets 400",
      bothTargets.status === 400 &&
        cleared.status === 200 &&
        isDeepStrictEqual(cleared.body, {}) &&
        profileTabs.length === 0 &&
        isDeepStrictEqual(callsOf("clearTabSession").at(-1), [{ kind: "profile", profileId }]),
      [summary(bothTargets), summary(cleared)],
    );
    const deleted = await admin(BROWSER_PROFILES_ROUTES.delete, { profileId });
    const afterDelete = await admin(BROWSER_PROFILES_ROUTES.list);
    const adaAfter = await admin(BROWSER_PROFILES_ROUTES.agent, { agentId: "agent-ada" });
    check(
      "a delete moves the agents of the profile to the shared profile",
      deleted.status === 200 &&
        isDeepStrictEqual(afterDelete.body, {
          profiles: [],
          sharedAgentIds: ["agent-ada", "agent-oc", "agent-pi"],
        }) &&
        isDeepStrictEqual(adaAfter.body, { kind: "shared" }),
      [summary(deleted), summary(afterDelete), summary(adaAfter)],
    );
    check(
      "the host logs no profile name",
      !logged.some((line) => line.includes("Client A") || line.includes("Client B")),
      null,
    );
  }

  // ---- Disk space (storage-disk-v1) ----
  {
    const unsupported = await call("POST", STORAGE_DISK_ROUTES.disk, { token: bobToken, json: {} });
    check(
      "the disk route without the capability gets 400 storageUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.storageUnsupported")) && callsOf("disk").length === 0,
      summary(unsupported),
    );
    const diskCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, STORAGE_DISK_CAPABILITY];
    // Every signed-in member reads the disk, as the frozen contract says; the client shows the card to admins.
    const member = await call("POST", STORAGE_DISK_ROUTES.disk, {
      token: bobToken,
      json: {},
      capabilities: diskCapabilities,
    });
    const owner = await call("POST", STORAGE_DISK_ROUTES.disk, {
      token: adaToken,
      json: {},
      capabilities: diskCapabilities,
    });
    const expected = { freeBytes: 2 * 1024 ** 3, totalBytes: 64 * 1024 ** 3 };
    check(
      "a member and the owner read the free and total bytes of the host disk",
      member.status === 200 &&
        owner.status === 200 &&
        isDeepStrictEqual(member.body, expected) &&
        isDeepStrictEqual(owner.body, expected) &&
        callsOf("disk").length === 2,
      [summary(member), summary(owner)],
    );
    const withBody = await call("POST", STORAGE_DISK_ROUTES.disk, {
      token: bobToken,
      json: { path: "/" },
      capabilities: diskCapabilities,
    });
    check(
      "the disk route ignores a path in the body and reads the disk of the crew bot data",
      withBody.status === 200 && isDeepStrictEqual(withBody.body, expected) && callsOf("disk").length === 3,
      summary(withBody),
    );
  }

  // ---- Disk space and the files of the server's user (storage-user-files-v1) ----
  {
    const unsupported = await call("POST", STORAGE_USER_FILES_ROUTES.disk, {
      token: bobToken,
      json: {},
      protocol: TEAM_PROTOCOL_V9,
    });
    check(
      "the user-files route without the capability gets 400 storageUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.storageUnsupported")) && callsOf("diskUse").length === 0,
      summary(unsupported),
    );
    const userFiles = { protocol: TEAM_PROTOCOL_V9, capabilities: [STORAGE_USER_FILES_CAPABILITY] };
    // Every signed-in member reads it: the clients show the plan storage that is left to each member.
    const member = await call("POST", STORAGE_USER_FILES_ROUTES.disk, { ...userFiles, token: bobToken, json: {} });
    const owner = await call("POST", STORAGE_USER_FILES_ROUTES.disk, { ...userFiles, token: adaToken, json: {} });
    const expected = { freeBytes: 2 * 1024 ** 3, totalBytes: 64 * 1024 ** 3, userBytes: 5 * 1024 ** 3 };
    check(
      "a member and the owner read the free, total and user-file bytes of the host disk",
      member.status === 200 &&
        owner.status === 200 &&
        isDeepStrictEqual(member.body, expected) &&
        isDeepStrictEqual(owner.body, expected) &&
        callsOf("diskUse").length === 2,
      [summary(member), summary(owner)],
    );
    // The frozen storage-disk-v1 reply does not get the new field.
    const old = await call("POST", STORAGE_DISK_ROUTES.disk, {
      ...userFiles,
      capabilities: [STORAGE_DISK_CAPABILITY, STORAGE_USER_FILES_CAPABILITY],
      token: bobToken,
      json: {},
    });
    check(
      "the storage-disk-v1 reply keeps its two fields when the peer also has storage-user-files-v1",
      old.status === 200 && isDeepStrictEqual(old.body, { freeBytes: 2 * 1024 ** 3, totalBytes: 64 * 1024 ** 3 }),
      summary(old),
    );
  }

  // ---- Machine use and alerts (machine-resources-v1) ----
  {
    const unsupported = await call("POST", MACHINE_RESOURCES_ROUTES.metrics, { token: adaToken, json: {} });
    check(
      "the machine routes without the capability get 400 machineResourcesUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.machineResourcesUnsupported")) &&
        callsOf("machineMetrics").length === 0,
      summary(unsupported),
    );
    const capabilities = [MACHINE_RESOURCES_CAPABILITY];
    const member = await call("POST", MACHINE_RESOURCES_ROUTES.metrics, { token: bobToken, json: {}, capabilities });
    const memberAlerts = await call("POST", MACHINE_RESOURCES_ROUTES.alerts, {
      token: bobToken,
      json: {},
      capabilities,
    });
    check(
      "a member cannot read the machine use or its alerts",
      member.status === 403 && memberAlerts.status === 403 && callsOf("machineMetrics").length === 0,
      [summary(member), summary(memberAlerts)],
    );
    const metrics = await call("POST", MACHINE_RESOURCES_ROUTES.metrics, { token: adaToken, json: {}, capabilities });
    check(
      "an admin reads the disk, memory and CPU of the host machine",
      metrics.status === 200 &&
        isDeepStrictEqual(metrics.body, machineMetrics) &&
        callsOf("machineMetrics").length === 1,
      summary(metrics),
    );
    const defaults = await call("POST", MACHINE_RESOURCES_ROUTES.alerts, { token: adaToken, json: {}, capabilities });
    check(
      "a new host has the default alert levels and no responsible member",
      defaults.status === 200 &&
        isDeepStrictEqual(defaults.body, {
          diskPercent: 90,
          memoryPercent: 90,
          cpuPercent: 95,
          responsibleMemberId: null,
        }),
      summary(defaults),
    );
    const toMember = await call("POST", MACHINE_RESOURCES_ROUTES.updateAlerts, {
      token: adaToken,
      json: { diskPercent: 80, memoryPercent: 90, cpuPercent: 95, responsibleMemberId: bobId },
      capabilities,
    });
    const tooLow = await call("POST", MACHINE_RESOURCES_ROUTES.updateAlerts, {
      token: adaToken,
      json: { diskPercent: 10, memoryPercent: 90, cpuPercent: 95, responsibleMemberId: null },
      capabilities,
    });
    check(
      "the host refuses a member who is not an admin and a level outside 50-99",
      errorIs(toMember, 400, sourceText("error.team.machineAlertMemberInvalid")) &&
        tooLow.status === 400 &&
        !existsSync(join(root, "machine-alerts.json")),
      [summary(toMember), summary(tooLow)],
    );
    const settings = { diskPercent: 80, memoryPercent: 85, cpuPercent: 97, responsibleMemberId: adaId };
    const saved = await call("POST", MACHINE_RESOURCES_ROUTES.updateAlerts, {
      token: adaToken,
      json: settings,
      capabilities,
    });
    const reread = await call("POST", MACHINE_RESOURCES_ROUTES.alerts, { token: adaToken, json: {}, capabilities });
    const file = parseJson(readFileSync(join(root, "machine-alerts.json"), "utf8"));
    check(
      "an admin saves the levels and names an admin, and the host keeps them in its file",
      saved.status === 200 &&
        isDeepStrictEqual(saved.body, settings) &&
        isDeepStrictEqual(reread.body, settings) &&
        isDeepStrictEqual(file, { version: 1, ...settings }),
      [summary(saved), summary(reread), file],
    );

    // The disk (95%) and memory (87%) are above the saved levels, so the first reading alerts ada.
    const firstAlert = new Promise<{ memberId: string | null; event: MachineAlertEvent }>((resolveAlert) => {
      const stop = machine.subscribe((memberId, event) => {
        stop();
        resolveAlert({ memberId, event });
      });
    });
    machine.start();
    const first = await firstAlert;
    // A device of ada that connects now gets the alert that is still in force.
    const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
      TEAM_PROTOCOL_V1_WEBSOCKET,
      `crewbot-token.${adaToken}`,
    ]);
    await new Promise<void>((resolveOpen, reject) => {
      socket.addEventListener("open", () => resolveOpen(), { once: true });
      socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
    });
    const received = new Promise<MachineAlertEvent>((resolveEvent, reject) => {
      socket.addEventListener("message", (message) => {
        const event = machineAlertEvent(JSON.parse(String(message.data)));
        if (event?.alertId === first.event.alertId) resolveEvent(event);
      });
      socket.addEventListener("close", () => reject(new Error("The event socket closed.")), { once: true });
    });
    socket.send(
      JSON.stringify({ type: "agent-event-scope", includeConversations: false, capabilities: [capabilities[0]] }),
    );
    const delivered = await received;
    socket.close();
    machine.close();
    check(
      "the alert goes to the responsible admin, and a device that connects later gets it",
      first.memberId === adaId &&
        first.event.metric === "disk" &&
        first.event.percent === 95 &&
        first.event.level === 80 &&
        isDeepStrictEqual(delivered, first.event) &&
        typeof bobId === "string" &&
        machine.pending(bobId).length === 0,
      [first, delivered],
    );
  }

  // ---- Keys of the key-only providers (providers-v8) ----
  {
    const v8 = { token: adaToken, protocol: 8, capabilities: [PROVIDERS_V8_CAPABILITY] };
    const key = ["sk", "e2e", "deepseek", "fake0000"].join("-");
    const before = await call("POST", PROVIDERS_V8_ROUTES.apiKeyState, { ...v8, json: { provider: "deepseek" } });
    const set = await call("POST", PROVIDERS_V8_ROUTES.apiKeySet, { ...v8, json: { provider: "deepseek", key } });
    const after = await call("POST", PROVIDERS_V8_ROUTES.apiKeyState, { ...v8, json: { provider: "deepseek" } });
    check(
      "an admin on providers-v8 saves a DeepSeek key on the host, and the host starts the Pi CLI for it",
      before.status === 200 &&
        field(before.body, "status") === "missing" &&
        set.status === 200 &&
        isDeepStrictEqual(callsOf("setProviderKey"), [["deepseek", key]]) &&
        isDeepStrictEqual(callsOf("startKeyProviderCli"), [["deepseek"]]) &&
        isDeepStrictEqual(callsOf("changeProviderCredential"), [["deepseek"]]) &&
        after.status === 200 &&
        field(after.body, "status") === "saved",
      [summary(before), summary(set), summary(after)],
    );
    const cleared = await call("POST", PROVIDERS_V8_ROUTES.apiKeyClear, { ...v8, json: { provider: "deepseek" } });
    const afterClear = await call("POST", PROVIDERS_V8_ROUTES.apiKeyState, { ...v8, json: { provider: "deepseek" } });
    check(
      "an admin on providers-v8 clears the DeepSeek key",
      cleared.status === 200 &&
        isDeepStrictEqual(callsOf("clearProviderKey"), [["deepseek"]]) &&
        field(afterClear.body, "status") === "missing",
      [summary(cleared), summary(afterClear)],
    );
    const v5 = await call("POST", PROVIDERS_V5_ROUTES.apiKeySet, {
      token: adaToken,
      capabilities: [PROVIDERS_V5_CAPABILITY],
      json: { provider: "openrouter", key },
    });
    const member = await call("POST", PROVIDERS_V8_ROUTES.apiKeySet, {
      ...v8,
      token: bobToken,
      json: { provider: "openrouter", key },
    });
    check(
      "providers-v5 refuses a key-only provider's key, a member gets 403, and neither saves a key",
      v5.status === 400 && member.status === 403 && callsOf("setProviderKey").length === 1,
      [summary(v5), summary(member)],
    );
    // No Pi process runs while Pi downloads, so a restart of the provider would fail on the missing CLI.
    const pending = await call("POST", PROVIDERS_V8_ROUTES.apiKeySet, { ...v8, json: { provider: "inception", key } });
    check(
      "while the host downloads Pi, a key-only provider's key is saved without a provider restart",
      pending.status === 200 &&
        isDeepStrictEqual(callsOf("setProviderKey").at(-1), ["inception", key]) &&
        isDeepStrictEqual(callsOf("changeProviderCredential"), [["deepseek"]]),
      summary(pending),
    );
    // codex-api-key-v1: an OpenAI key logs the host's Codex in and never reaches the key store.
    const openAiKey = ["sk", "e2e", "openai", "fake0000"].join("-");
    const keysBefore = callsOf("setProviderKey").length;
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    const stateBefore = await call("POST", PROVIDERS_V8_ROUTES.apiKeyState, { ...v8, json: { provider: "codex" } });
    const codex = await call("POST", PROVIDERS_V8_ROUTES.apiKeySet, {
      ...v8,
      json: { provider: "codex", key: openAiKey },
    });
    const stateAfter = await call("POST", PROVIDERS_V8_ROUTES.apiKeyState, { ...v8, json: { provider: "codex" } });
    const codexMember = await call("POST", PROVIDERS_V8_ROUTES.apiKeySet, {
      ...v8,
      token: bobToken,
      json: { provider: "codex", key: openAiKey },
    });
    check(
      "the host advertises codex-api-key-v1 to protocol 9, and an admin's OpenAI key logs Codex in, not the key store",
      list(field(compatibility.body, "capabilities")).includes(CODEX_API_KEY_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(CODEX_API_KEY_CAPABILITY) &&
        codex.status === 200 &&
        codexMember.status === 403 &&
        isDeepStrictEqual(callsOf("signInCodexWithApiKey"), [[openAiKey]]) &&
        callsOf("setProviderKey").length === keysBefore,
      [summary(codex), summary(codexMember)],
    );
    check(
      "apiKeyState answers for the host's Codex login, which the released status routes do not carry",
      field(stateBefore.body, "status") === "missing" && field(stateAfter.body, "status") === "saved",
      [summary(stateBefore), summary(stateAfter)],
    );
  }

  // ---- The on/off switch of the host's providers (provider-use-v1) ----
  {
    const use = { token: adaToken, protocol: TEAM_PROTOCOL_V9, capabilities: [PROVIDER_USE_CAPABILITY] };
    const decoded = (route: string, reply: Reply) => PROVIDER_USE_CODECS.get(route)?.response(200, reply.body);
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    const before = await call("POST", PROVIDER_USE_ROUTES.list, { ...use, json: {} });
    const off = await call("POST", PROVIDER_USE_ROUTES.set, { ...use, json: { provider: "grok", on: false } });
    const afterOff = await call("POST", PROVIDER_USE_ROUTES.list, { ...use, json: {} });
    const on = await call("POST", PROVIDER_USE_ROUTES.set, { ...use, json: { provider: "grok", on: true } });
    check(
      "the host advertises provider-use-v1 to protocol 9, and an admin turns a provider off and on",
      list(field(compatibility.body, "capabilities")).includes(PROVIDER_USE_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(PROVIDER_USE_CAPABILITY) &&
        before.status === 200 &&
        isDeepStrictEqual(field(before.body, "off"), []) &&
        off.status === 200 &&
        isDeepStrictEqual(field(off.body, "off"), ["grok"]) &&
        isDeepStrictEqual(field(afterOff.body, "off"), ["grok"]) &&
        on.status === 200 &&
        isDeepStrictEqual(field(on.body, "off"), []) &&
        decoded(PROVIDER_USE_ROUTES.set, off) !== undefined &&
        isDeepStrictEqual(callsOf("setProviderOn"), [["grok:false"], ["grok:true"]]),
      [summary(before), summary(off), summary(afterOff), summary(on)],
    );
    const member = await call("POST", PROVIDER_USE_ROUTES.set, {
      ...use,
      token: bobToken,
      json: { provider: "grok", on: false },
    });
    const memberList = await call("POST", PROVIDER_USE_ROUTES.list, { ...use, token: bobToken, json: {} });
    const inUse = await call("POST", PROVIDER_USE_ROUTES.set, { ...use, json: { provider: "claude", on: false } });
    const custom = await call("POST", PROVIDER_USE_ROUTES.set, { ...use, json: { provider: "acp", on: false } });
    const noCapability = await call("POST", PROVIDER_USE_ROUTES.list, {
      token: adaToken,
      protocol: TEAM_PROTOCOL_V9,
      json: {},
    });
    check(
      "a member cannot read or use the switch, the host refuses a provider in use and the custom agent provider, and a client without provider-use-v1 gets 400",
      member.status === 403 &&
        memberList.status === 403 &&
        errorIs(inUse, 409, sourceText("error.provider.inUse", { provider: "Claude" })) &&
        errorIs(custom, 400, sourceText("error.team.providerUseInvalid")) &&
        errorIs(noCapability, 400, sourceText("error.team.providerUseUnsupported")) &&
        callsOf("setProviderOn").length === 3 &&
        offProviders.size === 0,
      [summary(member), summary(memberList), summary(inUse), summary(custom), summary(noCapability)],
    );
  }

  // ---- "Use my Claude Code setup" of the host from a joined server (claude-user-setup-v1) ----
  {
    const setup = { token: adaToken, protocol: TEAM_PROTOCOL_V9, capabilities: [CLAUDE_USER_SETUP_CAPABILITY] };
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    const before = await call("POST", CLAUDE_USER_SETUP_ROUTES.settings, { ...setup, json: {} });
    const on = await call("POST", CLAUDE_USER_SETUP_ROUTES.update, { ...setup, json: { enabled: true } });
    const again = await call("POST", CLAUDE_USER_SETUP_ROUTES.update, { ...setup, json: { enabled: true } });
    const after = await call("POST", CLAUDE_USER_SETUP_ROUTES.settings, { ...setup, json: {} });
    const saved = parseJson(readFileSync(join(root, "claude-user-setup.json"), "utf8"));
    check(
      "the host advertises claude-user-setup-v1 to protocol 9 only, and an admin reads and turns on the switch, which the host saves and announces once",
      list(field(compatibility.body, "capabilities")).includes(CLAUDE_USER_SETUP_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(CLAUDE_USER_SETUP_CAPABILITY) &&
        isDeepStrictEqual(before.body, { enabled: false }) &&
        isDeepStrictEqual(on.body, { enabled: true }) &&
        isDeepStrictEqual(again.body, { enabled: true }) &&
        isDeepStrictEqual(after.body, { enabled: true }) &&
        CLAUDE_USER_SETUP_CODECS.get(CLAUDE_USER_SETUP_ROUTES.update)?.response(200, on.body) !== undefined &&
        isDeepStrictEqual(saved, { version: 1, enabled: true }) &&
        callsOf("claudeUserSetupChanged").length === 1,
      [summary(before), summary(on), summary(after)],
    );
    const member = await call("POST", CLAUDE_USER_SETUP_ROUTES.update, {
      ...setup,
      token: bobToken,
      json: { enabled: false },
    });
    const memberRead = await call("POST", CLAUDE_USER_SETUP_ROUTES.settings, { ...setup, token: bobToken, json: {} });
    const noCapability = await call("POST", CLAUDE_USER_SETUP_ROUTES.update, {
      token: adaToken,
      protocol: TEAM_PROTOCOL_V9,
      json: { enabled: false },
    });
    const off = await call("POST", CLAUDE_USER_SETUP_ROUTES.update, { ...setup, json: { enabled: false } });
    check(
      "a member cannot read or set the switch (403), a client without claude-user-setup-v1 gets 400, and neither changes it",
      member.status === 403 &&
        memberRead.status === 403 &&
        errorIs(noCapability, 400, sourceText("error.team.claudeUserSetupUnsupported")) &&
        isDeepStrictEqual(off.body, { enabled: false }) &&
        callsOf("claudeUserSetupChanged").length === 2,
      [summary(member), summary(memberRead), summary(noCapability), summary(off)],
    );
  }

  // ---- The size at which Claude Code compacts chats, from a joined server (claude-compact-window-v1) ----
  {
    const setup = { token: adaToken, protocol: TEAM_PROTOCOL_V9, capabilities: [CLAUDE_COMPACT_WINDOW_CAPABILITY] };
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    const before = await call("POST", CLAUDE_COMPACT_WINDOW_ROUTES.settings, { ...setup, json: {} });
    const set = await call("POST", CLAUDE_COMPACT_WINDOW_ROUTES.update, { ...setup, json: { tokens: 400_000 } });
    const again = await call("POST", CLAUDE_COMPACT_WINDOW_ROUTES.update, { ...setup, json: { tokens: 400_000 } });
    const after = await call("POST", CLAUDE_COMPACT_WINDOW_ROUTES.settings, { ...setup, json: {} });
    const saved = parseJson(readFileSync(join(root, "claude-compact-window.json"), "utf8"));
    check(
      "the host advertises claude-compact-window-v1 to protocol 9 only, and an admin reads and sets the size, which the host saves and announces once",
      list(field(compatibility.body, "capabilities")).includes(CLAUDE_COMPACT_WINDOW_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(CLAUDE_COMPACT_WINDOW_CAPABILITY) &&
        isDeepStrictEqual(before.body, { tokens: null }) &&
        isDeepStrictEqual(set.body, { tokens: 400_000 }) &&
        isDeepStrictEqual(again.body, { tokens: 400_000 }) &&
        isDeepStrictEqual(after.body, { tokens: 400_000 }) &&
        CLAUDE_COMPACT_WINDOW_CODECS.get(CLAUDE_COMPACT_WINDOW_ROUTES.update)?.response(200, set.body) !== undefined &&
        isDeepStrictEqual(saved, { version: 1, tokens: 400_000 }) &&
        callsOf("claudeCompactWindowChanged").length === 1,
      [summary(before), summary(set), summary(after)],
    );
    const tooSmall = await call("POST", CLAUDE_COMPACT_WINDOW_ROUTES.update, { ...setup, json: { tokens: 50_000 } });
    const tooLarge = await call("POST", CLAUDE_COMPACT_WINDOW_ROUTES.update, { ...setup, json: { tokens: 2_000_000 } });
    const fraction = await call("POST", CLAUDE_COMPACT_WINDOW_ROUTES.update, { ...setup, json: { tokens: 150_000.5 } });
    const unchanged = await call("POST", CLAUDE_COMPACT_WINDOW_ROUTES.settings, { ...setup, json: {} });
    check(
      "the host refuses a size below 100,000, above 1,000,000 or not whole, and keeps the saved size",
      tooSmall.status === 400 &&
        tooLarge.status === 400 &&
        fraction.status === 400 &&
        isDeepStrictEqual(unchanged.body, { tokens: 400_000 }) &&
        callsOf("claudeCompactWindowChanged").length === 1,
      [summary(tooSmall), summary(tooLarge), summary(fraction), summary(unchanged)],
    );
    const member = await call("POST", CLAUDE_COMPACT_WINDOW_ROUTES.update, {
      ...setup,
      token: bobToken,
      json: { tokens: null },
    });
    const memberRead = await call("POST", CLAUDE_COMPACT_WINDOW_ROUTES.settings, {
      ...setup,
      token: bobToken,
      json: {},
    });
    const noCapability = await call("POST", CLAUDE_COMPACT_WINDOW_ROUTES.update, {
      token: adaToken,
      protocol: TEAM_PROTOCOL_V9,
      json: { tokens: null },
    });
    const reset = await call("POST", CLAUDE_COMPACT_WINDOW_ROUTES.update, { ...setup, json: { tokens: null } });
    check(
      "a member cannot read or set the size (403), a client without claude-compact-window-v1 gets 400, and an admin sets Claude Code's own size again",
      member.status === 403 &&
        memberRead.status === 403 &&
        errorIs(noCapability, 400, sourceText("error.team.claudeCompactWindowUnsupported")) &&
        isDeepStrictEqual(reset.body, { tokens: null }) &&
        callsOf("claudeCompactWindowChanged").length === 2,
      [summary(member), summary(memberRead), summary(noCapability), summary(reset)],
    );
  }

  // ---- The run command of a routine from a joined server (routine-run-command-v1) ----
  {
    const run = { token: adaToken, protocol: TEAM_PROTOCOL_V9, capabilities: [ROUTINE_RUN_COMMAND_CAPABILITY] };
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    const owner = await call("POST", ROUTINE_RUN_COMMAND_ROUTES.command, {
      ...run,
      json: { agentId: "agent-ada", routineId: "routine-ada" },
    });
    const gone = await call("POST", ROUTINE_RUN_COMMAND_ROUTES.command, {
      ...run,
      json: { agentId: "agent-ada", routineId: "routine-missing" },
    });
    const off = await call("POST", ROUTINE_RUN_COMMAND_ROUTES.command, {
      ...run,
      json: { agentId: "agent-oc", routineId: "routine-ada" },
    });
    check(
      "the host advertises routine-run-command-v1 to protocol 9 only, an admin gets the run command, and the host refuses Local scripts off and a gone routine with 409",
      list(field(compatibility.body, "capabilities")).includes(ROUTINE_RUN_COMMAND_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(ROUTINE_RUN_COMMAND_CAPABILITY) &&
        owner.status === 200 &&
        decodeRoutineRunCommandResponse(owner.body) === "crewbot-run agent-ada routine-ada" &&
        errorIs(gone, 409, sourceText("error.backend.routineGone")) &&
        errorIs(off, 409, sourceText("error.agent.automationOff")),
      [summary(owner), summary(gone), summary(off)],
    );
    const calls = callsOf("automationRunCommand").length;
    const member = await call("POST", ROUTINE_RUN_COMMAND_ROUTES.command, {
      ...run,
      token: bobToken,
      json: { agentId: "agent-ada", routineId: "routine-ada" },
    });
    const noCapability = await call("POST", ROUTINE_RUN_COMMAND_ROUTES.command, {
      token: adaToken,
      protocol: TEAM_PROTOCOL_V9,
      json: { agentId: "agent-ada", routineId: "routine-ada" },
    });
    check(
      "a member cannot get a run command (403), a client without routine-run-command-v1 gets 400, and neither reaches the agent service",
      member.status === 403 &&
        errorIs(noCapability, 400, sourceText("error.team.routineRunCommandUnsupported")) &&
        callsOf("automationRunCommand").length === calls,
      [summary(member), summary(noCapability)],
    );
  }

  // ---- The channel picture from a joined server (channel-picture-v1) ----
  {
    // A second host of the same team store, with the real channel service over the test database.
    channelService = new ChannelService(
      database,
      new MailboxStore(join(root, "channel-mailbox"), join(root, "channel-shared"), database),
      new ChannelImages(join(root, "channel-images")),
      {
        agents: () => agents,
        generate: () => Effect.die(new Error("No model runs in this test.")),
        schedule: () => {},
        interrupt: () => Effect.void,
        busy: () => false,
        changed: () => {},
        error: (error) => {
          throw error;
        },
      },
    );
    const pictures = channelService;
    pictures.store.update(
      pictures.store.create("channel-pictures", {
        name: "pictures",
        title: "",
        instructions: "",
        members: [{ agentId: "agent-ada" }],
        leadAgentId: null,
      }),
    );
    channelHost = new TeamApiServer({
      appVersion: APP_VERSION,
      store,
      agents: fakeAgents,
      agentAccess,
      mailbox,
      browser,
      channels: pictures,
      now: () => clock,
      logger: createCrewBotLogger("team-api-e2e-channels", (line) => logged.push(line)),
    });
    const at = `http://127.0.0.1:${await Effect.runPromise(channelHost.start())}`;
    const channelId = "channel-pictures";
    const pictured = [CHANNEL_CHATS_CAPABILITY, CHANNEL_PICTURE_CAPABILITY];
    const use = { base: at, token: adaToken, protocol: TEAM_PROTOCOL_V9, capabilities: pictured };
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    const imagePath = (query: Record<string, string>) =>
      `${CHANNEL_PICTURE_ROUTES.image}?${new URLSearchParams({ channelId, ...query })}`;
    const put = (bytes: Uint8Array<ArrayBuffer>, options: CallOptions = {}, mimeType = "image/png") =>
      call("PUT", imagePath({}), { ...use, bytes, headers: { "Content-Type": mimeType }, ...options });
    /** The image bytes of a version. `call` reads the body as text, which changes binary bytes. */
    const readImage = async (version: string | null, token = adaToken) => {
      const response = await fetch(`${at}${imagePath({ v: version ?? "" })}`, {
        headers: protocolHeaders({ ...use, token }),
      });
      return {
        status: response.status,
        type: response.headers.get("content-type"),
        bytes: new Uint8Array(await response.arrayBuffer()),
      };
    };
    const decodedChannel = (path: string, reply: Reply) =>
      teamSideRouteCodec(path)?.response(path, reply.status, reply.body, {
        channelIsolation: true,
        channelPicture: true,
      });
    const versionOf = (reply: Reply) => {
      const url = field(reply.body, "imageUrl");
      return typeof url === "string" ? new URL(url).searchParams.get("v") : null;
    };

    const advertised = await call("GET", TEAM_API_ROUTES.compatibility, { base: at, protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { base: at, protocol: 8 });
    const mainHost = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    check(
      "a host with channels advertises channel-picture-v1 to protocol 9 only, and a host without channels does not",
      list(field(advertised.body, "capabilities")).includes(CHANNEL_PICTURE_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(CHANNEL_PICTURE_CAPABILITY) &&
        !list(field(mainHost.body, "capabilities")).includes(CHANNEL_PICTURE_CAPABILITY),
      [list(field(advertised.body, "capabilities")).length, list(field(older.body, "capabilities")).length],
    );

    const set = await put(png);
    const version = versionOf(set);
    const read = await readImage(version);
    const listed = await call("GET", CHANNEL_ROUTES.list, use);
    const listedOld = await call("GET", CHANNEL_ROUTES.list, { ...use, capabilities: [CHANNEL_CHATS_CAPABILITY] });
    const listedRow = list(listed.body).find((row) => field(row, "id") === channelId);
    const oldRow = list(listedOld.body).find((row) => field(row, "id") === channelId);
    check(
      "a PUT of the image route sets a channel image, a GET of its version answers the bytes, and only a peer with channel-picture-v1 gets imageUrl",
      set.status === 200 &&
        decodedChannel(imagePath({}), set) !== undefined &&
        version !== null &&
        read.status === 200 &&
        read.type === "image/png" &&
        Buffer.from(read.bytes).equals(Buffer.from(png)) &&
        field(listedRow, "imageUrl") === field(set.body, "imageUrl") &&
        oldRow !== undefined &&
        !objectKeys(oldRow).includes("imageUrl") &&
        !objectKeys(oldRow).includes("icon"),
      [summary(set), { status: read.status, body: read.type }, objectKeys(listedRow), objectKeys(oldRow)],
    );

    const draft = {
      name: "pictures",
      title: "",
      instructions: "",
      members: [{ agentId: "agent-ada" }],
      leadAgentId: null,
    };
    const icon = { name: "rocket", hue: 210 };
    const saved = await call("POST", CHANNEL_ROUTES.command, {
      ...use,
      json: { type: "save", operationId: "picture-icon", channelId, update: true, draft: { ...draft, icon } },
    });
    const savedOld = await call("POST", CHANNEL_ROUTES.command, {
      ...use,
      capabilities: [CHANNEL_CHATS_CAPABILITY],
      json: { type: "save", operationId: "picture-icon-old", channelId, update: true, draft: { ...draft, icon: null } },
    });
    const removed = await call("DELETE", imagePath({}), use);
    const staleRead = await call("GET", imagePath({ v: version ?? "" }), use);
    check(
      "a save draft carries the icon only with channel-picture-v1, a DELETE removes the image, and its old version answers 404",
      saved.status === 200 &&
        isDeepStrictEqual(field(saved.body, "icon"), icon) &&
        savedOld.status === 200 &&
        isDeepStrictEqual(pictures.store.get(channelId).icon, icon) &&
        removed.status === 200 &&
        decodedChannel(imagePath({}), removed) !== undefined &&
        field(removed.body, "imageUrl") === null &&
        isDeepStrictEqual(field(removed.body, "icon"), icon) &&
        errorIs(staleRead, 404, sourceText("error.team.avatarNotFound")),
      [summary(saved), summary(savedOld), summary(removed), summary(staleRead)],
    );

    const invalid = await put(new Uint8Array(Buffer.from("not an image")));
    const wrongType = await put(png, {}, "text/plain");
    const tooLarge = await put(new Uint8Array(Buffer.concat([Buffer.from(png), Buffer.alloc(512 * 1024)])));
    const missing = await call("DELETE", `${CHANNEL_PICTURE_ROUTES.image}?channelId=channel-missing`, use);
    const noCapability = await put(png, { capabilities: [CHANNEL_CHATS_CAPABILITY] });
    const noChannels = await put(png, { base });
    check(
      "the host refuses bytes that are not an image, another type, a body over 512 KiB, an unknown channel, a peer without channel-picture-v1 and a host without channels",
      errorIs(invalid, 400, sourceText("error.team.logoInvalid")) &&
        errorIs(wrongType, 415, sourceText("error.team.avatarType")) &&
        tooLarge.status === 413 &&
        errorIs(missing, 404, sourceText("error.backend.channelNotFound")) &&
        noCapability.status === 404 &&
        errorIs(noChannels, 400, sourceText("error.team.channelsUnsupported")) &&
        pictures.store.get(channelId).imageUrl === null,
      [
        summary(invalid),
        summary(wrongType),
        summary(tooLarge),
        summary(missing),
        summary(noCapability),
        summary(noChannels),
      ],
    );

    // A member who cannot see the channel's agent cannot see the channel: 404, as in the channel list.
    const shown = versionOf(await put(png));
    accessLevels = { revision: 8, everyone: { "agent-ada": "none" }, roles: [] };
    const hidden = await put(png, { token: bobToken });
    const hiddenRead = await call("GET", imagePath({ v: shown ?? "" }), { ...use, token: bobToken });
    accessLevels = { revision: 9, everyone: {}, roles: [] };
    const visible = await put(png, { token: bobToken });
    const visibleRead = await readImage(versionOf(visible), bobToken);
    check(
      "a member who does not see the channel gets 404, and a member who sees it sets and reads the image",
      errorIs(hidden, 404, sourceText("error.backend.channelNotFound")) &&
        errorIs(hiddenRead, 404, sourceText("error.backend.channelNotFound")) &&
        visible.status === 200 &&
        visibleRead.status === 200 &&
        Buffer.from(visibleRead.bytes).equals(Buffer.from(png)) &&
        pictures.store.get(channelId).imageUrl === field(visible.body, "imageUrl"),
      [summary(hidden), summary(hiddenRead), summary(visible), { status: visibleRead.status, body: visibleRead.type }],
    );
  }

  // ---- Custom agents (custom-agents-v1) ----
  {
    const v9 = { token: adaToken, capabilities: [CUSTOM_AGENTS_CAPABILITY], protocol: TEAM_PROTOCOL_V9 };
    const decoded = (route: string, reply: Reply) => CUSTOM_AGENTS_CODECS.get(route)?.response(200, reply.body);
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises custom-agents-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(CUSTOM_AGENTS_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(CUSTOM_AGENTS_CAPABILITY),
      [summary(compatibility), list(field(older.body, "capabilities")).length],
    );
    const goose = {
      id: "goose",
      name: "Goose",
      command: "goose",
      args: ["acp"],
      envNames: ["GOOSE_PROVIDER"],
      usagePrompt: null,
      resolvedCommand: "/usr/local/bin/goose",
    };
    const listed = await call("POST", CUSTOM_AGENTS_ROUTES.list, { ...v9, json: {} });
    check(
      "an admin lists the custom agents with the variable names only",
      listed.status === 200 &&
        isDeepStrictEqual(listed.body, [goose]) &&
        isDeepStrictEqual(decoded(CUSTOM_AGENTS_ROUTES.list, listed), [goose]),
      summary(listed),
    );
    const secret = "sk-custom-agent-secret";
    const saved = await call("POST", CUSTOM_AGENTS_ROUTES.save, {
      ...v9,
      json: {
        id: "cursor",
        name: "Cursor",
        command: "cursor-agent",
        args: ["acp"],
        env: [{ name: "CURSOR_API_KEY", value: secret }],
        usagePrompt: null,
      },
    });
    const cursor = {
      id: "cursor",
      name: "Cursor",
      command: "cursor-agent",
      args: ["acp"],
      envNames: ["CURSOR_API_KEY"],
      usagePrompt: null,
      resolvedCommand: null,
    };
    check(
      "an admin adds an agent: the value reaches the host, and the result names the variable only",
      saved.status === 200 &&
        isDeepStrictEqual(callsOf("saveCustomAgent"), [["cursor", [{ name: "CURSOR_API_KEY", value: secret }]]]) &&
        !JSON.stringify(saved.body).includes(secret) &&
        isDeepStrictEqual(decoded(CUSTOM_AGENTS_ROUTES.save, saved), {
          agents: [goose, cursor],
          restart: "not-running",
        }),
      summary(saved),
    );
    const unsupported = await call("POST", CUSTOM_AGENTS_ROUTES.list, {
      token: adaToken,
      json: {},
      protocol: TEAM_PROTOCOL_V9,
    });
    const member = await call("POST", CUSTOM_AGENTS_ROUTES.delete, { ...v9, token: bobToken, json: { id: "cursor" } });
    check(
      "the custom agent routes without the capability get 400 customAgentsUnavailable, and a member gets 403",
      errorIs(unsupported, 400, sourceText("error.provider.customAgentsUnavailable")) &&
        errorIs(member, 403, sourceText("error.team.adminRequired")),
      [summary(unsupported), summary(member)],
    );
    const deleted = await call("POST", CUSTOM_AGENTS_ROUTES.delete, { ...v9, json: { id: "cursor" } });
    check(
      "an admin removes an agent, and the result lists the one that stays",
      deleted.status === 200 &&
        isDeepStrictEqual(decoded(CUSTOM_AGENTS_ROUTES.delete, deleted), { agents: [goose], restart: "not-running" }),
      summary(deleted),
    );
  }

  // ---- Custom endpoint harness (custom-provider-harness-v1) ----
  {
    const harness = { token: adaToken, capabilities: [CUSTOM_PROVIDER_HARNESS_CAPABILITY] };
    const released = { token: adaToken, capabilities: [PROVIDERS_ADMIN_CAPABILITY] };
    const decoded = (route: string, reply: Reply) =>
      CUSTOM_PROVIDER_HARNESS_CODECS.get(route)?.response(200, reply.body);
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 7 });
    check(
      "the host advertises custom-provider-harness-v1",
      list(field(compatibility.body, "capabilities")).includes(CUSTOM_PROVIDER_HARNESS_CAPABILITY),
      summary(compatibility),
    );
    const spark = {
      id: "spark",
      name: "DGX Spark",
      baseUrl: "http://spark.local:8080/v1",
      hasApiKey: false,
      models: [{ id: "qwen3-coder", name: "Qwen3 Coder" }],
    };
    const listed = await call("POST", CUSTOM_PROVIDER_HARNESS_ROUTES.customList, { ...harness, json: {} });
    const releasedList = await call("POST", PROVIDERS_ADMIN_ROUTES.customList, { ...released, json: {} });
    check(
      "an admin lists the endpoint on Pi with its harness, and providers-v1 lists it as it did, without the harness",
      listed.status === 200 &&
        isDeepStrictEqual(listed.body, [{ ...spark, harness: "pi" }]) &&
        isDeepStrictEqual(decoded(CUSTOM_PROVIDER_HARNESS_ROUTES.customList, listed), [{ ...spark, harness: "pi" }]) &&
        isDeepStrictEqual(releasedList.body, [spark]),
      [summary(listed), summary(releasedList)],
    );
    const saved = await call("POST", CUSTOM_PROVIDER_HARNESS_ROUTES.customSave, {
      ...harness,
      json: {
        id: "studio",
        name: "Studio Local",
        baseUrl: "http://127.0.0.1:11434/v1",
        apiKey: null,
        models: [{ id: "gpt-oss", name: "GPT-OSS" }],
        headers: [],
        harness: "pi",
      },
    });
    const studio = {
      id: "studio",
      name: "Studio Local",
      baseUrl: "http://127.0.0.1:11434/v1",
      hasApiKey: false,
      models: [{ id: "gpt-oss", name: "GPT-OSS" }],
      harness: "opencode",
    };
    check(
      "a save names no harness: the host adds the endpoint on OpenCode, and the result names each harness",
      saved.status === 200 &&
        isDeepStrictEqual(callsOf("saveCustomProvider"), [["studio", undefined]]) &&
        isDeepStrictEqual(decoded(CUSTOM_PROVIDER_HARNESS_ROUTES.customSave, saved), {
          providers: [{ ...spark, harness: "pi" }, studio],
          restart: "not-running",
        }),
      summary(saved),
    );
    const unsupported = await call("POST", CUSTOM_PROVIDER_HARNESS_ROUTES.customList, { ...released, json: {} });
    const member = await call("POST", CUSTOM_PROVIDER_HARNESS_ROUTES.customDelete, {
      ...harness,
      token: bobToken,
      json: { id: "studio" },
    });
    check(
      "the harness routes without the capability get 400 providersUnsupported, and a member gets 403",
      errorIs(unsupported, 400, sourceText("error.team.providersUnsupported")) &&
        errorIs(member, 403, sourceText("error.team.adminRequired")),
      [summary(unsupported), summary(member)],
    );
    const deleted = await call("POST", CUSTOM_PROVIDER_HARNESS_ROUTES.customDelete, {
      ...harness,
      json: { id: "studio" },
    });
    check(
      "an admin removes the endpoint, and the result names the harness of the one that stays",
      deleted.status === 200 &&
        isDeepStrictEqual(decoded(CUSTOM_PROVIDER_HARNESS_ROUTES.customDelete, deleted), {
          providers: [{ ...spark, harness: "pi" }],
          restart: "not-running",
        }),
      summary(deleted),
    );
  }

  // ---- Custom endpoint edit (custom-provider-edit-v1) ----
  {
    const edit = { token: adaToken, capabilities: [CUSTOM_PROVIDER_EDIT_CAPABILITY], protocol: TEAM_PROTOCOL_V9 };
    const decoded = (route: string, reply: Reply) => CUSTOM_PROVIDER_EDIT_CODECS.get(route)?.response(200, reply.body);
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises custom-provider-edit-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(CUSTOM_PROVIDER_EDIT_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(CUSTOM_PROVIDER_EDIT_CAPABILITY),
      [summary(compatibility), list(field(older.body, "capabilities")).length],
    );
    const spark = {
      id: "spark",
      name: "DGX Spark",
      baseUrl: "http://spark.local:8080/v1",
      hasApiKey: false,
      models: [{ id: "qwen3-coder", name: "Qwen3 Coder" }],
      harness: "pi",
      headerNames: ["X-Tenant"],
    };
    const listed = await call("POST", CUSTOM_PROVIDER_EDIT_ROUTES.customList, { ...edit, json: {} });
    check(
      "an admin lists the endpoint with its harness and header names, without the model limits",
      listed.status === 200 &&
        isDeepStrictEqual(listed.body, [spark]) &&
        isDeepStrictEqual(decoded(CUSTOM_PROVIDER_EDIT_ROUTES.customList, listed), [spark]),
      summary(listed),
    );
    const updated = await call("POST", CUSTOM_PROVIDER_EDIT_ROUTES.customUpdate, {
      ...edit,
      json: {
        id: "spark",
        name: "Spark Lab",
        baseUrl: "http://spark.local:8080/v1",
        models: [
          { id: "qwen3-coder", name: "Qwen3 Coder" },
          { id: "gpt-oss", name: "GPT-OSS" },
        ],
        headers: [{ name: "X-Tenant", value: null }],
      },
    });
    check(
      "an edit reaches the host with no key, the header kept by name, and the model names only",
      updated.status === 200 &&
        isDeepStrictEqual(callsOf("peerUpdateCustomProvider"), [
          [
            {
              id: "spark",
              name: "Spark Lab",
              baseUrl: "http://spark.local:8080/v1",
              models: [
                { id: "qwen3-coder", name: "Qwen3 Coder" },
                { id: "gpt-oss", name: "GPT-OSS" },
              ],
              headers: [{ name: "X-Tenant", value: null }],
            },
          ],
        ]) &&
        isDeepStrictEqual(decoded(CUSTOM_PROVIDER_EDIT_ROUTES.customUpdate, updated), {
          providers: [{ ...spark, name: "Spark Lab" }],
          restart: "not-running",
        }),
      [summary(updated), callsOf("peerUpdateCustomProvider")],
    );
    const unsupported = await call("POST", CUSTOM_PROVIDER_EDIT_ROUTES.customUpdate, {
      token: adaToken,
      capabilities: [CUSTOM_PROVIDER_HARNESS_CAPABILITY],
      json: { id: "spark", name: "Spark", baseUrl: "http://spark.local:8080/v1", models: [] },
    });
    const member = await call("POST", CUSTOM_PROVIDER_EDIT_ROUTES.customUpdate, {
      ...edit,
      token: bobToken,
      json: { id: "spark", name: "Spark", baseUrl: "http://spark.local:8080/v1", models: [] },
    });
    check(
      "the edit route without the capability gets 400 providersUnsupported, and a member gets 403",
      errorIs(unsupported, 400, sourceText("error.team.providersUnsupported")) &&
        errorIs(member, 403, sourceText("error.team.adminRequired")) &&
        callsOf("peerUpdateCustomProvider").length === 1,
      [summary(unsupported), summary(member)],
    );

    // The real merge, over the real store on a temporary file: an edit from a joined admin keeps
    // the harness, the key, the header value and the limits of each model that it keeps.
    const store = new CustomProviderStore({
      path: join(root, "custom-providers.json"),
      cipher: { ...fakeCipher, canPersist: () => true },
    });
    await Effect.runPromise(
      store.save({
        id: "spark",
        name: "DGX Spark",
        baseUrl: "http://spark.local:8080/v1",
        apiKey: "sk-spark-host",
        models: [{ id: "qwen3-coder", name: "Qwen3 Coder", contextWindow: 131072, maxOutput: 8192 }],
        headers: [{ name: "X-Tenant", value: "acme" }],
        harness: "pi",
      }),
    );
    const harnesses: string[] = [];
    const changes = createCustomProviderChanges({
      service: {
        saveCustomProvider: (_id, _harness, persist) => persist(),
        updateCustomProvider: (_id, harness, _removed, persist) => {
          harnesses.push(harness);
          return persist();
        },
        removeCustomProvider: (_id, persist) => persist(),
        reloadCustomProviderConfig: () => Effect.succeed("not-running"),
        startHarnessForMovedAgents: () => Effect.void,
      },
      customProviders: store,
      providerRuntimes: { startCustomProviderHarness: () => Effect.void },
    });
    await Effect.runPromise(
      changes.peerUpdate({
        id: "spark",
        name: "Spark Lab",
        baseUrl: "http://spark.local:8080/v1",
        // A harness and a model limit that a peer cannot send over the wire are dropped all the same.
        harness: "opencode",
        models: [
          { id: "qwen3-coder", name: "Qwen3", contextWindow: 1 },
          { id: "gpt-oss", name: "GPT-OSS" },
        ],
        headers: [{ name: "X-Tenant", value: null }],
      }),
    );
    const merged = store.configs();
    check(
      "a joined admin's edit keeps the harness, the key, the header value and the kept model's limits",
      isDeepStrictEqual(harnesses, ["pi"]) &&
        isDeepStrictEqual(merged, [
          {
            id: "spark",
            name: "Spark Lab",
            baseUrl: "http://spark.local:8080/v1",
            apiKey: "sk-spark-host",
            models: [
              { id: "qwen3-coder", name: "Qwen3", contextWindow: 131072, maxOutput: 8192 },
              { id: "gpt-oss", name: "GPT-OSS" },
            ],
            headers: [{ name: "X-Tenant", value: "acme" }],
            harness: "pi",
          },
        ]),
      [harnesses, store.list()],
    );
  }

  // ---- Usage reset credits (provider-usage-reset-v1) ----
  {
    const resetCapabilities = [PROVIDER_USAGE_RESET_CAPABILITY];
    const unsupported = await call("POST", PROVIDER_USAGE_RESET_ROUTES.list, {
      token: adaToken,
      json: { provider: "codex" },
    });
    check(
      "the usage reset routes without the capability get 400 providersUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.providersUnsupported")),
      summary(unsupported),
    );
    const memberList = await call("POST", PROVIDER_USAGE_RESET_ROUTES.list, {
      token: bobToken,
      json: { provider: "codex" },
      capabilities: resetCapabilities,
    });
    const memberReset = await call("POST", PROVIDER_USAGE_RESET_ROUTES.consume, {
      token: bobToken,
      json: { provider: "codex", accountId: "default" },
      capabilities: resetCapabilities,
    });
    check(
      "a member cannot read or spend usage reset credits",
      errorIs(memberList, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberReset, 403, sourceText("error.team.adminRequired")) &&
        callsOf("resetProviderUsage").length === 0,
      [summary(memberList), summary(memberReset)],
    );
    const adminList = await call("POST", PROVIDER_USAGE_RESET_ROUTES.list, {
      token: adaToken,
      json: { provider: "codex" },
      capabilities: resetCapabilities,
    });
    check(
      "an admin reads the usage reset credits of the host's accounts",
      adminList.status === 200 &&
        isDeepStrictEqual(adminList.body, { accounts: [{ provider: "codex", accountId: "default", available: 2 }] }),
      summary(adminList),
    );
    const badAccount = await call("POST", PROVIDER_USAGE_RESET_ROUTES.consume, {
      token: adaToken,
      json: { provider: "codex", accountId: "../default" },
      capabilities: resetCapabilities,
    });
    const adminReset = await call("POST", PROVIDER_USAGE_RESET_ROUTES.consume, {
      token: adaToken,
      json: { provider: "codex", accountId: "default" },
      capabilities: resetCapabilities,
    });
    check(
      "an admin spends one credit, and an invalid account gets 400",
      badAccount.status === 400 &&
        adminReset.status === 200 &&
        isDeepStrictEqual(adminReset.body, { outcome: "reset" }) &&
        isDeepStrictEqual(callsOf("resetProviderUsage"), [[{ provider: "codex", accountId: "default" }]]),
      [summary(badAccount), summary(adminReset)],
    );
  }

  // ---- The host's Vault (vault-v1) ----
  {
    const vaultCapabilities = [VAULT_CAPABILITY];
    const vaultCall = (token: string, path: string, json: unknown = {}) =>
      call("POST", path, { token, json, capabilities: vaultCapabilities });
    const login = {
      kind: "login",
      id: null,
      website: "https://shop.example.com",
      username: "ada@example.com",
      notes: "",
      password: VAULT_PASSWORD,
    };
    const unsupported = await call("POST", VAULT_ROUTES.list, { token: adaToken, json: {} });
    check(
      "the Vault routes without the capability get 400 vaultUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.vaultUnsupported")),
      summary(unsupported),
    );
    const memberList = await vaultCall(bobToken, VAULT_ROUTES.list);
    const memberSave = await vaultCall(bobToken, VAULT_ROUTES.save, login);
    check(
      "a member cannot list or change the host's Vault",
      errorIs(memberList, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSave, 403, sourceText("error.team.adminRequired")) &&
        vault.state().items.length === 0,
      [summary(memberList), summary(memberSave)],
    );
    const saved = await vaultCall(adaToken, VAULT_ROUTES.save, login);
    const items = field(saved.body, "items");
    const itemId = field(saved.body, "items", 0, "id");
    check(
      "an admin adds a login; the answer lists it with no password",
      saved.status === 200 &&
        field(saved.body, "status") === "ready" &&
        Array.isArray(items) &&
        items.length === 1 &&
        field(saved.body, "items", 0, "hasPassword") === true &&
        typeof itemId === "string" &&
        !saved.text.includes(VAULT_PASSWORD) &&
        !readFileSync(vaultFile, "utf8").includes(VAULT_PASSWORD),
      summary(saved),
    );
    assert.ok(typeof itemId === "string", "the Vault save did not answer an item id.");
    const listed = await vaultCall(adaToken, VAULT_ROUTES.list);
    check(
      "the list carries the login with no password",
      listed.status === 200 &&
        field(listed.body, "items", 0, "username") === "ada@example.com" &&
        !listed.text.includes(VAULT_PASSWORD),
      summary(listed),
    );
    const memberReveal = await vaultCall(bobToken, VAULT_ROUTES.reveal, { id: itemId, field: "password" });
    const revealed = await vaultCall(adaToken, VAULT_ROUTES.reveal, { id: itemId, field: "password" });
    check(
      "only an admin gets the saved password, and only from reveal",
      errorIs(memberReveal, 403, sourceText("error.team.adminRequired")) &&
        !memberReveal.text.includes(VAULT_PASSWORD) &&
        revealed.status === 200 &&
        isDeepStrictEqual(revealed.body, { value: VAULT_PASSWORD }),
      [summary(memberReveal), { status: revealed.status }],
    );
    const badCard = await vaultCall(adaToken, VAULT_ROUTES.save, {
      kind: "card",
      id: null,
      label: "",
      nameOnCard: "Ada",
      expMonth: 12,
      expYear: 2030,
      billingContactId: null,
      number: "4111111111111112",
      securityCode: "123",
    });
    const malformed = await vaultCall(adaToken, VAULT_ROUTES.save, { ...login, kind: "note" });
    check(
      "a card number that fails the check is refused with catalog text, and a malformed item is refused",
      errorIs(badCard, 400, sourceText("error.vault.cardNumberInvalid")) &&
        malformed.status === 400 &&
        vault.state().items.length === 1,
      [summary(badCard), summary(malformed)],
    );
    const readableReset = await vaultCall(adaToken, VAULT_ROUTES.reset);
    check(
      "a reset of a Vault that the host can read gets 409 and keeps every item",
      errorIs(readableReset, 409, sourceText("error.team.vaultResetReadable")) && vault.state().items.length === 1,
      summary(readableReset),
    );
    const deleted = await vaultCall(adaToken, VAULT_ROUTES.delete, { id: itemId });
    const missing = await vaultCall(adaToken, VAULT_ROUTES.delete, { id: itemId });
    check(
      "an admin deletes the login; a second delete says the item is gone",
      deleted.status === 200 &&
        isDeepStrictEqual(deleted.body, { status: "ready", items: [] }) &&
        errorIs(missing, 400, sourceText("error.vault.itemMissing")),
      [summary(deleted), summary(missing)],
    );
    // A file that the host cannot decrypt: the Vault is `unreadable` until an admin resets it.
    writeFileSync(vaultFile, JSON.stringify({ version: 1, record: "bm90LWEtcmVjb3Jk" }));
    await Effect.runPromise(vault.load());
    const unreadable = await vaultCall(adaToken, VAULT_ROUTES.list);
    const reset = await vaultCall(adaToken, VAULT_ROUTES.reset);
    check(
      "an admin resets a Vault that the host cannot read to no items",
      isDeepStrictEqual(unreadable.body, { status: "unreadable", items: [] }) &&
        reset.status === 200 &&
        isDeepStrictEqual(reset.body, { status: "ready", items: [] }),
      [summary(unreadable), summary(reset)],
    );
  }

  // ---- API keys in the host's Vault (vault-v2), and vault-v1 on the same host ----
  {
    const v1Call = (token: string, path: string, json: unknown = {}) =>
      call("POST", path, { token, json, capabilities: [VAULT_CAPABILITY] });
    const v2Call = (token: string, path: string, json: unknown = {}) =>
      call("POST", path, { token, json, capabilities: [VAULT_V2_CAPABILITY] });
    /** The kind of each listed item, in order. */
    const kinds = (body: Json | undefined) => {
      const items = field(body, "items");
      return Array.isArray(items) ? items.map((item) => field(item, "kind")) : undefined;
    };
    const apiKey = { kind: "apiKey", id: null, name: "OPENAI_API_KEY", notes: "Billing", key: VAULT_API_KEY };
    const login = {
      kind: "login",
      id: null,
      website: "https://shop.example.com",
      username: "ada@example.com",
      notes: "",
      password: VAULT_PASSWORD,
    };
    const unsupported = await v1Call(adaToken, VAULT_V2_ROUTES.list);
    const memberSave = await v2Call(bobToken, VAULT_V2_ROUTES.save, apiKey);
    check(
      "the vault-v2 routes need vault-v2 and an owner or admin",
      errorIs(unsupported, 400, sourceText("error.team.vaultUnsupported")) &&
        errorIs(memberSave, 403, sourceText("error.team.adminRequired")) &&
        vault.state().items.length === 0,
      [summary(unsupported), summary(memberSave)],
    );
    const saved = await v2Call(adaToken, VAULT_V2_ROUTES.save, apiKey);
    const keyId = field(saved.body, "items", 0, "id");
    check(
      "an admin adds an API key; the answer lists its name with no key",
      saved.status === 200 &&
        field(saved.body, "items", 0, "kind") === "apiKey" &&
        field(saved.body, "items", 0, "name") === "OPENAI_API_KEY" &&
        field(saved.body, "items", 0, "hasKey") === true &&
        typeof keyId === "string" &&
        !saved.text.includes(VAULT_API_KEY) &&
        !readFileSync(vaultFile, "utf8").includes(VAULT_API_KEY),
      summary(saved),
    );
    assert.ok(typeof keyId === "string", "the vault-v2 save did not answer an item id.");
    const duplicate = await v2Call(adaToken, VAULT_V2_ROUTES.save, apiKey);
    const badName = await v2Call(adaToken, VAULT_V2_ROUTES.save, { ...apiKey, name: "openai key" });
    const v1ApiKey = await v1Call(adaToken, VAULT_ROUTES.save, apiKey);
    check(
      "a second key of the same name and a name that is not a variable are refused; vault-v1 cannot add a key",
      errorIs(duplicate, 400, sourceText("error.vault.apiKeyNameTaken")) &&
        errorIs(badName, 400, sourceText("error.vault.apiKeyNameInvalid")) &&
        v1ApiKey.status === 400 &&
        vault.state().items.length === 1,
      [summary(duplicate), summary(badName), summary(v1ApiKey)],
    );
    const v1Login = await v1Call(adaToken, VAULT_ROUTES.save, login);
    const v1List = await v1Call(adaToken, VAULT_ROUTES.list);
    const v1Delete = await v1Call(adaToken, VAULT_ROUTES.delete, { id: keyId });
    const v1Reveal = await v1Call(adaToken, VAULT_ROUTES.reveal, { id: keyId, field: "key" });
    check(
      "vault-v1 on the same host lists no API key, keeps it when it saves a login, and cannot delete or reveal it",
      v1Login.status === 200 &&
        isDeepStrictEqual(kinds(v1List.body), ["login"]) &&
        errorIs(v1Delete, 400, sourceText("error.vault.itemMissing")) &&
        v1Reveal.status === 400 &&
        !v1Reveal.text.includes(VAULT_API_KEY) &&
        vault.state().items.some((item) => item.id === keyId),
      [summary(v1Login), summary(v1List), summary(v1Delete), summary(v1Reveal)],
    );
    const v2List = await v2Call(adaToken, VAULT_V2_ROUTES.list);
    const revealed = await v2Call(adaToken, VAULT_V2_ROUTES.reveal, { id: keyId, field: "key" });
    check(
      "vault-v2 lists the login and the API key, and reveals the key to an admin only from reveal",
      isDeepStrictEqual(kinds(v2List.body), ["login", "apiKey"]) &&
        !v2List.text.includes(VAULT_API_KEY) &&
        isDeepStrictEqual(revealed.body, { value: VAULT_API_KEY }),
      [summary(v2List), { status: revealed.status }],
    );
    const loginId = field(v1Login.body, "items", 0, "id");
    const deletedKey = await v2Call(adaToken, VAULT_V2_ROUTES.delete, { id: keyId });
    const deletedLogin = await v2Call(adaToken, VAULT_V2_ROUTES.delete, { id: loginId });
    check(
      "an admin deletes the API key and the login through vault-v2",
      deletedKey.status === 200 &&
        isDeepStrictEqual(deletedLogin.body, { status: "ready", items: [] }) &&
        vault.state().items.length === 0,
      [summary(deletedKey), summary(deletedLogin)],
    );
  }

  // ---- Two-step keys in the host's Vault (vault-v3), and vault-v2 on the same host ----
  {
    const v2Call = (token: string, path: string, json: unknown = {}) =>
      call("POST", path, { token, json, capabilities: [VAULT_V2_CAPABILITY] });
    const v3Call = (token: string, path: string, json: unknown = {}) =>
      call("POST", path, { token, json, capabilities: [VAULT_V3_CAPABILITY] });
    const key = parseTwoStepKey(VAULT_TWO_STEP_SECRET);
    assert.ok(key, "the e2e two-step key does not parse.");
    /** True when the text carries the key in any form that the user typed or the host saved. */
    const hasKey = (text: string) =>
      text.includes(VAULT_TWO_STEP_SECRET) || text.toLowerCase().includes(VAULT_TWO_STEP_KEY);
    const login = {
      kind: "login",
      id: null,
      website: "https://code.example.com",
      username: "ada@example.com",
      notes: "",
      password: VAULT_PASSWORD,
      twoStepKey: VAULT_TWO_STEP_KEY,
    };
    const unsupported = await v2Call(adaToken, VAULT_V3_ROUTES.codes);
    const memberCodes = await v3Call(bobToken, VAULT_V3_ROUTES.codes);
    const memberSave = await v3Call(bobToken, VAULT_V3_ROUTES.save, login);
    check(
      "the vault-v3 routes need vault-v3 and an owner or admin",
      errorIs(unsupported, 400, sourceText("error.team.vaultUnsupported")) &&
        errorIs(memberCodes, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSave, 403, sourceText("error.team.adminRequired")) &&
        vault.state().items.length === 0,
      [summary(unsupported), summary(memberCodes), summary(memberSave)],
    );
    const badKey = await v3Call(adaToken, VAULT_V3_ROUTES.save, { ...login, twoStepKey: "not a key" });
    check(
      "a two-step key that is not a setup key is refused with catalog text, and no login is added",
      errorIs(badKey, 400, sourceText("error.vault.twoStepKeyInvalid")) && vault.state().items.length === 0,
      summary(badKey),
    );
    const saved = await v3Call(adaToken, VAULT_V3_ROUTES.save, login);
    const loginId = field(saved.body, "items", 0, "id");
    check(
      "an admin adds a login with a two-step key; the answer says it has one and carries no key",
      saved.status === 200 &&
        field(saved.body, "items", 0, "hasTwoStep") === true &&
        typeof loginId === "string" &&
        !hasKey(saved.text) &&
        !hasKey(readFileSync(vaultFile, "utf8")),
      summary(saved),
    );
    assert.ok(typeof loginId === "string", "the vault-v3 save did not answer an item id.");
    const before = Date.now();
    const codes = await v3Call(adaToken, VAULT_V3_ROUTES.codes);
    const after = Date.now();
    const expected = new Set([await twoStepCode(key, before), await twoStepCode(key, after)]);
    const code = field(codes.body, "codes", 0, "code");
    const remainingMs = field(codes.body, "codes", 0, "remainingMs");
    check(
      "codes answers the current code of the login, its period and its time left, with no key",
      codes.status === 200 &&
        field(codes.body, "codes", 0, "id") === loginId &&
        typeof code === "string" &&
        expected.has(code) &&
        field(codes.body, "codes", 0, "period") === 30 &&
        typeof remainingMs === "number" &&
        remainingMs > 0 &&
        remainingMs <= 30_000 &&
        !hasKey(codes.text),
      summary(codes),
    );
    const revealKey = await v3Call(adaToken, VAULT_V3_ROUTES.reveal, { id: loginId, field: "twoStepKey" });
    check("no reveal answers a two-step key", revealKey.status === 400 && !hasKey(revealKey.text), summary(revealKey));
    const v2List = await v2Call(adaToken, VAULT_V2_ROUTES.list);
    const v2Save = await v2Call(adaToken, VAULT_V2_ROUTES.save, {
      kind: "login",
      id: loginId,
      website: "https://code.example.com",
      username: "ada@code.example.com",
      notes: "Changed from vault-v2",
      password: null,
    });
    const keptCodes = await v3Call(adaToken, VAULT_V3_ROUTES.codes);
    check(
      "vault-v2 on the same host lists the login without hasTwoStep, and its save keeps the key",
      v2List.status === 200 &&
        field(v2List.body, "items", 0, "id") === loginId &&
        field(v2List.body, "items", 0, "hasTwoStep") === undefined &&
        v2Save.status === 200 &&
        field(v2Save.body, "items", 0, "username") === "ada@code.example.com" &&
        field(v2Save.body, "items", 0, "hasTwoStep") === undefined &&
        field(keptCodes.body, "codes", 0, "id") === loginId,
      [summary(v2List), summary(v2Save), summary(keptCodes)],
    );
    const kept = await v3Call(adaToken, VAULT_V3_ROUTES.save, {
      ...login,
      id: loginId,
      password: null,
      twoStepKey: undefined,
    });
    const removed = await v3Call(adaToken, VAULT_V3_ROUTES.save, {
      ...login,
      id: loginId,
      password: null,
      twoStepKey: "",
    });
    const noCodes = await v3Call(adaToken, VAULT_V3_ROUTES.codes);
    check(
      "a vault-v3 save without twoStepKey keeps the key, and an empty one removes it",
      field(kept.body, "items", 0, "hasTwoStep") === true &&
        field(removed.body, "items", 0, "hasTwoStep") === false &&
        isDeepStrictEqual(noCodes.body, { codes: [] }),
      [summary(kept), summary(removed), summary(noCodes)],
    );
    const deleted = await v3Call(adaToken, VAULT_V3_ROUTES.delete, { id: loginId });
    check(
      "an admin deletes the login through vault-v3",
      isDeepStrictEqual(deleted.body, { status: "ready", items: [] }) && vault.state().items.length === 0,
      summary(deleted),
    );
  }

  // ---- The agents of each item in the host's Vault (vault-v4), and vault-v3 on the same host ----
  {
    const v3Call = (token: string, path: string, json: unknown = {}) =>
      call("POST", path, { token, json, capabilities: [VAULT_V3_CAPABILITY] });
    const v4Call = (token: string, path: string, json: unknown = {}) =>
      call("POST", path, { token, json, capabilities: [VAULT_V4_CAPABILITY] });
    const apiKey = {
      kind: "apiKey",
      id: null,
      name: "SCOPED_E2E_KEY",
      notes: "",
      key: VAULT_API_KEY,
      agents: ["agent-a", "agent-b"],
    };
    const unsupported = await v3Call(adaToken, VAULT_V4_ROUTES.list);
    const memberSave = await v4Call(bobToken, VAULT_V4_ROUTES.save, apiKey);
    const empty = await v4Call(adaToken, VAULT_V4_ROUTES.save, { ...apiKey, agents: [] });
    check(
      "the vault-v4 routes need vault-v4 and an owner or admin, and an empty agent list is refused",
      errorIs(unsupported, 400, sourceText("error.team.vaultUnsupported")) &&
        errorIs(memberSave, 403, sourceText("error.team.adminRequired")) &&
        errorIs(empty, 400, sourceText("error.vault.agentsRequired")) &&
        vault.state().items.length === 0,
      [summary(unsupported), summary(memberSave), summary(empty)],
    );
    const saved = await v4Call(adaToken, VAULT_V4_ROUTES.save, apiKey);
    const keyId = field(saved.body, "items", 0, "id");
    check(
      "an admin saves an API key for two agents; the list carries the agents and no key",
      saved.status === 200 &&
        isDeepStrictEqual(field(saved.body, "items", 0, "agents"), ["agent-a", "agent-b"]) &&
        typeof keyId === "string" &&
        !saved.text.includes(VAULT_API_KEY),
      summary(saved),
    );
    assert.ok(typeof keyId === "string", "the vault-v4 save did not answer an item id.");
    const v3List = await v3Call(adaToken, VAULT_V3_ROUTES.list);
    const v3Save = await v3Call(adaToken, VAULT_V3_ROUTES.save, {
      kind: "apiKey",
      id: keyId,
      name: "SCOPED_E2E_KEY",
      notes: "Changed from vault-v3",
      key: null,
      agents: null,
    });
    const v4List = await v4Call(adaToken, VAULT_V4_ROUTES.list);
    check(
      "vault-v3 on the same host lists the key without agents, and its save keeps the agents",
      v3List.status === 200 &&
        field(v3List.body, "items", 0, "id") === keyId &&
        field(v3List.body, "items", 0, "agents") === undefined &&
        v3Save.status === 200 &&
        field(v3Save.body, "items", 0, "agents") === undefined &&
        field(v4List.body, "items", 0, "notes") === "Changed from vault-v3" &&
        isDeepStrictEqual(field(v4List.body, "items", 0, "agents"), ["agent-a", "agent-b"]),
      [summary(v3List), summary(v3Save), summary(v4List)],
    );
    const forAll = await v4Call(adaToken, VAULT_V4_ROUTES.save, {
      ...apiKey,
      id: keyId,
      key: null,
      agents: null,
    });
    const forOne = await v4Call(adaToken, VAULT_V4_ROUTES.save, {
      ...apiKey,
      id: keyId,
      key: null,
      agents: ["agent-b"],
    });
    const kept = await v4Call(adaToken, VAULT_V4_ROUTES.save, {
      ...apiKey,
      id: keyId,
      key: null,
      agents: undefined,
    });
    const reveal = await v4Call(adaToken, VAULT_V4_ROUTES.reveal, { id: keyId, field: "key" });
    check(
      "null gives the key to every agent, a list to those agents, and no agents keeps them; the key stays",
      field(forAll.body, "items", 0, "agents") === undefined &&
        isDeepStrictEqual(field(forOne.body, "items", 0, "agents"), ["agent-b"]) &&
        isDeepStrictEqual(field(kept.body, "items", 0, "agents"), ["agent-b"]) &&
        isDeepStrictEqual(reveal.body, { value: VAULT_API_KEY }),
      [summary(forAll), summary(forOne), summary(kept), summary(reveal)],
    );
    const deleted = await v4Call(adaToken, VAULT_V4_ROUTES.delete, { id: keyId });
    check(
      "an admin deletes the key through vault-v4",
      isDeepStrictEqual(deleted.body, { status: "ready", items: [] }) && vault.state().items.length === 0,
      summary(deleted),
    );
  }

  // ---- A password saved from the secure card (browser-secret-vault-v1) ----
  {
    const capabilities = ["browser-secret-handoff", BROWSER_SECRET_VAULT_CAPABILITY];
    const answer = { requestId: "auth-1", agentId: "agent-ada", secret: VAULT_PASSWORD, decision: "takeover" };
    const before = callsOf("respondToBrowserSecret").length;
    const unsupported = await call("POST", BROWSER_SECRET_VAULT_ROUTES.respond, {
      token: adaToken,
      json: answer,
      capabilities: ["browser-secret-handoff"],
    });
    const noHandoff = await call("POST", BROWSER_SECRET_VAULT_ROUTES.respond, {
      token: adaToken,
      json: answer,
      capabilities: [BROWSER_SECRET_VAULT_CAPABILITY],
    });
    const member = await call("POST", BROWSER_SECRET_VAULT_ROUTES.respond, {
      token: bobToken,
      json: answer,
      capabilities,
    });
    check(
      "a save without either capability gets 400, and a member gets 403; none reaches the agent",
      errorIs(unsupported, 400, sourceText("error.team.vaultUnsupported")) &&
        errorIs(noHandoff, 400, sourceText("error.team.secureAuthUnsupported")) &&
        errorIs(member, 403, sourceText("error.team.adminRequired")) &&
        callsOf("respondToBrowserSecret").length === before,
      [summary(unsupported), summary(noHandoff), summary(member)],
    );
    const saved = await call("POST", BROWSER_SECRET_VAULT_ROUTES.respond, {
      token: adaToken,
      json: answer,
      capabilities,
    });
    check(
      "an admin submits the password with a save; the answer does not carry it",
      saved.status === 200 &&
        isDeepStrictEqual(saved.body, {}) &&
        !saved.text.includes(VAULT_PASSWORD) &&
        // The route sends a submit with the save, whatever decision the body names.
        isDeepStrictEqual(callsOf("respondToBrowserSecret").at(-1), [
          { requestId: "auth-1", agentId: "agent-ada", decision: "submit", secret: VAULT_PASSWORD, saveToVault: true },
        ]),
      summary(saved),
    );
  }

  // ---- A CSV import into the host's Vault (vault-import-v1) ----
  {
    const csvPassword = ["vault", "e2e", "csv", "password"].join("-");
    const importCall = (token: string, json: unknown, capabilities = [VAULT_IMPORT_CAPABILITY]) =>
      call("POST", VAULT_IMPORT_ROUTES.import, { token, json, capabilities });
    const csv = [
      "url,username,password",
      `https://mail.example.com,ada,${csvPassword}`,
      `http://old.example.com,ada,${csvPassword}`,
    ].join("\n");
    const unsupported = await importCall(adaToken, { csv }, [VAULT_CAPABILITY]);
    const member = await importCall(bobToken, { csv });
    check(
      "a CSV import needs vault-import-v1 and an owner or admin",
      errorIs(unsupported, 400, sourceText("error.team.vaultUnsupported")) &&
        errorIs(member, 403, sourceText("error.team.adminRequired")) &&
        vault.state().items.length === 0,
      [summary(unsupported), summary(member)],
    );
    const loggedBefore = logged.length;
    const imported = await importCall(adaToken, { csv });
    const logins = vault.state().items.filter((item) => item.kind === "login");
    check(
      "an admin imports a CSV export: the HTTPS login is added, the other row skipped, and only the counts answer",
      imported.status === 200 &&
        isDeepStrictEqual(imported.body, { imported: 1, skipped: 1 }) &&
        logins.length === 1 &&
        logins[0] !== undefined &&
        vault.reveal({ id: logins[0].id, field: "password" }) === csvPassword &&
        !imported.text.includes(csvPassword) &&
        !logged.slice(loggedBefore).some((line) => line.includes(csvPassword)),
      summary(imported),
    );
    const notCsv = await importCall(adaToken, { csv: "name\nnothing" });
    check(
      "a file that is not a password export gets the Vault's own sentence",
      errorIs(notCsv, 400, sourceText("error.vault.csvInvalid")),
      summary(notCsv),
    );
  }

  // ---- Routine result destinations (routine-results-v1) ----
  {
    const resultCapabilities = [ROUTINE_RESULTS_CAPABILITY];
    const chosen = { connectionId: "feishu-acme", placeId: "C0123", placeName: "general" };
    const unsupported = await call("POST", ROUTINE_RESULTS_ROUTES.options, { token: adaToken, json: {} });
    check(
      "the routine result routes without the capability get 400 routineResultsUnsupported",
      errorIs(unsupported, 400, sourceText("error.team.routineResultsUnsupported")),
      summary(unsupported),
    );
    const memberOptions = await call("POST", ROUTINE_RESULTS_ROUTES.options, {
      token: bobToken,
      json: {},
      capabilities: resultCapabilities,
    });
    const memberSet = await call("POST", ROUTINE_RESULTS_ROUTES.setDestination, {
      token: bobToken,
      json: { agentId: "agent-ada", routineId: "routine-ada", destination: chosen },
      capabilities: resultCapabilities,
    });
    check(
      "a member cannot read the places or set a destination",
      errorIs(memberOptions, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSet, 403, sourceText("error.team.adminRequired")) &&
        callsOf("setRoutineResultDestination").length === 0,
      [summary(memberOptions), summary(memberSet)],
    );
    const options = await call("POST", ROUTINE_RESULTS_ROUTES.options, {
      token: adaToken,
      json: {},
      capabilities: resultCapabilities,
    });
    const before = await call("POST", ROUTINE_RESULTS_ROUTES.destination, {
      token: adaToken,
      json: { agentId: "agent-ada", routineId: "routine-ada" },
      capabilities: resultCapabilities,
    });
    check(
      "an admin reads the connections with their places, and no destination yet",
      options.status === 200 &&
        isDeepStrictEqual(options.body, { connections: routineResultOptions }) &&
        before.status === 200 &&
        isDeepStrictEqual(before.body, { destination: null }),
      [summary(options), summary(before)],
    );
    const set = await call("POST", ROUTINE_RESULTS_ROUTES.setDestination, {
      token: adaToken,
      json: { agentId: "agent-ada", routineId: "routine-ada", destination: chosen },
      capabilities: resultCapabilities,
    });
    const after = await call("POST", ROUTINE_RESULTS_ROUTES.destination, {
      token: adaToken,
      json: { agentId: "agent-ada", routineId: "routine-ada" },
      capabilities: resultCapabilities,
    });
    const saved = { ...chosen, platform: "feishu", connectionName: "Acme" };
    check(
      "an admin sets a destination, and the host adds the connection's name and platform",
      set.status === 200 &&
        isDeepStrictEqual(set.body, { destination: saved }) &&
        isDeepStrictEqual(after.body, { destination: saved }) &&
        isDeepStrictEqual(callsOf("setRoutineResultDestination").at(-1), [
          { agentId: "agent-ada", routineId: "routine-ada", destination: chosen },
        ]),
      [summary(set), summary(after)],
    );
    const gone = await call("POST", ROUTINE_RESULTS_ROUTES.destination, {
      token: adaToken,
      json: { agentId: "agent-ada", routineId: "routine-none" },
      capabilities: resultCapabilities,
    });
    const cleared = await call("POST", ROUTINE_RESULTS_ROUTES.setDestination, {
      token: adaToken,
      json: { agentId: "agent-ada", routineId: "routine-ada", destination: null },
      capabilities: resultCapabilities,
    });
    check(
      "a routine that is gone gets 400 routineGone, and a null destination stops sending",
      errorIs(gone, 400, sourceText("error.backend.routineGone")) &&
        cleared.status === 200 &&
        isDeepStrictEqual(cleared.body, { destination: null }),
      [summary(gone), summary(cleared)],
    );
  }

  // ---- Queue routes ----
  {
    const bobSender = { id: bobId, name: "Bob" };
    const queue = await call("GET", TEAM_API_ROUTES.agent.queue("agent-ada"), { token: bobToken });
    check(
      "the queue route returns the queue of the agent in the path",
      queue.status === 200 &&
        field(queue.body, "botId") === "agent-ada" &&
        field(queue.body, "deliveries", 0, "id") === "delivery-1" &&
        isDeepStrictEqual(callsOf("listQueue").at(-1), ["agent-ada"]),
      summary(queue),
    );
    const acknowledge = await call("POST", TEAM_API_ROUTES.agent.failuresAcknowledge("agent-ada"), {
      token: bobToken,
      json: { turnId: "turn-1" },
    });
    const acknowledgeEmpty = await call("POST", TEAM_API_ROUTES.agent.failuresAcknowledge("agent-ada"), {
      token: bobToken,
      json: {},
    });
    check(
      "acknowledging a failed turn gives 204, and a missing turnId gives 400",
      acknowledge.status === 204 &&
        isDeepStrictEqual(callsOf("acknowledgeFailedTurn"), [["agent-ada", "turn-1"]]) &&
        acknowledgeEmpty.status === 400,
      [summary(acknowledge), summary(acknowledgeEmpty)],
    );
    const cancel = await call("POST", TEAM_API_ROUTES.agent.queueCancel("agent-ada"), {
      token: bobToken,
      json: { deliveryId: "delivery-1" },
    });
    check(
      "cancel gives 204 and names the delivery",
      cancel.status === 204 && isDeepStrictEqual(callsOf("cancelQueuedMessage"), [["agent-ada", "delivery-1"]]),
      summary(cancel),
    );
    const steer = await call("POST", TEAM_API_ROUTES.agent.queueSteer("agent-ada"), {
      token: bobToken,
      json: { deliveryId: "delivery-1", expectedTurnId: "turn-2" },
    });
    const steerGone = await call("POST", TEAM_API_ROUTES.agent.queueSteer("agent-gone"), {
      token: bobToken,
      json: { deliveryId: "delivery-1", expectedTurnId: "turn-2" },
    });
    const steerDeferred = await call("POST", TEAM_API_ROUTES.agent.queueSteer("agent-oc"), {
      token: bobToken,
      json: { deliveryId: "delivery-1", expectedTurnId: "turn-2" },
    });
    check(
      "steer gives 204 for a listed agent, 404 for an agent that is not listed, and 409 with the reason when the provider defers steering",
      steer.status === 204 &&
        errorIs(steerGone, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(steerDeferred, 409, sourceText("error.backend.steerUnsupported")) &&
        isDeepStrictEqual(callsOf("steerQueuedMessage"), [
          [{ agentId: "agent-ada", deliveryId: "delivery-1", expectedTurnId: "turn-2" }],
          [{ agentId: "agent-oc", deliveryId: "delivery-1", expectedTurnId: "turn-2" }],
        ]),
      [summary(steer), summary(steerGone), summary(steerDeferred)],
    );
    const update = await call("POST", TEAM_API_ROUTES.agent.queueUpdate("agent-ada"), {
      token: bobToken,
      json: { deliveryId: "delivery-1", text: "changed text", keepAttachmentIds: ["kept-1"], attachmentDraftIds: [] },
    });
    check(
      "update gives 204 and sends the text with the caller as sender",
      update.status === 204 &&
        isDeepStrictEqual(callsOf("updateQueuedMessage"), [
          [
            {
              agentId: "agent-ada",
              deliveryId: "delivery-1",
              text: "changed text",
              keepAttachmentIds: ["kept-1"],
              attachmentDraftIds: [],
            },
            bobSender,
          ],
        ]),
      { status: update.status, calls: callsOf("updateQueuedMessage") },
    );
    const updateTooLong = await call("POST", TEAM_API_ROUTES.agent.queueUpdate("agent-ada"), {
      token: bobToken,
      json: { deliveryId: "delivery-1", text: "x".repeat(INPUT_LIMITS.messageText + 1) },
    });
    check(
      "update with a text over the limit gets 400 and reaches no service",
      updateTooLong.status === 400 && callsOf("updateQueuedMessage").length === 1,
      summary(updateTooLong),
    );
    const reorder = await call("POST", TEAM_API_ROUTES.agent.queueReorder("agent-ada"), {
      token: bobToken,
      json: { deliveryIds: ["delivery-2", "delivery-1"] },
    });
    const reorderBad = await call("POST", TEAM_API_ROUTES.agent.queueReorder("agent-ada"), {
      token: bobToken,
      json: { deliveryIds: "delivery-1" },
    });
    const longQueue = Array.from({ length: 33 }, (_, index) => `delivery-${index + 1}`).toReversed();
    const reorderLong = await call("POST", TEAM_API_ROUTES.agent.queueReorder("agent-ada"), {
      token: bobToken,
      json: { deliveryIds: longQueue },
    });
    const reorderTooLong = await call("POST", TEAM_API_ROUTES.agent.queueReorder("agent-ada"), {
      token: bobToken,
      json: { deliveryIds: Array.from({ length: INPUT_LIMITS.queueReorder + 1 }, (_, index) => `delivery-${index}`) },
    });
    check(
      "reorder gives 204 with the new order, and a non-array order gets 400",
      reorder.status === 204 &&
        isDeepStrictEqual(callsOf("reorderQueue"), [
          [{ agentId: "agent-ada", deliveryIds: ["delivery-2", "delivery-1"] }],
          [{ agentId: "agent-ada", deliveryIds: longQueue }],
        ]) &&
        reorderBad.status === 400 &&
        reorderTooLong.status === 400,
      [summary(reorder), summary(reorderLong), summary(reorderBad), summary(reorderTooLong)],
    );
    const interrupt = await call("POST", TEAM_API_ROUTES.agent.interrupt("agent-ada"), {
      token: bobToken,
      json: { turnId: "turn-3" },
    });
    const interruptGone = await call("POST", TEAM_API_ROUTES.agent.interrupt("agent-gone"), {
      token: bobToken,
      json: { turnId: "turn-3" },
    });
    check(
      "interrupt gives 204 for a listed agent and 404 for an agent that is not listed",
      interrupt.status === 204 &&
        errorIs(interruptGone, 404, sourceText("error.team.agentNotFound")) &&
        isDeepStrictEqual(callsOf("interrupt"), [["agent-ada", "turn-3"]]),
      [summary(interrupt), summary(interruptGone)],
    );

    const unsupported = sourceText("error.team.queueEditUnsupported");
    const begin = { action: "begin", deliveryId: "delivery-1", editId: "edit-1" };
    const noCapability = await call("POST", TEAM_API_ROUTES.agent.queueEdit("agent-ada"), {
      token: bobToken,
      json: begin,
      capabilities: [],
    });
    const oldProtocol = await call("POST", TEAM_API_ROUTES.agent.queueEdit("agent-ada"), {
      token: bobToken,
      json: begin,
      protocol: 2,
    });
    check(
      "queue edit without the capability or below protocol 3 gets 400 queueEditUnsupported",
      errorIs(noCapability, 400, unsupported) &&
        errorIs(oldProtocol, 400, unsupported) &&
        callsOf("editQueuedMessage").length === 0,
      [summary(noCapability), summary(oldProtocol)],
    );
    const edit = await call("POST", TEAM_API_ROUTES.agent.queueEdit("agent-ada"), { token: bobToken, json: begin });
    check(
      "queue edit begin gives 200 with the queue and the caller as sender",
      edit.status === 200 &&
        field(edit.body, "botId") === "agent-ada" &&
        isDeepStrictEqual(callsOf("editQueuedMessage").at(-1), ["agent-ada", begin, bobSender]),
      summary(edit),
    );
    const rejected = await call("POST", TEAM_API_ROUTES.agent.queueEdit("agent-ada"), {
      token: bobToken,
      json: { ...begin, editId: "edit-rejected" },
    });
    check(
      "a queue edit that the queue refuses gets 409 with its reason",
      rejected.status === 409 &&
        field(rejected.body, "error") === "Queue edit rejected: another editor holds this message.",
      summary(rejected),
    );
    const editCalls = callsOf("editQueuedMessage").length;
    const malformed = await call("POST", TEAM_API_ROUTES.agent.queueEdit("agent-ada"), {
      token: bobToken,
      json: { action: "replace", deliveryId: "delivery-1", editId: "edit-2" },
    });
    check(
      "a malformed queue edit on protocol 7 gets 400 and reaches no service",
      malformed.status === 400 && callsOf("editQueuedMessage").length === editCalls,
      summary(malformed),
    );
  }

  // ---- Side questions: any member asks, the chat and the queue do not change ----
  {
    const sideCapabilities = [AGENT_HIDDEN_CAPABILITY, TEAM_QUEUE_EDIT_CAPABILITY, SIDE_QUESTION_CAPABILITY];
    const callsBefore = calls.length;
    const unsupported = await call("POST", SIDE_QUESTION_ROUTES.ask, {
      token: bobToken,
      json: { agentId: "agent-ada", question: "What file was that?", earlier: [] },
    });
    check(
      "a side question without side-question-v1 gets 400 sideQuestionUnsupported and reaches no agent",
      errorIs(unsupported, 400, sourceText("error.team.sideQuestionUnsupported")) &&
        callsOf("askSideQuestion").length === 0,
      summary(unsupported),
    );
    const empty = await call("POST", SIDE_QUESTION_ROUTES.ask, {
      token: bobToken,
      capabilities: sideCapabilities,
      json: { agentId: "agent-ada", question: "   ", earlier: [] },
    });
    const malformed = await call("POST", SIDE_QUESTION_ROUTES.ask, {
      token: bobToken,
      capabilities: sideCapabilities,
      json: { agentId: "agent-ada", question: "Why?", earlier: "none" },
    });
    check(
      "an empty or malformed side question gets 400 and reaches no agent",
      empty.status === 400 && malformed.status === 400 && callsOf("askSideQuestion").length === 0,
      [summary(empty), summary(malformed)],
    );
    const hiddenAgent = await call("POST", SIDE_QUESTION_ROUTES.ask, {
      token: bobToken,
      capabilities: sideCapabilities,
      protocol: 6,
      json: { agentId: "agent-pi", question: "Hello?", earlier: [] },
    });
    const missingAgent = await call("POST", SIDE_QUESTION_ROUTES.ask, {
      token: bobToken,
      capabilities: sideCapabilities,
      json: { agentId: "agent-gone", question: "Hello?", earlier: [] },
    });
    check(
      "a side question to an agent hidden from the client or not on the host gets 404",
      errorIs(hiddenAgent, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(missingAgent, 404, sourceText("error.team.agentNotFound")) &&
        callsOf("askSideQuestion").length === 0,
      [summary(hiddenAgent), summary(missingAgent)],
    );
    const earlier = [{ question: "Which flag?", answer: "The --force flag." }];
    // Two at once, as a member asks while another side question still runs.
    const [first, second] = await Promise.all([
      call("POST", SIDE_QUESTION_ROUTES.ask, {
        token: bobToken,
        capabilities: sideCapabilities,
        json: { agentId: "agent-ada", question: "What does it do?", earlier },
      }),
      call("POST", SIDE_QUESTION_ROUTES.ask, {
        token: adaToken,
        capabilities: sideCapabilities,
        json: { agentId: "agent-ada", question: "Which file?", earlier: [] },
      }),
    ]);
    const asked = callsOf("askSideQuestion");
    check(
      "a member and an admin each get the answer, and the host gets the earlier turns",
      first.status === 200 &&
        field(first.body, "answer") === "Answer to What does it do?" &&
        second.status === 200 &&
        field(second.body, "answer") === "Answer to Which file?" &&
        asked.some((args) =>
          isDeepStrictEqual(args, [{ agentId: "agent-ada", question: "What does it do?", earlier }]),
        ),
      [summary(first), summary(second)],
    );
    const busy = await call("POST", SIDE_QUESTION_ROUTES.ask, {
      token: bobToken,
      capabilities: sideCapabilities,
      json: { agentId: "agent-ada", question: "busy?", earlier: [] },
    });
    check(
      "a failed side question gets 409 with the sentence for the member",
      errorIs(busy, 409, sourceText("error.agent.sideQuestionBusy")),
      summary(busy),
    );
    // `sendMessage` and the other chat routes are `unused` stand-ins, so a call to one would also fail
    // the answers above. This shows that a side question recorded nothing but itself.
    check(
      "side questions do not reach the chat, the queue or a turn",
      calls.slice(callsBefore).every((entry) => entry.method === "askSideQuestion"),
      calls.slice(callsBefore).map((entry) => entry.method),
    );
  }

  // ---- Codex live voice for a member (live-voice-v1) ----
  {
    const capabilities = [LIVE_VOICE_CAPABILITY];
    const v9 = { capabilities, protocol: TEAM_PROTOCOL_V9 };
    const starts = () => callsOf("startLiveVoice").length;
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises live-voice-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(LIVE_VOICE_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(LIVE_VOICE_CAPABILITY),
      [summary(compatibility), list(field(older.body, "capabilities")).length],
    );
    const start = { agentId: "agent-ada", sdp: "offer-1", voice: "maple" };
    const unsupported = await call("POST", LIVE_VOICE_ROUTES.start, { token: bobToken, json: start });
    check(
      "a start without live-voice-v1 gets 400 liveVoiceUnsupported and starts no voice",
      errorIs(unsupported, 400, sourceText("error.team.liveVoiceUnsupported")) && starts() === 0,
      summary(unsupported),
    );
    const unknownVoice = await call("POST", LIVE_VOICE_ROUTES.start, {
      token: bobToken,
      ...v9,
      json: { ...start, voice: "alloy" },
    });
    // Protocol 6 does not know Pi, so `agent-pi` is hidden from this client.
    const hiddenAgent = await call("POST", LIVE_VOICE_ROUTES.start, {
      token: bobToken,
      capabilities,
      protocol: 6,
      json: { ...start, agentId: "agent-pi" },
    });
    const missingAgent = await call("POST", LIVE_VOICE_ROUTES.start, {
      token: bobToken,
      ...v9,
      json: { ...start, agentId: "agent-gone" },
    });
    accessLevels = { revision: 12, everyone: { "agent-ada": "view" }, roles: [] };
    const viewer = await call("POST", LIVE_VOICE_ROUTES.start, { token: bobToken, ...v9, json: start });
    accessLevels = { revision: 13, everyone: {}, roles: [] };
    const noEvents = await call("POST", LIVE_VOICE_ROUTES.start, { token: bobToken, ...v9, json: start });
    check(
      "a voice outside the contract, a hidden or missing agent, a member who can only view, or a session with no event connection starts no voice",
      unknownVoice.status === 400 &&
        errorIs(hiddenAgent, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(missingAgent, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(viewer, 403, sourceText("error.team.agentViewOnly")) &&
        errorIs(noEvents, 409, sourceText("error.voice.live.disconnected")) &&
        starts() === 0,
      [summary(unknownVoice), summary(hiddenAgent), summary(missingAgent), summary(viewer), summary(noEvents)],
    );

    // Each socket also declares chat-colors-v1: the host answers that declaration with the colour list,
    // so the list shows that the host has read the capabilities of the socket.
    const openVoiceSocket = async (token: string) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
        TEAM_PROTOCOL_V1_WEBSOCKET,
        `crewbot-token.${token}`,
      ]);
      const events: LiveVoiceEvent[] = [];
      const waiters = new Set<() => void>();
      let declared = false;
      socket.addEventListener("message", (message) => {
        const value = JSON.parse(String(message.data));
        if (isDynamicRecord(value) && value.type === "chat-colors-changed") declared = true;
        const event = liveVoiceEvent(value);
        if (event) events.push(event);
        for (const wake of waiters) wake();
      });
      await new Promise<void>((resolveOpen, reject) => {
        socket.addEventListener("open", () => resolveOpen(), { once: true });
        socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
      });
      const until = (ready: () => boolean) =>
        new Promise<boolean>((resolveReady) => {
          if (ready()) return resolveReady(true);
          const timer = setTimeout(() => {
            waiters.delete(wake);
            resolveReady(false);
          }, 5_000);
          const wake = () => {
            if (!ready()) return;
            clearTimeout(timer);
            waiters.delete(wake);
            resolveReady(true);
          };
          waiters.add(wake);
        });
      socket.send(
        JSON.stringify({
          type: "agent-event-scope",
          includeConversations: false,
          capabilities: [CHAT_COLORS_CAPABILITY, LIVE_VOICE_CAPABILITY],
        }),
      );
      const ready = await until(() => declared);
      return { socket, events, ready, until };
    };
    const bobSocket = await openVoiceSocket(bobToken);
    const adaSocket = await openVoiceSocket(adaToken);
    const started = await call("POST", LIVE_VOICE_ROUTES.start, { token: bobToken, ...v9, json: start });
    check(
      "a member who can chat starts live voice and gets the answer, with the member as owner and sender",
      bobSocket.ready &&
        adaSocket.ready &&
        started.status === 200 &&
        isDeepStrictEqual(started.body, { sessionId: "voice-1", sdp: "answer to offer-1" }) &&
        isDeepStrictEqual(callsOf("startLiveVoice"), [
          [{ agentId: "agent-ada", sdp: "offer-1" }, "maple", bobId, bobId],
        ]),
      [summary(started), callsOf("startLiveVoice")],
    );
    const emitVoice = (event: VoiceLiveEvent, memberId: string | null) => {
      for (const listener of liveVoiceListeners) listener(event, memberId);
    };
    emitVoice({ type: "transcript", sessionId: "voice-1", role: "user", text: "Hello Ada", final: true }, bobId);
    emitVoice({ type: "transcript", sessionId: "voice-local", role: "user", text: "Mine", final: true }, null);
    emitVoice({ type: "ended", sessionId: "voice-1", error: null }, bobId);
    const bobHeard = await bobSocket.until(() => bobSocket.events.some((event) => event.kind === "ended"));
    // Ada's socket gets a later event of her own, so an earlier event of bob would be there by then.
    emitVoice({ type: "ended", sessionId: "voice-ada", error: null }, adaId);
    const adaHeard = await adaSocket.until(() => adaSocket.events.length > 0);
    check(
      "the transcript and the end go only to the member who started the voice, and a session of the host computer goes to no member",
      bobHeard &&
        isDeepStrictEqual(bobSocket.events, [
          {
            type: "live-voice",
            kind: "transcript",
            sessionId: "voice-1",
            role: "user",
            text: "Hello Ada",
            final: true,
          },
          { type: "live-voice", kind: "ended", sessionId: "voice-1", error: null },
        ]) &&
        adaHeard &&
        isDeepStrictEqual(adaSocket.events, [
          { type: "live-voice", kind: "ended", sessionId: "voice-ada", error: null },
        ]),
      [bobSocket.events, adaSocket.events],
    );
    const stopped = await call("POST", LIVE_VOICE_ROUTES.stop, {
      token: bobToken,
      ...v9,
      json: { sessionId: "voice-1" },
    });
    check(
      "a member stops a voice as its owner only",
      stopped.status === 200 &&
        isDeepStrictEqual(stopped.body, {}) &&
        isDeepStrictEqual(callsOf("stopLiveVoice"), [["voice-1", bobId]]),
      [summary(stopped), callsOf("stopLiveVoice")],
    );
    const noSignIn = await call("POST", LIVE_VOICE_ROUTES.start, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", sdp: "offer-without-sign-in" },
    });
    check(
      "a host without a Codex sign-in answers 409 with the sentence for the member, and no voice means OpenAI chooses",
      errorIs(noSignIn, 409, sourceText("error.voice.live.signIn")) &&
        isDeepStrictEqual(callsOf("startLiveVoice").at(-1), [
          { agentId: "agent-ada", sdp: "offer-without-sign-in" },
          null,
          bobId,
          bobId,
        ]),
      [summary(noSignIn), callsOf("startLiveVoice").at(-1)],
    );
    // Each spoken request goes to the agent as the member's message: a member who cannot chat any more loses the voice.
    const revoked = await call("POST", LIVE_VOICE_ROUTES.start, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", sdp: "offer-revoked" },
    });
    accessLevels = { revision: 14, everyone: { "agent-ada": "view" }, roles: [] };
    for (const listener of accessListeners) listener(store.getIdentity()?.serverId ?? "", accessLevels);
    const stopsAfterRevoke = callsOf("stopLiveVoice").slice(1);
    accessLevels = { revision: 15, everyone: {}, roles: [] };
    for (const listener of accessListeners) listener(store.getIdentity()?.serverId ?? "", accessLevels);
    check(
      "a member who loses chat access to the agent loses the voice, and the host stops it only once",
      revoked.status === 200 &&
        field(revoked.body, "sessionId") === "voice-2" &&
        isDeepStrictEqual(stopsAfterRevoke, [["voice-2", bobId]]) &&
        callsOf("stopLiveVoice").length === 2,
      [summary(revoked), callsOf("stopLiveVoice")],
    );
    // A voice that runs when the member's last event connection closes stops with it.
    const second = await call("POST", LIVE_VOICE_ROUTES.start, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", sdp: "offer-2" },
    });
    const closedStop = new Promise<boolean>((resolveStop) => {
      const timer = setTimeout(() => resolveStop(false), 5_000);
      liveVoiceStopped = () => {
        clearTimeout(timer);
        resolveStop(true);
      };
    });
    bobSocket.socket.close();
    const stoppedOnClose = await closedStop;
    liveVoiceStopped = null;
    adaSocket.socket.close();
    check(
      "the host stops a member's voice when the last event connection of its logical session closes",
      second.status === 200 &&
        field(second.body, "sessionId") === "voice-3" &&
        stoppedOnClose &&
        isDeepStrictEqual(callsOf("stopLiveVoice").at(-1), ["voice-3", bobId]),
      [summary(second), callsOf("stopLiveVoice")],
    );
  }

  // ---- Attachments and files ----
  {
    const nameRequired = sourceText("error.team.attachmentNameRequired");
    const prepareCalls = () => callsOf("prepareImportedAttachments").length;
    const bytes = new TextEncoder().encode("hello attachment");
    const badNames = [
      await call("POST", TEAM_API_ROUTES.attachments, { token: bobToken, bytes }),
      await call("POST", `${TEAM_API_ROUTES.attachments}?name=${encodeURIComponent("../escape.txt")}`, {
        token: bobToken,
        bytes,
      }),
      await call("POST", `${TEAM_API_ROUTES.attachments}?name=${"n".repeat(INPUT_LIMITS.attachmentName + 1)}`, {
        token: bobToken,
        bytes,
      }),
    ];
    const longMime = await call(
      "POST",
      `${TEAM_API_ROUTES.attachments}?name=notes.txt&mime=${"m".repeat(INPUT_LIMITS.mimeType + 1)}`,
      { token: bobToken, bytes },
    );
    const noToken = await call("POST", `${TEAM_API_ROUTES.attachments}?name=notes.txt`, { bytes });
    check(
      "an upload with no name, a path in the name, a long name or a long MIME type gets 400, and one with no token 401",
      badNames.every((reply) => errorIs(reply, 400, nameRequired)) &&
        errorIs(longMime, 400, "The attachment MIME type is too long.") &&
        noToken.status === 401 &&
        prepareCalls() === 0,
      [...badNames, longMime, noToken].map(summary),
    );
    const oversized = await rawCall(
      `${TEAM_API_ROUTES.attachments}?name=big.bin`,
      bobToken,
      ATTACHMENT_LIMITS.fileBytes + 1,
      null,
    );
    check(
      "an upload that declares more than 100 MB gets 413 before its body is read",
      oversized.status === 413 &&
        field(oversized.body, "error") === "Attachment exceeds the 100 MB limit." &&
        prepareCalls() === 0,
      oversized,
    );
    const upload = await call("POST", `${TEAM_API_ROUTES.attachments}?name=notes.txt&mime=text%2Fplain`, {
      token: bobToken,
      bytes,
    });
    const preparedData = uploads[0];
    check(
      "an upload gives 201 with the draft, and the service gets the exact bytes",
      upload.status === 201 &&
        field(upload.body, "id") === "draft-1" &&
        field(upload.body, "size") === bytes.length &&
        preparedData?.name === "notes.txt" &&
        preparedData.mimeType === "text/plain" &&
        Buffer.from(bytes).equals(preparedData.bytes),
      summary(upload),
    );
    const download = await call("GET", TEAM_API_ROUTES.attachment("att-1"), { token: bobToken });
    check(
      "an attachment download gives the bytes, the MIME type and an encoded file name",
      download.status === 200 &&
        download.text === attachmentBytes &&
        download.headers.get("content-type") === "text/plain" &&
        download.headers.get("content-disposition") === "attachment; filename*=UTF-8''report%20one.txt",
      { status: download.status, headers: Object.fromEntries(download.headers) },
    );
    const missing = await call("GET", TEAM_API_ROUTES.attachment("att-missing"), { token: bobToken });
    check(
      "a missing attachment gets 404 attachmentNotFound",
      errorIs(missing, 404, sourceText("error.team.attachmentNotFound")),
      summary(missing),
    );
    const discard = await call("DELETE", TEAM_API_ROUTES.attachment("draft-1"), { token: bobToken });
    check(
      "deleting a draft attachment gives 204 and discards it",
      discard.status === 204 && isDeepStrictEqual(callsOf("discardDraftAttachment"), [["draft-1"]]),
      summary(discard),
    );

    const cancelCalls = callsOf("cancelQueuedMessage").length;
    const largeJson = new TextEncoder().encode(JSON.stringify({ deliveryId: "delivery-1", padding: "p".repeat(MIB) }));
    const tooLarge = await rawCall(
      TEAM_API_ROUTES.agent.queueCancel("agent-ada"),
      bobToken,
      largeJson.length,
      largeJson,
    );
    check(
      "a JSON body over 1 MiB gets 413 requestTooLarge and reaches no service",
      tooLarge.status === 413 &&
        field(tooLarge.body, "error") === sourceText("error.team.requestTooLarge") &&
        callsOf("cancelQueuedMessage").length === cancelCalls,
      tooLarge,
    );

    const sharedMissing = await call("GET", TEAM_API_ROUTES.sharedFiles, { token: bobToken });
    const shared = await call("GET", `${TEAM_API_ROUTES.sharedFiles}?path=shared.txt`, { token: bobToken });
    const sharedBig = await call("GET", `${TEAM_API_ROUTES.sharedFiles}?path=big.bin`, { token: bobToken });
    check(
      "shared files: no path gets 400, a file gives its bytes, a file over 100 MB gets 413",
      errorIs(sharedMissing, 400, "A valid shared file path is required.") &&
        shared.status === 200 &&
        shared.text === "shared file bytes\n" &&
        shared.headers.get("content-disposition") === "attachment; filename*=UTF-8''shared.txt" &&
        errorIs(sharedBig, 413, sourceText("error.team.sharedFileTooLarge")),
      [summary(sharedMissing), summary(shared), summary(sharedBig)],
    );
    const workspaceMissing = await call("GET", `${TEAM_API_ROUTES.workspaceFiles}?path=notes.md`, { token: bobToken });
    const workspace = await call("GET", `${TEAM_API_ROUTES.workspaceFiles}?botId=agent-ada&path=notes.md`, {
      token: bobToken,
    });
    const workspaceBig = await call("GET", `${TEAM_API_ROUTES.workspaceFiles}?botId=agent-ada&path=big.bin`, {
      token: bobToken,
    });
    check(
      "workspace files: no agent gets 400, a file gives its bytes, a file over 100 MB gets 413",
      errorIs(workspaceMissing, 400, "A valid agent id is required.") &&
        workspace.status === 200 &&
        workspace.text === "# workspace notes\n" &&
        errorIs(workspaceBig, 413, sourceText("error.team.workspaceFileTooLarge")),
      [summary(workspaceMissing), summary(workspace), summary(workspaceBig)],
    );
    const outsidePath = `${TEAM_API_ROUTES.workspaceFiles}?botId=agent-ada&path=${encodeURIComponent("~/Desktop/notes.md")}`;
    const localReads = callsOf("resolveLocalWorkspaceFile").length;
    const memberOutside = await call("GET", outsidePath, { token: bobToken });
    const memberLocalReads = callsOf("resolveLocalWorkspaceFile").length - localReads;
    const ownerOutside = await call("GET", outsidePath, { token: adaToken });
    check(
      "workspace files: a member reads with the workspace limit, and the owner reads as the local user does",
      memberOutside.status === 200 &&
        memberLocalReads === 0 &&
        isDeepStrictEqual(callsOf("resolveWorkspaceFile").at(-1), ["agent-ada", "~/Desktop/notes.md"]) &&
        ownerOutside.status === 200 &&
        ownerOutside.text === "# workspace notes\n" &&
        callsOf("resolveLocalWorkspaceFile").length === localReads + 1 &&
        isDeepStrictEqual(callsOf("resolveLocalWorkspaceFile").at(-1), ["agent-ada", "~/Desktop/notes.md"]),
      [summary(memberOutside), summary(ownerOutside), callsOf("resolveLocalWorkspaceFile")],
    );
  }

  // ---- Open waits of an agent (agent-waits-v1) ----
  {
    const capabilities = [AGENT_WAITS_CAPABILITY];
    const v9 = { capabilities, protocol: TEAM_PROTOCOL_V9 };
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    const advertised = list(field(compatibility.body, "capabilities"));
    const olderAdvertised = list(field(older.body, "capabilities"));
    check(
      "the host advertises agent-waits-v1, background-processes-v1 and routines-once-v1 to a protocol 9 peer only",
      [AGENT_WAITS_CAPABILITY, BACKGROUND_PROCESSES_CAPABILITY, ROUTINES_ONCE_CAPABILITY].every(
        (capability) => advertised.includes(capability) && !olderAdvertised.includes(capability),
      ),
      [summary(compatibility), olderAdvertised.length],
    );
    const unsupported = await call("POST", AGENT_WAITS_ROUTES.list, {
      token: bobToken,
      json: { agentId: "agent-ada" },
    });
    const hiddenAgent = await call("POST", AGENT_WAITS_ROUTES.list, {
      token: bobToken,
      capabilities,
      protocol: 6,
      json: { agentId: "agent-pi" },
    });
    const missingAgent = await call("POST", AGENT_WAITS_ROUTES.list, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-gone" },
    });
    accessLevels = { revision: 20, everyone: { "agent-ada": "view" }, roles: [] };
    const viewer = await call("POST", AGENT_WAITS_ROUTES.cancel, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", waitId: "wait-open" },
    });
    accessLevels = { revision: 21, everyone: {}, roles: [] };
    check(
      "the waits without the capability, of a hidden or missing agent, or a cancel by a member who can only view are refused",
      errorIs(unsupported, 400, sourceText("error.team.agentWaitsUnsupported")) &&
        errorIs(hiddenAgent, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(missingAgent, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(viewer, 403, sourceText("error.team.agentViewOnly")) &&
        callsOf("listWaits").length === 0 &&
        callsOf("cancelWait").length === 0,
      [summary(unsupported), summary(hiddenAgent), summary(missingAgent), summary(viewer)],
    );
    const listed = await call("POST", AGENT_WAITS_ROUTES.list, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada" },
    });
    const waits = list(field(listed.body, "waits"));
    check(
      "a member lists the open waits of an agent, and the host cuts each request text to the contract limit",
      listed.status === 200 &&
        field(listed.body, "agentId") === "agent-ada" &&
        waits.length === 1 &&
        field(waits[0], "id") === "wait-open" &&
        String(field(waits[0], "requestText")).length === AGENT_WAITS_REQUEST_TEXT_LIMIT,
      summary(listed),
    );
    const cancelled = await call("POST", AGENT_WAITS_ROUTES.cancel, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", waitId: "wait-open" },
    });
    const closed = await call("POST", AGENT_WAITS_ROUTES.cancel, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", waitId: "wait-closed" },
    });
    check(
      "a member cancels an open wait, and a wait that is already closed is refused with the host's message",
      cancelled.status === 200 &&
        isDeepStrictEqual(cancelled.body, {}) &&
        errorIs(closed, 409, sourceText("error.backend.agentWaitGone")) &&
        isDeepStrictEqual(callsOf("cancelWait"), [
          ["agent-ada", "wait-open"],
          ["agent-ada", "wait-closed"],
        ]),
      [summary(cancelled), summary(closed)],
    );
  }

  // ---- Pinned messages of a chat (message-pins-v1) ----
  {
    const capabilities = [MESSAGE_PINS_CAPABILITY];
    const v9 = { capabilities, protocol: TEAM_PROTOCOL_V9 };
    const pinCalls = () => callsOf("listPinnedMessages").length + callsOf("setMessagePinned").length;
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises message-pins-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(MESSAGE_PINS_CAPABILITY) &&
        older.status === 200 &&
        !list(field(older.body, "capabilities")).includes(MESSAGE_PINS_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    const unsupported = await call("POST", MESSAGE_PINS_ROUTES.list, {
      token: bobToken,
      json: { agentId: "agent-ada" },
    });
    const hiddenAgent = await call("POST", MESSAGE_PINS_ROUTES.list, {
      token: bobToken,
      capabilities,
      protocol: 6,
      json: { agentId: "agent-pi" },
    });
    const missingAgent = await call("POST", MESSAGE_PINS_ROUTES.set, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-gone", taskId: null, messageId: "message-1", pinned: true },
    });
    accessLevels = { revision: 22, everyone: { "agent-ada": "view" }, roles: [] };
    const viewer = await call("POST", MESSAGE_PINS_ROUTES.set, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", taskId: null, messageId: "message-1", pinned: true },
    });
    accessLevels = { revision: 23, everyone: {}, roles: [] };
    check(
      "the pins without the capability, of a hidden or missing agent, or a pin by a member who can only view are refused",
      errorIs(unsupported, 400, sourceText("error.team.messagePinsUnsupported")) &&
        errorIs(hiddenAgent, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(missingAgent, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(viewer, 403, sourceText("error.team.agentViewOnly")) &&
        pinCalls() === 0,
      [summary(unsupported), summary(hiddenAgent), summary(missingAgent), summary(viewer)],
    );
    const listed = await call("POST", MESSAGE_PINS_ROUTES.list, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada" },
    });
    const threadBody = await call("POST", MESSAGE_PINS_ROUTES.list, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", taskId: "task-1" },
    });
    const listedPin = list(field(listed.body, "pins"))[0];
    check(
      "a member lists the pins of all chats of an agent, each with its thread and its pinner, and the host ignores a thread in the list body",
      listed.status === 200 &&
        field(listedPin, "messageId") === "message-pinned" &&
        field(listedPin, "taskId") === "task-1" &&
        field(listedPin, "threadTitle") === "Release checklist" &&
        isDeepStrictEqual(field(listedPin, "pinnedBy"), { kind: "agent", agentId: "agent-ada" }) &&
        threadBody.status === 200 &&
        isDeepStrictEqual(threadBody.body, listed.body) &&
        isDeepStrictEqual(callsOf("listPinnedMessages"), [["agent-ada"], ["agent-ada"]]),
      [summary(listed), summary(threadBody)],
    );
    const pinned = await call("POST", MESSAGE_PINS_ROUTES.set, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", taskId: null, messageId: "message-2", pinned: true },
    });
    const unpinned = await call("POST", MESSAGE_PINS_ROUTES.set, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", taskId: "task-1", messageId: "message-2", pinned: false },
    });
    check(
      "a member pins and unpins a message as the pinner, and the host answers the pins after the change",
      pinned.status === 200 &&
        field(list(field(pinned.body, "pins"))[0], "messageId") === "message-2" &&
        unpinned.status === 200 &&
        list(field(unpinned.body, "pins")).length === 0 &&
        isDeepStrictEqual(
          callsOf("setMessagePinned").map(([input]) => input),
          [
            { agentId: "agent-ada", messageId: "message-2", pinned: true },
            { agentId: "agent-ada", taskId: "task-1", messageId: "message-2", pinned: false },
          ],
        ) &&
        callsOf("setMessagePinned").every(
          ([, pinner]) =>
            isDynamicRecord(pinner) &&
            pinner.kind === "person" &&
            isDynamicRecord(pinner.sender) &&
            pinner.sender.id === bobId,
        ),
      [summary(pinned), summary(unpinned)],
    );
    const gone = await call("POST", MESSAGE_PINS_ROUTES.set, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", taskId: null, messageId: "message-gone", pinned: true },
    });
    const overLimit = await call("POST", MESSAGE_PINS_ROUTES.set, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", taskId: null, messageId: "message-over-limit", pinned: true },
    });
    const noFlag = await call("POST", MESSAGE_PINS_ROUTES.set, {
      token: bobToken,
      ...v9,
      json: { agentId: "agent-ada", taskId: null, messageId: "message-2" },
    });
    check(
      "a message that is not in the chat is refused with 404, a pin over the limit with 409, and a body with no pinned flag with 400",
      errorIs(gone, 404, sourceText("error.backend.messagePinNotFound")) &&
        errorIs(overLimit, 409, sourceText("error.backend.messagePinLimit")) &&
        noFlag.status === 400 &&
        callsOf("setMessagePinned").length === 4,
      [summary(gone), summary(overLimit), summary(noFlag)],
    );

    // A pin change reaches a client with the capability, and no client without it.
    const openEventSocket = async (scope: readonly string[] | null) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
        TEAM_PROTOCOL_V1_WEBSOCKET,
        `crewbot-token.${bobToken}`,
      ]);
      const events: DynamicRecord[] = [];
      const waiters = new Set<() => void>();
      socket.addEventListener("message", (message) => {
        const value = JSON.parse(String(message.data));
        if (isDynamicRecord(value)) {
          events.push(value);
          for (const wake of waiters) wake();
        }
      });
      await new Promise<void>((resolveOpen, reject) => {
        socket.addEventListener("open", () => resolveOpen(), { once: true });
        socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
      });
      if (scope)
        socket.send(JSON.stringify({ type: "agent-event-scope", includeConversations: false, capabilities: scope }));
      /** Whether an event that matches arrives before the deadline. */
      const arrived = (matches: (event: DynamicRecord) => boolean, deadlineMs: number) =>
        new Promise<boolean>((resolveArrived) => {
          if (events.some(matches)) return resolveArrived(true);
          const timer = setTimeout(() => {
            waiters.delete(wake);
            resolveArrived(false);
          }, deadlineMs);
          const wake = () => {
            if (!events.some(matches)) return;
            clearTimeout(timer);
            waiters.delete(wake);
            resolveArrived(true);
          };
          waiters.add(wake);
        });
      return { socket, events, arrived };
    };
    const isPinsChanged = (event: DynamicRecord) => event.type === "message-pins-changed";
    const emitPins = () => {
      for (const listener of agentEventListeners) listener({ type: "message-pins-changed", agentId: "agent-ada" });
    };
    const withCapability = await openEventSocket(capabilities);
    const withoutCapability = await openEventSocket(null);
    // The host reads the capabilities of a socket from its first message, and no answer says that it did.
    let pinsArrived = false;
    for (let attempt = 0; attempt < 20 && !pinsArrived; attempt += 1) {
      emitPins();
      pinsArrived = await withCapability.arrived(isPinsChanged, 250);
    }
    // An invalidation after a last pin change: the socket without the capability would have the pin change first.
    emitPins();
    for (const listener of agentEventListeners)
      listener({ type: "conversation-invalidated", agentId: "agent-ada", revision: 91_000 });
    const barrier = await withoutCapability.arrived(
      (event) => event.type === "conversation-invalidated" && event.revision === 91_000,
      5_000,
    );
    withCapability.socket.close();
    withoutCapability.socket.close();
    check(
      "a pin change reaches a client with message-pins-v1 with the agent id, and no client without it",
      pinsArrived &&
        withCapability.events.filter(isPinsChanged).every((event) => event.agentId === "agent-ada") &&
        barrier &&
        !withoutCapability.events.some(isPinsChanged),
      {
        with: withCapability.events.filter(isPinsChanged).length,
        without: withoutCapability.events.map((event) => event.type),
      },
    );
  }

  // ---- Usage limits and the move at a usage limit (agent-usage-limit-v1) ----
  {
    const capabilities = [AGENT_USAGE_LIMIT_CAPABILITY];
    const v9 = { capabilities, protocol: TEAM_PROTOCOL_V9 };
    const move = { agentId: "agent-ada", provider: "claude", model: "claude-opus-4-1", reasoningEffort: "high" };
    const movesBefore = callsOf("updateAgentModel").length;
    const unsupported = await call("POST", AGENT_USAGE_LIMIT_ROUTES.list, { token: bobToken, json: {} });
    const extraField = await call("POST", AGENT_USAGE_LIMIT_ROUTES.switch, {
      token: bobToken,
      ...v9,
      json: { ...move, backupModels: null },
    });
    const hiddenAgent = await call("POST", AGENT_USAGE_LIMIT_ROUTES.switch, {
      token: bobToken,
      capabilities,
      protocol: 6,
      json: { ...move, agentId: "agent-pi" },
    });
    accessLevels = { revision: 26, everyone: { "agent-ada": "chat" }, roles: [] };
    const chatOnly = await call("POST", AGENT_USAGE_LIMIT_ROUTES.switch, { token: bobToken, ...v9, json: move });
    accessLevels = { revision: 27, everyone: {}, roles: [] };
    const namedAccount = await call("POST", AGENT_USAGE_LIMIT_ROUTES.switch, {
      token: bobToken,
      ...v9,
      json: { ...move, providerAccountId: "a0123456789abcdef" },
    });
    check(
      "the usage limit routes without the capability, with an unknown field, of a hidden agent, for a member with only chat, or to a named account by a member are refused",
      errorIs(unsupported, 400, sourceText("error.team.usageLimitUnsupported")) &&
        extraField.status === 400 &&
        errorIs(hiddenAgent, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(chatOnly, 403, sourceText("error.team.agentManageDenied")) &&
        errorIs(namedAccount, 403, sourceText("error.team.adminRequired")) &&
        callsOf("updateAgentModel").length === movesBefore,
      [summary(unsupported), summary(extraField), summary(hiddenAgent), summary(chatOnly), summary(namedAccount)],
    );
    const listed = await call("POST", AGENT_USAGE_LIMIT_ROUTES.list, {
      token: bobToken,
      capabilities,
      protocol: 6,
      json: {},
    });
    check(
      "a member reads the usage limits without an agent or a model of a provider that the peer's protocol does not know",
      listed.status === 200 &&
        isDeepStrictEqual(field(listed.body, "usageLimits"), [{ agentId: "agent-ada", resetsAt: 1_900_000_000 }]) &&
        isDeepStrictEqual(field(listed.body, "usageLimitedModels"), [
          { provider: "claude", model: "claude-sonnet-4-5" },
        ]) &&
        isDeepStrictEqual(field(listed.body, "failedModels"), [
          { provider: "codex", model: "gpt-5", providerAccountId: "a0123456789abcdef" },
        ]),
      [summary(listed)],
    );
    const moved = await call("POST", AGENT_USAGE_LIMIT_ROUTES.switch, { token: bobToken, ...v9, json: move });
    const adminMoved = await call("POST", AGENT_USAGE_LIMIT_ROUTES.switch, {
      token: adaToken,
      ...v9,
      json: { ...move, providerAccountId: "a0123456789abcdef" },
    });
    check(
      "a member with manage access moves the agent at a usage limit on its provider's own sign-in, and an admin moves it to a named account",
      moved.status === 200 &&
        adminMoved.status === 200 &&
        isDeepStrictEqual(callsOf("updateAgentModel").slice(movesBefore), [
          [{ ...move, providerAccountId: null, leaveUsageLimit: true }],
          [{ ...move, providerAccountId: "a0123456789abcdef", leaveUsageLimit: true }],
        ]),
      [summary(moved), summary(adminMoved)],
    );
  }

  // ---- The scan of the host's model servers and ACP agents (provider-detection-v1) ----
  {
    const capabilities = [PROVIDER_DETECTION_CAPABILITY];
    const v9 = { capabilities, protocol: TEAM_PROTOCOL_V9 };
    const settings = { enabled: true, addresses: ["http://10.0.0.5:8080/v1"], folders: [], hiddenIds: [] };
    const unsupported = await call("POST", PROVIDER_DETECTION_ROUTES.scanModelServers, { token: adaToken, json: {} });
    const member = await call("POST", PROVIDER_DETECTION_ROUTES.scanAgents, { token: bobToken, ...v9, json: {} });
    const memberSet = await call("POST", PROVIDER_DETECTION_ROUTES.updateSettings, {
      token: bobToken,
      ...v9,
      json: settings,
    });
    const badEntry = await call("POST", PROVIDER_DETECTION_ROUTES.updateSettings, {
      token: adaToken,
      ...v9,
      json: { ...settings, addresses: ["not an address"] },
    });
    check(
      "the detection routes without the capability, for a member who is not an owner or admin, or with an entry that is not valid are refused",
      errorIs(unsupported, 400, sourceText("error.team.providerDetectionUnsupported")) &&
        errorIs(member, 403, sourceText("error.team.adminRequired")) &&
        errorIs(memberSet, 403, sourceText("error.team.adminRequired")) &&
        badEntry.status === 400 &&
        callsOf("scanModelServers").length === 0 &&
        callsOf("scanAgents").length === 0 &&
        callsOf("setDetectionSettings").length === 0,
      [summary(unsupported), summary(member), summary(memberSet), summary(badEntry)],
    );
    const read = await call("POST", PROVIDER_DETECTION_ROUTES.settings, { token: adaToken, ...v9, json: {} });
    const updated = await call("POST", PROVIDER_DETECTION_ROUTES.updateSettings, {
      token: adaToken,
      ...v9,
      json: settings,
    });
    const servers = await call("POST", PROVIDER_DETECTION_ROUTES.scanModelServers, {
      token: adaToken,
      ...v9,
      json: {},
    });
    const found = await call("POST", PROVIDER_DETECTION_ROUTES.scanAgents, { token: adaToken, ...v9, json: {} });
    const discover = {
      baseUrl: "http://127.0.0.1:11434/v1",
      apiKey: "sk-detection-secret",
      headers: [{ name: "X-Team", value: "header-secret" }],
    };
    const models = await call("POST", PROVIDER_DETECTION_ROUTES.discoverModels, {
      token: adaToken,
      ...v9,
      json: discover,
    });
    const answers = JSON.stringify([read.body, updated.body, servers.body, found.body, models.body]);
    check(
      "an admin reads and sets where the host looks, scans its model servers and agents, and lists the models of one address; no answer carries a key or a header value",
      read.status === 200 &&
        isDeepStrictEqual(read.body, { enabled: true, addresses: [], folders: [], hiddenIds: [] }) &&
        updated.status === 200 &&
        isDeepStrictEqual(updated.body, settings) &&
        isDeepStrictEqual(callsOf("setDetectionSettings"), [[settings]]) &&
        servers.status === 200 &&
        isDeepStrictEqual(servers.body, { servers: [DETECTED_SERVER] }) &&
        found.status === 200 &&
        isDeepStrictEqual(found.body, { agents: [DETECTED_AGENT] }) &&
        models.status === 200 &&
        isDeepStrictEqual(models.body, { models: [{ id: "llama3" }] }) &&
        isDeepStrictEqual(callsOf("discoverModels"), [[discover]]) &&
        !answers.includes("sk-detection-secret") &&
        !answers.includes("header-secret"),
      [summary(read), summary(updated), summary(servers), summary(found), summary(models)],
    );
  }

  // ---- Programs that agents left running (background-processes-v1) ----
  {
    const capabilities = [BACKGROUND_PROCESSES_CAPABILITY];
    const v9 = { capabilities, protocol: TEAM_PROTOCOL_V9 };
    const unsupported = await call("POST", BACKGROUND_PROCESSES_ROUTES.list, { token: adaToken, json: {} });
    const member = await call("POST", BACKGROUND_PROCESSES_ROUTES.list, { token: bobToken, ...v9, json: {} });
    const memberStop = await call("POST", BACKGROUND_PROCESSES_ROUTES.stop, {
      token: bobToken,
      ...v9,
      json: { id: "4242-1700000000" },
    });
    check(
      "the program routes without the capability, and for a member who is not an owner or admin, are refused",
      errorIs(unsupported, 400, sourceText("error.team.backgroundProcessesUnsupported")) &&
        member.status === 403 &&
        memberStop.status === 403 &&
        callsOf("listBackgroundProcesses").length === 0 &&
        callsOf("stopBackgroundProcess").length === 0,
      [summary(unsupported), summary(member), summary(memberStop)],
    );
    const listed = await call("POST", BACKGROUND_PROCESSES_ROUTES.list, { token: adaToken, ...v9, json: {} });
    const programs = list(field(listed.body, "processes"));
    const command = String(field(programs[0], "command"));
    check(
      "an admin lists the programs with the redacted command cut to the contract limit, and no environment",
      listed.status === 200 &&
        programs.length === 1 &&
        command.length === BACKGROUND_PROCESS_COMMAND_LIMIT &&
        command.includes("[redacted]") &&
        isDeepStrictEqual(Object.keys(programs[0] ?? {}).sort(), [
          "agentId",
          "command",
          "id",
          "pid",
          "ports",
          "startedAt",
        ]) &&
        !listed.text.includes(FAKE_SECRET),
      summary(listed),
    );
    const stopped = await call("POST", BACKGROUND_PROCESSES_ROUTES.stop, {
      token: adaToken,
      ...v9,
      json: { id: "4242-1700000000" },
    });
    check(
      "an admin stops one program by its id",
      stopped.status === 200 &&
        isDeepStrictEqual(stopped.body, {}) &&
        isDeepStrictEqual(callsOf("stopBackgroundProcess"), [["4242-1700000000"]]),
      summary(stopped),
    );
  }

  // ---- One-time routines on a joined server (routines-once-v1) ----
  {
    const capabilities = [ROUTINES_ONCE_CAPABILITY, CHANNEL_CHATS_CAPABILITY];
    const v9 = { capabilities, protocol: TEAM_PROTOCOL_V9 };
    const agentOwner = { kind: "agent", id: "agent-ada" };
    const channelOwner = { kind: "channel", id: "channel-once" };
    const launch = { kind: "once", date: "2026-12-05", time: "10:00" };
    const newRoutine = (name: string) => ({
      name,
      instruction: "Check the release.",
      active: true,
      timezone: "Europe/Warsaw",
      schedule: launch,
    });
    const ids = (value: Json | undefined) => list(value).map((routine) => field(routine, "id"));
    const onceIds = (reply: Reply) => ids(field(reply.body, "routines"));
    const saved = (method: string) => parseJson(JSON.stringify(callsOf(method)));

    const unsupported = await call("POST", ROUTINES_ONCE_ROUTES.list, {
      token: adaToken,
      protocol: TEAM_PROTOCOL_V9,
      json: { owner: agentOwner },
    });
    const unsupportedCreate = await call("POST", ROUTINES_ONCE_ROUTES.create, {
      token: adaToken,
      protocol: TEAM_PROTOCOL_V9,
      json: { owner: agentOwner, ...newRoutine("No capability") },
    });
    check(
      "the once routes without the capability get 400 routinesOnceUnsupported, and the host saves nothing",
      errorIs(unsupported, 400, sourceText("error.team.routinesOnceUnsupported")) &&
        errorIs(unsupportedCreate, 400, sourceText("error.team.routinesOnceUnsupported")) &&
        callsOf("createRoutine").length === 0,
      [summary(unsupported), summary(unsupportedCreate)],
    );

    const ownerList = await call("POST", ROUTINES_ONCE_ROUTES.list, {
      token: owner.sessionToken,
      ...v9,
      json: { owner: agentOwner },
    });
    const releasedList = await call("GET", TEAM_API_ROUTES.agent.routines("agent-ada"), { token: owner.sessionToken });
    check(
      "the owner lists only the `once` routine of the agent, with its place, and the released list still leaves it out",
      ownerList.status === 200 &&
        isDeepStrictEqual(onceIds(ownerList), ["routine-once"]) &&
        field(ownerList.body, "routines", 0, "runIn") === "chat" &&
        field(ownerList.body, "routines", 0, "trigger", "schedule", "kind") === "once" &&
        releasedList.status === 200 &&
        isDeepStrictEqual(ids(releasedList.body), ["routine-ada"]),
      [summary(ownerList), summary(releasedList)],
    );

    const created = await call("POST", ROUTINES_ONCE_ROUTES.create, {
      token: adaToken,
      ...v9,
      json: { owner: agentOwner, ...newRoutine("Release check"), runIn: "chat" },
    });
    const releasedCreate = await call("POST", ROUTINES_ONCE_ROUTES.create, {
      token: adaToken,
      ...v9,
      json: { owner: agentOwner, ...newRoutine("Daily check"), schedule: { kind: "daily", time: "08:00" } },
    });
    const createdId = String(field(created.body, "routine", "id"));
    check(
      "an admin creates a `once` routine of the agent in chat, and the create route refuses a released schedule",
      created.status === 201 &&
        isDeepStrictEqual(field(created.body, "routine", "trigger", "schedule"), launch) &&
        field(created.body, "routine", "runIn") === "chat" &&
        releasedCreate.status === 400 &&
        isDeepStrictEqual(saved("createRoutine"), [
          [{ agentId: "agent-ada", ...newRoutine("Release check"), runIn: "chat" }],
        ]),
      [summary(created), summary(releasedCreate), saved("createRoutine")],
    );

    const toDaily = await call("POST", ROUTINES_ONCE_ROUTES.update, {
      token: owner.sessionToken,
      ...v9,
      json: { owner: agentOwner, id: createdId, name: "Release report", schedule: { kind: "daily", time: "07:30" } },
    });
    const onceAfterDaily = await call("POST", ROUTINES_ONCE_ROUTES.list, {
      token: adaToken,
      ...v9,
      json: { owner: agentOwner },
    });
    const releasedAfterDaily = await call("GET", TEAM_API_ROUTES.agent.routines("agent-ada"), { token: adaToken });
    const backToOnce = await call("POST", ROUTINES_ONCE_ROUTES.update, {
      token: adaToken,
      ...v9,
      json: { owner: agentOwner, id: createdId, schedule: { kind: "once", date: "2026-12-06", time: "11:00" } },
    });
    const onceAfterOnce = await call("POST", ROUTINES_ONCE_ROUTES.list, {
      token: adaToken,
      ...v9,
      json: { owner: agentOwner },
    });
    const missing = await call("POST", ROUTINES_ONCE_ROUTES.update, {
      token: adaToken,
      ...v9,
      json: { owner: agentOwner, id: "routine-none", name: "Gone" },
    });
    check(
      "the owner moves the new routine to a daily schedule and an admin moves it back to `once`; both lists follow, and an unknown routine gets 400 routineGone",
      toDaily.status === 200 &&
        field(toDaily.body, "routine", "name") === "Release report" &&
        field(toDaily.body, "routine", "trigger", "schedule", "kind") === "daily" &&
        isDeepStrictEqual(onceIds(onceAfterDaily), ["routine-once"]) &&
        isDeepStrictEqual(ids(releasedAfterDaily.body), ["routine-ada", createdId]) &&
        backToOnce.status === 200 &&
        field(backToOnce.body, "routine", "name") === "Release report" &&
        isDeepStrictEqual(field(backToOnce.body, "routine", "trigger", "schedule"), {
          kind: "once",
          date: "2026-12-06",
          time: "11:00",
        }) &&
        isDeepStrictEqual(onceIds(onceAfterOnce), ["routine-once", createdId]) &&
        errorIs(missing, 400, sourceText("error.backend.routineGone")),
      [summary(toDaily), summary(releasedAfterDaily), summary(backToOnce), summary(onceAfterOnce), summary(missing)],
    );

    // The channel host of the channel picture check runs the real channel service.
    const channels = channelService;
    const channelPort = channelHost?.port;
    assert.ok(channels && channelPort, "The channel host of the channel picture check does not run.");
    channels.store.update(
      channels.store.create("channel-once", {
        name: "once",
        title: "",
        instructions: "",
        members: [{ agentId: "agent-ada" }],
        leadAgentId: null,
      }),
    );
    const onChannels = { ...v9, base: `http://127.0.0.1:${channelPort}` };

    const updatesBefore = callsOf("updateRoutine").length;
    accessLevels = { revision: 30, everyone: { "agent-ada": "view" }, roles: [] };
    const viewerList = await call("POST", ROUTINES_ONCE_ROUTES.list, {
      token: bobToken,
      ...v9,
      json: { owner: agentOwner },
    });
    const viewerCreate = await call("POST", ROUTINES_ONCE_ROUTES.create, {
      token: bobToken,
      ...v9,
      json: { owner: agentOwner, ...newRoutine("Viewer check") },
    });
    const viewerUpdate = await call("POST", ROUTINES_ONCE_ROUTES.update, {
      token: bobToken,
      ...v9,
      json: { owner: agentOwner, id: "routine-once", name: "Viewer check" },
    });
    accessLevels = { revision: 31, everyone: { "agent-ada": "none" }, roles: [] };
    const blockedAgent = await call("POST", ROUTINES_ONCE_ROUTES.list, {
      token: bobToken,
      ...v9,
      json: { owner: agentOwner },
    });
    const blockedChannel = await call("POST", ROUTINES_ONCE_ROUTES.list, {
      token: bobToken,
      ...onChannels,
      json: { owner: channelOwner },
    });
    accessLevels = { revision: 32, everyone: {}, roles: [] };
    check(
      "a member who can only view the agent reads its `once` routines and gets 403 agentManageDenied on a save; a member without access gets 404 for the agent and for a channel of only that agent",
      viewerList.status === 200 &&
        isDeepStrictEqual(onceIds(viewerList), ["routine-once", createdId]) &&
        errorIs(viewerCreate, 403, sourceText("error.team.agentManageDenied")) &&
        errorIs(viewerUpdate, 403, sourceText("error.team.agentManageDenied")) &&
        errorIs(blockedAgent, 404, sourceText("error.team.agentNotFound")) &&
        errorIs(blockedChannel, 404, sourceText("error.backend.channelNotFound")) &&
        callsOf("createRoutine").length === 1 &&
        callsOf("updateRoutine").length === updatesBefore,
      [
        summary(viewerList),
        summary(viewerCreate),
        summary(viewerUpdate),
        summary(blockedAgent),
        summary(blockedChannel),
      ],
    );

    const noChannels = await call("POST", ROUTINES_ONCE_ROUTES.list, {
      token: adaToken,
      ...v9,
      json: { owner: channelOwner },
    });
    const noChannelChats = await call("POST", ROUTINES_ONCE_ROUTES.list, {
      token: adaToken,
      ...onChannels,
      capabilities: [ROUTINES_ONCE_CAPABILITY],
      json: { owner: channelOwner },
    });
    check(
      "a channel on a host without channels, or from a client without channel-chats-v1, gets 400 channelsUnsupported",
      errorIs(noChannels, 400, sourceText("error.team.channelsUnsupported")) &&
        errorIs(noChannelChats, 400, sourceText("error.team.channelsUnsupported")),
      [summary(noChannels), summary(noChannelChats)],
    );

    const channelList = await call("POST", ROUTINES_ONCE_ROUTES.list, {
      token: owner.sessionToken,
      ...onChannels,
      json: { owner: channelOwner },
    });
    const channelReleased = await call("POST", CHANNEL_ROUTES.routines, {
      token: owner.sessionToken,
      ...onChannels,
      json: { channelId: "channel-once" },
    });
    check(
      "the owner lists only the `once` routine of the channel, and the released channel list still leaves it out",
      channelList.status === 200 &&
        isDeepStrictEqual(onceIds(channelList), ["channel-routine-once"]) &&
        field(channelList.body, "routines", 0, "runIn") === undefined &&
        channelReleased.status === 200 &&
        isDeepStrictEqual(ids(channelReleased.body), ["channel-routine-daily"]),
      [summary(channelList), summary(channelReleased)],
    );

    const channelCreated = await call("POST", ROUTINES_ONCE_ROUTES.create, {
      token: adaToken,
      ...onChannels,
      json: { owner: channelOwner, ...newRoutine("Release post") },
    });
    const memberCreated = await call("POST", ROUTINES_ONCE_ROUTES.create, {
      token: bobToken,
      ...onChannels,
      json: { owner: channelOwner, ...newRoutine("Member post") },
    });
    const channelCreatedId = String(field(channelCreated.body, "routine", "id"));
    const memberCreatedId = String(field(memberCreated.body, "routine", "id"));
    const channelUpdated = await call("POST", ROUTINES_ONCE_ROUTES.update, {
      token: owner.sessionToken,
      ...onChannels,
      json: {
        owner: channelOwner,
        id: channelCreatedId,
        name: "Release notes",
        schedule: { kind: "daily", time: "12:00" },
      },
    });
    const channelMissing = await call("POST", ROUTINES_ONCE_ROUTES.update, {
      token: adaToken,
      ...onChannels,
      json: { owner: channelOwner, id: "channel-routine-none", name: "Gone" },
    });
    const channelOnceAfter = await call("POST", ROUTINES_ONCE_ROUTES.list, {
      token: adaToken,
      ...onChannels,
      json: { owner: channelOwner },
    });
    const channelReleasedAfter = await call("POST", CHANNEL_ROUTES.routines, {
      token: adaToken,
      ...onChannels,
      json: { channelId: "channel-once" },
    });
    check(
      "an admin, and a member who sees the channel, create `once` routines of the channel; the owner moves one to a daily schedule; both lists follow, and an unknown routine gets 400 routineGone",
      channelCreated.status === 201 &&
        isDeepStrictEqual(field(channelCreated.body, "routine", "trigger", "schedule"), launch) &&
        memberCreated.status === 201 &&
        channelUpdated.status === 200 &&
        field(channelUpdated.body, "routine", "name") === "Release notes" &&
        field(channelUpdated.body, "routine", "trigger", "schedule", "kind") === "daily" &&
        errorIs(channelMissing, 400, sourceText("error.backend.routineGone")) &&
        isDeepStrictEqual(onceIds(channelOnceAfter), ["channel-routine-once", memberCreatedId]) &&
        isDeepStrictEqual(ids(channelReleasedAfter.body), ["channel-routine-daily", channelCreatedId]) &&
        isDeepStrictEqual(saved("createChannelRoutine"), [
          [{ channelId: "channel-once", ...newRoutine("Release post") }],
          [{ channelId: "channel-once", ...newRoutine("Member post") }],
        ]),
      [
        summary(channelCreated),
        summary(memberCreated),
        summary(channelUpdated),
        summary(channelMissing),
        summary(channelOnceAfter),
        summary(channelReleasedAfter),
      ],
    );
  }

  // ---- An unexpected failure is a private 500 with a redacted log ----
  {
    const loggedBefore = logged.length;
    const status = await call("GET", TEAM_API_ROUTES.agents.status, { token: bobToken });
    const newLines = logged.slice(loggedBefore);
    check(
      "an unexpected service error gets 500 requestFailed without its detail",
      errorIs(status, 500, sourceText("error.team.requestFailed")) && !status.text.includes(FAKE_SECRET),
      summary(status),
    );
    check(
      "the unexpected error is logged once with the secret redacted",
      newLines.some((line) => line.includes("Team API request failed")) &&
        newLines.every((line) => !line.includes(FAKE_SECRET)) &&
        newLines.some((line) => line.includes("[redacted]")),
      { lines: newLines.length },
    );
  }

  // ---- Server restart (host-restart-v1) ----
  {
    const capabilities = [HOST_RESTART_CAPABILITY];
    const restarts = () => callsOf("restartHost").length;
    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises host-restart-v1 to a protocol 9 peer and not to a protocol 8 peer",
      list(field(compatibility.body, "capabilities")).includes(HOST_RESTART_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(HOST_RESTART_CAPABILITY),
      [summary(compatibility), summary(older)],
    );
    // The channel host has no restart: a desktop app is not in server mode.
    assert.ok(channelHost?.port, "The channel host of the server restart check does not run.");
    const without = { base: `http://127.0.0.1:${channelHost.port}` };
    const withoutCompatibility = await call("GET", TEAM_API_ROUTES.compatibility, {
      ...without,
      protocol: TEAM_PROTOCOL_V9,
    });
    const withoutRestart = await call("POST", HOST_RESTART_ROUTES.restart, {
      ...without,
      token: adaToken,
      json: {},
      capabilities,
    });
    const unsupported = await call("POST", HOST_RESTART_ROUTES.restart, { token: owner.sessionToken, json: {} });
    check(
      "a host that is not in server mode does not advertise host-restart-v1, and it and a client without the capability get 400 hostRestartUnsupported",
      withoutCompatibility.status === 200 &&
        !list(field(withoutCompatibility.body, "capabilities")).includes(HOST_RESTART_CAPABILITY) &&
        errorIs(withoutRestart, 400, sourceText("error.team.hostRestartUnsupported")) &&
        errorIs(unsupported, 400, sourceText("error.team.hostRestartUnsupported")) &&
        restarts() === 0,
      [summary(withoutCompatibility), summary(withoutRestart), summary(unsupported)],
    );
    const memberRestart = await call("POST", HOST_RESTART_ROUTES.restart, { token: bobToken, json: {}, capabilities });
    const wrongMethod = await call("GET", HOST_RESTART_ROUTES.restart, { token: adaToken, capabilities });
    check(
      "a member cannot restart the server, only POST restarts it, and the host does not restart",
      errorIs(memberRestart, 403, sourceText("error.team.adminRequired")) &&
        wrongMethod.status === 404 &&
        restarts() === 0,
      [summary(memberRestart), summary(wrongMethod)],
    );
    const adminRestart = await call("POST", HOST_RESTART_ROUTES.restart, { token: adaToken, json: {}, capabilities });
    const ownerRestart = await call("POST", HOST_RESTART_ROUTES.restart, {
      token: owner.sessionToken,
      json: {},
      capabilities,
    });
    check(
      "an admin and the owner each restart the server once, the host knows who asked, and the reply is empty",
      adminRestart.status === 200 &&
        isDeepStrictEqual(adminRestart.body, {}) &&
        ownerRestart.status === 200 &&
        isDeepStrictEqual(ownerRestart.body, {}) &&
        restarts() === 2 &&
        callsOf("restartHost")[0]?.[0] === adaId &&
        typeof callsOf("restartHost")[1]?.[0] === "string" &&
        callsOf("restartHost")[1]?.[0] !== adaId,
      [summary(adminRestart), summary(ownerRestart), callsOf("restartHost")],
    );
  }

  // ---- Library folders (library-folders-v1) ----
  {
    const use = { protocol: TEAM_PROTOCOL_V9, capabilities: [LIBRARY_FOLDERS_CAPABILITY] };
    const read = (token: string) => call("POST", LIBRARY_FOLDERS_ROUTES.read, { ...use, token, json: {} });
    const act = (token: string, json: Json | LibraryFolderAction) =>
      call("POST", LIBRARY_FOLDERS_ROUTES.actions, { ...use, token, json });
    const folderIds = (reply: Reply) => list(field(reply.body, "folders")).map((folder) => field(folder, "id"));
    const scans = () => callsOf("libraryScan").length;
    const invalidations = () => callsOf("libraryInvalidate").length;
    const stored = () => libraryStore.getSnapshot();

    const compatibility = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: TEAM_PROTOCOL_V9 });
    const older = await call("GET", TEAM_API_ROUTES.compatibility, { protocol: 8 });
    check(
      "the host advertises library-folders-v1 to a protocol 9 peer only",
      list(field(compatibility.body, "capabilities")).includes(LIBRARY_FOLDERS_CAPABILITY) &&
        !list(field(older.body, "capabilities")).includes(LIBRARY_FOLDERS_CAPABILITY),
      [summary(compatibility), list(field(older.body, "capabilities")).length],
    );

    // The channel host has no Library folders service.
    assert.ok(channelHost?.port, "The channel host of the Library folders check does not run.");
    const without = { base: `http://127.0.0.1:${channelHost.port}` };
    const withoutCompatibility = await call("GET", TEAM_API_ROUTES.compatibility, {
      ...without,
      protocol: TEAM_PROTOCOL_V9,
    });
    const withoutRead = await call("POST", LIBRARY_FOLDERS_ROUTES.read, {
      ...without,
      ...use,
      token: adaToken,
      json: {},
    });
    const noCapability = await call("POST", LIBRARY_FOLDERS_ROUTES.read, { token: bobToken, json: {} });
    const noCapabilityAction = await call("POST", LIBRARY_FOLDERS_ROUTES.actions, {
      token: bobToken,
      json: { type: "create", id: "folder-refused", agentId: "agent-ada", name: "Refused" },
    });
    check(
      "a host without the Library folders service does not advertise them, and it and a client without the capability get 400 libraryFoldersUnsupported",
      withoutCompatibility.status === 200 &&
        !list(field(withoutCompatibility.body, "capabilities")).includes(LIBRARY_FOLDERS_CAPABILITY) &&
        errorIs(withoutRead, 400, sourceText("error.team.libraryFoldersUnsupported")) &&
        errorIs(noCapability, 400, sourceText("error.team.libraryFoldersUnsupported")) &&
        errorIs(noCapabilityAction, 400, sourceText("error.team.libraryFoldersUnsupported")) &&
        stored().revision === 0,
      [summary(withoutCompatibility), summary(withoutRead), summary(noCapability), summary(noCapabilityAction)],
    );

    const empty = await read(bobToken);
    const wrongMethod = await call("GET", LIBRARY_FOLDERS_ROUTES.read, { ...use, token: bobToken });
    check(
      "a member reads the empty Library folders, and only POST reads them",
      empty.status === 200 &&
        isDeepStrictEqual(empty.body, { revision: 0, folders: [], placement: {} }) &&
        wrongMethod.status === 404,
      [summary(empty), summary(wrongMethod)],
    );

    // Each member changes the folders, as the frozen contract says.
    const created = await act(bobToken, {
      type: "create",
      id: "folder-campaign",
      agentId: "agent-ada",
      name: "Campaign",
      fileIds: ["file-ada-1"],
    });
    check(
      "a member makes a folder with a file in it, and the host reads the agent of the file from one scan",
      created.status === 200 &&
        isDeepStrictEqual(created.body, {
          revision: 1,
          folders: [{ id: "folder-campaign", agentId: "agent-ada", name: "Campaign" }],
          placement: { "file-ada-1": "folder-campaign" },
        }) &&
        scans() === 1 &&
        isDeepStrictEqual(callsOf("libraryScan")[0], [{ scope: "host" }]) &&
        invalidations() === 0,
      summary(created),
    );

    const nested = await act(bobToken, {
      type: "create",
      id: "folder-images",
      agentId: "agent-ada",
      name: "Images",
      parentId: "folder-campaign",
    });
    const renamed = await act(adaToken, { type: "rename", folderId: "folder-images", name: "Pictures" });
    check(
      "a folder in a folder and a new name need no scan",
      nested.status === 200 &&
        isDeepStrictEqual(field(nested.body, "folders", 1), {
          id: "folder-images",
          agentId: "agent-ada",
          name: "Images",
          parentId: "folder-campaign",
        }) &&
        renamed.status === 200 &&
        field(renamed.body, "folders", 1, "name") === "Pictures" &&
        field(renamed.body, "revision") === 3 &&
        scans() === 1,
      [summary(nested), summary(renamed)],
    );

    await act(bobToken, { type: "create", id: "folder-drafts", agentId: "agent-ada", name: "Drafts" });
    const first = await act(bobToken, {
      type: "move",
      folderId: "folder-drafts",
      parentId: null,
      beforeFolderId: "folder-campaign",
    });
    const into = await act(bobToken, {
      type: "move",
      folderId: "folder-drafts",
      parentId: "folder-campaign",
      beforeFolderId: null,
    });
    const intoItself = await act(bobToken, {
      type: "move",
      folderId: "folder-campaign",
      parentId: "folder-drafts",
      beforeFolderId: null,
    });
    check(
      "a move puts a folder before a sibling and into a parent; a move into its own folder gets 400 libraryFolderMoveInvalid",
      first.status === 200 &&
        isDeepStrictEqual(folderIds(first), ["folder-drafts", "folder-campaign", "folder-images"]) &&
        into.status === 200 &&
        isDeepStrictEqual(
          list(field(into.body, "folders")).find((folder) => field(folder, "id") === "folder-drafts"),
          { id: "folder-drafts", agentId: "agent-ada", name: "Drafts", parentId: "folder-campaign" },
        ) &&
        errorIs(intoItself, 400, sourceText("error.backend.libraryFolderMoveInvalid")) &&
        stored().revision === field(into.body, "revision"),
      [summary(first), summary(into), summary(intoItself)],
    );

    const placed = await act(bobToken, { type: "place", fileIds: ["file-ada-2"], folderId: "folder-images" });
    const scansAfterPlace = scans();
    const takenOut = await act(bobToken, { type: "place", fileIds: ["file-ada-1"], folderId: null });
    check(
      "a place puts a file into a folder with one scan, and takes a file out of its folder with none",
      placed.status === 200 &&
        isDeepStrictEqual(field(placed.body, "placement"), {
          "file-ada-1": "folder-campaign",
          "file-ada-2": "folder-images",
        }) &&
        scansAfterPlace === 2 &&
        takenOut.status === 200 &&
        isDeepStrictEqual(field(takenOut.body, "placement"), { "file-ada-2": "folder-images" }) &&
        scans() === 2,
      [summary(placed), summary(takenOut)],
    );

    const beforeRefusals = stored();
    const otherAgent = await act(bobToken, { type: "place", fileIds: ["file-oc-1"], folderId: "folder-campaign" });
    const unknownFolder = await act(bobToken, { type: "place", fileIds: ["file-ada-1"], folderId: "folder-missing" });
    const scansBeforeUnknown = scans();
    const unknownFile = await act(bobToken, { type: "place", fileIds: ["file-missing"], folderId: "folder-campaign" });
    const unknownAgent = await act(bobToken, {
      type: "create",
      id: "folder-nobody",
      agentId: "agent-missing",
      name: "Nobody",
    });
    const longName = await act(bobToken, { type: "rename", folderId: "folder-campaign", name: "n".repeat(81) });
    const extraKey = await act(bobToken, { type: "delete", folderId: "folder-campaign", files: true });
    const unknownType = await act(bobToken, { type: "copy", folderId: "folder-campaign" });
    check(
      "the host refuses a file of a different agent (400), an unknown folder, file or agent (404) and a request that the contract does not permit (400), and changes nothing",
      errorIs(otherAgent, 400, sourceText("error.backend.libraryFolderOtherAgent")) &&
        errorIs(unknownFolder, 404, sourceText("error.backend.libraryFolderGone")) &&
        errorIs(unknownFile, 404, sourceText("error.backend.fileGone")) &&
        errorIs(unknownAgent, 404, sourceText("error.team.agentNotFound")) &&
        longName.status === 400 &&
        extraKey.status === 400 &&
        unknownType.status === 400 &&
        isDeepStrictEqual(stored(), beforeRefusals),
      [
        summary(otherAgent),
        summary(unknownFolder),
        summary(unknownFile),
        summary(unknownAgent),
        summary(longName),
        summary(extraKey),
        summary(unknownType),
      ],
    );
    check(
      "a file that the kept scan result does not have makes the host scan one more time before it refuses the file",
      scans() === scansBeforeUnknown + 2 && invalidations() === 1,
      { scans: scans() - scansBeforeUnknown, invalidations: invalidations() },
    );

    // An agent attached this file after the last scan.
    libraryHostFiles.set("file-ada-3", "agent-ada");
    const scansBeforeNew = scans();
    const newFile = await act(bobToken, { type: "place", fileIds: ["file-ada-3"], folderId: "folder-campaign" });
    check(
      "a file that is newer than the kept scan result goes into a folder after one new scan",
      newFile.status === 200 &&
        field(newFile.body, "placement", "file-ada-3") === "folder-campaign" &&
        scans() === scansBeforeNew + 2 &&
        invalidations() === 2,
      summary(newFile),
    );

    const beforeDelete = stored();
    const deleted = await act(bobToken, { type: "delete", folderId: "folder-campaign" });
    const restored = await act(bobToken, {
      type: "restore",
      folders: beforeDelete.folders.map((folder, index) => ({ index, folder })),
      placement: beforeDelete.placement,
    });
    check(
      "a delete removes the folder and the folders in it and leaves the files with the agent; a restore puts the folders and the files back",
      deleted.status === 200 &&
        isDeepStrictEqual(field(deleted.body, "folders"), []) &&
        isDeepStrictEqual(field(deleted.body, "placement"), {}) &&
        libraryHostFiles.size === 4 &&
        callsOf("deleteStoredFile").length === 0 &&
        restored.status === 200 &&
        isDeepStrictEqual(field(restored.body, "folders"), beforeDelete.folders) &&
        isDeepStrictEqual(field(restored.body, "placement"), beforeDelete.placement) &&
        field(restored.body, "revision") === beforeDelete.revision + 2,
      [summary(deleted), summary(restored)],
    );

    // A stored file that an admin deletes (`storage-v1`) leaves its folder.
    const fileDelete = { protocol: TEAM_PROTOCOL_V9, capabilities: [STORAGE_CAPABILITY] };
    const memberDelete = await call("POST", STORAGE_ROUTES.deleteFile, {
      ...fileDelete,
      token: bobToken,
      json: { fileId: "file-ada-2" },
    });
    const keptPlacement = stored().placement["file-ada-2"];
    const adminDelete = await call("POST", STORAGE_ROUTES.deleteFile, {
      ...fileDelete,
      token: adaToken,
      json: { fileId: "file-ada-2" },
    });
    const afterFileDelete = await read(bobToken);
    check(
      "a file that an admin deletes leaves its folder, and the refused delete of a member changes nothing",
      memberDelete.status === 403 &&
        keptPlacement === "folder-images" &&
        adminDelete.status === 200 &&
        isDeepStrictEqual(callsOf("deleteStoredFile"), [["file-ada-2"]]) &&
        afterFileDelete.status === 200 &&
        isDeepStrictEqual(field(afterFileDelete.body, "placement"), { "file-ada-3": "folder-campaign" }),
      [summary(memberDelete), summary(adminDelete), summary(afterFileDelete)],
    );

    // A member gets no folder of an agent that they cannot see and no file that is in one.
    const oscar = await act(adaToken, {
      type: "create",
      id: "folder-oscar",
      agentId: "agent-oc",
      name: "Oscar files",
      fileIds: ["file-oc-1"],
    });
    const beforeHidden = stored();
    accessLevels = { revision: 33, everyone: { "agent-ada": "none" }, roles: [] };
    const hiddenRead = await read(bobToken);
    const hiddenCreate = await act(bobToken, {
      type: "create",
      id: "folder-hidden",
      agentId: "agent-ada",
      name: "Hidden",
    });
    const hiddenRename = await act(bobToken, { type: "rename", folderId: "folder-campaign", name: "Seen" });
    const hiddenDelete = await act(bobToken, { type: "delete", folderId: "folder-images" });
    const hiddenMove = await act(bobToken, {
      type: "move",
      folderId: "folder-oscar",
      parentId: "folder-campaign",
      beforeFolderId: null,
    });
    const hiddenTakeOut = await act(bobToken, { type: "place", fileIds: ["file-ada-3"], folderId: null });
    const hiddenRestore = await act(bobToken, {
      type: "restore",
      folders: [{ index: 0, folder: { id: "folder-back", agentId: "agent-ada", name: "Back" } }],
      placement: {},
    });
    const visibleRename = await act(bobToken, { type: "rename", folderId: "folder-oscar", name: "Oscar" });
    const ownerRead = await read(adaToken);
    accessLevels = { revision: 34, everyone: {}, roles: [] };
    const openRead = await read(bobToken);
    const hiddenReplies = [hiddenCreate, hiddenRename, hiddenDelete, hiddenMove, hiddenTakeOut, hiddenRestore];
    check(
      "a member without access to an agent reads no folder and no file of it, and gets 404 agentNotFound for each action that names it, a folder of it or a file in one",
      oscar.status === 200 &&
        hiddenRead.status === 200 &&
        isDeepStrictEqual(hiddenRead.body, {
          revision: beforeHidden.revision,
          folders: [{ id: "folder-oscar", agentId: "agent-oc", name: "Oscar files" }],
          placement: { "file-oc-1": "folder-oscar" },
        }) &&
        hiddenReplies.every((reply) => errorIs(reply, 404, sourceText("error.team.agentNotFound"))) &&
        visibleRename.status === 200 &&
        isDeepStrictEqual(visibleRename.body, {
          revision: beforeHidden.revision + 1,
          folders: [{ id: "folder-oscar", agentId: "agent-oc", name: "Oscar" }],
          placement: { "file-oc-1": "folder-oscar" },
        }) &&
        ownerRead.status === 200 &&
        isDeepStrictEqual(ownerRead.body, stored()) &&
        isDeepStrictEqual(
          stored().folders.filter((folder) => folder.agentId === "agent-ada"),
          beforeHidden.folders.filter((folder) => folder.agentId === "agent-ada"),
        ) &&
        stored().placement["file-ada-3"] === "folder-campaign" &&
        isDeepStrictEqual(openRead.body, stored()),
      [summary(oscar), summary(hiddenRead), ...hiddenReplies.map(summary), summary(visibleRename), summary(ownerRead)],
    );

    // A member with `view` access reads the folders of the agent, and changes none of them.
    const beforeViewOnly = stored();
    accessLevels = { revision: 35, everyone: { "agent-oc": "view" }, roles: [] };
    const viewRead = await read(bobToken);
    const viewRename = await act(bobToken, { type: "rename", folderId: "folder-oscar", name: "Seen" });
    const viewCreate = await act(bobToken, {
      type: "create",
      id: "folder-viewer",
      agentId: "agent-oc",
      name: "Viewer",
    });
    const viewTakeOut = await act(bobToken, { type: "place", fileIds: ["file-oc-1"], folderId: null });
    const viewDelete = await act(bobToken, { type: "delete", folderId: "folder-oscar" });
    const unchangedByViewer = stored();
    const adminRename = await act(adaToken, { type: "rename", folderId: "folder-oscar", name: "Oscar files" });
    accessLevels = { revision: 36, everyone: {}, roles: [] };
    const viewReplies = [viewRename, viewCreate, viewTakeOut, viewDelete];
    check(
      "a member with view access reads the folders of the agent, gets 403 agentViewOnly for each change of them, and an admin still changes them",
      viewRead.status === 200 &&
        isDeepStrictEqual(viewRead.body, beforeViewOnly) &&
        viewReplies.every((reply) => errorIs(reply, 403, sourceText("error.team.agentViewOnly"))) &&
        isDeepStrictEqual(unchangedByViewer, beforeViewOnly) &&
        adminRename.status === 200 &&
        field(adminRename.body, "revision") === beforeViewOnly.revision + 1,
      [summary(viewRead), ...viewReplies.map(summary), summary(adminRename)],
    );

    // The host keeps some files of a deleted agent, and some files have no agent.
    libraryHostFiles.set("file-gone-1", "agent-deleted");
    libraryHostFiles.set("file-loose-1", null);
    const beforeOrphans = stored();
    const memberOrphan = await act(bobToken, { type: "place", fileIds: ["file-gone-1"], folderId: "folder-oscar" });
    const adminOrphan = await act(adaToken, { type: "place", fileIds: ["file-gone-1"], folderId: "folder-oscar" });
    const looseFile = await act(adaToken, {
      type: "create",
      id: "folder-loose",
      agentId: "agent-oc",
      name: "Loose",
      fileIds: ["file-loose-1"],
    });
    const orphanReplies = [memberOrphan, adminOrphan, looseFile];
    check(
      "a file of a deleted agent or of no agent goes into no folder: each member and each admin gets 404 fileGone",
      orphanReplies.every((reply) => errorIs(reply, 404, sourceText("error.backend.fileGone"))) &&
        isDeepStrictEqual(stored(), beforeOrphans),
      orphanReplies.map(summary),
    );

    // Some agent deletes do not remove the folders of the agent; the next start does. Until then, only
    // an owner or an admin reads them, as for the stored files of a deleted agent.
    await Effect.runPromise(
      libraryStore.mutate(
        { type: "create", id: "folder-gone", agentId: "agent-deleted", name: "Gone", fileIds: ["file-gone-1"] },
        { agentIds: new Set(["agent-deleted"]), fileAgent: (fileId) => libraryHostFiles.get(fileId) ?? undefined },
      ),
    );
    const memberGoneRead = await read(bobToken);
    const adminGoneRead = await read(adaToken);
    check(
      "a member reads no folder of a deleted agent and no file in one; an admin reads them",
      memberGoneRead.status === 200 &&
        isDeepStrictEqual(memberGoneRead.body, {
          ...stored(),
          folders: stored().folders.filter((folder) => folder.agentId !== "agent-deleted"),
          placement: Object.fromEntries(
            Object.entries(stored().placement).filter(([fileId]) => fileId !== "file-gone-1"),
          ),
        }) &&
        adminGoneRead.status === 200 &&
        isDeepStrictEqual(adminGoneRead.body, stored()) &&
        stored().placement["file-gone-1"] === "folder-gone",
      [summary(memberGoneRead), summary(adminGoneRead)],
    );
    await Effect.runPromise(libraryStore.removeAgent("agent-deleted"));

    // The host scan lists the files of a deleted agent; only an owner or an admin gets them.
    const storageUse = { protocol: TEAM_PROTOCOL_V9, capabilities: [STORAGE_CAPABILITY] };
    const fileIdsOf = (reply: Reply) => list(field(reply.body, "files")).map((file) => field(file, "id"));
    const memberUsage = await call("POST", STORAGE_ROUTES.usage, {
      ...storageUse,
      token: bobToken,
      json: { scope: "host" },
    });
    const adminUsage = await call("POST", STORAGE_ROUTES.usage, {
      ...storageUse,
      token: adaToken,
      json: { scope: "host" },
    });
    check(
      "a member gets no stored file of a deleted agent and no file without an agent; an admin gets them",
      memberUsage.status === 200 &&
        isDeepStrictEqual(fileIdsOf(memberUsage), ["file-ada-1", "file-oc-1", "file-ada-3"]) &&
        adminUsage.status === 200 &&
        isDeepStrictEqual(fileIdsOf(adminUsage), [
          "file-ada-1",
          "file-oc-1",
          "file-ada-3",
          "file-gone-1",
          "file-loose-1",
        ]),
      [summary(memberUsage), summary(adminUsage)],
    );
    libraryHostFiles.delete("file-gone-1");
    libraryHostFiles.delete("file-loose-1");

    // The folders are in one file of the host: a host that starts again has them.
    const onDisk: Json = JSON.parse(readFileSync(libraryStorePath, "utf8"));
    const reopened = new LibraryFoldersStore(libraryStorePath);
    await Effect.runPromise(reopened.initialize());
    check(
      "the host keeps the folders in its file with version 1, and a new start reads the same folders",
      field(onDisk, "version") === 1 &&
        isDeepStrictEqual(field(onDisk, "folders"), stored().folders) &&
        isDeepStrictEqual(field(onDisk, "placement"), stored().placement) &&
        isDeepStrictEqual(reopened.getSnapshot(), stored()) &&
        stored().folders.length === 4,
      { revision: stored().revision, folders: stored().folders.length },
    );
  }

  // ---- A direct message to a disabled member ----
  // Last, because disabling Ada ends her sessions.
  {
    await Effect.runPromise(store.updateMember(adaId, { disabled: true }));
    const loggedBefore = logged.length;
    const toDisabled = await call("POST", TEAM_API_ROUTES.direct.messages, {
      token: bobToken,
      json: { memberId: adaId, text: "hello disabled", clientMessageId: "client-message-4" },
    });
    const threadsAfter = await call("GET", TEAM_API_ROUTES.direct.threads, { token: bobToken });
    check(
      "a direct message to a disabled member gets 404, is not stored and writes no error log line",
      errorIs(toDisabled, 404, sourceText("error.team.directRecipientUnavailable")) &&
        threadsAfter.status === 200 &&
        list(threadsAfter.body).length === 0 &&
        logged.slice(loggedBefore).every((line) => !line.includes("Team API request failed")),
      { toDisabled: summary(toDisabled), threadsAfter: summary(threadsAfter) },
    );
  }
  check(
    "no log line holds a session token, an invitation token or the fake secret",
    logged.every(
      (line) =>
        !line.includes(FAKE_SECRET) &&
        !line.includes(owner.sessionToken) &&
        !line.includes(adaToken) &&
        !line.includes(bobToken) &&
        !line.includes(adminInvite.token),
    ),
    { lines: logged.length },
  );
} finally {
  if (channelHost) await Effect.runPromise(channelHost.stop());
  if (channelService) await Effect.runPromise(channelService.stop());
  if (server) await Effect.runPromise(server.stop());
  database.close();
  rmSync(root, { recursive: true, force: true });
}

const failed = checks.filter((item) => !item.passed);
writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ passed: failed.length === 0, checks }, null, 2)}\n`);
for (const item of checks) process.stdout.write(`${item.passed ? "ok" : "FAILED"} ${item.name}\n`);
assert.equal(failed.length, 0, `${failed.length} checks failed; see ${join(OUT, "report.json")}`);
