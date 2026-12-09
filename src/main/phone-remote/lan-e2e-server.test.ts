import { createServer, type Server } from "node:http";
import {
  credentialHash,
  DUPLEX_FRAME_TYPE,
  derivePsk,
  dialPhoneSession,
  E2E_CLOSE,
  generateKeyPair,
  keyId,
  openDuplexStream,
  SessionClosedError,
  streamFetch,
} from "@crewbot/phone-e2e";
import { afterEach, describe, expect, it } from "vitest";
import { checkLanPlaintextHttpRoute, createNodeWebSocketConstructor, LanE2eServer } from "./lan-e2e-server";

interface RunningLanTestHarness {
  readonly httpUrl: string;
  readonly wsUrl: string;
  readonly lanE2e: LanE2eServer;
  close(): Promise<void>;
}

const activeHarnesses: RunningLanTestHarness[] = [];

afterEach(async () => {
  while (activeHarnesses.length > 0) {
    const next = activeHarnesses.pop();
    if (next) await next.close();
  }
});

async function startLanHarness(lanE2e: LanE2eServer): Promise<RunningLanTestHarness> {
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const guardResponse = checkLanPlaintextHttpRoute(req.method ?? "GET", url.pathname);
    if (guardResponse) {
      const text = await guardResponse.text();
      res.writeHead(guardResponse.status, {
        "content-type": guardResponse.headers.get("content-type") ?? "application/json",
      });
      res.end(text);
      return;
    }
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end("allowed-lan-surface");
  });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (lanE2e.handlesUpgrade(url)) {
      lanE2e.handleUpgrade(req, socket, head, url);
      return;
    }
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected bound TCP address for LAN E2E harness");
  }
  const { port } = address;
  const harness: RunningLanTestHarness = {
    httpUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/v1/e2e`,
    lanE2e,
    async close() {
      await lanE2e.stop();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  activeHarnesses.push(harness);
  return harness;
}

describe("LanE2eServer WS /v1/e2e Noise IKpsk2 direct transport", () => {
  it("completes Node client direct WS /v1/e2e Noise IKpsk2 handshake, multiplexes HTTP + Duplex streams, and revokes via GoAway(3)", async () => {
    const hostStatic = await generateKeyPair();
    const tid = await keyId(hostStatic.publicKey);
    const deviceToken = "crewbot_dev_lan_direct_token_01";
    const psk = await derivePsk(await credentialHash(deviceToken), tid);

    const authenticatedPeers: string[] = [];
    const lanE2e = new LanE2eServer({
      staticKey: hostStatic,
      candidates: () => [{ id: { kind: "device", deviceId: "dev-lan-1" }, psk }],
      onAuthenticated: (peer) => {
        if (peer.kind === "device") authenticatedPeers.push(peer.deviceId);
      },
      onHttp: async (req, peer) =>
        new Response(
          JSON.stringify({
            ok: true,
            path: req.path,
            peer,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      onDuplex: async (path, stream) => {
        const first = await stream.receive();
        if (first?.type === DUPLEX_FRAME_TYPE.json) {
          await stream.sendJson({ echoedPath: path, payload: first.json });
        }
        stream.close();
      },
    });

    const harness = await startLanHarness(lanE2e);

    // 1. Plaintext HTTP business & pairing routes on LAN are rejected with 426, while /healthz succeeds.
    const healthRes = await fetch(`${harness.httpUrl}/healthz`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true });

    const plaintextPairRes = await fetch(`${harness.httpUrl}/api/phone-remote/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ shortCode: "ABC234" }),
    });
    expect(plaintextPairRes.status).toBe(426);

    const plaintextAgentsRes = await fetch(`${harness.httpUrl}/v1/agents`);
    expect(plaintextAgentsRes.status).toBe(426);

    // 2. Direct Node client dials WS /v1/e2e with CREWBOT_E2E_PROTOCOL and completes Noise IKpsk2.
    const WS = createNodeWebSocketConstructor();
    let observedGoAway: number | null = null;
    const phoneSession = await dialPhoneSession({
      url: harness.wsUrl,
      remoteStatic: hostStatic.publicKey,
      psk,
      WebSocketImpl: WS,
      onGoAway: (code) => {
        observedGoAway = code;
      },
    });

    expect(authenticatedPeers).toEqual(["dev-lan-1"]);
    expect(lanE2e.activeSessionCount()).toBe(1);
    expect([...lanE2e.activeDeviceIds()]).toEqual(["dev-lan-1"]);

    // 3. HTTP-over-Yamux works over direct LAN session.
    const apiRes = await streamFetch(() => phoneSession.open(), {
      method: "GET",
      path: "/v1/agents",
    });
    expect(apiRes.status).toBe(200);
    expect(await apiRes.json()).toEqual({
      ok: true,
      path: "/v1/agents",
      peer: { kind: "device", deviceId: "dev-lan-1" },
    });

    // 4. Full-duplex CREWBOT-DUPLEX/1 stream works on the same LAN session.
    const duplex = await openDuplexStream(() => phoneSession.open(), "/api/phone-remote/voice/transcribe");
    await duplex.sendJson({ hello: "direct-lan" });
    const reply = await duplex.receive();
    expect(reply).toMatchObject({
      type: DUPLEX_FRAME_TYPE.json,
      json: {
        echoedPath: "/api/phone-remote/voice/transcribe",
        payload: { hello: "direct-lan" },
      },
    });
    duplex.close();

    // 5. Revoking the device sends encrypted Yamux GoAway(3) and closes with 4001.
    await lanE2e.revokeDeviceSessions(new Set(["dev-lan-1"]));
    const closeCode = await phoneSession.closed;
    expect(observedGoAway).toBe(3);
    expect(phoneSession.removed).toBe(true);
    expect(closeCode).toBe(E2E_CLOSE.rejected);
    expect(lanE2e.activeSessionCount()).toBe(0);
    expect(lanE2e.activeDeviceIds().size).toBe(0);
  });

  it("rejects wrong PSK and missing crewbot-e2e.v1 subprotocol on WS /v1/e2e", async () => {
    const hostStatic = await generateKeyPair();
    const validPsk = new Uint8Array(32).fill(0x11);
    const wrongPsk = new Uint8Array(32).fill(0x22);

    const lanE2e = new LanE2eServer({
      staticKey: hostStatic,
      candidates: () => [{ id: { kind: "device", deviceId: "dev-1" }, psk: validPsk }],
      onHttp: async () => new Response("ok"),
      onDuplex: async (_path, stream) => stream.close(),
    });
    const harness = await startLanHarness(lanE2e);
    const WS = createNodeWebSocketConstructor();

    await expect(
      dialPhoneSession({
        url: harness.wsUrl,
        remoteStatic: hostStatic.publicKey,
        psk: wrongPsk,
        WebSocketImpl: WS,
      }),
    ).rejects.toBeInstanceOf(SessionClosedError);

    // Subprotocol omission is rejected during HTTP upgrade before Noise handshake starts.
    const bareWsClosed = new Promise<number>((resolve) => {
      const raw = new WS(harness.wsUrl);
      raw.onclose = (ev) => resolve(ev.code);
      raw.onerror = () => undefined;
    });
    const code = await bareWsClosed;
    expect(code).not.toBe(1000);
  });
});
