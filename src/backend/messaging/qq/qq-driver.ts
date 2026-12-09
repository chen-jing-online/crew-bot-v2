import { createWriteStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { sourceText } from "@crewbot/i18n/source";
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
import { createQQClient, QQAuthError, type QQClient, type QQClientFactory, type QQTarget } from "./qq-client";
import { QQ_DIRECT_THREAD, qqMessageEvent, qqPlainText, qqTargetOf } from "./qq-events";

/** QQ shows long text badly on a phone; an answer is cut well before QQ's own limit. */
const QQ_TEXT_LIMIT = 1_800;
/** QQ takes files up to 100 MB. */
const QQ_FILE_BYTES_LIMIT = 100 * 1024 * 1024;
/**
 * QQ lets a robot reply to a message a few times, soon after it: a group message for about five
 * minutes, a direct message for about an hour. Past that, a post is an active message, which QQ
 * counts against a quota.
 */
const REPLY_LIMIT = 4;
const GROUP_REPLY_WINDOW_MS = 4 * 60_000;
const DIRECT_REPLY_WINDOW_MS = 55 * 60_000;
const RECENT_EVENTS = 2_000;

export interface QQCredentials {
  appId: string;
  appSecret: string;
}

/** The newest message of each conversation, and how many replies it still takes. */
class QQReplies {
  readonly #latest = new Map<string, { messageId: string; at: number; used: number }>();

  remember(placeId: string, threadKey: string, messageId: string): void {
    const key = `${placeId}\n${threadKey}`;
    this.#latest.delete(key);
    this.#latest.set(key, { messageId, at: Date.now(), used: 0 });
    while (this.#latest.size > RECENT_EVENTS) {
      const oldest = this.#latest.keys().next();
      if (oldest.done) break;
      this.#latest.delete(oldest.value);
    }
  }

  /** The message to reply to, and counts the reply; null when only an active message is left. */
  take(placeId: string, threadKey: string, scope: "c2c" | "group"): string | null {
    const entry = this.#latest.get(`${placeId}\n${threadKey}`);
    const window = scope === "group" ? GROUP_REPLY_WINDOW_MS : DIRECT_REPLY_WINDOW_MS;
    if (!entry || entry.used >= REPLY_LIMIT || Date.now() - entry.at > window) return null;
    entry.used += 1;
    return entry.messageId;
  }
}

/** One robot's client, state and reply budget, which the adapter and the transport share. */
class QQRobot {
  readonly state = new LocalAppState();
  readonly replies = new QQReplies();
  #client: QQClient | null = null;

  constructor(
    readonly credentials: QQCredentials,
    readonly create: QQClientFactory,
  ) {}

  client(): QQClient {
    this.#client ??= this.create(this.credentials.appId, this.credentials.appSecret);
    return this.#client;
  }

  /** Stops the client; the next use makes a new one. */
  close(): void {
    this.#client?.stop();
    this.#client = null;
  }
}

/** The QQ side of one robot. It never logs message text. */
class QQAdapter implements MessagingAdapter {
  readonly platform = "qq" as const;
  readonly #robot: QQRobot;

  constructor(robot: QQRobot, _options: MessagingDriverOptions) {
    this.#robot = robot;
  }

  identify(): Effect.Effect<ConnectionIdentity, MessagingAdapterError> {
    const { appId } = this.#robot.credentials;
    return Effect.tryPromise({
      try: () => this.#robot.client().verify(),
      catch: (cause) =>
        new MessagingAdapterError({
          cause: cause instanceof QQAuthError ? new MessagingConnectionError("invalid_token") : cause,
        }),
    }).pipe(
      Effect.as({
        workspaceId: appId,
        workspaceName: sourceText("status.messaging.qqRobotName", { id: appId }),
        botUserId: appId,
        appId,
        missingScopes: [],
      }),
    );
  }

  readonly post = Effect.fnUntraced(function* (this: QQAdapter, target: MessageTarget, body: MessageBody) {
    const id = yield* this.#send(target, qqPlainText(this.#statusText(body)));
    if (body.buttons?.length)
      this.#robot.state.rememberMenu(id, {
        chatId: target.platformChannelId,
        threadKey: this.#threadKey(target),
        buttons: body.buttons,
      });
    return id;
  });

  /** QQ cannot edit a robot's message. The post stays; its numbered menu is kept or dropped. */
  edit(target: MessageTarget, messageId: string, body: MessageBody): Effect.Effect<void, MessagingAdapterError> {
    return Effect.sync(() => {
      if (body.buttons?.length)
        this.#robot.state.rememberMenu(messageId, {
          chatId: target.platformChannelId,
          threadKey: this.#threadKey(target),
          buttons: body.buttons,
        });
      else this.#robot.state.forgetMenu(messageId);
    });
  }

  remove(target: MessageTarget, messageId: string): Effect.Effect<void, MessagingAdapterError> {
    this.#robot.state.forgetMenu(messageId);
    const to = qqTargetOf(target.platformChannelId);
    if (!to) return Effect.void;
    return this.#call(() => this.#robot.client().recall(to, messageId));
  }

  postPrivate(target: MessageTarget, _userId: string, text: string): Effect.Effect<void, MessagingAdapterError> {
    return this.post(target, { text }).pipe(Effect.asVoid);
  }

  /** A robot cannot react to a message. */
  react(): Effect.Effect<void, MessagingAdapterError> {
    return Effect.void;
  }

  readonly postAnswer = Effect.fnUntraced(function* (
    this: QQAdapter,
    target: MessageTarget,
    markdown: string,
    replaceMessageId: string | null,
  ) {
    const [first = "", ...rest] = chunkMarkdown(qqPlainText(markdown), QQ_TEXT_LIMIT);
    const firstId = yield* this.#send(target, first);
    // QQ cannot edit the status post, so it is taken back once the answer is out.
    if (replaceMessageId) yield* this.remove(target, replaceMessageId).pipe(Effect.catch(() => Effect.void));
    for (const chunk of rest) yield* this.#send(target, chunk);
    return firstId;
  });

  readonly upload = Effect.fnUntraced(function* (this: QQAdapter, target: MessageTarget, files: MessagingAnswerFile[]) {
    const skipped: string[] = [];
    for (const file of files) {
      const sent = yield* Effect.result(
        Effect.gen({ self: this }, function* () {
          const size = yield* this.#call(() => stat(file.path).then((info) => info.size));
          if (size === 0 || size > QQ_FILE_BYTES_LIMIT) return false;
          const to = this.#target(target);
          if (!to) return false;
          yield* this.#call(() => this.#robot.client().sendFile(to, file.path, file.name.slice(0, 255) || "file"));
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

  /** QQ gives each attachment a plain download address. */
  download(file: InboundFile, destination: string, maxBytes: number): Effect.Effect<void, MessagingAdapterError> {
    return this.#call(async () => {
      if (!file.url.startsWith("https://")) throw new Error("unknown_file");
      const response = await fetch(file.url);
      if (!response.ok || !response.body) throw new Error(`download failed: HTTP ${response.status}`);
      if (Number(response.headers.get("content-length") ?? "0") > maxBytes) throw new Error("file_too_large");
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
            throw new Error("file_too_large");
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
    });
  }

  authorName(userId: string): Effect.Effect<string, MessagingAdapterError> {
    return Effect.sync(() => this.#robot.state.name(userId) ?? userId);
  }

  placeName(platformChannelId: string): Effect.Effect<string, MessagingAdapterError> {
    return Effect.sync(() => this.#robot.state.chatName(platformChannelId) ?? platformChannelId);
  }

  /** The conversations that wrote to the robot since the host started: QQ lists none. */
  places(): Effect.Effect<MessagingPlace[], MessagingAdapterError> {
    return Effect.sync(() =>
      this.#robot.state
        .knownChats()
        .map((chat): MessagingPlace => ({ id: chat.chatId, name: chat.name, kind: "channel" })),
    );
  }

  mention(userId: string): string {
    return `@${this.#robot.state.name(userId) ?? userId}`;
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
    return target.replyThreadId ?? QQ_DIRECT_THREAD;
  }

  /** A reply to the conversation's newest message while QQ takes one, or else an active message. */
  #target(target: MessageTarget): QQTarget | null {
    const to = qqTargetOf(target.platformChannelId);
    if (!to) return null;
    const msgId = this.#robot.replies.take(target.platformChannelId, this.#threadKey(target), to.scope);
    return msgId ? { ...to, msgId } : to;
  }

  #send(target: MessageTarget, text: string): Effect.Effect<string, MessagingAdapterError> {
    const to = this.#target(target);
    if (!to) return Effect.fail(new MessagingAdapterError({ cause: new Error("unknown_place") }));
    return this.#call(() => this.#robot.client().sendText(to, text || "…"));
  }

  #call<A>(run: () => Promise<A>): Effect.Effect<A, MessagingAdapterError> {
    return Effect.tryPromise({ try: run, catch: (cause) => new MessagingAdapterError({ cause }) });
  }
}

/** The inbound half of one robot: the gateway connection and the messages that come over it. */
class QQTransport implements MessagingTransport {
  readonly #robot: QQRobot;
  readonly #seen = new Set<string>();
  #sink: TransportSink | null = null;

  constructor(robot: QQRobot) {
    this.#robot = robot;
  }

  start(sink: TransportSink): void {
    this.#sink = sink;
    this.#open();
  }

  reconnect(): void {
    if (!this.#sink) return;
    this.#robot.close();
    this.#open();
  }

  readonly stop = Effect.fn("QQTransport.stop")(() =>
    Effect.sync(() => {
      this.#sink = null;
      this.#robot.close();
    }),
  );

  #open(): void {
    this.#sink?.state("connecting");
    const client = this.#robot.client();
    const current = () => (this.#robot.client() === client ? this.#sink : null);
    client.start({
      ready: () => current()?.state("connected"),
      reconnecting: () => current()?.state("reconnecting"),
      fatal: () => current()?.state("error"),
      message: (inbound) => {
        const sink = current();
        if (!sink) return;
        const event = qqMessageEvent(inbound, this.#robot.state);
        if (!event) return;
        if (event.type === "action") {
          sink.action(event.action);
          return;
        }
        if (this.#remember(event.message.dedupKey)) return;
        this.#robot.replies.remember(
          event.message.platformChannelId,
          event.message.threadKey,
          event.message.platformMessageId,
        );
        sink.message(event.message);
      },
    });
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

export interface QQDriverOptions {
  /** Replaces the SDK client, for tests. */
  client?: QQClientFactory;
}

/** Each connection is one QQ official robot, connected from this computer. */
export function qqDriver(options: QQDriverOptions = {}): MessagingDriver {
  const robots = new Map<string, QQRobot>();
  const create = options.client ?? createQQClient;
  const robotOf = (values: Record<string, string>) => {
    const credentials = qqCredentials(values);
    const existing = robots.get(credentials.appId);
    if (existing && existing.credentials.appSecret === credentials.appSecret) return existing;
    existing?.close();
    const created = new QQRobot(credentials, create);
    robots.set(credentials.appId, created);
    return created;
  };
  return {
    platform: "qq",
    requiredCredential: "appSecret",
    createAdapter(values, driverOptions) {
      return new QQAdapter(robotOf(values), driverOptions);
    },
    createTransport(values) {
      return new QQTransport(robotOf(values));
    },
  };
}

export function qqCredentials(values: Record<string, string>): QQCredentials {
  return { appId: values.appId ?? "", appSecret: values.appSecret ?? "" };
}
