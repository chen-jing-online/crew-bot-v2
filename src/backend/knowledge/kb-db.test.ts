// @vitest-environment node

import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildSearchFtsQuery } from "./kb-bigram";
import {
  casRelPathFor,
  checkDiskSpace,
  gcUnreferencedBlobs,
  KnowledgeError,
  resolveBlobAbsPath,
  sha256Hex,
  storeBufferToCas,
} from "./kb-cas";
import { KbDatabase } from "./kb-db";
import { KbIndexer } from "./kb-indexer";

function matchFtsChunkIds(db: KbDatabase, query: string, kbId?: string): string[] {
  const built = buildSearchFtsQuery(query);
  if (!built) return [];
  const sql = kbId
    ? `SELECT c.id AS id FROM knowledge_chunks_fts
       JOIN knowledge_chunks c ON c.fts_rowid = knowledge_chunks_fts.rowid
       WHERE knowledge_chunks_fts MATCH ? AND c.kb_id = ?`
    : `SELECT c.id AS id FROM knowledge_chunks_fts
       JOIN knowledge_chunks c ON c.fts_rowid = knowledge_chunks_fts.rowid
       WHERE knowledge_chunks_fts MATCH ?`;
  const rows = kbId ? db.db.prepare(sql).all(built.matchExpr, kbId) : db.db.prepare(sql).all(built.matchExpr);
  return rows.map((row) => String(row.id ?? ""));
}

describe("KbDatabase, CAS storage, refcount GC, multi-level move, and crash recovery", () => {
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

  it("initializes all 10 required tables and enforces WAL, foreign_keys=ON, trusted_schema=OFF", () => {
    const dir = makeTempDir("crewbot-kb-ddl-");
    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const tables = db.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%_fts_%' ORDER BY name")
        .all()
        .map((r) => String(r.name ?? ""));

      for (const expectedTable of [
        "acl_audit_log",
        "bot_kb_acl",
        "channel_kb_allowlist",
        "channel_kb_policy",
        "knowledge_bases",
        "knowledge_chunks",
        "knowledge_chunks_fts",
        "knowledge_documents",
        "knowledge_engine_settings",
        "knowledge_toc_nodes",
      ]) {
        expect(tables).toContain(expectedTable);
      }

      const trustedSchema = db.db.prepare("PRAGMA trusted_schema;").get();
      expect(Number(trustedSchema?.trusted_schema ?? -1)).toBe(0);

      const foreignKeys = db.db.prepare("PRAGMA foreign_keys;").get();
      expect(Number(foreignKeys?.foreign_keys ?? -1)).toBe(1);

      const journalMode = db.db.prepare("PRAGMA journal_mode;").get();
      expect(String(journalMode?.journal_mode ?? "").toLowerCase()).toBe("wal");

      expect(db.integrityCheck()).toBe(true);
    } finally {
      db.close();
    }
  });

  it("maintains external-content FTS5 cleanly across insert, update, rename, deleteDocument, and deleteBase", () => {
    const db = new KbDatabase(":memory:");
    try {
      const kb = db.createBase({ name: "制度库" });
      const doc = db.createDocumentRecord({
        kbId: kb.id,
        path: "finance/报销规定.md",
        title: "报销规定.md",
        sourceKind: "note",
        blobRelPath: "cas/aa/test.md",
        mimeType: "text/markdown",
        byteSize: 64,
        contentHash: "h1",
      });

      db.replaceDocumentIndex(doc.id, {
        status: "ready",
        totalPages: 1,
        noTextPages: 0,
        errorMessage: null,
        tocNodes: [],
        chunks: [
          {
            chunkIndex: 0,
            headingPath: "第一章 差旅报销",
            pageStart: 1,
            pageEnd: 1,
            content: "第12条 员工差旅报销必须附具增值税电子专票。",
            tokenCount: 22,
          },
        ],
      });

      expect(matchFtsChunkIds(db, "增值税电子专票", kb.id).length).toBe(1);
      expect(db.integrityCheck()).toBe(true);

      // Reindex with updated content
      db.replaceDocumentIndex(doc.id, {
        status: "ready",
        totalPages: 1,
        noTextPages: 0,
        errorMessage: null,
        tocNodes: [],
        chunks: [
          {
            chunkIndex: 0,
            headingPath: "第二章 采购审批",
            pageStart: 1,
            pageEnd: 1,
            content: "采购预算超过十万元须经财务总监签批。",
            tokenCount: 20,
          },
        ],
      });
      expect(matchFtsChunkIds(db, "增值税电子专票", kb.id)).toEqual([]);
      expect(matchFtsChunkIds(db, "财务总监签批", kb.id).length).toBe(1);
      expect(db.integrityCheck()).toBe(true);

      // Rename updates title_bigram without leaving ghost rows
      const renamed = db.renameDocument(doc.id, "供应商审批细则.md");
      expect(renamed.path).toBe("finance/供应商审批细则.md");
      expect(matchFtsChunkIds(db, "供应商审批细则", kb.id).length).toBe(1);
      expect(matchFtsChunkIds(db, "报销规定", kb.id)).toEqual([]);
      expect(db.integrityCheck()).toBe(true);

      // Delete document cleans FTS5 atomically
      const delRes = db.deleteDocument(doc.id);
      expect(delRes.deleted).toBe(true);
      expect(matchFtsChunkIds(db, "财务总监签批", kb.id)).toEqual([]);
      expect(db.integrityCheck()).toBe(true);

      // Add another doc and delete whole base -> zero ghost FTS rows
      const doc2 = db.createDocumentRecord({
        kbId: kb.id,
        path: "hr/考勤.md",
        title: "考勤.md",
        sourceKind: "note",
        blobRelPath: "cas/bb/test2.md",
        mimeType: "text/markdown",
        byteSize: 32,
        contentHash: "h2",
      });
      db.replaceDocumentIndex(doc2.id, {
        status: "ready",
        totalPages: 1,
        noTextPages: 0,
        errorMessage: null,
        tocNodes: [],
        chunks: [
          {
            chunkIndex: 0,
            headingPath: "",
            pageStart: 1,
            pageEnd: 1,
            content: "迟到三次扣发当月全勤奖。",
            tokenCount: 12,
          },
        ],
      });
      expect(matchFtsChunkIds(db, "全勤奖").length).toBe(1);
      db.deleteBase(kb.id);
      expect(matchFtsChunkIds(db, "全勤奖")).toEqual([]);
      expect(db.integrityCheck()).toBe(true);
    } finally {
      db.close();
    }
  });

  it("deduplicates identical files in CAS and only unlinks physical blob when refcount reaches 0", async () => {
    const dir = makeTempDir("crewbot-kb-cas-");
    const blobsDir = join(dir, "blobs");
    const db = new KbDatabase(join(dir, "kb.db"));

    try {
      const kbA = db.createBase({ name: "知识库A" });
      const kbB = db.createBase({ name: "知识库B" });
      const payload = new TextEncoder().encode("# 共享合规文档\n同一份文件写入两个知识库。");

      const firstStore = await storeBufferToCas(blobsDir, payload, "policy.md");
      const secondStore = await storeBufferToCas(blobsDir, payload, "copy.md");

      expect(firstStore.deduplicated).toBe(false);
      expect(secondStore.deduplicated).toBe(true);
      expect(firstStore.blobRelPath).toBe(secondStore.blobRelPath);
      expect(firstStore.blobRelPath).toBe(casRelPathFor(sha256Hex(payload), ".md"));

      const absPath = resolveBlobAbsPath(blobsDir, firstStore.blobRelPath);
      expect(existsSync(absPath)).toBe(true);

      const docA = db.createDocumentRecord({
        kbId: kbA.id,
        path: "policy.md",
        sourceKind: "upload",
        blobRelPath: firstStore.blobRelPath,
        mimeType: "text/markdown",
        byteSize: firstStore.byteSize,
        contentHash: firstStore.contentHash,
      });
      const docB = db.createDocumentRecord({
        kbId: kbB.id,
        path: "copy.md",
        sourceKind: "upload",
        blobRelPath: secondStore.blobRelPath,
        mimeType: "text/markdown",
        byteSize: secondStore.byteSize,
        contentHash: secondStore.contentHash,
      });
      expect(db.countBlobReferences(firstStore.blobRelPath)).toBe(2);

      // Delete first doc -> refcount is 1 -> physical blob MUST remain on disk!
      const delA = db.deleteDocument(docA.id);
      const unlinkedAfterA = await gcUnreferencedBlobs(db, blobsDir, delA.removedBlobRelPaths);
      expect(unlinkedAfterA).toEqual([]);
      expect(db.countBlobReferences(firstStore.blobRelPath)).toBe(1);
      expect(existsSync(absPath)).toBe(true);

      // Delete second doc -> refcount is 0 -> physical blob MUST be unlinked!
      const delB = db.deleteDocument(docB.id);
      const unlinkedAfterB = await gcUnreferencedBlobs(db, blobsDir, delB.removedBlobRelPaths);
      expect(unlinkedAfterB).toEqual([firstStore.blobRelPath]);
      expect(db.countBlobReferences(firstStore.blobRelPath)).toBe(0);
      expect(existsSync(absPath)).toBe(false);

      // Backward-compatible resolution for legacy {kbId}/{docId}{ext} paths
      const legacyRel = `${kbA.id}/doc_legacy.md`;
      const legacyAbs = resolveBlobAbsPath(blobsDir, legacyRel);
      await mkdir(join(blobsDir, kbA.id), { recursive: true });
      await writeFile(legacyAbs, payload);
      expect(existsSync(legacyAbs)).toBe(true);
    } finally {
      db.close();
    }
  });

  it("blocks writes with INSUFFICIENT_DISK_SPACE when requiredBytes * 1.5 > freeBytes and enforces 50 MB cap", async () => {
    const dir = makeTempDir("crewbot-kb-space-");
    const blobsDir = join(dir, "blobs");

    // 1000 bytes needed -> 1.5x = 1500 bytes; free = 1400 bytes -> MUST reject
    const tightStatfs = async () => ({ bavail: 14, bsize: 100 });
    await expect(checkDiskSpace(blobsDir, 1_000, tightStatfs)).rejects.toMatchObject({
      code: "INSUFFICIENT_DISK_SPACE",
    });

    const data = new Uint8Array(1_000).fill(65);
    await expect(storeBufferToCas(blobsDir, data, "a.txt", { statfsFn: tightStatfs })).rejects.toBeInstanceOf(
      KnowledgeError,
    );

    // Sufficient space (free = 2000 bytes >= 1500 bytes) -> succeeds
    const ampleStatfs = async () => ({ bavail: 20, bsize: 100 });
    const stored = await storeBufferToCas(blobsDir, data, "a.txt", { statfsFn: ampleStatfs });
    expect(stored.byteSize).toBe(1_000);

    // Oversized file cap check
    await expect(
      storeBufferToCas(blobsDir, new Uint8Array(2048), "big.bin", { maxFileBytes: 1024 }),
    ).rejects.toMatchObject({
      code: "FILE_TOO_LARGE",
    });
  });

  it("supports multi-level is_dir folders, SQL substr same-KB move without LIKE wildcard leaks, and cross-KB vector reuse", () => {
    const db = new KbDatabase(":memory:");
    try {
      const kb1 = db.createBase({
        name: "源库",
        embeddingMode: "remote",
        embeddingModel: "bge-m3",
      });
      const kb2Same = db.createBase({
        name: "同模型目标库",
        embeddingMode: "remote",
        embeddingModel: "bge-m3",
      });
      const kb3Diff = db.createBase({
        name: "异模型目标库",
        embeddingMode: "local_onnx",
        embeddingModel: "BAAI/bge-small-zh-v1.5",
      });

      // Create sibling folders whose names contain SQL LIKE wildcard '_'
      const dirUnderscore = db.ensureFolder(kb1.id, "a_b/sub");
      db.ensureFolder(kb1.id, "axb");
      const targetDir = db.ensureFolder(kb1.id, "archive");

      const docInUnderscore = db.createDocumentRecord({
        kbId: kb1.id,
        path: "a_b/sub/report.md",
        sourceKind: "note",
        blobRelPath: "cas/11/report.md",
        mimeType: "text/markdown",
        byteSize: 100,
        contentHash: "hash_report",
      });
      const docInAxb = db.createDocumentRecord({
        kbId: kb1.id,
        path: "axb/untouched.md",
        sourceKind: "note",
        blobRelPath: "cas/22/untouched.md",
        mimeType: "text/markdown",
        byteSize: 100,
        contentHash: "hash_untouched",
      });

      const vec = new Float32Array([0.6, 0.8, 0.0, 0.0]);
      db.replaceDocumentIndex(docInUnderscore.id, {
        status: "ready",
        totalPages: 1,
        noTextPages: 0,
        errorMessage: null,
        tocNodes: [
          {
            id: "toc_1",
            parentId: null,
            level: 1,
            title: "摘要",
            headingPath: "摘要",
            startPage: 1,
            endPage: 1,
            startChunk: 0,
            endChunk: 0,
            sortOrder: 0,
          },
        ],
        chunks: [
          {
            chunkIndex: 0,
            headingPath: "摘要",
            pageStart: 1,
            pageEnd: 1,
            content: "跨库向量复用验证内容。",
            tokenCount: 11,
          },
        ],
        embeddings: [vec],
        embeddingDim: 4,
      });

      // Move `a_b` folder into `archive` -> must move `a_b/sub/report.md` WITHOUT touching `axb/untouched.md`
      const folderRoot = db.getDocumentByPath(kb1.id, "a_b");
      expect(folderRoot?.isDir).toBe(true);
      expect(dirUnderscore.isDir).toBe(true);
      expect(targetDir.isDir).toBe(true);

      const sameKbMove = db.moveDocuments({
        docIds: [folderRoot?.id ?? ""],
        targetFolderPath: "archive",
      });
      expect(sameKbMove.reindexedDocIds).toEqual([]);
      expect(db.getDocument(docInUnderscore.id)?.path).toBe("archive/a_b/sub/report.md");
      expect(db.getDocument(docInAxb.id)?.path).toBe("axb/untouched.md");

      // Disallow moving folder into its own descendant
      expect(() =>
        db.moveDocuments({
          docIds: [folderRoot?.id ?? ""],
          targetFolderPath: "archive/a_b/sub",
        }),
      ).toThrowError(KnowledgeError);

      // Cross-KB move to same embedding model -> zero reindex, preserves chunks + Float32Array vectors + TOC!
      const crossSame = db.moveDocuments({
        docIds: [docInUnderscore.id],
        targetKbId: kb2Same.id,
        targetFolderPath: "",
      });
      expect(crossSame.reindexedDocIds).toEqual([]);
      expect(db.getDocument(docInUnderscore.id)?.kbId).toBe(kb2Same.id);
      expect(db.getDocument(docInUnderscore.id)?.status).toBe("ready");
      expect(db.getDocument(docInUnderscore.id)?.blobRelPath).toBe("cas/11/report.md");
      expect(db.getBase(kb2Same.id)?.embeddingDim).toBe(4);
      expect(db.getBase(kb2Same.id)?.docCount).toBe(1);
      expect(db.getBase(kb1.id)?.docCount).toBe(1);

      const movedVectors = db.listChunkEmbeddingsForKb(kb2Same.id);
      expect(movedVectors.length).toBe(1);
      expect(movedVectors[0]?.embeddingDim).toBe(4);
      expect(movedVectors[0]?.embedding[0]).toBeCloseTo(0.6, 5);
      expect(movedVectors[0]?.embedding[1]).toBeCloseTo(0.8, 5);
      expect(db.getDocumentToc(docInUnderscore.id)[0]?.kbId).toBe(kb2Same.id);

      // Cross-KB move to same model BUT incompatible embeddingDim -> must force reindex!
      const kb4DiffDim = db.createBase({
        name: "目标库-不同维度",
        embeddingMode: "remote",
        embeddingModel: "bge-m3",
      });
      db.db.prepare("UPDATE knowledge_bases SET embedding_dim = 512 WHERE id = ?").run(kb4DiffDim.id);
      const crossDiffDim = db.moveDocuments({
        docIds: [docInUnderscore.id],
        targetKbId: kb4DiffDim.id,
        targetFolderPath: "",
      });
      expect(crossDiffDim.reindexedDocIds).toEqual([docInUnderscore.id]);
      expect(db.getDocument(docInUnderscore.id)?.status).toBe("pending");
      expect(db.listChunkEmbeddingsForKb(kb2Same.id)).toEqual([]);

      // Re-mark ready and test cross-KB move to DIFFERENT embedding model -> clears chunks/FTS and marks pending!
      db.replaceDocumentIndex(docInUnderscore.id, {
        status: "ready",
        totalPages: 1,
        noTextPages: 0,
        errorMessage: null,
        tocNodes: [],
        chunks: [
          {
            chunkIndex: 0,
            headingPath: "摘要",
            pageStart: 1,
            pageEnd: 1,
            content: "跨库向量复用验证内容。",
            tokenCount: 11,
          },
        ],
        embeddings: [vec],
        embeddingDim: 4,
      });
      const crossDiff = db.moveDocuments({
        docIds: [docInUnderscore.id],
        targetKbId: kb3Diff.id,
        targetFolderPath: "",
      });
      expect(crossDiff.reindexedDocIds).toEqual([docInUnderscore.id]);
      expect(db.getDocument(docInUnderscore.id)?.kbId).toBe(kb3Diff.id);
      expect(db.getDocument(docInUnderscore.id)?.status).toBe("pending");
      expect(db.listDocumentChunks(docInUnderscore.id)).toEqual([]);

      // Global markAllDocumentsForReindex with embeddingModel omitted preserves existing KB models
      db.markAllDocumentsForReindex({ embeddingMode: "remote" });
      expect(db.getBase(kb1.id)?.embeddingMode).toBe("remote");
      expect(db.getBase(kb1.id)?.embeddingModel).toBe("bge-m3");
      expect(db.getBase(kb3Diff.id)?.embeddingModel).toBe("BAAI/bge-small-zh-v1.5");

      // Explicitly passing embeddingModel: null clears it
      db.markAllDocumentsForReindex({ embeddingMode: "off", embeddingModel: null });
      expect(db.getBase(kb1.id)?.embeddingMode).toBe("off");
      expect(db.getBase(kb1.id)?.embeddingModel).toBeNull();
      expect(db.integrityCheck()).toBe(true);
    } finally {
      db.close();
    }
  });

  it("resumes interrupted indexing jobs on startup and skips reindex when note content_hash is unchanged", async () => {
    const dir = makeTempDir("crewbot-kb-resume-");
    const blobsDir = join(dir, "blobs");
    const db = new KbDatabase(join(dir, "kb.db"));

    try {
      const kb = db.createBase({ name: "恢复测试库" });
      const text1 = "# 崩溃恢复文档一\n系统重启后应自动继续完成解析与索引。";
      const text2 = "# 崩溃恢复文档二\n第二份中断于 embedding 阶段的文档。";
      const b1 = await storeBufferToCas(blobsDir, new TextEncoder().encode(text1), "one.md");
      const b2 = await storeBufferToCas(blobsDir, new TextEncoder().encode(text2), "two.md");

      const doc1 = db.createDocumentRecord({
        kbId: kb.id,
        path: "one.md",
        sourceKind: "note",
        blobRelPath: b1.blobRelPath,
        mimeType: "text/markdown",
        byteSize: b1.byteSize,
        contentHash: b1.contentHash,
        status: "reading",
      });
      const doc2 = db.createDocumentRecord({
        kbId: kb.id,
        path: "two.md",
        sourceKind: "note",
        blobRelPath: b2.blobRelPath,
        mimeType: "text/markdown",
        byteSize: b2.byteSize,
        contentHash: b2.contentHash,
        status: "embedding",
      });

      const indexer = new KbIndexer({ db, blobsDir });
      const resumed = indexer.resumePendingJobs();
      expect(resumed.resumedCount).toBe(2);
      expect(resumed.docIds).toContain(doc1.id);
      expect(resumed.docIds).toContain(doc2.id);

      const finished = await resumed.done;
      expect(finished.every((d) => d.status === "ready")).toBe(true);
      expect(matchFtsChunkIds(db, "自动继续完成解析", kb.id).length).toBe(1);

      // Saving identical note content must skip reindex
      const unchanged = await indexer.updateNoteContent(doc1.id, { content: text1 });
      expect(unchanged.skippedReindex).toBe(true);

      // Saving modified note content marks userEdited=true and reindexes
      const modified = await indexer.updateNoteContent(doc1.id, {
        content: "# 更新后文档\n全新关键词：季度复盘结论。",
      });
      expect(modified.skippedReindex).toBe(false);
      expect(modified.document.userEdited).toBe(true);
      expect(matchFtsChunkIds(db, "季度复盘结论", kb.id).length).toBe(1);

      // Missing external source on refresh marks source_missing without deleting the doc
      const srcPath = join(dir, "external.md");
      writeFileSync(srcPath, "初始外部文件内容", "utf8");
      const b3 = await storeBufferToCas(blobsDir, new TextEncoder().encode("初始外部文件内容"), "external.md");
      const doc3 = db.createDocumentRecord({
        kbId: kb.id,
        path: "external.md",
        sourceKind: "upload",
        sourcePath: srcPath,
        blobRelPath: b3.blobRelPath,
        mimeType: "text/markdown",
        byteSize: b3.byteSize,
        contentHash: b3.contentHash,
      });
      await indexer.enqueueDocument(doc3.id);
      rmSync(srcPath);
      const afterMissing = await indexer.refreshDocument(doc3.id);
      expect(afterMissing.sourceStatus).toBe("source_missing");
      expect(db.getDocument(doc3.id)).not.toBeNull();
    } finally {
      db.close();
    }
  });
});
