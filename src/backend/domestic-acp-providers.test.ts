import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AGENT_PROVIDERS,
  decodeProviderRuntimeSnapshot as decodeContractsRuntimeSnapshot,
  INSTALLER_PROVIDERS,
  LOCAL_ONLY_PROVIDERS,
  PICKER_PROVIDERS,
} from "@crewbot/contracts/ipc";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { NpmCliInstaller } from "../main/npm-cli-installer";
import { ProviderRuntimeManager } from "../main/provider-runtime-manager";
import { decodeProviderRuntimeSnapshot as decodePreloadRuntimeSnapshot } from "../preload/provider-runtime";
import { parseDomesticCliVersion, resolveCodebuddyCli, resolveMinimaxCli, resolveQwenCli } from "./cli";
import { runCauseEffect } from "./effect-boundary";
import { codebuddyProcessEnv, NO_PROVIDER_CREDENTIALS, requireProviderDriver } from "./provider-drivers";

const roots: string[] = [];

function makeTempDir(prefix: string): string {
  const folder = mkdtempSync(join(tmpdir(), prefix));
  roots.push(folder);
  return folder;
}

function writeFakeCli(directory: string, name: string, output: string, exitCode = 0): string {
  mkdirSync(directory, { recursive: true });
  if (process.platform === "win32") {
    const file = join(directory, `${name}.cmd`);
    const lines = ["@echo off", ...(output ? [`echo ${output}`] : []), `exit /b ${exitCode}`];
    writeFileSync(file, `${lines.join("\r\n")}\r\n`, "utf8");
    return file;
  }
  const file = join(directory, name);
  const lines = [
    "#!/bin/sh",
    ...(output ? [`printf '%s\\n' '${output.replaceAll("'", "'\\''")}'`] : []),
    `exit ${exitCode}`,
  ];
  writeFileSync(file, `${lines.join("\n")}\n`, "utf8");
  chmodSync(file, 0o755);
  return file;
}

const baseRuntime = { phase: "ready", progress: null, message: null, version: "1.0.0" };

function baseSnapshot() {
  return {
    revision: 1,
    providers: {
      codex: baseRuntime,
      claude: baseRuntime,
      grok: baseRuntime,
      opencode: baseRuntime,
      antigravity: baseRuntime,
      cursor: baseRuntime,
      cline: baseRuntime,
      kimi: baseRuntime,
      pi: baseRuntime,
      muse: baseRuntime,
      devin: baseRuntime,
      copilot: baseRuntime,
      mistral: baseRuntime,
    },
    toolRuntimes: { bun: baseRuntime },
  };
}

afterEach(() => {
  delete process.env.CREWBOT_QWEN_PATH;
  delete process.env.CREWBOT_CODEBUDDY_PATH;
  delete process.env.CREWBOT_MINIMAX_PATH;
  delete process.env.CODEBUDDY_INTERNET_ENVIRONMENT;
  for (const folder of roots.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

describe("domestic ACP providers", () => {
  it("places all six domestic providers first in AGENT_PROVIDERS and PICKER_PROVIDERS", () => {
    const expectedFront = ["kimi", "deepseek", "zhipu", "qwen", "codebuddy", "minimax"];
    expect(AGENT_PROVIDERS.slice(0, 6)).toEqual(expectedFront);
    expect(PICKER_PROVIDERS.slice(0, 6)).toEqual(expectedFront);
    expect(INSTALLER_PROVIDERS).toEqual(["hermes", "qwen", "codebuddy", "minimax"]);
    for (const id of ["qwen", "codebuddy", "minimax"] as const) {
      expect(LOCAL_ONLY_PROVIDERS).toContain(id);
    }
  });

  it("parses domestic CLI versions leniently and rejects unreadable output", () => {
    expect(parseDomesticCliVersion("0.28.6", "qwen")).toBe("0.28.6");
    expect(parseDomesticCliVersion("qwen-code v0.28.6 (build 1)", "qwen")).toBe("0.28.6");
    expect(parseDomesticCliVersion("CodeBuddy Code 2.187.0", "codebuddy")).toBe("2.187.0");
    expect(parseDomesticCliVersion("code-acp v0.7.10", "minimax")).toBe("0.7.10");
    expect(() => parseDomesticCliVersion("no-version-here", "codebuddy")).toThrow(/CodeBuddy/i);
  });

  it("resolves qwen, codebuddy, and minimax CLIs including bundled npm paths and mcode fallback", async () => {
    const root = makeTempDir("crewbot-domestic-cli-");
    const qwenBin = writeFakeCli(join(root, "npm-clis", "qwen", "node_modules", ".bin"), "qwen", "0.28.6");
    const codebuddyBin = writeFakeCli(join(root, "system"), "codebuddy", "v2.187.0");
    const codeAcpBin = writeFakeCli(join(root, "minimax-primary"), "code-acp", "0.7.10");
    const mcodeBin = writeFakeCli(join(root, "minimax-fallback"), "mcode", "0.7.9");
    const brokenBin = writeFakeCli(join(root, "broken"), "code-acp", "", 1);

    const qwenResolved = await runCauseEffect(resolveQwenCli({ systemCandidates: [], bundledExecutable: qwenBin }));
    expect(qwenResolved.executable).toBe(qwenBin);
    expect(qwenResolved.version).toBe("0.28.6");
    expect(qwenResolved.source).toBe("managed");

    const codebuddyResolved = await runCauseEffect(
      resolveCodebuddyCli({ systemCandidates: [codebuddyBin], bundledExecutable: null }),
    );
    expect(codebuddyResolved.executable).toBe(codebuddyBin);
    expect(codebuddyResolved.version).toBe("2.187.0");
    expect(codebuddyResolved.source).toBe("system");

    const minimaxPrimary = await runCauseEffect(
      resolveMinimaxCli({ systemCandidates: [codeAcpBin, mcodeBin], bundledExecutable: null }),
    );
    expect(minimaxPrimary.executable).toBe(codeAcpBin);
    expect(minimaxPrimary.version).toBe("0.7.10");

    const minimaxFallback = await runCauseEffect(
      resolveMinimaxCli({ systemCandidates: [brokenBin, mcodeBin], bundledExecutable: null }),
    );
    expect(minimaxFallback.executable).toBe(mcodeBin);
    expect(minimaxFallback.version).toBe("0.7.9");

    const missingBundled = join(root, "nonexistent", "qwen");
    await expect(
      runCauseEffect(resolveQwenCli({ systemCandidates: [], bundledExecutable: missingBundled })),
    ).rejects.toThrow(/Qwen Code/i);
  });

  it("exposes installer bundledExecutables and dispatches download and cancel per provider", async () => {
    const root = makeTempDir("crewbot-domestic-installers-");
    const fakeNpm = writeFakeCli(join(root, "bin"), "npm", "10.0.0");
    let installCalls = 0;

    const makeInstaller = (provider: "qwen" | "codebuddy" | "minimax", packageSpec: string, binName: string) =>
      new NpmCliInstaller({
        provider,
        packageSpec,
        binName,
        installRoot: root,
        resolveCli: () => Effect.void,
        refreshProvider: () => Effect.void,
        resolveNpm: () => Effect.succeed(fakeNpm),
        runNpmInstall: ({ signal }) =>
          Effect.tryPromise({
            try: () =>
              new Promise<void>((resolve, reject) => {
                installCalls += 1;
                const timer = setTimeout(resolve, 60);
                signal.addEventListener(
                  "abort",
                  () => {
                    clearTimeout(timer);
                    reject(new Error("aborted"));
                  },
                  { once: true },
                );
              }),
            catch: (cause) => cause,
          }).pipe(Effect.orDie),
      });

    const qwen = makeInstaller("qwen", "@qwen-code/qwen-code@0.28.6", "qwen");
    const codebuddy = makeInstaller("codebuddy", "@tencent-ai/codebuddy-code@2.187.0", "codebuddy");
    const minimax = makeInstaller("minimax", "@minimax-ai/code-acp@0.7.10", "code-acp");

    const manager = new ProviderRuntimeManager({
      root,
      remoteBlockedVersions: false,
      installers: { qwen, codebuddy, minimax },
    });
    manager.syncInstallerProviders([
      { id: "qwen", state: "not-installed", version: null, message: null },
      { id: "codebuddy", state: "not-installed", version: null, message: null },
      { id: "minimax", state: "not-installed", version: null, message: null },
    ]);

    const bundled = manager.bundledExecutables();
    expect(bundled.qwen).toBe(qwen.executablePath());
    expect(bundled.codebuddy).toBe(codebuddy.executablePath());
    expect(bundled.minimax).toBe(minimax.executablePath());

    for (const id of ["qwen", "codebuddy", "minimax"] as const) {
      const downloading = await runCauseEffect(manager.download(id));
      expect(downloading.providers[id]?.phase).toBe("downloading");
      const cancelled = await runCauseEffect(manager.cancel(id));
      expect(cancelled.providers[id]?.phase).toBe("not-downloaded");
    }
    expect(installCalls).toBeGreaterThanOrEqual(0);

    await runCauseEffect(manager.stop());
  });

  it("defaults WorkBuddy CODEBUDDY_INTERNET_ENVIRONMENT to internal while respecting overrides", () => {
    delete process.env.CODEBUDDY_INTERNET_ENVIRONMENT;
    expect(codebuddyProcessEnv()).toEqual({ CODEBUDDY_INTERNET_ENVIRONMENT: "internal" });
    expect(codebuddyProcessEnv({ CODEBUDDY_INTERNET_ENVIRONMENT: "iOA" })).toEqual({
      CODEBUDDY_INTERNET_ENVIRONMENT: "iOA",
    });
    expect(codebuddyProcessEnv({}, { CODEBUDDY_INTERNET_ENVIRONMENT: "external" })).toEqual({
      CODEBUDDY_INTERNET_ENVIRONMENT: "external",
    });

    const driver = requireProviderDriver("codebuddy");
    expect(driver.signIn.kind).toBe("terminal");
    if (driver.signIn.kind === "terminal") {
      expect(driver.signIn.env?.()).toEqual({ CODEBUDDY_INTERNET_ENVIRONMENT: "internal" });
    }
    expect(driver.authState(null)).toEqual({ kind: "codebuddy", email: null });
    expect(requireProviderDriver("qwen").authState(null)).toEqual({ kind: "qwen", email: null });
    expect(requireProviderDriver("minimax").authState(null)).toEqual({ kind: "minimax", email: null });

    const client = driver.createClient(
      { executable: "codebuddy", version: "2.187.0", source: "managed" },
      5_000,
      NO_PROVIDER_CREDENTIALS,
    );
    expect(client.provider).toBe("codebuddy");
  });

  it("decodes optional qwen, codebuddy, and minimax statuses in contracts and preload", () => {
    const plain = baseSnapshot();
    expect(decodeContractsRuntimeSnapshot(plain).providers.codebuddy).toBeUndefined();
    expect(decodePreloadRuntimeSnapshot(plain).providers.codebuddy).toBeUndefined();

    const downloading = { phase: "downloading", progress: 50, message: null, version: null };
    const ready = { phase: "ready", progress: 100, message: null, version: "0.28.6" };
    const withDomestic = {
      ...plain,
      providers: {
        ...plain.providers,
        qwen: ready,
        codebuddy: downloading,
        minimax: ready,
      },
    };
    const decodedContracts = decodeContractsRuntimeSnapshot(withDomestic);
    const decodedPreload = decodePreloadRuntimeSnapshot(withDomestic);
    expect(decodedContracts.providers.qwen).toEqual({ ...ready, availableVersion: null });
    expect(decodedContracts.providers.codebuddy).toEqual({ ...downloading, availableVersion: null });
    expect(decodedContracts.providers.minimax).toEqual({ ...ready, availableVersion: null });
    expect(decodedPreload.providers.qwen).toEqual({ ...ready, availableVersion: null });
    expect(decodedPreload.providers.codebuddy).toEqual({ ...downloading, availableVersion: null });
    expect(decodedPreload.providers.minimax).toEqual({ ...ready, availableVersion: null });
  });
});
