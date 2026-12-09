import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCrewBotLogger, toLogValue } from "@crewbot/logging";
import { cliSpawnTarget } from "../src/backend/cli";
import {
  developmentInstanceIdForWorktree,
  developmentUserDataName,
  readDevelopmentInstanceId,
} from "../src/main/development-profile";
import { developmentRemoteConnectionPath } from "../src/main/development-runtime-directory";
import {
  type DevInstanceRecord,
  removeDevInstanceRecord,
  writeDevInstanceRecord,
} from "./dev-automation/instance-registry";
import { withDevPortAllocation } from "./dev-automation/port-allocation";
import {
  conflictingDevStacks,
  type DevStackPort,
  type DevStackRecord,
  describeDevStack,
  heldDevStackPorts,
  removeDevStackRecord,
  writeDevStackRecord,
} from "./dev-automation/stack-registry";
import {
  developmentChildEnvironment,
  developmentSettingsForService,
  loadDevelopmentEnvironment,
} from "./development-environment";
import { resolveDevelopmentAppDataRoot } from "./development-state-paths";
import { withoutElectronRuntimeFlags } from "./electron-spawn-env";
import { resolvePackageBin } from "./package-bin";
import { prepareDevelopmentEnvironment } from "./prepare-dev-environment";

const logger = createCrewBotLogger("dev-services");

export type DevelopmentService = "app" | "test-client";
type DevelopmentTarget = DevelopmentService | "all";

export interface DevelopmentServiceSpec {
  name: DevelopmentService;
  executable: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

// A pid and whether it has been reaped is all the stop path needs, so
// `dev:stop` can pass a recorded pid it never spawned through the same code.
export type OwnedProcess = Pick<ChildProcess, "pid" | "exitCode">;
type KillProcess = (pid: number, signal?: NodeJS.Signals | number) => boolean;

// "group" is right for anything this runner spawned: those children are
// detached, so each leads its own group and its grandchildren - Electron
// helpers, the Vite worker, the Worker runtime - go with it. "process" is for a
// pid this runner did not spawn, which `dev:stop` passes for a supervisor it
// found in the registry: that process shares its group with whatever shell or
// `bun run` started it, and signalling the group would either miss it, because
// the group leader is somebody else, or reach the terminal job around it.
type SignalScope = "group" | "process";

interface StopOwnedProcessesOptions {
  platform?: NodeJS.Platform;
  killProcess?: KillProcess;
  timeoutMs?: number;
  pollIntervalMs?: number;
  scope?: SignalScope;
  now?: () => number;
  wait?: (milliseconds: number) => Promise<void>;
}

export function developmentEnvironmentForTarget(
  target: DevelopmentTarget,
  environment: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return {
    ...environment,
    CREWBOT_DEV_TEST_CLIENT_ENABLED: target === "test-client" ? "1" : "0",
  };
}

const scriptsRoot = dirname(fileURLToPath(import.meta.url));
export const projectRoot = dirname(scriptsRoot);

const DEFAULT_RENDERER_PORTS = {
  app: 5_173,
  "test-client": 5_174,
} as const;
const DEFAULT_REMOTE_DEBUGGING_PORTS = {
  app: 9_333,
  "test-client": 9_334,
} as const;

export function servicesForTarget(target: DevelopmentTarget): DevelopmentService[] {
  if (target === "test-client") return ["app", "test-client"];
  return ["app"];
}

export function createDevelopmentServiceSpec(
  name: DevelopmentService,
  environment: NodeJS.ProcessEnv = process.env,
): DevelopmentServiceSpec {
  // The parent shell may run inside an Electron harness with
  // ELECTRON_RUN_AS_NODE=1. Every spec below becomes a spawned child, and the
  // app/test-client children relaunch Electron, so the runtime flags are
  // stripped once here rather than at each spawn.
  const childEnvironment = withoutElectronRuntimeFlags(developmentChildEnvironment(environment, name));
  const isTestClient = name === "test-client";
  const outputDirectory = isTestClient ? "out-dev-test-client" : "out-dev-app";
  const electronVite = resolvePackageBin(projectRoot, "electron-vite");
  return {
    name,
    executable: electronVite,
    args: ["dev", "--watch", "--outDir", outputDirectory, "--entry", join(outputDirectory, "main", "start.js")],
    cwd: projectRoot,
    env: {
      ...childEnvironment,
      CREWBOT_APP_VARIANT: "dev",
      CREWBOT_DEV_PROFILE: isTestClient ? "test-client" : "app",
      CREWBOT_DEV_RENDERER_PORT:
        childEnvironment.CREWBOT_DEV_RENDERER_PORT ??
        String(isTestClient ? DEFAULT_RENDERER_PORTS["test-client"] : DEFAULT_RENDERER_PORTS.app),
      CREWBOT_DEV_REMOTE_DEBUGGING_PORT:
        childEnvironment.CREWBOT_DEV_REMOTE_DEBUGGING_PORT ??
        String(isTestClient ? DEFAULT_REMOTE_DEBUGGING_PORTS["test-client"] : DEFAULT_REMOTE_DEBUGGING_PORTS.app),
      CREWBOT_DEV_REMOTE_ROLE: childEnvironment.CREWBOT_DEV_REMOTE_ROLE ?? (isTestClient ? "client" : "host"),
    },
  };
}

// The ports in the spec are the ones this instance actually won, after
// `findAvailablePort` walked past whatever a sibling worktree already held.
// Publishing them is what lets `dev:automation` find this instance instead of
// guessing 9333, so the record carries the worktree it belongs to as well.
export function createDevInstanceRecord(
  spec: DevelopmentServiceSpec,
  pid: number,
  startedAt: number,
): DevInstanceRecord | null {
  if (spec.name !== "app" && spec.name !== "test-client") return null;
  const rendererPort = readPort(spec.env.CREWBOT_DEV_RENDERER_PORT);
  const remoteDebuggingPort = readPort(spec.env.CREWBOT_DEV_REMOTE_DEBUGGING_PORT);
  if (!rendererPort || !remoteDebuggingPort) return null;
  const instanceId = readDevelopmentInstanceId(spec.env.CREWBOT_DEV_INSTANCE_ID);
  const profileKind = spec.name === "test-client" ? "test-client" : "app";
  return {
    service: spec.name,
    instanceId: instanceId ?? "default",
    profile: developmentUserDataName(profileKind, instanceId),
    projectRoot: spec.cwd,
    rendererPort,
    remoteDebuggingPort,
    pid,
    startedAt,
  };
}

// A dev profile no start has ever created is an empty one: the app opens on
// first-run setup with no agents and no chats. `bun run dev:prepare` seeds the
// worktree profile, but a setup that only ran `bun install` never reaches it,
// and the shared `crew bot Dev` profile was never seeded by either, so the
// profile this start is about to open is seeded here instead. Only a missing
// profile is seeded, so a later start costs nothing and no data is replaced.
//
// The app spec, not the shared environment, decides which profile that is: a
// start whose default renderer port was busy takes the port as its instance id,
// and reading it any earlier would seed the shared profile while the app opens
// `crew bot Dev <port>`.
export function developmentProfileToSeed(
  specs: readonly DevelopmentServiceSpec[],
  profileExists: (path: string) => boolean = existsSync,
): { profile: string; env: NodeJS.ProcessEnv } | null {
  // The seed writes the app profile, which every target except `api` opens.
  const app = specs.find((spec) => spec.name === "app");
  if (!app) return null;
  const instanceId = readDevelopmentInstanceId(app.env.CREWBOT_DEV_INSTANCE_ID);
  const profile = resolve(
    resolveDevelopmentAppDataRoot(process.platform, app.env),
    developmentUserDataName("app", instanceId),
  );
  return profileExists(profile) ? null : { profile, env: app.env };
}

function seedDevelopmentProfile(profile: string, environment: NodeJS.ProcessEnv): void {
  logger.info(`Seeding the new development profile ${profile}.`);
  // `--if-missing` repeats the check above inside the seed, so a profile that
  // appeared in between is kept rather than replaced. The seed runs with the app
  // child's own environment, so it reads the same instance id and writes the
  // profile that child opens.
  execFileSync(process.execPath, ["run", "dev:seed", "--if-missing"], {
    cwd: projectRoot,
    stdio: "inherit",
    env: withoutElectronRuntimeFlags(environment),
  });
}

const DEVELOPMENT_OPTIONS = ["--dry-run", "--force", "--shared", "--isolated"] as const;

export interface DevelopmentInvocation {
  target: DevelopmentTarget;
  dryRun: boolean;
  // Start beside this worktree's own running stack instead of refusing. Two
  // stacks in one worktree is nearly always a forgotten terminal, so it takes
  // saying so.
  force: boolean;
  // Open the shared `crew bot Dev` profile instead of the profile of this
  // worktree, which is keyed to its path. The default keeps two worktrees from
  // seeing each other's conversations. `--isolated`, the old way to ask for the
  // default, is still accepted and does nothing. Either way the profile is
  // seeded on the start that creates it.
  shared: boolean;
}

export function parseDevelopmentTarget(args: string[]): DevelopmentInvocation {
  const target = args.find((argument) => !argument.startsWith("--")) ?? "all";
  if (target !== "app" && target !== "test-client" && target !== "all") {
    throw new Error(`Unknown development target: ${target}. Use app, test-client, or all.`);
  }
  const unsupportedOption = args.find(
    (argument) => argument.startsWith("--") && !DEVELOPMENT_OPTIONS.some((option) => option === argument),
  );
  if (unsupportedOption) throw new Error(`Unknown option: ${unsupportedOption}.`);
  if (args.includes("--shared") && args.includes("--isolated")) {
    throw new Error("Use --shared or --isolated, not both.");
  }
  return {
    target,
    dryRun: args.includes("--dry-run"),
    force: args.includes("--force"),
    shared: args.includes("--shared"),
  };
}

async function main(): Promise<void> {
  const { target, dryRun, force, shared } = parseDevelopmentTarget(process.argv.slice(2));
  if (!dryRun && prepareDevelopmentEnvironment() === "created") {
    logger.info("Prepared local development state.");
  }
  const services = servicesForTarget(target);
  const developmentEnvironment = dryRun ? {} : await loadDevelopmentEnvironment(projectRoot);
  const sharedEnvironment = developmentEnvironmentForTarget(target);
  // The host and the test client of this stack find each other through a file named after it.
  sharedEnvironment.CREWBOT_DEV_STACK_ID = String(process.pid);

  // Everything between reading the registry and publishing this stack's ports
  // happens under one machine-wide lock, so a sibling worktree starting at the
  // same moment cannot claim a port this one has already chosen.
  const { specs, stack } = await withDevPortAllocation(async (records) => {
    const conflicts = conflictingDevStacks(records, { projectRoot, services });
    if (conflicts.length > 0) {
      const detail = conflicts.map((record) => `- ${describeDevStack(record)}`).join("\n");
      if (!force && !dryRun) {
        throw new Error(
          `This worktree already runs a dev stack:\n${detail}\n` +
            "Reuse it, stop it with `bun run dev:stop`, or start beside it with --force.",
        );
      }
      logger.warn(`This worktree already runs a dev stack:\n${detail}`);
    }
    const instanceId = developmentInstanceIdForStart({
      configured: sharedEnvironment.CREWBOT_DEV_INSTANCE_ID,
      shared,
      besideOwnStack: conflicts.length > 0,
      projectRoot,
    });
    if (instanceId !== sharedEnvironment.CREWBOT_DEV_INSTANCE_ID) {
      sharedEnvironment.CREWBOT_DEV_INSTANCE_ID = instanceId;
      // The default changed from the shared profile, so a developer who expects their old data learns where it is.
      logger.info("This worktree opens its own dev profile. Pass --shared to open the shared crew bot Dev profile.");
    }
    const allocated = await allocateDevelopmentPorts(
      services,
      sharedEnvironment,
      heldDevStackPorts(records),
      developmentEnvironment,
    );
    validateServiceSpecs(allocated);
    if (dryRun) return { specs: allocated, stack: null };
    const record = createDevStackRecord(allocated, process.pid, Date.now());
    writeDevStackRecord(record);
    return { specs: allocated, stack: record };
  });

  if (dryRun) {
    for (const spec of specs) {
      logger.info(`[${spec.name}]`, JSON.stringify([spec.executable, ...spec.args]));
    }
    return;
  }

  // After the lock, because seeding a profile takes long enough that a sibling
  // worktree should not wait behind it to choose its own ports.
  const seed = developmentProfileToSeed(specs);
  if (seed) seedDevelopmentProfile(seed.profile, seed.env);

  await runDevelopmentServices(specs, stack);
}

/**
 * The profile the start opens before the ports are chosen. An explicit id wins, and `--shared`
 * keeps the shared `crew bot Dev` profile. Beside a running stack of this worktree, that stack
 * already holds the worktree profile and Chromium lets one app hold a profile, so the start keeps
 * no id and the port allocation names a profile after the renderer port.
 */
export function developmentInstanceIdForStart(input: {
  configured: string | undefined;
  shared: boolean;
  besideOwnStack: boolean;
  projectRoot: string;
}): string | undefined {
  if (input.configured || input.shared || input.besideOwnStack) return input.configured;
  return developmentInstanceIdForWorktree(input.projectRoot);
}

// The ports the stack won, under the label a developer reads in
// `bun run dev:status`. Every long-running listener the stack owns belongs
// here: a port missing from the record is a port a sibling worktree will take.
export function createDevStackRecord(
  specs: DevelopmentServiceSpec[],
  supervisorPid: number,
  startedAt: number,
): DevStackRecord {
  const ports: DevStackPort[] = [];
  const addPort = (name: string, value: string | undefined): void => {
    const port = readPort(value);
    if (port !== undefined) ports.push({ name, port });
  };
  for (const spec of specs) {
    addPort(`${spec.name}-renderer`, spec.env.CREWBOT_DEV_RENDERER_PORT);
    addPort(`${spec.name}-debug`, spec.env.CREWBOT_DEV_REMOTE_DEBUGGING_PORT);
  }
  return {
    services: specs.map((spec) => spec.name),
    projectRoot,
    supervisorPid,
    startedAt,
    ports,
    processes: [],
  };
}

async function allocateDevelopmentPorts(
  services: DevelopmentService[],
  sharedEnvironment: NodeJS.ProcessEnv,
  heldPorts: Set<number>,
  developmentEnvironment: NodeJS.ProcessEnv,
): Promise<DevelopmentServiceSpec[]> {
  const reservedPorts = new Set<number>();

  const specs: DevelopmentServiceSpec[] = [];
  for (const service of services) {
    const environment = { ...developmentSettingsForService(developmentEnvironment, service), ...sharedEnvironment };
    if (service === "app" || service === "test-client") {
      const defaultPort = DEFAULT_RENDERER_PORTS[service];
      const rendererPort = await findAvailablePort(
        readPort(environment.CREWBOT_DEV_RENDERER_PORT) ?? defaultPort,
        reservedPorts,
        heldPorts,
      );
      reservedPorts.add(rendererPort);
      environment.CREWBOT_DEV_RENDERER_PORT = String(rendererPort);
      if (rendererPort !== defaultPort) {
        environment.CREWBOT_DEV_INSTANCE_ID ??= String(rendererPort);
        logger.info(`Renderer port ${defaultPort} is busy. Using ${rendererPort} for ${service}.`);
      }

      const defaultRemoteDebuggingPort = DEFAULT_REMOTE_DEBUGGING_PORTS[service];
      const remoteDebuggingPort = await findAvailablePort(
        readPort(environment.CREWBOT_DEV_REMOTE_DEBUGGING_PORT) ?? defaultRemoteDebuggingPort,
        reservedPorts,
        heldPorts,
      );
      reservedPorts.add(remoteDebuggingPort);
      environment.CREWBOT_DEV_REMOTE_DEBUGGING_PORT = String(remoteDebuggingPort);
      if (remoteDebuggingPort !== defaultRemoteDebuggingPort) {
        logger.info(
          `Electron debug port ${defaultRemoteDebuggingPort} is busy. Using ${remoteDebuggingPort} for ${service}.`,
        );
      }
    }
    specs.push(createDevelopmentServiceSpec(service, environment));
  }
  return specs;
}

async function runDevelopmentServices(specs: DevelopmentServiceSpec[], stack: DevStackRecord | null): Promise<void> {
  logger.info(`Starting: ${specs.map((spec) => spec.name).join(", ")}`);
  const processes = new Map<DevelopmentService, ChildProcess>();
  const publishedInstances: DevInstanceRecord[] = [];
  let stopping = false;

  const unpublishInstances = (): void => {
    while (publishedInstances.length > 0) {
      const record = publishedInstances.pop();
      if (record) removeDevInstanceRecord(record);
    }
  };

  const stopAll = async (signal: NodeJS.Signals): Promise<void> => {
    if (stopping) return;
    stopping = true;
    unpublishInstances();
    await stopOwnedProcesses([...processes.values()], signal);
    // Last, not first: while this record exists, `dev:stop` can still find the
    // pids. Dropping it before the escalation would make anything that
    // survived SIGKILL an unrecorded orphan holding this worktree's ports.
    if (stack) removeDevStackRecord(stack);
    // The host's handoff file holds the test client's session token, and no
    // later stack reads it.
    const app = specs.find((spec) => spec.name === "app");
    if (app) rmSync(developmentRemoteConnectionPath(app.env), { force: true });
  };

  process.once("SIGINT", () => void stopAll("SIGTERM").then(() => process.exit(130)));
  process.once("SIGTERM", () => void stopAll("SIGTERM").then(() => process.exit(143)));
  process.once("SIGHUP", () => void stopAll("SIGTERM").then(() => process.exit(129)));

  // A service that this runner stops on purpose to start it again.
  const restarting = new Set<DevelopmentService>();

  const startService = async (spec: DevelopmentServiceSpec): Promise<void> => {
    const target = cliSpawnTarget(spec.executable, spec.args);
    const child = spawn(target.command, target.args, {
      cwd: spec.cwd,
      env: spec.env,
      stdio: "inherit",
      shell: false,
      detached: process.platform !== "win32",
      windowsVerbatimArguments: target.windowsVerbatimArguments,
    });
    processes.set(spec.name, child);
    if (stack && child.pid) {
      // Republished after every spawn rather than once at the end: a stack
      // that dies while starting still leaves behind the pids of whatever it
      // did get running, which is what `dev:stop` needs to clear the ports.
      stack.processes.push({ name: spec.name, pid: child.pid, startedAt: Date.now() });
      writeDevStackRecord(stack);
    }
    const instance = child.pid ? createDevInstanceRecord(spec, child.pid, Date.now()) : null;
    if (instance) {
      writeDevInstanceRecord(instance);
      publishedInstances.push(instance);
      logger.info(
        `[${spec.name}] dev:automation can reach this instance with --instance=${instance.instanceId} (:${instance.remoteDebuggingPort}).`,
      );
    }
    child.once("error", (error) => {
      logger.error(`[${spec.name}] Could not start:`, error.message);
      void stopAll("SIGTERM").then(() => {
        process.exitCode = 1;
      });
    });
    child.once("exit", (code, signal) => {
      // A child that a restart replaced can report its exit after the new one starts.
      if (stopping || processes.get(spec.name) !== child) return;
      const result = signal ? `signal ${signal}` : `code ${code ?? 1}`;
      logger.info(`[${spec.name}] stopped with ${result}. Stopping the other services.`);
      void stopAll("SIGTERM").then(() => {
        process.exitCode = code ?? 1;
      });
    });
  };

  // `bun run dev:restart-client` sends SIGUSR2: only the test client stops and starts again, so a
  // client start can be measured against a host that stays live. Windows has no SIGUSR2.
  const testClient = specs.find((spec) => spec.name === "test-client");
  if (testClient && process.platform !== "win32") {
    process.on("SIGUSR2", () => {
      const child = processes.get("test-client");
      if (stopping || restarting.has("test-client") || !child) return;
      restarting.add("test-client");
      processes.delete("test-client");
      logger.info("[test-client] Restarting the test client. The other services keep running.");
      void (async () => {
        await stopOwnedProcesses([child], "SIGTERM");
        if (stack) {
          stack.processes = stack.processes.filter((entry) => entry.pid !== child.pid);
          writeDevStackRecord(stack);
        }
        const index = publishedInstances.findIndex((record) => record.pid === child.pid);
        const [instance] = index >= 0 ? publishedInstances.splice(index, 1) : [];
        if (instance) removeDevInstanceRecord(instance);
        if (!stopping) await startService(testClient);
      })()
        .catch((error: unknown) => {
          logger.error("[test-client] Could not restart:", error instanceof Error ? error.message : String(error));
          void stopAll("SIGTERM").then(() => {
            process.exitCode = 1;
          });
        })
        .finally(() => restarting.delete("test-client"));
    });
  }

  try {
    for (const spec of specs) await startService(spec);
  } catch (error) {
    await stopAll("SIGTERM");
    throw error;
  }
}

// `heldPorts` are the ones a live dev stack has published, and they are skipped
// without probing on purpose: a stack that has won 5173 has not bound it yet,
// so probing would say it is free and hand it to this worktree as well.
// `reservedPorts` is the same idea within this one allocation.
export async function findAvailablePort(
  preferredPort: number,
  reservedPorts: Set<number>,
  heldPorts: Set<number> = new Set(),
  isAvailable: (port: number) => Promise<boolean> = isPortAvailable,
): Promise<number> {
  for (let port = preferredPort; port <= 65_535; port += 1) {
    if (reservedPorts.has(port) || heldPorts.has(port)) continue;
    if (await isAvailable(port)) return port;
  }
  throw new Error("No available development port was found.");
}

function isPortAvailable(port: number): Promise<boolean> {
  return Promise.all([isAddressPortAvailable(port, "127.0.0.1"), isAddressPortAvailable(port, "::1")]).then((results) =>
    results.every(Boolean),
  );
}

function isAddressPortAvailable(port: number, host: "127.0.0.1" | "::1"): Promise<boolean> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    const finish = (available: boolean) => {
      server.removeAllListeners();
      resolvePort(available);
    };
    server.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") {
        finish(false);
        return;
      }
      if (host === "::1" && (error.code === "EADDRNOTAVAIL" || error.code === "EAFNOSUPPORT")) {
        finish(true);
        return;
      }
      reject(error);
    });
    server.listen(port, host, () => {
      server.close(() => finish(true));
    });
  });
}

function readPort(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1_024 || port > 65_535) {
    throw new Error("Development ports must be integers from 1024 to 65535.");
  }
  return port;
}

function validateServiceSpecs(specs: DevelopmentServiceSpec[]): void {
  for (const spec of specs) {
    if (!existsSync(spec.executable)) {
      throw new Error(`electron-vite is missing at ${spec.executable}. Run bun install.`);
    }
  }
}

export function signalOwnedProcess(
  child: OwnedProcess,
  signal: NodeJS.Signals,
  platform: NodeJS.Platform = process.platform,
  killProcess: KillProcess = process.kill,
  scope: SignalScope = "group",
): void {
  if (!child.pid) return;
  try {
    if (platform === "win32") {
      // Windows has no process groups to signal, so this reaches the process
      // alone; anything it started outlives it. `exitCode` guards a child this
      // runner already reaped, which a recorded pid never has.
      if (child.exitCode === null) killProcess(child.pid, signal);
    } else {
      killProcess(scope === "group" ? -child.pid : child.pid, signal);
    }
  } catch (error) {
    if (!isUnavailableProcess(error, platform)) throw error;
  }
}

export async function stopOwnedProcesses(
  owned: OwnedProcess[],
  signal: NodeJS.Signals,
  options: StopOwnedProcessesOptions = {},
): Promise<void> {
  const {
    platform = process.platform,
    killProcess = process.kill,
    timeoutMs = 3_000,
    pollIntervalMs = 50,
    scope = "group",
    now = Date.now,
    wait = (milliseconds) => new Promise<void>((resolveDelay) => setTimeout(resolveDelay, milliseconds)),
  } = options;
  for (const child of owned) signalOwnedProcess(child, signal, platform, killProcess, scope);

  const deadline = now() + timeoutMs;
  while (owned.some((child) => ownedProcessIsRunning(child, platform, killProcess, scope))) {
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await wait(Math.min(pollIntervalMs, remaining));
  }

  for (const child of owned) {
    if (ownedProcessIsRunning(child, platform, killProcess, scope)) {
      signalOwnedProcess(child, "SIGKILL", platform, killProcess, scope);
    }
  }
}

function ownedProcessIsRunning(
  child: OwnedProcess,
  platform: NodeJS.Platform,
  killProcess: KillProcess,
  scope: SignalScope = "group",
): boolean {
  if (!child.pid) return false;
  if (platform === "win32") return child.exitCode === null;
  try {
    killProcess(scope === "group" ? -child.pid : child.pid, 0);
    return true;
  } catch (error) {
    if (isUnavailableProcess(error, platform)) return false;
    throw error;
  }
}

function isUnavailableProcess(error: unknown, platform: NodeJS.Platform): error is NodeJS.ErrnoException {
  // macOS can report EPERM while a detached Electron group is disappearing and only sandboxed helpers remain.
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ESRCH" || (platform === "darwin" && error.code === "EPERM"))
  );
}

const invokedFile = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedFile === fileURLToPath(import.meta.url)) {
  void main().catch((error) => {
    logger.error(error instanceof Error ? error.message : toLogValue(error));
    process.exitCode = 1;
  });
}
