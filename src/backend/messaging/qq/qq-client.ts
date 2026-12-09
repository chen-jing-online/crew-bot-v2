// The QQ official robot's connection: this computer opens the QQ Open Platform's WebSocket gateway
// with the robot's AppID and AppSecret, and QQ sends the robot's messages over it. No public address
// and no relay. The official SDK does the protocol; this file keeps one client per robot and gives
// the adapter and the transport the few calls they need.

import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { GatewayErrorCode, QQBot, type QQBotInboundMessage, type ReplyTarget } from "@tencent-connect/qqbot-nodejs";

export type QQTarget = ReplyTarget;
export type QQInbound = Pick<
  QQBotInboundMessage,
  | "kind"
  | "senderId"
  | "senderName"
  | "senderIsBot"
  | "content"
  | "messageId"
  | "timestamp"
  | "groupOpenid"
  | "attachments"
>;

export interface QQClientHandlers {
  ready(): void;
  reconnecting(): void;
  /** QQ took the robot offline or banned it, or refused its credentials. The client stops. */
  fatal(): void;
  message(message: QQInbound): void;
}

/** What the adapter and the transport need of the SDK client. A test gives a fake. */
export interface QQClient {
  /** Checks the AppID and AppSecret by asking QQ for an access token. */
  verify(): Promise<void>;
  start(handlers: QQClientHandlers): void;
  stop(): void;
  sendText(target: QQTarget, text: string): Promise<string>;
  recall(target: QQTarget, messageId: string): Promise<void>;
  sendFile(target: QQTarget, path: string, name: string): Promise<void>;
}

export type QQClientFactory = (appId: string, appSecret: string) => QQClient;

/** A refused AppID or AppSecret, as opposed to QQ being unreachable. */
export class QQAuthError extends Error {
  readonly code = "qq_auth_failed";
}

const TOKEN_URL = "https://bots.qq.com/app/getAppAccessToken";

export const createQQClient: QQClientFactory = (appId, appSecret) => {
  const bot = new QQBot({ appId, appSecret, tokenPrefetch: "async" });
  let started = false;
  return {
    async verify() {
      const response = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appId, clientSecret: appSecret }),
      });
      const body = await response.json().catch(() => null);
      const token = isDynamicRecord(body) && isString(body.access_token) ? body.access_token : "";
      if (token) return;
      // QQ answers a wrong AppID or AppSecret with a code and no token; anything else is the network.
      if (response.ok || response.status === 400 || response.status === 401)
        throw new QQAuthError("QQ refused the AppID or AppSecret.");
      throw new Error(`QQ token request failed: HTTP ${response.status}`);
    },
    start(handlers) {
      if (started) return;
      started = true;
      bot.on("ready", () => handlers.ready());
      bot.on("resumed", () => handlers.ready());
      bot.on("disconnected", (event) => {
        if (event.willReconnect) handlers.reconnecting();
      });
      bot.on("message", (_context, message) => {
        handlers.message(message);
      });
      void bot.start().catch((error: unknown) => {
        const code = isDynamicRecord(error) ? error.code : undefined;
        if (code === GatewayErrorCode.FATAL_CLOSE || code === undefined) handlers.fatal();
        else handlers.reconnecting();
      });
    },
    stop() {
      bot.stop();
    },
    async sendText(target, text) {
      return (await bot.sendText(target, text)).id;
    },
    async recall(target, messageId) {
      await bot.recallMessage(target, messageId);
    },
    async sendFile(target, path, name) {
      await bot.sendFile(target, { localPath: path }, { fileName: name });
    },
  };
};
