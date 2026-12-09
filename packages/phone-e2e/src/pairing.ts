import { b64u, fromB64u, randomBytes, utf8 } from "./bytes";

/** 32-character human-readable pairing code alphabet (omits 0, 1, I, O). */
export const PAIRING_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const PAIRING_CODE_LENGTH = 6;
/** Single-use pairing session lifetime in milliseconds (120 seconds). */
export const PAIRING_TTL_MS = 120_000;

/**
 * Payload carried in a QR pairing URL hash fragment (`#pair=<base64url>`).
 * Kept in the fragment so the pairing credential never travels in HTTP request lines or Referer headers.
 */
export interface PairingFragmentPayload {
  v: 1;
  credential: string;
  hostId: string;
  remoteStatic: string;
  relayUrl: string;
  lanUrl?: string;
  hostName?: string;
}

const ALLOWED_URL_PROTOCOLS = new Set(["ws:", "wss:", "http:", "https:"]);

interface JsonRecord {
  readonly [key: string]: unknown;
}

function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isAllowedEndpointUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return ALLOWED_URL_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

/** Generates a uniformly random 6-character pairing short code from `PAIRING_CODE_ALPHABET`. */
export function generatePairingCode(): string {
  const bytes = randomBytes(PAIRING_CODE_LENGTH);
  let code = "";
  for (const byte of bytes) {
    // Alphabet length is 32 (exact power of two), so masking the low 5 bits is uniform.
    code += PAIRING_CODE_ALPHABET[byte & 0x1f] ?? "2";
  }
  return code;
}

/**
 * Normalizes a human-entered pairing code (stripping spaces/dashes and uppercasing).
 * Returns `null` when the input is not a valid 6-character code from `PAIRING_CODE_ALPHABET`.
 */
export function normalizePairingCode(input: string): string | null {
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (cleaned.length !== PAIRING_CODE_LENGTH) return null;
  for (const char of cleaned) {
    if (!PAIRING_CODE_ALPHABET.includes(char)) return null;
  }
  return cleaned;
}

/** Formats a 6-character pairing code into two 3-character hyphenated groups (e.g. `7KQ-2M9`). */
export function formatPairingCode(code: string): string {
  const normalized = normalizePairingCode(code);
  const cleaned = normalized ?? code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return cleaned.match(/.{1,3}/g)?.join("-") ?? code;
}

/** Encodes a pairing payload into a URL hash fragment (`#pair=<base64url>`). */
export function buildPairingFragment(payload: PairingFragmentPayload): string {
  const clean: PairingFragmentPayload = {
    v: 1,
    credential: payload.credential,
    hostId: payload.hostId,
    remoteStatic: payload.remoteStatic,
    relayUrl: payload.relayUrl,
    ...(payload.lanUrl !== undefined ? { lanUrl: payload.lanUrl } : {}),
    ...(payload.hostName !== undefined ? { hostName: payload.hostName } : {}),
  };
  const encoded = b64u(utf8(JSON.stringify(clean)));
  return `#pair=${encoded}`;
}

/** Extracts and strictly validates a pairing payload from a full URL or hash fragment. */
export function parsePairingFragment(hashOrUrl: string): PairingFragmentPayload | null {
  const trimmed = hashOrUrl.trim();
  if (!trimmed) return null;

  let fragment = trimmed;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      fragment = new URL(trimmed).hash;
    } catch {
      return null;
    }
  }
  const withoutHash = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  if (!withoutHash) return null;

  const encoded = new URLSearchParams(withoutHash).get("pair");
  if (!encoded) return null;

  const bytes = fromB64u(encoded);
  if (!bytes) return null;

  let decodedText: string;
  try {
    decodedText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(decodedText);
  } catch {
    return null;
  }

  if (!isJsonRecord(parsed)) return null;
  if (parsed.v !== 1) return null;
  if (
    !isNonEmptyString(parsed.credential) ||
    !isNonEmptyString(parsed.hostId) ||
    !isNonEmptyString(parsed.remoteStatic) ||
    !isNonEmptyString(parsed.relayUrl) ||
    !isAllowedEndpointUrl(parsed.relayUrl)
  ) {
    return null;
  }

  if (parsed.lanUrl !== undefined && (!isNonEmptyString(parsed.lanUrl) || !isAllowedEndpointUrl(parsed.lanUrl))) {
    return null;
  }
  if (parsed.hostName !== undefined && typeof parsed.hostName !== "string") {
    return null;
  }

  return {
    v: 1,
    credential: parsed.credential,
    hostId: parsed.hostId,
    remoteStatic: parsed.remoteStatic,
    relayUrl: parsed.relayUrl,
    ...(parsed.lanUrl !== undefined ? { lanUrl: parsed.lanUrl } : {}),
    ...(parsed.hostName !== undefined ? { hostName: parsed.hostName } : {}),
  };
}
