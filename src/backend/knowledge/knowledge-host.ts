import { createInterface } from "node:readline";
import { KbDatabase } from "./kb-db";
import { KbEmbeddingEngine } from "./kb-embedding";
import { KbIndexer } from "./kb-indexer";
import { KbOnnxManager } from "./kb-onnx";
import { KbVectorCache, reindexAllDocuments, searchKnowledgeHybrid, testSearch } from "./kb-search";
import type {
  KnowledgeHostCommand,
  KnowledgeHostEnvelope,
  KnowledgeHostMessage,
  KnowledgeHostResult,
} from "./knowledge-protocol";

interface ParentPortLike {
  on(event: "message", listener: (event: { data: unknown }) => void): void;
  postMessage(message: KnowledgeHostMessage): void;
  start?(): void;
}

interface HostRuntimeState {
  readonly db: KbDatabase;
  readonly indexer: KbIndexer;
  readonly onnxManager: KbOnnxManager;
  readonly embeddingEngine: KbEmbeddingEngine;
  readonly vectorCache: KbVectorCache;
}

let state: HostRuntimeState | null = null;

function requireState(): HostRuntimeState {
  if (!state) {
    throw new Error("Knowledge host has not been initialized.");
  }
  return state;
}

function sendMessage(parentPort: ParentPortLike | undefined, msg: KnowledgeHostMessage): void {
  if (parentPort) {
    parentPort.postMessage(msg);
  } else {
    process.stdout.write(`${JSON.stringify(msg)}\n`);
  }
}

async function teardownState(): Promise<void> {
  if (!state) return;
  const current = state;
  state = null;
  await current.onnxManager.dispose().catch(() => undefined);
  current.vectorCache.clear();
  current.db.close();
}

async function handleCommand(
  cmd: KnowledgeHostCommand,
  parentPort: ParentPortLike | undefined,
): Promise<KnowledgeHostResult> {
  switch (cmd.type) {
    case "init": {
      await teardownState();
      const db = new KbDatabase(cmd.dbPath);
      const vectorCache = new KbVectorCache();
      const onnxManager = new KbOnnxManager({
        onnxModelsDir: cmd.onnxModelsDir,
        onnxRuntimeDir: cmd.onnxRuntimeDir,
        onProgress: (payload) => {
          sendMessage(parentPort, { type: "event", event: "onnx-download-progress", payload });
        },
      });
      const embeddingEngine = new KbEmbeddingEngine({ onnxManager });
      const indexer = new KbIndexer({
        db,
        blobsDir: cmd.blobsDir,
        pdfjsResourcesDir: cmd.pdfjsResourcesDir,
        embeddingEngine,
        onDocumentIndexed: (kbId) => {
          vectorCache.invalidateKb(kbId);
        },
        onProgress: (payload) => {
          sendMessage(parentPort, { type: "event", event: "doc-progress", payload });
        },
      });
      state = { db, indexer, onnxManager, embeddingEngine, vectorCache };
      return { ok: true };
    }
    case "index-document": {
      const runtime = requireState();
      const doc = await runtime.indexer.enqueueDocument(cmd.docId, {
        chunkSize: cmd.chunkSize,
        chunkOverlap: cmd.chunkOverlap,
      });
      return {
        docId: doc.id,
        kbId: doc.kbId,
        status: doc.status,
        totalPages: doc.totalPages,
        noTextPages: doc.noTextPages,
        chunkCount: doc.chunkCount,
        errorMessage: doc.errorMessage,
      };
    }
    case "resume-pending": {
      const runtime = requireState();
      const resumed = runtime.indexer.resumePendingJobs();
      void resumed.done.catch(() => undefined);
      return {
        resumedCount: resumed.resumedCount,
        docIds: resumed.docIds,
      };
    }
    case "reindex-all": {
      const runtime = requireState();
      return reindexAllDocuments(runtime.db, {
        input: {
          kbId: cmd.kbId,
          embeddingMode: cmd.embeddingMode,
          embeddingModel: cmd.embeddingModel,
        },
        vectorCache: runtime.vectorCache,
        onEnqueueDoc: (docId) => {
          void runtime.indexer.enqueueDocument(docId).catch(() => undefined);
        },
      });
    }
    case "search": {
      const runtime = requireState();
      return searchKnowledgeHybrid(runtime.db, {
        query: cmd.query,
        kbIds: cmd.kbIds,
        docIds: cmd.docIds,
        topK: cmd.topK,
        embeddingEngine: runtime.embeddingEngine,
        vectorCache: runtime.vectorCache,
      });
    }
    case "test-search": {
      const runtime = requireState();
      return testSearch(runtime.db, {
        query: cmd.query,
        kbIds: cmd.kbIds,
        docIds: cmd.docIds,
        topK: cmd.topK,
        embeddingEngine: runtime.embeddingEngine,
        vectorCache: runtime.vectorCache,
      });
    }
    case "test-embedding": {
      const runtime = requireState();
      const settings = runtime.db.getEngineSettingsInternal();
      return runtime.embeddingEngine.testEmbedding(settings, cmd.input);
    }
    case "list-onnx-presets": {
      const runtime = requireState();
      return runtime.onnxManager.listPresets();
    }
    case "onnx-status": {
      const runtime = requireState();
      const settings = runtime.db.getEngineSettings();
      return runtime.onnxManager.getStatus(settings.localOnnxModelId);
    }
    case "download-onnx-model": {
      const runtime = requireState();
      const settings = runtime.db.getEngineSettings();
      const mirrorUrl = cmd.customMirrorUrl?.trim() || settings.localOnnxCustomMirrorUrl || undefined;
      return runtime.onnxManager.downloadModel(cmd.modelId, { customMirrorUrl: mirrorUrl });
    }
    case "cancel-onnx-download": {
      const runtime = requireState();
      runtime.onnxManager.cancelDownload(cmd.modelId);
      return { ok: true };
    }
    case "delete-onnx-model": {
      const runtime = requireState();
      await runtime.onnxManager.deleteModel(cmd.modelId);
      return { ok: true };
    }
    case "maintain": {
      const runtime = requireState();
      if (cmd.action === "optimize") {
        runtime.db.optimizeFts();
      } else if (cmd.action === "rebuild") {
        runtime.db.rebuildFts();
        runtime.vectorCache.clear();
      } else if (cmd.action === "vacuum") {
        runtime.db.vacuum();
        runtime.vectorCache.clear();
      } else {
        runtime.db.integrityCheck();
      }
      return { ok: true };
    }
    case "shutdown": {
      await teardownState();
      return { ok: true };
    }
  }
}

async function dispatchEnvelope(
  envelope: KnowledgeHostEnvelope,
  parentPort: ParentPortLike | undefined,
): Promise<void> {
  try {
    const result = await handleCommand(envelope.command, parentPort);
    sendMessage(parentPort, { type: "response", id: envelope.id, ok: true, result });
    if (envelope.command.type === "shutdown") {
      setTimeout(() => process.exit(0), 20);
    }
  } catch (error) {
    sendMessage(parentPort, {
      type: "response",
      id: envelope.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function isEnvelope(value: unknown): value is KnowledgeHostEnvelope {
  if (!value || typeof value !== "object") return false;
  if (!("id" in value) || typeof value.id !== "number") return false;
  if (!("command" in value) || !value.command || typeof value.command !== "object") return false;
  return "type" in value.command && typeof value.command.type === "string";
}

function readParentPort(): ParentPortLike | undefined {
  if (!("parentPort" in process)) return undefined;
  const raw = process.parentPort;
  if (!raw || typeof raw !== "object") return undefined;
  if (!("on" in raw) || typeof raw.on !== "function") return undefined;
  if (!("postMessage" in raw) || typeof raw.postMessage !== "function") return undefined;
  const port = raw;
  const hasStart = "start" in port && typeof port.start === "function";
  return {
    on(event, listener) {
      if ("on" in port && typeof port.on === "function") {
        port.on(event, listener);
      }
    },
    postMessage(message) {
      if ("postMessage" in port && typeof port.postMessage === "function") {
        port.postMessage(message);
      }
    },
    ...(hasStart
      ? {
          start() {
            if ("start" in port && typeof port.start === "function") {
              port.start();
            }
          },
        }
      : {}),
  };
}

const parentPort = readParentPort();

function decodeEnvelopeValue(parsed: unknown): KnowledgeHostEnvelope | undefined {
  return isEnvelope(parsed) ? parsed : undefined;
}

function parseEnvelopeJson(line: string): KnowledgeHostEnvelope | undefined {
  return decodeEnvelopeValue(JSON.parse(line));
}

if (parentPort) {
  parentPort.on("message", (event) => {
    if (isEnvelope(event.data)) {
      void dispatchEnvelope(event.data, parentPort);
    }
  });
  parentPort.start?.();
} else {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const envelope = parseEnvelopeJson(trimmed);
      if (envelope) {
        void dispatchEnvelope(envelope, undefined);
      }
    } catch {
      // Ignore malformed stdio line.
    }
  });
  rl.on("close", () => {
    void teardownState().finally(() => {
      process.exit(0);
    });
  });
}
