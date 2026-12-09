import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { access, mkdir, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import type { AgentProviderStatus, InstallerProviderId, ProviderRuntimeStatus } from "@crewbot/contracts/ipc";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { sourceText } from "@crewbot/i18n/source";
import { createCrewBotLogger, toLogValue } from "@crewbot/logging";
import { Effect, Exit, Fiber, Scope } from "effect";
import { resolveAgentCommand } from "../backend/acp-agent-command";
import { configuredCliPath } from "../backend/cli";
import { runRegistryInstaller } from "./acp-registry-process";
import type { ProviderCliInstaller } from "./provider-cli-installer";
import { ProviderRuntimeFailure, runtimeIO, runtimeSync, toProviderRuntimeFailure } from "./provider-runtime-effects";

const logger = createCrewBotLogger("npm-cli-installer");

const NOT_DOWNLOADED: ProviderRuntimeStatus = {
  phase: "not-downloaded",
  progress: null,
  message: null,
  version: null,
};

function failedStatus(message: string): ProviderRuntimeStatus {
  return { phase: "download-error", progress: null, message, version: null };
}

/** Where a provider's private npm CLI installation lives inside `installRoot`. */
export function npmCliProviderDir(installRoot: string, provider: string): string {
  return join(installRoot, "npm-clis", provider);
}

/** Expected executable path inside a provider's private npm CLI installation. */
export function installedNpmCliExecutable(
  installRoot: string,
  provider: string,
  binName: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const filename = platform === "win32" ? `${binName}.cmd` : binName;
  return join(npmCliProviderDir(installRoot, provider), "node_modules", ".bin", filename);
}

function assertSafeRelativePath(value: string): string {
  const normalized = value.replace(/^\.\//u, "");
  if (
    !normalized ||
    isAbsolute(normalized) ||
    /^[A-Za-z]:/u.test(normalized) ||
    normalized.includes("\\") ||
    normalized.includes("\0") ||
    normalized.split("/").some((part) => !part || part === "." || part === "..")
  ) {
    throw new Error(sourceText("error.provider.nativeArchiveInvalid"));
  }
  return normalized;
}

function packageNameFromSpec(packageSpec: string): string {
  const atIndex = packageSpec.lastIndexOf("@");
  if (atIndex <= 0) throw new Error(sourceText("error.provider.nativeArchiveInvalid"));
  const name = packageSpec.slice(0, atIndex);
  if (!name || name.includes("\\") || name.includes("\0") || name.split("/").some((p) => p === "." || p === "..")) {
    throw new Error(sourceText("error.provider.nativeArchiveInvalid"));
  }
  return name;
}

export interface NpmCliInstallCommandInput {
  npmExecutable: string;
  args: readonly string[];
  cwd: string;
  env: Record<string, string>;
  signal: AbortSignal;
}

export interface NpmCliInstallerOptions {
  provider: InstallerProviderId;
  /** Exact npm package spec with pinned version, e.g. `@scope/pkg@1.2.3`. */
  packageSpec: string;
  /** Expected binary name exposed by the package's `bin` field. */
  binName: string;
  /** Shared runtime root; private npm install is placed in `<installRoot>/npm-clis/<provider>`. */
  installRoot: string;
  /** Re-probes the CLI after install completes. */
  resolveCli: () => Effect.Effect<unknown, unknown>;
  /** Refreshes agent status after install so the provider row transitions cleanly. */
  refreshProvider: () => Effect.Effect<unknown, unknown>;
  env?: Record<string, string>;
  platform?: NodeJS.Platform;
  /** Test seam for resolving `npm` without hitting the host PATH. */
  resolveNpm?: () => Effect.Effect<string | null, ProviderRuntimeFailure>;
  /** Test seam for running `npm install` without spawning npm over the network. */
  runNpmInstall?: (input: NpmCliInstallCommandInput) => Effect.Effect<void, ProviderRuntimeFailure>;
}

/**
 * Cross-platform installer for official provider CLIs distributed as exact-pinned npm packages.
 * Installs into an isolated staging folder under `<installRoot>/npm-clis/` without modifying global npm.
 */
export class NpmCliInstaller extends EventEmitter<{ status: [] }> implements ProviderCliInstaller {
  readonly #provider: InstallerProviderId;
  readonly #packageSpec: string;
  readonly #binName: string;
  readonly #installRoot: string;
  readonly #resolveCli: () => Effect.Effect<unknown, unknown>;
  readonly #refreshProvider: () => Effect.Effect<unknown, unknown>;
  readonly #env: Record<string, string>;
  readonly #platform: NodeJS.Platform;
  readonly #resolveNpm: () => Effect.Effect<string | null, ProviderRuntimeFailure>;
  readonly #runNpmInstall: (input: NpmCliInstallCommandInput) => Effect.Effect<void, ProviderRuntimeFailure>;
  readonly #scope = Scope.makeUnsafe();
  #providerStatus: AgentProviderStatus | undefined;
  #run: ProviderRuntimeStatus | null = null;
  #task: Fiber.Fiber<void> | null = null;
  #activeAbort: AbortController | null = null;
  #stopping = false;

  constructor(options: NpmCliInstallerOptions) {
    super();
    this.#provider = options.provider;
    this.#packageSpec = options.packageSpec;
    this.#binName = options.binName;
    this.#installRoot = options.installRoot;
    this.#resolveCli = options.resolveCli;
    this.#refreshProvider = options.refreshProvider;
    this.#env = options.env ?? {};
    this.#platform = options.platform ?? process.platform;
    this.#resolveNpm =
      options.resolveNpm ??
      (() => resolveAgentCommand("npm", { platform: this.#platform }).pipe(toProviderRuntimeFailure));
    this.#runNpmInstall =
      options.runNpmInstall ??
      ((input) => runRegistryInstaller(input.npmExecutable, [...input.args], input.cwd, input.env));
  }

  status(): ProviderRuntimeStatus | undefined {
    const installable = !configuredCliPath(this.#provider);
    if (installable && this.#run) return { ...this.#run };
    const provider = this.#providerStatus;
    if (!provider || provider.off) return undefined;
    if (provider.state !== "not-installed") {
      return { phase: "ready", progress: 100, message: null, version: provider.version ?? null };
    }
    return installable ? { ...NOT_DOWNLOADED } : undefined;
  }

  executablePath(): string {
    return installedNpmCliExecutable(this.#installRoot, this.#provider, this.#binName, this.#platform);
  }

  setProvider(provider: AgentProviderStatus | undefined): void {
    const before = JSON.stringify(this.status());
    this.#providerStatus = provider;
    if (this.#run?.phase === "download-error" && provider?.state !== "not-installed") {
      this.#run = null;
    }
    if (JSON.stringify(this.status()) !== before) this.emit("status");
  }

  install(): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      if (this.#stopping) {
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.closing")) });
      }
      if (configuredCliPath(this.#provider)) {
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.cliOverride")) });
      }
      if (this.#task) return;
      if (this.#providerStatus && this.#providerStatus.state !== "not-installed") return;
      this.#set({ phase: "downloading", progress: 0, message: null, version: null });
      this.#task = yield* Effect.forkIn(this.#installAndCheck(), this.#scope);
    });
  }

  cancel(): Effect.Effect<void> {
    return Effect.suspend(() => {
      const task = this.#task;
      if (!task || this.#run?.phase !== "downloading") return Effect.void;
      this.#activeAbort?.abort();
      return Fiber.interrupt(task).pipe(
        Effect.andThen(
          Effect.sync(() => {
            if (this.#task === task) {
              this.#task = null;
              this.#activeAbort = null;
            }
            if (this.#run?.phase === "downloading") this.#set(null);
          }),
        ),
      );
    });
  }

  stop(): Effect.Effect<void> {
    return Effect.suspend(() => {
      this.#stopping = true;
      this.#activeAbort?.abort();
      return Scope.close(this.#scope, Exit.void);
    });
  }

  /** Removes the private npm installation directory when no install is currently running. */
  remove(): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      if (this.#task) {
        return yield* new ProviderRuntimeFailure({
          cause: new Error(sourceText("error.provider.removeWhileDownloading")),
        });
      }
      const targetDir = npmCliProviderDir(this.#installRoot, this.#provider);
      yield* runtimeIO(() => rm(targetDir, { recursive: true, force: true }));
      if (this.#run?.phase === "download-error") this.#set(null);
    });
  }

  #set(run: ProviderRuntimeStatus | null): void {
    this.#run = run;
    this.emit("status");
  }

  #installAndCheck(): Effect.Effect<void> {
    const prerequisiteError = sourceText("error.provider.registryPrerequisite", { tool: "npm" });
    const invalidArchiveError = sourceText("error.provider.nativeArchiveInvalid");
    const genericFailedError = sourceText("error.provider.registryInstallFailed");

    return this.#runInstall().pipe(
      Effect.andThen(
        Effect.sync(() => this.#set({ phase: "finishing", progress: null, message: null, version: null })),
      ),
      Effect.andThen(
        this.#refreshProvider().pipe(
          Effect.catch((error) =>
            Effect.sync(() => logger.warn("Provider was not checked after npm CLI install.", toLogValue(error))),
          ),
        ),
      ),
      Effect.andThen(Effect.exit(this.#resolveCli())),
      Effect.andThen((found) =>
        Effect.sync(() => this.#set(Exit.isSuccess(found) ? null : failedStatus(genericFailedError))),
      ),
      Effect.catch((error) =>
        Effect.sync(() => {
          const message = error.cause instanceof Error ? error.cause.message : null;
          const known =
            message === prerequisiteError || message === invalidArchiveError || message === genericFailedError;
          if (!known) logger.warn("The npm CLI install failed.", toLogValue(error.cause));
          this.#set(failedStatus(known && message ? message : genericFailedError));
        }),
      ),
      Effect.onInterrupt(() => Effect.sync(() => this.#set(null))),
      Effect.ensuring(
        Effect.sync(() => {
          this.#activeAbort = null;
          this.#task = null;
        }),
      ),
    );
  }

  #runInstall(): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      const packageName = yield* runtimeSync(() => packageNameFromSpec(this.#packageSpec));
      const safeBinName = yield* runtimeSync(() => {
        const clean = assertSafeRelativePath(this.#binName);
        if (clean.includes("/")) throw new Error(sourceText("error.provider.nativeArchiveInvalid"));
        return clean;
      });
      const npmExecutable = yield* this.#resolveNpm();
      if (!npmExecutable) {
        return yield* new ProviderRuntimeFailure({
          cause: new Error(sourceText("error.provider.registryPrerequisite", { tool: "npm" })),
        });
      }

      const baseDir = join(this.#installRoot, "npm-clis");
      const stagingDir = join(baseDir, `.staging-${this.#provider}-${randomBytes(6).toString("hex")}`);
      const targetDir = npmCliProviderDir(this.#installRoot, this.#provider);
      const cleanupStaging = runtimeIO(() => rm(stagingDir, { recursive: true, force: true })).pipe(Effect.ignore);

      yield* runtimeIO(() => mkdir(stagingDir, { recursive: true, mode: 0o700 }));

      yield* Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
        this.#set({ phase: "downloading", progress: 15, message: null, version: null });
        const controller = new AbortController();
        this.#activeAbort = controller;
        const args = [
          "install",
          "--prefix",
          stagingDir,
          "--omit=dev",
          "--no-audit",
          "--no-fund",
          "--save-exact",
          this.#packageSpec,
        ] as const;

        yield* this.#runNpmInstall({
          npmExecutable,
          args,
          cwd: stagingDir,
          env: { ...this.#env, NO_COLOR: "1" },
          signal: controller.signal,
        });

        this.#set({ phase: "downloading", progress: 85, message: null, version: null });
        const manifestPath = join(stagingDir, "node_modules", ...packageName.split("/"), "package.json");
        const manifestRaw = yield* runtimeIO(() => readFile(manifestPath, "utf8")).pipe(
          Effect.mapError(
            () => new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.nativeArchiveInvalid")) }),
          ),
        );
        const manifest = yield* runtimeSync(() => JSON.parse(manifestRaw));
        const bin = isDynamicRecord(manifest) ? manifest.bin : undefined;
        const bins = isString(bin) ? { [basename(packageName)]: bin } : isDynamicRecord(bin) ? bin : {};
        const targetBinEntry = bins[safeBinName];
        if (!isString(targetBinEntry)) {
          return yield* new ProviderRuntimeFailure({
            cause: new Error(sourceText("error.provider.nativeArchiveInvalid")),
          });
        }
        yield* runtimeSync(() => assertSafeRelativePath(targetBinEntry));

        const binShimName = this.#platform === "win32" ? `${safeBinName}.cmd` : safeBinName;
        const stagedBinPath = join(stagingDir, "node_modules", ".bin", binShimName);
        const stagingRealRoot = yield* runtimeIO(() => realpath(stagingDir));
        const resolvedBinPath = yield* runtimeIO(() => realpath(stagedBinPath)).pipe(
          Effect.mapError(
            () => new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.nativeArchiveInvalid")) }),
          ),
        );
        const rel = relative(resolve(stagingRealRoot), resolvedBinPath);
        if (rel.startsWith("..") || isAbsolute(rel)) {
          return yield* new ProviderRuntimeFailure({
            cause: new Error(sourceText("error.provider.nativeArchiveInvalid")),
          });
        }
        const binStat = yield* runtimeIO(() => stat(resolvedBinPath));
        if (!binStat.isFile()) {
          return yield* new ProviderRuntimeFailure({
            cause: new Error(sourceText("error.provider.nativeArchiveInvalid")),
          });
        }

        const backupDir = join(baseDir, `.replaced-${this.#provider}-${randomBytes(6).toString("hex")}`);
        let movedExisting = false;
        const targetExists = yield* runtimeIO(async () => {
          try {
            await access(targetDir);
            return true;
          } catch {
            return false;
          }
        });
        if (targetExists) {
          yield* runtimeIO(() => rename(targetDir, backupDir));
          movedExisting = true;
        }
        yield* runtimeIO(() => rename(stagingDir, targetDir)).pipe(
          Effect.tapError(() =>
            movedExisting ? runtimeIO(() => rename(backupDir, targetDir)).pipe(Effect.ignore) : Effect.void,
          ),
        );
        if (movedExisting) {
          yield* runtimeIO(() => rm(backupDir, { recursive: true, force: true })).pipe(Effect.ignore);
        }
      }).pipe(
        Effect.onError(() => cleanupStaging),
        Effect.onInterrupt(() => cleanupStaging),
      );
    });
  }
}
