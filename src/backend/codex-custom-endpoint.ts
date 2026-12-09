// Isolated Codex custom model provider configuration (`CODEX_HOME/config.toml`).
// Generates a content-hashed directory under crew bot's `providerStateDirectory` so the user's
// own `~/.codex/config.toml` and `~/.codex/auth.json` are never touched.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type CodexWireApi,
  type CustomEndpointProviderId,
  DEFAULT_CODEX_WIRE_API,
  hasControlCharacters,
} from "@crewbot/contracts/ipc";
import { createCrewBotLogger } from "@crewbot/logging";

const logger = createCrewBotLogger("provider-runtime");

/** Model provider key written into Codex's isolated `config.toml`. */
export const CODEX_CUSTOM_PROVIDER_ID = "crewbot_custom";

/** Environment variable that Codex reads for the custom endpoint API key. */
export const CODEX_CUSTOM_API_KEY_ENV = "CREWBOT_CODEX_CUSTOM_API_KEY";

/** Main/backend-only runtime custom endpoint config passed into `ProviderClientContext`. */
export interface ProviderCustomEndpointConfig {
  readonly provider: CustomEndpointProviderId;
  readonly enabled: boolean;
  readonly baseUrl: string;
  readonly apiKey: string | null;
  readonly model: string | null;
  readonly wireApi?: CodexWireApi;
}

/** Formats a string as a valid single-line TOML basic string. */
function tomlString(value: string): string {
  if (hasControlCharacters(value)) {
    throw new Error("Codex custom endpoint value contains an unsupported control character.");
  }
  return JSON.stringify(value);
}

/**
 * Renders an isolated Codex `config.toml` pointing Codex at `[model_providers.crewbot_custom]`.
 * Plaintext API keys are never written to disk; Codex reads the key from `CODEX_CUSTOM_API_KEY_ENV`.
 */
export function renderCodexCustomConfigToml(
  config: Pick<ProviderCustomEndpointConfig, "baseUrl" | "model" | "wireApi">,
): string {
  const baseUrl = config.baseUrl.trim();
  const model = config.model?.trim() || null;
  const wireApi = config.wireApi ?? DEFAULT_CODEX_WIRE_API;
  const lines = [
    `model_provider = ${tomlString(CODEX_CUSTOM_PROVIDER_ID)}`,
    ...(model ? [`model = ${tomlString(model)}`] : []),
    "",
    `[model_providers.${CODEX_CUSTOM_PROVIDER_ID}]`,
    `name = ${tomlString("Custom Endpoint")}`,
    `base_url = ${tomlString(baseUrl)}`,
    `env_key = ${tomlString(CODEX_CUSTOM_API_KEY_ENV)}`,
    `wire_api = ${tomlString(wireApi)}`,
    "requires_openai_auth = false",
    "",
  ];
  return lines.join("\n");
}

/**
 * Writes the isolated `config.toml` into `<stateDirectory>/codex-custom-endpoint/<hash>/` and
 * returns the environment overrides (`CODEX_HOME` and optional `CREWBOT_CODEX_CUSTOM_API_KEY`).
 * Returns `{}` when no active custom endpoint is configured or no state directory is available.
 */
export function codexCustomEndpointEnvironment(
  config: ProviderCustomEndpointConfig | null | undefined,
  stateDirectory: string | undefined,
): Readonly<Record<string, string>> {
  if (!config?.enabled || !config.baseUrl.trim() || !stateDirectory) return {};
  let content: string;
  try {
    content = renderCodexCustomConfigToml(config);
  } catch (error) {
    logger.warn("crew bot could not render the Codex custom endpoint config.", { error: String(error) });
    return {};
  }
  const hash = createHash("sha256").update(content).digest("hex").slice(0, 16);
  const folder = join(stateDirectory, "codex-custom-endpoint", hash);
  const configPath = join(folder, "config.toml");
  try {
    if (!existsSync(configPath)) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const temporary = `${configPath}.${process.pid}.tmp`;
      writeFileSync(temporary, content, { mode: 0o600 });
      renameSync(temporary, configPath);
    }
  } catch (error) {
    logger.warn("crew bot could not write the Codex custom endpoint config.", { error: String(error) });
    return {};
  }
  return {
    CODEX_HOME: folder,
    ...(config.apiKey ? { [CODEX_CUSTOM_API_KEY_ENV]: config.apiKey } : {}),
  };
}
