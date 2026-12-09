// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { KbBuildPlan, KbBuildRunStatus, KbExcludedSummary } from "@crewbot/contracts/knowledge-builder";
import { afterEach, describe, expect, it } from "vitest";
import { KbDatabase, type KbScanItemRecord, type KbScanSessionStats } from "./kb-db";

function makeExcludedSummary(): KbExcludedSummary {
  return {
    video: { count: 0, totalBytes: 0, samples: [] },
    archive: { count: 0, totalBytes: 0, samples: [] },
    image_ocr_off: { count: 0, totalBytes: 0, samples: [] },
    oversized: { count: 0, totalBytes: 0, samples: [] },
    unsupported: { count: 0, totalBytes: 0, samples: [] },
    symlink: { count: 0, totalBytes: 0, samples: [] },
    duplicate_hash: { count: 0, totalBytes: 0, samples: [] },
    blacklisted: { count: 0, totalBytes: 0, samples: [] },
    unreadable: { count: 0, totalBytes: 0, samples: [] },
    truncated_cap: { count: 0, totalBytes: 0, samples: [] },
  };
}

function makeScanStats(rootLabel = "docs"): KbScanSessionStats {
  return {
    rootLabel,
    truncated: false,
    totalCandidatesSeen: 2,
    admittedCount: 2,
    admittedBytes: 2048,
    whitelist: {
      document: [".docx"],
      spreadsheet: [".xlsx"],
      pdf: [".pdf"],
      markdown: [".md"],
      presentation: [".pptx"],
      text: [".txt"],
      image: [],
      ocrEnabled: false,
    },
    costEstimate: {
      rawDirBytes: 2048,
      filteredBytes: 2048,
      netNewDiskBytes: 2048,
      freeDiskBytes: 100_000_000,
      diskEnough: true,
      over1GbWarning: false,
      estimatedTokensMin: 100,
      estimatedTokensMax: 200,
      estimatedCostCnyRange: [0, 0],
      estimatedDurationSeconds: 2,
      warnings: [],
    },
    dedupSavedBytes: 0,
    draftOrTempCount: 0,
  };
}

function makePlan(scanSessionId: string, planId = "plan_test_1"): KbBuildPlan {
  return {
    planId,
    scanSessionId,
    summary: "Test plan",
    bases: [
      {
        refId: "base_1",
        target: { mode: "create", name: "Knowledge Base 1" },
      },
    ],
    items: [
      {
        fileRefId: "fref_item_001",
        targetBaseRef: "base_1",
        folderPath: "guides",
        title: "Guide.md",
      },
    ],
    recommendedVerifyQueries: ["guide topic"],
  };
}

function makeScanItem(scanSessionId: string, suffix: string): KbScanItemRecord {
  return {
    scanSessionId,
    fileRefId: `fref_${suffix}`,
    absPath: `/tmp/src/${suffix}.md`,
    relativePath: `guides/${suffix}.md`,
    filename: `${suffix}.md`,
    ext: ".md",
    byteSize: 1024,
    mtimeMs: 1_700_000_000_000,
    sha256: `sha_${suffix}`,
    status: "admitted",
    excludedReason: null,
    isDraftOrTemp: false,
    duplicateOfFileRefId: null,
    suggestedFolder: "guides",
  };
}

describe("KbDatabase KB-1.5 scan sessions, build runs, recovery, and legacy upgrade", () => {
  const tempDirs: string[] = [];

  const makeTempDir = (prefix: string): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("initializes the 4 KB-1.5 tables and saves/queries/expires scan sessions and items", () => {
    const db = new KbDatabase(":memory:");
    try {
      const tables = db.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map((row) => String(row.name ?? ""));

      for (const expectedTable of [
        "knowledge_scan_sessions",
        "knowledge_scan_items",
        "knowledge_build_runs",
        "knowledge_build_items",
      ]) {
        expect(tables).toContain(expectedTable);
      }

      const createdAt = "2026-01-01T10:00:00.000Z";
      const expiresAt = "2026-01-01T12:00:00.000Z";
      const items = [makeScanItem("scan_1", "alpha_001"), makeScanItem("scan_1", "beta_002")];

      db.saveScanSession({
        id: "scan_1",
        roots: ["/tmp/src"],
        excludedSummary: makeExcludedSummary(),
        stats: makeScanStats("src"),
        items,
        createdAt,
        expiresAt,
      });

      const active = db.getScanSession("scan_1", "2026-01-01T11:00:00.000Z");
      expect(active).not.toBeNull();
      expect(active?.id).toBe("scan_1");
      expect(active?.roots).toEqual(["/tmp/src"]);
      expect(active?.stats.rootLabel).toBe("src");

      // Returns null at or past expiry
      expect(db.getScanSession("scan_1", expiresAt)).toBeNull();
      expect(db.getScanSession("scan_1", "2026-01-01T12:00:01.000Z")).toBeNull();
      expect(db.getScanSession("scan_missing", "2026-01-01T11:00:00.000Z")).toBeNull();

      // Querying scan items
      expect(db.getScanItemsByFrefs("scan_1")).toHaveLength(2);
      expect(db.getScanItemsByFrefs("scan_1", [])).toEqual([]);
      const subset = db.getScanItemsByFrefs("scan_1", ["fref_beta_002"]);
      expect(subset).toHaveLength(1);
      expect(subset[0]?.fileRefId).toBe("fref_beta_002");
      expect(subset[0]?.absPath).toBe("/tmp/src/beta_002.md");
    } finally {
      db.close();
    }
  });

  it("purgeExpiredScanSessions preserves sessions referenced by non-terminal runs and purges terminal/unreferenced ones", () => {
    const db = new KbDatabase(":memory:");
    try {
      const createdAt = "2026-01-01T08:00:00.000Z";
      const expiredAt = "2026-01-01T10:00:00.000Z";
      const futureAt = "2026-01-01T14:00:00.000Z";
      const purgeNow = "2026-01-01T11:00:00.000Z";

      const nonTerminalStatuses: KbBuildRunStatus[] = ["running", "paused", "completed_with_errors", "cancelled"];
      for (const status of nonTerminalStatuses) {
        const sessionId = `scan_${status}`;
        db.saveScanSession({
          id: sessionId,
          roots: [`/tmp/${status}`],
          excludedSummary: makeExcludedSummary(),
          stats: makeScanStats(status),
          items: [makeScanItem(sessionId, `${status}_01`)],
          createdAt,
          expiresAt: expiredAt,
        });
        db.createBuildRun({
          buildId: `bld_${status}`,
          scanSessionId: sessionId,
          planId: `plan_${status}`,
          targetKbIds: ["kb_1"],
          createdNewKb: true,
          createdNewKbIds: ["kb_1"],
          plan: makePlan(sessionId, `plan_${status}`),
          status,
          items: [
            {
              fileRefId: `fref_${status}_01`,
              sourceAbsPath: `/tmp/${status}.md`,
              sourceSha256: "abc",
              sourceByteSize: 100,
              kbId: "kb_1",
              targetPath: "doc.md",
              title: "doc.md",
              action: "create",
            },
          ],
        });
      }

      // Expired sessions referenced by terminal runs ('completed', 'undone') or unreferenced -> MUST purge
      for (const terminalStatus of ["completed", "undone"] as const) {
        const sessionId = `scan_${terminalStatus}`;
        db.saveScanSession({
          id: sessionId,
          roots: [`/tmp/${terminalStatus}`],
          excludedSummary: makeExcludedSummary(),
          stats: makeScanStats(terminalStatus),
          items: [makeScanItem(sessionId, `${terminalStatus}_01`)],
          createdAt,
          expiresAt: expiredAt,
        });
        db.createBuildRun({
          buildId: `bld_${terminalStatus}`,
          scanSessionId: sessionId,
          planId: `plan_${terminalStatus}`,
          targetKbIds: ["kb_1"],
          createdNewKb: false,
          createdNewKbIds: [],
          plan: makePlan(sessionId, `plan_${terminalStatus}`),
          status: terminalStatus,
          items: [],
        });
      }

      db.saveScanSession({
        id: "scan_orphan_expired",
        roots: ["/tmp/orphan"],
        excludedSummary: makeExcludedSummary(),
        stats: makeScanStats("orphan"),
        items: [makeScanItem("scan_orphan_expired", "orphan_01")],
        createdAt,
        expiresAt: expiredAt,
      });

      db.saveScanSession({
        id: "scan_unexpired",
        roots: ["/tmp/fresh"],
        excludedSummary: makeExcludedSummary(),
        stats: makeScanStats("fresh"),
        items: [makeScanItem("scan_unexpired", "fresh_01")],
        createdAt,
        expiresAt: futureAt,
      });

      const purged = db.purgeExpiredScanSessions(purgeNow);
      expect(purged).toBe(3);

      // Non-terminal sessions still exist in DB even though expired
      for (const status of nonTerminalStatuses) {
        const countRow = db.db
          .prepare("SELECT COUNT(*) AS cnt FROM knowledge_scan_sessions WHERE id = ?")
          .get(`scan_${status}`);
        expect(Number(countRow?.cnt ?? 0)).toBe(1);
        expect(db.getScanItemsByFrefs(`scan_${status}`)).toHaveLength(1);
      }

      // Terminal & orphan expired sessions were purged (and items cascaded)
      for (const purgedId of ["scan_completed", "scan_undone", "scan_orphan_expired"]) {
        const countRow = db.db
          .prepare("SELECT COUNT(*) AS cnt FROM knowledge_scan_sessions WHERE id = ?")
          .get(purgedId);
        expect(Number(countRow?.cnt ?? 0)).toBe(0);
        expect(db.getScanItemsByFrefs(purgedId)).toEqual([]);
      }

      // Unexpired session remains readable
      expect(db.getScanSession("scan_unexpired", purgeNow)).not.toBeNull();
    } finally {
      db.close();
    }
  });

  it("supports build run CRUD, item updates, and recomputeBuildRunCounts", () => {
    const db = new KbDatabase(":memory:");
    try {
      const detail = db.createBuildRun({
        buildId: "bld_crud_1",
        scanSessionId: "scan_crud_1",
        planId: "plan_crud_1",
        targetKbIds: ["kb_a"],
        createdNewKb: true,
        createdNewKbIds: ["kb_a"],
        appliedAgentMounts: [{ agentId: "agent_1", kbId: "kb_a" }],
        plan: makePlan("scan_crud_1", "plan_crud_1"),
        items: [
          {
            id: "bli_1",
            fileRefId: "fref_doc_001",
            sourceAbsPath: "/tmp/a.md",
            sourceSha256: "sha_a",
            sourceByteSize: 120,
            kbId: "kb_a",
            targetPath: "guides/a.md",
            title: "a.md",
            action: "create",
          },
          {
            id: "bli_2",
            fileRefId: "fref_doc_002",
            sourceAbsPath: "/tmp/b.md",
            sourceSha256: "sha_b",
            sourceByteSize: 240,
            kbId: "kb_a",
            targetPath: "guides/b.md",
            title: "b.md",
            action: "create",
          },
          {
            id: "bli_3",
            fileRefId: "fref_doc_003",
            sourceAbsPath: "/tmp/c.md",
            sourceSha256: "sha_c",
            sourceByteSize: 80,
            kbId: "kb_a",
            targetPath: "guides/c.md",
            title: "c.md",
            action: "skip",
          },
        ],
      });

      expect(detail.run.status).toBe("running");
      expect(detail.run.totalItems).toBe(3);
      expect(detail.run.completedItems).toBe(0);
      expect(detail.run.failedItems).toBe(0);
      expect(detail.run.skippedItems).toBe(1);
      expect(detail.items).toHaveLength(3);

      const updatedItem1 = db.updateBuildItem("bli_1", {
        status: "done",
        docId: "doc_001",
        blobRelPath: "cas/aa/doc_001.md",
      });
      expect(updatedItem1?.status).toBe("done");
      expect(updatedItem1?.docId).toBe("doc_001");

      const updatedItem2 = db.updateBuildItem("bli_2", {
        status: "failed",
        errorMessage: "Parse error",
      });
      expect(updatedItem2?.status).toBe("failed");
      expect(updatedItem2?.errorMessage).toBe("Parse error");

      const recomputed = db.recomputeBuildRunCounts("bld_crud_1");
      expect(recomputed?.totalItems).toBe(3);
      expect(recomputed?.completedItems).toBe(1);
      expect(recomputed?.failedItems).toBe(1);
      expect(recomputed?.skippedItems).toBe(1);

      const finishedAt = "2026-01-01T12:05:00.000Z";
      const patchedRun = db.updateBuildRun("bld_crud_1", {
        status: "completed_with_errors",
        errorMessage: "1 item failed",
        finishedAt,
      });
      expect(patchedRun?.status).toBe("completed_with_errors");
      expect(patchedRun?.errorMessage).toBe("1 item failed");
      expect(patchedRun?.finishedAt).toBe(finishedAt);

      const fetched = db.getBuildRunDetail("bld_crud_1");
      expect(fetched?.run.completedItems).toBe(1);
      expect(fetched?.items.find((i) => i.id === "bli_1")?.blobRelPath).toBe("cas/aa/doc_001.md");
      expect(db.listBuildRuns()).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it("markInterruptedBuildRuns transitions running runs to paused and resets copying/indexing items while preserving done items", () => {
    const dir = makeTempDir("crewbot-kb-builder-restart-");
    const dbPath = join(dir, "kb.db");

    const db1 = new KbDatabase(dbPath);
    let readyDocId = "";
    try {
      const kb = db1.createBase({ name: "Restart KB" });
      const readyDoc = db1.createDocumentRecord({
        kbId: kb.id,
        path: "already_indexed.md",
        sourceKind: "upload",
        blobRelPath: "cas/11/already.md",
        mimeType: "text/markdown",
        byteSize: 64,
        contentHash: "hash_ready",
        status: "ready",
      });
      readyDocId = readyDoc.id;

      db1.createBuildRun({
        buildId: "bld_interrupt_1",
        scanSessionId: "scan_interrupt_1",
        planId: "plan_interrupt_1",
        targetKbIds: [kb.id],
        createdNewKb: true,
        createdNewKbIds: [kb.id],
        plan: makePlan("scan_interrupt_1", "plan_interrupt_1"),
        status: "running",
        items: [
          {
            id: "bli_done",
            fileRefId: "fref_done_001",
            sourceAbsPath: "/tmp/done.md",
            sourceSha256: "sha_1",
            sourceByteSize: 100,
            kbId: kb.id,
            targetPath: "done.md",
            title: "done.md",
            action: "create",
            status: "done",
          },
          {
            id: "bli_copying",
            fileRefId: "fref_copy_002",
            sourceAbsPath: "/tmp/copy.md",
            sourceSha256: "sha_2",
            sourceByteSize: 100,
            kbId: kb.id,
            targetPath: "copy.md",
            title: "copy.md",
            action: "create",
            status: "copying",
          },
          {
            id: "bli_indexing_unready",
            fileRefId: "fref_idx_003",
            sourceAbsPath: "/tmp/idx1.md",
            sourceSha256: "sha_3",
            sourceByteSize: 100,
            kbId: kb.id,
            targetPath: "idx1.md",
            title: "idx1.md",
            action: "create",
            status: "indexing",
          },
          {
            id: "bli_indexing_ready",
            fileRefId: "fref_idx_004",
            sourceAbsPath: "/tmp/idx2.md",
            sourceSha256: "sha_4",
            sourceByteSize: 100,
            kbId: kb.id,
            targetPath: "idx2.md",
            title: "idx2.md",
            action: "create",
            status: "indexing",
          },
        ],
      });

      db1.updateBuildItem("bli_indexing_ready", { docId: readyDocId });
    } finally {
      db1.close();
    }

    // Simulate process restart by opening a fresh KbDatabase instance on the same file
    const db2 = new KbDatabase(dbPath);
    try {
      const interruptedCount = db2.markInterruptedBuildRuns();
      expect(interruptedCount).toBe(1);

      // Calling a second time is a no-op
      expect(db2.markInterruptedBuildRuns()).toBe(0);

      const detail = db2.getBuildRunDetail("bld_interrupt_1");
      expect(detail).not.toBeNull();
      expect(detail?.run.status).toBe("paused");
      expect(detail?.run.errorMessage).toBe("Interrupted by host restart; ready to resume.");
      expect(detail?.run.completedItems).toBe(2);

      const byId = new Map(detail?.items.map((item) => [item.id, item]) ?? []);
      expect(byId.get("bli_done")?.status).toBe("done");
      expect(byId.get("bli_copying")?.status).toBe("pending");
      expect(byId.get("bli_indexing_unready")?.status).toBe("pending");
      expect(byId.get("bli_indexing_ready")?.status).toBe("done");
    } finally {
      db2.close();
    }
  });

  it("upgrades a legacy kb.db without the 4 KB-1.5 tables idempotently while preserving existing KBs and docs", () => {
    const dir = makeTempDir("crewbot-kb-legacy-upgrade-");
    const dbPath = join(dir, "kb.db");

    // Seed a legacy database with only the original pre-KB-1.5 schema and existing rows
    const legacyRaw = new DatabaseSync(dbPath);
    try {
      legacyRaw.exec(`
        CREATE TABLE knowledge_bases (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          icon_name TEXT NOT NULL DEFAULT '',
          icon_url TEXT NOT NULL DEFAULT '',
          default_open INTEGER NOT NULL DEFAULT 0,
          max_documents INTEGER NOT NULL DEFAULT 100,
          embedding_mode TEXT NOT NULL DEFAULT 'off',
          embedding_model TEXT,
          embedding_dim INTEGER,
          chunk_size INTEGER NOT NULL DEFAULT 600,
          chunk_overlap INTEGER NOT NULL DEFAULT 100,
          doc_count INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE knowledge_documents (
          id TEXT PRIMARY KEY,
          kb_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
          path TEXT NOT NULL,
          filename TEXT NOT NULL,
          title TEXT NOT NULL,
          is_dir INTEGER NOT NULL DEFAULT 0,
          origin TEXT NOT NULL DEFAULT 'user',
          user_edited INTEGER NOT NULL DEFAULT 0,
          source_kind TEXT NOT NULL DEFAULT 'upload',
          source_path TEXT,
          source_status TEXT NOT NULL DEFAULT 'ok',
          blob_rel_path TEXT NOT NULL DEFAULT '',
          mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
          content_hash TEXT NOT NULL DEFAULT '',
          byte_size INTEGER NOT NULL DEFAULT 0,
          total_pages INTEGER,
          no_text_pages INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'pending',
          progress INTEGER NOT NULL DEFAULT 0,
          chunk_count INTEGER NOT NULL DEFAULT 0,
          error_message TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          UNIQUE(kb_id, path)
        );
        INSERT INTO knowledge_bases(id, name, doc_count, created_at, updated_at)
        VALUES ('kb_legacy_1', 'Legacy Handbook', 1, 1700000000000, 1700000000000);
        INSERT INTO knowledge_documents(id, kb_id, path, filename, title, blob_rel_path, status, created_at, updated_at)
        VALUES ('doc_legacy_1', 'kb_legacy_1', 'intro.md', 'intro.md', 'intro.md', 'cas/aa/legacy.md', 'ready', 1700000000000, 1700000000000);
      `);
    } finally {
      legacyRaw.close();
    }

    // Open twice with KbDatabase to confirm idempotency
    const upgraded1 = new KbDatabase(dbPath);
    upgraded1.close();

    const upgraded2 = new KbDatabase(dbPath);
    try {
      const tables = upgraded2.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map((row) => String(row.name ?? ""));

      for (const expectedTable of [
        "knowledge_scan_sessions",
        "knowledge_scan_items",
        "knowledge_build_runs",
        "knowledge_build_items",
      ]) {
        expect(tables).toContain(expectedTable);
      }

      const existingKb = upgraded2.getBase("kb_legacy_1");
      expect(existingKb?.name).toBe("Legacy Handbook");
      expect(existingKb?.docCount).toBe(1);

      const existingDoc = upgraded2.getDocument("doc_legacy_1");
      expect(existingDoc?.title).toBe("intro.md");
      expect(existingDoc?.status).toBe("ready");

      expect(upgraded2.integrityCheck()).toBe(true);

      // New tables are immediately writable
      upgraded2.saveScanSession({
        id: "scan_after_upgrade",
        roots: ["/tmp/upgraded"],
        excludedSummary: makeExcludedSummary(),
        stats: makeScanStats("upgraded"),
        items: [makeScanItem("scan_after_upgrade", "new_001")],
        createdAt: "2026-01-01T10:00:00.000Z",
        expiresAt: "2026-01-01T12:00:00.000Z",
      });
      expect(upgraded2.getScanSession("scan_after_upgrade", "2026-01-01T11:00:00.000Z")).not.toBeNull();
    } finally {
      upgraded2.close();
    }
  });
});
