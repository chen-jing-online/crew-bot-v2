import type {
  EmbeddingProbeResult,
  KnowledgeDocProgressEvent,
  KnowledgeDocStatus,
  KnowledgeEmbeddingMode,
  KnowledgeSearchHit,
  KnowledgeSearchTestResult,
  OnnxDownloadProgress,
  OnnxModelPreset,
  OnnxRuntimeStatus,
  ReindexAllResult,
  TestEmbeddingInput,
} from "@crewbot/contracts/knowledge";

export type KnowledgeHostCommand =
  | {
      type: "init";
      dbPath: string;
      blobsDir: string;
      onnxModelsDir: string;
      onnxRuntimeDir: string;
      pdfjsResourcesDir?: string | undefined;
    }
  | {
      type: "index-document";
      docId: string;
      chunkSize?: number | undefined;
      chunkOverlap?: number | undefined;
    }
  | {
      type: "resume-pending";
    }
  | {
      type: "reindex-all";
      kbId?: string | undefined;
      embeddingMode?: KnowledgeEmbeddingMode | undefined;
      embeddingModel?: string | null | undefined;
    }
  | {
      type: "search";
      query: string;
      kbIds: string[];
      docIds?: string[] | undefined;
      topK?: number | undefined;
    }
  | {
      type: "test-search";
      query: string;
      kbIds: string[];
      docIds?: string[] | undefined;
      topK?: number | undefined;
    }
  | {
      type: "test-embedding";
      input?: TestEmbeddingInput | undefined;
    }
  | {
      type: "list-onnx-presets";
    }
  | {
      type: "onnx-status";
    }
  | {
      type: "download-onnx-model";
      modelId: string;
      customMirrorUrl?: string | undefined;
    }
  | {
      type: "cancel-onnx-download";
      modelId: string;
    }
  | {
      type: "delete-onnx-model";
      modelId: string;
    }
  | {
      type: "maintain";
      action: "optimize" | "rebuild" | "vacuum" | "integrity-check";
    }
  | {
      type: "shutdown";
    };

export interface KnowledgeHostEnvelope {
  id: number;
  command: KnowledgeHostCommand;
}

export interface IndexDocumentResult {
  docId: string;
  kbId: string;
  status: KnowledgeDocStatus;
  totalPages: number | null;
  noTextPages: number;
  chunkCount: number;
  errorMessage: string | null;
}

export interface ResumePendingResult {
  resumedCount: number;
  docIds: string[];
}

export interface MaintainResult {
  ok: boolean;
  detail?: string | undefined;
}

export interface KnowledgeHostResultMap {
  init: { ok: true };
  "index-document": IndexDocumentResult;
  "resume-pending": ResumePendingResult;
  "reindex-all": ReindexAllResult;
  search: KnowledgeSearchHit[];
  "test-search": KnowledgeSearchTestResult;
  "test-embedding": EmbeddingProbeResult;
  "list-onnx-presets": OnnxModelPreset[];
  "onnx-status": OnnxRuntimeStatus;
  "download-onnx-model": OnnxRuntimeStatus;
  "cancel-onnx-download": { ok: true };
  "delete-onnx-model": { ok: true };
  maintain: MaintainResult;
  shutdown: { ok: true };
}

export type KnowledgeHostResult = KnowledgeHostResultMap[KnowledgeHostCommand["type"]];

export type KnowledgeHostMessage =
  | {
      type: "response";
      id: number;
      ok: true;
      result: KnowledgeHostResult;
    }
  | {
      type: "response";
      id: number;
      ok: false;
      error: string;
    }
  | {
      type: "event";
      event: "doc-progress";
      payload: KnowledgeDocProgressEvent;
    }
  | {
      type: "event";
      event: "onnx-download-progress";
      payload: OnnxDownloadProgress;
    };
