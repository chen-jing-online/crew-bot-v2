import { randomUUID } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { sourceText } from "@crewbot/i18n/source";
import type { WsFrame } from "@wecom/aibot-node-sdk";
import { Effect } from "effect";
import { LocalAppState } from "../local-app-state";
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
import { WECOM_DIRECT_THREAD, wecomMessageEvent, wecomResourceOf } from "./wecom-events";
import { WeComAuthError, type WeComClientFactory, type WeComSession, WeComSessions } from "./wecom-session";

/** WeCom takes 20,480 bytes of Markdown in one reply; Chinese text is three bytes a character. */
const WECOM_TEXT_LIMIT = 6_000;
/** WeCom takes files up to about 50 MB through the robot's upload. */
const WECOM_FILE_BYTES_LIMIT = 50 * 1024 * 1024;
/**
 * A reply to a message, and a streamed post, must happen soon after the message. Past this, the
 * robot sends a new message instead.
 */
const REPLY_WINDOW_MS = 5 * 60_000;
const RECENT_EVENTS = 2_000;
const STREAM_PREFIX = "s:";
const MESSAGE_PREFIX = "m:";

/** The credentials of one WeCom connection: a smart robot of the user's own organization. */
export interface WeComCredentials {
  botId: string;
  secret: string;
}

/** A streamed post: the message it answers, when it started, and the text it shows now. */
interface WeComStream {
  frame: WsFrame;
  startedAt: number;
  text: string;
  finished: boolean;
}

/** What the adapter and the transport of one robot share, besides the session. */
class WeComRobot {
  readonly state = new LocalAppState();
  /** The newest message frame of each conversation, which a reply streams under. */
  readonly #frames = new Map<string, { frame: WsFrame; at: number }>();
  readonly streams = new Map<string, WeComStream>();

  rememberFrame(placeId: string, threadKey: string, frame: WsFrame): void {
    const key = `${placeId}\n${threadKey}`;
    this.#frames.delete(key);
    this.#frames.set(key, { frame, at: Date.now() });
    while (this.#frames.size > RECENT_EVENTS) {
      const oldest = this.#frames.keys().next();
      if (oldest.done) break;
      this.#frames.delete(oldest.value);
    }
  }

  /** The message to reply to in a conversation, while it can still take a reply. */
  frame(placeId: string, threadKey: string): WsFrame | null {
    const entry = this.#frames.get(`${placeId}\n${threadKey}`);
    return entry && Date.now() - entry.at < REPLY_WINDOW_MS ? entry.frame : null;
  }

  stream(postId: string): { id: string; stream: WeComStream } | null {
    if (!postId.startsWith(STREAM_PREFIX)) return null;
    const id = postId.slice(STREAM_PREFIX.length);
    const stream = this.streams.get(id);
    return stream && !stream.finished && Date.now() - stream.startedAt < REPLY_WINDOW_MS ? { id, stream } : null;
  }
}

/** The WeCom side of one robot. It never logs message text. */
class WeComAdapter implements MessagingAdapter {
  readonly platform = "wecom" as const;
  readonly #session: () => WeComSession;
  readonly #botId: string;
  readonly #robot: WeComRobot;

  constructor(session: () => WeComSession, botId: string, robot: WeComRobot, _options: MessagingDriverOptions) {
    this.#session = session;
    this.#botId = botId;
    this.#robot = robot;
  }

  /** Opens the robot's connection, which checks the Bot ID and Secret. WeCom does not name the robot to it. */
  identify(): Effect.Effect<ConnectionIdentity, MessagingAdapterError> {
    return Effect.tryPromise({
      try: () => this.#session().ready(),
      catch: (cause) =>
        new MessagingAdapterError({
          cause: cause instanceof WeComAuthError ? new MessagingConnectionError("invalid_token") : cause,
        }),
    }).pipe(
      Effect.as({
        workspaceId: this.#botId,
        workspaceName: sourceText("status.messaging.wecomRobotName", { id: this.#botId.slice(0, 8) }),
        botUserId: this.#botId,
        appId: this.#botId,
        missingScopes: [],
      }),
    );
  }

  readonly post = Effect.fnUntraced(function* (this: WeComAdapter, target: MessageTarget, body: MessageBody) {
    const text = this.#statusText(body);
    const threadKey = this.#threadKey(target);
    const frame = this.#robot.frame(target.platformChannelId, threadKey);
    let id: string;
    if (frame) {
      const streamId = randomUUID();
      yield* this.#call(() => this.#session().client.replyStream(frame, streamId, text, false));
      this.#robot.streams.set(streamId, { frame, startedAt: Date.now(), text, finished: false });
      id = `${STREAM_PREFIX}${streamId}`;
    } else {
      id = yield* this.#send(target.platformChannelId, text);
    }
    if (body.buttons?.length)
      this.#robot.state.rememberMenu(id, { chatId: target.platformChannelId, threadKey, buttons: body.buttons });
    return id;
  });

  /** A streamed post changes in place; a sent message cannot change, so its menu only is kept or dropped. */
  readonly edit = Effect.fnUntraced(function* (
    this: WeComAdapter,
    target: MessageTarget,
    messageId: string,
    body: MessageBody,
  ) {
    const open = this.#robot.stream(messageId);
    if (open) {
      const text = this.#statusText(body);
      yield* this.#call(() => this.#session().client.replyStream(open.stream.frame, open.id, text, false));
      open.stream.text = text;
    }
    if (body.buttons?.length)
      this.#robot.state.rememberMenu(messageId, {
        chatId: target.platformChannelId,
        threadKey: this.#threadKey(target),
        buttons: body.buttons,
      });
    else this.#robot.state.forgetMenu(messageId);
  });

  /** A streamed post ends with the text it has; a sent message stays. A robot cannot delete a message. */
  remove(_target: MessageTarget, messageId: string): Effect.Effect<void, MessagingAdapterError> {
    this.#robot.state.forgetMenu(messageId);
    return this.#finish(messageId);
  }

  postPrivate(target: MessageTarget, _userId: string, text: string): Effect.Effect<void, MessagingAdapterError> {
    return this.post(target, { text }).pipe(Effect.asVoid);
  }

  /** A robot cannot react to a message. */
  react(): Effect.Effect<void, MessagingAdapterError> {
    return Effect.void;
  }

  readonly postAnswer = Effect.fnUntraced(function* (
    this: WeComAdapter,
    target: MessageTarget,
    markdown: string,
    replaceMessageId: string | null,
  ) {
    const [first = "", ...rest] = chunkMarkdown(markdown, WECOM_TEXT_LIMIT);
    let firstId: string | null = null;
    const open = replaceMessageId ? this.#robot.stream(replaceMessageId) : null;
    if (replaceMessageId && open) {
      // The status post becomes the answer, as WeCom shows a reply that streams.
      const replaced = yield* Effect.result(
        this.#call(() => this.#session().client.replyStream(open.stream.frame, open.id, first, true)),
      );
      if (replaced._tag === "Success") {
        open.stream.text = first;
        open.stream.finished = true;
        this.#robot.state.forgetMenu(replaceMessageId);
        firstId = replaceMessageId;
      }
    }
    if (firstId === null) {
      firstId = yield* this.#send(target.platformChannelId, first);
      if (replaceMessageId) yield* this.remove(target, replaceMessageId).pipe(Effect.catch(() => Effect.void));
    }
    for (const chunk of rest) yield* this.#send(target.platformChannelId, chunk);
    return firstId;
  });

  readonly upload = Effect.fnUntraced(function* (
    this: WeComAdapter,
    target: MessageTarget,
    files: MessagingAnswerFile[],
  ) {
    const skipped: string[] = [];
    for (const file of files) {
      const sent = yield* Effect.result(
        Effect.gen({ self: this }, function* () {
          const size = yield* this.#call(() => stat(file.path).then((info) => info.size));
          if (size === 0 || size > WECOM_FILE_BYTES_LIMIT) return false;
          const bytes = yield* this.#call(() => readFile(file.path));
          const uploaded = yield* this.#call(() =>
            this.#session().client.uploadMedia(bytes, { type: "file", filename: file.name.slice(0, 255) || "file" }),
          );
          yield* this.#call(() =>
            this.#session().client.sendMediaMessage(target.platformChannelId, "file", uploaded.media_id),
          );
          return true;
        }),
      );
      if (sent._tag === "Failure" || !sent.success) skipped.push(file.name);
    }
    return skipped;
  });

  history(
    platformChannelId: string,
    threadKey: string,
    afterId: string | null,
    beforeId: string,
  ): Effect.Effect<ContextEntry[], MessagingAdapterError> {
    return Effect.sync(() => this.#robot.state.history(platformChannelId, threadKey, afterId, beforeId));
  }

  /** What the host saw since it started: a robot does not read chat history. */
  recent(
    platformChannelId: string,
    threadKey: string | null,
    limit: number,
  ): Effect.Effect<ContextEntry[], MessagingAdapterError> {
    return Effect.sync(() => this.#robot.state.recent(platformChannelId, threadKey, limit));
  }

  readonly download = Effect.fnUntraced(function* (
    this: WeComAdapter,
    file: InboundFile,
    destination: string,
    maxBytes: number,
  ) {
    const resource = wecomResourceOf(file);
    if (!resource) return yield* new MessagingAdapterError({ cause: new Error("unknown_file") });
    const downloaded = yield* this.#call(() => this.#session().client.downloadFile(resource.url, resource.aesKey));
    if (downloaded.buffer.byteLength > maxBytes)
      return yield* new MessagingAdapterError({ cause: new Error("file_too_large") });
    yield* this.#call(() => writeFile(destination, downloaded.buffer));
  });

  /** WeCom gives the robot people's user ids, not their names. */
  authorName(userId: string): Effect.Effect<string, MessagingAdapterError> {
    return Effect.sync(() => this.#robot.state.name(userId) ?? userId);
  }

  placeName(platformChannelId: string): Effect.Effect<string, MessagingAdapterError> {
    return Effect.sync(() => this.#robot.state.chatName(platformChannelId) ?? platformChannelId);
  }

  /** The conversations that wrote to the robot since the host started: WeCom lists none. */
  places(): Effect.Effect<MessagingPlace[], MessagingAdapterError> {
    return Effect.sync(() =>
      this.#robot.state
        .knownChats()
        .map((chat): MessagingPlace => ({ id: chat.chatId, name: chat.name, kind: "channel" })),
    );
  }

  mention(userId: string): string {
    return `@${userId}`;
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
    return target.replyThreadId ?? WECOM_DIRECT_THREAD;
  }

  #finish(messageId: string): Effect.Effect<void, MessagingAdapterError> {
    const open = this.#robot.stream(messageId);
    if (!open) return Effect.void;
    open.stream.finished = true;
    return this.#call(() =>
      this.#session().client.replyStream(open.stream.frame, open.id, open.stream.text, true),
    ).pipe(Effect.asVoid);
  }

  #send(chatId: string, markdown: string): Effect.Effect<string, MessagingAdapterError> {
    return this.#call(() =>
      this.#session().client.sendMessage(chatId, { msgtype: "markdown", markdown: { content: markdown } }),
    ).pipe(Effect.as(`${MESSAGE_PREFIX}${randomUUID()}`));
  }

  #call<A>(run: () => Promise<A>): Effect.Effect<A, MessagingAdapterError> {
    return Effect.tryPromise({ try: run, catch: (cause) => new MessagingAdapterError({ cause }) });
  }
}

/** The inbound half of one robot: the session's state and the messages that come over it. */
class WeComTransport implements MessagingTransport {
  readonly #session: () => WeComSession;
  readonly #robot: WeComRobot;
  readonly #seen = new Set<string>();
  #sink: TransportSink | null = null;
  #unsubscribe: Array<() => void> = [];
  #current: WeComSession | null = null;

  constructor(session: () => WeComSession, robot: WeComRobot) {
    this.#session = session;
    this.#robot = robot;
  }

  start(sink: TransportSink): void {
    this.#sink = sink;
    this.#attach();
  }

  /** Opens a new session, such as after the computer wakes. */
  reconnect(): void {
    if (!this.#sink) return;
    this.#detach();
    this.#attach();
  }

  readonly stop = Effect.fn("WeComTransport.stop")(() =>
    Effect.sync(() => {
      this.#sink = null;
      this.#detach();
    }),
  );

  #attach(): void {
    const session = this.#session();
    this.#current = session;
    this.#unsubscribe = [
      session.onState((state) => this.#report(state)),
      session.onMessage((frame) => {
        const sink = this.#sink;
        if (!sink) return;
        const event = wecomMessageEvent(frame, this.#robot.state);
        if (!event) return;
        const target = event.type === "message" ? event.message.target : event.action.target;
        const threadKey = event.type === "message" ? event.message.threadKey : null;
        if (threadKey) this.#robot.rememberFrame(target.platformChannelId, threadKey, frame);
        if (event.type === "action") sink.action(event.action);
        else if (!this.#remember(event.message.dedupKey)) sink.message(event.message);
      }),
    ];
    this.#report(session.state);
    session.open();
  }

  #detach(): void {
    for (const stop of this.#unsubscribe) stop();
    this.#unsubscribe = [];
    this.#current?.close();
    this.#current = null;
  }

  #report(state: WeComSession["state"]): void {
    this.#sink?.state(state === "invalid" ? "invalid_token" : state);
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

export interface WeComDriverOptions {
  /** Replaces the SDK client, for tests. */
  client?: WeComClientFactory;
}

/** Each connection is one smart robot of the user's WeCom organization, connected from this computer. */
export function wecomDriver(options: WeComDriverOptions = {}): MessagingDriver {
  const sessions = new WeComSessions(options.client);
  const robotStates = new Map<string, WeComRobot>();
  const robotOf = (botId: string) => {
    const existing = robotStates.get(botId);
    if (existing) return existing;
    const created = new WeComRobot();
    robotStates.set(botId, created);
    return created;
  };
  return {
    platform: "wecom",
    requiredCredential: "secret",
    createAdapter(values, driverOptions) {
      const credentials = wecomCredentials(values);
      return new WeComAdapter(
        () => sessions.get(credentials.botId, credentials.secret),
        credentials.botId,
        robotOf(credentials.botId),
        driverOptions,
      );
    },
    createTransport(values) {
      const credentials = wecomCredentials(values);
      return new WeComTransport(() => sessions.get(credentials.botId, credentials.secret), robotOf(credentials.botId));
    },
  };
}

export function wecomCredentials(values: Record<string, string>): WeComCredentials {
  return { botId: values.botId ?? "", secret: values.secret ?? "" };
}
