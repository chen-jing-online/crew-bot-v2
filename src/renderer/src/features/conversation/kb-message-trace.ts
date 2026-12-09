import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import type { KnowledgeMessageTrace, KnowledgeTraceItem } from "@crewbot/ui/data";

export type { KnowledgeMessageTrace, KnowledgeTraceItem };

/**
 * Three-state per-turn KB selection contract shared with `SendMessageInput.selectedKbIds`:
 * - `undefined`: inherit default policy (`default_open ∪ botBound` within ACL ceiling)
 * - `[]`: explicit turn-level cancel (mount zero KBs, overriding defaults)
 * - `[...ids]`: explicit turn-level mount list
 */
export type KnowledgeSelectionState = readonly string[] | undefined;

export type KnowledgeSelectionMode = "default" | "explicit" | "disabled";

export interface ResolvedKnowledgeSelection {
  readonly mode: KnowledgeSelectionMode;
  readonly activeKbIds: readonly string[];
}

export interface KnowledgeTraceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface KnowledgeMessageTraceStore {
  recordPending(clientMessageId: string, trace: KnowledgeMessageTrace): void;
  bindMessageId(clientMessageId: string, messageId: string): void;
  discardPending(clientMessageId: string): void;
  get(messageId: string, clientMessageId?: string): KnowledgeMessageTrace | undefined;
}

const TRACE_STORAGE_KEY = "crewbot:kb-message-trace:v1";
const DEFAULT_MAX_TRACE_ENTRIES = 200;

function dedupeIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of ids) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/** Resolves the currently effective KB ids and UI mode from a draft's 3-state `selectedKbIds`. */
export function resolveEffectiveKnowledgeSelection(
  selection: KnowledgeSelectionState,
  defaultKbIds: readonly string[],
): ResolvedKnowledgeSelection {
  if (selection === undefined) {
    return { mode: "default", activeKbIds: dedupeIds(defaultKbIds) };
  }
  const active = dedupeIds(selection);
  if (active.length === 0) {
    return { mode: "disabled", activeKbIds: [] };
  }
  return { mode: "explicit", activeKbIds: active };
}

/**
 * Toggles `kbId` inside a 3-state composer selection without ever conflating explicit `[]` cancel
 * with `undefined` default inheritance.
 */
export function toggleSelectedKbId(
  selection: KnowledgeSelectionState,
  kbId: string,
  defaultKbIds: readonly string[],
): string[] | undefined {
  const target = kbId.trim();
  if (!target) return selection === undefined ? undefined : [...selection];

  const defaults = dedupeIds(defaultKbIds);
  const current = selection === undefined ? defaults : dedupeIds(selection);
  const hasTarget = current.includes(target);

  if (!hasTarget) {
    return [...current, target];
  }

  const remaining = current.filter((id) => id !== target);
  if (remaining.length > 0) return remaining;
  // Removing the last active KB when defaults exist must send `[]` so defaults do not snap back.
  return defaults.length > 0 ? [] : undefined;
}

/** Removes a mounted KB pill from the composer context bar, preserving explicit `[]` cancel. */
export function removeSelectedKbId(
  selection: KnowledgeSelectionState,
  kbId: string,
  defaultKbIds: readonly string[],
): string[] | undefined {
  const target = kbId.trim();
  if (!target) return selection === undefined ? undefined : [...selection];
  const defaults = dedupeIds(defaultKbIds);
  const current = selection === undefined ? defaults : dedupeIds(selection);
  if (!current.includes(target)) {
    return selection === undefined ? undefined : [...current];
  }
  const remaining = current.filter((id) => id !== target);
  if (remaining.length > 0) return remaining;
  return defaults.length > 0 ? [] : undefined;
}

/** Explicitly disables all KBs for the current turn (`selectedKbIds: []`). */
export function disableKnowledgeForTurn(): string[] {
  return [];
}

/** Restores default policy inheritance for the current turn (`selectedKbIds: undefined`). */
export function resetKnowledgeToDefault(): undefined {
  return undefined;
}

/**
 * Handles the Knowledge Workbench "Add to Chat" handoff: ensures `kbId` is explicitly mounted in
 * the active draft without dropping already-mounted KBs.
 */
export function attachKbFromWorkbench(
  selection: KnowledgeSelectionState,
  kbId: string,
  defaultKbIds: readonly string[],
): string[] {
  const target = kbId.trim();
  if (!target) return selection ? dedupeIds(selection) : dedupeIds(defaultKbIds);
  if (selection !== undefined && selection.length === 0) {
    return [target];
  }
  const base = selection === undefined ? dedupeIds(defaultKbIds) : dedupeIds(selection);
  return base.includes(target) ? base : [...base, target];
}

/**
 * Builds the bubble trace snapshot recorded when a user sends a message:
 * - `undefined` selection -> no override trace (`undefined`)
 * - `[]` selection -> `{ mode: "none", items: [] }`
 * - `[...ids]` -> `{ mode: "explicit", items }`
 */
export function buildKnowledgeMessageTrace(
  selectedKbIds: KnowledgeSelectionState,
  kbNamesById: ReadonlyMap<string, string>,
): KnowledgeMessageTrace | undefined {
  if (selectedKbIds === undefined) return undefined;
  const ids = dedupeIds(selectedKbIds);
  if (ids.length === 0) {
    return { mode: "none", items: [] };
  }
  return {
    mode: "explicit",
    items: ids.map((id) => ({ id, name: kbNamesById.get(id)?.trim() || id })),
  };
}

function decodeTrace(value: unknown): KnowledgeMessageTrace | null {
  if (!isDynamicRecord(value) || !isString(value.mode) || !Array.isArray(value.items)) return null;
  if (value.mode === "none") {
    return value.items.length === 0 ? { mode: "none", items: [] } : null;
  }
  if (value.mode !== "explicit") return null;
  const items: KnowledgeTraceItem[] = [];
  for (const item of value.items) {
    if (!isDynamicRecord(item) || !isString(item.id) || !isString(item.name)) return null;
    const id = item.id.trim();
    const name = item.name.trim();
    if (!id || !name) return null;
    items.push({ id, name });
  }
  return items.length > 0 ? { mode: "explicit", items } : null;
}

function defaultBrowserStorage(): KnowledgeTraceStorage | null {
  try {
    if (typeof globalThis.localStorage === "undefined") return null;
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/**
 * Bounded persistent LRU store mapping `clientMessageId` and confirmed `messageId` to the per-turn
 * KB mount snapshot used when sending a message, keeping bubble traces intact across reload without
 * requiring backend database schema changes.
 */
export function createKnowledgeMessageTraceStore(
  storage: KnowledgeTraceStorage | null = defaultBrowserStorage(),
  maxEntries = DEFAULT_MAX_TRACE_ENTRIES,
): KnowledgeMessageTraceStore {
  const limit = Math.max(1, Math.trunc(maxEntries));
  const persisted = new Map<string, KnowledgeMessageTrace>();
  const pending = new Map<string, KnowledgeMessageTrace>();

  const load = () => {
    if (!storage) return;
    try {
      const raw = storage.getItem(TRACE_STORAGE_KEY);
      if (!raw) return;
      for (const [key, trace] of decodeStoredEntries(JSON.parse(raw))) {
        persisted.set(key, trace);
      }
      trimToLimit(persisted, limit);
    } catch {
      // Corrupt or unavailable storage starts cleanly in memory.
    }
  };

  const save = () => {
    if (!storage) return;
    try {
      storage.setItem(TRACE_STORAGE_KEY, JSON.stringify([...persisted.entries()]));
    } catch {
      // Storage quota full or unavailable; entries remain in memory for the current session.
    }
  };

  const touchPersisted = (id: string, trace: KnowledgeMessageTrace) => {
    persisted.delete(id);
    persisted.set(id, trace);
    trimToLimit(persisted, limit);
    save();
  };

  load();

  return {
    recordPending(clientMessageId, trace) {
      const key = clientMessageId.trim();
      if (!key) return;
      pending.delete(key);
      pending.set(key, trace);
      trimToLimit(pending, limit);
      touchPersisted(key, trace);
    },

    bindMessageId(clientMessageId, messageId) {
      const clientKey = clientMessageId.trim();
      const confirmedKey = messageId.trim();
      if (!confirmedKey) return;
      const trace = clientKey ? (pending.get(clientKey) ?? persisted.get(clientKey)) : undefined;
      if (!trace) return;
      if (clientKey) {
        pending.delete(clientKey);
        if (clientKey !== confirmedKey) persisted.delete(clientKey);
      }
      touchPersisted(confirmedKey, trace);
    },

    discardPending(clientMessageId) {
      const key = clientMessageId.trim();
      if (!key) return;
      pending.delete(key);
      if (persisted.delete(key)) save();
    },

    get(messageId, clientMessageId) {
      const id = messageId.trim();
      if (id) {
        const direct = persisted.get(id) ?? pending.get(id);
        if (direct) return direct;
      }
      const clientId = clientMessageId?.trim();
      if (clientId) {
        return pending.get(clientId) ?? persisted.get(clientId);
      }
      return undefined;
    },
  };
}

function decodeStoredEntries(value: unknown): Array<[string, KnowledgeMessageTrace]> {
  if (!Array.isArray(value)) return [];
  const entries: Array<[string, KnowledgeMessageTrace]> = [];
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 2 || !isString(entry[0])) continue;
    const trace = decodeTrace(entry[1]);
    if (trace) entries.push([entry[0], trace]);
  }
  return entries;
}

function trimToLimit<V>(map: Map<string, V>, limit: number): void {
  for (const oldest of map.keys()) {
    if (map.size <= limit) break;
    map.delete(oldest);
  }
}

export const knowledgeMessageTraceStore = createKnowledgeMessageTraceStore();
