import { type Bytes, b64u, copyBytes } from "./bytes";
import type { ByteStream } from "./http-over-stream";
import {
  hostAccept,
  type KeyPair,
  MAX_RECORD_BYTES,
  NoiseError,
  type Payload1,
  type PskCandidate,
  phoneHello,
  type SessionKeys,
  TRANSPORT_DIRECT,
  TRANSPORT_RELAY,
  type TransportByte,
} from "./noise";
import {
  decodeYamuxFrame,
  encodeYamuxFrame,
  YAMUX_GO_AWAY,
  YAMUX_PING_INTERVAL_MS,
  YAMUX_PING_TIMEOUT_MS,
  YamuxError,
  type YamuxFrame,
  YamuxMux,
  type YamuxRole,
} from "./yamux";

/** WebSocket subprotocol negotiated with the phone relay server. */
export const CREWBOT_RELAY_SUBPROTOCOL = "crewbot-relay.v1";
/** WebSocket subprotocol negotiated for direct LAN/Tailscale E2E sessions. */
export const CREWBOT_E2E_PROTOCOL = "crewbot-e2e.v1";
/** Client agent identifier sent inside the encrypted handshake payload. */
export const CREWBOT_MOBILE_AGENT = "crewbot-mobile/1";

export const E2E_CLOSE = {
  normal: 1000,
  goingAway: 1001,
  protocol: 4000,
  rejected: 4001,
  deadline: 4002,
  relayBadMessage: 4400,
  relayAuthFailed: 4401,
  relayNotHere: 4404,
  relayTimeout: 4408,
  relayReplaced: 4409,
  relayRateLimited: 4429,
  relayBusy: 4503,
} as const;

export const HANDSHAKE_DEADLINE_MS = 10_000;
const RELAY_EXTRA_MS = 10_000;
export const SEND_BUFFER_HIGH = 1024 * 1024;
const DRAIN_POLL_MS = 5;
const READ_HIGH_WATER = 256 * 1024;
const MAX_RETRY_MS = 60_000;
const MAX_EARLY_RECORDS = 64;
const MAX_EARLY_BYTES = MAX_RECORD_BYTES;

/** Minimal standard WebSocket surface shared by Browser, Node 22+, Bun, and test doubles. */
export interface WebSocketLike {
  binaryType: string;
  readonly readyState: number;
  readonly bufferedAmount: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  send(data: string | Bytes | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketConstructor = new (url: string, protocols?: string | string[]) => WebSocketLike;

export class SessionClosedError extends Error {
  readonly code: number;
  readonly retryInMs?: number;
  /** True only when the desktop host sent encrypted Yamux `GoAway(3)` before closing. */
  readonly removed: boolean;

  constructor(code: number, retryInMs?: number, removed = false) {
    super(`crewbot-e2e session closed (${code})`);
    this.name = "SessionClosedError";
    this.code = code;
    this.retryInMs = retryInMs;
    this.removed = removed;
  }
}

export type E2EStream = ByteStream;

function isSendableCloseCode(code: number): boolean {
  return code === 1000 || (code >= 3000 && code <= 4999);
}

function closeSocket(socket: WebSocketLike, code: number): void {
  try {
    if (isSendableCloseCode(code)) socket.close(code);
    else socket.close();
  } catch {
    // Ignore close errors on already-terminated sockets.
  }
}

async function readBinaryEvent(data: unknown): Promise<Bytes | null> {
  if (typeof data === "string") return null;
  if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
  if (ArrayBuffer.isView(data)) {
    return copyBytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return new Uint8Array(await data.arrayBuffer());
  }
  return null;
}

function createDeferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: Error) => void } {
  let resolveFn: (value: T) => void = () => undefined;
  let rejectFn: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
}

interface PendingWrite {
  bytes: Uint8Array;
  resolve(): void;
  reject(error: Error): void;
}

interface StreamHost {
  readonly mux: YamuxMux | null;
  readonly congested: boolean;
  whenDrained(listener: () => void): void;
  forget(streamId: number): void;
}

class EncryptedStream implements E2EStream {
  readonly id: number;
  readonly readable: ReadableStream<Uint8Array>;
  readonly ended: Promise<void>;
  readonly closed: Promise<void>;
  readonly #host: StreamHost;
  readonly #resolveEnded: () => void;
  readonly #resolveClosed: () => void;
  #controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  #writes: PendingWrite[] = [];
  #ending = false;
  #finSent = false;
  #remoteEnded = false;
  #done = false;
  #ungranted = 0;

  constructor(host: StreamHost, id: number) {
    this.#host = host;
    this.id = id;
    const endedDeferred = createDeferred<void>();
    const closedDeferred = createDeferred<void>();
    this.ended = endedDeferred.promise;
    this.closed = closedDeferred.promise;
    this.#resolveEnded = () => endedDeferred.resolve(undefined);
    this.#resolveClosed = () => closedDeferred.resolve(undefined);

    this.readable = new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          this.#controller = controller;
        },
        pull: () => {
          if (this.#ungranted === 0) return;
          const bytes = this.#ungranted;
          this.#ungranted = 0;
          this.#host.mux?.consumed(this.id, bytes);
        },
        cancel: () => {
          this.reset();
        },
      },
      { highWaterMark: READ_HIGH_WATER, size: (chunk) => chunk?.byteLength ?? 0 },
    );
  }

  write(bytes: Uint8Array): Promise<void> {
    if (this.#done || this.#ending) {
      return Promise.reject(new Error(this.#done ? "stream reset" : "stream ended"));
    }
    return new Promise((resolve, reject) => {
      this.#writes.push({ bytes: copyBytes(bytes), resolve, reject });
      this.flush();
    });
  }

  end(): void {
    if (this.#done || this.#ending) return;
    this.#ending = true;
    this.flush();
  }

  reset(): void {
    const mux = this.#host.mux;
    if (mux?.has(this.id)) mux.reset(this.id);
    this.remoteReset();
  }

  deliver(data: Uint8Array): void {
    if (this.#done || !this.#controller) return;
    this.#controller.enqueue(copyBytes(data));
    if ((this.#controller.desiredSize ?? 0) > 0) this.#host.mux?.consumed(this.id, data.length);
    else this.#ungranted += data.length;
  }

  remoteEnded(): void {
    if (this.#done) return;
    this.#remoteEnded = true;
    try {
      this.#controller?.close();
    } catch {
      // Already closed or errored.
    }
    this.#resolveEnded();
    this.#forgetIfDone();
  }

  #forgetIfDone(): void {
    if (!this.#finSent || !this.#remoteEnded) return;
    this.#done = true;
    this.#host.forget(this.id);
    this.#resolveClosed();
  }

  remoteReset(): void {
    if (this.#done) return;
    this.#done = true;
    this.#host.forget(this.id);
    const error = new Error("stream reset");
    try {
      this.#controller?.error(error);
    } catch {
      // Already closed by FIN.
    }
    for (const pending of this.#writes.splice(0)) pending.reject(error);
    this.#resolveClosed();
  }

  flush(): void {
    const mux = this.#host.mux;
    while (!this.#done && this.#writes.length > 0) {
      if (!mux?.has(this.id)) {
        this.remoteReset();
        return;
      }
      if (this.#host.congested) {
        this.#host.whenDrained(() => this.flush());
        return;
      }
      const head = this.#writes[0];
      if (!head) break;
      const taken = mux.write(this.id, head.bytes);
      if (taken === 0 && head.bytes.length > 0) return;
      head.bytes = head.bytes.subarray(taken);
      if (head.bytes.length > 0) continue;
      this.#writes.shift();
      head.resolve();
    }
    if (!this.#done && this.#ending && !this.#finSent && this.#writes.length === 0 && mux?.has(this.id)) {
      this.#finSent = true;
      mux.finish(this.id);
      this.#forgetIfDone();
    }
  }
}

export interface SessionTimers {
  pingIntervalMs?: number;
  pingTimeoutMs?: number;
  handshakeDeadlineMs?: number;
}

type SessionLifecycleState = "open" | "closing" | "closed";

class EncryptedMuxSession implements StreamHost {
  readonly role: YamuxRole;
  readonly #socket: WebSocketLike;
  readonly #keys: SessionKeys;
  readonly #mux: YamuxMux;
  readonly #streams = new Map<number, EncryptedStream>();
  readonly #onStream?: (stream: E2EStream) => void;
  readonly #onGoAway?: (code: number) => void;
  readonly #resolveClosed: (code: number) => void;
  readonly closed: Promise<number>;
  #state: SessionLifecycleState = "open";
  #unsealed = 0;
  #sending: Promise<void> = Promise.resolve();
  #handed = 0;
  #pingTimer: ReturnType<typeof setInterval>;
  #pongTimer: ReturnType<typeof setTimeout> | null = null;
  #awaitingPong: number | null = null;
  #pingCounter = 0;
  #drainWaiters: Array<() => void> = [];
  #removed = false;
  #opening = 0;
  #closedMeanwhile: number | null = null;

  constructor(
    role: YamuxRole,
    socket: WebSocketLike,
    keys: SessionKeys,
    options: {
      timers?: SessionTimers;
      onStream?: (stream: E2EStream) => void;
      onGoAway?: (code: number) => void;
    } = {},
  ) {
    this.role = role;
    this.#socket = socket;
    this.#keys = keys;
    this.#onStream = options.onStream;
    this.#onGoAway = options.onGoAway;
    const closedDeferred = createDeferred<number>();
    this.closed = closedDeferred.promise;
    this.#resolveClosed = (code) => closedDeferred.resolve(code);

    this.#mux = new YamuxMux(role, {
      send: (frame) => this.#send(frame),
      opened: (streamId) => {
        const stream = new EncryptedStream(this, streamId);
        this.#streams.set(streamId, stream);
        this.#mux.accept(streamId);
        this.#onStream?.(stream);
      },
      data: (streamId, data) => this.#streams.get(streamId)?.deliver(data),
      ended: (streamId) => this.#streams.get(streamId)?.remoteEnded(),
      reset: (streamId) => this.#streams.get(streamId)?.remoteReset(),
      writable: (streamId) => this.#streams.get(streamId)?.flush(),
      goAway: (code) => {
        if (role === "phone" && code === YAMUX_GO_AWAY.removed) {
          this.#removed = true;
          this.#onGoAway?.(code);
          return;
        }
        this.#onGoAway?.(code);
        if (code !== YAMUX_GO_AWAY.normal) this.close(E2E_CLOSE.protocol);
      },
      pong: (value) => {
        if (value !== this.#awaitingPong) return;
        this.#awaitingPong = null;
        if (this.#pongTimer) clearTimeout(this.#pongTimer);
        this.#pongTimer = null;
      },
    });

    socket.onmessage = (event: MessageEvent) => {
      this.receiveEvent(event);
    };
    socket.onclose = (event: CloseEvent) => {
      if (this.#opening === 0) {
        this.#end(event.code);
        return;
      }
      this.#closedMeanwhile = event.code;
      this.#stopLiveness();
    };

    const pingTimeoutMs = options.timers?.pingTimeoutMs ?? YAMUX_PING_TIMEOUT_MS;
    const pingIntervalMs = options.timers?.pingIntervalMs ?? YAMUX_PING_INTERVAL_MS;
    this.#pingTimer = setInterval(() => this.#ping(pingTimeoutMs), pingIntervalMs);
  }

  get mux(): YamuxMux | null {
    return this.#state === "open" ? this.#mux : null;
  }

  get state(): SessionLifecycleState {
    return this.#state;
  }

  get removed(): boolean {
    return this.#removed;
  }

  get handshakeHash(): Bytes {
    return this.#keys.handshakeHash;
  }

  get congested(): boolean {
    return this.#socket.bufferedAmount + this.#unsealed > SEND_BUFFER_HIGH;
  }

  whenDrained(listener: () => void): void {
    this.#drainWaiters.push(listener);
    if (this.#drainWaiters.length > 1) return;
    const check = (): void => {
      if (this.#state === "open" && this.#socket.bufferedAmount + this.#unsealed > SEND_BUFFER_HIGH / 4) {
        setTimeout(check, DRAIN_POLL_MS);
        return;
      }
      for (const waiter of this.#drainWaiters.splice(0)) waiter();
    };
    setTimeout(check, DRAIN_POLL_MS);
  }

  forget(streamId: number): void {
    this.#streams.delete(streamId);
  }

  open(): E2EStream {
    if (this.#state !== "open") throw new SessionClosedError(E2E_CLOSE.normal);
    const stream = new EncryptedStream(this, this.#mux.open());
    this.#streams.set(stream.id, stream);
    return stream;
  }

  receiveEvent(event: MessageEvent): void {
    if (this.#state !== "open") return;
    if (typeof event.data === "string") {
      this.close(E2E_CLOSE.protocol);
      return;
    }
    this.#opening += 1;
    void readBinaryEvent(event.data)
      .then((binary) => {
        if (!binary) throw new NoiseError("text_record");
        return this.#keys.receive.open(binary);
      })
      .then(
        (plaintext) => {
          if (this.#state !== "open") return;
          try {
            this.#mux.receive(decodeYamuxFrame(plaintext));
          } catch (error) {
            if (!(error instanceof YamuxError)) throw error;
            this.#mux.protocolError();
            this.#closeAfterSending(E2E_CLOSE.protocol);
          }
        },
        () => this.close(E2E_CLOSE.protocol),
      )
      .finally(() => {
        this.#opening -= 1;
        if (this.#opening === 0 && this.#closedMeanwhile !== null) {
          this.#end(this.#closedMeanwhile);
        }
      });
  }

  /** Host-only: send encrypted Yamux `GoAway(3)` (revoked) then close with `4001`. */
  revoke(): void {
    if (this.role !== "computer") return;
    if (this.#state !== "open") {
      this.close(E2E_CLOSE.rejected);
      return;
    }
    this.#mux.goAway(YAMUX_GO_AWAY.removed);
    this.#closeAfterSending(E2E_CLOSE.rejected);
  }

  /** Planned graceful close: sends `GoAway(0)` then closes with `1000`. */
  shutdown(): void {
    if (this.#state !== "open") return;
    this.#mux.goAway(YAMUX_GO_AWAY.normal);
    this.#closeAfterSending(E2E_CLOSE.normal);
  }

  #closeAfterSending(code: number): void {
    this.#state = "closing";
    if (this.#pongTimer) clearTimeout(this.#pongTimer);
    this.#pongTimer = null;
    void this.#sending.then(() => this.close(code));
  }

  close(code: number): void {
    if (this.#state === "closed") return;
    closeSocket(this.#socket, code);
    this.#end(code);
  }

  #end(code: number): void {
    if (this.#state === "closed") return;
    this.#state = "closed";
    this.#stopLiveness();
    for (const stream of [...this.#streams.values()]) stream.remoteReset();
    this.#mux.closeAll();
    for (const waiter of this.#drainWaiters.splice(0)) waiter();
    this.#resolveClosed(code);
  }

  #stopLiveness(): void {
    clearInterval(this.#pingTimer);
    if (this.#pongTimer) clearTimeout(this.#pongTimer);
    this.#pongTimer = null;
    this.#awaitingPong = null;
  }

  #ping(timeoutMs: number): void {
    if (this.#awaitingPong !== null || this.#state !== "open") return;
    this.#pingCounter = (this.#pingCounter + 1) >>> 0;
    this.#awaitingPong = this.#pingCounter;
    this.#mux.ping(this.#pingCounter);
    const pingId = this.#awaitingPong;
    void this.#sending.then(() => {
      const pingSent = this.#handed;
      let gone = Number.NEGATIVE_INFINITY;
      let since = Date.now();
      const check = (): void => {
        if (this.#state !== "open" || this.#awaitingPong !== pingId) return;
        const sentNow = this.#handed - this.#socket.bufferedAmount;
        if (sentNow >= pingSent) {
          this.#pongTimer = setTimeout(() => this.close(E2E_CLOSE.goingAway), timeoutMs);
          return;
        }
        if (sentNow > gone) {
          gone = sentNow;
          since = Date.now();
        } else if (Date.now() - since >= timeoutMs) {
          this.close(E2E_CLOSE.goingAway);
          return;
        }
        this.#pongTimer = setTimeout(check, DRAIN_POLL_MS);
      };
      check();
    });
  }

  #send(frame: YamuxFrame): void {
    if (this.#state !== "open") return;
    const plaintext = encodeYamuxFrame(frame);
    this.#unsealed += plaintext.length;
    const sealedPromise = this.#keys.send.seal(plaintext).then(
      (record) => ({ ok: true as const, record }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    this.#sending = this.#sending.then(async () => {
      const result = await sealedPromise;
      this.#unsealed -= plaintext.length;
      if (!result.ok) {
        this.close(result.error instanceof NoiseError ? E2E_CLOSE.normal : E2E_CLOSE.protocol);
        return;
      }
      if (this.#state === "closed") return;
      try {
        this.#socket.send(result.record);
        this.#handed += result.record.length;
      } catch {
        this.close(E2E_CLOSE.goingAway);
      }
    });
  }
}

export class PhoneSession {
  readonly #inner: EncryptedMuxSession;

  constructor(
    socket: WebSocketLike,
    keys: SessionKeys,
    options: { timers?: SessionTimers; onGoAway?: (code: number) => void } = {},
  ) {
    this.#inner = new EncryptedMuxSession("phone", socket, keys, options);
  }

  get state(): SessionLifecycleState {
    return this.#inner.state;
  }

  get removed(): boolean {
    return this.#inner.removed;
  }

  get handshakeHash(): Bytes {
    return this.#inner.handshakeHash;
  }

  get closed(): Promise<number> {
    return this.#inner.closed;
  }

  open(): E2EStream {
    return this.#inner.open();
  }

  receiveEarly(event: MessageEvent): void {
    this.#inner.receiveEvent(event);
  }

  shutdown(): void {
    this.#inner.shutdown();
  }

  close(code: number): void {
    this.#inner.close(code);
  }
}

export interface DialPhoneSessionOptions extends SessionTimers {
  url: string;
  remoteStatic: Uint8Array;
  psk: Uint8Array;
  app?: string;
  relay?: { hostId: Uint8Array; adm: Uint8Array };
  timeoutMs?: number;
  WebSocketImpl?: WebSocketConstructor;
  onGoAway?: (code: number) => void;
}

function parseRetryDelay(reason: string): number | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(reason);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  if (!("retryInMs" in parsed)) return undefined;
  const value = parsed.retryInMs;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? Math.min(value, MAX_RETRY_MS)
    : undefined;
}

function isRelayReadyMessage(text: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  return (
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) && "t" in parsed && parsed.t === "ready"
  );
}

function closedEventToError(event: CloseEvent, removed = false): SessionClosedError {
  return new SessionClosedError(
    event.code,
    event.code === E2E_CLOSE.relayBusy ? parseRetryDelay(event.reason) : undefined,
    removed,
  );
}

/** Dials a desktop host over the blind relay (or direct E2E WebSocket) and completes Noise IKpsk2. */
export async function dialPhoneSession(options: DialPhoneSessionOptions): Promise<PhoneSession> {
  const WS: WebSocketConstructor = options.WebSocketImpl ?? WebSocket;
  const { relay } = options;
  const helloPromise = phoneHello({
    remoteStatic: options.remoteStatic,
    psk: options.psk,
    transport: relay ? TRANSPORT_RELAY : TRANSPORT_DIRECT,
    app: options.app ?? CREWBOT_MOBILE_AGENT,
  });
  void helloPromise.catch(() => undefined);

  const preAuth = relay ? JSON.stringify({ t: "phone", v: 1, hid: b64u(relay.hostId), adm: b64u(relay.adm) }) : null;
  const socket = new WS(options.url, [relay ? CREWBOT_RELAY_SUBPROTOCOL : CREWBOT_E2E_PROTOCOL]);
  socket.binaryType = "arraybuffer";

  return new Promise((resolve, reject) => {
    let stage: "connecting" | "relay" | "message2" | "finishing" | "done" = "connecting";
    const early: MessageEvent[] = [];
    let earlyBytes = 0;
    let overflowed = false;
    let closedWhileFinishing: CloseEvent | null = null;
    let noiseTimer: ReturnType<typeof setTimeout> | undefined;

    const fail = (error: Error, closeCode?: number): void => {
      if (stage === "done") return;
      stage = "done";
      clearTimeout(attemptTimer);
      if (noiseTimer !== undefined) clearTimeout(noiseTimer);
      reject(error);
      if (closeCode !== undefined) closeSocket(socket, closeCode);
    };

    const attemptTimer = setTimeout(
      () => fail(new SessionClosedError(E2E_CLOSE.deadline), E2E_CLOSE.deadline),
      options.timeoutMs ?? HANDSHAKE_DEADLINE_MS + (relay ? RELAY_EXTRA_MS : 0),
    );

    const sendMessage1 = (): void => {
      stage = "message2";
      noiseTimer = setTimeout(
        () => fail(new SessionClosedError(E2E_CLOSE.deadline), E2E_CLOSE.deadline),
        options.handshakeDeadlineMs ?? HANDSHAKE_DEADLINE_MS,
      );
      void helloPromise.then(
        (started) => {
          if (stage === "message2") socket.send(started.message1);
        },
        (error: unknown) => {
          fail(error instanceof Error ? error : new Error(String(error)), E2E_CLOSE.normal);
        },
      );
    };

    socket.onopen = () => {
      if (!preAuth) {
        sendMessage1();
        return;
      }
      stage = "relay";
      socket.send(preAuth);
    };

    socket.onmessage = (event: MessageEvent) => {
      if (stage === "relay") {
        if (typeof event.data === "string" && isRelayReadyMessage(event.data)) {
          sendMessage1();
          return;
        }
        fail(new SessionClosedError(E2E_CLOSE.relayBadMessage), E2E_CLOSE.normal);
        return;
      }
      if (stage === "finishing") {
        if (overflowed) return;
        const size =
          typeof event.data === "string"
            ? event.data.length
            : event.data instanceof ArrayBuffer
              ? event.data.byteLength
              : ArrayBuffer.isView(event.data)
                ? event.data.byteLength
                : 0;
        earlyBytes += size;
        if (early.length < MAX_EARLY_RECORDS && earlyBytes <= MAX_EARLY_BYTES) {
          early.push(event);
          return;
        }
        overflowed = true;
        early.length = 0;
        return;
      }
      if (stage !== "message2" || typeof event.data === "string") {
        fail(new SessionClosedError(E2E_CLOSE.protocol), E2E_CLOSE.protocol);
        return;
      }
      stage = "finishing";
      void readBinaryEvent(event.data)
        .then(async (binary) => {
          if (!binary) throw new NoiseError("bad_message2");
          const started = await helloPromise;
          return started.finish(binary);
        })
        .then(
          (keys) => {
            if (stage !== "finishing") return;
            if (overflowed) {
              fail(new SessionClosedError(E2E_CLOSE.protocol), E2E_CLOSE.protocol);
              return;
            }
            stage = "done";
            clearTimeout(attemptTimer);
            if (noiseTimer !== undefined) clearTimeout(noiseTimer);
            const session = new PhoneSession(socket, keys, {
              timers: options,
              onGoAway: options.onGoAway,
            });
            for (const message of early) session.receiveEarly(message);
            if (!closedWhileFinishing) {
              resolve(session);
              return;
            }
            const closeEvent = closedWhileFinishing;
            socket.onclose?.(closeEvent);
            void session.closed.then((code) => {
              reject(
                code === closeEvent.code
                  ? closedEventToError(closeEvent, session.removed)
                  : new SessionClosedError(code, undefined, session.removed),
              );
            });
          },
          (error: unknown) => {
            fail(error instanceof Error ? error : new Error(String(error)), E2E_CLOSE.protocol);
          },
        );
    };

    socket.onclose = (event: CloseEvent) => {
      if (stage === "finishing") {
        closedWhileFinishing = event;
      } else {
        fail(closedEventToError(event));
      }
    };
    socket.onerror = () => undefined;
  });
}

export interface HostSessionOptions<Id> extends SessionTimers {
  socket: WebSocketLike;
  staticKey: KeyPair;
  transport: TransportByte;
  candidates(): readonly PskCandidate<Id>[];
  onStream(stream: E2EStream, peerId: Id): void;
  onAuthenticated?(peerId: Id, payload1: Payload1): void;
}

/** Desktop host side of an E2E encrypted session over a spliced relay data socket or direct E2E socket. */
export class HostSession<Id> {
  readonly #socket: WebSocketLike;
  readonly #options: HostSessionOptions<Id>;
  readonly #resolveReady: () => void;
  readonly #rejectReady: (error: Error) => void;
  readonly #resolveClosed: (code: number) => void;
  readonly ready: Promise<void>;
  readonly closed: Promise<number>;
  #inner: EncryptedMuxSession | null = null;
  #peerId: Id | null = null;
  #settled = false;
  #handshaking = false;
  #deadlineTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: HostSessionOptions<Id>) {
    this.#socket = options.socket;
    this.#options = options;
    const readyDeferred = createDeferred<void>();
    const closedDeferred = createDeferred<number>();
    this.ready = readyDeferred.promise;
    this.closed = closedDeferred.promise;
    this.#resolveReady = () => readyDeferred.resolve(undefined);
    this.#rejectReady = (error) => readyDeferred.reject(error);
    this.#resolveClosed = (code) => closedDeferred.resolve(code);
    void this.ready.catch(() => undefined);

    this.#deadlineTimer = setTimeout(
      () => this.close(E2E_CLOSE.deadline),
      options.handshakeDeadlineMs ?? HANDSHAKE_DEADLINE_MS,
    );

    options.socket.onmessage = (event: MessageEvent) => {
      this.#onHandshakeMessage(event);
    };
    options.socket.onclose = (event: CloseEvent) => {
      this.#endBeforeReady(event.code);
    };
    options.socket.onerror = () => undefined;
  }

  get peerId(): Id | null {
    return this.#peerId;
  }

  setPeerId(nextPeerId: Id): void {
    this.#peerId = nextPeerId;
  }

  get state(): "handshake" | SessionLifecycleState {
    if (this.#inner) return this.#inner.state;
    return this.#settled ? "closed" : "handshake";
  }

  /** 32-byte Noise IKpsk2 `handshakeHash` once authentication succeeds, or `null` before ready. */
  get handshakeHash(): Bytes | null {
    return this.#inner?.handshakeHash ?? null;
  }

  #onHandshakeMessage(event: MessageEvent): void {
    if (this.#settled || this.#handshaking) return;
    if (typeof event.data === "string") {
      this.close(E2E_CLOSE.rejected);
      return;
    }
    this.#handshaking = true;
    const earlyMessages: MessageEvent[] = [];
    this.#socket.onmessage = (nextEvent: MessageEvent) => {
      if (earlyMessages.length < MAX_EARLY_RECORDS) earlyMessages.push(nextEvent);
    };

    void readBinaryEvent(event.data)
      .then(async (binary) => {
        if (!binary) return null;
        return hostAccept(
          {
            staticKey: this.#options.staticKey,
            transport: this.#options.transport,
            candidates: this.#options.candidates(),
          },
          binary,
        );
      })
      .then(
        (accepted) => {
          if (this.#settled) return;
          if (!accepted) {
            this.close(E2E_CLOSE.rejected);
            return;
          }
          if (this.#deadlineTimer) clearTimeout(this.#deadlineTimer);
          this.#deadlineTimer = null;
          this.#peerId = accepted.id;
          this.#socket.send(accepted.message2);
          const inner = new EncryptedMuxSession("computer", this.#socket, accepted.keys, {
            timers: this.#options,
            onStream: (stream) => {
              const currentPeer = this.#peerId;
              if (currentPeer !== null) this.#options.onStream(stream, currentPeer);
            },
          });
          this.#inner = inner;
          void inner.closed.then((code) => {
            this.#settled = true;
            this.#resolveClosed(code);
          });
          this.#options.onAuthenticated?.(accepted.id, accepted.payload1);
          this.#resolveReady();
          for (const queued of earlyMessages) inner.receiveEvent(queued);
        },
        () => {
          this.close(E2E_CLOSE.rejected);
        },
      );
  }

  revoke(): void {
    if (this.#inner) {
      this.#inner.revoke();
      return;
    }
    this.close(E2E_CLOSE.rejected);
  }

  shutdown(): void {
    if (this.#inner) {
      this.#inner.shutdown();
      return;
    }
    this.close(E2E_CLOSE.normal);
  }

  close(code: number): void {
    if (this.#inner) {
      this.#inner.close(code);
      return;
    }
    closeSocket(this.#socket, code);
    this.#endBeforeReady(code);
  }

  #endBeforeReady(code: number): void {
    if (this.#settled || this.#inner) return;
    this.#settled = true;
    if (this.#deadlineTimer) clearTimeout(this.#deadlineTimer);
    this.#deadlineTimer = null;
    this.#rejectReady(new SessionClosedError(code));
    this.#resolveClosed(code);
  }
}
