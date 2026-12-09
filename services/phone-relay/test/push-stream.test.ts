import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { b64u, CREWBOT_RELAY_SUBPROTOCOL, generateDeviceToken, generateHostId } from "@crewbot/phone-e2e";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveNotifyKeyFromDeviceToken, openNotifyPayload } from "../../../src/main/phone-remote/notify-crypto";
import { PushStreamManager } from "../../../src/main/phone-remote/push-stream-manager";
import { PhoneRemoteStore, type StoredPhoneRemoteDevice } from "../../../src/main/phone-remote/store";
import { createPhoneRelayServer, type PhoneRelayServer } from "../src/index";

const TEST_SECRET = "test-relay-push-secret";
const decoder = new TextDecoder();

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

describe("crewbot-phone-relay zero-knowledge push-stream", () => {
  const servers: PhoneRelayServer[] = [];
  const sockets: WebSocket[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const ws of sockets.splice(0)) {
      try {
        ws.close();
      } catch {
        // Ignore already-closed sockets.
      }
    }
    while (servers.length > 0) {
      const srv = servers.pop();
      if (srv) await srv.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  async function startRelay(pushHeartbeatMs = 0): Promise<PhoneRelayServer> {
    const srv = await createPhoneRelayServer({
      host: "127.0.0.1",
      port: 0,
      authSecret: TEST_SECRET,
      pingIntervalMs: 0,
      pushHeartbeatMs,
    });
    servers.push(srv);
    return srv;
  }

  async function connectHostControl(relay: PhoneRelayServer, hostIdB64u: string): Promise<WebSocket> {
    const ws = new WebSocket(`${relay.wsUrl}/v1/host`, [CREWBOT_RELAY_SUBPROTOCOL]);
    sockets.push(ws);
    await new Promise<void>((resolve, reject) => {
      ws.onmessage = (ev) => {
        if (typeof ev.data === "string" && JSON.parse(ev.data).t === "hello") {
          resolve();
        }
      };
      ws.onopen = () => {
        ws.send(JSON.stringify({ t: "auth", v: 1, hostId: hostIdB64u, secret: TEST_SECRET }));
      };
      ws.onerror = () => reject(new Error("host ws error"));
    });
    return ws;
  }

  it("enforces Bearer notifyToken (rejecting ?token=), streams zero-knowledge envelopes + heartbeats, handles token refresh + device revoke, and survives relay restart with full re-registration", async () => {
    const dir = await mkdtemp(join(tmpdir(), "crewbot-relay-push-"));
    tempDirs.push(dir);
    const store = new PhoneRemoteStore(dir);
    await store.load();

    const deviceToken = generateDeviceToken();
    const device: StoredPhoneRemoteDevice = {
      id: "phone-relayed-1",
      name: "Xiaomi 15",
      agent: "crewbot-mobile/1",
      tokenHash: sha256Hex(deviceToken),
      pairedAt: new Date().toISOString(),
      lastSeenAt: null,
      lastRoute: "relay",
    };
    await store.addDevice(device);

    let activeHostWs: WebSocket | null = null;
    const manager = new PushStreamManager({
      store,
      heartbeatMs: 0,
      onSyncRegistrations: (tokens) => {
        if (activeHostWs?.readyState === WebSocket.OPEN) {
          activeHostWs.send(JSON.stringify({ t: "notify-register", tokens }));
        }
      },
      onRevokeHashes: (tokenHashes, deviceId) => {
        if (activeHostWs?.readyState === WebSocket.OPEN) {
          activeHostWs.send(
            JSON.stringify({
              t: "notify-revoke",
              tokenHashes,
              ...(deviceId ? { deviceId } : {}),
            }),
          );
        }
      },
      onRelayPush: (envelope) => {
        if (activeHostWs?.readyState === WebSocket.OPEN) {
          activeHostWs.send(JSON.stringify({ t: "notify-push", envelope }));
        }
      },
    });
    await manager.load();

    const relay1 = await startRelay(35);
    activeHostWs = await connectHostControl(relay1, store.identity.hostIdB64u);

    const { notifyToken: token1 } = await manager.issueToken(device);
    await vi.waitFor(async () => {
      const check = await fetch(`${relay1.url}/api/phone-remote/push-stream?token=${encodeURIComponent(token1)}`, {
        headers: { Authorization: `Bearer ${token1}` },
      });
      expect(check.status).toBe(401);
    });

    const unauthRes = await fetch(`${relay1.url}/api/phone-remote/push-stream`);
    expect(unauthRes.status).toBe(401);

    const abort1 = new AbortController();
    const sse1 = await fetch(`${relay1.url}/api/phone-remote/push-stream`, {
      headers: { Authorization: `Bearer ${token1}` },
      signal: abort1.signal,
    });
    expect(sse1.status).toBe(200);
    const reader1 = sse1.body?.getReader();

    let heartbeatSeen = "";
    while (!heartbeatSeen.includes(": ping\n\n")) {
      const next = await reader1?.read();
      if (!next || next.done) break;
      heartbeatSeen += decoder.decode(next.value);
    }
    expect(heartbeatSeen).toContain(": ping\n\n");

    await manager.publishToDevice(device, {
      kind: "browser-takeover",
      agentId: "agent-secret-9",
      agentName: "Confidential Research Agent",
      title: "Browser takeover needed",
      stepSummary: "browsing",
      deepLink: "#/agent/agent-secret-9",
    });

    let pushFrame = "";
    while (!pushFrame.includes("event: push\n")) {
      const next = await reader1?.read();
      if (!next || next.done) break;
      pushFrame += decoder.decode(next.value);
    }
    expect(pushFrame).not.toContain("Confidential Research Agent");
    expect(pushFrame).not.toContain("Browser takeover needed");
    expect(pushFrame).not.toContain("agent-secret-9");

    const dataLine = pushFrame
      .split("\n")
      .find((line) => line.startsWith("data: "))
      ?.slice("data: ".length);
    expect(dataLine).toBeTruthy();
    const relayEnvelope = JSON.parse(dataLine ?? "{}");
    const mobileNotifyKey = await deriveNotifyKeyFromDeviceToken(deviceToken, store.identity.hostIdB64u, device.id);
    const opened = await openNotifyPayload(mobileNotifyKey, relayEnvelope);
    expect(opened).toEqual({
      agentId: "agent-secret-9",
      agentName: "Confidential Research Agent",
      title: "Browser takeover needed",
      stepSummary: "browsing",
      deepLink: "#/agent/agent-secret-9",
    });

    const rotated = await manager.refreshToken(token1);
    expect(rotated).not.toBeNull();
    await vi.waitFor(async () => {
      const next = await reader1?.read();
      expect(next?.done).toBe(true);
    });

    const oldTokenAttempt = await fetch(`${relay1.url}/api/phone-remote/push-stream`, {
      headers: { Authorization: `Bearer ${token1}` },
    });
    expect(oldTokenAttempt.status).toBe(401);

    await relay1.close();
    servers.pop();

    const relay2 = await startRelay(0);
    activeHostWs = await connectHostControl(relay2, store.identity.hostIdB64u);
    activeHostWs.send(JSON.stringify({ t: "notify-register", tokens: manager.listRelayRegistrations() }));

    await vi.waitFor(async () => {
      const probeAbort = new AbortController();
      const res = await fetch(`${relay2.url}/api/phone-remote/push-stream`, {
        headers: { Authorization: `Bearer ${rotated?.notifyToken ?? ""}` },
        signal: probeAbort.signal,
      });
      probeAbort.abort();
      expect(res.status).toBe(200);
    });

    for (let i = 0; i < 55; i += 1) {
      await manager.publishToDevice(device, {
        kind: "turn-completed",
        agentId: "agent-1",
        agentName: "Codex",
        title: "Turn finished",
        deepLink: "#/agent/agent-1",
      });
    }

    await vi.waitFor(async () => {
      const replayAbort = new AbortController();
      const replayRes = await fetch(`${relay2.url}/api/phone-remote/push-stream`, {
        headers: {
          Authorization: `Bearer ${rotated?.notifyToken ?? ""}`,
          "Last-Event-ID": "54",
        },
        signal: replayAbort.signal,
      });
      const rdr = replayRes.body?.getReader();
      const chunk = await rdr?.read();
      replayAbort.abort();
      expect(decoder.decode(chunk?.value)).toContain("id: 56\nevent: push");
    });

    const resyncAbort = new AbortController();
    const resyncRes = await fetch(`${relay2.url}/api/phone-remote/push-stream`, {
      headers: {
        Authorization: `Bearer ${rotated?.notifyToken ?? ""}`,
        "Last-Event-ID": "2",
      },
      signal: resyncAbort.signal,
    });
    const resyncReader = resyncRes.body?.getReader();
    const resyncChunk = await resyncReader?.read();
    expect(decoder.decode(resyncChunk?.value)).toBe('event: resync\ndata: {"minSeq":7,"latestSeq":56}\n\n');

    await manager.revokeDeviceTokens(device.id);
    await vi.waitFor(async () => {
      const closed = await resyncReader?.read();
      expect(closed?.done).toBe(true);
    });

    await manager.stop();
  });

  it("closes host control socket if host attempts to push plaintext fields in notify-push", async () => {
    const relay = await startRelay(0);
    const hostIdB64u = b64u(generateHostId());
    const hostWs = await connectHostControl(relay, hostIdB64u);

    const closedCode = new Promise<number>((resolve) => {
      hostWs.onclose = (ev) => resolve(ev.code);
    });

    hostWs.send(
      JSON.stringify({
        t: "notify-push",
        envelope: {
          seq: 1,
          eventId: "evt-bad",
          kind: "approval",
          ts: Date.now(),
          deviceId: "dev-1",
          ciphertext: b64u(new Uint8Array(32).fill(1)),
          title: "PLAINTEXT_LEAK_FORBIDDEN",
        },
      }),
    );

    expect(await closedCode).toBe(4400);
  });

  it("streams progress and turn-ended (completed/failed/cancelled) envelopes without plaintext leakage and rejects outer outcome field", async () => {
    const dir = await mkdtemp(join(tmpdir(), "crewbot-relay-push-kinds-"));
    tempDirs.push(dir);
    const store = new PhoneRemoteStore(dir);
    await store.load();

    const deviceToken = generateDeviceToken();
    const device: StoredPhoneRemoteDevice = {
      id: "phone-kinds-1",
      name: "Chrome Desktop",
      agent: "crewbot-web/1",
      tokenHash: sha256Hex(deviceToken),
      pairedAt: new Date().toISOString(),
      lastSeenAt: null,
      lastRoute: "relay",
    };
    await store.addDevice(device);

    const relay = await startRelay(0);
    const hostWs = await connectHostControl(relay, store.identity.hostIdB64u);

    const manager = new PushStreamManager({
      store,
      heartbeatMs: 0,
      onSyncRegistrations: (tokens) => {
        if (hostWs.readyState === WebSocket.OPEN) {
          hostWs.send(JSON.stringify({ t: "notify-register", tokens }));
        }
      },
      onRelayPush: (envelope) => {
        if (hostWs.readyState === WebSocket.OPEN) {
          hostWs.send(JSON.stringify({ t: "notify-push", envelope }));
        }
      },
    });
    await manager.load();
    const { notifyToken } = await manager.issueToken(device);

    const sseAbort = new AbortController();
    const sseHolder: { response: Response | null } = { response: null };
    await vi.waitFor(async () => {
      const res = await fetch(`${relay.url}/api/phone-remote/push-stream`, {
        headers: { Authorization: `Bearer ${notifyToken}` },
        signal: sseAbort.signal,
      });
      expect(res.status).toBe(200);
      sseHolder.response = res;
    });
    const reader = sseHolder.response?.body?.getReader();

    await manager.publishToDevice(device, {
      kind: "progress",
      agentId: "agent-1",
      agentName: "Coder",
      title: "Working on task",
      stepSummary: "editing",
      deepLink: "#/agent/agent-1",
    });
    await manager.publishToDevice(device, {
      kind: "turn-ended",
      agentId: "agent-1",
      agentName: "Coder",
      title: "Turn failed",
      outcome: "failed",
      deepLink: "#/agent/agent-1",
    });

    let rawFrames = "";
    while (!rawFrames.includes("id: 2\n")) {
      const next = await reader?.read();
      if (!next || next.done) break;
      rawFrames += decoder.decode(next.value);
    }
    sseAbort.abort();

    expect(rawFrames).not.toContain('"outcome"');
    expect(rawFrames).not.toContain("Turn failed");
    expect(rawFrames).not.toContain("editing");

    const dataLines = rawFrames
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice("data: ".length)));
    expect(dataLines).toHaveLength(2);
    expect(dataLines[0]?.kind).toBe("progress");
    expect(dataLines[1]?.kind).toBe("turn-ended");

    const mobileKey = await deriveNotifyKeyFromDeviceToken(deviceToken, store.identity.hostIdB64u, device.id);
    const openedProgress = await openNotifyPayload(mobileKey, dataLines[0]);
    expect(openedProgress).toEqual({
      agentId: "agent-1",
      agentName: "Coder",
      title: "Working on task",
      stepSummary: "editing",
      deepLink: "#/agent/agent-1",
    });
    const openedEnded = await openNotifyPayload(mobileKey, dataLines[1]);
    expect(openedEnded).toEqual({
      agentId: "agent-1",
      agentName: "Coder",
      title: "Turn failed",
      outcome: "failed",
      deepLink: "#/agent/agent-1",
    });

    // Attempting to include plaintext outcome in outer envelope closes host control socket with 4400.
    const badCloseCode = new Promise<number>((resolve) => {
      hostWs.onclose = (ev) => resolve(ev.code);
    });
    hostWs.send(
      JSON.stringify({
        t: "notify-push",
        envelope: {
          seq: 3,
          eventId: "evt-bad-outcome",
          kind: "turn-ended",
          ts: Date.now(),
          deviceId: device.id,
          ciphertext: b64u(new Uint8Array(32).fill(2)),
          outcome: "failed",
        },
      }),
    );
    expect(await badCloseCode).toBe(4400);

    await manager.stop();
  });
});
