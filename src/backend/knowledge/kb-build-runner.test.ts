// @vitest-environment node

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { KnowledgeDocument, KnowledgeSearchHit } from "@crewbot/contracts/knowledge";
import { KB_BUILDER_LIMITS, type KbBuildProgressEvent } from "@crewbot/contracts/knowledge-builder";
import { afterEach, describe, expect, it } from "vitest";
import { KbBuildRunner } from "./kb-build-runner";
import { resolveBlobAbsPath, sha256Hex, storeBufferToCas } from "./kb-cas";
import { KbDatabase } from "./kb-db";
import { KbScanner } from "./kb-scanner";

function createDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: Error) => void;
} {
  let resolveFn: ((value: T) => void) | undefined;
  let rejectFn: ((err: Error) => void) | undefined;
  const promise = new Promise<T>((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  return {
    promise,
    resolve: (value: T) => resolveFn?.(value),
    reject: (err: Error) => rejectFn?.(err),
  };
}

function makeReadyDoc(db: KbDatabase, docId: string): KnowledgeDocument {
  db.db.prepare("UPDATE knowledge_documents SET status = 'ready', progress = 100 WHERE id = ?").run(docId);
  const updated = db.getDocument(docId);
  if (!updated) {
    throw new Error(`Missing document ${docId}`);
  }
  return updated;
}

function makeSearchHit(overrides: Partial<KnowledgeSearchHit>): KnowledgeSearchHit {
  return {
    chunkId: "chk_1",
    kbId: "kb_1",
    kbName: "Test KB",
    docId: "doc_1",
    docTitle: "Doc 1",
    docPath: "doc1.md",
    origin: "user",
    headingPath: "Overview",
    pageStart: 1,
    pageEnd: 1,
    snippet: "Relevant snippet content.",
    score: 0.85,
    ftsScore: 0.75,
    vectorScore: 0.8,
    rrfScore: 0.8,
    rerankScore: 0.85,
    ...overrides,
  };
}

describe("KbBuildRunner", () => {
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

  it("rejects forged fileRefId, expired scanSessionId, and path/channel fields inside plan", async () => {
    const dir = makeTempDir("crewbot-kb-runner-guard-");
    const sourceDir = join(dir, "src");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });
    writeFileSync(join(sourceDir, "spec.md"), "# Spec\nContent", "utf8");

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      let currentMs = Date.now();
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        now: () => currentMs,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });
      const scan = await scanner.scanSource({ rootPath: sourceDir });
      const validFref = scan.items[0]?.fileRefId ?? "fref_missing";

      const runner = new KbBuildRunner({
        db,
        blobsDir,
        dataDir,
        indexDocument: async (docId) => makeReadyDoc(db, docId),
        searchTest: async () => [],
        emitProgress: () => undefined,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });

      // Forged fileRefId not in scanSessionId
      await expect(
        runner.applyBuildPlan({
          plan: {
            planId: "plan_forged",
            scanSessionId: scan.scanSessionId,
            summary: "Forged ref",
            bases: [{ refId: "base_1", target: { mode: "create", name: "KB" } }],
            items: [{ fileRefId: "fref_forged_999999", targetBaseRef: "base_1", folderPath: "", title: "Spec.md" }],
            recommendedVerifyQueries: [],
          },
        }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      // Path field or external channel field inside plan
      const planWithPath = {
        planId: "plan_path_inject",
        scanSessionId: scan.scanSessionId,
        summary: "Path inject",
        bases: [{ refId: "base_1", target: { mode: "create" as const, name: "KB" } }],
        items: [
          {
            fileRefId: validFref,
            targetBaseRef: "base_1",
            folderPath: "",
            title: "Spec.md",
            absPath: "/etc/passwd",
          },
        ],
        recommendedVerifyQueries: [],
      };
      await expect(runner.applyBuildPlan({ plan: planWithPath })).rejects.toMatchObject({ code: "INVALID_INPUT" });

      const planWithChannel = {
        planId: "plan_channel_inject",
        scanSessionId: scan.scanSessionId,
        summary: "Channel inject",
        bases: [{ refId: "base_1", target: { mode: "create" as const, name: "KB" }, feishu: ["oc_123"] }],
        items: [{ fileRefId: validFref, targetBaseRef: "base_1", folderPath: "", title: "Spec.md" }],
        recommendedVerifyQueries: [],
      };
      await expect(runner.applyBuildPlan({ plan: planWithChannel })).rejects.toMatchObject({ code: "INVALID_INPUT" });

      // Expired scanSessionId
      currentMs += KB_BUILDER_LIMITS.scanSessionTtlMs + 1_000;
      db.db
        .prepare("UPDATE knowledge_scan_sessions SET expires_at = ? WHERE id = ?")
        .run("2020-01-01T00:00:00.000Z", scan.scanSessionId);

      await expect(
        runner.applyBuildPlan({
          plan: {
            planId: "plan_expired",
            scanSessionId: scan.scanSessionId,
            summary: "Expired scan",
            bases: [{ refId: "base_1", target: { mode: "create", name: "KB" } }],
            items: [{ fileRefId: validFref, targetBaseRef: "base_1", folderPath: "", title: "Spec.md" }],
            recommendedVerifyQueries: [],
          },
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      expect(db.listBases()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("applies top-level externalChannelAllowlist as RESTRICT_ALLOWLIST and enforces 1.5x disk precheck before mutating KBs", async () => {
    const dir = makeTempDir("crewbot-kb-runner-disk-acl-");
    const sourceDir = join(dir, "src");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });
    writeFileSync(join(sourceDir, "guide.md"), "Guide content of 100+ bytes for disk check validation.", "utf8");

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });
      const scan = await scanner.scanSource({ rootPath: sourceDir });
      const fref = scan.items[0]?.fileRefId ?? "";

      // Tight disk: 10 bytes free < netNew * 1.5 -> rejects BEFORE creating KB
      let freeBlocks = 1;
      const blockSize = 10;
      const runner = new KbBuildRunner({
        db,
        blobsDir,
        dataDir,
        indexDocument: async (docId) => makeReadyDoc(db, docId),
        searchTest: async () => [],
        emitProgress: () => undefined,
        statfsFn: async () => ({ bavail: freeBlocks, bsize: blockSize }),
      });

      const input = {
        plan: {
          planId: "plan_acl_1",
          scanSessionId: scan.scanSessionId,
          summary: "Create KB with external channel allowlist",
          bases: [{ refId: "base_1", target: { mode: "create" as const, name: "Product Docs" } }],
          items: [{ fileRefId: fref, targetBaseRef: "base_1", folderPath: "", title: "Guide.md" }],
          recommendedVerifyQueries: ["guide"],
        },
        externalChannelAllowlist: [
          {
            channelId: "oc_feishu_team",
            channelType: "feishu_group" as const,
            displayName: "Feishu Support",
            targetBaseRefs: ["base_1"],
          },
        ],
      };

      await expect(runner.applyBuildPlan(input)).rejects.toMatchObject({
        code: "INSUFFICIENT_DISK_SPACE",
      });
      expect(db.listBases()).toEqual([]);
      expect(db.getChannelPolicy("oc_feishu_team")).toBeNull();

      // Ample disk -> succeeds and binds channel policy as RESTRICT_ALLOWLIST
      freeBlocks = 100_000;
      const detail = await runner.applyBuildPlan(input);
      const finished = await runner.awaitRun(detail.run.buildId);
      expect(finished?.run.status).toBe("completed");

      const createdKbId = finished?.run.createdNewKbIds[0] ?? "";
      const policy = db.getChannelPolicy("oc_feishu_team");
      expect(policy).not.toBeNull();
      expect(policy?.policyMode).toBe("RESTRICT_ALLOWLIST");
      expect(policy?.kbIds).toEqual([createdKbId]);
    } finally {
      db.close();
    }
  });

  it("handles mid-run item failure, preserves completed items on resumeBuildRun and retryFailedBuildItems", async () => {
    const dir = makeTempDir("crewbot-kb-runner-recover-");
    const sourceDir = join(dir, "src");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });

    for (const name of ["01_a.md", "02_b.md", "03_c.md", "04_d.md"]) {
      writeFileSync(join(sourceDir, name), `# ${name}\nUnique content for ${name}`, "utf8");
    }

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });
      const scan = await scanner.scanSource({ rootPath: sourceDir });
      expect(scan.items).toHaveLength(4);

      const indexedCalls: string[] = [];
      let failThirdOnce = true;

      const runner = new KbBuildRunner({
        db,
        blobsDir,
        dataDir,
        indexDocument: async (docId) => {
          indexedCalls.push(docId);
          const doc = db.getDocument(docId);
          if (!doc) throw new Error("Missing doc");
          if (failThirdOnce && doc.title === "03_c.md") {
            db.db
              .prepare("UPDATE knowledge_documents SET status = 'failed', error_message = ? WHERE id = ?")
              .run("mock failure sk-secret1234567890", docId);
            const failedDoc = db.getDocument(docId);
            if (!failedDoc) throw new Error("Missing failed doc");
            return failedDoc;
          }
          return makeReadyDoc(db, docId);
        },
        searchTest: async () => [],
        emitProgress: () => undefined,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });

      const started = await runner.applyBuildPlan({
        plan: {
          planId: "plan_recover",
          scanSessionId: scan.scanSessionId,
          summary: "Recoverable 4-item build",
          bases: [{ refId: "base_1", target: { mode: "create", name: "Recover KB" } }],
          items: scan.items.map((item) => ({
            fileRefId: item.fileRefId,
            targetBaseRef: "base_1",
            folderPath: "",
            title: item.filename,
          })),
          recommendedVerifyQueries: [],
        },
      });

      const afterFirstPass = await runner.awaitRun(started.run.buildId);
      expect(afterFirstPass?.run.status).toBe("completed_with_errors");
      expect(afterFirstPass?.run.completedItems).toBe(3);
      expect(afterFirstPass?.run.failedItems).toBe(1);

      const itemByTitle = new Map(afterFirstPass?.items.map((it) => [it.title, it]) ?? []);
      expect(itemByTitle.get("01_a.md")?.status).toBe("done");
      expect(itemByTitle.get("02_b.md")?.status).toBe("done");
      expect(itemByTitle.get("03_c.md")?.status).toBe("failed");
      expect(itemByTitle.get("03_c.md")?.errorMessage).not.toContain("sk-secret1234567890");
      expect(itemByTitle.get("04_d.md")?.status).toBe("done");

      const originalDocId1 = itemByTitle.get("01_a.md")?.docId;
      const originalDocId2 = itemByTitle.get("02_b.md")?.docId;
      const originalDocId4 = itemByTitle.get("04_d.md")?.docId;

      // Fix indexDocument and resumeBuildRun -> ONLY item 3 reruns
      failThirdOnce = false;
      indexedCalls.length = 0;
      await runner.resumeBuildRun(started.run.buildId);
      const afterResume = await runner.awaitRun(started.run.buildId);

      expect(afterResume?.run.status).toBe("completed");
      expect(afterResume?.run.completedItems).toBe(4);
      expect(afterResume?.run.failedItems).toBe(0);
      expect(indexedCalls).toHaveLength(1);

      const resumedByTitle = new Map(afterResume?.items.map((it) => [it.title, it]) ?? []);
      expect(resumedByTitle.get("01_a.md")?.docId).toBe(originalDocId1);
      expect(resumedByTitle.get("02_b.md")?.docId).toBe(originalDocId2);
      expect(resumedByTitle.get("04_d.md")?.docId).toBe(originalDocId4);
      expect(resumedByTitle.get("03_c.md")?.status).toBe("done");

      // Also verify retryFailedBuildItems on a completed_with_errors run
      let failFirstOnce = true;
      const retryCalls: string[] = [];
      const retryRunner = new KbBuildRunner({
        db,
        blobsDir,
        dataDir,
        indexDocument: async (docId) => {
          retryCalls.push(docId);
          const doc = db.getDocument(docId);
          if (!doc) throw new Error("Missing doc");
          if (failFirstOnce && doc.title === "01_a.md") {
            db.db
              .prepare("UPDATE knowledge_documents SET status = 'failed', error_message = 'transient' WHERE id = ?")
              .run(docId);
            const failed = db.getDocument(docId);
            if (!failed) throw new Error("Missing failed");
            return failed;
          }
          return makeReadyDoc(db, docId);
        },
        searchTest: async () => [],
        emitProgress: () => undefined,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });

      const retryStart = await retryRunner.applyBuildPlan({
        plan: {
          planId: "plan_retry",
          scanSessionId: scan.scanSessionId,
          summary: "Retry test",
          bases: [{ refId: "base_1", target: { mode: "create", name: "Retry KB" } }],
          items: scan.items.slice(0, 2).map((item) => ({
            fileRefId: item.fileRefId,
            targetBaseRef: "base_1",
            folderPath: "",
            title: item.filename,
          })),
          recommendedVerifyQueries: [],
        },
      });
      const retryFirst = await retryRunner.awaitRun(retryStart.run.buildId);
      expect(retryFirst?.run.status).toBe("completed_with_errors");
      const docId2BeforeRetry = retryFirst?.items[1]?.docId;

      failFirstOnce = false;
      retryCalls.length = 0;
      await retryRunner.retryFailedBuildItems(retryStart.run.buildId);
      const retryDone = await retryRunner.awaitRun(retryStart.run.buildId);
      expect(retryDone?.run.status).toBe("completed");
      expect(retryCalls).toHaveLength(1);
      expect(retryDone?.items[1]?.docId).toBe(docId2BeforeRetry);
    } finally {
      db.close();
    }
  });

  it("cancels mid-run while preserving completed items and resumes remaining items", async () => {
    const dir = makeTempDir("crewbot-kb-runner-cancel-");
    const sourceDir = join(dir, "src");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });

    for (const name of ["01.md", "02.md", "03.md"]) {
      writeFileSync(join(sourceDir, name), `# ${name}\nBody for ${name}`, "utf8");
    }

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });
      const scan = await scanner.scanSource({ rootPath: sourceDir });

      const item2Entered = createDeferred<void>();
      const item2Release = createDeferred<void>();
      const progressEvents: KbBuildProgressEvent[] = [];

      const runner = new KbBuildRunner({
        db,
        blobsDir,
        dataDir,
        indexDocument: async (docId) => {
          const doc = db.getDocument(docId);
          if (doc?.title === "02.md") {
            item2Entered.resolve();
            await item2Release.promise;
          }
          return makeReadyDoc(db, docId);
        },
        searchTest: async () => [],
        emitProgress: (ev) => progressEvents.push(ev),
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });

      const started = await runner.applyBuildPlan({
        plan: {
          planId: "plan_cancel",
          scanSessionId: scan.scanSessionId,
          summary: "Cancelable build",
          bases: [{ refId: "base_1", target: { mode: "create", name: "Cancel KB" } }],
          items: scan.items.map((item) => ({
            fileRefId: item.fileRefId,
            targetBaseRef: "base_1",
            folderPath: "",
            title: item.filename,
          })),
          recommendedVerifyQueries: [],
        },
      });

      await item2Entered.promise;
      const cancelRes = runner.cancelBuildRun(started.run.buildId);
      expect(cancelRes.status).toBe("cancelled");
      item2Release.resolve();

      const afterCancel = await runner.awaitRun(started.run.buildId);
      expect(afterCancel?.run.status).toBe("cancelled");
      expect(afterCancel?.run.completedItems).toBe(2);
      expect(afterCancel?.items[2]?.status).toBe("pending");
      const doc1Id = afterCancel?.items[0]?.docId;

      await runner.resumeBuildRun(started.run.buildId);
      const afterResume = await runner.awaitRun(started.run.buildId);
      expect(afterResume?.run.status).toBe("completed");
      expect(afterResume?.run.completedItems).toBe(3);
      expect(afterResume?.items[0]?.docId).toBe(doc1Id);
      expect(progressEvents.some((e) => e.status === "cancelled")).toBe(true);
      expect(progressEvents.some((e) => e.status === "completed")).toBe(true);
    } finally {
      db.close();
    }
  });

  it("undoBuildRun cleanly reverts new KB builds and incremental builds with ref-counted CAS GC and zero source file mutation", async () => {
    const dir = makeTempDir("crewbot-kb-runner-undo-");
    const sourceDir = join(dir, "src");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });

    const sharedBytes = new TextEncoder().encode("# Shared Policy\nUsed by pre-existing doc and incremental build.");
    const newOnlyBytes = new TextEncoder().encode("# Brand New Doc\nOnly referenced by the new build.");
    const fileShared = join(sourceDir, "shared_copy.md");
    const fileNewOnly = join(sourceDir, "new_only.md");
    writeFileSync(fileShared, sharedBytes);
    writeFileSync(fileNewOnly, newOnlyBytes);

    const hashBeforeShared = sha256Hex(readFileSync(fileShared));
    const hashBeforeNew = sha256Hex(readFileSync(fileNewOnly));

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });

      const runner = new KbBuildRunner({
        db,
        blobsDir,
        dataDir,
        indexDocument: async (docId) => makeReadyDoc(db, docId),
        searchTest: async () => [],
        emitProgress: () => undefined,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });

      // Part 1: createdNewKb undo deletes KB, docs, and unreferenced CAS blobs
      const scan1 = await scanner.scanSource({ rootPath: sourceDir });
      const newKbRun = await runner.applyBuildPlan({
        plan: {
          planId: "plan_undo_new",
          scanSessionId: scan1.scanSessionId,
          summary: "New KB undo test",
          bases: [
            {
              refId: "base_new",
              target: { mode: "create", name: "Temp New KB" },
              mountAgentIds: ["agent_temp"],
            },
          ],
          items: scan1.items.map((item) => ({
            fileRefId: item.fileRefId,
            targetBaseRef: "base_new",
            folderPath: "",
            title: item.filename,
          })),
          recommendedVerifyQueries: [],
        },
      });
      const finishedNew = await runner.awaitRun(newKbRun.run.buildId);
      const createdKbId = finishedNew?.run.createdNewKbIds[0] ?? "";
      expect(db.getBase(createdKbId)).not.toBeNull();
      expect(db.getAgentKnowledgeBases("agent_temp")).toHaveLength(1);

      const undoNewRes = await runner.undoBuildRun(newKbRun.run.buildId);
      expect(undoNewRes.status).toBe("undone");
      expect(undoNewRes.deletedDocCount).toBe(2);
      expect(undoNewRes.deletedBaseCount).toBe(1);
      expect(undoNewRes.deletedCasCount).toBe(2);
      expect(undoNewRes.revertedAclCount).toBe(1);
      expect(db.getBase(createdKbId)).toBeNull();
      expect(db.getAgentKnowledgeBases("agent_temp")).toHaveLength(0);

      // Part 2: Incremental build on existing KB with pre-existing doc sharing CAS blob + pre-existing ACLs
      const existingKb = db.createBase({ name: "Existing KB" });
      const otherKb = db.createBase({ name: "Other KB" });
      const preCas = await storeBufferToCas(blobsDir, sharedBytes, "pre_shared.md");
      const preDoc = db.createDocumentRecord({
        kbId: existingKb.id,
        path: "pre_shared.md",
        sourceKind: "upload",
        blobRelPath: preCas.blobRelPath,
        mimeType: "text/markdown",
        byteSize: preCas.byteSize,
        contentHash: preCas.contentHash,
        status: "ready",
      });
      db.grantAgentKnowledgeBase("agent_keep", existingKb.id, "user");
      db.setChannelPolicy({
        channelId: "ch_existing",
        channelType: "feishu_group",
        displayName: "Existing Group",
        policyMode: "RESTRICT_ALLOWLIST",
        kbIds: [otherKb.id],
      });

      const scan2 = await scanner.scanSource({ rootPath: sourceDir });
      const incRun = await runner.applyBuildPlan({
        plan: {
          planId: "plan_undo_inc",
          scanSessionId: scan2.scanSessionId,
          summary: "Incremental undo test",
          bases: [
            {
              refId: "base_inc",
              target: { mode: "existing", kbId: existingKb.id },
              mountAgentIds: ["agent_keep", "agent_inc_only"],
            },
          ],
          items: scan2.items.map((item) => ({
            fileRefId: item.fileRefId,
            targetBaseRef: "base_inc",
            folderPath: "added",
            title: item.filename,
          })),
          recommendedVerifyQueries: [],
        },
        externalChannelAllowlist: [
          {
            channelId: "ch_existing",
            channelType: "feishu_group",
            targetBaseRefs: ["base_inc"],
          },
          {
            channelId: "ch_brand_new",
            channelType: "dingtalk_group",
            targetBaseRefs: ["base_inc"],
          },
        ],
      });
      const finishedInc = await runner.awaitRun(incRun.run.buildId);
      expect(finishedInc?.run.status).toBe("completed");
      expect(db.getChannelPolicy("ch_existing")?.kbIds).toEqual(expect.arrayContaining([otherKb.id, existingKb.id]));
      expect(db.getChannelPolicy("ch_brand_new")?.kbIds).toEqual([existingKb.id]);

      const newOnlyItem = finishedInc?.items.find((i) => i.title === "new_only.md");
      const newOnlyBlobPath = newOnlyItem?.blobRelPath ?? "";
      expect(existsSync(resolveBlobAbsPath(blobsDir, newOnlyBlobPath))).toBe(true);
      expect(existsSync(resolveBlobAbsPath(blobsDir, preCas.blobRelPath))).toBe(true);

      const undoIncRes = await runner.undoBuildRun(incRun.run.buildId);
      expect(undoIncRes.status).toBe("undone");
      expect(undoIncRes.deletedDocCount).toBe(2);
      expect(undoIncRes.deletedBaseCount).toBe(0);
      // Only new_only.md's CAS blob is deleted; shared blob stays because preDoc still references it!
      expect(undoIncRes.deletedCasCount).toBe(1);
      expect(existsSync(resolveBlobAbsPath(blobsDir, preCas.blobRelPath))).toBe(true);
      expect(existsSync(resolveBlobAbsPath(blobsDir, newOnlyBlobPath))).toBe(false);

      // Existing KB, pre-existing doc, and pre-existing ACLs are intact; incremental ACLs reverted
      expect(db.getBase(existingKb.id)).not.toBeNull();
      expect(db.getDocument(preDoc.id)?.status).toBe("ready");
      expect(db.getAgentKnowledgeBases("agent_keep").map((a) => a.kbId)).toContain(existingKb.id);
      expect(db.getAgentKnowledgeBases("agent_inc_only")).toEqual([]);
      expect(db.getChannelPolicy("ch_existing")?.kbIds).toEqual([otherKb.id]);
      expect(db.getChannelPolicy("ch_brand_new")).toBeNull();

      // Re-undoing rejects with CONFLICT
      await expect(runner.undoBuildRun(incRun.run.buildId)).rejects.toMatchObject({ code: "CONFLICT" });

      // Original source files on disk remain byte-identical
      expect(sha256Hex(readFileSync(fileShared))).toBe(hashBeforeShared);
      expect(sha256Hex(readFileSync(fileNewOnly))).toBe(hashBeforeNew);
    } finally {
      db.close();
    }
  });

  it("verifyKnowledgeBuild executes up to 3 core queries plus fixed out-of-KB query and classifies verified/partial/empty", async () => {
    const dir = makeTempDir("crewbot-kb-runner-verify-");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    const db = new KbDatabase(join(dir, "kb.db"));

    try {
      const kb = db.createBase({ name: "Verify KB" });
      let mode: "verified" | "partial" | "empty" = "verified";
      const seenQueries: string[] = [];

      const runner = new KbBuildRunner({
        db,
        blobsDir,
        dataDir,
        indexDocument: async (docId) => makeReadyDoc(db, docId),
        searchTest: async ({ query }) => {
          seenQueries.push(query);
          const isOutOfKb = query === KB_BUILDER_LIMITS.fixedOutOfKbQuery;
          if (mode === "verified") {
            return isOutOfKb ? [] : [makeSearchHit({ kbId: kb.id, rerankScore: 0.88 })];
          }
          if (mode === "partial") {
            return isOutOfKb
              ? [makeSearchHit({ kbId: kb.id, rerankScore: 0.72 })]
              : [makeSearchHit({ kbId: kb.id, rerankScore: 0.88 })];
          }
          return [];
        },
        emitProgress: () => undefined,
      });

      const verifiedRes = await runner.verifyKnowledgeBuild(kb.id, ["q1", "q2", "q3", "q4_ignored"]);
      expect(seenQueries).toEqual(["q1", "q2", "q3", KB_BUILDER_LIMITS.fixedOutOfKbQuery]);
      expect(verifiedRes.status).toBe("verified");
      expect(verifiedRes.results).toHaveLength(4);
      expect(verifiedRes.results.slice(0, 3).every((r) => !r.isOutOfKb && !r.notFound && r.hitCount === 1)).toBe(true);
      expect(verifiedRes.results[3]?.isOutOfKb).toBe(true);
      expect(verifiedRes.results[3]?.notFound).toBe(true);

      mode = "partial";
      const partialRes = await runner.verifyKnowledgeBuild(kb.id, ["q1", "q2"]);
      expect(partialRes.status).toBe("partial");
      expect(partialRes.results.at(-1)?.isOutOfKb).toBe(true);
      expect(partialRes.results.at(-1)?.notFound).toBe(false);

      mode = "empty";
      const emptyRes = await runner.verifyKnowledgeBuild(kb.id, ["q1"]);
      expect(emptyRes.status).toBe("empty");
      expect(emptyRes.results.every((r) => r.notFound)).toBe(true);

      await expect(runner.verifyKnowledgeBuild("kb_missing", ["q1"])).rejects.toMatchObject({ code: "NOT_FOUND" });
    } finally {
      db.close();
    }
  });
});
