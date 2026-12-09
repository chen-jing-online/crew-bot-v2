/**
 * Messaging connections: domestic IM platform integrations (Feishu, DingTalk, WeCom, QQ) where the
 * agents of this computer answer. Each new conversation goes to the platform's orchestrator agent,
 * which asks its teammates and answers. Tokens travel only towards that host; no result carries one.
 */

import type { AgentModelId, AgentReasoningEffort } from "./ipc-agent-identity";
import type { AgentProviderId } from "./ipc-agent-status";
import { isBoundedString, isIdentifier, isNullableBoundedString } from "./ipc-bounded-values";
import { isBoolean, isDynamicRecord, isOneOf } from "./runtime-values";

export const MESSAGING_PLATFORMS = ["feishu", "dingtalk", "wecom", "qq"] as const;
export type MessagingPlatform = (typeof MESSAGING_PLATFORMS)[number];

export const MESSAGING_CONNECTION_STATES = [
  "connecting",
  "connected",
  "reconnecting",
  "paused",
  "invalid_token",
  "missing_scope",
  "rate_limited",
  "secret_storage_unavailable",
  "error",
  "relay_unavailable",
  "removed",
] as const;
export type MessagingConnectionState = (typeof MESSAGING_CONNECTION_STATES)[number];

export const MESSAGING_CREDENTIAL_STATES = ["missing", "saved", "unreadable"] as const;
export type MessagingCredentialState = (typeof MESSAGING_CREDENTIAL_STATES)[number];

export const MESSAGING_LIMITS = {
  name: 256,
  scope: 64,
  scopes: 32,
  connections: 32,
} as const;

export interface MessagingConnection {
  workspaceId: string;
  platform: MessagingPlatform;
  enabled: boolean;
  state: MessagingConnectionState;
  workspaceName: string;
  /** The platform user that crew bot posts as. */
  botUserId: string | null;
  missingScopes: string[];
  /** When the connection tries again after a rate limit, as an ISO time. */
  retryAt: string | null;
  credentials: MessagingCredentialState;
  /** The agent that receives every new conversation. Null until the user adds it: nothing answers. */
  orchestratorAgentId: string | null;
}

/** The connections of one platform connected on this computer. */
export interface MessagingOverview {
  connections: MessagingConnection[];
}

export interface MessagingWorkspaceInput {
  workspaceId: string;
}

export interface SetMessagingEnabledInput {
  workspaceId: string;
  enabled: boolean;
}

/** Creates the workspace's orchestrator agent. Absent, the provider and model are a new agent's default. */
export interface AddMessagingOrchestratorInput {
  workspaceId: string;
  provider?: AgentProviderId;
  model?: AgentModelId;
  reasoningEffort?: AgentReasoningEffort;
}

/** Creates the shared orchestrator agent for a direct-connection platform (Feishu, DingTalk, WeCom, QQ). */
export type AddDirectMessagingOrchestratorInput = Omit<AddMessagingOrchestratorInput, "workspaceId">;

/** The new orchestrator, and the sidebar section it went to, which the screen shows collapsed. */
export interface AddMessagingOrchestratorResult {
  agentId: string;
  sectionId: string | null;
}

/** The Feishu apps connected to this computer. Each is one connection; one orchestrator answers all. */
export type FeishuOverview = MessagingOverview;

/** A self-built Feishu app's credentials, from its page in the Feishu developer console. */
export interface ConnectFeishuAppInput {
  appId: string;
  appSecret: string;
}

/** The QQ robots connected to this computer. Each is one connection; one orchestrator answers all. */
export type QQOverview = MessagingOverview;

/** A QQ official robot's credentials, from its page on the QQ Open Platform. */
export interface ConnectQQRobotInput {
  appId: string;
  appSecret: string;
}

/** The WeCom robots connected to this computer. Each is one connection; one orchestrator answers all. */
export type WeComOverview = MessagingOverview;

/** A WeCom smart robot's credentials, from its page in the WeCom admin console. */
export interface ConnectWeComRobotInput {
  botId: string;
  secret: string;
}

/** The DingTalk apps connected to this computer. Each is one connection; one orchestrator answers all. */
export type DingTalkOverview = MessagingOverview;

/** An internal DingTalk app's credentials, from its page in the DingTalk developer console. */
export interface ConnectDingTalkAppInput {
  clientId: string;
  clientSecret: string;
}

function isScopeList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= MESSAGING_LIMITS.scopes &&
    value.every((scope) => isBoundedString(scope, MESSAGING_LIMITS.scope))
  );
}

export function isMessagingConnection(value: unknown): value is MessagingConnection {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.workspaceId) &&
    isOneOf(MESSAGING_PLATFORMS, value.platform) &&
    isBoolean(value.enabled) &&
    isOneOf(MESSAGING_CONNECTION_STATES, value.state) &&
    isBoundedString(value.workspaceName, MESSAGING_LIMITS.name) &&
    isNullableBoundedString(value.botUserId, MESSAGING_LIMITS.name) &&
    isScopeList(value.missingScopes) &&
    isNullableBoundedString(value.retryAt, 64) &&
    isOneOf(MESSAGING_CREDENTIAL_STATES, value.credentials) &&
    (value.orchestratorAgentId === null || isIdentifier(value.orchestratorAgentId))
  );
}

export function isMessagingOverview(value: unknown): value is MessagingOverview {
  return (
    isDynamicRecord(value) &&
    Array.isArray(value.connections) &&
    value.connections.length <= MESSAGING_LIMITS.connections &&
    value.connections.every(isMessagingConnection)
  );
}

export function isAddMessagingOrchestratorResult(value: unknown): value is AddMessagingOrchestratorResult {
  return (
    isDynamicRecord(value) && isIdentifier(value.agentId) && (value.sectionId === null || isIdentifier(value.sectionId))
  );
}

/** The local IM connectors that support official direct-HTTPS QR bot creation. */
export const CONNECTOR_QR_PLATFORMS = ["dingtalk", "feishu", "wecom", "qq"] as const;
export type ConnectorQrPlatform = (typeof CONNECTOR_QR_PLATFORMS)[number];

/** Which Feishu/Lark regional endpoint creates the self-built app. */
export const FEISHU_QR_DOMAINS = ["feishu", "lark"] as const;
export type FeishuQrDomain = (typeof FEISHU_QR_DOMAINS)[number];

export const CONNECTOR_QR_STATUSES = [
  "idle",
  "starting",
  "waiting",
  "connecting",
  "connected",
  "expired",
  "failed",
] as const;
export type ConnectorQrStatus = (typeof CONNECTOR_QR_STATUSES)[number];

export interface StartConnectorQrInput {
  platform: ConnectorQrPlatform;
  /** Used only when `platform === "feishu"`; defaults to `"feishu"`. */
  feishuDomain?: FeishuQrDomain | undefined;
}

/**
 * The renderer-safe snapshot of the active local QR onboarding session. Plaintext credentials
 * (`clientSecret`, `appSecret`, `secret`, `aesKey`) stay strictly inside the main process.
 */
export interface ConnectorQrState {
  sessionId: string | null;
  platform: ConnectorQrPlatform | null;
  status: ConnectorQrStatus;
  qrUrl: string | null;
  userCode: string | null;
  expiresAt: number | null;
  workspaceId: string | null;
  error: string | null;
}

const CONNECTOR_QR_FORBIDDEN_SECRET_KEYS = [
  "apiKey",
  "secret",
  "clientSecret",
  "appSecret",
  "aesKey",
  "botEncryptSecret",
] as const;

function isNullableHttpsQrUrl(value: unknown): value is string | null {
  if (value === null) return true;
  if (!isBoundedString(value, 2_048)) return false;
  const parsed = URL.parse(value);
  return parsed !== null && parsed.protocol === "https:";
}

export function isConnectorQrState(value: unknown): value is ConnectorQrState {
  if (!isDynamicRecord(value)) return false;
  for (const forbidden of CONNECTOR_QR_FORBIDDEN_SECRET_KEYS) {
    if (forbidden in value) return false;
  }
  return (
    (value.sessionId === null || isIdentifier(value.sessionId)) &&
    (value.platform === null || isOneOf(CONNECTOR_QR_PLATFORMS, value.platform)) &&
    isOneOf(CONNECTOR_QR_STATUSES, value.status) &&
    isNullableHttpsQrUrl(value.qrUrl) &&
    isNullableBoundedString(value.userCode, 128) &&
    (value.expiresAt === null ||
      (typeof value.expiresAt === "number" && Number.isFinite(value.expiresAt) && value.expiresAt >= 0)) &&
    (value.workspaceId === null || isIdentifier(value.workspaceId)) &&
    isNullableBoundedString(value.error, 512)
  );
}
