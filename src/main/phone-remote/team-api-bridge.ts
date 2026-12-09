import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { TEAM_API_ROUTES } from "@crewbot/contracts/team-api-routes";
import { TEAM_CURRENT_CAPABILITIES } from "@crewbot/contracts/team-protocol/current";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_CAPABILITIES_HEADER,
  TEAM_PROTOCOL_V1_WEBSOCKET,
  TEAM_PROTOCOL_VERSION_HEADER,
} from "@crewbot/contracts/team-protocol/v1";
import { TEAM_PROTOCOL_V9 } from "@crewbot/contracts/team-protocol/v9";
import { createCrewBotLogger, toLogValue } from "@crewbot/logging";
import type { StreamHttpRequest } from "@crewbot/phone-e2e";
import type * as Ws from "ws";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ApplicationServices } from "../application-services";
import { TeamApiServer } from "../team-api-server";
import { TeamStore } from "../team-store";

const logger = createCrewBotLogger("phone-remote-bridge");
const requireModule = createRequire(import.meta.url);
const wsModule: typeof Ws = requireModule(join(dirname(requireModule.resolve("ws/package.json")), "index.js"));

const LOCAL_TEAM_STORE_FILE = "phone-remote-team-store.json";
const OWNER_SESSION_ID = "phone-remote-owner";
const OWNER_SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1_000;
const SSE_KEEPALIVE_INTERVAL_MS = 20_000;
const STRIPPED_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "authorization",
  "cookie",
  "origin",
  "upgrade",
  "keep-alive",
]);
const STRIPPED_RESPONSE_HEADERS = new Set(["connection", "transfer-encoding", "keep-alive"]);

export interface ResolvedTeamApiUpstream {
  readonly baseUrl: string;
  readonly wsBaseUrl: string;
  readonly ownerToken: string;
  readonly serverId: string;
  readonly ownerAccountId: string;
  readonly appVersion: string;
}

export interface TeamApiUpstream {
  resolve(): Promise<ResolvedTeamApiUpstream | null>;
  stop?(): Promise<void>;
}

export interface DesktopTeamBridgeServices {
  readonly dataDir: string;
  readonly appVersion: string;
  readonly hostName: () => string;
  readonly services: Pick<
    ApplicationServices,
    | "service"
    | "sidebarLayout"
    | "mailbox"
    | "browser"
    | "skills"
    | "events"
    | "storageUsage"
    | "libraryFoldersService"
    | "knowledge"
    | "browserProfiles"
    | "vault"
    | "agentInitialization"
    | "teamStore"
    | "agentAccess"
    | "serverAudit"
    | "machineAlerts"
    | "routineFlows"
    | "workflows"
    | "workflowGitHub"
  >;
}

/**
 * In-process loopback bridge to the real `TeamApiServer`.
 * Runs with a dedicated local-owner `TeamStore` so Phone Remote works identically both when signed in
 * and in 100% offline local mode, without duplicating any Agent/Channel/Approval/Library business logic.
 */
export function createDesktopTeamApiUpstream(options: DesktopTeamBridgeServices): TeamApiUpstream {
  const localStore = new TeamStore(join(options.dataDir, LOCAL_TEAM_STORE_FILE));
  const { services } = options;
  const apiServer = new TeamApiServer({
    appVersion: options.appVersion,
    store: localStore,
    agents: services.service,
    agentsReady: () => services.agentInitialization.awaitRoster(),
    channels: services.service.channels,
    skills: services.skills,
    sidebarLayout: services.sidebarLayout,
    mailbox: services.mailbox,
    browser: services.browser,
    storage: services.storageUsage,
    libraryFolders: services.libraryFoldersService,
    knowledge: services.knowledge,
    browserProfiles: services.browserProfiles,
    vault: services.vault,
    events: services.events,
    hiddenAgents: services.service,
    agentAccess: services.agentAccess,
    serverAudit: services.serverAudit,
    machine: services.machineAlerts,
    routineFlows: services.routineFlows,
    workflows: {
      ...services.workflows,
      rotateWorkflowSecret: (input) => services.events.rotateWorkflowSecret(input),
      github: services.workflowGitHub,
    },
  });

  let startPromise: Promise<number> | null = null;
  let ownerToken: string | null = null;
  let ownerTokenExpiresAt = 0;

  async function ensureStarted(): Promise<number> {
    if (apiServer.port !== null) return apiServer.port;
    if (!startPromise) {
      startPromise = (async () => {
        await runCauseEffect(localStore.initialize());
        if (!localStore.configured) {
          const password = randomBytes(24).toString("base64url");
          await runCauseEffect(localStore.configure(options.hostName(), "owner", password));
        }
        return runCauseEffect(apiServer.start());
      })().catch((error) => {
        startPromise = null;
        throw error;
      });
    }
    return startPromise;
  }

  function ensureOwnerToken(): { token: string; serverId: string; ownerAccountId: string } {
    const identity = localStore.getIdentity();
    const ownerMemberId = localStore.getOwnerMemberId();
    if (!identity || !ownerMemberId) {
      throw new Error("Local TeamStore owner identity is unavailable.");
    }
    const cloudIdentity = services.teamStore.getIdentity();
    const cloudOwner = services.teamStore.getOwnerAnalyticsIdentity();
    if (!ownerToken || ownerTokenExpiresAt - Date.now() < 60_000 || !localStore.authenticateSession(ownerToken)) {
      const expiresAt = Date.now() + OWNER_SESSION_TTL_MS;
      const session = localStore.openRemoteSession({
        sessionId: OWNER_SESSION_ID,
        membershipId: ownerMemberId,
        userId: cloudOwner?.id ?? ownerMemberId,
        role: "owner",
        expiresAt,
      });
      ownerToken = session.sessionToken;
      ownerTokenExpiresAt = expiresAt;
    }
    return {
      token: ownerToken,
      serverId: cloudIdentity?.serverId ?? identity.serverId,
      ownerAccountId: cloudOwner?.id ?? ownerMemberId,
    };
  }

  return {
    async resolve(): Promise<ResolvedTeamApiUpstream | null> {
      try {
        const port = await ensureStarted();
        const { token, serverId, ownerAccountId } = ensureOwnerToken();
        return {
          baseUrl: `http://127.0.0.1:${port}`,
          wsBaseUrl: `ws://127.0.0.1:${port}`,
          ownerToken: token,
          serverId,
          ownerAccountId,
          appVersion: options.appVersion,
        };
      } catch (error) {
        logger.error("Failed to resolve TeamApiServer bridge:", toLogValue(error));
        return null;
      }
    },
    async stop(): Promise<void> {
      startPromise = null;
      ownerToken = null;
      ownerTokenExpiresAt = 0;
      await runCauseEffect(apiServer.stop()).catch((error) => {
        logger.warn("Error stopping Phone Remote TeamApiServer bridge:", toLogValue(error));
      });
    },
  };
}

/** Forwards an authenticated phone HTTP request to the local `TeamApiServer` using the trusted owner token. */
export async function proxyTeamHttpRequest(
  upstream: TeamApiUpstream,
  request: Pick<StreamHttpRequest, "method" | "path" | "headers" | "body" | "signal">,
): Promise<Response> {
  const target = await upstream.resolve();
  if (!target) {
    return new Response(JSON.stringify({ error: "team_api_unavailable" }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const forwardedHeaders = new Headers();
  for (const [name, value] of request.headers) {
    if (STRIPPED_REQUEST_HEADERS.has(name.toLowerCase())) continue;
    forwardedHeaders.set(name, value);
  }
  forwardedHeaders.set("authorization", `Bearer ${target.ownerToken}`);
  if (!forwardedHeaders.has(TEAM_PROTOCOL_VERSION_HEADER)) {
    forwardedHeaders.set(TEAM_PROTOCOL_VERSION_HEADER, String(TEAM_PROTOCOL_V9));
  }
  if (!forwardedHeaders.has(TEAM_CAPABILITIES_HEADER)) {
    forwardedHeaders.set(TEAM_CAPABILITIES_HEADER, TEAM_CURRENT_CAPABILITIES.join(","));
  }
  if (!forwardedHeaders.has(TEAM_APP_VERSION_HEADER)) {
    forwardedHeaders.set(TEAM_APP_VERSION_HEADER, target.appVersion);
  }

  const targetUrl = `${target.baseUrl}${request.path.startsWith("/") ? request.path : `/${request.path}`}`;
  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD" && request.body !== null && request.body.byteLength > 0;

  try {
    const upstreamResponse = await fetch(targetUrl, {
      method,
      headers: forwardedHeaders,
      body: hasBody ? request.body : undefined,
      signal: request.signal,
    });
    const outHeaders = new Headers();
    for (const [name, value] of upstreamResponse.headers) {
      if (STRIPPED_RESPONSE_HEADERS.has(name.toLowerCase())) continue;
      outHeaders.append(name, value);
    }
    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: outHeaders,
    });
  } catch (error) {
    if (request.signal.aborted) {
      return new Response(null, { status: 499 });
    }
    logger.warn("TeamApiServer proxy request failed:", toLogValue(error));
    return new Response(JSON.stringify({ error: "upstream_request_failed" }), {
      status: 502,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
}

/**
 * Bridges `TeamApiServer`'s `/v1/events` WebSocket into a live HTTP Server-Sent Events (`text/event-stream`)
 * response that streams seamlessly over both LAN HTTP and Noise+Yamux E2EE Relay tunnels.
 */
export async function openTeamEventsSseStream(upstream: TeamApiUpstream, signal: AbortSignal): Promise<Response> {
  const target = await upstream.resolve();
  if (!target) {
    return new Response(JSON.stringify({ error: "team_api_unavailable" }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const encoder = new TextEncoder();
  const wsUrl = `${target.wsBaseUrl}${TEAM_API_ROUTES.events}`;
  const protocols = [TEAM_PROTOCOL_V1_WEBSOCKET, `crewbot-token.${target.ownerToken}`];

  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      const socket = new wsModule.WebSocket(wsUrl, protocols);
      let closed = false;
      const keepalive = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          cleanup();
        }
      }, SSE_KEEPALIVE_INTERVAL_MS);
      keepalive.unref?.();

      const cleanup = (): void => {
        if (closed) return;
        closed = true;
        clearInterval(keepalive);
        signal.removeEventListener("abort", cleanup);
        if (socket.readyState === wsModule.WebSocket.OPEN || socket.readyState === wsModule.WebSocket.CONNECTING) {
          try {
            socket.close(1000);
          } catch {
            socket.terminate();
          }
        }
        try {
          controller.close();
        } catch {
          // Stream already closed or cancelled.
        }
      };

      signal.addEventListener("abort", cleanup, { once: true });

      socket.on("open", () => {
        if (closed) {
          cleanup();
          return;
        }
        try {
          socket.send(
            JSON.stringify({
              type: "agent-event-scope",
              includeConversations: true,
              capabilities: [...TEAM_CURRENT_CAPABILITIES],
            }),
          );
          controller.enqueue(encoder.encode(": connected\n\n"));
        } catch {
          cleanup();
        }
      });

      socket.on("message", (raw, isBinary) => {
        if (closed || isBinary) return;
        const text = Buffer.isBuffer(raw)
          ? raw.toString("utf8")
          : Array.isArray(raw)
            ? Buffer.concat(raw).toString("utf8")
            : Buffer.from(raw).toString("utf8");
        try {
          controller.enqueue(encoder.encode(`data: ${text}\n\n`));
        } catch {
          cleanup();
        }
      });

      socket.on("close", cleanup);
      socket.on("error", cleanup);
    },
    cancel() {
      // Upstream WebSocket cleanup runs via abort signal when stream closes.
    },
  });

  return new Response(readable, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
