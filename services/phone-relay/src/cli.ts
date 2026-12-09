import { createPhoneRelayServer } from "./relay-server";

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

async function main(): Promise<void> {
  const authSecret = (process.env.RELAY_AUTH_SECRET ?? "").trim();
  if (!authSecret) {
    process.stderr.write("ERROR: RELAY_AUTH_SECRET environment variable is required.\n");
    process.exit(1);
  }

  const webClientDir = process.env.WEB_CLIENT_DIR?.trim() || process.env.MOBILE_PWA_DIR?.trim() || null;

  const relay = await createPhoneRelayServer({
    host: process.env.HOST ?? "0.0.0.0",
    port: envInt("PORT", 8787),
    authSecret,
    nodeName: process.env.RELAY_NODE_NAME ?? "relay.zzyxiangnian.xyz",
    webClientDir,
    maxConnections: envInt("RELAY_MAX_CONNECTIONS", 20_000),
    maxHosts: envInt("RELAY_MAX_HOSTS", 2_000),
    maxTunnels: envInt("RELAY_MAX_TUNNELS", 10_000),
    maxTunnelsPerHost: envInt("RELAY_MAX_TUNNELS_PER_HOST", 16),
    unclaimedTunnelTimeoutMs: envInt("RELAY_UNCLAIMED_TIMEOUT_MS", 10_000),
    rateLimitPerMinute: envInt("RELAY_RATE_LIMIT_PER_MIN", 120),
    maxSocketsPerIp: envInt("RELAY_MAX_SOCKETS_PER_IP", 128),
    pingIntervalMs: envInt("RELAY_PING_INTERVAL_MS", 20_000),
    log: (line) => process.stdout.write(`[phone-relay] ${line}\n`),
  });

  process.stdout.write(`[phone-relay] listening on ${relay.host}:${relay.port} (health: ${relay.url}/healthz)\n`);

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.stdout.write(`[phone-relay] received ${signal}, broadcasting going_away and shutting down...\n`);
    void relay.close().finally(() => process.exit(0));
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

void main().catch((error) => {
  process.stderr.write(
    `[phone-relay] fatal startup error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
