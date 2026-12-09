// Local-only custom API endpoint overrides for built-in providers (Claude Code, Codex, Hermes).
// Unlike `ipc-custom-providers.ts` (which registers OpenAI-compatible endpoints on OpenCode / Pi
// and participates in the Team API), these overrides live exclusively on this computer and inject
// isolated environment / config files when spawning the built-in CLI without touching the user's
// own `~/.claude`, `~/.codex`, or `~/.hermes` directories.
//
// Security boundary: the plaintext `apiKey` travels renderer → main only on save, is encrypted at
// rest by OS safeStorage, and NEVER returns across IPC. `isProviderCustomEndpointSummary` enforces
// that neither `apiKey` nor `secret` exists on any response payload.

import type { AgentProviderId } from "./agent-providers";
import { isBoundedString } from "./ipc-bounded-values";
import { isBoolean, isDynamicRecord, isOneOf, isString } from "./runtime-values";

/** Built-in providers that support a local custom API endpoint override. */
export const CUSTOM_ENDPOINT_PROVIDERS = ["claude", "codex", "hermes"] as const satisfies readonly AgentProviderId[];
export type CustomEndpointProviderId = (typeof CUSTOM_ENDPOINT_PROVIDERS)[number];

export function isCustomEndpointProvider(value: unknown): value is CustomEndpointProviderId {
  return isOneOf(CUSTOM_ENDPOINT_PROVIDERS, value);
}

/** Wire protocol options supported by Codex custom model providers. */
export const CODEX_WIRE_APIS = ["responses", "chat"] as const;
export type CodexWireApi = (typeof CODEX_WIRE_APIS)[number];
export const DEFAULT_CODEX_WIRE_API: CodexWireApi = "responses";

export function isCodexWireApi(value: unknown): value is CodexWireApi {
  return isOneOf(CODEX_WIRE_APIS, value);
}

/** Hard length limits for custom endpoint fields before they reach safeStorage or spawned CLIs. */
export const PROVIDER_CUSTOM_ENDPOINT_LIMITS = {
  baseUrl: 2_048,
  apiKey: 4_096,
  model: 256,
} as const;

/** Safe summary sent from main to renderer. Plaintext API keys never leave main. */
export interface ProviderCustomEndpointSummary {
  provider: CustomEndpointProviderId;
  enabled: boolean;
  baseUrl: string;
  model: string | null;
  /** Present only for `codex`. */
  wireApi?: CodexWireApi;
  hasApiKey: boolean;
}

/**
 * Payload sent from renderer to main to create or update a provider's custom endpoint.
 * - `apiKey === undefined`: keep the stored ciphertext (allowed only when `baseUrl` keeps the same origin).
 * - `apiKey === null`: explicitly clear any stored key.
 * - non-empty string: encrypt and replace the stored key.
 */
export interface SetProviderCustomEndpointInput {
  provider: CustomEndpointProviderId;
  enabled: boolean;
  baseUrl: string;
  apiKey?: string | null;
  model?: string | null;
  wireApi?: CodexWireApi;
}

export type ProviderCustomEndpointUrlIssue = "required" | "too-long" | "invalid" | "protocol" | "credentials";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * Validates a custom endpoint base URL: HTTPS for any host, or plain HTTP strictly on localhost /
 * loopback (`localhost`, `127.0.0.1`, `[::1]`). Rejects embedded URL credentials and oversize strings.
 */
export function validateProviderCustomEndpointUrl(value: string): ProviderCustomEndpointUrlIssue | null {
  const trimmed = value.trim();
  if (!trimmed) return "required";
  if (trimmed.length > PROVIDER_CUSTOM_ENDPOINT_LIMITS.baseUrl) return "too-long";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "invalid";
  }
  if (parsed.username || parsed.password) return "credentials";
  if (parsed.protocol === "https:") return parsed.hostname ? null : "invalid";
  if (parsed.protocol === "http:") {
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) ? null : "protocol";
  }
  return "protocol";
}

/** Control characters (CR, LF, NUL) are rejected to prevent TOML/YAML/env injection. */
export function hasControlCharacters(value: string): boolean {
  return /[\r\n\0]/.test(value);
}

/**
 * Fail-closed guard for main → renderer summaries. Rejects any payload carrying `apiKey` or `secret`
 * keys so secret leakage across the IPC boundary is structurally impossible.
 */
export function isProviderCustomEndpointSummary(value: unknown): value is ProviderCustomEndpointSummary {
  return (
    isDynamicRecord(value) &&
    !("apiKey" in value) &&
    !("secret" in value) &&
    isCustomEndpointProvider(value.provider) &&
    isBoolean(value.enabled) &&
    isBoundedString(value.baseUrl, PROVIDER_CUSTOM_ENDPOINT_LIMITS.baseUrl) &&
    value.baseUrl.length > 0 &&
    (value.model === null || (isString(value.model) && value.model.length <= PROVIDER_CUSTOM_ENDPOINT_LIMITS.model)) &&
    (value.wireApi === undefined || isCodexWireApi(value.wireApi)) &&
    isBoolean(value.hasApiKey)
  );
}
