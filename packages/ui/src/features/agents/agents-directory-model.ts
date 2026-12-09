export type AgentsDirectoryTab = "active" | "hidden";
export type AgentsDirectorySort = "recent" | "name" | "pinned";

export interface AgentsDirectoryItem {
  id: string;
  name: string;
  title?: string | undefined;
  description?: string | undefined;
  avatarSeed?: string | undefined;
  avatarUrl?: string | null | undefined;
  updatedAtMs: number;
  updatedLabel: string;
  working?: boolean | undefined;
  pinned?: boolean | undefined;
  hidden?: boolean | undefined;
}

export interface AgentsDirectoryFilter {
  tab: AgentsDirectoryTab;
  query: string;
  sort: AgentsDirectorySort;
}

/** Filters agents by active/hidden tab and query, then applies directory sort order. */
export function filterAndSortDirectoryAgents(
  items: readonly AgentsDirectoryItem[],
  filter: AgentsDirectoryFilter,
): AgentsDirectoryItem[] {
  const normalizedQuery = filter.query.trim().toLowerCase();
  const matchesTab = (item: AgentsDirectoryItem) => (filter.tab === "hidden" ? Boolean(item.hidden) : !item.hidden);
  const matchesQuery = (item: AgentsDirectoryItem) => {
    if (!normalizedQuery) return true;
    const haystack = [item.name, item.title ?? "", item.description ?? ""].join("\n").toLowerCase();
    return haystack.includes(normalizedQuery);
  };

  const filtered = items.filter((item) => matchesTab(item) && matchesQuery(item));
  return [...filtered].sort((left, right) => {
    if (filter.sort === "name") {
      return left.name.localeCompare(right.name);
    }
    if (filter.sort === "pinned") {
      const pinDiff = Number(Boolean(right.pinned)) - Number(Boolean(left.pinned));
      if (pinDiff !== 0) return pinDiff;
    }
    const timeDiff = right.updatedAtMs - left.updatedAtMs;
    if (timeDiff !== 0) return timeDiff;
    return left.name.localeCompare(right.name);
  });
}
