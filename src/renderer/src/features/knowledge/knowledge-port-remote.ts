import { KNOWLEDGE_MAX_FILE_BYTES, type KnowledgeDocument } from "@crewbot/contracts/knowledge";
import { runTeamEffect } from "@crewbot/team-client";
import { base64ToBytes, bytesToBase64 } from "@crewbot/team-client/base64";
import type { TeamApiRequest } from "@crewbot/team-client/team-api-requests";
import {
  cancelOnnxDownload,
  createKnowledgeBase,
  createKnowledgeFolder,
  createKnowledgeNote,
  deleteKnowledgeBase,
  deleteKnowledgeDocument,
  deleteOnnxModel,
  downloadOnnxModel,
  getBotKnowledgeBases,
  getKnowledgeBaseBindings,
  getKnowledgeDocumentBlobInfo,
  getKnowledgeDocumentToc,
  getKnowledgeEngineSettings,
  getOnnxStatus,
  listChannelKnowledgePolicies,
  listKnowledgeAuditLogs,
  listKnowledgeBases,
  listKnowledgeDocumentChunks,
  listKnowledgeDocuments,
  listOnnxPresets,
  moveKnowledgeDocuments,
  previewKnowledgeDocument,
  rebuildKnowledgeDocument,
  refreshKnowledgeDocument,
  reindexAllKnowledge,
  renameKnowledgeDocument,
  revokeKnowledgeBaseBinding,
  searchKnowledgeTest,
  setBotKnowledgeBases,
  setChannelKnowledgePolicy,
  testKnowledgeEmbedding,
  updateKnowledgeBase,
  updateKnowledgeEngineSettings,
  updateKnowledgeNote,
  uploadKnowledgeDocument,
} from "@crewbot/team-client/team-knowledge-requests";
import type { KnowledgePort } from "@crewbot/ui/features/knowledge/knowledge-port";
import { currentText } from "@crewbot/ui/text";
import { Effect } from "effect";

export interface RemoteKnowledgeBlobPayload {
  readonly name: string;
  readonly mimeType: string;
  readonly base64: string;
}

export interface CreateRemoteKnowledgePortOptions {
  /** Resolves the active host's Team API request transport at call time. */
  request: () => TeamApiRequest;
  /** Streams `GET /v1/knowledge/documents/:docId/blob` as a Base64 web file payload. */
  downloadBlob: (docId: string) => Promise<RemoteKnowledgeBlobPayload>;
  /** Whether the current member has write/admin access on the connected host. */
  canManage?: boolean | (() => boolean) | undefined;
  /** Injectable object URL lifecycle hooks for deterministic tests. */
  objectUrls?: {
    createObjectURL: (blob: Blob) => string;
    revokeObjectURL: (url: string) => void;
  };
  /** Injectable download trigger for deterministic tests. */
  saveFile?: (url: string, filename: string) => void;
}

export interface RemoteKnowledgePort extends KnowledgePort {
  /** Revokes every cached `Blob` URL created for remote document previews and downloads. */
  dispose(): void;
}

interface CachedRemoteBlob {
  readonly objectUrl: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly filename: string;
  readonly mimeType: string;
}

function triggerBrowserDownload(url: string, filename: string): void {
  if (typeof document === "undefined") return;
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename || "document";
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

function runUnwrapped<A>(effect: Effect.Effect<A, { readonly cause: unknown }>): Promise<A> {
  return runTeamEffect(effect.pipe(Effect.mapError((error) => error.cause)));
}

/**
 * Remote `KnowledgePort` adapter backed by the `knowledge-v1` Team API (`POST /v1/knowledge/*` and
 * `GET /v1/knowledge/documents/:docId/blob`). Shared across WebWorkspace (WebRTC), Mobile PWA
 * (HTTP+SSE), and remote servers opened from the desktop app.
 */
export function createRemoteKnowledgePort(options: CreateRemoteKnowledgePortOptions): RemoteKnowledgePort {
  const urls = options.objectUrls ?? URL;
  const saveFile = options.saveFile ?? triggerBrowserDownload;
  const blobCache = new Map<string, CachedRemoteBlob>();
  const inFlightBlobs = new Map<string, Promise<CachedRemoteBlob | null>>();
  let disposed = false;

  const ensureBlob = async (docId: string): Promise<CachedRemoteBlob | null> => {
    if (disposed) return null;
    const cached = blobCache.get(docId);
    if (cached) return cached;
    const pending = inFlightBlobs.get(docId);
    if (pending) return pending;

    const load = (async (): Promise<CachedRemoteBlob | null> => {
      try {
        const payload = await options.downloadBlob(docId);
        if (disposed) return null;
        const bytes = base64ToBytes(payload.base64);
        const mimeType = payload.mimeType || "application/octet-stream";
        const objectUrl = urls.createObjectURL(new Blob([bytes], { type: mimeType }));
        if (disposed) {
          urls.revokeObjectURL(objectUrl);
          return null;
        }
        const entry: CachedRemoteBlob = {
          objectUrl,
          bytes,
          filename: payload.name || docId,
          mimeType,
        };
        blobCache.set(docId, entry);
        return entry;
      } finally {
        inFlightBlobs.delete(docId);
      }
    })();

    inFlightBlobs.set(docId, load);
    return load;
  };

  const invalidateDocBlob = (docId: string): void => {
    const cached = blobCache.get(docId);
    if (!cached) return;
    urls.revokeObjectURL(cached.objectUrl);
    blobCache.delete(docId);
  };

  return {
    get canManage() {
      return typeof options.canManage === "function" ? options.canManage() : options.canManage !== false;
    },

    listBases: () => runUnwrapped(listKnowledgeBases(options.request())),
    createBase: (input) => runUnwrapped(createKnowledgeBase(options.request(), input)),
    updateBase: (input) => runUnwrapped(updateKnowledgeBase(options.request(), input)),
    deleteBase: (kbId) => runUnwrapped(deleteKnowledgeBase(options.request(), kbId)),

    listDocuments: (input) => runUnwrapped(listKnowledgeDocuments(options.request(), input)),
    createFolder: (input) => runUnwrapped(createKnowledgeFolder(options.request(), input)),

    async uploadBrowserFiles({ kbId, folderPath, files, onProgress }) {
      const uploaded: KnowledgeDocument[] = [];
      const total = files.length;
      for (const [index, file] of files.entries()) {
        if (file.size > KNOWLEDGE_MAX_FILE_BYTES) {
          throw new Error(currentText().t("error.remote.fileTooLarge"));
        }
        onProgress?.({ index, total, filename: file.name, percent: 15 });
        const bytes = new Uint8Array(await file.arrayBuffer());
        onProgress?.({ index, total, filename: file.name, percent: 55 });
        const doc = await runUnwrapped(
          uploadKnowledgeDocument(options.request(), {
            kbId,
            folderPath,
            upload: {
              name: file.name,
              mimeType: file.type || "application/octet-stream",
              base64: bytesToBase64(bytes),
              maxBytes: KNOWLEDGE_MAX_FILE_BYTES,
            },
          }),
        );
        uploaded.push(doc);
        onProgress?.({ index, total, filename: file.name, percent: 100 });
      }
      return uploaded;
    },

    createNote: (input) => runUnwrapped(createKnowledgeNote(options.request(), input)),
    updateNote: async (input) => {
      const updated = await runUnwrapped(updateKnowledgeNote(options.request(), input));
      invalidateDocBlob(input.docId);
      return updated;
    },
    moveDocuments: (input) => runUnwrapped(moveKnowledgeDocuments(options.request(), input)),
    renameDocument: (input) => runUnwrapped(renameKnowledgeDocument(options.request(), input)),
    deleteDocument: async (docId) => {
      await runUnwrapped(deleteKnowledgeDocument(options.request(), docId));
      invalidateDocBlob(docId);
    },
    rebuildDocument: async (docId) => {
      const rebuilt = await runUnwrapped(rebuildKnowledgeDocument(options.request(), docId));
      invalidateDocBlob(docId);
      return rebuilt;
    },
    refreshDocument: async (docId) => {
      const refreshed = await runUnwrapped(refreshKnowledgeDocument(options.request(), docId));
      invalidateDocBlob(docId);
      return refreshed;
    },

    getDocumentPreview: (docId) => runUnwrapped(previewKnowledgeDocument(options.request(), docId)),
    listDocumentChunks: (input) => runUnwrapped(listKnowledgeDocumentChunks(options.request(), input)),
    getDocumentToc: (docId) => runUnwrapped(getKnowledgeDocumentToc(options.request(), docId)),
    getDocumentBlobInfo: (docId) => runUnwrapped(getKnowledgeDocumentBlobInfo(options.request(), docId)),

    async getDocumentBlobUrl(docId, page) {
      const entry = await ensureBlob(docId);
      if (!entry) return null;
      if (typeof page === "number" && Number.isFinite(page) && page >= 1) {
        return `${entry.objectUrl}#page=${Math.trunc(page)}`;
      }
      return entry.objectUrl;
    },

    async fetchDocumentBytes(docId) {
      const entry = await ensureBlob(docId);
      return entry ? new Uint8Array(entry.bytes) : null;
    },

    async downloadDocument(docId, filename) {
      const entry = await ensureBlob(docId);
      if (!entry) return;
      saveFile(entry.objectUrl, filename || entry.filename);
    },

    searchTest: (input) => runUnwrapped(searchKnowledgeTest(options.request(), input)),

    getEngineSettings: () => runUnwrapped(getKnowledgeEngineSettings(options.request())),
    updateEngineSettings: (input) => runUnwrapped(updateKnowledgeEngineSettings(options.request(), input)),
    testEmbedding: (input) => runUnwrapped(testKnowledgeEmbedding(options.request(), input)),
    reindexAll: (input) => runUnwrapped(reindexAllKnowledge(options.request(), input)),
    listOnnxPresets: () => runUnwrapped(listOnnxPresets(options.request())),
    getOnnxStatus: () => runUnwrapped(getOnnxStatus(options.request())),
    downloadOnnxModel: async (input) => {
      await runUnwrapped(downloadOnnxModel(options.request(), input));
      return runUnwrapped(getOnnxStatus(options.request()));
    },
    cancelOnnxDownload: (modelId) => runUnwrapped(cancelOnnxDownload(options.request(), modelId)),
    deleteOnnxModel: (modelId) => runUnwrapped(deleteOnnxModel(options.request(), modelId)),

    getBotKbs: (botId) => runUnwrapped(getBotKnowledgeBases(options.request(), botId)),
    setBotKbs: (input) => runUnwrapped(setBotKnowledgeBases(options.request(), input)),
    listChannelPolicies: () => runUnwrapped(listChannelKnowledgePolicies(options.request())),
    setChannelPolicy: (input) => runUnwrapped(setChannelKnowledgePolicy(options.request(), input)),
    getKbBindings: (kbId) => runUnwrapped(getKnowledgeBaseBindings(options.request(), kbId)),
    revokeKbBinding: (input) => runUnwrapped(revokeKnowledgeBaseBinding(options.request(), input)),
    listAuditLogs: (input) => runUnwrapped(listKnowledgeAuditLogs(options.request(), input)),

    dispose() {
      disposed = true;
      for (const entry of blobCache.values()) {
        urls.revokeObjectURL(entry.objectUrl);
      }
      blobCache.clear();
      inFlightBlobs.clear();
    },
  };
}
