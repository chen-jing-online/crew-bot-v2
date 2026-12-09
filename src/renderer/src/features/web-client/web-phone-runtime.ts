import {
  assertSupportedAttachmentName,
  isSupportedAttachmentNameFor,
  rasterImageMimeType,
} from "@crewbot/contracts/attachment-files";
import { isAvatarMimeType } from "@crewbot/contracts/avatar-images";
import type {
  AccountUsage,
  AgentStatus,
  AttachmentSummary,
  BrowserLiveViewEvent,
  BrowserPreview,
  BrowserTab,
  Channel,
  ChatColors,
  ClientAgentSummary,
  ConversationPage,
  ConversationReadState,
  DuplicateAgentResult,
  QueueSnapshot,
  SidebarLayoutSnapshot,
  TeamInviteSummary,
  TeamMemberSummary,
} from "@crewbot/contracts/ipc";
import {
  canAdministerServer,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  decodeAgentFastModels,
  decodeAgentModelListings,
  decodeWorkspaceDirectory,
  isAccountUsage,
  isAgentStatus,
  isChannel,
  isClientAgentModelOption,
  isClientAgentSummary,
  isConversationMessage,
  isConversationReadState,
  isConversationWithReadState,
  isQueuedMessageReceipt,
  isQueueSnapshot,
  isSidebarLayoutSnapshot,
  isTeamPresenceSnapshot,
  withFastServiceTiers,
  withModelListings,
} from "@crewbot/contracts/ipc";
import { guardedListDecoder, optionalHistoryExtent, requiredString } from "@crewbot/contracts/ipc-decoding";
import { isDynamicRecord, isNumber, isString } from "@crewbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@crewbot/contracts/team-api-routes";
import { AGENT_COLORS_CAPABILITY } from "@crewbot/contracts/team-protocol/agent-colors-v1";
import {
  AGENT_FAST_MODE_CAPABILITY,
  AGENT_FAST_MODE_ROUTES,
} from "@crewbot/contracts/team-protocol/agent-fast-mode-v1";
import { AGENT_NOTIFICATION_LEVELS_CAPABILITY } from "@crewbot/contracts/team-protocol/agent-notification-levels-v1";
import { AGENT_SPEED_CAPABILITY, AGENT_SPEED_ROUTES } from "@crewbot/contracts/team-protocol/agent-speed-v1";
import {
  AGENT_USAGE_LIMIT_CAPABILITY,
  AGENT_USAGE_LIMIT_ROUTES,
} from "@crewbot/contracts/team-protocol/agent-usage-limit-v1";
import {
  AGENT_WAITS_CAPABILITY,
  AGENT_WAITS_ROUTES,
  decodeAgentWaitsResponse,
} from "@crewbot/contracts/team-protocol/agent-waits-v1";
import {
  BROWSER_PAGE_STATE_CAPABILITY,
  BROWSER_PAGE_STATE_ROUTES,
  decodeBrowserPageStateSnapshot,
} from "@crewbot/contracts/team-protocol/browser-page-state-v1";
import {
  BROWSER_TEACH_CAPABILITY,
  BROWSER_TEACH_ROUTES,
  decodeBrowserTeachSteps,
} from "@crewbot/contracts/team-protocol/browser-teach-v1";
import {
  BROWSER_USER_CONTROL_CAPABILITY,
  BROWSER_USER_CONTROL_ROUTES,
  decodeBrowserUserControlSnapshot,
} from "@crewbot/contracts/team-protocol/browser-user-control-v1";
import {
  decodeBrowserViewFrame,
  decodeBrowserViewHostMessage,
  decodeBrowserViewInputValue,
} from "@crewbot/contracts/team-protocol/browser-view-v1";
import {
  CHANNEL_PICTURE_CAPABILITY,
  CHANNEL_PICTURE_ROUTES,
} from "@crewbot/contracts/team-protocol/channel-picture-v1";
import { CHAT_COLORS_CAPABILITY } from "@crewbot/contracts/team-protocol/chat-colors-v1";
import { CHAT_HISTORY_CAPABILITY, CHAT_HISTORY_ROUTES } from "@crewbot/contracts/team-protocol/chat-history-v1";
import {
  CONTEXT_COMPACT_CAPABILITY,
  CONTEXT_COMPACT_ROUTES,
} from "@crewbot/contracts/team-protocol/context-compact-v1";
import {
  CONVERSATION_FILE_SEARCH_CAPABILITY,
  CONVERSATION_FILE_SEARCH_PAGE_LIMIT,
  CONVERSATION_FILE_SEARCH_ROUTES,
  decodeConversationFileSearchResponse,
} from "@crewbot/contracts/team-protocol/conversation-file-search-v1";
import {
  CONVERSATION_UNREAD_FROM_CAPABILITY,
  CONVERSATION_UNREAD_FROM_ROUTE,
} from "@crewbot/contracts/team-protocol/conversation-unread-from-v1";
import {
  isAgentCreateRoute,
  isAgentMessageRoute,
  supportsTeamSemanticTags,
  TEAM_AGENT_CREATE_MODEL_CAPABILITY,
  TEAM_BROWSER_NAVIGATION_CAPABILITY,
  teamCapabilitiesForProtocol,
} from "@crewbot/contracts/team-protocol/current";
import { FOCUS_USE_ROUTES } from "@crewbot/contracts/team-protocol/focus-use-v1";
import { teamHttpCodec } from "@crewbot/contracts/team-protocol/http-codecs";
import { KNOWLEDGE_CAPABILITY, knowledgeDocumentBlobPath } from "@crewbot/contracts/team-protocol/knowledge-v1";
import { MESSAGE_DELETE_CAPABILITY, MESSAGE_DELETE_ROUTES } from "@crewbot/contracts/team-protocol/message-delete-v1";
import {
  decodeMessagePinsResponse,
  MESSAGE_PINS_CAPABILITY,
  MESSAGE_PINS_ROUTES,
} from "@crewbot/contracts/team-protocol/message-pins-v1";
import {
  MODEL_VISIBILITY_CAPABILITY,
  MODEL_VISIBILITY_ROUTES,
} from "@crewbot/contracts/team-protocol/model-visibility-v1";
import { PROVIDER_ACCOUNTS_CAPABILITY } from "@crewbot/contracts/team-protocol/provider-accounts-v1";
import { ROUTINE_FLOWS_CAPABILITY } from "@crewbot/contracts/team-protocol/routine-flows-v1";
import { ROUTINES_ONCE_CAPABILITY } from "@crewbot/contracts/team-protocol/routines-once-v1";
import { teamSideRouteCodec } from "@crewbot/contracts/team-protocol/side-routes";
import {
  SIDEBAR_FOLDERS_CAPABILITY,
  SIDEBAR_FOLDERS_ROUTES,
} from "@crewbot/contracts/team-protocol/sidebar-folders-v1";
import { addSkillSuggestionNames, SKILL_LEARNING_CAPABILITY } from "@crewbot/contracts/team-protocol/skill-learning-v1";
import { addUiBlockAutoAnswers } from "@crewbot/contracts/team-protocol/ui-block-auto-answer-v1";
import { addUiBlockVaultRequests } from "@crewbot/contracts/team-protocol/ui-block-vault-v1";
import {
  highestCommonTeamProtocol,
  TEAM_APP_VERSION_HEADER,
  TEAM_CAPABILITIES_HEADER,
  TEAM_PROTOCOL_VERSION_HEADER,
  teamProtocolUpdateDirection,
} from "@crewbot/contracts/team-protocol/v1";
import {
  decodeTeamProtocolV2Json,
  TEAM_PROTOCOL_V2_MAX_FILE_BYTES,
  type TeamProtocolV2Json,
} from "@crewbot/contracts/team-protocol/v2";
import { TEAM_PROTOCOL_V3 } from "@crewbot/contracts/team-protocol/v3";
import { decodeTeamProtocolSupportV9, TEAM_PROTOCOL_V9 } from "@crewbot/contracts/team-protocol/v9";
import {
  WORKSPACE_DIRECTORY_CAPABILITY,
  WORKSPACE_DIRECTORY_ROUTES,
} from "@crewbot/contracts/team-protocol/workspace-directory-v1";
import { DUPLEX_FRAME_TYPE, type DuplexStream } from "@crewbot/phone-e2e";
import { runTeamEffect } from "@crewbot/team-client";
import { base64ToBytes, bytesToBase64 } from "@crewbot/team-client/base64";
import type { RemoteTeamHost } from "@crewbot/team-client/remote-directory";
import type { RemoteFileUpload } from "@crewbot/team-client/remote-peer";
import { remoteWorkspaceReadTimeout } from "@crewbot/team-client/remote-recovery";
import {
  listAgentNotificationLevels,
  listHiddenAgents,
  readAgentColors,
  readChatColors,
  readSidebarPins,
  seedSidebarPins,
  setAgentChatColor,
  setAgentColor,
  setAgentHidden,
  setAgentNotificationLevel,
  setAgentProviderAccount,
  setOwnServerNotificationLevel,
  setSidebarPins,
} from "@crewbot/team-client/team-admin-requests";
import {
  cancelQueuedMessage,
  deleteAgent,
  discardAttachmentDraft,
  interruptAgentTurn,
  reorderQueue,
  respondToBrowserSecret,
  respondToBrowserTakeover,
  steerQueuedMessage,
  teamAgentRoutinesApi,
  teamChannelsApi,
  teamRoutineFlowsApi,
  updateQueuedMessage,
  uploadAttachmentDraft,
} from "@crewbot/team-client/team-api-requests";
import {
  attachConversationKnowledgeCitations,
  attachMessageSelectedKbIds,
  isKnowledgeBinaryUploadPath,
} from "@crewbot/team-client/team-knowledge-requests";
import { currentText } from "@crewbot/ui/text";
import { referenceFrom } from "@crewbot/user-errors";
import { Effect } from "effect";
import type { PairedHostCredentials } from "../phone-pwa/phone-credentials";
import { type DecodedPhoneEvent, PhoneSseStream } from "../phone-pwa/phone-sse";
import { PhoneDeviceRevokedError, type PhoneTransport } from "../phone-pwa/phone-transport";
import type { WebRuntimeFactory } from "./web-client-context";
import { WebHostRequestError } from "./web-host-connections";
import {
  type WebAdminRuntime,
  type WebFile,
  WebHostConnectionError,
  WebHostIncompatibleError,
  type WebRuntimeEvents,
  type WebWorkspaceRuntime,
} from "./web-runtime";

const MOBILE_APP_VERSION = "mobile-pwa";
const PHONE_PROTOCOL_RANGE = { minimum: TEAM_PROTOCOL_V3, maximum: TEAM_PROTOCOL_V9 } as const;
const WEB_FILE_BYTES = TEAM_PROTOCOL_V2_MAX_FILE_BYTES;
const CHANNEL_PICTURE_READS = 4;

const USAGE_LIMIT_MOVE_FIELDS: ReadonlySet<string> = new Set([
  "agentId",
  "provider",
  "model",
  "reasoningEffort",
  "providerAccountId",
  "leaveUsageLimit",
]);

interface ChannelPicture {
  source: string;
  url: string | null | undefined;
  read: Promise<string | null>;
}

function isJsonContentType(contentType: string | null | undefined): boolean {
  const mimeType = contentType?.split(";", 1)[0]?.trim().toLowerCase();
  return mimeType === "application/json" || mimeType?.endsWith("+json") === true;
}

function filenameFromDisposition(disposition: string | null, fallbackName: string): string {
  if (!disposition) return fallbackName;
  const starMatch = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (starMatch?.[1]) {
    try {
      return decodeURIComponent(starMatch[1]);
    } catch {
      return starMatch[1];
    }
  }
  const plainMatch = /filename="?([^";]+)"?/i.exec(disposition);
  return plainMatch?.[1]?.trim() || fallbackName;
}

function basenameFromPath(filePath: string): string {
  const clean = filePath.replaceAll("\\", "/").replace(/\/+$/u, "");
  const index = clean.lastIndexOf("/");
  return index >= 0 ? clean.slice(index + 1) || "file" : clean || "file";
}

function channelPictureVersion(source: string, channelId: string): string | null {
  try {
    const url = new URL(source);
    if (url.hostname !== "channel" || decodeURIComponent(url.pathname.slice(1)) !== channelId) return null;
    return url.searchParams.get("v") || null;
  } catch {
    return null;
  }
}

function queueSnapshot(agentId: string, value: unknown): QueueSnapshot {
  if (!isQueueSnapshot(value) || value.agentId !== agentId)
    throw new Error(currentText().t("app.errorStatus.queueLoad"));
  return value;
}

function decodeWebBrowserTab(tab: unknown): BrowserTab {
  if (
    !isDynamicRecord(tab) ||
    typeof tab.loading !== "boolean" ||
    (tab.ownerThreadId !== null && typeof tab.ownerThreadId !== "string") ||
    (tab.ownerAgentId !== null && typeof tab.ownerAgentId !== "string")
  )
    throw new Error(currentText().t("error.remote.invalidData"));
  return {
    id: requiredString(tab, "id"),
    title: requiredString(tab, "title"),
    url: requiredString(tab, "url"),
    loading: tab.loading,
    ownerThreadId: tab.ownerThreadId,
    ownerAgentId: tab.ownerAgentId,
  };
}

function decodeWebBrowserPreview(value: unknown): BrowserPreview {
  if (
    !isDynamicRecord(value) ||
    !isString(value.dataUrl) ||
    value.dataUrl.length > 2_000_000 ||
    !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value.dataUrl) ||
    !isNumber(value.width) ||
    !Number.isSafeInteger(value.width) ||
    value.width < 1 ||
    value.width > 960 ||
    !isNumber(value.height) ||
    !Number.isSafeInteger(value.height) ||
    value.height < 1 ||
    value.height > 600
  )
    throw new Error(currentText().t("error.remote.invalidData"));
  return { dataUrl: value.dataUrl, width: value.width, height: value.height };
}

function decodeWebConversationSnapshot(value: unknown): ConversationPage {
  if (!isConversationWithReadState(value)) throw new Error(currentText().t("error.remote.invalidData"));
  return { ...value, references: {}, pageInfo: { hasOlder: false, olderCursor: null } };
}

function decodeWebConversationPage(value: unknown): ConversationPage {
  if (
    !isConversationWithReadState(value) ||
    !isDynamicRecord(value) ||
    !isDynamicRecord(value.pageInfo) ||
    typeof value.pageInfo.hasOlder !== "boolean" ||
    (value.pageInfo.olderCursor !== null && typeof value.pageInfo.olderCursor !== "string") ||
    (value.pageInfo.hasOlder && !value.pageInfo.olderCursor) ||
    !isDynamicRecord(value.references)
  )
    throw new Error(currentText().t("error.remote.invalidData"));
  const references: ConversationPage["references"] = {};
  for (const [id, message] of Object.entries(value.references)) {
    if (!isConversationMessage(message)) throw new Error(currentText().t("error.remote.invalidData"));
    references[id] = message;
  }
  return {
    ...value,
    references,
    pageInfo: {
      hasOlder: value.pageInfo.hasOlder,
      olderCursor: value.pageInfo.olderCursor,
      ...optionalHistoryExtent(value.pageInfo),
    },
  };
}

function decodeHostMemberSummary(value: unknown): TeamMemberSummary | null {
  if (!isDynamicRecord(value) || !isString(value.id) || !isString(value.username)) return null;
  const role = value.role === "owner" || value.role === "admin" || value.role === "member" ? value.role : "member";
  return {
    id: value.id,
    username: value.username,
    email: isString(value.email) ? value.email : null,
    name: isString(value.name) ? value.name : null,
    avatarUrl: isString(value.avatarUrl) ? value.avatarUrl : null,
    role,
    createdAt: isString(value.createdAt) ? value.createdAt : new Date(0).toISOString(),
    disabled: value.disabled === true,
  };
}

function decodeHostInviteSummary(value: unknown): TeamInviteSummary | null {
  if (!isDynamicRecord(value) || !isString(value.id)) return null;
  const role = value.role === "admin" || value.role === "member" ? value.role : "member";
  return {
    id: value.id,
    role,
    expiresAt: isString(value.expiresAt) ? value.expiresAt : new Date(0).toISOString(),
    usedAt: isString(value.usedAt) ? value.usedAt : null,
    email: isString(value.email) ? value.email : null,
    permanent: value.permanent === true,
    useCount: typeof value.useCount === "number" ? value.useCount : 0,
    ...(isString(value.inviteUrl) ? { inviteUrl: value.inviteUrl } : {}),
  };
}

export interface CreatePhoneWebRuntimeOptions {
  transport: PhoneTransport;
  credentials: PairedHostCredentials;
  onPhoneEvent?: (event: DecodedPhoneEvent) => void;
  onOpenLiveBrowser?: (tabId: string) => void;
}

/**
 * Creates a `WebRuntimeFactory` for `WebWorkspace` that routes every Team API HTTP call
 * and SSE realtime stream directly through the dual-channel `PhoneTransport` (LAN direct
 * with automatic Noise IKpsk2 + Yamux E2EE Relay fallback), bypassing cloud login and WebRTC.
 */
export function createPhoneWebWorkspaceRuntime(options: CreatePhoneWebRuntimeOptions): WebRuntimeFactory {
  const { transport, credentials } = options;

  return (_accountId: string, events: WebRuntimeEvents, _accountFetch: typeof fetch): WebWorkspaceRuntime => {
    let disposed = false;
    let generation = 0;
    let uploadGeneration = 0;
    let negotiatedProtocol: number = TEAM_PROTOCOL_V9;
    let capabilities: string[] = [];
    let connectedHost: RemoteTeamHost | null = null;
    let sseStream: PhoneSseStream | null = null;
    let activeUploadAbort: AbortController | null = null;
    let activeBrowserView: { tabId: string; stream: DuplexStream; generation: number } | null = null;
    let browserViewGeneration = 0;

    function closeActiveBrowserView(notifyReason?: string): void {
      const current = activeBrowserView;
      if (!current) return;
      activeBrowserView = null;
      browserViewGeneration += 1;
      current.stream.close();
      if (notifyReason !== undefined) {
        for (const listener of viewListeners) {
          listener({ type: "stopped", tabId: current.tabId, reason: notifyReason });
        }
      }
    }

    const duplicateOperationIds = new Map<string, string>();
    const completedDraftIds = new Set<string>();
    const localDraftPreviews = new Map<string, string>();
    const viewListeners = new Set<(event: BrowserLiveViewEvent) => void>();

    const pairedHost: RemoteTeamHost = {
      hostId: credentials.hostId,
      name: credentials.hostName,
      logoKey: null,
      devicePublicKey: credentials.remoteStatic,
      membershipId: credentials.ownerAccountId,
      role: "owner",
    };

    function protocolHeaders(protocol = negotiatedProtocol): Record<string, string> {
      return {
        [TEAM_PROTOCOL_VERSION_HEADER]: String(protocol),
        [TEAM_APP_VERSION_HEADER]: MOBILE_APP_VERSION,
        [TEAM_CAPABILITIES_HEADER]: teamCapabilitiesForProtocol(protocol).join(","),
      };
    }

    function localDraftPreview(id: string, file: File): string | null {
      const type = rasterImageMimeType(file.name);
      if (!type) return null;
      const url = URL.createObjectURL(new Blob([file], { type }));
      localDraftPreviews.set(id, url);
      return url;
    }

    function revokeLocalDraftPreviews(ids: Iterable<string>): void {
      for (const id of ids) {
        const url = localDraftPreviews.get(id);
        if (!url) continue;
        URL.revokeObjectURL(url);
        localDraftPreviews.delete(id);
      }
    }

    async function fetchWithDeadline(path: string, init: RequestInit, timeoutMs?: number): Promise<Response> {
      if (timeoutMs === undefined) return transport.fetch(path, init);
      const controller = new AbortController();
      const upstream = init.signal;
      const forwardAbort = () => controller.abort(upstream?.reason);
      if (upstream) {
        if (upstream.aborted) controller.abort(upstream.reason);
        else upstream.addEventListener("abort", forwardAbort, { once: true });
      }
      const timer = setTimeout(
        () => controller.abort(new DOMException("Request timed out", "TimeoutError")),
        timeoutMs,
      );
      try {
        return await transport.fetch(path, { ...init, signal: controller.signal });
      } finally {
        clearTimeout(timer);
        upstream?.removeEventListener("abort", forwardAbort);
      }
    }

    async function request<T>(
      method: string,
      path: string,
      decode: (value: unknown) => T,
      body?: TeamProtocolV2Json,
      upload?: RemoteFileUpload,
    ): Promise<T> {
      if (disposed) throw new Error(currentText().t("webClient.error.connectionClosed"));
      const current = generation;
      const timeoutMs =
        method === "GET" && path === TEAM_API_ROUTES.me ? 15_000 : remoteWorkspaceReadTimeout(method, path);

      const headers: Record<string, string> = {
        Accept: "application/json",
        ...protocolHeaders(),
      };
      let requestBody: BodyInit | undefined;

      if (upload !== undefined) {
        headers["Content-Type"] = upload.mimeType || "application/octet-stream";
        requestBody = base64ToBytes(upload.base64);
      } else if (body !== undefined && method !== "GET" && method !== "HEAD" && method !== "DELETE") {
        headers["Content-Type"] = "application/json";
        const sideRoute = teamSideRouteCodec(path);
        const codec = teamHttpCodec(negotiatedProtocol);
        if (sideRoute) {
          requestBody = JSON.stringify(
            sideRoute.request(path, body, {
              channelIsolation: true,
              channelPicture: true,
              channelBrowser: true,
            }),
          );
        } else {
          const encoded = codec.encodeRequest(method, path, body, {
            preserveSemanticTags: supportsTeamSemanticTags(capabilities),
            agentCreateModel:
              isAgentCreateRoute(method, path) && capabilities.includes(TEAM_AGENT_CREATE_MODEL_CAPABILITY),
          });
          if (capabilities.includes(KNOWLEDGE_CAPABILITY) && isAgentMessageRoute(method, path)) {
            requestBody = JSON.stringify(
              attachMessageSelectedKbIds(method, path, decodeTeamProtocolV2Json(JSON.parse(encoded)), body, true),
            );
          } else {
            requestBody = encoded;
          }
        }
      }

      const uploadAbort = upload ? new AbortController() : undefined;
      if (uploadAbort) activeUploadAbort = uploadAbort;

      let response: Response;
      try {
        response = await fetchWithDeadline(
          path,
          {
            method,
            headers,
            ...(requestBody === undefined ? {} : { body: requestBody }),
            ...(uploadAbort ? { signal: uploadAbort.signal } : {}),
          },
          timeoutMs,
        );
      } catch (error) {
        if (error instanceof PhoneDeviceRevokedError) {
          const denied = new WebHostConnectionError("authentication_required", referenceFrom("http", 401));
          events.accessDenied?.(credentials.hostId, denied);
          throw denied;
        }
        throw error;
      } finally {
        if (uploadAbort && activeUploadAbort === uploadAbort) activeUploadAbort = null;
      }

      if (disposed || generation !== current) throw new Error(currentText().t("webClient.error.hostChanged"));

      if (response.status === 401 || response.status === 403) {
        const denied = new WebHostConnectionError(
          response.status === 401 ? "authentication_required" : "access_ended",
          referenceFrom("http", response.status),
        );
        if (response.status === 401 || path === TEAM_API_ROUTES.me) {
          events.accessDenied?.(credentials.hostId, denied);
        }
        throw denied;
      }

      if (response.status === 204) {
        return decode(undefined);
      }

      const rawValue = isJsonContentType(response.headers.get("content-type"))
        ? await response.json().catch(() => null)
        : await response.text().catch(() => null);

      const sideRoute = teamSideRouteCodec(path);
      const codec = teamHttpCodec(negotiatedProtocol);

      let value: unknown = rawValue;
      if (rawValue !== undefined && rawValue !== null && isJsonContentType(response.headers.get("content-type"))) {
        try {
          value = isKnowledgeBinaryUploadPath(path)
            ? rawValue
            : sideRoute
              ? sideRoute.response(path, response.status, rawValue, {
                  historyExtent: true,
                  channelAttention: true,
                  channelIsolation: true,
                  channelPicture: true,
                  channelBrowser: true,
                  channelSeenSubtasks: true,
                  mcpManyServers: true,
                })
              : codec.decodeResponse(method, path, response.status, rawValue);
          if (negotiatedProtocol >= TEAM_PROTOCOL_V9) {
            addUiBlockAutoAnswers(value, rawValue);
            addUiBlockVaultRequests(value, rawValue);
          }
          if (capabilities.includes(SKILL_LEARNING_CAPABILITY)) {
            addSkillSuggestionNames(value, rawValue);
          }
          if (capabilities.includes(KNOWLEDGE_CAPABILITY)) {
            attachConversationKnowledgeCitations(value, rawValue, true);
          }
        } catch {
          if (response.ok) throw new Error(currentText().t("error.remote.invalidData"));
        }
      }

      if (!response.ok) {
        const errorText =
          isDynamicRecord(value) && isString(value.error) && value.error.trim()
            ? value.error.trim()
            : currentText().t("webClient.error.requestIncomplete");
        throw new WebHostRequestError(errorText, referenceFrom("http", response.status));
      }

      return decode(value);
    }

    async function downloadBinary(path: string, fallbackName: string): Promise<WebFile> {
      if (disposed) throw new Error(currentText().t("webClient.error.connectionClosed"));
      const response = await fetchWithDeadline(path, { method: "GET", headers: protocolHeaders() }, 60_000);
      if (!response.ok) {
        throw new WebHostRequestError(
          currentText().t("webClient.error.requestIncomplete"),
          referenceFrom("http", response.status),
        );
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > WEB_FILE_BYTES) throw new Error(currentText().t("error.remote.fileTooLarge"));
      const mimeType = response.headers.get("content-type")?.split(";", 1)[0]?.trim() || "application/octet-stream";
      const name = filenameFromDisposition(response.headers.get("content-disposition"), fallbackName);
      return { name, mimeType, base64: bytesToBase64(bytes) };
    }

    function passThrough<T>(value: T): T {
      return value;
    }

    function ignoreResponse(): void {}

    async function readSidebarLayout(): Promise<SidebarLayoutSnapshot> {
      const value = capabilities.includes(SIDEBAR_FOLDERS_CAPABILITY)
        ? await request("POST", SIDEBAR_FOLDERS_ROUTES.read, passThrough, {})
        : await request("GET", TEAM_API_ROUTES.sidebarLayout.state, passThrough);
      if (!isSidebarLayoutSnapshot(value)) throw new Error(currentText().t("error.remote.invalidData"));
      return value;
    }

    async function withCreatedAgentAccount(
      agent: ClientAgentSummary,
      accountId: string | undefined,
    ): Promise<ClientAgentSummary> {
      if (
        accountId === undefined ||
        accountId === DEFAULT_PROVIDER_ACCOUNT_ID ||
        !capabilities.includes(PROVIDER_ACCOUNTS_CAPABILITY)
      )
        return agent;
      return runTeamEffect(
        setAgentProviderAccount(request, { agentId: agent.id, accountId }).pipe(
          Effect.mapError((error) => error.cause),
        ),
      ).then(
        () => ({ ...agent, providerAccountId: accountId }),
        () => agent,
      );
    }

    async function listChatColors(): Promise<ChatColors> {
      if (!capabilities.includes(CHAT_COLORS_CAPABILITY)) return { agents: [], members: [] };
      return runTeamEffect(readChatColors(request).pipe(Effect.mapError((error) => error.cause)));
    }

    const admin: WebAdminRuntime = {
      request,
      download: request,
      team: {
        async getPresence() {
          const value = await request("GET", TEAM_API_ROUTES.team.presence, passThrough);
          if (!isTeamPresenceSnapshot(value)) throw new Error(currentText().t("error.remote.invalidData"));
          return value;
        },
        async listMembers() {
          const [rawMembers, colors] = await Promise.all([
            request("GET", TEAM_API_ROUTES.team.members, passThrough).catch(() => []),
            listChatColors().catch(() => undefined),
          ]);
          const chatColors = new Map(colors?.members.map((entry) => [entry.memberId, entry.color]));
          if (!Array.isArray(rawMembers)) return [];
          const list: TeamMemberSummary[] = [];
          for (const entry of rawMembers) {
            const member = decodeHostMemberSummary(entry);
            if (!member) continue;
            const chatColor = chatColors.get(member.id);
            list.push(chatColor ? { ...member, chatColor } : member);
          }
          return list;
        },
        async listInvites() {
          const raw = await request("GET", TEAM_API_ROUTES.team.invites, passThrough).catch(() => []);
          if (!Array.isArray(raw)) return [];
          const invites: TeamInviteSummary[] = [];
          for (const entry of raw) {
            const invite = decodeHostInviteSummary(entry);
            if (invite) invites.push(invite);
          }
          return invites;
        },
        async createInvite(input) {
          const raw = await request("POST", TEAM_API_ROUTES.team.invites, passThrough, { ...input });
          const invite = decodeHostInviteSummary(raw);
          if (!invite) throw new Error(currentText().t("error.remote.invalidData"));
          const inviteUrl = isDynamicRecord(raw) && isString(raw.inviteUrl) ? raw.inviteUrl : "";
          return { ...invite, inviteUrl };
        },
        async updateMember(input) {
          const raw = await request("PATCH", TEAM_API_ROUTES.team.member(input.memberId), passThrough, {
            ...(input.role === undefined ? {} : { role: input.role }),
            ...(input.disabled === undefined ? {} : { disabled: input.disabled }),
          });
          const updated = decodeHostMemberSummary(raw);
          if (!updated) throw new Error(currentText().t("webClient.error.memberNotFound"));
          return updated;
        },
        async removeMember(memberId) {
          await request("DELETE", TEAM_API_ROUTES.team.member(memberId), ignoreResponse);
        },
        async revokeInvite(inviteId) {
          await request("DELETE", TEAM_API_ROUTES.team.invite(inviteId), ignoreResponse);
        },
      },
    };

    const routinesOnce = () => capabilities.includes(ROUTINES_ONCE_CAPABILITY);
    const channelsApi = teamChannelsApi(request, routinesOnce, true);

    const channelPictures = new Map<string, ChannelPicture>();
    const pictureListeners = new Set<() => void>();
    let pictureReads = 0;
    const waitingPictureReads: (() => void)[] = [];

    async function pictureSlot<T>(read: () => Promise<T>): Promise<T> {
      if (pictureReads >= CHANNEL_PICTURE_READS) {
        await new Promise<void>((resolve) => waitingPictureReads.push(resolve));
      }
      pictureReads += 1;
      try {
        return await read();
      } finally {
        pictureReads -= 1;
        waitingPictureReads.shift()?.();
      }
    }

    function channelPicture(channelId: string, source: string): { picture: ChannelPicture; started: boolean } | null {
      const version = capabilities.includes(CHANNEL_PICTURE_CAPABILITY)
        ? channelPictureVersion(source, channelId)
        : null;
      if (!version) return null;
      const known = channelPictures.get(channelId);
      if (known?.source === source) return { picture: known, started: false };
      const path = `${CHANNEL_PICTURE_ROUTES.image}?${new URLSearchParams({ channelId, v: version })}`;
      const picture: ChannelPicture = {
        source,
        url: undefined,
        read: pictureSlot(() => downloadBinary(path, `${channelId}.png`)).then(
          (file) => (isAvatarMimeType(file.mimeType) ? `data:${file.mimeType};base64,${file.base64}` : null),
          () => null,
        ),
      };
      void picture.read.then((url) => {
        picture.url = url;
      });
      channelPictures.set(channelId, picture);
      return { picture, started: true };
    }

    async function withChannelPicture<T extends Channel>(channel: T): Promise<T> {
      const source = channel.imageUrl;
      if (!source?.startsWith("crewbot-avatar:")) return channel;
      const url = await (channelPicture(channel.id, source)?.picture.read ?? Promise.resolve(null));
      return { ...channel, imageUrl: url };
    }

    function withKnownChannelPictures<T extends Channel>(list: T[]): T[] {
      const started: Promise<string | null>[] = [];
      const listed = list.map((channel) => {
        const source = channel.imageUrl;
        if (!source?.startsWith("crewbot-avatar:")) return channel;
        const entry = channelPicture(channel.id, source);
        if (entry?.started) started.push(entry.picture.read);
        return { ...channel, imageUrl: entry?.picture.url ?? null };
      });
      if (started.length) {
        void Promise.all(started).then((urls) => {
          if (urls.some((url) => url !== null)) {
            for (const listener of pictureListeners) listener();
          }
        });
      }
      return listed;
    }

    async function routineFlowsRequest<T>(
      method: string,
      path: string,
      decode: (value: unknown) => T,
      body?: TeamProtocolV2Json,
    ): Promise<T> {
      if (!capabilities.includes(ROUTINE_FLOWS_CAPABILITY)) {
        throw new Error(currentText().t("error.team.routineFlowsUnsupported"));
      }
      return request(method, path, decode, body);
    }

    const routineFlows = teamRoutineFlowsApi(routineFlowsRequest);
    const agentRoutines = teamAgentRoutinesApi(request, routinesOnce);

    async function discardCompletedDrafts(): Promise<void> {
      for (const id of [...completedDraftIds]) {
        try {
          await Effect.runPromise(discardAttachmentDraft(request, id).pipe(Effect.mapError((error) => error.cause)));
          completedDraftIds.delete(id);
        } catch {
          // Best-effort draft cleanup on close.
        }
      }
    }

    function startEventsStream(hostId: string): void {
      sseStream?.stop();
      let reportedDegraded = false;
      sseStream = new PhoneSseStream({
        transport,
        onEvent: (event) => {
          if (!disposed && connectedHost?.hostId === hostId) {
            options.onPhoneEvent?.(event);
            events.event(hostId, event);
          }
        },
        onConnected: (resync) => {
          if (!disposed && connectedHost?.hostId === hostId) {
            const needsResync = resync || reportedDegraded;
            reportedDegraded = false;
            events.connection({
              hostId,
              state: "online",
              message: null,
              ...(needsResync ? { resync: true } : {}),
            });
          }
        },
        onDisconnected: (reason) => {
          if (
            !disposed &&
            connectedHost?.hostId === hostId &&
            transport.state !== "lan" &&
            transport.state !== "relay"
          ) {
            reportedDegraded = true;
            events.connection({
              hostId,
              state: "connecting",
              message: reason ?? null,
            });
          }
        },
      });
      sseStream.start();
    }

    return {
      admin,
      browser: {
        async startLiveView(tabId) {
          closeActiveBrowserView();
          if (options.onOpenLiveBrowser) {
            options.onOpenLiveBrowser(tabId);
            return;
          }
          const viewGen = ++browserViewGeneration;
          const streamPath = `/api/phone-remote/browser-view/${encodeURIComponent(tabId)}/stream?frameAck=1&cursor=1&menu=1`;
          let stream: DuplexStream;
          try {
            stream = await transport.openDuplexStream(streamPath);
          } catch (error) {
            if (viewGen === browserViewGeneration) {
              const reason = error instanceof Error ? error.message : currentText().t("webClient.error.viewEnded");
              for (const listener of viewListeners) {
                listener({ type: "stopped", tabId, reason });
              }
            }
            return;
          }
          if (disposed || viewGen !== browserViewGeneration) {
            stream.close();
            return;
          }
          activeBrowserView = { tabId, stream, generation: viewGen };
          void (async () => {
            try {
              for (;;) {
                const frame = await stream.receive();
                if (!frame || activeBrowserView?.generation !== viewGen) break;
                if (frame.type === DUPLEX_FRAME_TYPE.binary) {
                  const decoded = decodeBrowserViewFrame(frame.data);
                  for (const listener of viewListeners) {
                    listener({ type: "frame", tabId, ...decoded });
                  }
                } else {
                  let hostMsg: ReturnType<typeof decodeBrowserViewHostMessage>;
                  try {
                    hostMsg = decodeBrowserViewHostMessage(frame.text);
                  } catch {
                    continue;
                  }
                  if (hostMsg?.type === "copied" || hostMsg?.type === "copyTooLarge") {
                    for (const listener of viewListeners) {
                      listener({ ...hostMsg, tabId });
                    }
                  }
                }
              }
            } catch {
              // Stream ended or failed decoding; notify below if still active.
            } finally {
              if (activeBrowserView?.generation === viewGen) {
                activeBrowserView = null;
                for (const listener of viewListeners) {
                  listener({ type: "stopped", tabId, reason: currentText().t("webClient.error.viewEnded") });
                }
              }
            }
          })();
        },
        async stopLiveView() {
          closeActiveBrowserView();
        },
        async sendLiveViewInput(input) {
          const current = activeBrowserView;
          if (!current) return;
          const validated = decodeBrowserViewInputValue(input);
          await current.stream.sendJson(validated).catch(() => undefined);
        },
        onLiveViewEvent(listener) {
          viewListeners.add(listener);
          return () => {
            viewListeners.delete(listener);
          };
        },
      },
      async browserTabs() {
        const value = await request("GET", TEAM_API_ROUTES.browser.tabs, passThrough);
        if (!Array.isArray(value)) throw new Error(currentText().t("error.remote.invalidData"));
        const held = capabilities.includes(BROWSER_USER_CONTROL_CAPABILITY)
          ? new Set(
              decodeBrowserUserControlSnapshot(
                await request("POST", BROWSER_USER_CONTROL_ROUTES.state, passThrough, {}),
              ).tabIds,
            )
          : new Set<string>();
        const pageStates = capabilities.includes(BROWSER_PAGE_STATE_CAPABILITY)
          ? new Map(
              decodeBrowserPageStateSnapshot(
                await request("POST", BROWSER_PAGE_STATE_ROUTES.state, passThrough, {}),
              ).tabs.map(({ tabId, ...state }) => [tabId, state]),
            )
          : new Map<string, { canGoBack: boolean; canGoForward: boolean }>();
        return value.map(decodeWebBrowserTab).map((tab) => ({
          ...tab,
          ...(held.has(tab.id) ? { userControl: true as const } : {}),
          ...pageStates.get(tab.id),
        }));
      },
      async browserPreview(tabId) {
        return decodeWebBrowserPreview(await request("POST", TEAM_API_ROUTES.browser.preview, passThrough, { tabId }));
      },
      async openBrowserTab(input) {
        return decodeWebBrowserTab(await request("POST", TEAM_API_ROUTES.browser.open, passThrough, { ...input }));
      },
      async navigateBrowserTab(input) {
        if (!("url" in input)) {
          await request("POST", TEAM_API_ROUTES.browser.navigate, ignoreResponse, { ...input });
          return;
        }
        if (!capabilities.includes(TEAM_BROWSER_NAVIGATION_CAPABILITY)) {
          throw new Error(currentText().t("error.backend.browserNavigateUnsupported"));
        }
        await request("POST", TEAM_API_ROUTES.browser.load, ignoreResponse, { ...input });
      },
      async reloadBrowserTab(tabId) {
        await request("POST", TEAM_API_ROUTES.browser.reload, ignoreResponse, { tabId });
      },
      async stopBrowserTab(tabId) {
        if (!capabilities.includes(BROWSER_PAGE_STATE_CAPABILITY)) {
          throw new Error(currentText().t("error.backend.browserStopUnsupported"));
        }
        decodeBrowserPageStateSnapshot(await request("POST", BROWSER_PAGE_STATE_ROUTES.stop, passThrough, { tabId }));
      },
      async closeBrowserTab(tabId) {
        await request("POST", TEAM_API_ROUTES.browser.close, ignoreResponse, { tabId });
      },
      async takeBrowserControl(tabId) {
        if (!capabilities.includes(BROWSER_USER_CONTROL_CAPABILITY)) {
          throw new Error(currentText().t("error.backend.browserUserControlUnsupported"));
        }
        decodeBrowserUserControlSnapshot(
          await request("POST", BROWSER_USER_CONTROL_ROUTES.take, passThrough, { tabId }),
        );
      },
      async releaseBrowserControl(tabId) {
        if (!capabilities.includes(BROWSER_USER_CONTROL_CAPABILITY)) {
          throw new Error(currentText().t("error.backend.browserUserControlUnsupported"));
        }
        decodeBrowserUserControlSnapshot(
          await request("POST", BROWSER_USER_CONTROL_ROUTES.release, passThrough, { tabId }),
        );
      },
      async startBrowserTeach(tabId) {
        if (!capabilities.includes(BROWSER_TEACH_CAPABILITY)) {
          throw new Error(currentText().t("error.backend.browserTeachUnsupported"));
        }
        await request("POST", BROWSER_TEACH_ROUTES.start, ignoreResponse, { tabId });
      },
      async stopBrowserTeach(input) {
        if (!capabilities.includes(BROWSER_TEACH_CAPABILITY)) {
          throw new Error(currentText().t("error.backend.browserTeachUnsupported"));
        }
        return decodeBrowserTeachSteps(
          await request("POST", BROWSER_TEACH_ROUTES.stop, passThrough, { tabId: input.tabId, save: input.save }),
        );
      },
      respondToBrowserSecret: (input) =>
        Effect.runPromise(respondToBrowserSecret(request, input).pipe(Effect.mapError((error) => error.cause))),
      respondToTakeover: (input) =>
        Effect.runPromise(respondToBrowserTakeover(request, input).pipe(Effect.mapError((error) => error.cause))),
      getSidebarLayout: readSidebarLayout,
      async mutateSidebarLayout(action) {
        const folders = capabilities.includes(SIDEBAR_FOLDERS_CAPABILITY);
        if (!folders && (action.type === "nest" || (action.type === "create" && action.parentId !== undefined))) {
          throw new Error(currentText().t("error.team.sidebarFoldersUnsupported"));
        }
        const value = await request(
          "POST",
          folders ? SIDEBAR_FOLDERS_ROUTES.actions : TEAM_API_ROUTES.sidebarLayout.actions,
          passThrough,
          { ...action },
        );
        if (!isSidebarLayoutSnapshot(value)) throw new Error(currentText().t("error.remote.invalidData"));
        return value;
      },
      channels: {
        ...channelsApi,
        async listChannels() {
          return withKnownChannelPictures(await channelsApi.listChannels());
        },
        onPictures(listener) {
          pictureListeners.add(listener);
          return () => {
            pictureListeners.delete(listener);
          };
        },
        async readChannel(input) {
          const page = await channelsApi.readChannel(input);
          return {
            ...page,
            channel: await withChannelPicture(page.channel),
            messages: page.messages.map((entry) => {
              const attachments = entry.message.attachments;
              if (!attachments) return entry;
              return {
                ...entry,
                message: {
                  ...entry.message,
                  attachments: attachments.map((attachment) => ({ ...attachment, previewUrl: null })),
                },
              };
            }),
          };
        },
        async channelCommand(command) {
          const channel = await channelsApi.channelCommand(command);
          if (command.type === "send") {
            for (const draftId of command.attachmentDraftIds) completedDraftIds.delete(draftId);
          }
          return withChannelPicture(channel);
        },
        async setChannelImage({ channelId, image }) {
          if (!capabilities.includes(CHANNEL_PICTURE_CAPABILITY)) {
            throw new Error(currentText().t("error.team.channelPictureUnsupported"));
          }
          const path = `${CHANNEL_PICTURE_ROUTES.image}?${new URLSearchParams({ channelId })}`;
          const value = image
            ? await request("PUT", path, passThrough, undefined, {
                name: "channel-image",
                mimeType: image.mimeType,
                base64: bytesToBase64(image.bytes),
              })
            : await request("DELETE", path, passThrough);
          if (!isChannel(value)) throw new Error(currentText().t("error.remote.invalidData"));
          return withChannelPicture(value);
        },
      },
      async currentMemberId() {
        const value = await request("GET", TEAM_API_ROUTES.me, passThrough);
        if (!isDynamicRecord(value)) throw new Error(currentText().t("error.remote.invalidData"));
        return requiredString(value, "id");
      },
      async listHosts() {
        return [pairedHost];
      },
      async leaveHost() {
        throw new Error(currentText().t("server.settings.actionFailed"));
      },
      async previewInvite() {
        throw new Error(currentText().t("server.settings.actionFailed"));
      },
      async acceptInvite() {
        throw new Error(currentText().t("server.settings.actionFailed"));
      },
      async connect(host) {
        if (disposed) throw new Error(currentText().t("webClient.error.connectionClosed"));
        generation += 1;
        connectedHost = host;
        await transport.connect();
        const support = decodeTeamProtocolSupportV9(await request("GET", TEAM_API_ROUTES.compatibility, passThrough));
        const common = highestCommonTeamProtocol(PHONE_PROTOCOL_RANGE, support.protocol);
        if (common === null) {
          const direction = teamProtocolUpdateDirection(PHONE_PROTOCOL_RANGE, support.protocol);
          throw new WebHostIncompatibleError(support, direction ?? "client_update_required");
        }
        negotiatedProtocol = common;
        capabilities = support.capabilities;
        startEventsStream(host.hostId);
        return capabilities;
      },
      async disconnect() {
        closeActiveBrowserView();
        sseStream?.stop();
        sseStream = null;
        generation += 1;
        connectedHost = null;
      },
      async listAgents() {
        return guardedListDecoder(
          isClientAgentSummary,
          "agents",
        )(await request("GET", TEAM_API_ROUTES.agents.all, passThrough));
      },
      async conversation(id, before) {
        if (!capabilities.includes("conversation-pagination")) {
          return decodeWebConversationSnapshot(
            await request("GET", TEAM_API_ROUTES.agent.conversation(id), passThrough),
          );
        }
        const query = new URLSearchParams({ limit: "50", ...(before ? { before } : {}) });
        return decodeWebConversationPage(
          await request("GET", `${TEAM_API_ROUTES.agent.conversationPage(id)}?${query}`, passThrough),
        );
      },
      async conversationAround(id, messageId) {
        if (!capabilities.includes("conversation-pagination")) {
          return decodeWebConversationSnapshot(
            await request("GET", TEAM_API_ROUTES.agent.conversation(id), passThrough),
          );
        }
        const query = new URLSearchParams({ limit: "50", around: messageId });
        return decodeWebConversationPage(
          await request("GET", `${TEAM_API_ROUTES.agent.conversationPage(id)}?${query}`, passThrough),
        );
      },
      async markRead(id, throughMessageId) {
        const value = await request("POST", TEAM_API_ROUTES.agent.conversationRead(id), passThrough, {
          throughMessageId,
        });
        if (!isConversationReadState(value)) throw new Error(currentText().t("error.remote.invalidData"));
        return value;
      },
      async markUnreadFrom(agentId, fromMessageId) {
        if (!capabilities.includes(CONVERSATION_UNREAD_FROM_CAPABILITY)) {
          throw new Error(currentText().t("error.backend.markUnreadRemoteUnsupported"));
        }
        const value = await request("POST", CONVERSATION_UNREAD_FROM_ROUTE, passThrough, { agentId, fromMessageId });
        if (!isConversationReadState(value)) throw new Error(currentText().t("error.remote.invalidData"));
        return value;
      },
      async conversationReads() {
        const value = await request("GET", TEAM_API_ROUTES.agents.conversationReads, passThrough);
        const reads: Record<string, ConversationReadState> = {};
        if (!isDynamicRecord(value)) return reads;
        for (const [agentId, state] of Object.entries(value)) {
          if (isConversationReadState(state)) reads[agentId] = state;
        }
        return reads;
      },
      async deleteMessage(input) {
        if (!capabilities.includes(MESSAGE_DELETE_CAPABILITY)) {
          throw new Error(currentText().t("error.team.messageDeleteUnsupported"));
        }
        if (input.kind === "agent") {
          await request("POST", MESSAGE_DELETE_ROUTES.agent, ignoreResponse, {
            agentId: input.agentId,
            messageId: input.messageId,
          });
        } else {
          await request("POST", MESSAGE_DELETE_ROUTES.channel, ignoreResponse, {
            channelId: input.channelId,
            messageId: input.messageId,
          });
        }
      },
      async compactContext(agentId) {
        if (!capabilities.includes(CONTEXT_COMPACT_CAPABILITY)) {
          throw new Error(currentText().t("error.team.contextCompactUnsupported"));
        }
        await request("POST", CONTEXT_COMPACT_ROUTES.compact, ignoreResponse, { agentId });
      },
      async deleteHistory(input) {
        if (!capabilities.includes(CHAT_HISTORY_CAPABILITY)) {
          throw new Error(currentText().t("error.team.historyDeleteUnsupported"));
        }
        if (input.kind === "agent") {
          await request("POST", CHAT_HISTORY_ROUTES.agentDelete, ignoreResponse, { agentId: input.agentId });
        } else {
          await request("POST", CHAT_HISTORY_ROUTES.channelDelete, ignoreResponse, { channelId: input.channelId });
        }
      },
      async clearChannelContext(channelId) {
        if (!capabilities.includes(CHAT_HISTORY_CAPABILITY)) {
          throw new Error(currentText().t("error.team.channelContextUnsupported"));
        }
        await request("POST", CHAT_HISTORY_ROUTES.channelClear, ignoreResponse, { channelId });
      },
      async compactChannelContext(channelId) {
        if (!capabilities.includes(CHAT_HISTORY_CAPABILITY)) {
          throw new Error(currentText().t("error.team.channelContextUnsupported"));
        }
        await request("POST", CHAT_HISTORY_ROUTES.channelCompact, ignoreResponse, { channelId });
      },
      async listWaits(agentId) {
        if (!capabilities.includes(AGENT_WAITS_CAPABILITY)) {
          throw new Error(currentText().t("error.team.agentWaitsUnsupported"));
        }
        return decodeAgentWaitsResponse(await request("POST", AGENT_WAITS_ROUTES.list, passThrough, { agentId }));
      },
      async listPinnedMessages(agentId) {
        if (!capabilities.includes(MESSAGE_PINS_CAPABILITY)) {
          throw new Error(currentText().t("error.team.messagePinsUnsupported"));
        }
        return decodeMessagePinsResponse(await request("POST", MESSAGE_PINS_ROUTES.list, passThrough, { agentId }));
      },
      async setMessagePinned(input) {
        if (!capabilities.includes(MESSAGE_PINS_CAPABILITY)) {
          throw new Error(currentText().t("error.team.messagePinsUnsupported"));
        }
        return decodeMessagePinsResponse(
          await request("POST", MESSAGE_PINS_ROUTES.set, passThrough, {
            agentId: input.agentId,
            taskId: null,
            messageId: input.messageId,
            pinned: input.pinned,
          }),
        );
      },
      async cancelWait(agentId, waitId) {
        if (!capabilities.includes(AGENT_WAITS_CAPABILITY)) {
          throw new Error(currentText().t("error.team.agentWaitsUnsupported"));
        }
        await request("POST", AGENT_WAITS_ROUTES.cancel, ignoreResponse, { agentId, waitId });
      },
      async focusUse() {
        await request("POST", FOCUS_USE_ROUTES.ping, ignoreResponse, {});
      },
      async send(id, text, attachmentDraftIds, replyToMessageId = null, clientMessageId, selectedKbIds) {
        const result = await request("POST", TEAM_API_ROUTES.agent.messages(id), passThrough, {
          text,
          attachmentDraftIds,
          replyToMessageId,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          ...(clientMessageId ? { clientMessageId } : {}),
          ...(selectedKbIds === undefined || !capabilities.includes(KNOWLEDGE_CAPABILITY) ? {} : { selectedKbIds }),
        });
        if (!isQueuedMessageReceipt(result)) throw new Error(currentText().t("webClient.error.sendUnconfirmed"));
        for (const draftId of attachmentDraftIds) completedDraftIds.delete(draftId);
        return result.deliveries[0]?.id ?? result.messageId;
      },
      stop: (id, turnId) =>
        Effect.runPromise(interruptAgentTurn(request, id, turnId).pipe(Effect.mapError((error) => error.cause))),
      setTyping() {
        // Typing indicators are omitted on the HTTP+SSE mobile link to save battery and bandwidth.
      },
      queue: (id) => request("GET", TEAM_API_ROUTES.agent.queue(id), (value) => queueSnapshot(id, value)),
      editQueue: ({ agentId, ...edit }) =>
        request("POST", TEAM_API_ROUTES.agent.queueEdit(agentId), (value) => queueSnapshot(agentId, value), edit),
      cancelQueued: (input) =>
        Effect.runPromise(cancelQueuedMessage(request, input).pipe(Effect.mapError((error) => error.cause))),
      steerQueued: (input) =>
        Effect.runPromise(steerQueuedMessage(request, input).pipe(Effect.mapError((error) => error.cause))),
      updateQueued: (input) =>
        Effect.runPromise(updateQueuedMessage(request, input).pipe(Effect.mapError((error) => error.cause))),
      reorderQueue: (input) =>
        Effect.runPromise(reorderQueue(request, input).pipe(Effect.mapError((error) => error.cause))),
      async approve(input) {
        await request("POST", TEAM_API_ROUTES.respond.approval, ignoreResponse, { ...input });
      },
      async answer(input) {
        await request("POST", TEAM_API_ROUTES.respond.prompt, ignoreResponse, { ...input });
      },
      async upload(file): Promise<AttachmentSummary> {
        const uploadHostGeneration = generation;
        const currentUpload = ++uploadGeneration;
        const support = {
          eml: capabilities.includes("eml-attachments"),
          media: capabilities.includes("media-attachments"),
          zip: capabilities.includes("zip-attachments"),
          mp4: capabilities.includes("mp4-attachments"),
          svg: capabilities.includes("svg-attachments"),
          anyFile: capabilities.includes("any-file-attachments"),
        };
        if (!support.anyFile) assertSupportedAttachmentName(file.name);
        if (!isSupportedAttachmentNameFor(file.name, support)) {
          throw new Error(currentText().t("webClient.error.fileType"));
        }
        if (file.size > WEB_FILE_BYTES) throw new Error(currentText().t("error.remote.fileTooLarge"));
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (currentUpload !== uploadGeneration || uploadHostGeneration !== generation) {
          throw new Error(currentText().t("webClient.error.uploadCancelled"));
        }
        const mimeType = file.type || "application/octet-stream";
        const value = await Effect.runPromise(
          uploadAttachmentDraft(request, {
            name: file.name,
            mimeType,
            base64: bytesToBase64(bytes),
            maxBytes: WEB_FILE_BYTES,
          }).pipe(Effect.mapError((error) => error.cause)),
        );
        if (currentUpload !== uploadGeneration) {
          if (uploadHostGeneration === generation) {
            await Effect.runPromise(
              discardAttachmentDraft(request, value.id).pipe(Effect.mapError((error) => error.cause)),
            );
          }
          throw new Error(currentText().t("webClient.error.uploadCancelled"));
        }
        completedDraftIds.add(value.id);
        return { ...value, previewUrl: value.kind === "image" ? localDraftPreview(value.id, file) : null };
      },
      async cancelUpload() {
        uploadGeneration += 1;
        activeUploadAbort?.abort();
        activeUploadAbort = null;
      },
      async discard(id) {
        await Effect.runPromise(discardAttachmentDraft(request, id).pipe(Effect.mapError((error) => error.cause)));
        completedDraftIds.delete(id);
        revokeLocalDraftPreviews([id]);
      },
      async download(id) {
        return downloadBinary(TEAM_API_ROUTES.attachment(id), id);
      },
      async sharedFile(path) {
        const query = new URLSearchParams({ path });
        return downloadBinary(`${TEAM_API_ROUTES.sharedFiles}?${query}`, basenameFromPath(path));
      },
      async workspaceFile(agentId, path) {
        const query = new URLSearchParams({ botId: agentId, path });
        return downloadBinary(`${TEAM_API_ROUTES.workspaceFiles}?${query}`, basenameFromPath(path));
      },
      async workspaceDirectory(agentId, path) {
        if (!capabilities.includes(WORKSPACE_DIRECTORY_CAPABILITY)) {
          throw new Error(currentText().t("error.team.workspaceDirectoryUnsupported"));
        }
        return decodeWorkspaceDirectory(
          await request("POST", WORKSPACE_DIRECTORY_ROUTES.list, passThrough, { agentId, path }),
        );
      },
      async knowledgeBlob(docId) {
        if (!capabilities.includes(KNOWLEDGE_CAPABILITY)) {
          throw new Error(currentText().t("webClient.error.requestIncomplete"));
        }
        return downloadBinary(knowledgeDocumentBlobPath(docId), docId);
      },
      routineFlows,
      updateRoutine: agentRoutines.updateRoutine,
      testRoutine: agentRoutines.testRoutine,
      listHiddenAgents: () => runTeamEffect(listHiddenAgents(request).pipe(Effect.mapError((error) => error.cause))),
      setAgentHidden: (input) =>
        runTeamEffect(setAgentHidden(request, input).pipe(Effect.mapError((error) => error.cause))),
      async listAgentColors() {
        if (!capabilities.includes(AGENT_COLORS_CAPABILITY)) return { agents: [] };
        return runTeamEffect(readAgentColors(request).pipe(Effect.mapError((error) => error.cause)));
      },
      listChatColors,
      sidebarPins: {
        read: () => runTeamEffect(readSidebarPins(request).pipe(Effect.mapError((error) => error.cause))),
        set: (items) => runTeamEffect(setSidebarPins(request, items).pipe(Effect.mapError((error) => error.cause))),
        seed: (items) => runTeamEffect(seedSidebarPins(request, items).pipe(Effect.mapError((error) => error.cause))),
      },
      async listAgentNotificationLevels() {
        if (!capabilities.includes(AGENT_NOTIFICATION_LEVELS_CAPABILITY)) return { server: null, agents: [] };
        return runTeamEffect(listAgentNotificationLevels(request).pipe(Effect.mapError((error) => error.cause)));
      },
      async setAgentNotificationLevel(input) {
        if (!capabilities.includes(AGENT_NOTIFICATION_LEVELS_CAPABILITY)) {
          throw new Error(currentText().t("error.team.agentNotificationLevelsUnsupported"));
        }
        return runTeamEffect(setAgentNotificationLevel(request, input).pipe(Effect.mapError((error) => error.cause)));
      },
      async notificationSettings() {
        const [agents, levels] = await Promise.all([
          guardedListDecoder(
            isClientAgentSummary,
            "agents",
          )(await request("GET", TEAM_API_ROUTES.agents.all, passThrough)),
          capabilities.includes(AGENT_NOTIFICATION_LEVELS_CAPABILITY)
            ? runTeamEffect(listAgentNotificationLevels(request).pipe(Effect.mapError((error) => error.cause)))
            : null,
        ]);
        return { agents, levels };
      },
      async setHostAgentNotificationLevel(_hostId, input) {
        if (!capabilities.includes(AGENT_NOTIFICATION_LEVELS_CAPABILITY)) {
          throw new Error(currentText().t("error.team.agentNotificationLevelsUnsupported"));
        }
        return runTeamEffect(setAgentNotificationLevel(request, input).pipe(Effect.mapError((error) => error.cause)));
      },
      async setOwnServerNotificationLevel(_hostId, level) {
        if (!capabilities.includes(AGENT_NOTIFICATION_LEVELS_CAPABILITY)) {
          throw new Error(currentText().t("error.team.agentNotificationLevelsUnsupported"));
        }
        return runTeamEffect(
          setOwnServerNotificationLevel(request, level).pipe(Effect.mapError((error) => error.cause)),
        );
      },
      async react(input) {
        await request("POST", TEAM_API_ROUTES.agent.reactions(input.agentId), ignoreResponse, {
          messageId: input.messageId,
          emoji: input.emoji,
        });
      },
      async setAvatar(agentId, image) {
        if (!image) {
          await request("DELETE", TEAM_API_ROUTES.agent.avatar(agentId), ignoreResponse);
          return;
        }
        await request("PUT", TEAM_API_ROUTES.agent.avatar(agentId), ignoreResponse, undefined, {
          name: "avatar",
          mimeType: image.mimeType,
          base64: bytesToBase64(image.bytes),
        });
      },
      async agentAvatar(agentId, avatarUrl) {
        const version = new URL(avatarUrl).searchParams.get("v");
        if (!version) throw new Error(currentText().t("error.remote.invalidData"));
        const file = await downloadBinary(
          `${TEAM_API_ROUTES.agent.avatar(agentId)}?${new URLSearchParams({ v: version })}`,
          `${agentId}.png`,
        );
        if (!isAvatarMimeType(file.mimeType)) throw new Error(currentText().t("error.remote.invalidData"));
        return `data:${file.mimeType};base64,${file.base64}`;
      },
      async models() {
        const models = guardedListDecoder(
          isClientAgentModelOption,
          "models",
        )(await request("GET", TEAM_API_ROUTES.agents.models, passThrough));
        const [fast, listings] = await Promise.all([
          capabilities.includes(AGENT_SPEED_CAPABILITY)
            ? request("POST", AGENT_SPEED_ROUTES.models, decodeAgentFastModels, {}).catch(() => [])
            : capabilities.includes(AGENT_FAST_MODE_CAPABILITY)
              ? request("POST", AGENT_FAST_MODE_ROUTES.models, decodeAgentFastModels, {}).catch(() => [])
              : [],
          capabilities.includes(MODEL_VISIBILITY_CAPABILITY)
            ? request("POST", MODEL_VISIBILITY_ROUTES.listing, decodeAgentModelListings, {}).catch(() => [])
            : [],
        ]);
        return withModelListings(withFastServiceTiers(models, fast), listings);
      },
      async status(): Promise<AgentStatus> {
        const value = await request("GET", TEAM_API_ROUTES.agents.status, passThrough);
        if (!isAgentStatus(value)) throw new Error(currentText().t("error.remote.invalidData"));
        return value;
      },
      async accountUsage(): Promise<AccountUsage> {
        const value = await request("GET", TEAM_API_ROUTES.agents.usage, passThrough);
        if (!isAccountUsage(value)) throw new Error(currentText().t("error.remote.invalidData"));
        return value;
      },
      async createAgent(input) {
        const { avatarColor, providerAccountId, ...profile } = input;
        const value = await request("POST", TEAM_API_ROUTES.agents.all, passThrough, { ...profile });
        if (!isClientAgentSummary(value)) throw new Error(currentText().t("error.remote.invalidData"));
        const agent = await withCreatedAgentAccount(value, providerAccountId);
        if (!avatarColor || !capabilities.includes(AGENT_COLORS_CAPABILITY)) return agent;
        const colored = await runTeamEffect(
          setAgentColor(request, { agentId: agent.id, color: avatarColor }).pipe(
            Effect.mapError((error) => error.cause),
          ),
        ).then(
          (colors) => colors.agents.some((entry) => entry.agentId === agent.id),
          () => false,
        );
        return colored ? { ...agent, avatarColor } : agent;
      },
      async duplicateAgent(agentId) {
        if (!capabilities.includes("agent-duplication")) {
          throw new Error(currentText().t("webClient.error.duplication"));
        }
        const operationKey = `${credentials.hostId}\0${agentId}`;
        const operationId = duplicateOperationIds.get(operationKey) ?? crypto.randomUUID();
        duplicateOperationIds.set(operationKey, operationId);
        const value = await request(
          "POST",
          TEAM_API_ROUTES.agent.duplicate(agentId),
          (raw) => {
            if (!isDynamicRecord(raw) || !isClientAgentSummary(raw.agent) || !isSidebarLayoutSnapshot(raw.layout)) {
              throw new Error(currentText().t("error.remote.invalidData"));
            }
            return { agent: raw.agent, layout: raw.layout };
          },
          { operationId },
        );
        duplicateOperationIds.delete(operationKey);
        const layout = capabilities.includes(SIDEBAR_FOLDERS_CAPABILITY)
          ? await readSidebarLayout().catch(() => value.layout)
          : value.layout;
        return { agent: value.agent, layout } satisfies DuplicateAgentResult;
      },
      async updateAgent(input) {
        if (input.leaveUsageLimit !== undefined) {
          const { agentId, provider, model, reasoningEffort, providerAccountId } = input;
          if (
            input.leaveUsageLimit !== true ||
            provider === undefined ||
            model === undefined ||
            reasoningEffort === undefined ||
            !capabilities.includes(AGENT_USAGE_LIMIT_CAPABILITY) ||
            Object.entries(input).some(([key, value]) => value !== undefined && !USAGE_LIMIT_MOVE_FIELDS.has(key))
          )
            throw new Error(currentText().t("error.team.usageLimitUnsupported"));
          await request("POST", AGENT_USAGE_LIMIT_ROUTES.switch, ignoreResponse, {
            agentId,
            provider,
            model,
            reasoningEffort,
            ...(providerAccountId ? { providerAccountId } : {}),
          });
          return;
        }
        const {
          providerAccountId,
          backupModels: _backupModels,
          leaveUsageLimit: _leaveUsageLimit,
          avatarColor,
          chatColor,
          ...fields
        } = input;
        if (providerAccountId !== undefined && !capabilities.includes(PROVIDER_ACCOUNTS_CAPABILITY)) {
          throw new Error(currentText().t("error.team.providersUnsupported"));
        }
        const chatColors = capabilities.includes(CHAT_COLORS_CAPABILITY);
        if (
          chatColor !== undefined &&
          !chatColors &&
          Object.entries(input).every(([key, value]) => key === "agentId" || key === "chatColor" || value === undefined)
        )
          throw new Error(currentText().t("error.team.chatColorsUnsupported"));
        if (chatColors && chatColor !== undefined) {
          await runTeamEffect(
            setAgentChatColor(request, { agentId: input.agentId, color: chatColor }).pipe(
              Effect.mapError((error) => error.cause),
            ),
          );
        }
        const colors = capabilities.includes(AGENT_COLORS_CAPABILITY);
        const { avatarHue: _avatarHue, ...withoutHue } = fields;
        const profile = colors && avatarColor ? withoutHue : fields;
        if (colors && avatarColor !== undefined) {
          await runTeamEffect(
            setAgentColor(request, { agentId: input.agentId, color: avatarColor }).pipe(
              Effect.mapError((error) => error.cause),
            ),
          );
        }
        const colourRouted = (chatColors && chatColor !== undefined) || (colors && avatarColor !== undefined);
        if (!colourRouted || Object.entries(profile).some(([key, value]) => key !== "agentId" && value !== undefined)) {
          await request("PATCH", TEAM_API_ROUTES.agent.one(input.agentId), ignoreResponse, { ...profile });
        }
        if (providerAccountId === undefined) return;
        await runTeamEffect(
          setAgentProviderAccount(request, { agentId: input.agentId, accountId: providerAccountId }).pipe(
            Effect.mapError((error) => error.cause),
          ),
        );
      },
      async deleteAgent(agentId) {
        if (connectedHost && !canAdministerServer(connectedHost.role)) {
          throw new Error(currentText().t("error.team.membersCannotDeleteAgents"));
        }
        await Effect.runPromise(deleteAgent(request, agentId).pipe(Effect.mapError((error) => error.cause)));
      },
      async search(agentId, query, cursor) {
        const params = new URLSearchParams({
          ...(agentId ? { botId: agentId } : {}),
          q: query,
          limit: "50",
          ...(cursor ? { cursor } : {}),
        });
        const value = await request("GET", `${TEAM_API_ROUTES.messages.search}?${params}`, passThrough);
        if (
          !isDynamicRecord(value) ||
          !Array.isArray(value.results) ||
          typeof value.total !== "number" ||
          (value.nextCursor !== null && typeof value.nextCursor !== "string")
        )
          throw new Error(currentText().t("error.remote.invalidData"));
        const results = value.results.map((item) => {
          if (!isDynamicRecord(item) || typeof item.agentId !== "string" || !isConversationMessage(item.message))
            throw new Error(currentText().t("error.remote.invalidData"));
          return { agentId: item.agentId, message: item.message };
        });
        return { results, total: value.total, nextCursor: value.nextCursor };
      },
      async searchFiles(query, cursor) {
        if (!capabilities.includes(CONVERSATION_FILE_SEARCH_CAPABILITY)) {
          throw new Error(currentText().t("error.team.conversationFileSearchUnsupported"));
        }
        return request("POST", CONVERSATION_FILE_SEARCH_ROUTES.search, decodeConversationFileSearchResponse, {
          query,
          cursor: cursor ?? null,
          limit: CONVERSATION_FILE_SEARCH_PAGE_LIMIT,
        });
      },
      async dispose() {
        closeActiveBrowserView();
        await discardCompletedDrafts();
        sseStream?.stop();
        sseStream = null;
        activeUploadAbort?.abort();
        activeUploadAbort = null;
        viewListeners.clear();
        disposed = true;
        generation += 1;
        connectedHost = null;
        duplicateOperationIds.clear();
        revokeLocalDraftPreviews([...localDraftPreviews.keys()]);
      },
    };
  };
}
