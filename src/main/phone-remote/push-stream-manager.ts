import { randomUUID, timingSafeEqual } from "node:crypto";
import { b64u, randomBytes, type StreamHttpRequest, utf8 } from "@crewbot/phone-e2e";
import { deriveNotifyKeyFromTokenHash, sealNotifyPayload } from "./notify-crypto";
import type { PhonePushStreamMount, PushStreamEnvelope, RelayNotifyTokenRegistration } from "./phone-remote-service";
import { type StoredPhoneRemoteDevice, sha256HexSync } from "./store";

export const NOTIFY_TOKEN_PREFIX = "cbnt_";
export const NOTIFY_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
export const DEFAULT_PUSH_RING_MAX_EVENTS = 50;
export const DEFAULT_PUSH_RING_MAX_AGE_MS = 5 * 60 * 1_000;
export const DEFAULT_PUSH_HEARTBEAT_MS = 45_000;

const NOTIFY_TOKENS_FILENAME = "notify-tokens.json";
const MAX_TOKENS_PER_DEVICE = 8;

/** Persistence boundary required by `PushStreamManager` (satisfied by `PhoneRemoteStore`). */
export interface PushStreamStorePort {
  readonly identity: {
    readonly hostId: Uint8Array;
    readonly hostIdB64u: string;
  };
  readSubStateText(filename: string): Promise<string | null>;
  writeSubStateText(filename: string, rawJson: string): Promise<void>;
  getDevice?(deviceId: string): StoredPhoneRemoteDevice | null;
}

/** Options for `PushStreamManager`. */
export interface PushStreamManagerOptions {
  readonly store: PushStreamStorePort;
  readonly tokenTtlMs?: number;
  readonly ringMaxEvents?: number;
  readonly ringMaxAgeMs?: number;
  readonly heartbeatMs?: number;
  readonly now?: () => number;
  readonly onSyncRegistrations?: (registrations: RelayNotifyTokenRegistration[]) => void;
  readonly onRevokeHashes?: (tokenHashes: string[], deviceId?: string) => void;
  readonly onRelayPush?: (envelope: PushStreamEnvelope) => void;
}

interface StoredNotifyTokenRecord {
  readonly deviceId: string;
  readonly tokenHash: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

interface DeviceRingBuffer {
  latestSeq: number;
  items: PushStreamEnvelope[];
}

interface ActiveSseSubscriber {
  readonly id: string;
  readonly deviceId: string;
  readonly tokenHash: string;
  readonly expiresAt: number;
  send(chunk: Uint8Array): void;
  close(): void;
}

interface ParsedRecord {
  readonly [key: string]: unknown;
}

function isParsedRecord(value: unknown): value is ParsedRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeHexEqual(leftHex: string, rightHex: string): boolean {
  const left = Buffer.from(leftHex, "hex");
  const right = Buffer.from(rightHex, "hex");
  return left.length === 32 && left.length === right.length && timingSafeEqual(left, right);
}

function extractBearerToken(authorization: string | null): string | null {
  if (!authorization) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1] ?? null;
}

function jsonErrorResponse(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function formatPushFrame(envelope: PushStreamEnvelope): Uint8Array {
  return utf8(`id: ${envelope.seq}\nevent: push\ndata: ${JSON.stringify(envelope)}\n\n`);
}

function formatResyncFrame(minSeq: number, latestSeq: number): Uint8Array {
  return utf8(`event: resync\ndata: ${JSON.stringify({ minSeq, latestSeq })}\n\n`);
}

const HEARTBEAT_FRAME = utf8(": ping\n\n");

function parseStoredTokenRecord(value: unknown): StoredNotifyTokenRecord | null {
  if (!isParsedRecord(value)) return null;
  if (
    typeof value.deviceId !== "string" ||
    value.deviceId.length === 0 ||
    typeof value.tokenHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(value.tokenHash) ||
    typeof value.createdAt !== "number" ||
    !Number.isFinite(value.createdAt) ||
    typeof value.expiresAt !== "number" ||
    !Number.isFinite(value.expiresAt)
  ) {
    return null;
  }
  return {
    deviceId: value.deviceId,
    tokenHash: value.tokenHash,
    createdAt: value.createdAt,
    expiresAt: value.expiresAt,
  };
}

/**
 * Manages 30-day read-only `notifyToken` credentials, per-device zero-knowledge ring buffers,
 * `Last-Event-ID` SSE replay + `resync` signaling, and outbound relay control-plane synchronization.
 */
export class PushStreamManager implements PhonePushStreamMount {
  readonly #store: PushStreamStorePort;
  readonly #tokenTtlMs: number;
  readonly #ringMaxEvents: number;
  readonly #ringMaxAgeMs: number;
  readonly #heartbeatMs: number;
  readonly #now: () => number;
  readonly #onSyncRegistrations?: (registrations: RelayNotifyTokenRegistration[]) => void;
  readonly #onRevokeHashes?: (tokenHashes: string[], deviceId?: string) => void;
  readonly #onRelayPush?: (envelope: PushStreamEnvelope) => void;

  readonly #tokens = new Map<string, StoredNotifyTokenRecord>();
  readonly #buffersByDevice = new Map<string, DeviceRingBuffer>();
  readonly #subscribersByDevice = new Map<string, Set<ActiveSseSubscriber>>();
  readonly #lastDisconnectedAt = new Map<string, number>();

  #loaded = false;
  #loadPromise: Promise<void> | null = null;
  #stopped = false;

  constructor(options: PushStreamManagerOptions) {
    this.#store = options.store;
    this.#tokenTtlMs = options.tokenTtlMs ?? NOTIFY_TOKEN_TTL_MS;
    this.#ringMaxEvents = options.ringMaxEvents ?? DEFAULT_PUSH_RING_MAX_EVENTS;
    this.#ringMaxAgeMs = options.ringMaxAgeMs ?? DEFAULT_PUSH_RING_MAX_AGE_MS;
    this.#heartbeatMs = options.heartbeatMs ?? DEFAULT_PUSH_HEARTBEAT_MS;
    this.#now = options.now ?? (() => Date.now());
    this.#onSyncRegistrations = options.onSyncRegistrations;
    this.#onRevokeHashes = options.onRevokeHashes;
    this.#onRelayPush = options.onRelayPush;
  }

  /** Hydrates persisted `notifyToken` hashes from `notify-tokens.json` and syncs active registrations. */
  async load(): Promise<void> {
    await this.#ensureLoaded();
  }

  async issueToken(device: StoredPhoneRemoteDevice): Promise<{ notifyToken: string; expiresAt: string }> {
    await this.#ensureLoaded();
    const now = this.#now();
    this.#pruneExpiredTokens(now);

    const existingForDevice = [...this.#tokens.values()]
      .filter((entry) => entry.deviceId === device.id)
      .sort((a, b) => a.createdAt - b.createdAt);
    const evictedHashes: string[] = [];
    while (existingForDevice.length >= MAX_TOKENS_PER_DEVICE) {
      const oldest = existingForDevice.shift();
      if (!oldest) break;
      this.#tokens.delete(oldest.tokenHash);
      this.#closeSubscribersByTokenHash(oldest.tokenHash);
      evictedHashes.push(oldest.tokenHash);
    }

    const notifyToken = `${NOTIFY_TOKEN_PREFIX}${b64u(randomBytes(32))}`;
    const tokenHash = sha256HexSync(notifyToken);
    const expiresAtMs = now + this.#tokenTtlMs;
    this.#tokens.set(tokenHash, {
      deviceId: device.id,
      tokenHash,
      createdAt: now,
      expiresAt: expiresAtMs,
    });

    await this.#persistTokens();
    if (evictedHashes.length > 0) {
      this.#onRevokeHashes?.(evictedHashes, device.id);
    }
    this.#onSyncRegistrations?.(this.listRelayRegistrations());
    return {
      notifyToken,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async refreshToken(rawNotifyToken: string): Promise<{ notifyToken: string; expiresAt: string } | null> {
    await this.#ensureLoaded();
    const matched = this.#findValidToken(rawNotifyToken);
    if (!matched) return null;

    const now = this.#now();
    this.#tokens.delete(matched.tokenHash);
    this.#closeSubscribersByTokenHash(matched.tokenHash);

    const notifyToken = `${NOTIFY_TOKEN_PREFIX}${b64u(randomBytes(32))}`;
    const nextTokenHash = sha256HexSync(notifyToken);
    const expiresAtMs = now + this.#tokenTtlMs;
    this.#tokens.set(nextTokenHash, {
      deviceId: matched.deviceId,
      tokenHash: nextTokenHash,
      createdAt: now,
      expiresAt: expiresAtMs,
    });

    await this.#persistTokens();
    this.#onRevokeHashes?.([matched.tokenHash], matched.deviceId);
    this.#onSyncRegistrations?.(this.listRelayRegistrations());
    return {
      notifyToken,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  isNotifyToken(rawBearerToken: string): boolean {
    const trimmed = rawBearerToken.trim();
    if (trimmed.length === 0) return false;
    if (trimmed.startsWith(NOTIFY_TOKEN_PREFIX)) return true;
    const digest = sha256HexSync(trimmed);
    return this.#tokens.has(digest);
  }

  async revokeDeviceTokens(deviceId: string): Promise<string[]> {
    await this.#ensureLoaded();
    const removedHashes: string[] = [];
    for (const [hash, record] of this.#tokens) {
      if (record.deviceId === deviceId) {
        this.#tokens.delete(hash);
        removedHashes.push(hash);
      }
    }
    this.#buffersByDevice.delete(deviceId);
    this.#closeSubscribersByDevice(deviceId);
    if (removedHashes.length > 0) {
      await this.#persistTokens();
    }
    this.#onRevokeHashes?.(removedHashes, deviceId);
    this.#onSyncRegistrations?.(this.listRelayRegistrations());
    return removedHashes;
  }

  async revokeAllTokens(): Promise<string[]> {
    await this.#ensureLoaded();
    const removedHashes = [...this.#tokens.keys()];
    this.#tokens.clear();
    this.#buffersByDevice.clear();
    for (const deviceId of [...this.#subscribersByDevice.keys()]) {
      this.#closeSubscribersByDevice(deviceId);
    }
    if (removedHashes.length > 0) {
      await this.#persistTokens();
    }
    this.#onRevokeHashes?.(removedHashes);
    this.#onSyncRegistrations?.([]);
    return removedHashes;
  }

  listRelayRegistrations(): RelayNotifyTokenRegistration[] {
    const now = this.#now();
    this.#pruneExpiredTokens(now);
    const list: RelayNotifyTokenRegistration[] = [];
    for (const record of this.#tokens.values()) {
      if (this.#store.getDevice && !this.#store.getDevice(record.deviceId)) {
        continue;
      }
      list.push({
        deviceId: record.deviceId,
        tokenHash: record.tokenHash,
        expiresAt: record.expiresAt,
      });
    }
    return list;
  }

  async handleSseRequest(request: StreamHttpRequest): Promise<Response> {
    await this.#ensureLoaded();
    if (this.#stopped) {
      return jsonErrorResponse(503, "service_unavailable");
    }
    if (request.method.toUpperCase() !== "GET") {
      return jsonErrorResponse(405, "method_not_allowed");
    }

    const parsedUrl = new URL(request.path, "http://crewbot.local");
    if (
      parsedUrl.searchParams.has("token") ||
      parsedUrl.searchParams.has("notifyToken") ||
      parsedUrl.searchParams.has("access_token")
    ) {
      return jsonErrorResponse(401, "query_token_forbidden");
    }

    const rawToken = extractBearerToken(request.headers.get("authorization"));
    const tokenRecord = rawToken ? this.#findValidToken(rawToken) : null;
    if (!tokenRecord) {
      return jsonErrorResponse(401, "unauthorized");
    }

    const rawLastEventId = request.headers.get("last-event-id")?.trim() ?? "";
    const lastEventId = /^\d+$/.test(rawLastEventId) ? Number.parseInt(rawLastEventId, 10) : null;
    const subscriberId = randomUUID();
    const deviceId = tokenRecord.deviceId;
    let cleanupSubscriber: (() => void) | null = null;

    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        let closed = false;
        let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

        const safeEnqueue = (chunk: Uint8Array): void => {
          if (closed) return;
          try {
            controller.enqueue(chunk);
          } catch {
            closeStream();
          }
        };

        const closeStream = (): void => {
          if (closed) return;
          closed = true;
          if (heartbeatTimer !== null) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
          }
          request.signal.removeEventListener("abort", closeStream);
          const set = this.#subscribersByDevice.get(deviceId);
          if (set) {
            set.delete(subscriber);
            if (set.size === 0) {
              this.#subscribersByDevice.delete(deviceId);
              this.#lastDisconnectedAt.set(deviceId, this.#now());
            }
          }
          try {
            controller.close();
          } catch {
            // Stream was already closed or cancelled by reader.
          }
        };

        const subscriber: ActiveSseSubscriber = {
          id: subscriberId,
          deviceId,
          tokenHash: tokenRecord.tokenHash,
          expiresAt: tokenRecord.expiresAt,
          send: safeEnqueue,
          close: closeStream,
        };
        cleanupSubscriber = closeStream;

        let deviceSubscribers = this.#subscribersByDevice.get(deviceId);
        if (!deviceSubscribers) {
          deviceSubscribers = new Set();
          this.#subscribersByDevice.set(deviceId, deviceSubscribers);
        }
        deviceSubscribers.add(subscriber);

        this.#replayBufferedEvents(deviceId, lastEventId, safeEnqueue);

        if (request.signal.aborted) {
          closeStream();
          return;
        }
        request.signal.addEventListener("abort", closeStream, { once: true });

        if (this.#heartbeatMs > 0) {
          heartbeatTimer = setInterval(() => {
            if (this.#now() >= subscriber.expiresAt) {
              closeStream();
              return;
            }
            safeEnqueue(HEARTBEAT_FRAME);
          }, this.#heartbeatMs);
          heartbeatTimer.unref?.();
        }
      },
      cancel: () => {
        cleanupSubscriber?.();
      },
    });

    return new Response(body, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
        "x-content-type-options": "nosniff",
      },
    });
  }

  async publishToDevice(
    device: StoredPhoneRemoteDevice,
    event: {
      kind: PushStreamEnvelope["kind"];
      agentId: string;
      agentName: string;
      title: string;
      stepSummary?: string;
      outcome?: "completed" | "failed" | "cancelled";
      deepLink: string;
    },
  ): Promise<PushStreamEnvelope | null> {
    await this.#ensureLoaded();
    if (this.#stopped) return null;

    let notifyKey: Uint8Array;
    try {
      notifyKey = await deriveNotifyKeyFromTokenHash(device.tokenHash, this.#store.identity.hostId, device.id);
    } catch {
      return null;
    }

    const now = this.#now();
    const buffer = this.#getOrCreateRingBuffer(device.id);
    this.#pruneRingBuffer(buffer, now);

    const seq = buffer.latestSeq + 1;
    buffer.latestSeq = seq;
    const envelope = await sealNotifyPayload(
      notifyKey,
      {
        seq,
        eventId: randomUUID(),
        kind: event.kind,
        ts: now,
        deviceId: device.id,
      },
      {
        agentId: event.agentId,
        agentName: event.agentName,
        title: event.title,
        ...(event.stepSummary !== undefined ? { stepSummary: event.stepSummary } : {}),
        ...(event.outcome !== undefined ? { outcome: event.outcome } : {}),
        deepLink: event.deepLink,
      },
    );

    buffer.items.push(envelope);
    while (buffer.items.length > this.#ringMaxEvents) {
      buffer.items.shift();
    }

    const subscribers = this.#subscribersByDevice.get(device.id);
    if (subscribers && subscribers.size > 0) {
      const frame = formatPushFrame(envelope);
      for (const subscriber of [...subscribers]) {
        if (now >= subscriber.expiresAt) {
          subscriber.close();
          continue;
        }
        subscriber.send(frame);
      }
    }

    this.#onRelayPush?.(envelope);
    return envelope;
  }

  isDeviceSseDisconnectedLongerThan(deviceId: string, thresholdMs: number): boolean {
    const activeSet = this.#subscribersByDevice.get(deviceId);
    if (activeSet && activeSet.size > 0) {
      return false;
    }
    const lastDisconnected = this.#lastDisconnectedAt.get(deviceId);
    if (lastDisconnected === undefined) {
      return true;
    }
    return this.#now() - lastDisconnected > thresholdMs;
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    for (const deviceId of [...this.#subscribersByDevice.keys()]) {
      this.#closeSubscribersByDevice(deviceId);
    }
  }

  async #ensureLoaded(): Promise<void> {
    if (this.#loaded) return;
    if (this.#loadPromise) {
      await this.#loadPromise;
      return;
    }
    this.#loadPromise = (async () => {
      const raw = await this.#store.readSubStateText(NOTIFY_TOKENS_FILENAME);
      if (raw) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = null;
        }
        if (isParsedRecord(parsed) && parsed.v === 1 && Array.isArray(parsed.tokens)) {
          const now = this.#now();
          for (const item of parsed.tokens) {
            const record = parseStoredTokenRecord(item);
            if (record && record.expiresAt > now) {
              this.#tokens.set(record.tokenHash, record);
            }
          }
        }
      }
      this.#loaded = true;
    })();
    await this.#loadPromise;
  }

  async #persistTokens(): Promise<void> {
    const payload = {
      v: 1,
      tokens: [...this.#tokens.values()],
    };
    await this.#store.writeSubStateText(NOTIFY_TOKENS_FILENAME, JSON.stringify(payload, null, 2));
  }

  #pruneExpiredTokens(now: number): void {
    for (const [hash, record] of this.#tokens) {
      if (record.expiresAt <= now) {
        this.#tokens.delete(hash);
        this.#closeSubscribersByTokenHash(hash);
      }
    }
  }

  #findValidToken(rawNotifyToken: string): StoredNotifyTokenRecord | null {
    const trimmed = rawNotifyToken.trim();
    if (!trimmed.startsWith(NOTIFY_TOKEN_PREFIX) || trimmed.length > 256) {
      return null;
    }
    const now = this.#now();
    this.#pruneExpiredTokens(now);
    const digest = sha256HexSync(trimmed);
    let matched: StoredNotifyTokenRecord | null = null;
    for (const record of this.#tokens.values()) {
      if (safeHexEqual(record.tokenHash, digest) && matched === null) {
        matched = record;
      }
    }
    if (!matched) return null;
    if (this.#store.getDevice && !this.#store.getDevice(matched.deviceId)) {
      return null;
    }
    return matched;
  }

  #getOrCreateRingBuffer(deviceId: string): DeviceRingBuffer {
    let buffer = this.#buffersByDevice.get(deviceId);
    if (!buffer) {
      buffer = { latestSeq: 0, items: [] };
      this.#buffersByDevice.set(deviceId, buffer);
    }
    return buffer;
  }

  #pruneRingBuffer(buffer: DeviceRingBuffer, now: number): void {
    const cutoff = now - this.#ringMaxAgeMs;
    while (buffer.items.length > 0 && (buffer.items[0]?.ts ?? 0) < cutoff) {
      buffer.items.shift();
    }
  }

  #replayBufferedEvents(deviceId: string, lastEventId: number | null, send: (chunk: Uint8Array) => void): void {
    if (lastEventId === null) return;
    const buffer = this.#buffersByDevice.get(deviceId);
    if (!buffer || buffer.latestSeq === 0) return;

    this.#pruneRingBuffer(buffer, this.#now());
    if (buffer.items.length === 0) {
      if (lastEventId < buffer.latestSeq) {
        send(formatResyncFrame(buffer.latestSeq + 1, buffer.latestSeq));
      }
      return;
    }

    const first = buffer.items[0];
    const last = buffer.items[buffer.items.length - 1];
    if (!first || !last) return;
    const minSeq = first.seq;
    const latestSeq = last.seq;

    if (minSeq > 1 && lastEventId < minSeq) {
      send(formatResyncFrame(minSeq, latestSeq));
      return;
    }

    for (const item of buffer.items) {
      if (item.seq > lastEventId) {
        send(formatPushFrame(item));
      }
    }
  }

  #closeSubscribersByTokenHash(tokenHash: string): void {
    for (const set of this.#subscribersByDevice.values()) {
      for (const subscriber of [...set]) {
        if (subscriber.tokenHash === tokenHash) {
          subscriber.close();
        }
      }
    }
  }

  #closeSubscribersByDevice(deviceId: string): void {
    const set = this.#subscribersByDevice.get(deviceId);
    if (!set) return;
    for (const subscriber of [...set]) {
      subscriber.close();
    }
  }
}
