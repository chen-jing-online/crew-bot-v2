import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isKnowledgeSearchHit,
  isKnowledgeSearchTestResult,
  type KnowledgeDocOrigin,
} from "@crewbot/contracts/knowledge";
import { afterEach, describe, expect, it } from "vitest";
import { buildSearchFtsQuery, tokenizeBigramTokens } from "./kb-bigram";
import { storeBufferToCas } from "./kb-cas";
import { chunkParsedPages } from "./kb-chunker";
import { KbDatabase } from "./kb-db";
import { KbEmbeddingEngine, l2Normalize } from "./kb-embedding";
import { KbIndexer } from "./kb-indexer";
import type { FetchLike } from "./kb-onnx";
import {
  applyOriginWeight,
  GENERATED_ORIGIN_DOWNWEIGHT,
  KbVectorCache,
  RRF_K,
  reindexAllDocuments,
  searchKnowledgeFts,
  searchKnowledgeHybrid,
  testSearch,
} from "./kb-search";

describe("kb-search: Bigram+首字 FTS5, Float32Array LRU cosine, RRF, generated downweight & /rerank fallback", () => {
  const openDbs: KbDatabase[] = [];
  const tempDirs: string[] = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  function createDb(): KbDatabase {
    const db = new KbDatabase(":memory:");
    openDbs.push(db);
    return db;
  }

  function addIndexedDoc(
    kbDb: KbDatabase,
    params: {
      kbId: string;
      path: string;
      title?: string;
      text: string;
      origin?: KnowledgeDocOrigin;
      embeddings?: Float32Array[];
      pageNumber?: number;
      chunkSize?: number;
    },
  ) {
    const doc = kbDb.createDocumentRecord({
      kbId: params.kbId,
      path: params.path,
      title: params.title ?? params.path.split("/").pop() ?? params.path,
      origin: params.origin ?? "user",
      sourceKind: "note",
      blobRelPath: `cas/aa/${params.path.replace(/[^a-zA-Z0-9]/g, "_")}.md`,
      mimeType: "text/markdown",
      byteSize: Buffer.byteLength(params.text),
      contentHash: `hash_${params.kbId}_${params.path}`,
    });
    const chunked = chunkParsedPages([{ pageNumber: params.pageNumber ?? 1, text: params.text }], {
      docId: doc.id,
      chunkSize: params.chunkSize ?? 400,
      chunkOverlap: 40,
    });
    const dim = params.embeddings?.[0]?.length ?? null;
    kbDb.replaceDocumentIndex(doc.id, {
      status: "ready",
      totalPages: 1,
      noTextPages: 0,
      errorMessage: null,
      tocNodes: chunked.tocNodes,
      chunks: chunked.chunks,
      embeddings: params.embeddings,
      embeddingDim: dim,
    });
    return doc;
  }

  it("segments CJK Bigram+首字, preserves legal clauses, and answers short/natural-language queries offline", () => {
    expect(tokenizeBigramTokens("报销发票")).toEqual(["报", "报销", "销发", "发票"]);
    expect(tokenizeBigramTokens("第12条报销")).toContain("第12条");

    const built = buildSearchFtsQuery("今年差旅费怎么报销？");
    expect(built).not.toBeNull();
    expect(built?.matchExpr).toContain(" OR ");
    expect(built?.strongTerms).toContain("差旅");
    expect(built?.strongTerms).toContain("报销");
    expect(built?.allTerms).not.toContain("今年");
    expect(built?.allTerms).not.toContain("怎么");

    const kbDb = createDb();
    const kb = kbDb.createBase({ name: "行政与财务规范", description: "报销与合同制度", embeddingMode: "off" });

    // Folder row (`is_dir = 1`) must never pollute search
    kbDb.ensureFolder(kb.id, "财务");

    const d1 = addIndexedDoc(kbDb, {
      kbId: kb.id,
      path: "财务/差旅与发票报销制度.md",
      title: "差旅与发票报销制度.md",
      pageNumber: 5,
      text: [
        "# 第一章 总则",
        "第12条：员工差旅费报销应在出差结束后30日内提交电子发票与纸质行程单，发票抬头须与公司全称一致。",
        "",
        "# 第二章 合同审核",
        "第18条：所有供应商采购合同需经法务与财务双签，并保存盖章扫描件至归档系统。",
      ].join("\n"),
    });

    const d2 = addIndexedDoc(kbDb, {
      kbId: kb.id,
      path: "活动/年度团建活动通知.md",
      title: "年度团建活动通知.md",
      text: "# 年度活动通知\n今年五月公司将在一楼报告厅举办文化节抽奖活动，欢迎各位同事踊跃报名参加。",
    });

    const invoiceHits = searchKnowledgeFts(kbDb, { query: "发票", kbIds: [kb.id], topK: 5 });
    expect(invoiceHits.length).toBeGreaterThan(0);
    expect(invoiceHits[0]?.docId).toBe(d1.id);
    expect(invoiceHits[0]?.kbName).toBe("行政与财务规范");
    expect(invoiceHits[0]?.ftsScore).not.toBeNull();
    expect(invoiceHits[0]?.vectorScore).toBeNull();
    expect(isKnowledgeSearchHit(invoiceHits[0])).toBe(true);

    const clauseHits = searchKnowledgeFts(kbDb, { query: "第12条", kbIds: [kb.id], topK: 5 });
    expect(clauseHits[0]?.snippet).toContain("第12条");

    const questionHits = searchKnowledgeFts(kbDb, { query: "今年差旅费怎么报销？", kbIds: [kb.id], topK: 5 });
    expect(questionHits.length).toBeGreaterThan(0);
    expect(questionHits[0]?.docId).toBe(d1.id);
    expect(questionHits.some((h) => h.docId === d2.id)).toBe(false);

    // Pure offline hybrid call when embedding_mode = "off" makes zero network calls
    const neverFetch: FetchLike = () => {
      throw new Error("Offline mode must not invoke fetch");
    };
    const engine = new KbEmbeddingEngine({ fetchImpl: neverFetch });
    return testSearch(kbDb, { query: "合同", kbIds: [kb.id], topK: 5, embeddingEngine: engine }).then((res) => {
      expect(isKnowledgeSearchTestResult(res)).toBe(true);
      expect(res.usedVector).toBe(false);
      expect(res.usedRerank).toBe(false);
      expect(res.hits[0]?.docId).toBe(d1.id);
    });
  });

  it("performs lazy Float32Array LRU cosine caching with watermark invalidation and byte-cap eviction", () => {
    const kbDb = createDb();
    const kb1 = kbDb.createBase({ name: "库1", embeddingMode: "remote", embeddingModel: "m1" });
    const kb2 = kbDb.createBase({ name: "库2", embeddingMode: "remote", embeddingModel: "m1" });
    const kb3 = kbDb.createBase({ name: "库3", embeddingMode: "remote", embeddingModel: "m1" });

    const vec128 = new Float32Array(128);
    vec128[0] = 1;

    addIndexedDoc(kbDb, { kbId: kb1.id, path: "a.md", text: "A".repeat(200), embeddings: [vec128] });
    addIndexedDoc(kbDb, { kbId: kb2.id, path: "b.md", text: "B".repeat(200), embeddings: [vec128] });
    addIndexedDoc(kbDb, { kbId: kb3.id, path: "c.md", text: "C".repeat(200), embeddings: [vec128] });

    // Each KB entry is ~512 + 400 + 256 = 1168 bytes; cap at 2500 bytes so at most 2 KBs fit.
    const cache = new KbVectorCache({ maxBytes: 2_500 });

    cache.getOrLoad(kbDb, kb1.id);
    cache.getOrLoad(kbDb, kb2.id);
    expect(cache.getStats().entryCount).toBe(2);
    expect(cache.getStats().misses).toBe(2);
    expect(cache.getStats().hits).toBe(0);

    // Touch kb1 so kb2 becomes LRU
    cache.getOrLoad(kbDb, kb1.id);
    expect(cache.getStats().hits).toBe(1);

    // Loading kb3 must evict kb2 (LRU), keeping kb1 and kb3
    cache.getOrLoad(kbDb, kb3.id);
    const stats = cache.getStats();
    expect(stats.evictions).toBe(1);
    expect(stats.totalBytes).toBeLessThanOrEqual(2_500);
    expect(stats.cachedKbIds).toEqual([kb1.id, kb3.id]);

    // Adding a new doc to kb1 changes SQLite watermark -> automatic cache refresh (miss)
    addIndexedDoc(kbDb, { kbId: kb1.id, path: "a2.md", text: "A2".repeat(50), embeddings: [vec128] });
    const refreshedRows = cache.getOrLoad(kbDb, kb1.id);
    expect(refreshedRows).toHaveLength(2);
    expect(cache.getStats().misses).toBe(4);
  });

  it("fuses FTS5 + Vector Cosine with RRF (k=60), skips mismatched dimensions cleanly, and downweights origin='generated'", async () => {
    const kbDb = createDb();
    kbDb.updateEngineSettings({
      embeddingMode: "remote",
      remoteEmbeddingBaseUrl: "https://emb.example.com/v1",
      remoteEmbeddingApiKey: "k",
      remoteEmbeddingModel: "bge-m3",
    });

    const kb = kbDb.createBase({ name: "混合检索库", embeddingMode: "remote", embeddingModel: "bge-m3" });
    const kbMismatch = kbDb.createBase({ name: "异维库", embeddingMode: "remote", embeddingModel: "other" });

    // Query vector will be [1, 0, 0, 0]
    const docBoth = addIndexedDoc(kbDb, {
      kbId: kb.id,
      path: "both.md",
      title: "报销说明.md",
      text: "出差报销需提供电子发票与行程单。",
      embeddings: [l2Normalize([0.95, 0.3, 0, 0])],
    });
    const docSemanticOnly = addIndexedDoc(kbDb, {
      kbId: kb.id,
      path: "semantic.md",
      title: "费用指南.md",
      text: "公务出行补贴结算流程与审批时限说明。",
      embeddings: [l2Normalize([1, 0, 0, 0])],
    });
    const docLexicalOnly = addIndexedDoc(kbDb, {
      kbId: kb.id,
      path: "lexical.md",
      title: "历史报销记录.md",
      text: "报销发票归档样例清单。",
      embeddings: [l2Normalize([0, 0, 1, 0])],
    });
    // Mismatched dimension (2D instead of 4D) in second KB must not crash or emit NaN
    addIndexedDoc(kbDb, {
      kbId: kbMismatch.id,
      path: "dim2.md",
      title: "二维向量文档.md",
      text: "普通备忘录内容。",
      embeddings: [l2Normalize([1, 0])],
    });

    const engine = new KbEmbeddingEngine({
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0, 0, 0] }] }), { status: 200 }),
    });
    const vectorCache = new KbVectorCache();

    const res = await testSearch(kbDb, {
      query: "报销发票",
      kbIds: [kb.id, kbMismatch.id],
      topK: 5,
      embeddingEngine: engine,
      vectorCache,
    });

    expect(isKnowledgeSearchTestResult(res)).toBe(true);
    expect(res.usedVector).toBe(true);
    expect(res.usedRerank).toBe(false);
    // docBoth hits BOTH FTS5 and Vector -> wins RRF over single-branch hits
    expect(res.hits[0]?.docId).toBe(docBoth.id);
    expect(res.hits[0]?.ftsScore).not.toBeNull();
    expect(res.hits[0]?.vectorScore).not.toBeNull();
    expect(res.hits[0]?.rrfScore).toBeCloseTo(1 / (RRF_K + 2) + 1 / (RRF_K + 2), 4);
    // docSemanticOnly has zero lexical keyword overlap ("报销"/"发票") yet is recalled via cosine similarity
    expect(res.hits.some((h) => h.docId === docSemanticOnly.id)).toBe(true);
    expect(res.hits.some((h) => h.docId === docLexicalOnly.id)).toBe(true);

    // origin === "generated" downweighting: identical text & identical vector -> user ALWAYS beats generated
    const kbOrigin = kbDb.createBase({ name: "降权测试库", embeddingMode: "remote", embeddingModel: "bge-m3" });
    const sharedText = "年度预算审批标准：超过五万元需总监与财务双重审批。";
    const sharedVec = l2Normalize([1, 0, 0, 0]);

    const genDoc = addIndexedDoc(kbDb, {
      kbId: kbOrigin.id,
      path: "_00_导读.md",
      title: "年度预算审批标准",
      text: sharedText,
      origin: "generated",
      embeddings: [sharedVec],
    });
    const userDoc = addIndexedDoc(kbDb, {
      kbId: kbOrigin.id,
      path: "raw/预算审批原件.md",
      title: "年度预算审批标准",
      text: sharedText,
      origin: "user",
      embeddings: [sharedVec],
    });

    // FTS-only downweight
    const ftsOriginHits = searchKnowledgeFts(kbDb, { query: "年度预算审批", kbIds: [kbOrigin.id], topK: 5 });
    expect(ftsOriginHits[0]?.docId).toBe(userDoc.id);
    expect(ftsOriginHits[1]?.docId).toBe(genDoc.id);
    expect(ftsOriginHits[1]?.score).toBeCloseTo((ftsOriginHits[1]?.ftsScore ?? 0) * GENERATED_ORIGIN_DOWNWEIGHT, 3);

    // Hybrid RRF downweight
    const hybridOriginHits = await searchKnowledgeHybrid(kbDb, {
      query: "年度预算审批",
      kbIds: [kbOrigin.id],
      topK: 5,
      embeddingEngine: engine,
      vectorCache,
    });
    expect(hybridOriginHits[0]?.docId).toBe(userDoc.id);
    expect(hybridOriginHits[1]?.docId).toBe(genDoc.id);
    expect(hybridOriginHits[1]?.origin).toBe("generated");
    expect((hybridOriginHits[0]?.score ?? 0) > (hybridOriginHits[1]?.score ?? 0)).toBe(true);

    // Monotonic downweight on negative cross-encoder logits too
    expect(applyOriginWeight(-1.0, "generated")).toBeLessThan(applyOriginWeight(-1.0, "user"));
    expect(applyOriginWeight(0.8, "generated")).toBeLessThan(applyOriginWeight(0.8, "user"));
  });

  it("widens /rerank pool to max(k*4,20) capped at 50, reorders on success, and seamlessly falls back to RRF on error", async () => {
    const kbDb = createDb();
    kbDb.updateEngineSettings({
      embeddingMode: "remote",
      remoteEmbeddingBaseUrl: "https://emb.example.com/v1",
      remoteEmbeddingApiKey: "k",
      remoteEmbeddingModel: "bge-m3",
      rerankMode: "remote",
      rerankBaseUrl: "https://rerank.example.com/v1",
      rerankApiKey: "rk",
      rerankModel: "bge-reranker-v2-m3",
      rerankTimeoutMs: 5_000,
    });

    const kb = kbDb.createBase({ name: "重排测试库", embeddingMode: "remote", embeddingModel: "bge-m3" });
    const docs: Array<{ id: string; idx: number }> = [];

    // Seed 55 documents with descending vector similarity to test both 20-min and 50-cap pools.
    for (let i = 0; i < 55; i += 1) {
      const cos = Math.max(0.05, 1 - i * 0.015);
      const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
      const doc = addIndexedDoc(kbDb, {
        kbId: kb.id,
        path: `doc_${String(i).padStart(2, "0")}.md`,
        title: `制度文件_${i}.md`,
        text: `公司差旅补贴规范第${i}款：通用说明文本。`,
        embeddings: [l2Normalize([cos, sin, 0, 0])],
      });
      docs.push({ id: doc.id, idx: i });
    }

    const rerankPoolSizes: number[] = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/embeddings")) {
        return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0, 0, 0] }] }), { status: 200 });
      }
      if (url.endsWith("/rerank")) {
        const parsedBody = JSON.parse(String(init?.body ?? "{}"));
        const documents: string[] =
          typeof parsedBody === "object" &&
          parsedBody !== null &&
          "documents" in parsedBody &&
          Array.isArray(parsedBody.documents)
            ? parsedBody.documents.filter((item: unknown): item is string => typeof item === "string")
            : [];
        rerankPoolSizes.push(documents.length);
        // Promote candidate at index 18 to the very top!
        const results = documents.map((_d, idx) => ({
          index: idx,
          relevance_score: idx === 18 ? 0.999 : 0.5 - idx * 0.005,
        }));
        return new Response(JSON.stringify({ results }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const engine = new KbEmbeddingEngine({ fetchImpl: mockFetch });
    const cache = new KbVectorCache();

    // k = 3 -> widened candidate pool = max(3*4, 20) = 20
    const resSmall = await testSearch(kbDb, {
      query: "差旅补贴规范",
      kbIds: [kb.id],
      topK: 3,
      embeddingEngine: engine,
      vectorCache: cache,
    });
    expect(rerankPoolSizes[0]).toBe(20);
    expect(resSmall.usedRerank).toBe(true);
    expect(resSmall.rerankFallbackWarning).toBeNull();
    expect(resSmall.hits).toHaveLength(3);
    expect(resSmall.hits[0]?.rerankScore).toBeCloseTo(0.999, 3);

    // k = 15 -> widened candidate pool = min(max(15*4, 20), 50) = 50
    await testSearch(kbDb, {
      query: "差旅补贴规范",
      kbIds: [kb.id],
      topK: 15,
      embeddingEngine: engine,
      vectorCache: cache,
    });
    expect(rerankPoolSizes[1]).toBe(50);

    // Rerank failure -> graceful fallback to exact RRF order with warning
    const failingRerankEngine = new KbEmbeddingEngine({
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith("/embeddings")) {
          return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0, 0, 0] }] }), { status: 200 });
        }
        return new Response("upstream timeout", { status: 504 });
      },
    });

    const baselineRrf = await testSearch(kbDb, {
      query: "差旅补贴规范",
      kbIds: [kb.id],
      topK: 5,
      embeddingEngine: engine,
      vectorCache: cache,
      skipRerank: true,
    });
    const fallbackRes = await testSearch(kbDb, {
      query: "差旅补贴规范",
      kbIds: [kb.id],
      topK: 5,
      embeddingEngine: failingRerankEngine,
      vectorCache: cache,
    });
    expect(isKnowledgeSearchTestResult(fallbackRes)).toBe(true);
    expect(fallbackRes.usedVector).toBe(true);
    expect(fallbackRes.usedRerank).toBe(false);
    expect(fallbackRes.rerankFallbackWarning).toContain("504");
    expect(fallbackRes.hits.map((h) => h.chunkId)).toEqual(baselineRrf.hits.map((h) => h.chunkId));

    // reindexAllDocuments marks all non-dir docs pending, invalidates vector cache, and calls onEnqueueDoc
    const enqueued: string[] = [];
    const reindex = reindexAllDocuments(kbDb, {
      input: { kbId: kb.id, embeddingMode: "local_onnx", embeddingModel: "BAAI/bge-small-zh-v1.5" },
      vectorCache: cache,
      onEnqueueDoc: (id) => enqueued.push(id),
    });
    expect(reindex.queuedCount).toBe(55);
    expect(enqueued).toHaveLength(55);
    expect(cache.getStats().cachedKbIds).not.toContain(kb.id);
  });

  it("wires KbIndexer with KbEmbeddingEngine to store L2-normalized vectors on remote mode and skip on off mode", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crewbot-kb-idx-emb-"));
    tempDirs.push(dir);
    const blobsDir = join(dir, "blobs");
    const kbDb = createDb();
    kbDb.updateEngineSettings({
      embeddingMode: "remote",
      remoteEmbeddingBaseUrl: "https://emb.example.com/v1",
      remoteEmbeddingApiKey: "k",
      remoteEmbeddingModel: "bge-m3",
    });

    let embedCalls = 0;
    const engine = new KbEmbeddingEngine({
      fetchImpl: async (_input, init) => {
        embedCalls += 1;
        const parsed = JSON.parse(String(init?.body ?? "{}"));
        const inputs =
          typeof parsed === "object" && parsed !== null && "input" in parsed && Array.isArray(parsed.input)
            ? parsed.input
            : [];
        return new Response(
          JSON.stringify({
            data: inputs.map((_item: unknown, index: number) => ({ index, embedding: [3, 4, 0] })),
          }),
          { status: 200 },
        );
      },
    });

    const vectorCache = new KbVectorCache();
    const invalidatedKbIds: string[] = [];
    const indexer = new KbIndexer({
      db: kbDb,
      blobsDir,
      embeddingEngine: engine,
      onDocumentIndexed: (kbId) => {
        invalidatedKbIds.push(kbId);
        vectorCache.invalidateKb(kbId);
      },
    });

    // 1. KB with remote embedding stores L2-normalized vectors & updates embedding_dim
    const kbRemote = kbDb.createBase({ name: "向量库", embeddingMode: "remote", embeddingModel: "bge-m3" });
    const bytes = new TextEncoder().encode("# 财务报销\n员工出差住宿标准需附正规电子发票。");
    const cas = await storeBufferToCas(blobsDir, bytes, "policy.md");
    const remoteDoc = kbDb.createDocumentRecord({
      kbId: kbRemote.id,
      path: "policy.md",
      title: "报销制度.md",
      sourceKind: "note",
      blobRelPath: cas.blobRelPath,
      mimeType: "text/markdown",
      contentHash: cas.contentHash,
      byteSize: cas.byteSize,
    });

    const indexedRemote = await indexer.enqueueDocument(remoteDoc.id);
    expect(indexedRemote.status).toBe("ready");
    expect(embedCalls).toBe(1);
    expect(invalidatedKbIds).toContain(kbRemote.id);
    expect(kbDb.getBase(kbRemote.id)?.embeddingDim).toBe(3);

    const storedVectors = kbDb.listChunkEmbeddingsForKb(kbRemote.id);
    expect(storedVectors.length).toBeGreaterThan(0);
    expect(storedVectors[0]?.embedding[0]).toBeCloseTo(0.6, 5);
    expect(storedVectors[0]?.embedding[1]).toBeCloseTo(0.8, 5);

    const searchRes = await testSearch(kbDb, {
      query: "出差住宿",
      kbIds: [kbRemote.id],
      topK: 5,
      embeddingEngine: engine,
      vectorCache,
    });
    expect(searchRes.usedVector).toBe(true);
    expect(searchRes.hits[0]?.docId).toBe(remoteDoc.id);

    // 2. KB with embeddingMode = "off" skips embedding completely (0 extra calls)
    const callsBeforeOff = embedCalls;
    const kbOff = kbDb.createBase({ name: "纯词法库", embeddingMode: "off" });
    const offDoc = kbDb.createDocumentRecord({
      kbId: kbOff.id,
      path: "plain.md",
      title: "离线笔记.md",
      sourceKind: "note",
      blobRelPath: cas.blobRelPath,
      mimeType: "text/markdown",
      contentHash: cas.contentHash,
      byteSize: cas.byteSize,
    });
    const indexedOff = await indexer.enqueueDocument(offDoc.id);
    expect(indexedOff.status).toBe("ready");
    expect(embedCalls).toBe(callsBeforeOff);
    expect(kbDb.listChunkEmbeddingsForKb(kbOff.id)).toEqual([]);
  });
});
