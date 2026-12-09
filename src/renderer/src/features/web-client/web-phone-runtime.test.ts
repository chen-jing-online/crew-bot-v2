import { encodeBrowserViewFrame } from "@crewbot/contracts/team-protocol/browser-view-v1";
import {
  DUPLEX_FRAME_TYPE,
  type DuplexFrame,
  type DuplexStream,
  type RelayLinkOptions,
  type RelayLinkState,
  type RelayLinkStateListener,
} from "@crewbot/phone-e2e";
import { describe, expect, it, vi } from "vitest";
import type { PairedHostCredentials } from "../phone-pwa/phone-credentials";
import type { RelayLinkLike } from "../phone-pwa/phone-pairing";
import { PhoneTransport } from "../phone-pwa/phone-transport";
import { createPhoneWebWorkspaceRuntime } from "./web-phone-runtime";
import type { WebRuntimeEvents } from "./web-runtime";

const SAMPLE_CREDS: PairedHostCredentials = {
  deviceId: "dev_web_1",
  deviceToken: "cb_tok_1",
  hostId: "host_1",
  hostName: "Studio Desktop",
  remoteStatic: "static_key_b64u",
  relayUrl: "wss://relay.example.test",
  lanUrl: "http://192.168.1.20:18789",
  serverId: "srv_1",
  ownerAccountId: "acct_1",
  pairedAt: 1_700_000_000_000,
};

class MockRuntimeDuplexStream implements DuplexStream {
  readonly path: string;
  readonly closed: Promise<void>;
  readonly sentJson: unknown[] = [];
  readonly #queue: Array<DuplexFrame | null> = [];
  readonly #waiters: Array<(frame: DuplexFrame | null) => void> = [];
  readonly #resolveClosed: () => void;
  closedFlag = false;

  constructor(path: string) {
    this.path = path;
    let resolveFn: () => void = () => undefined;
    this.closed = new Promise<void>((resolve) => {
      resolveFn = resolve;
    });
    this.#resolveClosed = resolveFn;
  }

  pushBinary(data: Uint8Array): void {
    const copy = new Uint8Array(new ArrayBuffer(data.byteLength));
    copy.set(data);
    const frame: DuplexFrame = { type: DUPLEX_FRAME_TYPE.binary, data: copy };
    const waiter = this.#waiters.shift();
    if (waiter) waiter(frame);
    else this.#queue.push(frame);
  }

  pushRawJsonText(text: string): void {
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    const frame: DuplexFrame = { type: DUPLEX_FRAME_TYPE.json, text, json };
    const waiter = this.#waiters.shift();
    if (waiter) waiter(frame);
    else this.#queue.push(frame);
  }

  async sendJson(payload: unknown): Promise<void> {
    this.sentJson.push(payload);
  }

  async sendBinary(): Promise<void> {}

  receive(): Promise<DuplexFrame | null> {
    if (this.#queue.length > 0) return Promise.resolve(this.#queue.shift() ?? null);
    if (this.closedFlag) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.#waiters.push(resolve);
    });
  }

  frames(): AsyncIterableIterator<DuplexFrame> {
    const iterator: AsyncIterableIterator<DuplexFrame> = {
      [Symbol.asyncIterator]() {
        return iterator;
      },
      next: async () => {
        const next = await this.receive();
        if (!next) return { value: undefined, done: true };
        return { value: next, done: false };
      },
    };
    return iterator;
  }

  close(): void {
    if (this.closedFlag) return;
    this.closedFlag = true;
    while (this.#waiters.length > 0) this.#waiters.shift()?.(null);
    this.#resolveClosed();
  }

  abort(): void {
    this.close();
  }
}

function makeFakeTransport(openDuplexStream: PhoneTransport["openDuplexStream"]): PhoneTransport {
  const transport = new PhoneTransport({
    credentials: SAMPLE_CREDS,
    bindLifecycleEvents: false,
    fetchImpl: vi.fn(async () => new Response("{}", { status: 200 })),
  });
  vi.spyOn(transport, "openDuplexStream").mockImplementation(openDuplexStream);
  return transport;
}

describe("createPhoneWebWorkspaceRuntime browser live view", () => {
  it("opens ?frameAck=1&cursor=1&menu=1 stream and decodes frames & host messages resiliently when onOpenLiveBrowser is omitted", async () => {
    const openedPaths: string[] = [];
    const streamRef: { current: MockRuntimeDuplexStream | null } = { current: null };
    const transport = makeFakeTransport(async (path) => {
      openedPaths.push(path);
      const created = new MockRuntimeDuplexStream(path);
      streamRef.current = created;
      return created;
    });

    const factory = createPhoneWebWorkspaceRuntime({
      transport,
      credentials: SAMPLE_CREDS,
    });
    const runtime = factory(
      "acct_1",
      {
        connection: vi.fn(),
        event: vi.fn(),
        accountChanged: vi.fn(),
      },
      vi.fn(async () => new Response("", { status: 404 })),
    );

    const receivedEvents: unknown[] = [];
    runtime.browser?.onLiveViewEvent((event) => {
      receivedEvents.push(event);
    });

    await runtime.browser?.startLiveView("tab_live_99");
    expect(openedPaths).toEqual(["/api/phone-remote/browser-view/tab_live_99/stream?frameAck=1&cursor=1&menu=1"]);

    // Push cursor, context-menu, malformed JSON, copied, copyTooLarge, and binary frame — stream must stay alive!
    streamRef.current?.pushRawJsonText(JSON.stringify({ type: "cursor", cursor: "pointer" }));
    streamRef.current?.pushRawJsonText(JSON.stringify({ type: "context-menu", items: ["copy", "paste"] }));
    streamRef.current?.pushRawJsonText("{malformed json");
    streamRef.current?.pushRawJsonText(JSON.stringify({ type: "copied", text: "copied_from_host" }));
    streamRef.current?.pushRawJsonText(JSON.stringify({ type: "copyTooLarge" }));
    streamRef.current?.pushBinary(
      encodeBrowserViewFrame({
        sequence: 4,
        width: 1_280,
        height: 800,
        image: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      }),
    );

    await vi.waitFor(() => {
      expect(receivedEvents).toHaveLength(3);
    });
    expect(receivedEvents[0]).toEqual({ type: "copied", tabId: "tab_live_99", text: "copied_from_host" });
    expect(receivedEvents[1]).toEqual({ type: "copyTooLarge", tabId: "tab_live_99" });
    expect(receivedEvents[2]).toMatchObject({
      type: "frame",
      tabId: "tab_live_99",
      sequence: 4,
      width: 1_280,
      height: 800,
    });

    await runtime.dispose();
  });

  it("delegates directly to onOpenLiveBrowser(tabId) without opening a duplicate duplex stream when provided", async () => {
    const openDuplexStream = vi.fn(async (path: string) => new MockRuntimeDuplexStream(path));
    const onOpenLiveBrowser = vi.fn();
    const transport = makeFakeTransport(openDuplexStream);

    const factory = createPhoneWebWorkspaceRuntime({
      transport,
      credentials: SAMPLE_CREDS,
      onOpenLiveBrowser,
    });
    const runtime = factory(
      "acct_1",
      {
        connection: vi.fn(),
        event: vi.fn(),
        accountChanged: vi.fn(),
      },
      vi.fn(async () => new Response("", { status: 404 })),
    );

    await runtime.browser?.startLiveView("tab_direct_1");
    expect(onOpenLiveBrowser).toHaveBeenCalledTimes(1);
    expect(onOpenLiveBrowser).toHaveBeenCalledWith("tab_direct_1");
    expect(openDuplexStream).not.toHaveBeenCalled();

    await runtime.dispose();
  });

  it("reports online with resync: true when initial SSE connection recovers after reporting connecting degradation", async () => {
    const listeners = new Set<RelayLinkStateListener>();
    let linkState: RelayLinkState = "idle";
    let sseAttempts = 0;
    const closeSseStream: { current: (() => void) | null } = { current: null };
    const encoder = new TextEncoder();

    const emitLinkState = (next: RelayLinkState): void => {
      linkState = next;
      for (const listener of [...listeners]) listener(next);
    };

    const fakeLink: RelayLinkLike = {
      get state() {
        return linkState;
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      async connect() {
        emitLinkState("connected");
      },
      async reconnectNow() {
        emitLinkState("connected");
      },
      async fetch(path) {
        if (path === "/v1/compatibility") {
          return new Response(
            JSON.stringify({
              appVersion: "0.69.0",
              protocol: { minimum: 1, maximum: 9 },
              capabilities: ["agent-runtime-snapshots"],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (path === "/api/phone-remote/events") {
          sseAttempts += 1;
          if (sseAttempts === 1) {
            // Simulate link dropping before the very first SSE stream opens (hasConnectedOnce === false).
            emitLinkState("reconnecting");
            throw new Error("relay blip before first sse open");
          }
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode(": keepalive\n\n"));
              closeSseStream.current = () => {
                try {
                  controller.close();
                } catch {
                  // Ignore already closed stream.
                }
              };
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          });
        }
        return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
      },
      close() {
        linkState = "closed";
        listeners.clear();
      },
    };

    const transport = new PhoneTransport({
      credentials: SAMPLE_CREDS,
      createRelayLink: (_opts: RelayLinkOptions) => fakeLink,
      bindLifecycleEvents: false,
    });

    const updates: Array<Parameters<WebRuntimeEvents["connection"]>[0]> = [];
    const factory = createPhoneWebWorkspaceRuntime({
      transport,
      credentials: SAMPLE_CREDS,
    });
    const runtime = factory(
      "acct_1",
      {
        connection: (update) => updates.push(update),
        event: vi.fn(),
        accountChanged: vi.fn(),
      },
      vi.fn(async () => new Response("", { status: 404 })),
    );

    await runtime.connect({
      hostId: SAMPLE_CREDS.hostId,
      name: SAMPLE_CREDS.hostName,
      logoKey: null,
      devicePublicKey: SAMPLE_CREDS.remoteStatic,
      membershipId: SAMPLE_CREDS.ownerAccountId,
      role: "owner",
    });

    await vi.waitFor(() => {
      expect(updates).toContainEqual(
        expect.objectContaining({
          hostId: SAMPLE_CREDS.hostId,
          state: "connecting",
        }),
      );
    });

    // Transport recovers -> PhoneSseStream connects for the first time (resync === false inside PhoneSseStream),
    // yet runtime MUST emit resync: true because it previously reported a degraded state.
    emitLinkState("connected");

    await vi.waitFor(() => {
      expect(updates).toContainEqual({
        hostId: SAMPLE_CREDS.hostId,
        state: "online",
        message: null,
        resync: true,
      });
    });

    closeSseStream.current?.();
    await runtime.dispose();
    transport.close();
  });
});
