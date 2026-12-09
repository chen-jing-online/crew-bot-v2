import type { Bytes } from "./bytes";

export const YAMUX_VERSION = 0;
export const YAMUX_TYPE = { data: 0, windowUpdate: 1, ping: 2, goAway: 3 } as const;
export const YAMUX_FLAG = { syn: 0x1, ack: 0x2, fin: 0x4, rst: 0x8 } as const;
const KNOWN_FLAGS = 0xf;

/**
 * `removed` (3) is sent exclusively from the desktop host to the phone inside the encrypted session
 * right before closing with `4001`, so an untrusted relay cannot forge device revocation.
 */
export const YAMUX_GO_AWAY = { normal: 0, protocol: 1, internal: 2, removed: 3 } as const;

export const YAMUX_HEADER_BYTES = 12;
export const YAMUX_MAX_DATA_PAYLOAD = 65_507;
export const YAMUX_INITIAL_WINDOW = 256 * 1024;
export const YAMUX_STREAM_WINDOW = 2 * 1024 * 1024;
export const YAMUX_OPEN_WINDOW_DELTA = YAMUX_STREAM_WINDOW - YAMUX_INITIAL_WINDOW;
export const YAMUX_WINDOW_UPDATE_AFTER = 1024 * 1024;
export const YAMUX_MAX_STREAMS = 64;
export const YAMUX_MAX_STREAM_ID = 2 ** 31 - 1;
export const YAMUX_PING_INTERVAL_MS = 20_000;
export const YAMUX_PING_TIMEOUT_MS = 10_000;

export type YamuxFrameType = (typeof YAMUX_TYPE)[keyof typeof YAMUX_TYPE];

export interface YamuxFrame {
  type: YamuxFrameType;
  flags: number;
  streamId: number;
  length: number;
  data?: Uint8Array;
}

export class YamuxError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`yamux: ${reason}`);
    this.name = "YamuxError";
    this.reason = reason;
  }
}

export function encodeYamuxFrame(frame: YamuxFrame): Bytes {
  const payload = frame.type === YAMUX_TYPE.data ? (frame.data ?? new Uint8Array(0)) : new Uint8Array(0);
  if (frame.type === YAMUX_TYPE.data && payload.length !== frame.length) throw new YamuxError("data_length");
  if (payload.length > YAMUX_MAX_DATA_PAYLOAD) throw new YamuxError("data_too_large");
  const out = new Uint8Array(new ArrayBuffer(YAMUX_HEADER_BYTES + payload.length));
  const view = new DataView(out.buffer);
  view.setUint8(0, YAMUX_VERSION);
  view.setUint8(1, frame.type);
  view.setUint16(2, frame.flags);
  view.setUint32(4, frame.streamId);
  view.setUint32(8, frame.length);
  out.set(payload, YAMUX_HEADER_BYTES);
  return out;
}

function toFrameType(raw: number): YamuxFrameType {
  if (raw === 0 || raw === 1 || raw === 2 || raw === 3) return raw;
  throw new YamuxError("type");
}

export function decodeYamuxFrame(bytes: Uint8Array): YamuxFrame {
  if (bytes.length < YAMUX_HEADER_BYTES) throw new YamuxError("short_frame");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint8(0) !== YAMUX_VERSION) throw new YamuxError("version");
  const type = toFrameType(view.getUint8(1));
  const flags = view.getUint16(2);
  if ((flags & ~KNOWN_FLAGS) !== 0) throw new YamuxError("flags");
  const streamId = view.getUint32(4);
  const length = view.getUint32(8);

  if (type === YAMUX_TYPE.data) {
    if (length > YAMUX_MAX_DATA_PAYLOAD) throw new YamuxError("data_too_large");
    if (bytes.length !== YAMUX_HEADER_BYTES + length) throw new YamuxError("data_length");
    if (streamId === 0) throw new YamuxError("stream_zero");
    return { type, flags, streamId, length, data: bytes.subarray(YAMUX_HEADER_BYTES) };
  }
  if (bytes.length !== YAMUX_HEADER_BYTES) throw new YamuxError("trailing_bytes");
  if (type === YAMUX_TYPE.windowUpdate) {
    if (streamId === 0) throw new YamuxError("stream_zero");
  } else {
    if (streamId !== 0) throw new YamuxError("session_frame_stream");
    if (type === YAMUX_TYPE.ping && flags !== YAMUX_FLAG.syn && flags !== YAMUX_FLAG.ack) {
      throw new YamuxError("ping_flags");
    }
    if (type === YAMUX_TYPE.goAway && flags !== 0) throw new YamuxError("goaway_flags");
  }
  return { type, flags, streamId, length };
}

export const openFrame = (streamId: number): YamuxFrame => ({
  type: YAMUX_TYPE.windowUpdate,
  flags: YAMUX_FLAG.syn,
  streamId,
  length: YAMUX_OPEN_WINDOW_DELTA,
});
export const acceptFrame = (streamId: number): YamuxFrame => ({
  type: YAMUX_TYPE.windowUpdate,
  flags: YAMUX_FLAG.ack,
  streamId,
  length: YAMUX_OPEN_WINDOW_DELTA,
});
export const resetFrame = (streamId: number): YamuxFrame => ({
  type: YAMUX_TYPE.windowUpdate,
  flags: YAMUX_FLAG.rst,
  streamId,
  length: 0,
});
export const finFrame = (streamId: number): YamuxFrame => ({
  type: YAMUX_TYPE.windowUpdate,
  flags: YAMUX_FLAG.fin,
  streamId,
  length: 0,
});
export const windowFrame = (streamId: number, delta: number): YamuxFrame => ({
  type: YAMUX_TYPE.windowUpdate,
  flags: 0,
  streamId,
  length: delta,
});
export const dataFrame = (streamId: number, data: Uint8Array, flags = 0): YamuxFrame => ({
  type: YAMUX_TYPE.data,
  flags,
  streamId,
  length: data.length,
  data,
});
export const pingFrame = (value: number, flags: number = YAMUX_FLAG.syn): YamuxFrame => ({
  type: YAMUX_TYPE.ping,
  flags,
  streamId: 0,
  length: value >>> 0,
});
export const goAwayFrame = (code: number): YamuxFrame => ({
  type: YAMUX_TYPE.goAway,
  flags: 0,
  streamId: 0,
  length: code,
});

export type YamuxRole = "phone" | "computer";

interface StreamState {
  established: boolean;
  receiveWindow: number;
  sendWindow: number;
  uncredited: number;
  localFin: boolean;
  remoteFin: boolean;
}

export interface YamuxEvents {
  send(frame: YamuxFrame): void;
  opened?(streamId: number): void;
  accepted?(streamId: number): void;
  data(streamId: number, data: Uint8Array): void;
  ended(streamId: number): void;
  reset(streamId: number): void;
  writable(streamId: number): void;
  goAway?(code: number): void;
  pong?(value: number): void;
}

export class YamuxMux {
  readonly role: YamuxRole;
  readonly #events: YamuxEvents;
  readonly #streams = new Map<number, StreamState>();
  #highestId = 0;
  #peerGoneAway = false;
  #localGoneAway = false;

  constructor(role: YamuxRole, events: YamuxEvents) {
    this.role = role;
    this.#events = events;
  }

  get activeStreams(): number {
    return this.#streams.size;
  }

  get peerGoneAway(): boolean {
    return this.#peerGoneAway;
  }

  has(streamId: number): boolean {
    return this.#streams.has(streamId);
  }

  sendWindow(streamId: number): number {
    return this.#streams.get(streamId)?.sendWindow ?? 0;
  }

  open(): number {
    if (this.role !== "phone") throw new YamuxError("computer_open");
    if (this.#localGoneAway || this.#peerGoneAway) throw new YamuxError("gone_away");
    if (this.#streams.size >= YAMUX_MAX_STREAMS) throw new YamuxError("too_many_streams");
    const streamId = this.#highestId === 0 ? 1 : this.#highestId + 2;
    if (streamId > YAMUX_MAX_STREAM_ID) throw new YamuxError("ids_exhausted");
    this.#highestId = streamId;
    this.#streams.set(streamId, {
      established: false,
      receiveWindow: YAMUX_INITIAL_WINDOW + YAMUX_OPEN_WINDOW_DELTA,
      sendWindow: YAMUX_INITIAL_WINDOW,
      uncredited: 0,
      localFin: false,
      remoteFin: false,
    });
    this.#events.send(openFrame(streamId));
    return streamId;
  }

  accept(streamId: number): void {
    const stream = this.#streams.get(streamId);
    if (!stream || stream.established || this.role !== "computer") return;
    stream.established = true;
    stream.receiveWindow += YAMUX_OPEN_WINDOW_DELTA;
    this.#events.send(acceptFrame(streamId));
  }

  write(streamId: number, data: Uint8Array): number {
    const stream = this.#streams.get(streamId);
    if (!stream || stream.localFin || (this.role === "computer" && !stream.established)) return 0;
    const size = Math.min(data.length, stream.sendWindow, YAMUX_MAX_DATA_PAYLOAD);
    if (size === 0) return 0;
    stream.sendWindow -= size;
    this.#events.send(dataFrame(streamId, data.subarray(0, size)));
    return size;
  }

  finish(streamId: number): void {
    const stream = this.#streams.get(streamId);
    if (!stream || stream.localFin) return;
    stream.localFin = true;
    this.#events.send(finFrame(streamId));
    this.#closeIfDone(streamId, stream);
  }

  reset(streamId: number): void {
    if (!this.#streams.delete(streamId)) return;
    this.#events.send(resetFrame(streamId));
    this.#events.reset(streamId);
  }

  consumed(streamId: number, bytes: number): void {
    const stream = this.#streams.get(streamId);
    if (!stream || stream.remoteFin) return;
    stream.uncredited += bytes;
    if (stream.uncredited < YAMUX_WINDOW_UPDATE_AFTER) return;
    const delta = stream.uncredited;
    stream.uncredited = 0;
    stream.receiveWindow += delta;
    this.#events.send(windowFrame(streamId, delta));
  }

  ping(value: number): void {
    this.#events.send(pingFrame(value));
  }

  goAway(code: number = YAMUX_GO_AWAY.normal): void {
    if (this.role === "phone" && code === YAMUX_GO_AWAY.removed) throw new YamuxError("phone_removed");
    this.#localGoneAway = true;
    this.#events.send(goAwayFrame(code));
  }

  protocolError(): void {
    this.goAway(YAMUX_GO_AWAY.protocol);
    this.closeAll();
  }

  closeAll(): void {
    const ids = [...this.#streams.keys()];
    this.#streams.clear();
    for (const id of ids) this.#events.reset(id);
  }

  receive(frame: YamuxFrame): void {
    if (frame.type === YAMUX_TYPE.ping) {
      if (frame.flags === YAMUX_FLAG.syn) this.#events.send(pingFrame(frame.length, YAMUX_FLAG.ack));
      else this.#events.pong?.(frame.length);
      return;
    }
    if (frame.type === YAMUX_TYPE.goAway) {
      if (this.role === "computer" && frame.length === YAMUX_GO_AWAY.removed) {
        throw new YamuxError("phone_removed");
      }
      this.#peerGoneAway = true;
      this.#events.goAway?.(frame.length);
      return;
    }
    if (frame.flags & YAMUX_FLAG.syn) {
      this.#receiveOpen(frame);
      return;
    }
    if (frame.flags & YAMUX_FLAG.ack) {
      this.#receiveAck(frame);
      return;
    }
    const stream = this.#known(frame.streamId);
    if (!stream) return;
    this.#receiveOnStream(frame.streamId, stream, frame);
  }

  #known(streamId: number): StreamState | null {
    if (streamId % 2 === 0 || streamId > this.#highestId) throw new YamuxError("unknown_stream");
    return this.#streams.get(streamId) ?? null;
  }

  #receiveOpen(frame: YamuxFrame): void {
    if (this.role === "phone") throw new YamuxError("computer_opened_stream");
    if (frame.type !== YAMUX_TYPE.windowUpdate || frame.flags !== YAMUX_FLAG.syn) {
      throw new YamuxError("open_flags");
    }
    if (frame.streamId % 2 === 0) throw new YamuxError("even_stream");
    if (frame.streamId <= this.#highestId) throw new YamuxError("stream_reused");
    this.#highestId = frame.streamId;
    if (this.#localGoneAway || this.#streams.size >= YAMUX_MAX_STREAMS) {
      this.#events.send(resetFrame(frame.streamId));
      return;
    }
    this.#streams.set(frame.streamId, {
      established: false,
      receiveWindow: YAMUX_INITIAL_WINDOW,
      sendWindow: YAMUX_INITIAL_WINDOW + frame.length,
      uncredited: 0,
      localFin: false,
      remoteFin: false,
    });
    this.#events.opened?.(frame.streamId);
  }

  #receiveAck(frame: YamuxFrame): void {
    if (this.role === "computer") throw new YamuxError("phone_ack");
    if (
      frame.type !== YAMUX_TYPE.windowUpdate ||
      (frame.flags & ~(YAMUX_FLAG.ack | YAMUX_FLAG.fin | YAMUX_FLAG.rst)) !== 0
    ) {
      throw new YamuxError("ack_flags");
    }
    const stream = this.#known(frame.streamId);
    if (!stream) return;
    if (stream.established) throw new YamuxError("duplicate_ack");
    stream.established = true;
    this.#events.accepted?.(frame.streamId);
    if (!this.#isCurrentStream(frame.streamId, stream)) return;
    this.#receiveOnStream(frame.streamId, stream, { ...frame, flags: frame.flags & ~YAMUX_FLAG.ack });
  }

  #receiveOnStream(streamId: number, stream: StreamState, frame: YamuxFrame): void {
    if (frame.flags & YAMUX_FLAG.rst) {
      this.#streams.delete(streamId);
      this.#events.reset(streamId);
      return;
    }
    if (stream.remoteFin && (frame.type === YAMUX_TYPE.data || frame.flags & YAMUX_FLAG.fin)) {
      throw new YamuxError("data_after_fin");
    }
    if (frame.type === YAMUX_TYPE.data) {
      if (this.role === "phone" && !stream.established) throw new YamuxError("data_before_ack");
      if (frame.length > stream.receiveWindow) throw new YamuxError("window_exceeded");
      stream.receiveWindow -= frame.length;
      if (frame.length > 0 && frame.data) this.#events.data(streamId, frame.data);
    } else if (frame.length > 0) {
      stream.sendWindow += frame.length;
      this.#events.writable(streamId);
    }
    if (!this.#isCurrentStream(streamId, stream)) return;
    if (frame.flags & YAMUX_FLAG.fin) {
      stream.remoteFin = true;
      this.#events.ended(streamId);
      this.#closeIfDone(streamId, stream);
    }
  }

  #isCurrentStream(streamId: number, stream: StreamState): boolean {
    return this.#streams.get(streamId) === stream;
  }

  #closeIfDone(streamId: number, stream: StreamState): void {
    if (stream.localFin && stream.remoteFin) this.#streams.delete(streamId);
  }
}
