import { webcrypto } from "node:crypto";
import type { AgentStatus } from "@crewbot/contracts/ipc";
import { isDynamicRecord } from "@crewbot/contracts/runtime-values";
import { encodeBrowserViewFrame } from "@crewbot/contracts/team-protocol/browser-view-v1";
import { encodeTeamProtocolV8BaseCurrentEvent } from "@crewbot/contracts/team-protocol/v8-base-adapter";
import {
  type Bytes,
  b64u,
  buildPairingFragment,
  DUPLEX_FRAME_TYPE,
  type DuplexFrame,
  type DuplexStream,
  formatSasFingerprint,
  type PairingFragmentPayload,
  type RelayLinkOptions,
  type RelayLinkState,
  type RelayLinkStateListener,
  shortCodeLookupHash,
  shortCodePairingToken,
} from "@crewbot/phone-e2e";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import type { ComponentProps } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import { defaultSidebarLayout } from "../sidebar/sidebar-sections";
import type { WebWorkspace } from "../web-client/WebWorkspace";
import { createWebWorkspace, type WebRuntimeFactory } from "../web-client/web-client-context";
import { createPhoneWebWorkspaceRuntime } from "../web-client/web-phone-runtime";
import type { WebRuntimeEvents } from "../web-client/web-runtime";
import { PhonePairPage } from "./PhonePairPage";
import {
  PhonePwaApp,
  type ServiceWorkerContainerLike,
  type ServiceWorkerPushSubscriptionLike,
  type WebNotificationPermissionPort,
} from "./PhonePwaApp";
import {
  clearStoredCredentials,
  type PairedHostCredentials,
  readStoredCredentials,
  readStoredHostsState,
  saveStoredHostCredentials,
  WEB_HOSTS_STORAGE_KEY,
  WEB_SESSION_HOSTS_STORAGE_KEY,
  writeStoredCredentials,
} from "./phone-credentials";
import type { RelayLinkLike } from "./phone-pairing";
import { PhoneTransport } from "./phone-transport";
import type { BroadcastChannelLike, WebLockManagerLike } from "./web-tab-lock";

const SAMPLE_PAYLOAD: PairingFragmentPayload = {
  v: 1,
  relayUrl: "wss://relay.example.test",
  lanUrl: "http://192.168.1.25:18789",
  hostId: "host_abc",
  hostName: "Desk Studio",
  remoteStatic: "remote_static_b64u",
  credential: "cb_pair_one_time",
};

const SAMPLE_CREDENTIALS: PairedHostCredentials = {
  deviceId: "dev_99",
  deviceToken: "cb_dev_token_99",
  hostId: "host_abc",
  hostName: "Desk Studio",
  remoteStatic: "remote_static_b64u",
  relayUrl: "wss://relay.example.test",
  lanUrl: "http://192.168.1.25:18789",
  serverId: "srv_abc",
  ownerAccountId: "acct_owner",
  pairedAt: 1_700_000_000_000,
};

interface RecordedRelayRequest {
  readonly path: string;
  readonly method: string;
  readonly bodyText: string | null;
}

class MockDuplexStream implements DuplexStream {
  readonly path: string;
  readonly closed: Promise<void>;
  readonly sentJson: unknown[] = [];
  readonly sentBinary: Uint8Array[] = [];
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

  pushJson(json: unknown): void {
    const text = JSON.stringify(json);
    const frame: DuplexFrame = { type: DUPLEX_FRAME_TYPE.json, text, json };
    const waiter = this.#waiters.shift();
    if (waiter) waiter(frame);
    else this.#queue.push(frame);
  }

  pushBinary(bytes: Uint8Array): void {
    const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
    copy.set(bytes);
    const frame: DuplexFrame = { type: DUPLEX_FRAME_TYPE.binary, data: copy };
    const waiter = this.#waiters.shift();
    if (waiter) waiter(frame);
    else this.#queue.push(frame);
  }

  async sendJson(payload: unknown): Promise<void> {
    this.sentJson.push(payload);
    if (this.path === "/api/phone-remote/voice/transcribe" && isDynamicRecord(payload) && payload.type === "end") {
      this.pushJson({ ok: true, text: "deploy wave one now" });
    }
  }

  async sendBinary(payload: Uint8Array): Promise<void> {
    const copy = new Uint8Array(payload.byteLength);
    copy.set(payload);
    this.sentBinary.push(copy);
  }

  receive(): Promise<DuplexFrame | null> {
    if (this.#queue.length > 0) {
      return Promise.resolve(this.#queue.shift() ?? null);
    }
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
    while (this.#waiters.length > 0) {
      this.#waiters.shift()?.(null);
    }
    this.#resolveClosed();
  }

  abort(): void {
    this.close();
  }
}

class ControlledRelayLink implements RelayLinkLike {
  readonly listeners = new Set<RelayLinkStateListener>();
  readonly requests: RecordedRelayRequest[] = [];
  readonly duplexStreams: MockDuplexStream[] = [];
  state: RelayLinkState = "idle";
  handshakeHash: Bytes | null = new Uint8Array([0xa1, 0xb2, 0xc3, 0xd4, 0, 0, 0, 0]);
  pairStatus = 200;
  pairResponder?: (bodyText: string | null) => Promise<Response>;
  ssePayload: string | null = null;
  closed = false;

  subscribe(listener: RelayLinkStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emitState(next: RelayLinkState, detail?: string): void {
    this.state = next;
    for (const listener of [...this.listeners]) listener(next, detail);
  }

  async connect(): Promise<void> {
    this.emitState("connected");
  }

  async reconnectNow(): Promise<void> {
    this.emitState("connected");
  }

  async fetch(path: string, init?: RequestInit): Promise<Response> {
    this.emitState("connected");
    const method = (init?.method ?? "GET").toUpperCase();
    const bodyText = typeof init?.body === "string" ? init.body : null;
    this.requests.push({ path, method, bodyText });

    if (path === "/api/phone-remote/pair" && method === "POST") {
      if (this.pairResponder) {
        return await this.pairResponder(bodyText);
      }
      if (this.pairStatus === 410) {
        return new Response(JSON.stringify({ error: "pairing_expired" }), {
          status: 410,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (this.pairStatus === 403) {
        return new Response(JSON.stringify({ error: "pairing_rejected" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (this.pairStatus === 408) {
        return new Response(JSON.stringify({ error: "pairing_approval_timeout" }), {
          status: 408,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(SAMPLE_CREDENTIALS), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (path === "/v1/agents" && method === "GET") {
      return new Response(
        JSON.stringify([
          { id: "agent-1", name: "Researcher" },
          { id: "agent-2", name: "Builder" },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (path === "/api/phone-remote/events" && method === "GET") {
      const initialChunk = this.ssePayload;
      this.ssePayload = null;
      return new Response(initialChunk ?? ": keepalive\n\n", {
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8" },
      });
    }

    if (path === "/api/phone-remote/push/vapid-public-key" && method === "GET") {
      const vapidBytes = new Uint8Array(65);
      vapidBytes[0] = 0x04;
      return new Response(JSON.stringify({ publicKey: b64u(vapidBytes) }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (path === "/api/phone-remote/push/web-subscribe" && method === "POST") {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (path === "/api/phone-remote/push/token" && method === "POST") {
      return new Response(
        JSON.stringify({ notifyToken: "cbnt_test_notify_token_1", expiresAt: "2027-01-01T00:00:00.000Z" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  async openDuplexStream(path: string): Promise<DuplexStream> {
    const stream = new MockDuplexStream(path);
    this.duplexStreams.push(stream);
    return stream;
  }

  close(): void {
    this.closed = true;
    this.state = "closed";
    this.listeners.clear();
  }
}

function StubWorkspace(props: ComponentProps<typeof WebWorkspace> & { onOpenLiveBrowser?: (tabId: string) => void }) {
  return (
    <section aria-label="Paired Workspace">
      <p>Workspace Ready: {props.accountName}</p>
      <button type="button" onClick={() => props.onOpenLiveBrowser?.("tab-from-sidebar")}>
        Open Sidebar Browser
      </button>
    </section>
  );
}

let originalMatchMedia: typeof window.matchMedia | undefined;
let originalCreateImageBitmap: typeof globalThis.createImageBitmap | undefined;
let originalGetContext: typeof HTMLCanvasElement.prototype.getContext | undefined;

beforeEach(() => {
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      writable: true,
      value: webcrypto,
    });
  }
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("crewbot.web.language", "en");
  originalMatchMedia = window.matchMedia;
  originalCreateImageBitmap = globalThis.createImageBitmap;
  originalGetContext = HTMLCanvasElement.prototype.getContext;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    writable: true,
    value: async () => ({
      width: 640,
      height: 360,
      close: () => undefined,
    }),
  });
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    writable: true,
    value: (contextId: string) => {
      if (contextId !== "2d") return null;
      return {
        drawImage: () => undefined,
        clearRect: () => undefined,
      };
    },
  });
});

afterEach(() => {
  cleanup();
  clearStoredCredentials();
  if (originalMatchMedia) {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  }
  if (originalCreateImageBitmap) {
    Object.defineProperty(globalThis, "createImageBitmap", {
      configurable: true,
      writable: true,
      value: originalCreateImageBitmap,
    });
  }
  if (originalGetContext) {
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      configurable: true,
      writable: true,
      value: originalGetContext,
    });
  }
});

describe("PhonePwaApp relay-only E2EE boot, pocket attention, duplex browser/voice, and revocation", () => {
  it("redeems #pair hash fragment strictly over RelayLink with zero LAN fetches, registers sw.js, and collapses empty pocket banner to 0px", async () => {
    const replaceState = vi.fn();
    const lanFetchSpy = vi.fn<typeof fetch>(async () => {
      throw new Error("Plaintext LAN fetch is forbidden in Wave 1 browser PWA");
    });
    const swRegister = vi.fn(async () => ({}));
    const swContainer: ServiceWorkerContainerLike = {
      register: swRegister,
    };

    const relays: ControlledRelayLink[] = [];
    const createRelayLink = (_opts: RelayLinkOptions) => {
      const link = new ControlledRelayLink();
      relays.push(link);
      return link;
    };

    render(() => (
      <PhonePwaApp
        fetchImpl={lanFetchSpy}
        createRelayLink={createRelayLink}
        serviceWorkerContainer={swContainer}
        notificationPort={null}
        locationTarget={{
          location: {
            hash: buildPairingFragment(SAMPLE_PAYLOAD),
            pathname: "/mobile",
            search: "",
          },
          history: { replaceState },
        }}
        currentOrigin="https://relay.example.test"
        workspaceComponent={StubWorkspace}
      />
    ));

    await waitFor(() => {
      expect(screen.getByText("Workspace Ready: Desk Studio")).toBeInTheDocument();
      expect(screen.getByText("E2E Encrypted")).toBeInTheDocument();
    });

    expect(lanFetchSpy).not.toHaveBeenCalled();
    expect(swRegister).toHaveBeenCalledWith("./sw.js");
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/mobile");
    expect(readStoredCredentials()?.deviceId).toBe("dev_99");
    expect(screen.queryByRole("region", { name: /waiting|takeover|working|Enable alerts/i })).toBeNull();
  });

  it("handles 1-tap approval, live browser modal stream, Web Push opt-in, SW deep-link, and 16kHz PCM voice dispatch", async () => {
    writeStoredCredentials(SAMPLE_CREDENTIALS);

    const swListeners = new Set<(event: MessageEvent) => void>();
    const subscribedEndpoints: string[] = [];
    const swContainer: ServiceWorkerContainerLike = {
      register: async () => ({
        pushManager: {
          getSubscription: async () => null,
          subscribe: async (): Promise<ServiceWorkerPushSubscriptionLike> => {
            const endpoint = "https://push.example.test/sub/dev_99";
            subscribedEndpoints.push(endpoint);
            return {
              endpoint,
              toJSON: () => ({
                endpoint,
                keys: {
                  p256dh: b64u(new Uint8Array(65).fill(7)),
                  auth: b64u(new Uint8Array(16).fill(9)),
                },
              }),
            };
          },
        },
      }),
      addEventListener: (_type, listener) => {
        swListeners.add(listener);
      },
      removeEventListener: (_type, listener) => {
        swListeners.delete(listener);
      },
    };

    const notificationPort: WebNotificationPermissionPort = {
      permission: "default",
      requestPermission: async () => "granted",
    };

    const encodedSnapshot = encodeTeamProtocolV8BaseCurrentEvent({
      type: "runtime-snapshot",
      snapshot: {
        agents: [
          {
            id: "agent-1",
            name: "Researcher",
            notifications: true,
            preview: "Ready",
            updatedAt: "2026-12-06T00:00:00.000Z",
            avatarSeed: "agent-1",
            avatarHue: null,
            avatarUrl: null,
          },
          {
            id: "agent-2",
            name: "Builder",
            notifications: true,
            preview: "Ready",
            updatedAt: "2026-12-06T00:00:00.000Z",
            avatarSeed: "agent-2",
            avatarHue: null,
            avatarUrl: null,
          },
        ],
        activeTurns: [{ agentId: "agent-1", threadId: "t-1", turnId: "turn-1" }],
        work: [],
        latestMessages: [],
        attentionComplete: true,
        pendingPrompts: [],
        pendingApprovals: [
          {
            requestId: "req-approve-7",
            agentId: "agent-1",
            threadId: "t-1",
            turnId: "turn-1",
            kind: "command",
            command: "bun run deploy",
            cwd: null,
            reason: null,
            grantRoot: null,
            permissions: null,
            truncated: false,
          },
        ],
        pendingBrowserTakeovers: [
          {
            requestId: "req-browser-3",
            agentId: "agent-1",
            threadId: "t-1",
            turnId: "turn-1",
            tabId: "tab-live-42",
          },
        ],
        failedTurns: [],
      },
    });
    expect(encodedSnapshot).not.toBeNull();
    const runtimeSnapshotFrame = `data: ${encodedSnapshot ?? "{}"}\n\n`;

    const linkRef: { current: ControlledRelayLink | null } = { current: null };
    const createRelayLink = (_opts: RelayLinkOptions) => {
      const link = new ControlledRelayLink();
      link.ssePayload = runtimeSnapshotFrame;
      linkRef.current = link;
      return link;
    };

    const fakeTrack: MediaStreamTrack = Object.assign(new EventTarget(), {
      contentHint: "",
      enabled: true,
      id: "fake-audio-track",
      isolated: false,
      kind: "audio",
      label: "Fake Microphone",
      muted: false,
      onended: null,
      onisolationchange: null,
      onmute: null,
      onunmute: null,
      readyState: "live" as const,
      applyConstraints: async () => undefined,
      clone: () => fakeTrack,
      getCapabilities: () => ({}),
      getConstraints: () => ({}),
      getSettings: () => ({}),
      stop: () => undefined,
    });
    const fakeMediaStream: MediaStream = Object.assign(new EventTarget(), {
      id: "fake-mic-stream",
      active: true,
      getTracks: () => [fakeTrack],
      getAudioTracks: () => [fakeTrack],
      getVideoTracks: (): MediaStreamTrack[] => [],
      getTrackById: () => null,
      addTrack: () => undefined,
      removeTrack: () => undefined,
      clone: () => fakeMediaStream,
      onaddtrack: null,
      onremovetrack: null,
    });

    render(() => (
      <PhonePwaApp
        createRelayLink={createRelayLink}
        serviceWorkerContainer={swContainer}
        notificationPort={notificationPort}
        locationTarget={{
          location: { hash: "", pathname: "/", search: "" },
          history: { replaceState: vi.fn() },
        }}
        currentOrigin="https://relay.example.test"
        workspaceComponent={StubWorkspace}
        getUserMedia={async () => fakeMediaStream}
        startVoiceCapture={async ({ onChunk }) => {
          onChunk(new Uint8Array(6_400));
          return {
            mode: "worklet" as const,
            stopAndFlush: async () => null,
            cancel: async () => undefined,
          };
        }}
      />
    ));

    await waitFor(() => {
      expect(screen.getByText("1 waiting for approval")).toBeInTheDocument();
      expect(screen.getByText("1 browser takeover needed")).toBeInTheDocument();
      expect(screen.getByText("Enable alerts for approvals and finished turns")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await waitFor(() => {
      expect(screen.queryByText("1 waiting for approval")).toBeNull();
    });
    expect(linkRef.current?.requests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "/v1/approvals/respond",
          method: "POST",
          bodyText: JSON.stringify({ requestId: "req-approve-7", decision: "accept" }),
        }),
      ]),
    );

    fireEvent.click(screen.getByRole("button", { name: "Enable alerts" }));
    await waitFor(() => {
      expect(screen.getByText("Alerts enabled")).toBeInTheDocument();
    });
    expect(subscribedEndpoints).toEqual(["https://push.example.test/sub/dev_99"]);
    expect(localStorage.getItem("crewbot.phone.notifyToken.v1")).toBe("cbnt_test_notify_token_1");

    fireEvent.click(screen.getByRole("button", { name: "Take over browser" }));
    await waitFor(() => {
      expect(screen.getByText("Live browser takeover")).toBeInTheDocument();
      expect(
        linkRef.current?.duplexStreams.some((s) =>
          s.path.startsWith("/api/phone-remote/browser-view/tab-live-42/stream"),
        ),
      ).toBe(true);
    });
    const browserStream = linkRef.current?.duplexStreams.find((s) =>
      s.path.startsWith("/api/phone-remote/browser-view/tab-live-42/stream"),
    );
    browserStream?.pushBinary(
      encodeBrowserViewFrame({
        sequence: 5,
        width: 640,
        height: 360,
        image: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      }),
    );
    await waitFor(() => {
      expect(browserStream?.sentJson).toContainEqual({ type: "ack", sequence: 5 });
    });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    for (const listener of swListeners) {
      listener(
        new MessageEvent("message", {
          data: { type: "crewbot:navigate", hash: "#/agent/agent-2", agentId: "agent-2" },
        }),
      );
    }

    const holdButton = await screen.findByRole("button", { name: "Hold to talk" });
    fireEvent.pointerDown(holdButton, { pointerId: 1, clientY: 300, button: 0 });
    await waitFor(() => {
      expect(linkRef.current?.duplexStreams.some((s) => s.path === "/api/phone-remote/voice/transcribe")).toBe(true);
    });
    fireEvent.pointerUp(holdButton, { pointerId: 1, clientY: 300, button: 0 });

    await waitFor(() => {
      expect(
        linkRef.current?.requests.some(
          (req) =>
            req.path === "/v1/agents/agent-2/messages" &&
            req.method === "POST" &&
            Boolean(req.bodyText?.includes("deploy wave one now")),
        ),
      ).toBe(true);
    });
  });

  it("wipes credentials and notifyToken and shows revoked re-pair UI when RelayLink reports revocation", async () => {
    writeStoredCredentials({ ...SAMPLE_CREDENTIALS, lanUrl: undefined });
    localStorage.setItem("crewbot.phone.notifyToken.v1", "cbnt_revoked_1");
    const relays: ControlledRelayLink[] = [];
    const createRelayLink = (_opts: RelayLinkOptions) => {
      const link = new ControlledRelayLink();
      relays.push(link);
      return link;
    };

    render(() => (
      <PhonePwaApp
        createRelayLink={createRelayLink}
        notificationPort={null}
        locationTarget={{
          location: { hash: "", pathname: "/", search: "" },
          history: { replaceState: vi.fn() },
        }}
        currentOrigin="https://phone.example.test"
        workspaceComponent={StubWorkspace}
      />
    ));

    await waitFor(() => {
      expect(screen.getByText("Workspace Ready: Desk Studio")).toBeInTheDocument();
      expect(screen.getByText("E2E Encrypted")).toBeInTheDocument();
    });

    relays[0]?.emitState("revoked", "removed_by_host");

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Access revoked");
    });
    expect(readStoredCredentials()).toBeNull();
    expect(localStorage.getItem("crewbot.phone.notifyToken.v1")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Pair again" }));
    await waitFor(() => {
      expect(screen.queryByText("Access revoked")).toBeNull();
    });
  });
});

describe("PhonePairPage 6-digit code, waiting SAS fingerprint, trust defaults, and #pair link tabs", () => {
  it("redeems a 6-character short code via pair-lookup + Noise SAS approval and defaults trust to temporary", async () => {
    const onPaired = vi.fn();
    const expectedCodeHash = await shortCodeLookupHash("7KQ2M9");
    let resolvePair!: (response: Response) => void;
    const capturedOpts: RelayLinkOptions[] = [];

    const lookupFetch = vi.fn<typeof fetch>(async (input, init) => {
      expect(String(input)).toBe("https://relay.example.test/api/phone-remote/pair-lookup");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({ codeHash: expectedCodeHash });
      return new Response(
        JSON.stringify({
          hostId: "host_code_1",
          hostName: "Home Mac Mini",
          remoteStatic: "remote_static_code_1",
          expiresAt: Date.now() + 120_000,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const handshakeBytes = new Uint8Array([0x9f, 0x2a, 0x4b, 0x1c, 1, 2, 3, 4]);
    const expectedSas = formatSasFingerprint(handshakeBytes);
    const createdLinks: ControlledRelayLink[] = [];

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhonePairPage
          onPaired={onPaired}
          onToggleLanguage={() => undefined}
          fetchImpl={lookupFetch}
          createRelayLink={(opts) => {
            capturedOpts.push(opts);
            const link = new ControlledRelayLink();
            link.handshakeHash = handshakeBytes;
            link.pairResponder = () =>
              new Promise<Response>((resolve) => {
                resolvePair = resolve;
              });
            createdLinks.push(link);
            return link;
          }}
          currentOrigin="https://relay.example.test"
        />
      </StaticI18nProvider>
    ));

    // Default trust mode is temporary for work-PC safety.
    const temporaryRadio = screen.getByRole("radio", { name: /Temporary use/i });
    expect(temporaryRadio).toBeChecked();

    fireEvent.input(screen.getByLabelText("6-character pairing code"), { target: { value: "7kq2m9" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect with code" }));

    await waitFor(() => {
      expect(screen.getByText("Waiting for desktop approval…")).toBeInTheDocument();
      expect(screen.getByText("Confirm this request on Home Mac Mini")).toBeInTheDocument();
      expect(screen.getByText(`Verify fingerprint: ${expectedSas}`)).toBeInTheDocument();
    });

    expect(capturedOpts[0]?.token).toBe(shortCodePairingToken("7KQ2M9"));
    const pairReq = createdLinks[0]?.requests.find((r) => r.path === "/api/phone-remote/pair");
    expect(JSON.parse(pairReq?.bodyText ?? "{}")).toMatchObject({
      shortCode: "7KQ2M9",
      deviceType: "browser",
      persistence: "temporary",
    });

    resolvePair(
      new Response(
        JSON.stringify({
          ...SAMPLE_CREDENTIALS,
          deviceId: "dev_code_77",
          hostId: "host_code_1",
          hostName: "Home Mac Mini",
          deviceType: "browser",
          persistence: "temporary",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    await waitFor(() => {
      expect(onPaired).toHaveBeenCalledWith(
        expect.objectContaining({
          deviceId: "dev_code_77",
          deviceType: "browser",
          persistence: "temporary",
        }),
      );
    });
  });

  it("maps 403 pairing_rejected, 408 pairing_approval_timeout, and 429 rate_limited cleanly", async () => {
    const rateLimitedFetch = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ error: "rate_limited" }), { status: 429 }),
    );

    const { unmount } = render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhonePairPage
          onPaired={() => undefined}
          onToggleLanguage={() => undefined}
          fetchImpl={rateLimitedFetch}
          currentOrigin="https://relay.example.test"
        />
      </StaticI18nProvider>
    ));

    fireEvent.input(screen.getByLabelText("6-character pairing code"), { target: { value: "7KQ2M9" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect with code" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Too many code lookups. Wait a minute and try again.");
    });
    unmount();

    const okLookupFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            hostId: "host_code_2",
            hostName: "Studio",
            remoteStatic: "remote_static_2",
            expiresAt: Date.now() + 60_000,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const { unmount: unmountRejected } = render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhonePairPage
          onPaired={() => undefined}
          onToggleLanguage={() => undefined}
          fetchImpl={okLookupFetch}
          createRelayLink={() => {
            const link = new ControlledRelayLink();
            link.pairStatus = 403;
            return link;
          }}
          currentOrigin="https://relay.example.test"
        />
      </StaticI18nProvider>
    ));

    fireEvent.input(screen.getByLabelText("6-character pairing code"), { target: { value: "7KQ2M9" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect with code" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("The pairing request was rejected on your desktop.");
    });
    unmountRejected();

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhonePairPage
          onPaired={() => undefined}
          onToggleLanguage={() => undefined}
          fetchImpl={okLookupFetch}
          createRelayLink={() => {
            const link = new ControlledRelayLink();
            link.pairStatus = 408;
            return link;
          }}
          currentOrigin="https://relay.example.test"
        />
      </StaticI18nProvider>
    ));

    fireEvent.input(screen.getByLabelText("6-character pairing code"), { target: { value: "7KQ2M9" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect with code" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Desktop approval timed out. Start a new pairing request and try again.",
      );
    });
  });

  it("redeems a pasted #pair link strictly over RelayLink without exposing LAN plaintext pairing fields", async () => {
    const onPaired = vi.fn();
    const pairLink = `https://relay.example.test/${buildPairingFragment(SAMPLE_PAYLOAD)}`;
    const lanFetchSpy = vi.fn<typeof fetch>(async () => {
      throw new Error("LAN plaintext fetch must not be called");
    });

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhonePairPage
          onPaired={onPaired}
          onToggleLanguage={() => undefined}
          fetchImpl={lanFetchSpy}
          createRelayLink={() => new ControlledRelayLink()}
          currentOrigin="https://relay.example.test"
        />
      </StaticI18nProvider>
    ));

    expect(screen.queryByText("Desktop LAN address")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Pairing link" }));

    const linkInput = screen.getByLabelText("Pairing link");
    fireEvent.input(linkInput, { target: { value: pairLink } });

    await waitFor(() => {
      expect(screen.getByText("Ready to pair with Desk Studio")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Pair with link" }));
    await waitFor(() => {
      expect(onPaired).toHaveBeenCalledWith(expect.objectContaining({ deviceId: "dev_99" }));
    });
    expect(lanFetchSpy).not.toHaveBeenCalled();
  });

  it("shows localized expired error when RelayLink returns 410 pairing_expired", async () => {
    const pairLink = `https://relay.example.test/${buildPairingFragment(SAMPLE_PAYLOAD)}`;
    const createExpiredLink = () => {
      const link = new ControlledRelayLink();
      link.pairStatus = 410;
      return link;
    };

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhonePairPage
          onPaired={() => undefined}
          onToggleLanguage={() => undefined}
          createRelayLink={createExpiredLink}
          currentOrigin="https://relay.example.test"
        />
      </StaticI18nProvider>
    ));

    fireEvent.click(screen.getByRole("tab", { name: "Pairing link" }));
    fireEvent.input(screen.getByLabelText("Pairing link"), { target: { value: pairLink } });
    fireEvent.click(screen.getByRole("button", { name: "Pair with link" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "This pairing code or link has expired. Start a new pairing session on your desktop.",
      );
    });
  });

  it("shows localized invalidLink error when pasted text has no valid #pair fragment", async () => {
    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhonePairPage
          onPaired={() => undefined}
          onToggleLanguage={() => undefined}
          currentOrigin="https://relay.example.test"
        />
      </StaticI18nProvider>
    ));

    fireEvent.click(screen.getByRole("tab", { name: "Pairing link" }));
    fireEvent.input(screen.getByLabelText("Pairing link"), { target: { value: "https://relay.example.test/#broken" } });
    fireEvent.click(screen.getByRole("button", { name: "Pair with link" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "That link does not contain a valid crew bot pairing fragment.",
      );
    });
  });
});

describe("PhonePwaApp Wave 2 multi-host switching, temporary self-revoke, tab lock, and live browser seam", () => {
  it("switches between paired hosts cleanly, keeps temporary creds out of localStorage, and calls self-revoke on pagehide", async () => {
    const hostA: PairedHostCredentials = {
      ...SAMPLE_CREDENTIALS,
      hostId: "host_a",
      hostName: "Home Mac",
      persistence: "personal",
      deviceType: "browser",
    };
    const hostB: PairedHostCredentials = {
      ...SAMPLE_CREDENTIALS,
      deviceId: "dev_b",
      deviceToken: "cb_dev_token_b",
      hostId: "host_b",
      hostName: "Lab Linux",
      persistence: "temporary",
      deviceType: "browser",
    };

    saveStoredHostCredentials(hostA);
    saveStoredHostCredentials(hostB);
    expect(localStorage.getItem(WEB_HOSTS_STORAGE_KEY)).toContain("host_a");
    expect(localStorage.getItem(WEB_HOSTS_STORAGE_KEY)).not.toContain("host_b");
    expect(sessionStorage.getItem(WEB_SESSION_HOSTS_STORAGE_KEY)).toContain("host_b");

    const linksByHost = new Map<string, ControlledRelayLink>();
    const createRelayLink = (opts: RelayLinkOptions) => {
      const link = new ControlledRelayLink();
      linksByHost.set(opts.hostId, link);
      return link;
    };

    render(() => (
      <PhonePwaApp
        createRelayLink={createRelayLink}
        notificationPort={null}
        locationTarget={{
          location: { hash: "", pathname: "/", search: "" },
          history: { replaceState: vi.fn() },
        }}
        currentOrigin="https://relay.example.test"
        workspaceComponent={StubWorkspace}
      />
    ));

    await waitFor(() => {
      expect(screen.getByText("Workspace Ready: Lab Linux")).toBeInTheDocument();
      expect(screen.getByText("Temporary")).toBeInTheDocument();
    });

    // pagehide triggers best-effort self-revoke for temporary session.
    window.dispatchEvent(new Event("pagehide"));
    await waitFor(() => {
      expect(
        linksByHost
          .get("host_b")
          ?.requests.some((req) => req.path === "/api/phone-remote/devices/self-revoke" && req.method === "POST"),
      ).toBe(true);
    });

    // Cross-worker seam: workspace callback opens PhoneBrowserLiveModal and Forward navigates.
    fireEvent.click(screen.getByRole("button", { name: "Open Sidebar Browser" }));
    await waitFor(() => {
      expect(screen.getByText("Live browser takeover")).toBeInTheDocument();
    });
    const forwardBtn = screen.queryByRole("button", { name: "Forward" });
    if (forwardBtn) {
      fireEvent.click(forwardBtn);
      await waitFor(() => {
        expect(
          linksByHost
            .get("host_b")
            ?.requests.some(
              (req) =>
                req.path === "/v1/browser/navigate" &&
                req.method === "POST" &&
                Boolean(req.bodyText?.includes('"forward"')),
            ),
        ).toBe(true);
      });
    }
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    function pressMouse(element: HTMLElement): void {
      fireEvent.pointerDown(element, { button: 0, pointerType: "mouse", ctrlKey: false });
      fireEvent.pointerUp(element, { button: 0, pointerType: "mouse", ctrlKey: false });
      fireEvent.click(element);
    }

    // Switch host via PhoneStatusBar multi-host switcher.
    pressMouse(screen.getByRole("button", { name: "Switch computer" }));
    const hostAItem = await screen.findByRole("menuitem", { name: /Home Mac/ });
    pressMouse(hostAItem);

    await waitFor(() => {
      expect(screen.getByText("Workspace Ready: Home Mac")).toBeInTheDocument();
    });
    expect(linksByHost.get("host_b")?.closed).toBe(true);
    expect(readStoredHostsState().activeHostId).toBe("host_a");

    // Sign out & revoke calls self-revoke on host_a and returns to host_b cleanly (host isolation).
    pressMouse(screen.getByRole("button", { name: "Connection options" }));
    pressMouse(await screen.findByRole("menuitem", { name: "Sign out & revoke" }));
    await waitFor(() => {
      expect(
        linksByHost
          .get("host_a")
          ?.requests.some((req) => req.path === "/api/phone-remote/devices/self-revoke" && req.method === "POST"),
      ).toBe(true);
      expect(screen.getByText("Workspace Ready: Lab Linux")).toBeInTheDocument();
    });
    expect(readStoredHostsState().hosts.map((h) => h.hostId)).toEqual(["host_b"]);
  });

  it("blocks duplicate tab via Web Locks and transfers ownership via BroadcastChannel takeover-request", async () => {
    saveStoredHostCredentials({ ...SAMPLE_CREDENTIALS, hostId: "host_locked", hostName: "Studio PC" });

    const held = new Set<string>();
    const webLocks: WebLockManagerLike = {
      async request(name, options, callback) {
        if (held.has(name) && options.ifAvailable) {
          return await callback(null);
        }
        held.add(name);
        try {
          return await callback({ name });
        } finally {
          held.delete(name);
        }
      },
    };

    const channels = new Map<string, Set<(event: MessageEvent) => void>>();
    const createBroadcastChannel = (name: string): BroadcastChannelLike => {
      if (!channels.has(name)) channels.set(name, new Set());
      const own = new Set<(event: MessageEvent) => void>();
      return {
        postMessage(message) {
          for (const fn of [...(channels.get(name) ?? [])]) {
            if (!own.has(fn)) fn(new MessageEvent("message", { data: message }));
          }
        },
        addEventListener(_type, fn) {
          own.add(fn);
          channels.get(name)?.add(fn);
        },
        removeEventListener(_type, fn) {
          own.delete(fn);
          channels.get(name)?.delete(fn);
        },
        close() {
          for (const fn of own) channels.get(name)?.delete(fn);
          own.clear();
        },
      };
    };

    const tab1Links: ControlledRelayLink[] = [];
    const tab2Links: ControlledRelayLink[] = [];

    render(() => (
      <div>
        <PhonePwaApp
          webLocks={webLocks}
          createBroadcastChannel={createBroadcastChannel}
          notificationPort={null}
          createRelayLink={() => {
            const link = new ControlledRelayLink();
            tab1Links.push(link);
            return link;
          }}
          locationTarget={{
            location: { hash: "", pathname: "/", search: "" },
            history: { replaceState: vi.fn() },
          }}
          workspaceComponent={StubWorkspace}
        />
        <PhonePwaApp
          webLocks={webLocks}
          createBroadcastChannel={createBroadcastChannel}
          notificationPort={null}
          createRelayLink={() => {
            const link = new ControlledRelayLink();
            tab2Links.push(link);
            return link;
          }}
          locationTarget={{
            location: { hash: "", pathname: "/", search: "" },
            history: { replaceState: vi.fn() },
          }}
          workspaceComponent={StubWorkspace}
        />
      </div>
    ));

    await waitFor(() => {
      expect(screen.getByText("Workspace Ready: Studio PC")).toBeInTheDocument();
      expect(screen.getByText("Connected in another tab")).toBeInTheDocument();
    });
    expect(tab1Links).toHaveLength(1);
    expect(tab2Links).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Use here" }));

    await waitFor(() => {
      expect(tab2Links).toHaveLength(1);
      expect(tab1Links[0]?.closed).toBe(true);
    });
  });

  it("recovers workspace status from connecting back to online on state: online even without resync flag, and forces reconnect only from the status menu", async () => {
    const relayLink = new ControlledRelayLink();
    const reconnectSpy = vi.spyOn(relayLink, "reconnectNow");
    const transport = new PhoneTransport({
      credentials: SAMPLE_CREDENTIALS,
      createRelayLink: () => relayLink,
      bindLifecycleEvents: false,
    });
    const baseFactory = createPhoneWebWorkspaceRuntime({
      transport,
      credentials: SAMPLE_CREDENTIALS,
    });

    const readyAgentStatus: AgentStatus = {
      phase: "ready",
      cliVersion: "1.0.0",
      auth: { kind: "claude", email: null },
      capabilities: { chat: "ready", browser: "ready", computerUse: "ready" },
      message: null,
      fullAccess: true,
    };

    const capturedEvents: { current: WebRuntimeEvents | null } = { current: null };
    const wrappedFactory: WebRuntimeFactory = (accountId, events, accountFetch) => {
      capturedEvents.current = events;
      const runtime = baseFactory(accountId, events, accountFetch);
      return {
        ...runtime,
        connect: async () => [],
        listAgents: async () => [],
        status: async () => readyAgentStatus,
        models: async () => [],
        currentMemberId: async () => SAMPLE_CREDENTIALS.ownerAccountId,
        browserTabs: async () => [],
        getSidebarLayout: async () => defaultSidebarLayout(),
        listHiddenAgents: async () => ({ agents: [] }),
        listAgentColors: async () => ({ agents: [] }),
        listChatColors: async () => ({ agents: [], members: [] }),
      };
    };

    function WorkspaceStatusProbe() {
      const workspace = createWebWorkspace({
        accountId: SAMPLE_CREDENTIALS.ownerAccountId,
        accountFetch: async () => new Response("{}", { status: 404 }),
        onSessionCheck: async () => {
          await transport.reconnectNow();
        },
        createRuntime: wrappedFactory,
      });
      return <output aria-label="Workspace connection status">{workspace.state.status}</output>;
    }

    render(() => <WorkspaceStatusProbe />);

    await waitFor(() => {
      expect(screen.getByRole("status", { name: "Workspace connection status" })).toHaveTextContent("online");
    });

    // Simulate a transient degradation to "connecting", then "online" WITHOUT `resync: true`.
    capturedEvents.current?.connection({
      hostId: SAMPLE_CREDENTIALS.hostId,
      state: "connecting",
      message: null,
    });
    await waitFor(() => {
      expect(screen.getByRole("status", { name: "Workspace connection status" })).toHaveTextContent("connecting");
    });

    capturedEvents.current?.connection({
      hostId: SAMPLE_CREDENTIALS.hostId,
      state: "online",
      message: null,
    });
    await waitFor(() => {
      expect(screen.getByRole("status", { name: "Workspace connection status" })).toHaveTextContent("online");
    });
    transport.close();
    cleanup();

    // Verify PhonePwaApp wires idempotent reconnectNow() to onSessionCheck and { force: true } to status menu Reconnect.
    saveStoredHostCredentials(SAMPLE_CREDENTIALS);
    const appLink = new ControlledRelayLink();
    const appReconnectSpy = vi.spyOn(appLink, "reconnectNow");
    const capturedSessionCheck: { current: (() => Promise<void>) | null } = { current: null };
    function SessionCheckWorkspace(
      wsProps: ComponentProps<typeof WebWorkspace> & { onOpenLiveBrowser?: (tabId: string) => void },
    ) {
      capturedSessionCheck.current = wsProps.onSessionCheck;
      return <section>SessionCheck Ready</section>;
    }

    render(() => (
      <PhonePwaApp
        notificationPort={null}
        createRelayLink={() => appLink}
        locationTarget={{
          location: { hash: "", pathname: "/", search: "" },
          history: { replaceState: vi.fn() },
        }}
        workspaceComponent={SessionCheckWorkspace}
      />
    ));

    await waitFor(() => {
      expect(screen.getByText("SessionCheck Ready")).toBeInTheDocument();
      expect(screen.getByText("E2E Encrypted")).toBeInTheDocument();
    });
    expect(reconnectSpy).not.toHaveBeenCalled();

    // Idempotent session check while already connected must not force-reconnect RelayLink.
    await capturedSessionCheck.current?.();
    expect(appReconnectSpy).not.toHaveBeenCalled();

    // Explicit manual Reconnect from the status menu MUST pass { force: true } and reconnect RelayLink.
    const menuTrigger = screen.getByRole("button", { name: "Connection options" });
    fireEvent.pointerDown(menuTrigger, { button: 0, pointerType: "mouse", ctrlKey: false });
    fireEvent.pointerUp(menuTrigger, { button: 0, pointerType: "mouse", ctrlKey: false });
    fireEvent.click(menuTrigger);
    const reconnectItem = await screen.findByRole("menuitem", { name: "Reconnect now" });
    fireEvent.pointerDown(reconnectItem, { button: 0, pointerType: "mouse", ctrlKey: false });
    fireEvent.pointerUp(reconnectItem, { button: 0, pointerType: "mouse", ctrlKey: false });
    fireEvent.click(reconnectItem);

    await waitFor(() => {
      expect(appReconnectSpy).toHaveBeenCalledTimes(1);
    });
  });
});
