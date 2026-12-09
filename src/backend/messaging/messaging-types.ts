import type { MessagingConnectionState, MessagingPlatform } from "@crewbot/contracts/ipc";
import { type Effect, Schema } from "effect";
import type { MessagingAnswerFile } from "./messaging-threads";

/** Where a post goes: a platform channel, and the thread in it or the top level. */
export interface MessageTarget {
  platformChannelId: string;
  replyThreadId: string | null;
}

/** A channel, thread or chat that crew bot can post in, for the agent's `messaging_list_places` tool. */
export interface MessagingPlace {
  id: string;
  name: string;
  kind: "channel" | "private" | "thread" | "chat";
}

export interface InboundFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  url: string;
}

/** One message that addresses crew bot, in the same shape for every platform. */
export interface InboundMessage {
  /** Stable for one message across redeliveries. */
  dedupKey: string;
  platformChannelId: string;
  /** Names the conversation: one link, and so one execution thread, per key and channel. */
  threadKey: string;
  target: MessageTarget;
  platformMessageId: string;
  isDirect: boolean;
  /** True for a reply that does not name crew bot: it counts only in a conversation that already has an agent. */
  requiresLink: boolean;
  authorId: string;
  /** Text with each user mention as `@<user id>`; `mentionedUserIds` lists those ids. */
  text: string;
  /** The users the text mentions, without crew bot, so the service can name them. */
  mentionedUserIds: string[];
  files: InboundFile[];
  /**
   * The author's role ids, for a platform with role lists (Discord). Null when the platform did not
   * say: a connection with a role list then ignores the message.
   */
  authorRoleIds?: readonly string[] | null;
  /** The message this one replies to, when a person wrote it and the platform gave its text or files. */
  replyTo?: InboundQuote | null;
}

/** A replied-to message, given to the agent as context. Mentions are written as in `text`. */
interface InboundQuote {
  authorName: string;
  text: string;
  mentionedUserIds: string[];
  /** ISO time. */
  sentAt: string;
}

interface InboundActionBase {
  token: string;
  actorId: string;
  target: MessageTarget;
  platformMessageId: string;
  /** What the platform needs to answer the press privately, such as a Discord interaction id. */
  replyHandle?: string;
}

export type InboundAction =
  | (InboundActionBase & { type: "approval"; decision: "accept" | "decline" })
  | (InboundActionBase & { type: "stop" });

interface MessageButton {
  action: "accept" | "decline" | "stop";
  label: string;
  /** Opaque and single use. It maps to the request only in the host's memory. */
  token: string;
  style?: "primary" | "danger";
}

export interface MessageBody {
  text: string;
  buttons?: MessageButton[];
}

export type StatusReaction = "received" | "done" | "failed" | "stopped";

export interface ConnectionIdentity {
  workspaceId: string;
  workspaceName: string;
  botUserId: string;
  appId: string;
  missingScopes: string[];
}

export interface ContextEntry {
  id: string;
  authorName: string;
  /** Names the message's files too, when it has any. */
  text: string;
  sentAt: string;
  /** The message's files, which the agent gets with the message that it answers. */
  files?: InboundFile[];
}

/** A failure the connection cannot recover from alone. The user must act. */
export class MessagingConnectionError extends Error {
  constructor(readonly state: Extract<MessagingConnectionState, "invalid_token">) {
    super(state);
  }
}

export class MessagingAdapterError extends Schema.TaggedError<MessagingAdapterError>()("MessagingAdapterError", {
  cause: Schema.Defect(),
}) {}

export interface MessagingAdapter {
  readonly platform: MessagingPlatform;
  identify(): Effect.Effect<ConnectionIdentity, MessagingAdapterError>;
  post(target: MessageTarget, body: MessageBody): Effect.Effect<string, MessagingAdapterError>;
  edit(target: MessageTarget, messageId: string, body: MessageBody): Effect.Effect<void, MessagingAdapterError>;
  /** Deletes one of crew bot's posts, for a platform where a quiet answer takes back its status post (Slack, WhatsApp). */
  remove?(target: MessageTarget, messageId: string): Effect.Effect<void, MessagingAdapterError>;
  /** A post that only `userId` sees. `replyHandle` is the one of the press that it answers, if any. */
  postPrivate(
    target: MessageTarget,
    userId: string,
    text: string,
    replyHandle?: string,
  ): Effect.Effect<void, MessagingAdapterError>;
  react(
    target: MessageTarget,
    messageId: string,
    reaction: StatusReaction,
    on: boolean,
  ): Effect.Effect<void, MessagingAdapterError>;
  /** Adds one emoji to a message, for a platform where a workflow can choose it (Discord, Telegram, Slack). */
  addEmoji?(target: MessageTarget, messageId: string, emoji: string): Effect.Effect<void, MessagingAdapterError>;
  /**
   * Posts the agent's answer, in as many posts as the platform needs. The first part replaces
   * `replaceMessageId` when it is given. Returns the id of the first post.
   */
  postAnswer(
    target: MessageTarget,
    markdown: string,
    replaceMessageId: string | null,
  ): Effect.Effect<string, MessagingAdapterError>;
  /** Uploads files to the conversation, and returns the names it did not send. */
  upload(target: MessageTarget, files: MessagingAnswerFile[]): Effect.Effect<string[], MessagingAdapterError>;
  /** Earlier messages of the conversation, oldest first, after `afterId` and before `beforeId`. */
  history(
    platformChannelId: string,
    threadKey: string,
    afterId: string | null,
    beforeId: string,
  ): Effect.Effect<ContextEntry[], MessagingAdapterError>;
  /**
   * The newest messages of a place, oldest first, posts by bots included, for the agent's history
   * tool. With `threadKey`, only that conversation; with null, the whole channel or chat. At most
   * `limit` messages; the platform can give fewer.
   */
  recent(
    platformChannelId: string,
    threadKey: string | null,
    limit: number,
  ): Effect.Effect<ContextEntry[], MessagingAdapterError>;
  /** Downloads one file to `destination`. Refuses a file larger than `maxBytes`. */
  download(file: InboundFile, destination: string, maxBytes: number): Effect.Effect<void, MessagingAdapterError>;
  authorName(userId: string): Effect.Effect<string, MessagingAdapterError>;
  placeName(platformChannelId: string): Effect.Effect<string, MessagingAdapterError>;
  /** The places of this connection that crew bot can post in now. */
  places(): Effect.Effect<MessagingPlace[], MessagingAdapterError>;
  /**
   * The id of a place that an agent named, as `places` lists it, for a platform where one place has
   * more than one written form (a WhatsApp phone number). The id as it is when no listed place matches.
   */
  placeId?(placeId: string): string;
  /** The roles a person can have in this workspace, highest first, for a platform with role lists. */
  roles?(): Effect.Effect<Array<{ id: string; name: string }>, MessagingAdapterError>;
  mention(userId: string): string;
  /** Joins every public place the platform lets crew bot join without an invitation. */
  joinPublicPlaces?(): Effect.Effect<void, MessagingAdapterError>;
  /** Joins one public place, such as a channel that was just created. */
  joinPlace?(platformChannelId: string): Effect.Effect<void, MessagingAdapterError>;
}

export interface TransportSink {
  state(state: MessagingConnectionState, detail?: { retryAt?: string }): void;
  message(message: InboundMessage): void;
  action(action: InboundAction): void;
  /** A public place was created that crew bot can join. */
  placeCreated?(platformChannelId: string): void;
  /** The workspace, such as a Telegram chat, has a new name. */
  renamed?(workspaceName: string): void;
}

export interface MessagingTransport {
  start(sink: TransportSink): void;
  /** Reconnects now, such as after the computer wakes. */
  reconnect(): void;
  stop(): Effect.Effect<void>;
}

export interface MessagingDriverOptions {
  /** Called when the platform asks the host to wait, with the time it can try again. */
  rateLimited(retryAt: string): void;
}

export interface MessagingDriver {
  readonly platform: MessagingPlatform;
  /** The stored value without which a connection cannot start. */
  readonly requiredCredential: string;
  createAdapter(credentials: Record<string, string>, options: MessagingDriverOptions): MessagingAdapter;
  createTransport(credentials: Record<string, string>, identity: ConnectionIdentity): MessagingTransport;
}
