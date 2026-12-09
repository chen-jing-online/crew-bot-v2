import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  b64u,
  CREWBOT_RELAY_SUBPROTOCOL,
  E2E_CLOSE,
  generateHostId,
  generatePairingCode,
  generatePersistentKeyPair,
  shortCodeLookupHash,
} from "@crewbot/phone-e2e";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PhoneRemoteService } from "../../../src/main/phone-remote/phone-remote-service";
import { createPhoneRelayServer, type PhoneRelayServer, RELAY_PAIR_LOOKUP_PATH } from "../src/index";

const TEST_SECRET = "test-pair-lookup-relay-secret";

describe("crewbot-phone-relay pair-lookup & IP rate limiting", () => {
  const servers: PhoneRelayServer[] = [];
  const sockets: WebSocket[] = [];
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const ws of sockets.splice(0)) {
      try {
        ws.close();
      } catch {
        // Ignore already-closed sockets.
      }
    }
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
    while (servers.length > 0) {
      const srv = servers.pop();
      if (srv) await srv.close();
    }
  });

  async function startRelay(
    overrides: Partial<Parameters<typeof createPhoneRelayServer>[0]> = {},
  ): Promise<PhoneRelayServer> {
    const relay = await createPhoneRelayServer({
      host: "127.0.0.1",
      port: 0,
      authSecret: TEST_SECRET,
      nodeName: "relay-lookup-test",
      pingIntervalMs: 0,
      pushHeartbeatMs: 0,
      ...overrides,
    });
    servers.push(relay);
    return relay;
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

  it("returns ONLY public fields for codeHash or shortCode, returns uniform 404 on missing/expired/cleared/disconnected, and rejects secret fields", async () => {
    let clock = 1_765_000_000_000;
    const relay = await startRelay({ now: () => clock });
    const hostIdB64u = b64u(generateHostId());
    const { keyPair } = await generatePersistentKeyPair();
    const remoteStatic = b64u(keyPair.publicKey);
    const shortCode = generatePairingCode();
    const codeHash = await shortCodeLookupHash(shortCode);
    const expiresAt = clock + 120_000;

    const hostWs = await connectHostControl(relay, hostIdB64u);
    hostWs.send(
      JSON.stringify({
        t: "pair-lookup-register",
        codeHash,
        hostId: hostIdB64u,
        hostName: "Studio Mac",
        remoteStatic,
        expiresAt,
      }),
    );

    // CORS preflight succeeds with 204 and does NOT consume the 5/min lookup quota.
    const preflightRes = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://relay.zzyxiangnian.xyz",
        "X-Forwarded-For": "203.0.113.10",
      },
    });
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get("access-control-allow-origin")).toBe("https://relay.zzyxiangnian.xyz");
    expect(preflightRes.headers.get("access-control-allow-methods")).toContain("POST");
    expect(preflightRes.headers.get("vary")).toBe("Origin");

    // Hit by codeHash returns strictly the 4 public fields and required security headers.
    await vi.waitFor(async () => {
      const hitRes = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://relay.zzyxiangnian.xyz",
          "x-forwarded-for": "203.0.113.10",
        },
        body: JSON.stringify({ codeHash }),
      });
      expect(hitRes.status).toBe(200);
      expect(hitRes.headers.get("cache-control")).toBe("no-store");
      expect(hitRes.headers.get("referrer-policy")).toBe("no-referrer");
      expect(hitRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(hitRes.headers.get("access-control-allow-origin")).toBe("https://relay.zzyxiangnian.xyz");

      const body = await hitRes.json();
      expect(body).toEqual({
        hostId: hostIdB64u,
        hostName: "Studio Mac",
        remoteStatic,
        expiresAt,
      });
      expect(Object.keys(body).sort()).toEqual(["expiresAt", "hostId", "hostName", "remoteStatic"]);
    });

    // Also tolerates formatted/lowercase shortCode input.
    const formattedCode = `${shortCode.slice(0, 3).toLowerCase()}-${shortCode.slice(3).toLowerCase()}`;
    const shortCodeRes = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "203.0.113.11",
      },
      body: JSON.stringify({ shortCode: formattedCode }),
    });
    expect(shortCodeRes.status).toBe(200);
    expect(await shortCodeRes.json()).toEqual({
      hostId: hostIdB64u,
      hostName: "Studio Mac",
      remoteStatic,
      expiresAt,
    });

    // Invalid body -> 400.
    const invalidRes = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "203.0.113.12",
      },
      body: JSON.stringify({ codeHash: "not-a-sha256-hex" }),
    });
    expect(invalidRes.status).toBe(400);

    // Missing codeHash -> uniform 404.
    const unknownHash = await shortCodeLookupHash("ZZZZZZ");
    const missRes = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "203.0.113.13",
      },
      body: JSON.stringify({ codeHash: unknownHash }),
    });
    expect(missRes.status).toBe(404);
    expect(await missRes.json()).toEqual({ error: "not_found" });

    // Expired entry -> uniform 404.
    clock = expiresAt + 1;
    const expiredRes = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "203.0.113.14",
      },
      body: JSON.stringify({ codeHash }),
    });
    expect(expiredRes.status).toBe(404);
    expect(await expiredRes.json()).toEqual({ error: "not_found" });

    // Re-register fresh code and verify explicit pair-lookup-clear removes it.
    const freshCode = generatePairingCode();
    const freshHash = await shortCodeLookupHash(freshCode);
    hostWs.send(
      JSON.stringify({
        t: "pair-lookup-register",
        codeHash: freshHash,
        hostId: hostIdB64u,
        hostName: "Studio Mac",
        remoteStatic,
        expiresAt: clock + 120_000,
      }),
    );
    await vi.waitFor(async () => {
      const ok = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "203.0.113.15",
        },
        body: JSON.stringify({ codeHash: freshHash }),
      });
      expect(ok.status).toBe(200);
    });

    hostWs.send(JSON.stringify({ t: "pair-lookup-clear", codeHash: freshHash }));
    await vi.waitFor(async () => {
      const gone = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "203.0.113.16",
        },
        body: JSON.stringify({ codeHash: freshHash }),
      });
      expect(gone.status).toBe(404);
    });

    // Register another entry, then disconnect host socket -> cleared automatically.
    const discCode = generatePairingCode();
    const discHash = await shortCodeLookupHash(discCode);
    hostWs.send(
      JSON.stringify({
        t: "pair-lookup-register",
        codeHash: discHash,
        hostId: hostIdB64u,
        hostName: "Studio Mac",
        remoteStatic,
        expiresAt: clock + 120_000,
      }),
    );
    await vi.waitFor(async () => {
      const ok = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "203.0.113.17",
        },
        body: JSON.stringify({ codeHash: discHash }),
      });
      expect(ok.status).toBe(200);
    });
    hostWs.close();
    await vi.waitFor(() => expect(relay.stats().hosts).toBe(0));
    const afterDisconnect = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "203.0.113.18",
      },
      body: JSON.stringify({ codeHash: discHash }),
    });
    expect(afterDisconnect.status).toBe(404);

    // Rejects register payload attempting to include forbidden secret fields.
    const badHostWs = await connectHostControl(relay, hostIdB64u);
    const closeCode = new Promise<number>((resolve) => {
      badHostWs.onclose = (ev) => resolve(ev.code);
    });
    badHostWs.send(
      JSON.stringify({
        t: "pair-lookup-register",
        codeHash: discHash,
        hostId: hostIdB64u,
        hostName: "Studio Mac",
        remoteStatic,
        expiresAt: clock + 120_000,
        credential: "crewbot_pair_forbidden_secret",
      }),
    );
    expect(await closeCode).toBe(E2E_CLOSE.relayBadMessage);
  });

  it("enforces strict per-IP rate limit of 5 requests per minute (6th returns 429) and isolates distinct IPs", async () => {
    let clock = 1_765_000_000_000;
    const relay = await startRelay({ now: () => clock });
    const probeHash = await shortCodeLookupHash("7KQ2M9");

    for (let i = 1; i <= 5; i += 1) {
      const res = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.7, 10.0.0.1",
        },
        body: JSON.stringify({ codeHash: probeHash }),
      });
      expect(res.status).toBe(404);
    }

    // 6th request within 60 seconds returns 429 rate_limited.
    const sixth = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "198.51.100.7, 10.0.0.2",
      },
      body: JSON.stringify({ codeHash: probeHash }),
    });
    expect(sixth.status).toBe(429);
    expect(await sixth.json()).toEqual({ error: "rate_limited" });
    expect(sixth.headers.get("cache-control")).toBe("no-store");
    expect(sixth.headers.get("referrer-policy")).toBe("no-referrer");

    // A different client IP is unaffected.
    const otherIp = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "198.51.100.8",
      },
      body: JSON.stringify({ codeHash: probeHash }),
    });
    expect(otherIp.status).toBe(404);

    // After 60 seconds pass, the first IP can query again.
    clock += 60_001;
    const afterWindow = await fetch(`${relay.url}${RELAY_PAIR_LOOKUP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "198.51.100.7",
      },
      body: JSON.stringify({ codeHash: probeHash }),
    });
    expect(afterWindow.status).toBe(404);
  });

  it("re-registers active pairing code automatically on relay restart/reconnect via PhoneRemoteService", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "crewbot-pair-lookup-reconn-"));
    cleanups.push(() => rm(dataDir, { recursive: true, force: true }));

    let relay: PhoneRelayServer | null = await startRelay();
    const relayPort = relay.port;

    const service = new PhoneRemoteService({
      dataDir,
      lanListenHost: "127.0.0.1",
      lanDisplayHost: "127.0.0.1",
      pushHeartbeatMs: 0,
      deviceSweepIntervalMs: 0,
    });
    cleanups.push(() => service.stop());

    await service.start();
    await service.saveConfig({
      relayUrl: relay.wsUrl,
      relaySecret: TEST_SECRET,
      lanEnabled: false,
      hostName: "Reconnect Desktop",
    });
    await service.setEnabled({ enabled: true });

    await vi.waitFor(async () => {
      const status = await service.getStatus();
      expect(status.relayState).toBe("connected");
    });

    const pairing = await service.startPairing();
    const codeHash = await shortCodeLookupHash(pairing.pairingCode);

    await vi.waitFor(async () => {
      const res = await fetch(`${relay?.url}${RELAY_PAIR_LOOKUP_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.51",
        },
        body: JSON.stringify({ codeHash }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.hostName).toBe("Reconnect Desktop");
      expect(Object.keys(data).sort()).toEqual(["expiresAt", "hostId", "hostName", "remoteStatic"]);
    });

    // Restart relay on the same port and trigger reconnect.
    await relay.close();
    servers.pop();
    relay = await startRelay({ port: relayPort });
    service.resume();

    await vi.waitFor(async () => {
      const res = await fetch(`${relay?.url}${RELAY_PAIR_LOOKUP_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.52",
        },
        body: JSON.stringify({ codeHash }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.hostName).toBe("Reconnect Desktop");
    });

    // Cancelling pairing clears lookup entry on the relay immediately.
    await service.cancelPairing();
    await vi.waitFor(async () => {
      const res = await fetch(`${relay?.url}${RELAY_PAIR_LOOKUP_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.53",
        },
        body: JSON.stringify({ codeHash }),
      });
      expect(res.status).toBe(404);
    });
  });
});
