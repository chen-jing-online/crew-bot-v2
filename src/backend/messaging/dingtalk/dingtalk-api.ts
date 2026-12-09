// The DingTalk (钉钉) open platform API of one internal app, called from this computer with the app's
// own Client ID (AppKey) and Client Secret (AppSecret). Events come over the Stream connection
// (`dingtalk-stream.ts`), so nothing here needs a public address. It never logs message text.

import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@crewbot/contracts/runtime-values";

export const DINGTALK_API_BASE = "https://api.dingtalk.com";

/** The codes DingTalk answers when the Client ID or Client Secret is wrong. */
const INVALID_CREDENTIAL_CODES = new Set([
  "invalidClientIdOrSecret",
  "InvalidAuthentication",
  "Forbidden.AccessDenied.AccessTokenPermissionDenied",
  "invalidAppKey",
]);
/** A token is renewed this long before DingTalk says it expires. */
const TOKEN_MARGIN_MS = 5 * 60_000;

/** A call that DingTalk refused, with DingTalk's code. The message is DingTalk's and never quotes message text. */
export class DingTalkApiError extends Error {
  readonly code: string;
  constructor(
    readonly dingtalkCode: string,
    message: string,
    readonly httpStatus: number,
  ) {
    super(message);
    this.name = "DingTalkApiError";
    this.code = `dingtalk_${dingtalkCode}`;
  }

  get invalidCredentials(): boolean {
    return INVALID_CREDENTIAL_CODES.has(this.dingtalkCode) || this.httpStatus === 401;
  }

  get rateLimited(): boolean {
    return this.httpStatus === 429 || this.dingtalkCode === "Throttling" || this.dingtalkCode.startsWith("Throttling.");
  }

  /** True when an ActionCard or AI-card streaming call can fall back to standard Markdown messaging. */
  get cardFallbackEligible(): boolean {
    return (
      !this.invalidCredentials &&
      (this.rateLimited ||
        this.httpStatus === 400 ||
        this.httpStatus === 403 ||
        this.httpStatus === 404 ||
        this.dingtalkCode.startsWith("Forbidden.") ||
        this.dingtalkCode.startsWith("InvalidParameter") ||
        this.dingtalkCode === "cardNotFound")
    );
  }
}

/** Where a robot message goes: a group by its open conversation id, or one person by their staff id. */
export type DingTalkDestination = { kind: "group"; conversationId: string } | { kind: "user"; staffId: string };

/** Payload for a DingTalk interactive ActionCard message (`sampleActionCard` / `sampleActionCard2`). */
export interface DingTalkActionCard {
  title: string;
  text: string;
  buttons: ReadonlyArray<{ title: string; actionURL: string }>;
}

/** What the adapter needs of DingTalk. A test gives a fake. */
export interface DingTalkApi {
  /** Checks the credentials by fetching an access token. */
  verify(): Promise<void>;
  /** Sends a Markdown message and returns its process query key, the id a recall names. */
  sendMarkdown(to: DingTalkDestination, title: string, text: string): Promise<string>;
  /** Sends an interactive ActionCard with clickable buttons and returns its process query key. */
  sendActionCard?(to: DingTalkDestination, card: DingTalkActionCard): Promise<string>;
  /** Streams markdown content to a DingTalk AI card instance (`PUT /v1.0/card/streaming`). */
  updateCard?(cardInstanceId: string, content: string, finished: boolean): Promise<void>;
  recall(to: DingTalkDestination, processQueryKey: string): Promise<void>;
  /** Downloads a received file by its download code. Refuses a file larger than `maxBytes`. */
  download(downloadCode: string, destination: string, maxBytes: number): Promise<void>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const EMPTY: DynamicRecord = {};

function record(value: unknown): DynamicRecord {
  return isDynamicRecord(value) ? value : EMPTY;
}

function text(value: unknown): string {
  return isString(value) ? value : "";
}

async function bodyOf(response: Response): Promise<DynamicRecord> {
  return record(await response.json().catch(() => null));
}

function actionCardPayload(card: DingTalkActionCard): { msgKey: string; msgParam: string } {
  const [first, second] = card.buttons;
  if (first && second) {
    return {
      msgKey: "sampleActionCard2",
      msgParam: JSON.stringify({
        title: card.title,
        text: card.text,
        actionTitle1: first.title,
        actionURL1: first.actionURL,
        actionTitle2: second.title,
        actionURL2: second.actionURL,
      }),
    };
  }
  if (first) {
    return {
      msgKey: "sampleActionCard",
      msgParam: JSON.stringify({
        title: card.title,
        text: card.text,
        singleTitle: first.title,
        singleURL: first.actionURL,
      }),
    };
  }
  return {
    msgKey: "sampleMarkdown",
    msgParam: JSON.stringify({ title: card.title, text: card.text }),
  };
}

/** The DingTalk API of one app, with its access token cached until shortly before it expires. */
export function createDingTalkApi(clientId: string, clientSecret: string, fetchImpl: Fetch = fetch): DingTalkApi {
  let token: { value: string; expiresAt: number } | null = null;
  // An internal app's robot has the app's Client ID as its robot code.
  const robotCode = clientId;

  const accessToken = async (): Promise<string> => {
    if (token && token.expiresAt > Date.now()) return token.value;
    const response = await fetchImpl(`${DINGTALK_API_BASE}/v1.0/oauth2/accessToken`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ appKey: clientId, appSecret: clientSecret }),
    });
    const body = await bodyOf(response);
    const value = text(body.accessToken);
    if (!response.ok || !value)
      throw new DingTalkApiError(
        text(body.code) || String(response.status),
        text(body.message) || "token request failed",
        response.status,
      );
    const expireIn = isNumber(body.expireIn) ? body.expireIn : 0;
    token = { value, expiresAt: Date.now() + Math.max(0, expireIn * 1_000 - TOKEN_MARGIN_MS) };
    return value;
  };

  const request = async (method: "POST" | "PUT", path: string, payload: unknown): Promise<DynamicRecord> => {
    const response = await fetchImpl(`${DINGTALK_API_BASE}${path}`, {
      method,
      headers: { "Content-Type": "application/json", "x-acs-dingtalk-access-token": await accessToken() },
      body: JSON.stringify(payload),
    });
    const body = await bodyOf(response);
    if (!response.ok) {
      if (response.status === 401) token = null;
      throw new DingTalkApiError(
        text(body.code) || String(response.status),
        text(body.message) || `HTTP ${response.status}`,
        response.status,
      );
    }
    return body;
  };

  const call = (path: string, payload: unknown): Promise<DynamicRecord> => request("POST", path, payload);

  const sendRobotMessage = async (to: DingTalkDestination, msgKey: string, msgParam: string): Promise<string> => {
    const body =
      to.kind === "group"
        ? await call("/v1.0/robot/groupMessages/send", {
            robotCode,
            openConversationId: to.conversationId,
            msgKey,
            msgParam,
          })
        : await call("/v1.0/robot/oToMessages/batchSend", {
            robotCode,
            userIds: [to.staffId],
            msgKey,
            msgParam,
          });
    const key = text(body.processQueryKey);
    if (!key) throw new DingTalkApiError("no_process_query_key", "no message id", 200);
    return key;
  };

  return {
    async verify() {
      await accessToken();
    },
    async sendMarkdown(to, title, markdown) {
      return sendRobotMessage(to, "sampleMarkdown", JSON.stringify({ title, text: markdown }));
    },
    async sendActionCard(to, card) {
      const { msgKey, msgParam } = actionCardPayload(card);
      return sendRobotMessage(to, msgKey, msgParam);
    },
    async updateCard(cardInstanceId, content, finished) {
      await request("PUT", "/v1.0/card/streaming", {
        outTrackId: cardInstanceId,
        guid: randomUUID(),
        key: "content",
        content,
        isFull: true,
        isFinalize: finished,
        isError: false,
      });
    },
    async recall(to, processQueryKey) {
      if (to.kind === "group")
        await call("/v1.0/robot/groupMessages/recall", {
          robotCode,
          openConversationId: to.conversationId,
          processQueryKeys: [processQueryKey],
        });
      else await call("/v1.0/robot/otoMessages/batchRecall", { robotCode, processQueryKeys: [processQueryKey] });
    },
    async download(downloadCode, destination, maxBytes) {
      const body = await call("/v1.0/robot/messageFiles/download", { downloadCode, robotCode });
      const url = text(body.downloadUrl);
      if (!url.startsWith("https://")) throw new DingTalkApiError("no_download_url", "no download url", 200);
      const response = await fetchImpl(url);
      if (!response.ok || !response.body)
        throw new DingTalkApiError(String(response.status), "download failed", response.status);
      if (Number(response.headers.get("content-length") ?? "0") > maxBytes)
        throw new DingTalkApiError("file_too_large", "file_too_large", 200);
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
            throw new DingTalkApiError("file_too_large", "file_too_large", 200);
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
