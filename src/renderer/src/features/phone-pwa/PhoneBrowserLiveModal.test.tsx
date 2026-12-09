import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { encodeBrowserViewFrame } from "@crewbot/contracts/team-protocol/browser-view-v1";
import { DUPLEX_FRAME_TYPE, type DuplexFrame, type DuplexStream } from "@crewbot/phone-e2e";
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import { PhoneBrowserLiveModal } from "./PhoneBrowserLiveModal";

interface SentClientMessage {
  readonly type: string;
  readonly sequence?: number;
  readonly action?: string;
  readonly button?: string;
  readonly x?: number;
  readonly y?: number;
  readonly clickCount?: number;
  readonly deltaX?: number;
  readonly deltaY?: number;
  readonly modifiers?: number;
  readonly mode?: string;
  readonly direction?: string;
  readonly text?: string;
  readonly active?: boolean;
  readonly key?: string;
  readonly code?: string;
  readonly windowsVirtualKeyCode?: number;
}

function toSentClientMessage(payload: unknown): SentClientMessage | null {
  if (!isDynamicRecord(payload) || !isString(payload.type)) return null;
  return {
    type: payload.type,
    ...(typeof payload.sequence === "number" ? { sequence: payload.sequence } : {}),
    ...(typeof payload.action === "string" ? { action: payload.action } : {}),
    ...(typeof payload.button === "string" ? { button: payload.button } : {}),
    ...(typeof payload.x === "number" ? { x: payload.x } : {}),
    ...(typeof payload.y === "number" ? { y: payload.y } : {}),
    ...(typeof payload.clickCount === "number" ? { clickCount: payload.clickCount } : {}),
    ...(typeof payload.deltaX === "number" ? { deltaX: payload.deltaX } : {}),
    ...(typeof payload.deltaY === "number" ? { deltaY: payload.deltaY } : {}),
    ...(typeof payload.modifiers === "number" ? { modifiers: payload.modifiers } : {}),
    ...(typeof payload.mode === "string" ? { mode: payload.mode } : {}),
    ...(typeof payload.direction === "string" ? { direction: payload.direction } : {}),
    ...(typeof payload.text === "string" ? { text: payload.text } : {}),
    ...(typeof payload.active === "boolean" ? { active: payload.active } : {}),
    ...(typeof payload.key === "string" ? { key: payload.key } : {}),
    ...(typeof payload.code === "string" ? { code: payload.code } : {}),
    ...(typeof payload.windowsVirtualKeyCode === "number"
      ? { windowsVirtualKeyCode: payload.windowsVirtualKeyCode }
      : {}),
  };
}

class MockModalDuplexStream implements DuplexStream {
  readonly path: string;
  readonly closed: Promise<void>;
  readonly sentJson: SentClientMessage[] = [];
  readonly #queue: Array<DuplexFrame | null> = [];
  readonly #waiters: Array<(frame: DuplexFrame | null) => void> = [];
  readonly #resolveClosed: () => void;
  closedFlag = false;

  constructor(path: string) {
    this.path = path;
    let resolveFn: () => void = () => undefined;
    this.closed = new Promise<void>((resolve) => {
      resolveFn = resolve;
    });
    this.#resolveClosed = resolveFn;
  }

  pushBinaryFrame(bytes: Uint8Array): void {
    const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
    copy.set(bytes);
    const frame: DuplexFrame = { type: DUPLEX_FRAME_TYPE.binary, data: copy };
    const waiter = this.#waiters.shift();
    if (waiter) waiter(frame);
    else this.#queue.push(frame);
  }

  pushJsonFrame(payload: unknown): void {
    const text = JSON.stringify(payload);
    const frame: DuplexFrame = { type: DUPLEX_FRAME_TYPE.json, text, json: payload };
    const waiter = this.#waiters.shift();
    if (waiter) waiter(frame);
    else this.#queue.push(frame);
  }

  async sendJson(payload: unknown): Promise<void> {
    const parsed = toSentClientMessage(payload);
    if (parsed) {
      this.sentJson.push(parsed);
    }
  }

  async sendBinary(): Promise<void> {}

  receive(): Promise<DuplexFrame | null> {
    if (this.#queue.length > 0) {
      return Promise.resolve(this.#queue.shift() ?? null);
    }
    if (this.closedFlag) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.#waiters.push(resolve);
    });
  }

  frames(): AsyncIterableIterator<DuplexFrame> {
    const iterator: AsyncIterableIterator<DuplexFrame> = {
      [Symbol.asyncIterator]() {
        return iterator;
      },
      next: async () => {
        const next = await this.receive();
        if (!next) return { value: undefined, done: true };
        return { value: next, done: false };
      },
    };
    return iterator;
  }

  close(): void {
    if (this.closedFlag) return;
    this.closedFlag = true;
    while (this.#waiters.length > 0) {
      this.#waiters.shift()?.(null);
    }
    this.#resolveClosed();
  }

  abort(): void {
    this.close();
  }
}

function makePointerEvent(
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  pointerId: number,
  clientX: number,
  clientY: number,
  extra: Partial<MouseEventInit> & { pointerType?: string } = {},
): MouseEvent {
  const { pointerType, ...mouseInit } = extra;
  return Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, ...mouseInit }), {
    pointerId,
    ...(pointerType !== undefined ? { pointerType } : {}),
  });
}

function makePasteEvent(text: string): Event {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    configurable: true,
    value: {
      getData: (mime: string) => (mime === "text/plain" ? text : ""),
    },
  });
  return event;
}

let originalCreateImageBitmap: typeof globalThis.createImageBitmap | undefined;
let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;
let originalClipboard: PropertyDescriptor | undefined;
let bitmapBlobs: Blob[] = [];
let drawImageCalls: Array<{ width: number; height: number }> = [];

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  bitmapBlobs = [];
  drawImageCalls = [];
  originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

  originalCreateImageBitmap = globalThis.createImageBitmap;
  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    writable: true,
    value: async (source: ImageBitmapSource) => {
      if (source instanceof Blob) {
        bitmapBlobs.push(source);
      }
      return {
        width: 1_000,
        height: 800,
        close: vi.fn(),
      };
    },
  });

  originalGetContext = HTMLCanvasElement.prototype.getContext;
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    writable: true,
    value: (contextId: string) => {
      if (contextId !== "2d") return null;
      return {
        drawImage: (_img: CanvasImageSource, _x: number, _y: number, width: number, height: number) => {
          drawImageCalls.push({ width, height });
        },
      };
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  if (originalCreateImageBitmap) {
    Object.defineProperty(globalThis, "createImageBitmap", {
      configurable: true,
      writable: true,
      value: originalCreateImageBitmap,
    });
  }
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  if (originalClipboard) {
    Object.defineProperty(navigator, "clipboard", originalClipboard);
  }
});

describe("PhoneBrowserLiveModal binary canvas rendering, gestures, and secure controls", () => {
  it("renders 0x02 binary JPEG frames via Blob + createImageBitmap (zero base64) and immediately sends ACK on the same stream", async () => {
    const streamRef: { current: MockModalDuplexStream | null } = { current: null };
    const openDuplexStream = vi.fn(async (path: string) => {
      const created = new MockModalDuplexStream(path);
      streamRef.current = created;
      return created;
    });
    const onNavigateBack = vi.fn();
    const onNavigateForward = vi.fn();
    const onReload = vi.fn();

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneBrowserLiveModal
          open={true}
          tabId="tab_live_1"
          openDuplexStream={openDuplexStream}
          onClose={() => undefined}
          onNavigateBack={onNavigateBack}
          onNavigateForward={onNavigateForward}
          onReload={onReload}
        />
      </StaticI18nProvider>
    ));

    await waitFor(() => {
      expect(streamRef.current).not.toBeNull();
    });
    expect(streamRef.current?.path).toContain("/api/phone-remote/browser-view/tab_live_1/stream");
    expect(streamRef.current?.path).toContain("frameAck=1");
    expect(streamRef.current?.path).toContain("cursor=1");
    expect(streamRef.current?.path).toContain("menu=1");

    const rawJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    streamRef.current?.pushBinaryFrame(
      encodeBrowserViewFrame({
        sequence: 7,
        width: 1_000,
        height: 800,
        image: rawJpeg,
      }),
    );

    await waitFor(() => {
      expect(drawImageCalls).toEqual([{ width: 1_000, height: 800 }]);
      expect(streamRef.current?.sentJson).toContainEqual({ type: "ack", sequence: 7 });
    });

    expect(bitmapBlobs).toHaveLength(1);
    expect(bitmapBlobs[0]?.type).toBe("image/jpeg");

    // Single-finger tap dispatches left click mapped to the drawn frame's sequence.
    const stage = screen.getByRole("application", { name: "Live browser takeover" });

    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 500,
      bottom: 400,
      width: 500,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent(stage, makePointerEvent("pointerdown", 1, 250, 100));
    fireEvent(stage, makePointerEvent("pointerup", 1, 250, 100));

    expect(streamRef.current?.sentJson).toContainEqual({
      type: "pointer",
      action: "down",
      x: 0.5,
      y: 0.25,
      sequence: 7,
      button: "left",
      clickCount: 1,
      deltaX: 0,
      deltaY: 0,
      modifiers: 0,
    });

    // Bottom bar controls: Back, Forward, Reload, Quality selector, Takeover/View-only toggle, and Password input.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onNavigateBack).toHaveBeenCalledWith("tab_live_1");
    expect(streamRef.current?.sentJson).toContainEqual({ type: "navigate", direction: "back" });

    fireEvent.click(screen.getByRole("button", { name: "Forward" }));
    expect(onNavigateForward).toHaveBeenCalledWith("tab_live_1");
    expect(streamRef.current?.sentJson).toContainEqual({ type: "navigate", direction: "forward" });

    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(onReload).toHaveBeenCalledWith("tab_live_1");
    expect(streamRef.current?.sentJson).toContainEqual({ type: "reload" });

    fireEvent.click(screen.getByRole("tab", { name: "HD" }));
    expect(streamRef.current?.sentJson).toContainEqual({ type: "quality", mode: "hd" });

    // Password toggle switches type="password" with autocomplete="off" and zero history persistence.
    const pwdToggle = screen.getByRole("button", { name: "Password mode" });
    fireEvent.click(pwdToggle);
    const pwdInput = await screen.findByLabelText("Send password (not saved)…");
    expect(pwdInput).toHaveAttribute("type", "password");
    expect(pwdInput).toHaveAttribute("autocomplete", "off");

    fireEvent.input(pwdInput, { target: { value: "my_bank_secret_99" } });
    const sendBtn = await waitFor(() => {
      const btn = screen.getByRole("button", { name: "Send" });
      expect(btn).not.toBeDisabled();
      return btn;
    });
    fireEvent.click(sendBtn);

    await waitFor(() => {
      expect(streamRef.current?.sentJson).toContainEqual({
        type: "paste",
        text: "my_bank_secret_99",
      });
      expect(pwdInput).toHaveValue("");
    });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);

    // View-only toggle disables input dispatch.
    fireEvent.click(screen.getByRole("button", { name: "Controlling" }));
    expect(await screen.findByRole("button", { name: "View only" })).toBeInTheDocument();
    expect(streamRef.current?.sentJson).toContainEqual({ type: "takeover", active: false });

    const countBeforeViewOnlyTap = streamRef.current?.sentJson.length ?? 0;
    fireEvent(stage, makePointerEvent("pointerdown", 2, 100, 100));
    fireEvent(stage, makePointerEvent("pointerup", 2, 100, 100));
    expect(streamRef.current?.sentJson.length).toBe(countBeforeViewOnlyTap);
  });

  it("supports long-press right-click and two-finger pinch-to-zoom + pan without misfiring tap", async () => {
    vi.useFakeTimers();
    const streamRef: { current: MockModalDuplexStream | null } = { current: null };
    const openDuplexStream = vi.fn(async (path: string) => {
      const created = new MockModalDuplexStream(path);
      streamRef.current = created;
      return created;
    });

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneBrowserLiveModal
          open={true}
          tabId="tab_gestures"
          openDuplexStream={openDuplexStream}
          onClose={() => undefined}
        />
      </StaticI18nProvider>
    ));

    await vi.waitFor(() => {
      expect(streamRef.current).not.toBeNull();
    });

    streamRef.current?.pushBinaryFrame(
      encodeBrowserViewFrame({
        sequence: 1,
        width: 800,
        height: 600,
        image: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      }),
    );

    await vi.waitFor(() => {
      expect(streamRef.current?.sentJson).toContainEqual({ type: "ack", sequence: 1 });
    });

    const stage = screen.getByRole("application", { name: "Live browser takeover" });

    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 400,
      bottom: 300,
      width: 400,
      height: 300,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // 1. Long-press (500ms) dispatches button: "right" without duplicate left click on pointerup.
    fireEvent(stage, makePointerEvent("pointerdown", 10, 200, 150));
    await vi.advanceTimersByTimeAsync(520);
    fireEvent(stage, makePointerEvent("pointerup", 10, 200, 150));

    expect(streamRef.current?.sentJson).toContainEqual({
      type: "pointer",
      action: "down",
      x: 0.5,
      y: 0.5,
      sequence: 1,
      button: "right",
      clickCount: 1,
      deltaX: 0,
      deltaY: 0,
      modifiers: 0,
    });
    expect(streamRef.current?.sentJson.some((m) => m.type === "pointer" && m.button === "left")).toBe(false);

    // 2. Two-finger pinch-to-zoom (2x) + pan does NOT fire clicks, and subsequent tap maps zoomed coordinates.
    fireEvent(stage, makePointerEvent("pointerdown", 21, 150, 150));
    fireEvent(stage, makePointerEvent("pointerdown", 22, 250, 150));
    fireEvent(stage, makePointerEvent("pointermove", 21, 100, 150));
    fireEvent(stage, makePointerEvent("pointermove", 22, 300, 150));
    fireEvent(stage, makePointerEvent("pointerup", 22, 300, 150));
    fireEvent(stage, makePointerEvent("pointerup", 21, 100, 150));

    expect(streamRef.current?.sentJson.some((m) => m.type === "pointer" && m.button === "left")).toBe(false);

    // Pan while zoomed (drag > 8px) also suppresses click.
    fireEvent(stage, makePointerEvent("pointerdown", 30, 200, 150));
    fireEvent(stage, makePointerEvent("pointermove", 30, 240, 150));
    fireEvent(stage, makePointerEvent("pointerup", 30, 240, 150));
    expect(streamRef.current?.sentJson.some((m) => m.type === "pointer" && m.button === "left")).toBe(false);

    // Tap while zoomed + panned (+40px panX at 2x zoom): tapping center (200, 150) maps to (200 - 200 - 40)/2 + 200 = 180 -> 180/400 = 0.45!
    fireEvent(stage, makePointerEvent("pointerdown", 31, 200, 150));
    fireEvent(stage, makePointerEvent("pointerup", 31, 200, 150));

    expect(streamRef.current?.sentJson).toContainEqual({
      type: "pointer",
      action: "down",
      x: 0.45,
      y: 0.5,
      sequence: 1,
      button: "left",
      clickCount: 1,
      deltaX: 0,
      deltaY: 0,
      modifiers: 0,
    });
  });

  it("enforces Chinese IME anti-double-commit, maps CDP windowsVirtualKeyCode, and releases held keys on blur/window-blur/close", async () => {
    const streamRef: { current: MockModalDuplexStream | null } = { current: null };
    const openDuplexStream = vi.fn(async (path: string) => {
      const created = new MockModalDuplexStream(path);
      streamRef.current = created;
      return created;
    });
    const [open, setOpen] = createSignal(true);

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneBrowserLiveModal
          open={open()}
          tabId="tab_keyboard"
          openDuplexStream={openDuplexStream}
          onClose={() => setOpen(false)}
        />
      </StaticI18nProvider>
    ));

    await waitFor(() => {
      expect(streamRef.current).not.toBeNull();
    });
    streamRef.current?.pushBinaryFrame(
      encodeBrowserViewFrame({
        sequence: 3,
        width: 1_280,
        height: 800,
        image: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      }),
    );
    await waitFor(() => {
      expect(streamRef.current?.sentJson).toContainEqual({ type: "ack", sequence: 3 });
    });

    const stage = screen.getByRole("application", { name: "Live browser takeover" });
    expect(stage).toHaveAttribute("tabindex", "0");

    // 1. IME composition: composing keydown/keyup (isComposing / keyCode=229 / Process) sends ZERO key messages,
    //    and compositionend sends ONLY ONE insertText message.
    fireEvent.compositionStart(stage);
    fireEvent.keyDown(stage, { key: "n", code: "KeyN", isComposing: true });
    fireEvent.keyDown(stage, { key: "Process", code: "KeyI", keyCode: 229, isComposing: false });
    fireEvent.keyUp(stage, { key: "Process", code: "KeyI", keyCode: 229, isComposing: false });
    fireEvent.compositionEnd(stage, { data: "你好世界" });
    // Trailing keyup right after compositionend for suppressed IME key is also ignored.
    fireEvent.keyUp(stage, { key: "n", code: "KeyN", isComposing: false });

    expect(streamRef.current?.sentJson.filter((m) => m.type === "key")).toHaveLength(0);
    expect(streamRef.current?.sentJson.filter((m) => m.type === "insertText")).toEqual([
      { type: "insertText", text: "你好世界" },
    ]);

    // 2. Non-composing desktop keys carry accurate CDP windowsVirtualKeyCode + code + modifiers; Enter sends no duplicate char.
    fireEvent.keyDown(stage, { key: "F5", code: "F5" });
    fireEvent.keyUp(stage, { key: "F5", code: "F5" });
    fireEvent.keyDown(stage, { key: "Enter", code: "Enter" });
    fireEvent.keyUp(stage, { key: "Enter", code: "Enter" });
    fireEvent.keyDown(stage, { key: "a", code: "KeyA" });
    fireEvent.keyUp(stage, { key: "a", code: "KeyA" });

    expect(streamRef.current?.sentJson).toContainEqual({
      type: "key",
      action: "down",
      key: "F5",
      code: "F5",
      text: "",
      modifiers: 0,
      windowsVirtualKeyCode: 116,
    });
    expect(streamRef.current?.sentJson).toContainEqual({
      type: "key",
      action: "down",
      key: "Enter",
      code: "Enter",
      text: "\r",
      modifiers: 0,
      windowsVirtualKeyCode: 13,
    });
    expect(
      streamRef.current?.sentJson.filter((m) => m.type === "key" && m.action === "char" && m.code === "Enter"),
    ).toHaveLength(0);
    expect(streamRef.current?.sentJson).toContainEqual({
      type: "key",
      action: "char",
      key: "a",
      code: "KeyA",
      text: "a",
      modifiers: 0,
      windowsVirtualKeyCode: 65,
    });

    // 3. Stage blur releases all held keys.
    fireEvent.keyDown(stage, { key: "Shift", code: "ShiftLeft", shiftKey: true });
    fireEvent.keyDown(stage, { key: "ArrowRight", code: "ArrowRight", shiftKey: true });
    fireEvent.blur(stage);

    expect(streamRef.current?.sentJson).toContainEqual({
      type: "key",
      action: "up",
      key: "ArrowRight",
      code: "ArrowRight",
      text: "",
      modifiers: 0,
      windowsVirtualKeyCode: 39,
    });
    expect(streamRef.current?.sentJson).toContainEqual({
      type: "key",
      action: "up",
      key: "Shift",
      code: "ShiftLeft",
      text: "",
      modifiers: 0,
      windowsVirtualKeyCode: 16,
    });

    // 4. Window blur also releases held keys.
    fireEvent.keyDown(stage, { key: "Control", code: "ControlLeft", ctrlKey: true });
    fireEvent(window, new Event("blur"));
    expect(streamRef.current?.sentJson).toContainEqual({
      type: "key",
      action: "up",
      key: "Control",
      code: "ControlLeft",
      text: "",
      modifiers: 0,
      windowsVirtualKeyCode: 17,
    });

    // 5. Closing the modal releases any still-held keys before closing the stream.
    fireEvent.keyDown(stage, { key: "Alt", code: "AltLeft", altKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(streamRef.current?.sentJson).toContainEqual({
      type: "key",
      action: "up",
      key: "Alt",
      code: "AltLeft",
      text: "",
      modifiers: 0,
      windowsVirtualKeyCode: 18,
    });
  });

  it("handles desktop mouse move/wheel/right-click, cursor sync, context menu, safe DOM paste (zero clipboard.readText), copied/copyTooLarge, fullscreen, and shortcuts help", async () => {
    vi.useFakeTimers();
    const readTextSpy = vi.fn(async () => "SHOULD_NEVER_BE_CALLED");
    const writeTextSpy = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: readTextSpy,
        writeText: writeTextSpy,
      },
    });

    const streamRef: { current: MockModalDuplexStream | null } = { current: null };
    const openDuplexStream = vi.fn(async (path: string) => {
      const created = new MockModalDuplexStream(path);
      streamRef.current = created;
      return created;
    });

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneBrowserLiveModal
          open={true}
          tabId="tab_desktop"
          openDuplexStream={openDuplexStream}
          onClose={() => undefined}
        />
      </StaticI18nProvider>
    ));

    await vi.waitFor(() => {
      expect(streamRef.current).not.toBeNull();
    });

    streamRef.current?.pushBinaryFrame(
      encodeBrowserViewFrame({
        sequence: 11,
        width: 1_000,
        height: 800,
        image: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      }),
    );
    await vi.waitFor(() => {
      expect(streamRef.current?.sentJson).toContainEqual({ type: "ack", sequence: 11 });
    });

    const stage = screen.getByRole("application", { name: "Live browser takeover" });
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 1_000,
      bottom: 800,
      width: 1_000,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // 1. Desktop mouse move throttling + trailing flush with modifiers.
    fireEvent(stage, makePointerEvent("pointermove", 1, 100, 200, { pointerType: "mouse", shiftKey: true }));
    fireEvent(stage, makePointerEvent("pointermove", 1, 200, 200, { pointerType: "mouse", shiftKey: true }));
    fireEvent(stage, makePointerEvent("pointermove", 1, 300, 400, { pointerType: "mouse", shiftKey: true }));
    const movesBeforeTimer = streamRef.current?.sentJson.filter((m) => m.type === "pointer" && m.action === "move");
    expect(movesBeforeTimer).toHaveLength(1);
    expect(movesBeforeTimer?.[0]).toMatchObject({ x: 0.1, y: 0.25, modifiers: 8, sequence: 11 });

    await vi.advanceTimersByTimeAsync(25);
    const movesAfterTimer = streamRef.current?.sentJson.filter((m) => m.type === "pointer" && m.action === "move");
    expect(movesAfterTimer).toHaveLength(2);
    expect(movesAfterTimer?.[1]).toMatchObject({ x: 0.3, y: 0.5, modifiers: 8, sequence: 11 });

    // 2. Desktop double-click, middle-click, right-click, and wheel.
    fireEvent(stage, makePointerEvent("pointerdown", 1, 500, 400, { pointerType: "mouse", button: 0, detail: 2 }));
    fireEvent(stage, makePointerEvent("pointerup", 1, 500, 400, { pointerType: "mouse", button: 0, detail: 2 }));
    expect(streamRef.current?.sentJson).toContainEqual({
      type: "pointer",
      action: "down",
      x: 0.5,
      y: 0.5,
      sequence: 11,
      button: "left",
      clickCount: 2,
      deltaX: 0,
      deltaY: 0,
      modifiers: 0,
    });

    fireEvent(stage, makePointerEvent("pointerdown", 1, 400, 400, { pointerType: "mouse", button: 1, detail: 1 }));
    fireEvent(stage, makePointerEvent("pointerup", 1, 400, 400, { pointerType: "mouse", button: 1, detail: 1 }));
    expect(streamRef.current?.sentJson).toContainEqual({
      type: "pointer",
      action: "down",
      x: 0.4,
      y: 0.5,
      sequence: 11,
      button: "middle",
      clickCount: 1,
      deltaX: 0,
      deltaY: 0,
      modifiers: 0,
    });

    fireEvent(
      stage,
      new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        clientX: 500,
        clientY: 400,
        deltaX: 12,
        deltaY: 120,
        ctrlKey: true,
      }),
    );
    expect(streamRef.current?.sentJson).toContainEqual({
      type: "pointer",
      action: "wheel",
      x: 0.5,
      y: 0.5,
      sequence: 11,
      button: "left",
      clickCount: 1,
      deltaX: 12,
      deltaY: 120,
      modifiers: 2,
    });

    // 3. Host cursor sync updates stage CSS cursor.
    streamRef.current?.pushJsonFrame({ type: "cursor", cursor: "pointer" });
    await vi.waitFor(() => {
      expect(stage.style.cursor).toBe("pointer");
    });

    // 4. Right-click + host context menu renders actions and triggers paste hint without calling clipboard.readText().
    fireEvent(stage, makePointerEvent("pointerdown", 1, 250, 200, { pointerType: "mouse", button: 2, detail: 1 }));
    fireEvent(stage, makePointerEvent("pointerup", 1, 250, 200, { pointerType: "mouse", button: 2, detail: 1 }));
    streamRef.current?.pushJsonFrame({
      type: "context-menu",
      items: ["copy", "cut", "paste", "select-all", "copy-link"],
      link: "https://crewbot.example/docs",
    });

    const pasteMenuBtn = await vi.waitFor(() => screen.getByRole("button", { name: "Paste" }));
    fireEvent.click(pasteMenuBtn);
    await vi.waitFor(() => {
      expect(screen.getByText("Press Ctrl+V / Cmd+V on the canvas to paste safely.")).toBeInTheDocument();
    });
    expect(readTextSpy).not.toHaveBeenCalled();

    // Reopen context menu to test Copy Link.
    streamRef.current?.pushJsonFrame({
      type: "context-menu",
      items: ["copy-link", "select-all"],
      link: "https://crewbot.example/docs",
    });
    const copyLinkBtn = await vi.waitFor(() => screen.getByRole("button", { name: "Copy link address" }));
    fireEvent.click(copyLinkBtn);
    await vi.waitFor(() => {
      expect(writeTextSpy).toHaveBeenCalledWith("https://crewbot.example/docs");
    });

    // 5. Safe DOM paste reads ONLY event.clipboardData and NEVER calls navigator.clipboard.readText().
    fireEvent.keyDown(stage, { key: "v", code: "KeyV", ctrlKey: true });
    fireEvent(stage, makePasteEvent("safe_pasted_value"));
    expect(streamRef.current?.sentJson).toContainEqual({ type: "paste", text: "safe_pasted_value" });
    expect(readTextSpy).not.toHaveBeenCalled();

    // 6. Ctrl+C requests copy; host copied writes clipboard and shows feedback; copyTooLarge shows warning.
    fireEvent.keyDown(stage, { key: "c", code: "KeyC", ctrlKey: true });
    expect(streamRef.current?.sentJson).toContainEqual({ type: "copy" });

    streamRef.current?.pushJsonFrame({ type: "copied", text: "remote_selected_text" });
    await vi.waitFor(() => {
      expect(writeTextSpy).toHaveBeenCalledWith("remote_selected_text");
      expect(screen.getByText("Selection copied to clipboard.")).toBeInTheDocument();
    });

    streamRef.current?.pushJsonFrame({ type: "copyTooLarge" });
    await vi.waitFor(() => {
      expect(screen.getByText("Selection is too large to copy.")).toBeInTheDocument();
    });

    // 7. Fullscreen toggle & Shortcuts Help reserved shortcuts hint.
    const fullscreenBtn = screen.getByRole("button", { name: "Full screen" });
    fireEvent.click(fullscreenBtn);
    expect(await vi.waitFor(() => screen.getByRole("button", { name: "Exit full screen" }))).toBeInTheDocument();

    const shortcutsBtn = screen.getByRole("button", { name: "Shortcuts" });
    fireEvent.click(shortcutsBtn);
    await vi.waitFor(() => {
      expect(screen.getByText(/Ctrl\+W, Ctrl\+T, Ctrl\+L, and Ctrl\+N/i)).toBeInTheDocument();
    });

    expect(readTextSpy).not.toHaveBeenCalled();
  });
});
