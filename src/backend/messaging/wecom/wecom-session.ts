// The WeCom (企业微信) smart robot's long connection: this computer opens a WebSocket to WeCom with
// the robot's Bot ID and Secret, and WeCom sends the robot's messages over it and takes its replies
// on it. No public address and no relay. The official SDK does the protocol; this file keeps one
// client per robot and gives the adapter and the transport the few calls they need.

import { WSAuthFailureError, WSClient, type WsFrame } from "@wecom/aibot-node-sdk";

/** What the adapter and the transport need of the SDK client. A test gives a fake. */
export interface WeComClient {
  connect(): void;
  disconnect(): void;
  /** Sets the one listener of each client event. */
  listen(handlers: WeComClientHandlers): void;
  replyStream(frame: WsFrame, streamId: string, content: string, finish?: boolean): Promise<unknown>;
  sendMessage(chatId: string, body: { msgtype: "markdown"; markdown: { content: string } }): Promise<unknown>;
  uploadMedia(buffer: Buffer, options: { type: "file"; filename: string }): Promise<{ media_id: string }>;
  sendMediaMessage(chatId: string, mediaType: "file", mediaId: string): Promise<unknown>;
  downloadFile(url: string, aesKey?: string): Promise<{ buffer: Buffer; filename?: string }>;
}

export interface WeComClientHandlers {
  authenticated(): void;
  reconnecting(): void;
  disconnected(): void;
  error(error: Error): void;
  message(frame: WsFrame): void;
}

export type WeComClientFactory = (botId: string, secret: string) => WeComClient;

/** The SDK writes its own log lines; the host keeps them out of the console and never logs message text. */
const SILENT = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

export const createWeComClient: WeComClientFactory = (botId, secret) => {
  const client = new WSClient({ botId, secret, logger: SILENT, maxReconnectAttempts: -1, maxAuthFailureAttempts: 2 });
  return {
    connect: () => {
      client.connect();
    },
    disconnect: () => client.disconnect(),
    listen: (handlers) => {
      client.on("authenticated", () => handlers.authenticated());
      client.on("reconnecting", () => handlers.reconnecting());
      client.on("disconnected", () => handlers.disconnected());
      client.on("error", (error) => handlers.error(error));
      client.on("message", (frame) => handlers.message(frame));
    },
    replyStream: (frame, streamId, content, finish) => client.replyStream(frame, streamId, content, finish),
    sendMessage: (chatId, body) => client.sendMessage(chatId, body),
    uploadMedia: (buffer, options) => client.uploadMedia(buffer, options),
    sendMediaMessage: (chatId, mediaType, mediaId) => client.sendMediaMessage(chatId, mediaType, mediaId),
    downloadFile: (url, aesKey) => client.downloadFile(url, aesKey),
  };
};

/** How long a check of the credentials waits for WeCom to accept them. */
const AUTH_TIMEOUT_MS = 15_000;

/** A failure to sign in with the Bot ID and Secret, as opposed to WeCom being unreachable. */
export class WeComAuthError extends Error {
  readonly code = "wecom_auth_failed";
}

export type WeComSessionState = "connecting" | "connected" | "reconnecting" | "invalid";

/**
 * One robot's client and what the transport hears from it. The adapter's identify opens it; the
 * transport's stop closes it, and the next start opens a new one.
 */
export class WeComSession {
  readonly botId: string;
  readonly client: WeComClient;
  state: WeComSessionState = "connecting";
  #opened = false;
  #closed = false;
  readonly #stateListeners = new Set<(state: WeComSessionState) => void>();
  readonly #messageListeners = new Set<(frame: WsFrame) => void>();
  readonly #authWaiters = new Set<(error: Error | null) => void>();

  constructor(botId: string, client: WeComClient) {
    this.botId = botId;
    this.client = client;
    client.listen({
      authenticated: () => {
        this.#set("connected");
        for (const done of [...this.#authWaiters]) done(null);
      },
      reconnecting: () => this.#set("reconnecting"),
      disconnected: () => {
        if (!this.#closed && this.state !== "invalid") this.#set("reconnecting");
      },
      error: (error) => {
        // Sign-in refused, after the SDK's own retries.
        if (!(error instanceof WSAuthFailureError)) return;
        this.#set("invalid");
        for (const done of [...this.#authWaiters]) done(new WeComAuthError("WeCom refused the Bot ID or Secret."));
      },
      message: (frame) => {
        for (const listener of this.#messageListeners) listener(frame);
      },
    });
  }

  get closed(): boolean {
    return this.#closed;
  }

  /** Opens the connection once, and resolves when WeCom accepted the credentials. */
  ready(): Promise<void> {
    if (this.state === "connected") return Promise.resolve();
    if (this.state === "invalid") return Promise.reject(new WeComAuthError("WeCom refused the Bot ID or Secret."));
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error("WeCom did not answer in time.")), AUTH_TIMEOUT_MS);
      timer.unref?.();
      const finish = (error: Error | null) => {
        clearTimeout(timer);
        this.#authWaiters.delete(finish);
        if (error) reject(error);
        else resolve();
      };
      this.#authWaiters.add(finish);
      this.open();
    });
  }

  open(): void {
    if (this.#opened || this.#closed) return;
    this.#opened = true;
    this.client.connect();
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#stateListeners.clear();
    this.#messageListeners.clear();
    if (this.#opened) this.client.disconnect();
  }

  onState(listener: (state: WeComSessionState) => void): () => void {
    this.#stateListeners.add(listener);
    return () => this.#stateListeners.delete(listener);
  }

  onMessage(listener: (frame: WsFrame) => void): () => void {
    this.#messageListeners.add(listener);
    return () => this.#messageListeners.delete(listener);
  }

  #set(state: WeComSessionState): void {
    if (this.#closed || this.state === state) return;
    this.state = state;
    for (const listener of this.#stateListeners) listener(state);
  }
}

/** The open session of each robot, by Bot ID, for one driver. */
export class WeComSessions {
  readonly #sessions = new Map<string, WeComSession>();
  readonly #create: WeComClientFactory;

  constructor(create: WeComClientFactory = createWeComClient) {
    this.#create = create;
  }

  get(botId: string, secret: string): WeComSession {
    const existing = this.#sessions.get(botId);
    if (existing && !existing.closed) return existing;
    const created = new WeComSession(botId, this.#create(botId, secret));
    this.#sessions.set(botId, created);
    return created;
  }
}
