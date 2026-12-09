import type {
  EmbeddingProbeResult,
  KnowledgeBase,
  KnowledgeEmbeddingMode,
  TestEmbeddingInput,
} from "@crewbot/contracts/knowledge";
import type { KnowledgeEngineSettingsInternal } from "./kb-db";
import type { FetchLike, KbOnnxManager } from "./kb-onnx";

export const REMOTE_EMBEDDING_BATCH_LIMIT = 20;
export const DEFAULT_REMOTE_EMBEDDING_TIMEOUT_MS = 60_000;
export const DEFAULT_RERANK_TIMEOUT_MS = 15_000;
const RERANK_CANDIDATE_MULTIPLIER = 4;
const RERANK_MIN_CANDIDATES = 20;
const RERANK_MAX_CANDIDATES = 50;
const DEFAULT_PROBE_TEXT = "crewbot knowledge embedding probe";

export interface EmbedBatchResult {
  readonly vectors: Float32Array[];
  readonly dim: number;
  readonly model: string;
  readonly backend: KnowledgeEmbeddingMode;
}

export interface RemoteEmbeddingConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly timeoutMs?: number | undefined;
}

export interface RerankConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly timeoutMs?: number | undefined;
}

export interface KbEmbeddingEngineOptions {
  readonly onnxManager?: KbOnnxManager | undefined;
  readonly fetchImpl?: FetchLike | undefined;
  readonly remoteTimeoutMs?: number | undefined;
  readonly now?: (() => number) | undefined;
}

export interface EmbedTextsOptions {
  readonly inputKind?: "query" | "passage" | undefined;
  readonly signal?: AbortSignal | undefined;
}

function isObjectRecord(value: unknown): value is { [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveEndpointUrl(rawUrl: string, suffix: "/embeddings" | "/rerank"): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new Error("Endpoint base URL is empty.");
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported endpoint protocol: ${parsed.protocol}`);
  }
  return trimmed.endsWith(suffix) ? trimmed : `${trimmed}${suffix}`;
}

/** L2-normalizes a numeric vector into a unit-length `Float32Array` (safe on zero vectors). */
export function l2Normalize(values: Float32Array | readonly number[]): Float32Array {
  const out = new Float32Array(values.length);
  let sumSq = 0;
  for (let i = 0; i < values.length; i += 1) {
    const val = values[i] ?? 0;
    if (!Number.isFinite(val)) {
      throw new Error(`Embedding vector contains non-finite value at index ${i}.`);
    }
    out[i] = val;
    sumSq += val * val;
  }
  const norm = Math.sqrt(sumSq);
  if (norm > 0) {
    for (let i = 0; i < out.length; i += 1) {
      out[i] = (out[i] ?? 0) / norm;
    }
  }
  return out;
}

/** Encodes a `Float32Array` as a little-endian IEEE 754 byte buffer for SQLite BLOB storage. */
export function encodeFloat32Vector(vector: Float32Array): Uint8Array {
  const bytes = new Uint8Array(vector.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < vector.length; i += 1) {
    view.setFloat32(i * 4, vector[i] ?? 0, true);
  }
  return bytes;
}

/** Decodes a little-endian IEEE 754 SQLite BLOB back into an aligned `Float32Array`. */
export function decodeFloat32Vector(bytes: Uint8Array): Float32Array | null {
  if (bytes.byteLength === 0 || bytes.byteLength % 4 !== 0) {
    return null;
  }
  const count = bytes.byteLength / 4;
  const out = new Float32Array(count);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < count; i += 1) {
    out[i] = view.getFloat32(i * 4, true);
  }
  return out;
}

/** Fast dot product for two equal-length `Float32Array` vectors (cosine similarity when L2-normalized). */
export function dotProduct(a: Float32Array, b: Float32Array): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    sum += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return sum;
}

/** Computes cosine similarity cleanly even if a stored vector is not unit-normalized. */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA * normB);
  if (denom <= 0 || !Number.isFinite(denom)) return 0;
  return dot / denom;
}

/** Computes the widened candidate pool size for second-stage `/rerank`: `max(k, min(max(k * 4, 20), 50))`. */
export function rerankCandidateCount(k: number): number {
  const safeK = Math.max(1, Math.floor(k));
  return Math.max(
    safeK,
    Math.min(Math.max(safeK * RERANK_CANDIDATE_MULTIPLIER, RERANK_MIN_CANDIDATES), RERANK_MAX_CANDIDATES),
  );
}

async function postJsonWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  const onAbort = () => controller.abort();
  parentSignal?.addEventListener("abort", onAbort, { once: true });
  try {
    if (parentSignal?.aborted) {
      throw new Error("Request aborted.");
    }
    return await fetchImpl(url, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener("abort", onAbort);
  }
}

function parseRemoteEmbeddingBatch(payload: unknown, expectedCount: number): Float32Array[] {
  if (!isObjectRecord(payload) || !Array.isArray(payload.data)) {
    throw new Error("Remote embedding response is missing a data array.");
  }
  const ordered: Array<Float32Array | null> = Array.from({ length: expectedCount }, () => null);
  for (const item of payload.data) {
    if (!isObjectRecord(item)) {
      throw new Error("Remote embedding response contains an invalid data item.");
    }
    const index = item.index;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= expectedCount) {
      throw new Error(`Remote embedding response contains out-of-range index: ${String(index)}.`);
    }
    if (ordered[index] !== null) {
      throw new Error(`Remote embedding response contains duplicate index: ${index}.`);
    }
    const embedding = item.embedding;
    if (!Array.isArray(embedding) || embedding.length === 0) {
      throw new Error(`Remote embedding response at index ${index} has invalid embedding vector.`);
    }
    const numeric: number[] = [];
    for (const val of embedding) {
      if (typeof val !== "number" || !Number.isFinite(val)) {
        throw new Error(`Remote embedding response at index ${index} contains non-numeric entry.`);
      }
      numeric.push(val);
    }
    ordered[index] = l2Normalize(numeric);
  }

  const out: Float32Array[] = [];
  for (let i = 0; i < expectedCount; i += 1) {
    const vec = ordered[i];
    if (!vec) {
      throw new Error(`Remote embedding response is missing index ${i}.`);
    }
    out.push(vec);
  }
  return out;
}

/**
 * Parses SiliconFlow / Jina / Cohere / vLLM / DashScope `/rerank` responses.
 * Accepts both top-level `results` and nested `output.results`, plus `relevance_score` or `score`.
 */
export function parseRerankScores(payload: unknown, expectedCount: number): number[] {
  let results: unknown = payload;
  if (isObjectRecord(payload)) {
    if (Array.isArray(payload.results)) {
      results = payload.results;
    } else if (isObjectRecord(payload.output) && Array.isArray(payload.output.results)) {
      results = payload.output.results;
    } else {
      results = null;
    }
  }
  if (!Array.isArray(results)) {
    throw new Error("Rerank response is missing a results array.");
  }

  const scores = Array.from({ length: expectedCount }, () => Number.NEGATIVE_INFINITY);
  for (const item of results) {
    if (!isObjectRecord(item)) {
      throw new Error("Rerank response contains an invalid result entry.");
    }
    const index = item.index;
    const rawScore = item.relevance_score !== undefined ? item.relevance_score : item.score;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= expectedCount) {
      throw new Error(`Rerank response contains invalid index: ${String(index)}.`);
    }
    if (typeof rawScore !== "number" || !Number.isFinite(rawScore)) {
      throw new Error(`Rerank response at index ${index} has invalid relevance score.`);
    }
    scores[index] = rawScore;
  }
  return scores;
}

export class KbEmbeddingEngine {
  readonly onnxManager?: KbOnnxManager | undefined;
  readonly #fetchImpl: FetchLike;
  readonly #remoteTimeoutMs: number;
  readonly #now: () => number;

  constructor(options?: KbEmbeddingEngineOptions) {
    this.onnxManager = options?.onnxManager;
    this.#fetchImpl = options?.fetchImpl ?? fetch;
    this.#remoteTimeoutMs = options?.remoteTimeoutMs ?? DEFAULT_REMOTE_EMBEDDING_TIMEOUT_MS;
    this.#now = options?.now ?? (() => performance.now());
  }

  /** Requests an OpenAI-compatible `POST {baseUrl}/embeddings` endpoint in batches of <= 20 texts. */
  async embedRemote(
    config: RemoteEmbeddingConfig,
    texts: readonly string[],
    signal?: AbortSignal,
  ): Promise<{ vectors: Float32Array[]; dim: number }> {
    if (texts.length === 0) return { vectors: [], dim: 0 };
    const endpointUrl = resolveEndpointUrl(config.baseUrl, "/embeddings");
    const model = config.model.trim();
    if (!model) {
      throw new Error("Remote embedding model name is required.");
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const apiKey = config.apiKey.trim();
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const timeoutMs = config.timeoutMs ?? this.#remoteTimeoutMs;
    const allVectors: Float32Array[] = [];
    let expectedDim: number | null = null;

    for (let start = 0; start < texts.length; start += REMOTE_EMBEDDING_BATCH_LIMIT) {
      const batch = texts.slice(start, start + REMOTE_EMBEDDING_BATCH_LIMIT);
      const response = await postJsonWithTimeout(
        this.#fetchImpl,
        endpointUrl,
        headers,
        JSON.stringify({ model, input: batch }),
        timeoutMs,
        signal,
      );
      if (!response.ok) {
        const bodySnippet = await response.text().catch(() => "");
        throw new Error(
          `Remote embedding request failed (HTTP ${response.status})${bodySnippet ? `: ${bodySnippet.slice(0, 200)}` : "."}`,
        );
      }

      const batchVectors = parseRemoteEmbeddingBatch(await response.json(), batch.length);
      for (const vec of batchVectors) {
        if (expectedDim === null) {
          expectedDim = vec.length;
        } else if (vec.length !== expectedDim) {
          throw new Error(`Remote embedding dimension mismatch: expected ${expectedDim}, got ${vec.length}.`);
        }
        allVectors.push(vec);
      }
    }

    if (allVectors.length !== texts.length) {
      throw new Error(`Remote embedding count mismatch: expected ${texts.length}, got ${allVectors.length}.`);
    }
    return { vectors: allVectors, dim: expectedDim ?? 0 };
  }

  /**
   * Embeds texts using the active settings (or optional per-KB override).
   * Returns `null` when embedding mode is `"off"`.
   */
  async embedTexts(
    texts: readonly string[],
    settings: KnowledgeEngineSettingsInternal,
    options?: EmbedTextsOptions & {
      readonly modeOverride?: KnowledgeEmbeddingMode | undefined;
      readonly modelOverride?: string | null | undefined;
    },
  ): Promise<EmbedBatchResult | null> {
    const mode = options?.modeOverride ?? settings.embeddingMode;
    if (mode === "off" || texts.length === 0) {
      return null;
    }

    if (mode === "remote") {
      const model = (options?.modelOverride ?? settings.remoteEmbeddingModel).trim();
      const res = await this.embedRemote(
        {
          baseUrl: settings.remoteEmbeddingBaseUrl,
          apiKey: settings.remoteEmbeddingApiKey,
          model,
        },
        texts,
        options?.signal,
      );
      return { vectors: res.vectors, dim: res.dim, model, backend: "remote" };
    }

    if (!this.onnxManager) {
      throw new Error("Local ONNX manager is not initialized.");
    }
    const model = (options?.modelOverride ?? settings.localOnnxModelId).trim();
    const vectors = await this.onnxManager.embedTexts(model, texts, {
      inputKind: options?.inputKind ?? "passage",
    });
    const dim = vectors[0]?.length ?? 0;
    return { vectors, dim, model, backend: "local_onnx" };
  }

  /** Direct adapter for Module 1 `KbIndexer` (`embedTexts` hook). */
  async embedForBase(
    kb: Pick<KnowledgeBase, "embeddingMode" | "embeddingModel">,
    texts: readonly string[],
    settings: KnowledgeEngineSettingsInternal,
    signal?: AbortSignal,
  ): Promise<{ vectors: Float32Array[]; dim: number } | null> {
    const mode: KnowledgeEmbeddingMode = kb.embeddingMode !== "off" ? kb.embeddingMode : settings.embeddingMode;
    if (mode === "off") return null;
    const modelOverride = kb.embeddingModel?.trim() || undefined;
    const res = await this.embedTexts(texts, settings, {
      modeOverride: mode,
      modelOverride,
      inputKind: "passage",
      signal,
    });
    if (!res) return null;
    return { vectors: res.vectors, dim: res.dim };
  }

  /** Real-time embedding probe returning `{ ok, backend, model, dim, latencyMs, error }`. */
  async testEmbedding(
    settings: KnowledgeEngineSettingsInternal,
    input?: TestEmbeddingInput,
  ): Promise<EmbeddingProbeResult> {
    const backend: KnowledgeEmbeddingMode = input?.backend ?? settings.embeddingMode;
    const sampleText = input?.text?.trim() || DEFAULT_PROBE_TEXT;

    if (backend === "off") {
      return {
        ok: true,
        backend: "off",
        model: null,
        dim: null,
        latencyMs: 0,
        error: null,
      };
    }

    if (backend === "local_onnx") {
      const model = (input?.model?.trim() || settings.localOnnxModelId).trim();
      if (!this.onnxManager) {
        return {
          ok: false,
          backend: "local_onnx",
          model: model || null,
          dim: null,
          latencyMs: 0,
          error: "Local ONNX manager is not initialized.",
        };
      }
      return this.onnxManager.probeModel(model, sampleText);
    }

    const baseUrl = (input?.baseUrl?.trim() || settings.remoteEmbeddingBaseUrl).trim();
    const apiKey = (input?.apiKey !== undefined ? input.apiKey : settings.remoteEmbeddingApiKey).trim();
    const model = (input?.model?.trim() || settings.remoteEmbeddingModel).trim();
    const started = this.#now();

    try {
      const res = await this.embedRemote({ baseUrl, apiKey, model }, [sampleText]);
      return {
        ok: true,
        backend: "remote",
        model,
        dim: res.dim,
        latencyMs: Math.max(0, Math.round(this.#now() - started)),
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        backend: "remote",
        model: model || null,
        dim: null,
        latencyMs: Math.max(0, Math.round(this.#now() - started)),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Optional second-stage `/rerank` call (SiliconFlow / Jina / Cohere / vLLM / DashScope).
   * Returns `null` when rerank is disabled or candidates are empty; throws on network/HTTP/schema failure
   * so callers can log a warning and fall back to RRF ordering cleanly.
   */
  async rerankCandidates(
    query: string,
    documents: readonly string[],
    settings: KnowledgeEngineSettingsInternal,
    signal?: AbortSignal,
  ): Promise<number[] | null> {
    if (settings.rerankMode !== "remote" || documents.length === 0) {
      return null;
    }
    const endpointUrl = resolveEndpointUrl(settings.rerankBaseUrl, "/rerank");
    const model = settings.rerankModel.trim();
    if (!model) {
      throw new Error("Rerank model name is not configured.");
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const apiKey = settings.rerankApiKey.trim();
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const timeoutMs =
      settings.rerankTimeoutMs >= 1_000 && settings.rerankTimeoutMs <= 300_000
        ? settings.rerankTimeoutMs
        : DEFAULT_RERANK_TIMEOUT_MS;

    const response = await postJsonWithTimeout(
      this.#fetchImpl,
      endpointUrl,
      headers,
      JSON.stringify({
        model,
        query,
        documents,
        top_n: documents.length,
      }),
      timeoutMs,
      signal,
    );

    if (!response.ok) {
      const bodySnippet = await response.text().catch(() => "");
      throw new Error(
        `Rerank request failed (HTTP ${response.status})${bodySnippet ? `: ${bodySnippet.slice(0, 200)}` : "."}`,
      );
    }

    return parseRerankScores(await response.json(), documents.length);
  }
}
