import { describe, expect, it } from "vitest";
import {
  attachKbFromWorkbench,
  buildKnowledgeMessageTrace,
  createKnowledgeMessageTraceStore,
  disableKnowledgeForTurn,
  type KnowledgeTraceStorage,
  removeSelectedKbId,
  resetKnowledgeToDefault,
  resolveEffectiveKnowledgeSelection,
  toggleSelectedKbId,
} from "./kb-message-trace";

function createMemoryStorage(): KnowledgeTraceStorage & { raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => {
      raw.set(key, value);
    },
  };
}

describe("selectedKbIds 3-state machine & sent-message bubble trace store", () => {
  it("distinguishes undefined (default), [] (explicit cancel), and [...ids] (explicit)", () => {
    const defaults = ["kb_default"];

    expect(resolveEffectiveKnowledgeSelection(undefined, defaults)).toEqual({
      mode: "default",
      activeKbIds: ["kb_default"],
    });
    expect(resolveEffectiveKnowledgeSelection([], defaults)).toEqual({
      mode: "disabled",
      activeKbIds: [],
    });
    expect(resolveEffectiveKnowledgeSelection(["kb_custom"], defaults)).toEqual({
      mode: "explicit",
      activeKbIds: ["kb_custom"],
    });
  });

  it("transitions to explicit [] instead of undefined when removing the last default KB", () => {
    const defaults = ["kb_default"];

    // Toggling off the only default KB must yield [] so default policy does not snap back.
    expect(toggleSelectedKbId(undefined, "kb_default", defaults)).toEqual([]);
    expect(removeSelectedKbId(undefined, "kb_default", defaults)).toEqual([]);

    // Explicit disable & reset helpers preserve exact wire semantics.
    expect(disableKnowledgeForTurn()).toEqual([]);
    expect(resetKnowledgeToDefault()).toBeUndefined();

    // When no defaults exist, removing the only manually added KB returns to undefined.
    expect(removeSelectedKbId(["kb_only"], "kb_only", [])).toBeUndefined();
    expect(toggleSelectedKbId(["kb_only"], "kb_only", [])).toBeUndefined();
  });

  it("handles toggling additional KBs and workbench Add to Chat handoff", () => {
    expect(toggleSelectedKbId(undefined, "kb_extra", ["kb_default"])).toEqual(["kb_default", "kb_extra"]);
    expect(toggleSelectedKbId([], "kb_extra", ["kb_default"])).toEqual(["kb_extra"]);

    // Add to Chat from disabled [] mounts only the requested KB.
    expect(attachKbFromWorkbench([], "kb_target", ["kb_default"])).toEqual(["kb_target"]);
    // Add to Chat from default preserves defaults and appends the requested KB once.
    expect(attachKbFromWorkbench(undefined, "kb_target", ["kb_default"])).toEqual(["kb_default", "kb_target"]);
    expect(attachKbFromWorkbench(["kb_target"], "kb_target", ["kb_default"])).toEqual(["kb_target"]);
  });

  it("builds message trace snapshots accurately for all three states", () => {
    const names = new Map([
      ["kb_1", "Engineering Docs"],
      ["kb_2", "HR Policies"],
    ]);

    expect(buildKnowledgeMessageTrace(undefined, names)).toBeUndefined();
    expect(buildKnowledgeMessageTrace([], names)).toEqual({ mode: "none", items: [] });
    expect(buildKnowledgeMessageTrace(["kb_1", "kb_unknown", "kb_1"], names)).toEqual({
      mode: "explicit",
      items: [
        { id: "kb_1", name: "Engineering Docs" },
        { id: "kb_unknown", name: "kb_unknown" },
      ],
    });
  });

  it("persists traces across reload, rebinds pending -> confirmed messageId, and evicts LRU entries", () => {
    const storage = createMemoryStorage();
    const store = createKnowledgeMessageTraceStore(storage, 2);

    store.recordPending("client_1", { mode: "none", items: [] });
    expect(store.get("msg_1", "client_1")).toEqual({ mode: "none", items: [] });

    store.bindMessageId("client_1", "msg_1");
    expect(store.get("msg_1")).toEqual({ mode: "none", items: [] });

    // Exceed maxEntries=2 to verify bounded LRU eviction.
    store.recordPending("client_2", { mode: "explicit", items: [{ id: "kb_a", name: "Alpha" }] });
    store.bindMessageId("client_2", "msg_2");
    store.recordPending("client_3", { mode: "explicit", items: [{ id: "kb_b", name: "Beta" }] });
    store.bindMessageId("client_3", "msg_3");

    // Rehydrate a fresh store from persisted storage to simulate app reload.
    const reloaded = createKnowledgeMessageTraceStore(storage, 2);
    expect(reloaded.get("msg_1")).toBeUndefined();
    expect(reloaded.get("msg_2")).toEqual({ mode: "explicit", items: [{ id: "kb_a", name: "Alpha" }] });
    expect(reloaded.get("msg_3")).toEqual({ mode: "explicit", items: [{ id: "kb_b", name: "Beta" }] });

    reloaded.recordPending("client_drop", { mode: "none", items: [] });
    reloaded.discardPending("client_drop");
    expect(reloaded.get("msg_drop", "client_drop")).toBeUndefined();
  });

  it("recovers cleanly from corrupt storage payloads", () => {
    const storage = createMemoryStorage();
    storage.setItem("crewbot:kb-message-trace:v1", "{not valid json");
    const store = createKnowledgeMessageTraceStore(storage, 10);
    expect(store.get("msg_any")).toBeUndefined();
    store.recordPending("client_ok", { mode: "none", items: [] });
    expect(store.get("", "client_ok")).toEqual({ mode: "none", items: [] });
  });
});
