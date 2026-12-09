// DingTalk's Stream mode: this computer asks DingTalk's gateway for a WebSocket endpoint with the
// app's credentials and keeps the socket open, and DingTalk pushes each robot message over it. No
// public address and no relay. The protocol is small, so this is written here rather than taken
// from DingTalk's SDK, which logs to the console and reports no connection state.

import { type DynamicRecord, isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import WebSocket from "ws";
import { DINGTALK_API_BASE } from "./dingtalk-api";

/** The topic of a message sent to the app's robot. */
export const DINGTALK_ROBOT_TOPIC = "/v1.0/im/bot/messages/get";
/** The topic of interactive card button callbacks delivered over DingTalk Stream mode. */
export const DINGTALK_CARD_CALLBACK_TOPIC = "/v1.0/card/instances/callback";
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 60_000;
/** A socket that sends nothing for this long is presumed dead. DingTalk pings far more often. */
const SILENCE_MS = 90_000;

export interface DingTalkStreamHandlers {
  connecting(): void;
  connected(): void;
  reconnecting(): void;
  /** The gateway refused the Client ID or Client Secret. The stream stops. */
  invalidCredentials(): void;
  message(data: unknown): void;
  /** Optional interactive card button callback handler (`/v1.0/card/instances/callback`). */
  cardAction?(data: unknown): void;
}

/** One open stream. A test gives a fake. */
export interface DingTalkStream {
  close(): void;
}

export type DingTalkStreamFactory = (
  clientId: string,
  clientSecret: string,
  handlers: DingTalkStreamHandlers,
) => DingTalkStream;

interface SocketLike {
  on(event: "open" | "close", listener: () => void): unknown;
  on(event: "message", listener: (data: WebSocket.RawData) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  send(data: string): void;
  terminate(): void;
}

export interface DingTalkStreamDependencies {
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  socket?: (url: string) => SocketLike;
}

const EMPTY: DynamicRecord = {};

function record(value: unknown): DynamicRecord {
  return isDynamicRecord(value) ? value : EMPTY;
}

function text(value: unknown): string {
  return isString(value) ? value : "";
}

function frameText(data: WebSocket.RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data).toString("utf8");
}

/** Opens the Stream connection of one app and keeps it open until `close`. */
export function openDingTalkStream(
  clientId: string,
  clientSecret: string,
  handlers: DingTalkStreamHandlers,
  dependencies: DingTalkStreamDependencies = {},
): DingTalkStream {
  const fetchImpl = dependencies.fetch ?? fetch;
  const makeSocket = dependencies.socket ?? ((url: string) => new WebSocket(url));
  let closed = false;
  let socket: SocketLike | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let silence: ReturnType<typeof setTimeout> | null = null;
  let delay = RECONNECT_MIN_MS;
  let everConnected = false;

  const schedule = () => {
    if (closed) return;
    handlers.reconnecting();
    retry = setTimeout(() => void connect(), delay);
    retry.unref?.();
    delay = Math.min(delay * 2, RECONNECT_MAX_MS);
  };

  const watch = (current: SocketLike) => {
    if (silence) clearTimeout(silence);
    silence = setTimeout(() => current.terminate(), SILENCE_MS);
    silence.unref?.();
  };

  const answer = (current: SocketLike, messageId: string, data: string) => {
    current.send(
      JSON.stringify({ code: 200, headers: { contentType: "application/json", messageId }, message: "OK", data }),
    );
  };

  const receive = (current: SocketLike, raw: WebSocket.RawData) => {
    watch(current);
    let frame: DynamicRecord;
    try {
      frame = record(JSON.parse(frameText(raw)));
    } catch {
      return;
    }
    const headers = record(frame.headers);
    const topic = text(headers.topic);
    const messageId = text(headers.messageId);
    if (frame.type === "SYSTEM") {
      if (topic === "ping") answer(current, messageId, text(frame.data));
      // DingTalk moves the connection: it closes this socket, and the close opens a new one.
      else if (topic === "disconnect") current.terminate();
      return;
    }
    if (frame.type !== "CALLBACK") return;
    if (topic === DINGTALK_ROBOT_TOPIC) {
      // Answered at once, so DingTalk does not send it again; the work starts after that.
      answer(current, messageId, JSON.stringify({ response: null }));
      try {
        handlers.message(JSON.parse(text(frame.data)));
      } catch {
        // A frame that is not JSON carries no message.
      }
      return;
    }
    if (topic === DINGTALK_CARD_CALLBACK_TOPIC && handlers.cardAction) {
      answer(current, messageId, JSON.stringify({ cardUpdateOptions: {} }));
      try {
        handlers.cardAction(JSON.parse(text(frame.data)));
      } catch {
        // Ignore malformed card callback payloads.
      }
    }
  };

  const connect = async () => {
    if (closed) return;
    if (!everConnected) handlers.connecting();
    let url: string;
    try {
      const subscriptions = [
        { type: "CALLBACK", topic: DINGTALK_ROBOT_TOPIC },
        ...(handlers.cardAction ? [{ type: "CALLBACK", topic: DINGTALK_CARD_CALLBACK_TOPIC }] : []),
      ];
      const response = await fetchImpl(`${DINGTALK_API_BASE}/v1.0/gateway/connections/open`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          clientId,
          clientSecret,
          ua: "crew-bot",
          subscriptions,
        }),
      });
      const body = record(await response.json().catch(() => null));
      if (response.status === 401 || response.status === 403 || text(body.code) === "invalidClientIdOrSecret") {
        closed = true;
        handlers.invalidCredentials();
        return;
      }
      const endpoint = text(body.endpoint);
      const ticket = text(body.ticket);
      if (!response.ok || !endpoint.startsWith("wss://") || !ticket) throw new Error("no endpoint");
      url = `${endpoint}?ticket=${encodeURIComponent(ticket)}`;
    } catch {
      schedule();
      return;
    }
    if (closed) return;
    const current = makeSocket(url);
    socket = current;
    current.on("open", () => {
      if (socket !== current) return;
      delay = RECONNECT_MIN_MS;
      everConnected = true;
      watch(current);
      handlers.connected();
    });
    current.on("message", (data) => {
      if (socket === current) receive(current, data);
    });
    // The close that follows opens the next socket.
    current.on("error", () => current.terminate());
    current.on("close", () => {
      if (socket !== current) return;
      socket = null;
      if (silence) clearTimeout(silence);
      schedule();
    });
  };

  void connect();
  return {
    close: () => {
      closed = true;
      if (retry) clearTimeout(retry);
      if (silence) clearTimeout(silence);
      const current = socket;
      socket = null;
      current?.terminate();
    },
  };
}
