import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fromB64u, HOST_ID_BYTES, normalizePairingCode, PUBLIC_KEY_BYTES } from "@crewbot/phone-e2e";

export const RELAY_PAIR_LOOKUP_PATH = "/api/phone-remote/pair-lookup";
export const DEFAULT_PAIR_LOOKUP_RATE_LIMIT_PER_MIN = 5;
export const PAIR_LOOKUP_RATE_WINDOW_MS = 60_000;

const MAX_PAIR_LOOKUP_BODY_BYTES = 4_096;
const MAX_HOST_NAME_LENGTH = 128;
const DEFAULT_MAX_ENTRIES_PER_HOST = 4;
const DEFAULT_MAX_TOTAL_ENTRIES = 4_096;
const MAX_TRACKED_RATE_IPS = 10_000;
const HEX_SHA256_PATTERN = /^[0-9a-f]{64}$/i;

const FORBIDDEN_SECRET_FIELDS = [
  "credential",
  "deviceToken",
  "shortCode",
  "psk",
  "secret",
  "privateKey",
  "notifyToken",
] as const;

/** Strictly public pairing lookup metadata exposed by `POST /api/phone-remote/pair-lookup`. */
export interface PairLookupEntry {
  readonly hostId: string;
  readonly hostName: string;
  readonly remoteStatic: string;
  readonly expiresAt: number;
}

export interface PairLookupRegistryOptions {
  readonly rateLimitPerMinute?: number;
  readonly rateWindowMs?: number;
  readonly maxEntriesPerHost?: number;
  readonly maxTotalEntries?: number;
  readonly isHostOnline?: (hostId: string) => boolean;
  readonly now?: () => number;
}

interface StoredPairLookupRecord extends PairLookupEntry {
  readonly codeHash: string;
  readonly registeredAt: number;
}

interface ParsedRecord {
  readonly [key: string]: unknown;
}

type RateLimitDecision = { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSec: number };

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

function corsHeadersFor(request: IncomingMessage): Record<string, string> {
  const origin = request.headers.origin;
  if (typeof origin !== "string" || origin.length === 0) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "Content-Type",
    vary: "Origin",
  };
}

function baseHeadersFor(request: IncomingMessage): Record<string, string> {
  return {
    ...corsHeadersFor(request),
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  };
}

function writeJsonResponse(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  payload: PairLookupEntry | { readonly error: string },
  extraHeaders: Readonly<Record<string, string>> = {},
): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    ...baseHeadersFor(request),
    ...extraHeaders,
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
  });
  response.end(body);
}

function readLimitedJsonBody(request: IncomingMessage, maxBytes: number): Promise<ParsedRecord | null> {
  const declaredLength = request.headers["content-length"];
  if (typeof declaredLength === "string") {
    const parsedLen = Number.parseInt(declaredLength, 10);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      request.resume();
      return Promise.resolve(null);
    }
  }

  return new Promise((resolveBody) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const finish = (value: ParsedRecord | null): void => {
      if (settled) return;
      settled = true;
      resolveBody(value);
    };

    request.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        finish(null);
        return;
      }
      chunks.push(buf);
    });

    request.once("end", () => {
      if (settled) return;
      if (totalBytes === 0) {
        finish(null);
        return;
      }
      let parsed: unknown;
      try {
        const text = Buffer.concat(chunks, totalBytes).toString("utf8");
        parsed = JSON.parse(text);
      } catch {
        finish(null);
        return;
      }
      finish(isParsedRecord(parsed) ? parsed : null);
    });

    request.once("error", () => finish(null));
    request.once("aborted", () => finish(null));
  });
}

/**
 * Blind 6-character pairing short-code lookup registry for `POST /api/phone-remote/pair-lookup`.
 * Stores ONLY `SHA-256(shortCode) -> { hostId, hostName, remoteStatic, expiresAt }` (never pairing
 * credentials or device tokens) and enforces a strict per-IP rate limit (default 5 req/min).
 */
export class PairLookupRegistry {
  readonly #rateLimitPerMinute: number;
  readonly #rateWindowMs: number;
  readonly #maxEntriesPerHost: number;
  readonly #maxTotalEntries: number;
  readonly #isHostOnline?: (hostId: string) => boolean;
  readonly #now: () => number;

  readonly #entries = new Map<string, StoredPairLookupRecord>();
  readonly #rateByIp = new Map<string, number[]>();

  constructor(options: PairLookupRegistryOptions = {}) {
    this.#rateLimitPerMinute = options.rateLimitPerMinute ?? DEFAULT_PAIR_LOOKUP_RATE_LIMIT_PER_MIN;
    this.#rateWindowMs = options.rateWindowMs ?? PAIR_LOOKUP_RATE_WINDOW_MS;
    this.#maxEntriesPerHost = options.maxEntriesPerHost ?? DEFAULT_MAX_ENTRIES_PER_HOST;
    this.#maxTotalEntries = options.maxTotalEntries ?? DEFAULT_MAX_TOTAL_ENTRIES;
    this.#isHostOnline = options.isHostOnline;
    this.#now = options.now ?? (() => Date.now());
  }

  /** Registers or refreshes a `codeHash -> public host info` entry for an authenticated desktop host. */
  register(authenticatedHostId: string, rawPacket: unknown): boolean {
    if (!isParsedRecord(rawPacket)) return false;
    for (const forbidden of FORBIDDEN_SECRET_FIELDS) {
      if (forbidden in rawPacket) return false;
    }

    if (
      typeof rawPacket.codeHash !== "string" ||
      !HEX_SHA256_PATTERN.test(rawPacket.codeHash) ||
      typeof rawPacket.hostId !== "string" ||
      rawPacket.hostId !== authenticatedHostId ||
      typeof rawPacket.hostName !== "string" ||
      typeof rawPacket.remoteStatic !== "string" ||
      typeof rawPacket.expiresAt !== "number" ||
      !Number.isFinite(rawPacket.expiresAt) ||
      rawPacket.expiresAt <= 0
    ) {
      return false;
    }

    const hostIdBytes = fromB64u(rawPacket.hostId);
    if (!hostIdBytes || hostIdBytes.byteLength !== HOST_ID_BYTES) return false;

    const hostName = rawPacket.hostName.trim();
    if (hostName.length === 0 || hostName.length > MAX_HOST_NAME_LENGTH) return false;

    const staticKeyBytes = fromB64u(rawPacket.remoteStatic);
    if (!staticKeyBytes || staticKeyBytes.byteLength !== PUBLIC_KEY_BYTES || staticKeyBytes[0] !== 0x04) {
      return false;
    }

    const codeHash = rawPacket.codeHash.toLowerCase();
    const now = this.#now();
    this.#pruneExpired(now);

    if (rawPacket.expiresAt <= now) {
      const existing = this.#entries.get(codeHash);
      if (existing?.hostId === authenticatedHostId) {
        this.#entries.delete(codeHash);
      }
      return true;
    }

    const existing = this.#entries.get(codeHash);
    if (existing && existing.hostId !== authenticatedHostId) {
      return true;
    }

    if (!existing) {
      const hostEntries = [...this.#entries.values()]
        .filter((entry) => entry.hostId === authenticatedHostId)
        .sort((a, b) => a.registeredAt - b.registeredAt);
      while (hostEntries.length >= this.#maxEntriesPerHost) {
        const oldest = hostEntries.shift();
        if (!oldest) break;
        this.#entries.delete(oldest.codeHash);
      }
      if (this.#entries.size >= this.#maxTotalEntries) {
        return false;
      }
    }

    this.#entries.set(codeHash, {
      codeHash,
      hostId: rawPacket.hostId,
      hostName,
      remoteStatic: rawPacket.remoteStatic,
      expiresAt: rawPacket.expiresAt,
      registeredAt: now,
    });
    return true;
  }

  /** Clears a specific `codeHash` (or all entries for `authenticatedHostId` when `rawCodeHash` is omitted). */
  clear(authenticatedHostId: string, rawCodeHash?: unknown): boolean {
    if (rawCodeHash === undefined) {
      this.clearHost(authenticatedHostId);
      return true;
    }
    if (typeof rawCodeHash !== "string" || !HEX_SHA256_PATTERN.test(rawCodeHash)) {
      return false;
    }
    const normalized = rawCodeHash.toLowerCase();
    const existing = this.#entries.get(normalized);
    if (existing?.hostId === authenticatedHostId) {
      this.#entries.delete(normalized);
    }
    return true;
  }

  /** Removes every active lookup entry owned by `hostId` (called when `/v1/host` disconnects). */
  clearHost(hostId: string): void {
    for (const [codeHash, entry] of this.#entries) {
      if (entry.hostId === hostId) {
        this.#entries.delete(codeHash);
      }
    }
  }

  /** Looks up public host metadata for `codeHashHex`, returning `null` when missing, expired, or offline. */
  lookup(codeHashHex: string): PairLookupEntry | null {
    if (!HEX_SHA256_PATTERN.test(codeHashHex)) return null;
    const normalized = codeHashHex.toLowerCase();
    const now = this.#now();
    this.#pruneExpired(now);

    let matched: StoredPairLookupRecord | null = null;
    for (const entry of this.#entries.values()) {
      if (safeHexEqual(entry.codeHash, normalized) && matched === null) {
        matched = entry;
      }
    }
    if (!matched) return null;
    if (matched.expiresAt <= now) {
      this.#entries.delete(matched.codeHash);
      return null;
    }
    if (this.#isHostOnline && !this.#isHostOnline(matched.hostId)) {
      return null;
    }

    return {
      hostId: matched.hostId,
      hostName: matched.hostName,
      remoteStatic: matched.remoteStatic,
      expiresAt: matched.expiresAt,
    };
  }

  /** Consumes one per-IP rate-limit slot (sliding 60s window; default max 5 requests/minute/IP). */
  consumeRateLimit(clientIp: string): RateLimitDecision {
    const now = this.#now();
    const cutoff = now - this.#rateWindowMs;
    const recent = (this.#rateByIp.get(clientIp) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= this.#rateLimitPerMinute) {
      this.#rateByIp.set(clientIp, recent);
      const oldest = recent[0] ?? now;
      const retryAfterMs = Math.max(1_000, oldest + this.#rateWindowMs - now);
      return {
        allowed: false,
        retryAfterSec: Math.ceil(retryAfterMs / 1_000),
      };
    }

    recent.push(now);
    this.#rateByIp.set(clientIp, recent);
    if (this.#rateByIp.size > MAX_TRACKED_RATE_IPS) {
      this.#pruneRateBuckets(cutoff);
    }
    return { allowed: true };
  }

  /** Serves `POST /api/phone-remote/pair-lookup` and CORS `OPTIONS` preflight. */
  async handleHttpRequest(request: IncomingMessage, response: ServerResponse, clientIp: string): Promise<void> {
    const method = (request.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") {
      response.writeHead(204, baseHeadersFor(request));
      response.end();
      return;
    }
    if (method !== "POST") {
      writeJsonResponse(request, response, 405, { error: "method_not_allowed" });
      return;
    }

    const rate = this.consumeRateLimit(clientIp);
    if (!rate.allowed) {
      writeJsonResponse(
        request,
        response,
        429,
        { error: "rate_limited" },
        { "retry-after": String(rate.retryAfterSec) },
      );
      return;
    }

    const body = await readLimitedJsonBody(request, MAX_PAIR_LOOKUP_BODY_BYTES);
    if (!body) {
      writeJsonResponse(request, response, 400, { error: "invalid_request" });
      return;
    }

    let resolvedCodeHash: string | null = null;
    if (body.codeHash !== undefined) {
      if (typeof body.codeHash === "string" && HEX_SHA256_PATTERN.test(body.codeHash)) {
        resolvedCodeHash = body.codeHash.toLowerCase();
      }
    } else if (body.shortCode !== undefined) {
      if (typeof body.shortCode === "string") {
        const normalizedCode = normalizePairingCode(body.shortCode);
        if (normalizedCode) {
          resolvedCodeHash = sha256Hex(normalizedCode);
        }
      }
    }

    if (!resolvedCodeHash) {
      writeJsonResponse(request, response, 400, { error: "invalid_request" });
      return;
    }

    const entry = this.lookup(resolvedCodeHash);
    if (!entry) {
      writeJsonResponse(request, response, 404, { error: "not_found" });
      return;
    }

    writeJsonResponse(request, response, 200, entry);
  }

  /** Clears all lookup entries and rate-limit buckets on server shutdown. */
  clearAll(): void {
    this.#entries.clear();
    this.#rateByIp.clear();
  }

  /** Count of unexpired lookup entries currently held by the registry. */
  size(): number {
    this.#pruneExpired(this.#now());
    return this.#entries.size;
  }

  #pruneExpired(now: number): void {
    for (const [codeHash, entry] of this.#entries) {
      if (entry.expiresAt <= now) {
        this.#entries.delete(codeHash);
      }
    }
  }

  #pruneRateBuckets(cutoff: number): void {
    for (const [ip, timestamps] of this.#rateByIp) {
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        this.#rateByIp.delete(ip);
      } else {
        this.#rateByIp.set(ip, kept);
      }
    }
  }
}
