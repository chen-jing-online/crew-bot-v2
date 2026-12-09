import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateDeviceToken } from "@crewbot/phone-e2e";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveNotifyKeyFromDeviceToken, openNotifyPayload } from "./notify-crypto";
import type { PushStreamEnvelope, RelayNotifyTokenRegistration } from "./phone-remote-service";
import { NOTIFY_TOKEN_PREFIX, NOTIFY_TOKEN_TTL_MS, PushStreamManager } from "./push-stream-manager";
import { PhoneRemoteStore, type StoredPhoneRemoteDevice, sha256HexSync } from "./store";

const decoder = new TextDecoder();

describe("PushStreamManager", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.useRealTimers();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  async function createHarness(options?: {
    now?: () => number;
    heartbeatMs?: number;
    onSyncRegistrations?: (registrations: RelayNotifyTokenRegistration[]) => void;
    onRevokeHashes?: (tokenHashes: string[], deviceId?: string) => void;
    onRelayPush?: (envelope: PushStreamEnvelope) => void;
  }) {
    const dataDir = await mkdtemp(join(tmpdir(), "crewbot-push-stream-"));
    tempDirs.push(dataDir);
    const store = new PhoneRemoteStore(dataDir);
    await store.load();

    const deviceToken = generateDeviceToken();
    const device: StoredPhoneRemoteDevice = {
      id: "device-1",
      name: "Pixel 9",
      agent: "crewbot-mobile/1",
      tokenHash: sha256HexSync(deviceToken),
      pairedAt: new Date(1_765_000_000_000).toISOString(),
      lastSeenAt: null,
      lastRoute: "relay",
    };
    await store.addDevice(device);

    const manager = new PushStreamManager({
      store,
      heartbeatMs: options?.heartbeatMs ?? 0,
      now: options?.now,
      onSyncRegistrations: options?.onSyncRegistrations,
      onRevokeHashes: options?.onRevokeHashes,
      onRelayPush: options?.onRelayPush,
    });
    await manager.load();
    return { dataDir, store, device, deviceToken, manager };
  }

  it("issues 30d hashed notifyTokens surviving restarts, rotates immediately invalidating old token, and flags notifyTokens as read-only", async () => {
    let clock = 1_765_000_000_000;
    const synced: RelayNotifyTokenRegistration[][] = [];
    const revoked: Array<{ hashes: string[]; deviceId?: string }> = [];
    const { dataDir, device, manager } = await createHarness({
      now: () => clock,
      onSyncRegistrations: (regs) => synced.push(regs),
      onRevokeHashes: (hashes, deviceId) => revoked.push({ hashes, ...(deviceId ? { deviceId } : {}) }),
    });

    const issued = await manager.issueToken(device);
    expect(issued.notifyToken.startsWith(NOTIFY_TOKEN_PREFIX)).toBe(true);
    expect(Date.parse(issued.expiresAt)).toBe(clock + NOTIFY_TOKEN_TTL_MS);
    expect(manager.isNotifyToken(issued.notifyToken)).toBe(true);
    expect(manager.isNotifyToken("crewbot_dev_regular_token")).toBe(false);
    expect(synced.at(-1)).toEqual([
      {
        deviceId: device.id,
        tokenHash: sha256HexSync(issued.notifyToken),
        expiresAt: clock + NOTIFY_TOKEN_TTL_MS,
      },
    ]);

    const rawStored = await (await new PhoneRemoteStore(dataDir)).readSubStateText("notify-tokens.json");
    expect(rawStored).toBeTruthy();
    expect(rawStored).not.toContain(issued.notifyToken);

    clock += 5_000;
    const rotated = await manager.refreshToken(issued.notifyToken);
    expect(rotated).not.toBeNull();
    expect(rotated?.notifyToken).not.toBe(issued.notifyToken);
    expect(revoked).toEqual([{ hashes: [sha256HexSync(issued.notifyToken)], deviceId: device.id }]);

    expect(await manager.refreshToken(issued.notifyToken)).toBeNull();
    const oldSse = await manager.handleSseRequest({
      method: "GET",
      path: "/api/phone-remote/push-stream",
      headers: new Headers({ authorization: `Bearer ${issued.notifyToken}` }),
      body: null,
      signal: new AbortController().signal,
    });
    expect(oldSse.status).toBe(401);

    const restartedStore = new PhoneRemoteStore(dataDir);
    await restartedStore.load();
    const restartedManager = new PushStreamManager({
      store: restartedStore,
      heartbeatMs: 0,
      now: () => clock,
    });
    await restartedManager.load();
    expect(restartedManager.listRelayRegistrations()).toEqual([
      {
        deviceId: device.id,
        tokenHash: sha256HexSync(rotated?.notifyToken ?? ""),
        expiresAt: clock + NOTIFY_TOKEN_TTL_MS,
      },
    ]);

    await manager.stop();
    await restartedManager.stop();
  });

  it("rejects ?token= query param with 401, streams zero-knowledge envelopes, replays Last-Event-ID, emits resync on overflow, and tracks disconnect threshold", async () => {
    vi.useFakeTimers();
    let clock = 1_765_000_000_000;
    const relayed: PushStreamEnvelope[] = [];
    const { store, device, deviceToken, manager } = await createHarness({
      now: () => clock,
      heartbeatMs: 45_000,
      onRelayPush: (env) => relayed.push(env),
    });

    expect(manager.isDeviceSseDisconnectedLongerThan(device.id, 60_000)).toBe(true);

    const { notifyToken } = await manager.issueToken(device);
    const queryAttempt = await manager.handleSseRequest({
      method: "GET",
      path: `/api/phone-remote/push-stream?token=${encodeURIComponent(notifyToken)}`,
      headers: new Headers({ authorization: `Bearer ${notifyToken}` }),
      body: null,
      signal: new AbortController().signal,
    });
    expect(queryAttempt.status).toBe(401);

    const abort1 = new AbortController();
    const liveRes = await manager.handleSseRequest({
      method: "GET",
      path: "/api/phone-remote/push-stream",
      headers: new Headers({ authorization: `Bearer ${notifyToken}` }),
      body: null,
      signal: abort1.signal,
    });
    expect(liveRes.status).toBe(200);
    expect(manager.isDeviceSseDisconnectedLongerThan(device.id, 60_000)).toBe(false);

    const reader1 = liveRes.body?.getReader();
    expect(reader1).toBeDefined();

    const published1 = await manager.publishToDevice(device, {
      kind: "approval",
      agentId: "agent-1",
      agentName: "Codex",
      title: "Approval requested",
      deepLink: "#/agent/agent-1",
    });
    expect(published1?.seq).toBe(1);
    expect(relayed).toHaveLength(1);

    const chunk1 = await reader1?.read();
    const text1 = decoder.decode(chunk1?.value);
    expect(text1).toContain("id: 1\nevent: push\ndata: ");

    const mobileKey = await deriveNotifyKeyFromDeviceToken(deviceToken, store.identity.hostIdB64u, device.id);
    if (!published1) throw new Error("Expected envelope");
    const decrypted = await openNotifyPayload(mobileKey, published1);
    expect(decrypted.agentName).toBe("Codex");
    expect(decrypted.title).toBe("Approval requested");

    vi.advanceTimersByTime(45_000);
    const pingChunk = await reader1?.read();
    expect(decoder.decode(pingChunk?.value)).toBe(": ping\n\n");

    abort1.abort();
    await reader1?.cancel();

    expect(manager.isDeviceSseDisconnectedLongerThan(device.id, 60_000)).toBe(false);
    clock += 60_001;
    expect(manager.isDeviceSseDisconnectedLongerThan(device.id, 60_000)).toBe(true);

    for (let i = 2; i <= 5; i += 1) {
      await manager.publishToDevice(device, {
        kind: "turn-completed",
        agentId: "agent-1",
        agentName: "Codex",
        title: "Turn finished",
        deepLink: "#/agent/agent-1",
      });
    }

    const abort2 = new AbortController();
    const replayRes = await manager.handleSseRequest({
      method: "GET",
      path: "/api/phone-remote/push-stream",
      headers: new Headers({
        authorization: `Bearer ${notifyToken}`,
        "last-event-id": "2",
      }),
      body: null,
      signal: abort2.signal,
    });
    const replayReader = replayRes.body?.getReader();
    let replayText = "";
    while (!replayText.includes("id: 5\n")) {
      const next = await replayReader?.read();
      if (!next || next.done) break;
      replayText += decoder.decode(next.value);
    }
    expect(replayText).toContain("id: 3\nevent: push");
    expect(replayText).toContain("id: 4\nevent: push");
    expect(replayText).toContain("id: 5\nevent: push");
    expect(replayText).not.toContain("id: 2\nevent: push");
    abort2.abort();
    await replayReader?.cancel();

    for (let i = 6; i <= 56; i += 1) {
      await manager.publishToDevice(device, {
        kind: "turn-completed",
        agentId: "agent-1",
        agentName: "Codex",
        title: "Turn finished",
        deepLink: "#/agent/agent-1",
      });
    }

    const abort3 = new AbortController();
    const resyncRes = await manager.handleSseRequest({
      method: "GET",
      path: "/api/phone-remote/push-stream",
      headers: new Headers({
        authorization: `Bearer ${notifyToken}`,
        "last-event-id": "3",
      }),
      body: null,
      signal: abort3.signal,
    });
    const resyncReader = resyncRes.body?.getReader();
    const resyncChunk = await resyncReader?.read();
    expect(decoder.decode(resyncChunk?.value)).toBe('event: resync\ndata: {"minSeq":7,"latestSeq":56}\n\n');

    await manager.revokeDeviceTokens(device.id);
    const closedAfterRevoke = await resyncReader?.read();
    expect(closedAfterRevoke?.done).toBe(true);

    await manager.stop();
  });

  it("publishes progress and turn-ended envelopes preserving encrypted outcome over SSE", async () => {
    const { store, device, deviceToken, manager } = await createHarness({ heartbeatMs: 0 });
    const { notifyToken } = await manager.issueToken(device);
    const abort = new AbortController();
    const res = await manager.handleSseRequest({
      method: "GET",
      path: "/api/phone-remote/push-stream",
      headers: new Headers({ authorization: `Bearer ${notifyToken}` }),
      body: null,
      signal: abort.signal,
    });
    expect(res.status).toBe(200);
    const reader = res.body?.getReader();

    const progEnv = await manager.publishToDevice(device, {
      kind: "progress",
      agentId: "agent-2",
      agentName: "Scout",
      title: "Working on task",
      stepSummary: "searching",
      deepLink: "#/agent/agent-2",
    });
    const endedEnv = await manager.publishToDevice(device, {
      kind: "turn-ended",
      agentId: "agent-2",
      agentName: "Scout",
      title: "Turn cancelled",
      outcome: "cancelled",
      deepLink: "#/agent/agent-2",
    });
    expect(progEnv?.kind).toBe("progress");
    expect(endedEnv?.kind).toBe("turn-ended");

    let streamText = "";
    while (!streamText.includes("id: 2\n")) {
      const next = await reader?.read();
      if (!next || next.done) break;
      streamText += decoder.decode(next.value);
    }
    expect(streamText).not.toContain("cancelled");
    expect(streamText).not.toContain("searching");

    const mobileKey = await deriveNotifyKeyFromDeviceToken(deviceToken, store.identity.hostIdB64u, device.id);
    if (!progEnv || !endedEnv) throw new Error("Expected progress and turn-ended envelopes");
    expect(await openNotifyPayload(mobileKey, progEnv)).toMatchObject({
      agentId: "agent-2",
      stepSummary: "searching",
    });
    expect(await openNotifyPayload(mobileKey, endedEnv)).toMatchObject({
      agentId: "agent-2",
      title: "Turn cancelled",
      outcome: "cancelled",
    });

    abort.abort();
    await reader?.cancel();
    await manager.stop();
  });
});
