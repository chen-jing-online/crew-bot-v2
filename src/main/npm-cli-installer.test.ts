// @vitest-environment node

import { access, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentProviderStatus, InstallerProviderId, ProviderRuntimeStatus } from "@crewbot/contracts/ipc";
import { sourceText } from "@crewbot/i18n/source";
import { Deferred, Effect, Exit } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { runCauseEffect } from "../backend/effect-boundary";
import { installedNpmCliExecutable, NpmCliInstaller, npmCliProviderDir } from "./npm-cli-installer";
import type { ProviderCliInstaller } from "./provider-cli-installer";
import { type ProviderRuntimeFailure, runtimeIO } from "./provider-runtime-effects";
import { ProviderRuntimeManager } from "./provider-runtime-manager";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function makeTempRoot(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function makeFakePackageFiles(
  cwd: string,
  options: { packageName: string; binField: string | Record<string, string>; binShim: string },
) {
  return async () => {
    const pkgDir = join(cwd, "node_modules", ...options.packageName.split("/"));
    const binDir = join(cwd, "node_modules", ".bin");
    await mkdir(pkgDir, { recursive: true });
    await mkdir(binDir, { recursive: true });
    await writeFile(
      join(pkgDir, "package.json"),
      JSON.stringify({ name: options.packageName, version: "1.0.0", bin: options.binField }),
    );
    await writeFile(join(binDir, options.binShim), "#!/usr/bin/env node\n");
  };
}

describe("NpmCliInstaller", () => {
  it("resolves cross-platform private executable paths", () => {
    const root = join("C:", "runtimes");
    expect(installedNpmCliExecutable(root, "hermes", "hermes", "win32")).toBe(
      join(npmCliProviderDir(root, "hermes"), "node_modules", ".bin", "hermes.cmd"),
    );
    expect(installedNpmCliExecutable(root, "hermes", "hermes", "darwin")).toBe(
      join(npmCliProviderDir(root, "hermes"), "node_modules", ".bin", "hermes"),
    );
    expect(installedNpmCliExecutable(root, "hermes", "hermes", "linux")).toBe(
      join(npmCliProviderDir(root, "hermes"), "node_modules", ".bin", "hermes"),
    );
  });

  it("transitions not-downloaded -> downloading -> finishing -> ready across platforms", async () => {
    const root = await makeTempRoot("crewbot-npm-installer-");
    const phases: Array<ProviderRuntimeStatus["phase"] | undefined> = [];
    let resolvedExecutable = false;

    const installer = new NpmCliInstaller({
      provider: "hermes",
      packageSpec: "@example/cli@1.2.3",
      binName: "example-cli",
      installRoot: root,
      platform: "win32",
      resolveNpm: () => Effect.succeed("C:\\Program Files\\nodejs\\npm.cmd"),
      runNpmInstall: ({ cwd, args }) =>
        Effect.gen(function* () {
          expect(args).toContain("--prefix");
          expect(args).toContain("--omit=dev");
          expect(args).toContain("--save-exact");
          expect(args).toContain("@example/cli@1.2.3");
          yield* runtimeIO(
            makeFakePackageFiles(cwd, {
              packageName: "@example/cli",
              binField: { "example-cli": "bin/cli.js" },
              binShim: "example-cli.cmd",
            }),
          );
        }),
      resolveCli: () =>
        Effect.sync(() => {
          if (!resolvedExecutable) throw new Error("not installed");
          return { executable: installedNpmCliExecutable(root, "hermes", "example-cli", "win32"), version: "1.2.3" };
        }),
      refreshProvider: () =>
        Effect.sync(() => {
          resolvedExecutable = true;
          installer.setProvider({ id: "hermes", state: "sign-in-required", version: "1.2.3", message: null });
        }),
    });
    cleanups.push(() => runCauseEffect(installer.stop()));

    installer.on("status", () => {
      phases.push(installer.status()?.phase);
    });
    installer.setProvider({ id: "hermes", state: "not-installed", version: null, message: null });
    expect(installer.status()?.phase).toBe("not-downloaded");

    await runCauseEffect(installer.install());
    await new Promise<void>((resolveReady) => {
      if (installer.status()?.phase === "ready") {
        resolveReady();
        return;
      }
      installer.on("status", () => {
        if (installer.status()?.phase === "ready") resolveReady();
      });
    });

    expect(phases).toContain("downloading");
    expect(phases).toContain("finishing");
    expect(installer.status()).toEqual({ phase: "ready", progress: 100, message: null, version: "1.2.3" });
    await expect(access(installedNpmCliExecutable(root, "hermes", "example-cli", "win32"))).resolves.toBeUndefined();
  });

  it("reports ready immediately and skips install when system CLI is already installed", async () => {
    const root = await makeTempRoot("crewbot-npm-system-");
    let installRan = false;

    const installer = new NpmCliInstaller({
      provider: "hermes",
      packageSpec: "@example/cli@1.2.3",
      binName: "example-cli",
      installRoot: root,
      platform: "linux",
      resolveNpm: () => {
        installRan = true;
        return Effect.succeed("/usr/bin/npm");
      },
      resolveCli: () => Effect.succeed({ executable: "/usr/local/bin/example-cli", version: "2.0.0" }),
      refreshProvider: () => Effect.void,
    });
    cleanups.push(() => runCauseEffect(installer.stop()));

    installer.setProvider({ id: "hermes", state: "available", version: "2.0.0", message: null });
    expect(installer.status()).toEqual({ phase: "ready", progress: 100, message: null, version: "2.0.0" });

    await runCauseEffect(installer.install());
    expect(installRan).toBe(false);
    expect(installer.status()?.phase).toBe("ready");
  });

  it("cancels an active install, cleans up staging, and returns to not-downloaded", async () => {
    const root = await makeTempRoot("crewbot-npm-cancel-");
    const started = Deferred.makeUnsafe<string>();
    const waitGate = Deferred.makeUnsafe<void>();
    let aborted = false;

    const installer = new NpmCliInstaller({
      provider: "hermes",
      packageSpec: "@example/cli@1.2.3",
      binName: "example-cli",
      installRoot: root,
      platform: "linux",
      resolveNpm: () => Effect.succeed("/usr/bin/npm"),
      runNpmInstall: ({ cwd, signal }) =>
        Effect.gen(function* () {
          signal.addEventListener("abort", () => {
            aborted = true;
          });
          yield* Deferred.done(started, Exit.succeed(cwd));
          yield* Deferred.await(waitGate);
        }),
      resolveCli: () => Effect.fail(new Error("not installed")),
      refreshProvider: () => Effect.void,
    });
    cleanups.push(() => runCauseEffect(installer.stop()));

    installer.setProvider({ id: "hermes", state: "not-installed", version: null, message: null });
    await runCauseEffect(installer.install());
    const stagingDir = await runCauseEffect(Deferred.await(started));
    expect(installer.status()?.phase).toBe("downloading");

    await runCauseEffect(installer.cancel());
    expect(aborted).toBe(true);
    expect(installer.status()?.phase).toBe("not-downloaded");
    await expect(access(stagingDir)).rejects.toThrow();
  });

  it("fails cleanly with prerequisite message when npm is missing", async () => {
    const root = await makeTempRoot("crewbot-npm-missing-");

    const installer = new NpmCliInstaller({
      provider: "hermes",
      packageSpec: "@example/cli@1.2.3",
      binName: "example-cli",
      installRoot: root,
      platform: "darwin",
      resolveNpm: () => Effect.succeed(null),
      resolveCli: () => Effect.fail(new Error("not installed")),
      refreshProvider: () => Effect.void,
    });
    cleanups.push(() => runCauseEffect(installer.stop()));

    installer.setProvider({ id: "hermes", state: "not-installed", version: null, message: null });
    await runCauseEffect(installer.install());

    await new Promise<void>((resolveErr) => {
      if (installer.status()?.phase === "download-error") {
        resolveErr();
        return;
      }
      installer.on("status", () => {
        if (installer.status()?.phase === "download-error") resolveErr();
      });
    });

    expect(installer.status()).toEqual({
      phase: "download-error",
      progress: null,
      message: sourceText("error.provider.registryPrerequisite", { tool: "npm" }),
      version: null,
    });
  });

  it("rejects path-traversal or escaping bin entries and removes staging", async () => {
    const root = await makeTempRoot("crewbot-npm-unsafe-bin-");
    let capturedStaging = "";

    const installer = new NpmCliInstaller({
      provider: "hermes",
      packageSpec: "@example/cli@1.2.3",
      binName: "example-cli",
      installRoot: root,
      platform: "linux",
      resolveNpm: () => Effect.succeed("/usr/bin/npm"),
      runNpmInstall: ({ cwd }) =>
        Effect.gen(function* () {
          capturedStaging = cwd;
          yield* runtimeIO(
            makeFakePackageFiles(cwd, {
              packageName: "@example/cli",
              binField: { "example-cli": "../../outside.js" },
              binShim: "example-cli",
            }),
          );
        }),
      resolveCli: () => Effect.fail(new Error("not installed")),
      refreshProvider: () => Effect.void,
    });
    cleanups.push(() => runCauseEffect(installer.stop()));

    installer.setProvider({ id: "hermes", state: "not-installed", version: null, message: null });
    await runCauseEffect(installer.install());

    await new Promise<void>((resolveErr) => {
      if (installer.status()?.phase === "download-error") {
        resolveErr();
        return;
      }
      installer.on("status", () => {
        if (installer.status()?.phase === "download-error") resolveErr();
      });
    });

    expect(installer.status()).toEqual({
      phase: "download-error",
      progress: null,
      message: sourceText("error.provider.nativeArchiveInvalid"),
      version: null,
    });
    await expect(access(capturedStaging)).rejects.toThrow();

    // Also verify symlink escape out of staging is rejected on POSIX-capable filesystems.
    const outsideFile = join(root, "outside-target");
    await writeFile(outsideFile, "bad");
    let symlinkStaging = "";
    const symlinkInstaller = new NpmCliInstaller({
      provider: "hermes",
      packageSpec: "@example/cli@1.2.3",
      binName: "example-cli",
      installRoot: root,
      platform: "linux",
      resolveNpm: () => Effect.succeed("/usr/bin/npm"),
      runNpmInstall: ({ cwd }) =>
        Effect.gen(function* () {
          symlinkStaging = cwd;
          const pkgDir = join(cwd, "node_modules", "@example", "cli");
          const binDir = join(cwd, "node_modules", ".bin");
          yield* runtimeIO(async () => {
            await mkdir(pkgDir, { recursive: true });
            await mkdir(binDir, { recursive: true });
            await writeFile(
              join(pkgDir, "package.json"),
              JSON.stringify({ name: "@example/cli", version: "1.0.0", bin: { "example-cli": "bin/cli.js" } }),
            );
            try {
              await symlink(outsideFile, join(binDir, "example-cli"));
            } catch {
              // If Windows test process lacks symlink privilege, produce a missing bin so validation still rejects.
            }
          });
        }),
      resolveCli: () => Effect.fail(new Error("not installed")),
      refreshProvider: () => Effect.void,
    });
    cleanups.push(() => runCauseEffect(symlinkInstaller.stop()));
    symlinkInstaller.setProvider({ id: "hermes", state: "not-installed", version: null, message: null });
    await runCauseEffect(symlinkInstaller.install());
    await new Promise<void>((resolveErr) => {
      if (symlinkInstaller.status()?.phase === "download-error") {
        resolveErr();
        return;
      }
      symlinkInstaller.on("status", () => {
        if (symlinkInstaller.status()?.phase === "download-error") resolveErr();
      });
    });
    expect(symlinkInstaller.status()?.message).toBe(sourceText("error.provider.nativeArchiveInvalid"));
    await expect(access(symlinkStaging)).rejects.toThrow();
  });

  it("dispatches download, cancel, stop, and status sync through ProviderRuntimeManager installers map", async () => {
    const root = await makeTempRoot("crewbot-manager-installers-");
    const calls: string[] = [];
    let currentStatus: ProviderRuntimeStatus = {
      phase: "not-downloaded",
      progress: null,
      message: null,
      version: null,
    };

    const { EventEmitter } = await import("node:events");
    class StubInstaller extends EventEmitter<{ status: [] }> implements ProviderCliInstaller {
      status(): ProviderRuntimeStatus | undefined {
        return { ...currentStatus };
      }
      setProvider(provider: AgentProviderStatus | undefined): void {
        calls.push(`setProvider:${provider?.id ?? "none"}:${provider?.state ?? "none"}`);
      }
      install(): Effect.Effect<void, ProviderRuntimeFailure> {
        return Effect.sync(() => {
          calls.push("install");
          currentStatus = { phase: "downloading", progress: 40, message: null, version: null };
          this.emit("status");
        });
      }
      cancel(): Effect.Effect<void> {
        return Effect.sync(() => {
          calls.push("cancel");
          currentStatus = { phase: "not-downloaded", progress: null, message: null, version: null };
          this.emit("status");
        });
      }
      stop(): Effect.Effect<void> {
        return Effect.sync(() => {
          calls.push("stop");
        });
      }
    }

    const installers: Partial<Record<InstallerProviderId, ProviderCliInstaller>> = {
      hermes: new StubInstaller(),
    };
    const manager = new ProviderRuntimeManager({
      root,
      platform: "win32",
      architecture: "x64",
      installers,
    });

    let emittedSnapshotCount = 0;
    manager.on("status", () => {
      emittedSnapshotCount += 1;
    });

    manager.syncInstallerProviders([{ id: "hermes", state: "not-installed", version: null, message: null }]);
    expect(manager.getStatus().providers.hermes).toEqual({
      phase: "not-downloaded",
      progress: null,
      message: null,
      version: null,
    });

    const afterDownload = await runCauseEffect(manager.download("hermes"));
    expect(afterDownload.providers.hermes?.phase).toBe("downloading");

    const afterCancel = await runCauseEffect(manager.cancel("hermes"));
    expect(afterCancel.providers.hermes?.phase).toBe("not-downloaded");

    await runCauseEffect(manager.stop());
    expect(emittedSnapshotCount).toBe(2);
    expect(calls).toEqual(["setProvider:hermes:not-installed", "install", "cancel", "stop"]);
  });
});
