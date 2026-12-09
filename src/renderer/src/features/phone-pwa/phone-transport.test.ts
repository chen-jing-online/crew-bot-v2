import { encodeTeamProtocolV8BaseCurrentEvent } from "@crewbot/contracts/team-protocol/v8-base-adapter";
import {
  DUPLEX_FRAME_TYPE,
  type DuplexFrame,
  type DuplexStream,
  type OpenDuplexStreamOptions,
  type PairingFragmentPayload,
  type RelayLinkOptions,
  RelayLinkRevokedError,
  type RelayLinkState,
  type RelayLinkStateListener,
} from "@crewbot/phone-e2e";
import { describe, expect, it, vi } from "vitest";
import type { PairedHostCredentials } from "./phone-credentials";
import {
  fetchLanHostInfo,
  PhonePairError,
  type RelayLinkLike,
  redeemPairingPayload,
  redeemShortCode,
} from "./phone-pairing";
import { createSseParser, type DecodedPhoneEvent, PhoneSseStream } from "./phone-sse";
import { type PhoneChannelState, PhoneDeviceRevokedError, PhoneTransport } from "./phone-transport";

const CREDENTIALS: PairedHostCredentials = {
  deviceId: "dev_01",
  deviceToken: "cb_dev_secret",
  hostId: "host_01",
  hostName: "Workstation",
  remoteStatic: "static_key_b64u",
  relayUrl: "https://relay.example.test",
  lanUrl: "http://192.168.1.10:18789",
  serverId: "srv_01",
  ownerAccountId: "acct_01",
  pairedAt: 1_700_000_000_000,
};

const PAIRING_PAYLOAD: PairingFragmentPayload = {
  v: 1,
  relayUrl: "https://relay.example.test",
  lanUrl: "http://192.168.1.10:18789",
  hostId: "host_01",
  hostName: "Workstation",
  remoteStatic: "static_key_b64u",
  credential: "cb_pair_token_01",
};

function createStubDuplexStream(path: string): DuplexStream {
  let resolveClosed: () => void = () => undefined;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });
  const sent: unknown[] = [];
  return {
    path,
    closed,
    async sendJson(payload) {
      sent.push(payload);
    },
    async sendBinary() {},
    async receive(): Promise<DuplexFrame | null> {
      const next = sent.shift();
      if (next === undefined) return null;
      return {
        type: DUPLEX_FRAME_TYPE.json,
        json: next,
        text: JSON.stringify(next),
      };
    },
    frames() {
      const iterator: AsyncIterableIterator<DuplexFrame> = {
        [Symbol.asyncIterator]() {
          return iterator;
        },
        async next() {
          return { value: undefined, done: true };
        },
      };
      return iterator;
    },
    close() {
      resolveClosed();
    },
    abort() {
      resolveClosed();
    },
  };
}

class FakeRelayLink implements RelayLinkLike {
  readonly options: RelayLinkOptions;
  readonly listeners = new Set<RelayLinkStateListener>();
  readonly fetchCalls: Array<{ path: string; init?: RequestInit }> = [];
  readonly duplexCalls: Array<{ path: string; options?: OpenDuplexStreamOptions }> = [];
  state: RelayLinkState = "idle";
  connectCount = 0;
  reconnectCount = 0;
  closed = false;
  fetchResponder: (path: string, init?: RequestInit) => Promise<Response>;
  duplexResponder?: (path: string, options?: OpenDuplexStreamOptions) => Promise<DuplexStream>;

  constructor(options: RelayLinkOptions, fetchResponder?: (path: string, init?: RequestInit) => Promise<Response>) {
    this.options = options;
    this.fetchResponder = fetchResponder ?? (async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  }

  subscribe(listener: RelayLinkStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emitState(next: RelayLinkState, detail?: string): void {
    this.state = next;
    for (const listener of [...this.listeners]) {
      listener(next, detail);
    }
  }

  async connect(): Promise<void> {
    this.connectCount += 1;
    this.emitState("connected");
  }

  async reconnectNow(): Promise<void> {
    this.reconnectCount += 1;
    this.emitState("connected");
  }

  async fetch(path: string, init?: RequestInit): Promise<Response> {
    this.fetchCalls.push({ path, ...(init ? { init } : {}) });
    return this.fetchResponder(path, init);
  }

  async openDuplexStream(path: string, options?: OpenDuplexStreamOptions): Promise<DuplexStream> {
    this.duplexCalls.push({ path, ...(options ? { options } : {}) });
    if (this.duplexResponder) {
      return this.duplexResponder(path, options);
    }
    return createStubDuplexStream(path);
  }

  close(): void {
    this.closed = true;
    this.state = "closed";
    this.listeners.clear();
  }
}

describe("PhoneTransport relay-only E2EE channel, duplex streams, and revocation", () => {
  it("connects exclusively via encrypted RelayLink without issuing any LAN plaintext HTTP probes", async () => {
    const states: PhoneChannelState[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const createdLinks: FakeRelayLink[] = [];
    const createRelayLink = vi.fn((opts: RelayLinkOptions) => {
      const link = new FakeRelayLink(
        opts,
        async (path) =>
          new Response(JSON.stringify({ via: "relay", path }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      );
      createdLinks.push(link);
      return link;
    });

    const transport = new PhoneTransport({
      credentials: CREDENTIALS,
      fetchImpl,
      createRelayLink,
      bindLifecycleEvents: false,
      onStateChange: (state) => states.push(state),
    });

    const channel = await transport.connect();
    expect(channel).toBe("relay");
    expect(transport.activeChannel).toBe("relay");
    expect(states).toContain("relay");
    // Zero browser LAN HTTP calls even though credentials.lanUrl is present.
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(createRelayLink).toHaveBeenCalledTimes(1);
    expect(createdLinks[0]?.options.token).toBe("cb_dev_secret");

    const response = await transport.fetch("/v1/agents");
    expect(await response.json()).toEqual({ via: "relay", path: "/v1/agents" });
    expect(fetchImpl).not.toHaveBeenCalled();

    const duplex = await transport.openDuplexStream("api/phone-remote/voice/transcribe");
    expect(duplex.path).toBe("/api/phone-remote/voice/transcribe");
    expect(createdLinks[0]?.duplexCalls.map((c) => c.path)).toEqual(["/api/phone-remote/voice/transcribe"]);
    duplex.close();

    transport.close();
  });

  it("triggers onRevoked when RelayLink transitions to revoked or openDuplexStream throws RelayLinkRevokedError", async () => {
    const onRevoked = vi.fn();
    const activeLinks: FakeRelayLink[] = [];
    const transport = new PhoneTransport({
      credentials: CREDENTIALS,
      createRelayLink: (opts) => {
        const link = new FakeRelayLink(opts);
        link.duplexResponder = async () => {
          throw new RelayLinkRevokedError("revoked during duplex open");
        };
        activeLinks.push(link);
        return link;
      },
      bindLifecycleEvents: false,
      onRevoked,
    });

    expect(await transport.connect()).toBe("relay");
    await expect(transport.openDuplexStream("/api/phone-remote/browser-view/t1/stream")).rejects.toBeInstanceOf(
      PhoneDeviceRevokedError,
    );
    expect(transport.state).toBe("revoked");
    expect(onRevoked).toHaveBeenCalledTimes(1);
    await expect(transport.fetch("/v1/agents")).rejects.toBeInstanceOf(PhoneDeviceRevokedError);
  });

  it("transitions to offline when relayUrl is missing", async () => {
    const transport = new PhoneTransport({
      credentials: { ...CREDENTIALS, relayUrl: "" },
      bindLifecycleEvents: false,
    });

    await expect(transport.connect()).rejects.toThrow(/Relay URL/i);
    expect(transport.state).toBe("offline");
    transport.close();
  });

  it("keeps reconnectNow() idempotent while already connected on relay, and forces reconnect only when { force: true }", async () => {
    const states: PhoneChannelState[] = [];
    const readyChannels: Array<"lan" | "relay"> = [];
    const createdLinks: FakeRelayLink[] = [];

    const transport = new PhoneTransport({
      credentials: CREDENTIALS,
      createRelayLink: (opts) => {
        const link = new FakeRelayLink(opts);
        createdLinks.push(link);
        return link;
      },
      bindLifecycleEvents: false,
      onStateChange: (state) => states.push(state),
      onChannelReady: (channel) => readyChannels.push(channel),
    });

    expect(await transport.connect()).toBe("relay");
    expect(createdLinks).toHaveLength(1);
    const link = createdLinks[0];
    expect(link?.connectCount).toBe(1);
    expect(link?.reconnectCount).toBe(0);
    expect(readyChannels).toEqual(["relay"]);

    states.length = 0;
    readyChannels.length = 0;

    // Regular reconnectNow() (e.g. visibilitychange / online / onSessionCheck) while healthy MUST be a no-op.
    expect(await transport.reconnectNow()).toBe("relay");
    expect(states).toEqual([]);
    expect(readyChannels).toEqual([]);
    expect(link?.reconnectCount).toBe(0);
    expect(transport.state).toBe("relay");

    // Explicit { force: true } (manual status-menu Reconnect) reconnects and emits channel ready once.
    expect(await transport.reconnectNow({ force: true })).toBe("relay");
    expect(states).toEqual(["reconnecting", "relay"]);
    expect(readyChannels).toEqual(["relay"]);
    expect(link?.reconnectCount).toBe(1);
    expect(transport.state).toBe("relay");

    transport.close();
  });
});

describe("Relay-only pairing helpers", () => {
  it("redeems pairing payload strictly over RelayLink without calling LAN plaintext HTTP", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const capturedOptions: RelayLinkOptions[] = [];

    const paired = await redeemPairingPayload(PAIRING_PAYLOAD, {
      deviceName: "iPhone",
      fetchImpl,
      createRelayLink: (opts) => {
        capturedOptions.push(opts);
        return new FakeRelayLink(opts, async (path) => {
          expect(path).toBe("/api/phone-remote/pair");
          return new Response(
            JSON.stringify({
              deviceId: "dev_new",
              deviceToken: "cb_dev_new_secret",
              hostId: "host_01",
              hostName: "Workstation",
              remoteStatic: "static_key_b64u",
              relayUrl: "https://relay.example.test",
              lanUrl: "http://192.168.1.10:18789",
              serverId: "srv_01",
              ownerAccountId: "acct_01",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        });
      },
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(capturedOptions[0]?.token).toBe("cb_pair_token_01");
    expect(paired.deviceId).toBe("dev_new");
    expect(paired.deviceToken).toBe("cb_dev_new_secret");
  });

  it("disables browser LAN plaintext probing and LAN short-code pairing", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await fetchLanHostInfo("http://192.168.1.10:18789", { fetchImpl })).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();

    await expect(
      redeemShortCode({
        lanUrl: "http://192.168.1.10:18789",
        shortCode: "AB23CD",
        deviceName: "iPhone",
        fetchImpl,
      }),
    ).rejects.toMatchObject({
      name: PhonePairError.name,
      kind: "unreachable",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("PhoneSseStream and SSE frame parser over encrypted RelayLink", () => {
  it("parses chunked SSE frames, ignores keepalive comments, and joins multi-line data", () => {
    const frames: string[] = [];
    const parser = createSseParser((data) => frames.push(data));
    parser.push(': keepalive\n\ndata: {"a":1}\r\n\r\ndata: line1\n');
    parser.push("data: line2\n\n");
    parser.flush();

    expect(frames).toEqual(['{"a":1}', "line1\nline2"]);
  });

  it("streams decoded team events from /api/phone-remote/events over relay-only PhoneTransport", async () => {
    const encoder = new TextEncoder();
    const events: DecodedPhoneEvent[] = [];
    const wireEvent = encodeTeamProtocolV8BaseCurrentEvent({
      type: "team-direct-typing",
      senderMemberId: "member_1",
      recipientMemberId: "member_2",
      typing: true,
    });
    expect(wireEvent).not.toBeNull();

    const transport = new PhoneTransport({
      credentials: CREDENTIALS,
      createRelayLink: (opts) =>
        new FakeRelayLink(opts, async () => {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode(": keepalive\n\n"));
              controller.enqueue(encoder.encode(`data: ${wireEvent ?? ""}\n\n`));
              controller.close();
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          });
        }),
      bindLifecycleEvents: false,
    });

    const received = new Promise<void>((resolve) => {
      const sse = new PhoneSseStream({
        transport,
        onEvent: (event) => {
          events.push(event);
          sse.stop();
          resolve();
        },
      });
      sse.start();
    });

    await received;
    expect(events).toEqual([
      {
        type: "team-direct-typing",
        senderMemberId: "member_1",
        recipientMemberId: "member_2",
        typing: true,
      },
    ]);
    transport.close();
  });
});
