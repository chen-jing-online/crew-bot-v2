import { stat, statfs } from "node:fs/promises";
import { basename, extname } from "node:path";
import { KNOWLEDGE_LIMITS, type KnowledgeDocument, type KnowledgeSearchHit } from "@crewbot/contracts/knowledge";
import {
  type ApplyBuildPlanInput,
  KB_BUILDER_LIMITS,
  type KbBuildItemStatus,
  type KbBuildPlanBaseEntry,
  type KbBuildProgressEvent,
  type KbBuildRun,
  type KbBuildRunDetail,
  type KbBuildRunStatus,
  type KbSmokeVerifyHit,
  type KbSmokeVerifyQueryResult,
  type KbSmokeVerifyResult,
  type KbSmokeVerifyStatus,
  type KbUndoBuildRunResult,
  parseApplyBuildPlanInput,
} from "@crewbot/contracts/knowledge-builder";
import { createCrewBotLogger } from "@crewbot/logging";
import {
  casRelPathFor,
  checkDiskSpace,
  gcUnreferencedBlobs,
  KnowledgeError,
  resolveBlobAbsPath,
  type StatfsFn,
  storeFileToCas,
} from "./kb-cas";
import type {
  KbAppliedAgentMount,
  KbBuildItemInternal,
  KbBuildRunInternal,
  KbDatabase,
  KbPreviousChannelPolicySnapshot,
  KbScanItemRecord,
} from "./kb-db";
import { inferKnowledgeMimeType } from "./kb-parser-text";
import { redactTextForLlm } from "./kb-pii-redact";
import { joinKbPath, normalizeKbPath } from "./kb-relpath";
import type { KbScanner } from "./kb-scanner";

const logger = createCrewBotLogger("knowledge-builder");

const SMOKE_RERANK_MIN_SCORE = 0.25;
const SMOKE_VECTOR_ONLY_MIN_SCORE = 0.35;
const SMOKE_SEARCH_TOP_K = 5;

export interface KbBuildRunnerOptions {
  db: KbDatabase;
  blobsDir: string;
  dataDir: string;
  scanner?: KbScanner | undefined;
  indexDocument: (docId: string) => Promise<KnowledgeDocument>;
  searchTest: (input: { kbIds: string[]; query: string; topK: number }) => Promise<KnowledgeSearchHit[]>;
  emitProgress: (event: KbBuildProgressEvent) => void;
  statfsFn?: StatfsFn | undefined;
}

function redactErrorMessage(raw: string): string {
  const trimmed = raw.trim() || "Unknown error.";
  return redactTextForLlm(trimmed).text.slice(0, KNOWLEDGE_LIMITS.errorMessage);
}

function resolveDocFilename(title: string, sourceAbsPath: string): string {
  const sourceExt = extname(sourceAbsPath).toLowerCase();
  const cleanTitle = title.trim();
  if (!sourceExt) return cleanTitle || basename(sourceAbsPath);
  if (extname(cleanTitle).toLowerCase() === sourceExt) {
    return cleanTitle;
  }
  return `${cleanTitle}${sourceExt}`.slice(0, KNOWLEDGE_LIMITS.filename);
}

function evaluateSmokeNotFound(hits: readonly KnowledgeSearchHit[]): boolean {
  if (hits.length === 0) return true;
  const topHit = hits[0];
  if (!topHit) return true;
  if (topHit.rerankScore !== null && topHit.rerankScore < SMOKE_RERANK_MIN_SCORE) {
    return true;
  }
  if (topHit.ftsScore === null && topHit.vectorScore !== null && topHit.vectorScore < SMOKE_VECTOR_ONLY_MIN_SCORE) {
    return true;
  }
  return false;
}

function toSmokeVerifyHit(hit: KnowledgeSearchHit | undefined): KbSmokeVerifyHit | null {
  if (!hit) return null;
  return {
    docId: hit.docId,
    docTitle: hit.docTitle.slice(0, KNOWLEDGE_LIMITS.docTitle),
    headingPath: hit.headingPath.slice(0, KNOWLEDGE_LIMITS.headingPath),
    snippet: hit.snippet.slice(0, KNOWLEDGE_LIMITS.snippet),
    score: hit.score,
  };
}

/**
 * Executes validated knowledge build plans with CAS deduplication, per-item fault isolation,
 * crash/cancel recovery, reference-counted undo, and smoke retrieval verification.
 */
export class KbBuildRunner {
  readonly #db: KbDatabase;
  readonly #blobsDir: string;
  readonly #dataDir: string;
  readonly #indexDocument: KbBuildRunnerOptions["indexDocument"];
  readonly #searchTest: KbBuildRunnerOptions["searchTest"];
  readonly #emitProgress: KbBuildRunnerOptions["emitProgress"];
  readonly #statfsFn: StatfsFn;
  readonly #activeRuns = new Map<string, Promise<KbBuildRunDetail>>();
  readonly #cancelledRuns = new Set<string>();

  constructor(options: KbBuildRunnerOptions) {
    this.#db = options.db;
    this.#blobsDir = options.blobsDir;
    this.#dataDir = options.dataDir;
    this.#indexDocument = options.indexDocument;
    this.#searchTest = options.searchTest;
    this.#emitProgress = options.emitProgress;
    this.#statfsFn = options.statfsFn ?? ((p) => statfs(p));
  }

  async awaitRun(buildId: string): Promise<KbBuildRunDetail | null> {
    const active = this.#activeRuns.get(buildId);
    if (active) {
      return active;
    }
    return this.#db.getBuildRunDetail(buildId);
  }

  async cancelActiveRuns(): Promise<void> {
    for (const buildId of this.#activeRuns.keys()) {
      this.#cancelledRuns.add(buildId);
    }
    await Promise.allSettled([...this.#activeRuns.values()]);
  }

  async applyBuildPlan(rawInput: ApplyBuildPlanInput): Promise<KbBuildRunDetail> {
    let parsed: ApplyBuildPlanInput;
    try {
      parsed = parseApplyBuildPlanInput(rawInput);
    } catch (error) {
      throw new KnowledgeError("INVALID_INPUT", error instanceof Error ? error.message : String(error));
    }

    const { plan, externalChannelAllowlist } = parsed;
    const scanSession = this.#db.getScanSession(plan.scanSessionId);
    if (!scanSession) {
      throw new KnowledgeError("NOT_FOUND", `Scan session not found or expired: ${plan.scanSessionId}`);
    }

    const frefs = plan.items.map((item) => item.fileRefId);
    const scanItems = this.#db.getScanItemsByFrefs(plan.scanSessionId, frefs);
    const scanItemByFref = new Map<string, KbScanItemRecord>();
    for (const scanItem of scanItems) {
      scanItemByFref.set(scanItem.fileRefId, scanItem);
    }

    for (const item of plan.items) {
      const scanItem = scanItemByFref.get(item.fileRefId);
      if (scanItem?.status !== "admitted") {
        throw new KnowledgeError(
          "INVALID_INPUT",
          `File reference "${item.fileRefId}" does not belong to admitted items of scan session ${plan.scanSessionId}.`,
        );
      }
    }

    for (const entry of plan.bases) {
      if (entry.target.mode === "existing") {
        const existingBase = this.#db.getBase(entry.target.kbId);
        if (!existingBase) {
          throw new KnowledgeError("NOT_FOUND", `Existing knowledge base not found: ${entry.target.kbId}`);
        }
      }
    }

    const uniqueNewBlobs = new Map<string, number>();
    const activeCountByBaseRef = new Map<string, number>();
    for (const item of plan.items) {
      if (item.exclude) continue;
      activeCountByBaseRef.set(item.targetBaseRef, (activeCountByBaseRef.get(item.targetBaseRef) ?? 0) + 1);
      const scanItem = scanItemByFref.get(item.fileRefId);
      if (!scanItem) continue;
      const casRelPath = casRelPathFor(scanItem.sha256, scanItem.ext);
      if (!uniqueNewBlobs.has(casRelPath)) {
        uniqueNewBlobs.set(casRelPath, scanItem.byteSize);
      }
    }

    let netNewDiskBytes = 0;
    for (const [blobRelPath, byteSize] of uniqueNewBlobs) {
      const absBlobPath = resolveBlobAbsPath(this.#blobsDir, blobRelPath);
      const existsOnDisk = await stat(absBlobPath)
        .then((st) => st.isFile())
        .catch(() => false);
      if (!existsOnDisk) {
        netNewDiskBytes += byteSize;
      }
    }

    await checkDiskSpace(this.#dataDir, netNewDiskBytes, this.#statfsFn);

    const baseRefToKbId = new Map<string, string>();
    const targetKbIds: string[] = [];
    const createdNewKbIds: string[] = [];

    for (const entry of plan.bases) {
      const kbId = this.#resolveOrCreateBase(entry, activeCountByBaseRef.get(entry.refId) ?? 0, createdNewKbIds);
      baseRefToKbId.set(entry.refId, kbId);
      if (!targetKbIds.includes(kbId)) {
        targetKbIds.push(kbId);
      }
    }

    const appliedAgentMounts: KbAppliedAgentMount[] = [];
    for (const entry of plan.bases) {
      const kbId = baseRefToKbId.get(entry.refId);
      if (!kbId || !entry.mountAgentIds || entry.mountAgentIds.length === 0) continue;
      for (const agentId of new Set(entry.mountAgentIds)) {
        if (this.#db.grantAgentKnowledgeBase(agentId, kbId, "kb_builder")) {
          appliedAgentMounts.push({ agentId, kbId });
        }
      }
    }

    const previousChannelPolicies: KbPreviousChannelPolicySnapshot[] = [];
    if (externalChannelAllowlist && externalChannelAllowlist.length > 0) {
      const groupedByChannel = new Map<
        string,
        {
          channelType: (typeof externalChannelAllowlist)[number]["channelType"];
          displayName?: string;
          kbIds: Set<string>;
        }
      >();
      for (const entry of externalChannelAllowlist) {
        const current = groupedByChannel.get(entry.channelId) ?? {
          channelType: entry.channelType,
          ...(entry.displayName !== undefined ? { displayName: entry.displayName } : {}),
          kbIds: new Set<string>(),
        };
        for (const baseRef of entry.targetBaseRefs) {
          const kbId = baseRefToKbId.get(baseRef);
          if (kbId) current.kbIds.add(kbId);
        }
        groupedByChannel.set(entry.channelId, current);
      }

      for (const [channelId, entry] of groupedByChannel) {
        const previousPolicy = this.#db.getChannelPolicy(channelId);
        previousChannelPolicies.push({ channelId, previousPolicy });
        const mergedKbIds =
          previousPolicy?.policyMode === "RESTRICT_ALLOWLIST"
            ? [...new Set([...previousPolicy.kbIds, ...entry.kbIds])]
            : [...entry.kbIds];
        this.#db.setChannelPolicy({
          channelId,
          channelType: entry.channelType,
          displayName: entry.displayName ?? previousPolicy?.displayName,
          policyMode: "RESTRICT_ALLOWLIST",
          kbIds: mergedKbIds,
          actor: "kb_builder",
        });
      }
    }

    const buildItems = plan.items.map((item) => {
      const scanItem = scanItemByFref.get(item.fileRefId);
      const kbId = baseRefToKbId.get(item.targetBaseRef);
      if (!scanItem || !kbId) {
        throw new KnowledgeError("INVALID_INPUT", `Invalid plan item mapping for ${item.fileRefId}.`);
      }
      const cleanFolder = item.folderPath.trim();
      const targetPath = cleanFolder ? joinKbPath(cleanFolder, item.title) : normalizeKbPath(item.title);
      return {
        fileRefId: item.fileRefId,
        sourceAbsPath: scanItem.absPath,
        sourceSha256: scanItem.sha256,
        sourceByteSize: scanItem.byteSize,
        kbId,
        targetPath,
        title: item.title,
        action: item.exclude ? ("skip" as const) : ("create" as const),
        status: item.exclude ? ("skipped" as const) : ("pending" as const),
      };
    });

    const detail = this.#db.createBuildRun({
      scanSessionId: plan.scanSessionId,
      planId: plan.planId,
      targetKbIds,
      createdNewKb: createdNewKbIds.length > 0,
      createdNewKbIds,
      appliedAgentMounts,
      previousChannelPolicies,
      plan,
      status: "running",
      items: buildItems,
    });

    this.#launchWorker(detail.run.buildId);
    return detail;
  }

  getBuildRun(buildId: string): KbBuildRunDetail {
    const detail = this.#db.getBuildRunDetail(buildId);
    if (!detail) {
      throw new KnowledgeError("NOT_FOUND", `Build run not found: ${buildId}`);
    }
    return detail;
  }

  cancelBuildRun(buildId: string): KbBuildRun {
    const detail = this.#db.getBuildRunDetail(buildId);
    if (!detail) {
      throw new KnowledgeError("NOT_FOUND", `Build run not found: ${buildId}`);
    }
    if (detail.run.status === "completed" || detail.run.status === "undone") {
      throw new KnowledgeError("CONFLICT", `Cannot cancel build run in status "${detail.run.status}".`);
    }
    if (detail.run.status === "cancelled") {
      return detail.run;
    }

    this.#cancelledRuns.add(buildId);
    const updated =
      this.#db.updateBuildRun(buildId, {
        status: "cancelled",
        finishedAt: new Date().toISOString(),
      }) ?? detail.run;

    this.#safeEmitProgress({
      buildId,
      status: updated.status,
      completed: updated.completedItems,
      failed: updated.failedItems,
      total: updated.totalItems,
      currentItem: null,
      createdKbId: null,
      createdDocId: null,
    });
    return updated;
  }

  async resumeBuildRun(buildId: string): Promise<KbBuildRunDetail> {
    const internal = this.#db.getBuildRunInternal(buildId);
    if (!internal) {
      throw new KnowledgeError("NOT_FOUND", `Build run not found: ${buildId}`);
    }
    if (this.#activeRuns.has(buildId) || internal.run.status === "running") {
      throw new KnowledgeError("CONFLICT", "Build run is already running.");
    }
    if (
      internal.run.status !== "paused" &&
      internal.run.status !== "cancelled" &&
      internal.run.status !== "completed_with_errors"
    ) {
      throw new KnowledgeError("CONFLICT", `Build run in status "${internal.run.status}" cannot be resumed.`);
    }

    await this.#resetIncompleteItems(internal, ["pending", "failed", "copying", "indexing"]);
    this.#db.recomputeBuildRunCounts(buildId);
    this.#db.updateBuildRun(buildId, {
      status: "running",
      errorMessage: null,
      finishedAt: null,
    });
    this.#cancelledRuns.delete(buildId);
    this.#launchWorker(buildId);
    return this.getBuildRun(buildId);
  }

  async retryFailedBuildItems(buildId: string): Promise<KbBuildRunDetail> {
    const internal = this.#db.getBuildRunInternal(buildId);
    if (!internal) {
      throw new KnowledgeError("NOT_FOUND", `Build run not found: ${buildId}`);
    }
    if (this.#activeRuns.has(buildId) || internal.run.status === "running") {
      throw new KnowledgeError("CONFLICT", "Build run is already running.");
    }
    if (
      internal.run.status !== "completed_with_errors" &&
      internal.run.status !== "paused" &&
      internal.run.status !== "cancelled"
    ) {
      throw new KnowledgeError("CONFLICT", `Build run in status "${internal.run.status}" cannot retry failed items.`);
    }

    await this.#resetIncompleteItems(internal, ["failed"]);
    this.#db.recomputeBuildRunCounts(buildId);
    this.#db.updateBuildRun(buildId, {
      status: "running",
      errorMessage: null,
      finishedAt: null,
    });
    this.#cancelledRuns.delete(buildId);
    this.#launchWorker(buildId);
    return this.getBuildRun(buildId);
  }

  async undoBuildRun(buildId: string): Promise<KbUndoBuildRunResult> {
    const internal = this.#db.getBuildRunInternal(buildId);
    if (!internal) {
      throw new KnowledgeError("NOT_FOUND", `Build run not found: ${buildId}`);
    }
    if (this.#activeRuns.has(buildId) || internal.run.status === "running") {
      throw new KnowledgeError("CONFLICT", "Cannot undo a running build run; cancel it first.");
    }
    if (internal.run.status === "undone") {
      throw new KnowledgeError("CONFLICT", "Build run has already been undone.");
    }

    let deletedDocCount = 0;
    const candidateBlobRelPaths: string[] = [];

    for (const item of internal.items) {
      if (item.docId) {
        const res = this.#db.deleteDocument(item.docId);
        if (res.deleted) {
          deletedDocCount += 1;
        }
        candidateBlobRelPaths.push(...res.removedBlobRelPaths);
      }
      if (item.blobRelPath) {
        candidateBlobRelPaths.push(item.blobRelPath);
      }
    }

    const unlinkedBlobs = await gcUnreferencedBlobs(this.#db, this.#blobsDir, candidateBlobRelPaths);
    const deletedCasCount = unlinkedBlobs.length;

    let revertedAclCount = 0;
    for (const mount of internal.appliedAgentMounts) {
      if (this.#db.revokeAgentKnowledgeBase(mount.agentId, mount.kbId, "kb_builder_undo")) {
        revertedAclCount += 1;
      }
    }

    let deletedBaseCount = 0;
    const deletedKbIds = new Set<string>();
    for (const kbId of internal.run.createdNewKbIds) {
      const existingBase = this.#db.getBase(kbId);
      if (!existingBase) continue;
      const remainingFiles = this.#db.listDocuments(kbId).filter((doc) => !doc.isDir);
      if (remainingFiles.length === 0) {
        const res = this.#db.deleteBase(kbId);
        if (res.deleted) {
          deletedBaseCount += 1;
          deletedKbIds.add(kbId);
        }
      }
    }

    for (const snapshot of internal.previousChannelPolicies) {
      if (snapshot.previousPolicy === null) {
        if (this.#db.deleteChannelPolicy(snapshot.channelId, "kb_builder_undo")) {
          revertedAclCount += 1;
        }
      } else {
        const existingAllowedKbs = snapshot.previousPolicy.kbIds.filter(
          (kbId) => !deletedKbIds.has(kbId) && this.#db.getBase(kbId) !== null,
        );
        this.#db.setChannelPolicy({
          channelId: snapshot.previousPolicy.channelId,
          channelType: snapshot.previousPolicy.channelType,
          displayName: snapshot.previousPolicy.displayName,
          policyMode: snapshot.previousPolicy.policyMode,
          kbIds: existingAllowedKbs,
          actor: "kb_builder_undo",
        });
        revertedAclCount += 1;
      }
    }

    for (const item of internal.items) {
      this.#db.updateBuildItem(item.id, {
        docId: null,
        blobRelPath: null,
      });
    }

    this.#db.updateBuildRun(buildId, {
      status: "undone",
      finishedAt: new Date().toISOString(),
    });

    return {
      buildId,
      status: "undone",
      deletedDocCount,
      deletedBaseCount,
      deletedCasCount,
      revertedAclCount,
    };
  }

  async verifyKnowledgeBuild(kbId: string, queries: readonly string[]): Promise<KbSmokeVerifyResult> {
    const base = this.#db.getBase(kbId);
    if (!base) {
      throw new KnowledgeError("NOT_FOUND", `Knowledge base not found: ${kbId}`);
    }

    const coreQueries = queries
      .map((q) => q.trim())
      .filter((q) => q.length > 0)
      .slice(0, KB_BUILDER_LIMITS.maxVerifyCoreQueries);

    const results: KbSmokeVerifyQueryResult[] = [];
    for (const query of coreQueries) {
      const hits = await this.#searchTest({ kbIds: [kbId], query, topK: SMOKE_SEARCH_TOP_K });
      const notFound = evaluateSmokeNotFound(hits);
      results.push({
        query,
        isOutOfKb: false,
        notFound,
        hitCount: hits.length,
        topHit: toSmokeVerifyHit(hits[0]),
      });
    }

    const outOfKbQuery = KB_BUILDER_LIMITS.fixedOutOfKbQuery;
    const outOfKbHits = await this.#searchTest({ kbIds: [kbId], query: outOfKbQuery, topK: SMOKE_SEARCH_TOP_K });
    const outOfKbNotFound = evaluateSmokeNotFound(outOfKbHits);
    results.push({
      query: outOfKbQuery,
      isOutOfKb: true,
      notFound: outOfKbNotFound,
      hitCount: outOfKbHits.length,
      topHit: toSmokeVerifyHit(outOfKbHits[0]),
    });

    const coreResults = results.filter((entry) => !entry.isOutOfKb);
    const coreFoundCount = coreResults.filter((entry) => !entry.notFound).length;

    let status: KbSmokeVerifyStatus;
    if (coreFoundCount === 0) {
      status = "empty";
    } else if (coreFoundCount === coreResults.length && outOfKbNotFound) {
      status = "verified";
    } else {
      status = "partial";
    }

    return {
      kbId,
      status,
      results,
    };
  }

  #resolveOrCreateBase(entry: KbBuildPlanBaseEntry, itemCount: number, createdNewKbIds: string[]): string {
    if (entry.target.mode === "existing") {
      return entry.target.kbId;
    }
    const maxDocuments = Math.min(
      KNOWLEDGE_LIMITS.maxDocumentsPerBase,
      Math.max(KNOWLEDGE_LIMITS.defaultMaxDocumentsPerBase, itemCount),
    );
    const created = this.#db.createBase({
      name: entry.target.name,
      description: entry.target.description,
      iconName: entry.target.iconName,
      embeddingMode: entry.target.embeddingMode,
      chunkSize: entry.target.chunkSize,
      chunkOverlap: entry.target.chunkOverlap,
      maxDocuments,
    });
    createdNewKbIds.push(created.id);
    return created.id;
  }

  async #resetIncompleteItems(
    internal: KbBuildRunInternal,
    statusesToReset: readonly KbBuildItemStatus[],
  ): Promise<void> {
    const targetSet = new Set<KbBuildItemStatus>(statusesToReset);
    for (const item of internal.items) {
      if (item.action === "skip" || item.status === "done" || item.status === "skipped") {
        continue;
      }
      if (!targetSet.has(item.status)) {
        continue;
      }
      if (item.docId) {
        const existingDoc = this.#db.getDocument(item.docId);
        if (existingDoc && existingDoc.status === "ready") {
          this.#db.updateBuildItem(item.id, { status: "done", errorMessage: null });
          continue;
        }
        if (existingDoc) {
          const deleted = this.#db.deleteDocument(existingDoc.id);
          await gcUnreferencedBlobs(this.#db, this.#blobsDir, deleted.removedBlobRelPaths).catch(() => undefined);
        }
      }
      this.#db.updateBuildItem(item.id, {
        status: "pending",
        docId: null,
        blobRelPath: null,
        errorMessage: null,
      });
    }
  }

  #launchWorker(buildId: string): void {
    const runPromise = this.#executeRun(buildId).finally(() => {
      if (this.#activeRuns.get(buildId) === runPromise) {
        this.#activeRuns.delete(buildId);
      }
    });
    this.#activeRuns.set(buildId, runPromise);
  }

  async #executeRun(buildId: string): Promise<KbBuildRunDetail> {
    const internal = this.#db.getBuildRunInternal(buildId);
    if (!internal) {
      throw new KnowledgeError("NOT_FOUND", `Build run not found: ${buildId}`);
    }

    for (const item of internal.items) {
      if (item.action === "skip" || item.status !== "pending") {
        continue;
      }
      if (this.#cancelledRuns.has(buildId)) {
        break;
      }
      await this.#processSingleItem(buildId, item);
      if (this.#cancelledRuns.has(buildId)) {
        break;
      }
    }

    const wasCancelled = this.#cancelledRuns.has(buildId);
    this.#cancelledRuns.delete(buildId);

    const counts = this.#db.recomputeBuildRunCounts(buildId);
    const finalStatus: KbBuildRunStatus = wasCancelled
      ? "cancelled"
      : (counts?.failedItems ?? 0) > 0
        ? "completed_with_errors"
        : "completed";

    const updatedRun = this.#db.updateBuildRun(buildId, {
      status: finalStatus,
      finishedAt: new Date().toISOString(),
    });

    this.#safeEmitProgress({
      buildId,
      status: finalStatus,
      completed: updatedRun?.completedItems ?? counts?.completedItems ?? 0,
      failed: updatedRun?.failedItems ?? counts?.failedItems ?? 0,
      total: updatedRun?.totalItems ?? counts?.totalItems ?? internal.items.length,
      currentItem: null,
      createdKbId: null,
      createdDocId: null,
    });

    return this.getBuildRun(buildId);
  }

  async #processSingleItem(buildId: string, item: KbBuildItemInternal): Promise<void> {
    this.#db.updateBuildItem(item.id, { status: "copying", errorMessage: null });
    this.#emitItemProgress(buildId, item, "copying", null, null);

    let cas: Awaited<ReturnType<typeof storeFileToCas>>;
    try {
      cas = await storeFileToCas(this.#blobsDir, item.sourceAbsPath, {
        statfsFn: this.#statfsFn,
      });
    } catch (error) {
      const msg = redactErrorMessage(error instanceof Error ? error.message : String(error));
      this.#db.updateBuildItem(item.id, { status: "failed", errorMessage: msg });
      this.#db.recomputeBuildRunCounts(buildId);
      this.#emitItemProgress(buildId, item, "failed", null, null);
      return;
    }

    const filename = resolveDocFilename(item.title, item.sourceAbsPath);
    let doc: KnowledgeDocument;
    try {
      doc = this.#db.createDocumentRecord({
        kbId: item.kbId,
        path: item.targetPath,
        filename,
        title: item.title,
        sourceKind: "upload",
        sourcePath: null,
        blobRelPath: cas.blobRelPath,
        mimeType: inferKnowledgeMimeType(filename),
        byteSize: cas.byteSize,
        contentHash: cas.contentHash,
        status: "queued",
      });
    } catch (error) {
      await gcUnreferencedBlobs(this.#db, this.#blobsDir, [cas.blobRelPath]).catch(() => undefined);
      const msg = redactErrorMessage(error instanceof Error ? error.message : String(error));
      this.#db.updateBuildItem(item.id, { status: "failed", errorMessage: msg });
      this.#db.recomputeBuildRunCounts(buildId);
      this.#emitItemProgress(buildId, item, "failed", null, null);
      return;
    }

    this.#db.updateBuildItem(item.id, {
      status: "indexing",
      docId: doc.id,
      blobRelPath: cas.blobRelPath,
      errorMessage: null,
    });
    this.#emitItemProgress(buildId, item, "indexing", item.kbId, doc.id);

    try {
      const indexedDoc = await this.#indexDocument(doc.id);
      if (indexedDoc.status === "ready") {
        this.#db.updateBuildItem(item.id, { status: "done", errorMessage: null });
        this.#db.recomputeBuildRunCounts(buildId);
        this.#emitItemProgress(buildId, item, "done", item.kbId, doc.id);
      } else {
        const rawErr =
          indexedDoc.errorMessage ??
          (indexedDoc.status === "no_text_layer"
            ? "Document has no extractable text layer."
            : `Document indexing ended with status "${indexedDoc.status}".`);
        const msg = redactErrorMessage(rawErr);
        this.#db.updateBuildItem(item.id, { status: "failed", errorMessage: msg });
        this.#db.recomputeBuildRunCounts(buildId);
        this.#emitItemProgress(buildId, item, "failed", item.kbId, doc.id);
      }
    } catch (error) {
      const msg = redactErrorMessage(error instanceof Error ? error.message : String(error));
      this.#db.updateBuildItem(item.id, { status: "failed", errorMessage: msg });
      this.#db.recomputeBuildRunCounts(buildId);
      this.#emitItemProgress(buildId, item, "failed", item.kbId, doc.id);
    }
  }

  #emitItemProgress(
    buildId: string,
    item: KbBuildItemInternal,
    status: KbBuildItemStatus,
    createdKbId: string | null,
    createdDocId: string | null,
  ): void {
    const run = this.#db.getBuildRunDetail(buildId)?.run;
    this.#safeEmitProgress({
      buildId,
      status: run?.status ?? "running",
      completed: run?.completedItems ?? 0,
      failed: run?.failedItems ?? 0,
      total: run?.totalItems ?? 0,
      currentItem: {
        itemId: item.id,
        fileRefId: item.fileRefId,
        title: item.title,
        status,
      },
      createdKbId,
      createdDocId,
    });
  }

  #safeEmitProgress(event: KbBuildProgressEvent): void {
    try {
      this.#emitProgress(event);
    } catch (error) {
      logger.warn("Failed to emit KB build progress event.", {
        buildId: event.buildId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
