import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  EmbeddingProbeResult,
  OnnxDownloadProgress,
  OnnxDownloadSource,
  OnnxModelPreset,
  OnnxPoolingMode,
  OnnxRuntimeStatus,
} from "@crewbot/contracts/knowledge";
import { createCrewBotLogger } from "@crewbot/logging";
import { gunzipSync } from "fflate";
import { checkDiskSpace, KnowledgeError, type StatfsFn } from "./kb-cas";

const logger = createCrewBotLogger("knowledge-onnx");

export const ONNX_WASM_RUNTIME_PACKAGE = "onnxruntime-web";
export const ONNX_WASM_RUNTIME_VERSION = "1.21.0";

const MODELSCOPE_BASE = "https://modelscope.cn/models";
const HF_MIRROR_BASE = "https://hf-mirror.com";
const HF_OFFICIAL_BASE = "https://huggingface.co";
const NPM_MIRROR_BASE = "https://registry.npmmirror.com";
const NPM_OFFICIAL_BASE = "https://registry.npmjs.org";

const PROBE_TIMEOUT_MS = 4_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const USER_AGENT = "crewbot-onnx-download";
const PROBE_FILE = "config.json";
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;
const MODEL_READY_MANIFEST = ".crewbot-onnx-ready.json";
const RUNTIME_READY_MANIFEST = ".crewbot-ort-ready.json";
const RUNTIME_ENTRY_FILENAME = "ort.wasm.min.mjs";
const DEFAULT_LOCAL_PROBE_TEXT = "crewbot knowledge onnx embedding probe";
const DEFAULT_INFERENCE_MICRO_BATCH = 2;
const RUNTIME_APPROX_BYTES = 24 * 1024 * 1024;

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface OnnxPresetSpec {
  readonly id: string;
  readonly name: string;
  readonly repoId: string;
  readonly modelscopeRepoId: string;
  readonly dim: number;
  readonly maxTokens: number;
  readonly approxSizeMb: number;
  readonly license: string;
  readonly recommended: boolean;
  readonly pooling: OnnxPoolingMode;
  readonly queryPrefix: string;
  readonly passagePrefix: string;
  readonly languages: readonly string[];
  readonly description: string;
  readonly onnxFileCandidates: readonly string[];
  readonly tokenizerFiles: readonly string[];
  readonly optionalFiles: readonly string[];
}

/** Curated Chinese and multilingual ONNX embedding presets (weights are never bundled). */
export const ONNX_PRESET_SPECS: readonly OnnxPresetSpec[] = [
  {
    id: "BAAI/bge-small-zh-v1.5",
    name: "BGE Small ZH v1.5",
    repoId: "Xenova/bge-small-zh-v1.5",
    modelscopeRepoId: "Xenova/bge-small-zh-v1.5",
    dim: 512,
    maxTokens: 512,
    approxSizeMb: 95,
    license: "MIT",
    recommended: true,
    pooling: "cls",
    queryPrefix: "",
    passagePrefix: "",
    languages: ["zh", "en"],
    description: "Lightweight MIT-licensed Chinese embedding model (512d), fast CPU inference and low RAM.",
    onnxFileCandidates: ["onnx/model_quantized.onnx", "onnx/model.onnx", "model.onnx"],
    tokenizerFiles: ["tokenizer.json", "vocab.txt"],
    optionalFiles: ["tokenizer_config.json", "special_tokens_map.json"],
  },
  {
    id: "jinaai/jina-embeddings-v2-base-zh",
    name: "Jina Embeddings v2 Base ZH",
    repoId: "jinaai/jina-embeddings-v2-base-zh",
    modelscopeRepoId: "jinaai/jina-embeddings-v2-base-zh",
    dim: 768,
    maxTokens: 8192,
    approxSizeMb: 320,
    license: "Apache-2.0",
    recommended: false,
    pooling: "mean",
    queryPrefix: "",
    passagePrefix: "",
    languages: ["zh", "en"],
    description: "Bilingual Chinese-English long-context embedding model (768d, up to 8192 tokens).",
    onnxFileCandidates: ["onnx/model_quantized.onnx", "onnx/model.onnx", "model.onnx"],
    tokenizerFiles: ["tokenizer.json", "vocab.txt"],
    optionalFiles: ["tokenizer_config.json", "special_tokens_map.json"],
  },
  {
    id: "intfloat/multilingual-e5-small",
    name: "Multilingual E5 Small",
    repoId: "Xenova/multilingual-e5-small",
    modelscopeRepoId: "Xenova/multilingual-e5-small",
    dim: 384,
    maxTokens: 512,
    approxSizeMb: 120,
    license: "MIT",
    recommended: false,
    pooling: "mean",
    queryPrefix: "query: ",
    passagePrefix: "passage: ",
    languages: ["zh", "en", "multilingual"],
    description: "Compact MIT multilingual embedding model (384d) covering 100+ languages with query/passage prefixes.",
    onnxFileCandidates: ["onnx/model_quantized.onnx", "onnx/model.onnx", "model.onnx"],
    tokenizerFiles: ["tokenizer.json"],
    optionalFiles: ["tokenizer_config.json", "special_tokens_map.json"],
  },
];

export interface OnnxDownloadCandidate {
  readonly source: OnnxDownloadSource;
  readonly probeUrl: string;
  readonly fileUrl: (relPath: string) => string;
}

export interface OnnxSourceRaceResult {
  readonly ordered: OnnxDownloadCandidate[];
  readonly winner: OnnxDownloadSource | null;
  readonly winnerTtfbMs: number | null;
}

export interface OnnxTensorInput {
  readonly type: "int64";
  readonly data: BigInt64Array;
  readonly dims: readonly number[];
}

export interface OnnxTensorOutput {
  readonly data: Float32Array | number[];
  readonly dims: readonly number[];
}

export interface OnnxInferenceSessionLike {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, OnnxTensorInput>): Promise<Record<string, OnnxTensorOutput>>;
  release(): Promise<void>;
}

export interface OnnxRuntimeAdapter {
  readonly version: string;
  createSession(modelPath: string): Promise<OnnxInferenceSessionLike>;
}

export interface KbOnnxManagerOptions {
  readonly onnxModelsDir: string;
  readonly onnxRuntimeDir: string;
  readonly onProgress?: ((event: OnnxDownloadProgress) => void) | undefined;
  readonly fetchImpl?: FetchLike | undefined;
  readonly statfsFn?: StatfsFn | undefined;
  readonly runtimeAdapter?: OnnxRuntimeAdapter | undefined;
  readonly probeTimeoutMs?: number | undefined;
  readonly runtimeVersion?: string | undefined;
  readonly runtimeTarballSha512?: string | undefined;
  readonly now?: (() => number) | undefined;
}

export interface OnnxEmbedOptions {
  readonly inputKind?: "query" | "passage" | undefined;
  readonly microBatchSize?: number | undefined;
}

// --- Pure-TS Tokenizer (WordPiece, BPE, Unigram/Metaspace) ---

export type OnnxTokenizerModelKind = "wordpiece" | "bpe" | "unigram";

export interface LoadedOnnxTokenizer {
  readonly kind: OnnxTokenizerModelKind;
  readonly lowercase: boolean;
  readonly stripAccents: boolean;
  readonly continuingSubwordPrefix: string;
  readonly unkId: number;
  readonly clsId: number;
  readonly sepId: number;
  readonly padId: number;
  readonly vocab: ReadonlyMap<string, number>;
  readonly bpeRanks?: ReadonlyMap<string, number> | undefined;
  readonly unigramPieces?: ReadonlyArray<{ piece: string; score: number; id: number }> | undefined;
  readonly unigramByPiece?: ReadonlyMap<string, { score: number; id: number }> | undefined;
  readonly unigramMaxPieceLen?: number | undefined;
  readonly metaspaceReplacement: string;
}

export interface TokenizedOnnxBatch {
  readonly inputIds: BigInt64Array;
  readonly attentionMask: BigInt64Array;
  readonly tokenTypeIds: BigInt64Array;
  readonly batchSize: number;
  readonly seqLen: number;
}

const CJK_OR_PUNCT_RE =
  /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/u;

function isRecordValue(val: unknown): val is { [key: string]: unknown } {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function readStringField(obj: { [key: string]: unknown }, key: string): string | null {
  const value = obj[key];
  return typeof value === "string" ? value : null;
}

function readBoolField(obj: { [key: string]: unknown }, key: string): boolean | null {
  const value = obj[key];
  return typeof value === "boolean" ? value : null;
}

function readNumberField(obj: { [key: string]: unknown }, key: string): number | null {
  const value = obj[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function lookupTokenId(vocab: ReadonlyMap<string, number>, candidates: readonly string[], fallback: number): number {
  for (const token of candidates) {
    const id = vocab.get(token);
    if (id !== undefined) return id;
  }
  return fallback;
}

/**
 * Loads a HuggingFace `tokenizer.json` (WordPiece, BPE, or Unigram/SentencePiece) or `vocab.txt`
 * into a zero-dependency TypeScript tokenizer.
 */
export async function loadOnnxTokenizer(modelDir: string): Promise<LoadedOnnxTokenizer> {
  const tokenizerJsonPath = join(modelDir, "tokenizer.json");
  if (existsSync(tokenizerJsonPath)) {
    const rawText = await readFile(tokenizerJsonPath, "utf8");
    return parseTokenizerJson(rawText);
  }
  const vocabTxtPath = join(modelDir, "vocab.txt");
  if (existsSync(vocabTxtPath)) {
    const rawText = await readFile(vocabTxtPath, "utf8");
    return parseVocabTxt(rawText);
  }
  throw new Error(`ONNX model directory is missing tokenizer.json and vocab.txt.`);
}

export function parseVocabTxt(rawVocab: string): LoadedOnnxTokenizer {
  const vocab = new Map<string, number>();
  const lines = rawVocab.split(/\r?\n/);
  let idx = 0;
  for (const line of lines) {
    if (line.length === 0) continue;
    vocab.set(line, idx);
    idx += 1;
  }
  return {
    kind: "wordpiece",
    lowercase: true,
    stripAccents: false,
    continuingSubwordPrefix: "##",
    unkId: lookupTokenId(vocab, ["[UNK]", "<unk>"], 100),
    clsId: lookupTokenId(vocab, ["[CLS]", "<s>"], 101),
    sepId: lookupTokenId(vocab, ["[SEP]", "</s>"], 102),
    padId: lookupTokenId(vocab, ["[PAD]", "<pad>"], 0),
    vocab,
    metaspaceReplacement: "\u2581",
  };
}

export function parseTokenizerJson(rawJson: string): LoadedOnnxTokenizer {
  return parseTokenizerPayload(JSON.parse(rawJson));
}

function parseTokenizerPayload(parsed: unknown): LoadedOnnxTokenizer {
  if (!isRecordValue(parsed) || !isRecordValue(parsed.model)) {
    throw new Error("Invalid tokenizer.json: missing model definition.");
  }
  const model = parsed.model;
  const rawType = (readStringField(model, "type") ?? "").toLowerCase();

  let lowercase = false;
  let stripAccents = false;
  if (isRecordValue(parsed.normalizer)) {
    const norm = parsed.normalizer;
    const normLower = readBoolField(norm, "lowercase");
    if (normLower !== null) lowercase = normLower;
    const normStrip = readBoolField(norm, "strip_accents");
    if (normStrip !== null) stripAccents = normStrip;
    if (Array.isArray(norm.normalizers)) {
      for (const sub of norm.normalizers) {
        if (!isRecordValue(sub)) continue;
        if (readBoolField(sub, "lowercase") === true || readStringField(sub, "type") === "Lowercase") {
          lowercase = true;
        }
        if (readBoolField(sub, "strip_accents") === true || readStringField(sub, "type") === "StripAccents") {
          stripAccents = true;
        }
      }
    }
  }

  let metaspaceReplacement = "\u2581";
  if (isRecordValue(parsed.pre_tokenizer)) {
    const repl = readStringField(parsed.pre_tokenizer, "replacement");
    if (repl) metaspaceReplacement = repl;
    if (Array.isArray(parsed.pre_tokenizer.pretokenizers)) {
      for (const sub of parsed.pre_tokenizer.pretokenizers) {
        if (isRecordValue(sub)) {
          const subRepl = readStringField(sub, "replacement");
          if (subRepl) metaspaceReplacement = subRepl;
        }
      }
    }
  }

  const vocab = new Map<string, number>();
  let unigramPieces: Array<{ piece: string; score: number; id: number }> | undefined;
  let unigramByPiece: Map<string, { score: number; id: number }> | undefined;
  let unigramMaxPieceLen = 1;

  if (rawType === "unigram" || Array.isArray(model.vocab)) {
    const rawVocab = model.vocab;
    if (!Array.isArray(rawVocab)) {
      throw new Error("Invalid Unigram tokenizer.json: model.vocab must be an array.");
    }
    unigramPieces = [];
    unigramByPiece = new Map();
    for (let i = 0; i < rawVocab.length; i += 1) {
      const entry = rawVocab[i];
      if (!Array.isArray(entry) || typeof entry[0] !== "string") continue;
      const piece = entry[0];
      const score = typeof entry[1] === "number" && Number.isFinite(entry[1]) ? entry[1] : -10;
      vocab.set(piece, i);
      unigramPieces.push({ piece, score, id: i });
      unigramByPiece.set(piece, { score, id: i });
      if (piece.length > unigramMaxPieceLen) unigramMaxPieceLen = piece.length;
    }
  } else if (isRecordValue(model.vocab)) {
    for (const [token, rawId] of Object.entries(model.vocab)) {
      if (typeof rawId === "number" && Number.isInteger(rawId)) {
        vocab.set(token, rawId);
      }
    }
  }

  if (Array.isArray(parsed.added_tokens)) {
    for (const item of parsed.added_tokens) {
      if (!isRecordValue(item)) continue;
      const content = readStringField(item, "content");
      const id = readNumberField(item, "id");
      if (content !== null && id !== null && Number.isInteger(id)) {
        vocab.set(content, id);
      }
    }
  }

  let bpeRanks: Map<string, number> | undefined;
  if (rawType === "bpe" && Array.isArray(model.merges)) {
    bpeRanks = new Map();
    for (let i = 0; i < model.merges.length; i += 1) {
      const merge = model.merges[i];
      if (typeof merge === "string") {
        bpeRanks.set(merge, i);
      } else if (Array.isArray(merge) && typeof merge[0] === "string" && typeof merge[1] === "string") {
        bpeRanks.set(`${merge[0]} ${merge[1]}`, i);
      }
    }
  }

  const kind: OnnxTokenizerModelKind =
    rawType === "unigram" || unigramPieces !== undefined ? "unigram" : rawType === "bpe" ? "bpe" : "wordpiece";

  const unkFromNum = readNumberField(model, "unk_id");
  const unkToken = readStringField(model, "unk_token");
  const unkId =
    unkFromNum !== null
      ? unkFromNum
      : unkToken && vocab.has(unkToken)
        ? (vocab.get(unkToken) ?? 0)
        : lookupTokenId(vocab, ["[UNK]", "<unk>"], kind === "unigram" ? 3 : 100);

  const clsId = lookupTokenId(vocab, ["[CLS]", "<s>"], kind === "unigram" ? 0 : 101);
  const sepId = lookupTokenId(vocab, ["[SEP]", "</s>"], kind === "unigram" ? 2 : 102);
  const padId = lookupTokenId(vocab, ["[PAD]", "<pad>"], kind === "unigram" ? 1 : 0);

  return {
    kind,
    lowercase,
    stripAccents,
    continuingSubwordPrefix: readStringField(model, "continuing_subword_prefix") ?? "##",
    unkId,
    clsId,
    sepId,
    padId,
    vocab,
    bpeRanks,
    unigramPieces,
    unigramByPiece,
    unigramMaxPieceLen,
    metaspaceReplacement,
  };
}

function normalizeTokenizerText(text: string, tokenizer: LoadedOnnxTokenizer): string {
  let out = text.normalize("NFKC");
  if (tokenizer.lowercase) out = out.toLowerCase();
  if (tokenizer.stripAccents) {
    out = out.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  return out.trim();
}

function preTokenizeBertWords(normalized: string): string[] {
  const spaced: string[] = [];
  for (const ch of normalized) {
    if (CJK_OR_PUNCT_RE.test(ch)) {
      spaced.push(" ", ch, " ");
    } else {
      spaced.push(ch);
    }
  }
  return spaced.join("").split(/\s+/).filter(Boolean);
}

function encodeWordPiece(normalized: string, tokenizer: LoadedOnnxTokenizer, maxBodyTokens: number): number[] {
  const words = preTokenizeBertWords(normalized);
  const ids: number[] = [];
  const prefix = tokenizer.continuingSubwordPrefix;

  for (const word of words) {
    if (ids.length >= maxBodyTokens) break;
    if (word.length > 100) {
      ids.push(tokenizer.unkId);
      continue;
    }
    const chars = Array.from(word);
    let start = 0;
    let isBad = false;
    const subIds: number[] = [];

    while (start < chars.length) {
      let end = chars.length;
      let matchedId: number | undefined;
      while (start < end) {
        const piece = (start > 0 ? prefix : "") + chars.slice(start, end).join("");
        const id = tokenizer.vocab.get(piece);
        if (id !== undefined) {
          matchedId = id;
          break;
        }
        end -= 1;
      }
      if (matchedId === undefined) {
        isBad = true;
        break;
      }
      subIds.push(matchedId);
      start = end;
    }

    if (isBad) {
      ids.push(tokenizer.unkId);
    } else {
      for (const id of subIds) {
        if (ids.length >= maxBodyTokens) break;
        ids.push(id);
      }
    }
  }

  return ids;
}

function encodeBpe(normalized: string, tokenizer: LoadedOnnxTokenizer, maxBodyTokens: number): number[] {
  const ranks = tokenizer.bpeRanks ?? new Map<string, number>();
  const words = normalized.split(/\s+/).filter(Boolean);
  const ids: number[] = [];

  for (let wIdx = 0; wIdx < words.length; wIdx += 1) {
    if (ids.length >= maxBodyTokens) break;
    const word = words[wIdx] ?? "";
    let symbols = Array.from(wIdx === 0 ? word : `${tokenizer.metaspaceReplacement}${word}`);
    if (symbols.length === 0) continue;

    while (symbols.length >= 2) {
      let bestPairIdx = -1;
      let bestRank = Number.POSITIVE_INFINITY;
      for (let i = 0; i < symbols.length - 1; i += 1) {
        const key = `${symbols[i]} ${symbols[i + 1]}`;
        const rank = ranks.get(key);
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank;
          bestPairIdx = i;
        }
      }
      if (bestPairIdx < 0) break;
      const merged = `${symbols[bestPairIdx]}${symbols[bestPairIdx + 1]}`;
      symbols = [...symbols.slice(0, bestPairIdx), merged, ...symbols.slice(bestPairIdx + 2)];
    }

    for (const sym of symbols) {
      if (ids.length >= maxBodyTokens) break;
      ids.push(tokenizer.vocab.get(sym) ?? tokenizer.unkId);
    }
  }

  return ids;
}

function encodeUnigram(normalized: string, tokenizer: LoadedOnnxTokenizer, maxBodyTokens: number): number[] {
  const byPiece = tokenizer.unigramByPiece;
  if (!byPiece || byPiece.size === 0 || normalized.length === 0) {
    return [];
  }
  const meta = tokenizer.metaspaceReplacement;
  const prepared = `${meta}${normalized.replace(/\s+/g, meta)}`;
  const chars = Array.from(prepared);
  const n = chars.length;
  const maxLen = Math.min(tokenizer.unigramMaxPieceLen ?? 16, n);

  const bestScore = new Float64Array(n + 1);
  bestScore.fill(Number.NEGATIVE_INFINITY);
  bestScore[0] = 0;

  const prevPos = new Int32Array(n + 1);
  const chosenId = new Int32Array(n + 1);

  for (let i = 0; i < n; i += 1) {
    const baseScore = bestScore[i] ?? Number.NEGATIVE_INFINITY;
    if (!Number.isFinite(baseScore)) continue;

    let matchedAny = false;
    const limit = Math.min(n, i + maxLen);
    let candidate = "";
    for (let j = i + 1; j <= limit; j += 1) {
      candidate += chars[j - 1] ?? "";
      const hit = byPiece.get(candidate);
      if (hit) {
        matchedAny = true;
        const score = baseScore + hit.score;
        if (score > (bestScore[j] ?? Number.NEGATIVE_INFINITY)) {
          bestScore[j] = score;
          prevPos[j] = i;
          chosenId[j] = hit.id;
        }
      }
    }

    if (!matchedAny) {
      const unkScore = baseScore - 20;
      if (unkScore > (bestScore[i + 1] ?? Number.NEGATIVE_INFINITY)) {
        bestScore[i + 1] = unkScore;
        prevPos[i + 1] = i;
        chosenId[i + 1] = tokenizer.unkId;
      }
    }
  }

  const reversed: number[] = [];
  let cursor = n;
  while (cursor > 0) {
    reversed.push(chosenId[cursor] ?? tokenizer.unkId);
    const next = prevPos[cursor] ?? 0;
    if (next >= cursor) break;
    cursor = next;
  }
  reversed.reverse();
  return reversed.slice(0, maxBodyTokens);
}

export function tokenizeForOnnx(
  texts: readonly string[],
  tokenizer: LoadedOnnxTokenizer,
  maxTokens: number,
): TokenizedOnnxBatch {
  const effectiveMax = Math.max(8, Math.min(maxTokens, 2048));
  const maxBody = effectiveMax - 2;
  const sequences: number[][] = [];
  let seqLen = 2;

  for (const raw of texts) {
    const normalized = normalizeTokenizerText(raw, tokenizer);
    let body: number[];
    if (tokenizer.kind === "unigram") {
      body = encodeUnigram(normalized, tokenizer, maxBody);
    } else if (tokenizer.kind === "bpe") {
      body = encodeBpe(normalized, tokenizer, maxBody);
    } else {
      body = encodeWordPiece(normalized, tokenizer, maxBody);
    }
    const seq = [tokenizer.clsId, ...body, tokenizer.sepId];
    sequences.push(seq);
    if (seq.length > seqLen) seqLen = seq.length;
  }

  const batchSize = sequences.length;
  const inputIds = new BigInt64Array(batchSize * seqLen);
  const attentionMask = new BigInt64Array(batchSize * seqLen);
  const tokenTypeIds = new BigInt64Array(batchSize * seqLen);

  for (let b = 0; b < batchSize; b += 1) {
    const seq = sequences[b] ?? [];
    const offset = b * seqLen;
    for (let t = 0; t < seqLen; t += 1) {
      if (t < seq.length) {
        inputIds[offset + t] = BigInt(seq[t] ?? tokenizer.padId);
        attentionMask[offset + t] = 1n;
      } else {
        inputIds[offset + t] = BigInt(tokenizer.padId);
        attentionMask[offset + t] = 0n;
      }
      tokenTypeIds[offset + t] = 0n;
    }
  }

  return { inputIds, attentionMask, tokenTypeIds, batchSize, seqLen };
}

/** Applies CLS or attention-masked mean pooling and L2-normalizes each embedding row. */
export function poolAndNormalizeOutput(
  output: OnnxTensorOutput,
  attentionMask: BigInt64Array,
  batchSize: number,
  seqLen: number,
  pooling: OnnxPoolingMode,
): Float32Array[] {
  const dims = output.dims;
  const raw = output.data;
  const vectors: Float32Array[] = [];

  if (dims.length === 2) {
    const dim = dims[1] ?? 0;
    if (dim <= 0) throw new Error("ONNX output has invalid 2D embedding dimension.");
    for (let b = 0; b < batchSize; b += 1) {
      const vec = new Float32Array(dim);
      const base = b * dim;
      for (let d = 0; d < dim; d += 1) {
        vec[d] = Number(raw[base + d] ?? 0);
      }
      vectors.push(normalizeUnitVector(vec));
    }
    return vectors;
  }

  if (dims.length === 3) {
    const outSeqLen = dims[1] ?? seqLen;
    const dim = dims[2] ?? 0;
    if (dim <= 0 || outSeqLen <= 0) {
      throw new Error("ONNX output has invalid 3D hidden state dimensions.");
    }
    for (let b = 0; b < batchSize; b += 1) {
      const vec = new Float32Array(dim);
      const batchOffset = b * outSeqLen * dim;
      if (pooling === "cls") {
        for (let d = 0; d < dim; d += 1) {
          vec[d] = Number(raw[batchOffset + d] ?? 0);
        }
      } else {
        let maskCount = 0;
        const maskBase = b * seqLen;
        const limit = Math.min(outSeqLen, seqLen);
        for (let t = 0; t < limit; t += 1) {
          if ((attentionMask[maskBase + t] ?? 0n) === 0n) continue;
          maskCount += 1;
          const tokenBase = batchOffset + t * dim;
          for (let d = 0; d < dim; d += 1) {
            vec[d] = (vec[d] ?? 0) + Number(raw[tokenBase + d] ?? 0);
          }
        }
        const denom = Math.max(1, maskCount);
        for (let d = 0; d < dim; d += 1) {
          vec[d] = (vec[d] ?? 0) / denom;
        }
      }
      vectors.push(normalizeUnitVector(vec));
    }
    return vectors;
  }

  throw new Error(`Unsupported ONNX output rank: ${dims.length}.`);
}

function normalizeUnitVector(vec: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    const val = vec[i] ?? 0;
    if (Number.isFinite(val)) {
      sumSq += val * val;
    } else {
      vec[i] = 0;
    }
  }
  const norm = Math.sqrt(sumSq);
  if (norm > 0) {
    for (let i = 0; i < vec.length; i += 1) {
      vec[i] = (vec[i] ?? 0) / norm;
    }
  }
  return vec;
}

// --- Pure-TS Tar Extractor (for on-demand onnxruntime-web .tgz without external `tar`) ---

export interface ExtractedTarEntry {
  readonly name: string;
  readonly bytes: Uint8Array;
}

function readTarString(buf: Uint8Array, offset: number, length: number): string {
  let end = offset;
  const max = Math.min(buf.length, offset + length);
  while (end < max && buf[end] !== 0) {
    end += 1;
  }
  return new TextDecoder("utf-8").decode(buf.subarray(offset, end)).trim();
}

function readTarOctal(buf: Uint8Array, offset: number, length: number): number {
  const str = readTarString(buf, offset, length).replace(/\0/g, "").trim();
  if (!str) return 0;
  const parsed = Number.parseInt(str, 8);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

/** Extracts regular file entries from a POSIX/USTAR `.tgz` buffer using `fflate.gunzipSync`. */
export function extractFilesFromTgz(
  tgzBytes: Uint8Array,
  predicate: (entryName: string) => boolean,
): ExtractedTarEntry[] {
  const tar = gunzipSync(tgzBytes);
  const out: ExtractedTarEntry[] = [];
  let offset = 0;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const rawName = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const combinedRaw = (prefix ? `${prefix}/${rawName}` : rawName).replace(/\\/g, "/");
    const isUnsafePath =
      !combinedRaw ||
      combinedRaw.startsWith("/") ||
      /^[A-Za-z]:/.test(combinedRaw) ||
      combinedRaw.includes("\0") ||
      combinedRaw.split("/").some((segment) => segment === "..");
    const fullName = combinedRaw.replace(/^(?:\.\/)+/, "");
    const size = readTarOctal(header, 124, 12);
    const typeFlag = header[156] ?? 0;

    offset += 512;
    const isRegularFile = typeFlag === 0 || typeFlag === 48; // '\0' or '0'
    if (
      isRegularFile &&
      !isUnsafePath &&
      fullName &&
      !fullName.startsWith("/") &&
      !/^[A-Za-z]:/.test(fullName) &&
      offset + size <= tar.length &&
      predicate(fullName)
    ) {
      const copy = new Uint8Array(size);
      copy.set(tar.subarray(offset, offset + size));
      out.push({ name: fullName, bytes: copy });
    }

    const paddedSize = Math.ceil(size / 512) * 512;
    offset += paddedSize;
  }

  return out;
}

// --- Multi-Source Race & Path Helpers ---

export function normalizeOnnxModelId(rawModelId: string): string {
  const trimmed = rawModelId.trim();
  if (!trimmed || trimmed.length > 200) {
    throw new KnowledgeError("INVALID_INPUT", "Invalid ONNX model ID.");
  }
  if (trimmed.includes("..") || trimmed.includes("\\") || trimmed.startsWith("/") || trimmed.endsWith("/")) {
    throw new KnowledgeError("INVALID_INPUT", "Invalid ONNX model ID.");
  }
  if (!MODEL_ID_RE.test(trimmed)) {
    throw new KnowledgeError("INVALID_INPUT", "Invalid ONNX model ID.");
  }
  return trimmed;
}

export function getOnnxPresetSpec(modelId: string): OnnxPresetSpec | null {
  const normalized = modelId.trim();
  return ONNX_PRESET_SPECS.find((p) => p.id === normalized) ?? null;
}

export function assertOnnxPresetSpec(modelId: string): OnnxPresetSpec {
  const normalized = normalizeOnnxModelId(modelId);
  const preset = getOnnxPresetSpec(normalized);
  if (!preset) {
    throw new KnowledgeError("INVALID_INPUT", `Unsupported ONNX preset model: ${normalized}`);
  }
  return preset;
}

function safeModelDirName(modelId: string): string {
  return modelId.replace(/\//g, "--");
}

function isContainedPath(rootDir: string, candidatePath: string): boolean {
  const rel = relative(resolve(rootDir), resolve(candidatePath));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function normalizeHttpBaseUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return trimmed;
  } catch {
    return null;
  }
}

/**
 * Builds ordered mirror candidates for an ONNX preset.
 * Priority: optional custom OSS mirror -> ModelScope (China primary) -> hf-mirror -> HuggingFace.
 */
export function buildOnnxDownloadCandidates(preset: OnnxPresetSpec, customMirrorUrl?: string): OnnxDownloadCandidate[] {
  const candidates: OnnxDownloadCandidate[] = [];
  const customBase = normalizeHttpBaseUrl(customMirrorUrl);
  if (customBase) {
    candidates.push({
      source: "custom",
      probeUrl: `${customBase}/${preset.id}/${PROBE_FILE}`,
      fileUrl: (relPath) => `${customBase}/${preset.id}/${relPath.replace(/^\/+/, "")}`,
    });
  }

  candidates.push(
    {
      source: "modelscope",
      probeUrl: `${MODELSCOPE_BASE}/${preset.modelscopeRepoId}/resolve/master/${PROBE_FILE}`,
      fileUrl: (relPath) =>
        `${MODELSCOPE_BASE}/${preset.modelscopeRepoId}/resolve/master/${relPath.replace(/^\/+/, "")}`,
    },
    {
      source: "hf-mirror",
      probeUrl: `${HF_MIRROR_BASE}/${preset.repoId}/resolve/main/${PROBE_FILE}`,
      fileUrl: (relPath) => `${HF_MIRROR_BASE}/${preset.repoId}/resolve/main/${relPath.replace(/^\/+/, "")}`,
    },
    {
      source: "huggingface",
      probeUrl: `${HF_OFFICIAL_BASE}/${preset.repoId}/resolve/main/${PROBE_FILE}`,
      fileUrl: (relPath) => `${HF_OFFICIAL_BASE}/${preset.repoId}/resolve/main/${relPath.replace(/^\/+/, "")}`,
    },
  );

  return candidates;
}

/**
 * Parallel 1 KiB Range TTFB race across mirror candidates.
 * Resolves immediately when the fastest source answers (aborting slow/blocked sources);
 * if every probe fails, falls back to priority order so downloads can still be attempted.
 */
export async function raceOnnxDownloadSources(
  candidates: readonly OnnxDownloadCandidate[],
  options?: {
    readonly fetchImpl?: FetchLike | undefined;
    readonly timeoutMs?: number | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly now?: (() => number) | undefined;
  },
): Promise<OnnxSourceRaceResult> {
  if (candidates.length === 0) {
    return { ordered: [], winner: null, winnerTtfbMs: null };
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? PROBE_TIMEOUT_MS;
  const now = options?.now ?? (() => performance.now());
  const controllers = candidates.map(() => new AbortController());

  const abortAllExcept = (keepIdx: number) => {
    for (let i = 0; i < controllers.length; i += 1) {
      if (i !== keepIdx) controllers[i]?.abort();
    }
  };

  const onParentAbort = () => abortAllExcept(-1);
  options?.signal?.addEventListener("abort", onParentAbort, { once: true });

  try {
    if (options?.signal?.aborted) {
      throw new Error("ONNX source race cancelled.");
    }

    const winner = await new Promise<{ candidate: OnnxDownloadCandidate; ttfbMs: number; idx: number } | null>(
      (resolveRace) => {
        let remaining = candidates.length;
        let settled = false;

        for (let i = 0; i < candidates.length; i += 1) {
          const cand = candidates[i];
          const ctrl = controllers[i];
          if (!cand || !ctrl) continue;

          const timer = setTimeout(() => ctrl.abort(), timeoutMs);
          timer.unref?.();
          const started = now();

          void (async () => {
            try {
              const res = await fetchFn(cand.probeUrl, {
                method: "GET",
                headers: {
                  Range: "bytes=0-1023",
                  "User-Agent": USER_AGENT,
                },
                redirect: "follow",
                signal: ctrl.signal,
              });
              if (res.status !== 200 && res.status !== 206) {
                throw new Error(`HTTP ${res.status}`);
              }
              if (res.body) {
                const reader = res.body.getReader();
                try {
                  await reader.read();
                } finally {
                  await reader.cancel().catch(() => undefined);
                }
              } else {
                await res.arrayBuffer();
              }
              const ttfbMs = Math.max(0, now() - started);
              clearTimeout(timer);
              if (!settled) {
                settled = true;
                abortAllExcept(i);
                resolveRace({ candidate: cand, ttfbMs, idx: i });
              }
            } catch {
              clearTimeout(timer);
              remaining -= 1;
              if (!settled && remaining <= 0) {
                settled = true;
                resolveRace(null);
              }
            }
          })();
        }
      },
    );

    if (options?.signal?.aborted) {
      throw new Error("ONNX source race cancelled.");
    }

    if (!winner) {
      return {
        ordered: [...candidates],
        winner: null,
        winnerTtfbMs: null,
      };
    }

    const ordered = [winner.candidate, ...candidates.filter((c) => c.source !== winner.candidate.source)];
    return {
      ordered,
      winner: winner.candidate.source,
      winnerTtfbMs: Number(winner.ttfbMs.toFixed(2)),
    };
  } finally {
    options?.signal?.removeEventListener("abort", onParentAbort);
    abortAllExcept(-1);
  }
}

// --- Async Micro-Batch Inference Lock ---

class AsyncMutex {
  private tail: Promise<void> = Promise.resolve();

  async runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release: () => void = () => undefined;
    this.tail = new Promise<void>((res) => {
      release = res;
    });
    await previous;
    try {
      return await task();
    } finally {
      release();
    }
  }
}

// --- Dynamic On-Demand WASM Runtime Loader ---

interface OrtWebTensorInstance {
  readonly dims?: readonly number[] | undefined;
  readonly data?: Float32Array | BigInt64Array | number[] | undefined;
}

interface OrtWebModuleLike {
  readonly env: {
    readonly wasm: {
      wasmPaths?: string | { readonly mjs?: string | undefined; readonly wasm?: string | undefined } | undefined;
      wasmBinary?: Uint8Array | ArrayBuffer | undefined;
      numThreads?: number | undefined;
      proxy?: boolean | undefined;
    };
  };
  readonly Tensor: new (type: "int64", data: BigInt64Array, dims: readonly number[]) => OrtWebTensorInstance;
  readonly InferenceSession: {
    create(
      modelPath: string | Uint8Array,
      options?: { readonly executionProviders?: readonly string[] | undefined },
    ): Promise<{
      readonly inputNames: readonly string[];
      readonly outputNames: readonly string[];
      run(feeds: Record<string, OrtWebTensorInstance>): Promise<Record<string, OrtWebTensorInstance>>;
      release(): Promise<void>;
    }>;
  };
}

function isOrtWebModule(val: unknown): val is OrtWebModuleLike {
  return (
    isRecordValue(val) &&
    isRecordValue(val.env) &&
    isRecordValue(val.env.wasm) &&
    typeof val.Tensor === "function" &&
    isRecordValue(val.InferenceSession) &&
    typeof val.InferenceSession.create === "function"
  );
}

function parseOrtOutputTensor(val: unknown): OnnxTensorOutput | null {
  if (!isRecordValue(val)) return null;
  const dimsRaw = val.dims;
  const dataRaw = val.data;
  if (!Array.isArray(dimsRaw) || !dimsRaw.every((d) => typeof d === "number")) return null;
  if (dataRaw instanceof Float32Array) {
    return { data: dataRaw, dims: dimsRaw };
  }
  if (Array.isArray(dataRaw) && dataRaw.every((v) => typeof v === "number")) {
    return { data: dataRaw, dims: dimsRaw };
  }
  return null;
}

function extractOrtWebModule(imported: unknown): OrtWebModuleLike | null {
  if (isOrtWebModule(imported)) return imported;
  if (isRecordValue(imported) && isOrtWebModule(imported.default)) return imported.default;
  return null;
}

async function loadWasmRuntimeAdapter(runtimeVersionDir: string, version: string): Promise<OnnxRuntimeAdapter> {
  const entryPath = join(runtimeVersionDir, RUNTIME_ENTRY_FILENAME);
  if (!existsSync(entryPath)) {
    throw new Error(`ONNX WASM runtime is not installed at ${runtimeVersionDir}.`);
  }
  const moduleUrl = pathToFileURL(entryPath).href;
  const candidate = extractOrtWebModule(await import(/* @vite-ignore */ moduleUrl));

  if (!candidate) {
    throw new Error("Loaded ONNX WASM runtime module has an unexpected export shape.");
  }

  // Node 24 cannot `fetch("file://...")` for `.wasm` binaries, so preload the extracted `.wasm`
  // bytes into `env.wasm.wasmBinary` and pass explicit `file://` URLs for the ESM glue/wasm pair.
  const runtimeFiles = await readdir(runtimeVersionDir).catch(() => []);
  const wasmFile =
    runtimeFiles.find((f) => f === "ort-wasm-simd-threaded.wasm") ??
    runtimeFiles.find((f) => f.startsWith("ort-wasm") && f.endsWith(".wasm"));
  const mjsFile =
    runtimeFiles.find((f) => f === "ort-wasm-simd-threaded.mjs") ??
    runtimeFiles.find((f) => f.startsWith("ort-wasm") && f.endsWith(".mjs") && f !== RUNTIME_ENTRY_FILENAME);

  if (wasmFile) {
    const wasmAbsPath = join(runtimeVersionDir, wasmFile);
    const wasmBuf = await readFile(wasmAbsPath);
    candidate.env.wasm.wasmBinary = new Uint8Array(wasmBuf.buffer, wasmBuf.byteOffset, wasmBuf.byteLength);
    candidate.env.wasm.wasmPaths = {
      ...(mjsFile ? { mjs: pathToFileURL(join(runtimeVersionDir, mjsFile)).href } : {}),
      wasm: pathToFileURL(wasmAbsPath).href,
    };
  } else {
    candidate.env.wasm.wasmPaths = `${pathToFileURL(runtimeVersionDir).href.replace(/\/?$/, "/")}`;
  }
  candidate.env.wasm.numThreads = 1;
  candidate.env.wasm.proxy = false;

  return {
    version,
    async createSession(modelPath: string): Promise<OnnxInferenceSessionLike> {
      const modelBytes = new Uint8Array(await readFile(modelPath));
      const rawSession = await candidate.InferenceSession.create(modelBytes, {
        executionProviders: ["wasm"],
      });
      return {
        inputNames: rawSession.inputNames,
        outputNames: rawSession.outputNames,
        async run(feeds: Record<string, OnnxTensorInput>): Promise<Record<string, OnnxTensorOutput>> {
          const ortFeeds: Record<string, OrtWebTensorInstance> = {};
          for (const [name, tensor] of Object.entries(feeds)) {
            ortFeeds[name] = new candidate.Tensor(tensor.type, tensor.data, tensor.dims);
          }
          const rawOutputs = await rawSession.run(ortFeeds);
          const out: Record<string, OnnxTensorOutput> = {};
          for (const [name, tensor] of Object.entries(rawOutputs)) {
            const parsed = parseOrtOutputTensor(tensor);
            if (parsed) out[name] = parsed;
          }
          return out;
        },
        async release(): Promise<void> {
          await rawSession.release();
        },
      };
    },
  };
}

// --- Resident Model Manager ---

interface LoadedSessionState {
  readonly modelId: string;
  readonly modelPath: string;
  readonly preset: OnnxPresetSpec;
  readonly tokenizer: LoadedOnnxTokenizer;
  readonly session: OnnxInferenceSessionLike;
}

export class KbOnnxManager {
  readonly onnxModelsDir: string;
  readonly onnxRuntimeDir: string;
  readonly #onProgress?: ((event: OnnxDownloadProgress) => void) | undefined;
  readonly #fetchImpl: FetchLike;
  readonly #statfsFn?: StatfsFn | undefined;
  readonly #injectedAdapter?: OnnxRuntimeAdapter | undefined;
  readonly #probeTimeoutMs: number;
  readonly #runtimeVersion: string;
  readonly #runtimeTarballSha512?: string | undefined;
  readonly #now: () => number;

  readonly #inferenceLock = new AsyncMutex();
  #loadedSession: LoadedSessionState | null = null;
  #cachedAdapter: OnnxRuntimeAdapter | null = null;
  #activeDownload: { readonly modelId: string; readonly controller: AbortController } | null = null;

  constructor(options: KbOnnxManagerOptions) {
    this.onnxModelsDir = resolve(options.onnxModelsDir);
    this.onnxRuntimeDir = resolve(options.onnxRuntimeDir);
    this.#onProgress = options.onProgress;
    this.#fetchImpl = options.fetchImpl ?? fetch;
    this.#statfsFn = options.statfsFn;
    this.#injectedAdapter = options.runtimeAdapter;
    this.#probeTimeoutMs = options.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
    this.#runtimeVersion = options.runtimeVersion ?? ONNX_WASM_RUNTIME_VERSION;
    this.#runtimeTarballSha512 = options.runtimeTarballSha512;
    this.#now = options.now ?? (() => performance.now());
  }

  private emitProgress(event: OnnxDownloadProgress): void {
    try {
      this.#onProgress?.(event);
    } catch {
      // Ignore progress callback failures so downloads keep moving cleanly.
    }
  }

  private modelDir(modelId: string): string {
    const normalized = normalizeOnnxModelId(modelId);
    const dir = resolve(this.onnxModelsDir, safeModelDirName(normalized));
    if (!isContainedPath(this.onnxModelsDir, dir) || dir === this.onnxModelsDir) {
      throw new KnowledgeError("INVALID_INPUT", "ONNX model path escapes cache directory.");
    }
    return dir;
  }

  private runtimeVersionDir(): string {
    return resolve(this.onnxRuntimeDir, this.#runtimeVersion);
  }

  isRuntimeInstalled(): boolean {
    if (this.#injectedAdapter) return true;
    const dir = this.runtimeVersionDir();
    return existsSync(join(dir, RUNTIME_ENTRY_FILENAME)) && existsSync(join(dir, RUNTIME_READY_MANIFEST));
  }

  private async findModelOnnxFile(dir: string): Promise<string | null> {
    if (!existsSync(dir)) return null;
    const presetCandidates = ["onnx/model_quantized.onnx", "onnx/model.onnx", "model.onnx", "model_quantized.onnx"];
    for (const rel of presetCandidates) {
      const candidate = join(dir, ...rel.split("/"));
      if (existsSync(candidate)) {
        const info = await stat(candidate).catch(() => null);
        if (info?.isFile() && info.size > 0) return candidate;
      }
    }
    // Recursive fallback scan in case a custom mirror names weights differently.
    const queue: string[] = [dir];
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) continue;
      const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const full = join(current, entry.name);
        if (entry.isDirectory()) {
          queue.push(full);
        } else if (entry.isFile() && entry.name.endsWith(".onnx")) {
          const info = await stat(full).catch(() => null);
          if (info?.isFile() && info.size > 0) return full;
        }
      }
    }
    return null;
  }

  isModelDownloaded(modelId: string): boolean {
    let dir: string;
    try {
      dir = this.modelDir(modelId);
    } catch {
      return false;
    }
    if (!existsSync(dir)) return false;
    const hasTokenizer = existsSync(join(dir, "tokenizer.json")) || existsSync(join(dir, "vocab.txt"));
    if (!hasTokenizer) return false;
    const presetCandidates = ["onnx/model_quantized.onnx", "onnx/model.onnx", "model.onnx", "model_quantized.onnx"];
    if (presetCandidates.some((rel) => existsSync(join(dir, ...rel.split("/"))))) {
      return true;
    }
    return existsSync(join(dir, MODEL_READY_MANIFEST));
  }

  listPresets(): OnnxModelPreset[] {
    return ONNX_PRESET_SPECS.map((spec) => ({
      id: spec.id,
      name: spec.name,
      repoId: spec.repoId,
      modelscopeRepoId: spec.modelscopeRepoId,
      dim: spec.dim,
      maxTokens: spec.maxTokens,
      approxSizeMb: spec.approxSizeMb,
      license: spec.license,
      recommended: spec.recommended,
      pooling: spec.pooling,
      queryPrefix: spec.queryPrefix,
      passagePrefix: spec.passagePrefix,
      languages: [...spec.languages],
      description: spec.description,
      installed: this.isModelDownloaded(spec.id),
    }));
  }

  listDownloadedModels(): string[] {
    return ONNX_PRESET_SPECS.filter((spec) => this.isModelDownloaded(spec.id)).map((spec) => spec.id);
  }

  getStatus(activeModelId?: string): OnnxRuntimeStatus {
    const presets = this.listPresets();
    const downloadedModelIds = presets.filter((p) => p.installed).map((p) => p.id);
    const runtimeInstalled = this.isRuntimeInstalled();
    return {
      runtimeInstalled,
      runtimeVersion: runtimeInstalled ? (this.#injectedAdapter?.version ?? this.#runtimeVersion) : null,
      activeModelId: activeModelId?.trim() || ONNX_PRESET_SPECS[0]?.id || "BAAI/bge-small-zh-v1.5",
      downloadedModelIds,
      downloadingModelId: this.#activeDownload?.modelId ?? null,
      presets,
    };
  }

  cancelDownload(modelId?: string): boolean {
    if (!this.#activeDownload) return false;
    if (modelId && this.#activeDownload.modelId !== modelId.trim()) return false;
    this.#activeDownload.controller.abort();
    return true;
  }

  async deleteModel(modelId: string): Promise<boolean> {
    const preset = assertOnnxPresetSpec(modelId);
    if (this.#activeDownload?.modelId === preset.id) {
      this.#activeDownload.controller.abort();
    }
    return this.#inferenceLock.runExclusive(async () => {
      if (this.#loadedSession?.modelId === preset.id) {
        await this.#loadedSession.session.release().catch(() => undefined);
        this.#loadedSession = null;
      }
      const dir = this.modelDir(preset.id);
      if (!existsSync(dir)) return false;
      await rm(dir, { recursive: true, force: true });
      return true;
    });
  }

  /**
   * Ensures the on-demand `onnxruntime-web` WASM runtime is downloaded and extracted into
   * `{userDataPath}/knowledge/onnx-runtime/{version}/` (zero installer bloat, zero `.node` deps).
   */
  async ensureWasmRuntime(options?: {
    readonly signal?: AbortSignal | undefined;
    readonly modelIdForProgress?: string | undefined;
  }): Promise<void> {
    if (this.isRuntimeInstalled()) return;
    const progressModelId = options?.modelIdForProgress ?? ONNX_WASM_RUNTIME_PACKAGE;

    await checkDiskSpace(this.onnxRuntimeDir, RUNTIME_APPROX_BYTES, this.#statfsFn);

    const tarballName = `${ONNX_WASM_RUNTIME_PACKAGE}-${this.#runtimeVersion}.tgz`;
    const candidates: OnnxDownloadCandidate[] = [
      {
        source: "modelscope",
        probeUrl: `${NPM_MIRROR_BASE}/${ONNX_WASM_RUNTIME_PACKAGE}/-/${tarballName}`,
        fileUrl: () => `${NPM_MIRROR_BASE}/${ONNX_WASM_RUNTIME_PACKAGE}/-/${tarballName}`,
      },
      {
        source: "huggingface",
        probeUrl: `${NPM_OFFICIAL_BASE}/${ONNX_WASM_RUNTIME_PACKAGE}/-/${tarballName}`,
        fileUrl: () => `${NPM_OFFICIAL_BASE}/${ONNX_WASM_RUNTIME_PACKAGE}/-/${tarballName}`,
      },
    ];

    this.emitProgress({
      modelId: progressModelId,
      stage: "probing",
      source: null,
      file: tarballName,
      downloadedBytes: 0,
      totalBytes: null,
      percent: 0,
      speedBytesPerSec: null,
      error: null,
    });

    const race = await raceOnnxDownloadSources(candidates, {
      fetchImpl: this.#fetchImpl,
      timeoutMs: this.#probeTimeoutMs,
      signal: options?.signal,
      now: this.#now,
    });

    let lastError = "Failed to download ONNX WASM runtime.";
    for (const cand of race.ordered) {
      if (options?.signal?.aborted) {
        throw new Error("ONNX runtime download cancelled.");
      }
      try {
        const bytes = await this.fetchBytesWithProgress(cand.fileUrl(tarballName), {
          signal: options?.signal,
          modelId: progressModelId,
          source: cand.source,
          file: tarballName,
        });

        if (this.#runtimeTarballSha512) {
          const actual = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
          if (actual !== this.#runtimeTarballSha512) {
            throw new Error("ONNX WASM runtime tarball failed SHA-512 verification.");
          }
        }

        const extracted = extractFilesFromTgz(bytes, (entryName) => {
          const normalized = entryName.replace(/^package\//, "");
          if (!normalized.startsWith("dist/")) return false;
          const leaf = normalized.slice("dist/".length);
          if (!leaf || leaf.includes("/")) return false;
          return (
            leaf === RUNTIME_ENTRY_FILENAME ||
            (leaf.startsWith("ort-wasm") && (leaf.endsWith(".wasm") || leaf.endsWith(".mjs")))
          );
        });

        if (!extracted.some((e) => e.name.endsWith(`/${RUNTIME_ENTRY_FILENAME}`))) {
          throw new Error(`ONNX WASM runtime tarball is missing dist/${RUNTIME_ENTRY_FILENAME}.`);
        }

        const targetDir = this.runtimeVersionDir();
        const stagingDir = join(this.onnxRuntimeDir, `.tmp-ort-${randomUUID()}`);
        await mkdir(stagingDir, { recursive: true });
        try {
          for (const file of extracted) {
            const baseName = file.name.split("/").pop();
            if (
              !baseName ||
              baseName === "." ||
              baseName === ".." ||
              baseName.includes("/") ||
              baseName.includes("\\")
            ) {
              continue;
            }
            const outPath = join(stagingDir, baseName);
            if (!isContainedPath(stagingDir, outPath) || outPath === stagingDir) {
              throw new Error(`Unsafe extracted ONNX runtime path: ${file.name}`);
            }
            await writeFile(outPath, file.bytes);
          }
          await writeFile(
            join(stagingDir, RUNTIME_READY_MANIFEST),
            JSON.stringify({ package: ONNX_WASM_RUNTIME_PACKAGE, version: this.#runtimeVersion }, null, 2),
            "utf8",
          );
          await rm(targetDir, { recursive: true, force: true });
          await rename(stagingDir, targetDir);
        } catch (err) {
          await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
          throw err;
        }
        return;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        if (options?.signal?.aborted) throw err;
      }
    }

    throw new Error(`Failed to prepare ONNX WASM runtime: ${lastError}`);
  }

  /**
   * Races mirrors (custom OSS -> ModelScope -> hf-mirror -> HuggingFace) via 1 KiB Range TTFB,
   * downloads model weights + tokenizer atomically, emits progress events, and supports cancellation.
   */
  async downloadModel(
    modelId: string,
    options?: { readonly customMirrorUrl?: string | undefined; readonly signal?: AbortSignal | undefined },
  ): Promise<OnnxRuntimeStatus> {
    const preset = assertOnnxPresetSpec(modelId);
    if (this.#activeDownload) {
      throw new KnowledgeError(
        "CONFLICT",
        `Another ONNX download is already running (${this.#activeDownload.modelId}).`,
      );
    }

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    options?.signal?.addEventListener("abort", onExternalAbort, { once: true });
    this.#activeDownload = { modelId: preset.id, controller };

    try {
      await checkDiskSpace(this.onnxModelsDir, preset.approxSizeMb * 1024 * 1024, this.#statfsFn);

      if (!this.isRuntimeInstalled()) {
        await this.ensureWasmRuntime({ signal: controller.signal, modelIdForProgress: preset.id });
      }

      if (this.isModelDownloaded(preset.id)) {
        this.emitProgress({
          modelId: preset.id,
          stage: "ready",
          source: null,
          file: null,
          downloadedBytes: 0,
          totalBytes: 0,
          percent: 100,
          speedBytesPerSec: null,
          error: null,
        });
        return this.getStatus(preset.id);
      }

      this.emitProgress({
        modelId: preset.id,
        stage: "probing",
        source: null,
        file: PROBE_FILE,
        downloadedBytes: 0,
        totalBytes: null,
        percent: 0,
        speedBytesPerSec: null,
        error: null,
      });

      const candidates = buildOnnxDownloadCandidates(preset, options?.customMirrorUrl);
      const race = await raceOnnxDownloadSources(candidates, {
        fetchImpl: this.#fetchImpl,
        timeoutMs: this.#probeTimeoutMs,
        signal: controller.signal,
        now: this.#now,
      });

      const destDir = this.modelDir(preset.id);
      await mkdir(destDir, { recursive: true });

      const errors: string[] = [];
      let succeededSource: OnnxDownloadSource | null = null;

      for (const cand of race.ordered) {
        if (controller.signal.aborted) {
          throw new Error("Download cancelled.");
        }
        try {
          await this.downloadModelFromCandidate(preset, cand, destDir, controller.signal);
          succeededSource = cand.source;
          break;
        } catch (err) {
          if (controller.signal.aborted) throw err;
          const msg = err instanceof Error ? err.message : String(err);
          logger.warn("ONNX model download candidate failed", {
            modelId: preset.id,
            source: cand.source,
            error: msg,
          });
          errors.push(`${cand.source}: ${msg}`);
        }
      }

      if (!succeededSource) {
        throw new Error(`All ONNX download sources failed for ${preset.id}: ${errors.join("; ")}`);
      }

      this.emitProgress({
        modelId: preset.id,
        stage: "verifying",
        source: succeededSource,
        file: null,
        downloadedBytes: 0,
        totalBytes: null,
        percent: 99,
        speedBytesPerSec: null,
        error: null,
      });

      const onnxPath = await this.findModelOnnxFile(destDir);
      if (!onnxPath) {
        throw new Error(`Downloaded model ${preset.id} is missing ONNX weights.`);
      }
      await loadOnnxTokenizer(destDir);

      await writeFile(
        join(destDir, MODEL_READY_MANIFEST),
        JSON.stringify(
          {
            modelId: preset.id,
            source: succeededSource,
            onnxFile: relative(destDir, onnxPath).replace(/\\/g, "/"),
            downloadedAt: Date.now(),
          },
          null,
          2,
        ),
        "utf8",
      );

      this.emitProgress({
        modelId: preset.id,
        stage: "ready",
        source: succeededSource,
        file: null,
        downloadedBytes: 0,
        totalBytes: null,
        percent: 100,
        speedBytesPerSec: null,
        error: null,
      });

      return this.getStatus(preset.id);
    } catch (err) {
      const cancelled = controller.signal.aborted;
      const message = cancelled ? "Download cancelled." : err instanceof Error ? err.message : String(err);
      this.emitProgress({
        modelId: preset.id,
        stage: cancelled ? "cancelled" : "failed",
        source: null,
        file: null,
        downloadedBytes: 0,
        totalBytes: null,
        percent: 0,
        speedBytesPerSec: null,
        error: cancelled ? null : message.slice(0, 1800),
      });
      if (cancelled) {
        return this.getStatus(preset.id);
      }
      throw err;
    } finally {
      options?.signal?.removeEventListener("abort", onExternalAbort);
      if (this.#activeDownload?.controller === controller) {
        this.#activeDownload = null;
      }
    }
  }

  private async downloadModelFromCandidate(
    preset: OnnxPresetSpec,
    cand: OnnxDownloadCandidate,
    destDir: string,
    signal: AbortSignal,
  ): Promise<void> {
    // 1. config.json (optional on some minimal mirrors, try best-effort)
    await this.downloadSingleFileAtomic(cand.fileUrl("config.json"), join(destDir, "config.json"), {
      modelId: preset.id,
      source: cand.source,
      relPath: "config.json",
      signal,
      required: false,
    });

    // 2. At least one tokenizer asset (`tokenizer.json` preferred, fallback `vocab.txt`)
    let gotTokenizer = false;
    for (const tokFile of preset.tokenizerFiles) {
      const ok = await this.downloadSingleFileAtomic(cand.fileUrl(tokFile), join(destDir, tokFile), {
        modelId: preset.id,
        source: cand.source,
        relPath: tokFile,
        signal,
        required: false,
      });
      if (ok) {
        gotTokenizer = true;
        break;
      }
    }
    if (!gotTokenizer) {
      throw new Error(`No tokenizer file (${preset.tokenizerFiles.join(" / ")}) found on ${cand.source}.`);
    }

    // 3. Optional metadata files
    for (const optFile of preset.optionalFiles) {
      await this.downloadSingleFileAtomic(cand.fileUrl(optFile), join(destDir, optFile), {
        modelId: preset.id,
        source: cand.source,
        relPath: optFile,
        signal,
        required: false,
      });
    }

    // 4. Primary ONNX weight file (try candidates in priority order)
    let gotWeights = false;
    for (const onnxRel of preset.onnxFileCandidates) {
      const targetPath = join(destDir, ...onnxRel.split("/"));
      const ok = await this.downloadSingleFileAtomic(cand.fileUrl(onnxRel), targetPath, {
        modelId: preset.id,
        source: cand.source,
        relPath: onnxRel,
        signal,
        required: false,
      });
      if (ok) {
        gotWeights = true;
        break;
      }
    }
    if (!gotWeights) {
      throw new Error(`No ONNX weight file (${preset.onnxFileCandidates.join(", ")}) found on ${cand.source}.`);
    }
  }

  private async fetchBytesWithProgress(
    url: string,
    opts: {
      readonly signal?: AbortSignal | undefined;
      readonly modelId: string;
      readonly source: OnnxDownloadSource;
      readonly file: string;
    },
  ): Promise<Uint8Array> {
    const res = await this.fetchWithTimeout(url, opts.signal);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} downloading ${opts.file}`);
    }
    const contentLength = res.headers.get("content-length");
    const totalBytes = contentLength ? Number.parseInt(contentLength, 10) : null;
    const validTotal = totalBytes !== null && Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : null;

    if (!res.body) {
      const buf = new Uint8Array(await res.arrayBuffer());
      this.emitProgress({
        modelId: opts.modelId,
        stage: "downloading",
        source: opts.source,
        file: opts.file,
        downloadedBytes: buf.byteLength,
        totalBytes: validTotal ?? buf.byteLength,
        percent: 95,
        speedBytesPerSec: null,
        error: null,
      });
      return buf;
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let downloadedBytes = 0;
    const started = this.#now();

    try {
      while (true) {
        if (opts.signal?.aborted) {
          await reader.cancel().catch(() => undefined);
          throw new Error("Download cancelled.");
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(value);
          downloadedBytes += value.byteLength;
          const elapsedSec = Math.max(0.001, (this.#now() - started) / 1000);
          const percent = validTotal ? Math.min(98, Math.round((downloadedBytes / validTotal) * 100)) : 50;
          this.emitProgress({
            modelId: opts.modelId,
            stage: "downloading",
            source: opts.source,
            file: opts.file,
            downloadedBytes,
            totalBytes: validTotal,
            percent,
            speedBytesPerSec: Math.round(downloadedBytes / elapsedSec),
            error: null,
          });
        }
      }
    } finally {
      reader.releaseLock();
    }

    const merged = new Uint8Array(downloadedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }

  private async downloadSingleFileAtomic(
    url: string,
    destPath: string,
    opts: {
      readonly modelId: string;
      readonly source: OnnxDownloadSource;
      readonly relPath: string;
      readonly signal: AbortSignal;
      readonly required: boolean;
    },
  ): Promise<boolean> {
    if (opts.signal.aborted) {
      throw new Error("Download cancelled.");
    }
    const res = await this.fetchWithTimeout(url, opts.signal);
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      if (opts.required) throw new Error(`HTTP 404 for required file ${opts.relPath}`);
      return false;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`HTTP ${res.status} downloading ${opts.relPath}`);
    }

    await mkdir(dirname(destPath), { recursive: true });
    const partPath = `${destPath}.part.${randomUUID()}`;
    const contentLength = res.headers.get("content-length");
    const parsedTotal = contentLength ? Number.parseInt(contentLength, 10) : null;
    const totalBytes = parsedTotal !== null && Number.isFinite(parsedTotal) && parsedTotal > 0 ? parsedTotal : null;

    let downloadedBytes = 0;
    const started = this.#now();
    const fileHandle = await open(partPath, "w");
    let handleClosed = false;

    try {
      if (res.body) {
        const reader = res.body.getReader();
        try {
          while (true) {
            if (opts.signal.aborted) {
              await reader.cancel().catch(() => undefined);
              throw new Error("Download cancelled.");
            }
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              await fileHandle.write(value);
              downloadedBytes += value.byteLength;
              const elapsedSec = Math.max(0.001, (this.#now() - started) / 1000);
              const percent = totalBytes ? Math.min(98, Math.round((downloadedBytes / totalBytes) * 100)) : 50;
              this.emitProgress({
                modelId: opts.modelId,
                stage: "downloading",
                source: opts.source,
                file: opts.relPath,
                downloadedBytes,
                totalBytes,
                percent,
                speedBytesPerSec: Math.round(downloadedBytes / elapsedSec),
                error: null,
              });
            }
          }
        } finally {
          reader.releaseLock();
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength > 0) {
          await fileHandle.write(buf);
        }
        downloadedBytes = buf.byteLength;
        this.emitProgress({
          modelId: opts.modelId,
          stage: "downloading",
          source: opts.source,
          file: opts.relPath,
          downloadedBytes,
          totalBytes: totalBytes ?? downloadedBytes,
          percent: 98,
          speedBytesPerSec: null,
          error: null,
        });
      }

      await fileHandle.close();
      handleClosed = true;
      await rename(partPath, destPath);
      return true;
    } catch (err) {
      if (!handleClosed) {
        await fileHandle.close().catch(() => undefined);
      }
      await unlink(partPath).catch(() => undefined);
      throw err;
    }
  }

  private async fetchWithTimeout(url: string, parentSignal?: AbortSignal): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
    timer.unref?.();
    const onAbort = () => controller.abort();
    parentSignal?.addEventListener("abort", onAbort, { once: true });
    try {
      if (parentSignal?.aborted) {
        throw new Error("Download cancelled.");
      }
      return await this.#fetchImpl(url, {
        method: "GET",
        headers: { "User-Agent": USER_AGENT },
        redirect: "follow",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", onAbort);
    }
  }

  private async getRuntimeAdapter(): Promise<OnnxRuntimeAdapter> {
    if (this.#injectedAdapter) return this.#injectedAdapter;
    if (this.#cachedAdapter) return this.#cachedAdapter;
    if (!this.isRuntimeInstalled()) {
      throw new Error("Local ONNX WASM runtime is not installed. Download a local ONNX model first.");
    }
    this.#cachedAdapter = await loadWasmRuntimeAdapter(this.runtimeVersionDir(), this.#runtimeVersion);
    return this.#cachedAdapter;
  }

  private async ensureLoadedSession(preset: OnnxPresetSpec): Promise<LoadedSessionState> {
    if (this.#loadedSession && this.#loadedSession.modelId === preset.id) {
      return this.#loadedSession;
    }
    if (!this.isModelDownloaded(preset.id)) {
      throw new Error(`Local ONNX model "${preset.id}" is not downloaded yet.`);
    }
    const dir = this.modelDir(preset.id);
    const modelPath = await this.findModelOnnxFile(dir);
    if (!modelPath) {
      throw new Error(`Local ONNX model "${preset.id}" has no ONNX weights on disk.`);
    }

    if (this.#loadedSession) {
      await this.#loadedSession.session.release().catch(() => undefined);
      this.#loadedSession = null;
    }

    const adapter = await this.getRuntimeAdapter();
    const [tokenizer, session] = await Promise.all([loadOnnxTokenizer(dir), adapter.createSession(modelPath)]);

    const loaded: LoadedSessionState = {
      modelId: preset.id,
      modelPath,
      preset,
      tokenizer,
      session,
    };
    this.#loadedSession = loaded;
    return loaded;
  }

  /**
   * Encodes texts locally using the single resident ONNX session.
   * Acquires and releases the inference lock per micro-batch so interactive search queries
   * never stall behind long background document indexing jobs.
   */
  async embedTexts(modelId: string, texts: readonly string[], options?: OnnxEmbedOptions): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const preset = assertOnnxPresetSpec(modelId);
    const inputKind = options?.inputKind ?? "passage";
    const prefix = inputKind === "query" ? preset.queryPrefix : preset.passagePrefix;
    const batchSize = Math.max(1, Math.min(8, options?.microBatchSize ?? DEFAULT_INFERENCE_MICRO_BATCH));

    const results: Float32Array[] = [];

    for (let start = 0; start < texts.length; start += batchSize) {
      const slice = texts.slice(start, start + batchSize).map((text) => (prefix ? `${prefix}${text}` : text));
      const batchVectors = await this.#inferenceLock.runExclusive(async () => {
        const loaded = await this.ensureLoadedSession(preset);
        const batch = tokenizeForOnnx(slice, loaded.tokenizer, preset.maxTokens);

        const feeds: Record<string, OnnxTensorInput> = {};
        const inputNames = new Set(loaded.session.inputNames);
        const dims = [batch.batchSize, batch.seqLen];
        if (inputNames.size === 0 || inputNames.has("input_ids")) {
          feeds.input_ids = { type: "int64", data: batch.inputIds, dims };
        }
        if (inputNames.size === 0 || inputNames.has("attention_mask")) {
          feeds.attention_mask = { type: "int64", data: batch.attentionMask, dims };
        }
        if (inputNames.has("token_type_ids")) {
          feeds.token_type_ids = { type: "int64", data: batch.tokenTypeIds, dims };
        }

        const outputs = await loaded.session.run(feeds);
        const primaryOutput =
          outputs.sentence_embedding ??
          outputs.last_hidden_state ??
          outputs.token_embeddings ??
          outputs[loaded.session.outputNames[0] ?? ""] ??
          Object.values(outputs)[0];

        if (!primaryOutput) {
          throw new Error(`Local ONNX model "${preset.id}" returned no output tensors.`);
        }

        return poolAndNormalizeOutput(
          primaryOutput,
          batch.attentionMask,
          batch.batchSize,
          batch.seqLen,
          preset.pooling,
        );
      });

      results.push(...batchVectors);
    }

    if (results.length !== texts.length) {
      throw new Error(`Local ONNX embedding count mismatch: expected ${texts.length}, got ${results.length}.`);
    }
    return results;
  }

  /**
   * 100% on-device local ONNX probe (never triggers network downloads).
   * Returns vector dimension and latency in milliseconds.
   */
  async probeModel(modelId: string, sampleText?: string): Promise<EmbeddingProbeResult> {
    const trimmedModel = modelId.trim();
    if (!trimmedModel) {
      return {
        ok: false,
        backend: "local_onnx",
        model: null,
        dim: null,
        latencyMs: 0,
        error: "No local ONNX model selected.",
      };
    }

    const started = this.#now();
    try {
      const preset = assertOnnxPresetSpec(trimmedModel);
      if (!this.isRuntimeInstalled()) {
        return {
          ok: false,
          backend: "local_onnx",
          model: preset.id,
          dim: null,
          latencyMs: Math.round(this.#now() - started),
          error: "Local ONNX WASM runtime is not installed yet. Download the model first.",
        };
      }
      if (!this.isModelDownloaded(preset.id)) {
        return {
          ok: false,
          backend: "local_onnx",
          model: preset.id,
          dim: null,
          latencyMs: Math.round(this.#now() - started),
          error: `Local ONNX model "${preset.id}" is not downloaded yet.`,
        };
      }

      const vectors = await this.embedTexts(preset.id, [sampleText?.trim() || DEFAULT_LOCAL_PROBE_TEXT], {
        inputKind: "query",
        microBatchSize: 1,
      });
      const first = vectors[0];
      if (!first || first.length === 0) {
        throw new Error("Local ONNX probe returned an empty vector.");
      }

      return {
        ok: true,
        backend: "local_onnx",
        model: preset.id,
        dim: first.length,
        latencyMs: Math.max(0, Math.round(this.#now() - started)),
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        backend: "local_onnx",
        model: trimmedModel,
        dim: null,
        latencyMs: Math.max(0, Math.round(this.#now() - started)),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async dispose(): Promise<void> {
    if (this.#activeDownload) {
      this.#activeDownload.controller.abort();
      this.#activeDownload = null;
    }
    await this.#inferenceLock.runExclusive(async () => {
      if (this.#loadedSession) {
        await this.#loadedSession.session.release().catch(() => undefined);
        this.#loadedSession = null;
      }
    });
  }
}
