import type { SQLOutputValue } from "node:sqlite";
import type {
  KnowledgeDocOrigin,
  KnowledgeEmbeddingMode,
  KnowledgeSearchHit,
  KnowledgeSearchTestResult,
  ReindexAllInput,
  ReindexAllResult,
} from "@crewbot/contracts/knowledge";
import { createCrewBotLogger } from "@crewbot/logging";
import { buildSearchFtsQuery, tokenizeBigramTokens } from "./kb-bigram";
import type { KbChunkVectorRow, KbDatabase, KbVectorWatermark, KnowledgeEngineSettingsInternal } from "./kb-db";
import { cosineSimilarity, type KbEmbeddingEngine, rerankCandidateCount } from "./kb-embedding";

const logger = createCrewBotLogger("knowledge-search");

export const RRF_K = 60;
export const GENERATED_ORIGIN_DOWNWEIGHT = 0.72;
export const DEFAULT_VECTOR_CACHE_MAX_BYTES = 128 * 1024 * 1024;
const DEFAULT_TOP_K = 8;
const MAX_TOP_K = 100;

export interface SearchKnowledgeOptions {
  readonly query: string;
  readonly kbIds: readonly string[];
  readonly docIds?: readonly string[] | undefined;
  readonly topK?: number | undefined;
}

export interface HybridSearchOptions extends SearchKnowledgeOptions {
  readonly embeddingEngine?: KbEmbeddingEngine | undefined;
  readonly vectorCache?: KbVectorCache | undefined;
  readonly settings?: KnowledgeEngineSettingsInternal | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly skipRerank?: boolean | undefined;
  readonly now?: (() => number) | undefined;
}

export interface VectorCacheStats {
  readonly entryCount: number;
  readonly totalBytes: number;
  readonly maxBytes: number;
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
  readonly cachedKbIds: string[];
}

interface CachedKbVectors {
  readonly watermark: KbVectorWatermark;
  readonly rows: readonly KbChunkVectorRow[];
  readonly byteSize: number;
}

function estimateRowsBytes(rows: readonly KbChunkVectorRow[]): number {
  let total = 0;
  for (const row of rows) {
    // Float32Array payload + UTF-16 string & object overhead estimate.
    total += row.embedding.byteLength + row.content.length * 2 + 256;
  }
  return total;
}

function watermarksEqual(a: KbVectorWatermark, b: KbVectorWatermark): boolean {
  return (
    a.count === b.count &&
    a.maxRowid === b.maxRowid &&
    a.maxUpdatedAt === b.maxUpdatedAt &&
    a.embeddingDim === b.embeddingDim
  );
}

/**
 * Bounded per-KB `Float32Array` LRU cache (128 MB default).
 * Lazily loads only authorized KBs that have vectors, automatically refreshes on SQLite watermark
 * changes, and evicts least-recently-used KBs when total bytes exceed `maxBytes`.
 */
export class KbVectorCache {
  readonly maxBytes: number;
  readonly #entries = new Map<string, CachedKbVectors>();
  #totalBytes = 0;
  #hits = 0;
  #misses = 0;
  #evictions = 0;

  constructor(options?: { readonly maxBytes?: number | undefined }) {
    this.maxBytes = Math.max(1024, options?.maxBytes ?? DEFAULT_VECTOR_CACHE_MAX_BYTES);
  }

  getOrLoad(kbDb: KbDatabase, kbId: string): readonly KbChunkVectorRow[] {
    const watermark = kbDb.getKbVectorWatermark(kbId);
    if (watermark.count === 0) {
      this.invalidateKb(kbId);
      return [];
    }

    const existing = this.#entries.get(kbId);
    if (existing && watermarksEqual(existing.watermark, watermark)) {
      // Refresh LRU recency order.
      this.#entries.delete(kbId);
      this.#entries.set(kbId, existing);
      this.#hits += 1;
      return existing.rows;
    }

    this.#misses += 1;
    if (existing) {
      this.#entries.delete(kbId);
      this.#totalBytes -= existing.byteSize;
    }

    const rows = kbDb.listChunkEmbeddingsForKb(kbId);
    const byteSize = estimateRowsBytes(rows);

    if (byteSize <= this.maxBytes) {
      while (this.#totalBytes + byteSize > this.maxBytes && this.#entries.size > 0) {
        const oldestKey = this.#entries.keys().next().value;
        if (oldestKey === undefined) break;
        const oldest = this.#entries.get(oldestKey);
        this.#entries.delete(oldestKey);
        if (oldest) {
          this.#totalBytes -= oldest.byteSize;
        }
        this.#evictions += 1;
      }
      this.#entries.set(kbId, { watermark, rows, byteSize });
      this.#totalBytes += byteSize;
    }

    return rows;
  }

  invalidateKb(kbId: string): void {
    const existing = this.#entries.get(kbId);
    if (!existing) return;
    this.#entries.delete(kbId);
    this.#totalBytes -= existing.byteSize;
  }

  clear(): void {
    this.#entries.clear();
    this.#totalBytes = 0;
  }

  getStats(): VectorCacheStats {
    return {
      entryCount: this.#entries.size,
      totalBytes: this.#totalBytes,
      maxBytes: this.maxBytes,
      hits: this.#hits,
      misses: this.#misses,
      evictions: this.#evictions,
      cachedKbIds: [...this.#entries.keys()],
    };
  }
}

type SqlRow = Record<string, SQLOutputValue>;

function rowStr(row: SqlRow, key: string): string {
  const val = row[key];
  return typeof val === "string" ? val : val == null ? "" : String(val);
}

function rowNullableInt(row: SqlRow, key: string): number | null {
  const val = row[key];
  return typeof val === "number" ? val : typeof val === "bigint" ? Number(val) : null;
}

function rowNum(row: SqlRow, key: string): number {
  const val = row[key];
  return typeof val === "number" ? val : typeof val === "bigint" ? Number(val) : Number(val ?? 0);
}

function parseOrigin(raw: string): KnowledgeDocOrigin {
  return raw === "generated" ? "generated" : "user";
}

function roundScore(val: number, decimals = 6): number {
  if (!Number.isFinite(val)) return 0;
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

/**
 * Applies `origin === "generated"` downweighting monotonically across both positive scores
 * (BM25 / RRF / sigmoid rerank) and negative logits (unnormalized cross-encoder rerankers).
 */
export function applyOriginWeight(score: number, origin: KnowledgeDocOrigin): number {
  if (origin !== "generated" || !Number.isFinite(score)) {
    return score;
  }
  return score >= 0 ? score * GENERATED_ORIGIN_DOWNWEIGHT : score / GENERATED_ORIGIN_DOWNWEIGHT;
}

function buildSnippet(content: string, queryTerms: readonly string[]): string {
  const clean = content.replace(/\s+/g, " ").trim();
  if (clean.length <= 280) return clean;
  const lower = clean.normalize("NFKC").toLowerCase();
  let bestIdx = 0;
  for (const term of queryTerms) {
    if (term.length < 2) continue;
    const idx = lower.indexOf(term);
    if (idx >= 0) {
      bestIdx = Math.max(0, idx - 60);
      break;
    }
  }
  const slice = clean.slice(bestIdx, bestIdx + 280);
  return `${bestIdx > 0 ? "..." : ""}${slice}${bestIdx + 280 < clean.length ? "..." : ""}`;
}

interface InternalFtsCandidate {
  readonly chunkId: string;
  readonly kbId: string;
  readonly kbName: string;
  readonly docId: string;
  readonly docTitle: string;
  readonly docPath: string;
  readonly origin: KnowledgeDocOrigin;
  readonly headingPath: string;
  readonly pageStart: number | null;
  readonly pageEnd: number | null;
  readonly content: string;
  readonly rawFtsScore: number;
  readonly adjustedFtsScore: number;
  readonly matchedStrong: number;
  readonly snippet: string;
}

function queryFtsCandidates(
  kbDb: KbDatabase,
  options: SearchKnowledgeOptions,
  limitOverride?: number,
): { candidates: InternalFtsCandidate[]; queryTerms: string[] } {
  const kbIds = [...new Set(options.kbIds.filter(Boolean))];
  if (kbIds.length === 0) return { candidates: [], queryTerms: [] };

  const built = buildSearchFtsQuery(options.query);
  if (!built) return { candidates: [], queryTerms: [] };

  const topK = Math.min(MAX_TOP_K, Math.max(1, limitOverride ?? options.topK ?? DEFAULT_TOP_K));
  const candidateLimit = Math.min(250, Math.max(topK * 6, 40));

  const kbPlaceholders = kbIds.map(() => "?").join(", ");
  const params: Array<string | number> = [built.matchExpr, ...kbIds];

  let docFilterSql = "";
  const docIds = options.docIds ? [...new Set(options.docIds.filter(Boolean))] : [];
  if (docIds.length > 0) {
    docFilterSql = ` AND c.doc_id IN (${docIds.map(() => "?").join(", ")})`;
    params.push(...docIds);
  }
  params.push(candidateLimit);

  const rows = kbDb.db
    .prepare(
      `SELECT
         c.id AS chunkId,
         c.kb_id AS kbId,
         b.name AS kbName,
         c.doc_id AS docId,
         d.title AS docTitle,
         d.path AS docPath,
         d.origin AS origin,
         c.heading_path AS headingPath,
         c.page_start AS pageStart,
         c.page_end AS pageEnd,
         c.content AS content,
         bm25(knowledge_chunks_fts, 3.0, 2.0, 1.0) AS rawBm25
       FROM knowledge_chunks_fts
       JOIN knowledge_chunks c ON c.fts_rowid = knowledge_chunks_fts.rowid
       JOIN knowledge_documents d ON d.id = c.doc_id
       JOIN knowledge_bases b ON b.id = c.kb_id
       WHERE knowledge_chunks_fts MATCH ?
         AND d.is_dir = 0
         AND d.status = 'ready'
         AND c.kb_id IN (${kbPlaceholders})${docFilterSql}
       ORDER BY rawBm25 ASC
       LIMIT ?`,
    )
    .all(...params);

  if (rows.length === 0) {
    return { candidates: [], queryTerms: built.strongTerms };
  }

  const scored: InternalFtsCandidate[] = [];

  for (const row of rows) {
    const chunkId = rowStr(row, "chunkId");
    const kbId = rowStr(row, "kbId");
    const kbName = rowStr(row, "kbName");
    const docId = rowStr(row, "docId");
    const docTitle = rowStr(row, "docTitle");
    const docPath = rowStr(row, "docPath");
    const origin = parseOrigin(rowStr(row, "origin"));
    const headingPath = rowStr(row, "headingPath");
    const pageStart = rowNullableInt(row, "pageStart");
    const pageEnd = rowNullableInt(row, "pageEnd");
    const content = rowStr(row, "content");
    const rawBm25 = rowNum(row, "rawBm25");

    const combinedSurface = `${docTitle} ${headingPath} ${content}`.normalize("NFKC").toLowerCase();
    const rowTokens = new Set(tokenizeBigramTokens(combinedSurface));

    let matchedStrong = 0;
    for (const term of built.strongTerms) {
      if (rowTokens.has(term) || combinedSurface.includes(term)) {
        matchedStrong += 1;
      }
    }

    let matchedAll = 0;
    for (const term of built.allTerms) {
      if (rowTokens.has(term) || combinedSurface.includes(term)) {
        matchedAll += 1;
      }
    }

    if (built.strongTerms.length > 0 && matchedStrong === 0) {
      continue;
    }

    const baseBm25 = Math.max(0.0001, -rawBm25);
    const strongCoverage =
      built.strongTerms.length > 0
        ? matchedStrong / built.strongTerms.length
        : matchedAll / Math.max(1, built.allTerms.length);
    const firstStrong = built.strongTerms[0];
    const titleBoost = firstStrong && docTitle.normalize("NFKC").toLowerCase().includes(firstStrong) ? 1.25 : 1.0;

    const rawFtsScore = roundScore(baseBm25 * (1 + strongCoverage) * titleBoost, 4);
    const adjustedFtsScore = roundScore(applyOriginWeight(rawFtsScore, origin), 4);

    scored.push({
      chunkId,
      kbId,
      kbName,
      docId,
      docTitle,
      docPath,
      origin,
      headingPath,
      pageStart,
      pageEnd,
      content,
      rawFtsScore,
      adjustedFtsScore,
      matchedStrong,
      snippet: buildSnippet(content, built.strongTerms),
    });
  }

  scored.sort((a, b) => {
    if (
      b.matchedStrong !== a.matchedStrong &&
      (b.matchedStrong >= 2 || a.matchedStrong >= 2) &&
      Math.abs(b.adjustedFtsScore - a.adjustedFtsScore) < 0.25
    ) {
      return b.matchedStrong - a.matchedStrong;
    }
    return b.adjustedFtsScore - a.adjustedFtsScore;
  });

  return { candidates: scored.slice(0, topK), queryTerms: built.strongTerms };
}

/** Synchronous offline FTS5 Bigram+首字 lexical search (`embedding_mode = "off"` baseline). */
export function searchKnowledgeFts(kbDb: KbDatabase, options: SearchKnowledgeOptions): KnowledgeSearchHit[] {
  const { candidates } = queryFtsCandidates(kbDb, options);
  return candidates.map((c) => ({
    chunkId: c.chunkId,
    kbId: c.kbId,
    kbName: c.kbName,
    docId: c.docId,
    docTitle: c.docTitle,
    docPath: c.docPath,
    origin: c.origin,
    headingPath: c.headingPath,
    pageStart: c.pageStart,
    pageEnd: c.pageEnd,
    score: c.adjustedFtsScore,
    ftsScore: c.rawFtsScore,
    vectorScore: null,
    rrfScore: null,
    rerankScore: null,
    snippet: c.snippet,
  }));
}

/** Alias preserving compatibility with sync FTS callers. */
export const searchKnowledgeChunks = searchKnowledgeFts;

interface InternalVectorCandidate {
  readonly row: KbChunkVectorRow;
  readonly vectorScore: number;
}

function searchVectorCandidates(
  kbDb: KbDatabase,
  vectorCache: KbVectorCache,
  queryVector: Float32Array,
  kbIds: readonly string[],
  docIds: ReadonlySet<string> | null,
  limit: number,
): { candidates: InternalVectorCandidate[]; scannedMatchingDim: boolean } {
  const hits: InternalVectorCandidate[] = [];
  let scannedMatchingDim = false;

  for (const kbId of kbIds) {
    const rows = vectorCache.getOrLoad(kbDb, kbId);
    for (const row of rows) {
      if (docIds && !docIds.has(row.docId)) continue;
      if (row.embeddingDim !== queryVector.length || row.embedding.length !== queryVector.length) {
        continue;
      }
      scannedMatchingDim = true;
      const sim = cosineSimilarity(queryVector, row.embedding);
      if (!Number.isFinite(sim) || sim <= 0) continue;
      hits.push({ row, vectorScore: roundScore(sim, 6) });
    }
  }

  hits.sort((a, b) => b.vectorScore - a.vectorScore);
  return { candidates: hits.slice(0, limit), scannedMatchingDim };
}

interface FusedCandidate {
  readonly chunkId: string;
  readonly kbId: string;
  readonly kbName: string;
  readonly docId: string;
  readonly docTitle: string;
  readonly docPath: string;
  readonly origin: KnowledgeDocOrigin;
  readonly headingPath: string;
  readonly pageStart: number | null;
  readonly pageEnd: number | null;
  readonly content: string;
  readonly snippet: string;
  ftsScore: number | null;
  ftsRank: number | null;
  vectorScore: number | null;
  vectorRank: number | null;
  rrfScore: number | null;
  rerankScore: number | null;
  rankingScore: number;
}

function resolveQueryEmbeddingTarget(
  kbDb: KbDatabase,
  kbIds: readonly string[],
  settings: KnowledgeEngineSettingsInternal,
): { mode: KnowledgeEmbeddingMode; model: string | null } | null {
  if (settings.embeddingMode !== "off") {
    const model =
      settings.embeddingMode === "remote" ? settings.remoteEmbeddingModel.trim() : settings.localOnnxModelId.trim();
    return { mode: settings.embeddingMode, model: model || null };
  }

  // Fallback when global setting is off but specific authorized KBs have an explicit per-KB mode + vectors.
  for (const kbId of kbIds) {
    const base = kbDb.getBase(kbId);
    if (base && base.embeddingMode !== "off") {
      return { mode: base.embeddingMode, model: base.embeddingModel };
    }
  }
  return null;
}

function buildRerankPassage(candidate: FusedCandidate): string {
  const header = candidate.headingPath ? `${candidate.docTitle} > ${candidate.headingPath}` : candidate.docTitle;
  return `[${header}]\n${candidate.content}`;
}

/**
 * Full hybrid retrieval pipeline:
 * 1. Lexical FTS5 (`Bigram+首字` + BM25)
 * 2. Optional lazy-loaded 128 MB LRU `Float32Array` cosine search
 * 3. RRF (`k = 60`) fusion + `origin === "generated"` (`× 0.72`) downweighting
 * 4. Optional second-stage `/rerank` over widened `max(k * 4, 20)` (cap 50) pool with automatic RRF fallback
 */
export async function searchKnowledgeHybridWithDiagnostics(
  kbDb: KbDatabase,
  options: HybridSearchOptions,
): Promise<KnowledgeSearchTestResult> {
  const now = options.now ?? (() => performance.now());
  const started = now();
  const query = options.query.trim();
  const kbIds = [...new Set(options.kbIds.filter(Boolean))];

  if (!query || kbIds.length === 0) {
    return {
      query,
      hits: [],
      usedVector: false,
      usedRerank: false,
      rerankFallbackWarning: null,
      latencyMs: Math.max(0, Math.round(now() - started)),
    };
  }

  const settings = options.settings ?? kbDb.getEngineSettingsInternal();
  const topK = Math.min(MAX_TOP_K, Math.max(1, options.topK ?? DEFAULT_TOP_K));
  const rerankConfigured =
    !options.skipRerank &&
    Boolean(options.embeddingEngine) &&
    settings.rerankMode === "remote" &&
    settings.rerankBaseUrl.trim().length > 0 &&
    settings.rerankModel.trim().length > 0;
  const rerankPoolLimit = rerankConfigured ? rerankCandidateCount(topK) : topK;
  const branchLimit = Math.min(200, Math.max(rerankPoolLimit * 2, 40));

  // Stage 1A: FTS5 lexical recall
  const ftsResult = queryFtsCandidates(kbDb, options, branchLimit);

  // Stage 1B: Vector cosine recall (only when embedding is active and at least one authorized KB stores vectors)
  const docIdSet = options.docIds && options.docIds.length > 0 ? new Set(options.docIds.filter(Boolean)) : null;
  const hasAnyStoredVectors = kbIds.some((id) => kbDb.getKbVectorWatermark(id).count > 0);
  const embeddingTarget = hasAnyStoredVectors ? resolveQueryEmbeddingTarget(kbDb, kbIds, settings) : null;

  let vectorCandidates: InternalVectorCandidate[] = [];
  let usedVector = false;

  if (options.embeddingEngine && embeddingTarget) {
    try {
      const embedRes = await options.embeddingEngine.embedTexts([query], settings, {
        inputKind: "query",
        modeOverride: embeddingTarget.mode,
        modelOverride: embeddingTarget.model,
        signal: options.signal,
      });
      const queryVec = embedRes?.vectors[0];
      if (queryVec && queryVec.length > 0) {
        const cache = options.vectorCache ?? new KbVectorCache();
        const vecRes = searchVectorCandidates(kbDb, cache, queryVec, kbIds, docIdSet, branchLimit);
        vectorCandidates = vecRes.candidates;
        usedVector = vecRes.scannedMatchingDim;
      }
    } catch (err) {
      logger.warn("Query embedding failed during hybrid search; falling back to FTS5 only", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Stage 1C: Merge & RRF (`k = 60`) + `origin === "generated"` downweighting
  const fusedMap = new Map<string, FusedCandidate>();

  for (let idx = 0; idx < ftsResult.candidates.length; idx += 1) {
    const item = ftsResult.candidates[idx];
    if (!item) continue;
    fusedMap.set(item.chunkId, {
      chunkId: item.chunkId,
      kbId: item.kbId,
      kbName: item.kbName,
      docId: item.docId,
      docTitle: item.docTitle,
      docPath: item.docPath,
      origin: item.origin,
      headingPath: item.headingPath,
      pageStart: item.pageStart,
      pageEnd: item.pageEnd,
      content: item.content,
      snippet: item.snippet,
      ftsScore: item.rawFtsScore,
      ftsRank: idx + 1,
      vectorScore: null,
      vectorRank: null,
      rrfScore: null,
      rerankScore: null,
      rankingScore: item.adjustedFtsScore,
    });
  }

  for (let idx = 0; idx < vectorCandidates.length; idx += 1) {
    const item = vectorCandidates[idx];
    if (!item) continue;
    const existing = fusedMap.get(item.row.chunkId);
    if (existing) {
      existing.vectorScore = item.vectorScore;
      existing.vectorRank = idx + 1;
    } else {
      fusedMap.set(item.row.chunkId, {
        chunkId: item.row.chunkId,
        kbId: item.row.kbId,
        kbName: item.row.kbName,
        docId: item.row.docId,
        docTitle: item.row.docTitle,
        docPath: item.row.docPath,
        origin: item.row.origin,
        headingPath: item.row.headingPath,
        pageStart: item.row.pageStart,
        pageEnd: item.row.pageEnd,
        content: item.row.content,
        snippet: buildSnippet(item.row.content, ftsResult.queryTerms),
        ftsScore: null,
        ftsRank: null,
        vectorScore: item.vectorScore,
        vectorRank: idx + 1,
        rrfScore: null,
        rerankScore: null,
        rankingScore: 0,
      });
    }
  }

  const fused = [...fusedMap.values()];
  if (usedVector && vectorCandidates.length > 0) {
    for (const entry of fused) {
      let rrf = 0;
      if (entry.ftsRank !== null) {
        rrf += 1 / (RRF_K + entry.ftsRank);
      }
      if (entry.vectorRank !== null) {
        rrf += 1 / (RRF_K + entry.vectorRank);
      }
      entry.rrfScore = roundScore(rrf, 6);
      entry.rankingScore = roundScore(applyOriginWeight(rrf, entry.origin), 6);
    }
  }

  fused.sort((a, b) => {
    if (b.rankingScore !== a.rankingScore) return b.rankingScore - a.rankingScore;
    if (a.origin !== b.origin) return a.origin === "user" ? -1 : 1;
    return (b.vectorScore ?? -1) - (a.vectorScore ?? -1) || (b.ftsScore ?? -1) - (a.ftsScore ?? -1);
  });

  let workingPool = fused.slice(0, rerankPoolLimit);
  let usedRerank = false;
  let rerankFallbackWarning: string | null = null;

  // Stage 2: Optional `/rerank` over widened candidate pool with graceful RRF fallback
  if (rerankConfigured && options.embeddingEngine && workingPool.length > 0) {
    try {
      const scores = await options.embeddingEngine.rerankCandidates(
        query,
        workingPool.map(buildRerankPassage),
        settings,
        options.signal,
      );
      if (scores && scores.length === workingPool.length) {
        const preOrder = new Map<string, number>();
        for (let i = 0; i < workingPool.length; i += 1) {
          const item = workingPool[i];
          const rawScore = scores[i] ?? Number.NEGATIVE_INFINITY;
          if (!item) continue;
          preOrder.set(item.chunkId, i);
          item.rerankScore = Number.isFinite(rawScore) ? roundScore(rawScore, 6) : null;
          item.rankingScore = Number.isFinite(rawScore)
            ? roundScore(applyOriginWeight(rawScore, item.origin), 6)
            : Number.NEGATIVE_INFINITY;
        }
        workingPool = [...workingPool].sort((a, b) => {
          if (b.rankingScore !== a.rankingScore) return b.rankingScore - a.rankingScore;
          return (preOrder.get(a.chunkId) ?? 0) - (preOrder.get(b.chunkId) ?? 0);
        });
        usedRerank = true;
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      rerankFallbackWarning = `Rerank failed; fell back to ${usedVector ? "RRF" : "FTS5"} order: ${reason}`.slice(
        0,
        1800,
      );
      logger.warn("Knowledge rerank failed; falling back to first-stage order", { error: reason });
    }
  }

  const hits: KnowledgeSearchHit[] = workingPool.slice(0, topK).map((entry) => ({
    chunkId: entry.chunkId,
    kbId: entry.kbId,
    kbName: entry.kbName,
    docId: entry.docId,
    docTitle: entry.docTitle,
    docPath: entry.docPath,
    origin: entry.origin,
    headingPath: entry.headingPath,
    pageStart: entry.pageStart,
    pageEnd: entry.pageEnd,
    score: Number.isFinite(entry.rankingScore) ? entry.rankingScore : 0,
    ftsScore: entry.ftsScore,
    vectorScore: entry.vectorScore,
    rrfScore: entry.rrfScore,
    rerankScore: entry.rerankScore,
    snippet: entry.snippet,
  }));

  return {
    query,
    hits,
    usedVector,
    usedRerank,
    rerankFallbackWarning,
    latencyMs: Math.max(0, Math.round(now() - started)),
  };
}

/** Returns ranked hybrid search hits (for Agent `kb_search` and `knowledge-host` `search` command). */
export async function searchKnowledgeHybrid(
  kbDb: KbDatabase,
  options: HybridSearchOptions,
): Promise<KnowledgeSearchHit[]> {
  const res = await searchKnowledgeHybridWithDiagnostics(kbDb, options);
  return res.hits;
}

/** Hit-testing diagnostic search returning per-stage scores, vector/rerank flags, and fallback warnings. */
export async function testSearch(kbDb: KbDatabase, options: HybridSearchOptions): Promise<KnowledgeSearchTestResult> {
  return searchKnowledgeHybridWithDiagnostics(kbDb, options);
}

/**
 * Marks target documents for global reindexing (e.g. after switching embedding/OCR configuration),
 * clears cached vectors, and hands every document ID to the caller's serial indexing queue.
 */
export function reindexAllDocuments(
  kbDb: KbDatabase,
  options?: {
    readonly input?: ReindexAllInput | undefined;
    readonly vectorCache?: KbVectorCache | undefined;
    readonly onEnqueueDoc?: ((docId: string) => void) | undefined;
  },
): ReindexAllResult {
  const docs = kbDb.markAllDocumentsForReindex(options?.input);
  const docIds = docs.map((doc) => doc.id);
  if (options?.input?.kbId) {
    options.vectorCache?.invalidateKb(options.input.kbId);
  } else {
    options?.vectorCache?.clear();
  }
  if (options?.onEnqueueDoc) {
    for (const docId of docIds) {
      options.onEnqueueDoc(docId);
    }
  }
  return { queuedCount: docIds.length, docIds };
}
