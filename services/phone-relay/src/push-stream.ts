import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fromB64u } from "@crewbot/phone-e2e";

export const RELAY_PUSH_STREAM_PATH = "/api/phone-remote/push-stream";
export const DEFAULT_RELAY_PUSH_HEARTBEAT_MS = 45_000;
export const RELAY_PUSH_RING_MAX_EVENTS = 50;
export const RELAY_PUSH_RING_MAX_AGE_MS = 5 * 60 * 1_000;

const MAX_NOTIFY_TOKENS_PER_HOST = 160;
const MAX_IDENTIFIER_LENGTH = 128;
const MAX_CIPHERTEXT_CHARS = 16_384;
const MIN_CIPHERTEXT_BYTES = 28;
const HEX_SHA256_PATTERN = /^[0-9a-f]{64}$/i;
const NOTIFY_TOKEN_PREFIX = "cbnt_";

const ALLOWED_PUSH_KINDS: ReadonlySet<RelayPushKind> = new Set([
  "approval",
  "question",
  "browser-takeover",
  "turn-completed",
  "turn-ended",
  "progress",
  "test",
]);

const FORBIDDEN_PLAINTEXT_ENVELOPE_KEYS = [
  "agentId",
  "agentName",
  "title",
  "stepSummary",
  "outcome",
  "body",
  "message",
  "prompt",
  "command",
] as const;

export type RelayPushKind =
  | "approval"
  | "question"
  | "browser-takeover"
  | "turn-completed"
  | "turn-ended"
  | "progress"
  | "test";

/** Hashed `notifyToken` registration pushed by an authenticated desktop host over `/v1/host`. */
export interface RelayNotifyTokenEntry {
  readonly deviceId: string;
  readonly tokenHash: string;
  readonly expiresAt: number;
}

/** Zero-knowledge notification envelope buffered and streamed by the blind relay. */
export interface RelayPushEnvelope {
  readonly seq: number;
  readonly eventId: string;
  readonly kind: RelayPushKind;
  readonly ts: number;
  readonly deviceId: string;
  readonly ciphertext: string;
}

export interface RelayPushStreamHubOptions {
  readonly heartbeatMs?: number;
  readonly ringMaxEvents?: number;
  readonly ringMaxAgeMs?: number;
  readonly now?: () => number;
}

interface StoredRelayToken {
  readonly hostId: string;
  readonly deviceId: string;
  readonly tokenHash: string;
  readonly expiresAt: number;
}

interface RelayDeviceRingBuffer {
  latestSeq: number;
  items: RelayPushEnvelope[];
}

interface ActiveRelaySseClient {
  readonly id: string;
  readonly hostId: string;
  readonly deviceId: string;
  readonly tokenHash: string;
  readonly expiresAt: number;
  write(frame: string): void;
  close(): void;
}

interface ParsedRecord {
  readonly [key: string]: unknown;
}

function isParsedRecord(value: unknown): value is ParsedRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function safeHexEqual(leftHex: string, rightHex: string): boolean {
  const left = Buffer.from(leftHex, "hex");
  const right = Buffer.from(rightHex, "hex");
  return left.length === 32 && left.length === right.length && timingSafeEqual(left, right);
}

function extractBearerToken(headerValue: string | string[] | undefined): string | null {
  if (typeof headerValue !== "string") return null;
  const match = /^Bearer\s+(\S+)$/i.exec(headerValue.trim());
  return match?.[1] ?? null;
}

function isNonEmptyIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_IDENTIFIER_LENGTH;
}

function isRelayPushKind(value: unknown): value is RelayPushKind {
  return (
    value === "approval" ||
    value === "question" ||
    value === "browser-takeover" ||
    value === "turn-completed" ||
    value === "turn-ended" ||
    value === "progress" ||
    value === "test"
  );
}

function corsHeadersFor(request: IncomingMessage): Record<string, string> {
  const origin = request.headers.origin;
  if (typeof origin !== "string" || origin.length === 0) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "Authorization, Last-Event-ID, Cache-Control",
    vary: "Origin",
  };
}

function writeJsonError(request: IncomingMessage, response: ServerResponse, status: number, error: string): void {
  const body = JSON.stringify({ error });
  response.writeHead(status, {
    ...corsHeadersFor(request),
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(body);
}

function formatPushSse(envelope: RelayPushEnvelope): string {
  return `id: ${envelope.seq}\nevent: push\ndata: ${JSON.stringify(envelope)}\n\n`;
}

function formatResyncSse(minSeq: number, latestSeq: number): string {
  return `event: resync\ndata: ${JSON.stringify({ minSeq, latestSeq })}\n\n`;
}

function compositeDeviceKey(hostId: string, deviceId: string): string {
  return `${hostId}:${deviceId}`;
}

/**
 * Zero-knowledge SSE fan-out hub for `GET /api/phone-remote/push-stream` on the blind relay.
 * Holds only SHA-256 token hashes and AES-256-GCM sealed envelopes; never sees plaintext keys or content.
 */
export class RelayPushStreamHub {
  readonly #heartbeatMs: number;
  readonly #ringMaxEvents: number;
  readonly #ringMaxAgeMs: number;
  readonly #now: () => number;

  readonly #tokensByHash = new Map<string, StoredRelayToken>();
  readonly #buffersByDeviceKey = new Map<string, RelayDeviceRingBuffer>();
  readonly #clientsByDeviceKey = new Map<string, Set<ActiveRelaySseClient>>();

  constructor(options: RelayPushStreamHubOptions = {}) {
    this.#heartbeatMs = options.heartbeatMs ?? DEFAULT_RELAY_PUSH_HEARTBEAT_MS;
    this.#ringMaxEvents = options.ringMaxEvents ?? RELAY_PUSH_RING_MAX_EVENTS;
    this.#ringMaxAgeMs = options.ringMaxAgeMs ?? RELAY_PUSH_RING_MAX_AGE_MS;
    this.#now = options.now ?? (() => Date.now());
  }

  /** Registers or replaces `notifyToken` SHA-256 hashes for `hostId`. */
  registerTokens(hostId: string, rawTokens: unknown, replace = false): boolean {
    if (!Array.isArray(rawTokens) || rawTokens.length > MAX_NOTIFY_TOKENS_PER_HOST) {
      return false;
    }

    const parsedEntries: StoredRelayToken[] = [];
    for (const raw of rawTokens) {
      if (!isParsedRecord(raw)) return false;
      if (
        !isNonEmptyIdentifier(raw.deviceId) ||
        typeof raw.tokenHash !== "string" ||
        !HEX_SHA256_PATTERN.test(raw.tokenHash) ||
        typeof raw.expiresAt !== "number" ||
        !Number.isFinite(raw.expiresAt) ||
        raw.expiresAt <= 0
      ) {
        return false;
      }
      parsedEntries.push({
        hostId,
        deviceId: raw.deviceId,
        tokenHash: raw.tokenHash.toLowerCase(),
        expiresAt: raw.expiresAt,
      });
    }

    const now = this.#now();
    this.#pruneExpiredTokens(now);

    if (replace) {
      const incomingHashes = new Set(parsedEntries.filter((e) => e.expiresAt > now).map((e) => e.tokenHash));
      for (const [hash, existing] of this.#tokensByHash) {
        if (existing.hostId === hostId && !incomingHashes.has(hash)) {
          this.#tokensByHash.delete(hash);
          this.#closeClientsByTokenHash(hostId, hash);
        }
      }
    }

    let hostTokenCount = 0;
    for (const existing of this.#tokensByHash.values()) {
      if (existing.hostId === hostId) hostTokenCount += 1;
    }

    for (const entry of parsedEntries) {
      if (entry.expiresAt <= now) {
        if (this.#tokensByHash.get(entry.tokenHash)?.hostId === hostId) {
          this.#tokensByHash.delete(entry.tokenHash);
          this.#closeClientsByTokenHash(hostId, entry.tokenHash);
        }
        continue;
      }
      const existing = this.#tokensByHash.get(entry.tokenHash);
      if (existing && existing.hostId !== hostId) {
        continue;
      }
      if (!existing && hostTokenCount >= MAX_NOTIFY_TOKENS_PER_HOST) {
        return false;
      }
      if (!existing) hostTokenCount += 1;
      this.#tokensByHash.set(entry.tokenHash, entry);
    }

    return true;
  }

  /** Revokes specific `tokenHashes` and/or all tokens + open SSE connections for a `deviceId` of `hostId`. */
  revoke(hostId: string, input: { readonly tokenHashes?: unknown; readonly deviceId?: unknown }): boolean {
    const hasHashes = input.tokenHashes !== undefined;
    const hasDevice = input.deviceId !== undefined;
    if (!hasHashes && !hasDevice) return false;

    const hashesToRevoke: string[] = [];
    if (hasHashes) {
      if (!Array.isArray(input.tokenHashes) || input.tokenHashes.length > MAX_NOTIFY_TOKENS_PER_HOST) {
        return false;
      }
      for (const item of input.tokenHashes) {
        if (typeof item !== "string" || !HEX_SHA256_PATTERN.test(item)) {
          return false;
        }
        hashesToRevoke.push(item.toLowerCase());
      }
    }

    let targetDeviceId: string | null = null;
    if (hasDevice) {
      if (!isNonEmptyIdentifier(input.deviceId)) return false;
      targetDeviceId = input.deviceId;
    }

    for (const hash of hashesToRevoke) {
      const existing = this.#tokensByHash.get(hash);
      if (existing?.hostId === hostId) {
        this.#tokensByHash.delete(hash);
      }
      this.#closeClientsByTokenHash(hostId, hash);
    }

    if (targetDeviceId !== null) {
      for (const [hash, existing] of this.#tokensByHash) {
        if (existing.hostId === hostId && existing.deviceId === targetDeviceId) {
          this.#tokensByHash.delete(hash);
        }
      }
      const devKey = compositeDeviceKey(hostId, targetDeviceId);
      this.#buffersByDeviceKey.delete(devKey);
      this.#closeClientsByDeviceKey(devKey);
    }

    return true;
  }

  /** Buffers a zero-knowledge `RelayPushEnvelope` and streams it to active SSE subscribers for `(hostId, deviceId)`. */
  push(hostId: string, rawEnvelope: unknown): boolean {
    if (!isParsedRecord(rawEnvelope)) return false;
    for (const forbiddenKey of FORBIDDEN_PLAINTEXT_ENVELOPE_KEYS) {
      if (forbiddenKey in rawEnvelope) return false;
    }
    if (
      typeof rawEnvelope.seq !== "number" ||
      !Number.isSafeInteger(rawEnvelope.seq) ||
      rawEnvelope.seq < 1 ||
      !isNonEmptyIdentifier(rawEnvelope.eventId) ||
      !isRelayPushKind(rawEnvelope.kind) ||
      !ALLOWED_PUSH_KINDS.has(rawEnvelope.kind) ||
      typeof rawEnvelope.ts !== "number" ||
      !Number.isFinite(rawEnvelope.ts) ||
      rawEnvelope.ts < 0 ||
      !isNonEmptyIdentifier(rawEnvelope.deviceId) ||
      typeof rawEnvelope.ciphertext !== "string" ||
      rawEnvelope.ciphertext.length === 0 ||
      rawEnvelope.ciphertext.length > MAX_CIPHERTEXT_CHARS
    ) {
      return false;
    }

    const decodedCiphertext = fromB64u(rawEnvelope.ciphertext);
    if (!decodedCiphertext || decodedCiphertext.byteLength < MIN_CIPHERTEXT_BYTES) {
      return false;
    }

    const envelope: RelayPushEnvelope = {
      seq: rawEnvelope.seq,
      eventId: rawEnvelope.eventId,
      kind: rawEnvelope.kind,
      ts: rawEnvelope.ts,
      deviceId: rawEnvelope.deviceId,
      ciphertext: rawEnvelope.ciphertext,
    };

    const now = this.#now();
    const devKey = compositeDeviceKey(hostId, envelope.deviceId);
    let buffer = this.#buffersByDeviceKey.get(devKey);
    if (!buffer) {
      buffer = { latestSeq: 0, items: [] };
      this.#buffersByDeviceKey.set(devKey, buffer);
    }
    this.#pruneRingBuffer(buffer, now);
    if (envelope.seq > buffer.latestSeq) {
      buffer.latestSeq = envelope.seq;
    }
    buffer.items.push(envelope);
    while (buffer.items.length > this.#ringMaxEvents) {
      buffer.items.shift();
    }

    const clients = this.#clientsByDeviceKey.get(devKey);
    if (clients && clients.size > 0) {
      const frame = formatPushSse(envelope);
      for (const client of [...clients]) {
        if (now >= client.expiresAt) {
          client.close();
          continue;
        }
        client.write(frame);
      }
    }

    return true;
  }

  /** Serves `GET /api/phone-remote/push-stream` (and CORS `OPTIONS`). */
  handleHttpRequest(request: IncomingMessage, response: ServerResponse, parsedUrl: URL): void {
    const method = (request.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") {
      response.writeHead(204, corsHeadersFor(request));
      response.end();
      return;
    }
    if (method !== "GET") {
      writeJsonError(request, response, 405, "method_not_allowed");
      return;
    }

    if (
      parsedUrl.searchParams.has("token") ||
      parsedUrl.searchParams.has("notifyToken") ||
      parsedUrl.searchParams.has("access_token")
    ) {
      writeJsonError(request, response, 401, "query_token_forbidden");
      return;
    }

    const bearer = extractBearerToken(request.headers.authorization);
    const tokenRecord = bearer ? this.#authenticateBearer(bearer) : null;
    if (!tokenRecord) {
      writeJsonError(request, response, 401, "unauthorized");
      return;
    }

    const rawLastEventIdHeader = request.headers["last-event-id"];
    const rawLastEventId = typeof rawLastEventIdHeader === "string" ? rawLastEventIdHeader.trim() : "";
    const lastEventId = /^\d+$/.test(rawLastEventId) ? Number.parseInt(rawLastEventId, 10) : null;

    response.writeHead(200, {
      ...corsHeadersFor(request),
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      "x-content-type-options": "nosniff",
    });
    response.flushHeaders();

    const devKey = compositeDeviceKey(tokenRecord.hostId, tokenRecord.deviceId);
    let closed = false;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

    const safeWrite = (frame: string): void => {
      if (closed || response.writableEnded || response.destroyed) return;
      try {
        response.write(frame);
      } catch {
        closeClient();
      }
    };

    const closeClient = (): void => {
      if (closed) return;
      closed = true;
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      const set = this.#clientsByDeviceKey.get(devKey);
      if (set) {
        set.delete(client);
        if (set.size === 0) {
          this.#clientsByDeviceKey.delete(devKey);
        }
      }
      if (!response.writableEnded && !response.destroyed) {
        response.end();
      }
    };

    const client: ActiveRelaySseClient = {
      id: randomUUID(),
      hostId: tokenRecord.hostId,
      deviceId: tokenRecord.deviceId,
      tokenHash: tokenRecord.tokenHash,
      expiresAt: tokenRecord.expiresAt,
      write: safeWrite,
      close: closeClient,
    };

    let set = this.#clientsByDeviceKey.get(devKey);
    if (!set) {
      set = new Set();
      this.#clientsByDeviceKey.set(devKey, set);
    }
    set.add(client);

    this.#replayBuffered(devKey, lastEventId, safeWrite);

    request.once("close", closeClient);
    response.once("close", closeClient);

    if (this.#heartbeatMs > 0) {
      heartbeatTimer = setInterval(() => {
        if (this.#now() >= client.expiresAt) {
          closeClient();
          return;
        }
        safeWrite(": ping\n\n");
      }, this.#heartbeatMs);
      heartbeatTimer.unref?.();
    }
  }

  /** Closes all active SSE connections and clears state during server shutdown. */
  closeAll(): void {
    for (const devKey of [...this.#clientsByDeviceKey.keys()]) {
      this.#closeClientsByDeviceKey(devKey);
    }
    this.#tokensByHash.clear();
    this.#buffersByDeviceKey.clear();
  }

  #authenticateBearer(rawToken: string): StoredRelayToken | null {
    const trimmed = rawToken.trim();
    if (!trimmed.startsWith(NOTIFY_TOKEN_PREFIX) || trimmed.length > 256) {
      return null;
    }
    const now = this.#now();
    this.#pruneExpiredTokens(now);
    const digest = sha256Hex(trimmed);
    let matched: StoredRelayToken | null = null;
    for (const entry of this.#tokensByHash.values()) {
      if (safeHexEqual(entry.tokenHash, digest) && matched === null) {
        matched = entry;
      }
    }
    return matched;
  }

  #pruneExpiredTokens(now: number): void {
    for (const [hash, entry] of this.#tokensByHash) {
      if (entry.expiresAt <= now) {
        this.#tokensByHash.delete(hash);
        this.#closeClientsByTokenHash(entry.hostId, hash);
      }
    }
  }

  #pruneRingBuffer(buffer: RelayDeviceRingBuffer, now: number): void {
    const cutoff = now - this.#ringMaxAgeMs;
    while (buffer.items.length > 0 && (buffer.items[0]?.ts ?? 0) < cutoff) {
      buffer.items.shift();
    }
  }

  #replayBuffered(devKey: string, lastEventId: number | null, write: (frame: string) => void): void {
    if (lastEventId === null) return;
    const buffer = this.#buffersByDeviceKey.get(devKey);
    if (!buffer || buffer.latestSeq === 0) return;

    this.#pruneRingBuffer(buffer, this.#now());
    if (buffer.items.length === 0) {
      if (lastEventId < buffer.latestSeq) {
        write(formatResyncSse(buffer.latestSeq + 1, buffer.latestSeq));
      }
      return;
    }

    const first = buffer.items[0];
    const last = buffer.items[buffer.items.length - 1];
    if (!first || !last) return;
    const minSeq = first.seq;
    const latestSeq = last.seq;

    if (minSeq > 1 && lastEventId < minSeq) {
      write(formatResyncSse(minSeq, latestSeq));
      return;
    }

    for (const item of buffer.items) {
      if (item.seq > lastEventId) {
        write(formatPushSse(item));
      }
    }
  }

  #closeClientsByTokenHash(hostId: string, tokenHash: string): void {
    for (const set of this.#clientsByDeviceKey.values()) {
      for (const client of [...set]) {
        if (client.hostId === hostId && client.tokenHash === tokenHash) {
          client.close();
        }
      }
    }
  }

  #closeClientsByDeviceKey(devKey: string): void {
    const set = this.#clientsByDeviceKey.get(devKey);
    if (!set) return;
    for (const client of [...set]) {
      client.close();
    }
  }
}
