import { chunkMarkdown } from "../messaging-chunks";
import type { MessageBody } from "../messaging-types";

/**
 * Feishu takes about 30 KB of post content. Long posts read badly in a chat, so an answer is cut
 * well before that.
 */
export const FEISHU_TEXT_LIMIT = 4_000;

/** Element ID of the live markdown body inside a CardKit v2 card, used by streaming element patches. */
export const FEISHU_CARD_CONTENT_ELEMENT_ID = "crewbot_content";

/** An open_id, the id that this app sees a person by. */
const OPEN_ID = /^ou_[A-Za-z0-9_-]+$/u;

export function isOpenId(value: string): boolean {
  return OPEN_ID.test(value);
}

/** Splits an answer into Feishu posts. */
export function feishuChunks(markdown: string): string[] {
  return chunkMarkdown(markdown, FEISHU_TEXT_LIMIT);
}

/**
 * A `post` message whose one element is Feishu's markdown, which renders bold, italics, links, lists
 * and code. `@<open_id>` outside code becomes a mention, so Feishu notifies that person.
 */
export function feishuPostContent(markdown: string): string {
  return JSON.stringify({ zh_cn: { content: [[{ tag: "md", text: withMentions(markdown) }]] } });
}

/** A plain `text` message, for text Feishu must not read as markdown. */
export function feishuTextContent(text: string): string {
  return JSON.stringify({ text });
}

export interface FeishuCardOptions {
  title?: string;
  template?: "blue" | "orange" | "green" | "grey";
  streaming?: boolean;
  elementId?: string;
  fallbackHint?: string;
}

/** Wraps a CardKit v2 `card_id` into the interactive message payload accepted by `/im/v1/messages`. */
export function feishuCardKitMessageContent(cardId: string): string {
  return JSON.stringify({ type: "card", data: { card_id: cardId } });
}

/**
 * Builds a Feishu CardKit v2 (`schema: "2.0"`) interactive card JSON for live step-progress and
 * approval prompts. Includes clickable callback buttons and an optional text-reply fallback hint.
 */
export function feishuCardKitV2Content(body: MessageBody, options: FeishuCardOptions = {}): string {
  const buttons = body.buttons ?? [];
  const template = options.template ?? cardTemplateFor(buttons);
  const title = options.title ?? cardTitleFor(buttons);
  const elementId = options.elementId ?? FEISHU_CARD_CONTENT_ELEMENT_ID;

  const elements: unknown[] = [
    {
      tag: "markdown",
      element_id: elementId,
      content: withMentions(body.text),
    },
  ];

  if (buttons.length > 0) {
    elements.push({
      tag: "column_set",
      flex_mode: "none",
      horizontal_spacing: "small",
      columns: buttons.map((button) => ({
        tag: "column",
        width: "auto",
        elements: [
          {
            tag: "button",
            text: { tag: "plain_text", content: button.label },
            type: button.style === "primary" ? "primary" : button.style === "danger" ? "danger" : "default",
            behaviors: [
              {
                type: "callback",
                value: { action: button.action, token: button.token },
              },
            ],
          },
        ],
      })),
    });
  }

  if (options.fallbackHint) {
    elements.push({
      tag: "markdown",
      content: `<font color='grey'>${options.fallbackHint}</font>`,
    });
  }

  return JSON.stringify({
    schema: "2.0",
    config: {
      wide_screen_mode: true,
      update_multi: true,
      ...(options.streaming ? { streaming_mode: true } : {}),
    },
    header: {
      title: { tag: "plain_text", content: title },
      template,
    },
    body: { elements },
  });
}

/**
 * Builds a classic Feishu interactive card (v1 schema) as a graceful fallback when CardKit v2 APIs
 * are unavailable or rejected due to tenant permissions, schema restrictions, or rate limits.
 */
export function feishuClassicCardContent(body: MessageBody, options: FeishuCardOptions = {}): string {
  const buttons = body.buttons ?? [];
  const template = options.template ?? cardTemplateFor(buttons);
  const title = options.title ?? cardTitleFor(buttons);

  const elements: unknown[] = [
    {
      tag: "markdown",
      content: withMentions(body.text),
    },
  ];

  if (buttons.length > 0) {
    elements.push({
      tag: "action",
      actions: buttons.map((button) => ({
        tag: "button",
        text: { tag: "plain_text", content: button.label },
        type: button.style === "primary" ? "primary" : button.style === "danger" ? "danger" : "default",
        value: { action: button.action, token: button.token },
      })),
    });
  }

  if (options.fallbackHint) {
    elements.push({
      tag: "note",
      elements: [{ tag: "plain_text", content: options.fallbackHint }],
    });
  }

  return JSON.stringify({
    config: { wide_screen_mode: true, update_multi: true },
    header: {
      title: { tag: "plain_text", content: title },
      template,
    },
    elements,
  });
}

function cardTemplateFor(buttons: NonNullable<MessageBody["buttons"]>): "blue" | "orange" | "green" {
  const actions = new Set(buttons.map((button) => button.action));
  if (actions.has("accept") && actions.has("decline")) return "orange";
  if (actions.has("stop")) return "blue";
  return "green";
}

function cardTitleFor(buttons: NonNullable<MessageBody["buttons"]>): "Approval Required" | "Working" | "crew bot" {
  const actions = new Set(buttons.map((button) => button.action));
  if (actions.has("accept") && actions.has("decline")) return "Approval Required";
  if (actions.has("stop")) return "Working";
  return "crew bot";
}

/** True when the text mentions a person, so an edit, which notifies nobody, is the wrong way to post it. */
export function hasFeishuMention(markdown: string): boolean {
  return /(?<![\w@])@ou_[A-Za-z0-9_-]+/u.test(withoutCode(markdown));
}

function withoutCode(text: string): string {
  return text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]+`/gu, "");
}

/** Formats markdown for Feishu cards/elements by converting `@open_id` mentions outside code spans. */
export function feishuMarkdownWithMentions(markdown: string): string {
  return withMentions(markdown);
}

function withMentions(markdown: string): string {
  // Code keeps its text; mentions are made in the rest.
  return markdown
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]+`)/u)
    .map((part, index) =>
      index % 2 === 1 ? part : part.replace(/(?<![\w@])@(ou_[A-Za-z0-9_-]+)/gu, '<at user_id="$1"></at>'),
    )
    .join("");
}
