import { type DynamicRecord, isDynamicRecord } from "@crewbot/contracts/runtime-values";
import { redactText } from "@crewbot/logging";

/** Placeholder substituted for redacted text, credentials, headers, cookies, and storage values. */
export const REDACTED_VALUE = "[REDACTED]";

/** Placeholder substituted for binary frame buffers, screenshots, and inline data URLs. */
export const REDACTED_BYTES_VALUE = "[REDACTED_BYTES]";

export type RedactedPrimitive = string | number | boolean | null;
export type RedactedValue = RedactedPrimitive | readonly RedactedValue[] | RedactedRecord;

export interface RedactedRecord {
  readonly [key: string]: RedactedValue;
}

export interface PhoneBrowserSessionAuditInput {
  readonly sessionId: string;
  readonly deviceId: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly inputCount: number;
}

/** Strict minimal session audit record allowed by Phase 0 privacy contract. */
export interface PhoneBrowserSessionAuditRecord {
  readonly sessionId: string;
  readonly deviceId: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly inputCount: number;
}

const SENSITIVE_FIELD_NAMES = new Set([
  // Class 1: keystrokes, typed text, paste, cut, secrets
  "text",
  "key",
  "code",
  "paste",
  "cut",
  "unmodifiedtext",
  "keyidentifier",
  "password",
  "secret",
  "keystroke",
  "keystrokes",
  "inputtext",
  "inserttext",
  "keycode",
  "windowsvirtualkeycode",
  "nativevirtualkeycode",
  // Class 2: clipboard payloads
  "copied",
  "clipboard",
  "clipboarddata",
  "selection",
  "selectiontext",
  // Class 5: CDP cookies, sensitive headers, and browser storage payloads
  "cookie",
  "cookies",
  "set-cookie",
  "setcookie",
  "authorization",
  "proxy-authorization",
  "x-api-key",
  "localstorage",
  "sessionstorage",
  "storage",
  "storagestate",
  "domstorage",
  "indexeddb",
]);

const BINARY_OR_IMAGE_FIELD_NAMES = new Set([
  // Class 3: screenshot & screencast frames / data URLs
  "image",
  "dataurl",
  "screenshot",
  "screencast",
  "framebytes",
  "jpeg",
  "jpegbytes",
  "bitmap",
]);

const URL_FIELD_NAMES = new Set([
  // Class 4: URLs stripped to origin + pathname
  "url",
  "href",
  "link",
  "pageurl",
  "targeturl",
  "streamurl",
  "streampath",
  "uri",
  "location",
  "origin",
  "referrer",
  "referer",
]);

const SENSITIVE_HEADER_NAMES = new Set(["authorization", "proxy-authorization", "cookie", "set-cookie", "x-api-key"]);

const HEADER_CONTAINER_KEYS = new Set(["headers", "requestheaders", "responseheaders"]);

const DATA_URL_PATTERN = /data:[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+(?:;[^,\s"')]*)?,[^\s"')]+/giu;
const INLINE_URL_PATTERN = /(?:https?|wss?):\/\/[^\s"'<>]+/giu;
const INLINE_SENSITIVE_HEADER_PATTERN = /\b(authorization|proxy-authorization|cookie|set-cookie)\s*:\s*[^\r\n]+/giu;
const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu;

function normalizeKey(key: string): string {
  return key.trim().toLowerCase().replaceAll("_", "");
}

function isPlainRecord(value: unknown): value is DynamicRecord {
  return isDynamicRecord(value);
}

function isBinaryLike(value: unknown): boolean {
  if (value instanceof Uint8Array || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    return true;
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    return true;
  }
  if (isPlainRecord(value) && value.type === "Buffer" && Array.isArray(value.data)) {
    return true;
  }
  return false;
}

function looksLikeJpegOrBase64Image(text: string): boolean {
  const trimmed = text.trim();
  if (/^data:image\//iu.test(trimmed)) return true;
  if (trimmed.length >= 64 && /^\/9j\/[A-Za-z0-9+/=]+$/u.test(trimmed)) return true;
  return false;
}

/** Strips query strings, fragments, and userinfo from a URL, leaving only `origin + pathname`. */
export function redactUrlToOriginPath(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) return "";
  if (/^data:/iu.test(trimmed)) return `data:${REDACTED_BYTES_VALUE}`;

  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "ws:" ||
      parsed.protocol === "wss:"
    ) {
      return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
    }
    return `${parsed.protocol}${parsed.pathname}`;
  } catch {
    const cutIndex = trimmed.search(/[?#]/u);
    return cutIndex >= 0 ? trimmed.slice(0, cutIndex) : trimmed;
  }
}

function splitTrailingUrlPunctuation(rawMatch: string): { url: string; trailing: string } {
  let end = rawMatch.length;
  while (end > 0) {
    const ch = rawMatch[end - 1];
    if (ch === "." || ch === "," || ch === ";" || ch === ")" || ch === "]" || ch === "}") {
      end -= 1;
    } else {
      break;
    }
  }
  return { url: rawMatch.slice(0, end), trailing: rawMatch.slice(end) };
}

/** Redacts inline data URLs, URL query/fragment secrets, and auth/cookie headers inside freeform strings. */
export function redactSensitiveText(input: string): string {
  if (input.length === 0) return "";
  if (looksLikeJpegOrBase64Image(input)) return REDACTED_BYTES_VALUE;

  const withoutDataUrls = input.replace(DATA_URL_PATTERN, `data:${REDACTED_BYTES_VALUE}`);
  const withoutUrlSecrets = withoutDataUrls.replace(INLINE_URL_PATTERN, (match) => {
    const { url, trailing } = splitTrailingUrlPunctuation(match);
    return `${redactUrlToOriginPath(url)}${trailing}`;
  });
  const withoutHeaderSecrets = withoutUrlSecrets.replace(
    INLINE_SENSITIVE_HEADER_PATTERN,
    (_full, headerName: string) => `${headerName}: ${REDACTED_VALUE}`,
  );
  const withoutBearer = withoutHeaderSecrets.replace(BEARER_TOKEN_PATTERN, `Bearer ${REDACTED_VALUE}`);
  return redactText(withoutBearer);
}

function redactHeaderValue(headerName: string, rawValue: string): string {
  const lower = headerName.trim().toLowerCase();
  if (SENSITIVE_HEADER_NAMES.has(lower)) return REDACTED_VALUE;
  if (URL_FIELD_NAMES.has(lower)) return redactUrlToOriginPath(rawValue);
  return redactSensitiveText(rawValue);
}

function redactHeadersContainer(value: unknown, seen: WeakSet<WeakKey>, depth: number): RedactedValue {
  if (typeof Headers !== "undefined" && value instanceof Headers) {
    const out: Record<string, RedactedValue> = {};
    for (const [name, headerVal] of value.entries()) {
      out[name] = redactHeaderValue(name, headerVal);
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => {
      if (isPlainRecord(entry) && typeof entry.name === "string") {
        const lowerName = entry.name.trim().toLowerCase();
        return {
          name: entry.name,
          value: SENSITIVE_HEADER_NAMES.has(lowerName)
            ? REDACTED_VALUE
            : typeof entry.value === "string"
              ? redactHeaderValue(entry.name, entry.value)
              : redactInternal(entry.value, seen, depth + 1),
        };
      }
      return redactInternal(entry, seen, depth + 1);
    });
  }
  if (isPlainRecord(value)) {
    const out: Record<string, RedactedValue> = {};
    for (const [headerName, headerVal] of Object.entries(value)) {
      if (SENSITIVE_HEADER_NAMES.has(headerName.trim().toLowerCase())) {
        out[headerName] = REDACTED_VALUE;
      } else if (typeof headerVal === "string") {
        out[headerName] = redactHeaderValue(headerName, headerVal);
      } else {
        out[headerName] = redactInternal(headerVal, seen, depth + 1);
      }
    }
    return out;
  }
  return REDACTED_VALUE;
}

function isCdpCookieEntry(record: DynamicRecord): boolean {
  return typeof record.name === "string" && typeof record.value === "string" && typeof record.domain === "string";
}

function redactInternal(value: unknown, seen: WeakSet<WeakKey>, depth: number): RedactedValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return redactSensitiveText(value);
  if (typeof value === "symbol" || typeof value === "function") return String(value);

  if (isBinaryLike(value)) return REDACTED_BYTES_VALUE;
  if (value instanceof URL) return redactUrlToOriginPath(value.toString());
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();

  if (typeof Headers !== "undefined" && value instanceof Headers) {
    return redactHeadersContainer(value, seen, depth);
  }

  if (depth > 8) return "[MAX_DEPTH]";

  if (typeof value === "object") {
    if (seen.has(value)) return "[CIRCULAR]";
    seen.add(value);
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactSensitiveText(value.message),
    };
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactInternal(item, seen, depth + 1));
  }

  if (isPlainRecord(value)) {
    if (isCdpCookieEntry(value)) {
      return {
        name: String(value.name),
        domain: String(value.domain),
        value: REDACTED_VALUE,
      };
    }

    const out: Record<string, RedactedValue> = {};
    for (const [rawKey, entryValue] of Object.entries(value)) {
      if (entryValue === undefined) continue;
      const lowerRawKey = rawKey.trim().toLowerCase();
      const normalized = normalizeKey(rawKey);

      if (HEADER_CONTAINER_KEYS.has(normalized)) {
        out[rawKey] = redactHeadersContainer(entryValue, seen, depth + 1);
        continue;
      }
      if (BINARY_OR_IMAGE_FIELD_NAMES.has(normalized)) {
        out[rawKey] = REDACTED_BYTES_VALUE;
        continue;
      }
      if (SENSITIVE_FIELD_NAMES.has(lowerRawKey) || SENSITIVE_FIELD_NAMES.has(normalized)) {
        out[rawKey] = REDACTED_VALUE;
        continue;
      }
      if (URL_FIELD_NAMES.has(normalized) && typeof entryValue === "string") {
        out[rawKey] = redactUrlToOriginPath(entryValue);
        continue;
      }
      out[rawKey] = redactInternal(entryValue, seen, depth + 1);
    }
    return out;
  }

  return String(value);
}

/**
 * Redacts all 5 sensitive Phone Remote classes before logging or diagnostics:
 * 1. Keystrokes / typed / pasted / cut inputs
 * 2. Clipboard payloads
 * 3. Screenshot / screencast image bytes & data URLs
 * 4. URL query parameters & fragments (`origin + pathname` only)
 * 5. CDP cookies, auth/cookie headers, and local/session storage payloads
 */
export function redactPhoneRemoteLogData(value: unknown): RedactedValue {
  return redactInternal(value, new WeakSet<WeakKey>(), 0);
}

/**
 * Formats a strictly minimal, redacted browser takeover session audit record containing ONLY
 * `{ sessionId, deviceId, startedAt, endedAt, inputCount }`.
 */
export function formatBrowserSessionAuditRecord(input: PhoneBrowserSessionAuditInput): PhoneBrowserSessionAuditRecord {
  const safeCount =
    typeof input.inputCount === "number" && Number.isFinite(input.inputCount) && input.inputCount >= 0
      ? Math.floor(input.inputCount)
      : 0;
  return Object.freeze({
    sessionId: redactSensitiveText(String(input.sessionId)),
    deviceId: redactSensitiveText(String(input.deviceId)),
    startedAt: redactSensitiveText(String(input.startedAt)),
    endedAt: redactSensitiveText(String(input.endedAt)),
    inputCount: safeCount,
  });
}
