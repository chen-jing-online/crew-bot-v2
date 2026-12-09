import { describe, expect, it } from "vitest";
import {
  acceptDuplexStream,
  type ByteStream,
  type Bytes,
  DUPLEX_FRAME_TYPE,
  DuplexProtocolError,
  dispatchYamuxStream,
  generateKeyPair,
  HostSession,
  openDuplexStream,
  PhoneSession,
  phoneHello,
  streamFetch,
  TRANSPORT_DIRECT,
  utf8,
  type WebSocketLike,
} from "../src/index";

interface MemoryWebSocket extends WebSocketLike {
  readyState: number;
  peer?: MemoryWebSocket;
  emitClose(code: number, reason?: string): void;
}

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
  const left = createHalf();
  const right = createHalf();
  left.peer = right;
  right.peer = left;
  return [left, right];
}

async function createEncryptedSessionPair(onHostStream: (stream: ByteStream, peerId: string) => void): Promise<{
  phoneSession: PhoneSession;
  hostSession: HostSession<string>;
}> {
  const hostStatic = await generateKeyPair();
  const psk = new Uint8Array(32).fill(0x5a);
  const [phoneWs, hostWs] = createMemoryWebSocketPair();

  const hostSession = new HostSession<string>({
    socket: hostWs,
    staticKey: hostStatic,
    transport: TRANSPORT_DIRECT,
    candidates: () => [{ id: "device-duplex-1", psk }],
    onStream: onHostStream,
  });

  const hello = await phoneHello({
    remoteStatic: hostStatic.publicKey,
    psk,
    transport: TRANSPORT_DIRECT,
  });
  const msg2Promise = new Promise<Bytes>((resolve, reject) => {
    phoneWs.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        resolve(new Uint8Array(event.data));
      } else {
        reject(new Error("Expected binary Noise Message 2"));
      }
    };
  });
  phoneWs.send(hello.message1);
  const phoneKeys = await hello.finish(await msg2Promise);
  await hostSession.ready;

  const phoneSession = new PhoneSession(phoneWs, phoneKeys);
  return { phoneSession, hostSession };
}

describe("CREWBOT-DUPLEX/1 framing and Yamux stream demultiplexing", () => {
  it("delivers 100 sequential mouse/key messages over 1 Yamux duplex stream 100% in order alongside 0x02 binary frames", async () => {
    interface OrderedInputMessage {
      readonly index: number;
      readonly kind: "mouseDown" | "mouseMove" | "mouseUp" | "keyDown" | "keyUp";
    }

    function isOrderedInputMessage(value: unknown): value is OrderedInputMessage {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
      if (!("index" in value) || typeof value.index !== "number") return false;
      if (!("kind" in value) || typeof value.kind !== "string") return false;
      return (
        value.kind === "mouseDown" ||
        value.kind === "mouseMove" ||
        value.kind === "mouseUp" ||
        value.kind === "keyDown" ||
        value.kind === "keyUp"
      );
    }

    const receivedServerOrder: OrderedInputMessage[] = [];
    let resolveAll100: () => void = () => undefined;
    const all100Received = new Promise<void>((resolve) => {
      resolveAll100 = resolve;
    });

    const { phoneSession, hostSession } = await createEncryptedSessionPair((stream) => {
      void dispatchYamuxStream(stream, {
        onHttp: async (req) =>
          new Response(JSON.stringify({ ok: true, httpPath: req.path }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        onDuplex: async (path, duplex) => {
          expect(path).toBe("/api/phone-remote/browser-view/tab-main/stream?frameAck=1");
          // Stream raw JPEG binary frames back to the client concurrently while reading 100 ordered inputs.
          const rawJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
          await duplex.sendBinary(rawJpeg);

          for await (const frame of duplex.frames()) {
            if (frame.type === DUPLEX_FRAME_TYPE.json && isOrderedInputMessage(frame.json)) {
              receivedServerOrder.push(frame.json);
              if (receivedServerOrder.length === 100) {
                await duplex.sendJson({ type: "cursor", cursor: "pointer" });
                resolveAll100();
              }
            }
          }
          duplex.close();
        },
      });
    });

    // Verify HTTP/1.1 stream demuxing works side-by-side on the exact same Yamux session without losing bytes.
    const httpRes = await streamFetch(() => phoneSession.open(), {
      method: "GET",
      path: "/v1/agents",
    });
    expect(httpRes.status).toBe(200);
    expect(await httpRes.json()).toEqual({ ok: true, httpPath: "/v1/agents" });

    // Open single full-duplex Yamux stream and fire 100 sequential input events.
    const clientDuplex = await openDuplexStream(
      () => phoneSession.open(),
      "/api/phone-remote/browser-view/tab-main/stream?frameAck=1",
    );
    expect(clientDuplex.path).toBe("/api/phone-remote/browser-view/tab-main/stream?frameAck=1");

    const kinds: readonly OrderedInputMessage["kind"][] = ["mouseDown", "mouseMove", "mouseUp", "keyDown", "keyUp"];
    const expectedOrder: OrderedInputMessage[] = [];
    const sendPromises: Promise<void>[] = [];
    for (let i = 0; i < 100; i += 1) {
      const msg: OrderedInputMessage = {
        index: i,
        kind: kinds[i % kinds.length] ?? "mouseDown",
      };
      expectedOrder.push(msg);
      sendPromises.push(clientDuplex.sendJson(msg));
    }

    const firstServerFrame = await clientDuplex.receive();
    expect(firstServerFrame?.type).toBe(DUPLEX_FRAME_TYPE.binary);
    if (firstServerFrame?.type === DUPLEX_FRAME_TYPE.binary) {
      expect(Array.from(firstServerFrame.data)).toEqual([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
    }

    await Promise.all(sendPromises);
    await all100Received;

    const secondServerFrame = await clientDuplex.receive();
    expect(secondServerFrame).toEqual({
      type: DUPLEX_FRAME_TYPE.json,
      json: { type: "cursor", cursor: "pointer" },
      text: '{"type":"cursor","cursor":"pointer"}',
    });

    expect(receivedServerOrder).toHaveLength(100);
    expect(receivedServerOrder).toEqual(expectedOrder);

    clientDuplex.close();
    await clientDuplex.closed;
    phoneSession.shutdown();
    hostSession.shutdown();
  });

  it("handles fragmented byte-by-byte preambles in dispatchYamuxStream and rejects malformed frames", async () => {
    const chunks = [utf8("CRE"), utf8("WBOT-DUP"), utf8("LEX/1 /api/voice\n")];
    let closedResolved = false;
    let resolveClosed: () => void = () => undefined;
    const closed = new Promise<void>((resolve) => {
      resolveClosed = () => {
        closedResolved = true;
        resolve();
      };
    });

    let index = 0;
    const fragmentedStream: ByteStream = {
      id: 7,
      ended: Promise.resolve(),
      closed,
      readable: new ReadableStream<Uint8Array>({
        pull(controller) {
          if (index < chunks.length) {
            const next = chunks[index];
            index += 1;
            if (next) controller.enqueue(next);
            return;
          }
          controller.close();
        },
      }),
      async write() {},
      end() {
        resolveClosed();
      },
      reset() {
        resolveClosed();
      },
    };

    let matchedPath = "";
    await dispatchYamuxStream(fragmentedStream, {
      onHttp: async () => new Response("unexpected http", { status: 500 }),
      onDuplex: async (path, duplex) => {
        matchedPath = path;
        expect(await duplex.receive()).toBeNull();
        duplex.close();
      },
    });

    expect(matchedPath).toBe("/api/voice");
    await closed;
    expect(closedResolved).toBe(true);

    // Rejects unknown frame type byte (0x7f) with DuplexProtocolError
    const badFrameBytes = new Uint8Array(5 + 2);
    new DataView(badFrameBytes.buffer).setUint32(0, 2, false);
    badFrameBytes[4] = 0x7f;
    const badStream: ByteStream = {
      id: 9,
      ended: Promise.resolve(),
      closed: Promise.resolve(),
      readable: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(utf8("CREWBOT-DUPLEX/1 /bad\n"));
          controller.enqueue(badFrameBytes);
          controller.close();
        },
      }),
      async write() {},
      end() {},
      reset() {},
    };

    const accepted = await acceptDuplexStream(badStream);
    await expect(accepted.receive()).rejects.toBeInstanceOf(DuplexProtocolError);
  });
});
