import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import type { Duplex } from "node:stream";
import { b64u, CREWBOT_RELAY_SUBPROTOCOL, E2E_CLOSE, fromB64u, HOST_ID_BYTES } from "@crewbot/phone-e2e";
import { type RawData, WebSocket, WebSocketServer } from "ws";
import { DEFAULT_PAIR_LOOKUP_RATE_LIMIT_PER_MIN, PairLookupRegistry, RELAY_PAIR_LOOKUP_PATH } from "./pair-lookup";
import { DEFAULT_RELAY_PUSH_HEARTBEAT_MS, RELAY_PUSH_STREAM_PATH, RelayPushStreamHub } from "./push-stream";
import { serveStaticWebClient } from "./static-host";

export const PHONE_RELAY_SERVICE_NAME = "crewbot-phone-relay";
export const PHONE_RELAY_VERSION = "1.0.0";

const MAX_PAYLOAD_BYTES = 70_000;
const MAX_FIRST_MESSAGE_BYTES = 4_096;
const MAX_CONTROL_MESSAGE_BYTES = 32_768;
const FIRST_MESSAGE_TIMEOUT_MS = 5_000;
const MAX_ADMISSIONS_PER_HOST = 32;
const BACKPRESSURE_HIGH_BYTES = 1024 * 1024;
const ADMISSION_BYTES = 32;
const B64U_HASH_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface PhoneRelayServerOptions {
  /** Listening host interface (defaults to `"127.0.0.1"`). */
  host?: string;
  /** Listening TCP port (`0` picks an ephemeral port; defaults to `8787`). */
  port?: number;
  /** Shared secret required on `/v1/host` and `/v1/host/data`. Empty string allows unauthenticated dev mode only when explicitly opted in. */
  authSecret: string;
  /** Node label returned in `/healthz` and host `hello` frames. */
  nodeName?: string;
  /** Optional directory containing built web client (`mobile-pwa`) static assets for SPA hosting. */
  webClientDir?: string | null;
  /** Backward-compatible alias for `webClientDir`. */
  mobilePwaDir?: string | null;
  /** Maximum `POST /api/phone-remote/pair-lookup` requests per IP per minute (default 5). */
  pairLookupRateLimitPerMinute?: number;
  /** Optional clock override for deterministic unit tests. */
  now?: () => number;
  /** Global maximum open WebSocket connections (default 20_000). */
  maxConnections?: number;
  /** Maximum concurrent registered desktop hosts (default 2_000). */
  maxHosts?: number;
  /** Maximum concurrent active spliced tunnels across all hosts (default 10_000). */
  maxTunnels?: number;
  /** Maximum concurrent active spliced tunnels per desktop host (default 16). */
  maxTunnelsPerHost?: number;
  /** Milliseconds before an unclaimed phone tunnel times out with `4408` (default 10_000). */
  unclaimedTunnelTimeoutMs?: number;
  /** Maximum new connections per IP per minute (default 120). */
  rateLimitPerMinute?: number;
  /** Maximum simultaneous open sockets per IP (default 128). */
  maxSocketsPerIp?: number;
  /** WebSocket keepalive ping interval in ms (default 20_000; set `0` to disable in unit tests). */
  pingIntervalMs?: number;
  /** SSE comment heartbeat (`: ping\n\n`) interval in ms for `/api/phone-remote/push-stream` (default 45_000; `0` disables). */
  pushHeartbeatMs?: number;
  /** Optional structured log callback. */
  log?: (message: string) => void;
}

export interface PhoneRelayStats {
  ok: true;
  service: typeof PHONE_RELAY_SERVICE_NAME;
  version: string;
  node: string;
  hosts: number;
  tunnels: number;
  connections: number;
}

export interface PhoneRelayServer {
  readonly port: number;
  readonly host: string;
  readonly url: string;
  readonly wsUrl: string;
  stats(): PhoneRelayStats;
  close(): Promise<void>;
}

interface PendingTunnel {
  sid: string;
  phone: WebSocket;
  admHash: string;
  createdAt: number;
  timer: ReturnType<typeof setTimeout>;
}

interface ActiveTunnel {
  phone: WebSocket;
  data: WebSocket;
  admHash: string;
}

interface RegisteredHost {
  hostId: string;
  control: WebSocket;
  admissionSet: Set<string>;
  pending: Map<string, PendingTunnel>;
  tunnels: Set<ActiveTunnel>;
}

interface IpRateState {
  windowStart: number;
  count: number;
  openSockets: number;
}

interface ControlPacket {
  readonly [key: string]: unknown;
}

function isControlPacket(value: unknown): value is ControlPacket {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonPacket(raw: Buffer): ControlPacket | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
  return isControlPacket(parsed) ? parsed : null;
}

function rawDataToBuffer(raw: RawData): Buffer {
  if (Buffer.isBuffer(raw)) return raw;
  if (Array.isArray(raw)) return Buffer.concat(raw);
  return Buffer.from(raw);
}

function sha256Digest(value: string | Uint8Array): Buffer {
  return createHash("sha256").update(value).digest();
}

function safeSecretEqual(supplied: string, expected: string): boolean {
  if (expected.length === 0) return false;
  return timingSafeEqual(sha256Digest(supplied), sha256Digest(expected));
}

function clientIpOf(request: IncomingMessage): string {
  const forwarded = request.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim().length > 0) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.socket.remoteAddress ?? "unknown";
}

function sendJson(response: ServerResponse, status: number, payload: PhoneRelayStats | { error: string }): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(body);
}

function safeCloseSocket(socket: WebSocket, code: number, reason = ""): void {
  if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
    try {
      socket.close(code, reason);
    } catch {
      socket.terminate();
    }
  }
}

function forwardCloseCode(code: number): number {
  return code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
}

/**
 * Creates and starts a standalone zero-knowledge blind phone relay server.
 * The relay NEVER holds private keys or decrypts application traffic; it authenticates desktop hosts
 * via `authSecret`, checks hashed phone admission tokens, and splices binary encrypted WebSocket frames.
 */
export async function createPhoneRelayServer(options: PhoneRelayServerOptions): Promise<PhoneRelayServer> {
  const listenHost = options.host ?? "127.0.0.1";
  const listenPort = options.port ?? 8787;
  const nodeName = options.nodeName ?? "crewbot-relay";
  const maxConnections = options.maxConnections ?? 20_000;
  const maxHosts = options.maxHosts ?? 2_000;
  const maxTunnels = options.maxTunnels ?? 10_000;
  const maxTunnelsPerHost = options.maxTunnelsPerHost ?? 16;
  const unclaimedTunnelTimeoutMs = options.unclaimedTunnelTimeoutMs ?? 10_000;
  const rateLimitPerMinute = options.rateLimitPerMinute ?? 120;
  const maxSocketsPerIp = options.maxSocketsPerIp ?? 128;
  const pingIntervalMs = options.pingIntervalMs ?? 20_000;
  const pushHeartbeatMs = options.pushHeartbeatMs ?? DEFAULT_RELAY_PUSH_HEARTBEAT_MS;
  const rawWebClientDir = options.webClientDir ?? options.mobilePwaDir ?? null;
  const webClientDir = rawWebClientDir ? resolve(rawWebClientDir) : null;
  const log = options.log ?? (() => undefined);

  const hosts = new Map<string, RegisteredHost>();
  const pushHub = new RelayPushStreamHub({
    heartbeatMs: pushHeartbeatMs,
    ...(options.now ? { now: options.now } : {}),
  });
  const pairLookup = new PairLookupRegistry({
    rateLimitPerMinute: options.pairLookupRateLimitPerMinute ?? DEFAULT_PAIR_LOOKUP_RATE_LIMIT_PER_MIN,
    isHostOnline: (hostId) => hosts.has(hostId),
    ...(options.now ? { now: options.now } : {}),
  });
  const ipRates = new Map<string, IpRateState>();
  const aliveSockets = new WeakSet<WebSocket>();
  let totalTunnels = 0;
  let closing = false;

  const getStats = (): PhoneRelayStats => ({
    ok: true,
    service: PHONE_RELAY_SERVICE_NAME,
    version: PHONE_RELAY_VERSION,
    node: nodeName,
    hosts: hosts.size,
    tunnels: totalTunnels,
    connections: wss.clients.size,
  });

  const consumeIpRate = (ip: string): "ok" | "rate_limited" => {
    const now = Date.now();
    let entry = ipRates.get(ip);
    if (!entry || now - entry.windowStart >= 60_000) {
      entry = { windowStart: now, count: 0, openSockets: entry?.openSockets ?? 0 };
      ipRates.set(ip, entry);
    }
    if (entry.count >= rateLimitPerMinute || entry.openSockets >= maxSocketsPerIp) {
      return "rate_limited";
    }
    entry.count += 1;
    return "ok";
  };

  const trackOpenSocket = (ip: string, socket: WebSocket): void => {
    aliveSockets.add(socket);
    const entry = ipRates.get(ip) ?? { windowStart: Date.now(), count: 1, openSockets: 0 };
    entry.openSockets += 1;
    ipRates.set(ip, entry);
    socket.on("pong", () => {
      aliveSockets.add(socket);
    });
    socket.once("close", () => {
      const current = ipRates.get(ip);
      if (!current) return;
      current.openSockets = Math.max(0, current.openSockets - 1);
      if (current.openSockets === 0 && Date.now() - current.windowStart >= 60_000) {
        ipRates.delete(ip);
      }
    });
  };

  const server: Server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://relay.local");
      if (url.pathname === "/healthz" && (request.method === "GET" || request.method === "HEAD")) {
        if (request.method === "HEAD") {
          response.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          response.end();
          return;
        }
        sendJson(response, 200, getStats());
        return;
      }
      if (url.pathname === RELAY_PUSH_STREAM_PATH) {
        pushHub.handleHttpRequest(request, response, url);
        return;
      }
      if (url.pathname === RELAY_PAIR_LOOKUP_PATH) {
        await pairLookup.handleHttpRequest(request, response, clientIpOf(request));
        return;
      }
      if (webClientDir && !url.pathname.startsWith("/v1/") && !url.pathname.startsWith("/api/")) {
        const served = await serveStaticWebClient(request, response, webClientDir, url.pathname);
        if (served) return;
      }
      sendJson(response, 404, { error: "not_found" });
    })().catch(() => {
      if (!response.headersSent) sendJson(response, 500, { error: "internal_error" });
      else response.end();
    });
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PAYLOAD_BYTES,
    handleProtocols: (protocols) => (protocols.has(CREWBOT_RELAY_SUBPROTOCOL) ? CREWBOT_RELAY_SUBPROTOCOL : false),
  });

  const awaitFirstTextMessage = (socket: WebSocket, onPacket: (packet: ControlPacket) => void): void => {
    const timer = setTimeout(
      () => safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "auth_timeout"),
      FIRST_MESSAGE_TIMEOUT_MS,
    );
    timer.unref?.();
    const onMessage = (raw: RawData, isBinary: boolean): void => {
      clearTimeout(timer);
      const buf = rawDataToBuffer(raw);
      if (isBinary || buf.byteLength > MAX_FIRST_MESSAGE_BYTES) {
        safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "bad_first_message");
        return;
      }
      const packet = parseJsonPacket(buf);
      if (!packet) {
        safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "bad_json");
        return;
      }
      onPacket(packet);
    };
    socket.once("message", onMessage);
    socket.once("close", () => clearTimeout(timer));
  };

  const spliceTunnel = (host: RegisteredHost, phone: WebSocket, data: WebSocket, admHash: string): void => {
    const tunnel: ActiveTunnel = { phone, data, admHash };
    host.tunnels.add(tunnel);
    totalTunnels += 1;
    let closed = false;

    const pipe = (source: WebSocket, target: WebSocket): void => {
      source.on("message", (raw, isBinary) => {
        if (!isBinary) {
          safeCloseSocket(source, E2E_CLOSE.relayBadMessage, "binary_required");
          return;
        }
        if (target.readyState !== WebSocket.OPEN) return;
        if (target.bufferedAmount > BACKPRESSURE_HIGH_BYTES) {
          safeCloseSocket(source, E2E_CLOSE.relayRateLimited, "backpressure_exceeded");
          return;
        }
        target.send(rawDataToBuffer(raw), { binary: true });
      });
    };

    const cleanup = (other: WebSocket) => (code: number) => {
      if (closed) return;
      closed = true;
      host.tunnels.delete(tunnel);
      totalTunnels = Math.max(0, totalTunnels - 1);
      safeCloseSocket(other, forwardCloseCode(code));
    };

    pipe(phone, data);
    pipe(data, phone);
    phone.once("close", cleanup(data));
    data.once("close", cleanup(phone));
    phone.on("error", () => safeCloseSocket(data, E2E_CLOSE.normal));
    data.on("error", () => safeCloseSocket(phone, E2E_CLOSE.normal));

    if (phone.readyState === WebSocket.OPEN) {
      phone.send(JSON.stringify({ t: "ready" }));
    } else {
      cleanup(data)(E2E_CLOSE.normal);
    }
  };

  const handleHostControl = (socket: WebSocket): void => {
    awaitFirstTextMessage(socket, (packet) => {
      if (
        packet.t !== "auth" ||
        packet.v !== 1 ||
        typeof packet.hostId !== "string" ||
        typeof packet.secret !== "string"
      ) {
        safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "invalid_auth_packet");
        return;
      }
      if (!safeSecretEqual(packet.secret, options.authSecret)) {
        safeCloseSocket(socket, E2E_CLOSE.relayAuthFailed, "invalid_secret");
        return;
      }
      const hostIdBytes = fromB64u(packet.hostId);
      if (!hostIdBytes || hostIdBytes.length !== HOST_ID_BYTES) {
        safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "invalid_host_id");
        return;
      }

      // Probe mode validates connectivity & auth without disturbing any registered desktop host.
      if (packet.probe === true) {
        socket.send(JSON.stringify({ t: "hello", v: 1, node: nodeName, sessionsMax: maxTunnelsPerHost, probe: true }));
        safeCloseSocket(socket, E2E_CLOSE.normal, "probe_ok");
        return;
      }

      const hid = packet.hostId;
      const existing = hosts.get(hid);
      if (!existing && hosts.size >= maxHosts) {
        safeCloseSocket(socket, E2E_CLOSE.relayBusy, JSON.stringify({ retryInMs: 5_000 }));
        return;
      }

      if (existing) {
        safeCloseSocket(existing.control, E2E_CLOSE.relayReplaced, "replaced");
      }

      const hostRecord: RegisteredHost = {
        hostId: hid,
        control: socket,
        admissionSet: existing ? new Set(existing.admissionSet) : new Set(),
        pending: existing ? existing.pending : new Map(),
        tunnels: existing ? existing.tunnels : new Set(),
      };
      hosts.set(hid, hostRecord);
      log(`host connected: ${hid.slice(0, 8)} (hosts=${hosts.size})`);
      socket.send(JSON.stringify({ t: "hello", v: 1, node: nodeName, sessionsMax: maxTunnelsPerHost }));

      socket.on("message", (raw, isBinary) => {
        if (isBinary) {
          safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "text_required");
          return;
        }
        const buf = rawDataToBuffer(raw);
        if (buf.byteLength > MAX_CONTROL_MESSAGE_BYTES) {
          safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "control_too_large");
          return;
        }
        const msg = parseJsonPacket(buf);
        if (!msg || typeof msg.t !== "string") {
          safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "bad_control_json");
          return;
        }
        if (msg.t === "notify-register") {
          if (!pushHub.registerTokens(hid, msg.tokens, msg.replace === true)) {
            safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "invalid_notify_register");
          }
          return;
        }
        if (msg.t === "notify-revoke") {
          if (!pushHub.revoke(hid, { tokenHashes: msg.tokenHashes, deviceId: msg.deviceId })) {
            safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "invalid_notify_revoke");
          }
          return;
        }
        if (msg.t === "notify-push") {
          if (!pushHub.push(hid, msg.envelope)) {
            safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "invalid_notify_push");
          }
          return;
        }
        if (msg.t === "pair-lookup-register") {
          if (!pairLookup.register(hid, msg)) {
            safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "invalid_pair_lookup_register");
          }
          return;
        }
        if (msg.t === "pair-lookup-clear") {
          if (!pairLookup.clear(hid, msg.codeHash)) {
            safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "invalid_pair_lookup_clear");
          }
          return;
        }
        if (msg.t === "admit") {
          if (!Array.isArray(msg.set) || msg.set.length > MAX_ADMISSIONS_PER_HOST) {
            safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "invalid_admit_set");
            return;
          }
          const nextSet = new Set<string>();
          for (const item of msg.set) {
            if (typeof item !== "string" || !B64U_HASH_PATTERN.test(item)) {
              safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "invalid_admit_entry");
              return;
            }
            nextSet.add(item);
          }
          hostRecord.admissionSet = nextSet;
          for (const tunnel of [...hostRecord.tunnels]) {
            if (!nextSet.has(tunnel.admHash)) {
              safeCloseSocket(tunnel.phone, E2E_CLOSE.relayNotHere, "admission_removed");
            }
          }
          return;
        }
        if (msg.t === "ping") {
          const ts = typeof msg.ts === "number" ? msg.ts : Date.now();
          socket.send(JSON.stringify({ t: "pong", ts }));
          return;
        }
        if (msg.t === "auth") {
          if (typeof msg.secret !== "string" || !safeSecretEqual(msg.secret, options.authSecret)) {
            safeCloseSocket(socket, E2E_CLOSE.relayAuthFailed, "invalid_secret");
            return;
          }
          socket.send(JSON.stringify({ t: "hello", v: 1, node: nodeName, sessionsMax: maxTunnelsPerHost }));
          return;
        }
        safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "unknown_control_message");
      });

      socket.once("close", () => {
        if (hosts.get(hid) === hostRecord) {
          hosts.delete(hid);
          pairLookup.clearHost(hid);
          for (const pending of hostRecord.pending.values()) {
            clearTimeout(pending.timer);
            safeCloseSocket(pending.phone, E2E_CLOSE.relayNotHere, "host_disconnected");
          }
          hostRecord.pending.clear();
          log(`host disconnected: ${hid.slice(0, 8)} (hosts=${hosts.size})`);
        }
      });
    });
  };

  const handleHostData = (socket: WebSocket): void => {
    awaitFirstTextMessage(socket, (packet) => {
      if (
        packet.t !== "data" ||
        packet.v !== 1 ||
        typeof packet.sid !== "string" ||
        typeof packet.hostId !== "string" ||
        typeof packet.secret !== "string"
      ) {
        safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "invalid_data_packet");
        return;
      }
      if (!safeSecretEqual(packet.secret, options.authSecret)) {
        safeCloseSocket(socket, E2E_CLOSE.relayAuthFailed, "invalid_secret");
        return;
      }
      const host = hosts.get(packet.hostId);
      const pending = host?.pending.get(packet.sid);
      if (!host || !pending) {
        safeCloseSocket(socket, E2E_CLOSE.relayNotHere, "unknown_sid");
        return;
      }
      host.pending.delete(packet.sid);
      clearTimeout(pending.timer);
      if (!host.admissionSet.has(pending.admHash)) {
        safeCloseSocket(pending.phone, E2E_CLOSE.relayNotHere, "admission_removed");
        safeCloseSocket(socket, E2E_CLOSE.relayNotHere, "admission_removed");
        return;
      }
      spliceTunnel(host, pending.phone, socket, pending.admHash);
    });
  };

  const handlePhoneSocket = (socket: WebSocket): void => {
    awaitFirstTextMessage(socket, (packet) => {
      if (packet.t !== "phone" || packet.v !== 1 || typeof packet.hid !== "string" || typeof packet.adm !== "string") {
        safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "invalid_phone_packet");
        return;
      }
      const hidBytes = fromB64u(packet.hid);
      const admBytes = fromB64u(packet.adm);
      if (!hidBytes || hidBytes.length !== HOST_ID_BYTES || !admBytes || admBytes.length !== ADMISSION_BYTES) {
        safeCloseSocket(socket, E2E_CLOSE.relayNotHere, "not_admitted");
        return;
      }
      const host = hosts.get(packet.hid);
      const admHash = b64u(sha256Digest(admBytes));
      if (!host?.admissionSet.has(admHash)) {
        safeCloseSocket(socket, E2E_CLOSE.relayNotHere, "not_admitted");
        return;
      }
      if (totalTunnels >= maxTunnels || host.tunnels.size + host.pending.size >= maxTunnelsPerHost) {
        safeCloseSocket(socket, E2E_CLOSE.relayBusy, JSON.stringify({ retryInMs: 5_000 }));
        return;
      }

      const sid = b64u(randomBytes(16));
      const timer = setTimeout(() => {
        if (host.pending.delete(sid)) {
          safeCloseSocket(socket, E2E_CLOSE.relayTimeout, "host_data_timeout");
        }
      }, unclaimedTunnelTimeoutMs);
      timer.unref?.();

      const pending: PendingTunnel = { sid, phone: socket, admHash, createdAt: Date.now(), timer };
      host.pending.set(sid, pending);

      const rejectEarlyBinary = (_raw: RawData, isBinary: boolean): void => {
        if (host.pending.has(sid) && isBinary) {
          host.pending.delete(sid);
          clearTimeout(timer);
          safeCloseSocket(socket, E2E_CLOSE.relayBadMessage, "early_binary");
        }
      };
      socket.on("message", rejectEarlyBinary);
      socket.once("close", () => {
        if (host.pending.delete(sid)) clearTimeout(timer);
      });

      if (host.control.readyState === WebSocket.OPEN) {
        host.control.send(JSON.stringify({ t: "open", sid }));
      } else {
        host.pending.delete(sid);
        clearTimeout(timer);
        safeCloseSocket(socket, E2E_CLOSE.relayNotHere, "host_offline");
      }
    });
  };

  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (closing) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const url = new URL(request.url ?? "/", "http://relay.local");
    const route = url.pathname;
    if (route !== "/v1/host" && route !== "/v1/host/data" && route !== "/v1/phone") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    if (wss.clients.size >= maxConnections) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const ip = clientIpOf(request);
    if (consumeIpRate(ip) !== "ok") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        safeCloseSocket(ws, E2E_CLOSE.relayRateLimited, "rate_limited");
      });
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      trackOpenSocket(ip, ws);
      if (route === "/v1/host") handleHostControl(ws);
      else if (route === "/v1/host/data") handleHostData(ws);
      else handlePhoneSocket(ws);
    });
  });

  const pingInterval =
    pingIntervalMs > 0
      ? setInterval(() => {
          for (const client of wss.clients) {
            if (!aliveSockets.has(client)) {
              client.terminate();
              continue;
            }
            aliveSockets.delete(client);
            if (client.readyState === WebSocket.OPEN) {
              client.ping();
            }
          }
        }, pingIntervalMs)
      : null;
  pingInterval?.unref?.();

  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (error: Error): void => {
      server.off("listening", onListening);
      rejectListen(error);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolveListen();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(listenPort, listenHost);
  });

  const address = server.address();
  const boundPort = typeof address === "object" && address !== null ? address.port : listenPort;
  const hostDisplay = listenHost === "0.0.0.0" || listenHost === "::" ? "127.0.0.1" : listenHost;

  return {
    port: boundPort,
    host: listenHost,
    url: `http://${hostDisplay}:${boundPort}`,
    wsUrl: `ws://${hostDisplay}:${boundPort}`,
    stats: getStats,
    async close(): Promise<void> {
      if (closing) return;
      closing = true;
      if (pingInterval !== null) clearInterval(pingInterval);
      // Notify connected desktop hosts before tearing down so they reconnect smoothly with jitter.
      const goingAway = JSON.stringify({ t: "going_away", reconnectInMs: 1_000, tryForMs: 5_000 });
      for (const host of hosts.values()) {
        for (const pending of host.pending.values()) {
          clearTimeout(pending.timer);
          safeCloseSocket(pending.phone, E2E_CLOSE.relayBusy, JSON.stringify({ retryInMs: 2_000 }));
        }
        host.pending.clear();
        if (host.control.readyState === WebSocket.OPEN) {
          try {
            host.control.send(goingAway);
          } catch {
            // Ignore send error during shutdown.
          }
        }
      }
      await new Promise((r) => setTimeout(r, 25));
      for (const client of wss.clients) {
        safeCloseSocket(client, E2E_CLOSE.goingAway, "server_shutdown");
      }
      hosts.clear();
      totalTunnels = 0;
      pairLookup.clearAll();
      pushHub.closeAll();
      server.closeAllConnections();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    },
  };
}
