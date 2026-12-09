import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPhoneRelayServer, type PhoneRelayServer, WEB_CLIENT_CSP } from "../src/index";

const TEST_SECRET = "test-static-host-secret";

function expectStrictSecurityHeaders(headers: Headers): void {
  expect(headers.get("content-security-policy")).toBe(WEB_CLIENT_CSP);
  expect(headers.get("referrer-policy")).toBe("no-referrer");
  expect(headers.get("x-content-type-options")).toBe("nosniff");
  expect(headers.get("x-frame-options")).toBe("DENY");
}

describe("crewbot-phone-relay static web client hosting & strict CSP", () => {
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

  async function createWebClientFixture(label: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), `crewbot-web-client-${label}-`));
    tempDirs.push(dir);
    await mkdir(join(dir, "assets"), { recursive: true });
    await writeFile(join(dir, "index.html"), `<!doctype html><html><body>${label}</body></html>`, "utf8");
    await writeFile(join(dir, "sw.js"), "// service worker", "utf8");
    await writeFile(join(dir, "manifest.webmanifest"), '{"name":"crew bot"}', "utf8");
    await writeFile(join(dir, "theme-init.js"), "document.documentElement.dataset.theme='dark';", "utf8");
    await writeFile(join(dir, "assets", "app-abc123.js"), "console.log('bundle');", "utf8");
    await writeFile(join(dir, "assets", "style-def456.css"), "body{margin:0}", "utf8");
    return dir;
  }

  it("applies strict CSP, security headers, asset-aware Cache-Control, and SPA fallback (excluding /api/* and /v1/*)", async () => {
    const dir = await createWebClientFixture("primary");
    const relay = await createPhoneRelayServer({
      host: "127.0.0.1",
      port: 0,
      authSecret: TEST_SECRET,
      pingIntervalMs: 0,
      pushHeartbeatMs: 0,
      webClientDir: dir,
    });
    servers.push(relay);

    for (const noCachePath of ["/", "/index.html", "/sw.js", "/manifest.webmanifest", "/theme-init.js", "/chat/a1"]) {
      const res = await fetch(`${relay.url}${noCachePath}`);
      expect(res.status).toBe(200);
      expectStrictSecurityHeaders(res.headers);
      expect(res.headers.get("cache-control")).toBe("no-cache");
    }

    const headRes = await fetch(`${relay.url}/`, { method: "HEAD" });
    expect(headRes.status).toBe(200);
    expectStrictSecurityHeaders(headRes.headers);
    expect(headRes.headers.get("cache-control")).toBe("no-cache");
    expect(await headRes.text()).toBe("");

    for (const assetPath of ["/assets/app-abc123.js", "/assets/style-def456.css"]) {
      const res = await fetch(`${relay.url}${assetPath}`);
      expect(res.status).toBe(200);
      expectStrictSecurityHeaders(res.headers);
      expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    }

    // Extensionless /api/* and /v1/* paths must NEVER fall back to index.html.
    for (const reservedPath of ["/api/unknown", "/api/phone-remote/unknown", "/v1/unknown"]) {
      const res = await fetch(`${relay.url}${reservedPath}`);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    }

    // Path traversal is blocked with 403/404.
    const traversal = await fetch(`${relay.url}/..%2f..%2fetc%2fpasswd`);
    expect([403, 404]).toContain(traversal.status);
    if (traversal.status === 403) {
      expectStrictSecurityHeaders(traversal.headers);
    }
  });

  it("prefers webClientDir over mobilePwaDir and stays backward-compatible with mobilePwaDir alone", async () => {
    const webDir = await createWebClientFixture("web-dir");
    const legacyDir = await createWebClientFixture("legacy-dir");

    const bothRelay = await createPhoneRelayServer({
      host: "127.0.0.1",
      port: 0,
      authSecret: TEST_SECRET,
      pingIntervalMs: 0,
      pushHeartbeatMs: 0,
      webClientDir: webDir,
      mobilePwaDir: legacyDir,
    });
    servers.push(bothRelay);
    const bothRoot = await fetch(`${bothRelay.url}/`);
    expect(bothRoot.status).toBe(200);
    expectStrictSecurityHeaders(bothRoot.headers);
    expect(await bothRoot.text()).toContain("web-dir");

    const legacyRelay = await createPhoneRelayServer({
      host: "127.0.0.1",
      port: 0,
      authSecret: TEST_SECRET,
      pingIntervalMs: 0,
      pushHeartbeatMs: 0,
      mobilePwaDir: legacyDir,
    });
    servers.push(legacyRelay);
    const legacyRoot = await fetch(`${legacyRelay.url}/`);
    expect(legacyRoot.status).toBe(200);
    expectStrictSecurityHeaders(legacyRoot.headers);
    expect(await legacyRoot.text()).toContain("legacy-dir");
  });
});
