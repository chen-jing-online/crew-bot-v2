import { type Bytes, b64u, concat, constantTimeEqual, copyBytes, fromB64u, randomBytes, toHex, utf8 } from "./bytes";
import { deriveHandshakeProof, hmacSha256, sha256 } from "./credentials";

/** Noise Protocol Framework rev 34: IKpsk2 with P-256 ECDH, AES-256-GCM, and SHA-256. */
export const NOISE_PROTOCOL_NAME = "Noise_IKpsk2_P256_AESGCM_SHA256";
export const PUBLIC_KEY_BYTES = 65;
export const PRIVATE_KEY_BYTES = 32;
export const TAG_BYTES = 16;
export const ENCRYPTED_STATIC_BYTES = PUBLIC_KEY_BYTES + TAG_BYTES;
export const MAX_RECORD_BYTES = 65_535;
export const MAX_RECORD_PLAINTEXT = MAX_RECORD_BYTES - TAG_BYTES;
export const MAX_HANDSHAKE_PAYLOAD = 512;
export const MIN_MESSAGE1_BYTES = PUBLIC_KEY_BYTES + ENCRYPTED_STATIC_BYTES + TAG_BYTES;
export const MAX_MESSAGE1_BYTES = PUBLIC_KEY_BYTES + ENCRYPTED_STATIC_BYTES + MAX_HANDSHAKE_PAYLOAD + TAG_BYTES;
export const MIN_MESSAGE2_BYTES = PUBLIC_KEY_BYTES + TAG_BYTES;
export const MAX_MESSAGE2_BYTES = PUBLIC_KEY_BYTES + MAX_HANDSHAKE_PAYLOAD + TAG_BYTES;
export const CONN_BYTES = 16;
export const PROOF_BYTES = 32;
export const MAX_APP_CHARS = 40;
export const NONCE_LIMIT = 2 ** 32;

export const TRANSPORT_RELAY = 0x01;
export const TRANSPORT_DIRECT = 0x02;
export type TransportByte = typeof TRANSPORT_RELAY | typeof TRANSPORT_DIRECT;

const EC_PARAMS = { name: "ECDH", namedCurve: "P-256" } as const;
const EMPTY = new Uint8Array(new ArrayBuffer(0));
const PROLOGUE_PREFIX = utf8("crewbot-e2e/1");

export class NoiseError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`crewbot-e2e: ${reason}`);
    this.name = "NoiseError";
    this.reason = reason;
  }
}

export function prologue(transport: TransportByte): Bytes {
  return concat(PROLOGUE_PREFIX, Uint8Array.of(0x00, transport));
}

export interface KeyPair {
  readonly privateKey: CryptoKey;
  /** 65-byte uncompressed SEC1 P-256 public point (`0x04 || X || Y`). */
  readonly publicKey: Bytes;
}

export interface SerializedKeyPair {
  v: 1;
  /** Base64url 32-byte private scalar `d`. */
  privateKey: string;
  /** Base64url 65-byte uncompressed SEC1 public point. */
  publicKey: string;
}

export async function generateKeyPair(): Promise<KeyPair> {
  const pair = await crypto.subtle.generateKey(EC_PARAMS, false, ["deriveBits"]);
  const rawPublic = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { privateKey: pair.privateKey, publicKey: rawPublic };
}

/** Generates a P-256 keypair together with its serialized form for secure disk persistence on the host. */
export async function generatePersistentKeyPair(): Promise<{ keyPair: KeyPair; serialized: SerializedKeyPair }> {
  const pair = await crypto.subtle.generateKey(EC_PARAMS, true, ["deriveBits"]);
  const rawPublic = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  if (typeof jwk.d !== "string") throw new NoiseError("export_private_failed");
  const privBytes = fromB64u(jwk.d);
  if (!privBytes || privBytes.length !== PRIVATE_KEY_BYTES) throw new NoiseError("export_private_failed");
  const keyPair = await importKeyPair(privBytes, rawPublic);
  return {
    keyPair,
    serialized: {
      v: 1,
      privateKey: b64u(privBytes),
      publicKey: b64u(rawPublic),
    },
  };
}

export async function importKeyPair(privateKey: Uint8Array, publicKey: Uint8Array): Promise<KeyPair> {
  if (privateKey.length !== PRIVATE_KEY_BYTES || publicKey.length !== PUBLIC_KEY_BYTES || publicKey[0] !== 0x04) {
    throw new NoiseError("bad_key_pair");
  }
  const pubCopy = copyBytes(publicKey);
  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    d: b64u(privateKey),
    x: b64u(pubCopy.subarray(1, 33)),
    y: b64u(pubCopy.subarray(33, 65)),
  };
  try {
    const importedPrivate = await crypto.subtle.importKey("jwk", jwk, EC_PARAMS, false, ["deriveBits"]);
    await importPublicKey(pubCopy);
    return { privateKey: importedPrivate, publicKey: pubCopy };
  } catch {
    throw new NoiseError("bad_key_pair");
  }
}

export async function importSerializedKeyPair(serialized: SerializedKeyPair): Promise<KeyPair> {
  if (serialized.v !== 1) throw new NoiseError("bad_key_pair");
  const priv = fromB64u(serialized.privateKey);
  const pub = fromB64u(serialized.publicKey);
  if (!priv || !pub) throw new NoiseError("bad_key_pair");
  return importKeyPair(priv, pub);
}

async function importPublicKey(bytes: Uint8Array): Promise<CryptoKey> {
  if (bytes.length !== PUBLIC_KEY_BYTES || bytes[0] !== 0x04) throw new NoiseError("bad_point");
  try {
    return await crypto.subtle.importKey("raw", copyBytes(bytes), EC_PARAMS, false, []);
  } catch {
    throw new NoiseError("bad_point");
  }
}

export async function isValidPublicKey(bytes: Uint8Array): Promise<boolean> {
  try {
    await importPublicKey(bytes);
    return true;
  } catch {
    return false;
  }
}

async function dh(privateKey: CryptoKey, peerPublicKey: CryptoKey): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: peerPublicKey }, privateKey, 256));
}

async function hkdf(chainingKey: Uint8Array, ikm: Uint8Array, outputs: 2 | 3): Promise<Bytes[]> {
  const tempKey = await hmacSha256(chainingKey, ikm);
  const out: Bytes[] = [];
  for (let index = 1; index <= outputs; index += 1) {
    const previous = out[index - 2] ?? EMPTY;
    out.push(await hmacSha256(tempKey, concat(previous, Uint8Array.of(index))));
  }
  return out;
}

function nonceBytes(n: number): Bytes {
  const nonce = new Uint8Array(new ArrayBuffer(12));
  new DataView(nonce.buffer).setBigUint64(4, BigInt(n));
  return nonce;
}

class CipherState {
  readonly keyBytes: Bytes | null;
  #cryptoKey: Promise<CryptoKey> | null = null;
  #n = 0;

  constructor(key: Bytes | null = null) {
    this.keyBytes = key;
  }

  get nonce(): number {
    return this.#n;
  }

  #params(ad: Bytes): AesGcmParams {
    if (this.#n >= NONCE_LIMIT) throw new NoiseError("nonce_exhausted");
    return { name: "AES-GCM", iv: nonceBytes(this.#n++), additionalData: ad, tagLength: TAG_BYTES * 8 };
  }

  #aesKey(rawKey: Bytes): Promise<CryptoKey> {
    if (!this.#cryptoKey) {
      this.#cryptoKey = crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["encrypt", "decrypt"]);
    }
    return this.#cryptoKey;
  }

  async encryptWithAd(ad: Bytes, plaintext: Bytes): Promise<Bytes> {
    if (!this.keyBytes) return copyBytes(plaintext);
    const params = this.#params(ad);
    return new Uint8Array(await crypto.subtle.encrypt(params, await this.#aesKey(this.keyBytes), plaintext));
  }

  async decryptWithAd(ad: Bytes, ciphertext: Bytes): Promise<Bytes> {
    if (!this.keyBytes) return copyBytes(ciphertext);
    if (ciphertext.length < TAG_BYTES) throw new NoiseError("short_ciphertext");
    const params = this.#params(ad);
    try {
      return new Uint8Array(await crypto.subtle.decrypt(params, await this.#aesKey(this.keyBytes), ciphertext));
    } catch {
      throw new NoiseError("aead");
    }
  }
}

export interface TraceStep {
  step: string;
  h: string;
  ck: string;
  k: string | null;
}

class SymmetricState {
  h: Bytes;
  ck: Bytes;
  cipher = new CipherState();
  readonly #trace: TraceStep[] | null;

  constructor(trace: TraceStep[] | null) {
    const nameBytes = utf8(NOISE_PROTOCOL_NAME);
    const initial = new Uint8Array(new ArrayBuffer(32));
    initial.set(nameBytes);
    this.h = initial;
    this.ck = copyBytes(initial);
    this.#trace = trace;
  }

  mark(step: string): void {
    this.#trace?.push({
      step,
      h: toHex(this.h),
      ck: toHex(this.ck),
      k: this.cipher.keyBytes ? toHex(this.cipher.keyBytes) : null,
    });
  }

  async mixHash(data: Uint8Array): Promise<void> {
    this.h = await sha256(concat(this.h, data));
  }

  async mixKey(ikm: Uint8Array): Promise<void> {
    const [ck, key] = await hkdf(this.ck, ikm, 2);
    if (!ck || !key) throw new NoiseError("hkdf_failed");
    this.ck = ck;
    this.cipher = new CipherState(key);
  }

  async mixKeyAndHash(ikm: Uint8Array): Promise<void> {
    const [ck, tempH, key] = await hkdf(this.ck, ikm, 3);
    if (!ck || !tempH || !key) throw new NoiseError("hkdf_failed");
    this.ck = ck;
    await this.mixHash(tempH);
    this.cipher = new CipherState(key);
  }

  async encryptAndHash(plaintext: Bytes): Promise<Bytes> {
    const out = await this.cipher.encryptWithAd(this.h, plaintext);
    await this.mixHash(out);
    return out;
  }

  async decryptAndHash(ciphertext: Bytes): Promise<Bytes> {
    const out = await this.cipher.decryptWithAd(this.h, ciphertext);
    await this.mixHash(ciphertext);
    return out;
  }

  async split(): Promise<[Bytes, Bytes]> {
    const [kPc, kCp] = await hkdf(this.ck, EMPTY, 2);
    if (!kPc || !kCp) throw new NoiseError("hkdf_failed");
    return [kPc, kCp];
  }
}

/** One direction's AEAD transport record stream. Any failure latches permanently. */
export class RecordCipher {
  readonly #state: CipherState;
  #failed = false;
  #opening: Promise<void> = Promise.resolve();

  constructor(state: CipherState) {
    this.#state = state;
  }

  get nonce(): number {
    return this.#state.nonce;
  }

  async seal(plaintext: Uint8Array): Promise<Bytes> {
    if (plaintext.length > MAX_RECORD_PLAINTEXT) throw new NoiseError("record_too_large");
    return this.#state.encryptWithAd(EMPTY, copyBytes(plaintext));
  }

  open(record: Uint8Array): Promise<Bytes> {
    const copied = copyRecordForOpen(record);
    const opened = this.#opening.then(() => this.#openNext(copied));
    this.#opening = opened.then(
      () => undefined,
      () => undefined,
    );
    return opened;
  }

  async #openNext(record: Bytes | NoiseError): Promise<Bytes> {
    if (this.#failed) throw new NoiseError("failed");
    try {
      if (record instanceof NoiseError) throw record;
      return await this.#state.decryptWithAd(EMPTY, record);
    } catch (error) {
      this.#failed = true;
      throw error;
    }
  }
}

function copyRecordForOpen(record: Uint8Array): Bytes | NoiseError {
  if (record.length > MAX_RECORD_BYTES) return new NoiseError("record_too_large");
  try {
    return copyBytes(record);
  } catch {
    return new NoiseError("bad_record");
  }
}

export interface SessionKeys {
  readonly send: RecordCipher;
  readonly receive: RecordCipher;
  readonly handshakeHash: Bytes;
  readonly kPc: Bytes;
  readonly kCp: Bytes;
}

export interface Payload1 {
  v: 1;
  conn: string;
  proof: string;
  app?: string;
}

export function newConn(): Bytes {
  return randomBytes(CONN_BYTES);
}

interface JsonObject {
  readonly [key: string]: unknown;
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonObject(bytes: Uint8Array): JsonObject | null {
  let value: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    value = JSON.parse(text);
  } catch {
    return null;
  }
  return isJsonObject(value) ? value : null;
}

function parsePayload1(bytes: Uint8Array): Payload1 | null {
  if (bytes.length > MAX_HANDSHAKE_PAYLOAD) return null;
  const obj = parseJsonObject(bytes);
  if (!obj) return null;
  if (obj.v !== 1) return null;
  if (typeof obj.conn !== "string" || fromB64u(obj.conn)?.length !== CONN_BYTES) return null;
  if (typeof obj.proof !== "string" || fromB64u(obj.proof)?.length !== PROOF_BYTES) return null;
  if (obj.app !== undefined && (typeof obj.app !== "string" || obj.app.length > MAX_APP_CHARS)) return null;
  return {
    v: 1,
    conn: obj.conn,
    proof: obj.proof,
    ...(typeof obj.app === "string" ? { app: obj.app } : {}),
  };
}

function checkPayload2(bytes: Uint8Array, expectedConn: string): "ok" | "version" | "conn" {
  if (bytes.length > MAX_HANDSHAKE_PAYLOAD) return "version";
  const obj = parseJsonObject(bytes);
  if (obj?.v !== 1) return "version";
  return obj.conn === expectedConn ? "ok" : "conn";
}

export interface PhoneHandshakeOptions {
  /** Pinned 65-byte uncompressed P-256 public key of the desktop host (`T.pub`). */
  remoteStatic: Uint8Array;
  /** 32-byte PSK derived from device token or active pairing credential. */
  psk: Uint8Array;
  transport: TransportByte;
  app?: string;
  /** Optional fixed initiator static keypair (random per connection when omitted). */
  localStatic?: KeyPair;
  /** Optional fixed ephemeral keypair for deterministic vector tests. */
  ephemeral?: KeyPair;
  /** Optional fixed 16-byte connection nonce for deterministic vector tests. */
  conn?: Uint8Array;
  trace?: TraceStep[];
}

export interface PhoneHello {
  readonly message1: Bytes;
  finish(message2: Uint8Array): Promise<SessionKeys>;
}

/**
 * Initiator side of `Noise_IKpsk2_P256_AESGCM_SHA256`:
 *   <- s
 *   ...
 *   -> e, es, s, ss
 *   <- e, ee, se, psk
 */
export async function phoneHello(options: PhoneHandshakeOptions): Promise<PhoneHello> {
  if (options.remoteStatic.length !== PUBLIC_KEY_BYTES) throw new NoiseError("bad_point");
  if (options.psk.length !== 32) throw new NoiseError("bad_psk");
  const app = options.app ?? "crewbot-mobile/1";
  if (app.length > MAX_APP_CHARS) throw new NoiseError("app_too_long");

  const pinnedBytes = copyBytes(options.remoteStatic);
  const pskBytes = copyBytes(options.psk);
  const connBytes = options.conn ? copyBytes(options.conn) : newConn();
  if (connBytes.length !== CONN_BYTES) throw new NoiseError("bad_conn");
  const connB64u = b64u(connBytes);

  const remoteStaticKey = await importPublicKey(pinnedBytes);
  const state = new SymmetricState(options.trace ?? null);
  state.mark("init");
  await state.mixHash(prologue(options.transport));
  state.mark("prologue");
  await state.mixHash(pinnedBytes);
  state.mark("s");

  // Message 1: -> e, es, s, ss
  const e = options.ephemeral ?? (await generateKeyPair());
  await state.mixHash(e.publicKey);
  await state.mixKey(e.publicKey);
  state.mark("msg1.e");

  await state.mixKey(await dh(e.privateKey, remoteStaticKey));
  state.mark("msg1.es");

  const s = options.localStatic ?? (await generateKeyPair());
  const encryptedStatic = await state.encryptAndHash(s.publicKey);
  state.mark("msg1.s");

  await state.mixKey(await dh(s.privateKey, remoteStaticKey));
  state.mark("msg1.ss");

  const proof = await deriveHandshakeProof(pskBytes, e.publicKey, pinnedBytes);
  const payload1Bytes = utf8(JSON.stringify({ v: 1, conn: connB64u, app, proof: b64u(proof) }));
  if (payload1Bytes.length > MAX_HANDSHAKE_PAYLOAD) throw new NoiseError("payload_too_large");

  const encryptedPayload1 = await state.encryptAndHash(payload1Bytes);
  state.mark("msg1.payload");

  const message1 = concat(e.publicKey, encryptedStatic, encryptedPayload1);
  let finished = false;

  return {
    message1,
    async finish(reply: Uint8Array): Promise<SessionKeys> {
      if (finished) throw new NoiseError("finished");
      finished = true;
      if (reply.length < MIN_MESSAGE2_BYTES || reply.length > MAX_MESSAGE2_BYTES) {
        throw new NoiseError("message2_size");
      }
      const message2 = copyBytes(reply);
      const reBytes = copyBytes(message2.subarray(0, PUBLIC_KEY_BYTES));
      const reKey = await importPublicKey(reBytes);

      // Message 2: <- e, ee, se, psk
      await state.mixHash(reBytes);
      await state.mixKey(reBytes);
      state.mark("msg2.e");

      await state.mixKey(await dh(e.privateKey, reKey));
      state.mark("msg2.ee");

      await state.mixKey(await dh(s.privateKey, reKey));
      state.mark("msg2.se");

      await state.mixKeyAndHash(pskBytes);
      state.mark("msg2.psk");

      const payload2Bytes = await state.decryptAndHash(copyBytes(message2.subarray(PUBLIC_KEY_BYTES)));
      state.mark("msg2.payload");

      const check = checkPayload2(payload2Bytes, connB64u);
      if (check !== "ok") throw new NoiseError(`payload2_${check}`);

      const [kPc, kCp] = await state.split();
      return {
        send: new RecordCipher(new CipherState(kPc)),
        receive: new RecordCipher(new CipherState(kCp)),
        handshakeHash: copyBytes(state.h),
        kPc: copyBytes(kPc),
        kCp: copyBytes(kCp),
      };
    },
  };
}

export interface PskCandidate<Id> {
  readonly id: Id;
  readonly psk: Uint8Array;
}

export interface HostAcceptOptions<Id> {
  readonly staticKey: KeyPair;
  readonly transport: TransportByte;
  readonly candidates: readonly PskCandidate<Id>[];
  readonly ephemeral?: KeyPair;
  readonly trace?: TraceStep[];
}

export interface HostAccepted<Id> {
  readonly id: Id;
  readonly payload1: Payload1;
  readonly clientStatic: Bytes;
  readonly message2: Bytes;
  readonly keys: SessionKeys;
}

/**
 * Responder side of `Noise_IKpsk2_P256_AESGCM_SHA256`.
 * Returns `null` on any handshake, key, payload, or PSK mismatch (host must close with `4001`).
 */
export async function hostAccept<Id>(
  options: HostAcceptOptions<Id>,
  rawMessage1: Uint8Array,
): Promise<HostAccepted<Id> | null> {
  if (rawMessage1.length < MIN_MESSAGE1_BYTES || rawMessage1.length > MAX_MESSAGE1_BYTES) return null;
  const message1 = copyBytes(rawMessage1);

  const state = new SymmetricState(options.trace ?? null);
  state.mark("init");
  await state.mixHash(prologue(options.transport));
  state.mark("prologue");
  await state.mixHash(options.staticKey.publicKey);
  state.mark("s");

  const reBytes = copyBytes(message1.subarray(0, PUBLIC_KEY_BYTES));
  let reKey: CryptoKey;
  try {
    reKey = await importPublicKey(reBytes);
  } catch {
    return null;
  }

  // Message 1: -> e, es, s, ss
  await state.mixHash(reBytes);
  await state.mixKey(reBytes);
  state.mark("msg1.e");

  try {
    await state.mixKey(await dh(options.staticKey.privateKey, reKey));
  } catch {
    return null;
  }
  state.mark("msg1.es");

  let clientStaticBytes: Bytes;
  let clientStaticKey: CryptoKey;
  try {
    clientStaticBytes = await state.decryptAndHash(
      copyBytes(message1.subarray(PUBLIC_KEY_BYTES, PUBLIC_KEY_BYTES + ENCRYPTED_STATIC_BYTES)),
    );
    clientStaticKey = await importPublicKey(clientStaticBytes);
  } catch {
    return null;
  }
  state.mark("msg1.s");

  try {
    await state.mixKey(await dh(options.staticKey.privateKey, clientStaticKey));
  } catch {
    return null;
  }
  state.mark("msg1.ss");

  let payload1Bytes: Bytes;
  try {
    payload1Bytes = await state.decryptAndHash(copyBytes(message1.subarray(PUBLIC_KEY_BYTES + ENCRYPTED_STATIC_BYTES)));
  } catch {
    return null;
  }
  state.mark("msg1.payload");

  const payload1 = parsePayload1(payload1Bytes);
  if (!payload1) return null;
  const suppliedProof = fromB64u(payload1.proof);
  if (!suppliedProof || suppliedProof.length !== PROOF_BYTES) return null;

  // Check every candidate in constant time so timing does not leak which device matched.
  let matched: PskCandidate<Id> | null = null;
  for (const candidate of options.candidates) {
    if (candidate.psk.length !== 32) continue;
    const expectedProof = await deriveHandshakeProof(candidate.psk, reBytes, options.staticKey.publicKey);
    if (constantTimeEqual(expectedProof, suppliedProof) && matched === null) {
      matched = candidate;
    }
  }
  if (!matched) return null;

  // Message 2: <- e, ee, se, psk
  const e = options.ephemeral ?? (await generateKeyPair());
  await state.mixHash(e.publicKey);
  await state.mixKey(e.publicKey);
  state.mark("msg2.e");

  await state.mixKey(await dh(e.privateKey, reKey));
  state.mark("msg2.ee");

  await state.mixKey(await dh(e.privateKey, clientStaticKey));
  state.mark("msg2.se");

  await state.mixKeyAndHash(copyBytes(matched.psk));
  state.mark("msg2.psk");

  const payload2Bytes = utf8(JSON.stringify({ v: 1, conn: payload1.conn }));
  const encryptedPayload2 = await state.encryptAndHash(payload2Bytes);
  state.mark("msg2.payload");

  const message2 = concat(e.publicKey, encryptedPayload2);
  const [kPc, kCp] = await state.split();

  return {
    id: matched.id,
    payload1,
    clientStatic: clientStaticBytes,
    message2,
    keys: {
      send: new RecordCipher(new CipherState(kCp)),
      receive: new RecordCipher(new CipherState(kPc)),
      handshakeHash: copyBytes(state.h),
      kPc: copyBytes(kPc),
      kCp: copyBytes(kCp),
    },
  };
}
