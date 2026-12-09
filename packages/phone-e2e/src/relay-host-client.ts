import { b64u } from "./bytes";
import { type StreamHttpHandler, serveHttpStream } from "./http-over-stream";
import { type KeyPair, type Payload1, type PskCandidate, TRANSPORT_RELAY } from "./noise";
import {
  CREWBOT_RELAY_SUBPROTOCOL,
  E2E_CLOSE,
  type E2EStream,
  HostSession,
  type SessionTimers,
  type WebSocketConstructor,
  type WebSocketLike,
} from "./session";

export type RelayHostState = "disabled" | "disconnected" | "connecting" | "connected" | "reconnecting" | "error";

export interface RelayHostClientOptions<Id = unknown> {
  /** Base URL of the relay (e.g. `wss://relay.zzyxiangnian.xyz` or `https://relay.zzyxiangnian.xyz`). */
  relayUrl: string;
  /** Shared secret matching `RELAY_AUTH_SECRET` on the relay server. */
  relaySecret: string;
  /** 16-byte host identifier. */
  hostId: Uint8Array;
  /** Host P-256 static keypair (`T`). */
  staticKey: KeyPair;
  /** Returns current allowed `b64u(SHA-256(adm))` admission hashes (devices + active pairing window). */
  admissionSet(): readonly string[];
  /** Returns current candidate PSKs for Noise IKpsk2 authentication. */
  candidates(): readonly PskCandidate<Id>[];
  /** Invoked for each encrypted Yamux stream opened by an authenticated phone peer. */
  onStream(stream: E2EStream, peerId: Id, session: HostSession<Id>): void;
  /** Invoked once a phone session completes Noise IKpsk2 authentication. */
  onAuthenticated?(peerId: Id, payload1: Payload1, session: HostSession<Id>): void;
  /** Invoked when a phone data tunnel creates a `HostSession` (useful for tracking active sessions). */
  onSession?(session: HostSession<Id>): void;
  /** Invoked when host control connection state changes. */
  onStateChange?(state: RelayHostState, detail?: string | null, node?: string | null): void;
  /** Invoked whenever `hello` transitions the `/v1/host` control socket to `"connected"` (including reconnects). */
  onControlConnected?(): void;
  /** Optional custom WebSocket implementation for Node/test environments. */
  WebSocketImpl?: WebSocketConstructor;
  /** Optional timers for tests. */
  timers?: SessionTimers & {
    helloTimeoutMs?: number;
    livenessIntervalMs?: number;
    livenessTimeoutMs?: number;
    admissionSyncIntervalMs?: number;
    reconnectBaseMs?: number;
    reconnectMaxMs?: number;
    stableAfterMs?: number;
  };
}

export interface RelayConnectionTestOptions {
  relayUrl: string;
  relaySecret: string;
  hostId?: string;
  timeoutMs?: number;
  WebSocketImpl?: WebSocketConstructor;
}

export interface RelayConnectionTestResult {
  ok: boolean;
  latencyMs: number | null;
  node: string | null;
  error: string | null;
}

/** Normalizes a user-configured relay URL to its `ws(s)://host[:port][basePath]` origin prefix. */
export function normalizeRelayBaseUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol === "http:") parsed.protocol = "ws:";
  else if (parsed.protocol === "https:") parsed.protocol = "wss:";
  else if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new Error(`Unsupported relay URL protocol: ${parsed.protocol}`);
  }
  let path = parsed.pathname.replace(/\/+$/, "");
  for (const suffix of ["/v1/host/data", "/v1/host", "/v1/phone"]) {
    if (path.endsWith(suffix)) {
      path = path.slice(0, -suffix.length);
      break;
    }
  }
  parsed.pathname = path;
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/+$/, "");
}

function parseControlJson(raw: string): {
  t?: string;
  node?: string;
  sid?: string;
  reconnectInMs?: number;
  tryForMs?: number;
} | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const out: {
    t?: string;
    node?: string;
    sid?: string;
    reconnectInMs?: number;
    tryForMs?: number;
  } = {};
  if ("t" in parsed && typeof parsed.t === "string") out.t = parsed.t;
  if ("node" in parsed && typeof parsed.node === "string") out.node = parsed.node;
  if ("sid" in parsed && typeof parsed.sid === "string") out.sid = parsed.sid;
  if ("reconnectInMs" in parsed && typeof parsed.reconnectInMs === "number") out.reconnectInMs = parsed.reconnectInMs;
  if ("tryForMs" in parsed && typeof parsed.tryForMs === "number") out.tryForMs = parsed.tryForMs;
  return out;
}

/** Convenience helper that wires an authenticated `HostSession` directly to an HTTP-over-Yamux handler. */
export function serveHttpOverYamux<Id>(options: {
  socket: WebSocketLike;
  staticKey: KeyPair;
  candidates(): readonly PskCandidate<Id>[];
  handler: (request: Parameters<StreamHttpHandler>[0], peerId: Id) => Promise<Response> | Response;
  onAuthenticated?: (peerId: Id, payload1: Payload1) => void;
  timers?: SessionTimers;
}): HostSession<Id> {
  return new HostSession<Id>({
    socket: options.socket,
    staticKey: options.staticKey,
    transport: TRANSPORT_RELAY,
    candidates: options.candidates,
    onAuthenticated: options.onAuthenticated,
    pingIntervalMs: options.timers?.pingIntervalMs,
    pingTimeoutMs: options.timers?.pingTimeoutMs,
    handshakeDeadlineMs: options.timers?.handshakeDeadlineMs,
    onStream: (stream: E2EStream, peerId: Id) => {
      void serveHttpStream(stream, (request) => options.handler(request, peerId));
    },
  });
}

/** One-shot probe against `/v1/host` using `probe: true` so active host sessions are never displaced. */
export async function testRelayConnection(options: RelayConnectionTestOptions): Promise<RelayConnectionTestResult> {
  let baseUrl: string;
  try {
    baseUrl = normalizeRelayBaseUrl(options.relayUrl);
  } catch (error) {
    return {
      ok: false,
      latencyMs: null,
      node: null,
      error: error instanceof Error ? error.message : "Invalid relay URL.",
    };
  }
  const WS: WebSocketConstructor = options.WebSocketImpl ?? WebSocket;
  const startedAt = performance.now();
  const timeoutMs = options.timeoutMs ?? 8_000;

  return new Promise<RelayConnectionTestResult>((resolve) => {
    let settled = false;
    const socket = new WS(`${baseUrl}/v1/host`, [CREWBOT_RELAY_SUBPROTOCOL]);
    const finish = (result: RelayConnectionTestResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close(1000);
      } catch {
        // Ignore close errors.
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, latencyMs: null, node: null, error: "Connection timed out." });
    }, timeoutMs);

    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          t: "auth",
          v: 1,
          hostId: options.hostId ?? "cHJvYmUtaG9zdC1pZDEyMw",
          secret: options.relaySecret,
          probe: true,
        }),
      );
    };

    socket.onmessage = (event: MessageEvent) => {
      if (typeof event.data !== "string") return;
      const msg = parseControlJson(event.data);
      if (msg?.t === "hello") {
        finish({
          ok: true,
          latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
          node: msg.node ?? null,
          error: null,
        });
      }
    };

    socket.onclose = (event: CloseEvent) => {
      if (event.code === E2E_CLOSE.relayAuthFailed) {
        finish({ ok: false, latencyMs: null, node: null, error: "Authentication failed (invalid relay secret)." });
        return;
      }
      if (event.code === E2E_CLOSE.relayRateLimited) {
        finish({ ok: false, latencyMs: null, node: null, error: "Relay rate limit exceeded." });
        return;
      }
      finish({
        ok: false,
        latencyMs: null,
        node: null,
        error: event.reason || `Relay closed connection (${event.code}).`,
      });
    };

    socket.onerror = () => {
      // Wait for onclose to report final status.
    };
  });
}

/**
 * Outbound persistent desktop-host client to the blind phone relay server.
 * Maintains `/v1/host` control socket, pushes `admissionSet` updates, and spawns `/v1/host/data` tunnels.
 */
export class RelayHostClient<Id = unknown> {
  readonly #options: RelayHostClientOptions<Id>;
  readonly #wsImpl: WebSocketConstructor;
  readonly #hostIdB64u: string;
  readonly #baseUrl: string;
  readonly #helloTimeoutMs: number;
  readonly #livenessIntervalMs: number;
  readonly #livenessTimeoutMs: number;
  readonly #admissionSyncIntervalMs: number;
  readonly #reconnectBaseMs: number;
  readonly #reconnectMaxMs: number;
  readonly #stableAfterMs: number;

  #control: WebSocketLike | null = null;
  #state: RelayHostState = "disconnected";
  #node: string | null = null;
  #lastError: string | null = null;
  #stopped = true;
  #lastAdmitJson = "";
  #attempt = 0;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #helloTimer: ReturnType<typeof setTimeout> | null = null;
  #livenessTimer: ReturnType<typeof setTimeout> | null = null;
  #stableTimer: ReturnType<typeof setTimeout> | null = null;
  #admissionInterval: ReturnType<typeof setInterval> | null = null;

  constructor(options: RelayHostClientOptions<Id>) {
    this.#options = options;
    this.#wsImpl = options.WebSocketImpl ?? WebSocket;
    this.#hostIdB64u = b64u(options.hostId);
    this.#baseUrl = normalizeRelayBaseUrl(options.relayUrl);
    this.#helloTimeoutMs = options.timers?.helloTimeoutMs ?? 15_000;
    this.#livenessIntervalMs = options.timers?.livenessIntervalMs ?? 60_000;
    this.#livenessTimeoutMs = options.timers?.livenessTimeoutMs ?? 10_000;
    this.#admissionSyncIntervalMs = options.timers?.admissionSyncIntervalMs ?? 5_000;
    this.#reconnectBaseMs = options.timers?.reconnectBaseMs ?? 1_000;
    this.#reconnectMaxMs = options.timers?.reconnectMaxMs ?? 60_000;
    this.#stableAfterMs = options.timers?.stableAfterMs ?? 30_000;
  }

  get state(): RelayHostState {
    return this.#state;
  }

  get node(): string | null {
    return this.#node;
  }

  get lastError(): string | null {
    return this.#lastError;
  }

  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    this.#attempt = 0;
    this.#setState("connecting", null, null);
    this.#connect();
    this.#admissionInterval = setInterval(() => this.refreshAdmission(), this.#admissionSyncIntervalMs);
  }

  stop(): void {
    this.#stopped = true;
    this.#clearTimers();
    if (this.#admissionInterval !== null) {
      clearInterval(this.#admissionInterval);
      this.#admissionInterval = null;
    }
    const control = this.#control;
    this.#control = null;
    try {
      control?.close(1000);
    } catch {
      // Ignore close errors.
    }
    this.#setState("disconnected", null, null);
  }

  /** Re-dials immediately (e.g. after OS sleep resume or network interface change). */
  redial(): void {
    if (this.#stopped) return;
    this.#clearTimers();
    const previous = this.#control;
    this.#control = null;
    try {
      previous?.close(1000);
    } catch {
      // Ignore close errors.
    }
    this.#attempt = 0;
    this.#setState("reconnecting", null, null);
    this.#connect();
  }

  /** Pushes the full replacement admission hash set whenever it changes. */
  refreshAdmission(force = false): void {
    if (this.#state !== "connected" || !this.#control) return;
    const set = [...this.#options.admissionSet()];
    const serialized = JSON.stringify(set);
    if (!force && serialized === this.#lastAdmitJson) return;
    this.#lastAdmitJson = serialized;
    try {
      this.#control.send(JSON.stringify({ t: "admit", set }));
    } catch {
      // Socket error will trigger onclose and reconnect.
    }
  }

  /** Sends a serialized JSON control frame over `/v1/host` when the control socket is connected. */
  sendControlJson(rawJson: string): boolean {
    if (this.#state !== "connected" || !this.#control) return false;
    try {
      this.#control.send(rawJson);
      return true;
    } catch {
      return false;
    }
  }

  #connect(): void {
    if (this.#stopped) return;
    const socket = new this.#wsImpl(`${this.#baseUrl}/v1/host`, [CREWBOT_RELAY_SUBPROTOCOL]);
    this.#control = socket;
    this.#clearSocketTimers();
    this.#helloTimer = setTimeout(() => this.#handleUnanswered(socket), this.#helloTimeoutMs);

    socket.onopen = () => {
      if (socket !== this.#control || this.#stopped) return;
      socket.send(
        JSON.stringify({
          t: "auth",
          v: 1,
          hostId: this.#hostIdB64u,
          secret: this.#options.relaySecret,
        }),
      );
    };

    socket.onmessage = (event: MessageEvent) => {
      if (socket !== this.#control || typeof event.data !== "string") return;
      const msg = parseControlJson(event.data);
      if (!msg?.t) return;
      this.#onControlMessage(socket, msg);
    };

    socket.onclose = (event: CloseEvent) => {
      this.#onControlClose(socket, event.code, event.reason);
    };
    socket.onerror = () => undefined;
  }

  #onControlMessage(
    socket: WebSocketLike,
    msg: { t?: string; node?: string; sid?: string; reconnectInMs?: number; tryForMs?: number },
  ): void {
    if (msg.t === "hello" || msg.t === "pong") {
      if (this.#helloTimer !== null) {
        clearTimeout(this.#helloTimer);
        this.#helloTimer = null;
      }
      if (this.#state === "connected") {
        this.#scheduleLiveness(socket);
        return;
      }
      this.#clearSocketTimers();
      this.#stableTimer = setTimeout(() => {
        this.#stableTimer = null;
        this.#attempt = 0;
      }, this.#stableAfterMs);
      this.#lastAdmitJson = "";
      this.#setState("connected", null, msg.node ?? null);
      this.refreshAdmission(true);
      this.#options.onControlConnected?.();
      this.#scheduleLiveness(socket);
      return;
    }

    if (msg.t === "open" && typeof msg.sid === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(msg.sid)) {
      this.#openDataTunnel(msg.sid);
      return;
    }

    if (msg.t === "going_away" || msg.t === "restarting") {
      const wait = Math.min((msg.reconnectInMs ?? 500) + Math.random() * (msg.tryForMs ?? 5_000), 60_000);
      this.#control = null;
      this.#clearSocketTimers();
      try {
        socket.close(1000);
      } catch {
        // Ignore.
      }
      this.#setState("reconnecting", "Relay restarting", null);
      this.#scheduleRetry(wait);
    }
  }

  #onControlClose(socket: WebSocketLike, code: number, reason: string): void {
    if (socket !== this.#control || this.#stopped) return;
    this.#control = null;
    this.#clearSocketTimers();

    if (code === E2E_CLOSE.relayAuthFailed) {
      this.#setState("error", "Relay authentication failed (check Relay Auth Secret).", null);
      return;
    }
    if (code === E2E_CLOSE.relayReplaced) {
      this.#setState("error", "Replaced by another host connection.", null);
      return;
    }

    const detail = reason || `Disconnected (${code})`;
    this.#setState("reconnecting", detail, null);
    const minDelay = code === E2E_CLOSE.relayRateLimited ? 30_000 : 0;
    const expDelay = Math.min(this.#reconnectBaseMs * 2 ** this.#attempt, this.#reconnectMaxMs);
    this.#attempt += 1;
    const jittered = Math.round(Math.max(minDelay, expDelay) * (0.8 + Math.random() * 0.4));
    this.#scheduleRetry(jittered);
  }

  #handleUnanswered(socket: WebSocketLike): void {
    this.#helloTimer = null;
    if (socket !== this.#control || this.#stopped) return;
    this.#control = null;
    this.#clearSocketTimers();
    try {
      socket.close(1000);
    } catch {
      // Ignore.
    }
    this.#setState("reconnecting", "Relay liveness timeout", null);
    const expDelay = Math.min(this.#reconnectBaseMs * 2 ** this.#attempt, this.#reconnectMaxMs);
    this.#attempt += 1;
    this.#scheduleRetry(Math.round(expDelay * (0.8 + Math.random() * 0.4)));
  }

  #scheduleLiveness(socket: WebSocketLike): void {
    if (this.#livenessTimer !== null) clearTimeout(this.#livenessTimer);
    this.#livenessTimer = setTimeout(() => {
      this.#livenessTimer = null;
      if (socket !== this.#control || this.#stopped || this.#state !== "connected") return;
      try {
        socket.send(JSON.stringify({ t: "ping", ts: Date.now() }));
        this.#helloTimer = setTimeout(() => this.#handleUnanswered(socket), this.#livenessTimeoutMs);
      } catch {
        this.#handleUnanswered(socket);
      }
    }, this.#livenessIntervalMs);
  }

  #openDataTunnel(sid: string): void {
    const dataSocket = new this.#wsImpl(`${this.#baseUrl}/v1/host/data`, [CREWBOT_RELAY_SUBPROTOCOL]);
    dataSocket.binaryType = "arraybuffer";
    dataSocket.onopen = () => {
      dataSocket.send(
        JSON.stringify({
          t: "data",
          v: 1,
          sid,
          hostId: this.#hostIdB64u,
          secret: this.#options.relaySecret,
        }),
      );
      let sessionRef: HostSession<Id> | null = null;
      const session = new HostSession<Id>({
        socket: dataSocket,
        staticKey: this.#options.staticKey,
        transport: TRANSPORT_RELAY,
        candidates: () => this.#options.candidates(),
        onStream: (stream, peerId) => {
          if (sessionRef) this.#options.onStream(stream, peerId, sessionRef);
        },
        onAuthenticated: (peerId, payload1) => {
          if (sessionRef) this.#options.onAuthenticated?.(peerId, payload1, sessionRef);
        },
        pingIntervalMs: this.#options.timers?.pingIntervalMs,
        pingTimeoutMs: this.#options.timers?.pingTimeoutMs,
        handshakeDeadlineMs: this.#options.timers?.handshakeDeadlineMs,
      });
      sessionRef = session;
      this.#options.onSession?.(session);
    };
    dataSocket.onerror = () => undefined;
  }

  #scheduleRetry(delayMs: number): void {
    if (this.#stopped) return;
    if (this.#retryTimer !== null) clearTimeout(this.#retryTimer);
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      this.#connect();
    }, delayMs);
  }

  #clearTimers(): void {
    if (this.#retryTimer !== null) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    this.#clearSocketTimers();
  }

  #clearSocketTimers(): void {
    if (this.#helloTimer !== null) clearTimeout(this.#helloTimer);
    if (this.#livenessTimer !== null) clearTimeout(this.#livenessTimer);
    if (this.#stableTimer !== null) clearTimeout(this.#stableTimer);
    this.#helloTimer = null;
    this.#livenessTimer = null;
    this.#stableTimer = null;
  }

  #setState(next: RelayHostState, detail: string | null, node: string | null): void {
    const changed = this.#state !== next || this.#lastError !== detail || this.#node !== node;
    this.#state = next;
    this.#lastError = detail;
    this.#node = node;
    if (changed) this.#options.onStateChange?.(next, detail, node);
  }
}
