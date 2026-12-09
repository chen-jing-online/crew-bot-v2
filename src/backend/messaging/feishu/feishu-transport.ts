import { EventDispatcher, LoggerLevel, WSClient } from "@larksuiteoapi/node-sdk";
import { Effect } from "effect";
import type { LocalAppState } from "../local-app-state";
import type { MessagingTransport, TransportSink } from "../messaging-types";
import { feishuCardActionEvent, feishuMessageEvent } from "./feishu-events";

/** Feishu can deliver one event twice, such as after a reconnect. */
const RECENT_EVENTS = 2_000;

/** What the transport needs of the long connection. A test gives a fake. */
export interface FeishuSocket {
  close(): void;
}

export interface FeishuSocketHandlers {
  ready(): void;
  reconnecting(): void;
  reconnected(): void;
  failed(error: Error): void;
  message(data: unknown): void;
  cardAction?(data: unknown): void;
}

export type FeishuSocketFactory = (appId: string, appSecret: string, handlers: FeishuSocketHandlers) => FeishuSocket;

/**
 * The Feishu SDK's long connection: this computer opens a WebSocket to Feishu with the app's
 * credentials, and Feishu sends the app's events over it. No public address and no relay.
 */
export const openFeishuSocket: FeishuSocketFactory = (appId, appSecret, handlers) => {
  const client = new WSClient({
    appId,
    appSecret,
    loggerLevel: LoggerLevel.error,
    autoReconnect: true,
    handshakeTimeoutMs: 15_000,
    onReady: handlers.ready,
    onReconnecting: handlers.reconnecting,
    onReconnected: handlers.reconnected,
    onError: handlers.failed,
  });
  const dispatcher = new EventDispatcher({ loggerLevel: LoggerLevel.error }).register({
    "im.message.receive_v1": async (data: unknown) => {
      handlers.message(data);
    },
    "card.action.trigger": async (data: unknown) => {
      handlers.cardAction?.(data);
      return {};
    },
  });
  void client.start({ eventDispatcher: dispatcher }).catch((error: unknown) => {
    handlers.failed(error instanceof Error ? error : new Error(String(error)));
  });
  return { close: () => client.close({ force: true }) };
};

export interface FeishuTransportOptions {
  appId: string;
  appSecret: string;
  state: LocalAppState;
  socket?: FeishuSocketFactory;
}

/** The inbound half of one Feishu app: the long connection and the messages that come over it. */
export class FeishuTransport implements MessagingTransport {
  readonly #options: FeishuTransportOptions;
  readonly #seen = new Set<string>();
  #sink: TransportSink | null = null;
  #socket: FeishuSocket | null = null;

  constructor(options: FeishuTransportOptions) {
    this.#options = options;
  }

  start(sink: TransportSink): void {
    this.#sink = sink;
    this.#open();
  }

  /** Opens the connection again, such as after the computer wakes. */
  reconnect(): void {
    if (!this.#sink) return;
    this.#socket?.close();
    this.#socket = null;
    this.#open();
  }

  readonly stop = Effect.fn("FeishuTransport.stop")(() =>
    Effect.sync(() => {
      this.#sink = null;
      this.#socket?.close();
      this.#socket = null;
    }),
  );

  #open(): void {
    const sink = this.#sink;
    if (!sink) return;
    sink.state("connecting");
    const open = this.#options.socket ?? openFeishuSocket;
    const socket: FeishuSocket = open(this.#options.appId, this.#options.appSecret, {
      ready: () => this.#current(socket)?.state("connected"),
      reconnecting: () => this.#current(socket)?.state("reconnecting"),
      reconnected: () => this.#current(socket)?.state("connected"),
      failed: () => this.#current(socket)?.state("error"),
      message: (data) => {
        const current = this.#current(socket);
        if (!current) return;
        const event = feishuMessageEvent(data, this.#options.state);
        if (!event) return;
        if (event.type === "action") current.action(event.action);
        else if (!this.#remember(event.message.dedupKey)) current.message(event.message);
      },
      cardAction: (data) => {
        const current = this.#current(socket);
        if (!current) return;
        const event = feishuCardActionEvent(data, this.#options.state);
        if (event?.type === "action") current.action(event.action);
      },
    });
    this.#socket = socket;
  }

  /** The sink, while `socket` is the open connection: a closed one reports nothing. */
  #current(socket: FeishuSocket): TransportSink | null {
    return this.#socket === socket ? this.#sink : null;
  }

  /** True when the message was already handled. */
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
