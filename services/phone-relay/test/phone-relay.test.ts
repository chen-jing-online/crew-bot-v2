import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  b64u,
  CREWBOT_RELAY_SUBPROTOCOL,
  credentialHash,
  deriveAdmission,
  deriveAdmissionHash,
  derivePsk,
  E2E_CLOSE,
  generateHostId,
  generatePersistentKeyPair,
  keyId,
  RelayHostClient,
  RelayLink,
  serveHttpStream,
  testRelayConnection,
} from "@crewbot/phone-e2e";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPhoneRelayServer, type PhoneRelayServer } from "../src/index";

const TEST_SECRET = "test-relay-secret-zzyxiangnian";

describe("crewbot-phone-relay server", () => {
  const servers: PhoneRelayServer[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const srv = servers.pop();
      if (srv) await srv.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  async function startRelay(
    overrides: Partial<Parameters<typeof createPhoneRelayServer>[0]> = {},
  ): Promise<PhoneRelayServer> {
    const relay = await createPhoneRelayServer({
      host: "127.0.0.1",
      port: 0,
      authSecret: TEST_SECRET,
      nodeName: "relay-test-node",
      pingIntervalMs: 0,
      ...overrides,
    });
    servers.push(relay);
    return relay;
  }

  it("answers /healthz, validates testRelayConnection probe without displacing live hosts, and rejects bad secret", async () => {
    const relay = await startRelay();
    const healthRes = await fetch(`${relay.url}/healthz`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({
      ok: true,
      service: "crewbot-phone-relay",
      node: "relay-test-node",
      hosts: 0,
      tunnels: 0,
    });

    const hostId = generateHostId();
    const { keyPair } = await generatePersistentKeyPair();
    const hostClient = new RelayHostClient<string>({
      relayUrl: relay.wsUrl,
      relaySecret: TEST_SECRET,
      hostId,
      staticKey: keyPair,
      admissionSet: () => [],
      candidates: () => [],
      onStream: () => undefined,
    });
    hostClient.start();
    await vi.waitFor(() => expect(hostClient.state).toBe("connected"));
    expect(relay.stats().hosts).toBe(1);

    // Probe with the SAME hostId succeeds and does NOT kick the active desktop host
    const okProbe = await testRelayConnection({
      relayUrl: relay.wsUrl,
      relaySecret: TEST_SECRET,
      hostId: b64u(hostId),
    });
    expect(okProbe.ok).toBe(true);
    expect(okProbe.node).toBe("relay-test-node");
    expect(typeof okProbe.latencyMs).toBe("number");
    expect(hostClient.state).toBe("connected");
    expect(relay.stats().hosts).toBe(1);

    // Bad secret fails cleanly with auth error
    const badProbe = await testRelayConnection({
      relayUrl: relay.wsUrl,
      relaySecret: "wrong-secret",
    });
    expect(badProbe.ok).toBe(false);
    expect(badProbe.error).toContain("Authentication failed");

    hostClient.stop();
    await vi.waitFor(() => expect(relay.stats().hosts).toBe(0));
  });

  it("blindly splices Noise IKpsk2 + Yamux HTTP & SSE traffic and enforces admission revocation + GoAway(3)", async () => {
    const relay = await startRelay();
    const hostId = generateHostId();
    const { keyPair } = await generatePersistentKeyPair();
    const deviceToken = "crewbot_dev_relay_test_device_token";
    const credHash = await credentialHash(deviceToken);
    const psk = await derivePsk(credHash, await keyId(keyPair.publicKey));
    const adm = await deriveAdmission(credHash, hostId);
    const admHash = await deriveAdmissionHash(adm);

    let admitted = [admHash];
    const activeSessions = new Set<
      Parameters<NonNullable<ConstructorParameters<typeof RelayHostClient<string>>[0]["onSession"]>>[0]
    >();

    const hostClient = new RelayHostClient<string>({
      relayUrl: relay.wsUrl,
      relaySecret: TEST_SECRET,
      hostId,
      staticKey: keyPair,
      admissionSet: () => admitted,
      candidates: () => (admitted.length > 0 ? [{ id: "phone-1", psk }] : []),
      onSession: (session) => {
        activeSessions.add(session);
        void session.closed.then(() => activeSessions.delete(session));
      },
      onStream: (stream, peerId) => {
        void serveHttpStream(stream, async (req) => {
          if (req.path === "/api/phone-remote/ping") {
            return new Response(JSON.stringify({ ok: true, peerId }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (req.path === "/api/phone-remote/events") {
            const body = new ReadableStream<Uint8Array>({
              start(controller) {
                const enc = new TextEncoder();
                controller.enqueue(enc.encode('data: {"type":"hello","seq":1}\n\n'));
                controller.enqueue(enc.encode('data: {"type":"delta","seq":2}\n\n'));
                controller.close();
              },
            });
            return new Response(body, {
              status: 200,
              headers: { "content-type": "text/event-stream; charset=utf-8" },
            });
          }
          return new Response("not found", { status: 404 });
        });
      },
    });

    hostClient.start();
    await vi.waitFor(() => expect(hostClient.state).toBe("connected"));

    const link = new RelayLink({
      relayUrl: relay.wsUrl,
      hostId: b64u(hostId),
      remoteStatic: b64u(keyPair.publicKey),
      token: deviceToken,
      autoReconnect: false,
    });

    await link.connect();
    expect(link.state).toBe("connected");
    expect(relay.stats().tunnels).toBe(1);

    const pingRes = await link.fetch("/api/phone-remote/ping");
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toEqual({ ok: true, peerId: "phone-1" });

    const sseRes = await link.fetch("/api/phone-remote/events");
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    expect(await sseRes.text()).toBe('data: {"type":"hello","seq":1}\n\ndata: {"type":"delta","seq":2}\n\n');

    // Revoke live session: send encrypted GoAway(3) first so the phone receives authenticated
    // revocation before the relay tears down the tunnel via admission-set removal.
    admitted = [];
    const closingSessions = [...activeSessions].map((session) => {
      session.revoke();
      return session.closed;
    });
    await Promise.all(closingSessions);
    hostClient.refreshAdmission(true);

    await vi.waitFor(() => expect(link.state).toBe("revoked"));
    await expect(link.fetch("/api/phone-remote/ping")).rejects.toThrow(/revoked/i);

    // Subsequent phone dial with revoked admission gets 4404 from relay
    const secondLink = new RelayLink({
      relayUrl: relay.wsUrl,
      hostId: b64u(hostId),
      remoteStatic: b64u(keyPair.publicKey),
      token: deviceToken,
      autoReconnect: false,
    });
    await expect(secondLink.connect()).rejects.toThrow(/4404/);

    hostClient.stop();
    link.close();
    secondLink.close();
  });

  it("enforces unclaimed tunnel timeout (4408), per-IP rate limiting (4429), and broadcasts going_away on shutdown", async () => {
    const relay = await startRelay({
      unclaimedTunnelTimeoutMs: 80,
      rateLimitPerMinute: 4,
    });
    const hostId = b64u(generateHostId());
    const adm = new Uint8Array(32).fill(5);
    const admHash = await deriveAdmissionHash(adm);

    // Raw host control socket that registers + admits, but intentionally ignores `open`
    const hostWs = new WebSocket(`${relay.wsUrl}/v1/host`, [CREWBOT_RELAY_SUBPROTOCOL]);
    const goingAwaySeen = new Promise<boolean>((resolve) => {
      hostWs.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        const msg = JSON.parse(event.data);
        if (msg.t === "going_away") resolve(true);
      };
    });
    await new Promise<void>((resolve) => {
      hostWs.onopen = () => {
        hostWs.send(JSON.stringify({ t: "auth", v: 1, hostId, secret: TEST_SECRET }));
        resolve();
      };
    });
    await vi.waitFor(() => expect(relay.stats().hosts).toBe(1));
    hostWs.send(JSON.stringify({ t: "admit", set: [admHash] }));

    // Phone connects -> host doesn't open data socket -> relay closes with 4408
    const phoneWs = new WebSocket(`${relay.wsUrl}/v1/phone`, [CREWBOT_RELAY_SUBPROTOCOL]);
    const phoneClosed = new Promise<number>((resolve) => {
      phoneWs.onclose = (event) => resolve(event.code);
    });
    phoneWs.onopen = () => {
      phoneWs.send(JSON.stringify({ t: "phone", v: 1, hid: hostId, adm: b64u(adm) }));
    };
    expect(await phoneClosed).toBe(E2E_CLOSE.relayTimeout);

    // Exhaust per-IP rate limit (4 per minute -> 5th connection gets 4429)
    const codes: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const ws = new WebSocket(`${relay.wsUrl}/v1/phone`, [CREWBOT_RELAY_SUBPROTOCOL]);
      const code = await new Promise<number>((resolve) => {
        ws.onopen = () =>
          ws.send(JSON.stringify({ t: "phone", v: 1, hid: hostId, adm: b64u(new Uint8Array(32).fill(9)) }));
        ws.onclose = (ev) => resolve(ev.code);
      });
      codes.push(code);
    }
    expect(codes).toContain(E2E_CLOSE.relayRateLimited);

    // Graceful shutdown broadcasts going_away
    await relay.close();
    expect(await goingAwaySeen).toBe(true);
  });

  it("serves static mobile PWA assets with SPA fallback and blocks path traversal", async () => {
    const dir = await mkdtemp(join(tmpdir(), "crewbot-relay-pwa-"));
    tempDirs.push(dir);
    await writeFile(join(dir, "index.html"), "<!doctype html><html><body>crew bot mobile</body></html>", "utf8");
    await writeFile(join(dir, "app.js"), "console.log('ok');", "utf8");

    const relay = await startRelay({ mobilePwaDir: dir });

    const rootRes = await fetch(`${relay.url}/`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get("content-type")).toContain("text/html");
    expect(await rootRes.text()).toContain("crew bot mobile");

    const assetRes = await fetch(`${relay.url}/app.js`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("content-type")).toContain("application/javascript");

    // SPA client-side route falls back to index.html
    const spaRes = await fetch(`${relay.url}/chat/agent-1`);
    expect(spaRes.status).toBe(200);
    expect(await spaRes.text()).toContain("crew bot mobile");

    // Missing file with extension returns 404
    const missingRes = await fetch(`${relay.url}/missing.js`);
    expect(missingRes.status).toBe(404);

    // Path traversal blocked (403 or 404)
    const traversalRes = await fetch(`${relay.url}/..%2f..%2fetc%2fpasswd`);
    expect([403, 404]).toContain(traversalRes.status);
  });
});
