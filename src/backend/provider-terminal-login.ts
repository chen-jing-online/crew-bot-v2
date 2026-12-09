import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { sourceText } from "@crewbot/i18n/source";
import { Effect, type Scope } from "effect";
import type { CliLoginProcess } from "./agent/cli-login-flow";
import { waitForSuccessfulProcess } from "./agent/provider-status";
import { type AgentCliInfo, cliPathEnvironment } from "./cli";
import { type ProviderClientOperationError, providerCall, providerSync } from "./provider-client-effects";
import { stopProcessTree } from "./windows-process-tree";

const execute = promisify(execFile);
const OPEN_MAC = `on run argv
  tell application "Terminal"
    activate
    set loginTab to do script (item 1 of argv)
    return tty of loginTab
  end tell
end run`;
const WAIT_MAC = `on run argv
  tell application "Terminal"
    repeat
      set foundBusy to false
      repeat with candidateWindow in windows
        repeat with candidateTab in tabs of candidateWindow
          if tty of candidateTab is item 1 of argv then
            if busy of candidateTab then set foundBusy to true
          end if
        end repeat
      end repeat
      if not foundBusy then return
      delay 0.2
    end repeat
  end tell
end run`;
const CLOSE_MAC = `on run argv
  tell application "Terminal"
    repeat with candidateWindow in windows
      repeat with candidateTab in tabs of candidateWindow
        if tty of candidateTab is item 1 of argv then
          close candidateTab
          return
        end if
      end repeat
    end repeat
  end tell
end run`;

export interface TerminalLoginOptions {
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}

const VALID_ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** The path comes from the CLI resolver. Quote it as one shell word, including embedded apostrophes. */
function terminalLoginCommand(
  executable: string,
  args: readonly string[] = [],
  env: Readonly<Record<string, string>> = {},
): string {
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  const envPrefix = Object.entries(env)
    .filter(([name]) => VALID_ENV_NAME.test(name))
    .map(([name, value]) => quote(`${name}=${value}`));
  const words = [...(envPrefix.length > 0 ? ["env", ...envPrefix] : []), quote(executable), ...args.map(quote)];
  return words.join(" ");
}

/** Owns the terminal opened for interactive CLI login. Closing it causes CliLoginFlow to refresh its account. */
export const startProviderTerminalLogin = Effect.fn("ProviderTerminalLogin.start")(function* (
  cli: AgentCliInfo,
  timeoutMs: number,
  options: TerminalLoginOptions = {},
): Effect.fn.Return<CliLoginProcess, ProviderClientOperationError, Scope.Scope> {
  const args = options.args ?? [];
  const env = options.env ?? {};
  if (process.platform === "darwin") {
    const opened = yield* providerCall(() =>
      execute("/usr/bin/osascript", ["-e", OPEN_MAC, terminalLoginCommand(cli.executable, args, env)], {
        timeout: 30_000,
        maxBuffer: 4096,
      }),
    );
    const tty = opened.stdout.trim();
    if (!/^\/dev\/ttys\d+$/u.test(tty))
      return yield* providerSync(() => {
        throw new Error(sourceText("error.provider.terminalLoginFailed"));
      });
    // The TTY identifies only the tab this operation opened. Other windows and tabs stay open.
    yield* Effect.addFinalizer(() =>
      providerCall(() =>
        execute("/usr/bin/osascript", ["-e", CLOSE_MAC, tty], { timeout: 10_000, maxBuffer: 4096 }),
      ).pipe(Effect.ignore),
    );
    const child = yield* Effect.acquireRelease(
      providerSync(() => spawn("/usr/bin/osascript", ["-e", WAIT_MAC, tty], { stdio: "ignore" })),
      (child) => stopProcessTree(child).pipe(Effect.ignore),
    );
    return { child, done: waitForSuccessfulProcess(child, timeoutMs) };
  }
  const windowsCommand =
    args.length > 0
      ? "$a = @(ConvertFrom-Json -InputObject $env:CREWBOT_LOGIN_ARGS_JSON); $p = Start-Process -FilePath $env:CREWBOT_LOGIN_EXECUTABLE -ArgumentList $a -Wait -PassThru; exit $p.ExitCode"
      : "$p = Start-Process -FilePath $env:CREWBOT_LOGIN_EXECUTABLE -Wait -PassThru; exit $p.ExitCode";
  const child = yield* Effect.acquireRelease(
    providerSync(() =>
      process.platform === "win32"
        ? spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", windowsCommand], {
            stdio: "ignore",
            windowsHide: true,
            env: {
              ...process.env,
              ...env,
              CREWBOT_LOGIN_EXECUTABLE: cli.executable,
              ...(args.length > 0 ? { CREWBOT_LOGIN_ARGS_JSON: JSON.stringify(args) } : {}),
            },
          })
        : spawn("xterm", ["-e", cli.executable, ...args], {
            stdio: "ignore",
            env: { ...process.env, ...cliPathEnvironment(cli), ...env },
          }),
    ),
    (child) => stopProcessTree(child).pipe(Effect.ignore),
  );
  return { child, done: waitForSuccessfulProcess(child, timeoutMs) };
});
