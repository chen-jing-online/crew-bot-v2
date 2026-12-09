import { decodeSignalServerMessage } from "@crewbot/contracts/signal-protocol/decode";
import type { GitHubDeliveryStatus } from "@crewbot/contracts/signal-protocol/github-route";
import { INGRESS_QUEUE_CAPABILITY } from "@crewbot/contracts/signal-protocol/ingress-queue";
import {
  SIGNAL_PROTOCOL_VERSION,
  type SignalClientMessage,
  type SignalServerMessage,
  type WebhookDeliveryStatus,
} from "@crewbot/contracts/signal-protocol/messages";
import {
  STANDARD_WEBHOOKS_FORMAT,
  type WebhookSignatureFormat,
} from "@crewbot/contracts/signal-protocol/webhook-route";
import { createCrewBotLogger } from "@crewbot/logging";
import { Context, Effect, Exit, Layer, ManagedRuntime, Result, Scope } from "effect";
import WebSocket from "ws";
import type { IngressQueueKey } from "./ingress-queue-key";
import { type RemoteWorkflowError, remoteDecode } from "./remote-service-effects";

const logger = createCrewBotLogger("signal-ingress");

const BACKOFF_START_MS = 2_000;
const BACKOFF_LIMIT_MS = 5 * 60_000;
const PING_INTERVAL_MS = 30_000;
const PONG_TIMEOUT_MS = 10_000;
/** How long a new socket waits for the upgrade and then for Signal's `ready`. */
const READY_TIMEOUT_MS = 15_000;

export type IngressState = "online" | "connecting" | "signed_out" | "no_host" | "unavailable";

export interface SignalIngressOptions {
  /** The remote host id of this computer, or null before it has a name. */
  hostId(): string | null;
  signedIn(): boolean;
  /**
   * When false, no socket opens and no reconnect is scheduled. Omitted keeps the socket.
   * Personal local mode passes false unless a self-hosted endpoint is configured.
   */
  connect?: boolean;
  issueTicket(hostId: string): Effect.Effect<{ ticket: string; signalUrl: string }, RemoteWorkflowError>;
  /** The generic webhook route ticket: route IDs registered by this host in account metadata. */
  issueWebhookRoute(hostId: string): Effect.Effect<string, RemoteWorkflowError>;
  /**
   * The GitHub route ticket: the repositories that this host's GitHub triggers watch, as the account
   * service confirms them with the GitHub sign-in.
   */
  issueGitHubRoute(hostId: string): Effect.Effect<string, RemoteWorkflowError>;
  /**
   * The lasting queue key of this host, or null.
   */
  queueKey?(): Effect.Effect<IngressQueueKey | null>;
}

class SignalIngressAccount extends Context.Service<
  SignalIngressAccount,
  {
    ticket(hostId: string): Effect.Effect<{ ticket: string; signalUrl: string }, RemoteWorkflowError>;
    webhookRoute(hostId: string): Effect.Effect<string, RemoteWorkflowError>;
    githubRoute(hostId: string): Effect.Effect<string, RemoteWorkflowError>;
  }
>()("crewbot/main/SignalIngressAccount") {
  static layer(options: SignalIngressOptions) {
    return Layer.succeed(
      SignalIngressAccount,
      SignalIngressAccount.of({
        ticket: (hostId) => options.issueTicket(hostId),
        webhookRoute: (hostId) => options.issueWebhookRoute(hostId),
        githubRoute: (hostId) => options.issueGitHubRoute(hostId),
      }),
    );
  }
}

export interface WebhookIngressDelivery {
  routeId: string;
  deliveryId: string;
  timestamp: string;
  signature: string;
  body: Uint8Array;
  /** Absent for an `X-CrewBot-Signature` request. */
  format?: WebhookSignatureFormat;
}

interface WebhookIngressAnswer {
  status: WebhookDeliveryStatus;
}

export type WebhookIngressHandler = (delivery: WebhookIngressDelivery) => Effect.Effect<WebhookIngressAnswer, unknown>;

/** One event of the crew bot GitHub App, with the exact body that GitHub signed. */
export interface GitHubIngressDelivery {
  event: string;
  deliveryId: string;
  body: Uint8Array;
}

export interface GitHubIngressHandler {
  /** 202 saves the event, 404 refuses it because no trigger watches it, 400 refuses a bad body. */
  deliver(delivery: GitHubIngressDelivery): Effect.Effect<{ status: GitHubDeliveryStatus }, unknown>;
  /**
   * The GitHub route was lost from `from` to `to`, in epoch milliseconds. Signal keeps no GitHub
   * event for a host that is offline, so the events of that time are lost.
   */
  offline(from: number, to: number): Effect.Effect<void>;
}

/**
 * Owns this host's `ingress` socket to Signal for generic webhook routes and GitHub trigger events.
 */
export class SignalIngress {
  readonly #options: SignalIngressOptions;
  readonly #connect: boolean;
  readonly #runtime: ManagedRuntime.ManagedRuntime<SignalIngressAccount, never>;
  readonly #scope = Scope.makeUnsafe();
  #disposing = false;
  readonly #listeners = new Set<(state: IngressState) => void>();
  #state: IngressState = "unavailable";
  #socket: WebSocket | null = null;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #ping: ReturnType<typeof setInterval> | null = null;
  #readyDeadline: ReturnType<typeof setTimeout> | null = null;
  #backoffMs = BACKOFF_START_MS;
  #generation = 0;
  #webhookHolders = 0;
  #webhookHandler: WebhookIngressHandler | null = null;
  #webhookReady = false;
  #webhookMissing = false;
  #webhookBackoffMs = BACKOFF_START_MS;
  #githubHolders = 0;
  #githubHandler: GitHubIngressHandler | null = null;
  #githubReady = false;
  #githubMissing = false;
  #githubBackoffMs = BACKOFF_START_MS;
  /** When a held GitHub route that Signal confirmed was lost, until Signal confirms it again. */
  #githubLostAt: number | null = null;
  /** What the Signal of the open socket can do, from its `ready`. */
  #capabilities = new Set<string>();
  /** `null` until it is loaded, and when this host has none. */
  #queueKey: IngressQueueKey | null = null;

  readonly #loadQueueKey: Effect.Effect<IngressQueueKey | null>;

  constructor(options: SignalIngressOptions) {
    this.#options = options;
    this.#connect = options.connect !== false;
    this.#loadQueueKey = Effect.runSync(Effect.cached(options.queueKey?.() ?? Effect.succeed(null)));
    this.#runtime = ManagedRuntime.make(SignalIngressAccount.layer(options));
  }

  queueReady(): boolean {
    return Boolean(this.#queueKey) && this.#capabilities.has(INGRESS_QUEUE_CAPABILITY);
  }

  /** Keeps the ingress relay open while host webhook routes are enabled. */
  acquireWebhooks(): () => void {
    if (!this.#connect) return () => {};
    this.#webhookHolders += 1;
    if (this.#webhookHolders === 1 && this.#githubHolders === 0) this.#run(this.#open());
    else if (this.#webhookHolders === 1) this.reconnect();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#webhookHolders = Math.max(0, this.#webhookHolders - 1);
      if (this.#unheld()) this.#close();
    };
  }

  /**
   * Keeps the ingress relay open while a GitHub trigger is saved. Call `reconnect` when the watched
   * repositories change, so the next socket presents a new route ticket.
   */
  acquireGitHub(): () => void {
    if (!this.#connect) return () => {};
    this.#githubHolders += 1;
    if (this.#webhookHolders === 0 && this.#githubHolders === 1) this.#run(this.#open());
    else if (this.#githubHolders === 1) this.reconnect();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#githubHolders = Math.max(0, this.#githubHolders - 1);
      if (this.#githubHolders === 0) this.#githubLostAt = null;
      if (this.#unheld()) this.#close();
    };
  }

  /** Nothing holds the socket open. */
  #unheld(): boolean {
    return this.#webhookHolders === 0 && this.#githubHolders === 0;
  }

  state(): IngressState {
    return this.#state;
  }

  onState(listener: (state: IngressState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Sets the handler for generic webhook requests received over the ingress socket. */
  handleWebhooks(handler: WebhookIngressHandler | null): void {
    this.#webhookHandler = handler;
  }

  /** Sets the handler for the GitHub events received over the ingress socket. */
  handleGitHub(handler: GitHubIngressHandler | null): void {
    this.#githubHandler = handler;
  }

  /** True only after Signal confirms the GitHub route ticket on this socket. */
  githubReady(): boolean {
    return this.#githubReady;
  }

  /** True only after Signal confirms the webhook route ticket on this socket. */
  webhookReady(): boolean {
    return this.#webhookReady;
  }

  reconnect(): void {
    if (!this.#connect || this.#unheld()) return;
    this.#close();
    this.#run(this.#open());
  }

  readonly dispose = Effect.fn("SignalIngress.dispose")(function* (this: SignalIngress) {
    this.#disposing = true;
    this.#close();
    this.#listeners.clear();
    this.#webhookHandler = null;
    this.#webhookHolders = 0;
    this.#githubHandler = null;
    this.#githubHolders = 0;
    yield* Scope.close(this.#scope, Exit.void);
    yield* this.#runtime.disposeEffect;
  }, Effect.uninterruptible);

  readonly #open = Effect.fn("SignalIngress.open")(function* (this: SignalIngress) {
    if (this.#disposing || !this.#connect) return;
    const generation = ++this.#generation;
    this.#clearRetry();
    const hostId = this.#options.hostId();
    if (!this.#options.signedIn()) return this.#wait("signed_out");
    if (!hostId) return this.#wait("no_host");
    this.#setState("connecting");
    const account = yield* SignalIngressAccount;
    const webhooks = this.#webhookHolders > 0;
    const github = this.#githubHolders > 0;
    let webhookTicket: Effect.Effect<string | null, RemoteWorkflowError> = webhooks
      ? account.webhookRoute(hostId)
      : Effect.succeed(null);
    if (webhooks && github)
      webhookTicket = webhookTicket.pipe(
        Effect.catch(() =>
          Effect.sync(() => {
            logger.warn("The webhook route ticket is not available. The socket opens again later for webhooks.");
            return null;
          }),
        ),
      );
    let githubTicket: Effect.Effect<string | null, RemoteWorkflowError> = github
      ? account.githubRoute(hostId)
      : Effect.succeed(null);
    if (github && webhooks)
      githubTicket = githubTicket.pipe(
        Effect.catch(() =>
          Effect.sync(() => {
            logger.warn("The GitHub route ticket is not available. The socket opens again later for GitHub.");
            return null;
          }),
        ),
      );
    const issued = yield* Effect.all([account.ticket(hostId), webhookTicket, githubTicket], {
      concurrency: "unbounded",
    }).pipe(Effect.result);
    if (Result.isFailure(issued)) {
      if (generation === this.#generation) this.#wait("unavailable");
      return;
    }
    const [bootstrap, webhookRoute, githubRoute] = issued.success;
    const routes = {
      ...(webhookRoute === null ? {} : { webhookRoute }),
      ...(githubRoute === null ? {} : { githubRoute }),
    };
    const queueKey = yield* this.#loadQueueKey;
    this.#queueKey = queueKey;
    if (generation !== this.#generation || this.#unheld()) return;
    this.#webhookMissing = webhooks && webhookRoute === null;
    this.#githubMissing = github && githubRoute === null;
    const socket = new WebSocket(bootstrap.signalUrl);
    this.#socket = socket;
    this.#clearReadyDeadline();
    this.#readyDeadline = setTimeout(() => {
      this.#readyDeadline = null;
      if (socket === this.#socket) socket.terminate();
    }, READY_TIMEOUT_MS);
    socket.on("open", () => {
      const hello: SignalClientMessage = {
        type: "hello",
        version: SIGNAL_PROTOCOL_VERSION,
        peer: "ingress",
        token: bootstrap.ticket,
        ...routes,
        ...(queueKey ? { queueKey: queueKey.publicKey } : {}),
        webhookFormats: [STANDARD_WEBHOOKS_FORMAT],
      };
      socket.send(JSON.stringify(hello));
    });
    socket.on("message", (data) => this.#run(this.#receive(socket, data.toString())));
    socket.on("pong", () => pongs.set(socket, true));
    socket.on("close", () => {
      if (socket !== this.#socket) return;
      this.#socket = null;
      this.#capabilities = new Set();
      this.#stopPing();
      this.#clearReadyDeadline();
      this.#webhookReady = false;
      this.#loseGitHub();
      if (!this.#unheld()) this.#wait("unavailable");
    });
    socket.on("error", () => {
      // `close` follows and schedules the retry. The error can carry the URL.
    });
  });

  readonly #receive = Effect.fn("SignalIngress.receive")(function* (
    this: SignalIngress,
    socket: WebSocket,
    text: string,
  ) {
    if (this.#disposing) return;
    const decoded = yield* remoteDecode(() => decodeSignalServerMessage(JSON.parse(text))).pipe(Effect.result);
    if (Result.isFailure(decoded)) {
      if (socket === this.#socket) socket.close(1002);
      return;
    }
    const message = decoded.success;
    if (!message) return;
    if (message.type === "queued-delivery") {
      const current = this.#socket;
      if (current?.readyState !== WebSocket.OPEN || !this.#capabilities.has(INGRESS_QUEUE_CAPABILITY)) return;
      const ack: SignalClientMessage = {
        type: "queued-delivery-ack",
        version: SIGNAL_PROTOCOL_VERSION,
        id: message.id,
      };
      current.send(JSON.stringify(ack));
      return;
    }
    if (socket === this.#socket) yield* this.#dispatch(socket, message);
  });

  readonly #dispatch = Effect.fn("SignalIngress.dispatch")(function* (
    this: SignalIngress,
    socket: WebSocket,
    message: Exclude<SignalServerMessage, { type: "queued-delivery" }>,
  ) {
    if (message.type === "ready") {
      this.#clearReadyDeadline();
      this.#capabilities = new Set(message.capabilities ?? []);
      this.#backoffMs = BACKOFF_START_MS;
      this.#startPing(socket);
      this.#setState("online");
      if (this.#webhookMissing || this.#githubMissing) this.#retryRoutes();
      return;
    }
    if (message.type === "webhook-ready") {
      this.#webhookReady = true;
      this.#webhookBackoffMs = BACKOFF_START_MS;
      return;
    }
    if (message.type === "github-ready") {
      this.#githubReady = true;
      this.#githubBackoffMs = BACKOFF_START_MS;
      const lostAt = this.#githubLostAt;
      this.#githubLostAt = null;
      const handler = this.#githubHandler;
      if (lostAt !== null && handler) yield* handler.offline(lostAt, Date.now());
      return;
    }
    if (message.type === "github-delivery") {
      const handler = this.#githubHandler;
      const answer = handler
        ? yield* handler
            .deliver({
              event: message.event,
              deliveryId: message.deliveryId,
              body: Buffer.from(message.bodyBase64, "base64"),
            })
            .pipe(Effect.catch(() => Effect.succeed({ status: 503 as const })))
        : { status: 503 as const };
      if (socket.readyState !== WebSocket.OPEN) return;
      const result: SignalClientMessage = {
        type: "github-delivery-result",
        version: SIGNAL_PROTOCOL_VERSION,
        requestId: message.requestId,
        status: answer.status,
      };
      socket.send(JSON.stringify(result));
      return;
    }
    if (message.type === "error") {
      logger.warn("Signal refused the ingress socket.", { code: message.code });
      return;
    }
    if (message.type === "webhook-delivery") {
      const handler = this.#webhookHandler;
      const answer = handler
        ? yield* handler({
            routeId: message.routeId,
            deliveryId: message.deliveryId,
            timestamp: message.timestamp,
            signature: message.signature,
            body: Buffer.from(message.bodyBase64, "base64"),
            ...(message.format ? { format: message.format } : {}),
          }).pipe(Effect.catch(() => Effect.succeed<WebhookIngressAnswer>({ status: 503 })))
        : { status: 503 as const };
      if (socket.readyState !== WebSocket.OPEN) return;
      const result: SignalClientMessage = {
        type: "webhook-delivery-result",
        version: SIGNAL_PROTOCOL_VERSION,
        requestId: message.requestId,
        status: answer.status,
      };
      socket.send(JSON.stringify(result));
    }
  });

  #run(operation: Effect.Effect<void, never, SignalIngressAccount>): void {
    if (this.#disposing) return;
    this.#runtime.runFork(
      operation.pipe(Effect.uninterruptible, Effect.forkIn(this.#scope, { startImmediately: true })),
    );
  }

  #wait(state: Exclude<IngressState, "online" | "connecting">): void {
    if (!this.#connect) return;
    this.#setState(state);
    if (this.#unheld() || this.#retry) return;
    const delay = this.#backoffMs * (0.5 + Math.random() / 2);
    this.#backoffMs = Math.min(this.#backoffMs * 2, BACKOFF_LIMIT_MS);
    this.#retry = setTimeout(() => {
      this.#retry = null;
      this.#run(this.#open());
    }, delay);
  }

  #retryRoutes(): void {
    if (!this.#connect || this.#retry) return;
    const delay = this.#webhookMissing
      ? this.#webhookBackoffMs * (0.5 + Math.random() / 2)
      : this.#githubBackoffMs * (0.5 + Math.random() / 2);
    if (this.#webhookMissing) this.#webhookBackoffMs = Math.min(this.#webhookBackoffMs * 2, BACKOFF_LIMIT_MS);
    else this.#githubBackoffMs = Math.min(this.#githubBackoffMs * 2, BACKOFF_LIMIT_MS);
    this.#retry = setTimeout(() => {
      this.#retry = null;
      this.reconnect();
    }, delay);
  }

  #close(): void {
    this.#generation += 1;
    this.#clearRetry();
    this.#stopPing();
    this.#clearReadyDeadline();
    this.#capabilities = new Set();
    const socket = this.#socket;
    this.#socket = null;
    this.#webhookReady = false;
    this.#loseGitHub();
    socket?.close(1000);
    this.#backoffMs = BACKOFF_START_MS;
    this.#setState("unavailable");
  }

  /** The socket of a confirmed GitHub route closed: GitHub events from now on are lost until it is back. */
  #loseGitHub(): void {
    if (this.#githubReady && this.#githubHolders > 0) this.#githubLostAt ??= Date.now();
    this.#githubReady = false;
  }

  #setState(state: IngressState): void {
    if (state === this.#state) return;
    this.#state = state;
    for (const listener of this.#listeners) listener(state);
  }

  #clearRetry(): void {
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = null;
  }

  #clearReadyDeadline(): void {
    if (this.#readyDeadline) clearTimeout(this.#readyDeadline);
    this.#readyDeadline = null;
  }

  #startPing(socket: WebSocket): void {
    this.#stopPing();
    this.#ping = setInterval(() => {
      if (socket !== this.#socket) return;
      pongs.set(socket, false);
      socket.ping();
      setTimeout(() => {
        if (pongs.get(socket) === false) socket.terminate();
      }, PONG_TIMEOUT_MS);
    }, PING_INTERVAL_MS);
  }

  #stopPing(): void {
    if (this.#ping) clearInterval(this.#ping);
    this.#ping = null;
  }
}

const pongs = new WeakMap<WebSocket, boolean>();
