import { type DynamicRecord, isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import type { LocalAppState } from "../local-app-state";
import type { InboundAction, InboundFile, InboundMessage, MessageTarget } from "../messaging-types";

/** The one conversation of a direct chat with the robot. */
export const DINGTALK_DIRECT_THREAD = "direct";
/** A place id for one person's direct chat with the robot: the robot posts to them by staff id. */
const USER_PLACE_PREFIX = "user:";

const APPROVE_TEXT = /^(1|approve|yes|ok|批准|同意|通过|确认)$/iu;
const DECLINE_TEXT = /^(2|deny|reject|no|拒绝|否决|不同意)$/iu;
const STOP_TEXT = /^(stop|cancel|停止|取消)$/iu;

export type DingTalkEvent = { type: "message"; message: InboundMessage } | { type: "action"; action: InboundAction };

const EMPTY: DynamicRecord = {};

function record(value: unknown): DynamicRecord {
  return isDynamicRecord(value) ? value : EMPTY;
}

function text(value: unknown): string {
  return isString(value) ? value : "";
}

function parseJsonRecord(value: unknown): DynamicRecord {
  if (isDynamicRecord(value)) return value;
  if (!isString(value)) return EMPTY;
  try {
    return record(JSON.parse(value));
  } catch {
    return EMPTY;
  }
}

/** Strips leading/trailing `@mention` prefixes that DingTalk includes in group robot replies. */
function stripMentionForCommand(body: string, botName: string): string {
  let trimmed = body.trim();
  if (botName) {
    const escaped = botName.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    trimmed = trimmed.replace(new RegExp(`^@${escaped}[\\s\\u00a0,，:：]+`, "iu"), "").trim();
  }
  trimmed = trimmed.replace(/^(?:@\S+[\s\u00a0,，:：]+)+/u, "").trim();
  trimmed = trimmed.replace(/(?:[\s\u00a0]+@\S+)+$/u, "").trim();
  return trimmed;
}

export function dingtalkUserPlace(staffId: string): string {
  return `${USER_PLACE_PREFIX}${staffId}`;
}

/** Where a place id sends: one person's direct chat, or a group. */
export function dingtalkDestination(
  placeId: string,
): { kind: "user"; staffId: string } | { kind: "group"; conversationId: string } {
  return placeId.startsWith(USER_PLACE_PREFIX)
    ? { kind: "user", staffId: placeId.slice(USER_PLACE_PREFIX.length) }
    : { kind: "group", conversationId: placeId };
}

function fileOf(messageId: string, index: number, downloadCode: string, name: string, image: boolean): InboundFile {
  return {
    id: `${messageId}:${index}`,
    name,
    mimeType: image ? "image/png" : "application/octet-stream",
    size: 0,
    // What `download` needs: the file's one-use download code.
    url: downloadCode,
  };
}

/**
 * Turns one robot message from the Stream connection into a message for the agents, or an answer to
 * an approval menu. DingTalk sends a group message to the robot only when it mentions the robot, so
 * each one counts. In a group, each person has one conversation with the robot: DingTalk has no
 * reply threads that a robot can follow.
 */
export function dingtalkMessageEvent(data: unknown, state: LocalAppState): DingTalkEvent | null {
  const message = record(data);
  const messageId = text(message.msgId);
  const authorId = text(message.senderStaffId) || text(message.senderId);
  const conversationId = text(message.conversationId);
  if (!messageId || !authorId || !conversationId) return null;
  const isGroup = message.conversationType === "2";
  const authorName = text(message.senderNick) || authorId;
  state.rememberName(authorId, authorName);
  if (isGroup) state.rememberChatName(conversationId, text(message.conversationTitle));
  if (!state.botOpenId) state.botOpenId = text(message.chatbotUserId);

  const files: InboundFile[] = [];
  let body = "";
  const content = record(message.content);
  switch (message.msgtype) {
    case "text":
      body = text(record(message.text).content);
      break;
    case "richText": {
      const parts = Array.isArray(content.richText) ? content.richText : [];
      const lines: string[] = [];
      for (const value of parts) {
        const part = record(value);
        if (part.type === "picture" || part.downloadCode) {
          const code = text(part.downloadCode) || text(part.pictureDownloadCode);
          if (code) files.push(fileOf(messageId, files.length, code, `image-${files.length + 1}.png`, true));
        } else lines.push(text(part.text));
      }
      body = lines.join("");
      break;
    }
    case "picture": {
      const code = text(content.downloadCode) || text(content.pictureDownloadCode);
      if (code) files.push(fileOf(messageId, 0, code, "image.png", true));
      break;
    }
    case "file": {
      const code = text(content.downloadCode);
      if (code) files.push(fileOf(messageId, 0, code, text(content.fileName) || "file", false));
      break;
    }
    default:
      break;
  }
  // The robot's own mention is in the text as "@name"; DingTalk does not mark where it is.
  body = body.trim();
  if (!body && files.length === 0) return null;

  const placeId = isGroup ? conversationId : dingtalkUserPlace(authorId);
  const threadKey = isGroup ? authorId : DINGTALK_DIRECT_THREAD;
  const target: MessageTarget = { platformChannelId: placeId, replyThreadId: null };
  const created = Number(message.createAt);
  const sentAt = Number.isFinite(created) && created > 0 ? new Date(created).toISOString() : new Date().toISOString();
  state.rememberMessage({ id: messageId, chatId: placeId, threadKey, authorName, text: body, sentAt });

  const answer = stripMentionForCommand(body, state.botName);
  const approve = APPROVE_TEXT.test(answer);
  const stop = STOP_TEXT.test(answer);
  if ((approve || stop || DECLINE_TEXT.test(answer)) && files.length === 0) {
    const menu = state.latestMenu(placeId, threadKey);
    const action = stop ? "stop" : approve ? "accept" : "decline";
    const button = menu?.menu.buttons.find((candidate) => candidate.action === action);
    if (menu && button) {
      const base = { token: button.token, actorId: authorId, target, platformMessageId: menu.messageId };
      return {
        type: "action",
        action:
          action === "stop"
            ? { ...base, type: "stop" }
            : { ...base, type: "approval", decision: action === "accept" ? "accept" : "decline" },
      };
    }
  }

  const mentioned = (Array.isArray(message.atUsers) ? message.atUsers : [])
    .map((value) => text(record(value).staffId))
    .filter((id) => id && id !== authorId);
  return {
    type: "message",
    message: {
      dedupKey: `${conversationId}:${messageId}`,
      platformChannelId: placeId,
      threadKey,
      target,
      platformMessageId: messageId,
      isDirect: !isGroup,
      requiresLink: false,
      authorId,
      text: body,
      mentionedUserIds: mentioned,
      files,
    },
  };
}

/**
 * Turns a DingTalk Stream interactive card callback (`/v1.0/card/instances/callback`) into an
 * {@link InboundAction}, validating the action token against the remembered menu when present.
 */
export function dingtalkCardActionEvent(data: unknown, state: LocalAppState): DingTalkEvent | null {
  const payload = record(data);
  const actorId = text(payload.userId) || text(payload.senderStaffId) || text(payload.operatorId);
  const cardId = text(payload.outTrackId) || text(payload.cardInstanceId) || text(payload.processQueryKey);
  const content = parseJsonRecord(payload.content);
  const privateData = record(content.cardPrivateData);
  const params = record(privateData.params);
  const fallbackValue = record(payload.value);
  const actionKind = text(params.action) || text(fallbackValue.action);
  const token = text(params.token) || text(fallbackValue.token);
  if (!actorId || !token) return null;
  if (actionKind !== "accept" && actionKind !== "decline" && actionKind !== "stop") return null;

  const spaceId = text(payload.spaceId) || text(payload.openConversationId);
  const isGroup = text(payload.spaceType) === "IM_GROUP" || Boolean(text(payload.openConversationId));
  const fallbackPlaceId = isGroup && spaceId ? spaceId : dingtalkUserPlace(actorId);
  const candidateMessageIds = [cardId, cardId && fallbackPlaceId ? `${fallbackPlaceId}|${cardId}` : ""].filter(Boolean);

  let matchedMessageId = "";
  let knownMenu: ReturnType<LocalAppState["menu"]> = null;
  for (const candidate of candidateMessageIds) {
    const found = state.menu(candidate);
    if (found) {
      knownMenu = found;
      matchedMessageId = candidate;
      break;
    }
  }
  if (!knownMenu) {
    const latest = state.latestMenu(fallbackPlaceId, isGroup ? actorId : DINGTALK_DIRECT_THREAD);
    if (latest?.menu.buttons.some((button) => button.action === actionKind && button.token === token)) {
      knownMenu = latest.menu;
      matchedMessageId = latest.messageId;
    }
  }
  if (knownMenu && !knownMenu.buttons.some((button) => button.action === actionKind && button.token === token)) {
    return null;
  }

  const placeId = knownMenu?.chatId || fallbackPlaceId;
  if (!placeId) return null;
  const target: MessageTarget = { platformChannelId: placeId, replyThreadId: null };
  const base = {
    token,
    actorId,
    target,
    platformMessageId: matchedMessageId || (cardId ? `${placeId}|${cardId}` : placeId),
  };
  return {
    type: "action",
    action: actionKind === "stop" ? { ...base, type: "stop" } : { ...base, type: "approval", decision: actionKind },
  };
}
