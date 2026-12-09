import type { SidebarPinnedItem } from "@crewbot/ui/features/sidebar/sidebar-pins";
import { z } from "zod";

/** The chat agent last opened on each server. */
export const AGENT_SELECTION_STORAGE_KEY = "crewbot:selected-agent:v1";

type AgentSelectionStorage = Pick<Storage, "getItem" | "setItem">;

const selectionSchema = z.record(z.string().min(1), z.string().min(1).nullable().catch(null));

/** Reads the agent of each server that `key` keeps. */
export function readAgentSelection(key: string, storage?: AgentSelectionStorage): Record<string, string> {
  try {
    const value = (storage ?? window.localStorage).getItem(key);
    const parsed = selectionSchema.safeParse(JSON.parse(value ?? "{}"));
    if (!parsed.success) return {};
    return Object.fromEntries(
      Object.entries(parsed.data).flatMap(([serverId, agentId]) => (agentId ? [[serverId, agentId]] : [])),
    );
  } catch {
    return {};
  }
}

export function writeAgentSelection(
  key: string,
  serverId: string,
  agentId: string,
  storage?: AgentSelectionStorage,
): void {
  try {
    const target = storage ?? window.localStorage;
    const selections = readAgentSelection(key, target);
    if (agentId) selections[serverId] = agentId;
    else delete selections[serverId];
    target.setItem(key, JSON.stringify(selections));
  } catch {
    // A local display preference must not block agent navigation.
  }
}

/**
 * Picks the default agent when there is no saved choice: the first pinned agent, else the first
 * agent in the list. Hidden agents give way unless every agent on the server is hidden.
 */
export function pickDefaultAgent<Agent extends { id: string }>(
  agents: readonly Agent[],
  pinnedItems: readonly SidebarPinnedItem[],
  hidden?: ReadonlySet<string>,
): Agent | undefined {
  if (agents.length === 0) return undefined;
  const visible = hidden && hidden.size > 0 ? agents.filter((agent) => !hidden.has(agent.id)) : agents;
  const pool = visible.length > 0 ? visible : agents;
  const byId = new Map(pool.map((agent) => [agent.id, agent]));
  for (const item of pinnedItems) {
    if (item.kind !== "agent") continue;
    const pinned = byId.get(item.id);
    if (pinned) return pinned;
  }
  return pool[0];
}

/**
 * Resolves the default agent only after sidebar pins have finished loading, so the UI shows a
 * placeholder instead of picking the first listed agent and then jumping to a pinned one.
 */
export function resolveDefaultAgent<Agent extends { id: string }>(options: {
  agents: readonly Agent[];
  pinnedItems: readonly SidebarPinnedItem[];
  pinsSettled: boolean;
  hidden?: ReadonlySet<string>;
}): Agent | undefined {
  if (!options.pinsSettled) return undefined;
  return pickDefaultAgent(options.agents, options.pinnedItems, options.hidden);
}
