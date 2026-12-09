import { type Bytes, concat, copyBytes, utf8 } from "./bytes";

export const MAX_HTTP_HEAD_BYTES = 16 * 1024;
export const MAX_HTTP_BODY_BYTES = 32 * 1024 * 1024;
const MAX_CHUNK_LINE_BYTES = 1024;
const HTTP_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const OWN_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "upgrade",
  "keep-alive",
  "te",
  "trailer",
  "accept-encoding",
]);
const OWN_RESPONSE_HEADERS = new Set(["connection", "transfer-encoding", "keep-alive", "upgrade"]);
const NULL_BODY_STATUSES = new Set([204, 205, 304]);
const CRLF = [13, 10];
const CRLF2 = [13, 10, 13, 10];

export interface ByteStream {
  readonly id: number;
  readonly readable: ReadableStream<Uint8Array>;
  readonly ended: Promise<void>;
  readonly closed: Promise<void>;
  write(bytes: Uint8Array): Promise<void>;
  end(): void;
  reset(): void;
}

export class HttpStreamError extends Error {
  constructor(message: string) {
    super(`crewbot-e2e http: ${message}`);
    this.name = "HttpStreamError";
  }
}

export interface StreamFetchRequest {
  method?: string;
  path: string;
  headers?: HeadersInit;
  body?: Uint8Array | string | null;
  signal?: AbortSignal;
}

export interface StreamHttpRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Headers;
  readonly body: Bytes | null;
  readonly signal: AbortSignal;
}

export type StreamHttpHandler = (request: StreamHttpRequest) => Promise<Response> | Response;

function latin1(text: string): Bytes {
  const out = new Uint8Array(new ArrayBuffer(text.length));
  for (let i = 0; i < text.length; i += 1) {
    out[i] = text.charCodeAt(i) & 0xff;
  }
  return out;
}

function byteString(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return text;
}

function trimOws(value: string): string {
  return value.replace(/^[ \t]+|[ \t]+$/g, "");
}

function indexOfDelimiter(bytes: Uint8Array, delimiter: readonly number[], from: number): number {
  outer: for (let i = from; i + delimiter.length <= bytes.length; i += 1) {
    for (let j = 0; j < delimiter.length; j += 1) {
      if (bytes[i + j] !== delimiter[j]) continue outer;
    }
    return i;
  }
  return -1;
}

export class ByteReader {
  readonly #reader: ReadableStreamDefaultReader<Uint8Array>;
  #held: Uint8Array = new Uint8Array(0);

  constructor(readable: ReadableStream<Uint8Array>) {
    this.#reader = readable.getReader();
  }

  async #more(): Promise<boolean> {
    const result = await this.#reader.read();
    if (result.done) return false;
    this.#held = this.#held.length > 0 ? concat(this.#held, result.value) : result.value;
    return true;
  }

  async until(delimiter: readonly number[], max: number, label: string): Promise<Uint8Array> {
    let from = 0;
    for (;;) {
      const at = indexOfDelimiter(this.#held, delimiter, from);
      if (at !== -1 && at <= max) {
        const line = this.#held.subarray(0, at);
        this.#held = this.#held.subarray(at + delimiter.length);
        return line;
      }
      if (this.#held.length >= max + delimiter.length) {
        throw new HttpStreamError(`${label} exceeds ${max} bytes`);
      }
      from = Math.max(0, this.#held.length - delimiter.length + 1);
      if (!(await this.#more())) {
        throw new HttpStreamError(`stream ended inside ${label}`);
      }
    }
  }

  async some(max: number): Promise<Uint8Array | null> {
    if (this.#held.length === 0 && !(await this.#more())) return null;
    const part = this.#held.subarray(0, max);
    this.#held = this.#held.subarray(part.length);
    return part;
  }

  async exact(count: number): Promise<Bytes | null> {
    while (this.#held.length < count) {
      if (!(await this.#more())) return null;
    }
    const part = copyBytes(this.#held.subarray(0, count));
    this.#held = this.#held.subarray(count);
    return part;
  }

  release(): void {
    this.#reader.releaseLock();
  }
}

function appendHeaderLine(headers: Headers, line: string): void {
  const colon = line.indexOf(":");
  const name = line.slice(0, colon);
  if (colon < 1 || !HTTP_TOKEN.test(name)) throw new HttpStreamError("bad header line");
  try {
    headers.append(name, trimOws(line.slice(colon + 1)));
  } catch {
    throw new HttpStreamError(`bad value for header ${name}`);
  }
}

function serializeRequestHead(method: string, path: string, headers: Headers, contentLength: number | null): string {
  if (!HTTP_TOKEN.test(method)) throw new TypeError(`crewbot-e2e http: invalid method ${JSON.stringify(method)}`);
  if (!path.startsWith("/") || [...path].some((char) => char <= " " || char === "\x7f" || char === "#")) {
    throw new TypeError("crewbot-e2e http: path must be origin-form without spaces, controls, or fragment");
  }
  const encodedPath = path.replace(/[\u0080-\uffff]+/g, (run) =>
    Array.from(utf8(run), (byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`).join(""),
  );
  let head = `${method} ${encodedPath} HTTP/1.1\r\nHost: crewbot.local\r\n`;
  for (const [name, value] of headers) {
    const lower = name.toLowerCase();
    if (OWN_REQUEST_HEADERS.has(lower) || lower.startsWith("sec-websocket-")) continue;
    head += `${name}: ${value}\r\n`;
  }
  if (contentLength !== null) head += `Content-Length: ${contentLength}\r\n`;
  head += "Connection: close\r\n\r\n";
  return head;
}

interface ParsedResponseHead {
  status: number;
  statusText: string;
  headers: Headers;
}

function parseResponseHead(bytes: Uint8Array): ParsedResponseHead {
  const lines = byteString(bytes).split("\r\n");
  const statusLine = lines[0] ?? "";
  const match = /^HTTP\/1\.[01] ([1-5]\d\d)(?: ([\t\x20-\x7e\x80-\xff]*))?$/.exec(statusLine);
  if (!match) throw new HttpStreamError("bad status line");
  const headers = new Headers();
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line !== undefined && line.length > 0) appendHeaderLine(headers, line);
  }
  return { status: Number(match[1]), statusText: match[2] ?? "", headers };
}

type ResponseFraming = { kind: "none" } | { kind: "length"; left: number } | { kind: "chunked" } | { kind: "close" };

function parseContentLength(headers: Headers): number | null {
  const raw = headers.get("content-length");
  if (raw === null) return null;
  const values = new Set(raw.split(",").map(trimOws));
  const [only] = values;
  if (values.size !== 1 || only === undefined || !/^\d{1,15}$/.test(only)) {
    throw new HttpStreamError("bad content-length");
  }
  return Number(only);
}

function resolveResponseFraming(method: string, head: ParsedResponseHead): ResponseFraming {
  if (method === "HEAD" || NULL_BODY_STATUSES.has(head.status)) return { kind: "none" };
  const length = parseContentLength(head.headers);
  const transferEncoding = head.headers.get("transfer-encoding");
  if (transferEncoding !== null) {
    if (trimOws(transferEncoding).toLowerCase() !== "chunked") {
      throw new HttpStreamError(`unsupported transfer-encoding ${transferEncoding}`);
    }
    return { kind: "chunked" };
  }
  return length === null ? { kind: "close" } : { kind: "length", left: length };
}

async function readChunkSize(reader: ByteReader): Promise<number> {
  const line = byteString(await reader.until(CRLF, MAX_CHUNK_LINE_BYTES, "chunk size line"));
  const match = /^([0-9A-Fa-f]{1,12})[ \t]*(?:;.*)?$/.exec(line);
  if (!match?.[1]) throw new HttpStreamError("bad chunk size");
  return Number.parseInt(match[1], 16);
}

/** Sends one HTTP/1.1 request over an encrypted Yamux stream and returns a streaming Web `Response`. */
export async function streamFetch(open: () => ByteStream, request: StreamFetchRequest): Promise<Response> {
  const method = (request.method ?? "GET").toUpperCase();
  const bodyBytes =
    typeof request.body === "string"
      ? utf8(request.body)
      : request.body instanceof Uint8Array
        ? copyBytes(request.body)
        : null;
  const contentLength =
    bodyBytes !== null ? bodyBytes.length : method === "POST" || method === "PUT" || method === "PATCH" ? 0 : null;
  const headText = serializeRequestHead(method, request.path, new Headers(request.headers), contentLength);
  const signal = request.signal;
  signal?.throwIfAborted();

  const stream = open();
  const reader = new ByteReader(stream.readable);
  let finished = false;
  let uploaded = false;
  let output: ReadableStreamDefaultController<Uint8Array> | null = null;

  const done = (): void => {
    finished = true;
    signal?.removeEventListener("abort", onAbort);
    reader.release();
    if (uploaded) stream.end();
    else stream.reset();
  };

  const toError = (value: unknown): Error =>
    value instanceof Error
      ? value
      : new Error(value === null || value === undefined ? "stream aborted" : String(value));

  const failAndGetReason = (error: unknown): Error => {
    finished = true;
    signal?.removeEventListener("abort", onAbort);
    stream.reset();
    return signal?.aborted ? toError(signal.reason) : toError(error);
  };

  const failStream = (error: unknown): void => {
    if (finished) return;
    const reason = failAndGetReason(error);
    output?.error(reason);
  };

  const onAbort = (): void => {
    failStream(null);
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  const uploadPromise = (async () => {
    await stream.write(latin1(headText));
    if (bodyBytes && bodyBytes.length > 0) {
      await stream.write(bodyBytes);
    }
    uploaded = true;
  })();

  void Promise.all([uploadPromise, stream.ended]).then(
    () => stream.end(),
    () => undefined,
  );

  try {
    const readHeadPromise = (async () => {
      for (;;) {
        const next = parseResponseHead(await reader.until(CRLF2, MAX_HTTP_HEAD_BYTES, "response head"));
        if (next.status === 101) throw new HttpStreamError("unexpected 101 protocol switch");
        if (next.status >= 200) return next;
      }
    })();

    const replyHead = await Promise.race([readHeadPromise, uploadPromise.then(() => readHeadPromise)]);
    void uploadPromise.catch(failStream);

    let framing = resolveResponseFraming(method, replyHead);
    if (framing.kind === "none") {
      const response = new Response(null, {
        status: replyHead.status,
        statusText: replyHead.statusText,
        headers: replyHead.headers,
      });
      done();
      return response;
    }

    let chunkLeft = 0;
    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        output = controller;
      },
      async pull(controller) {
        try {
          for (;;) {
            if (framing.kind === "length") {
              if (framing.left === 0) break;
              const part = await reader.some(framing.left);
              if (!part) throw new HttpStreamError("response ended before content-length");
              framing.left -= part.length;
              controller.enqueue(copyBytes(part));
              return;
            }
            if (framing.kind === "close") {
              const part = await reader.some(64 * 1024);
              if (!part) break;
              controller.enqueue(copyBytes(part));
              return;
            }
            if (chunkLeft === 0) {
              chunkLeft = await readChunkSize(reader);
              if (chunkLeft === 0) {
                let trailerBudget = MAX_HTTP_HEAD_BYTES;
                for (;;) {
                  const line = await reader.until(CRLF, trailerBudget, "chunk trailer");
                  if (line.length === 0) break;
                  trailerBudget = Math.max(0, trailerBudget - line.length - 2);
                }
                break;
              }
            }
            const part = await reader.some(chunkLeft);
            if (!part) throw new HttpStreamError("response ended inside chunk");
            chunkLeft -= part.length;
            if (chunkLeft === 0) {
              const trailerCrlf = await reader.until(CRLF, 0, "chunk terminator");
              if (trailerCrlf.length !== 0) throw new HttpStreamError("bad chunk terminator");
            }
            controller.enqueue(copyBytes(part));
            return;
          }
          framing = { kind: "none" };
          done();
          controller.close();
        } catch (error) {
          controller.error(failAndGetReason(error));
        }
      },
      cancel() {
        failAndGetReason(null);
      },
    });

    return new Response(readable, {
      status: replyHead.status,
      statusText: replyHead.statusText,
      headers: replyHead.headers,
    });
  } catch (error) {
    throw failAndGetReason(error);
  }
}

interface ParsedRequestHead {
  method: string;
  path: string;
  headers: Headers;
}

function parseRequestHead(bytes: Uint8Array): ParsedRequestHead {
  const lines = byteString(bytes).split("\r\n");
  const requestLine = lines[0] ?? "";
  const parts = requestLine.split(" ");
  const method = parts[0] ?? "";
  const path = parts[1] ?? "";
  const version = parts[2] ?? "";
  if (
    parts.length !== 3 ||
    !HTTP_TOKEN.test(method) ||
    path.length === 0 ||
    (version !== "HTTP/1.1" && version !== "HTTP/1.0")
  ) {
    throw new HttpStreamError("bad request line");
  }
  for (let i = 0; i < path.length; i += 1) {
    const code = path.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) throw new HttpStreamError("bad request target");
  }
  const headers = new Headers();
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line !== undefined && line.length > 0) appendHeaderLine(headers, line);
  }
  return { method: method.toUpperCase(), path, headers };
}

async function readRequestBody(reader: ByteReader, headers: Headers): Promise<Bytes | null> {
  const transferEncoding = headers.get("transfer-encoding");
  if (transferEncoding !== null) {
    if (trimOws(transferEncoding).toLowerCase() !== "chunked") {
      throw new HttpStreamError(`unsupported request transfer-encoding ${transferEncoding}`);
    }
    const chunks: Bytes[] = [];
    let total = 0;
    for (;;) {
      const size = await readChunkSize(reader);
      if (size === 0) {
        let budget = MAX_HTTP_HEAD_BYTES;
        for (;;) {
          const line = await reader.until(CRLF, budget, "request trailer");
          if (line.length === 0) break;
          budget = Math.max(0, budget - line.length - 2);
        }
        break;
      }
      total += size;
      if (total > MAX_HTTP_BODY_BYTES) throw new HttpStreamError("request body too large");
      const chunk = await reader.exact(size);
      if (!chunk) throw new HttpStreamError("request ended inside chunk");
      const crlf = await reader.until(CRLF, 0, "request chunk terminator");
      if (crlf.length !== 0) throw new HttpStreamError("bad request chunk terminator");
      chunks.push(chunk);
    }
    return concat(...chunks);
  }

  const length = parseContentLength(headers);
  if (length === null || length === 0) return null;
  if (length > MAX_HTTP_BODY_BYTES) throw new HttpStreamError("request body too large");
  const body = await reader.exact(length);
  if (!body) throw new HttpStreamError("request ended before content-length");
  return body;
}

const STATUS_REASON: Readonly<Record<number, string>> = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  204: "No Content",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  409: "Conflict",
  410: "Gone",
  413: "Payload Too Large",
  426: "Upgrade Required",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
};

async function writeHttpResponse(
  stream: ByteStream,
  method: string,
  response: Response,
  signal: AbortSignal,
): Promise<void> {
  const status = response.status;
  const statusText = response.statusText || STATUS_REASON[status] || "";
  const noBody = method === "HEAD" || NULL_BODY_STATUSES.has(status) || response.body === null;
  const contentType = response.headers.get("content-type") ?? "";
  const isEventStream = contentType.toLowerCase().includes("text/event-stream");
  const explicitLength = !isEventStream ? response.headers.get("content-length") : null;
  const useChunked = !noBody && explicitLength === null;

  let head = `HTTP/1.1 ${status}${statusText ? ` ${statusText}` : ""}\r\n`;
  for (const [name, value] of response.headers) {
    const lower = name.toLowerCase();
    if (OWN_RESPONSE_HEADERS.has(lower)) continue;
    if (useChunked && lower === "content-length") continue;
    head += `${name}: ${value}\r\n`;
  }
  if (useChunked) head += "Transfer-Encoding: chunked\r\n";
  head += "Connection: close\r\n\r\n";

  await stream.write(latin1(head));

  if (noBody || !response.body) {
    stream.end();
    return;
  }

  const bodyReader = response.body.getReader();
  const onAbort = (): void => {
    void bodyReader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    for (;;) {
      const next = await bodyReader.read();
      if (next.done) break;
      const chunk = next.value;
      if (chunk.byteLength === 0) continue;
      if (useChunked) {
        await stream.write(concat(latin1(`${chunk.byteLength.toString(16)}\r\n`), chunk, latin1("\r\n")));
      } else {
        await stream.write(chunk);
      }
    }
    if (useChunked) {
      await stream.write(latin1("0\r\n\r\n"));
    }
    stream.end();
  } finally {
    signal.removeEventListener("abort", onAbort);
    bodyReader.releaseLock();
  }
}

/** Serves a single HTTP/1.1 request (including streaming SSE responses) on an accepted host Yamux stream. */
export async function serveHttpStream(stream: ByteStream, handler: StreamHttpHandler): Promise<void> {
  const abortController = new AbortController();
  void stream.closed.then(() => {
    if (!abortController.signal.aborted) abortController.abort(new Error("stream closed"));
  });

  const reader = new ByteReader(stream.readable);
  let parsedHead: ParsedRequestHead;
  let body: Bytes | null;
  try {
    const rawHead = await reader.until(CRLF2, MAX_HTTP_HEAD_BYTES, "request head");
    parsedHead = parseRequestHead(rawHead);
    body = await readRequestBody(reader, parsedHead.headers);
  } catch (error) {
    reader.release();
    const message = error instanceof Error ? error.message : "Bad request";
    try {
      await writeHttpResponse(
        stream,
        "GET",
        new Response(JSON.stringify({ error: message }), {
          status: 400,
          headers: { "content-type": "application/json; charset=utf-8" },
        }),
        abortController.signal,
      );
    } catch {
      stream.reset();
    }
    return;
  }
  reader.release();

  let response: Response;
  try {
    response = await handler({
      method: parsedHead.method,
      path: parsedHead.path,
      headers: parsedHead.headers,
      body,
      signal: abortController.signal,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Internal server error";
    response = new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  try {
    await writeHttpResponse(stream, parsedHead.method, response, abortController.signal);
  } catch {
    stream.reset();
  }
}
