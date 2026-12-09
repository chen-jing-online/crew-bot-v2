import {
  type BrowserViewContextMenuItem,
  type BrowserViewCursor,
  type BrowserViewFrame,
  decodeBrowserViewFrame,
  decodeBrowserViewHostMessage,
} from "@crewbot/contracts/team-protocol/browser-view-v1";
import { DUPLEX_FRAME_TYPE, type DuplexStream, type OpenDuplexStreamOptions } from "@crewbot/phone-e2e";
import {
  ArrowLeft,
  ArrowRight,
  Button,
  CircleQuestionMark,
  ClipboardPaste,
  Copy,
  Dialog,
  Eraser,
  Eye,
  Hand,
  Image,
  Input,
  KeyRound,
  Link2,
  Maximize2,
  Minimize2,
  RefreshCw,
  Send,
  SlidingTabs,
  Spinner,
  SquareCheck,
  Text,
  X,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createEffect, createSignal, For, Show } from "solid-js";
import {
  CDP_MODIFIER_CTRL,
  type CdpKeyDescriptor,
  computeCdpModifiers,
  detectClipboardShortcut,
  isImeComposingEvent,
  mapKeyboardEventToCdpKey,
} from "./browser-key-map";
import "./phone-browser-live.css";

export type PhoneBrowserQualityMode = "auto" | "smooth" | "hd";

export interface PhoneBrowserLiveModalProps {
  readonly open: boolean;
  readonly tabId: string | null;
  readonly openDuplexStream: (path: string, options?: OpenDuplexStreamOptions) => Promise<DuplexStream>;
  readonly onClose: () => void;
  readonly onNavigateBack?: (tabId: string) => Promise<void> | void;
  readonly onNavigateForward?: (tabId: string) => Promise<void> | void;
  readonly onReload?: (tabId: string) => Promise<void> | void;
  readonly onTakeoverChange?: (tabId: string, active: boolean) => Promise<void> | void;
  readonly initialTakeover?: boolean;
  readonly initialQuality?: PhoneBrowserQualityMode;
}

interface PointerTrack {
  readonly startX: number;
  readonly startY: number;
  x: number;
  y: number;
}

interface DrawnFrameInfo {
  readonly sequence: number;
  readonly width: number;
  readonly height: number;
}

interface RipplePoint {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

interface FloatingContextMenu {
  readonly items: readonly BrowserViewContextMenuItem[];
  readonly link?: string;
  readonly image?: string;
  readonly x: number;
  readonly y: number;
}

interface FeedbackNotice {
  readonly id: number;
  readonly text: string;
  readonly tone: "info" | "warning";
}

interface PendingMouseMove {
  readonly x: number;
  readonly y: number;
  readonly sequence: number;
  readonly button: "left" | "middle" | "right";
  readonly modifiers: number;
}

const LONG_PRESS_DELAY_MS = 500;
const TAP_MOVE_SLOP_PX = 12;
const PAN_START_SLOP_PX = 8;
const RIPPLE_CLEAR_MS = 420;
const POINTER_MOVE_THROTTLE_MS = 20;
const DOUBLE_CLICK_MS = 400;
const DOUBLE_CLICK_DISTANCE_PX = 8;
const FEEDBACK_DISMISS_MS = 2_800;
const MAX_WHEEL_DELTA = 4_000;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildBrowserStreamPath(tabId: string, quality: PhoneBrowserQualityMode, takeover: boolean): string {
  const query = new URLSearchParams({
    frameAck: "1",
    cursor: "1",
    menu: "1",
    quality,
    takeover: takeover ? "1" : "0",
  });
  return `/api/phone-remote/browser-view/${encodeURIComponent(tabId)}/stream?${query.toString()}`;
}

function isDesktopPointer(event: PointerEvent): boolean {
  return event.pointerType === "mouse" || event.pointerType === "pen";
}

function mouseButtonName(button: number): "left" | "middle" | "right" | null {
  if (button === 0) return "left";
  if (button === 1) return "middle";
  if (button === 2) return "right";
  return null;
}

async function writeTextToClipboard(text: string): Promise<boolean> {
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  if (!clipboard || typeof clipboard.writeText !== "function") return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function PhoneBrowserLiveModal(props: PhoneBrowserLiveModalProps) {
  const { t } = useText();

  const [quality, setQuality] = createSignal<PhoneBrowserQualityMode>(props.initialQuality ?? "auto");
  const [takeoverActive, setTakeoverActive] = createSignal<boolean>(props.initialTakeover ?? true);
  const [passwordMode, setPasswordMode] = createSignal(false);
  const [textDraft, setTextDraft] = createSignal("");
  const [streamStatus, setStreamStatus] = createSignal<"connecting" | "live" | "ended">("connecting");
  const [ripple, setRipple] = createSignal<RipplePoint | null>(null);
  const [fullscreen, setFullscreen] = createSignal(false);
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = createSignal(false);
  const [remoteCursor, setRemoteCursor] = createSignal<BrowserViewCursor>("default");
  const [contextMenu, setContextMenu] = createSignal<FloatingContextMenu | null>(null);
  const [feedback, setFeedback] = createSignal<FeedbackNotice | null>(null);

  let currentTakeoverActive = props.initialTakeover ?? true;
  let currentTextDraft = "";
  let currentDrawnFrame: DrawnFrameInfo | null = null;
  let currentZoomScale = 1;
  let currentPanOffset = { x: 0, y: 0 };

  let modalRef: HTMLDivElement | undefined;
  let stageRef: HTMLDivElement | undefined;
  let stageInnerRef: HTMLDivElement | undefined;
  let canvasRef: HTMLCanvasElement | undefined;
  let rippleElRef: HTMLSpanElement | undefined;
  let contextMenuElRef: HTMLDivElement | undefined;
  let activeStream: DuplexStream | null = null;
  let rippleSeq = 0;
  let rippleTimer: ReturnType<typeof setTimeout> | null = null;
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let feedbackSeq = 0;
  let feedbackTimer: ReturnType<typeof setTimeout> | null = null;

  const pointers = new Map<number, PointerTrack>();
  let gestureKind: "tap" | "longpress" | "pinch" | "pan" = "tap";
  let pinchStartDistance = 1;
  let pinchStartScale = 1;
  let pinchStartMid = { x: 0, y: 0 };
  let pinchStartPan = { x: 0, y: 0 };
  let panDragAnchor = { x: 0, y: 0 };
  let panOrigin = { x: 0, y: 0 };

  const pressedKeys = new Map<string, CdpKeyDescriptor>();
  const suppressedImeKeyTokens = new Set<string>();
  let imeComposing = false;

  const pressedMouseButtons = new Map<"left" | "middle" | "right", { x: number; y: number }>();
  const downClickCounts = new Map<"left" | "middle" | "right", number>();
  let lastMouseClick = { button: "", time: 0, x: 0, y: 0, count: 0 };
  let lastPointerMoveSentAt = 0;
  let pendingPointerMove: PendingMouseMove | null = null;
  let pointerMoveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastContextClickPos = { x: 24, y: 24 };
  let pendingCut = false;
  const handledPasteEvents = new WeakSet<Event>();

  function syncStageTransform(scaleValue: number, panValue: { x: number; y: number }): void {
    currentZoomScale = scaleValue;
    currentPanOffset = panValue;
    if (!stageInnerRef) return;
    stageInnerRef.style.setProperty("--phone-browser-zoom", String(scaleValue));
    stageInnerRef.style.setProperty("--phone-browser-pan-x", `${Math.round(panValue.x)}px`);
    stageInnerRef.style.setProperty("--phone-browser-pan-y", `${Math.round(panValue.y)}px`);
  }

  function updateTakeoverActive(next: boolean): void {
    currentTakeoverActive = next;
    setTakeoverActive(next);
  }

  function updateTextDraft(next: string): void {
    currentTextDraft = next;
    setTextDraft(next);
  }

  function clearLongPressTimer(): void {
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }

  function clearPendingPointerMove(): void {
    pendingPointerMove = null;
    if (pointerMoveTimer !== null) {
      clearTimeout(pointerMoveTimer);
      pointerMoveTimer = null;
    }
  }

  function clearFeedbackTimer(): void {
    if (feedbackTimer !== null) {
      clearTimeout(feedbackTimer);
      feedbackTimer = null;
    }
  }

  function showFeedback(text: string, tone: "info" | "warning" = "info"): void {
    clearFeedbackTimer();
    const id = ++feedbackSeq;
    setFeedback({ id, text, tone });
    feedbackTimer = setTimeout(() => {
      feedbackTimer = null;
      setFeedback((current) => (current?.id === id ? null : current));
    }, FEEDBACK_DISMISS_MS);
  }

  function triggerRipple(localX: number, localY: number): void {
    if (rippleTimer !== null) {
      clearTimeout(rippleTimer);
      rippleTimer = null;
    }
    const next: RipplePoint = { id: ++rippleSeq, x: localX, y: localY };
    setRipple(next);
    queueMicrotask(() => {
      if (rippleElRef) {
        rippleElRef.style.setProperty("--phone-browser-ripple-x", `${Math.round(localX)}px`);
        rippleElRef.style.setProperty("--phone-browser-ripple-y", `${Math.round(localY)}px`);
      }
    });
    rippleTimer = setTimeout(() => {
      rippleTimer = null;
      setRipple(null);
    }, RIPPLE_CLEAR_MS);
  }

  function openContextMenuAt(menu: FloatingContextMenu): void {
    setContextMenu(menu);
    queueMicrotask(() => {
      if (contextMenuElRef) {
        contextMenuElRef.style.setProperty("--phone-browser-menu-x", `${Math.round(menu.x)}px`);
        contextMenuElRef.style.setProperty("--phone-browser-menu-y", `${Math.round(menu.y)}px`);
      }
    });
  }

  function stageMetrics(): { left: number; top: number; width: number; height: number } {
    const rect = stageRef?.getBoundingClientRect() ?? canvasRef?.getBoundingClientRect();
    const frame = currentDrawnFrame;
    const width = rect && rect.width > 0 ? rect.width : (frame?.width ?? 1_280);
    const height = rect && rect.height > 0 ? rect.height : (frame?.height ?? 800);
    return {
      left: rect?.left ?? 0,
      top: rect?.top ?? 0,
      width,
      height,
    };
  }

  function toNormalizedPoint(
    clientX: number,
    clientY: number,
  ): {
    normX: number;
    normY: number;
    localX: number;
    localY: number;
  } {
    const stageRect = stageRef?.getBoundingClientRect();
    const canvasRect = canvasRef?.getBoundingClientRect();
    const frame = currentDrawnFrame;
    const stageLeft = stageRect?.left ?? canvasRect?.left ?? 0;
    const stageTop = stageRect?.top ?? canvasRect?.top ?? 0;
    const localX = clientX - stageLeft;
    const localY = clientY - stageTop;

    if (canvasRect && canvasRect.width > 0 && canvasRect.height > 0 && frame && frame.width > 0 && frame.height > 0) {
      const fitScale = Math.min(canvasRect.width / frame.width, canvasRect.height / frame.height);
      const contentW = frame.width * fitScale;
      const contentH = frame.height * fitScale;
      const offsetX = (canvasRect.width - contentW) / 2;
      const offsetY = (canvasRect.height - contentH) / 2;
      return {
        normX: clamp((clientX - canvasRect.left - offsetX) / contentW, 0, 1),
        normY: clamp((clientY - canvasRect.top - offsetY) / contentH, 0, 1),
        localX,
        localY,
      };
    }

    const metrics = stageMetrics();
    const scale = currentZoomScale;
    const pan = currentPanOffset;
    const centerX = metrics.width / 2;
    const centerY = metrics.height / 2;
    const unscaledX = (localX - centerX - pan.x) / scale + centerX;
    const unscaledY = (localY - centerY - pan.y) / scale + centerY;
    return {
      normX: clamp(unscaledX / metrics.width, 0, 1),
      normY: clamp(unscaledY / metrics.height, 0, 1),
      localX,
      localY,
    };
  }

  function releaseAllHeldInputs(streamOverride?: DuplexStream | null): void {
    clearPendingPointerMove();
    imeComposing = false;
    suppressedImeKeyTokens.clear();

    const stream = streamOverride ?? activeStream;
    const heldKeys = [...pressedKeys.values()].reverse();
    pressedKeys.clear();

    const heldButtons = [...pressedMouseButtons.entries()].reverse();
    pressedMouseButtons.clear();
    downClickCounts.clear();

    if (!stream) return;

    for (const held of heldKeys) {
      void stream
        .sendJson({
          type: "key",
          action: "up",
          key: held.key,
          code: held.code,
          text: "",
          modifiers: 0,
          windowsVirtualKeyCode: held.windowsVirtualKeyCode,
        })
        .catch(() => undefined);
    }

    const frame = currentDrawnFrame;
    if (!frame) return;
    for (const [button, pos] of heldButtons) {
      void stream
        .sendJson({
          type: "pointer",
          action: "up",
          x: pos.x,
          y: pos.y,
          sequence: frame.sequence,
          button,
          clickCount: 1,
          deltaX: 0,
          deltaY: 0,
          modifiers: 0,
        })
        .catch(() => undefined);
    }
  }

  function sendDesktopPointerMove(move: PendingMouseMove): void {
    const stream = activeStream;
    if (!stream || !currentTakeoverActive) return;
    lastPointerMoveSentAt = Date.now();
    void stream
      .sendJson({
        type: "pointer",
        action: "move",
        x: move.x,
        y: move.y,
        sequence: move.sequence,
        button: move.button,
        clickCount: 1,
        deltaX: 0,
        deltaY: 0,
        modifiers: move.modifiers,
      })
      .catch(() => undefined);
  }

  function sendPointerClick(clientX: number, clientY: number, button: "left" | "right"): void {
    const stream = activeStream;
    const current = currentDrawnFrame;
    if (!stream || !current || !currentTakeoverActive) return;
    const { normX, normY, localX, localY } = toNormalizedPoint(clientX, clientY);
    if (button === "right") {
      lastContextClickPos = { x: localX, y: localY };
    }
    triggerRipple(localX, localY);
    const sequence = current.sequence;
    void stream.sendJson({
      type: "pointer",
      action: "move",
      x: normX,
      y: normY,
      sequence,
      button,
      clickCount: 1,
      deltaX: 0,
      deltaY: 0,
      modifiers: 0,
    });
    void stream.sendJson({
      type: "pointer",
      action: "down",
      x: normX,
      y: normY,
      sequence,
      button,
      clickCount: 1,
      deltaX: 0,
      deltaY: 0,
      modifiers: 0,
    });
    void stream.sendJson({
      type: "pointer",
      action: "up",
      x: normX,
      y: normY,
      sequence,
      button,
      clickCount: 1,
      deltaX: 0,
      deltaY: 0,
      modifiers: 0,
    });
  }

  function pointerIdOf(event: PointerEvent): number {
    return typeof event.pointerId === "number" ? event.pointerId : 0;
  }

  function resolveDesktopClickCount(event: PointerEvent, button: "left" | "middle" | "right"): number {
    if (typeof event.detail === "number" && event.detail >= 1) {
      return clamp(Math.floor(event.detail), 1, 3);
    }
    const now = Date.now();
    const withinTime = now - lastMouseClick.time <= DOUBLE_CLICK_MS;
    const withinDist =
      Math.hypot(event.clientX - lastMouseClick.x, event.clientY - lastMouseClick.y) <= DOUBLE_CLICK_DISTANCE_PX;
    const nextCount =
      lastMouseClick.button === button && withinTime && withinDist ? Math.min(3, lastMouseClick.count + 1) : 1;
    lastMouseClick = { button, time: now, x: event.clientX, y: event.clientY, count: nextCount };
    return nextCount;
  }

  function handlePointerDown(event: PointerEvent): void {
    setContextMenu(null);
    setShortcutsHelpOpen(false);
    stageRef?.focus?.({ preventScroll: true });

    if (isDesktopPointer(event)) {
      const stream = activeStream;
      const frame = currentDrawnFrame;
      if (!stream || !frame || !currentTakeoverActive) return;
      const button = mouseButtonName(event.button);
      if (!button) return;
      if (button === "middle" || button === "right") {
        event.preventDefault();
      }
      clearPendingPointerMove();
      const { normX, normY, localX, localY } = toNormalizedPoint(event.clientX, event.clientY);
      const clickCount = resolveDesktopClickCount(event, button);
      downClickCounts.set(button, clickCount);
      pressedMouseButtons.set(button, { x: normX, y: normY });
      if (button === "right") {
        lastContextClickPos = { x: localX, y: localY };
      }
      try {
        stageRef?.setPointerCapture?.(pointerIdOf(event));
      } catch {
        // Synthetic test events may not have an active pointer capture target.
      }
      void stream
        .sendJson({
          type: "pointer",
          action: "down",
          x: normX,
          y: normY,
          sequence: frame.sequence,
          button,
          clickCount,
          deltaX: 0,
          deltaY: 0,
          modifiers: computeCdpModifiers(event),
        })
        .catch(() => undefined);
      return;
    }

    const id = pointerIdOf(event);
    try {
      stageRef?.setPointerCapture?.(id);
    } catch {
      // Ignore pointer capture errors on synthetic events.
    }
    pointers.set(id, {
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
    });

    if (pointers.size === 2) {
      clearLongPressTimer();
      gestureKind = "pinch";
      const [first, second] = [...pointers.values()];
      if (!first || !second) return;
      pinchStartDistance = Math.max(1, Math.hypot(second.x - first.x, second.y - first.y));
      pinchStartScale = currentZoomScale;
      pinchStartMid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
      pinchStartPan = { ...currentPanOffset };
      return;
    }

    if (pointers.size === 1) {
      gestureKind = "tap";
      panDragAnchor = { x: event.clientX, y: event.clientY };
      panOrigin = { ...currentPanOffset };
      clearLongPressTimer();
      const downX = event.clientX;
      const downY = event.clientY;
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        if (pointers.size !== 1 || gestureKind !== "tap") return;
        gestureKind = "longpress";
        sendPointerClick(downX, downY, "right");
      }, LONG_PRESS_DELAY_MS);
    }
  }

  function handlePointerMove(event: PointerEvent): void {
    if (isDesktopPointer(event)) {
      const frame = currentDrawnFrame;
      if (!activeStream || !frame || !currentTakeoverActive) return;
      const { normX, normY } = toNormalizedPoint(event.clientX, event.clientY);
      let activeButton: "left" | "middle" | "right" = "left";
      for (const btn of pressedMouseButtons.keys()) {
        pressedMouseButtons.set(btn, { x: normX, y: normY });
        activeButton = btn;
      }
      const nextMove: PendingMouseMove = {
        x: normX,
        y: normY,
        sequence: frame.sequence,
        button: activeButton,
        modifiers: computeCdpModifiers(event),
      };
      const elapsed = Date.now() - lastPointerMoveSentAt;
      if (elapsed >= POINTER_MOVE_THROTTLE_MS) {
        clearPendingPointerMove();
        sendDesktopPointerMove(nextMove);
      } else {
        pendingPointerMove = nextMove;
        if (pointerMoveTimer === null) {
          pointerMoveTimer = setTimeout(() => {
            pointerMoveTimer = null;
            const queued = pendingPointerMove;
            pendingPointerMove = null;
            if (queued) sendDesktopPointerMove(queued);
          }, POINTER_MOVE_THROTTLE_MS - elapsed);
        }
      }
      return;
    }

    const tracked = pointers.get(pointerIdOf(event));
    if (!tracked) return;
    tracked.x = event.clientX;
    tracked.y = event.clientY;

    if (pointers.size === 2) {
      clearLongPressTimer();
      gestureKind = "pinch";
      const [first, second] = [...pointers.values()];
      if (!first || !second) return;
      const distance = Math.max(1, Math.hypot(second.x - first.x, second.y - first.y));
      const rawScale = clamp(pinchStartScale * (distance / pinchStartDistance), MIN_ZOOM, MAX_ZOOM);
      if (rawScale <= 1.02) {
        syncStageTransform(1, { x: 0, y: 0 });
        return;
      }
      const midX = (first.x + second.x) / 2;
      const midY = (first.y + second.y) / 2;
      const metrics = stageMetrics();
      const maxPanX = ((rawScale - 1) * metrics.width) / 2;
      const maxPanY = ((rawScale - 1) * metrics.height) / 2;
      const nextPan = {
        x: clamp(pinchStartPan.x + (midX - pinchStartMid.x), -maxPanX, maxPanX),
        y: clamp(pinchStartPan.y + (midY - pinchStartMid.y), -maxPanY, maxPanY),
      };
      syncStageTransform(rawScale, nextPan);
      return;
    }

    if (pointers.size === 1) {
      const moved = Math.hypot(tracked.x - tracked.startX, tracked.y - tracked.startY);
      if (moved >= TAP_MOVE_SLOP_PX) {
        clearLongPressTimer();
      }
      const currentScale = currentZoomScale;
      if (currentScale > 1 && gestureKind !== "longpress" && moved >= PAN_START_SLOP_PX) {
        gestureKind = "pan";
        const metrics = stageMetrics();
        const maxPanX = ((currentScale - 1) * metrics.width) / 2;
        const maxPanY = ((currentScale - 1) * metrics.height) / 2;
        const nextPan = {
          x: clamp(panOrigin.x + (event.clientX - panDragAnchor.x), -maxPanX, maxPanX),
          y: clamp(panOrigin.y + (event.clientY - panDragAnchor.y), -maxPanY, maxPanY),
        };
        syncStageTransform(currentScale, nextPan);
      }
    }
  }

  function handlePointerUp(event: PointerEvent): void {
    if (isDesktopPointer(event)) {
      const button = mouseButtonName(event.button);
      if (!button) return;
      clearPendingPointerMove();
      pressedMouseButtons.delete(button);
      const clickCount = downClickCounts.get(button) ?? clamp(event.detail || 1, 1, 3);
      downClickCounts.delete(button);
      const stream = activeStream;
      const frame = currentDrawnFrame;
      if (!stream || !frame || !currentTakeoverActive) return;
      const { normX, normY } = toNormalizedPoint(event.clientX, event.clientY);
      void stream
        .sendJson({
          type: "pointer",
          action: "up",
          x: normX,
          y: normY,
          sequence: frame.sequence,
          button,
          clickCount,
          deltaX: 0,
          deltaY: 0,
          modifiers: computeCdpModifiers(event),
        })
        .catch(() => undefined);
      return;
    }

    clearLongPressTimer();
    const wasTracked = pointers.delete(pointerIdOf(event));
    if (!wasTracked) return;

    if (pointers.size === 0) {
      const completedKind = gestureKind;
      gestureKind = "tap";
      if (completedKind === "tap") {
        sendPointerClick(event.clientX, event.clientY, "left");
      }
    } else if (pointers.size === 1) {
      const remaining = [...pointers.values()][0];
      if (remaining) {
        panDragAnchor = { x: remaining.x, y: remaining.y };
        panOrigin = { ...currentPanOffset };
      }
    }
  }

  function handlePointerCancel(event: PointerEvent): void {
    if (isDesktopPointer(event)) {
      releaseAllHeldInputs();
      return;
    }
    clearLongPressTimer();
    pointers.delete(pointerIdOf(event));
    if (pointers.size === 0) {
      gestureKind = "tap";
    }
  }

  function handleWheel(event: WheelEvent): void {
    const stream = activeStream;
    const frame = currentDrawnFrame;
    if (!stream || !frame || !currentTakeoverActive) return;
    event.preventDefault();
    setContextMenu(null);
    const { normX, normY } = toNormalizedPoint(event.clientX, event.clientY);
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stageMetrics().height : 1;
    const deltaX = clamp(Math.round(event.deltaX * scale), -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA);
    const deltaY = clamp(Math.round(event.deltaY * scale), -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA);
    void stream
      .sendJson({
        type: "pointer",
        action: "wheel",
        x: normX,
        y: normY,
        sequence: frame.sequence,
        button: "left",
        clickCount: 1,
        deltaX,
        deltaY,
        modifiers: computeCdpModifiers(event),
      })
      .catch(() => undefined);
  }

  function handleCompositionStart(): void {
    imeComposing = true;
  }

  function handleCompositionUpdate(): void {
    imeComposing = true;
  }

  function handleCompositionEnd(event: CompositionEvent): void {
    imeComposing = false;
    const committed = event.data ?? "";
    if (committed.length === 0 || !activeStream || !currentTakeoverActive) return;
    void activeStream.sendJson({ type: "insertText", text: committed }).catch(() => undefined);
  }

  function handleStageKeyDown(event: KeyboardEvent): void {
    if (contextMenu() && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setContextMenu(null);
      return;
    }
    const stream = activeStream;
    if (!stream || !currentTakeoverActive) return;

    if (imeComposing || isImeComposingEvent(event)) {
      const token = event.code || event.key;
      if (token) suppressedImeKeyTokens.add(token);
      return;
    }

    const clipboardAction = detectClipboardShortcut(event);
    if (clipboardAction === "paste") {
      // Allow the browser to fire a trusted DOM `paste` event carrying `event.clipboardData`.
      return;
    }
    if (clipboardAction === "copy" || clipboardAction === "cut") {
      event.preventDefault();
      pendingCut = clipboardAction === "cut";
      void stream.sendJson({ type: "copy" }).catch(() => undefined);
      return;
    }

    event.preventDefault();
    const mapped = mapKeyboardEventToCdpKey(event);
    const keyToken = mapped.code || mapped.key;
    if (keyToken) {
      suppressedImeKeyTokens.delete(keyToken);
      pressedKeys.set(keyToken, mapped);
    }

    void stream
      .sendJson({
        type: "key",
        action: "down",
        key: mapped.key,
        code: mapped.code,
        text: mapped.text,
        modifiers: mapped.modifiers,
        windowsVirtualKeyCode: mapped.windowsVirtualKeyCode,
      })
      .catch(() => undefined);

    if (mapped.key.length === 1 && mapped.text.length > 0 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      void stream
        .sendJson({
          type: "key",
          action: "char",
          key: mapped.key,
          code: mapped.code,
          text: mapped.text,
          modifiers: mapped.modifiers,
          windowsVirtualKeyCode: mapped.windowsVirtualKeyCode,
        })
        .catch(() => undefined);
    }
  }

  function handleStageKeyUp(event: KeyboardEvent): void {
    const stream = activeStream;
    if (!stream || !currentTakeoverActive) return;
    if (imeComposing || isImeComposingEvent(event)) return;

    const mapped = mapKeyboardEventToCdpKey(event);
    const keyToken = mapped.code || mapped.key;
    if (keyToken && suppressedImeKeyTokens.delete(keyToken) && !pressedKeys.has(keyToken)) {
      return;
    }
    event.preventDefault();
    if (keyToken) {
      pressedKeys.delete(keyToken);
    }
    void stream
      .sendJson({
        type: "key",
        action: "up",
        key: mapped.key,
        code: mapped.code,
        text: "",
        modifiers: mapped.modifiers,
        windowsVirtualKeyCode: mapped.windowsVirtualKeyCode,
      })
      .catch(() => undefined);
  }

  function handleStagePaste(event: ClipboardEvent): void {
    if (handledPasteEvents.has(event)) return;
    const stream = activeStream;
    if (!stream || !currentTakeoverActive) return;
    handledPasteEvents.add(event);
    event.preventDefault();
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (text.length === 0) return;
    void stream.sendJson({ type: "paste", text }).catch(() => undefined);
  }

  function handleContextMenuAction(item: BrowserViewContextMenuItem): void {
    const menu = contextMenu();
    setContextMenu(null);
    stageRef?.focus?.({ preventScroll: true });

    if (item === "copy") {
      if (!activeStream || !currentTakeoverActive) return;
      pendingCut = false;
      void activeStream.sendJson({ type: "copy" }).catch(() => undefined);
      return;
    }
    if (item === "cut") {
      if (!activeStream || !currentTakeoverActive) return;
      pendingCut = true;
      void activeStream.sendJson({ type: "copy" }).catch(() => undefined);
      return;
    }
    if (item === "paste") {
      showFeedback(t("phonePwa.browser.pasteHint"), "info");
      return;
    }
    if (item === "select-all") {
      if (!activeStream || !currentTakeoverActive) return;
      void activeStream
        .sendJson({
          type: "key",
          action: "down",
          key: "a",
          code: "KeyA",
          text: "",
          modifiers: CDP_MODIFIER_CTRL,
          windowsVirtualKeyCode: 65,
        })
        .catch(() => undefined);
      void activeStream
        .sendJson({
          type: "key",
          action: "up",
          key: "a",
          code: "KeyA",
          text: "",
          modifiers: 0,
          windowsVirtualKeyCode: 65,
        })
        .catch(() => undefined);
      return;
    }
    if (item === "copy-link" && menu?.link) {
      void writeTextToClipboard(menu.link).then((wrote) => {
        if (wrote) showFeedback(t("phonePwa.browser.copiedToast"), "info");
      });
      return;
    }
    if (item === "copy-image-address" && menu?.image) {
      void writeTextToClipboard(menu.image).then((wrote) => {
        if (wrote) showFeedback(t("phonePwa.browser.copiedToast"), "info");
      });
    }
  }

  function contextMenuItemLabel(item: BrowserViewContextMenuItem): string {
    switch (item) {
      case "copy":
        return t("phonePwa.browser.contextCopy");
      case "cut":
        return t("phonePwa.browser.contextCut");
      case "paste":
        return t("phonePwa.browser.contextPaste");
      case "select-all":
        return t("phonePwa.browser.contextSelectAll");
      case "copy-link":
        return t("phonePwa.browser.contextCopyLink");
      case "copy-image-address":
        return t("phonePwa.browser.contextCopyImage");
    }
  }

  function handleQualityChange(next: string): void {
    if (next !== "auto" && next !== "smooth" && next !== "hd") return;
    setQuality(next);
    void activeStream?.sendJson({ type: "quality", mode: next }).catch(() => undefined);
  }

  function handleToggleTakeover(): void {
    const tabId = props.tabId;
    const next = !currentTakeoverActive;
    if (!next) {
      releaseAllHeldInputs();
      setContextMenu(null);
      setRemoteCursor("default");
      updateTextDraft("");
    }
    updateTakeoverActive(next);
    if (tabId) {
      void props.onTakeoverChange?.(tabId, next);
    }
    void activeStream?.sendJson({ type: "takeover", active: next }).catch(() => undefined);
  }

  function handleBack(): void {
    const tabId = props.tabId;
    if (tabId) {
      void props.onNavigateBack?.(tabId);
    }
    void activeStream?.sendJson({ type: "navigate", direction: "back" }).catch(() => undefined);
  }

  function handleForward(): void {
    const tabId = props.tabId;
    if (tabId) {
      void props.onNavigateForward?.(tabId);
    }
    void activeStream?.sendJson({ type: "navigate", direction: "forward" }).catch(() => undefined);
  }

  function handleReload(): void {
    const tabId = props.tabId;
    if (tabId) {
      void props.onReload?.(tabId);
    }
    void activeStream?.sendJson({ type: "reload" }).catch(() => undefined);
  }

  function handleToggleFullscreen(): void {
    const next = !fullscreen();
    setFullscreen(next);
    if (typeof document === "undefined") return;
    if (next) {
      if (modalRef && typeof modalRef.requestFullscreen === "function" && !document.fullscreenElement) {
        void modalRef.requestFullscreen().catch(() => undefined);
      }
    } else if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
      void document.exitFullscreen().catch(() => undefined);
    }
  }

  function handleSendText(event: SubmitEvent): void {
    event.preventDefault();
    const value = currentTextDraft;
    updateTextDraft("");
    if (!value || !currentTakeoverActive || !activeStream) return;
    void activeStream.sendJson({ type: "paste", text: value }).catch(() => undefined);
  }

  function closeModal(): void {
    releaseAllHeldInputs();
    setContextMenu(null);
    setShortcutsHelpOpen(false);
    setFullscreen(false);
    setRemoteCursor("default");
    updateTextDraft("");
    setPasswordMode(false);
    if (
      typeof document !== "undefined" &&
      document.fullscreenElement &&
      typeof document.exitFullscreen === "function"
    ) {
      void document.exitFullscreen().catch(() => undefined);
    }
    props.onClose();
  }

  createEffect(
    () => ({ open: props.open, tabId: props.tabId }),
    ({ open, tabId }) => {
      if (!open || !tabId) {
        releaseAllHeldInputs();
        activeStream = null;
        updateTextDraft("");
        currentDrawnFrame = null;
        setContextMenu(null);
        setShortcutsHelpOpen(false);
        setRemoteCursor("default");
        setFeedback(null);
        clearFeedbackTimer();
        syncStageTransform(1, { x: 0, y: 0 });
        return;
      }

      let cancelled = false;
      const abortController = new AbortController();
      let decoding: Promise<void> | null = null;
      let latestPendingFrame: BrowserViewFrame | null = null;

      setStreamStatus("connecting");
      setRemoteCursor("default");
      setContextMenu(null);
      currentDrawnFrame = null;
      syncStageTransform(1, { x: 0, y: 0 });

      const onWindowBlur = (): void => {
        releaseAllHeldInputs();
        setContextMenu(null);
      };
      const onVisibilityChange = (): void => {
        if (document.hidden) {
          releaseAllHeldInputs();
          setContextMenu(null);
        }
      };
      const onDocumentPaste = (event: ClipboardEvent): void => {
        if (!stageRef) return;
        if (document.activeElement !== stageRef && event.target !== stageRef) return;
        handleStagePaste(event);
      };
      const onFullscreenChange = (): void => {
        if (!document.fullscreenElement) {
          setFullscreen(false);
        }
      };

      if (typeof window !== "undefined") {
        window.addEventListener("blur", onWindowBlur);
      }
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVisibilityChange);
        document.addEventListener("paste", onDocumentPaste, true);
        document.addEventListener("fullscreenchange", onFullscreenChange);
      }

      const drawAndAck = async (frame: BrowserViewFrame, stream: DuplexStream): Promise<void> => {
        const blob = new Blob([new Uint8Array(frame.image)], { type: "image/jpeg" });
        const bitmap = await createImageBitmap(blob);
        if (cancelled) {
          bitmap.close();
          return;
        }
        const canvas = canvasRef;
        if (canvas) {
          if (canvas.width !== frame.width || canvas.height !== frame.height) {
            canvas.width = frame.width;
            canvas.height = frame.height;
          }
          const ctx = canvas.getContext("2d");
          ctx?.drawImage(bitmap, 0, 0, frame.width, frame.height);
        }
        bitmap.close();
        currentDrawnFrame = { sequence: frame.sequence, width: frame.width, height: frame.height };
        setStreamStatus("live");
        await stream.sendJson({ type: "ack", sequence: frame.sequence }).catch(() => undefined);
      };

      const enqueueFrame = (frame: BrowserViewFrame, stream: DuplexStream): void => {
        if (decoding) {
          latestPendingFrame = frame;
          return;
        }
        const run = (async () => {
          let current: BrowserViewFrame | null = frame;
          while (current && !cancelled) {
            const target = current;
            current = null;
            await drawAndAck(target, stream);
            if (latestPendingFrame) {
              current = latestPendingFrame;
              latestPendingFrame = null;
            }
          }
        })().finally(() => {
          decoding = null;
        });
        decoding = run;
      };

      const streamPath = buildBrowserStreamPath(tabId, quality(), currentTakeoverActive);
      void props
        .openDuplexStream(streamPath, { signal: abortController.signal })
        .then(async (stream) => {
          if (cancelled) {
            stream.close();
            return;
          }
          activeStream = stream;
          for (;;) {
            const incoming = await stream.receive();
            if (!incoming || cancelled) break;
            if (incoming.type === DUPLEX_FRAME_TYPE.binary) {
              const decoded = decodeBrowserViewFrame(incoming.data);
              enqueueFrame(decoded, stream);
            } else if (incoming.type === DUPLEX_FRAME_TYPE.json) {
              let hostMsg: ReturnType<typeof decodeBrowserViewHostMessage>;
              try {
                hostMsg = decodeBrowserViewHostMessage(incoming.text);
              } catch {
                continue;
              }
              if (!hostMsg) continue;
              if (hostMsg.type === "cursor") {
                setRemoteCursor(hostMsg.cursor);
              } else if (hostMsg.type === "context-menu") {
                if (hostMsg.items.length === 0) {
                  setContextMenu(null);
                } else {
                  const metrics = stageMetrics();
                  const menuW = 200;
                  const menuH = Math.max(44, hostMsg.items.length * 36 + 16);
                  openContextMenuAt({
                    items: hostMsg.items,
                    ...(hostMsg.link !== undefined ? { link: hostMsg.link } : {}),
                    ...(hostMsg.image !== undefined ? { image: hostMsg.image } : {}),
                    x: clamp(lastContextClickPos.x, 8, Math.max(8, metrics.width - menuW)),
                    y: clamp(lastContextClickPos.y, 8, Math.max(8, metrics.height - menuH)),
                  });
                }
              } else if (hostMsg.type === "copied") {
                const shouldCut = pendingCut;
                pendingCut = false;
                if (hostMsg.text.length > 0) {
                  void writeTextToClipboard(hostMsg.text).then((wrote) => {
                    if (cancelled) return;
                    if (wrote) {
                      showFeedback(t("phonePwa.browser.copiedToast"), "info");
                      if (shouldCut && activeStream && currentTakeoverActive) {
                        void activeStream.sendJson({ type: "cut", text: hostMsg.text }).catch(() => undefined);
                      }
                    }
                  });
                }
              } else if (hostMsg.type === "copyTooLarge") {
                pendingCut = false;
                showFeedback(t("phonePwa.browser.copyTooLarge"), "warning");
              }
            }
          }
          if (!cancelled) {
            setStreamStatus("ended");
          }
        })
        .catch(() => {
          if (!cancelled) {
            setStreamStatus("ended");
          }
        });

      return () => {
        cancelled = true;
        if (typeof window !== "undefined") {
          window.removeEventListener("blur", onWindowBlur);
        }
        if (typeof document !== "undefined") {
          document.removeEventListener("visibilitychange", onVisibilityChange);
          document.removeEventListener("paste", onDocumentPaste, true);
          document.removeEventListener("fullscreenchange", onFullscreenChange);
        }
        clearLongPressTimer();
        clearPendingPointerMove();
        clearFeedbackTimer();
        if (rippleTimer !== null) {
          clearTimeout(rippleTimer);
          rippleTimer = null;
        }
        const current = activeStream;
        releaseAllHeldInputs(current);
        pointers.clear();
        pendingCut = false;
        setContextMenu(null);
        updateTextDraft("");
        abortController.abort();
        activeStream = null;
        current?.close();
      };
    },
  );

  return (
    <Dialog.Root
      open={props.open && props.tabId !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) closeModal();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content
          ref={modalRef}
          class="phone-browser-modal"
          data-fullscreen={fullscreen() ? "true" : "false"}
          onEscapeKeyDown={(event) => {
            if (contextMenu()) {
              event.preventDefault();
              setContextMenu(null);
            } else if (shortcutsHelpOpen()) {
              event.preventDefault();
              setShortcutsHelpOpen(false);
            } else if (
              typeof document !== "undefined" &&
              document.activeElement === stageRef &&
              currentTakeoverActive
            ) {
              event.preventDefault();
            }
          }}
        >
          <header class="phone-browser-header">
            <Dialog.Title class="phone-browser-title">{t("phonePwa.browser.title")}</Dialog.Title>
            <div class="phone-browser-header-actions">
              <Button
                type="button"
                variant={shortcutsHelpOpen() ? "secondary" : "ghost"}
                size="sm"
                class="phone-browser-header-btn"
                aria-label={t("phonePwa.browser.shortcutsHelp")}
                aria-expanded={shortcutsHelpOpen() ? "true" : "false"}
                onClick={() => setShortcutsHelpOpen((prev) => !prev)}
              >
                <CircleQuestionMark aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="phone-browser-header-btn phone-browser-fullscreen-btn"
                aria-label={fullscreen() ? t("phonePwa.browser.fullscreenExit") : t("phonePwa.browser.fullscreenEnter")}
                aria-pressed={fullscreen() ? "true" : "false"}
                onClick={handleToggleFullscreen}
              >
                <Show when={fullscreen()} fallback={<Maximize2 aria-hidden="true" />}>
                  <Minimize2 aria-hidden="true" />
                </Show>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="phone-browser-close-btn"
                aria-label={t("phonePwa.browser.close")}
                onClick={closeModal}
              >
                <X aria-hidden="true" />
              </Button>
            </div>
          </header>

          <Show when={shortcutsHelpOpen()}>
            <section class="phone-browser-shortcuts-panel" aria-label={t("phonePwa.browser.shortcutsHelp")}>
              <Text variant="body-sm">{t("phonePwa.browser.reservedShortcutsHint")}</Text>
              <Text variant="body-sm" tone="secondary">
                {t("phonePwa.browser.pasteHint")}
              </Text>
            </section>
          </Show>

          <div
            ref={stageRef}
            tabindex={0}
            role="application"
            class="phone-browser-stage"
            aria-label={t("phonePwa.browser.title")}
            style={{ cursor: takeoverActive() ? remoteCursor() : "default" }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onWheel={handleWheel}
            onKeyDown={handleStageKeyDown}
            onKeyUp={handleStageKeyUp}
            onCompositionStart={handleCompositionStart}
            onCompositionUpdate={handleCompositionUpdate}
            onCompositionEnd={handleCompositionEnd}
            onPaste={handleStagePaste}
            onBlur={() => releaseAllHeldInputs()}
            onContextMenu={(event) => event.preventDefault()}
          >
            <div ref={stageInnerRef} class="phone-browser-stage-inner">
              <canvas ref={canvasRef} class="phone-browser-canvas" />
            </div>

            <Show when={ripple()} keyed>
              {(_point) => <span ref={rippleElRef} class="phone-browser-ripple" aria-hidden="true" />}
            </Show>

            <Show when={contextMenu()} keyed>
              {(menu) => (
                <div
                  ref={contextMenuElRef}
                  class="phone-browser-context-menu"
                  onPointerDown={(event) => event.stopPropagation()}
                  onPointerUp={(event) => event.stopPropagation()}
                >
                  <For each={menu.items}>
                    {(item) => (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="phone-browser-context-item"
                        onClick={() => handleContextMenuAction(item)}
                      >
                        <Show when={item === "copy"}>
                          <Copy aria-hidden="true" />
                        </Show>
                        <Show when={item === "cut"}>
                          <Eraser aria-hidden="true" />
                        </Show>
                        <Show when={item === "paste"}>
                          <ClipboardPaste aria-hidden="true" />
                        </Show>
                        <Show when={item === "select-all"}>
                          <SquareCheck aria-hidden="true" />
                        </Show>
                        <Show when={item === "copy-link"}>
                          <Link2 aria-hidden="true" />
                        </Show>
                        <Show when={item === "copy-image-address"}>
                          <Image aria-hidden="true" />
                        </Show>
                        <span>{contextMenuItemLabel(item)}</span>
                      </Button>
                    )}
                  </For>
                </div>
              )}
            </Show>

            <Show when={feedback()} keyed>
              {(notice) => (
                <div class="phone-browser-feedback" data-tone={notice.tone} role="status" aria-live="polite">
                  <Text variant="body-sm">{notice.text}</Text>
                </div>
              )}
            </Show>

            <Show when={streamStatus() !== "live"}>
              <div class="phone-browser-status-overlay" role="status" aria-live="polite">
                <Show when={streamStatus() === "connecting"}>
                  <Spinner size="md" />
                </Show>
                <Text variant="body-sm">
                  {streamStatus() === "connecting" ? t("phonePwa.browser.connecting") : t("phonePwa.browser.ended")}
                </Text>
              </div>
            </Show>
          </div>

          <footer class="phone-browser-bottom-bar">
            <div class="phone-browser-toolbar">
              <div class="phone-browser-nav-group">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="phone-browser-icon-btn"
                  aria-label={t("phonePwa.browser.back")}
                  onClick={handleBack}
                >
                  <ArrowLeft aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="phone-browser-icon-btn"
                  aria-label={t("phonePwa.browser.forward")}
                  onClick={handleForward}
                >
                  <ArrowRight aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="phone-browser-icon-btn"
                  aria-label={t("phonePwa.browser.reload")}
                  onClick={handleReload}
                >
                  <RefreshCw aria-hidden="true" />
                </Button>
              </div>

              <SlidingTabs.Root value={quality()} onChange={handleQualityChange}>
                <SlidingTabs.List class="phone-browser-quality-tabs">
                  <SlidingTabs.Trigger value="auto" class="phone-browser-quality-tab">
                    {t("phonePwa.browser.qualityAuto")}
                  </SlidingTabs.Trigger>
                  <SlidingTabs.Trigger value="smooth" class="phone-browser-quality-tab">
                    {t("phonePwa.browser.qualitySmooth")}
                  </SlidingTabs.Trigger>
                  <SlidingTabs.Trigger value="hd" class="phone-browser-quality-tab">
                    {t("phonePwa.browser.qualityHd")}
                  </SlidingTabs.Trigger>
                </SlidingTabs.List>
              </SlidingTabs.Root>

              <Button
                type="button"
                variant="outline"
                size="sm"
                class="phone-browser-takeover-btn"
                data-active={takeoverActive() ? "true" : "false"}
                aria-pressed={takeoverActive() ? "true" : "false"}
                onClick={handleToggleTakeover}
              >
                <Show when={takeoverActive()} fallback={<Eye aria-hidden="true" />}>
                  <Hand aria-hidden="true" />
                </Show>
                <span>
                  {takeoverActive() ? t("phonePwa.browser.takeoverActive") : t("phonePwa.browser.takeoverViewOnly")}
                </span>
              </Button>
            </div>

            <form class="phone-browser-input-row" autocomplete="off" onSubmit={handleSendText}>
              <Button
                type="button"
                variant={passwordMode() ? "secondary" : "ghost"}
                size="sm"
                class="phone-browser-icon-btn"
                aria-label={t("phonePwa.browser.passwordToggle")}
                aria-pressed={passwordMode() ? "true" : "false"}
                onClick={() => setPasswordMode((prev) => !prev)}
              >
                <KeyRound aria-hidden="true" />
              </Button>

              <Input
                type={passwordMode() ? "password" : "text"}
                class="phone-browser-text-input"
                autocomplete="off"
                autocorrect="off"
                autocapitalize="off"
                spellcheck={false}
                disabled={!takeoverActive()}
                value={textDraft()}
                placeholder={
                  passwordMode() ? t("phonePwa.browser.passwordPlaceholder") : t("phonePwa.browser.inputPlaceholder")
                }
                aria-label={
                  passwordMode() ? t("phonePwa.browser.passwordPlaceholder") : t("phonePwa.browser.inputPlaceholder")
                }
                onValueChange={updateTextDraft}
              />

              <Button
                type="submit"
                size="sm"
                class="phone-browser-send-btn"
                disabled={!takeoverActive() || textDraft().length === 0}
              >
                <Send aria-hidden="true" />
                <span>{t("phonePwa.browser.sendText")}</span>
              </Button>
            </form>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
