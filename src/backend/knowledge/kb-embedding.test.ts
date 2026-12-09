import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isEmbeddingProbeResult } from "@crewbot/contracts/knowledge";
import { afterEach, describe, expect, it } from "vitest";
import type { KnowledgeEngineSettingsInternal } from "./kb-db";
import {
  cosineSimilarity,
  decodeFloat32Vector,
  dotProduct,
  encodeFloat32Vector,
  KbEmbeddingEngine,
  l2Normalize,
  parseRerankScores,
  REMOTE_EMBEDDING_BATCH_LIMIT,
  rerankCandidateCount,
} from "./kb-embedding";
import {
  type FetchLike,
  KbOnnxManager,
  type OnnxInferenceSessionLike,
  type OnnxRuntimeAdapter,
  type OnnxTensorInput,
  type OnnxTensorOutput,
} from "./kb-onnx";

function makeSettings(overrides?: Partial<KnowledgeEngineSettingsInternal>): KnowledgeEngineSettingsInternal {
  return {
    embeddingMode: "off",
    remoteEmbeddingBaseUrl: "https://api.example.com/v1",
    remoteEmbeddingApiKey: "sk-test-key",
    hasRemoteEmbeddingApiKey: true,
    remoteEmbeddingModel: "BAAI/bge-m3",
    localOnnxModelId: "BAAI/bge-small-zh-v1.5",
    localOnnxCustomMirrorUrl: "",
    rerankMode: "off",
    rerankBaseUrl: "https://api.example.com/v1",
    rerankApiKey: "sk-rerank-key",
    hasRerankApiKey: true,
    rerankModel: "BAAI/bge-reranker-v2-m3",
    rerankTimeoutMs: 15_000,
    ocrMode: "off",
    ocrBaseUrl: "",
    ocrApiKey: "",
    hasOcrApiKey: false,
    ocrModel: "",
    ocrTimeoutMs: 60_000,
    defaultChunkSize: 600,
    defaultChunkOverlap: 100,
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe("kb-embedding: 3-mode engine, remote batching <=20, L2 codec, probe & /rerank parsing", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("normalizes vectors to unit L2 norm, round-trips Float32 BLOBs, and computes rerank pool sizes", () => {
    const unit = l2Normalize([3, 4, 0]);
    expect(unit[0]).toBeCloseTo(0.6, 6);
    expect(unit[1]).toBeCloseTo(0.8, 6);
    expect(unit[2]).toBeCloseTo(0, 6);
    expect(dotProduct(unit, unit)).toBeCloseTo(1, 5);
    expect(cosineSimilarity(new Float32Array([6, 8, 0]), unit)).toBeCloseTo(1, 5);

    const encoded = encodeFloat32Vector(unit);
    expect(encoded.byteLength).toBe(12);
    const decoded = decodeFloat32Vector(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded?.[0]).toBeCloseTo(0.6, 6);
    expect(decoded?.[1]).toBeCloseTo(0.8, 6);
    expect(decodeFloat32Vector(new Uint8Array([1, 2, 3]))).toBeNull();

    // 4x candidate pool: min 20, cap 50, never smaller than k
    expect(rerankCandidateCount(1)).toBe(20);
    expect(rerankCandidateCount(5)).toBe(20);
    expect(rerankCandidateCount(8)).toBe(32);
    expect(rerankCandidateCount(15)).toBe(50);
    expect(rerankCandidateCount(60)).toBe(60);
  });

  it("slices remote /embeddings into <=20 batches, reorders shuffled index payloads, and validates errors", async () => {
    const batchSizes: number[] = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      expect(url).toBe("https://api.example.com/v1/embeddings");
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer sk-test-key");

      const parsedBody = JSON.parse(String(init?.body ?? "{}"));
      const inputList: string[] =
        typeof parsedBody === "object" &&
        parsedBody !== null &&
        "input" in parsedBody &&
        Array.isArray(parsedBody.input)
          ? parsedBody.input.filter((item: unknown): item is string => typeof item === "string")
          : [];
      batchSizes.push(inputList.length);
      expect(inputList.length).toBeLessThanOrEqual(REMOTE_EMBEDDING_BATCH_LIMIT);

      // Return embeddings in reverse index order to prove strict index reordering!
      const data = inputList
        .map((text, index) => {
          const num = Number.parseInt(text.replace("item-", ""), 10);
          return { index, embedding: [num + 1, 2, 0] };
        })
        .reverse();

      return new Response(JSON.stringify({ data }), { status: 200 });
    };

    const engine = new KbEmbeddingEngine({ fetchImpl: mockFetch });
    const inputs = Array.from({ length: 45 }, (_, i) => `item-${i}`);
    const settings = makeSettings({ embeddingMode: "remote" });

    const res = await engine.embedTexts(inputs, settings);
    expect(res).not.toBeNull();
    expect(batchSizes).toEqual([20, 20, 5]);
    expect(res?.vectors).toHaveLength(45);
    expect(res?.dim).toBe(3);

    // Check order & L2 normalization on item-0 ([1, 2, 0]) and item-44 ([45, 2, 0])
    const v0 = res?.vectors[0];
    const v44 = res?.vectors[44];
    expect(v0?.[0]).toBeCloseTo(1 / Math.sqrt(5), 5);
    expect(v0?.[1]).toBeCloseTo(2 / Math.sqrt(5), 5);
    expect(v44?.[0]).toBeCloseTo(45 / Math.sqrt(45 * 45 + 4), 5);

    // Duplicate index must be rejected
    const dupEngine = new KbEmbeddingEngine({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: [
              { index: 0, embedding: [1, 0] },
              { index: 0, embedding: [0, 1] },
            ],
          }),
          { status: 200 },
        ),
    });
    await expect(dupEngine.embedTexts(["a", "b"], settings)).rejects.toThrow(/duplicate index/i);

    // Missing index must be rejected
    const missingEngine = new KbEmbeddingEngine({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: [{ index: 0, embedding: [1, 0] }],
          }),
          { status: 200 },
        ),
    });
    await expect(missingEngine.embedTexts(["a", "b"], settings)).rejects.toThrow(/missing index/i);
  });

  it("handles off / remote / local_onnx modes cleanly in embedTexts and testEmbedding()", async () => {
    let fetchCalls = 0;
    const mockFetch: FetchLike = async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 2, 3, 4] }] }), { status: 200 });
    };

    const root = mkdtempSync(join(tmpdir(), "crewbot-kb-emb-"));
    tempDirs.push(root);
    const modelsDir = join(root, "onnx-models");
    const runtimeDir = join(root, "onnx-runtime");
    const bgeDir = join(modelsDir, "BAAI--bge-small-zh-v1.5");
    await mkdir(join(bgeDir, "onnx"), { recursive: true });
    await writeFile(join(bgeDir, "vocab.txt"), "[PAD]\n[UNK]\n[CLS]\n[SEP]\n测\n试\n", "utf8");
    await writeFile(join(bgeDir, "onnx", "model.onnx"), new Uint8Array([1, 2, 3, 4]));

    const mockAdapter: OnnxRuntimeAdapter = {
      version: "1.21.0-mock",
      async createSession(): Promise<OnnxInferenceSessionLike> {
        return {
          inputNames: ["input_ids", "attention_mask"],
          outputNames: ["sentence_embedding"],
          async run(feeds: Record<string, OnnxTensorInput>): Promise<Record<string, OnnxTensorOutput>> {
            const batchSize = feeds.input_ids?.dims[0] ?? 1;
            const out = new Float32Array(batchSize * 6);
            out.fill(1);
            return { sentence_embedding: { data: out, dims: [batchSize, 6] } };
          },
          async release(): Promise<void> {},
        };
      },
    };

    const onnx = new KbOnnxManager({
      onnxModelsDir: modelsDir,
      onnxRuntimeDir: runtimeDir,
      runtimeAdapter: mockAdapter,
    });
    const engine = new KbEmbeddingEngine({ onnxManager: onnx, fetchImpl: mockFetch });

    // 1. Off mode: zero network calls
    const offRes = await engine.embedTexts(["hello"], makeSettings({ embeddingMode: "off" }));
    expect(offRes).toBeNull();
    const offProbe = await engine.testEmbedding(makeSettings({ embeddingMode: "off" }));
    expect(isEmbeddingProbeResult(offProbe)).toBe(true);
    expect(offProbe.ok).toBe(true);
    expect(offProbe.backend).toBe("off");
    expect(fetchCalls).toBe(0);

    // 2. Remote probe
    const remoteProbe = await engine.testEmbedding(makeSettings({ embeddingMode: "remote" }));
    expect(isEmbeddingProbeResult(remoteProbe)).toBe(true);
    expect(remoteProbe.ok).toBe(true);
    expect(remoteProbe.backend).toBe("remote");
    expect(remoteProbe.dim).toBe(4);
    expect(fetchCalls).toBe(1);

    // 3. Local ONNX probe (zero network calls)
    const onnxProbe = await engine.testEmbedding(makeSettings({ embeddingMode: "local_onnx" }));
    expect(isEmbeddingProbeResult(onnxProbe)).toBe(true);
    expect(onnxProbe.ok).toBe(true);
    expect(onnxProbe.backend).toBe("local_onnx");
    expect(onnxProbe.dim).toBe(6);
    expect(fetchCalls).toBe(1);
  });

  it("parses SiliconFlow/Jina/Cohere/vLLM and DashScope /rerank formats and rejects malformed responses", async () => {
    // SiliconFlow / Jina / Cohere format
    const scoresA = parseRerankScores(
      {
        results: [
          { index: 2, relevance_score: 0.91 },
          { index: 0, relevance_score: 0.42 },
        ],
      },
      3,
    );
    expect(scoresA[0]).toBeCloseTo(0.42, 6);
    expect(scoresA[1]).toBe(Number.NEGATIVE_INFINITY);
    expect(scoresA[2]).toBeCloseTo(0.91, 6);

    // DashScope nested output.results with `score`
    const scoresB = parseRerankScores(
      {
        output: {
          results: [
            { index: 1, score: -0.5 },
            { index: 0, score: 1.25 },
          ],
        },
      },
      2,
    );
    expect(scoresB).toEqual([1.25, -0.5]);

    // End-to-end rerankCandidates call
    let capturedBody = "";
    const engine = new KbEmbeddingEngine({
      fetchImpl: async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        expect(url).toBe("https://api.example.com/v1/rerank");
        capturedBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            results: [
              { index: 1, relevance_score: 0.88 },
              { index: 0, relevance_score: 0.12 },
            ],
          }),
          { status: 200 },
        );
      },
    });

    const settings = makeSettings({ rerankMode: "remote" });
    const scores = await engine.rerankCandidates("报销流程", ["doc A", "doc B"], settings);
    expect(scores).toEqual([0.12, 0.88]);
    expect(JSON.parse(capturedBody)).toEqual({
      model: "BAAI/bge-reranker-v2-m3",
      query: "报销流程",
      documents: ["doc A", "doc B"],
      top_n: 2,
    });

    // Disabled returns null
    expect(await engine.rerankCandidates("q", ["a"], makeSettings({ rerankMode: "off" }))).toBeNull();

    // Full endpoint URLs already ending in /embeddings or /rerank must not double-append suffixes
    const seenUrls: string[] = [];
    const suffixEngine = new KbEmbeddingEngine({
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        seenUrls.push(url);
        if (url.endsWith("/embeddings")) {
          return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }), { status: 200 });
        }
        return new Response(JSON.stringify({ results: [{ index: 0, relevance_score: 0.7 }] }), { status: 200 });
      },
    });
    await suffixEngine.embedTexts(
      ["hello"],
      makeSettings({ embeddingMode: "remote", remoteEmbeddingBaseUrl: "https://api.example.com/v1/embeddings/" }),
    );
    await suffixEngine.rerankCandidates(
      "hello",
      ["doc"],
      makeSettings({ rerankMode: "remote", rerankBaseUrl: "https://api.example.com/v1/rerank/" }),
    );
    expect(seenUrls).toEqual(["https://api.example.com/v1/embeddings", "https://api.example.com/v1/rerank"]);

    // Invalid payload throws
    expect(() => parseRerankScores({ results: [{ index: 99, relevance_score: 0.5 }] }, 2)).toThrow(/invalid index/i);
  });
});
