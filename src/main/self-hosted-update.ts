import { readFileSync } from "node:fs";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { parse as parseYaml } from "yaml";

export const DEFAULT_SELF_HOSTED_WIN_UPDATE_URL = "https://zzyxiangnian.xyz/updates/win-v2";

const LOCALHOST_HTTP_HOSTS = new Set(["127.0.0.1", "localhost"]);

export interface SelfHostedUpdateFeed {
  readonly provider: "generic";
  readonly url: string;
}

export interface SelfHostedUpdateConfig extends SelfHostedUpdateFeed {
  readonly overrideFeedUrl: boolean;
}

function normalizeFeedUrl(parsed: URL): string {
  if (!parsed.search && !parsed.hash) {
    return parsed.toString().replace(/\/+$/u, "");
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/u, "");
  return parsed.toString();
}

/**
 * Validates a self-hosted generic update feed URL.
 * Requires HTTPS in production, allowing localhost HTTP only when
 * `CREWBOT_ALLOW_LOCALHOST_UPDATE_HTTP === "1"`.
 */
export function validateSelfHostedUpdateUrl(rawUrl: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (!parsed.hostname || parsed.username || parsed.password) return null;

  const hostname = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:") {
    return normalizeFeedUrl(parsed);
  }
  if (
    parsed.protocol === "http:" &&
    env.CREWBOT_ALLOW_LOCALHOST_UPDATE_HTTP === "1" &&
    LOCALHOST_HTTP_HOSTS.has(hostname)
  ) {
    return normalizeFeedUrl(parsed);
  }
  return null;
}

/** Parses `app-update.yml` and accepts only a validated self-hosted `generic` feed. */
export function parseSelfHostedAppUpdateYml(
  rawYaml: string,
  env: NodeJS.ProcessEnv = process.env,
): SelfHostedUpdateFeed | null {
  let parsed: unknown;
  try {
    parsed = parseYaml(rawYaml);
  } catch {
    return null;
  }
  if (!isDynamicRecord(parsed)) return null;
  if (parsed.provider !== "generic" || !isString(parsed.url)) return null;
  const url = validateSelfHostedUpdateUrl(parsed.url, env);
  if (url === null) return null;
  return { provider: "generic", url };
}

/**
 * Resolves the active self-hosted update feed configuration.
 * Prefers a valid `CREWBOT_UPDATE_FEED_URL` environment override, falling back to `app-update.yml`.
 */
export function resolveSelfHostedUpdateConfig(
  appUpdateYmlPath: string,
  env: NodeJS.ProcessEnv = process.env,
): SelfHostedUpdateConfig | null {
  const overrideRaw = env.CREWBOT_UPDATE_FEED_URL?.trim();
  if (overrideRaw) {
    const overrideUrl = validateSelfHostedUpdateUrl(overrideRaw, env);
    if (overrideUrl !== null) {
      return { provider: "generic", url: overrideUrl, overrideFeedUrl: true };
    }
  }

  let rawYaml: string;
  try {
    rawYaml = readFileSync(appUpdateYmlPath, "utf8");
  } catch {
    return null;
  }

  const parsed = parseSelfHostedAppUpdateYml(rawYaml, env);
  if (!parsed) return null;
  return { ...parsed, overrideFeedUrl: false };
}
