import { BRAND_NAME } from "@crewbot/contracts/brand";
import { sourceText } from "@crewbot/i18n/source";
import { Effect, Result } from "effect";
import { type LocalAppState, LocalAppStates } from "../local-app-state";
import { chunkMarkdown } from "../messaging-chunks";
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
  type MessagingTransport,
  type TransportSink,
} from "../messaging-types";
import { createDingTalkApi, type DingTalkActionCard, type DingTalkApi, DingTalkApiError } from "./dingtalk-api";
import {
  DINGTALK_DIRECT_THREAD,
  dingtalkCardActionEvent,
  dingtalkDestination,
  dingtalkMessageEvent,
} from "./dingtalk-events";
import { type DingTalkStream, type DingTalkStreamFactory, openDingTalkStream } from "./dingtalk-stream";

/** DingTalk takes about 5,000 characters of Markdown in one robot message. */
const DINGTALK_TEXT_LIMIT = 4_000;
const RATE_LIMIT_RETRIES = 3;
const RATE_LIMIT_WAIT_S = 2;
/** Default minimum interval between streaming progress flushes to prevent DingTalk robot rate-limit bursts. */
const DEFAULT_STREAM_THROTTLE_MS = 1_200;
/** Cooldown before retrying optional ActionCard / AI-card endpoints after a tenant permission/not-found error. */
const CARD_API_COOLDOWN_MS = 10 * 60_000;
const STREAM_SLOTS_LIMIT = 500;
/** The title DingTalk shows in a notification and a chat list for a Markdown message. */
const TITLE_CHARACTERS = 40;
const RECENT_EVENTS = 2_000;

interface DingTalkStreamSlot {
  activeMessageId: string;
  lastSentAt: number;
  lastSentText: string;
  pending: { target: MessageTarget; body: MessageBody; rendered: string } | null;
  timer: ReturnType<typeof setTimeout> | null;
  inFlight: boolean;
  closed: boolean;
}

/** The credentials of one DingTalk connection: an internal app of the user's own organization. */
export interface DingTalkCredentials {
  clientId: string;
  clientSecret: string;
}

/** A post's id: the place it is in and DingTalk's process query key, which a recall names. */
function postId(placeId: string, key: string): string {
  return `${placeId}|${key}`;
}

function postOf(id: string): { placeId: string; key: string } | null {
  const at = id.lastIndexOf("|");
  return at > 0 ? { placeId: id.slice(0, at), key: id.slice(at + 1) } : null;
}

function titleOf(markdown: string): string {
  const line =
    markdown
      .split("\n")
      .map((value) => value.replace(/^[#>*\-\s`]+/u, "").trim())
      .find(Boolean) ?? "";
  return line.slice(0, TITLE_CHARACTERS) || BRAND_NAME;
}

function isApprovalButtons(buttons: MessageBody["buttons"]): boolean {
  if (!buttons?.length) return false;
  const actions = new Set(buttons.map((button) => button.action));
  return actions.has("accept") && actions.has("decline");
}

function actionUrlFor(action: NonNullable<MessageBody["buttons"]>[number]["action"]): string {
  const reply = action === "accept" ? "1" : action === "decline" ? "2" : "stop";
  return `dtmd://dingtalkclient/sendMessage?content=${encodeURIComponent(reply)}`;
}

/** The DingTalk side of one app. It never logs message text. */
class DingTalkAdapter implements MessagingAdapter {
  readonly platform = "dingtalk" as const;
  readonly #api: DingTalkApi;
  readonly #clientId: string;
  readonly #state: LocalAppState;
  readonly #rateLimited: (retryAt: string) => void;
  readonly #streamThrottleMs: number;
  readonly #slots = new Map<string, DingTalkStreamSlot>();
  #actionCardDisabledUntil = 0;
  #updateCardDisabledUntil = 0;

  constructor(
    api: DingTalkApi,
    clientId: string,
    state: LocalAppState,
    options: MessagingDriverOptions,
    streamThrottleMs = DEFAULT_STREAM_THROTTLE_MS,
  ) {
    this.#api = api;
    this.#clientId = clientId;
    this.#state = state;
    this.#rateLimited = options.rateLimited;
    this.#streamThrottleMs = Math.max(0, streamThrottleMs);
  }

  /** Checks the Client ID and Client Secret. DingTalk does not name the robot to its own app. */
  identify(): Effect.Effect<ConnectionIdentity, MessagingAdapterError> {
    return Effect.gen({ self: this }, function* () {
      yield* Effect.tryPromise({
        try: () => this.#api.verify(),
        catch: (cause) =>
          new MessagingAdapterError({
            cause:
              cause instanceof DingTalkApiError && cause.invalidCredentials
                ? new MessagingConnectionError("invalid_token")
                : cause,
          }),
      });
      return {
        workspaceId: this.#clientId,
        workspaceName: sourceText("status.messaging.dingtalkAppName", { id: this.#clientId }),
        botUserId: this.#state.botOpenId || this.#clientId,
        appId: this.#clientId,
        missingScopes: [],
      };
    });
  }

  readonly post = Effect.fnUntraced(function* (this: DingTalkAdapter, target: MessageTarget, body: MessageBody) {
    const rendered = this.#statusText(body);
    let id: string | null = null;
    if (isApprovalButtons(body.buttons) && this.#api.sendActionCard && Date.now() >= this.#actionCardDisabledUntil) {
      const card: DingTalkActionCard = {
        title: titleOf(body.text),
        text: rendered,
        buttons: (body.buttons ?? []).map((button) => ({
          title: button.label,
          actionURL: actionUrlFor(button.action),
        })),
      };
      const sent = yield* Effect.result(this.#sendActionCardOnce(target, card));
      if (Result.isSuccess(sent)) {
        id = sent.success;
      } else {
        const cause = sent.failure.cause;
        this.#noteCardFailure("action", cause);
        if (!(cause instanceof DingTalkApiError && cause.cardFallbackEligible)) return yield* Effect.fail(sent.failure);
      }
    }
    if (id === null) id = yield* this.#send(target, rendered);
    this.#initSlot(id, rendered);
    this.#syncMenu(target, id, body.buttons);
    return id;
  });

  /**
   * Coalesces and throttles rapid streaming progress edits to prevent DingTalk rate-limit bursts,
   * while flushing final non-button edits (such as resolved approvals) promptly.
   */
  readonly edit = Effect.fnUntraced(function* (
    this: DingTalkAdapter,
    target: MessageTarget,
    messageId: string,
    body: MessageBody,
  ) {
    const slot = this.#ensureSlot(messageId);
    const rendered = this.#statusText(body);
    this.#syncMenu(target, slot.activeMessageId, body.buttons);
    if (slot.activeMessageId !== messageId && !body.buttons?.length) this.#state.forgetMenu(messageId);

    // Final non-button edit (e.g. approval resolved or stopped notice): cancel pending throttle and flush promptly.
    if (!body.buttons?.length) {
      this.#cancelTimer(slot);
      slot.pending = null;
      slot.closed = true;
      if (rendered === slot.lastSentText) return;
      yield* this.#deliverUpdate(messageId, slot, target, body, rendered, true);
      return;
    }

    if (slot.closed) return;
    if (rendered === slot.lastSentText && slot.pending === null) return;
    slot.pending = { target, body, rendered };

    const elapsed = Date.now() - slot.lastSentAt;
    if (!slot.inFlight && elapsed >= this.#streamThrottleMs) {
      this.#cancelTimer(slot);
      yield* this.#flushPending(messageId, slot);
      return;
    }
    this.#scheduleFlush(messageId, slot, Math.max(0, this.#streamThrottleMs - elapsed));
  });

  remove(_target: MessageTarget, messageId: string): Effect.Effect<void, MessagingAdapterError> {
    const activeId = this.#closeSlot(messageId) ?? messageId;
    this.#state.forgetMenu(messageId);
    if (activeId !== messageId) this.#state.forgetMenu(activeId);
    const post = postOf(activeId);
    if (!post) return Effect.void;
    return this.#call(() => this.#api.recall(dingtalkDestination(post.placeId), post.key));
  }

  /** A robot has no private message in a group, so the text is a post that everyone in it sees. */
  postPrivate(target: MessageTarget, _userId: string, text: string): Effect.Effect<void, MessagingAdapterError> {
    return this.post(target, { text }).pipe(Effect.asVoid);
  }

  /** A robot cannot react to a message. */
  react(): Effect.Effect<void, MessagingAdapterError> {
    return Effect.void;
  }

  readonly postAnswer = Effect.fnUntraced(function* (
    this: DingTalkAdapter,
    target: MessageTarget,
    markdown: string,
    replaceMessageId: string | null,
  ) {
    // Stop any queued progress flush before sending the final answer so stale tokens never arrive after it.
    if (replaceMessageId) this.#freezeSlot(replaceMessageId);
    const [first = "", ...rest] = chunkMarkdown(markdown, DINGTALK_TEXT_LIMIT);
    const firstId = yield* this.#send(target, first);
    // After the post: when the post fails, the status post stays.
    if (replaceMessageId) yield* this.remove(target, replaceMessageId).pipe(Effect.catch(() => Effect.void));
    for (const chunk of rest) yield* this.#send(target, chunk);
    return firstId;
  });

  /** A robot sends files only through DingTalk's media upload, which this connection does not use yet. */
  upload(_target: MessageTarget, files: MessagingAnswerFile[]): Effect.Effect<string[], MessagingAdapterError> {
    return Effect.succeed(files.map((file) => file.name));
  }

  history(
    platformChannelId: string,
    threadKey: string,
    afterId: string | null,
    beforeId: string,
  ): Effect.Effect<ContextEntry[], MessagingAdapterError> {
    return Effect.sync(() => this.#state.history(platformChannelId, threadKey, afterId, beforeId));
  }

  /** What the host saw since it started: a robot does not read chat history. */
  recent(
    platformChannelId: string,
    threadKey: string | null,
    limit: number,
  ): Effect.Effect<ContextEntry[], MessagingAdapterError> {
    return Effect.sync(() => this.#state.recent(platformChannelId, threadKey, limit));
  }

  download(file: InboundFile, destination: string, maxBytes: number): Effect.Effect<void, MessagingAdapterError> {
    return this.#call(() => this.#api.download(file.url, destination, maxBytes));
  }

  authorName(userId: string): Effect.Effect<string, MessagingAdapterError> {
    return Effect.sync(() => this.#state.name(userId) ?? userId);
  }

  placeName(platformChannelId: string): Effect.Effect<string, MessagingAdapterError> {
    return Effect.sync(() => {
      const destination = dingtalkDestination(platformChannelId);
      if (destination.kind === "user") return this.#state.name(destination.staffId) ?? destination.staffId;
      return this.#state.chatName(platformChannelId) ?? platformChannelId;
    });
  }

  /** The groups and people that wrote to the robot since the host started: DingTalk lists neither. */
  places(): Effect.Effect<MessagingPlace[], MessagingAdapterError> {
    return Effect.sync(() =>
      this.#state.knownChats().map((chat): MessagingPlace => ({ id: chat.chatId, name: chat.name, kind: "channel" })),
    );
  }

  mention(userId: string): string {
    return `@${this.#state.name(userId) ?? userId}`;
  }

  #initSlot(messageId: string, rendered: string): DingTalkStreamSlot {
    const slot: DingTalkStreamSlot = {
      activeMessageId: messageId,
      lastSentAt: Date.now(),
      lastSentText: rendered,
      pending: null,
      timer: null,
      inFlight: false,
      closed: false,
    };
    this.#slots.delete(messageId);
    this.#slots.set(messageId, slot);
    while (this.#slots.size > STREAM_SLOTS_LIMIT) {
      const oldest = this.#slots.entries().next();
      if (oldest.done) break;
      this.#cancelTimer(oldest.value[1]);
      this.#slots.delete(oldest.value[0]);
    }
    return slot;
  }

  #ensureSlot(messageId: string): DingTalkStreamSlot {
    const existing = this.#slots.get(messageId);
    if (existing) return existing;
    const slot = this.#initSlot(messageId, "");
    slot.lastSentAt = 0;
    return slot;
  }

  #cancelTimer(slot: DingTalkStreamSlot): void {
    if (!slot.timer) return;
    clearTimeout(slot.timer);
    slot.timer = null;
  }

  #freezeSlot(messageId: string): void {
    const slot = this.#slots.get(messageId);
    if (!slot) return;
    this.#cancelTimer(slot);
    slot.pending = null;
    slot.closed = true;
  }

  #closeSlot(messageId: string): string | null {
    const slot = this.#slots.get(messageId);
    if (!slot) return null;
    this.#cancelTimer(slot);
    slot.pending = null;
    slot.closed = true;
    this.#slots.delete(messageId);
    return slot.activeMessageId;
  }

  #scheduleFlush(messageId: string, slot: DingTalkStreamSlot, delayMs: number): void {
    if (slot.timer || slot.closed) return;
    const timer = setTimeout(() => {
      slot.timer = null;
      if (slot.closed || slot.inFlight || !slot.pending) return;
      Effect.runFork(this.#flushPending(messageId, slot).pipe(Effect.catch(() => Effect.void)));
    }, delayMs);
    timer.unref?.();
    slot.timer = timer;
  }

  #flushPending(logicalMessageId: string, slot: DingTalkStreamSlot): Effect.Effect<void, MessagingAdapterError> {
    return Effect.gen({ self: this }, function* () {
      const next = slot.pending;
      slot.pending = null;
      if (!next || slot.closed || next.rendered === slot.lastSentText) return;
      slot.inFlight = true;
      const result = yield* Effect.result(
        this.#deliverUpdate(logicalMessageId, slot, next.target, next.body, next.rendered, false),
      );
      slot.inFlight = false;
      if (Result.isSuccess(result)) {
        slot.lastSentAt = Date.now();
        slot.lastSentText = next.rendered;
      } else {
        const cause = result.failure.cause;
        if (cause instanceof DingTalkApiError && cause.rateLimited) {
          this.#rateLimited(new Date(Date.now() + RATE_LIMIT_WAIT_S * 1_000).toISOString());
          slot.lastSentAt = Date.now();
        }
        // Keep the existing status message intact on transient progress errors instead of crashing the turn.
        if (!next.body.buttons?.length) return yield* Effect.fail(result.failure);
      }
      if (slot.pending && !slot.closed) this.#scheduleFlush(logicalMessageId, slot, this.#streamThrottleMs);
    });
  }

  #deliverUpdate(
    logicalMessageId: string,
    slot: DingTalkStreamSlot,
    target: MessageTarget,
    body: MessageBody,
    rendered: string,
    finished: boolean,
  ): Effect.Effect<void, MessagingAdapterError> {
    return Effect.gen({ self: this }, function* () {
      const updateCard = this.#api.updateCard;
      const activePost = postOf(slot.activeMessageId);
      if (updateCard && activePost && Date.now() >= this.#updateCardDisabledUntil) {
        const updated = yield* Effect.result(this.#tryOnce(() => updateCard(activePost.key, rendered, finished)));
        if (Result.isSuccess(updated)) {
          slot.lastSentAt = Date.now();
          slot.lastSentText = rendered;
          return;
        }
        const cause = updated.failure.cause;
        this.#noteCardFailure("stream", cause);
        if (!(cause instanceof DingTalkApiError && cause.cardFallbackEligible))
          return yield* Effect.fail(updated.failure);
      }

      // Fallback when AI-card streaming is unavailable: send a fresh Markdown message and recall the previous status.
      const previousId = slot.activeMessageId;
      const newId = yield* this.#send(target, rendered);
      slot.activeMessageId = newId;
      slot.lastSentAt = Date.now();
      slot.lastSentText = rendered;
      if (body.buttons?.length) {
        this.#state.forgetMenu(previousId);
        if (previousId !== logicalMessageId) this.#state.forgetMenu(logicalMessageId);
        this.#syncMenu(target, newId, body.buttons);
      }
      const prevPost = postOf(previousId);
      if (prevPost) {
        yield* this.#call(() => this.#api.recall(dingtalkDestination(prevPost.placeId), prevPost.key)).pipe(
          Effect.catch(() => Effect.void),
        );
      }
    });
  }

  #noteCardFailure(kind: "action" | "stream", cause: unknown): void {
    if (!(cause instanceof DingTalkApiError)) return;
    if (cause.rateLimited) this.#rateLimited(new Date(Date.now() + RATE_LIMIT_WAIT_S * 1_000).toISOString());
    const disable =
      cause.httpStatus === 403 ||
      cause.httpStatus === 404 ||
      cause.dingtalkCode.startsWith("Forbidden.") ||
      cause.dingtalkCode === "cardNotFound";
    if (!disable) return;
    const until = Date.now() + CARD_API_COOLDOWN_MS;
    if (kind === "action") this.#actionCardDisabledUntil = until;
    else this.#updateCardDisabledUntil = until;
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

  #statusText(body: MessageBody): string {
    const actions = new Set(body.buttons?.map((button) => button.action));
    const menu = [
      actions.has("accept") && actions.has("decline") ? sourceText("status.messaging.approvalMenu") : "",
      actions.has("stop") ? sourceText("status.messaging.stopMenu") : "",
    ].filter(Boolean);
    return [body.text, ...menu].join("\n\n");
  }

  #threadKey(target: MessageTarget): string {
    return target.replyThreadId ?? DINGTALK_DIRECT_THREAD;
  }

  #send(target: MessageTarget, markdown: string): Effect.Effect<string, MessagingAdapterError> {
    const placeId = target.platformChannelId;
    return this.#call(() => this.#api.sendMarkdown(dingtalkDestination(placeId), titleOf(markdown), markdown)).pipe(
      Effect.map((key) => postId(placeId, key)),
    );
  }

  #sendActionCardOnce(target: MessageTarget, card: DingTalkActionCard): Effect.Effect<string, MessagingAdapterError> {
    const sendActionCard = this.#api.sendActionCard;
    if (!sendActionCard) return Effect.fail(new MessagingAdapterError({ cause: new Error("no_action_card_api") }));
    const placeId = target.platformChannelId;
    return this.#tryOnce(() => sendActionCard(dingtalkDestination(placeId), card)).pipe(
      Effect.map((key) => postId(placeId, key)),
    );
  }

  #tryOnce<A>(run: () => Promise<A>): Effect.Effect<A, MessagingAdapterError> {
    return Effect.tryPromise({ try: run, catch: (cause) => new MessagingAdapterError({ cause }) });
  }

  #call<A>(run: () => Promise<A>, attempt = 0): Effect.Effect<A, MessagingAdapterError> {
    return Effect.tryPromise({ try: run, catch: (cause) => new MessagingAdapterError({ cause }) }).pipe(
      Effect.catch((failure) => {
        const error = failure.cause;
        if (!(error instanceof DingTalkApiError) || !error.rateLimited || attempt >= RATE_LIMIT_RETRIES)
          return Effect.fail(failure);
        const waitS = RATE_LIMIT_WAIT_S * (attempt + 1);
        this.#rateLimited(new Date(Date.now() + waitS * 1_000).toISOString());
        return Effect.sleep(waitS * 1_000).pipe(Effect.andThen(this.#call(run, attempt + 1)));
      }),
    );
  }
}

/** The inbound half of one DingTalk app: the Stream connection and the robot messages it brings. */
class DingTalkTransport implements MessagingTransport {
  readonly #credentials: DingTalkCredentials;
  readonly #state: LocalAppState;
  readonly #open: DingTalkStreamFactory;
  readonly #seen = new Set<string>();
  #sink: TransportSink | null = null;
  #stream: DingTalkStream | null = null;

  constructor(credentials: DingTalkCredentials, state: LocalAppState, open: DingTalkStreamFactory) {
    this.#credentials = credentials;
    this.#state = state;
    this.#open = open;
  }

  start(sink: TransportSink): void {
    this.#sink = sink;
    this.#connect();
  }

  reconnect(): void {
    if (!this.#sink) return;
    this.#stream?.close();
    this.#stream = null;
    this.#connect();
  }

  readonly stop = Effect.fn("DingTalkTransport.stop")(() =>
    Effect.sync(() => {
      this.#sink = null;
      this.#stream?.close();
      this.#stream = null;
    }),
  );

  #connect(): void {
    const stream: DingTalkStream = this.#open(this.#credentials.clientId, this.#credentials.clientSecret, {
      connecting: () => this.#current(stream)?.state("connecting"),
      connected: () => this.#current(stream)?.state("connected"),
      reconnecting: () => this.#current(stream)?.state("reconnecting"),
      invalidCredentials: () => this.#current(stream)?.state("invalid_token"),
      message: (data) => {
        const sink = this.#current(stream);
        if (!sink) return;
        const event = dingtalkMessageEvent(data, this.#state);
        if (!event) return;
        if (event.type === "action") sink.action(event.action);
        else if (!this.#remember(event.message.dedupKey)) sink.message(event.message);
      },
      cardAction: (data) => {
        const sink = this.#current(stream);
        if (!sink) return;
        const event = dingtalkCardActionEvent(data, this.#state);
        if (event?.type === "action") sink.action(event.action);
      },
    });
    this.#stream = stream;
  }

  #current(stream: DingTalkStream): TransportSink | null {
    return this.#stream === stream || this.#stream === null ? this.#sink : null;
  }

  #remember(key: string): boolean {
    if (this.#seen.has(key)) return true;
    this.#seen.add(key);
    if (this.#seen.size > RECENT_EVENTS) {
      const oldest = this.#seen.values().next().value;
      if (oldest !== undefined) this.#seen.delete(oldest);
    }
    return false;
  }
}

export interface DingTalkDriverOptions {
  /** Replaces the DingTalk API, for tests. */
  api?: (credentials: DingTalkCredentials) => DingTalkApi;
  /** Replaces the Stream connection, for tests. */
  stream?: DingTalkStreamFactory;
  /** Minimum interval in ms between coalesced streaming progress updates. */
  streamThrottleMs?: number;
}

/** Each connection is one internal DingTalk app of the user's organization, connected from this computer. */
export function dingtalkDriver(options: DingTalkDriverOptions = {}): MessagingDriver {
  const apps = new LocalAppStates();
  const makeApi = options.api ?? ((credentials) => createDingTalkApi(credentials.clientId, credentials.clientSecret));
  const open: DingTalkStreamFactory =
    options.stream ?? ((clientId, clientSecret, handlers) => openDingTalkStream(clientId, clientSecret, handlers));
  return {
    platform: "dingtalk",
    requiredCredential: "clientSecret",
    createAdapter(values, driverOptions) {
      const credentials = dingtalkCredentials(values);
      return new DingTalkAdapter(
        makeApi(credentials),
        credentials.clientId,
        apps.get(credentials.clientId),
        driverOptions,
        options.streamThrottleMs,
      );
    },
    createTransport(values) {
      const credentials = dingtalkCredentials(values);
      return new DingTalkTransport(credentials, apps.get(credentials.clientId), open);
    },
  };
}

export function dingtalkCredentials(values: Record<string, string>): DingTalkCredentials {
  return { clientId: values.clientId ?? "", clientSecret: values.clientSecret ?? "" };
}
