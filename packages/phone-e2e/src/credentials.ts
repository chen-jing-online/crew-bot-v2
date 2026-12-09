import { type Bytes, b64u, concat, copyBytes, randomBytes, toHex, utf8 } from "./bytes";

export const KEY_ID_BYTES = 16;
export const HOST_ID_BYTES = 16;
export const PAIRING_CREDENTIAL_PREFIX = "crewbot_pair_";
export const DEVICE_TOKEN_PREFIX = "crewbot_dev_";
export const SHORT_CODE_TOKEN_PREFIX = "crewbot_code_";

const PSK_LABEL = utf8("crewbot-e2e psk v1");
const ADMISSION_LABEL = utf8("crewbot-relay admission v1");
const HANDSHAKE_PROOF_LABEL = utf8("crewbot-e2e auth v1");

export async function sha256(bytes: Uint8Array): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", copyBytes(bytes)));
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return toHex(await sha256(bytes));
}

export async function hmacSha256(key: Uint8Array, message: Uint8Array): Promise<Bytes> {
  const hmacKey = await crypto.subtle.importKey("raw", copyBytes(key), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, copyBytes(message)));
}

/** Raw 32-byte `SHA-256(utf8(token))` used as root key material for PSK and admission derivation. */
export function credentialHash(token: string): Promise<Bytes> {
  return sha256(utf8(token));
}

/** Lowercase hex-encoded `SHA-256(utf8(token))` stored on disk in place of plaintext tokens. */
export function credentialHashHex(token: string): Promise<string> {
  return sha256Hex(utf8(token));
}

/** First 16 bytes of `SHA-256(transportPublicKey)`. */
export async function keyId(transportPublicKey: Uint8Array): Promise<Bytes> {
  return copyBytes((await sha256(transportPublicKey)).subarray(0, KEY_ID_BYTES));
}

/** Short grouped uppercase fingerprint of the host static public key for desktop/mobile confirmation. */
export async function keyFingerprint(transportPublicKey: Uint8Array): Promise<string> {
  const digest = await sha256(transportPublicKey);
  const hex = toHex(digest.subarray(0, 8)).toUpperCase();
  return hex.match(/.{1,4}/g)?.join("-") ?? hex;
}

/**
 * Formats the leading 4 bytes of a digest (such as the 32-byte Noise `handshakeHash`) into an
 * 8-character SAS verification fingerprint (`XXXX-XXXX`) for side-by-side MITM checks.
 */
export function formatSasFingerprint(bytes: Uint8Array): string {
  const hex = toHex(bytes.subarray(0, 4)).toUpperCase().padEnd(8, "0");
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

/** Domain-separated Noise PSK/admission token derived from a normalized 6-character pairing short code. */
export function shortCodePairingToken(shortCode: string): string {
  const cleaned = shortCode.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return `${SHORT_CODE_TOKEN_PREFIX}${cleaned}`;
}

/** Lowercase SHA-256 hex digest of a normalized 6-character pairing short code used for relay `pair-lookup`. */
export function shortCodeLookupHash(shortCode: string): Promise<string> {
  const cleaned = shortCode.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return sha256Hex(utf8(cleaned));
}

/** Derives the 32-byte Noise PSK from `SHA-256(credential)` and the host's 16-byte `keyId`. */
export function derivePsk(credHash: Uint8Array, transportKeyId: Uint8Array): Promise<Bytes> {
  return hmacSha256(credHash, concat(PSK_LABEL, transportKeyId));
}

/** Derives the 32-byte relay admission secret from `SHA-256(credential)` and the 16-byte `hostId`. */
export function deriveAdmission(credHash: Uint8Array, hostId: Uint8Array): Promise<Bytes> {
  return hmacSha256(credHash, concat(ADMISSION_LABEL, hostId));
}

/** Relay admission set entry: `b64u(SHA-256(adm))`. The relay stores only this hash. */
export async function deriveAdmissionHash(adm: Uint8Array): Promise<string> {
  return b64u(await sha256(adm));
}

/**
 * Initiator PSK proof embedded inside the encrypted Noise IKpsk2 Message 1 payload so the host
 * authenticates the caller in constant time before generating Message 2.
 */
export function deriveHandshakeProof(
  psk: Uint8Array,
  initiatorEphemeralPublicKey: Uint8Array,
  responderStaticPublicKey: Uint8Array,
): Promise<Bytes> {
  return hmacSha256(psk, concat(HANDSHAKE_PROOF_LABEL, initiatorEphemeralPublicKey, responderStaticPublicKey));
}

export function generateHostId(): Bytes {
  return randomBytes(HOST_ID_BYTES);
}

export function generatePairingCredential(): string {
  return `${PAIRING_CREDENTIAL_PREFIX}${b64u(randomBytes(32))}`;
}

export function generateDeviceToken(): string {
  return `${DEVICE_TOKEN_PREFIX}${b64u(randomBytes(32))}`;
}
