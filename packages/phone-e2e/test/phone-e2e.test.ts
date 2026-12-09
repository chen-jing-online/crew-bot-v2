import { createCipheriv, createECDH, createHash, createHmac, hkdfSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  type Bytes,
  b64u,
  buildPairingFragment,
  CREWBOT_MOBILE_AGENT,
  credentialHash,
  decodeYamuxFrame,
  deriveAdmission,
  deriveAdmissionHash,
  deriveHandshakeProof,
  derivePsk,
  encodeYamuxFrame,
  formatPairingCode,
  fromHex,
  generateHostId,
  generateKeyPair,
  generatePairingCode,
  generatePairingCredential,
  generatePersistentKeyPair,
  HostSession,
  hostAccept,
  importKeyPair,
  importSerializedKeyPair,
  isValidPublicKey,
  keyFingerprint,
  keyId,
  NOISE_PROTOCOL_NAME,
  NoiseError,
  normalizePairingCode,
  normalizeRelayBaseUrl,
  normalizeRelayPhoneUrl,
  PAIRING_CODE_ALPHABET,
  PAIRING_CODE_LENGTH,
  PhoneSession,
  parsePairingFragment,
  phoneHello,
  prologue,
  serveHttpStream,
  streamFetch,
  TRANSPORT_DIRECT,
  TRANSPORT_RELAY,
  type TraceStep,
  toHex,
  utf8,
  type WebSocketLike,
  YAMUX_FLAG,
  YAMUX_GO_AWAY,
  YAMUX_MAX_STREAMS,
  YAMUX_TYPE,
  YamuxError,
  YamuxMux,
} from "../src/index";

interface MemoryWebSocket extends WebSocketLike {
  readyState: number;
  peer?: MemoryWebSocket;
  emitClose(code: number, reason?: string): void;
}

/** Creates two connected in-memory WebSocketLike endpoints for protocol testing. */
function createMemoryWebSocketPair(): [WebSocketLike, WebSocketLike] {
  const createHalf = (): MemoryWebSocket => {
    const half: MemoryWebSocket = {
      binaryType: "arraybuffer",
      readyState: 1,
      bufferedAmount: 0,
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      send(data) {
        if (half.readyState !== 1) return;
        const payload =
          typeof data === "string"
            ? data
            : data instanceof ArrayBuffer
              ? data.slice(0)
              : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
        queueMicrotask(() => {
          const peer = half.peer;
          if (peer?.readyState !== 1) return;
          peer.onmessage?.(new MessageEvent("message", { data: payload }));
        });
      },
      close(code = 1000, reason = "") {
        if (half.readyState === 3) return;
        half.emitClose(code, reason);
        queueMicrotask(() => {
          half.peer?.emitClose(code, reason);
        });
      },
      emitClose(code: number, reason = "") {
        if (half.readyState === 3) return;
        half.readyState = 3;
        half.onclose?.(new CloseEvent("close", { code, reason }));
      },
    };
    return half;
  };
  const a = createHalf();
  const b = createHalf();
  a.peer = b;
  b.peer = a;
  return [a, b];
}

describe("pairing code and fragment", () => {
  it("uses 6-character codes from PAIRING_CODE_ALPHABET and formats as XXX-XXX", () => {
    expect(PAIRING_CODE_LENGTH).toBe(6);
    for (let i = 0; i < 32; i += 1) {
      const code = generatePairingCode();
      expect(code).toHaveLength(6);
      for (const ch of code) {
        expect(PAIRING_CODE_ALPHABET).toContain(ch);
      }
      expect(normalizePairingCode(code.toLowerCase())).toBe(code);
      expect(formatPairingCode(code)).toBe(`${code.slice(0, 3)}-${code.slice(3)}`);
      expect(normalizePairingCode(`  ${code.slice(0, 3)} - ${code.slice(3)} `)).toBe(code);
    }
    expect(normalizePairingCode("7KQ2M9X")).toBeNull();
    expect(normalizePairingCode("7KQ0M9")).toBeNull();
    expect(normalizePairingCode("7KQ1M9")).toBeNull();
    expect(normalizePairingCode("7KQIM9")).toBeNull();
    expect(normalizePairingCode("7KQOM9")).toBeNull();
  });

  it("encodes and parses pairing payload strictly in the URL hash fragment", async () => {
    const { keyPair } = await generatePersistentKeyPair();
    const payload = {
      v: 1 as const,
      credential: generatePairingCredential(),
      hostId: b64u(generateHostId()),
      remoteStatic: b64u(keyPair.publicKey),
      relayUrl: "wss://relay.zzyxiangnian.xyz/v1/phone",
      lanUrl: "http://192.168.1.50:8810",
      hostName: "Studio Mac",
    };
    const fragment = buildPairingFragment(payload);
    expect(fragment.startsWith("#pair=")).toBe(true);
    expect(parsePairingFragment(`https://app.zzyxiangnian.xyz/mobile/${fragment}`)).toEqual(payload);
    expect(parsePairingFragment(fragment)).toEqual(payload);
    // Rejects query string placement (credentials must never leave the fragment)
    expect(parsePairingFragment(`https://app.zzyxiangnian.xyz/mobile/?pair=${fragment.slice(6)}`)).toBeNull();
    expect(parsePairingFragment("#pair=not+valid+base64")).toBeNull();
  });

  it("normalizes relay URLs cleanly", () => {
    expect(normalizeRelayPhoneUrl("https://relay.zzyxiangnian.xyz")).toBe("wss://relay.zzyxiangnian.xyz/v1/phone");
    expect(normalizeRelayPhoneUrl("wss://relay.zzyxiangnian.xyz/")).toBe("wss://relay.zzyxiangnian.xyz/v1/phone");
    expect(normalizeRelayPhoneUrl("wss://relay.zzyxiangnian.xyz/v1/phone")).toBe(
      "wss://relay.zzyxiangnian.xyz/v1/phone",
    );
    expect(normalizeRelayBaseUrl("https://relay.zzyxiangnian.xyz/v1/phone")).toBe("wss://relay.zzyxiangnian.xyz");
    expect(normalizeRelayBaseUrl("http://127.0.0.1:9000/v1/host")).toBe("ws://127.0.0.1:9000");
  });
});

describe("Noise_IKpsk2_P256_AESGCM_SHA256 & Node crypto interop", () => {
  it("matches independent node:crypto ECDH, HKDF-SHA256, and AES-256-GCM bit-for-bit", async () => {
    const ecdhA = createECDH("prime256v1");
    const privA = fromHex("1111111111111111111111111111111111111111111111111111111111111111");
    const privB = fromHex("2222222222222222222222222222222222222222222222222222222222222222");
    const privE1 = fromHex("3333333333333333333333333333333333333333333333333333333333333333");
    const privE2 = fromHex("4444444444444444444444444444444444444444444444444444444444444444");
    const conn = fromHex("000102030405060708090a0b0c0d0e0f");
    expect(privA && privB && privE1 && privE2 && conn).toBeTruthy();
    if (!privA || !privB || !privE1 || !privE2 || !conn) return;

    ecdhA.setPrivateKey(privA);
    const pubA = new Uint8Array(ecdhA.getPublicKey(null, "uncompressed"));
    const ecdhB = createECDH("prime256v1");
    ecdhB.setPrivateKey(privB);
    const pubB = new Uint8Array(ecdhB.getPublicKey(null, "uncompressed"));
    const ecdhE1 = createECDH("prime256v1");
    ecdhE1.setPrivateKey(privE1);
    const pubE1 = new Uint8Array(ecdhE1.getPublicKey(null, "uncompressed"));
    const ecdhE2 = createECDH("prime256v1");
    ecdhE2.setPrivateKey(privE2);
    const pubE2 = new Uint8Array(ecdhE2.getPublicKey(null, "uncompressed"));

    const hostStatic = await importKeyPair(privB, pubB);
    const clientStatic = await importKeyPair(privA, pubA);
    const clientEphemeral = await importKeyPair(privE1, pubE1);
    const hostEphemeral = await importKeyPair(privE2, pubE2);

    const token = "crewbot_dev_deterministic_test_token";
    const hostIdBytes = fromHex("abcdef0123456789abcdef0123456789");
    if (!hostIdBytes) return;
    const credHash = await credentialHash(token);
    const tid = await keyId(hostStatic.publicKey);
    const psk = await derivePsk(credHash, tid);
    const adm = await deriveAdmission(credHash, hostIdBytes);
    const admHash = await deriveAdmissionHash(adm);

    // Cross-check derivations with node:crypto
    const nodeCredHash = createHash("sha256").update(token, "utf8").digest();
    expect(toHex(credHash)).toBe(nodeCredHash.toString("hex"));
    const nodeKeyId = createHash("sha256").update(pubB).digest().subarray(0, 16);
    expect(toHex(tid)).toBe(nodeKeyId.toString("hex"));
    const nodePsk = createHmac("sha256", nodeCredHash)
      .update(Buffer.concat([Buffer.from("crewbot-e2e psk v1", "utf8"), nodeKeyId]))
      .digest();
    expect(toHex(psk)).toBe(nodePsk.toString("hex"));
    const nodeAdm = createHmac("sha256", nodeCredHash)
      .update(Buffer.concat([Buffer.from("crewbot-relay admission v1", "utf8"), Buffer.from(hostIdBytes)]))
      .digest();
    expect(toHex(adm)).toBe(nodeAdm.toString("hex"));
    expect(admHash).toBe(b64u(createHash("sha256").update(nodeAdm).digest()));

    // Run deterministic IKpsk2 handshake and verify trace equality on both sides
    const initTrace: TraceStep[] = [];
    const respTrace: TraceStep[] = [];

    const hello = await phoneHello({
      remoteStatic: hostStatic.publicKey,
      psk,
      transport: TRANSPORT_RELAY,
      app: CREWBOT_MOBILE_AGENT,
      localStatic: clientStatic,
      ephemeral: clientEphemeral,
      conn,
      trace: initTrace,
    });

    const accepted = await hostAccept(
      {
        staticKey: hostStatic,
        transport: TRANSPORT_RELAY,
        candidates: [
          { id: "other", psk: new Uint8Array(32).fill(9) },
          { id: "dev-1", psk },
        ],
        ephemeral: hostEphemeral,
        trace: respTrace,
      },
      hello.message1,
    );

    expect(accepted).not.toBeNull();
    if (!accepted) return;
    expect(accepted.id).toBe("dev-1");
    expect(accepted.payload1.conn).toBe(b64u(conn));
    expect(accepted.payload1.app).toBe(CREWBOT_MOBILE_AGENT);
    expect(toHex(accepted.clientStatic)).toBe(toHex(clientStatic.publicKey));

    const phoneKeys = await hello.finish(accepted.message2);
    expect(initTrace).toEqual(respTrace);
    expect(toHex(phoneKeys.handshakeHash)).toBe(toHex(accepted.keys.handshakeHash));
    expect(toHex(phoneKeys.kPc)).toBe(toHex(accepted.keys.kPc));
    expect(toHex(phoneKeys.kCp)).toBe(toHex(accepted.keys.kCp));

    // Independently recompute Noise_IKpsk2_P256_AESGCM_SHA256 split keys via node:crypto!
    const namePad = Buffer.alloc(32);
    Buffer.from(NOISE_PROTOCOL_NAME, "utf8").copy(namePad);
    let h = Buffer.from(namePad);
    let ck = Buffer.from(namePad);
    const mixHash = (d: Uint8Array) => {
      h = createHash("sha256")
        .update(Buffer.concat([h, Buffer.from(d)]))
        .digest();
    };
    const mixKey = (ikm: Uint8Array): Buffer => {
      const out = Buffer.from(hkdfSync("sha256", Buffer.from(ikm), ck, Buffer.alloc(0), 64));
      ck = out.subarray(0, 32);
      return out.subarray(32, 64);
    };
    const mixKeyAndHash = (ikm: Uint8Array): Buffer => {
      const out = Buffer.from(hkdfSync("sha256", Buffer.from(ikm), ck, Buffer.alloc(0), 96));
      ck = out.subarray(0, 32);
      mixHash(out.subarray(32, 64));
      return out.subarray(64, 96);
    };
    const aead = (k: Buffer, n: number, ad: Buffer, pt: Uint8Array): Buffer => {
      const iv = Buffer.alloc(12);
      iv.writeBigUInt64BE(BigInt(n), 4);
      const cipher = createCipheriv("aes-256-gcm", k, iv, { authTagLength: 16 });
      cipher.setAAD(ad);
      return Buffer.concat([cipher.update(Buffer.from(pt)), cipher.final(), cipher.getAuthTag()]);
    };

    mixHash(prologue(TRANSPORT_RELAY));
    mixHash(pubB);
    mixHash(pubE1);
    mixKey(pubE1);
    let k = mixKey(ecdhE1.computeSecret(pubB));
    const encS = aead(k, 0, h, pubA);
    mixHash(encS);
    k = mixKey(ecdhA.computeSecret(pubB));
    const proof = await deriveHandshakeProof(psk, pubE1, pubB);
    const p1 = utf8(JSON.stringify({ v: 1, conn: b64u(conn), app: CREWBOT_MOBILE_AGENT, proof: b64u(proof) }));
    const encP1 = aead(k, 0, h, p1);
    mixHash(encP1);
    expect(toHex(hello.message1)).toBe(Buffer.concat([Buffer.from(pubE1), encS, encP1]).toString("hex"));

    mixHash(pubE2);
    mixKey(pubE2);
    mixKey(ecdhE2.computeSecret(pubE1));
    mixKey(ecdhE2.computeSecret(pubA));
    k = mixKeyAndHash(psk);
    const p2 = utf8(JSON.stringify({ v: 1, conn: b64u(conn) }));
    const encP2 = aead(k, 0, h, p2);
    mixHash(encP2);
    expect(toHex(accepted.message2)).toBe(Buffer.concat([Buffer.from(pubE2), encP2]).toString("hex"));

    const splitOut = Buffer.from(hkdfSync("sha256", Buffer.alloc(0), ck, Buffer.alloc(0), 64));
    expect(toHex(phoneKeys.kPc)).toBe(splitOut.subarray(0, 32).toString("hex"));
    expect(toHex(phoneKeys.kCp)).toBe(splitOut.subarray(32, 64).toString("hex"));
    expect(toHex(phoneKeys.handshakeHash)).toBe(h.toString("hex"));

    // Transport record round-trip + tamper latch
    const sealed = await phoneKeys.send.seal(utf8("hello encrypted world"));
    const opened = await accepted.keys.receive.open(sealed);
    expect(new TextDecoder().decode(opened)).toBe("hello encrypted world");

    const tampered = new Uint8Array(sealed);
    tampered[0] = (tampered[0] ?? 0) ^ 0xff;
    await expect(accepted.keys.receive.open(tampered)).rejects.toBeInstanceOf(NoiseError);
    // Permanent latch: subsequent valid record also rejected
    const sealed2 = await phoneKeys.send.seal(utf8("after tamper"));
    await expect(accepted.keys.receive.open(sealed2)).rejects.toBeInstanceOf(NoiseError);
  });

  it("rejects pin mismatch, wrong PSK, wrong transport byte, and off-curve points", async () => {
    const { keyPair: hostKey, serialized } = await generatePersistentKeyPair();
    const reimported = await importSerializedKeyPair(serialized);
    expect(toHex(reimported.publicKey)).toBe(toHex(hostKey.publicKey));
    expect(await keyFingerprint(hostKey.publicKey)).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(await isValidPublicKey(hostKey.publicKey)).toBe(true);
    expect(await isValidPublicKey(new Uint8Array(65).fill(0x04))).toBe(false);

    const otherHostKey = await generateKeyPair();
    const psk = new Uint8Array(32).fill(7);

    const hello = await phoneHello({ remoteStatic: hostKey.publicKey, psk, transport: TRANSPORT_RELAY });
    // Wrong host static key
    expect(
      await hostAccept(
        { staticKey: otherHostKey, transport: TRANSPORT_RELAY, candidates: [{ id: "a", psk }] },
        hello.message1,
      ),
    ).toBeNull();
    // Wrong transport byte
    expect(
      await hostAccept(
        { staticKey: hostKey, transport: TRANSPORT_DIRECT, candidates: [{ id: "a", psk }] },
        hello.message1,
      ),
    ).toBeNull();
    // Wrong PSK
    expect(
      await hostAccept(
        { staticKey: hostKey, transport: TRANSPORT_RELAY, candidates: [{ id: "a", psk: new Uint8Array(32).fill(8) }] },
        hello.message1,
      ),
    ).toBeNull();

    // Tampered Message 2 triggers NoiseError hard stop on phone
    const accepted = await hostAccept(
      { staticKey: hostKey, transport: TRANSPORT_RELAY, candidates: [{ id: "a", psk }] },
      hello.message1,
    );
    expect(accepted).not.toBeNull();
    if (!accepted) return;
    const badMsg2 = new Uint8Array(accepted.message2);
    const lastIdx = badMsg2.length - 1;
    badMsg2[lastIdx] = (badMsg2[lastIdx] ?? 0) ^ 1;
    await expect(hello.finish(badMsg2)).rejects.toBeInstanceOf(NoiseError);
  });
});

describe("Yamux multiplexer", () => {
  it("round-trips frames, enforces stream limits, and validates GoAway(3) direction", () => {
    const encoded = encodeYamuxFrame({
      type: YAMUX_TYPE.data,
      flags: YAMUX_FLAG.fin,
      streamId: 3,
      length: 4,
      data: utf8("test"),
    });
    const decoded = decodeYamuxFrame(encoded);
    expect(decoded.type).toBe(YAMUX_TYPE.data);
    expect(decoded.streamId).toBe(3);
    expect(new TextDecoder().decode(decoded.data)).toBe("test");

    // Malformed frame checks
    const badVersion = new Uint8Array(12);
    badVersion[0] = 1;
    expect(() => decodeYamuxFrame(badVersion)).toThrow(YamuxError);

    const phoneFrames: ReturnType<typeof decodeYamuxFrame>[] = [];
    const computerFrames: ReturnType<typeof decodeYamuxFrame>[] = [];
    const phone = new YamuxMux("phone", {
      send: (frame) => phoneFrames.push(frame),
      data: () => undefined,
      ended: () => undefined,
      reset: () => undefined,
      writable: () => undefined,
    });
    const computer = new YamuxMux("computer", {
      send: (frame) => computerFrames.push(frame),
      data: () => undefined,
      ended: () => undefined,
      reset: () => undefined,
      writable: () => undefined,
    });

    expect(() => phone.goAway(YAMUX_GO_AWAY.removed)).toThrow(YamuxError);
    expect(() =>
      computer.receive({ type: YAMUX_TYPE.goAway, flags: 0, streamId: 0, length: YAMUX_GO_AWAY.removed }),
    ).toThrow(YamuxError);

    // Opening more than YAMUX_MAX_STREAMS fails on phone
    for (let i = 0; i < YAMUX_MAX_STREAMS; i += 1) {
      phone.open();
    }
    expect(() => phone.open()).toThrow(YamuxError);
    expect(phoneFrames).toHaveLength(YAMUX_MAX_STREAMS);
  });
});

describe("HTTP-over-Yamux streaming SSE and GoAway(3) revocation", () => {
  it("streams JSON, large bodies, live SSE chunks with abort, and handles GoAway(3) revocation", async () => {
    const hostStatic = await generateKeyPair();
    const psk = new Uint8Array(32).fill(0x42);
    const [phoneWs, hostWs] = createMemoryWebSocketPair();

    let markSseAborted: () => void = () => undefined;
    const sseAborted = new Promise<void>((resolve) => {
      markSseAborted = resolve;
    });
    let pushSseChunk: ((text: string) => void) | null = null;

    const hostSession = new HostSession<string>({
      socket: hostWs,
      staticKey: hostStatic,
      transport: TRANSPORT_RELAY,
      candidates: () => [{ id: "device-abc", psk }],
      onStream: (stream, peerId) => {
        void serveHttpStream(stream, async (req) => {
          if (req.path === "/api/echo" && req.method === "POST") {
            const payload = req.body ? new TextDecoder().decode(req.body) : "";
            return new Response(JSON.stringify({ peerId, echo: payload }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (req.path === "/api/large") {
            const big = new Uint8Array(400 * 1024);
            for (let i = 0; i < big.length; i += 1) big[i] = i & 0xff;
            return new Response(big, {
              status: 200,
              headers: {
                "content-type": "application/octet-stream",
                "content-length": String(big.length),
              },
            });
          }
          if (req.path === "/api/events") {
            const body = new ReadableStream<Uint8Array>({
              start(controller) {
                const enc = new TextEncoder();
                req.signal.addEventListener("abort", () => {
                  markSseAborted();
                  try {
                    controller.close();
                  } catch {
                    // Already closed.
                  }
                });
                controller.enqueue(enc.encode('data: {"n":1}\n\n'));
                pushSseChunk = (text) => controller.enqueue(enc.encode(text));
              },
            });
            return new Response(body, {
              status: 200,
              headers: { "content-type": "text/event-stream; charset=utf-8" },
            });
          }
          return new Response("Not Found", { status: 404 });
        });
      },
    });

    // Run handshake over memory WebSocket pair
    const hello = await phoneHello({ remoteStatic: hostStatic.publicKey, psk, transport: TRANSPORT_RELAY });
    const msg2Promise = new Promise<Bytes>((resolve, reject) => {
      phoneWs.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          resolve(new Uint8Array(event.data));
        } else {
          reject(new Error("Expected binary Message 2"));
        }
      };
    });
    phoneWs.send(hello.message1);
    const phoneKeys = await hello.finish(await msg2Promise);
    await hostSession.ready;

    let observedGoAway: number | null = null;
    const phoneSession = new PhoneSession(phoneWs, phoneKeys, {
      onGoAway: (code) => {
        observedGoAway = code;
      },
    });

    // 1. POST JSON echo
    const echoRes = await streamFetch(() => phoneSession.open(), {
      method: "POST",
      path: "/api/echo",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hello: "crewbot" }),
    });
    expect(echoRes.status).toBe(200);
    expect(await echoRes.json()).toEqual({ peerId: "device-abc", echo: '{"hello":"crewbot"}' });

    // 2. Large binary transfer (>256 KiB initial window)
    const largeRes = await streamFetch(() => phoneSession.open(), { method: "GET", path: "/api/large" });
    const largeBuf = new Uint8Array(await largeRes.arrayBuffer());
    expect(largeBuf.length).toBe(400 * 1024);
    expect(largeBuf[0]).toBe(0);
    expect(largeBuf[255]).toBe(255);
    expect(largeBuf[largeBuf.length - 1]).toBe((largeBuf.length - 1) & 0xff);

    // 3. Live SSE streaming + client AbortController cancellation
    const sseAbort = new AbortController();
    const sseRes = await streamFetch(() => phoneSession.open(), {
      method: "GET",
      path: "/api/events",
      signal: sseAbort.signal,
    });
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const reader = sseRes.body?.getReader();
    expect(reader).toBeDefined();
    if (!reader) return;
    const dec = new TextDecoder();
    const first = await reader.read();
    expect(dec.decode(first.value)).toBe('data: {"n":1}\n\n');

    pushSseChunk?.('data: {"n":2}\n\n');
    const second = await reader.read();
    expect(dec.decode(second.value)).toBe('data: {"n":2}\n\n');

    sseAbort.abort(new Error("user closed view"));
    await sseAborted;

    // 4. Live revocation via encrypted GoAway(3)
    hostSession.revoke();
    const closeCode = await phoneSession.closed;
    expect(observedGoAway).toBe(YAMUX_GO_AWAY.removed);
    expect(phoneSession.removed).toBe(true);
    expect(closeCode).toBe(4001);
  });
});
