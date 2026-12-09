import type { CrewBotDesktopApi } from "@crewbot/contracts/ipc";

/**
 * What the usage panel reaches in main: the analytics of a server, its agents, and the events that
 * make the report stale.
 */
export interface UsagePort {
  agent: Pick<CrewBotDesktopApi["agent"], "getHostAnalytics" | "listAgents" | "onScopedEvent">;
  servers: Pick<CrewBotDesktopApi["servers"], "onEvent">;
}

/** Read on each call: tests and stories replace `window.crewbot` per case. */
export function usagePort(): UsagePort {
  return window.crewbot;
}
