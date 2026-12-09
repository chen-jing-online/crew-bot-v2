// @vitest-environment node

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { AgentMemoryStore } from "./agent-memory-store";
import { buildCjkFtsQuery, expandUnspacedRun, tokenizeCjkForFts } from "./cjk-fts";
import { CrewBotDatabase } from "./crewbot-database";
import { migrateCrewBotDatabase } from "./crewbot-database-schema";
import { runCauseEffect } from "./effect-boundary";

const tempRoots: string[] = [];
const rawConnections: DatabaseSync[] = [];
const openDatabases: CrewBotDatabase[] = [];

async function createMemoryStore(): Promise<{ db: CrewBotDatabase; store: AgentMemoryStore }> {
  const root = await mkdtemp(join(tmpdir(), "crewbot-cjk-fts-"));
  tempRoots.push(root);
  const db = new CrewBotDatabase(root);
  openDatabases.push(db);
  await runCauseEffect(db.initialize());
  return { db, store: new AgentMemoryStore(db) };
}

afterEach(async () => {
  for (const db of openDatabases.splice(0)) db.close();
  for (const conn of rawConnections.splice(0)) conn.close();
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("CJK bi-gram FTS5 tokenizer & query builder", () => {
  it("expands continuous CJK runs into full run + overlapping 2-grams + trailing char while keeping ASCII untouched", () => {
    expect(tokenizeCjkForFts("The quarterly report is due on Fridays in Kraków.")).toBe(
      "The quarterly report is due on Fridays in Kraków.",
    );
    expect(expandUnspacedRun("税")).toBe("税");
    expect(expandUnspacedRun("合同")).toBe("合同 同");
    expect(expandUnspacedRun("合同违约")).toBe("合同违约 合同 同违 违约 约");
    expect(tokenizeCjkForFts("2026年Q1季度财务报表已完成")).toBe(
      "2026 年 Q1 季度财务报表已完成 季度 度财 财务 务报 报表 表已 已完 完成 成",
    );
  });

  it("builds exact adjacent bi-gram phrases for multi-char CJK queries and preserves English stem prefixes", () => {
    expect(buildCjkFtsQuery("季度财务报表")).toBe('"季度 度财 财务 务报 报表"');
    expect(buildCjkFtsQuery("合同违约")).toBe('"合同 同违 违约"');
    expect(buildCjkFtsQuery("合同")).toBe('"合同"');
    expect(buildCjkFtsQuery("税")).toBe('"税"*');
    expect(buildCjkFtsQuery("2026季度财务报表")).toBe('("2026" AND "季度 度财 财务 务报 报表")');
    expect(buildCjkFtsQuery("closing Fridays")).toBe('("closing" OR "clos"*) OR ("Fridays" OR "Frid"*)');
    expect(buildCjkFtsQuery("   !!!   ")).toBeNull();
  });
});

describe("SQLite FTS5 Chinese full-text search in AgentMemoryStore", () => {
  it("matches multi-character Chinese phrases and substrings natively via FTS5 with zero false positives", async () => {
    const { db, store } = await createMemoryStore();
    const m1 = store.createManual("agent-cn", "2026年第一季度财务报表已完成外部审计并归档。");
    const m2 = store.createManual("agent-cn", "补充协议第8条明确了供应商合同违约赔偿上限为合同总额的20%。");
    const m3 = store.createManual("agent-cn", "季度经营例会改在每周四下午三点召开。");
    store.createManual("other-agent", "其他助手的季度财务报表不应泄露给当前助手。");

    // Multi-char Chinese substring hits directly via FTS5
    const q1 = store.search("agent-cn", "季度财务报表");
    expect(q1.memories.map((m) => m.id)).toEqual([m1.id]);

    const q2 = store.search("agent-cn", "合同违约");
    expect(q2.memories.map((m) => m.id)).toEqual([m2.id]);

    // 2-char and 3-char substrings inside longer Chinese runs
    expect(store.search("agent-cn", "财务报表").memories.map((m) => m.id)).toEqual([m1.id]);
    expect(store.search("agent-cn", "违约赔偿").memories.map((m) => m.id)).toEqual([m2.id]);
    expect(
      store
        .search("agent-cn", "季度")
        .memories.map((m) => m.id)
        .sort(),
    ).toEqual([m1.id, m3.id].sort());

    // Single-char query including final char of a run ("档" / "额")
    expect(store.search("agent-cn", "档").memories.map((m) => m.id)).toEqual([m1.id]);

    // Mixed ASCII + Chinese query without spaces
    expect(store.search("agent-cn", "2026季度财务报表").memories.map((m) => m.id)).toEqual([m1.id]);

    // Non-contiguous or reversed character pairs must NOT false-match
    expect(store.search("agent-cn", "合违").memories).toEqual([]);
    expect(store.search("agent-cn", "约违").memories).toEqual([]);
    expect(store.search("agent-cn", "季度违约").memories).toEqual([]);

    // Confirm hits truly live in SQLite FTS5 `agent_memory_search_cjk`
    const ftsCount = db.connection
      .prepare(
        "SELECT COUNT(*) AS count FROM agent_memory_search_cjk WHERE agent_memory_search_cjk MATCH '\"季度 度财 财务 务报 报表\"'",
      )
      .get();
    expect(ftsCount).toEqual({ count: 2 }); // agent-cn + other-agent
  });

  it("ranks multi-term Chinese hits above partial matches via BM25 and stays synced on update & delete", async () => {
    const { db, store } = await createMemoryStore();
    const partial = store.createManual("agent-rank", "本季度客户拜访计划已更新。");
    const exactBoth = store.createManual("agent-rank", "第一季度财务审计结论确认无合同违约事项。");

    const ranked = store.search("agent-rank", "季度 审计");
    expect(ranked.memories.map((m) => m.id)[0]).toBe(exactBoth.id);
    expect(ranked.memories.map((m) => m.id)).toContain(partial.id);

    // Update replaces indexed tokens so stale Chinese text no longer matches
    store.updateManual("agent-rank", exactBoth.id, "第二季度预算审批流程调整为双签制。");
    expect(store.search("agent-rank", "合同违约").memories).toEqual([]);
    expect(store.search("agent-rank", "预算审批").memories.map((m) => m.id)).toEqual([exactBoth.id]);

    // Delete removes tokens via trigger cleanly
    store.delete("agent-rank", exactBoth.id);
    expect(store.search("agent-rank", "预算审批").memories).toEqual([]);
    expect(
      db.connection
        .prepare("INSERT INTO agent_memory_search_cjk(agent_memory_search_cjk) VALUES ('integrity-check')")
        .run(),
    ).toBeDefined();
  });

  it("preserves English/ASCII exact, stem-prefix, and accented Unicode search parity", async () => {
    const { store } = await createMemoryStore();
    const m1 = store.createManual("agent-en", "The Warsaw office closes early on Fridays in Kraków.");
    const m2 = store.createManual("agent-en", "Use the client VPN before deploying production migrations.");

    expect(store.search("agent-en", "closing").memories.map((m) => m.id)).toEqual([m1.id]);
    expect(store.search("agent-en", "Kraków").memories.map((m) => m.id)).toEqual([m1.id]);
    expect(store.search("agent-en", "VPN migrations").memories.map((m) => m.id)).toEqual([m2.id]);
  });

  it("backfills pre-existing Chinese memories cleanly when migrating from schema v61 to v62", () => {
    const db = new DatabaseSync(":memory:");
    rawConnections.push(db);
    db.exec("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    db.exec(`CREATE TEMP TRIGGER stop_at_61 BEFORE INSERT ON schema_migrations WHEN new.version > 61
      BEGIN SELECT RAISE(ABORT, 'fixture stop'); END;`);
    expect(() => migrateCrewBotDatabase(db)).toThrow("migration to version 62 failed");
    db.exec("DROP TRIGGER stop_at_61");

    // Seed Chinese + English memories on schema v61 before migration 62 exists
    db.prepare(
      `INSERT INTO projection_agent_memories
       (memory_id, agent_id, text, normalized_text, origin, source_turn_id, created_at, updated_at, last_event_sequence, site)
       VALUES (?, ?, ?, ?, 'manual', NULL, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', ?, NULL)`,
    ).run(
      "mem-cn-1",
      "chief",
      "集团2026年季度财务报表需在次月5日前提交。",
      "集团2026年季度财务报表需在次月5日前提交。",
      1,
    );
    db.prepare(
      `INSERT INTO projection_agent_memories
       (memory_id, agent_id, text, normalized_text, origin, source_turn_id, created_at, updated_at, last_event_sequence, site)
       VALUES (?, ?, ?, ?, 'manual', NULL, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', ?, NULL)`,
    ).run("mem-cn-2", "chief", "若发生合同违约情形应立即启动法务复核。", "若发生合同违约情形应立即启动法务复核。", 2);

    migrateCrewBotDatabase(db);
    expect(db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({ version: 62 });

    const hitsFinance = db
      .prepare(
        `SELECT m.memory_id FROM agent_memory_search_cjk
         JOIN projection_agent_memories m ON m.rowid = agent_memory_search_cjk.rowid
         WHERE agent_memory_search_cjk MATCH ?`,
      )
      .all(buildCjkFtsQuery("季度财务报表") ?? "");
    expect(hitsFinance).toEqual([{ memory_id: "mem-cn-1" }]);

    const hitsContract = db
      .prepare(
        `SELECT m.memory_id FROM agent_memory_search_cjk
         JOIN projection_agent_memories m ON m.rowid = agent_memory_search_cjk.rowid
         WHERE agent_memory_search_cjk MATCH ?`,
      )
      .all(buildCjkFtsQuery("合同违约") ?? "");
    expect(hitsContract).toEqual([{ memory_id: "mem-cn-2" }]);

    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  });
});
