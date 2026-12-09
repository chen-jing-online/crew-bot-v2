// The Feishu (飞书) open platform API of one self-built app, called from this computer with the app's
// own App ID and App Secret. Events come over the SDK's long connection (`feishu-transport.ts`), so
// nothing here needs a public address. It never logs message text.

import { createWriteStream } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { basename } from "node:path";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@crewbot/contracts/runtime-values";

export const FEISHU_API_BASE = "https://open.feishu.cn/open-apis";

/** The codes Feishu answers when the App ID, the App Secret or its token is wrong. */
const INVALID_CREDENTIAL_CODES = new Set([10003, 10014, 99991661, 99991663, 99991664, 99991665, 99991668]);
/** Feishu's "too many requests" code, beside HTTP 429. */
const RATE_LIMIT_CODE = 99991400;
/** Feishu permission / missing-scope codes that indicate CardKit v2 is unavailable for this app. */
const CARDKIT_PERMISSION_CODES = new Set([99991672, 99991679, 230027, 200340, 200341, 300309]);
/** Feishu card / schema validation codes where falling back to classic card / post recovers cleanly. */
const CARDKIT_SCHEMA_CODES = new Set([230001, 230099, 200300, 200301, 200302, 300001, 300300, 300301]);
/** A token is renewed this long before Feishu says it expires. */
const TOKEN_MARGIN_MS = 5 * 60_000;

/** A call that Feishu refused, with Feishu's code. The message is Feishu's and never quotes message text. */
export class FeishuApiError extends Error {
  readonly code: string;
  constructor(
    readonly feishuCode: number,
    message: string,
    readonly httpStatus: number,
  ) {
    super(message);
    this.name = "FeishuApiError";
    this.code = `feishu_${feishuCode}`;
  }

  get invalidCredentials(): boolean {
    return INVALID_CREDENTIAL_CODES.has(this.feishuCode);
  }

  get rateLimited(): boolean {
    return this.httpStatus === 429 || this.feishuCode === RATE_LIMIT_CODE;
  }

  /** True when the tenant/app lacks CardKit v2 permissions or endpoint support. */
  get cardKitPermissionDenied(): boolean {
    return CARDKIT_PERMISSION_CODES.has(this.feishuCode) || this.httpStatus === 403 || this.httpStatus === 404;
  }

  /** True when a CardKit v2 call should gracefully fall back to classic card or message update. */
  get cardKitFallbackEligible(): boolean {
    return (
      this.cardKitPermissionDenied ||
      this.rateLimited ||
      CARDKIT_SCHEMA_CODES.has(this.feishuCode) ||
      this.httpStatus === 400 ||
      (this.feishuCode >= 200300 && this.feishuCode <= 200999) ||
      (this.feishuCode >= 300000 && this.feishuCode <= 300999)
    );
  }
}

export type FeishuMessageType = "text" | "post" | "file" | "interactive";

export interface FeishuBot {
  openId: string;
  name: string;
}

export interface FeishuChatInfo {
  chatId: string;
  name: string;
  /** "p2p" for a direct chat with the bot, "group" for a group. */
  mode: "p2p" | "group";
}

/** What the adapter needs of Feishu. A test gives a fake. */
export interface FeishuApi {
  bot(): Promise<FeishuBot>;
  send(chatId: string, type: FeishuMessageType, content: string): Promise<string>;
  reply(messageId: string, type: FeishuMessageType, content: string): Promise<string>;
  update(messageId: string, type: "text" | "post", content: string): Promise<void>;
  /** Patches an existing `interactive` card message in place (`PATCH /im/v1/messages/{id}`). */
  patchCard?(messageId: string, cardJson: string): Promise<void>;
  /** Creates a CardKit v2 card entity (`POST /cardkit/v1/cards`) and returns its `card_id`. */
  createCardKit?(cardJson: string): Promise<string>;
  /** Replaces a CardKit v2 card body with a monotonically increasing sequence number. */
  updateCardKit?(cardId: string, cardJson: string, sequence: number): Promise<void>;
  /** Streams markdown content into a single CardKit v2 element (`PUT /cardkit/v1/cards/{id}/elements/{el}/content`). */
  streamCardKitElement?(cardId: string, elementId: string, content: string, sequence: number): Promise<void>;
  remove(messageId: string): Promise<void>;
  addReaction(messageId: string, emojiType: string): Promise<string>;
  removeReaction(messageId: string, reactionId: string): Promise<void>;
  chat(chatId: string): Promise<FeishuChatInfo>;
  /** The chats the bot is in, up to `limit`. */
  chats(limit: number): Promise<FeishuChatInfo[]>;
  /** A person's name, or null when the app may not read contacts. */
  userName(openId: string): Promise<string | null>;
  /** Uploads a file for a `file` message and returns its key. */
  uploadFile(path: string, name: string): Promise<string>;
  /** Downloads the image or file of a received message. Refuses a file larger than `maxBytes`. */
  download(
    messageId: string,
    fileKey: string,
    type: "image" | "file",
    destination: string,
    maxBytes: number,
  ): Promise<void>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Feishu's answer: `code` 0 and the result, or another code and its message. */
interface FeishuEnvelope {
  code: number | null;
  msg: string;
  data: DynamicRecord;
  body: DynamicRecord;
}

const EMPTY: DynamicRecord = {};

function record(value: unknown): DynamicRecord {
  return isDynamicRecord(value) ? value : EMPTY;
}

function text(value: unknown): string {
  return isString(value) ? value : "";
}

async function envelopeOf(response: Response): Promise<FeishuEnvelope> {
  const body = record(await response.json().catch(() => null));
  return {
    code: isNumber(body.code) ? body.code : null,
    msg: text(body.msg),
    data: record(body.data),
    body,
  };
}

/** The Feishu API of one app, with its tenant token cached until shortly before it expires. */
export function createFeishuApi(appId: string, appSecret: string, fetchImpl: Fetch = fetch): FeishuApi {
  let token: { value: string; expiresAt: number } | null = null;

  const tenantToken = async (): Promise<string> => {
    if (token && token.expiresAt > Date.now()) return token.value;
    const response = await fetchImpl(`${FEISHU_API_BASE}/auth/v3/tenant_access_token/internal`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
    });
    const envelope = await envelopeOf(response);
    const value = text(envelope.body.tenant_access_token);
    if (!response.ok || envelope.code !== 0 || !value)
      throw new FeishuApiError(
        envelope.code ?? response.status,
        envelope.msg || "token request failed",
        response.status,
      );
    const expire = isNumber(envelope.body.expire) ? envelope.body.expire : 0;
    token = { value, expiresAt: Date.now() + Math.max(0, expire * 1_000 - TOKEN_MARGIN_MS) };
    return token.value;
  };

  const call = async (method: string, path: string, body?: unknown, form?: FormData): Promise<FeishuEnvelope> => {
    const headers: Record<string, string> = { Authorization: `Bearer ${await tenantToken()}` };
    if (body !== undefined) headers["Content-Type"] = "application/json; charset=utf-8";
    const response = await fetchImpl(`${FEISHU_API_BASE}${path}`, {
      method,
      headers,
      ...(form ? { body: form } : body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const parsed = await envelopeOf(response);
    if (!response.ok || parsed.code !== 0) {
      // A token that Feishu stopped accepting is fetched again on the next call.
      if (parsed.code !== null && INVALID_CREDENTIAL_CODES.has(parsed.code)) token = null;
      throw new FeishuApiError(
        parsed.code ?? response.status,
        parsed.msg || `HTTP ${response.status}`,
        response.status,
      );
    }
    return parsed;
  };

  const messageId = (envelope: FeishuEnvelope) => {
    const id = text(envelope.data.message_id);
    if (!id) throw new FeishuApiError(-1, "no message id", 200);
    return id;
  };

  const chatInfo = (value: unknown, chatId?: string): FeishuChatInfo => {
    const item = record(value);
    return {
      chatId: text(item.chat_id) || chatId || "",
      name: text(item.name),
      mode: item.chat_mode === "p2p" ? "p2p" : "group",
    };
  };

  return {
    async bot() {
      const envelope = await call("GET", "/bot/v3/info");
      const bot = record(envelope.body.bot);
      return { openId: text(bot.open_id), name: text(bot.app_name) };
    },
    async send(chatId, type, content) {
      return messageId(
        await call("POST", "/im/v1/messages?receive_id_type=chat_id", { receive_id: chatId, msg_type: type, content }),
      );
    },
    async reply(id, type, content) {
      return messageId(
        await call("POST", `/im/v1/messages/${encodeURIComponent(id)}/reply`, { msg_type: type, content }),
      );
    },
    async update(id, type, content) {
      await call("PUT", `/im/v1/messages/${encodeURIComponent(id)}`, { msg_type: type, content });
    },
    async patchCard(id, cardJson) {
      await call("PATCH", `/im/v1/messages/${encodeURIComponent(id)}`, { content: cardJson });
    },
    async createCardKit(cardJson) {
      const envelope = await call("POST", "/cardkit/v1/cards", { type: "card_json", data: cardJson });
      const cardId = text(envelope.data.card_id);
      if (!cardId) throw new FeishuApiError(-1, "no card id", 200);
      return cardId;
    },
    async updateCardKit(cardId, cardJson, sequence) {
      await call("PUT", `/cardkit/v1/cards/${encodeURIComponent(cardId)}`, {
        card: { type: "card_json", data: cardJson },
        sequence,
      });
    },
    async streamCardKitElement(cardId, elementId, content, sequence) {
      await call(
        "PUT",
        `/cardkit/v1/cards/${encodeURIComponent(cardId)}/elements/${encodeURIComponent(elementId)}/content`,
        { content, sequence },
      );
    },
    async remove(id) {
      await call("DELETE", `/im/v1/messages/${encodeURIComponent(id)}`);
    },
    async addReaction(id, emojiType) {
      const envelope = await call("POST", `/im/v1/messages/${encodeURIComponent(id)}/reactions`, {
        reaction_type: { emoji_type: emojiType },
      });
      return text(envelope.data.reaction_id);
    },
    async removeReaction(id, reactionId) {
      await call("DELETE", `/im/v1/messages/${encodeURIComponent(id)}/reactions/${encodeURIComponent(reactionId)}`);
    },
    async chat(chatId) {
      return chatInfo((await call("GET", `/im/v1/chats/${encodeURIComponent(chatId)}`)).data, chatId);
    },
    async chats(limit) {
      const envelope = await call("GET", `/im/v1/chats?page_size=${Math.min(Math.max(limit, 1), 100)}`);
      const items = envelope.data.items;
      return Array.isArray(items) ? items.map((item) => chatInfo(item)).filter((chat) => chat.chatId) : [];
    },
    async userName(openId) {
      try {
        const envelope = await call("GET", `/contact/v3/users/${encodeURIComponent(openId)}?user_id_type=open_id`);
        return text(record(envelope.data.user).name) || null;
      } catch {
        return null;
      }
    },
    async uploadFile(path, name) {
      const form = new FormData();
      form.append("file_type", "stream");
      form.append("file_name", name || basename(path));
      form.append("file", new Blob([await readFile(path)]), name || basename(path));
      const envelope = await call("POST", "/im/v1/files", undefined, form);
      const key = text(envelope.data.file_key);
      if (!key) throw new FeishuApiError(-1, "no file key", 200);
      return key;
    },
    async download(id, fileKey, type, destination, maxBytes) {
      const response = await fetchImpl(
        `${FEISHU_API_BASE}/im/v1/messages/${encodeURIComponent(id)}/resources/${encodeURIComponent(fileKey)}?type=${type}`,
        { headers: { Authorization: `Bearer ${await tenantToken()}` } },
      );
      if (!response.ok || !response.body) throw new FeishuApiError(response.status, "download failed", response.status);
      const declared = Number(response.headers.get("content-length") ?? "0");
      if (declared > maxBytes) throw new FeishuApiError(-1, "file_too_large", 200);
      const out = createWriteStream(destination);
      let written = 0;
      try {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          written += value.byteLength;
          if (written > maxBytes) {
            await reader.cancel();
            throw new FeishuApiError(-1, "file_too_large", 200);
          }
          if (!out.write(value)) await new Promise<void>((resolve) => out.once("drain", () => resolve()));
        }
        await new Promise<void>((resolve, reject) =>
          out.end((error?: Error | null) => (error ? reject(error) : resolve())),
        );
      } catch (error) {
        out.destroy();
        await rm(destination, { force: true });
        throw error;
      }
    },
  };
}
