// The GitHub App that the built-in GitHub connection signs in to.
//
// `bun scripts/create-github-app.ts` creates the app and prints its Client ID. A Client ID is
// public: device flow and refresh need nothing else, and the client secret never ships.

/** The public GitHub App "crew-bot-desktop". With no Client ID, the connection is not offered. */
const GITHUB_APP_CLIENT_ID = "Iv23liaTFGsGS2UJuQtN";
const GITHUB_APP_SLUG = "crew-bot-desktop";

export interface GitHubAppConfig {
  clientId: string;
  slug: string;
}

/**
 * The configured app, or null. `CREWBOT_GITHUB_CLIENT_ID` and `CREWBOT_GITHUB_APP_SLUG` override it.
 */
export function githubAppConfig(env: NodeJS.ProcessEnv = process.env): GitHubAppConfig | null {
  const clientId = env.CREWBOT_GITHUB_CLIENT_ID?.trim() || GITHUB_APP_CLIENT_ID;
  const slug = env.CREWBOT_GITHUB_APP_SLUG?.trim() || GITHUB_APP_SLUG;
  if (!/^[A-Za-z0-9.]+$/u.test(clientId) || !/^[a-z0-9-]+$/u.test(slug)) return null;
  return { clientId, slug };
}
