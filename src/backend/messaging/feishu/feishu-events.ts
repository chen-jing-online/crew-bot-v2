import { type DynamicRecord, isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import type { LocalAppState } from "../local-app-state";
import type { InboundAction, InboundFile, InboundMessage, MessageTarget } from "../messaging-types";

/** The one conversation of a direct chat with the bot. */
export const FEISHU_DIRECT_THREAD = "direct";

const APPROVE_TEXT = /^(1|approve|yes|批准|同意)$/iu;
const DECLINE_TEXT = /^(2|deny|no|拒绝)$/iu;
const STOP_TEXT = /^(stop|停止)$/iu;

export type FeishuEvent = { type: "message"; message: InboundMessage } | { type: "action"; action: InboundAction };

const EMPTY: DynamicRecord = {};

function record(value: unknown): DynamicRecord {
  return isDynamicRecord(value) ? value : EMPTY;
}

function text(value: unknown): string {
  return isString(value) ? value : "";
}

function parseContent(value: unknown): DynamicRecord {
  if (!isString(value)) return EMPTY;
  try {
    return record(JSON.parse(value));
  } catch {
    return EMPTY;
  }
}

/** The text of a `post`: its title and its paragraphs, with links as markdown and images as files. */
function postText(content: DynamicRecord, images: string[]): string {
  // A received post has its locale unwrapped; a post that was forwarded may still have one.
  const body = Array.isArray(content.content)
    ? content
    : record(Object.values(content).find((locale) => isDynamicRecord(locale) && Array.isArray(locale.content)));
  const lines: string[] = [];
  const title = text(body.title);
  if (title) lines.push(title);
  const paragraphs = Array.isArray(body.content) ? body.content : [];
  for (const paragraph of paragraphs) {
    if (!Array.isArray(paragraph)) continue;
    const parts = paragraph.map((value) => {
      const element = record(value);
      switch (element.tag) {
        case "text":
        case "md":
          return text(element.text);
        case "a":
          return `[${text(element.text) || text(element.href)}](${text(element.href)})`;
        case "at":
          return text(element.user_id);
        case "code_block":
          return `\n\`\`\`${text(element.language).toLowerCase()}\n${text(element.text)}\n\`\`\`\n`;
        case "img": {
          const key = text(element.image_key);
          if (key) images.push(key);
          return "";
        }
        default:
          return "";
      }
    });
    lines.push(parts.join(""));
  }
  return lines.join("\n").trim();
}

function fileOf(messageId: string, type: "image" | "file", key: string, name: string): InboundFile {
  return {
    id: key,
    name,
    mimeType: type === "image" ? "image/png" : "application/octet-stream",
    size: 0,
    // What `download` needs: the message, the kind and the key of the resource.
    url: `${type}:${messageId}:${key}`,
  };
}

/** The message, the kind and the key of a received file, from its `url`. */
export function feishuResourceOf(file: InboundFile): { messageId: string; type: "image" | "file"; key: string } | null {
  const match = /^(image|file):([^:]+):(.+)$/u.exec(file.url);
  if (!match?.[2] || !match[3]) return null;
  return { type: match[1] === "image" ? "image" : "file", messageId: match[2], key: match[3] };
}

/**
 * Turns one `im.message.receive_v1` event into a message for the agents, or an answer to an
 * approval menu. A message from another bot, or one that neither names the bot nor continues one
 * of its conversations, is remembered as context and gives null.
 */
export function feishuMessageEvent(data: unknown, state: LocalAppState): FeishuEvent | null {
  const event = record(data);
  const message = record(event.message);
  const sender = record(event.sender);
  if (sender.sender_type !== "user") return null;
  const authorId = text(record(sender.sender_id).open_id);
  const messageId = text(message.message_id);
  const chatId = text(message.chat_id);
  if (!authorId || !messageId || !chatId) return null;
  const isGroup = message.chat_type !== "p2p";
  const content = parseContent(message.content);

  const images: string[] = [];
  const files: InboundFile[] = [];
  let body = "";
  switch (message.message_type) {
    case "text":
      body = text(content.text);
      break;
    case "post":
      body = postText(content, images);
      break;
    case "image": {
      const key = text(content.image_key);
      if (key) images.push(key);
      break;
    }
    case "file": {
      const key = text(content.file_key);
      if (key) files.push(fileOf(messageId, "file", key, text(content.file_name) || "file"));
      break;
    }
    default:
      break;
  }
  images.forEach((key, index) => {
    files.push(fileOf(messageId, "image", key, images.length > 1 ? `image-${index + 1}.png` : "image.png"));
  });

  // Each mention is a key such as `@_user_1` in the text. The bot's own is dropped; a person's
  // becomes `@<open_id>`, as the other platforms write a mention.
  let namesMe = false;
  const mentioned: string[] = [];
  for (const value of Array.isArray(message.mentions) ? message.mentions : []) {
    const mention = record(value);
    const key = text(mention.key);
    const openId = text(record(mention.id).open_id);
    const name = text(mention.name);
    const isBot = state.botOpenId ? openId === state.botOpenId : name !== "" && name === state.botName;
    if (isBot) namesMe = true;
    else if (openId) {
      mentioned.push(openId);
      state.rememberName(openId, name);
    }
    if (key) body = body.split(key).join(isBot ? "" : openId ? `@${openId}` : name);
  }
  body = body.replace(/[ \t]{2,}/gu, " ").trim();
  if (!body && files.length === 0) return null;

  const rootId = text(message.root_id) || text(message.parent_id);
  const knownThread = rootId ? (state.threadOf(rootId) ?? rootId) : null;
  const threadKey = isGroup ? (knownThread ?? messageId) : FEISHU_DIRECT_THREAD;
  // In a group, the answer replies to the message that started the conversation.
  const target: MessageTarget = { platformChannelId: chatId, replyThreadId: isGroup ? threadKey : null };
  const sentAt = /^[0-9]+$/u.test(text(message.create_time))
    ? new Date(Number(text(message.create_time))).toISOString()
    : new Date().toISOString();
  const authorName = state.name(authorId) ?? authorId;
  state.rememberMessage({ id: messageId, chatId, threadKey, authorName, text: body, sentAt });

  // A numbered answer to an approval menu, or "stop", for the newest menu of the conversation.
  const answer = body.trim();
  const approve = APPROVE_TEXT.test(answer);
  const stop = STOP_TEXT.test(answer);
  if ((approve || stop || DECLINE_TEXT.test(answer)) && files.length === 0) {
    const menu = state.latestMenu(chatId, threadKey);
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

  // In a group, only a mention, or a reply in a conversation, counts.
  if (isGroup && !namesMe && !knownThread) return null;
  return {
    type: "message",
    message: {
      dedupKey: `${chatId}:${messageId}`,
      platformChannelId: chatId,
      threadKey,
      target,
      platformMessageId: messageId,
      isDirect: !isGroup,
      requiresLink: isGroup && !namesMe,
      authorId,
      text: body,
      mentionedUserIds: mentioned,
      files,
    },
  };
}

/**
 * Turns a Feishu interactive card callback (`card.action.trigger`) from a CardKit v2 or classic
 * interactive card button click into an {@link InboundAction}.
 */
export function feishuCardActionEvent(data: unknown, state: LocalAppState): FeishuEvent | null {
  const event = record(data);
  const operator = record(event.operator);
  const actorId = text(operator.open_id) || text(record(operator.user_id).open_id);
  const context = record(event.context);
  const messageId = text(context.open_message_id);
  const chatId = text(context.open_chat_id);
  const action = record(event.action);
  const value = record(action.value);
  const actionKind = text(value.action);
  const token = text(value.token);
  if (!actorId || !token) return null;
  if (actionKind !== "accept" && actionKind !== "decline" && actionKind !== "stop") return null;

  const knownMenu = messageId ? state.menu(messageId) : null;
  const matchedButton = knownMenu?.buttons.find(
    (candidate) => candidate.action === actionKind && candidate.token === token,
  );
  if (knownMenu && !matchedButton) return null;

  const resolvedChatId = knownMenu?.chatId || chatId;
  if (!resolvedChatId) return null;
  const threadKey = knownMenu?.threadKey ?? (messageId ? state.threadOf(messageId) : null) ?? FEISHU_DIRECT_THREAD;
  const target: MessageTarget = {
    platformChannelId: resolvedChatId,
    replyThreadId: threadKey === FEISHU_DIRECT_THREAD ? null : threadKey,
  };
  const base = {
    token,
    actorId,
    target,
    platformMessageId: messageId || resolvedChatId,
  };
  return {
    type: "action",
    action: actionKind === "stop" ? { ...base, type: "stop" } : { ...base, type: "approval", decision: actionKind },
  };
}
