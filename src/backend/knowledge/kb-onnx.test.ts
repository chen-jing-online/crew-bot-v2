import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isEmbeddingProbeResult,
  isOnnxDownloadProgress,
  isOnnxModelPreset,
  isOnnxRuntimeStatus,
  type OnnxDownloadProgress,
} from "@crewbot/contracts/knowledge";
import { gzipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertOnnxPresetSpec,
  buildOnnxDownloadCandidates,
  extractFilesFromTgz,
  type FetchLike,
  KbOnnxManager,
  loadOnnxTokenizer,
  ONNX_PRESET_SPECS,
  type OnnxInferenceSessionLike,
  type OnnxRuntimeAdapter,
  type OnnxTensorInput,
  type OnnxTensorOutput,
  parseTokenizerJson,
  parseVocabTxt,
  poolAndNormalizeOutput,
  raceOnnxDownloadSources,
  tokenizeForOnnx,
} from "./kb-onnx";

function buildTarArchive(entries: ReadonlyArray<{ name: string; content: string | Uint8Array }>): Uint8Array {
  const blocks: Uint8Array[] = [];
  const encoder = new TextEncoder();

  for (const entry of entries) {
    const data = typeof entry.content === "string" ? encoder.encode(entry.content) : entry.content;
    const header = new Uint8Array(512);
    header.set(encoder.encode(entry.name).subarray(0, 100), 0);
    header.set(encoder.encode("0000644\0"), 100);
    header.set(encoder.encode("0000000\0"), 108);
    header.set(encoder.encode("0000000\0"), 116);
    header.set(encoder.encode(`${data.byteLength.toString(8).padStart(11, "0")}\0`), 124);
    header.set(encoder.encode("00000000000\0"), 136);
    header.fill(0x20, 148, 156);
    header[156] = 0x30; // '0' regular file
    header.set(encoder.encode("ustar\0"), 257);
    header.set(encoder.encode("00"), 263);

    let checksum = 0;
    for (let i = 0; i < 512; i += 1) {
      checksum += header[i] ?? 0;
    }
    header.set(encoder.encode(`${checksum.toString(8).padStart(6, "0")}\0 `), 148);
    blocks.push(header);

    const paddedLen = Math.ceil(data.byteLength / 512) * 512;
    const dataBlock = new Uint8Array(paddedLen);
    dataBlock.set(data);
    blocks.push(dataBlock);
  }

  blocks.push(new Uint8Array(1024));
  const totalLen = blocks.reduce((acc, b) => acc + b.byteLength, 0);
  const tar = new Uint8Array(totalLen);
  let offset = 0;
  for (const block of blocks) {
    tar.set(block, offset);
    offset += block.byteLength;
  }
  return gzipSync(tar);
}

const SAMPLE_WORDPIECE_TOKENIZER = JSON.stringify({
  normalizer: { type: "BertNormalizer", lowercase: true, strip_accents: false },
  model: {
    type: "WordPiece",
    unk_token: "[UNK]",
    continuing_subword_prefix: "##",
    vocab: {
      "[PAD]": 0,
      "[UNK]": 100,
      "[CLS]": 101,
      "[SEP]": 102,
      报: 201,
      销: 202,
      发: 203,
      票: 204,
      test: 301,
      "##ing": 302,
    },
  },
});

const SAMPLE_BPE_TOKENIZER = JSON.stringify({
  normalizer: { type: "Lowercase" },
  pre_tokenizer: { type: "Metaspace", replacement: "\u2581" },
  model: {
    type: "BPE",
    unk_token: "<unk>",
    vocab: {
      "<pad>": 0,
      "<s>": 1,
      "</s>": 2,
      "<unk>": 3,
      a: 10,
      b: 11,
      c: 12,
      ab: 13,
      abc: 14,
    },
    merges: ["a b", "ab c"],
  },
});

const SAMPLE_UNIGRAM_TOKENIZER = JSON.stringify({
  normalizer: { type: "NFKC" },
  pre_tokenizer: { type: "Metaspace", replacement: "\u2581" },
  model: {
    type: "Unigram",
    unk_id: 3,
    vocab: [
      ["<s>", 0],
      ["<pad>", 0],
      ["</s>", 0],
      ["<unk>", 0],
      ["\u2581query:", -0.5],
      ["\u2581", -2.0],
      ["报", -3.0],
      ["销", -3.0],
      ["\u2581报销", -0.4],
      ["报销", -0.8],
    ],
  },
});

describe("kb-onnx: presets, pure-TS tokenizers, ModelScope multi-source race, WASM runtime & inference lock", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempRoot(): { modelsDir: string; runtimeDir: string } {
    const root = mkdtempSync(join(tmpdir(), "crewbot-kb-onnx-"));
    tempDirs.push(root);
    return {
      modelsDir: join(root, "onnx-models"),
      runtimeDir: join(root, "onnx-runtime"),
    };
  }

  function createMockAdapter(
    dim: number,
    onRun?: (feeds: Record<string, OnnxTensorInput>) => Promise<Record<string, OnnxTensorOutput>>,
  ): OnnxRuntimeAdapter & { sessionCount: number; releasedCount: number } {
    const adapter = {
      version: "1.21.0-mock",
      sessionCount: 0,
      releasedCount: 0,
      async createSession(_modelPath: string): Promise<OnnxInferenceSessionLike> {
        adapter.sessionCount += 1;
        return {
          inputNames: ["input_ids", "attention_mask", "token_type_ids"],
          outputNames: ["last_hidden_state"],
          async run(feeds: Record<string, OnnxTensorInput>): Promise<Record<string, OnnxTensorOutput>> {
            if (onRun) return onRun(feeds);
            const ids = feeds.input_ids;
            const batchSize = ids?.dims[0] ?? 1;
            const seqLen = ids?.dims[1] ?? 1;
            const data = new Float32Array(batchSize * seqLen * dim);
            for (let b = 0; b < batchSize; b += 1) {
              for (let t = 0; t < seqLen; t += 1) {
                const tok = Number(ids?.data[b * seqLen + t] ?? 0n);
                const base = (b * seqLen + t) * dim;
                for (let d = 0; d < dim; d += 1) {
                  data[base + d] = ((tok + d + 1) % 17) / 10;
                }
              }
            }
            return {
              last_hidden_state: { data, dims: [batchSize, seqLen, dim] },
            };
          },
          async release(): Promise<void> {
            adapter.releasedCount += 1;
          },
        };
      },
    };
    return adapter;
  }

  it("exposes 3 curated presets matching contract guards and ModelScope-primary URL ordering", () => {
    const { modelsDir, runtimeDir } = makeTempRoot();
    const mgr = new KbOnnxManager({ onnxModelsDir: modelsDir, onnxRuntimeDir: runtimeDir });
    const presets = mgr.listPresets();

    expect(presets.map((p) => p.id)).toEqual([
      "BAAI/bge-small-zh-v1.5",
      "jinaai/jina-embeddings-v2-base-zh",
      "intfloat/multilingual-e5-small",
    ]);
    for (const preset of presets) {
      expect(isOnnxModelPreset(preset)).toBe(true);
    }
    expect(presets[0]?.recommended).toBe(true);
    expect(presets[0]?.license).toBe("MIT");

    const bge = assertOnnxPresetSpec("BAAI/bge-small-zh-v1.5");
    const defaultCandidates = buildOnnxDownloadCandidates(bge);
    expect(defaultCandidates.map((c) => c.source)).toEqual(["modelscope", "hf-mirror", "huggingface"]);
    expect(defaultCandidates[0]?.probeUrl).toContain("https://modelscope.cn/models/");
    expect(defaultCandidates[0]?.probeUrl).toContain("/resolve/master/config.json");
    expect(defaultCandidates[1]?.probeUrl).toContain("https://hf-mirror.com/");
    expect(defaultCandidates[2]?.probeUrl).toContain("https://huggingface.co/");

    const withCustom = buildOnnxDownloadCandidates(bge, "https://oss.example.com/kb-models/");
    expect(withCustom.map((c) => c.source)).toEqual(["custom", "modelscope", "hf-mirror", "huggingface"]);
    expect(withCustom[0]?.fileUrl("onnx/model.onnx")).toBe(
      "https://oss.example.com/kb-models/BAAI/bge-small-zh-v1.5/onnx/model.onnx",
    );
  });

  it("tokenizes WordPiece (JSON & vocab.txt), BPE, and Unigram/E5 accurately with CLS/mean pooling", () => {
    // WordPiece
    const wp = parseTokenizerJson(SAMPLE_WORDPIECE_TOKENIZER);
    const wpBatch = tokenizeForOnnx(["报销 testing", "发票"], wp, 16);
    expect(wpBatch.batchSize).toBe(2);
    expect(wpBatch.seqLen).toBe(6); // [CLS], 报, 销, test, ##ing, [SEP]
    expect(Array.from(wpBatch.inputIds.slice(0, 6))).toEqual([101n, 201n, 202n, 301n, 302n, 102n]);
    expect(Array.from(wpBatch.inputIds.slice(6, 12))).toEqual([101n, 203n, 204n, 102n, 0n, 0n]);
    expect(Array.from(wpBatch.attentionMask.slice(6, 12))).toEqual([1n, 1n, 1n, 1n, 0n, 0n]);

    // vocab.txt fallback
    const fromTxt = parseVocabTxt("[PAD]\n[UNK]\n[CLS]\n[SEP]\n报\n销\n");
    const txtBatch = tokenizeForOnnx(["报销"], fromTxt, 16);
    expect(Array.from(txtBatch.inputIds)).toEqual([2n, 4n, 5n, 3n]);

    // BPE
    const bpe = parseTokenizerJson(SAMPLE_BPE_TOKENIZER);
    const bpeBatch = tokenizeForOnnx(["abc"], bpe, 16);
    expect(Array.from(bpeBatch.inputIds)).toEqual([1n, 14n, 2n]);

    // Unigram Viterbi DP
    const uni = parseTokenizerJson(SAMPLE_UNIGRAM_TOKENIZER);
    const uniBatch = tokenizeForOnnx(["query: 报销"], uni, 16);
    // <s> + ▁query: (4) + ▁报销 (8) + </s>
    expect(Array.from(uniBatch.inputIds)).toEqual([0n, 4n, 8n, 2n]);

    // Pooling: CLS vs attention-masked mean
    const hidden = new Float32Array([
      // batch 0: token0=[3, 4], token1=[0, 0], pad=[100, 100]
      3, 4, 0, 0, 100, 100,
    ]);
    const mask = new BigInt64Array([1n, 1n, 0n]);
    const clsVec = poolAndNormalizeOutput({ data: hidden, dims: [1, 3, 2] }, mask, 1, 3, "cls");
    expect(clsVec[0]?.[0]).toBeCloseTo(0.6, 5);
    expect(clsVec[0]?.[1]).toBeCloseTo(0.8, 5);

    const meanVec = poolAndNormalizeOutput({ data: hidden, dims: [1, 3, 2] }, mask, 1, 3, "mean");
    // Pad token [100, 100] must be masked out -> mean of [3,4] and [0,0] = [1.5, 2.0] -> unit [0.6, 0.8]
    expect(meanVec[0]?.[0]).toBeCloseTo(0.6, 5);
    expect(meanVec[0]?.[1]).toBeCloseTo(0.8, 5);
  });

  it("races 1KB Range TTFB probes in parallel, picks fastest source without stalling on blocked mirrors, and falls back when all fail", async () => {
    const preset = assertOnnxPresetSpec("BAAI/bge-small-zh-v1.5");
    const candidates = buildOnnxDownloadCandidates(preset);
    const abortedUrls: string[] = [];
    const rangeHeaders: string[] = [];

    const mockFetch: FetchLike = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const hdrs = new Headers(init?.headers);
      rangeHeaders.push(hdrs.get("range") ?? "");

      if (url.includes("modelscope.cn")) {
        return Promise.resolve(new Response('{"dim":512}', { status: 206 }));
      }
      // Simulate blocked huggingface / slow hf-mirror that stay pending until aborted.
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          abortedUrls.push(url);
          reject(new Error("aborted"));
          return;
        }
        signal?.addEventListener("abort", () => {
          abortedUrls.push(url);
          reject(new Error("aborted"));
        });
      });
    };

    const result = await raceOnnxDownloadSources(candidates, {
      fetchImpl: mockFetch,
      timeoutMs: 2_000,
    });

    expect(result.winner).toBe("modelscope");
    expect(result.ordered.map((c) => c.source)).toEqual(["modelscope", "hf-mirror", "huggingface"]);
    expect(rangeHeaders.every((h) => h === "bytes=0-1023")).toBe(true);
    expect(abortedUrls.some((u) => u.includes("huggingface.co"))).toBe(true);
    expect(abortedUrls.some((u) => u.includes("hf-mirror.com"))).toBe(true);

    // Fallback order when every probe fails
    const failFetch: FetchLike = () => Promise.resolve(new Response("down", { status: 503 }));
    const fallback = await raceOnnxDownloadSources(candidates, { fetchImpl: failFetch, timeoutMs: 1_000 });
    expect(fallback.winner).toBeNull();
    expect(fallback.ordered.map((c) => c.source)).toEqual(["modelscope", "hf-mirror", "huggingface"]);
  });

  it("extracts onnxruntime-web WASM tarball with SHA-512 check, downloads model via ModelScope with progress events, and falls back on missing weights", async () => {
    const { modelsDir, runtimeDir } = makeTempRoot();
    const tgz = buildTarArchive([
      { name: "package/dist/ort.wasm.min.mjs", content: "export const env = { wasm: {} };" },
      { name: "package/dist/ort-wasm-simd-threaded.wasm", content: new Uint8Array([0x00, 0x61, 0x73, 0x6d]) },
      { name: "package/dist/nested/ort-wasm-nested.wasm", content: new Uint8Array([0x00, 0x61, 0x73, 0x6d]) },
      { name: "/etc/passwd", content: "root:x:0:0" },
      { name: "C:/Windows/evil.wasm", content: "bad" },
      { name: "package/dist/../../escape.mjs", content: "bad" },
      { name: "package/README.md", content: "ignored" },
    ]);
    const validSha512 = `sha512-${createHash("sha512").update(tgz).digest("base64")}`;

    // Tar extractor must reject absolute, drive-prefixed, and `..` traversal entries
    const extracted = extractFilesFromTgz(tgz, () => true);
    expect(extracted.map((e) => e.name).sort()).toEqual([
      "package/README.md",
      "package/dist/nested/ort-wasm-nested.wasm",
      "package/dist/ort-wasm-simd-threaded.wasm",
      "package/dist/ort.wasm.min.mjs",
    ]);

    const progressEvents: OnnxDownloadProgress[] = [];
    const fetchedUrls: string[] = [];

    const mockFetch: FetchLike = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      fetchedUrls.push(url);
      const isRangeProbe = new Headers(init?.headers).has("range");

      if (url.endsWith(".tgz")) {
        if (isRangeProbe) {
          return Promise.resolve(new Response(new Uint8Array(tgz.subarray(0, 64)), { status: 206 }));
        }
        return Promise.resolve(
          new Response(new Uint8Array(tgz), {
            status: 200,
            headers: { "content-length": String(tgz.byteLength) },
          }),
        );
      }

      if (url.endsWith("/config.json")) {
        return Promise.resolve(new Response('{"model_type":"bert"}', { status: isRangeProbe ? 206 : 200 }));
      }
      if (url.endsWith("/tokenizer.json")) {
        return Promise.resolve(new Response(SAMPLE_WORDPIECE_TOKENIZER, { status: 200 }));
      }
      // Simulate ModelScope lacking quantized file -> falls back to onnx/model.onnx on ModelScope
      if (url.includes("modelscope.cn") && url.endsWith("onnx/model_quantized.onnx")) {
        return Promise.resolve(new Response("not found", { status: 404 }));
      }
      if (url.includes("modelscope.cn") && url.endsWith("onnx/model.onnx")) {
        const fakeOnnx = new Uint8Array([0x08, 0x09, 0x12, 0x04, 0x4f, 0x4e, 0x4e, 0x58]);
        return Promise.resolve(
          new Response(fakeOnnx, { status: 200, headers: { "content-length": String(fakeOnnx.byteLength) } }),
        );
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    };

    const mgr = new KbOnnxManager({
      onnxModelsDir: modelsDir,
      onnxRuntimeDir: runtimeDir,
      fetchImpl: mockFetch,
      runtimeTarballSha512: validSha512,
      statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      onProgress: (ev) => progressEvents.push(ev),
    });

    const status = await mgr.downloadModel("BAAI/bge-small-zh-v1.5");
    expect(isOnnxRuntimeStatus(status)).toBe(true);
    expect(status.runtimeInstalled).toBe(true);
    expect(status.downloadedModelIds).toContain("BAAI/bge-small-zh-v1.5");
    expect(existsSync(join(runtimeDir, "1.21.0", "ort.wasm.min.mjs"))).toBe(true);
    expect(existsSync(join(runtimeDir, "1.21.0", "ort-wasm-simd-threaded.wasm"))).toBe(true);
    expect(existsSync(join(runtimeDir, "1.21.0", "ort-wasm-nested.wasm"))).toBe(false);
    expect(existsSync(join(runtimeDir, "1.21.0", "README.md"))).toBe(false);

    expect(progressEvents.length).toBeGreaterThan(0);
    for (const ev of progressEvents) {
      expect(isOnnxDownloadProgress(ev)).toBe(true);
    }
    expect(progressEvents.some((e) => e.stage === "probing")).toBe(true);
    expect(progressEvents.some((e) => e.stage === "downloading" && e.source === "modelscope")).toBe(true);
    expect(progressEvents.at(-1)?.stage).toBe("ready");

    // Verify SHA-512 mismatch rejects tampered runtime tarball
    const { modelsDir: badModels, runtimeDir: badRuntime } = makeTempRoot();
    const badMgr = new KbOnnxManager({
      onnxModelsDir: badModels,
      onnxRuntimeDir: badRuntime,
      fetchImpl: mockFetch,
      runtimeTarballSha512: "sha512-tampered==",
      statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
    });
    await expect(badMgr.ensureWasmRuntime()).rejects.toThrow(/SHA-512/i);
  });

  it("supports mid-download cancellation and disk-space pre-check rejection", async () => {
    const { modelsDir, runtimeDir } = makeTempRoot();
    const adapter = createMockAdapter(8);
    const events: OnnxDownloadProgress[] = [];

    const firstChunkDelivered = Promise.withResolvers<void>();

    const mockFetch: FetchLike = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/config.json")) {
        return Promise.resolve(new Response("{}", { status: 206 }));
      }
      if (url.endsWith("/tokenizer.json")) {
        return Promise.resolve(new Response(SAMPLE_WORDPIECE_TOKENIZER, { status: 200 }));
      }
      if (url.endsWith("onnx/model_quantized.onnx")) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3, 4]));
            firstChunkDelivered.resolve();
            init?.signal?.addEventListener("abort", () => {
              controller.error(new Error("aborted"));
            });
          },
        });
        return Promise.resolve(new Response(stream, { status: 200, headers: { "content-length": "1024" } }));
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    };

    const mgr = new KbOnnxManager({
      onnxModelsDir: modelsDir,
      onnxRuntimeDir: runtimeDir,
      runtimeAdapter: adapter,
      fetchImpl: mockFetch,
      statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      onProgress: (ev) => events.push(ev),
    });

    const downloadPromise = mgr.downloadModel("BAAI/bge-small-zh-v1.5");
    await firstChunkDelivered.promise;
    expect(mgr.cancelDownload("BAAI/bge-small-zh-v1.5")).toBe(true);
    const status = await downloadPromise;
    expect(status.downloadedModelIds).toEqual([]);
    expect(events.at(-1)?.stage).toBe("cancelled");

    // Disk space pre-check guard
    const lowDiskMgr = new KbOnnxManager({
      onnxModelsDir: modelsDir,
      onnxRuntimeDir: runtimeDir,
      runtimeAdapter: adapter,
      fetchImpl: mockFetch,
      statfsFn: async () => ({ bavail: 10, bsize: 4096 }),
    });
    await expect(lowDiskMgr.downloadModel("BAAI/bge-small-zh-v1.5")).rejects.toThrow(/Insufficient disk space/i);
  });

  it("serializes inference per micro-batch so queries interleave cleanly and probes run 100% offline", async () => {
    const { modelsDir, runtimeDir } = makeTempRoot();
    const modelDir = join(modelsDir, "BAAI--bge-small-zh-v1.5");
    await mkdir(join(modelDir, "onnx"), { recursive: true });
    await writeFile(join(modelDir, "tokenizer.json"), SAMPLE_WORDPIECE_TOKENIZER, "utf8");
    await writeFile(join(modelDir, "onnx", "model.onnx"), new Uint8Array([1, 2, 3, 4]));

    const loadedTokenizer = await loadOnnxTokenizer(modelDir);
    expect(loadedTokenizer.kind).toBe("wordpiece");

    const executionTrace: string[] = [];
    let inFlight = 0;
    let maxConcurrency = 0;
    const firstBatchStarted = Promise.withResolvers<void>();
    const firstBatchGate = Promise.withResolvers<void>();

    let callNum = 0;
    const adapter = createMockAdapter(16, async (feeds) => {
      callNum += 1;
      const myCall = callNum;
      inFlight += 1;
      maxConcurrency = Math.max(maxConcurrency, inFlight);
      const firstBodyTok = Number(feeds.input_ids?.data[1] ?? 0n);
      const tag = firstBodyTok === 203 ? "query" : `doc-${myCall}`;
      executionTrace.push(tag);

      if (myCall === 1) {
        firstBatchStarted.resolve();
        await firstBatchGate.promise;
      }

      const batchSize = feeds.input_ids?.dims[0] ?? 1;
      const seqLen = feeds.input_ids?.dims[1] ?? 1;
      const data = new Float32Array(batchSize * seqLen * 16).fill(0.5);
      inFlight -= 1;
      return { last_hidden_state: { data, dims: [batchSize, seqLen, 16] } };
    });

    const networkGuardFetch: FetchLike = () => {
      throw new Error("Local probe/inference must never perform network calls!");
    };

    const mgr = new KbOnnxManager({
      onnxModelsDir: modelsDir,
      onnxRuntimeDir: runtimeDir,
      runtimeAdapter: adapter,
      fetchImpl: networkGuardFetch,
    });

    // Background indexing job with 3 micro-batches of 1 text each
    const indexJob = mgr.embedTexts("BAAI/bge-small-zh-v1.5", ["报销", "报销", "报销"], {
      inputKind: "passage",
      microBatchSize: 1,
    });

    await firstBatchStarted.promise;
    // Interactive query arrives while chunk 1 is encoding ("发" -> token id 203)
    const queryJob = mgr.embedTexts("BAAI/bge-small-zh-v1.5", ["发票"], {
      inputKind: "query",
      microBatchSize: 1,
    });

    firstBatchGate.resolve();
    const [docVecs, queryVecs] = await Promise.all([indexJob, queryJob]);

    expect(docVecs).toHaveLength(3);
    expect(queryVecs).toHaveLength(1);
    expect(maxConcurrency).toBe(1);
    // Query must interleave BEFORE the final document chunk finishes (index 1 instead of waiting for all 3 chunks)
    expect(executionTrace.indexOf("query")).toBeGreaterThan(0);
    expect(executionTrace.indexOf("query")).toBeLessThan(executionTrace.length - 1);
    expect(adapter.sessionCount).toBe(1);

    // Offline local probe (zero network calls)
    const probe = await mgr.probeModel("BAAI/bge-small-zh-v1.5", "报销");
    expect(isEmbeddingProbeResult(probe)).toBe(true);
    expect(probe.ok).toBe(true);
    expect(probe.backend).toBe("local_onnx");
    expect(probe.model).toBe("BAAI/bge-small-zh-v1.5");
    expect(probe.dim).toBe(16);

    // Probe for non-downloaded preset fails cleanly offline
    const missingProbe = await mgr.probeModel(ONNX_PRESET_SPECS[1]?.id ?? "jinaai/jina-embeddings-v2-base-zh");
    expect(missingProbe.ok).toBe(false);
    expect(missingProbe.error).toContain("not downloaded");

    // Deleting model releases resident session and removes directory
    const deleted = await mgr.deleteModel("BAAI/bge-small-zh-v1.5");
    expect(deleted).toBe(true);
    expect(adapter.releasedCount).toBe(1);
    expect(mgr.isModelDownloaded("BAAI/bge-small-zh-v1.5")).toBe(false);
  });

  it("loads extracted WASM runtime module in Node 24 with preloaded wasmBinary and file:// wasmPaths", async () => {
    const { modelsDir, runtimeDir } = makeTempRoot();
    const verDir = join(runtimeDir, "1.21.0");
    await mkdir(verDir, { recursive: true });
    await writeFile(join(verDir, "ort-wasm-simd-threaded.wasm"), new Uint8Array([0x00, 0x61, 0x73, 0x6d]));
    await writeFile(join(verDir, "ort-wasm-simd-threaded.mjs"), "export default {};\n", "utf8");
    await writeFile(
      join(verDir, "ort.wasm.min.mjs"),
      [
        "export const env = { wasm: {} };",
        "export class Tensor {",
        "  constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; }",
        "}",
        "export const InferenceSession = {",
        "  async create() {",
        "    if (!(env.wasm.wasmBinary instanceof Uint8Array) || env.wasm.wasmBinary.byteLength !== 4) {",
        "      throw new Error('missing preloaded wasmBinary');",
        "    }",
        "    if (!env.wasm.wasmPaths || typeof env.wasm.wasmPaths !== 'object' || !env.wasm.wasmPaths.wasm?.startsWith('file://')) {",
        "      throw new Error('expected file:// wasmPaths object');",
        "    }",
        "    if (env.wasm.numThreads !== 1) throw new Error('expected single-threaded wasm');",
        "    return {",
        "      inputNames: ['input_ids', 'attention_mask'],",
        "      outputNames: ['sentence_embedding'],",
        "      async run(feeds) {",
        "        const b = feeds.input_ids.dims[0];",
        "        return { sentence_embedding: { dims: [b, 4], data: new Float32Array(b * 4).fill(0.5) } };",
        "      },",
        "      async release() {},",
        "    };",
        "  },",
        "};",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      join(verDir, ".crewbot-ort-ready.json"),
      '{"package":"onnxruntime-web","version":"1.21.0"}',
      "utf8",
    );

    const modelDir = join(modelsDir, "BAAI--bge-small-zh-v1.5");
    await mkdir(join(modelDir, "onnx"), { recursive: true });
    await writeFile(join(modelDir, "tokenizer.json"), SAMPLE_WORDPIECE_TOKENIZER, "utf8");
    await writeFile(join(modelDir, "onnx", "model.onnx"), new Uint8Array([1, 2, 3, 4]));

    const mgr = new KbOnnxManager({ onnxModelsDir: modelsDir, onnxRuntimeDir: runtimeDir });
    const probe = await mgr.probeModel("BAAI/bge-small-zh-v1.5", "报销");
    expect(probe.ok).toBe(true);
    expect(probe.dim).toBe(4);
    await mgr.dispose();
  });
});
