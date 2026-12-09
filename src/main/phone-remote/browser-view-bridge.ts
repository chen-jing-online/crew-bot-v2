import { IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import { Socket } from "node:net";
import { dirname, join } from "node:path";
import { Duplex } from "node:stream";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import {
  BROWSER_VIEW_FRAME_ACK_QUERY,
  type BrowserViewInput,
  type BrowserViewSessionResponse,
  browserViewStreamSessionId,
  decodeBrowserViewInputValue,
  encodeBrowserViewInput,
} from "@crewbot/contracts/team-protocol/browser-view-v1";
import { type AppTranslate, type TranslatedLocale, translateFor } from "@crewbot/i18n";
import { createCrewBotLogger } from "@crewbot/logging";
import { DUPLEX_FRAME_TYPE, type DuplexStream } from "@crewbot/phone-e2e";
import { Effect } from "effect";
import type * as Ws from "ws";
import type { BrowserScreencastFrame, BrowserViewportInput } from "../../backend/browser-cdp";
import type { BrowserOperationError } from "../../backend/browser-effects";
import type { BrowserHost, BrowserUserControlHolder } from "../../backend/browser-host";
import { BrowserViewGateway } from "../browser-view-gateway";
import { rawDataBytes, rawDataText } from "../ws-raw-data";
import type { PhoneBrowserViewBridgeMount } from "./phone-remote-service";
import {
  formatBrowserSessionAuditRecord,
  type PhoneBrowserSessionAuditRecord,
  redactPhoneRemoteLogData,
} from "./privacy-redact";

const logger = createCrewBotLogger("phone-browser-bridge");
const requireModule = createRequire(import.meta.url);
const wsModule: typeof Ws = requireModule(join(dirname(requireModule.resolve("ws/package.json")), "index.js"));

/** Smooth interactive JPEG quality (~45). */
export const PHONE_BROWSER_QUALITY_SMOOTH = 45;

/** High-definition crisp JPEG quality (~85). */
export const PHONE_BROWSER_QUALITY_HD = 85;

/** Duration (ms) in `auto` mode that quality stays at ~45 upon user input. */
export const PHONE_BROWSER_AUTO_SMOOTH_WINDOW_MS = 600;

/** Idle delay (ms) after the smooth window in `auto` mode before emitting 1 crisp ~85 still frame. */
export const PHONE_BROWSER_AUTO_IDLE_STILL_MS = 300;

export type PhoneBrowserQualityMode = "auto" | "smooth" | "hd";

export interface PhoneBrowserHostPort {
  readonly startView: BrowserHost["startView"];
  readonly dispatchViewInput: BrowserHost["dispatchViewInput"];
  readonly copyViewSelection: BrowserHost["copyViewSelection"];
  readonly takeUserControl?: (
    tabId: string,
    holder: BrowserUserControlHolder,
  ) => Effect.Effect<void, BrowserOperationError>;
  readonly releaseUserControl?: (tabId: string) => void;
  readonly navigate?: (tabId: string, direction: "back" | "forward") => Effect.Effect<void, BrowserOperationError>;
  readonly reload?: (tabId: string) => Effect.Effect<void, BrowserOperationError>;
  readonly reencodeFrameJpeg?: (frame: BrowserScreencastFrame, quality: number) => Uint8Array;
  readonly captureStillFrame?: (
    tabId: string,
    quality: number,
  ) => Promise<Omit<BrowserScreencastFrame, "sequence"> | null>;
}

export interface PhoneBrowserTakeoverTerminatedEvent {
  readonly message: string;
  readonly messageKey: "phoneRemote.browserTakeoverRevoked";
  readonly tabId: string;
  readonly audit: PhoneBrowserSessionAuditRecord;
}

export interface PhoneBrowserViewBridgeOptions {
  readonly browser: PhoneBrowserHostPort;
  readonly getTranslate?: () => AppTranslate;
  readonly locale?: TranslatedLocale;
  readonly onTakeoverTerminated?: (event: PhoneBrowserTakeoverTerminatedEvent) => void;
  readonly onSessionAudit?: (audit: PhoneBrowserSessionAuditRecord) => void;
  readonly maxSessions?: number;
  readonly autoSmoothWindowMs?: number;
  readonly autoIdleStillMs?: number;
  readonly now?: () => number;
}

interface PressedKeyState {
  readonly key: string;
  readonly code: string;
  readonly modifiers: number;
  readonly windowsVirtualKeyCode?: number;
}

interface PressedButtonState {
  readonly button: "left" | "middle" | "right";
  readonly x: number;
  readonly y: number;
  readonly modifiers: number;
}

interface ActiveBridgeSession {
  readonly sessionId: string;
  readonly gatewaySessionId: string;
  readonly tabId: string;
  readonly deviceId: string;
  readonly startedAt: string;
  readonly stream: DuplexStream;
  readonly pressedKeys: Map<string, PressedKeyState>;
  readonly pressedButtons: Map<string, PressedButtonState>;
  readonly pendingClientMessages: string[];
  revoked: boolean;
  closed: boolean;
  holdingUserControl: boolean;
  inputCount: number;
  qualityMode: PhoneBrowserQualityMode;
  smoothUntilMs: number;
  smoothTimer: ReturnType<typeof setTimeout> | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  nextSequence: number;
  lastFrameSize: { width: number; height: number };
  lastRawFrame: BrowserScreencastFrame | null;
  emitGatewayFrame: ((frame: Omit<BrowserScreencastFrame, "sequence">) => void) | null;
  wsAdapter: DuplexGatewaySocketAdapter | null;
}

interface DuplexGatewaySocketAdapter {
  readonly readyState: number;
  readonly bufferedAmount: number;
  sendToGateway(text: string): void;
  close(code?: number, reason?: string): void;
}

interface ElectronNativeImageModule {
  readonly nativeImage?: {
    createFromBuffer(buffer: Buffer): {
      isEmpty(): boolean;
      toJPEG(quality: number): Buffer;
    };
  };
}

let cachedElectronImage: ElectronNativeImageModule["nativeImage"] | null | undefined;

function isElectronNativeImageModule(value: unknown): value is ElectronNativeImageModule {
  if (!isDynamicRecord(value)) return false;
  if (value.nativeImage === undefined) return true;
  return isDynamicRecord(value.nativeImage) && typeof value.nativeImage.createFromBuffer === "function";
}

function getElectronNativeImage(): ElectronNativeImageModule["nativeImage"] | null {
  if (cachedElectronImage !== undefined) return cachedElectronImage;
  if (!process.versions.electron) {
    cachedElectronImage = null;
    return null;
  }
  try {
    const mod = requireModule("electron");
    cachedElectronImage = isElectronNativeImageModule(mod) ? (mod.nativeImage ?? null) : null;
    return cachedElectronImage;
  } catch {
    cachedElectronImage = null;
    return null;
  }
}

function defaultReencodeJpeg(frame: BrowserScreencastFrame, quality: number): Uint8Array {
  const nativeImg = getElectronNativeImage();
  if (!nativeImg) return frame.image;
  try {
    const decoded = nativeImg.createFromBuffer(Buffer.from(frame.image));
    if (decoded.isEmpty()) return frame.image;
    const encoded = decoded.toJPEG(quality);
    return new Uint8Array(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  } catch {
    return frame.image;
  }
}

function createMemoryDuplexPair(): [Duplex, Duplex] {
  let peerA: Duplex | null = null;
  let peerB: Duplex | null = null;
  const sideA = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding, callback) {
      const copy = Buffer.from(chunk);
      process.nextTick(() => {
        process.nextTick(() => {
          if (peerB && !peerB.destroyed) peerB.push(copy);
        });
      });
      callback();
    },
    final(callback) {
      process.nextTick(() => {
        process.nextTick(() => {
          if (peerB && !peerB.destroyed) peerB.push(null);
        });
      });
      callback();
    },
    destroy(error, callback) {
      if (peerB && !peerB.destroyed) peerB.destroy();
      callback(error);
    },
  });
  const sideB = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding, callback) {
      const copy = Buffer.from(chunk);
      process.nextTick(() => {
        process.nextTick(() => {
          if (peerA && !peerA.destroyed) peerA.push(copy);
        });
      });
      callback();
    },
    final(callback) {
      process.nextTick(() => {
        process.nextTick(() => {
          if (peerA && !peerA.destroyed) peerA.push(null);
        });
      });
      callback();
    },
    destroy(error, callback) {
      if (peerA && !peerA.destroyed) peerA.destroy();
      callback(error);
    },
  });
  peerA = sideA;
  peerB = sideB;
  return [sideA, sideB];
}

function parseUpgradeHeaders(rawHead: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const lines = rawHead.split("\r\n");
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    headers[name] = headers[name] ? `${headers[name]}, ${value}` : value;
  }
  return headers;
}

/**
 * Thin ~80-line WebSocket-subset adapter bridging a single `DuplexStream` (`0x01` JSON <-> text,
 * `0x02` binary <-> raw `OBV1` JPEG frames with zero base64) into `BrowserViewGateway.handleUpgrade`.
 */
async function openGatewaySocketAdapter(options: {
  readonly gateway: BrowserViewGateway;
  readonly streamUrl: URL;
  readonly teamSessionId: string;
  readonly session: ActiveBridgeSession;
  readonly onGatewayClosed: () => void;
}): Promise<DuplexGatewaySocketAdapter> {
  const [clientSocket, serverSocket] = createMemoryDuplexPair();
  const pathAndQuery = `${options.streamUrl.pathname}${options.streamUrl.search}`;

  let headerBuffer = Buffer.alloc(0);
  const onUpgradeChunk = (chunk: Buffer): void => {
    headerBuffer = Buffer.concat([headerBuffer, chunk]);
    const headerEnd = headerBuffer.indexOf("\r\n\r\n");
    if (headerEnd === -1) return;
    serverSocket.off("data", onUpgradeChunk);

    const rawHeaderText = headerBuffer.subarray(0, headerEnd).toString("latin1");
    const remainingHead = headerBuffer.subarray(headerEnd + 4);
    const upgradeReq = new IncomingMessage(new Socket());
    upgradeReq.method = "GET";
    upgradeReq.url = pathAndQuery;
    upgradeReq.httpVersion = "1.1";
    upgradeReq.httpVersionMajor = 1;
    upgradeReq.httpVersionMinor = 1;
    upgradeReq.headers = parseUpgradeHeaders(rawHeaderText);

    options.gateway.handleUpgrade(upgradeReq, serverSocket, remainingHead, options.streamUrl);
  };
  serverSocket.on("data", onUpgradeChunk);

  const wsClient = new wsModule.WebSocket(`ws://crewbot.local${pathAndQuery}`, {
    createConnection: () => clientSocket,
    headers: {
      "x-crewbot-webrtc-session": options.teamSessionId,
    },
  });

  await new Promise<void>((resolveOpen, rejectOpen) => {
    const onOpen = (): void => {
      wsClient.off("error", onErr);
      wsClient.off("close", onEarlyClose);
      resolveOpen();
    };
    const onErr = (err: Error): void => {
      wsClient.off("open", onOpen);
      wsClient.off("close", onEarlyClose);
      rejectOpen(err);
    };
    const onEarlyClose = (code: number, reason: Buffer): void => {
      wsClient.off("open", onOpen);
      wsClient.off("error", onErr);
      rejectOpen(new Error(reason.toString("utf8") || `Gateway closed upgrade (${code})`));
    };
    wsClient.once("open", onOpen);
    wsClient.once("error", onErr);
    wsClient.once("close", onEarlyClose);
  });

  wsClient.on("message", (raw: Ws.RawData, isBinary: boolean) => {
    if (options.session.revoked || options.session.closed) return;
    if (isBinary) {
      const binaryFrame = rawDataBytes(raw);
      void options.session.stream.sendBinary(binaryFrame).catch(() => undefined);
      return;
    }
    const text = rawDataText(raw);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
      void options.session.stream.sendJson(parsed).catch(() => undefined);
    } catch {
      // Ignore malformed host message.
    }
  });

  wsClient.once("close", () => {
    options.onGatewayClosed();
  });
  wsClient.once("error", () => {
    options.onGatewayClosed();
  });

  return {
    get readyState(): number {
      return wsClient.readyState;
    },
    get bufferedAmount(): number {
      return wsClient.bufferedAmount;
    },
    sendToGateway(text: string): void {
      if (options.session.revoked || options.session.closed) return;
      if (wsClient.readyState === wsModule.WebSocket.OPEN) {
        wsClient.send(text);
      }
    },
    close(code = 1000, reason?: string): void {
      if (wsClient.readyState === wsModule.WebSocket.OPEN || wsClient.readyState === wsModule.WebSocket.CONNECTING) {
        try {
          wsClient.close(code, reason);
        } catch {
          wsClient.terminate();
        }
      }
    },
  };
}

function parseRouteTarget(rawPath: string): {
  readonly url: URL;
  readonly sessionIdFromRoute: string | null;
  readonly tabIdFromRoute: string | null;
} {
  const url = new URL(rawPath, "http://crewbot.local");
  const gatewaySessionId = browserViewStreamSessionId(url.pathname);
  if (gatewaySessionId) {
    return { url, sessionIdFromRoute: gatewaySessionId, tabIdFromRoute: null };
  }
  const phoneMatch = /^\/api\/phone-remote\/browser-view\/([^/]+)\/stream$/u.exec(url.pathname);
  if (phoneMatch?.[1]) {
    let decodedTabId = phoneMatch[1];
    try {
      decodedTabId = decodeURIComponent(phoneMatch[1]);
    } catch {
      // Keep raw segment if percent-decoding fails.
    }
    return { url, sessionIdFromRoute: null, tabIdFromRoute: decodedTabId };
  }
  return { url, sessionIdFromRoute: null, tabIdFromRoute: null };
}

function isQualityMode(value: unknown): value is PhoneBrowserQualityMode {
  return value === "auto" || value === "smooth" || value === "hd";
}

/**
 * Single-Yamux-stream live browser bridge mounting `BrowserViewGateway` over `DuplexStream`
 * with `auto | smooth | hd` adaptive JPEG quality and 5-step atomic revocation release.
 */
export class PhoneBrowserViewBridge implements PhoneBrowserViewBridgeMount {
  readonly #options: PhoneBrowserViewBridgeOptions;
  readonly #gateway: BrowserViewGateway;
  readonly #sessionsById = new Map<string, ActiveBridgeSession>();
  readonly #activeByTab = new Map<string, ActiveBridgeSession>();
  readonly #precreatedTabs = new Map<string, { tabId: string; deviceId: string; teamSessionId: string }>();
  readonly #autoSmoothWindowMs: number;
  readonly #autoIdleStillMs: number;
  readonly #now: () => number;

  constructor(options: PhoneBrowserViewBridgeOptions) {
    this.#options = options;
    this.#autoSmoothWindowMs = options.autoSmoothWindowMs ?? PHONE_BROWSER_AUTO_SMOOTH_WINDOW_MS;
    this.#autoIdleStillMs = options.autoIdleStillMs ?? PHONE_BROWSER_AUTO_IDLE_STILL_MS;
    this.#now = options.now ?? (() => Date.now());

    this.#gateway = new BrowserViewGateway({
      maxSessions: options.maxSessions,
      authenticate: (token) => (token ? { id: token } : null),
      browser: {
        startView: (tabId, onFrame, onEnded, viewOptions) => {
          const active = this.#activeByTab.get(tabId);
          return options.browser
            .startView(
              tabId,
              (rawFrame) => {
                const current = this.#activeByTab.get(tabId) ?? active;
                if (!current || current.revoked || current.closed) return;
                current.lastRawFrame = rawFrame;
                current.lastFrameSize = { width: rawFrame.width, height: rawFrame.height };
                const targetQuality = this.#targetQualityFor(current);
                const reencode = options.browser.reencodeFrameJpeg ?? defaultReencodeJpeg;
                const jpegBytes = reencode(rawFrame, targetQuality);
                if (current.revoked || current.closed) return;
                const seq = ++current.nextSequence;
                onFrame({
                  sequence: seq,
                  width: rawFrame.width,
                  height: rawFrame.height,
                  image: jpegBytes,
                });
              },
              onEnded,
              viewOptions,
            )
            .pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  const current = this.#activeByTab.get(tabId) ?? active;
                  if (!current) return;
                  current.emitGatewayFrame = (stillFrame) => {
                    if (current.revoked || current.closed) return;
                    const seq = ++current.nextSequence;
                    onFrame({
                      sequence: seq,
                      width: stillFrame.width,
                      height: stillFrame.height,
                      image: stillFrame.image,
                    });
                  };
                }),
              ),
            );
        },
        dispatchViewInput: (tabId, input, onContextMenu) => {
          const current = this.#activeByTab.get(tabId);
          if (current?.revoked) {
            return Effect.void;
          }
          return options.browser.dispatchViewInput(tabId, input, onContextMenu);
        },
        copyViewSelection: (tabId, max) => {
          const current = this.#activeByTab.get(tabId);
          if (current?.revoked) {
            return Effect.succeed("");
          }
          return options.browser.copyViewSelection(tabId, max);
        },
      },
    });
  }

  /** Pre-registers a `BrowserViewGateway` session for `/v1/browser/view/sessions` callers. */
  createSession(input: { tabId: string; deviceId: string }): BrowserViewSessionResponse {
    const teamSessionId = `phone-e2e-${input.deviceId}`;
    const created = this.#gateway.createSession({
      memberId: input.deviceId,
      teamSessionId,
      tabId: input.tabId,
    });
    this.#precreatedTabs.set(created.id, {
      tabId: input.tabId,
      deviceId: input.deviceId,
      teamSessionId,
    });
    return created;
  }

  async handleDuplexStream(path: string, stream: DuplexStream, deviceId: string): Promise<void> {
    const parsed = parseRouteTarget(path);
    let gatewaySessionId: string;
    let tabId: string;
    let teamSessionId: string;

    if (parsed.sessionIdFromRoute) {
      const precreated = this.#precreatedTabs.get(parsed.sessionIdFromRoute);
      if (precreated && precreated.deviceId === deviceId) {
        this.#precreatedTabs.delete(parsed.sessionIdFromRoute);
        gatewaySessionId = parsed.sessionIdFromRoute;
        tabId = precreated.tabId;
        teamSessionId = precreated.teamSessionId;
      } else {
        tabId = parsed.sessionIdFromRoute;
        teamSessionId = `phone-e2e-${deviceId}`;
        const created = this.#gateway.createSession({
          memberId: deviceId,
          teamSessionId,
          tabId,
        });
        gatewaySessionId = created.id;
      }
    } else if (parsed.tabIdFromRoute) {
      tabId = parsed.tabIdFromRoute;
      teamSessionId = `phone-e2e-${deviceId}`;
      const created = this.#gateway.createSession({
        memberId: deviceId,
        teamSessionId,
        tabId,
      });
      gatewaySessionId = created.id;
    } else {
      stream.abort(new Error("Unknown browser view duplex path"));
      return;
    }

    const gatewayUrl = new URL(`/v1/browser/view/sessions/${gatewaySessionId}/stream`, "http://crewbot.local");
    for (const [key, value] of parsed.url.searchParams.entries()) {
      gatewayUrl.searchParams.set(key, value);
    }
    if (!gatewayUrl.searchParams.has(BROWSER_VIEW_FRAME_ACK_QUERY)) {
      gatewayUrl.searchParams.set(BROWSER_VIEW_FRAME_ACK_QUERY, "1");
    }

    const initialQualityParam = parsed.url.searchParams.get("quality");
    const initialQuality: PhoneBrowserQualityMode = isQualityMode(initialQualityParam) ? initialQualityParam : "auto";
    const initialTakeover = parsed.url.searchParams.get("takeover") !== "0";

    const sessionState: ActiveBridgeSession = {
      sessionId: gatewaySessionId,
      gatewaySessionId,
      tabId,
      deviceId,
      startedAt: new Date(this.#now()).toISOString(),
      stream,
      pressedKeys: new Map(),
      pressedButtons: new Map(),
      pendingClientMessages: [],
      revoked: false,
      closed: false,
      holdingUserControl: false,
      inputCount: 0,
      qualityMode: initialQuality,
      smoothUntilMs: 0,
      smoothTimer: null,
      idleTimer: null,
      nextSequence: 0,
      lastFrameSize: { width: 0, height: 0 },
      lastRawFrame: null,
      emitGatewayFrame: null,
      wsAdapter: null,
    };

    this.#sessionsById.set(gatewaySessionId, sessionState);
    this.#activeByTab.set(tabId, sessionState);

    if (initialTakeover && this.#options.browser.takeUserControl) {
      await Effect.runPromise(
        this.#options.browser.takeUserControl(tabId, {
          kind: "member",
          memberId: deviceId,
          sessionId: gatewaySessionId,
        }),
      )
        .then(() => {
          if (!sessionState.revoked && !sessionState.closed) {
            sessionState.holdingUserControl = true;
          } else {
            this.#options.browser.releaseUserControl?.(tabId);
          }
        })
        .catch((error: unknown) => {
          logger.warn("Failed to acquire browser user control:", redactPhoneRemoteLogData(error));
        });
    }

    if (sessionState.revoked || sessionState.closed) {
      await this.#cleanupNormalClose(sessionState);
      return;
    }

    try {
      const adapter = await openGatewaySocketAdapter({
        gateway: this.#gateway,
        streamUrl: gatewayUrl,
        teamSessionId,
        session: sessionState,
        onGatewayClosed: () => {
          if (!sessionState.revoked && !sessionState.closed) {
            sessionState.stream.close();
          }
        },
      });
      sessionState.wsAdapter = adapter;

      for (;;) {
        const frame = await stream.receive();
        if (frame === null || sessionState.revoked || sessionState.closed) break;
        if (frame.type !== DUPLEX_FRAME_TYPE.json) continue;
        this.#handleClientJsonMessage(sessionState, frame.json);
      }
    } catch (error) {
      if (!sessionState.revoked) {
        logger.warn("Live browser duplex stream ended with error:", redactPhoneRemoteLogData(error));
      }
    } finally {
      if (!sessionState.revoked) {
        await this.#cleanupNormalClose(sessionState);
      }
    }
  }

  async revokeDeviceSessions(deviceId: string): Promise<void> {
    const targets: ActiveBridgeSession[] = [];
    for (const session of this.#sessionsById.values()) {
      if (session.deviceId === deviceId && !session.revoked) {
        // Step ① (same tick): synchronously mark every matching session revoked immediately.
        session.revoked = true;
        targets.push(session);
      }
    }
    await Promise.all(targets.map((session) => this.#executeAtomicRevocation(session)));
  }

  async revokeAllSessions(): Promise<void> {
    const targets: ActiveBridgeSession[] = [];
    for (const session of this.#sessionsById.values()) {
      if (!session.revoked) {
        // Step ① (same tick): synchronously mark every active session revoked immediately.
        session.revoked = true;
        targets.push(session);
      }
    }
    await Promise.all(targets.map((session) => this.#executeAtomicRevocation(session)));
  }

  async stop(): Promise<void> {
    for (const session of [...this.#sessionsById.values()]) {
      await this.#cleanupNormalClose(session);
    }
    await Effect.runPromise(this.#gateway.stop()).catch(() => undefined);
  }

  #targetQualityFor(session: ActiveBridgeSession): number {
    if (session.qualityMode === "smooth") return PHONE_BROWSER_QUALITY_SMOOTH;
    if (session.qualityMode === "hd") return PHONE_BROWSER_QUALITY_HD;
    return this.#now() < session.smoothUntilMs ? PHONE_BROWSER_QUALITY_SMOOTH : PHONE_BROWSER_QUALITY_HD;
  }

  #clearQualityTimers(session: ActiveBridgeSession): void {
    if (session.smoothTimer !== null) {
      clearTimeout(session.smoothTimer);
      session.smoothTimer = null;
    }
    if (session.idleTimer !== null) {
      clearTimeout(session.idleTimer);
      session.idleTimer = null;
    }
  }

  #noteUserInputForQuality(session: ActiveBridgeSession): void {
    if (session.revoked || session.closed) return;
    if (session.qualityMode !== "auto") return;

    this.#clearQualityTimers(session);
    session.smoothUntilMs = this.#now() + this.#autoSmoothWindowMs;

    session.smoothTimer = setTimeout(() => {
      session.smoothTimer = null;
      if (session.revoked || session.closed || session.qualityMode !== "auto") return;
      session.idleTimer = setTimeout(() => {
        session.idleTimer = null;
        if (session.revoked || session.closed || session.qualityMode !== "auto") return;
        void this.#emitCrispIdleStillFrame(session);
      }, this.#autoIdleStillMs);
      session.idleTimer.unref?.();
    }, this.#autoSmoothWindowMs);
    session.smoothTimer.unref?.();
  }

  async #emitCrispIdleStillFrame(session: ActiveBridgeSession): Promise<void> {
    if (session.revoked || session.closed || !session.emitGatewayFrame) return;
    if (this.#options.browser.captureStillFrame) {
      const captured = await this.#options.browser
        .captureStillFrame(session.tabId, PHONE_BROWSER_QUALITY_HD)
        .catch(() => null);
      if (captured && !session.revoked && !session.closed) {
        session.emitGatewayFrame(captured);
        return;
      }
    }
    const raw = session.lastRawFrame;
    if (!raw || session.revoked || session.closed) return;
    const reencode = this.#options.browser.reencodeFrameJpeg ?? defaultReencodeJpeg;
    const hdBytes = reencode(raw, PHONE_BROWSER_QUALITY_HD);
    if (session.revoked || session.closed) return;
    session.emitGatewayFrame({
      width: raw.width,
      height: raw.height,
      image: hdBytes,
    });
  }

  #handleClientJsonMessage(session: ActiveBridgeSession, payload: unknown): void {
    if (session.revoked || session.closed) return;
    if (!isDynamicRecord(payload) || !isString(payload.type)) return;

    if (payload.type === "quality") {
      if (isQualityMode(payload.mode)) {
        session.qualityMode = payload.mode;
        this.#clearQualityTimers(session);
        session.smoothUntilMs = 0;
        if (payload.mode === "hd") {
          void this.#emitCrispIdleStillFrame(session);
        }
      }
      return;
    }

    if (payload.type === "navigate" || payload.type === "back") {
      const direction = payload.direction === "forward" ? "forward" : "back";
      session.inputCount += 1;
      this.#noteUserInputForQuality(session);
      if (this.#options.browser.navigate) {
        void Effect.runPromise(this.#options.browser.navigate(session.tabId, direction)).catch(() => undefined);
      }
      return;
    }

    if (payload.type === "reload") {
      session.inputCount += 1;
      this.#noteUserInputForQuality(session);
      if (this.#options.browser.reload) {
        void Effect.runPromise(this.#options.browser.reload(session.tabId)).catch(() => undefined);
      }
      return;
    }

    if (payload.type === "takeover") {
      const active = payload.active === true;
      if (active && !session.holdingUserControl && this.#options.browser.takeUserControl) {
        void Effect.runPromise(
          this.#options.browser.takeUserControl(session.tabId, {
            kind: "member",
            memberId: session.deviceId,
            sessionId: session.gatewaySessionId,
          }),
        )
          .then(() => {
            if (!session.revoked && !session.closed) session.holdingUserControl = true;
          })
          .catch(() => undefined);
      } else if (!active && session.holdingUserControl) {
        session.holdingUserControl = false;
        this.#options.browser.releaseUserControl?.(session.tabId);
      }
      return;
    }

    const normalizedPayload =
      payload.type === "text" && isString(payload.text) ? { type: "paste", text: payload.text } : payload;

    let decoded: BrowserViewInput;
    try {
      decoded = decodeBrowserViewInputValue(normalizedPayload);
    } catch {
      return;
    }

    if (session.revoked || session.closed) return;

    if (decoded.type === "ack") {
      session.wsAdapter?.sendToGateway(encodeBrowserViewInput(decoded));
      return;
    }

    session.inputCount += 1;
    this.#noteUserInputForQuality(session);
    this.#trackInputState(session, decoded);
    session.wsAdapter?.sendToGateway(encodeBrowserViewInput(decoded));
  }

  #trackInputState(session: ActiveBridgeSession, input: BrowserViewInput): void {
    if (input.type === "key") {
      const keyToken = input.code.length > 0 ? input.code : input.key;
      if (input.action === "down") {
        session.pressedKeys.set(keyToken, {
          key: input.key,
          code: input.code,
          modifiers: input.modifiers,
          ...(input.windowsVirtualKeyCode !== undefined ? { windowsVirtualKeyCode: input.windowsVirtualKeyCode } : {}),
        });
      } else if (input.action === "up") {
        session.pressedKeys.delete(keyToken);
      }
      return;
    }

    if (input.type === "pointer") {
      if (input.action === "down") {
        session.pressedButtons.set(input.button, {
          button: input.button,
          x: input.x,
          y: input.y,
          modifiers: input.modifiers,
        });
      } else if (input.action === "up") {
        session.pressedButtons.delete(input.button);
      } else if (input.action === "move") {
        for (const [btn, prev] of session.pressedButtons.entries()) {
          session.pressedButtons.set(btn, {
            ...prev,
            x: input.x,
            y: input.y,
            modifiers: input.modifiers,
          });
        }
      }
    }
  }

  async #executeAtomicRevocation(session: ActiveBridgeSession): Promise<void> {
    // ① `session.revoked = true` is already set synchronously; mark closed as well.
    session.revoked = true;
    session.closed = true;

    // ② Immediately clear any queued/held pending inputs & timers.
    session.pendingClientMessages.length = 0;
    this.#clearQualityTimers(session);

    // ③ Snapshot and synthesize explicit `keyUp` & `mouseUp` for every pressed key and button.
    const heldKeys = [...session.pressedKeys.values()].reverse();
    const heldButtons = [...session.pressedButtons.values()].reverse();
    session.pressedKeys.clear();
    session.pressedButtons.clear();

    const { width, height } = session.lastFrameSize;
    for (const heldKey of heldKeys) {
      const keyUp: BrowserViewportInput = {
        type: "key",
        action: "up",
        key: heldKey.key,
        code: heldKey.code,
        text: "",
        modifiers: 0,
        ...(heldKey.windowsVirtualKeyCode !== undefined
          ? { windowsVirtualKeyCode: heldKey.windowsVirtualKeyCode }
          : {}),
      };
      await Effect.runPromise(this.#options.browser.dispatchViewInput(session.tabId, keyUp)).catch(() => undefined);
    }

    for (const heldButton of heldButtons) {
      const px = width > 0 ? heldButton.x * width : heldButton.x;
      const py = height > 0 ? heldButton.y * height : heldButton.y;
      const mouseUp: BrowserViewportInput = {
        type: "pointer",
        action: "up",
        x: px,
        y: py,
        button: heldButton.button,
        clickCount: 1,
        deltaX: 0,
        deltaY: 0,
        modifiers: 0,
      };
      await Effect.runPromise(this.#options.browser.dispatchViewInput(session.tabId, mouseUp)).catch(() => undefined);
    }

    // ④ Stop screencast / close `BrowserViewGateway` session and close `DuplexStream`.
    this.#sessionsById.delete(session.sessionId);
    if (this.#activeByTab.get(session.tabId) === session) {
      this.#activeByTab.delete(session.tabId);
    }
    session.wsAdapter?.close(1000, "Device revoked");
    await Effect.runPromise(this.#gateway.closeMemberSession(session.gatewaySessionId, session.deviceId)).catch(
      () => undefined,
    );
    session.stream.abort(new Error("Device revoked"));

    // ⑤ Release browser user-control back to the agent and emit localized termination notice + redacted audit log.
    session.holdingUserControl = false;
    this.#options.browser.releaseUserControl?.(session.tabId);

    const audit = formatBrowserSessionAuditRecord({
      sessionId: session.sessionId,
      deviceId: session.deviceId,
      startedAt: session.startedAt,
      endedAt: new Date(this.#now()).toISOString(),
      inputCount: session.inputCount,
    });
    const translate = this.#options.getTranslate
      ? this.#options.getTranslate()
      : translateFor(this.#options.locale ?? "zh");
    const message = translate("phoneRemote.browserTakeoverRevoked");

    logger.info("Phone browser takeover revoked.", audit);
    this.#options.onSessionAudit?.(audit);
    this.#options.onTakeoverTerminated?.({
      message,
      messageKey: "phoneRemote.browserTakeoverRevoked",
      tabId: session.tabId,
      audit,
    });
  }

  async #cleanupNormalClose(session: ActiveBridgeSession): Promise<void> {
    if (session.closed) return;
    session.closed = true;
    this.#clearQualityTimers(session);
    session.pressedKeys.clear();
    session.pressedButtons.clear();
    this.#sessionsById.delete(session.sessionId);
    if (this.#activeByTab.get(session.tabId) === session) {
      this.#activeByTab.delete(session.tabId);
    }
    session.wsAdapter?.close(1000, "Browser view closed");
    await Effect.runPromise(this.#gateway.closeMemberSession(session.gatewaySessionId, session.deviceId)).catch(
      () => undefined,
    );
    session.stream.close();

    if (session.holdingUserControl) {
      session.holdingUserControl = false;
      this.#options.browser.releaseUserControl?.(session.tabId);
    }

    const audit = formatBrowserSessionAuditRecord({
      sessionId: session.sessionId,
      deviceId: session.deviceId,
      startedAt: session.startedAt,
      endedAt: new Date(this.#now()).toISOString(),
      inputCount: session.inputCount,
    });
    logger.info("Phone browser session ended.", audit);
    this.#options.onSessionAudit?.(audit);
  }
}
