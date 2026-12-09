import {
  type AclAuditEntry,
  type BotKbAcl,
  type ChannelKbPolicy,
  type CreateKnowledgeBaseInput,
  type CreateKnowledgeFolderInput,
  type CreateKnowledgeNoteInput,
  type DownloadOnnxModelInput,
  decodeAclAuditLogEntries,
  decodeBotKbAclEntries,
  decodeChannelKbPolicies,
  decodeChannelKbPolicy,
  decodeEmbeddingProbeResult,
  decodeKnowledgeBase,
  decodeKnowledgeBases,
  decodeKnowledgeBlobInfo,
  decodeKnowledgeChunks,
  decodeKnowledgeDocument,
  decodeKnowledgeDocumentPreview,
  decodeKnowledgeDocuments,
  decodeKnowledgeEngineSettings,
  decodeKnowledgeKbBindings,
  decodeKnowledgeSearchTestResult,
  decodeKnowledgeTocNodes,
  decodeMoveKnowledgeDocumentsResult,
  decodeOnnxModelPresets,
  decodeOnnxRuntimeStatus,
  decodeReindexAllResult,
  type EmbeddingProbeResult,
  KNOWLEDGE_MAX_FILE_BYTES,
  type KnowledgeBase,
  type KnowledgeBlobInfo,
  type KnowledgeChunk,
  type KnowledgeDocument,
  type KnowledgeDocumentPreview,
  type KnowledgeEngineSettings,
  type KnowledgeKbBindings,
  type KnowledgeSearchTestInput,
  type KnowledgeSearchTestResult,
  type KnowledgeTocNode,
  type ListAclAuditLogsInput,
  type ListKnowledgeDocumentChunksInput,
  type ListKnowledgeDocumentsInput,
  type MoveKnowledgeDocumentsInput,
  type MoveKnowledgeDocumentsResult,
  type OnnxModelPreset,
  type OnnxRuntimeStatus,
  type ReindexAllInput,
  type ReindexAllResult,
  type RenameKnowledgeDocumentInput,
  type RevokeKbBindingInput,
  type SetBotKbsInput,
  type SetChannelKbPolicyInput,
  type TestEmbeddingInput,
  type UpdateKnowledgeBaseInput,
  type UpdateKnowledgeEngineSettingsInput,
  type UpdateKnowledgeNoteInput,
} from "@crewbot/contracts/knowledge";
import { type DynamicRecord, isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { isAgentMessageRoute } from "@crewbot/contracts/team-protocol/current";
import {
  decodeMessageSelectedKbIds,
  KNOWLEDGE_ROUTES,
  knowledgeDocumentBlobPath,
  withKnowledgeCitations,
} from "@crewbot/contracts/team-protocol/knowledge-v1";
import { decodeTeamProtocolV2Json, type TeamProtocolV2Json } from "@crewbot/contracts/team-protocol/v2";
import { Effect } from "effect";
import type { RemoteFileUpload } from "./file-upload";
import { type TeamApiRequest, TeamRequestError } from "./team-api-requests";

const KNOWLEDGE_BLOB_PATH_RE = /^\/v1\/knowledge\/documents\/[^/]+\/blob$/u;

export interface RemoteKnowledgeBinaryBlob {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly filename: string;
}

/** Downloads a binary knowledge document stream from `GET /v1/knowledge/documents/:docId/blob`. */
export type TeamKnowledgeBlobDownload = (path: string) => Promise<RemoteKnowledgeBinaryBlob>;

function teamCall<A>(operation: () => Promise<A>): Effect.Effect<A, TeamRequestError> {
  return Effect.tryPromise({
    try: operation,
    catch: (cause) => new TeamRequestError({ cause }),
  });
}

function decodeOk(value: unknown): void {
  if (!isDynamicRecord(value) || value.ok !== true) {
    throw new Error("The host returned an invalid knowledge acknowledgement.");
  }
}

function toWireJson(value: unknown): TeamProtocolV2Json {
  return decodeTeamProtocolV2Json(JSON.parse(JSON.stringify(value)));
}

/** True when `path` targets the binary document download route `GET /v1/knowledge/documents/:docId/blob`. */
export function isKnowledgeBinaryBlobPath(path: string): boolean {
  return KNOWLEDGE_BLOB_PATH_RE.test(new URL(path, "http://crewbot.invalid").pathname);
}

/** True when `path` targets the binary document upload route `POST /v1/knowledge/documents/upload`. */
export function isKnowledgeBinaryUploadPath(path: string): boolean {
  return new URL(path, "http://crewbot.invalid").pathname === KNOWLEDGE_ROUTES.uploadDocument;
}

/**
 * Re-attaches validated `selectedKbIds` onto an encoded `POST /v1/agents/:agentId/messages` request
 * payload when the peer supports `knowledge-v1`, strictly preserving `[]` vs omitted `undefined`.
 */
export function attachMessageSelectedKbIds(
  method: string,
  path: string,
  encoded: TeamProtocolV2Json,
  source: unknown,
  enabled: boolean,
): TeamProtocolV2Json {
  if (!enabled || !isAgentMessageRoute(method, path) || !isDynamicRecord(encoded)) return encoded;
  const extra = decodeMessageSelectedKbIds(source);
  if (extra.selectedKbIds === undefined) return encoded;
  return decodeTeamProtocolV2Json({ ...encoded, selectedKbIds: extra.selectedKbIds });
}

function hasRawCitations(wire: DynamicRecord): boolean {
  if (
    Array.isArray(wire.messages) &&
    wire.messages.some((message) => isDynamicRecord(message) && message.citations !== undefined)
  ) {
    return true;
  }
  return (
    isDynamicRecord(wire.references) &&
    Object.values(wire.references).some((message) => isDynamicRecord(message) && message.citations !== undefined)
  );
}

function applyCitationsToContainer(target: DynamicRecord, wire: DynamicRecord): void {
  if (!hasRawCitations(wire)) return;

  const stub: Record<string, TeamProtocolV2Json> = {};
  if (Array.isArray(target.messages)) {
    const entries: TeamProtocolV2Json[] = [];
    for (const message of target.messages) {
      if (isDynamicRecord(message) && isString(message.id)) entries.push({ id: message.id });
    }
    stub.messages = entries;
  }
  if (isDynamicRecord(target.references)) {
    const refEntries: Record<string, TeamProtocolV2Json> = {};
    for (const [key, message] of Object.entries(target.references)) {
      if (isDynamicRecord(message) && isString(message.id)) refEntries[key] = { id: message.id };
    }
    stub.references = refEntries;
  }

  const attached = withKnowledgeCitations(stub, wire);
  if (!isDynamicRecord(attached)) return;

  const byId = new Map<string, TeamProtocolV2Json>();
  const collect = (item: unknown) => {
    if (isDynamicRecord(item) && isString(item.id) && item.citations !== undefined) {
      byId.set(item.id, decodeTeamProtocolV2Json(item.citations));
    }
  };
  if (Array.isArray(attached.messages)) attached.messages.forEach(collect);
  if (isDynamicRecord(attached.references)) Object.values(attached.references).forEach(collect);
  if (byId.size === 0) return;

  const assign = (message: unknown) => {
    if (!isDynamicRecord(message) || !isString(message.id)) return;
    const citations = byId.get(message.id);
    if (citations !== undefined) Object.assign(message, { citations });
  };
  if (Array.isArray(target.messages)) target.messages.forEach(assign);
  if (isDynamicRecord(target.references)) Object.values(target.references).forEach(assign);
}

/**
 * Re-attaches validated `citations` arrays from a raw wire payload onto a decoded conversation
 * response or event frame for peers advertising `knowledge-v1`. Handles top-level pages
 * (`{ messages, references }`), event snapshots (`{ snapshot: { messages, references } }`), and
 * single-message payloads (`{ message }`).
 */
export function attachConversationKnowledgeCitations<T>(decoded: T, wire: unknown, enabled: boolean): T {
  if (!enabled || !isDynamicRecord(decoded) || !isDynamicRecord(wire)) return decoded;

  if (Array.isArray(wire.messages) || isDynamicRecord(wire.references)) {
    applyCitationsToContainer(decoded, wire);
    return decoded;
  }

  if (isDynamicRecord(decoded.snapshot) && isDynamicRecord(wire.snapshot)) {
    applyCitationsToContainer(decoded.snapshot, wire.snapshot);
    return decoded;
  }

  if (isDynamicRecord(decoded.page) && isDynamicRecord(wire.page)) {
    applyCitationsToContainer(decoded.page, wire.page);
    return decoded;
  }

  if (isDynamicRecord(decoded.message) && isDynamicRecord(wire.message) && wire.message.citations !== undefined) {
    applyCitationsToContainer({ messages: [decoded.message] }, { messages: [wire.message] });
  }

  return decoded;
}

export const listKnowledgeBases = Effect.fn("TeamClient.listKnowledgeBases")(function* (
  request: TeamApiRequest,
): Effect.fn.Return<KnowledgeBase[], TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.listBases, decodeKnowledgeBases, {}));
});

export const createKnowledgeBase = Effect.fn("TeamClient.createKnowledgeBase")(function* (
  request: TeamApiRequest,
  input: CreateKnowledgeBaseInput,
): Effect.fn.Return<KnowledgeBase, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.createBase, decodeKnowledgeBase, toWireJson(input)));
});

export const updateKnowledgeBase = Effect.fn("TeamClient.updateKnowledgeBase")(function* (
  request: TeamApiRequest,
  input: UpdateKnowledgeBaseInput,
): Effect.fn.Return<KnowledgeBase, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.updateBase, decodeKnowledgeBase, toWireJson(input)));
});

export const deleteKnowledgeBase = Effect.fn("TeamClient.deleteKnowledgeBase")(function* (
  request: TeamApiRequest,
  kbId: string,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.deleteBase, decodeOk, { kbId }));
});

export const listKnowledgeDocuments = Effect.fn("TeamClient.listKnowledgeDocuments")(function* (
  request: TeamApiRequest,
  input: ListKnowledgeDocumentsInput,
): Effect.fn.Return<KnowledgeDocument[], TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.listDocuments, decodeKnowledgeDocuments, toWireJson(input)),
  );
});

export const createKnowledgeFolder = Effect.fn("TeamClient.createKnowledgeFolder")(function* (
  request: TeamApiRequest,
  input: CreateKnowledgeFolderInput,
): Effect.fn.Return<KnowledgeDocument, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.createFolder, decodeKnowledgeDocument, toWireJson(input)),
  );
});

export const createKnowledgeNote = Effect.fn("TeamClient.createKnowledgeNote")(function* (
  request: TeamApiRequest,
  input: CreateKnowledgeNoteInput,
): Effect.fn.Return<KnowledgeDocument, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.createNote, decodeKnowledgeDocument, toWireJson(input)),
  );
});

export const updateKnowledgeNote = Effect.fn("TeamClient.updateKnowledgeNote")(function* (
  request: TeamApiRequest,
  input: UpdateKnowledgeNoteInput,
): Effect.fn.Return<KnowledgeDocument, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.updateNote, decodeKnowledgeDocument, toWireJson(input)),
  );
});

export const moveKnowledgeDocuments = Effect.fn("TeamClient.moveKnowledgeDocuments")(function* (
  request: TeamApiRequest,
  input: MoveKnowledgeDocumentsInput,
): Effect.fn.Return<MoveKnowledgeDocumentsResult, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.moveDocuments, decodeMoveKnowledgeDocumentsResult, toWireJson(input)),
  );
});

export const renameKnowledgeDocument = Effect.fn("TeamClient.renameKnowledgeDocument")(function* (
  request: TeamApiRequest,
  input: RenameKnowledgeDocumentInput,
): Effect.fn.Return<KnowledgeDocument, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.renameDocument, decodeKnowledgeDocument, toWireJson(input)),
  );
});

export const deleteKnowledgeDocument = Effect.fn("TeamClient.deleteKnowledgeDocument")(function* (
  request: TeamApiRequest,
  docId: string,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.deleteDocument, decodeOk, { docId }));
});

export const rebuildKnowledgeDocument = Effect.fn("TeamClient.rebuildKnowledgeDocument")(function* (
  request: TeamApiRequest,
  docId: string,
): Effect.fn.Return<KnowledgeDocument, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.rebuildDocument, decodeKnowledgeDocument, { docId }));
});

export const refreshKnowledgeDocument = Effect.fn("TeamClient.refreshKnowledgeDocument")(function* (
  request: TeamApiRequest,
  docId: string,
): Effect.fn.Return<KnowledgeDocument, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.refreshDocument, decodeKnowledgeDocument, { docId }));
});

export const previewKnowledgeDocument = Effect.fn("TeamClient.previewKnowledgeDocument")(function* (
  request: TeamApiRequest,
  docId: string,
): Effect.fn.Return<KnowledgeDocumentPreview, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.previewDocument, decodeKnowledgeDocumentPreview, { docId }),
  );
});

export const listKnowledgeDocumentChunks = Effect.fn("TeamClient.listKnowledgeDocumentChunks")(function* (
  request: TeamApiRequest,
  input: ListKnowledgeDocumentChunksInput,
): Effect.fn.Return<KnowledgeChunk[], TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.listDocumentChunks, decodeKnowledgeChunks, toWireJson(input)),
  );
});

export const getKnowledgeDocumentToc = Effect.fn("TeamClient.getKnowledgeDocumentToc")(function* (
  request: TeamApiRequest,
  docId: string,
): Effect.fn.Return<KnowledgeTocNode[], TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.getDocumentToc, decodeKnowledgeTocNodes, { docId }));
});

export const getKnowledgeDocumentBlobInfo = Effect.fn("TeamClient.getKnowledgeDocumentBlobInfo")(function* (
  request: TeamApiRequest,
  docId: string,
): Effect.fn.Return<KnowledgeBlobInfo, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.getDocumentBlobInfo, decodeKnowledgeBlobInfo, { docId }),
  );
});

/** Uploads a binary document into a remote knowledge base (`POST /v1/knowledge/documents/upload`, <= 50 MB). */
export const uploadKnowledgeDocument = Effect.fn("TeamClient.uploadKnowledgeDocument")(function* (
  request: TeamApiRequest,
  input: { kbId: string; folderPath?: string | null; upload: RemoteFileUpload },
): Effect.fn.Return<KnowledgeDocument, TeamRequestError> {
  const query = new URLSearchParams({
    kbId: input.kbId,
    filename: input.upload.name,
  });
  if (input.folderPath) {
    query.set("folderPath", input.folderPath);
  }
  const upload: RemoteFileUpload = {
    ...input.upload,
    maxBytes: input.upload.maxBytes ?? KNOWLEDGE_MAX_FILE_BYTES,
  };
  return yield* teamCall(() =>
    request("POST", `${KNOWLEDGE_ROUTES.uploadDocument}?${query}`, decodeKnowledgeDocument, undefined, upload),
  );
});

/** Streams raw binary bytes for a knowledge document (`GET /v1/knowledge/documents/:docId/blob`). */
export const downloadKnowledgeDocumentBlob = Effect.fn("TeamClient.downloadKnowledgeDocumentBlob")(function* (
  download: TeamKnowledgeBlobDownload,
  docId: string,
): Effect.fn.Return<RemoteKnowledgeBinaryBlob, TeamRequestError> {
  return yield* teamCall(() => download(knowledgeDocumentBlobPath(docId)));
});

export const searchKnowledgeTest = Effect.fn("TeamClient.searchKnowledgeTest")(function* (
  request: TeamApiRequest,
  input: KnowledgeSearchTestInput,
): Effect.fn.Return<KnowledgeSearchTestResult, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.searchTest, decodeKnowledgeSearchTestResult, toWireJson(input)),
  );
});

export const getKnowledgeEngineSettings = Effect.fn("TeamClient.getKnowledgeEngineSettings")(function* (
  request: TeamApiRequest,
): Effect.fn.Return<KnowledgeEngineSettings, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.getEngineSettings, decodeKnowledgeEngineSettings, {}));
});

export const updateKnowledgeEngineSettings = Effect.fn("TeamClient.updateKnowledgeEngineSettings")(function* (
  request: TeamApiRequest,
  input: UpdateKnowledgeEngineSettingsInput,
): Effect.fn.Return<KnowledgeEngineSettings, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.updateEngineSettings, decodeKnowledgeEngineSettings, toWireJson(input)),
  );
});

export const testKnowledgeEmbedding = Effect.fn("TeamClient.testKnowledgeEmbedding")(function* (
  request: TeamApiRequest,
  input?: TestEmbeddingInput,
): Effect.fn.Return<EmbeddingProbeResult, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.testEmbedding, decodeEmbeddingProbeResult, toWireJson(input ?? {})),
  );
});

export const reindexAllKnowledge = Effect.fn("TeamClient.reindexAllKnowledge")(function* (
  request: TeamApiRequest,
  input?: ReindexAllInput,
): Effect.fn.Return<ReindexAllResult, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.reindexAll, decodeReindexAllResult, toWireJson(input ?? {})),
  );
});

export const listOnnxPresets = Effect.fn("TeamClient.listOnnxPresets")(function* (
  request: TeamApiRequest,
): Effect.fn.Return<OnnxModelPreset[], TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.listOnnxPresets, decodeOnnxModelPresets, {}));
});

export const getOnnxStatus = Effect.fn("TeamClient.getOnnxStatus")(function* (
  request: TeamApiRequest,
): Effect.fn.Return<OnnxRuntimeStatus, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.getOnnxStatus, decodeOnnxRuntimeStatus, {}));
});

export const downloadOnnxModel = Effect.fn("TeamClient.downloadOnnxModel")(function* (
  request: TeamApiRequest,
  input: DownloadOnnxModelInput,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.downloadOnnxModel, decodeOk, toWireJson(input)));
});

export const cancelOnnxDownload = Effect.fn("TeamClient.cancelOnnxDownload")(function* (
  request: TeamApiRequest,
  modelId: string,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.cancelOnnxDownload, decodeOk, { modelId }));
});

export const deleteOnnxModel = Effect.fn("TeamClient.deleteOnnxModel")(function* (
  request: TeamApiRequest,
  modelId: string,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.deleteOnnxModel, decodeOk, { modelId }));
});

export const getBotKnowledgeBases = Effect.fn("TeamClient.getBotKnowledgeBases")(function* (
  request: TeamApiRequest,
  botId: string,
): Effect.fn.Return<BotKbAcl[], TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.getBotKbs, decodeBotKbAclEntries, { botId }));
});

export const setBotKnowledgeBases = Effect.fn("TeamClient.setBotKnowledgeBases")(function* (
  request: TeamApiRequest,
  input: SetBotKbsInput,
): Effect.fn.Return<BotKbAcl[], TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.setBotKbs, decodeBotKbAclEntries, toWireJson(input)));
});

export const listChannelKnowledgePolicies = Effect.fn("TeamClient.listChannelKnowledgePolicies")(function* (
  request: TeamApiRequest,
): Effect.fn.Return<ChannelKbPolicy[], TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.listChannelPolicies, decodeChannelKbPolicies, {}));
});

export const setChannelKnowledgePolicy = Effect.fn("TeamClient.setChannelKnowledgePolicy")(function* (
  request: TeamApiRequest,
  input: SetChannelKbPolicyInput,
): Effect.fn.Return<ChannelKbPolicy, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.setChannelPolicy, decodeChannelKbPolicy, toWireJson(input)),
  );
});

export const getKnowledgeBaseBindings = Effect.fn("TeamClient.getKnowledgeBaseBindings")(function* (
  request: TeamApiRequest,
  kbId: string,
): Effect.fn.Return<KnowledgeKbBindings, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.getKbBindings, decodeKnowledgeKbBindings, { kbId }));
});

export const revokeKnowledgeBaseBinding = Effect.fn("TeamClient.revokeKnowledgeBaseBinding")(function* (
  request: TeamApiRequest,
  input: RevokeKbBindingInput,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("POST", KNOWLEDGE_ROUTES.revokeKbBinding, decodeOk, toWireJson(input)));
});

export const listKnowledgeAuditLogs = Effect.fn("TeamClient.listKnowledgeAuditLogs")(function* (
  request: TeamApiRequest,
  input?: ListAclAuditLogsInput,
): Effect.fn.Return<AclAuditEntry[], TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", KNOWLEDGE_ROUTES.listAuditLogs, decodeAclAuditLogEntries, toWireJson(input ?? {})),
  );
});
