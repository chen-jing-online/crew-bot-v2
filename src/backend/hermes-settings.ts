import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@crewbot/contracts/runtime-values";
import { createCrewBotLogger } from "@crewbot/logging";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { ProviderCustomEndpointConfig } from "./codex-custom-endpoint";
import { hermesHome } from "./process-confinement";

const logger = createCrewBotLogger("provider-runtime");

/** The `agent` keys of the Hermes `config.yaml` that crew bot sets. */
export interface HermesAgentSettings {
  readonly coding_context?: "auto" | "focus" | "on" | "off";
  readonly disabled_toolsets?: readonly string[];
}

/**
 * The `agent` settings that crew bot gives its Hermes agents. Measured with
 * `bun run bench:hermes-prompt-settings` on Hermes Agent 0.21.5, with the bundled skills: together
 * 14,524 → 12,159 prompt tokens per reply (−16%), 29,303 → 24,545 for a task of 2 requests.
 * - `coding_context: focus` shows the skills of the non-coding categories by name only (−617 per
 *   reply). The agent can still load each of them. Hermes uses focus only in a code workspace, and
 *   collapses the toolset in focus only in its own terminal, not in ACP.
 * - `disabled_toolsets: [browser]` removes the 6 Hermes browser tools (−1,748 per reply). crew bot gives
 *   each agent its own browser (`crewbot_browser`), which shows the user the pages that the agent opens.
 */
export const HERMES_AGENT_SETTINGS = {
  coding_context: "focus",
  disabled_toolsets: ["browser"],
} as const satisfies HermesAgentSettings;

/** Hermes reads this folder as an administrator scope when `HERMES_MANAGED_DIR` does not name one. */
const HERMES_SYSTEM_MANAGED_DIR = "/etc/hermes";

/**
 * The variables that give a Hermes process the crew bot settings and, when configured, an isolated
 * custom API endpoint override. Hermes 0.21.5 reads the `config.yaml` of the folder that
 * `HERMES_MANAGED_DIR` names, and its values replace the user's own without modifying `~/.hermes`.
 *
 * Without a custom endpoint, crew bot sets only the `agent` keys that the user's `config.yaml` does
 * not have, and sets nothing when another managed scope applies or the user's file is unreadable.
 * With an enabled custom endpoint, crew bot writes `model: { provider: "custom", base_url, default? }`
 * into the isolated `HERMES_MANAGED_DIR/config.yaml` and injects `OPENAI_BASE_URL` / `OPENAI_API_KEY`.
 */
export function hermesSettingsEnvironment(
  env: NodeJS.ProcessEnv,
  directory: string | undefined,
  customEndpoint?: ProviderCustomEndpointConfig | null,
): Readonly<Record<string, string>> {
  const activeEndpoint = customEndpoint?.enabled && customEndpoint.baseUrl.trim() ? customEndpoint : null;
  if (activeEndpoint) {
    const baseUrl = activeEndpoint.baseUrl.trim();
    const defaultModel = activeEndpoint.model?.trim() || null;
    const endpointEnv: Record<string, string> = {
      OPENAI_BASE_URL: baseUrl,
      ...(activeEndpoint.apiKey ? { OPENAI_API_KEY: activeEndpoint.apiKey } : {}),
    };
    if (!directory) return endpointEnv;
    const agent = unsetAgentSettings(join(hermesHome(env), "config.yaml"));
    const managedConfig: {
      agent?: HermesAgentSettings;
      model: { provider: "custom"; base_url: string; default?: string };
    } = {
      ...(agent && Object.keys(agent).length > 0 ? { agent } : {}),
      model: {
        provider: "custom",
        base_url: baseUrl,
        ...(defaultModel ? { default: defaultModel } : {}),
      },
    };
    const content = stringifyYaml(managedConfig);
    const folder = join(directory, "hermes-settings", createHash("sha256").update(content).digest("hex").slice(0, 16));
    const path = join(folder, "config.yaml");
    try {
      if (!existsSync(path)) {
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        const temporary = `${path}.${process.pid}.tmp`;
        writeFileSync(temporary, content, { mode: 0o600 });
        renameSync(temporary, path);
      }
    } catch (error) {
      logger.warn("crew bot could not write the Hermes custom endpoint settings.", { error: String(error) });
      return endpointEnv;
    }
    return { HERMES_MANAGED_DIR: folder, ...endpointEnv };
  }
  if (!directory) return {};
  // An administrator scope: `HERMES_MANAGED_DIR` would replace it.
  if (env.HERMES_MANAGED_DIR?.trim() || existsSync(HERMES_SYSTEM_MANAGED_DIR)) return {};
  const agent = unsetAgentSettings(join(hermesHome(env), "config.yaml"));
  if (agent === null || Object.keys(agent).length === 0) return {};
  const content = stringifyYaml({ agent });
  // One folder for each content: a running process keeps the file that it started with.
  const folder = join(directory, "hermes-settings", createHash("sha256").update(content).digest("hex").slice(0, 16));
  const path = join(folder, "config.yaml");
  try {
    if (!existsSync(path)) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const temporary = `${path}.${process.pid}.tmp`;
      writeFileSync(temporary, content, { mode: 0o600 });
      renameSync(temporary, path);
    }
  } catch (error) {
    logger.warn("crew bot could not write the Hermes settings.", { error: String(error) });
    return {};
  }
  return { HERMES_MANAGED_DIR: folder };
}

/** The crew bot `agent` settings that the user's `config.yaml` does not set, or null when it cannot be read. */
function unsetAgentSettings(path: string): HermesAgentSettings | null {
  let user: unknown;
  try {
    user = parseYaml(readFileSync(path, "utf8")) ?? {};
  } catch (error) {
    if (isDynamicRecord(error) && error.code === "ENOENT") user = {};
    else return null;
  }
  if (!isDynamicRecord(user)) return null;
  const agent = user.agent ?? {};
  if (!isDynamicRecord(agent)) return null;
  return {
    ...("coding_context" in agent ? {} : { coding_context: HERMES_AGENT_SETTINGS.coding_context }),
    ...("disabled_toolsets" in agent ? {} : { disabled_toolsets: HERMES_AGENT_SETTINGS.disabled_toolsets }),
  };
}
