import { stat } from "node:fs/promises";
import { sourceText } from "@crewbot/i18n/source";
import { Effect, Result } from "effect";
import { type LocalAppState, LocalAppStates } from "../local-app-state";
import type { MessagingAnswerFile } from "../messaging-threads";
import {
  type ConnectionIdentity,
  type ContextEntry,
  type InboundFile,
  type MessageBody,
  type MessageTarget,
  type MessagingAdapter,
  MessagingAdapterError,
  MessagingConnectionError,
  type MessagingDriver,
  type MessagingDriverOptions,
  type MessagingPlace,
  type StatusReaction,
} from "../messaging-types";
import { createFeishuApi, type FeishuApi, FeishuApiError, type FeishuMessageType } from "./feishu-api";
import { feishuResourceOf } from "./feishu-events";
import {
  FEISHU_CARD_CONTENT_ELEMENT_ID,
  feishuCardKitMessageContent,
  feishuCardKitV2Content,
  feishuChunks,
  feishuClassicCardContent,
  feishuMarkdownWithMentions,
  feishuPostContent,
  hasFeishuMention,
  isOpenId,
} from "./feishu-render";
import { type FeishuSocketFactory, FeishuTransport } from "./feishu-transport";

/** Feishu takes files up to 30 MB in a message. */
const FEISHU_FILE_BYTES_LIMIT = 30 * 1024 * 1024;
const RATE_LIMIT_RETRIES = 3;
const RATE_LIMIT_WAIT_S = 2;
/** Cooldown after a tenant lacks CardKit v2 scopes, before probing CardKit again. */
const CARDKIT_PERMISSION_COOLDOWN_MS = 10 * 60_000;
const TRACKED_MESSAGES_LIMIT = 500;

/** Feishu's own emoji names. A reaction failure never fails the answer. */
const REACTIONS: Record<StatusReaction, string> = {
  received: "OnIt",
  done: "DONE",
  failed: "CrossMark",
  stopped: "OK",
};

type FeishuTrackedMessage =
  | {
      mode: "cardkit_v2";
      messageId: string;
      cardId: string;
      sequence: number;
      buttonSignature: string;
    }
  | {
      mode: "classic_card";
      messageId: string;
    }
  | {
      mode: "post";
      messageId: string;
    };

/** The credentials of one Feishu connection: a self-built app of the user's own tenant. */
export interface FeishuCredentials {
  appId: string;
  appSecret: string;
}

/** The Feishu side of one app. It never logs message text. */
class FeishuAdapter implements MessagingAdapter {
  readonly platform = "feishu" as const;
  readonly #api: FeishuApi;
  readonly #appId: string;
  readonly #state: LocalAppState;
  readonly #rateLimited: (retryAt: string) => void;
  readonly #messages = new Map<string, FeishuTrackedMessage>();
  #cardKitDisabledUntil = 0;

  constructor(api: FeishuApi, appId: string, state: LocalAppState, options: MessagingDriverOptions) {
    this.#api = api;
    this.#appId = appId;
    this.#state = state;
    this.#rateLimited = options.rateLimited;
  }

  /** Checks the App ID and App Secret, and reads the bot's id and name. */
  identify(): Effect.Effect<ConnectionIdentity, MessagingAdapterError> {
    return Effect.gen({ self: this }, function* () {
      const bot = yield* Effect.tryPromise({
        try: () => this.#api.bot(),
        catch: (cause) =>
          new MessagingAdapterError({
            cause:
              cause instanceof FeishuApiError && cause.invalidCredentials
                ? new MessagingConnectionError("invalid_token")
                : cause,
          }),
      });
      this.#state.botOpenId = bot.openId;
      this.#state.botName = bot.name;
      return {
        workspaceId: this.#appId,
        workspaceName: bot.name || this.#appId,
        botUserId: bot.openId,
        appId: this.#appId,
        missingScopes: [],
      };
    });
  }

  readonly post = Effect.fnUntraced(function* (this: FeishuAdapter, target: MessageTarget, body: MessageBody) {
    const hasButtons = Boolean(body.buttons?.length);
    if (hasButtons && this.#supportsInteractiveCards()) {
      const sent = yield* this.#postInteractiveWithFallback(target, body);
      this.#syncMenu(target, sent.messageId, body.buttons);
      return sent.messageId;
    }
    const id = yield* this.#send(target, "post", feishuPostContent(this.#statusText(body)));
    this.#rememberMessage(id, { mode: "post", messageId: id });
    this.#syncMenu(target, id, body.buttons);
    return id;
  });

  readonly edit = Effect.fnUntraced(function* (
    this: FeishuAdapter,
    target: MessageTarget,
    messageId: string,
    body: MessageBody,
  ) {
    const tracked = this.#messages.get(messageId);
    if (!tracked || tracked.mode === "post") {
      const activeId = tracked?.messageId ?? messageId;
      yield* this.#call(() => this.#api.update(activeId, "post", feishuPostContent(this.#statusText(body))));
      this.#syncMenu(target, activeId, body.buttons);
      return;
    }

    if (tracked.mode === "cardkit_v2") {
      const cardKitResult = yield* Effect.result(this.#updateCardKitInPlace(tracked, body));
      if (Result.isSuccess(cardKitResult)) {
        this.#syncMenu(target, tracked.messageId, body.buttons);
        return;
      }
      const failure = cardKitResult.failure;
      this.#noteCardKitFailure(failure.cause);
      if (!this.#isCardFallbackError(failure.cause)) return yield* Effect.fail(failure);

      const patched = yield* this.#tryPatchClassicCard(tracked.messageId, body);
      if (patched.ok) {
        this.#rememberMessage(messageId, { mode: "classic_card", messageId: tracked.messageId });
        this.#syncMenu(target, tracked.messageId, body.buttons);
        return;
      }

      if (this.#shouldKeepExistingProgressCard(body, failure.cause, patched.cause)) return;
      yield* this.#degradeToFallbackPost(target, messageId, tracked.messageId, body);
      return;
    }

    // Classic interactive card: patch in place, or degrade gracefully to a post if patching is rejected.
    const patched = yield* this.#tryPatchClassicCard(tracked.messageId, body);
    if (patched.ok) {
      this.#syncMenu(target, tracked.messageId, body.buttons);
      return;
    }
    if (patched.cause && !this.#isCardFallbackError(patched.cause))
      return yield* Effect.fail(new MessagingAdapterError({ cause: patched.cause }));
    if (this.#shouldKeepExistingProgressCard(body, patched.cause)) return;
    yield* this.#degradeToFallbackPost(target, messageId, tracked.messageId, body);
  });

  remove(_target: MessageTarget, messageId: string): Effect.Effect<void, MessagingAdapterError> {
    const tracked = this.#messages.get(messageId);
    this.#messages.delete(messageId);
    this.#state.forgetMenu(messageId);
    if (tracked && tracked.messageId !== messageId) {
      this.#state.forgetMenu(tracked.messageId);
      return this.#call(() => this.#api.remove(tracked.messageId)).pipe(
        Effect.andThen(this.#call(() => this.#api.remove(messageId)).pipe(Effect.catch(() => Effect.void))),
      );
    }
    return this.#call(() => this.#api.remove(messageId));
  }

  /** Feishu has no private message in a group, so the text is a reply that everyone in the chat sees. */
  postPrivate(target: MessageTarget, _userId: string, text: string): Effect.Effect<void, MessagingAdapterError> {
    return this.post(target, { text }).pipe(Effect.asVoid);
  }

  readonly react = Effect.fnUntraced(function* (
    this: FeishuAdapter,
    _target: MessageTarget,
    messageId: string,
    reaction: StatusReaction,
    on: boolean,
  ) {
    yield* this.#setReaction(messageId, REACTIONS[reaction], on);
  });

  readonly addEmoji = Effect.fnUntraced(function* (
    this: FeishuAdapter,
    _target: MessageTarget,
    messageId: string,
    emoji: string,
  ) {
    // A workflow names an emoji; Feishu takes only its own names, so an unknown one is skipped.
    if (/^[A-Za-z_]+$/u.test(emoji)) yield* this.#setReaction(messageId, emoji, true);
  });

  readonly postAnswer = Effect.fnUntraced(function* (
    this: FeishuAdapter,
    target: MessageTarget,
    markdown: string,
    replaceMessageId: string | null,
  ) {
    const [first = "", ...rest] = feishuChunks(markdown);
    let firstId: string | null = null;
    // An edit notifies nobody, so an answer that mentions a person replaces the status post with a new one.
    if (replaceMessageId && !hasFeishuMention(first)) {
      const tracked = this.#messages.get(replaceMessageId);
      if (tracked && tracked.mode !== "post") {
        const finalized = yield* this.#tryFinalizeCardInPlace(replaceMessageId, tracked, first);
        if (finalized) {
          firstId = tracked.messageId;
          this.#state.forgetMenu(replaceMessageId);
          this.#state.forgetMenu(tracked.messageId);
        }
      } else {
        const activeId = tracked?.messageId ?? replaceMessageId;
        const updated = yield* Effect.result(
          this.#call(() => this.#api.update(activeId, "post", feishuPostContent(first))),
        );
        if (Result.isSuccess(updated)) {
          firstId = activeId;
          this.#state.forgetMenu(replaceMessageId);
          this.#state.forgetMenu(activeId);
        }
      }
    }
    if (firstId === null) {
      firstId = yield* this.#send(target, "post", feishuPostContent(first));
      // After the post: when the post fails, the status post stays for the next attempt to edit.
      if (replaceMessageId) yield* this.remove(target, replaceMessageId).pipe(Effect.catch(() => Effect.void));
    }
    for (const chunk of rest) yield* this.#send(target, "post", feishuPostContent(chunk));
    return firstId;
  });

  readonly upload = Effect.fnUntraced(function* (
    this: FeishuAdapter,
    target: MessageTarget,
    files: MessagingAnswerFile[],
  ) {
    const skipped: string[] = [];
    for (const file of files) {
      const sent = yield* Effect.result(
        Effect.gen({ self: this }, function* () {
          const size = yield* Effect.tryPromise({
            try: () => stat(file.path).then((info) => info.size),
            catch: (cause) => new MessagingAdapterError({ cause }),
          });
          if (size === 0 || size > FEISHU_FILE_BYTES_LIMIT) return false;
          const key = yield* this.#call(() => this.#api.uploadFile(file.path, file.name.slice(0, 255) || "file"));
          yield* this.#send(target, "file", JSON.stringify({ file_key: key }));
          return true;
        }),
      );
      if (Result.isFailure(sent) || !sent.success) skipped.push(file.name);
    }
    return skipped;
  });

  history(
    platformChannelId: string,
    threadKey: string,
    afterId: string | null,
    beforeId: string,
  ): Effect.Effect<ContextEntry[], MessagingAdapterError> {
    return Effect.sync(() => this.#state.history(platformChannelId, threadKey, afterId, beforeId));
  }

  /** What the host saw of the chat since it started: the app does not read chat history. */
  recent(
    platformChannelId: string,
    threadKey: string | null,
    limit: number,
  ): Effect.Effect<ContextEntry[], MessagingAdapterError> {
    return Effect.sync(() => this.#state.recent(platformChannelId, threadKey, limit));
  }

  readonly download = Effect.fnUntraced(function* (
    this: FeishuAdapter,
    file: InboundFile,
    destination: string,
    maxBytes: number,
  ) {
    const resource = feishuResourceOf(file);
    if (!resource) return yield* new MessagingAdapterError({ cause: new Error("unknown_file") });
    yield* this.#call(() => this.#api.download(resource.messageId, resource.key, resource.type, destination, maxBytes));
  });

  readonly authorName = Effect.fnUntraced(function* (this: FeishuAdapter, userId: string) {
    const known = this.#state.name(userId);
    if (known) return known;
    // Reading a name needs the contact permission; without it the id stands in.
    const name = yield* Effect.promise(() => this.#api.userName(userId).catch(() => null));
    if (name) this.#state.rememberName(userId, name);
    return name ?? userId;
  });

  readonly placeName = Effect.fnUntraced(function* (this: FeishuAdapter, platformChannelId: string) {
    const known = this.#state.chatName(platformChannelId);
    if (known) return known;
    const chat = yield* Effect.result(this.#call(() => this.#api.chat(platformChannelId)));
    if (Result.isFailure(chat)) return platformChannelId;
    const name =
      chat.success.name || (chat.success.mode === "p2p" ? sourceText("status.messaging.feishuDirectChat") : "");
    if (name) this.#state.rememberChatName(platformChannelId, name);
    return name || platformChannelId;
  });

  readonly places = Effect.fnUntraced(function* (this: FeishuAdapter) {
    const chats = yield* this.#call(() => this.#api.chats(100));
    const places: MessagingPlace[] = chats.map((chat) => {
      if (chat.name) this.#state.rememberChatName(chat.chatId, chat.name);
      return { id: chat.chatId, name: chat.name || chat.chatId, kind: chat.mode === "p2p" ? "private" : "channel" };
    });
    return places;
  });

  mention(userId: string): string {
    return isOpenId(userId) ? `@${userId}` : userId;
  }

  #supportsInteractiveCards(): boolean {
    return Boolean(this.#api.createCardKit || this.#api.patchCard);
  }

  #canUseCardKit(): boolean {
    return Boolean(this.#api.createCardKit) && Date.now() >= this.#cardKitDisabledUntil;
  }

  #noteCardKitFailure(cause: unknown): void {
    if (!(cause instanceof FeishuApiError)) return;
    if (cause.cardKitPermissionDenied) this.#cardKitDisabledUntil = Date.now() + CARDKIT_PERMISSION_COOLDOWN_MS;
    if (cause.rateLimited) this.#rateLimited(new Date(Date.now() + RATE_LIMIT_WAIT_S * 1_000).toISOString());
  }

  #isCardFallbackError(cause: unknown): boolean {
    return cause instanceof FeishuApiError && cause.cardKitFallbackEligible;
  }

  #shouldKeepExistingProgressCard(body: MessageBody, ...causes: unknown[]): boolean {
    if (!isProgressOnlyButtons(body.buttons)) return false;
    return causes.some((cause) => cause instanceof FeishuApiError && cause.rateLimited);
  }

  #postInteractiveWithFallback(
    target: MessageTarget,
    body: MessageBody,
  ): Effect.Effect<FeishuTrackedMessage, MessagingAdapterError> {
    return Effect.gen({ self: this }, function* () {
      const hint = this.#menuHint(body);
      const createCardKit = this.#api.createCardKit;
      if (createCardKit && this.#canUseCardKit()) {
        const streaming = isProgressOnlyButtons(body.buttons);
        const cardJson = feishuCardKitV2Content(body, { streaming, fallbackHint: hint });
        const cardKitSend = yield* Effect.result(
          Effect.gen({ self: this }, function* () {
            const cardId = yield* this.#tryOnce(() => createCardKit(cardJson));
            const id = yield* this.#sendOnce(target, "interactive", feishuCardKitMessageContent(cardId));
            return { cardId, id };
          }),
        );
        if (Result.isSuccess(cardKitSend)) {
          const tracked: FeishuTrackedMessage = {
            mode: "cardkit_v2",
            messageId: cardKitSend.success.id,
            cardId: cardKitSend.success.cardId,
            sequence: 1,
            buttonSignature: buttonSignatureOf(body.buttons),
          };
          this.#rememberMessage(tracked.messageId, tracked);
          return tracked;
        }
        this.#noteCardKitFailure(cardKitSend.failure.cause);
        if (!this.#isCardFallbackError(cardKitSend.failure.cause)) return yield* Effect.fail(cardKitSend.failure);
      }

      const classicJson = feishuClassicCardContent(body, { fallbackHint: hint });
      const classicSend = yield* Effect.result(this.#sendOnce(target, "interactive", classicJson));
      if (Result.isSuccess(classicSend)) {
        const tracked: FeishuTrackedMessage = { mode: "classic_card", messageId: classicSend.success };
        this.#rememberMessage(tracked.messageId, tracked);
        return tracked;
      }
      if (classicSend.failure.cause instanceof FeishuApiError && classicSend.failure.cause.rateLimited)
        this.#rateLimited(new Date(Date.now() + RATE_LIMIT_WAIT_S * 1_000).toISOString());
      if (!this.#isCardFallbackError(classicSend.failure.cause)) return yield* Effect.fail(classicSend.failure);

      const postId = yield* this.#send(target, "post", feishuPostContent(this.#statusText(body)));
      const tracked: FeishuTrackedMessage = { mode: "post", messageId: postId };
      this.#rememberMessage(tracked.messageId, tracked);
      return tracked;
    });
  }

  #updateCardKitInPlace(
    tracked: Extract<FeishuTrackedMessage, { mode: "cardkit_v2" }>,
    body: MessageBody,
  ): Effect.Effect<void, MessagingAdapterError> {
    return Effect.gen({ self: this }, function* () {
      if (Date.now() < this.#cardKitDisabledUntil)
        return yield* Effect.fail(
          new MessagingAdapterError({ cause: new FeishuApiError(99991672, "cardkit cooldown", 403) }),
        );
      const nextSequence = tracked.sequence + 1;
      const nextSignature = buttonSignatureOf(body.buttons);
      const sameButtons = nextSignature === tracked.buttonSignature;
      const streamElement = this.#api.streamCardKitElement;
      const updateCardKit = this.#api.updateCardKit;
      if (sameButtons && body.buttons?.length && streamElement) {
        yield* this.#tryOnce(() =>
          streamElement(
            tracked.cardId,
            FEISHU_CARD_CONTENT_ELEMENT_ID,
            feishuMarkdownWithMentions(body.text),
            nextSequence,
          ),
        );
      } else if (updateCardKit) {
        const cardJson = feishuCardKitV2Content(body, {
          streaming: isProgressOnlyButtons(body.buttons),
          fallbackHint: this.#menuHint(body),
        });
        yield* this.#tryOnce(() => updateCardKit(tracked.cardId, cardJson, nextSequence));
      } else {
        return yield* Effect.fail(
          new MessagingAdapterError({ cause: new FeishuApiError(300300, "cardkit update unavailable", 400) }),
        );
      }
      tracked.sequence = nextSequence;
      tracked.buttonSignature = nextSignature;
    });
  }

  #tryPatchClassicCard(
    messageId: string,
    body: MessageBody,
  ): Effect.Effect<{ ok: true } | { ok: false; cause?: unknown }> {
    const patchCard = this.#api.patchCard;
    if (!patchCard) return Effect.succeed({ ok: false });
    const cardJson = feishuClassicCardContent(body, { fallbackHint: this.#menuHint(body) });
    return Effect.result(this.#tryOnce(() => patchCard(messageId, cardJson))).pipe(
      Effect.map((result) => {
        if (Result.isSuccess(result)) return { ok: true as const };
        if (result.failure.cause instanceof FeishuApiError && result.failure.cause.rateLimited)
          this.#rateLimited(new Date(Date.now() + RATE_LIMIT_WAIT_S * 1_000).toISOString());
        return { ok: false as const, cause: result.failure.cause };
      }),
    );
  }

  #degradeToFallbackPost(
    target: MessageTarget,
    logicalMessageId: string,
    previousMessageId: string,
    body: MessageBody,
  ): Effect.Effect<void, MessagingAdapterError> {
    return Effect.gen({ self: this }, function* () {
      const postId = yield* this.#send(target, "post", feishuPostContent(this.#statusText(body)));
      this.#state.forgetMenu(logicalMessageId);
      if (previousMessageId !== logicalMessageId) this.#state.forgetMenu(previousMessageId);
      this.#rememberMessage(logicalMessageId, { mode: "post", messageId: postId });
      this.#syncMenu(target, postId, body.buttons);
    });
  }

  #tryFinalizeCardInPlace(
    logicalMessageId: string,
    tracked: Exclude<FeishuTrackedMessage, { mode: "post" }>,
    markdown: string,
  ): Effect.Effect<boolean> {
    return Effect.gen({ self: this }, function* () {
      const updateCardKit = this.#api.updateCardKit;
      if (tracked.mode === "cardkit_v2" && updateCardKit && Date.now() >= this.#cardKitDisabledUntil) {
        const nextSequence = tracked.sequence + 1;
        const finalCard = feishuCardKitV2Content({ text: markdown }, { streaming: false, template: "green" });
        const updated = yield* Effect.result(
          this.#tryOnce(() => updateCardKit(tracked.cardId, finalCard, nextSequence)),
        );
        if (Result.isSuccess(updated)) {
          tracked.sequence = nextSequence;
          tracked.buttonSignature = "";
          return true;
        }
        this.#noteCardKitFailure(updated.failure.cause);
      }
      const patched = yield* this.#tryPatchClassicCard(tracked.messageId, { text: markdown });
      if (patched.ok) {
        this.#rememberMessage(logicalMessageId, { mode: "classic_card", messageId: tracked.messageId });
        return true;
      }
      return false;
    });
  }

  #rememberMessage(key: string, entry: FeishuTrackedMessage): void {
    this.#messages.delete(key);
    this.#messages.set(key, entry);
    while (this.#messages.size > TRACKED_MESSAGES_LIMIT) {
      const oldest = this.#messages.keys().next();
      if (oldest.done) break;
      this.#messages.delete(oldest.value);
    }
  }

  #syncMenu(target: MessageTarget, messageId: string, buttons: MessageBody["buttons"]): void {
    if (buttons?.length)
      this.#state.rememberMenu(messageId, {
        chatId: target.platformChannelId,
        threadKey: this.#threadKey(target),
        buttons,
      });
    else this.#state.forgetMenu(messageId);
  }

  #menuHint(body: MessageBody): string | undefined {
    const actions = new Set(body.buttons?.map((button) => button.action));
    const parts = [
      actions.has("accept") && actions.has("decline") ? sourceText("status.messaging.approvalMenu") : "",
      actions.has("stop") ? sourceText("status.messaging.stopMenu") : "",
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(" ") : undefined;
  }

  /** Status text from the host, with its buttons as a numbered menu. */
  #statusText(body: MessageBody): string {
    const hint = this.#menuHint(body);
    return hint ? `${body.text}\n\n${hint}` : body.text;
  }

  #threadKey(target: MessageTarget): string {
    return target.replyThreadId ?? "direct";
  }

  /** A reply to the conversation's first message in a group, or a new message in a direct chat. */
  #send(target: MessageTarget, type: FeishuMessageType, content: string): Effect.Effect<string, MessagingAdapterError> {
    const reply = target.replyThreadId;
    return this.#call(() =>
      reply ? this.#api.reply(reply, type, content) : this.#api.send(target.platformChannelId, type, content),
    ).pipe(Effect.tap((id) => Effect.sync(() => this.#state.rememberThread(id, this.#threadKey(target)))));
  }

  #sendOnce(
    target: MessageTarget,
    type: FeishuMessageType,
    content: string,
  ): Effect.Effect<string, MessagingAdapterError> {
    const reply = target.replyThreadId;
    return this.#tryOnce(() =>
      reply ? this.#api.reply(reply, type, content) : this.#api.send(target.platformChannelId, type, content),
    ).pipe(Effect.tap((id) => Effect.sync(() => this.#state.rememberThread(id, this.#threadKey(target)))));
  }

  #tryOnce<A>(run: () => Promise<A>): Effect.Effect<A, MessagingAdapterError> {
    return Effect.tryPromise({ try: run, catch: (cause) => new MessagingAdapterError({ cause }) });
  }

  #setReaction(messageId: string, emojiType: string, on: boolean): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const existing = this.#state.reaction(messageId, emojiType);
      if (on && !existing) {
        const id = yield* this.#call(() => this.#api.addReaction(messageId, emojiType));
        this.#state.rememberReaction(messageId, emojiType, id);
      } else if (!on && existing) {
        this.#state.rememberReaction(messageId, emojiType, null);
        yield* this.#call(() => this.#api.removeReaction(messageId, existing));
      }
    }).pipe(Effect.catch(() => Effect.void));
  }

  #call<A>(run: () => Promise<A>, attempt = 0): Effect.Effect<A, MessagingAdapterError> {
    return Effect.tryPromise({ try: run, catch: (cause) => new MessagingAdapterError({ cause }) }).pipe(
      Effect.catch((failure) => {
        const error = failure.cause;
        if (!(error instanceof FeishuApiError) || !error.rateLimited || attempt >= RATE_LIMIT_RETRIES)
          return Effect.fail(failure);
        const waitS = RATE_LIMIT_WAIT_S * (attempt + 1);
        this.#rateLimited(new Date(Date.now() + waitS * 1_000).toISOString());
        return Effect.sleep(waitS * 1_000).pipe(Effect.andThen(this.#call(run, attempt + 1)));
      }),
    );
  }
}

function buttonSignatureOf(buttons: MessageBody["buttons"]): string {
  if (!buttons?.length) return "";
  return buttons.map((button) => `${button.action}:${button.token}:${button.label}`).join("|");
}

function isProgressOnlyButtons(buttons: MessageBody["buttons"]): boolean {
  return Boolean(buttons && buttons.length > 0 && buttons.every((button) => button.action === "stop"));
}

export interface FeishuDriverOptions {
  /** Replaces the Feishu API, for tests. */
  api?: (credentials: FeishuCredentials) => FeishuApi;
  /** Replaces the long connection, for tests. */
  socket?: FeishuSocketFactory;
}

/** Each connection is one self-built Feishu app of the user's tenant, connected from this computer. */
export function feishuDriver(options: FeishuDriverOptions = {}): MessagingDriver {
  const apps = new LocalAppStates();
  const makeApi = options.api ?? ((credentials) => createFeishuApi(credentials.appId, credentials.appSecret));
  return {
    platform: "feishu",
    requiredCredential: "appSecret",
    createAdapter(values, driverOptions) {
      const credentials = feishuCredentials(values);
      return new FeishuAdapter(makeApi(credentials), credentials.appId, apps.get(credentials.appId), driverOptions);
    },
    createTransport(values) {
      const credentials = feishuCredentials(values);
      return new FeishuTransport({
        appId: credentials.appId,
        appSecret: credentials.appSecret,
        state: apps.get(credentials.appId),
        ...(options.socket ? { socket: options.socket } : {}),
      });
    },
  };
}

export function feishuCredentials(values: Record<string, string>): FeishuCredentials {
  return { appId: values.appId ?? "", appSecret: values.appSecret ?? "" };
}
