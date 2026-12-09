import { type DynamicRecord, isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import type { WsFrame } from "@wecom/aibot-node-sdk";
import type { LocalAppState } from "../local-app-state";
import type { InboundAction, InboundFile, InboundMessage, MessageTarget } from "../messaging-types";

/** The one conversation of a direct chat with the robot. */
export const WECOM_DIRECT_THREAD = "direct";

const APPROVE_TEXT = /^(1|approve|yes|批准|同意)$/iu;
const DECLINE_TEXT = /^(2|deny|no|拒绝)$/iu;
const STOP_TEXT = /^(stop|停止)$/iu;

export type WeComEvent =
  | { type: "message"; message: InboundMessage; frame: WsFrame }
  | { type: "action"; action: InboundAction; frame: WsFrame };

const EMPTY: DynamicRecord = {};

function record(value: unknown): DynamicRecord {
  return isDynamicRecord(value) ? value : EMPTY;
}

function text(value: unknown): string {
  return isString(value) ? value : "";
}

/** What `download` needs of a received file: its encrypted address and the key that opens it. */
export function wecomResourceOf(file: InboundFile): { url: string; aesKey: string } | null {
  const at = file.url.indexOf("|");
  if (at <= 0) return null;
  return { aesKey: file.url.slice(0, at), url: file.url.slice(at + 1) };
}

function fileOf(messageId: string, index: number, content: DynamicRecord, name: string, image: boolean): InboundFile[] {
  const url = text(content.url);
  if (!url.startsWith("https://")) return [];
  return [
    {
      id: `${messageId}:${index}`,
      name,
      mimeType: image ? "image/png" : "application/octet-stream",
      size: 0,
      url: `${text(content.aeskey)}|${url}`,
    },
  ];
}

/**
 * Turns one message frame from the robot's long connection into a message for the agents, or an
 * answer to an approval menu. WeCom sends a group message to the robot only when it mentions the
 * robot, so each one counts. In a group, each person has one conversation with the robot.
 */
export function wecomMessageEvent(frame: WsFrame, state: LocalAppState): WeComEvent | null {
  const body = record(frame.body);
  const messageId = text(body.msgid);
  const authorId = text(record(body.from).userid);
  if (!messageId || !authorId) return null;
  const isGroup = body.chattype === "group";
  const chatId = text(body.chatid);
  if (isGroup && !chatId) return null;

  const files: InboundFile[] = [];
  let content = "";
  switch (body.msgtype) {
    case "text":
      content = text(record(body.text).content);
      break;
    case "voice":
      // WeCom has already turned the voice message into text.
      content = text(record(body.voice).content);
      break;
    case "image":
      files.push(...fileOf(messageId, 0, record(body.image), "image.png", true));
      break;
    case "file":
      files.push(...fileOf(messageId, 0, record(body.file), "file", false));
      break;
    case "mixed": {
      const items = record(body.mixed).msg_item;
      const parts: string[] = [];
      for (const value of Array.isArray(items) ? items : []) {
        const item = record(value);
        if (item.msgtype === "text") parts.push(text(record(item.text).content));
        else if (item.msgtype === "image")
          files.push(...fileOf(messageId, files.length, record(item.image), `image-${files.length + 1}.png`, true));
      }
      content = parts.join("\n");
      break;
    }
    default:
      break;
  }
  content = content.trim();
  if (!content && files.length === 0) return null;

  const placeId = isGroup ? chatId : authorId;
  const threadKey = isGroup ? authorId : WECOM_DIRECT_THREAD;
  const target: MessageTarget = { platformChannelId: placeId, replyThreadId: null };
  const created = Number(body.create_time);
  const sentAt =
    Number.isFinite(created) && created > 0
      ? new Date(created < 1e12 ? created * 1_000 : created).toISOString()
      : new Date().toISOString();
  const authorName = state.name(authorId) ?? authorId;
  state.rememberMessage({ id: messageId, chatId: placeId, threadKey, authorName, text: content, sentAt });

  const approve = APPROVE_TEXT.test(content);
  const stop = STOP_TEXT.test(content);
  if ((approve || stop || DECLINE_TEXT.test(content)) && files.length === 0) {
    const menu = state.latestMenu(placeId, threadKey);
    const action = stop ? "stop" : approve ? "accept" : "decline";
    const button = menu?.menu.buttons.find((candidate) => candidate.action === action);
    if (menu && button) {
      const base = { token: button.token, actorId: authorId, target, platformMessageId: menu.messageId };
      return {
        type: "action",
        frame,
        action:
          action === "stop"
            ? { ...base, type: "stop" }
            : { ...base, type: "approval", decision: action === "accept" ? "accept" : "decline" },
      };
    }
  }

  return {
    type: "message",
    frame,
    message: {
      dedupKey: `${placeId}:${messageId}`,
      platformChannelId: placeId,
      threadKey,
      target,
      platformMessageId: messageId,
      isDirect: !isGroup,
      requiresLink: false,
      authorId,
      text: content,
      mentionedUserIds: [],
      files,
    },
  };
}
