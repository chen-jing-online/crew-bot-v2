import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import {
  CREWBOT_MOBILE_AGENT,
  type DuplexStream,
  type OpenDuplexStreamOptions,
  RelayLink,
  type RelayLinkOptions,
  RelayLinkRevokedError,
  type RelayLinkState,
} from "@crewbot/phone-e2e";
import type { PairedHostCredentials } from "./phone-credentials";
import type { RelayLinkFactory, RelayLinkLike } from "./phone-pairing";

export type PhoneChannelState = "connecting" | "lan" | "relay" | "reconnecting" | "offline" | "revoked";

export type PhoneChannelListener = (state: PhoneChannelState, detail?: string) => void;

export interface PhoneTransportOptions {
  credentials: PairedHostCredentials;
  fetchImpl?: typeof fetch;
  createRelayLink?: RelayLinkFactory;
  lanTimeoutMs?: number;
  onStateChange?: PhoneChannelListener;
  onRevoked?: (reason?: string) => void;
  /** Invoked after a channel connect or foreground reconnect succeeds so live streams can re-attach. */
  onChannelReady?: (channel: "lan" | "relay") => void;
  /** Disable automatic document/window lifecycle listeners (useful in isolated tests). */
  bindLifecycleEvents?: boolean;
}

export class PhoneDeviceRevokedError extends Error {
  constructor(reason = "device_revoked") {
    super(reason);
    this.name = "PhoneDeviceRevokedError";
  }
}

function normalizePath(path: string): string {
  return path.startsWith("/") ? path : `/${path}`;
}

function withAuthorization(headers: HeadersInit | undefined, deviceToken: string): Headers {
  const next = new Headers(headers);
  next.set("Authorization", `Bearer ${deviceToken}`);
  return next;
}

async function isRevokedResponse(response: Response): Promise<boolean> {
  if (response.status !== 401) return false;
  try {
    const body = await response.clone().json();
    if (isDynamicRecord(body) && isString(body.error)) {
      return body.error === "device_revoked" || body.error === "unauthorized";
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Relay-only E2EE transport for the Wave 1 Mobile Browser PWA:
 * 1. Connects strictly over the outbound encrypted blind relay (`wss://` Noise IKpsk2 + Yamux `RelayLink`),
 *    issuing zero plaintext LAN HTTP probes.
 * 2. Exposes both HTTP/SSE `fetch` and single-stream full-duplex `openDuplexStream` over the same Yamux session.
 * 3. Reconnects on `visibilitychange` (foreground return) and `online`, and tears down credentials immediately
 *    on encrypted `GoAway(3)` or `401 device_revoked`.
 */
export class PhoneTransport {
  readonly #credentials: PairedHostCredentials;
  readonly #createRelayLink: RelayLinkFactory;
  readonly #listeners = new Set<PhoneChannelListener>();
  readonly #readyListeners = new Set<(channel: "lan" | "relay") => void>();
  readonly #onRevoked?: ((reason?: string) => void) | undefined;

  #state: PhoneChannelState = "connecting";
  #activeChannel: "lan" | "relay" | null = null;
  #relayLink: RelayLinkLike | null = null;
  #unsubscribeRelay: (() => void) | null = null;
  #connectPromise: Promise<"lan" | "relay"> | null = null;
  #closed = false;
  #revoked = false;
  #unbindLifecycle: (() => void) | null = null;

  constructor(options: PhoneTransportOptions) {
    this.#credentials = options.credentials;
    this.#createRelayLink = options.createRelayLink ?? ((opts: RelayLinkOptions) => new RelayLink(opts));
    this.#onRevoked = options.onRevoked;
    if (options.onStateChange) this.#listeners.add(options.onStateChange);
    if (options.onChannelReady) this.#readyListeners.add(options.onChannelReady);

    if (options.bindLifecycleEvents !== false && typeof window !== "undefined" && typeof document !== "undefined") {
      const handleVisible = () => {
        if (document.visibilityState === "visible" && !this.#closed && !this.#revoked) {
          void this.reconnectNow().catch(() => undefined);
        }
      };
      const handleOnline = () => {
        if (!this.#closed && !this.#revoked) {
          void this.reconnectNow().catch(() => undefined);
        }
      };
      document.addEventListener("visibilitychange", handleVisible);
      window.addEventListener("online", handleOnline);
      this.#unbindLifecycle = () => {
        document.removeEventListener("visibilitychange", handleVisible);
        window.removeEventListener("online", handleOnline);
      };
    }
  }

  get state(): PhoneChannelState {
    return this.#state;
  }

  get activeChannel(): "lan" | "relay" | null {
    return this.#activeChannel;
  }

  get credentials(): PairedHostCredentials {
    return this.#credentials;
  }

  subscribe(listener: PhoneChannelListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  onChannelReady(listener: (channel: "lan" | "relay") => void): () => void {
    this.#readyListeners.add(listener);
    return () => {
      this.#readyListeners.delete(listener);
    };
  }

  /** Connects to the paired desktop host over the Noise IKpsk2 + Yamux E2EE `RelayLink`. */
  async connect(): Promise<"lan" | "relay"> {
    this.#assertUsable();
    if (this.#connectPromise) return this.#connectPromise;
    const attempt = this.#selectRelayChannel(false).finally(() => {
      if (this.#connectPromise === attempt) this.#connectPromise = null;
    });
    this.#connectPromise = attempt;
    return attempt;
  }

  /** Fast-reconnects the E2EE `RelayLink` immediately (no-op when already connected unless `force: true`). */
  async reconnectNow(options?: { readonly force?: boolean }): Promise<"lan" | "relay"> {
    this.#assertUsable();
    if (!options?.force && this.#activeChannel === "relay" && this.#relayLink?.state === "connected") {
      return "relay";
    }
    if (this.#connectPromise) return this.#connectPromise;
    const attempt = this.#selectRelayChannel(true).finally(() => {
      if (this.#connectPromise === attempt) this.#connectPromise = null;
    });
    this.#connectPromise = attempt;
    return attempt;
  }

  /** Sends an HTTP or SSE request strictly over the encrypted `RelayLink`. */
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    this.#assertUsable();
    const normalized = normalizePath(path);
    if (this.#activeChannel !== "relay") {
      await this.connect();
    }
    this.#assertUsable();
    return this.#fetchViaRelay(normalized, init);
  }

  /** Opens a full-duplex framed Yamux stream (`CREWBOT-DUPLEX/1 <path>\n`) over the encrypted `RelayLink`. */
  async openDuplexStream(path: string, options?: OpenDuplexStreamOptions): Promise<DuplexStream> {
    this.#assertUsable();
    const normalized = normalizePath(path);
    if (this.#activeChannel !== "relay") {
      await this.connect();
    }
    this.#assertUsable();
    const link = this.#ensureRelayLink();
    if (link.state !== "connected") {
      await this.#connectRelay(this.#state === "reconnecting");
    }
    if (!link.openDuplexStream) {
      throw new Error("Active RelayLink does not support full-duplex streams.");
    }
    try {
      return await link.openDuplexStream(normalized, options);
    } catch (error) {
      if (this.#revoked || link.state === "revoked" || error instanceof RelayLinkRevokedError) {
        this.#triggerRevoked("device_revoked");
        throw new PhoneDeviceRevokedError("device_revoked");
      }
      throw error;
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#unbindLifecycle?.();
    this.#unbindLifecycle = null;
    this.#teardownRelay();
    this.#activeChannel = null;
    this.#listeners.clear();
    this.#readyListeners.clear();
  }

  #assertUsable(): void {
    if (this.#revoked) throw new PhoneDeviceRevokedError("device_revoked");
    if (this.#closed) throw new Error("Phone transport is closed.");
  }

  async #selectRelayChannel(reconnecting: boolean): Promise<"lan" | "relay"> {
    this.#transition(reconnecting ? "reconnecting" : "connecting");
    if (!this.#credentials.relayUrl || this.#credentials.relayUrl.trim().length === 0) {
      this.#activeChannel = null;
      this.#transition("offline", "No relay URL configured");
      throw new Error("Relay URL is required for browser transport.");
    }
    await this.#connectRelay(reconnecting);
    return "relay";
  }

  #ensureRelayLink(): RelayLinkLike {
    if (this.#relayLink) return this.#relayLink;
    const link = this.#createRelayLink({
      relayUrl: this.#credentials.relayUrl,
      hostId: this.#credentials.hostId,
      remoteStatic: this.#credentials.remoteStatic,
      token: this.#credentials.deviceToken,
      agent: CREWBOT_MOBILE_AGENT,
      autoReconnect: true,
    });
    this.#relayLink = link;
    this.#unsubscribeRelay = link.subscribe((nextState: RelayLinkState, detail?: string) => {
      if (this.#closed) return;
      if (nextState === "revoked") {
        this.#triggerRevoked(detail ?? "device_revoked");
        return;
      }
      if (nextState === "connected") {
        const changed = this.#activeChannel !== "relay" || this.#state !== "relay";
        this.#activeChannel = "relay";
        this.#transition("relay");
        if (changed) this.#emitChannelReady("relay");
      } else if (nextState === "connecting" || nextState === "reconnecting") {
        this.#transition("reconnecting", detail);
      } else if (nextState === "idle" || nextState === "closed") {
        if (!this.#revoked) {
          this.#activeChannel = null;
          this.#transition("offline", detail);
        }
      }
    });
    return link;
  }

  async #connectRelay(reconnecting: boolean): Promise<void> {
    this.#assertUsable();
    const link = this.#ensureRelayLink();
    try {
      if (reconnecting && link.state !== "idle") {
        await link.reconnectNow();
      } else if (link.state !== "connected") {
        await link.connect();
      }
    } catch (error) {
      if (this.#revoked || link.state === "revoked" || error instanceof RelayLinkRevokedError) {
        this.#triggerRevoked("device_revoked");
        throw new PhoneDeviceRevokedError("device_revoked");
      }
      this.#activeChannel = null;
      this.#transition("offline", error instanceof Error ? error.message : "Relay connection failed");
      throw error;
    }
    if (this.#revoked || link.state === "revoked") {
      this.#triggerRevoked("device_revoked");
      throw new PhoneDeviceRevokedError("device_revoked");
    }
    const shouldEmitReady = this.#activeChannel !== "relay" || this.#state !== "relay";
    this.#activeChannel = "relay";
    this.#transition("relay");
    if (shouldEmitReady) {
      this.#emitChannelReady("relay");
    }
  }

  async #fetchViaRelay(path: string, init: RequestInit): Promise<Response> {
    this.#assertUsable();
    const link = this.#ensureRelayLink();
    if (link.state !== "connected") {
      await this.#connectRelay(this.#state === "reconnecting");
    }
    let response: Response;
    try {
      response = await link.fetch(path, {
        ...init,
        headers: withAuthorization(init.headers, this.#credentials.deviceToken),
      });
    } catch (error) {
      if (this.#revoked || link.state === "revoked" || error instanceof RelayLinkRevokedError) {
        this.#triggerRevoked("device_revoked");
        throw new PhoneDeviceRevokedError("device_revoked");
      }
      throw error;
    }
    if (await isRevokedResponse(response)) {
      this.#triggerRevoked("device_revoked");
      throw new PhoneDeviceRevokedError("device_revoked");
    }
    return response;
  }

  #teardownRelay(): void {
    this.#unsubscribeRelay?.();
    this.#unsubscribeRelay = null;
    this.#relayLink?.close();
    this.#relayLink = null;
  }

  #triggerRevoked(reason?: string): void {
    if (this.#revoked) return;
    this.#revoked = true;
    this.#activeChannel = null;
    this.#teardownRelay();
    this.#transition("revoked", reason);
    this.#onRevoked?.(reason);
  }

  #transition(next: PhoneChannelState, detail?: string): void {
    if (this.#state === next && detail === undefined) return;
    this.#state = next;
    for (const listener of this.#listeners) listener(next, detail);
  }

  #emitChannelReady(channel: "lan" | "relay"): void {
    for (const listener of this.#readyListeners) listener(channel);
  }
}
