import type { DatabaseSync } from "node:sqlite";
import { AGENT_MEMORY_CONTEXT_BUDGET_BYTES, essentialMemoryBytes } from "@crewbot/contracts/agent-memory-context";
import type { MemoryEntry } from "@crewbot/contracts/ipc";
import { tokenizeCjkForFts } from "./cjk-fts";
import { databaseRows, requiredNumberColumn, requiredStringColumn } from "./database/database-rows";

/** Owns the agent-memory search index and selection schema, never the database facade. */
export const AGENT_MEMORY_SELECTION_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS agent_memory_selections (
    memory_id TEXT PRIMARY KEY REFERENCES projection_agent_memories(memory_id) ON DELETE CASCADE,
    inclusion TEXT NOT NULL DEFAULT 'searchable' CHECK(inclusion IN ('essential', 'searchable')),
    user_controlled INTEGER NOT NULL DEFAULT 0 CHECK(user_controlled IN (0, 1)),
    revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0)
  );
  CREATE VIRTUAL TABLE IF NOT EXISTS agent_memory_search USING fts5(
    text, content='projection_agent_memories', content_rowid='rowid', tokenize='unicode61'
  );
  CREATE TRIGGER IF NOT EXISTS agent_memory_insert AFTER INSERT ON projection_agent_memories BEGIN
    INSERT INTO agent_memory_selections(memory_id) VALUES (new.memory_id);
    INSERT INTO agent_memory_search(rowid, text) VALUES (new.rowid, new.text);
  END;
  CREATE TRIGGER IF NOT EXISTS agent_memory_update AFTER UPDATE ON projection_agent_memories BEGIN
    INSERT INTO agent_memory_search(agent_memory_search, rowid, text) VALUES ('delete', old.rowid, old.text);
    INSERT INTO agent_memory_search(rowid, text) VALUES (new.rowid, new.text);
    UPDATE agent_memory_selections SET revision = revision + 1 WHERE memory_id = new.memory_id;
  END;
  CREATE TRIGGER IF NOT EXISTS agent_memory_delete AFTER DELETE ON projection_agent_memories BEGIN
    INSERT INTO agent_memory_search(agent_memory_search, rowid, text) VALUES ('delete', old.rowid, old.text);
  END;
`;

/** Shared by migration and text-only imports. Call within the caller's transaction. */
export function initializeAgentMemorySelection(db: DatabaseSync, agentId: string): void {
  const rows = databaseRows(
    db
      .prepare(
        `SELECT m.memory_id, m.text, m.origin, s.inclusion, s.user_controlled FROM projection_agent_memories m
     LEFT JOIN agent_memory_selections s USING(memory_id) WHERE m.agent_id = ?
     ORDER BY CASE m.origin WHEN 'manual' THEN 0 ELSE 1 END, m.updated_at DESC, m.memory_id`,
      )
      .all(agentId),
  );
  const entries = rows.map((row) => {
    const origin = requiredStringColumn(row, "origin");
    if (origin !== "manual" && origin !== "automatic") throw new Error("Invalid memory origin.");
    const memory: Pick<MemoryEntry, "id" | "text" | "origin"> = {
      id: requiredStringColumn(row, "memory_id"),
      text: requiredStringColumn(row, "text"),
      origin,
    };
    return { memory, userControlled: row.user_controlled === 1, essential: row.inclusion === "essential" };
  });
  const selected = entries.filter((entry) => entry.userControlled && entry.essential).map((entry) => entry.memory);
  for (const { memory, userControlled } of entries) {
    if (userControlled) continue;
    const essential = essentialMemoryBytes([...selected, memory]) <= AGENT_MEMORY_CONTEXT_BUDGET_BYTES;
    if (essential) selected.push(memory);
    db.prepare(`INSERT INTO agent_memory_selections(memory_id, inclusion) VALUES (?, ?)
      ON CONFLICT(memory_id) DO UPDATE SET inclusion = excluded.inclusion, revision = revision + 1
      WHERE user_controlled = 0`).run(memory.id, essential ? "essential" : "searchable");
  }
}

export function migrateAgentMemorySelection(db: DatabaseSync): void {
  db.exec(AGENT_MEMORY_SELECTION_SCHEMA_SQL);
  db.exec("INSERT INTO agent_memory_search(agent_memory_search) VALUES ('rebuild')");
  for (const row of databaseRows(db.prepare("SELECT DISTINCT agent_id FROM projection_agent_memories").all())) {
    initializeAgentMemorySelection(db, requiredStringColumn(row, "agent_id"));
  }
}

/**
 * Migration 62: standalone CJK bi-gram FTS5 index beside `agent_memory_search`.
 *
 * `agent_memory_search` (v32) stays untouched for shipped migration parity, while
 * `agent_memory_search_cjk` stores bi-gram + continuous-run tokens keyed by the same rowid as
 * `projection_agent_memories`. DELETE and text-UPDATE triggers keep the index safe under direct
 * SQL edits, and `AgentMemoryStore` / `backfillAgentMemoryCjkSearch` populate tokenized rows.
 */
export const AGENT_MEMORY_CJK_SEARCH_SCHEMA_SQL = `
  CREATE VIRTUAL TABLE IF NOT EXISTS agent_memory_search_cjk USING fts5(
    text, tokenize='unicode61'
  );
  CREATE TRIGGER IF NOT EXISTS agent_memory_cjk_delete AFTER DELETE ON projection_agent_memories BEGIN
    DELETE FROM agent_memory_search_cjk WHERE rowid = old.rowid;
  END;
  CREATE TRIGGER IF NOT EXISTS agent_memory_cjk_update AFTER UPDATE OF text ON projection_agent_memories BEGIN
    DELETE FROM agent_memory_search_cjk WHERE rowid = old.rowid;
  END;
`;

/** Upserts one agent memory row into `agent_memory_search_cjk` with bi-gram CJK tokenization. */
export function syncAgentMemoryCjkRow(db: DatabaseSync, rowid: number | bigint, text: string): void {
  db.prepare("DELETE FROM agent_memory_search_cjk WHERE rowid = ?").run(rowid);
  db.prepare("INSERT INTO agent_memory_search_cjk(rowid, text) VALUES (?, ?)").run(rowid, tokenizeCjkForFts(text));
}

/** Indexes any `projection_agent_memories` rows missing from `agent_memory_search_cjk`. */
export function backfillAgentMemoryCjkSearch(db: DatabaseSync, agentId?: string): number {
  const missing = databaseRows(
    agentId === undefined
      ? db
          .prepare(
            `SELECT m.rowid AS row_id, m.text FROM projection_agent_memories m
             WHERE NOT EXISTS (SELECT 1 FROM agent_memory_search_cjk s WHERE s.rowid = m.rowid)`,
          )
          .all()
      : db
          .prepare(
            `SELECT m.rowid AS row_id, m.text FROM projection_agent_memories m
             WHERE m.agent_id = ?
               AND NOT EXISTS (SELECT 1 FROM agent_memory_search_cjk s WHERE s.rowid = m.rowid)`,
          )
          .all(agentId),
  );
  if (missing.length === 0) return 0;
  const insert = db.prepare("INSERT INTO agent_memory_search_cjk(rowid, text) VALUES (?, ?)");
  for (const row of missing) {
    insert.run(requiredNumberColumn(row, "row_id"), tokenizeCjkForFts(requiredStringColumn(row, "text")));
  }
  return missing.length;
}

/** Creates the CJK bi-gram FTS5 index and backfills every existing agent memory. */
export function migrateAgentMemoryCjkSearch(db: DatabaseSync): void {
  db.exec(AGENT_MEMORY_CJK_SEARCH_SCHEMA_SQL);
  db.exec("DELETE FROM agent_memory_search_cjk");
  backfillAgentMemoryCjkSearch(db);
}
