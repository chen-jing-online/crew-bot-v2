import type { SidebarPinnedItem } from "@crewbot/ui/features/sidebar/sidebar-pins";
import { describe, expect, it } from "vitest";
import {
  AGENT_SELECTION_STORAGE_KEY,
  pickDefaultAgent,
  readAgentSelection,
  resolveDefaultAgent,
  writeAgentSelection,
} from "./agent-selection";

const AGENTS = [{ id: "chief" }, { id: "research" }, { id: "sales" }];

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("agent-selection", () => {
  it("reads and writes per-server agent selection", () => {
    const storage = memoryStorage();
    expect(readAgentSelection(AGENT_SELECTION_STORAGE_KEY, storage)).toEqual({});
    writeAgentSelection(AGENT_SELECTION_STORAGE_KEY, "local", "research", storage);
    expect(readAgentSelection(AGENT_SELECTION_STORAGE_KEY, storage)).toEqual({ local: "research" });
    writeAgentSelection(AGENT_SELECTION_STORAGE_KEY, "local", "", storage);
    expect(readAgentSelection(AGENT_SELECTION_STORAGE_KEY, storage)).toEqual({});
  });

  it("prefers the first pinned agent before the first listed agent", () => {
    const pinned: SidebarPinnedItem[] = [
      { kind: "channel", id: "channel-launch-plan" },
      { kind: "agent", id: "research" },
      { kind: "agent", id: "sales" },
    ];
    expect(pickDefaultAgent(AGENTS, pinned)).toEqual({ id: "research" });
  });

  it("falls back to the first visible agent when no agent is pinned", () => {
    expect(pickDefaultAgent(AGENTS, [])).toEqual({ id: "chief" });
    expect(pickDefaultAgent(AGENTS, [], new Set(["chief"]))).toEqual({ id: "research" });
  });

  it("skips hidden pinned agents unless every agent is hidden", () => {
    const pinned: SidebarPinnedItem[] = [{ kind: "agent", id: "chief" }];
    expect(pickDefaultAgent(AGENTS, pinned, new Set(["chief"]))).toEqual({ id: "research" });
    expect(pickDefaultAgent(AGENTS, pinned, new Set(["chief", "research", "sales"]))).toEqual({ id: "chief" });
  });

  it("waits until sidebar pins settle before choosing a default agent", () => {
    expect(resolveDefaultAgent({ agents: AGENTS, pinnedItems: [], pinsSettled: false })).toBeUndefined();
    const pinned: SidebarPinnedItem[] = [{ kind: "agent", id: "sales" }];
    expect(resolveDefaultAgent({ agents: AGENTS, pinnedItems: pinned, pinsSettled: true })).toEqual({ id: "sales" });
    expect(resolveDefaultAgent({ agents: AGENTS, pinnedItems: [], pinsSettled: true })).toEqual({ id: "chief" });
  });
});
