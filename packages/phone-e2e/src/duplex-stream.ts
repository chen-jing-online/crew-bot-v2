import { type Bytes, concat, copyBytes, utf8 } from "./bytes";
import { type ByteStream, type StreamHttpHandler, serveHttpStream } from "./http-over-stream";

/** ASCII route preamble sent as the opening line of a full-duplex Yamux stream (`CREWBOT-DUPLEX/1 <path>\n`). */
export const DUPLEX_PREAMBLE_PREFIX = "CREWBOT-DUPLEX/1 ";

/** Maximum byte length of the opening `CREWBOT-DUPLEX/1 <path>\n` preamble line. */
export const MAX_DUPLEX_PREAMBLE_BYTES = 2_048;

/** Per-frame binary header size: 4-byte big-endian payload length + 1-byte frame type. */
export const DUPLEX_FRAME_HEADER_BYTES = 5;

/** Maximum payload bytes allowed in a single duplex frame. */
export const MAX_DUPLEX_FRAME_BYTES = 4 * 1024 * 1024;

/** Discriminator byte carried at offset 4 of every duplex frame header. */
export const DUPLEX_FRAME_TYPE = {
  json: 0x01,
  binary: 0x02,
} as const;

export type DuplexFrameType = (typeof DUPLEX_FRAME_TYPE)[keyof typeof DUPLEX_FRAME_TYPE];

export interface DuplexJsonFrame<T = unknown> {
  readonly type: typeof DUPLEX_FRAME_TYPE.json;
  readonly json: T;
  readonly text: string;
}

export interface DuplexBinaryFrame {
  readonly type: typeof DUPLEX_FRAME_TYPE.binary;
  readonly data: Bytes;
}

export type DuplexFrame<T = unknown> = DuplexJsonFrame<T> | DuplexBinaryFrame;

export class DuplexProtocolError extends Error {
  constructor(message: string) {
    super(`crewbot-e2e duplex: ${message}`);
    this.name = "DuplexProtocolError";
  }
}

/** Full-duplex framed channel multiplexed over a single encrypted Yamux `ByteStream`. */
export interface DuplexStream {
  readonly path: string;
  readonly closed: Promise<void>;
  sendJson(payload: unknown): Promise<void>;
  sendBinary(data: Uint8Array): Promise<void>;
  receive(): Promise<DuplexFrame | null>;
  frames(): AsyncIterableIterator<DuplexFrame>;
  close(): void;
  abort(reason?: unknown): void;
}

export interface OpenDuplexStreamOptions {
  readonly signal?: AbortSignal;
  readonly maxFrameBytes?: number;
}

export type DuplexStreamHandler = (path: string, stream: DuplexStream) => Promise<void> | void;

const LINE_FEED = 0x0a;
const strictUtf8Decoder = new TextDecoder("utf-8", { fatal: true });

function validateDuplexPath(path: string): void {
  if (!path.startsWith("/") || path.length === 0) {
    throw new DuplexProtocolError("path must start with '/'");
  }
  for (let i = 0; i < path.length; i += 1) {
    const code = path.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      throw new DuplexProtocolError("path must not contain spaces or control characters");
    }
  }
}

function resolveMaxFrameBytes(customMax?: number): number {
  if (customMax === undefined) return MAX_DUPLEX_FRAME_BYTES;
  if (!Number.isSafeInteger(customMax) || customMax < 1 || customMax > MAX_DUPLEX_FRAME_BYTES) {
    throw new DuplexProtocolError(`maxFrameBytes must be between 1 and ${MAX_DUPLEX_FRAME_BYTES}`);
  }
  return customMax;
}

function encodeFramePacket(frameType: DuplexFrameType, payload: Uint8Array, maxFrameBytes: number): Bytes {
  if (payload.byteLength > maxFrameBytes) {
    throw new DuplexProtocolError(`frame payload (${payload.byteLength} bytes) exceeds limit (${maxFrameBytes} bytes)`);
  }
  const packet = new Uint8Array(new ArrayBuffer(DUPLEX_FRAME_HEADER_BYTES + payload.byteLength));
  const view = new DataView(packet.buffer);
  view.setUint32(0, payload.byteLength, false);
  view.setUint8(4, frameType);
  packet.set(payload, DUPLEX_FRAME_HEADER_BYTES);
  return packet;
}

class DuplexFrameReader {
  readonly #reader: ReadableStreamDefaultReader<Uint8Array>;
  #held: Uint8Array = new Uint8Array(0);
  #released = false;

  constructor(readable: ReadableStream<Uint8Array>) {
    this.#reader = readable.getReader();
  }

  async #pullMore(): Promise<boolean> {
    if (this.#released) return false;
    const next = await this.#reader.read();
    if (next.done) return false;
    if (next.value.byteLength === 0) return this.#pullMore();
    this.#held = this.#held.byteLength > 0 ? concat(this.#held, next.value) : next.value;
    return true;
  }

  async readPreambleLine(maxBytes: number): Promise<string> {
    let searchFrom = 0;
    for (;;) {
      for (let i = searchFrom; i < this.#held.byteLength; i += 1) {
        if (this.#held[i] === LINE_FEED) {
          if (i + 1 > maxBytes) {
            throw new DuplexProtocolError(`preamble exceeds ${maxBytes} bytes`);
          }
          const lineBytes = this.#held.subarray(0, i);
          this.#held = this.#held.subarray(i + 1);
          try {
            return strictUtf8Decoder.decode(lineBytes);
          } catch {
            throw new DuplexProtocolError("preamble is not valid UTF-8");
          }
        }
      }
      if (this.#held.byteLength >= maxBytes) {
        throw new DuplexProtocolError(`preamble exceeds ${maxBytes} bytes`);
      }
      searchFrom = this.#held.byteLength;
      if (!(await this.#pullMore())) {
        throw new DuplexProtocolError("stream ended before preamble newline");
      }
    }
  }

  async readFrame(maxFrameBytes: number): Promise<DuplexFrame | null> {
    while (this.#held.byteLength < DUPLEX_FRAME_HEADER_BYTES) {
      if (!(await this.#pullMore())) {
        if (this.#held.byteLength === 0) return null;
        throw new DuplexProtocolError("stream ended inside frame header");
      }
    }

    const headerView = new DataView(this.#held.buffer, this.#held.byteOffset, DUPLEX_FRAME_HEADER_BYTES);
    const payloadLength = headerView.getUint32(0, false);
    const rawType = headerView.getUint8(4);

    if (payloadLength > maxFrameBytes) {
      throw new DuplexProtocolError(`frame payload (${payloadLength} bytes) exceeds limit (${maxFrameBytes} bytes)`);
    }
    if (rawType !== DUPLEX_FRAME_TYPE.json && rawType !== DUPLEX_FRAME_TYPE.binary) {
      throw new DuplexProtocolError(`unknown frame type 0x${rawType.toString(16).padStart(2, "0")}`);
    }

    this.#held = this.#held.subarray(DUPLEX_FRAME_HEADER_BYTES);

    while (this.#held.byteLength < payloadLength) {
      if (!(await this.#pullMore())) {
        throw new DuplexProtocolError("stream ended inside frame payload");
      }
    }

    const payload = copyBytes(this.#held.subarray(0, payloadLength));
    this.#held = this.#held.subarray(payloadLength);

    if (rawType === DUPLEX_FRAME_TYPE.binary) {
      return { type: DUPLEX_FRAME_TYPE.binary, data: payload };
    }

    let text: string;
    try {
      text = strictUtf8Decoder.decode(payload);
    } catch {
      throw new DuplexProtocolError("JSON frame is not valid UTF-8");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new DuplexProtocolError("JSON frame contains malformed JSON");
    }
    return {
      type: DUPLEX_FRAME_TYPE.json,
      json: parsed,
      text,
    };
  }

  release(): void {
    if (this.#released) return;
    this.#released = true;
    try {
      this.#reader.releaseLock();
    } catch {
      // Reader lock is still held by an active read; cancel() will settle it.
    }
  }

  cancel(reason?: unknown): void {
    if (this.#released) return;
    this.#released = true;
    void this.#reader.cancel(reason).catch(() => {
      try {
        this.#reader.releaseLock();
      } catch {
        // Already released.
      }
    });
  }
}

class FramedDuplexStream implements DuplexStream {
  readonly path: string;
  readonly closed: Promise<void>;
  readonly #stream: ByteStream;
  readonly #reader: DuplexFrameReader;
  readonly #maxFrameBytes: number;
  readonly #resolveClosed: () => void;
  #writeChain: Promise<void> = Promise.resolve();
  #readChain: Promise<DuplexFrame | null> = Promise.resolve(null);
  #localClosed = false;
  #aborted = false;

  constructor(path: string, stream: ByteStream, reader: DuplexFrameReader, options?: OpenDuplexStreamOptions) {
    this.path = path;
    this.#stream = stream;
    this.#reader = reader;
    this.#maxFrameBytes = resolveMaxFrameBytes(options?.maxFrameBytes);

    let resolveClosedFn: () => void = () => undefined;
    this.closed = new Promise<void>((resolve) => {
      resolveClosedFn = resolve;
    });
    this.#resolveClosed = resolveClosedFn;

    const signal = options?.signal;
    const onAbort = (): void => {
      this.abort(signal?.reason);
    };
    if (signal) {
      if (signal.aborted) {
        this.abort(signal.reason);
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    }

    void stream.closed.finally(() => {
      signal?.removeEventListener("abort", onAbort);
      this.#resolveClosed();
    });
  }

  sendJson(payload: unknown): Promise<void> {
    if (this.#localClosed || this.#aborted) {
      return Promise.reject(new DuplexProtocolError("duplex stream is closed"));
    }
    let serialized: string | undefined;
    try {
      serialized = JSON.stringify(payload);
    } catch (error) {
      return Promise.reject(
        new DuplexProtocolError(error instanceof Error ? error.message : "failed to serialize JSON frame"),
      );
    }
    if (serialized === undefined) {
      return Promise.reject(new DuplexProtocolError("JSON payload must be serializable"));
    }
    let packet: Bytes;
    try {
      packet = encodeFramePacket(DUPLEX_FRAME_TYPE.json, utf8(serialized), this.#maxFrameBytes);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.#enqueueWrite(packet);
  }

  sendBinary(data: Uint8Array): Promise<void> {
    if (this.#localClosed || this.#aborted) {
      return Promise.reject(new DuplexProtocolError("duplex stream is closed"));
    }
    let packet: Bytes;
    try {
      packet = encodeFramePacket(DUPLEX_FRAME_TYPE.binary, data, this.#maxFrameBytes);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.#enqueueWrite(packet);
  }

  #enqueueWrite(packet: Bytes): Promise<void> {
    const next = this.#writeChain.then(async () => {
      if (this.#aborted) {
        throw new DuplexProtocolError("duplex stream was aborted");
      }
      await this.#stream.write(packet);
    });
    this.#writeChain = next.catch(() => undefined);
    return next;
  }

  receive(): Promise<DuplexFrame | null> {
    const next = this.#readChain.then(async () => {
      if (this.#aborted) {
        throw new DuplexProtocolError("duplex stream was aborted");
      }
      try {
        const frame = await this.#reader.readFrame(this.#maxFrameBytes);
        if (frame === null) {
          this.#reader.release();
        }
        return frame;
      } catch (error) {
        this.abort(error);
        throw error;
      }
    });
    this.#readChain = next.then(
      () => null,
      () => null,
    );
    return next;
  }

  frames(): AsyncIterableIterator<DuplexFrame> {
    const iterator: AsyncIterableIterator<DuplexFrame> = {
      [Symbol.asyncIterator]() {
        return iterator;
      },
      next: async (): Promise<IteratorResult<DuplexFrame>> => {
        const frame = await this.receive();
        if (frame === null) {
          return { value: undefined, done: true };
        }
        return { value: frame, done: false };
      },
      return: async (): Promise<IteratorResult<DuplexFrame>> => {
        this.close();
        return { value: undefined, done: true };
      },
    };
    return iterator;
  }

  close(): void {
    if (this.#localClosed || this.#aborted) return;
    this.#localClosed = true;
    void this.#writeChain.finally(() => {
      if (!this.#aborted) {
        this.#stream.end();
      }
    });
  }

  abort(reason?: unknown): void {
    if (this.#aborted) return;
    this.#aborted = true;
    this.#localClosed = true;
    this.#reader.cancel(reason);
    this.#stream.reset();
    this.#resolveClosed();
  }
}

/** Opens a client-initiated full-duplex stream for `path` over a Yamux `ByteStream` factory. */
export async function openDuplexStream(
  open: () => ByteStream,
  path: string,
  options?: OpenDuplexStreamOptions,
): Promise<DuplexStream> {
  options?.signal?.throwIfAborted();
  validateDuplexPath(path);
  const maxFrameBytes = resolveMaxFrameBytes(options?.maxFrameBytes);
  const preambleBytes = utf8(`${DUPLEX_PREAMBLE_PREFIX}${path}\n`);
  if (preambleBytes.byteLength > MAX_DUPLEX_PREAMBLE_BYTES) {
    throw new DuplexProtocolError(`preamble (${preambleBytes.byteLength} bytes) exceeds ${MAX_DUPLEX_PREAMBLE_BYTES}`);
  }

  const stream = open();
  const reader = new DuplexFrameReader(stream.readable);
  const signal = options?.signal;
  const abortDuringOpen = (): void => {
    reader.release();
    stream.reset();
  };
  signal?.addEventListener("abort", abortDuringOpen, { once: true });
  try {
    await stream.write(preambleBytes);
  } catch (error) {
    signal?.removeEventListener("abort", abortDuringOpen);
    reader.release();
    stream.reset();
    if (signal?.aborted) {
      throw signal.reason instanceof Error ? signal.reason : new DuplexProtocolError("aborted");
    }
    throw error;
  }
  signal?.removeEventListener("abort", abortDuringOpen);
  if (signal?.aborted) {
    reader.release();
    stream.reset();
    throw signal.reason instanceof Error ? signal.reason : new DuplexProtocolError("aborted");
  }
  return new FramedDuplexStream(path, stream, reader, {
    ...(signal ? { signal } : {}),
    maxFrameBytes,
  });
}

/** Accepts a host-side Yamux `ByteStream` whose preamble starts with `CREWBOT-DUPLEX/1 `. */
export async function acceptDuplexStream(stream: ByteStream, options?: OpenDuplexStreamOptions): Promise<DuplexStream> {
  options?.signal?.throwIfAborted();
  const maxFrameBytes = resolveMaxFrameBytes(options?.maxFrameBytes);
  const reader = new DuplexFrameReader(stream.readable);
  const signal = options?.signal;
  const abortDuringAccept = (): void => {
    reader.release();
    stream.reset();
  };
  signal?.addEventListener("abort", abortDuringAccept, { once: true });
  let line: string;
  try {
    line = await reader.readPreambleLine(MAX_DUPLEX_PREAMBLE_BYTES);
  } catch (error) {
    signal?.removeEventListener("abort", abortDuringAccept);
    reader.release();
    stream.reset();
    if (signal?.aborted) {
      throw signal.reason instanceof Error ? signal.reason : new DuplexProtocolError("aborted");
    }
    throw error;
  }
  signal?.removeEventListener("abort", abortDuringAccept);

  if (!line.startsWith(DUPLEX_PREAMBLE_PREFIX)) {
    reader.release();
    stream.reset();
    throw new DuplexProtocolError("missing CREWBOT-DUPLEX/1 preamble prefix");
  }
  const path = line.slice(DUPLEX_PREAMBLE_PREFIX.length);
  try {
    validateDuplexPath(path);
  } catch (error) {
    reader.release();
    stream.reset();
    throw error;
  }

  return new FramedDuplexStream(path, stream, reader, {
    ...(signal ? { signal } : {}),
    maxFrameBytes,
  });
}

/** Returns true when `leadingBytes` matches or is a prefix of `CREWBOT-DUPLEX/1 `. */
export function isDuplexPreamble(leadingBytes: Uint8Array): boolean {
  if (leadingBytes.byteLength === 0) return false;
  const checkLen = Math.min(leadingBytes.byteLength, DUPLEX_PREAMBLE_PREFIX.length);
  for (let i = 0; i < checkLen; i += 1) {
    if (leadingBytes[i] !== DUPLEX_PREAMBLE_PREFIX.charCodeAt(i)) return false;
  }
  return true;
}

/** Demultiplexes an incoming host Yamux stream between `CREWBOT-DUPLEX/1` and `HTTP/1.1` without losing leading bytes. */
export async function dispatchYamuxStream(
  stream: ByteStream,
  handlers: {
    readonly onHttp: StreamHttpHandler;
    readonly onDuplex: DuplexStreamHandler;
  },
): Promise<void> {
  const upstreamReader = stream.readable.getReader();
  const peekedChunks: Uint8Array[] = [];
  let peekedLength = 0;
  let upstreamDone = false;

  try {
    while (peekedLength < DUPLEX_PREAMBLE_PREFIX.length) {
      const next = await upstreamReader.read();
      if (next.done) {
        upstreamDone = true;
        break;
      }
      if (next.value.byteLength === 0) continue;
      peekedChunks.push(next.value);
      peekedLength += next.value.byteLength;
      const combinedSoFar = peekedChunks.length === 1 ? (peekedChunks[0] ?? next.value) : concat(...peekedChunks);
      if (!isDuplexPreamble(combinedSoFar)) {
        break;
      }
    }
  } catch {
    try {
      upstreamReader.releaseLock();
    } catch {
      // Ignore lock release error on reset stream.
    }
    stream.reset();
    return;
  }

  const combinedPeek = peekedChunks.length === 0 ? new Uint8Array(0) : concat(...peekedChunks);
  const matchedDuplex = peekedLength >= DUPLEX_PREAMBLE_PREFIX.length && isDuplexPreamble(combinedPeek);

  let lockReleased = false;
  const releaseUpstream = (): void => {
    if (lockReleased) return;
    lockReleased = true;
    try {
      upstreamReader.releaseLock();
    } catch {
      // Already released.
    }
  };

  const replayReadable = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of peekedChunks) {
        controller.enqueue(chunk);
      }
      if (upstreamDone) {
        releaseUpstream();
        controller.close();
      }
    },
    async pull(controller) {
      if (upstreamDone || lockReleased) {
        releaseUpstream();
        controller.close();
        return;
      }
      try {
        const next = await upstreamReader.read();
        if (next.done) {
          upstreamDone = true;
          releaseUpstream();
          controller.close();
          return;
        }
        controller.enqueue(next.value);
      } catch (error) {
        releaseUpstream();
        controller.error(error);
      }
    },
    async cancel(reason) {
      releaseUpstream();
      await stream.readable.cancel(reason).catch(() => undefined);
    },
  });

  const replayStream: ByteStream = {
    id: stream.id,
    readable: replayReadable,
    ended: stream.ended,
    closed: stream.closed,
    write: (bytes) => stream.write(bytes),
    end: () => stream.end(),
    reset: () => stream.reset(),
  };

  if (matchedDuplex) {
    let duplex: DuplexStream;
    try {
      duplex = await acceptDuplexStream(replayStream);
    } catch {
      replayStream.reset();
      return;
    }
    try {
      await handlers.onDuplex(duplex.path, duplex);
    } catch (error) {
      duplex.abort(error);
    }
    return;
  }

  await serveHttpStream(replayStream, handlers.onHttp);
}
