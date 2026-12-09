import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "@crewbot/contracts/ipc";
import { generateDeviceToken } from "@crewbot/phone-e2e";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveNotifyKeyFromDeviceToken, openNotifyPayload } from "./notify-crypto";
import type { PushStreamEnvelope } from "./phone-remote-service";
import { PushStreamManager } from "./push-stream-manager";
import {
  type ImFallbackAlertPayload,
  SmartPushService,
  type WebhookFetchPort,
  type WebPushTransportPort,
} from "./smart-push-service";
import { PhoneRemoteStore, type StoredPhoneRemoteDevice, sha256HexSync } from "./store";

function makeApprovalEvent(agentId: string, requestId = "req-1", secretCommand = "rm -rf /secret/path"): AgentEvent {
  return {
    type: "approval",
    approval: {
      requestId,
      agentId,
      threadId: "thread-1",
      turnId: "turn-1",
      kind: "command",
      command: secretCommand,
      cwd: "/Users/secret/workspace",
      reason: "Sensitive reason",
      grantRoot: null,
      permissions: null,
    },
  };
}

function makeTurnCompletedEvent(agentId: string, turnId = "turn-1", status = "completed"): AgentEvent {
  return {
    type: "turn-completed",
    agentId,
    threadId: "thread-1",
    turnId,
    status,
  };
}

function makeTurnProgressEvent(
  agentId: string,
  activity?: string,
  detail = "Running secret command /Users/alice/private.key",
): AgentEvent {
  return {
    type: "turn-progress",
    agentId,
    threadId: "thread-1",
    turnId: "turn-1",
    detail,
    ...(activity !== undefined ? { activity } : {}),
  };
}

describe("SmartPushService anti-disturb brain & 4 outlets", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.useRealTimers();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  async function setupFixture() {
    const dir = await mkdtemp(join(tmpdir(), "crewbot-smart-push-"));
    tempDirs.push(dir);
    const store = new PhoneRemoteStore(dir);
    await store.load();
    await store.setEnabled(true);

    const deviceToken = generateDeviceToken();
    const device: StoredPhoneRemoteDevice = {
      id: "dev-1",
      name: "Huawei Mate 70",
      agent: "crewbot-mobile/1",
      tokenHash: sha256HexSync(deviceToken),
      pairedAt: new Date(1_765_000_000_000).toISOString(),
      lastSeenAt: null,
      lastRoute: "relay",
    };
    await store.addDevice(device);

    return { dir, store, device, deviceToken };
  }

  it("persists VAPID keys across restarts, prunes 404/410 Web Push endpoints automatically, and sends content-free payloads", async () => {
    const { dir, store, device } = await setupFixture();
    const relayedEnvelopes: string[] = [];
    const pushStream = new PushStreamManager({
      store,
      heartbeatMs: 0,
      onRelayPush: (env) => relayedEnvelopes.push(JSON.stringify(env)),
    });
    await pushStream.load();

    const sentPayloads: Array<{ endpoint: string; payload: string }> = [];
    const webPushTransport: WebPushTransportPort = {
      generateVapidKeys: () => ({
        publicKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFg",
        privateKey: "UUxI4O8-FbRouAevSmBQ6o18hgE4nSG3qwvJTfKc-ls",
      }),
      sendNotification: async (sub, payload) => {
        if (sub.endpoint.endsWith("/gone")) {
          const err = Object.assign(new Error("Gone"), { statusCode: 410 });
          throw err;
        }
        if (sub.endpoint.endsWith("/not-found")) {
          const err = Object.assign(new Error("Not Found"), { statusCode: 404 });
          throw err;
        }
        sentPayloads.push({ endpoint: sub.endpoint, payload });
        return { statusCode: 201, body: "", headers: {} };
      },
    };

    const webhookCalls: Array<{ url: string; auth: string | null; body: string }> = [];
    const fetchMock: WebhookFetchPort = async (url, init) => {
      const headers = new Headers(init.headers);
      webhookCalls.push({
        url,
        auth: headers.get("authorization"),
        body: init.body,
      });
      return new Response("ok", { status: 200 });
    };

    await store.saveConfig({
      notifications: {
        enabled: true,
        desktopQuietWindowSec: 30,
        ntfyUrl: "https://ntfy.sh/crewbot-topic",
        ntfyToken: "tk_secret_token",
        barkUrl: "https://api.day.app/barkkey",
        imFallbackEnabled: false,
      },
    });

    const service = new SmartPushService({
      store,
      pushStream,
      webPushTransport,
      fetchImpl: fetchMock,
      isDesktopWindowFocused: () => false,
      getSystemIdleSeconds: () => 120,
    });

    const pubKey1 = await service.getVapidPublicKey();
    expect(pubKey1).toBe("BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFg");

    const store2 = new PhoneRemoteStore(dir);
    await store2.load();
    const service2 = new SmartPushService({ store: store2, pushStream });
    expect(await service2.getVapidPublicKey()).toBe(pubKey1);

    await service.saveWebPushSubscription(device.id, {
      endpoint: "https://fcm.googleapis.com/fcm/send/live",
      keys: { p256dh: "key-live", auth: "auth-live" },
    });
    await service.saveWebPushSubscription(device.id, {
      endpoint: "https://fcm.googleapis.com/fcm/send/gone",
      keys: { p256dh: "key-gone", auth: "auth-gone" },
    });
    await service.saveWebPushSubscription(device.id, {
      endpoint: "https://fcm.googleapis.com/fcm/send/not-found",
      keys: { p256dh: "key-404", auth: "auth-404" },
    });

    await service.handleAgentEvent(makeApprovalEvent("agent-alpha", "req-99", "cat ~/.ssh/id_ed25519"));

    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]?.endpoint).toBe("https://fcm.googleapis.com/fcm/send/live");
    expect(sentPayloads[0]?.payload).not.toContain("id_ed25519");
    expect(sentPayloads[0]?.payload).not.toContain("/Users/secret");
    expect(relayedEnvelopes).toHaveLength(1);
    expect(webhookCalls).toHaveLength(2);
    expect(webhookCalls[0]).toMatchObject({
      url: "https://ntfy.sh/crewbot-topic",
      auth: "Bearer tk_secret_token",
    });
    expect(webhookCalls[0]?.body).not.toContain("id_ed25519");
    expect(webhookCalls[1]?.url).toBe("https://api.day.app/barkkey");

    const subsText = await store.readSubStateText("web-push-subscriptions.json");
    expect(subsText).toContain("https://fcm.googleapis.com/fcm/send/live");
    expect(subsText).not.toContain("/gone");
    expect(subsText).not.toContain("/not-found");

    const testResult = await service.sendTestNotification();
    expect(testResult.ok).toBe(true);
    expect(testResult.deliveredChannels).toEqual(["push-stream", "web-push", "ntfy", "bark"]);

    await service.stop();
    await service2.stop();
    await pushStream.stop();
  });

  it("enforces 30s desktop quiet window, 10s coalesce per (agentId, kind), and 60/20/40 hourly per-device quota", async () => {
    let clock = 1_765_000_000_000;
    let idleSec = 5;
    let windowFocused = true;
    const { store } = await setupFixture();
    const published: Array<{ kind: string; agentId: string }> = [];
    const pushStream = new PushStreamManager({
      store,
      heartbeatMs: 0,
      now: () => clock,
      onRelayPush: (env) => published.push({ kind: env.kind, agentId: String(env.seq) }),
    });
    await pushStream.load();

    const service = new SmartPushService({
      store,
      pushStream,
      now: () => clock,
      getSystemIdleSeconds: () => idleSec,
      isDesktopWindowFocused: () => windowFocused,
    });

    await service.handleAgentEvent(makeApprovalEvent("agent-1"));
    expect(published).toHaveLength(0);

    idleSec = 35;
    windowFocused = false;
    await service.handleAgentEvent(makeApprovalEvent("agent-1", "req-1"));
    expect(published).toHaveLength(1);

    clock += 3_000;
    await service.handleAgentEvent(makeApprovalEvent("agent-1", "req-2"));
    clock += 4_000;
    await service.handleAgentEvent(makeApprovalEvent("agent-1", "req-3"));
    expect(published).toHaveLength(1);

    await service.handleAgentEvent(makeTurnCompletedEvent("agent-1", "turn-a"));
    expect(published).toHaveLength(2);

    clock += 10_001;
    await service.handleAgentEvent(makeApprovalEvent("agent-1", "req-4"));
    expect(published).toHaveLength(3);

    for (let i = 0; i < 45; i += 1) {
      await service.handleAgentEvent(makeTurnCompletedEvent(`low-agent-${i}`, `turn-${i}`));
    }
    const lowSent = published.filter((p) => p.kind === "turn-ended").length;
    expect(lowSent).toBe(40);
    expect(published).toHaveLength(42);

    for (let i = 0; i < 25; i += 1) {
      await service.handleAgentEvent(makeApprovalEvent(`high-agent-${i}`, `hreq-${i}`));
    }
    expect(published).toHaveLength(60);

    clock += 3_600_001;
    await service.handleAgentEvent(makeTurnCompletedEvent("low-after-hour"));
    expect(published).toHaveLength(61);

    await service.stop();
    await pushStream.stop();
  });

  it("enforces 5min hold/cancel window (max 20 pending) and retracts immediately on onDesktopRead, resolution events, or onPhoneForegroundReturned", async () => {
    vi.useFakeTimers();
    let clock = 1_765_000_000_000;
    const { store, device } = await setupFixture();
    const publishedSeqs: number[] = [];
    const pushStream = new PushStreamManager({
      store,
      heartbeatMs: 0,
      now: () => clock,
      onRelayPush: (env) => publishedSeqs.push(env.seq),
    });
    await pushStream.load();

    const service = new SmartPushService({
      store,
      pushStream,
      now: () => clock,
      holdDelayMs: 15_000,
      lowPriorityHoldMs: 15_000,
      coalesceWindowMs: 10_000,
    });

    await service.handleAgentEvent(makeApprovalEvent("agent-read", "req-read"));
    expect(service.getPendingHoldCount(device.id)).toBe(1);
    service.onDesktopRead("agent-read");
    expect(service.getPendingHoldCount(device.id)).toBe(0);
    clock += 20_000;
    vi.advanceTimersByTime(20_000);
    expect(publishedSeqs).toHaveLength(0);

    await service.handleAgentEvent(makeApprovalEvent("agent-resolved", "req-77"));
    expect(service.getPendingHoldCount(device.id)).toBe(1);
    await service.handleAgentEvent({
      type: "agent-input-resolved",
      kind: "approval",
      requestId: "req-77",
      agentId: "agent-resolved",
    });
    expect(service.getPendingHoldCount(device.id)).toBe(0);

    for (let i = 0; i < 25; i += 1) {
      await service.handleAgentEvent(makeTurnCompletedEvent(`batch-agent-${i}`));
    }
    expect(service.getPendingHoldCount(device.id)).toBe(20);
    service.onPhoneForegroundReturned(device.id);
    expect(service.getPendingHoldCount(device.id)).toBe(0);
    clock += 20_000;
    vi.advanceTimersByTime(20_000);
    expect(publishedSeqs).toHaveLength(0);

    await service.handleAgentEvent(makeApprovalEvent("agent-deliver", "req-ok"));
    expect(service.getPendingHoldCount(device.id)).toBe(1);
    clock += 15_000;
    vi.advanceTimersByTime(15_000);
    await service.drainDeliveries();
    expect(publishedSeqs).toHaveLength(1);

    await service.handleAgentEvent(makeApprovalEvent("agent-stale", "req-stale"));
    expect(service.getPendingHoldCount(device.id)).toBe(1);
    clock += 5 * 60_000 + 1;
    expect(service.getPendingHoldCount(device.id)).toBe(0);
    vi.advanceTimersByTime(15_000);
    await service.drainDeliveries();
    expect(publishedSeqs).toHaveLength(1);

    await service.stop();
    await pushStream.stop();
  });

  it("triggers Feishu/DingTalk fallback ONLY when imFallbackEnabled && high-priority && no active session && SSE disconnected > 60s", async () => {
    let clock = 1_765_000_000_000;
    let activeSession = false;
    const { store, device } = await setupFixture();
    const pushStream = new PushStreamManager({
      store,
      heartbeatMs: 0,
      now: () => clock,
    });
    await pushStream.load();

    const imFallbacks: ImFallbackAlertPayload[] = [];
    const service = new SmartPushService({
      store,
      pushStream,
      now: () => clock,
      coalesceWindowMs: 0,
      hasActiveDeviceSession: () => activeSession,
      sendImFallback: async (payload) => {
        imFallbacks.push(payload);
        return true;
      },
    });

    await service.handleAgentEvent(makeApprovalEvent("agent-im-1", "req-1"));
    expect(imFallbacks).toHaveLength(1);
    expect(imFallbacks[0]?.kind).toBe("approval");

    await service.handleAgentEvent(makeTurnCompletedEvent("agent-im-2"));
    expect(imFallbacks).toHaveLength(1);

    activeSession = true;
    await service.handleAgentEvent(makeApprovalEvent("agent-im-3", "req-3"));
    expect(imFallbacks).toHaveLength(1);
    activeSession = false;

    const { notifyToken } = await pushStream.issueToken(device);
    const sseAbort = new AbortController();
    const sseRes = await pushStream.handleSseRequest({
      method: "GET",
      path: "/api/phone-remote/push-stream",
      headers: new Headers({ authorization: `Bearer ${notifyToken}` }),
      body: null,
      signal: sseAbort.signal,
    });
    const reader = sseRes.body?.getReader();
    await service.handleAgentEvent(makeApprovalEvent("agent-im-4", "req-4"));
    expect(imFallbacks).toHaveLength(1);

    sseAbort.abort();
    await reader?.cancel();
    clock += 45_000;
    await service.handleAgentEvent(makeApprovalEvent("agent-im-5", "req-5"));
    expect(imFallbacks).toHaveLength(1);

    clock += 15_001;
    await service.handleAgentEvent({
      type: "browser-takeover-requested",
      request: {
        requestId: "takeover-1",
        agentId: "agent-im-6",
        threadId: "t1",
        turnId: "turn-6",
        tabId: "tab-1",
      },
    });
    expect(imFallbacks).toHaveLength(2);
    expect(imFallbacks[1]?.kind).toBe("browser-takeover");

    await store.saveConfig({ notifications: { imFallbackEnabled: false } });
    await service.handleAgentEvent(makeApprovalEvent("agent-im-7", "req-7"));
    expect(imFallbacks).toHaveLength(2);

    await service.stop();
    await pushStream.stop();
  });

  it("throttles turn-progress to 5s per (deviceId, agentId), publishes push-stream-only, never consumes hourly alert quota, and stays content-free", async () => {
    let clock = 1_765_000_000_000;
    const { store, device, deviceToken } = await setupFixture();
    const secondDeviceToken = generateDeviceToken();
    const device2: StoredPhoneRemoteDevice = {
      id: "dev-2",
      name: "Firefox Web",
      agent: "crewbot-web/1",
      tokenHash: sha256HexSync(secondDeviceToken),
      pairedAt: new Date(clock).toISOString(),
      lastSeenAt: null,
      lastRoute: "relay",
    };
    await store.addDevice(device2);

    await store.saveConfig({
      notifications: {
        enabled: true,
        desktopQuietWindowSec: 30,
        ntfyUrl: "https://ntfy.sh/crewbot-progress-test",
        ntfyToken: null,
        barkUrl: "https://api.day.app/progress-test",
        imFallbackEnabled: true,
      },
    });

    const relayedEnvelopes: PushStreamEnvelope[] = [];
    const pushStream = new PushStreamManager({
      store,
      heartbeatMs: 0,
      now: () => clock,
      onRelayPush: (env) => relayedEnvelopes.push(env),
    });
    await pushStream.load();

    let webPushCalls = 0;
    const webPushTransport: WebPushTransportPort = {
      generateVapidKeys: () => ({
        publicKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFg",
        privateKey: "UUxI4O8-FbRouAevSmBQ6o18hgE4nSG3qwvJTfKc-ls",
      }),
      sendNotification: async () => {
        webPushCalls += 1;
        return { statusCode: 201, body: "", headers: {} };
      },
    };
    let webhookCalls = 0;
    const fetchMock: WebhookFetchPort = async () => {
      webhookCalls += 1;
      return new Response("ok", { status: 200 });
    };
    let imCalls = 0;

    const service = new SmartPushService({
      store,
      pushStream,
      now: () => clock,
      coalesceWindowMs: 0,
      webPushTransport,
      fetchImpl: fetchMock,
      sendImFallback: async () => {
        imCalls += 1;
        return true;
      },
      resolveAgentName: (id) => (id === "agent-a" ? "Architect" : "Reviewer"),
    });

    await service.saveWebPushSubscription(device.id, {
      endpoint: "https://fcm.googleapis.com/fcm/send/prog-live",
      keys: { p256dh: "p256-live", auth: "auth-live" },
    });

    // t=0: publishes progress to both devices (2 envelopes).
    await service.handleAgentEvent(
      makeTurnProgressEvent("agent-a", "searching", "grep sk-live-secret-token /Users/private"),
    );
    expect(relayedEnvelopes).toHaveLength(2);
    expect(relayedEnvelopes.every((env) => env.kind === "progress")).toBe(true);

    // t=+2s and t=+4.999s: throttled for same (deviceId, agentId).
    clock += 2_000;
    await service.handleAgentEvent(makeTurnProgressEvent("agent-a", "reading"));
    clock += 2_999;
    await service.handleAgentEvent(makeTurnProgressEvent("agent-a", "editing"));
    expect(relayedEnvelopes).toHaveLength(2);

    // Different agentId at t=+4.999s is throttled independently and succeeds immediately.
    await service.handleAgentEvent(makeTurnProgressEvent("agent-b", "browsing"));
    expect(relayedEnvelopes).toHaveLength(4);

    // t=+5.000s from initial agent-a progress: next agent-a progress succeeds.
    clock += 1;
    await service.handleAgentEvent(makeTurnProgressEvent("agent-a", "running"));
    expect(relayedEnvelopes).toHaveLength(6);

    // Zero Web Push, zero ntfy/Bark, zero IM fallback deliveries for progress!
    expect(webPushCalls).toBe(0);
    expect(webhookCalls).toBe(0);
    expect(imCalls).toBe(0);

    // Decrypt first progress envelope and verify content-free fields (zero leak of detail).
    const firstForDev1 = relayedEnvelopes.find((env) => env.deviceId === device.id);
    if (!firstForDev1) throw new Error("Expected progress envelope for dev-1");
    const dev1Key = await deriveNotifyKeyFromDeviceToken(deviceToken, store.identity.hostIdB64u, device.id);
    const opened = await openNotifyPayload(dev1Key, firstForDev1);
    expect(opened).toEqual({
      agentId: "agent-a",
      agentName: "Architect",
      title: "Working on task",
      stepSummary: "searching",
      deepLink: "#/agent/agent-a",
    });
    expect(JSON.stringify(opened)).not.toContain("sk-live-secret-token");
    expect(JSON.stringify(opened)).not.toContain("/Users/private");

    // Pump 65 progress updates across time -> still consumes ZERO of the 60/hour alert quota!
    for (let i = 0; i < 65; i += 1) {
      clock += 5_000;
      await service.handleAgentEvent(makeTurnProgressEvent("agent-a", "working"));
    }

    // All 40 low-priority + 20 high-priority = 60 hourly alerts still fit for dev-1!
    const beforeQuotaCount = relayedEnvelopes.filter((env) => env.deviceId === device.id).length;
    for (let i = 0; i < 40; i += 1) {
      await service.handleAgentEvent(makeTurnCompletedEvent(`q-low-${i}`, `t-low-${i}`, "completed"));
    }
    for (let i = 0; i < 20; i += 1) {
      await service.handleAgentEvent(makeApprovalEvent(`q-high-${i}`, `r-high-${i}`));
    }
    const dev1Alerts = relayedEnvelopes
      .slice(beforeQuotaCount * 2)
      .filter((env) => env.deviceId === device.id && env.kind !== "progress");
    expect(dev1Alerts).toHaveLength(60);

    // Even when the 60/hour alert quota is 100% exhausted, progress still delivers over push-stream!
    const beforePostExhaust = relayedEnvelopes.length;
    clock += 5_000;
    await service.handleAgentEvent(makeTurnProgressEvent("agent-a", "reviewing"));
    expect(relayedEnvelopes.length).toBe(beforePostExhaust + 2);

    await service.stop();
    await pushStream.stop();
  });

  it("emits terminal turn-ended notifications with encrypted outcomes for completed, failed, and cancelled/interrupted turns", async () => {
    const { store, device, deviceToken } = await setupFixture();
    const relayedEnvelopes: PushStreamEnvelope[] = [];
    const pushStream = new PushStreamManager({
      store,
      heartbeatMs: 0,
      onRelayPush: (env) => relayedEnvelopes.push(env),
    });
    await pushStream.load();

    const webPushPayloads: string[] = [];
    const webPushTransport: WebPushTransportPort = {
      generateVapidKeys: () => ({
        publicKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFg",
        privateKey: "UUxI4O8-FbRouAevSmBQ6o18hgE4nSG3qwvJTfKc-ls",
      }),
      sendNotification: async (_sub, payload) => {
        webPushPayloads.push(payload);
        return { statusCode: 201, body: "", headers: {} };
      },
    };

    const service = new SmartPushService({
      store,
      pushStream,
      coalesceWindowMs: 0,
      webPushTransport,
      resolveAgentName: () => "Builder",
    });

    await service.saveWebPushSubscription(device.id, {
      endpoint: "https://fcm.googleapis.com/fcm/send/ended-live",
      keys: { p256dh: "p256-ended", auth: "auth-ended" },
    });

    await service.handleAgentEvent(makeTurnCompletedEvent("agent-1", "turn-1", "completed"));
    await service.handleAgentEvent(
      makeTurnCompletedEvent("agent-2", "turn-2", "failed /Users/alice/secret.txt token=sk-live-9999"),
    );
    await service.handleAgentEvent(makeTurnCompletedEvent("agent-3", "turn-3", "cancelled"));
    await service.handleAgentEvent(makeTurnCompletedEvent("agent-4", "turn-4", "interrupted"));
    // Quiet and continuing turns must stay silent.
    await service.handleAgentEvent({
      type: "turn-completed",
      agentId: "agent-5",
      threadId: "thread-1",
      turnId: "turn-5",
      status: "completed",
      quiet: true,
    });
    await service.handleAgentEvent({
      type: "turn-completed",
      agentId: "agent-6",
      threadId: "thread-1",
      turnId: "turn-6",
      status: "completed",
      continues: true,
    });

    expect(relayedEnvelopes).toHaveLength(4);
    expect(relayedEnvelopes.every((env) => env.kind === "turn-ended")).toBe(true);

    const key = await deriveNotifyKeyFromDeviceToken(deviceToken, store.identity.hostIdB64u, device.id);
    const decrypted = await Promise.all(relayedEnvelopes.map((env) => openNotifyPayload(key, env)));
    expect(decrypted.map((d) => ({ agentId: d.agentId, title: d.title, outcome: d.outcome }))).toEqual([
      { agentId: "agent-1", title: "Turn finished", outcome: "completed" },
      { agentId: "agent-2", title: "Turn failed", outcome: "failed" },
      { agentId: "agent-3", title: "Turn cancelled", outcome: "cancelled" },
      { agentId: "agent-4", title: "Turn cancelled", outcome: "cancelled" },
    ]);

    // Never leak raw status error details or secrets in outer envelopes, decrypted payloads, or Web Push!
    expect(JSON.stringify(relayedEnvelopes)).not.toContain("secret.txt");
    expect(JSON.stringify(relayedEnvelopes)).not.toContain("sk-live-9999");
    expect(JSON.stringify(webPushPayloads)).not.toContain("secret.txt");
    expect(JSON.stringify(webPushPayloads)).not.toContain("sk-live-9999");
    expect(webPushPayloads.map((raw) => JSON.parse(raw).outcome)).toEqual([
      "completed",
      "failed",
      "cancelled",
      "cancelled",
    ]);

    await service.stop();
    await pushStream.stop();
  });
});
