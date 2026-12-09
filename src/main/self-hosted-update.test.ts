// @vitest-environment node

import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { UpdateStatus } from "@crewbot/contracts/ipc";
import { isDynamicRecord } from "@crewbot/contracts/runtime-values";
import { Effect } from "effect";
import type { ProgressInfo, UpdateInfo } from "electron-updater";
import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  formatManualUploadCommands,
  parsePublishArgs,
  verifyPublishedRemoteFeed,
  verifyWindowsUpdateArtifacts,
} from "../../scripts/publish-win-update";
import {
  DEFAULT_SELF_HOSTED_WIN_UPDATE_URL,
  parseSelfHostedAppUpdateYml,
  resolveSelfHostedUpdateConfig,
  validateSelfHostedUpdateUrl,
} from "./self-hosted-update";
import { type UpdateAdapter, type UpdateCheckOutcome, UpdateService } from "./update-service";

const repoRoot = resolve(import.meta.dirname, "../..");
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

interface MockAdapterEvents {
  "checking-for-update": [];
  "update-available": [info: UpdateInfo];
  "update-not-available": [info: UpdateInfo];
  "download-progress": [progress: ProgressInfo];
  "update-downloaded": [info: UpdateInfo];
  error: [error: Error];
}

class MockGenericUpdateAdapter extends EventEmitter<MockAdapterEvents> implements UpdateAdapter {
  allowPrerelease = false;
  autoDownload = false;
  autoInstallOnAppQuit = false;
  readonly feedHistory: Array<{ provider: "generic"; url: string }> = [];
  readonly #nextVersion: string;

  constructor(nextVersion: string) {
    super();
    this.#nextVersion = nextVersion;
  }

  setFeedURL(options: { provider: "generic"; url: string }): void {
    this.feedHistory.push(options);
  }

  async checkForUpdates(): Promise<UpdateCheckOutcome | null> {
    return {
      isUpdateAvailable: true,
      updateInfo: { version: this.#nextVersion },
      cancellationToken: { cancelled: false, cancel: () => undefined },
    };
  }

  async downloadUpdate(): Promise<unknown> {
    const progress: ProgressInfo = {
      total: 1000,
      delta: 450,
      transferred: 450,
      percent: 45,
      bytesPerSecond: 1000,
    };
    this.emit("download-progress", progress);
    const info: UpdateInfo = {
      version: this.#nextVersion,
      files: [],
      path: `crew-bot-${this.#nextVersion}-x64.exe`,
      sha512: "mock-sha512",
      releaseDate: "2026-12-03T00:00:00.000Z",
    };
    this.emit("update-downloaded", info);
    return [`crew-bot-${this.#nextVersion}-x64.exe`];
  }

  quitAndInstall(): void {}
}

describe("UPD-1 electron-builder.yml Windows generic update feed config", () => {
  it("configures win.publish generic HTTPS feed without publisherName and preserves appId", () => {
    const raw = readFileSync(resolve(repoRoot, "electron-builder.yml"), "utf8");
    const parsed = parseYaml(raw);
    if (!isDynamicRecord(parsed)) throw new Error("electron-builder.yml must parse as an object");

    expect(parsed.appId).toBe("xyz.zzyxiangnian.crewbot");
    expect(parsed.productName).toBe("crew bot");
    expect(parsed.publish).toBeUndefined();

    const win = parsed.win;
    if (!isDynamicRecord(win)) throw new Error("electron-builder.yml must define win section");
    expect(win.publisherName).toBeUndefined();
    expect(Array.isArray(win.publish)).toBe(true);
    if (Array.isArray(win.publish)) {
      expect(win.publish).toContainEqual({
        provider: "generic",
        url: DEFAULT_SELF_HOSTED_WIN_UPDATE_URL,
      });
    }
  });
});

describe("UPD-1 self-hosted update feed URL and app-update.yml validation", () => {
  it("allows the self-hosted HTTPS generic URL and normalizes trailing slashes", () => {
    expect(validateSelfHostedUpdateUrl("https://zzyxiangnian.xyz/updates/win", {})).toBe(
      "https://zzyxiangnian.xyz/updates/win",
    );
    expect(validateSelfHostedUpdateUrl("  https://zzyxiangnian.xyz/updates/win///  ", {})).toBe(
      "https://zzyxiangnian.xyz/updates/win",
    );
  });

  it("rejects invalid schemes, credentials in URLs, and plaintext external HTTP", () => {
    const blockedUrls = [
      "https://user:pass@example.com/updates/win",
      "http://zzyxiangnian.xyz/updates/win",
      "http://example.com/updates/win",
      "file:///C:/updates/win",
      "not-a-url",
      "",
    ];
    for (const candidate of blockedUrls) {
      expect(validateSelfHostedUpdateUrl(candidate, {})).toBeNull();
    }
  });

  it("allows http://127.0.0.1 and http://localhost only when CREWBOT_ALLOW_LOCALHOST_UPDATE_HTTP=1", () => {
    expect(validateSelfHostedUpdateUrl("http://127.0.0.1:4123/updates/win/", {})).toBeNull();
    expect(validateSelfHostedUpdateUrl("http://localhost:4123/updates/win/", {})).toBeNull();

    const localEnv = { CREWBOT_ALLOW_LOCALHOST_UPDATE_HTTP: "1" };
    expect(validateSelfHostedUpdateUrl("http://127.0.0.1:4123/updates/win/", localEnv)).toBe(
      "http://127.0.0.1:4123/updates/win",
    );
    expect(validateSelfHostedUpdateUrl("http://localhost:4123/updates/win", localEnv)).toBe(
      "http://localhost:4123/updates/win",
    );
    expect(validateSelfHostedUpdateUrl("http://zzyxiangnian.xyz/updates/win", localEnv)).toBeNull();
  });

  it("parses only generic self-hosted app-update.yml and rejects github or plaintext HTTP hosts", () => {
    expect(
      parseSelfHostedAppUpdateYml(
        `provider: generic\nurl: ${DEFAULT_SELF_HOSTED_WIN_UPDATE_URL}/\nupdaterCacheDirName: crew-bot-updater\n`,
        {},
      ),
    ).toEqual({
      provider: "generic",
      url: DEFAULT_SELF_HOSTED_WIN_UPDATE_URL,
    });

    expect(parseSelfHostedAppUpdateYml("provider: github\nowner: example\nrepo: app\n", {})).toBeNull();
    expect(parseSelfHostedAppUpdateYml("provider: generic\nurl: http://zzyxiangnian.xyz/updates/win\n", {})).toBeNull();
  });

  it("prioritizes valid CREWBOT_UPDATE_FEED_URL overrides over app-update.yml and rejects missing/invalid files", () => {
    const dir = createTempDir("upd1-config-");
    const ymlPath = join(dir, "app-update.yml");
    writeFileSync(ymlPath, "provider: generic\nurl: https://zzyxiangnian.xyz/updates/win\n", "utf8");

    expect(resolveSelfHostedUpdateConfig(ymlPath, {})).toEqual({
      provider: "generic",
      url: "https://zzyxiangnian.xyz/updates/win",
      overrideFeedUrl: false,
    });

    expect(
      resolveSelfHostedUpdateConfig(ymlPath, {
        CREWBOT_UPDATE_FEED_URL: "https://mirror.zzyxiangnian.xyz/updates/win/",
      }),
    ).toEqual({
      provider: "generic",
      url: "https://mirror.zzyxiangnian.xyz/updates/win",
      overrideFeedUrl: true,
    });

    expect(
      resolveSelfHostedUpdateConfig(join(dir, "missing-app-update.yml"), {
        CREWBOT_UPDATE_FEED_URL: "http://127.0.0.1:4199/win/",
        CREWBOT_ALLOW_LOCALHOST_UPDATE_HTTP: "1",
      }),
    ).toEqual({
      provider: "generic",
      url: "http://127.0.0.1:4199/win",
      overrideFeedUrl: true,
    });

    // Disallowed override falls back to valid packaged app-update.yml.
    expect(
      resolveSelfHostedUpdateConfig(ymlPath, {
        CREWBOT_UPDATE_FEED_URL: "http://example.com/updates/win",
      }),
    ).toEqual({
      provider: "generic",
      url: "https://zzyxiangnian.xyz/updates/win",
      overrideFeedUrl: false,
    });

    // Missing file without valid override returns null.
    expect(resolveSelfHostedUpdateConfig(join(dir, "missing-app-update.yml"), {})).toBeNull();
  });
});

describe("UPD-1 UpdateService generic feed state machine", () => {
  it("transitions cleanly through idle -> checking -> available -> downloading -> ready", async () => {
    const adapter = new MockGenericUpdateAdapter("0.70.0");
    adapter.setFeedURL({ provider: "generic", url: DEFAULT_SELF_HOSTED_WIN_UPDATE_URL });

    const service = new UpdateService(adapter, {
      currentVersion: "0.69.0",
      enabled: true,
      autoDownload: false,
      beforeInstall: async () => undefined,
    });

    const transitions: UpdateStatus["phase"][] = [service.getStatus().phase];
    service.on("status", (next) => {
      if (transitions.at(-1) !== next.phase) {
        transitions.push(next.phase);
      }
    });

    service.start(false);
    const checked = await Effect.runPromise(service.checkForUpdates());
    expect(checked.phase).toBe("available");
    expect(checked.availableVersion).toBe("0.70.0");

    const downloaded = await Effect.runPromise(service.downloadUpdate());
    expect(downloaded.phase).toBe("ready");
    expect(downloaded.availableVersion).toBe("0.70.0");
    expect(downloaded.progress).toBe(100);

    expect(transitions).toEqual(["idle", "checking", "available", "downloading", "ready"]);
    expect(adapter.feedHistory).toEqual([{ provider: "generic", url: DEFAULT_SELF_HOSTED_WIN_UPDATE_URL }]);

    await Effect.runPromise(service.stop());
  });
});

describe("UPD-1 publish-win-update artifact and remote feed verification", () => {
  it("verifies local dist artifacts, formats atomic upload commands, and validates remote HTTP 200/206", async () => {
    const dir = createTempDir("upd1-publish-");
    const distDir = join(dir, "dist");
    const pkgPath = join(dir, "package.json");
    const version = "0.69.1";
    const exeName = `crew-bot-${version}-x64.exe`;
    const blockmapName = `${exeName}.blockmap`;
    const exeBytes = Buffer.from("MZ-fake-windows-installer-payload-for-sha512-verification", "utf8");
    const sha512 = createHash("sha512").update(exeBytes).digest("base64");

    writeFileSync(pkgPath, JSON.stringify({ version }), "utf8");
    const latestYaml = [
      `version: ${version}`,
      "files:",
      `  - url: ${exeName}`,
      `    sha512: ${sha512}`,
      `    size: ${exeBytes.length}`,
      `path: ${exeName}`,
      `sha512: ${sha512}`,
      "releaseDate: '2026-12-03T00:00:00.000Z'",
      "",
    ].join("\n");

    const { mkdirSync } = await import("node:fs");
    mkdirSync(distDir, { recursive: true });
    writeFileSync(join(distDir, exeName), exeBytes);
    writeFileSync(join(distDir, blockmapName), Buffer.from("blockmap", "utf8"));
    writeFileSync(join(distDir, "latest.yml"), latestYaml, "utf8");

    const parsedArgs = parsePublishArgs(["--dry-run"], {});
    expect(parsedArgs.upload).toBe(false);
    expect(parsedArgs.url).toBe(DEFAULT_SELF_HOSTED_WIN_UPDATE_URL);

    const verified = await verifyWindowsUpdateArtifacts({ packageJsonPath: pkgPath, distDir });
    expect(verified.version).toBe(version);
    expect(verified.sha512).toBe(sha512);
    expect(verified.size).toBe(exeBytes.length);

    const commands = formatManualUploadCommands(verified, parsedArgs);
    expect(commands[0]).toContain(exeName);
    expect(commands[0]).toContain(blockmapName);
    expect(commands[1]).toContain("latest.yml.tmp");
    expect(commands[2]).toContain("chmod 644");
    expect(commands[2]).toContain("mv -f");

    const mockFetch: typeof fetch = Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        const requestUrl = String(input);
        if (requestUrl.endsWith("/latest.yml")) {
          return new Response(latestYaml, {
            status: 200,
            headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
          });
        }
        const headers = new Headers(init?.headers);
        if (requestUrl.endsWith(`/${exeName}`) && headers.get("Range") === "bytes=0-15") {
          return new Response(exeBytes.subarray(0, 16), {
            status: 206,
            headers: { "Content-Range": `bytes 0-15/${exeBytes.length}` },
          });
        }
        return new Response("Not Found", { status: 404 });
      },
      { preconnect: globalThis.fetch.preconnect },
    );

    const remote = await verifyPublishedRemoteFeed({
      url: DEFAULT_SELF_HOSTED_WIN_UPDATE_URL,
      expectedVersion: version,
      expectedSha512: sha512,
      exeFileName: exeName,
      fetchImpl: mockFetch,
    });
    expect(remote.cacheControl).toContain("no-cache");
    expect(remote.contentRange).toContain("bytes 0-15/");
  });
});
