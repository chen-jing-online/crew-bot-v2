import { decodeBrowserViewFrame } from "@crewbot/contracts/team-protocol/browser-view-v1";
import {
  type ByteStream,
  type Bytes,
  DUPLEX_FRAME_TYPE,
  dispatchYamuxStream,
  generateKeyPair,
  HostSession,
  openDuplexStream,
  PhoneSession,
  phoneHello,
  TRANSPORT_RELAY,
  type WebSocketLike,
} from "@crewbot/phone-e2e";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrowserScreencastFrame, BrowserViewportInput } from "../../backend/browser-cdp";
import type { BrowserUserControlHolder } from "../../backend/browser-host";
import {
  PHONE_BROWSER_AUTO_IDLE_STILL_MS,
  PHONE_BROWSER_AUTO_SMOOTH_WINDOW_MS,
  PHONE_BROWSER_QUALITY_HD,
  PHONE_BROWSER_QUALITY_SMOOTH,
  type PhoneBrowserTakeoverTerminatedEvent,
  PhoneBrowserViewBridge,
} from "./browser-view-bridge";
import type { PhoneBrowserSessionAuditRecord } from "./privacy-redact";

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

function makeFakeJpeg(qualityMarker: number, tagByte: number): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, qualityMarker & 0xff, tagByte & 0xff, 0xff, 0xd9]);
}

async function createYamuxBridgeHarness(bridge: PhoneBrowserViewBridge, deviceId = "device-1") {
  const hostStatic = await generateKeyPair();
  const psk = new Uint8Array(32).fill(0x33);
  const [phoneWs, hostWs] = createMemoryWebSocketPair();

  const hostSession = new HostSession<string>({
    socket: hostWs,
    staticKey: hostStatic,
    transport: TRANSPORT_RELAY,
    candidates: () => [{ id: deviceId, psk }],
    onStream: (stream: ByteStream, peerId: string) => {
      void dispatchYamuxStream(stream, {
        onHttp: async () => new Response("Not Found", { status: 404 }),
        onDuplex: (path, duplex) => bridge.handleDuplexStream(path, duplex, peerId),
      });
    },
  });

  const hello = await phoneHello({
    remoteStatic: hostStatic.publicKey,
    psk,
    transport: TRANSPORT_RELAY,
  });
  const msg2Promise = new Promise<Bytes>((resolve, reject) => {
    phoneWs.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) resolve(new Uint8Array(event.data));
      else reject(new Error("Expected binary Message 2"));
    };
  });
  phoneWs.send(hello.message1);
  const phoneKeys = await hello.finish(await msg2Promise);
  await hostSession.ready;

  const phoneSession = new PhoneSession(phoneWs, phoneKeys);
  return { phoneSession, hostSession };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("PhoneBrowserViewBridge over single Yamux DuplexStream", () => {
  it("streams 0x02 raw JPEG frames (0 base64), enforces MAX_FRAMES_IN_FLIGHT = 4 backpressure, and dispatches 100 sequential inputs 100% in order", async () => {
    const screencastHolder: { push: ((frame: BrowserScreencastFrame) => void) | null } = { push: null };
    let resolveViewReady: () => void = () => undefined;
    const viewReady = new Promise<void>((resolve) => {
      resolveViewReady = resolve;
    });

    const dispatchedInputs: BrowserViewportInput[] = [];
    let resolve101Inputs: () => void = () => undefined;
    const allInputsDispatched = new Promise<void>((resolve) => {
      resolve101Inputs = resolve;
    });

    const bridge = new PhoneBrowserViewBridge({
      browser: {
        startView: (_tabId, onFrame) =>
          Effect.sync(() => {
            screencastHolder.push = onFrame;
            resolveViewReady();
            return () => Effect.void;
          }),
        dispatchViewInput: (_tabId, input) =>
          Effect.sync(() => {
            dispatchedInputs.push(input);
            if (dispatchedInputs.length === 101) {
              resolve101Inputs();
            }
          }),
        copyViewSelection: () => Effect.succeed(""),
        reencodeFrameJpeg: (frame) => frame.image,
      },
    });

    const { phoneSession, hostSession } = await createYamuxBridgeHarness(bridge);
    const duplex = await openDuplexStream(
      () => phoneSession.open(),
      "/api/phone-remote/browser-view/tab-order-test/stream?frameAck=1&quality=hd",
    );
    await viewReady;

    // 1. Push 7 frames (source 1..7) before any ACK: MAX_FRAMES_IN_FLIGHT = 4 sends 4 frames (1..4) and holds the newest (7).
    for (let seq = 1; seq <= 7; seq += 1) {
      screencastHolder.push?.({
        sequence: seq,
        width: 1_000,
        height: 800,
        image: makeFakeJpeg(85, seq),
      });
    }

    const firstWire = await duplex.receive();
    expect(firstWire?.type).toBe(DUPLEX_FRAME_TYPE.binary);
    if (firstWire?.type !== DUPLEX_FRAME_TYPE.binary) return;
    // Verify OBV1 magic header + raw JPEG SOI/EOI bytes (never base64 text).
    expect(new TextDecoder().decode(firstWire.data.subarray(0, 4))).toBe("OBV1");
    const decoded1 = decodeBrowserViewFrame(firstWire.data);
    expect(decoded1.sequence).toBe(1);
    expect(decoded1.width).toBe(1_000);
    expect(decoded1.height).toBe(800);
    expect(decoded1.image[0]).toBe(0xff);
    expect(decoded1.image[1]).toBe(0xd8);
    expect(new TextDecoder().decode(firstWire.data)).not.toContain("base64");
    expect(new TextDecoder().decode(firstWire.data)).not.toContain("data:image");

    const inFlightSeqs: number[] = [decoded1.sequence];
    for (let i = 0; i < 3; i += 1) {
      const f = await duplex.receive();
      expect(f?.type).toBe(DUPLEX_FRAME_TYPE.binary);
      if (f?.type === DUPLEX_FRAME_TYPE.binary) {
        inFlightSeqs.push(decodeBrowserViewFrame(f.data).sequence);
      }
    }
    expect(inFlightSeqs).toEqual([1, 2, 3, 4]);

    // ACKing frame 4 immediately releases the newest held frame (sequence 7, skipping stale 5 & 6).
    await duplex.sendJson({ type: "ack", sequence: 4 });
    const releasedHeld = await duplex.receive();
    expect(releasedHeld?.type).toBe(DUPLEX_FRAME_TYPE.binary);
    if (releasedHeld?.type === DUPLEX_FRAME_TYPE.binary) {
      const heldDecoded = decodeBrowserViewFrame(releasedHeld.data);
      expect(heldDecoded.sequence).toBe(7);
      expect(heldDecoded.image[5]).toBe(7);
      await duplex.sendJson({ type: "ack", sequence: heldDecoded.sequence });
    }

    // 3. Send 100 sequential mouseDown -> mouseMove -> mouseUp -> keyDown -> keyUp messages + 1 paste message.
    const expectedTypes: Array<string> = [];
    for (let cycle = 0; cycle < 20; cycle += 1) {
      const frac = (cycle + 1) / 25;
      const keyChar = String.fromCharCode(97 + (cycle % 26));
      const keyCode = `Key${keyChar.toUpperCase()}`;

      expectedTypes.push(`pointer:down:${Math.round(frac * 1_000)}`);
      await duplex.sendJson({
        type: "pointer",
        action: "down",
        x: frac,
        y: 0.5,
        button: "left",
        clickCount: 1,
        deltaX: 0,
        deltaY: 0,
        modifiers: 0,
      });

      expectedTypes.push(`pointer:move:${Math.round(frac * 1_000)}`);
      await duplex.sendJson({
        type: "pointer",
        action: "move",
        x: frac,
        y: 0.5,
        button: "left",
        clickCount: 1,
        deltaX: 0,
        deltaY: 0,
        modifiers: 0,
      });

      expectedTypes.push(`pointer:up:${Math.round(frac * 1_000)}`);
      await duplex.sendJson({
        type: "pointer",
        action: "up",
        x: frac,
        y: 0.5,
        button: "left",
        clickCount: 1,
        deltaX: 0,
        deltaY: 0,
        modifiers: 0,
      });

      expectedTypes.push(`key:down:${keyCode}`);
      await duplex.sendJson({
        type: "key",
        action: "down",
        key: keyChar,
        code: keyCode,
        text: keyChar,
        modifiers: 0,
      });

      expectedTypes.push(`key:up:${keyCode}`);
      await duplex.sendJson({
        type: "key",
        action: "up",
        key: keyChar,
        code: keyCode,
        text: "",
        modifiers: 0,
      });
    }

    expectedTypes.push("paste:hello-paste");
    await duplex.sendJson({
      type: "paste",
      text: "hello-paste",
    });

    await allInputsDispatched;

    const actualTypes = dispatchedInputs.map((item) => {
      if (item.type === "pointer") return `pointer:${item.action}:${Math.round(item.x)}`;
      if (item.type === "key") return `key:${item.action}:${item.code}`;
      if (item.type === "paste") return `paste:${item.text}`;
      return item.type;
    });

    expect(actualTypes).toHaveLength(101);
    expect(actualTypes).toEqual(expectedTypes);

    await bridge.stop();
    phoneSession.shutdown();
    hostSession.shutdown();
  });

  it("adapts JPEG quality across auto (45 for 600ms on input -> crisp 85 still after 300ms idle), smooth, and hd", async () => {
    vi.useFakeTimers();
    let nowMs = 1_000_000;
    const qualityHolder: { push: ((frame: BrowserScreencastFrame) => void) | null } = { push: null };
    let resolveViewReady: () => void = () => undefined;
    const viewReady = new Promise<void>((resolve) => {
      resolveViewReady = resolve;
    });

    const encodedQualities: number[] = [];
    let notifyInputArrived: (() => void) | null = null;

    const bridge = new PhoneBrowserViewBridge({
      now: () => nowMs,
      browser: {
        startView: (_tabId, onFrame) =>
          Effect.sync(() => {
            qualityHolder.push = onFrame;
            resolveViewReady();
            return () => Effect.void;
          }),
        dispatchViewInput: () =>
          Effect.sync(() => {
            notifyInputArrived?.();
          }),
        copyViewSelection: () => Effect.succeed(""),
        reencodeFrameJpeg: (_frame, quality) => {
          encodedQualities.push(quality);
          return makeFakeJpeg(quality, encodedQualities.length);
        },
      },
    });

    const { phoneSession, hostSession } = await createYamuxBridgeHarness(bridge);
    const duplex = await openDuplexStream(
      () => phoneSession.open(),
      "/api/phone-remote/browser-view/tab-quality/stream?frameAck=1&quality=auto",
    );
    await viewReady;

    // Idle start in `auto` uses HD (85).
    qualityHolder.push?.({ sequence: 1, width: 800, height: 600, image: makeFakeJpeg(60, 1) });
    const f1 = await duplex.receive();
    expect(f1?.type).toBe(DUPLEX_FRAME_TYPE.binary);
    if (f1?.type === DUPLEX_FRAME_TYPE.binary) {
      const dec = decodeBrowserViewFrame(f1.data);
      expect(dec.image[4]).toBe(PHONE_BROWSER_QUALITY_HD);
      await duplex.sendJson({ type: "ack", sequence: dec.sequence });
    }

    // User input triggers smooth (~45) for 600ms.
    const smoothChecked = new Promise<void>((resolve) => {
      notifyInputArrived = resolve;
    });
    await duplex.sendJson({
      type: "key",
      action: "down",
      key: "a",
      code: "KeyA",
      text: "a",
      modifiers: 0,
    });
    await duplex.sendJson({
      type: "key",
      action: "up",
      key: "a",
      code: "KeyA",
      text: "",
      modifiers: 0,
    });
    await smoothChecked;

    nowMs += 200;
    qualityHolder.push?.({ sequence: 2, width: 800, height: 600, image: makeFakeJpeg(60, 2) });
    const f2 = await duplex.receive();
    expect(f2?.type).toBe(DUPLEX_FRAME_TYPE.binary);
    if (f2?.type === DUPLEX_FRAME_TYPE.binary) {
      const dec = decodeBrowserViewFrame(f2.data);
      expect(dec.image[4]).toBe(PHONE_BROWSER_QUALITY_SMOOTH);
      await duplex.sendJson({ type: "ack", sequence: dec.sequence });
    }

    // Advance 600ms (smooth window completes) + 300ms idle -> emits 1 crisp ~85 still frame automatically!
    nowMs += PHONE_BROWSER_AUTO_SMOOTH_WINDOW_MS;
    await vi.advanceTimersByTimeAsync(PHONE_BROWSER_AUTO_SMOOTH_WINDOW_MS);
    nowMs += PHONE_BROWSER_AUTO_IDLE_STILL_MS;
    await vi.advanceTimersByTimeAsync(PHONE_BROWSER_AUTO_IDLE_STILL_MS);

    const idleStill = await duplex.receive();
    expect(idleStill?.type).toBe(DUPLEX_FRAME_TYPE.binary);
    if (idleStill?.type === DUPLEX_FRAME_TYPE.binary) {
      const dec = decodeBrowserViewFrame(idleStill.data);
      expect(dec.image[4]).toBe(PHONE_BROWSER_QUALITY_HD);
      await duplex.sendJson({ type: "ack", sequence: dec.sequence });
    }

    // Explicit `smooth` mode stays at 45 even when idle; follow with an ack to synchronize stream delivery.
    await duplex.sendJson({ type: "quality", mode: "smooth" });
    const syncAfterSmooth = new Promise<void>((resolve) => {
      notifyInputArrived = resolve;
    });
    await duplex.sendJson({
      type: "key",
      action: "up",
      key: "b",
      code: "KeyB",
      text: "",
      modifiers: 0,
    });
    await syncAfterSmooth;
    qualityHolder.push?.({ sequence: 3, width: 800, height: 600, image: makeFakeJpeg(60, 3) });
    const f3 = await duplex.receive();
    if (f3?.type === DUPLEX_FRAME_TYPE.binary) {
      expect(decodeBrowserViewFrame(f3.data).image[4]).toBe(PHONE_BROWSER_QUALITY_SMOOTH);
    }

    await bridge.stop();
    phoneSession.shutdown();
    hostSession.shutdown();
  });

  it("executes 5-step atomic revocation synthesizing keyUp + mouseUp, releasing control, and logging zero secrets", async () => {
    const revokeHolder: { push: ((frame: BrowserScreencastFrame) => void) | null } = { push: null };
    let screencastStopped = false;
    let resolveViewReady: () => void = () => undefined;
    const viewReady = new Promise<void>((resolve) => {
      resolveViewReady = resolve;
    });

    const dispatched: BrowserViewportInput[] = [];
    const takenHolders: Array<{ tabId: string; holder: BrowserUserControlHolder }> = [];
    const releasedTabs: string[] = [];
    const terminatedEvents: PhoneBrowserTakeoverTerminatedEvent[] = [];
    const auditLogs: PhoneBrowserSessionAuditRecord[] = [];

    let resolveInputsReady: () => void = () => undefined;
    const fourInputsReceived = new Promise<void>((resolve) => {
      resolveInputsReady = resolve;
    });

    const bridge = new PhoneBrowserViewBridge({
      locale: "zh",
      onTakeoverTerminated: (ev) => terminatedEvents.push(ev),
      onSessionAudit: (audit) => auditLogs.push(audit),
      browser: {
        startView: (_tabId, onFrame) =>
          Effect.sync(() => {
            revokeHolder.push = onFrame;
            resolveViewReady();
            return () =>
              Effect.sync(() => {
                screencastStopped = true;
              });
          }),
        dispatchViewInput: (_tabId, input) =>
          Effect.sync(() => {
            dispatched.push(input);
            if (dispatched.length === 4) {
              resolveInputsReady();
            }
          }),
        copyViewSelection: () => Effect.succeed(""),
        takeUserControl: (tabId, holder) =>
          Effect.sync(() => {
            takenHolders.push({ tabId, holder });
          }),
        releaseUserControl: (tabId) => {
          releasedTabs.push(tabId);
        },
        reencodeFrameJpeg: (frame) => frame.image,
      },
    });

    const { phoneSession, hostSession } = await createYamuxBridgeHarness(bridge, "dev-revoke-1");
    const duplex = await openDuplexStream(
      () => phoneSession.open(),
      "/api/phone-remote/browser-view/tab-secret-login/stream?frameAck=1",
    );
    await viewReady;
    expect(takenHolders).toHaveLength(1);
    expect(takenHolders[0]?.tabId).toBe("tab-secret-login");

    revokeHolder.push?.({
      sequence: 1,
      width: 1_000,
      height: 800,
      image: makeFakeJpeg(85, 1),
    });
    const first = await duplex.receive();
    expect(first?.type).toBe(DUPLEX_FRAME_TYPE.binary);

    // Hold Shift + KeyK + left mouse button (at 0.25, 0.5 -> 250, 400) + paste a sensitive OTP without releasing!
    await duplex.sendJson({ type: "key", action: "down", key: "Shift", code: "ShiftLeft", text: "", modifiers: 8 });
    await duplex.sendJson({ type: "key", action: "down", key: "K", code: "KeyK", text: "K", modifiers: 8 });
    await duplex.sendJson({
      type: "pointer",
      action: "down",
      x: 0.25,
      y: 0.5,
      button: "left",
      clickCount: 1,
      deltaX: 0,
      deltaY: 0,
      modifiers: 8,
    });
    await duplex.sendJson({ type: "paste", text: "ultra_secret_password_otp_991122" });

    await fourInputsReceived;

    // Trigger atomic 5-step revocation!
    await bridge.revokeDeviceSessions("dev-revoke-1");

    // Any input arriving after revocation is ignored.
    await duplex.sendJson({ type: "paste", text: "post_revoke_blocked" }).catch(() => undefined);

    const postRevokeDispatches = dispatched.slice(4);
    expect(postRevokeDispatches).toEqual([
      {
        type: "key",
        action: "up",
        key: "K",
        code: "KeyK",
        text: "",
        modifiers: 0,
      },
      {
        type: "key",
        action: "up",
        key: "Shift",
        code: "ShiftLeft",
        text: "",
        modifiers: 0,
      },
      {
        type: "pointer",
        action: "up",
        x: 250,
        y: 400,
        button: "left",
        clickCount: 1,
        deltaX: 0,
        deltaY: 0,
        modifiers: 0,
      },
    ]);

    expect(screencastStopped).toBe(true);
    expect(releasedTabs).toEqual(["tab-secret-login"]);
    expect(terminatedEvents).toHaveLength(1);
    expect(terminatedEvents[0]?.message).toBe("手机接管已被终止");
    expect(terminatedEvents[0]?.messageKey).toBe("phoneRemote.browserTakeoverRevoked");

    const audit = terminatedEvents[0]?.audit;
    expect(audit).toBeDefined();
    if (audit) {
      expect(Object.keys(audit)).toEqual(["sessionId", "deviceId", "startedAt", "endedAt", "inputCount"]);
      expect(audit.deviceId).toBe("dev-revoke-1");
      expect(audit.inputCount).toBe(4);
      const serialized = JSON.stringify(terminatedEvents);
      expect(serialized).not.toContain("ultra_secret_password_otp_991122");
      expect(serialized).not.toContain("KeyK");
    }
    expect(auditLogs).toHaveLength(1);

    await duplex.closed;
    await bridge.stop();
    phoneSession.shutdown();
    hostSession.shutdown();
  });

  it("forwards insertText & windowsVirtualKeyCode, preserves VK on revocation keyUp, and relays copied/cursor/context-menu without leaking secrets", async () => {
    let nowMs = 2_000_000;
    const holder: {
      push: ((frame: BrowserScreencastFrame) => void) | null;
      onCursor?: (cursor: "pointer" | "text") => void;
    } = { push: null };
    let resolveViewReady: () => void = () => undefined;
    const viewReady = new Promise<void>((resolve) => {
      resolveViewReady = resolve;
    });

    const dispatched: BrowserViewportInput[] = [];
    const encodedQualities: number[] = [];
    const auditLogs: PhoneBrowserSessionAuditRecord[] = [];
    let resolveInputsReady: () => void = () => undefined;
    const inputsReady = new Promise<void>((resolve) => {
      resolveInputsReady = resolve;
    });

    const bridge = new PhoneBrowserViewBridge({
      now: () => nowMs,
      onSessionAudit: (audit) => auditLogs.push(audit),
      browser: {
        startView: (_tabId, onFrame, _onEnded, viewOptions) =>
          Effect.sync(() => {
            holder.push = onFrame;
            if (viewOptions?.onCursor) {
              holder.onCursor = (cursor) => viewOptions.onCursor?.(cursor);
            }
            resolveViewReady();
            return () => Effect.void;
          }),
        dispatchViewInput: (_tabId, input, onContextMenu) =>
          Effect.sync(() => {
            dispatched.push(input);
            if (input.type === "pointer" && input.action === "down" && input.button === "right") {
              onContextMenu?.({
                items: ["copy", "paste", "copy-link"],
                link: "https://example.test/docs",
              });
            }
            if (dispatched.length === 3) {
              resolveInputsReady();
            }
          }),
        copyViewSelection: () => Effect.succeed("super-secret-selection"),
        reencodeFrameJpeg: (_frame, quality) => {
          encodedQualities.push(quality);
          return makeFakeJpeg(quality, encodedQualities.length);
        },
      },
    });

    const { phoneSession, hostSession } = await createYamuxBridgeHarness(bridge, "dev-desktop-1");
    const duplex = await openDuplexStream(
      () => phoneSession.open(),
      "/api/phone-remote/browser-view/tab-desktop-1/stream?frameAck=1&cursor=1&menu=1&quality=auto",
    );
    await viewReady;

    // Emit initial frame so pointer fractions expand cleanly.
    holder.push?.({ sequence: 1, width: 1_000, height: 800, image: makeFakeJpeg(85, 1) });
    const firstFrame = await duplex.receive();
    expect(firstFrame?.type).toBe(DUPLEX_FRAME_TYPE.binary);

    // Emit cursor update from host -> client receives cursor JSON frame.
    holder.onCursor?.("pointer");
    const cursorFrame = await duplex.receive();
    expect(cursorFrame?.type).toBe(DUPLEX_FRAME_TYPE.json);
    if (cursorFrame?.type === DUPLEX_FRAME_TYPE.json) {
      expect(cursorFrame.json).toEqual({ type: "cursor", cursor: "pointer" });
    }

    // 1. Send IME insertText -> forwarded to CDP Input.insertText, counted in inputCount, triggers auto smooth quality.
    await duplex.sendJson({ type: "insertText", text: "你好世界" });
    // 2. Send desktop keyDown with explicit windowsVirtualKeyCode (left held to test revocation keyUp VK preservation).
    await duplex.sendJson({
      type: "key",
      action: "down",
      key: "F5",
      code: "F5",
      text: "",
      modifiers: 0,
      windowsVirtualKeyCode: 116,
    });
    // 3. Right-click -> triggers host context-menu JSON frame.
    await duplex.sendJson({
      type: "pointer",
      action: "down",
      x: 0.5,
      y: 0.5,
      button: "right",
      clickCount: 1,
      deltaX: 0,
      deltaY: 0,
      modifiers: 0,
    });

    await inputsReady;

    expect(dispatched[0]).toEqual({ type: "insertText", text: "你好世界" });
    expect(dispatched[1]).toEqual({
      type: "key",
      action: "down",
      key: "F5",
      code: "F5",
      text: "",
      modifiers: 0,
      windowsVirtualKeyCode: 116,
    });

    // Receive host context-menu JSON frame.
    const menuFrame = await duplex.receive();
    expect(menuFrame?.type).toBe(DUPLEX_FRAME_TYPE.json);
    if (menuFrame?.type === DUPLEX_FRAME_TYPE.json) {
      expect(menuFrame.json).toEqual({
        type: "context-menu",
        items: ["copy", "paste", "copy-link"],
        link: "https://example.test/docs",
      });
    }

    // Adaptive quality should be smooth (~45) right after insertText/key/pointer input.
    nowMs += 100;
    holder.push?.({ sequence: 2, width: 1_000, height: 800, image: makeFakeJpeg(60, 2) });
    const smoothFrame = await duplex.receive();
    expect(smoothFrame?.type).toBe(DUPLEX_FRAME_TYPE.binary);
    if (smoothFrame?.type === DUPLEX_FRAME_TYPE.binary) {
      expect(decodeBrowserViewFrame(smoothFrame.data).image[4]).toBe(PHONE_BROWSER_QUALITY_SMOOTH);
    }

    // 4. Copy request -> host responds with copied text over duplex stream.
    await duplex.sendJson({ type: "copy" });
    const copiedFrame = await duplex.receive();
    expect(copiedFrame?.type).toBe(DUPLEX_FRAME_TYPE.json);
    if (copiedFrame?.type === DUPLEX_FRAME_TYPE.json) {
      expect(copiedFrame.json).toEqual({ type: "copied", text: "super-secret-selection" });
    }

    // Revoke device: F5 keyUp MUST preserve windowsVirtualKeyCode: 116, and audit must have zero plaintext secrets.
    await bridge.revokeDeviceSessions("dev-desktop-1");

    const postRevokeDispatches = dispatched.slice(3);
    expect(postRevokeDispatches).toContainEqual({
      type: "key",
      action: "up",
      key: "F5",
      code: "F5",
      text: "",
      modifiers: 0,
      windowsVirtualKeyCode: 116,
    });
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0]?.inputCount).toBe(4);
    const auditJson = JSON.stringify(auditLogs);
    expect(auditJson).not.toContain("你好世界");
    expect(auditJson).not.toContain("super-secret-selection");

    await duplex.closed;
    await bridge.stop();
    phoneSession.shutdown();
    hostSession.shutdown();
  });
});
