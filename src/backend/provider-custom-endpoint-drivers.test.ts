import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClientSideConnection, InitializeResponse } from "@agentclientprotocol/sdk";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  CODEX_CUSTOM_API_KEY_ENV,
  CODEX_CUSTOM_PROVIDER_ID,
  codexCustomEndpointEnvironment,
  type ProviderCustomEndpointConfig,
  renderCodexCustomConfigToml,
} from "./codex-custom-endpoint";
import { hermesSettingsEnvironment } from "./hermes-settings";
import {
  claudeAgentEnvironment,
  codexClientEnvironment,
  createHermesAuthenticator,
  hermesClientEnvironment,
  NO_PROVIDER_CREDENTIALS,
  type ProviderClientContext,
  requireProviderDriver,
} from "./provider-drivers";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeContext(
  stateDir: string,
  endpoints: Partial<Record<"claude" | "codex" | "hermes", ProviderCustomEndpointConfig | null>>,
): ProviderClientContext {
  return {
    ...NO_PROVIDER_CREDENTIALS,
    providerStateDirectory: stateDir,
    customEndpoint: (provider) => endpoints[provider] ?? null,
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("custom API endpoint driver injection", () => {
  it("injects Claude Code custom endpoint env vars when enabled and injects nothing when disabled", () => {
    const stateDir = makeTempDir("crewbot-claude-endpoint-");
    const activeContext = makeContext(stateDir, {
      claude: {
        provider: "claude",
        enabled: true,
        baseUrl: "https://relay.example.com",
        apiKey: "sk-claude-relay-token",
        model: "relay-pro-4",
      },
    });
    const env = claudeAgentEnvironment(activeContext)();
    expect(env.ANTHROPIC_BASE_URL).toBe("https://relay.example.com");
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe("sk-claude-relay-token");
    expect(env.ANTHROPIC_MODEL).toBe("relay-pro-4");

    // Disabled config must inject none of the override variables.
    const disabledContext = makeContext(stateDir, {
      claude: {
        provider: "claude",
        enabled: false,
        baseUrl: "https://relay.example.com",
        apiKey: "sk-claude-relay-token",
        model: "relay-pro-4",
      },
    });
    const disabledEnv = claudeAgentEnvironment(disabledContext)();
    expect(disabledEnv.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(disabledEnv.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(disabledEnv.ANTHROPIC_MODEL).toBeUndefined();

    // Absent config also injects nothing.
    const emptyEnv = claudeAgentEnvironment(makeContext(stateDir, {}))();
    expect(emptyEnv.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(emptyEnv.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(emptyEnv.ANTHROPIC_MODEL).toBeUndefined();
  });

  it("generates isolated Codex CODEX_HOME/config.toml with wire_api switching without touching user ~/.codex", () => {
    const stateDir = makeTempDir("crewbot-codex-endpoint-");
    const userCodexDir = makeTempDir("crewbot-user-codex-");
    const userConfigPath = join(userCodexDir, "config.toml");
    writeFileSync(userConfigPath, 'model_provider = "openai"\n', "utf8");

    const cli = { executable: "/usr/local/bin/codex", version: "0.156.0", source: "managed" as const };
    const responsesContext = makeContext(stateDir, {
      codex: {
        provider: "codex",
        enabled: true,
        baseUrl: "https://gateway.example.com/v1",
        apiKey: "sk-codex-custom-key",
        model: "codex-relay-1",
        wireApi: "responses",
      },
    });

    const responsesEnv = codexClientEnvironment(cli, responsesContext);
    expect(responsesEnv.CODEX_HOME).toBeDefined();
    expect(responsesEnv.CODEX_HOME?.startsWith(join(stateDir, "codex-custom-endpoint"))).toBe(true);
    expect(responsesEnv[CODEX_CUSTOM_API_KEY_ENV]).toBe("sk-codex-custom-key");

    const responsesToml = readFileSync(join(responsesEnv.CODEX_HOME ?? "", "config.toml"), "utf8");
    expect(responsesToml).toContain(`model_provider = "${CODEX_CUSTOM_PROVIDER_ID}"`);
    expect(responsesToml).toContain('model = "codex-relay-1"');
    expect(responsesToml).toContain(`[model_providers.${CODEX_CUSTOM_PROVIDER_ID}]`);
    expect(responsesToml).toContain('base_url = "https://gateway.example.com/v1"');
    expect(responsesToml).toContain(`env_key = "${CODEX_CUSTOM_API_KEY_ENV}"`);
    expect(responsesToml).toContain('wire_api = "responses"');
    expect(responsesToml).toContain("requires_openai_auth = false");
    // Plaintext API key must NEVER be written to config.toml.
    expect(responsesToml).not.toContain("sk-codex-custom-key");

    // Switching wire_api to "chat" produces a distinct isolated config.toml.
    const chatConfig: ProviderCustomEndpointConfig = {
      provider: "codex",
      enabled: true,
      baseUrl: "https://gateway.example.com/v1",
      apiKey: "sk-codex-custom-key",
      model: null,
      wireApi: "chat",
    };
    const chatEnv = codexCustomEndpointEnvironment(chatConfig, stateDir);
    expect(chatEnv.CODEX_HOME).toBeDefined();
    expect(chatEnv.CODEX_HOME).not.toBe(responsesEnv.CODEX_HOME);
    const chatToml = readFileSync(join(chatEnv.CODEX_HOME ?? "", "config.toml"), "utf8");
    expect(chatToml).toContain('wire_api = "chat"');
    expect(chatToml).not.toContain("\nmodel = ");
    expect(renderCodexCustomConfigToml(chatConfig)).toBe(chatToml);

    // User's own Codex config.toml remains untouched.
    expect(readFileSync(userConfigPath, "utf8")).toBe('model_provider = "openai"\n');

    // validateAccount allows custom endpoint mode without ChatGPT login, and enforces login when off.
    const codexDriver = requireProviderDriver("codex");
    expect(() => codexDriver.validateAccount({ type: "custom" }, responsesContext)).not.toThrow();
    const disabledContext = makeContext(stateDir, {
      codex: { ...chatConfig, enabled: false },
    });
    expect(() => codexDriver.validateAccount({ type: "custom" }, disabledContext)).toThrow();
    const disabledEnv = codexClientEnvironment(cli, disabledContext);
    expect(disabledEnv.CODEX_HOME).toBeUndefined();
    expect(disabledEnv[CODEX_CUSTOM_API_KEY_ENV]).toBeUndefined();
  });

  it("writes isolated Hermes HERMES_MANAGED_DIR/config.yaml + OPENAI env vars and bypasses hermes-setup check", async () => {
    const stateDir = makeTempDir("crewbot-hermes-state-");
    const fakeHermesHome = makeTempDir("crewbot-hermes-home-");
    mkdirSync(fakeHermesHome, { recursive: true });
    const userHermesConfig = join(fakeHermesHome, "config.yaml");
    writeFileSync(userHermesConfig, "agent:\n  coding_context: on\n", "utf8");

    const customConfig: ProviderCustomEndpointConfig = {
      provider: "hermes",
      enabled: true,
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-hermes-custom-key",
      model: "open-model-70b",
    };

    const env = hermesSettingsEnvironment({ HERMES_HOME: fakeHermesHome }, stateDir, customConfig);
    expect(env.HERMES_MANAGED_DIR).toBeDefined();
    expect(env.HERMES_MANAGED_DIR?.startsWith(join(stateDir, "hermes-settings"))).toBe(true);
    expect(env.OPENAI_BASE_URL).toBe("https://api.example.com/v1");
    expect(env.OPENAI_API_KEY).toBe("sk-hermes-custom-key");

    const managedYamlPath = join(env.HERMES_MANAGED_DIR ?? "", "config.yaml");
    expect(existsSync(managedYamlPath)).toBe(true);
    const managedRaw = readFileSync(managedYamlPath, "utf8");
    expect(managedRaw).not.toContain("sk-hermes-custom-key");
    const parsed = parseYaml(managedRaw);
    expect(parsed.model).toEqual({
      provider: "custom",
      base_url: "https://api.example.com/v1",
      default: "open-model-70b",
    });
    // User's existing coding_context is respected while unset disabled_toolsets is still merged.
    expect(parsed.agent).toEqual({ disabled_toolsets: ["browser"] });
    // User's own ~/.hermes/config.yaml is untouched.
    expect(readFileSync(userHermesConfig, "utf8")).toBe("agent:\n  coding_context: on\n");

    // Disabled endpoint injects no OPENAI_* vars and writes no model override.
    const disabledContext = makeContext(stateDir, {
      hermes: { ...customConfig, enabled: false },
    });
    const disabledEnv = hermesClientEnvironment(disabledContext, { HERMES_HOME: fakeHermesHome }, false);
    expect(disabledEnv.OPENAI_BASE_URL).toBeUndefined();
    expect(disabledEnv.OPENAI_API_KEY).toBeUndefined();
    if (disabledEnv.HERMES_MANAGED_DIR) {
      const disabledParsed = parseYaml(readFileSync(join(disabledEnv.HERMES_MANAGED_DIR, "config.yaml"), "utf8"));
      expect(disabledParsed.model).toBeUndefined();
    }

    // Hermes authenticator bypasses hermes-setup auth error when active, and enforces it when off.
    const activeContext = makeContext(stateDir, { hermes: customConfig });
    const fakeConnection: ClientSideConnection = Object.create(null);
    const setupOnlyInit: InitializeResponse = {
      protocolVersion: 1,
      authMethods: [{ id: "hermes-setup", name: "Hermes Setup" }],
    };
    await expect(
      Effect.runPromise(createHermesAuthenticator(activeContext)(fakeConnection, setupOnlyInit)),
    ).resolves.toBeUndefined();
    await expect(
      Effect.runPromise(createHermesAuthenticator(disabledContext)(fakeConnection, setupOnlyInit)),
    ).rejects.toThrow();
  });
});
