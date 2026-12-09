import type { IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Duplex } from "node:stream";
import {
  CREWBOT_E2E_PROTOCOL,
  type DuplexStream,
  dispatchYamuxStream,
  HostSession,
  type KeyPair,
  type Payload1,
  type PskCandidate,
  type SessionTimers,
  type StreamHttpRequest,
  TRANSPORT_DIRECT,
  type WebSocketConstructor,
  type WebSocketLike,
} from "@crewbot/phone-e2e";
import type * as Ws from "ws";
import { rawDataBytes, rawDataText, sendableCloseCode } from "../ws-raw-data";
import type { PhoneLanE2eServerMount } from "./phone-remote-service";

const requireModule = createRequire(import.meta.url);
const wsModule: typeof Ws = requireModule(join(dirname(requireModule.resolve("ws/package.json")), "index.js"));

const LAN_E2E_PATH = "/v1/e2e";
const DEFAULT_REVOCATION_SETTLE_MS = 300;

export type LanE2ePeerIdentity =
  | { readonly kind: "device"; readonly deviceId: string }
  | { readonly kind: "pairing"; readonly sessionId: string };

export interface LanE2eServerOptions {
  readonly staticKey: KeyPair | (() => KeyPair);
  readonly candidates: () => readonly PskCandidate<LanE2ePeerIdentity>[];
  readonly onHttp: (
    request: StreamHttpRequest,
    peer: LanE2ePeerIdentity,
    session: HostSession<LanE2ePeerIdentity>,
  ) => Promise<Response> | Response;
  readonly onDuplex: (
    path: string,
    stream: DuplexStream,
    peer: LanE2ePeerIdentity,
    session: HostSession<LanE2ePeerIdentity>,
  ) => Promise<void> | void;
  readonly onAuthenticated?: (
    peer: LanE2ePeerIdentity,
    payload1: Payload1,
    session: HostSession<LanE2ePeerIdentity>,
  ) => void;
  readonly onSessionClosed?: (peer: LanE2ePeerIdentity | null) => void;
  readonly timers?: SessionTimers;
  readonly revocationSettleTimeoutMs?: number;
}

function offersE2eSubprotocol(headerValue: string | string[] | undefined): boolean {
  const raw = Array.isArray(headerValue) ? headerValue.join(",") : (headerValue ?? "");
  if (!raw) return false;
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .includes(CREWBOT_E2E_PROTOCOL);
}

/** Wraps a `ws.WebSocket` instance in the standard `WebSocketLike` contract consumed by `@crewbot/phone-e2e`. */
export function wrapNodeWebSocket(socket: Ws.WebSocket): WebSocketLike {
  const wrapper: WebSocketLike = {
    binaryType: "arraybuffer",
    get readyState(): number {
      return socket.readyState;
    },
    get bufferedAmount(): number {
      return socket.bufferedAmount;
    },
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send(data: string | Uint8Array | ArrayBuffer): void {
      if (typeof data === "string") {
        socket.send(data);
        return;
      }
      if (data instanceof ArrayBuffer) {
        socket.send(Buffer.from(data));
        return;
      }
      socket.send(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    },
    close(code?: number, reason?: string): void {
      if (socket.readyState === wsModule.WebSocket.CLOSED || socket.readyState === wsModule.WebSocket.CLOSING) {
        return;
      }
      socket.close(sendableCloseCode(code), reason);
    },
  };

  socket.on("open", () => {
    wrapper.onopen?.(new Event("open"));
  });

  socket.on("message", (raw: Ws.RawData, isBinary: boolean) => {
    if (!isBinary) {
      wrapper.onmessage?.(new MessageEvent("message", { data: rawDataText(raw) }));
      return;
    }
    const bytes = rawDataBytes(raw);
    const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    wrapper.onmessage?.(new MessageEvent("message", { data: bufferCopy }));
  });

  socket.on("close", (code: number, reason: Buffer) => {
    wrapper.onclose?.(new CloseEvent("close", { code, reason: reason.toString("utf8") }));
  });

  socket.on("error", () => {
    wrapper.onerror?.(new Event("error"));
  });

  return wrapper;
}

/** Creates a `WebSocketConstructor` backed by Node `ws.WebSocket` for desktop-to-desktop or Node test clients. */
export function createNodeWebSocketConstructor(): WebSocketConstructor {
  return class NodeE2eWebSocket implements WebSocketLike {
    readonly #delegate: WebSocketLike;

    constructor(url: string, protocols?: string | string[]) {
      const ws = new wsModule.WebSocket(url, protocols);
      this.#delegate = wrapNodeWebSocket(ws);
    }

    get binaryType(): string {
      return this.#delegate.binaryType;
    }

    set binaryType(value: string) {
      this.#delegate.binaryType = value;
    }

    get readyState(): number {
      return this.#delegate.readyState;
    }

    get bufferedAmount(): number {
      return this.#delegate.bufferedAmount;
    }

    get onopen(): ((event: Event) => void) | null {
      return this.#delegate.onopen;
    }

    set onopen(handler: ((event: Event) => void) | null) {
      this.#delegate.onopen = handler;
    }

    get onmessage(): ((event: MessageEvent) => void) | null {
      return this.#delegate.onmessage;
    }

    set onmessage(handler: ((event: MessageEvent) => void) | null) {
      this.#delegate.onmessage = handler;
    }

    get onclose(): ((event: CloseEvent) => void) | null {
      return this.#delegate.onclose;
    }

    set onclose(handler: ((event: CloseEvent) => void) | null) {
      this.#delegate.onclose = handler;
    }

    get onerror(): ((event: Event) => void) | null {
      return this.#delegate.onerror;
    }

    set onerror(handler: ((event: Event) => void) | null) {
      this.#delegate.onerror = handler;
    }

    send(data: string | Uint8Array<ArrayBuffer> | ArrayBuffer): void {
      this.#delegate.send(data);
    }

    close(code?: number, reason?: string): void {
      this.#delegate.close(code, reason);
    }
  };
}

/**
 * Enforces the Phase 0 LAN HTTP surface boundary: rejects plaintext business and pairing API routes
 * on the LAN port with HTTP `426 Upgrade Required`, allowing only `/healthz`, read-only
 * `GET /api/phone-remote/push-stream`, and static PWA asset requests.
 */
export function checkLanPlaintextHttpRoute(method: string, pathname: string): Response | null {
  const upperMethod = method.toUpperCase();
  if ((upperMethod === "GET" || upperMethod === "HEAD") && pathname === "/healthz") {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
  if (upperMethod === "GET" && pathname === "/api/phone-remote/push-stream") {
    return null;
  }
  if (
    !pathname.startsWith("/api/") &&
    !pathname.startsWith("/v1/") &&
    (upperMethod === "GET" || upperMethod === "HEAD")
  ) {
    return null;
  }
  return new Response(
    JSON.stringify({
      error: "e2e_upgrade_required",
      upgrade: LAN_E2E_PATH,
      protocol: CREWBOT_E2E_PROTOCOL,
    }),
    {
      status: 426,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        upgrade: "websocket",
      },
    },
  );
}

/**
 * Direct LAN `WS /v1/e2e` server running `Noise_IKpsk2_P256_AESGCM_SHA256` (`TRANSPORT_DIRECT`) + `YamuxMux`
 * for native mobile APK and desktop-to-desktop peers.
 */
export class LanE2eServer implements PhoneLanE2eServerMount {
  readonly #options: LanE2eServerOptions;
  readonly #wss: Ws.WebSocketServer;
  readonly #sessions = new Set<HostSession<LanE2ePeerIdentity>>();
  readonly #settleTimeoutMs: number;
  #stopped = false;

  constructor(options: LanE2eServerOptions) {
    this.#options = options;
    this.#settleTimeoutMs = options.revocationSettleTimeoutMs ?? DEFAULT_REVOCATION_SETTLE_MS;
    this.#wss = new wsModule.WebSocketServer({
      noServer: true,
      handleProtocols: (protocols: Set<string>) => (protocols.has(CREWBOT_E2E_PROTOCOL) ? CREWBOT_E2E_PROTOCOL : false),
    });
  }

  handlesUpgrade(url: URL): boolean {
    return url.pathname === LAN_E2E_PATH;
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, url: URL): void {
    if (this.#stopped || !this.handlesUpgrade(url)) {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    if (!offersE2eSubprotocol(request.headers["sec-websocket-protocol"])) {
      socket.write(
        `HTTP/1.1 426 Upgrade Required\r\nSec-WebSocket-Protocol: ${CREWBOT_E2E_PROTOCOL}\r\nConnection: close\r\n\r\n`,
      );
      socket.destroy();
      return;
    }

    this.#wss.handleUpgrade(request, socket, head, (wsClient) => {
      if (this.#stopped) {
        wsClient.close(1001);
        return;
      }
      this.#acceptSocket(wsClient);
    });
  }

  activeDeviceIds(): ReadonlySet<string> {
    const ids = new Set<string>();
    for (const session of this.#sessions) {
      if (session.state === "open" && session.peerId?.kind === "device") {
        ids.add(session.peerId.deviceId);
      }
    }
    return ids;
  }

  activeSessionCount(): number {
    let count = 0;
    for (const session of this.#sessions) {
      if (session.state === "open") {
        count += 1;
      }
    }
    return count;
  }

  async revokeDeviceSessions(deviceIds: ReadonlySet<string>): Promise<void> {
    const targets: HostSession<LanE2ePeerIdentity>[] = [];
    for (const session of this.#sessions) {
      if (session.peerId?.kind === "device" && deviceIds.has(session.peerId.deviceId)) {
        targets.push(session);
      }
    }
    if (targets.length === 0) return;

    const closings = targets.map((session) => {
      session.revoke();
      return session.closed;
    });

    await Promise.race([
      Promise.allSettled(closings),
      new Promise<void>((resolveWait) => {
        const timer = setTimeout(resolveWait, this.#settleTimeoutMs);
        timer.unref?.();
      }),
    ]);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    const active = [...this.#sessions];
    this.#sessions.clear();
    const closings = active.map((session) => {
      session.shutdown();
      return session.closed;
    });
    if (closings.length > 0) {
      await Promise.race([
        Promise.allSettled(closings),
        new Promise<void>((resolveWait) => {
          const timer = setTimeout(resolveWait, this.#settleTimeoutMs);
          timer.unref?.();
        }),
      ]);
    }
  }

  #resolveStaticKey(): KeyPair {
    const keySource = this.#options.staticKey;
    return typeof keySource === "function" ? keySource() : keySource;
  }

  #acceptSocket(wsClient: Ws.WebSocket): void {
    const wsAdapter = wrapNodeWebSocket(wsClient);
    let sessionRef: HostSession<LanE2ePeerIdentity> | null = null;
    const session = new HostSession<LanE2ePeerIdentity>({
      socket: wsAdapter,
      staticKey: this.#resolveStaticKey(),
      transport: TRANSPORT_DIRECT,
      candidates: () => this.#options.candidates(),
      pingIntervalMs: this.#options.timers?.pingIntervalMs,
      pingTimeoutMs: this.#options.timers?.pingTimeoutMs,
      handshakeDeadlineMs: this.#options.timers?.handshakeDeadlineMs,
      onAuthenticated: (peer, payload1) => {
        if (sessionRef) {
          this.#options.onAuthenticated?.(peer, payload1, sessionRef);
        }
      },
      onStream: (stream, peer) => {
        const activeSession = sessionRef;
        if (!activeSession) {
          stream.reset();
          return;
        }
        void dispatchYamuxStream(stream, {
          onHttp: (request) => this.#options.onHttp(request, peer, activeSession),
          onDuplex: (path, duplex) => this.#options.onDuplex(path, duplex, peer, activeSession),
        });
      },
    });
    sessionRef = session;
    this.#sessions.add(session);
    void session.closed.then(() => {
      this.#sessions.delete(session);
      this.#options.onSessionClosed?.(session.peerId);
    });
  }
}
