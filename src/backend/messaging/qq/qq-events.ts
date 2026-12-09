import type { LocalAppState } from "../local-app-state";
import type { InboundAction, InboundFile, InboundMessage, MessageTarget } from "../messaging-types";
import type { QQInbound, QQTarget } from "./qq-client";

/** The one conversation of a direct chat with the robot. */
export const QQ_DIRECT_THREAD = "direct";

const APPROVE_TEXT = /^(1|approve|yes|批准|同意)$/iu;
const DECLINE_TEXT = /^(2|deny|no|拒绝)$/iu;
const STOP_TEXT = /^(stop|停止)$/iu;

export type QQEvent = { type: "message"; message: InboundMessage } | { type: "action"; action: InboundAction };

/** A place id: a person's direct chat or a group, by the openid QQ gives this robot. */
export function qqPlace(scope: "c2c" | "group", openid: string): string {
  return `${scope}:${openid}`;
}

/** Where a place id sends, with no message to reply to. */
export function qqTargetOf(placeId: string): QQTarget | null {
  const at = placeId.indexOf(":");
  const scope = placeId.slice(0, at);
  const targetId = placeId.slice(at + 1);
  if ((scope !== "c2c" && scope !== "group") || !targetId) return null;
  return { scope, targetId };
}

function absolute(url: string): string {
  return url.startsWith("//") ? `https:${url}` : url.startsWith("http") ? url : `https://${url}`;
}

/**
 * Turns one robot message from the gateway into a message for the agents, or an answer to an
 * approval menu. QQ sends a group message to the robot only when it mentions the robot, so each one
 * counts. In a group, each person has one conversation with the robot.
 */
export function qqMessageEvent(inbound: QQInbound, state: LocalAppState): QQEvent | null {
  if (inbound.senderIsBot || (inbound.kind !== "c2c" && inbound.kind !== "group")) return null;
  const isGroup = inbound.kind === "group";
  const openid = isGroup ? (inbound.groupOpenid ?? "") : inbound.senderId;
  if (!openid || !inbound.senderId || !inbound.messageId) return null;
  if (inbound.senderName) state.rememberName(inbound.senderId, inbound.senderName);

  const files: InboundFile[] = [];
  const voice: string[] = [];
  for (const [index, attachment] of (inbound.attachments ?? []).entries()) {
    if (attachment.asr_refer_text) voice.push(attachment.asr_refer_text);
    if (attachment.content_type.startsWith("voice")) continue;
    const image = attachment.content_type.startsWith("image");
    files.push({
      id: `${inbound.messageId}:${index}`,
      name: attachment.filename || (image ? `image-${index + 1}.png` : "file"),
      mimeType: attachment.content_type || "application/octet-stream",
      size: attachment.size ?? 0,
      url: absolute(attachment.url),
    });
  }
  // A mention of the robot comes as `<@!id>` or `<@id>` in the text.
  const text = [inbound.content.replace(/<@!?[\w-]+>/gu, ""), ...voice].join("\n").trim();
  if (!text && files.length === 0) return null;

  const placeId = qqPlace(isGroup ? "group" : "c2c", openid);
  const threadKey = isGroup ? inbound.senderId : QQ_DIRECT_THREAD;
  const target: MessageTarget = { platformChannelId: placeId, replyThreadId: null };
  const parsed = Date.parse(inbound.timestamp);
  const sentAt = Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
  const authorName = state.name(inbound.senderId) ?? inbound.senderId;
  state.rememberMessage({ id: inbound.messageId, chatId: placeId, threadKey, authorName, text, sentAt });

  const approve = APPROVE_TEXT.test(text);
  const stop = STOP_TEXT.test(text);
  if ((approve || stop || DECLINE_TEXT.test(text)) && files.length === 0) {
    const menu = state.latestMenu(placeId, threadKey);
    const action = stop ? "stop" : approve ? "accept" : "decline";
    const button = menu?.menu.buttons.find((candidate) => candidate.action === action);
    if (menu && button) {
      const base = { token: button.token, actorId: inbound.senderId, target, platformMessageId: menu.messageId };
      return {
        type: "action",
        action:
          action === "stop"
            ? { ...base, type: "stop" }
            : { ...base, type: "approval", decision: action === "accept" ? "accept" : "decline" },
      };
    }
  }

  return {
    type: "message",
    message: {
      dedupKey: `${placeId}:${inbound.messageId}`,
      platformChannelId: placeId,
      threadKey,
      target,
      platformMessageId: inbound.messageId,
      isDirect: !isGroup,
      requiresLink: false,
      authorId: inbound.senderId,
      text,
      mentionedUserIds: [],
      files,
    },
  };
}

/**
 * Markdown as plain text: QQ shows Markdown only to robots with a reviewed permission. Code keeps its
 * text; headings, emphasis and link syntax go, and a link keeps its address.
 */
export function qqPlainText(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) =>
      line.trimStart().startsWith("```")
        ? ""
        : line
            .replace(/^\s{0,3}#{1,6}\s+/u, "")
            .replace(/!?\[([^\]]+)\]\((\S+?)\)/gu, (_match, label: string, url: string) =>
              label === url ? url : `${label} (${url})`,
            )
            .replace(
              /\*\*(.+?)\*\*|__(.+?)__/gu,
              (_match, a: string | undefined, b: string | undefined) => a ?? b ?? "",
            )
            .replace(/`([^`]+)`/gu, "$1")
            .replace(/^(\s*)[*+-]\s+/u, "$1• "),
    )
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}
