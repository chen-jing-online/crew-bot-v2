import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readlink, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { HookCallbackMatcher, Options, SdkPluginConfig, Settings } from "@anthropic-ai/claude-agent-sdk";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { Effect, Result } from "effect";
import { resolveCanonicalPath, workspaceTemporaryPaths } from "./agent/workspace-sandbox";
import { runCauseEffect } from "./effect-boundary";
import { isMissingFileError } from "./file-errors";
import { listHomeSkills, skillFolderNames } from "./home-skills";
import { isPathInside } from "./path-containment";
import { type ProviderClientOperationError, providerCall, providerFailure } from "./provider-client-effects";

/**
 * Workspace only for Claude has two parts, because the Claude sandbox covers Bash and nothing else.
 *
 * - Bash runs in the Claude sandbox, which lets it write only in the roots and the temporary folders. `failIfUnavailable` stops
 *   the query when the computer cannot make that sandbox, and no command may leave it.
 * - The file tools do not run in that sandbox. A `PreToolUse` hook returns `ask` for a write outside
 *   the roots and the temporary folders. Unlike `canUseTool`, a hook runs even when an allow rule in the user's Claude settings
 *   matches the tool, and `ask` then sends the write to `canUseTool`, which asks the user.
 *
 * Reads, the network and the MCP servers stay open, as the Access setting says. The folders that the
 * user excluded are denied in both parts: the sandbox denies Bash writes there, and the hook denies a
 * file tool's write there with no question to the user.
 *
 * The files in `.claude` of the workspace are not trusted: a Codex agent can write them before a
 * switch to Claude, because Codex cannot deny one path in a writable root while it takes a sandbox
 * mode. The Grok and OpenCode sandboxes deny them. Their `sandbox.filesystem.allowWrite`, `Edit(...)`
 * rules and hooks would widen this sandbox or run outside it. So the query loads the user settings
 * only, the workspace skills come back through `claudeWorkspaceSkillPlugin`, and
 * `CLAUDE_WORKSPACE_MANAGED_SETTINGS` stops the hooks of settings and skills.
 */
export function claudeWorkspaceSandbox(
  roots: readonly string[],
  excluded: readonly string[] = [],
): NonNullable<Settings["sandbox"]> {
  return {
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    filesystem: { allowWrite: writableRoots(roots), ...(excluded.length ? { denyWrite: [...excluded] } : {}) },
  };
}

/**
 * Only the hooks of managed settings run, and crew bot gives none. The SDK hook of
 * `claudeWorkspaceHooks` still runs. A hook in the frontmatter of a workspace skill does not.
 */
export const CLAUDE_WORKSPACE_MANAGED_SETTINGS: NonNullable<Options["managedSettings"]> = {
  allowManagedHooksOnly: true,
};

/**
 * A plugin named `crewbot` whose `skills` links to `.claude/skills` of the workspace, because Claude
 * reads that folder only with the project settings. Claude lists each skill as `crewbot:<name>` and
 * `/<name>` still works. The plugin folder is in `stateDirectory`, outside every root the agent can
 * write: a plugin can also start hooks and language servers, which run outside the sandbox.
 */
export const claudeWorkspaceSkillPlugin = Effect.fn("ClaudeWorkspace.skillPlugin")(function* (
  stateDirectory: string,
  cwd: string,
): Effect.fn.Return<SdkPluginConfig, ProviderClientOperationError> {
  const directory = join(stateDirectory, "claude-skill-plugins", createHash("sha256").update(cwd).digest("hex"));
  yield* providerCall(() => mkdir(join(directory, ".claude-plugin"), { recursive: true, mode: 0o700 }));
  yield* providerCall(() =>
    writeFile(join(directory, ".claude-plugin", "plugin.json"), `${JSON.stringify({ name: "crewbot" })}\n`),
  );
  const link = join(directory, "skills");
  const target = join(cwd, ".claude", "skills");
  if ((yield* currentLink(link)) !== target) {
    // A link made aside and renamed over the old one, so a query that starts at the same time never
    // sees the plugin without its skills.
    const staged = `${link}.${randomUUID()}`;
    yield* providerCall(() => symlink(target, staged, "junction"));
    yield* providerCall(() => rename(staged, link));
  }
  return { type: "local", path: directory };
});

/**
 * A plugin named `agents` with the user's skills in `~/.agents/skills`, because Claude does not read
 * that folder. A skill that Claude already reads from `<configDirectory>/skills` or `.claude/skills`
 * of the workspace is left out, so a skill that `npx skills` linked into both folders is listed once.
 * Claude lists each skill as `agents:<name>`, and `/<name>` still works. Each set of skills has a
 * folder of its own, named by its hash and never changed, so a query that runs keeps its skills when
 * the next one gets another set. Null when no skill is left.
 */
export const claudeHomeSkillPlugin = Effect.fn("ClaudeWorkspace.homeSkillPlugin")(function* (
  stateDirectory: string,
  configDirectory: string,
  cwd: string,
): Effect.fn.Return<SdkPluginConfig | null, ProviderClientOperationError> {
  const read = new Set([
    ...(yield* skillFolderNames(join(configDirectory, "skills"))),
    ...(yield* skillFolderNames(join(cwd, ".claude", "skills"))),
  ]);
  const skills = (yield* listHomeSkills()).filter((skill) => !read.has(skill.slug));
  if (skills.length === 0) return null;
  const hash = createHash("sha256")
    .update(skills.map((skill) => skill.directory).join("\0"))
    .digest("hex");
  const directory = join(stateDirectory, "claude-skill-plugins", `home-${hash}`);
  const manifest = join(directory, ".claude-plugin", "plugin.json");
  if (yield* pathExists(manifest)) return { type: "local", path: directory };
  // Made aside and renamed into place, so a query never sees a plugin without all its skills.
  const staged = `${directory}.${randomUUID()}`;
  yield* providerCall(() => mkdir(join(staged, ".claude-plugin"), { recursive: true, mode: 0o700 }));
  yield* providerCall(() =>
    writeFile(join(staged, ".claude-plugin", "plugin.json"), `${JSON.stringify({ name: "agents" })}\n`),
  );
  yield* providerCall(() => mkdir(join(staged, "skills")));
  for (const skill of skills)
    yield* providerCall(() => symlink(skill.directory, join(staged, "skills", skill.slug), "junction"));
  const moved = yield* Effect.result(providerCall(() => rename(staged, directory)));
  if (Result.isFailure(moved)) {
    // A query that started at the same time made the same folder first.
    yield* providerCall(() => rm(staged, { recursive: true, force: true }));
    if (!(yield* pathExists(manifest))) return yield* Effect.fail(moved.failure);
  }
  return { type: "local", path: directory };
});

const pathExists = Effect.fn("ClaudeWorkspace.pathExists")((path: string) =>
  providerCall(() => lstat(path)).pipe(
    Effect.as(true),
    Effect.catch((error) => (isMissingFileError(error.cause) ? Effect.succeed(false) : Effect.fail(error))),
  ),
);

const currentLink = Effect.fn("ClaudeWorkspace.currentLink")((path: string) =>
  providerCall(() => readlink(path)).pipe(
    Effect.catch((error) => (isMissingFileError(error.cause) ? Effect.succeed(null) : Effect.fail(error))),
  ),
);

const WRITE_TOOLS = ["Write", "Edit", "MultiEdit", "NotebookEdit"];
const READ_OR_SHELL_TOOLS = ["Read", "Grep", "Glob", "Bash"];
const KNOWLEDGE_FOLDER_RE = /[\\/]knowledge(?:$|[\\/])/i;
const KNOWLEDGE_DENY_REASON = "Access denied: managed knowledge storage cannot be accessed directly.";

export function claudeKnowledgeAccessMessage(): string {
  return KNOWLEDGE_DENY_REASON;
}

function extractShellTokens(segment: string): string[] {
  const tokens: string[] = [];
  const tokenPattern = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^']*)'|([^\s;|&<>()]+)/gu;
  for (const match of segment.matchAll(tokenPattern)) {
    const raw = match[1] ?? match[2] ?? match[3] ?? "";
    const trimmed = raw.trim();
    if (trimmed) tokens.push(trimmed);
  }
  return tokens;
}

function shellCandidatePaths(token: string): string[] {
  const cleaned = token.replace(/^(?:\d*[<>]+|&>)/u, "").replace(/^["']|["']$/gu, "");
  if (!cleaned) return [];
  const results = [cleaned];
  const eqIndex = cleaned.indexOf("=");
  if (eqIndex > 0 && eqIndex < cleaned.length - 1) {
    const rhs = cleaned.slice(eqIndex + 1).replace(/^["']|["']$/gu, "");
    if (rhs) results.push(rhs);
  }
  return results;
}

function isSameOrInsidePath(root: string, candidate: string): boolean {
  return process.platform === "win32"
    ? isPathInside(root.toLowerCase(), candidate.toLowerCase())
    : isPathInside(root, candidate);
}

export function claudeAccessInKnowledgeStorage(
  toolName: string,
  toolInput: unknown,
  cwd: string,
  excluded: readonly string[],
): string | null {
  const knowledgeRoots = excluded
    .filter((folder) => KNOWLEDGE_FOLDER_RE.test(folder.trim()))
    .map((raw) => {
      const resolved = resolve(raw);
      return {
        raw,
        resolved,
        canonical: resolveCanonicalPath(resolved),
      };
    });
  if (knowledgeRoots.length === 0 || !isDynamicRecord(toolInput)) return null;

  const isInsideKnowledge = (candidate: string, baseDir: string = cwd): boolean => {
    const resolved = resolve(baseDir, candidate);
    if (knowledgeRoots.some((root) => isSameOrInsidePath(root.resolved, resolved))) return true;
    const canonical = resolveCanonicalPath(resolved);
    return knowledgeRoots.some(
      (root) =>
        isSameOrInsidePath(root.canonical, canonical) ||
        isSameOrInsidePath(root.resolved, canonical) ||
        isSameOrInsidePath(root.canonical, resolved),
    );
  };

  if (toolName === "Bash") {
    const command = isString(toolInput.command) ? toolInput.command : "";
    if (!command) return null;
    const resolvedCwd = resolve(cwd);
    const canonicalCwd = resolveCanonicalPath(resolvedCwd);
    const cmdNormalized = command.replace(/\\/g, "/");
    const matchesTarget = (needle: string): boolean => {
      if (!needle || needle === ".") return false;
      return process.platform === "win32"
        ? cmdNormalized.toLowerCase().includes(needle.toLowerCase())
        : cmdNormalized.includes(needle);
    };

    for (const root of knowledgeRoots) {
      const normalized = root.resolved.replace(/\\/g, "/");
      const canonical = root.canonical.replace(/\\/g, "/");
      const rawNormalized = root.raw.replace(/\\/g, "/");
      const relFromResolved = relative(resolvedCwd, root.resolved).replace(/\\/g, "/");
      const relFromCanonical = relative(canonicalCwd, root.canonical).replace(/\\/g, "/");
      if (
        matchesTarget(normalized) ||
        matchesTarget(canonical) ||
        matchesTarget(rawNormalized) ||
        matchesTarget(relFromResolved) ||
        matchesTarget(relFromCanonical)
      ) {
        return root.raw;
      }
    }

    let effectiveCwd = resolvedCwd;
    const segments = command.split(/(?:&&|\|\||[;|\r\n])/u);
    for (const segment of segments) {
      const tokens = extractShellTokens(segment);
      if (tokens.length === 0) continue;
      if ((tokens[0] === "cd" || tokens[0] === "pushd") && tokens[1] && !tokens[1].startsWith("-")) {
        effectiveCwd = resolve(effectiveCwd, tokens[1]);
        if (isInsideKnowledge(effectiveCwd, effectiveCwd)) return tokens[1];
        continue;
      }
      for (const token of tokens) {
        if (token.startsWith("-") && !token.includes("=")) continue;
        for (const candidate of shellCandidatePaths(token)) {
          if (isInsideKnowledge(candidate, effectiveCwd) || isInsideKnowledge(candidate, resolvedCwd)) {
            return candidate;
          }
        }
      }
    }
    return null;
  }

  if (READ_OR_SHELL_TOOLS.includes(toolName) || WRITE_TOOLS.includes(toolName)) {
    const candidate = writePath(toolInput.file_path ?? toolInput.notebook_path ?? toolInput.path);
    if (candidate && isInsideKnowledge(candidate)) return candidate;
    if ((toolName === "Glob" || toolName === "Grep") && !candidate && isInsideKnowledge(".")) {
      return cwd;
    }
    if (toolName === "Glob" || toolName === "Grep") {
      const pattern = isString(toolInput.pattern)
        ? toolInput.pattern
        : isString(toolInput.glob)
          ? toolInput.glob
          : null;
      if (pattern && isInsideKnowledge(pattern)) return pattern;
    }
  }
  return null;
}

/**
 * Standalone `PreToolUse` hook blocking Read/Write/Grep/Glob/Bash access into `{userDataPath}/knowledge/`
 * regardless of whether Workspace-only mode is active (covers `full` / `ask` access modes).
 */
export function claudeKnowledgeHooks(cwd: string, knowledgeRoot: string): NonNullable<Options["hooks"]> {
  const matcher: HookCallbackMatcher = {
    matcher: [...WRITE_TOOLS, ...READ_OR_SHELL_TOOLS].join("|"),
    hooks: [
      async (input) => {
        if (input.hook_event_name !== "PreToolUse") return {};
        const denied = claudeAccessInKnowledgeStorage(input.tool_name, input.tool_input, cwd, [knowledgeRoot]);
        if (!denied) return {};
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: KNOWLEDGE_DENY_REASON,
          },
        };
      },
    ],
  };
  return { PreToolUse: [matcher] };
}

/**
 * The `PreToolUse` hook that denies a file tool's write in an excluded folder and sends one outside
 * the roots to `canUseTool`. Also blocks read/glob/grep/bash access into `{userDataPath}/knowledge/`.
 */
export function claudeWorkspaceHooks(
  cwd: string,
  roots: readonly string[],
  excluded: readonly string[] = [],
  knowledgeRoot?: string | null,
): NonNullable<Options["hooks"]> {
  const knowledgeTargets = knowledgeRoot ? [knowledgeRoot] : excluded;
  const writeMatcher: HookCallbackMatcher = {
    matcher: WRITE_TOOLS.join("|"),
    hooks: [
      async (input) => {
        if (input.hook_event_name !== "PreToolUse") return {};
        const kbDenied = claudeAccessInKnowledgeStorage(input.tool_name, input.tool_input, cwd, knowledgeTargets);
        if (kbDenied)
          return {
            hookSpecificOutput: {
              hookEventName: "PreToolUse",
              permissionDecision: "deny",
              permissionDecisionReason: KNOWLEDGE_DENY_REASON,
            },
          };
        const denied = await runCauseEffect(claudeWriteInExcluded(input.tool_name, input.tool_input, cwd, excluded));
        if (denied)
          return {
            hookSpecificOutput: {
              hookEventName: "PreToolUse",
              permissionDecision: "deny",
              permissionDecisionReason: claudeExcludedWriteMessage(denied),
            },
          };
        const target = await runCauseEffect(claudeWriteOutsideRoots(input.tool_name, input.tool_input, cwd, roots));
        if (!target) return {};
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "ask",
            permissionDecisionReason: `Workspace only: ${target} is outside the agent's workspace, the shared folder, the folders the user gave it and the temporary folders.`,
          },
        };
      },
    ],
  };
  const knowledgeReadMatcher: HookCallbackMatcher = {
    matcher: READ_OR_SHELL_TOOLS.join("|"),
    hooks: [
      async (input) => {
        if (input.hook_event_name !== "PreToolUse") return {};
        const denied = claudeAccessInKnowledgeStorage(input.tool_name, input.tool_input, cwd, knowledgeTargets);
        if (!denied) return {};
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: KNOWLEDGE_DENY_REASON,
          },
        };
      },
    ],
  };
  return { PreToolUse: [writeMatcher, knowledgeReadMatcher] };
}

/**
 * The path a file tool would write outside the roots and the temporary folders, or null when it writes
 * inside them or is not a file tool. Symbolic links are resolved, also a link to a file that does not
 * exist yet, so a link in the workspace that points outside it counts as outside. A path that cannot be
 * resolved counts as outside. Claude's own settings files in a root count as outside too: Workspace
 * only ignores them, but a Full access session or Claude in a terminal loads them and runs their hooks.
 */
export const claudeWriteOutsideRoots = Effect.fn("ClaudeWorkspace.writeOutsideRoots")(function* (
  toolName: string,
  toolInput: unknown,
  cwd: string,
  roots: readonly string[],
) {
  if (!WRITE_TOOLS.includes(toolName)) return null;
  const path = isDynamicRecord(toolInput) ? writePath(toolInput.file_path ?? toolInput.notebook_path) : null;
  if (!path) return "an unknown path";
  return yield* Effect.gen(function* () {
    const target = yield* resolveExisting(resolve(cwd, path));
    if (isClaudeSettingsFile(target)) return path;
    const realRoots = yield* Effect.forEach(writableRoots(roots), (root) => resolveExisting(resolve(root)), {
      concurrency: "unbounded",
    });
    return realRoots.some((root) => isPathInside(root, target)) ? null : path;
  }).pipe(Effect.catch(() => Effect.succeed(path)));
});

/** What Claude reads when the hook or `canUseTool` denies a write in an excluded folder. */
export function claudeExcludedWriteMessage(path: string): string {
  return `Workspace only: the user excluded the folder that holds ${path}. Do not write there.`;
}

/**
 * The path a file tool would write in an excluded folder, or null. A path that cannot be resolved
 * counts as in one when there are excluded folders, the same as `claudeWriteOutsideRoots`.
 */
export const claudeWriteInExcluded = Effect.fn("ClaudeWorkspace.writeInExcluded")(function* (
  toolName: string,
  toolInput: unknown,
  cwd: string,
  excluded: readonly string[],
) {
  if (excluded.length === 0 || !WRITE_TOOLS.includes(toolName)) return null;
  const path = isDynamicRecord(toolInput) ? writePath(toolInput.file_path ?? toolInput.notebook_path) : null;
  if (!path) return null;
  return yield* Effect.gen(function* () {
    const target = yield* resolveExisting(resolve(cwd, path));
    const realExcluded = yield* Effect.forEach(excluded, (folder) => resolveExisting(resolve(folder)), {
      concurrency: "unbounded",
    });
    return realExcluded.some((folder) => isPathInside(folder, target)) ? path : null;
  }).pipe(Effect.catch(() => Effect.succeed(path)));
});

function writableRoots(roots: readonly string[]): string[] {
  return [...roots, ...workspaceTemporaryPaths()];
}

function writePath(value: unknown): string | null {
  return isString(value) && value !== "" ? value : null;
}

function isClaudeSettingsFile(path: string): boolean {
  return basename(dirname(path)) === ".claude" && /^settings(\.local)?\.json$/.test(basename(path));
}

/** The same limit as Linux, so a loop of links fails and counts as outside. */
const MAX_LINKS = 40;

/**
 * The real path of `path`. A file that does not exist is resolved through its nearest folder that
 * does, and a link to a file that does not exist through the link's target. It throws for any other
 * error and for a loop of links.
 */
const resolveExisting = Effect.fn("ClaudeWorkspace.resolveExisting")(function* (
  path: string,
  links = 0,
): Effect.fn.Return<string, ProviderClientOperationError> {
  const real = yield* Effect.result(providerCall(() => realpath(path)));
  if (Result.isSuccess(real)) return real.success;
  if (!isMissingFileError(real.failure.cause)) return yield* real.failure;
  const info = yield* Effect.result(providerCall(() => lstat(path)));
  if (Result.isFailure(info)) {
    if (!isMissingFileError(info.failure.cause)) return yield* info.failure;
    const parent = dirname(path);
    return parent === path ? path : resolve(yield* resolveExisting(parent, links), basename(path));
  }
  if (!info.success.isSymbolicLink() || links >= MAX_LINKS)
    return yield* providerFailure(new Error(`Cannot resolve ${path}.`));
  const target = yield* providerCall(() => readlink(path));
  return yield* resolveExisting(resolve(dirname(path), target), links + 1);
});
