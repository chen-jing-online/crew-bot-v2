/** Plain ArrayBuffer-backed byte view compatible with WebCrypto `BufferSource`. */
export type Bytes = Uint8Array<ArrayBuffer>;

const B64U_PATTERN = /^[A-Za-z0-9_-]*$/;
const HEX_PATTERN = /^[0-9a-fA-F]*$/;

const textEncoder = new TextEncoder();

export function utf8(text: string): Bytes {
  return copyBytes(textEncoder.encode(text));
}

export function copyBytes(bytes: Uint8Array): Bytes {
  const out = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  out.set(bytes);
  return out;
}

export function concat(...parts: readonly Uint8Array[]): Bytes {
  let total = 0;
  for (const part of parts) total += part.byteLength;
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

export function randomBytes(length: number): Bytes {
  const out = new Uint8Array(new ArrayBuffer(length));
  crypto.getRandomValues(out);
  return out;
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

export function fromHex(hex: string): Bytes | null {
  if (hex.length % 2 !== 0 || !HEX_PATTERN.test(hex)) return null;
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function b64u(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Strict unpadded URL-safe base64 decoder.
 * Rejects padding, non-canonical trailing bits, and invalid characters.
 */
export function fromB64u(text: string): Bytes | null {
  if (!B64U_PATTERN.test(text) || text.length % 4 === 1) return null;
  try {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return b64u(out) === text ? out : null;
  } catch {
    return null;
  }
}

/** Constant-time equality over equal-length byte arrays. */
export function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < left.byteLength; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}
