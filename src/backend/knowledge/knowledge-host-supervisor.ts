import type { KnowledgeDocProgressEvent, OnnxDownloadProgress } from "@crewbot/contracts/knowledge";
import type {
  KnowledgeHostCommand,
  KnowledgeHostMessage,
  KnowledgeHostResult,
  KnowledgeHostResultMap,
} from "./knowledge-protocol";

export interface KnowledgeHostEnvelopeLike {
  id: number;
  command: KnowledgeHostCommand;
}

export interface KnowledgeHostHandle {
  postMessage(message: KnowledgeHostEnvelopeLike): void;
  onMessage(listener: (message: unknown) => void): void;
  onExit(listener: (code: number) => void): void;
  kill(): void;
}

export type KnowledgeHostFactory = () => KnowledgeHostHandle;

interface PendingRequest {
  resolve: (value: KnowledgeHostResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface KnowledgeHostSupervisorOptions {
  createHost: KnowledgeHostFactory;
  initCommand: Extract<KnowledgeHostCommand, { type: "init" }>;
  defaultTimeoutMs?: number | undefined;
  onDocProgress?: ((event: KnowledgeDocProgressEvent) => void) | undefined;
  onOnnxDownloadProgress?: ((event: OnnxDownloadProgress) => void) | undefined;
}

function isKnowledgeHostMessage(raw: unknown): raw is KnowledgeHostMessage {
  if (!raw || typeof raw !== "object" || !("type" in raw)) return false;
  return raw.type === "event" || raw.type === "response";
}

function isRecordResult(value: KnowledgeHostResult): value is Exclude<KnowledgeHostResult, readonly unknown[]> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isOkResult(value: KnowledgeHostResult): value is { ok: true } {
  return isRecordResult(value) && "ok" in value && value.ok === true && !("docId" in value) && !("latencyMs" in value);
}

function isIndexDocResult(value: KnowledgeHostResult): value is KnowledgeHostResultMap["index-document"] {
  return isRecordResult(value) && "docId" in value && "status" in value;
}

function isResumePendingResult(value: KnowledgeHostResult): value is KnowledgeHostResultMap["resume-pending"] {
  return isRecordResult(value) && "resumedCount" in value && "docIds" in value;
}

function isReindexAllResult(value: KnowledgeHostResult): value is KnowledgeHostResultMap["reindex-all"] {
  return isRecordResult(value) && "queuedCount" in value && "docIds" in value;
}

function isSearchHitsResult(value: KnowledgeHostResult): value is KnowledgeHostResultMap["search"] {
  return Array.isArray(value) && value.every((item) => typeof item === "object" && item !== null && "chunkId" in item);
}

function isTestSearchResult(value: KnowledgeHostResult): value is KnowledgeHostResultMap["test-search"] {
  return isRecordResult(value) && "hits" in value && "usedVector" in value;
}

function isEmbeddingProbeResult(value: KnowledgeHostResult): value is KnowledgeHostResultMap["test-embedding"] {
  return isRecordResult(value) && "backend" in value && "latencyMs" in value;
}

function isOnnxPresetsResult(value: KnowledgeHostResult): value is KnowledgeHostResultMap["list-onnx-presets"] {
  return Array.isArray(value) && value.every((item) => typeof item === "object" && item !== null && "repoId" in item);
}

function isOnnxStatusResult(value: KnowledgeHostResult): value is KnowledgeHostResultMap["onnx-status"] {
  return isRecordResult(value) && "runtimeInstalled" in value && "presets" in value;
}

function isMaintainResult(value: KnowledgeHostResult): value is KnowledgeHostResultMap["maintain"] {
  return isRecordResult(value) && "ok" in value && !("backend" in value);
}

/**
 * Supervises the isolated `knowledge-host` process with per-command timeouts, forced kill on
 * hang, automatic restart on subsequent requests, and progress event forwarding.
 */
export class KnowledgeHostSupervisor {
  #host: KnowledgeHostHandle | null = null;
  #initPromise: Promise<void> | null = null;
  #nextId = 1;
  readonly #pending = new Map<number, PendingRequest>();
  #closed = false;
  readonly #defaultTimeoutMs: number;
  #restartCount = 0;

  constructor(private readonly options: KnowledgeHostSupervisorOptions) {
    this.#defaultTimeoutMs = options.defaultTimeoutMs ?? 90_000;
  }

  getRestarts(): number {
    return this.#restartCount;
  }

  #rejectAllPending(reason: string): void {
    for (const [id, entry] of this.#pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      this.#pending.delete(id);
    }
  }

  #ensureStarted(): Promise<void> {
    if (this.#closed) return Promise.reject(new Error("Knowledge host supervisor is closed."));
    if (this.#host && this.#initPromise) return this.#initPromise;

    const handle = this.options.createHost();
    this.#host = handle;

    handle.onMessage((raw) => {
      if (!isKnowledgeHostMessage(raw)) return;
      if (raw.type === "event") {
        if (raw.event === "doc-progress") {
          this.options.onDocProgress?.(raw.payload);
        } else if (raw.event === "onnx-download-progress") {
          this.options.onOnnxDownloadProgress?.(raw.payload);
        }
        return;
      }
      const entry = this.#pending.get(raw.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.#pending.delete(raw.id);
      if (raw.ok) {
        entry.resolve(raw.result);
      } else {
        entry.reject(new Error(raw.error || "Knowledge host request failed."));
      }
    });

    handle.onExit((code) => {
      if (this.#host === handle) {
        this.#host = null;
        this.#initPromise = null;
      }
      this.#rejectAllPending(`Knowledge host exited unexpectedly (code ${code}).`);
      if (!this.#closed) {
        this.#restartCount += 1;
      }
    });

    this.#initPromise = this.#sendRaw(this.options.initCommand, 15_000).then(
      () => undefined,
      (error) => {
        if (this.#host === handle) {
          this.#host = null;
          this.#initPromise = null;
        }
        try {
          handle.kill();
        } catch {
          // Ignore kill error when init already failed.
        }
        throw error;
      },
    );

    return this.#initPromise;
  }

  #sendRaw(command: KnowledgeHostCommand, timeoutMs: number): Promise<KnowledgeHostResult> {
    const handle = this.#host;
    if (!handle) return Promise.reject(new Error("Knowledge host is not running."));

    const id = this.#nextId;
    this.#nextId += 1;

    return new Promise<KnowledgeHostResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        if (this.#host === handle) {
          this.#host = null;
          this.#initPromise = null;
        }
        try {
          handle.kill();
        } catch {
          // Ignore kill failure during timeout recovery.
        }
        if (!this.#closed) {
          this.#restartCount += 1;
        }
        this.#rejectAllPending(`Knowledge host command ${command.type} timed out after ${timeoutMs}ms.`);
        reject(new Error(`Knowledge host command ${command.type} timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      timer.unref?.();

      this.#pending.set(id, { resolve, reject, timer });
      handle.postMessage({ id, command });
    }).then((result): KnowledgeHostResult => {
      switch (command.type) {
        case "init":
        case "cancel-onnx-download":
        case "delete-onnx-model":
        case "shutdown":
          if (isOkResult(result)) return result;
          break;
        case "index-document":
          if (isIndexDocResult(result)) return result;
          break;
        case "resume-pending":
          if (isResumePendingResult(result)) return result;
          break;
        case "reindex-all":
          if (isReindexAllResult(result)) return result;
          break;
        case "search":
          if (isSearchHitsResult(result)) return result;
          break;
        case "test-search":
          if (isTestSearchResult(result)) return result;
          break;
        case "test-embedding":
          if (isEmbeddingProbeResult(result)) return result;
          break;
        case "list-onnx-presets":
          if (isOnnxPresetsResult(result)) return result;
          break;
        case "onnx-status":
        case "download-onnx-model":
          if (isOnnxStatusResult(result)) return result;
          break;
        case "maintain":
          if (isMaintainResult(result)) return result;
          break;
      }
      throw new Error(`Unexpected response for ${command.type}.`);
    });
  }

  request(command: Extract<KnowledgeHostCommand, { type: "init" }>, timeoutMs?: number): Promise<{ ok: true }>;
  request(
    command: Extract<KnowledgeHostCommand, { type: "index-document" }>,
    timeoutMs?: number,
  ): Promise<KnowledgeHostResultMap["index-document"]>;
  request(
    command: Extract<KnowledgeHostCommand, { type: "resume-pending" }>,
    timeoutMs?: number,
  ): Promise<KnowledgeHostResultMap["resume-pending"]>;
  request(
    command: Extract<KnowledgeHostCommand, { type: "reindex-all" }>,
    timeoutMs?: number,
  ): Promise<KnowledgeHostResultMap["reindex-all"]>;
  request(
    command: Extract<KnowledgeHostCommand, { type: "search" }>,
    timeoutMs?: number,
  ): Promise<KnowledgeHostResultMap["search"]>;
  request(
    command: Extract<KnowledgeHostCommand, { type: "test-search" }>,
    timeoutMs?: number,
  ): Promise<KnowledgeHostResultMap["test-search"]>;
  request(
    command: Extract<KnowledgeHostCommand, { type: "test-embedding" }>,
    timeoutMs?: number,
  ): Promise<KnowledgeHostResultMap["test-embedding"]>;
  request(
    command: Extract<KnowledgeHostCommand, { type: "list-onnx-presets" }>,
    timeoutMs?: number,
  ): Promise<KnowledgeHostResultMap["list-onnx-presets"]>;
  request(
    command: Extract<KnowledgeHostCommand, { type: "onnx-status" }>,
    timeoutMs?: number,
  ): Promise<KnowledgeHostResultMap["onnx-status"]>;
  request(
    command: Extract<KnowledgeHostCommand, { type: "download-onnx-model" }>,
    timeoutMs?: number,
  ): Promise<KnowledgeHostResultMap["download-onnx-model"]>;
  request(
    command: Extract<KnowledgeHostCommand, { type: "cancel-onnx-download" }>,
    timeoutMs?: number,
  ): Promise<{ ok: true }>;
  request(
    command: Extract<KnowledgeHostCommand, { type: "delete-onnx-model" }>,
    timeoutMs?: number,
  ): Promise<{ ok: true }>;
  request(
    command: Extract<KnowledgeHostCommand, { type: "maintain" }>,
    timeoutMs?: number,
  ): Promise<KnowledgeHostResultMap["maintain"]>;
  request(command: Extract<KnowledgeHostCommand, { type: "shutdown" }>, timeoutMs?: number): Promise<{ ok: true }>;
  async request(command: KnowledgeHostCommand, timeoutMs = this.#defaultTimeoutMs): Promise<KnowledgeHostResult> {
    await this.#ensureStarted();
    return this.#sendRaw(command, timeoutMs);
  }

  async close(): Promise<void> {
    this.#closed = true;
    const handle = this.#host;
    if (!handle) return;
    try {
      await this.#sendRaw({ type: "shutdown" }, 3_000);
    } catch {
      try {
        handle.kill();
      } catch {
        // Ignore kill error on shutdown.
      }
    } finally {
      this.#host = null;
      this.#initPromise = null;
      this.#rejectAllPending("Knowledge host closed.");
    }
  }
}
