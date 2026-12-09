import {
  type Bytes,
  b64u,
  concat,
  copyBytes,
  credentialHash,
  fromB64u,
  fromHex,
  HOST_ID_BYTES,
  randomBytes,
  utf8,
} from "@crewbot/phone-e2e";
import type { PushStreamEnvelope } from "./phone-remote-service";

export const NOTIFY_KEY_BYTES = 32;
export const NOTIFY_IV_BYTES = 12;
export const NOTIFY_TAG_BYTES = 16;
export const NOTIFY_INFO_PREFIX = "crewbot-phone-notify-v1:";

const textDecoder = new TextDecoder("utf-8", { fatal: true });

const PUSH_NOTIFICATION_KINDS: ReadonlySet<PushStreamEnvelope["kind"]> = new Set([
  "approval",
  "question",
  "browser-takeover",
  "turn-completed",
  "turn-ended",
  "progress",
  "test",
]);

export type NotifyTurnOutcome = "completed" | "failed" | "cancelled";

/** Error raised when notification key derivation or AEAD sealing/opening fails. */
export class NotifyCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotifyCryptoError";
  }
}

/** Content-free display fields encrypted inside `PushStreamEnvelope.ciphertext`. */
export interface NotifyInnerPayload {
  readonly agentId: string;
  readonly agentName: string;
  readonly title: string;
  readonly stepSummary?: string;
  readonly outcome?: NotifyTurnOutcome;
  readonly deepLink: string;
}

/** Public outer metadata authenticated as AES-256-GCM AAD. */
export interface NotifyEnvelopeMetadata {
  readonly seq: number;
  readonly eventId: string;
  readonly kind: PushStreamEnvelope["kind"];
  readonly ts: number;
  readonly deviceId: string;
}

interface ParsedObject {
  readonly [key: string]: unknown;
}

function isParsedObject(value: unknown): value is ParsedObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveHostIdBytes(hostId: Uint8Array | string): Bytes {
  if (typeof hostId === "string") {
    const decoded = fromB64u(hostId);
    if (!decoded || decoded.byteLength !== HOST_ID_BYTES) {
      throw new NotifyCryptoError("Invalid base64url hostId: expected 16 bytes.");
    }
    return decoded;
  }
  if (hostId.byteLength !== HOST_ID_BYTES) {
    throw new NotifyCryptoError("Invalid hostId byte length: expected 16 bytes.");
  }
  return copyBytes(hostId);
}

function validateEnvelopeMetadata(meta: NotifyEnvelopeMetadata): void {
  if (!meta.deviceId || meta.deviceId.trim().length === 0) {
    throw new NotifyCryptoError("deviceId must be a non-empty string.");
  }
  if (!Number.isSafeInteger(meta.seq) || meta.seq < 1) {
    throw new NotifyCryptoError("seq must be a positive safe integer.");
  }
  if (!meta.eventId || meta.eventId.trim().length === 0) {
    throw new NotifyCryptoError("eventId must be a non-empty string.");
  }
  if (!PUSH_NOTIFICATION_KINDS.has(meta.kind)) {
    throw new NotifyCryptoError("Unsupported notification kind.");
  }
  if (typeof meta.ts !== "number" || !Number.isFinite(meta.ts) || meta.ts < 0) {
    throw new NotifyCryptoError("ts must be a non-negative finite timestamp.");
  }
}

function validateInnerPayload(value: unknown): NotifyInnerPayload {
  if (!isParsedObject(value)) {
    throw new NotifyCryptoError("Decrypted notification payload must be a JSON object.");
  }
  if (typeof value.agentId !== "string" || value.agentId.length === 0) {
    throw new NotifyCryptoError("Decrypted payload is missing agentId.");
  }
  if (typeof value.agentName !== "string" || value.agentName.length === 0) {
    throw new NotifyCryptoError("Decrypted payload is missing agentName.");
  }
  if (typeof value.title !== "string" || value.title.length === 0) {
    throw new NotifyCryptoError("Decrypted payload is missing title.");
  }
  if (typeof value.deepLink !== "string" || value.deepLink.length === 0) {
    throw new NotifyCryptoError("Decrypted payload is missing deepLink.");
  }
  if (value.stepSummary !== undefined && typeof value.stepSummary !== "string") {
    throw new NotifyCryptoError("Decrypted payload has invalid stepSummary.");
  }
  let outcome: NotifyTurnOutcome | undefined;
  if (value.outcome !== undefined) {
    if (value.outcome !== "completed" && value.outcome !== "failed" && value.outcome !== "cancelled") {
      throw new NotifyCryptoError("Decrypted payload has invalid outcome.");
    }
    outcome = value.outcome;
  }
  return {
    agentId: value.agentId,
    agentName: value.agentName,
    title: value.title,
    ...(value.stepSummary !== undefined ? { stepSummary: value.stepSummary } : {}),
    ...(outcome !== undefined ? { outcome } : {}),
    deepLink: value.deepLink,
  };
}

/** Builds the canonical UTF-8 AAD bytes `${deviceId}:${seq}:${eventId}:${kind}:${ts}` for AES-256-GCM. */
export function buildNotifyAad(meta: NotifyEnvelopeMetadata): Bytes {
  validateEnvelopeMetadata(meta);
  return utf8(`${meta.deviceId}:${meta.seq}:${meta.eventId}:${meta.kind}:${meta.ts}`);
}

/**
 * Derives the 32-byte AES-256-GCM `notifyKey` via HKDF-SHA256 from `SHA-256(UTF8(deviceToken))` (32 bytes),
 * `salt = hostId` (16 bytes), and `info = UTF8("crewbot-phone-notify-v1:" + deviceId)`.
 */
export async function deriveNotifyKey(
  tokenHashBytes: Uint8Array,
  hostId: Uint8Array | string,
  deviceId: string,
): Promise<Bytes> {
  if (tokenHashBytes.byteLength !== NOTIFY_KEY_BYTES) {
    throw new NotifyCryptoError("tokenHashBytes must be 32 bytes.");
  }
  if (!deviceId || deviceId.trim().length === 0) {
    throw new NotifyCryptoError("deviceId must be a non-empty string.");
  }
  const salt = resolveHostIdBytes(hostId);
  const info = utf8(`${NOTIFY_INFO_PREFIX}${deviceId}`);
  const baseKey = await crypto.subtle.importKey("raw", copyBytes(tokenHashBytes), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info,
    },
    baseKey,
    NOTIFY_KEY_BYTES * 8,
  );
  return new Uint8Array(bits);
}

/** Derives `notifyKey` on the desktop host from the stored hex `device.tokenHash` without storing plaintext `deviceToken`. */
export async function deriveNotifyKeyFromTokenHash(
  tokenHashHex: string,
  hostId: Uint8Array | string,
  deviceId: string,
): Promise<Bytes> {
  const tokenHashBytes = fromHex(tokenHashHex);
  if (!tokenHashBytes || tokenHashBytes.byteLength !== NOTIFY_KEY_BYTES) {
    throw new NotifyCryptoError("Invalid hex tokenHash: expected 64 hex characters (32 bytes).");
  }
  return deriveNotifyKey(tokenHashBytes, hostId, deviceId);
}

/** Derives `notifyKey` on the mobile client directly from its plaintext `deviceToken`. */
export async function deriveNotifyKeyFromDeviceToken(
  deviceToken: string,
  hostId: Uint8Array | string,
  deviceId: string,
): Promise<Bytes> {
  if (!deviceToken || deviceToken.trim().length === 0) {
    throw new NotifyCryptoError("deviceToken must be a non-empty string.");
  }
  const tokenHashBytes = await credentialHash(deviceToken);
  return deriveNotifyKey(tokenHashBytes, hostId, deviceId);
}

/**
 * Encrypts `payload` with AES-256-GCM (`b64u(iv_12B || ciphertext || tag_16B)`) and returns the
 * zero-knowledge `PushStreamEnvelope` safe to forward through an untrusted blind relay.
 */
export async function sealNotifyPayload(
  notifyKey: Uint8Array,
  meta: NotifyEnvelopeMetadata,
  payload: NotifyInnerPayload,
): Promise<PushStreamEnvelope> {
  if (notifyKey.byteLength !== NOTIFY_KEY_BYTES) {
    throw new NotifyCryptoError("notifyKey must be 32 bytes.");
  }
  const aad = buildNotifyAad(meta);
  const cleanPayload = validateInnerPayload(payload);
  const plaintext = utf8(JSON.stringify(cleanPayload));
  const iv = randomBytes(NOTIFY_IV_BYTES);
  const aesKey = await crypto.subtle.importKey("raw", copyBytes(notifyKey), { name: "AES-GCM" }, false, ["encrypt"]);
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: aad,
        tagLength: NOTIFY_TAG_BYTES * 8,
      },
      aesKey,
      plaintext,
    ),
  );
  const combined = concat(iv, encrypted);
  return {
    seq: meta.seq,
    eventId: meta.eventId,
    kind: meta.kind,
    ts: meta.ts,
    deviceId: meta.deviceId,
    ciphertext: b64u(combined),
  };
}

/** Authenticates AAD + GCM tag and decrypts the inner display fields of a `PushStreamEnvelope`. */
export async function openNotifyPayload(
  notifyKey: Uint8Array,
  envelope: PushStreamEnvelope,
): Promise<NotifyInnerPayload> {
  if (notifyKey.byteLength !== NOTIFY_KEY_BYTES) {
    throw new NotifyCryptoError("notifyKey must be 32 bytes.");
  }
  const aad = buildNotifyAad(envelope);
  const raw = fromB64u(envelope.ciphertext);
  if (!raw || raw.byteLength < NOTIFY_IV_BYTES + NOTIFY_TAG_BYTES + 2) {
    throw new NotifyCryptoError("Malformed notification ciphertext.");
  }
  const iv = copyBytes(raw.subarray(0, NOTIFY_IV_BYTES));
  const ciphertextWithTag = copyBytes(raw.subarray(NOTIFY_IV_BYTES));
  const aesKey = await crypto.subtle.importKey("raw", copyBytes(notifyKey), { name: "AES-GCM" }, false, ["decrypt"]);

  let decryptedBytes: Uint8Array;
  try {
    decryptedBytes = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv,
          additionalData: aad,
          tagLength: NOTIFY_TAG_BYTES * 8,
        },
        aesKey,
        ciphertextWithTag,
      ),
    );
  } catch {
    throw new NotifyCryptoError("Notification ciphertext authentication failed.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(decryptedBytes));
  } catch {
    throw new NotifyCryptoError("Notification plaintext is not valid UTF-8 JSON.");
  }
  return validateInnerPayload(parsed);
}
