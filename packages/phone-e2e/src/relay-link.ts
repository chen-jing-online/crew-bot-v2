import { type Bytes, fromB64u } from "./bytes";
import { credentialHash, deriveAdmission, derivePsk, HOST_ID_BYTES, keyId } from "./credentials";
import { type DuplexStream, type OpenDuplexStreamOptions, openDuplexStream } from "./duplex-stream";
import { streamFetch } from "./http-over-stream";
import { NoiseError, PUBLIC_KEY_BYTES } from "./noise";
import {
  CREWBOT_MOBILE_AGENT,
  dialPhoneSession,
  type PhoneSession,
  SessionClosedError,
  type WebSocketConstructor,
} from "./session";
import { YAMUX_GO_AWAY } from "./yamux";

export type RelayLinkState = "idle" | "connecting" | "connected" | "reconnecting" | "revoked" | "closed";

export type RelayLinkStateListener = (state: RelayLinkState, detail?: string) => void;

export interface RelayLinkOptions {
  /** WebSocket or HTTPS endpoint of the relay phone route (base URL or `/v1/phone` accepted). */
  relayUrl: string;
  /** Optional direct LAN/Tailscale origin URL for local-first connections. */
  lanUrl?: string;
  /** Base64url 16-byte host identifier. */
  hostId: string;
  /** Base64url 65-byte uncompressed P-256 host static public key. */
  remoteStatic: string;
  /** Paired device session token or active pairing credential. */
  token: string;
  /** Handshake client identifier; defaults to `CREWBOT_MOBILE_AGENT`. */
  agent?: string;
  /** Optional dial/handshake timeout in milliseconds. */
  timeoutMs?: number;
  /** Whether the link reconnects automatically after transient disconnects (default `true`). */
  autoReconnect?: boolean;
  /** Invoked whenever `RelayLink.state` transitions. */
  onStateChange?: RelayLinkStateListener;
  /** Invoked on non-fatal background transport errors. */
  onError?: (error: Error) => void;
  /** Optional custom WebSocket implementation for Node/test environments. */
  WebSocketImpl?: WebSocketConstructor;
  /** Optional keepalive ping interval override. */
  pingIntervalMs?: number;
  /** Optional keepalive pong timeout override. */
  pingTimeoutMs?: number;
  /** Optional initial reconnect delay override in milliseconds. */
  reconnectBaseMs?: number;
  /** Optional maximum reconnect delay override in milliseconds. */
  reconnectMaxMs?: number;
}

export class RelayLinkRevokedError extends Error {
  constructor(message = "This device has been revoked by the desktop host.") {
    super(message);
    this.name = "RelayLinkRevokedError";
  }
}

/** Normalizes a relay URL (`https://host`, `wss://host`, or `wss://host/v1/phone`) to a phone WS endpoint. */
export function normalizeRelayPhoneUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol === "http:") parsed.protocol = "ws:";
  else if (parsed.protocol === "https:") parsed.protocol = "wss:";
  else if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new Error(`Unsupported relay URL protocol: ${parsed.protocol}`);
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (cleanPath === "" || cleanPath === "/") {
    parsed.pathname = "/v1/phone";
  } else if (cleanPath.endsWith("/v1/host")) {
    parsed.pathname = `${cleanPath.slice(0, -"/v1/host".length)}/v1/phone`;
  } else if (!cleanPath.endsWith("/v1/phone")) {
    parsed.pathname = `${cleanPath}/v1/phone`;
  }
  parsed.hash = "";
  return parsed.toString();
}

async function normalizeBody(body: RequestInit["body"]): Promise<Uint8Array | string | null> {
  if (body === undefined || body === null) return null;
  if (typeof body === "string") return body;
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  }
  if (body instanceof URLSearchParams) return body.toString();
  if (typeof Blob !== "undefined" && body instanceof Blob) {
    return new Uint8Array(await body.arrayBuffer());
  }
  throw new TypeError("Unsupported request body type for RelayLink.fetch");
}

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = (): void => {
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/**
 * End-to-end encrypted mobile-to-desktop link over the blind relay using Noise IKpsk2 + Yamux + HTTP/1.1.
 */
export class RelayLink {
  readonly #options: RelayLinkOptions;
  readonly #listeners = new Set<RelayLinkStateListener>();
  readonly #reconnectBaseMs: number;
  readonly #reconnectMaxMs: number;
  #state: RelayLinkState = "idle";
  #session: PhoneSession | null = null;
  #connecting: Promise<PhoneSession> | null = null;
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #reconnectAttempt = 0;
  #derived: Promise<{ hostId: Bytes; remoteStatic: Bytes; psk: Bytes; adm: Bytes; phoneUrl: string }> | null = null;

  constructor(options: RelayLinkOptions) {
    this.#options = { ...options };
    this.#reconnectBaseMs = options.reconnectBaseMs ?? 1_000;
    this.#reconnectMaxMs = options.reconnectMaxMs ?? 30_000;
    if (options.onStateChange) {
      this.#listeners.add(options.onStateChange);
    }
  }

  get state(): RelayLinkState {
    return this.#state;
  }

  /** 32-byte Noise IKpsk2 `handshakeHash` of the active encrypted session, or `null` when disconnected. */
  get handshakeHash(): Bytes | null {
    return this.#session?.handshakeHash ?? null;
  }

  subscribe(listener: RelayLinkStateListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  async connect(): Promise<void> {
    if (this.#state === "closed") {
      throw new Error('Cannot connect RelayLink in state "closed".');
    }
    if (this.#state === "revoked") {
      throw new RelayLinkRevokedError();
    }
    if (this.#session && this.#session.state === "open") return;
    await this.#ensureSession();
  }

  async fetch(path: string, init?: RequestInit): Promise<Response> {
    if (this.#state === "closed") {
      throw new Error(`Cannot fetch "${path}" while RelayLink is "closed".`);
    }
    if (this.#state === "revoked") {
      throw new RelayLinkRevokedError();
    }
    const signal = init?.signal ?? undefined;
    signal?.throwIfAborted();

    const sessionPromise = this.#ensureSession();
    const session = signal ? await untilAborted(sessionPromise, signal) : await sessionPromise;
    const headers = new Headers(init?.headers);
    if (!headers.has("authorization")) {
      headers.set("authorization", `Bearer ${this.#options.token}`);
    }
    const body = await normalizeBody(init?.body);
    return streamFetch(() => session.open(), {
      method: init?.method ?? "GET",
      path,
      headers,
      body,
      signal,
    });
  }

  /** Opens an end-to-end encrypted full-duplex stream (`CREWBOT-DUPLEX/1 <path>\n`) multiplexed over Yamux. */
  async openDuplexStream(path: string, options?: OpenDuplexStreamOptions): Promise<DuplexStream> {
    if (this.#state === "closed") {
      throw new Error(`Cannot open duplex stream "${path}" while RelayLink is "closed".`);
    }
    if (this.#state === "revoked") {
      throw new RelayLinkRevokedError();
    }
    const signal = options?.signal;
    signal?.throwIfAborted();

    const sessionPromise = this.#ensureSession();
    const session = signal ? await untilAborted(sessionPromise, signal) : await sessionPromise;
    return openDuplexStream(() => session.open(), path, options);
  }

  async reconnectNow(): Promise<void> {
    if (this.#state === "closed" || this.#state === "revoked") return;
    this.#clearReconnectTimer();
    this.#reconnectAttempt = 0;
    if (this.#session && this.#session.state === "open") return;
    await this.#ensureSession();
  }

  close(): void {
    if (this.#state === "closed") return;
    this.#clearReconnectTimer();
    const current = this.#session;
    this.#session = null;
    this.#connecting = null;
    this.#transition("closed");
    current?.shutdown();
    this.#listeners.clear();
  }

  #getDerived(): Promise<{ hostId: Bytes; remoteStatic: Bytes; psk: Bytes; adm: Bytes; phoneUrl: string }> {
    if (!this.#derived) {
      this.#derived = (async () => {
        const hostId = fromB64u(this.#options.hostId);
        const remoteStatic = fromB64u(this.#options.remoteStatic);
        if (!hostId || hostId.length !== HOST_ID_BYTES) {
          throw new Error("Invalid RelayLink hostId.");
        }
        if (!remoteStatic || remoteStatic.length !== PUBLIC_KEY_BYTES) {
          throw new Error("Invalid RelayLink remoteStatic public key.");
        }
        const phoneUrl = normalizeRelayPhoneUrl(this.#options.relayUrl);
        const hash = await credentialHash(this.#options.token);
        const [psk, adm] = await Promise.all([
          derivePsk(hash, await keyId(remoteStatic)),
          deriveAdmission(hash, hostId),
        ]);
        return { hostId, remoteStatic, psk, adm, phoneUrl };
      })();
    }
    return this.#derived;
  }

  #ensureSession(): Promise<PhoneSession> {
    if (this.#state === "closed") return Promise.reject(new Error("RelayLink closed"));
    if (this.#state === "revoked") return Promise.reject(new RelayLinkRevokedError());
    if (this.#session && this.#session.state === "open") return Promise.resolve(this.#session);
    if (this.#connecting) return this.#connecting;

    this.#clearReconnectTimer();
    this.#transition(this.#state === "reconnecting" ? "reconnecting" : "connecting");

    const attempt = (async () => {
      const derived = await this.#getDerived();
      const session = await dialPhoneSession({
        url: derived.phoneUrl,
        remoteStatic: derived.remoteStatic,
        psk: derived.psk,
        app: this.#options.agent ?? CREWBOT_MOBILE_AGENT,
        relay: { hostId: derived.hostId, adm: derived.adm },
        timeoutMs: this.#options.timeoutMs,
        WebSocketImpl: this.#options.WebSocketImpl,
        pingIntervalMs: this.#options.pingIntervalMs,
        pingTimeoutMs: this.#options.pingTimeoutMs,
        onGoAway: (code) => {
          if (code === YAMUX_GO_AWAY.removed) {
            this.#markRevoked("Device revoked by host");
          }
        },
      });

      if (this.#state === "closed" || this.#state === "revoked") {
        session.shutdown();
        throw this.#state === "revoked" ? new RelayLinkRevokedError() : new Error("RelayLink closed");
      }

      this.#session = session;
      this.#reconnectAttempt = 0;
      this.#transition("connected");

      void session.closed.then((closeCode) => {
        if (this.#session === session) this.#session = null;
        if (session.removed) {
          this.#markRevoked("Device revoked by host");
          return;
        }
        if (this.#state === "closed" || this.#state === "revoked") return;
        if (this.#options.autoReconnect === false) {
          this.#transition("idle", `closed (${closeCode})`);
          return;
        }
        this.#scheduleReconnect(`disconnected (${closeCode})`);
      });

      return session;
    })();

    this.#connecting = attempt;
    void attempt.then(
      () => {
        if (this.#connecting === attempt) this.#connecting = null;
      },
      (error: unknown) => {
        if (this.#connecting === attempt) this.#connecting = null;
        const err = error instanceof Error ? error : new Error(String(error));
        if (error instanceof SessionClosedError && error.removed) {
          this.#markRevoked(err.message);
          return;
        }
        this.#options.onError?.(err);
        if (this.#state === "closed" || this.#state === "revoked") return;
        // Fail-closed: cryptographic pin/verification failure never silently reconnects.
        if (error instanceof NoiseError) {
          this.#transition("idle", err.message);
          return;
        }
        if (this.#options.autoReconnect === false) {
          this.#transition("idle", err.message);
          return;
        }
        this.#scheduleReconnect(err.message);
      },
    );
    return attempt;
  }

  #markRevoked(detail: string): void {
    this.#clearReconnectTimer();
    const current = this.#session;
    this.#session = null;
    this.#connecting = null;
    this.#transition("revoked", detail);
    current?.close(4001);
  }

  #scheduleReconnect(detail: string): void {
    if (this.#state === "closed" || this.#state === "revoked") return;
    this.#transition("reconnecting", detail);
    const baseDelay = Math.min(this.#reconnectBaseMs * 2 ** this.#reconnectAttempt, this.#reconnectMaxMs);
    this.#reconnectAttempt += 1;
    const jittered = Math.round(baseDelay * (0.8 + Math.random() * 0.4));
    this.#clearReconnectTimer();
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null;
      if (this.#state === "closed" || this.#state === "revoked") return;
      void this.#ensureSession().catch(() => undefined);
    }, jittered);
  }

  #clearReconnectTimer(): void {
    if (this.#reconnectTimer !== null) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }
  }

  #transition(next: RelayLinkState, detail?: string): void {
    if (this.#state === next) return;
    this.#state = next;
    for (const listener of [...this.#listeners]) {
      listener(next, detail);
    }
  }
}
