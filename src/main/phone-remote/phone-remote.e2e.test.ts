import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, AgentSummary, QueuedMessageReceipt } from "@crewbot/contracts/ipc";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { decodeBrowserViewFrame } from "@crewbot/contracts/team-protocol/browser-view-v1";
import {
  credentialHash,
  DUPLEX_FRAME_TYPE,
  derivePsk,
  dialPhoneSession,
  formatSasFingerprint,
  fromB64u,
  keyId,
  openDuplexStream,
  parsePairingFragment,
  RelayLink,
  shortCodeLookupHash,
  shortCodePairingToken,
  streamFetch,
} from "@crewbot/phone-e2e";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPhoneRelayServer, type PhoneRelayServer } from "../../../services/phone-relay/src/index";
import type { BrowserScreencastFrame, BrowserViewportInput } from "../../backend/browser-cdp";
import { runCauseEffect } from "../../backend/effect-boundary";
import { SidebarLayoutStore } from "../../backend/sidebar-layout-store";
import type { TeamApiAgents, TeamApiBrowser, TeamApiMailbox } from "../team-api/dependencies";
import { TeamApiServer } from "../team-api-server";
import { TeamStore } from "../team-store";
import {
  createNodeWebSocketConstructor,
  deriveNotifyKeyFromDeviceToken,
  openNotifyPayload,
  type PhoneBrowserHostPort,
  type PhoneBrowserTakeoverTerminatedEvent,
  PhoneRemoteService,
  type PushStreamEnvelope,
  type TeamApiUpstream,
  type VoiceTranscriptionBackend,
} from "./index";

interface PairedPayload {
  readonly deviceId: string;
  readonly deviceToken: string;
  readonly hostId: string;
  readonly hostName: string;
  readonly remoteStatic: string;
  readonly relayUrl: string | null;
  readonly lanUrl: string | null;
  readonly serverId: string;
  readonly ownerAccountId: string;
}

interface ReceivedAgentMessage {
  readonly agentId: string;
  readonly text: string;
  readonly senderName: string | null;
}

interface NotifyTokenPayload {
  readonly notifyToken: string;
  readonly expiresAt: string;
}

function decodePairedPayload(value: unknown): PairedPayload {
  if (!isDynamicRecord(value)) {
    throw new Error("Expected object pair response");
  }
  const str = (key: string): string => {
    const val = value[key];
    if (typeof val !== "string") throw new Error(`Missing string field ${key}`);
    return val;
  };
  const nullableStr = (key: string): string | null => {
    const val = value[key];
    if (val === null || val === undefined) return null;
    if (typeof val !== "string") throw new Error(`Expected string or null field ${key}`);
    return val;
  };
  return {
    deviceId: str("deviceId"),
    deviceToken: str("deviceToken"),
    hostId: str("hostId"),
    hostName: str("hostName"),
    remoteStatic: str("remoteStatic"),
    relayUrl: nullableStr("relayUrl"),
    lanUrl: nullableStr("lanUrl"),
    serverId: str("serverId"),
    ownerAccountId: str("ownerAccountId"),
  };
}

function decodeNotifyTokenPayload(value: unknown): NotifyTokenPayload {
  if (!isDynamicRecord(value) || !isString(value.notifyToken) || !isString(value.expiresAt)) {
    throw new Error("Expected notifyToken payload");
  }
  return {
    notifyToken: value.notifyToken,
    expiresAt: value.expiresAt,
  };
}

function isPushEnvelope(value: unknown): value is PushStreamEnvelope {
  if (!isDynamicRecord(value)) return false;
  return (
    typeof value.seq === "number" &&
    isString(value.eventId) &&
    (value.kind === "approval" ||
      value.kind === "question" ||
      value.kind === "browser-takeover" ||
      value.kind === "turn-completed" ||
      value.kind === "turn-ended" ||
      value.kind === "progress" ||
      value.kind === "test") &&
    typeof value.ts === "number" &&
    isString(value.deviceId) &&
    isString(value.ciphertext)
  );
}

function unused(name: string): () => never {
  return () => {
    throw new Error(`${name} is not used in phone-remote E2E.`);
  };
}

interface RealTeamApiHarness {
  readonly server: TeamApiServer;
  readonly serverId: string;
  readonly ownerAccountId: string;
  readonly upstream: TeamApiUpstream;
  readonly receivedMessages: ReceivedAgentMessage[];
  emitAgentEvent(event: AgentEvent): void;
  close(): Promise<void>;
}

async function startRealTeamApiHarness(rootDir: string): Promise<RealTeamApiHarness> {
  const store = new TeamStore(join(rootDir, "team-store.json"));
  const sidebarLayout = new SidebarLayoutStore(join(rootDir, "sidebar-layout.json"));
  await runCauseEffect(store.initialize());
  await runCauseEffect(sidebarLayout.initialize());
  await runCauseEffect(store.configure("My Studio PC", "owner", "owner-e2e-password-123456"));

  const identity = store.getIdentity();
  const ownerMemberId = store.getOwnerMemberId();
  if (!identity || !ownerMemberId) {
    throw new Error("TeamStore did not initialize owner identity.");
  }

  const ownerSession = store.openRemoteSession({
    sessionId: "phone-remote-e2e-owner",
    membershipId: ownerMemberId,
    userId: ownerMemberId,
    role: "owner",
    expiresAt: Date.now() + 60 * 60 * 1_000,
  });

  const testAgent: AgentSummary = {
    id: "agent-1",
    name: "Researcher",
    title: "Research Lead",
    description: "Handles deep technical research.",
    notifications: true,
    provider: "claude",
    model: "claude-sonnet-4-5",
    reasoningEffort: "medium",
    threadId: "thread-1",
    workspacePath: join(rootDir, "workspaces", "agent-1"),
    preview: "Ready to help",
    updatedAt: "2026-12-05T10:00:00.000Z",
    avatarSeed: "agent-1",
    avatarHue: null,
    avatarUrl: null,
  };

  const eventListeners = new Set<(event: AgentEvent, memberId?: string) => void>();
  const receivedMessages: ReceivedAgentMessage[] = [];

  const agents: TeamApiAgents = {
    on: (_event, listener) => {
      eventListeners.add(listener);
    },
    off: (_event, listener) => {
      eventListeners.delete(listener);
    },
    preferredProvider: () => "claude",
    newAgentProvider: () => "claude",
    listAgents: () => [testAgent],
    sidebarChatIds: () => new Set([testAgent.id]),
    getRuntimeSnapshot: () => ({
      agents: [testAgent],
      activeTurns: [],
      work: [],
      latestMessages: [],
      attentionComplete: true,
      pendingPrompts: [],
      pendingApprovals: [],
      pendingBrowserTakeovers: [],
      failedTurns: [],
    }),
    sendMessage: (input, sender) =>
      Effect.sync((): QueuedMessageReceipt => {
        receivedMessages.push({
          agentId: input.agentId,
          text: input.text,
          senderName: sender?.name ?? null,
        });
        return {
          messageId: "msg-phone-1",
          deliveries: [
            {
              id: "delivery-1",
              recipientAgentId: input.agentId,
              status: "queued",
              position: 1,
            },
          ],
        };
      }),
    getStatus: unused("getStatus"),
    getUsage: unused("getUsage"),
    getAnalytics: unused("getAnalytics"),
    getHostAnalytics: unused("getHostAnalytics"),
    listModels: unused("listModels"),
    listConversationReads: unused("listConversationReads"),
    generateProfile: unused("generateProfile"),
    askSideQuestion: unused("askSideQuestion"),
    saveSkillSuggestion: unused("saveSkillSuggestion"),
    saveProfile: unused("saveProfile"),
    createAgent: unused("createAgent"),
    committedAgentDuplication: unused("committedAgentDuplication"),
    duplicateAgent: unused("duplicateAgent"),
    commitAgentDuplication: unused("commitAgentDuplication"),
    updateAgent: unused("updateAgent"),
    deleteAgent: unused("deleteAgent"),
    getMemorySelection: unused("getMemorySelection"),
    setMemoryInclusion: unused("setMemoryInclusion"),
    listMemories: unused("listMemories"),
    createMemory: unused("createMemory"),
    updateMemory: unused("updateMemory"),
    deleteMemory: unused("deleteMemory"),
    clearMemories: unused("clearMemories"),
    listRoutines: unused("listRoutines"),
    createRoutine: unused("createRoutine"),
    updateRoutine: unused("updateRoutine"),
    deleteRoutine: unused("deleteRoutine"),
    testRoutine: unused("testRoutine"),
    listRoutineRuns: unused("listRoutineRuns"),
    listChannelMemories: unused("listChannelMemories"),
    createChannelMemory: unused("createChannelMemory"),
    updateChannelMemory: unused("updateChannelMemory"),
    deleteChannelMemory: unused("deleteChannelMemory"),
    clearChannelMemories: unused("clearChannelMemories"),
    listChannelRoutines: unused("listChannelRoutines"),
    createChannelRoutine: unused("createChannelRoutine"),
    updateChannelRoutine: unused("updateChannelRoutine"),
    deleteChannelRoutine: unused("deleteChannelRoutine"),
    testChannelRoutine: unused("testChannelRoutine"),
    listChannelRoutineRuns: unused("listChannelRoutineRuns"),
    setAvatar: unused("setAvatar"),
    resolveAvatar: unused("resolveAvatar"),
    readConversation: unused("readConversation"),
    readConversationFor: unused("readConversationFor"),
    readConversationPageFor: unused("readConversationPageFor"),
    searchConversationMessages: unused("searchConversationMessages"),
    searchConversationFiles: unused("searchConversationFiles"),
    markConversationRead: unused("markConversationRead"),
    markConversationUnread: unused("markConversationUnread"),
    prepareImportedAttachments: unused("prepareImportedAttachments"),
    discardDraftAttachment: unused("discardDraftAttachment"),
    resolveSharedFile: unused("resolveSharedFile"),
    resolveWorkspaceFile: unused("resolveWorkspaceFile"),
    resolveLocalWorkspaceFile: unused("resolveLocalWorkspaceFile"),
    listWorkspaceDirectory: unused("listWorkspaceDirectory"),
    listQueue: unused("listQueue"),
    acknowledgeFailedTurn: unused("acknowledgeFailedTurn"),
    setMessageReaction: unused("setMessageReaction"),
    deleteConversationMessage: unused("deleteConversationMessage"),
    listPinnedMessages: unused("listPinnedMessages"),
    setMessagePinned: unused("setMessagePinned"),
    cancelQueuedMessage: unused("cancelQueuedMessage"),
    listWaits: unused("listWaits"),
    cancelWait: unused("cancelWait"),
    steerQueuedMessage: unused("steerQueuedMessage"),
    updateQueuedMessage: unused("updateQueuedMessage"),
    editQueuedMessage: unused("editQueuedMessage"),
    reorderQueue: unused("reorderQueue"),
    interrupt: unused("interrupt"),
    clearAgentContext: unused("clearAgentContext"),
    deleteAgentHistory: unused("deleteAgentHistory"),
    clearChannelContext: unused("clearChannelContext"),
    compactChannelContext: unused("compactChannelContext"),
    deleteChannelHistory: unused("deleteChannelHistory"),
    compactAgentContext: unused("compactAgentContext"),
    agentIdForRequest: () => undefined,
    respondToPrompt: unused("respondToPrompt"),
    respondToApproval: unused("respondToApproval"),
    respondToBrowserSecret: unused("respondToBrowserSecret"),
    respondToBrowserTakeover: unused("respondToBrowserTakeover"),
  };

  const mailbox: TeamApiMailbox = {
    resolveAttachment: () => Effect.succeed(null),
  };

  const browser: TeamApiBrowser = {
    listTabs: () => [],
    getControlState: () => ({ sessions: [] }),
    open: unused("browser.open"),
    activate: unused("browser.activate"),
    navigate: unused("browser.navigate"),
    reload: unused("browser.reload"),
    stop: unused("browser.stop"),
    takeUserControl: unused("browser.takeUserControl"),
    startTeach: unused("browser.startTeach"),
    stopTeach: () => [],
    releaseUserControl: () => {},
    releaseUserControlHeldBy: () => {},
    close: unused("browser.close"),
    capturePreview: unused("browser.capturePreview"),
    setVisible: unused("browser.setVisible"),
    getDisplayState: () => ({ tabs: [], activeTabId: null }),
    loadUrl: unused("browser.loadUrl"),
    isPrivate: () => false,
    startView: unused("browser.startView"),
    dispatchViewInput: unused("browser.dispatchViewInput"),
    copyViewSelection: unused("browser.copyViewSelection"),
    importSignIn: unused("browser.importSignIn"),
  };

  const server = new TeamApiServer({
    appVersion: "1.0.0-e2e",
    store,
    agents,
    mailbox,
    browser,
    sidebarLayout,
  });

  const port = await runCauseEffect(server.start());

  return {
    server,
    serverId: identity.serverId,
    ownerAccountId: ownerMemberId,
    receivedMessages,
    upstream: {
      resolve: async () => ({
        baseUrl: `http://127.0.0.1:${port}`,
        wsBaseUrl: `ws://127.0.0.1:${port}`,
        ownerToken: ownerSession.sessionToken,
        serverId: identity.serverId,
        ownerAccountId: ownerMemberId,
        appVersion: "1.0.0-e2e",
      }),
    },
    emitAgentEvent(event) {
      for (const listener of eventListeners) {
        listener(event);
      }
    },
    async close() {
      await runCauseEffect(server.stop());
    },
  };
}

function createSsePushEnvelopeReader(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): () => Promise<PushStreamEnvelope> {
  const decoder = new TextDecoder();
  let buffer = "";
  return async () => {
    for (;;) {
      const match = /event:\s*push\r?\ndata:\s*(\{[^\r\n]+\})\r?\n\r?\n/u.exec(buffer);
      if (match?.[1]) {
        buffer = buffer.slice(match.index + match[0].length);
        const parsed = JSON.parse(match[1]);
        if (!isPushEnvelope(parsed)) {
          throw new Error("Invalid push-stream envelope");
        }
        return parsed;
      }
      const chunk = await reader.read();
      if (chunk.done) {
        throw new Error("SSE push-stream ended before delivering push event");
      }
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  };
}

async function readNextSsePushEnvelope(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<PushStreamEnvelope> {
  return createSsePushEnvelopeReader(reader)();
}

describe("PhoneRemoteService Wave 1 real end-to-end stack", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("validates Relay E2EE pairing, LAN 403 plaintext hardening, Node WS /v1/e2e direct Noise+Yamux, notifyToken + relay restart re-registration + zero-knowledge push-stream, live browser & 16kHz voice duplex bridges, and atomic revocation", async () => {
    const relaySecret = "e2e-relay-secret-zzyxiangnian";
    const dataDir = await mkdtemp(join(tmpdir(), "crewbot-phone-remote-data-"));
    const pwaDir = await mkdtemp(join(tmpdir(), "crewbot-phone-remote-pwa-"));
    const teamDir = await mkdtemp(join(tmpdir(), "crewbot-phone-remote-team-"));
    cleanups.push(() => rm(dataDir, { recursive: true, force: true }));
    cleanups.push(() => rm(pwaDir, { recursive: true, force: true }));
    cleanups.push(() => rm(teamDir, { recursive: true, force: true }));

    await writeFile(join(pwaDir, "index.html"), "<!doctype html><html><body>crew bot mobile pwa</body></html>", "utf8");

    let relay: PhoneRelayServer | null = await createPhoneRelayServer({
      host: "127.0.0.1",
      port: 0,
      authSecret: relaySecret,
      nodeName: "relay.zzyxiangnian.xyz",
      pingIntervalMs: 0,
      pushHeartbeatMs: 0,
    });
    const relayPort = relay.port;
    cleanups.push(async () => {
      await relay?.close();
    });

    const teamBackend = await startRealTeamApiHarness(teamDir);
    cleanups.push(() => teamBackend.close());

    const dispatchedBrowserInputs: Array<{ tabId: string; input: BrowserViewportInput }> = [];
    const releasedTabs: string[] = [];
    const takeoverTerminatedEvents: PhoneBrowserTakeoverTerminatedEvent[] = [];
    const browserHolder: { emit: ((frame: BrowserScreencastFrame) => void) | null } = { emit: null };

    const browserPort: PhoneBrowserHostPort = {
      startView: (_tabId, onFrame) =>
        Effect.sync(() => {
          browserHolder.emit = onFrame;
          return () =>
            Effect.sync(() => {
              browserHolder.emit = null;
            });
        }),
      dispatchViewInput: (tabId, input) =>
        Effect.sync(() => {
          dispatchedBrowserInputs.push({ tabId, input });
        }),
      copyViewSelection: () => Effect.succeed(""),
      takeUserControl: () => Effect.void,
      releaseUserControl: (tabId) => {
        releasedTabs.push(tabId);
      },
      reencodeFrameJpeg: (frame) => frame.image,
    };

    const recordedWavs: Uint8Array[] = [];
    const voiceBackend: VoiceTranscriptionBackend = {
      getSettings: () => ({ modelId: "parakeet-tdt-0.6b-v3", language: "en" }),
      getModelStatus: () => ({ modelId: "parakeet-tdt-0.6b-v3", phase: "ready", progress: 1, message: null }),
      transcribe: (wavBytes) => {
        recordedWavs.push(wavBytes);
        return { text: "ship phone remote wave one" };
      },
    };

    const hostService = new PhoneRemoteService({
      dataDir,
      mobilePwaDir: pwaDir,
      upstream: teamBackend.upstream,
      lanListenHost: "127.0.0.1",
      lanDisplayHost: "127.0.0.1",
      browser: browserPort,
      onTakeoverTerminated: (event) => {
        takeoverTerminatedEvents.push(event);
      },
      voiceBackend,
      getSystemIdleSeconds: () => 120,
      isDesktopWindowFocused: () => false,
      resolveAgentName: (agentId) => (agentId === "agent-1" ? "Researcher" : null),
      pushHeartbeatMs: 0,
    });
    cleanups.push(() => hostService.stop());

    await hostService.start();
    await hostService.saveConfig({
      relayUrl: relay.wsUrl,
      relaySecret,
      lanEnabled: true,
      lanPort: 0,
      hostName: "My Studio PC",
    });

    const probeResult = await hostService.testRelay({ relayUrl: relay.wsUrl });
    expect(probeResult.ok).toBe(true);
    expect(probeResult.node).toBe("relay.zzyxiangnian.xyz");

    const enabledStatus = await hostService.setEnabled({ enabled: true });
    expect(enabledStatus.config.enabled).toBe(true);
    expect(enabledStatus.lanUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const lanBaseUrl = enabledStatus.lanUrl ?? "";

    await vi.waitFor(async () => {
      const current = await hostService.getStatus();
      expect(current.relayState).toBe("connected");
    });

    // 1. LAN Plaintext HTTP surface hardening & Origin defense
    const lanHealthRes = await fetch(`${lanBaseUrl}/healthz`);
    expect(lanHealthRes.status).toBe(200);
    expect(await lanHealthRes.json()).toEqual({ ok: true, mode: "e2e-only", wsPath: "/v1/e2e" });

    const pwaHtmlRes = await fetch(`${lanBaseUrl}/`);
    expect(pwaHtmlRes.status).toBe(200);
    expect(await pwaHtmlRes.text()).toContain("crew bot mobile pwa");

    const evilOriginRes = await fetch(`${lanBaseUrl}/healthz`, {
      headers: { origin: "https://evil.attacker.example" },
    });
    expect(evilOriginRes.status).toBe(403);
    expect(await evilOriginRes.json()).toEqual({ error: "forbidden_origin" });

    for (const blockedRoute of [
      { method: "GET", path: "/api/phone-remote/info" },
      { method: "POST", path: "/api/phone-remote/pair" },
      { method: "GET", path: "/api/phone-remote/ping" },
      { method: "GET", path: "/v1/agents" },
    ]) {
      const res = await fetch(`${lanBaseUrl}${blockedRoute.path}`, { method: blockedRoute.method });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "plaintext_lan_disabled" });
    }

    // 2. Relay E2EE pairing: qrBase defaults to relay HTTP(S) origin when pwaBaseUrl is unset
    const pairing = await hostService.startPairing();
    expect(pairing.qrUrl.startsWith(`${relay.url}/#pair=`)).toBe(true);

    const payload = parsePairingFragment(pairing.qrUrl);
    expect(payload).not.toBeNull();
    if (!payload) return;

    const pairLink = new RelayLink({
      relayUrl: payload.relayUrl,
      hostId: payload.hostId,
      remoteStatic: payload.remoteStatic,
      token: payload.credential,
      autoReconnect: false,
    });
    cleanups.push(async () => pairLink.close());

    const pairResponse = await pairLink.fetch("/api/phone-remote/pair", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ credential: payload.credential, deviceName: "iPhone 16 Pro" }),
    });
    expect(pairResponse.status).toBe(200);
    const paired = decodePairedPayload(await pairResponse.json());
    expect(paired.deviceToken).toMatch(/^crewbot_dev_/);
    expect(paired.relayUrl).not.toBeNull();
    if (!paired.relayUrl) return;
    pairLink.close();

    const devicesDiskRaw = await readFile(join(dataDir, "devices.json"), "utf8");
    expect(devicesDiskRaw).not.toContain(paired.deviceToken);
    expect(devicesDiskRaw).toContain("iPhone 16 Pro");

    // 3. Paired device over Relay E2EE: TeamApiServer HTTP + SSE + 16kHz PCM Voice Bridge + Live Browser Bridge
    const deviceLink = new RelayLink({
      relayUrl: paired.relayUrl,
      hostId: paired.hostId,
      remoteStatic: paired.remoteStatic,
      token: paired.deviceToken,
      autoReconnect: false,
    });
    cleanups.push(async () => deviceLink.close());
    await deviceLink.connect();

    const agentsRes = await deviceLink.fetch("/v1/agents");
    expect(agentsRes.status).toBe(200);
    expect(await agentsRes.json()).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "agent-1", name: "Researcher" })]),
    );

    const postMsgRes = await deviceLink.fetch("/v1/agents/agent-1/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hello from encrypted phone" }),
    });
    expect(postMsgRes.status).toBe(202);
    expect(teamBackend.receivedMessages).toEqual([
      { agentId: "agent-1", text: "hello from encrypted phone", senderName: "owner" },
    ]);

    // 16kHz PCM duplex voice transcription over RelayLink
    const voiceStream = await deviceLink.openDuplexStream("/api/phone-remote/voice/transcribe");
    await voiceStream.sendJson({ type: "start", sampleRate: 16_000, channels: 1 });
    const pcmSamples = new Uint8Array(6_400);
    pcmSamples[0] = 0x12;
    pcmSamples[1] = 0x34;
    await voiceStream.sendBinary(pcmSamples);
    await voiceStream.sendJson({ type: "end" });
    const voiceReply = await voiceStream.receive();
    expect(voiceReply?.type).toBe(DUPLEX_FRAME_TYPE.json);
    if (voiceReply?.type === DUPLEX_FRAME_TYPE.json) {
      expect(voiceReply.json).toEqual({ ok: true, text: "ship phone remote wave one" });
    }
    voiceStream.close();
    expect(recordedWavs).toHaveLength(1);
    expect(new TextDecoder().decode(recordedWavs[0]?.subarray(0, 4))).toBe("RIFF");
    expect(recordedWavs[0]?.byteLength).toBe(44 + 6_400);

    // Live browser single-Yamux-stream duplex bridge over RelayLink
    const browserStream = await deviceLink.openDuplexStream(
      "/api/phone-remote/browser-view/tab-live-1/stream?frameAck=1&takeover=1",
    );
    await vi.waitFor(() => expect(browserHolder.emit).not.toBeNull());
    browserHolder.emit?.({
      sequence: 1,
      width: 800,
      height: 600,
      image: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x2d, 0x01, 0xff, 0xd9]),
    });
    const browserFrame = await browserStream.receive();
    expect(browserFrame?.type).toBe(DUPLEX_FRAME_TYPE.binary);
    if (browserFrame?.type === DUPLEX_FRAME_TYPE.binary) {
      const decoded = decodeBrowserViewFrame(browserFrame.data);
      expect(decoded.width).toBe(800);
      expect(decoded.height).toBe(600);
      await browserStream.sendJson({ type: "ack", sequence: decoded.sequence });
    }
    await browserStream.sendJson({
      type: "key",
      action: "down",
      key: "Shift",
      code: "ShiftLeft",
      text: "",
      modifiers: 8,
    });
    await vi.waitFor(() =>
      expect(dispatchedBrowserInputs).toContainEqual({
        tabId: "tab-live-1",
        input: expect.objectContaining({ type: "key", action: "down", key: "Shift" }),
      }),
    );
    browserStream.close();
    await vi.waitFor(() => expect(releasedTabs).toContain("tab-live-1"));

    // 4. 30d read-only notifyToken mint, 403 readonly enforcement, rotation, zero-knowledge push-stream, and Relay Restart re-registration!
    const mintTokenRes = await deviceLink.fetch("/api/phone-remote/push/token", { method: "POST" });
    expect(mintTokenRes.status).toBe(200);
    const minted = decodeNotifyTokenPayload(await mintTokenRes.json());
    expect(minted.notifyToken.startsWith("cbnt_")).toBe(true);

    // Using notifyToken on regular business APIs returns 403 notify_token_readonly on BOTH E2EE Yamux AND LAN HTTP!
    const readonlyE2eRes = await deviceLink.fetch("/v1/agents", {
      headers: { authorization: `Bearer ${minted.notifyToken}` },
    });
    expect(readonlyE2eRes.status).toBe(403);
    expect(await readonlyE2eRes.json()).toEqual({ error: "notify_token_readonly" });

    const readonlyLanRes = await fetch(`${lanBaseUrl}/v1/agents`, {
      headers: { authorization: `Bearer ${minted.notifyToken}` },
    });
    expect(readonlyLanRes.status).toBe(403);
    expect(await readonlyLanRes.json()).toEqual({ error: "notify_token_readonly" });

    const queryTokenRes = await fetch(
      `${relay.url}/api/phone-remote/push-stream?token=${encodeURIComponent(minted.notifyToken)}`,
    );
    expect(queryTokenRes.status).toBe(401);

    // Rotate notifyToken on LAN HTTP -> old token immediately rejected with 401 on Relay & LAN
    const refreshRes = await fetch(`${lanBaseUrl}/api/phone-remote/push/token/refresh`, {
      method: "POST",
      headers: { authorization: `Bearer ${minted.notifyToken}` },
    });
    expect(refreshRes.status).toBe(200);
    const rotated = decodeNotifyTokenPayload(await refreshRes.json());
    expect(rotated.notifyToken).not.toBe(minted.notifyToken);

    await vi.waitFor(async () => {
      const oldRelaySse = await fetch(`${relay?.url}/api/phone-remote/push-stream`, {
        headers: { authorization: `Bearer ${minted.notifyToken}` },
      });
      expect(oldRelaySse.status).toBe(401);
    });

    // Restart Relay Server on the SAME port -> RelayHostClient reconnects and auto-re-registers rotated notifyToken!
    await relay.close();
    relay = null;
    relay = await createPhoneRelayServer({
      host: "127.0.0.1",
      port: relayPort,
      authSecret: relaySecret,
      nodeName: "relay-restarted.zzyxiangnian.xyz",
      pingIntervalMs: 0,
      pushHeartbeatMs: 0,
    });
    hostService.resume();

    await vi.waitFor(async () => {
      const current = await hostService.getStatus();
      expect(current.relayState).toBe("connected");
    });

    // Connect push-stream on the restarted relay using the pre-existing rotated notifyToken!
    const relayPushAbort = new AbortController();
    const sseHolder: { response: Response | null } = { response: null };
    await vi.waitFor(async () => {
      const candidate = await fetch(`${relay?.url}/api/phone-remote/push-stream`, {
        headers: { authorization: `Bearer ${rotated.notifyToken}` },
        signal: relayPushAbort.signal,
      });
      expect(candidate.status).toBe(200);
      sseHolder.response = candidate;
    });
    const pushReader = sseHolder.response?.body?.getReader();
    expect(pushReader).toBeDefined();
    if (!pushReader) return;

    await hostService.handleAgentEvent({
      type: "approval",
      approval: {
        requestId: "req-push-1",
        agentId: "agent-1",
        threadId: "thread-1",
        turnId: "turn-99",
        kind: "command",
        command: "rm -rf /tmp/secret",
        cwd: null,
        reason: null,
        grantRoot: null,
        permissions: null,
      },
    });

    const receivedEnvelope = await readNextSsePushEnvelope(pushReader);
    expect(receivedEnvelope.kind).toBe("approval");
    expect(receivedEnvelope.deviceId).toBe(paired.deviceId);
    expect(JSON.stringify(receivedEnvelope)).not.toContain("Researcher");
    expect(JSON.stringify(receivedEnvelope)).not.toContain("rm -rf");

    const phoneNotifyKey = await deriveNotifyKeyFromDeviceToken(paired.deviceToken, paired.hostId, paired.deviceId);
    const decryptedAlert = await openNotifyPayload(phoneNotifyKey, receivedEnvelope);
    expect(decryptedAlert).toEqual({
      agentId: "agent-1",
      agentName: "Researcher",
      title: "Approval requested",
      deepLink: "#/agent/agent-1",
    });

    // 5. Node Client Direct LAN WS /v1/e2e (Noise IKpsk2 TRANSPORT_DIRECT + Yamux HTTP & Duplex coexistence)
    const lanWsUrl = `${lanBaseUrl.replace(/^http:/u, "ws:")}/v1/e2e`;
    const remoteStaticBytes = fromB64u(paired.remoteStatic);
    expect(remoteStaticBytes).not.toBeNull();
    if (!remoteStaticBytes) return;
    const tid = await keyId(remoteStaticBytes);
    const devicePsk = await derivePsk(await credentialHash(paired.deviceToken), tid);

    const directSession = await dialPhoneSession({
      url: lanWsUrl,
      remoteStatic: remoteStaticBytes,
      psk: devicePsk,
      WebSocketImpl: createNodeWebSocketConstructor(),
    });
    cleanups.push(async () => directSession.shutdown());

    const [directAgentsRes, directVoice] = await Promise.all([
      streamFetch(() => directSession.open(), { method: "GET", path: "/v1/agents" }),
      openDuplexStream(() => directSession.open(), "/api/phone-remote/voice/transcribe"),
    ]);
    expect(directAgentsRes.status).toBe(200);
    await directVoice.sendJson({ type: "start", sampleRate: 16_000, channels: 1 });
    await directVoice.sendBinary(new Uint8Array(3_200));
    await directVoice.sendJson({ type: "end" });
    const directVoiceReply = await directVoice.receive();
    expect(directVoiceReply?.type).toBe(DUPLEX_FRAME_TYPE.json);
    directVoice.close();

    // Open live browser takeover stream on directSession and hold Shift down right before revocation!
    dispatchedBrowserInputs.length = 0;
    releasedTabs.length = 0;
    browserHolder.emit = null;
    const directBrowser = await openDuplexStream(
      () => directSession.open(),
      "/api/phone-remote/browser-view/tab-live-1/stream?frameAck=1&takeover=1",
    );
    await vi.waitFor(() => expect(browserHolder.emit).not.toBeNull());
    await directBrowser.sendJson({
      type: "key",
      action: "down",
      key: "Shift",
      code: "ShiftLeft",
      text: "",
      modifiers: 8,
    });
    await vi.waitFor(() =>
      expect(dispatchedBrowserInputs).toContainEqual({
        tabId: "tab-live-1",
        input: expect.objectContaining({ type: "key", action: "down", key: "Shift", code: "ShiftLeft" }),
      }),
    );

    const beforeRevokeStatus = await hostService.getStatus();
    expect(beforeRevokeStatus.devices.find((d) => d.id === paired.deviceId)?.connected).toBe(true);
    expect(beforeRevokeStatus.activeSessionCount).toBeGreaterThanOrEqual(1);

    // 6. Full Atomic Revocation Cascade (`revokeDevice`)
    const afterRevoke = await hostService.revokeDevice({ deviceId: paired.deviceId });
    expect(afterRevoke.devices).toHaveLength(0);

    // Synthesizes keyUp for held Shift key, releases browser user control, and emits localized takeover termination
    expect(dispatchedBrowserInputs).toContainEqual({
      tabId: "tab-live-1",
      input: expect.objectContaining({ type: "key", action: "up", key: "Shift", code: "ShiftLeft" }),
    });
    expect(releasedTabs).toContain("tab-live-1");
    expect(takeoverTerminatedEvents).toHaveLength(1);
    expect(takeoverTerminatedEvents[0]?.messageKey).toBe("phoneRemote.browserTakeoverRevoked");

    // Terminates LAN WS /v1/e2e session and Relay push-stream SSE + invalidates notifyToken immediately
    await vi.waitFor(() => expect(directSession.state).toBe("closed"));
    relayPushAbort.abort();
    const postRevokePushRes = await fetch(`${relay.url}/api/phone-remote/push-stream`, {
      headers: { authorization: `Bearer ${rotated.notifyToken}` },
    });
    expect(postRevokePushRes.status).toBe(401);
  });

  it("returns 410 pairing_expired over encrypted WS /v1/e2e when redeeming an expired pairing session", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "crewbot-phone-remote-ttl-"));
    cleanups.push(() => rm(dataDir, { recursive: true, force: true }));

    const service = new PhoneRemoteService({
      dataDir,
      pairingTtlMs: 40,
      lanListenHost: "127.0.0.1",
      lanDisplayHost: "127.0.0.1",
    });
    cleanups.push(() => service.stop());
    await service.start();
    await service.saveConfig({ lanEnabled: true, lanPort: 0 });
    const status = await service.setEnabled({ enabled: true });
    const lanWsUrl = `${(status.lanUrl ?? "").replace(/^http:/u, "ws:")}/v1/e2e`;

    // Pair one bootstrap device so we have an active E2EE channel after the second pairing expires
    const firstPairing = await service.startPairing();
    const firstPayload = parsePairingFragment(firstPairing.qrUrl);
    expect(firstPayload).not.toBeNull();
    if (!firstPayload) return;
    const remoteStaticBytes = fromB64u(firstPayload.remoteStatic);
    expect(remoteStaticBytes).not.toBeNull();
    if (!remoteStaticBytes) return;
    const tid = await keyId(remoteStaticBytes);
    const pairPsk = await derivePsk(await credentialHash(firstPayload.credential), tid);

    const pairSession = await dialPhoneSession({
      url: lanWsUrl,
      remoteStatic: remoteStaticBytes,
      psk: pairPsk,
      WebSocketImpl: createNodeWebSocketConstructor(),
    });
    cleanups.push(async () => pairSession.shutdown());

    const pairRes = await streamFetch(() => pairSession.open(), {
      method: "POST",
      path: "/api/phone-remote/pair",
      headers: { "content-type": "application/json" },
      body: new TextEncoder().encode(JSON.stringify({ credential: firstPayload.credential, deviceName: "Node Peer" })),
    });
    expect(pairRes.status).toBe(200);
    const nodeDevice = decodePairedPayload(await pairRes.json());
    pairSession.shutdown();

    // Start a second pairing session and let it expire
    const expiringPairing = await service.startPairing();
    await vi.waitFor(async () => {
      const current = await service.getStatus();
      expect(current.pairing).toBeNull();
    });

    const devPsk = await derivePsk(await credentialHash(nodeDevice.deviceToken), tid);
    const devSession = await dialPhoneSession({
      url: lanWsUrl,
      remoteStatic: remoteStaticBytes,
      psk: devPsk,
      WebSocketImpl: createNodeWebSocketConstructor(),
    });
    cleanups.push(async () => devSession.shutdown());

    const expiredRes = await streamFetch(() => devSession.open(), {
      method: "POST",
      path: "/api/phone-remote/pair",
      headers: { "content-type": "application/json" },
      body: new TextEncoder().encode(
        JSON.stringify({ shortCode: expiringPairing.pairingCode, deviceName: "Late Phone" }),
      ),
    });
    expect(expiredRes.status).toBe(410);
    expect(await expiredRes.json()).toEqual({ error: "pairing_expired" });
  });
});

describe("PhoneRemoteService Wave 2 real end-to-end stack", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("enforces strict CSP static hosting, 5/min IP pair-lookup rate limit, mandatory desktop approval with Noise SAS match, reject/approve gates, and high-entropy QR bypass", async () => {
    const relaySecret = "e2e-wave2-relay-secret";
    const dataDir = await mkdtemp(join(tmpdir(), "crewbot-wave2-data-"));
    const webDir = await mkdtemp(join(tmpdir(), "crewbot-wave2-web-"));
    cleanups.push(() => rm(dataDir, { recursive: true, force: true }));
    cleanups.push(() => rm(webDir, { recursive: true, force: true }));

    await mkdir(join(webDir, "assets"), { recursive: true });
    await writeFile(
      join(webDir, "index.html"),
      '<!doctype html><html><head><script src="/theme-init.js"></script></head><body>crew bot web client</body></html>',
      "utf8",
    );
    await writeFile(join(webDir, "theme-init.js"), "document.documentElement.dataset.theme='dark';", "utf8");
    await writeFile(join(webDir, "assets", "app.deadbeef.js"), "console.log('crewbot');", "utf8");

    const relay = await createPhoneRelayServer({
      host: "127.0.0.1",
      port: 0,
      authSecret: relaySecret,
      nodeName: "relay.zzyxiangnian.xyz",
      webClientDir: webDir,
      pingIntervalMs: 0,
      pushHeartbeatMs: 0,
    });
    cleanups.push(() => relay.close());

    // 1. Strict CSP & exact cache headers on relay-hosted web client
    const indexRes = await fetch(`${relay.url}/`);
    expect(indexRes.status).toBe(200);
    const csp = indexRes.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(csp).not.toMatch(/script-src[^;]*unsafe-eval/);
    expect(indexRes.headers.get("referrer-policy")).toBe("no-referrer");
    expect(indexRes.headers.get("x-frame-options")).toBe("DENY");
    expect(indexRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(indexRes.headers.get("cache-control")).toBe("no-cache");

    const themeScriptRes = await fetch(`${relay.url}/theme-init.js`);
    expect(themeScriptRes.status).toBe(200);
    expect(themeScriptRes.headers.get("cache-control")).toBe("no-cache");

    const assetRes = await fetch(`${relay.url}/assets/app.deadbeef.js`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

    const hostService = new PhoneRemoteService({
      dataDir,
      lanListenHost: "127.0.0.1",
      lanDisplayHost: "127.0.0.1",
      pairingApprovalTimeoutMs: 5_000,
      deviceSweepIntervalMs: 0,
      pushHeartbeatMs: 0,
    });
    cleanups.push(() => hostService.stop());

    await hostService.start();
    await hostService.saveConfig({
      relayUrl: relay.wsUrl,
      relaySecret,
      lanEnabled: false,
      hostName: "Studio Desktop",
    });
    await hostService.setEnabled({ enabled: true });

    await vi.waitFor(async () => {
      const current = await hostService.getStatus();
      expect(current.relayState).toBe("connected");
    });

    // 2. Start pairing -> relay pair-lookup returns public metadata only (zero secrets), 404 on miss, 429 on 6th/min/IP
    const pairing = await hostService.startPairing();
    const codeHash = await shortCodeLookupHash(pairing.pairingCode);

    let lookupHostId = "";
    let lookupHostName = "";
    let lookupRemoteStatic = "";
    let lookupExpiresAt = 0;
    let lookupRaw: unknown = null;
    await vi.waitFor(async () => {
      const res = await fetch(`${relay.url}/api/phone-remote/pair-lookup`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.10" },
        body: JSON.stringify({ codeHash }),
      });
      expect(res.status).toBe(200);
      lookupRaw = await res.json();
    });
    expect(isDynamicRecord(lookupRaw)).toBe(true);
    if (isDynamicRecord(lookupRaw)) {
      expect(isString(lookupRaw.hostId)).toBe(true);
      expect(lookupRaw.hostName).toBe("Studio Desktop");
      expect(isString(lookupRaw.remoteStatic)).toBe(true);
      expect(typeof lookupRaw.expiresAt).toBe("number");
      expect("credential" in lookupRaw).toBe(false);
      expect("deviceToken" in lookupRaw).toBe(false);
      expect("shortCode" in lookupRaw).toBe(false);
      lookupHostId = isString(lookupRaw.hostId) ? lookupRaw.hostId : "";
      lookupHostName = isString(lookupRaw.hostName) ? lookupRaw.hostName : "";
      lookupRemoteStatic = isString(lookupRaw.remoteStatic) ? lookupRaw.remoteStatic : "";
      lookupExpiresAt = typeof lookupRaw.expiresAt === "number" ? lookupRaw.expiresAt : 0;
    }
    expect(lookupHostName).toBe("Studio Desktop");
    expect(lookupExpiresAt).toBeGreaterThan(Date.now());

    // 5 misses/hits from a dedicated client IP succeed/404, 6th returns 429
    for (let i = 0; i < 5; i += 1) {
      const miss = await fetch(`${relay.url}/api/phone-remote/pair-lookup`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.77" },
        body: JSON.stringify({ codeHash: "0".repeat(64) }),
      });
      expect(miss.status).toBe(404);
    }
    const rateLimited = await fetch(`${relay.url}/api/phone-remote/pair-lookup`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.77" },
      body: JSON.stringify({ codeHash }),
    });
    expect(rateLimited.status).toBe(429);

    // 3. 6-digit short-code Noise IKpsk2 dial -> mandatory desktop approval with matching SAS fingerprint; REJECT path writes 0 devices
    const rejectLink = new RelayLink({
      relayUrl: relay.wsUrl,
      hostId: lookupHostId,
      remoteStatic: lookupRemoteStatic,
      token: shortCodePairingToken(pairing.pairingCode),
      autoReconnect: false,
    });
    cleanups.push(async () => rejectLink.close());
    await rejectLink.connect();
    expect(rejectLink.handshakeHash).not.toBeNull();
    const rejectClientSas = formatSasFingerprint(rejectLink.handshakeHash ?? new Uint8Array(4));

    const rejectReqPromise = rejectLink.fetch("/api/phone-remote/pair", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        shortCode: pairing.pairingCode,
        deviceName: "Office Chrome",
        deviceType: "browser",
        persistence: "temporary",
        clientOs: "Windows",
      }),
    });

    let pendingRequestId = "";
    await vi.waitFor(async () => {
      const status = await hostService.getStatus();
      expect(status.pendingPairingApproval).not.toBeNull();
      expect(status.pendingPairingApproval?.fingerprint).toBe(rejectClientSas);
      expect(status.pendingPairingApproval?.deviceName).toBe("Office Chrome");
      expect(status.pendingPairingApproval?.deviceType).toBe("browser");
      expect(status.pendingPairingApproval?.clientOs).toBe("Windows");
      pendingRequestId = status.pendingPairingApproval?.requestId ?? "";
    });

    // Hard gate: zero devices persisted before desktop user clicks Allow!
    expect((await hostService.listDevices()).length).toBe(0);

    await hostService.rejectPairingRequest({ requestId: pendingRequestId });
    const rejectedRes = await rejectReqPromise;
    expect(rejectedRes.status).toBe(403);
    expect(await rejectedRes.json()).toEqual({ error: "pairing_rejected" });
    expect((await hostService.listDevices()).length).toBe(0);
    rejectLink.close();

    // 4. Retry short-code pairing -> desktop clicks ALLOW -> writes deviceType/persistence & clears pair-lookup
    const approveLink = new RelayLink({
      relayUrl: relay.wsUrl,
      hostId: lookupHostId,
      remoteStatic: lookupRemoteStatic,
      token: shortCodePairingToken(pairing.pairingCode),
      autoReconnect: false,
    });
    cleanups.push(async () => approveLink.close());
    await approveLink.connect();
    const approveClientSas = formatSasFingerprint(approveLink.handshakeHash ?? new Uint8Array(4));

    const approveReqPromise = approveLink.fetch("/api/phone-remote/pair", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        shortCode: pairing.pairingCode,
        deviceName: "Office Chrome",
        deviceType: "browser",
        persistence: "temporary",
        clientOs: "Windows",
      }),
    });

    let approveRequestId = "";
    await vi.waitFor(async () => {
      const status = await hostService.getStatus();
      expect(status.pendingPairingApproval).not.toBeNull();
      expect(status.pendingPairingApproval?.fingerprint).toBe(approveClientSas);
      approveRequestId = status.pendingPairingApproval?.requestId ?? "";
    });

    await hostService.approvePairingRequest({ requestId: approveRequestId });
    const approvedRes = await approveReqPromise;
    expect(approvedRes.status).toBe(200);
    const approvedPayload = decodePairedPayload(await approvedRes.json());
    expect(approvedPayload.deviceToken).toMatch(/^crewbot_dev_/);
    approveLink.close();

    const pairedDevices = await hostService.listDevices();
    expect(pairedDevices).toHaveLength(1);
    expect(pairedDevices[0]).toEqual(
      expect.objectContaining({
        id: approvedPayload.deviceId,
        name: "Office Chrome",
        deviceType: "browser",
        persistence: "temporary",
      }),
    );

    const postConsumeLookup = await fetch(`${relay.url}/api/phone-remote/pair-lookup`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.88" },
      body: JSON.stringify({ codeHash }),
    });
    expect(postConsumeLookup.status).toBe(404);

    // 5. High-entropy `#pair=` credential bypasses desktop approval modal immediately
    const qrPairing = await hostService.startPairing();
    const qrPayload = parsePairingFragment(qrPairing.qrUrl);
    expect(qrPayload).not.toBeNull();
    if (!qrPayload) return;

    const qrLink = new RelayLink({
      relayUrl: qrPayload.relayUrl,
      hostId: qrPayload.hostId,
      remoteStatic: qrPayload.remoteStatic,
      token: qrPayload.credential,
      autoReconnect: false,
    });
    cleanups.push(async () => qrLink.close());
    const qrRes = await qrLink.fetch("/api/phone-remote/pair", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        credential: qrPayload.credential,
        deviceName: "Personal iPhone",
        deviceType: "mobile",
        persistence: "personal",
      }),
    });
    expect(qrRes.status).toBe(200);
    expect((await hostService.getStatus()).pendingPairingApproval).toBeNull();
    qrLink.close();
  });

  it("returns 408 pairing_approval_timeout when unanswered and auto-invalidates pairing window after 5 wrong short codes", async () => {
    const relaySecret = "e2e-wave2-bruteforce-secret";
    const dataDir = await mkdtemp(join(tmpdir(), "crewbot-wave2-bf-"));
    cleanups.push(() => rm(dataDir, { recursive: true, force: true }));

    const relay = await createPhoneRelayServer({
      host: "127.0.0.1",
      port: 0,
      authSecret: relaySecret,
      nodeName: "relay.zzyxiangnian.xyz",
      pingIntervalMs: 0,
      pushHeartbeatMs: 0,
    });
    cleanups.push(() => relay.close());

    const hostService = new PhoneRemoteService({
      dataDir,
      lanListenHost: "127.0.0.1",
      lanDisplayHost: "127.0.0.1",
      pairingApprovalTimeoutMs: 120,
      deviceSweepIntervalMs: 0,
      pushHeartbeatMs: 0,
    });
    cleanups.push(() => hostService.stop());

    await hostService.start();
    await hostService.saveConfig({
      relayUrl: relay.wsUrl,
      relaySecret,
      lanEnabled: false,
      hostName: "Studio Desktop",
    });
    await hostService.setEnabled({ enabled: true });
    await vi.waitFor(async () => {
      expect((await hostService.getStatus()).relayState).toBe("connected");
    });

    // 1. Desktop approval timeout -> 408 pairing_approval_timeout
    const timeoutPairing = await hostService.startPairing();
    const timeoutPayload = parsePairingFragment(timeoutPairing.qrUrl);
    expect(timeoutPayload).not.toBeNull();
    if (!timeoutPayload) return;

    const timeoutLink = new RelayLink({
      relayUrl: timeoutPayload.relayUrl,
      hostId: timeoutPayload.hostId,
      remoteStatic: timeoutPayload.remoteStatic,
      token: shortCodePairingToken(timeoutPairing.pairingCode),
      autoReconnect: false,
    });
    cleanups.push(async () => timeoutLink.close());

    const timeoutRes = await timeoutLink.fetch("/api/phone-remote/pair", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ shortCode: timeoutPairing.pairingCode, deviceName: "Timeout Browser" }),
    });
    expect(timeoutRes.status).toBe(408);
    expect(await timeoutRes.json()).toEqual({ error: "pairing_approval_timeout" });
    expect((await hostService.listDevices()).length).toBe(0);
    timeoutLink.close();

    // 2. 5 wrong short codes immediately invalidate the active pairing window
    const bfPairing = await hostService.startPairing();
    const bfPayload = parsePairingFragment(bfPairing.qrUrl);
    expect(bfPayload).not.toBeNull();
    if (!bfPayload) return;

    const bfLink = new RelayLink({
      relayUrl: bfPayload.relayUrl,
      hostId: bfPayload.hostId,
      remoteStatic: bfPayload.remoteStatic,
      token: bfPayload.credential,
      autoReconnect: false,
    });
    cleanups.push(async () => bfLink.close());
    await bfLink.connect();

    const wrongCode = bfPairing.pairingCode === "222222" ? "333333" : "222222";
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await bfLink.fetch("/api/phone-remote/pair", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shortCode: wrongCode, deviceName: "Guesser" }),
      });
      expect(res.status).toBe(401);
      const status = await hostService.getStatus();
      if (attempt < 5) {
        expect(status.pairing).not.toBeNull();
      } else {
        expect(status.pairing).toBeNull();
      }
    }
    bfLink.close();
  });

  it("supports self-revoke, 15m temporary & 7d browser auto-revocation, and zero-knowledge progress + turn-ended push-stream", async () => {
    const relaySecret = "e2e-wave2-lifecycle-secret";
    const dataDir = await mkdtemp(join(tmpdir(), "crewbot-wave2-life-"));
    cleanups.push(() => rm(dataDir, { recursive: true, force: true }));

    let nowMs = Date.parse("2026-12-07T00:00:00.000Z");

    const relay = await createPhoneRelayServer({
      host: "127.0.0.1",
      port: 0,
      authSecret: relaySecret,
      nodeName: "relay.zzyxiangnian.xyz",
      pingIntervalMs: 0,
      pushHeartbeatMs: 0,
    });
    cleanups.push(() => relay.close());

    const hostService = new PhoneRemoteService({
      dataDir,
      lanListenHost: "127.0.0.1",
      lanDisplayHost: "127.0.0.1",
      deviceSweepIntervalMs: 0,
      now: () => nowMs,
      getSystemIdleSeconds: () => 120,
      isDesktopWindowFocused: () => false,
      resolveAgentName: (agentId) => (agentId === "agent-1" ? "Researcher" : null),
      pushHeartbeatMs: 0,
    });
    cleanups.push(() => hostService.stop());

    await hostService.start();
    await hostService.saveConfig({
      relayUrl: relay.wsUrl,
      relaySecret,
      lanEnabled: false,
      hostName: "Studio Desktop",
    });
    await hostService.setEnabled({ enabled: true });
    await vi.waitFor(async () => {
      expect((await hostService.getStatus()).relayState).toBe("connected");
    });

    const pairViaQr = async (input: {
      deviceName: string;
      deviceType: "browser" | "mobile";
      persistence: "temporary" | "personal";
    }): Promise<PairedPayload> => {
      const pairing = await hostService.startPairing();
      const payload = parsePairingFragment(pairing.qrUrl);
      if (!payload) throw new Error("Missing pairing fragment");
      const link = new RelayLink({
        relayUrl: payload.relayUrl,
        hostId: payload.hostId,
        remoteStatic: payload.remoteStatic,
        token: payload.credential,
        autoReconnect: false,
      });
      try {
        const res = await link.fetch("/api/phone-remote/pair", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            credential: payload.credential,
            deviceName: input.deviceName,
            deviceType: input.deviceType,
            persistence: input.persistence,
          }),
        });
        expect(res.status).toBe(200);
        return decodePairedPayload(await res.json());
      } finally {
        link.close();
      }
    };

    // 1. Authenticated self-revoke for temporary browser tab sign-out
    const selfRevokeDev = await pairViaQr({
      deviceName: "Work Temp Tab",
      deviceType: "browser",
      persistence: "temporary",
    });
    const selfLink = new RelayLink({
      relayUrl: selfRevokeDev.relayUrl ?? relay.wsUrl,
      hostId: selfRevokeDev.hostId,
      remoteStatic: selfRevokeDev.remoteStatic,
      token: selfRevokeDev.deviceToken,
      autoReconnect: false,
    });
    cleanups.push(async () => selfLink.close());
    const selfRes = await selfLink.fetch("/api/phone-remote/devices/self-revoke", { method: "POST" });
    expect(selfRes.status).toBe(200);
    expect(await selfRes.json()).toEqual({ ok: true, revoked: true, deviceId: selfRevokeDev.deviceId });
    expect((await hostService.listDevices()).some((d) => d.id === selfRevokeDev.deviceId)).toBe(false);
    selfLink.close();

    // 2. Temporary idle >= 15 min auto-revoke + browser inactive >= 7 days auto-revoke (mobile preserved)
    const idleTemp = await pairViaQr({
      deviceName: "Crashed Temp Browser",
      deviceType: "browser",
      persistence: "temporary",
    });
    const personalBrowser = await pairViaQr({
      deviceName: "Home Laptop Browser",
      deviceType: "browser",
      persistence: "personal",
    });
    const personalMobile = await pairViaQr({
      deviceName: "Personal Phone",
      deviceType: "mobile",
      persistence: "personal",
    });

    nowMs += 16 * 60_000;
    const sweptAfter16m = await hostService.sweepExpiredDevices();
    expect(sweptAfter16m).toEqual([idleTemp.deviceId]);
    expect((await hostService.listDevices()).map((d) => d.id)).toEqual(
      expect.arrayContaining([personalBrowser.deviceId, personalMobile.deviceId]),
    );

    nowMs += 8 * 24 * 60 * 60 * 1_000;
    const sweptAfter8d = await hostService.sweepExpiredDevices();
    expect(sweptAfter8d).toEqual([personalBrowser.deviceId]);
    expect((await hostService.listDevices()).map((d) => d.id)).toEqual([personalMobile.deviceId]);

    // 3. Zero-knowledge `progress` (5s throttled) + `turn-ended` (`failed`) delivered over relay push-stream
    const mobileLink = new RelayLink({
      relayUrl: personalMobile.relayUrl ?? relay.wsUrl,
      hostId: personalMobile.hostId,
      remoteStatic: personalMobile.remoteStatic,
      token: personalMobile.deviceToken,
      autoReconnect: false,
    });
    cleanups.push(async () => mobileLink.close());

    const tokenRes = await mobileLink.fetch("/api/phone-remote/push/token", { method: "POST" });
    expect(tokenRes.status).toBe(200);
    const minted = decodeNotifyTokenPayload(await tokenRes.json());

    const pushAbort = new AbortController();
    cleanups.push(async () => pushAbort.abort());
    const sseHolder: { response: Response | null } = { response: null };
    await vi.waitFor(async () => {
      const candidate = await fetch(`${relay.url}/api/phone-remote/push-stream`, {
        headers: { authorization: `Bearer ${minted.notifyToken}` },
        signal: pushAbort.signal,
      });
      expect(candidate.status).toBe(200);
      sseHolder.response = candidate;
    });
    const reader = sseHolder.response?.body?.getReader();
    expect(reader).toBeDefined();
    if (!reader) return;
    const nextEnvelope = createSsePushEnvelopeReader(reader);

    await hostService.handleAgentEvent({
      type: "turn-progress",
      agentId: "agent-1",
      threadId: "thread-1",
      turnId: "turn-w2",
      activity: "running",
      detail: "vitest secret-detail",
    });
    // Immediate second progress within 5s window is throttled
    await hostService.handleAgentEvent({
      type: "turn-progress",
      agentId: "agent-1",
      threadId: "thread-1",
      turnId: "turn-w2",
      activity: "thinking",
      detail: "thinking secret-detail",
    });
    await hostService.handleAgentEvent({
      type: "turn-completed",
      agentId: "agent-1",
      threadId: "thread-1",
      turnId: "turn-w2",
      status: "failed",
    });

    const notifyKey = await deriveNotifyKeyFromDeviceToken(
      personalMobile.deviceToken,
      personalMobile.hostId,
      personalMobile.deviceId,
    );

    const progressEnv = await nextEnvelope();
    expect(progressEnv.kind).toBe("progress");
    expect(JSON.stringify(progressEnv)).not.toContain("Researcher");
    expect(JSON.stringify(progressEnv)).not.toContain("vitest");
    const decryptedProgress = await openNotifyPayload(notifyKey, progressEnv);
    expect(decryptedProgress).toEqual(
      expect.objectContaining({
        agentId: "agent-1",
        agentName: "Researcher",
        stepSummary: "running",
        deepLink: "#/agent/agent-1",
      }),
    );
    expect(JSON.stringify(decryptedProgress)).not.toContain("secret-detail");

    const endedEnv = await nextEnvelope();
    expect(endedEnv.kind).toBe("turn-ended");
    expect(JSON.stringify(endedEnv)).not.toContain("Researcher");
    const decryptedEnded = await openNotifyPayload(notifyKey, endedEnv);
    expect(decryptedEnded).toEqual(
      expect.objectContaining({
        agentId: "agent-1",
        agentName: "Researcher",
        outcome: "failed",
        deepLink: "#/agent/agent-1",
      }),
    );
  });
});
