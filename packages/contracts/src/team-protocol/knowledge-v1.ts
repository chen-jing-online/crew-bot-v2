// Frozen optional knowledge-v1 wire contract.
//
// Exposes local knowledge base management, folder/document/note CRUD, cross-base moves, hybrid
// hit-testing, engine/ONNX controls, ACL/audit queries, per-turn `selectedKbIds` (preserving `[]`
// as explicit turn cancellation vs absent default policy), and `ConversationMessage.citations` to
// protocol 9 peers (desktop remote clients, web client, and phone PWA). Binary upload and blob
// streaming endpoints live beside these JSON routes in `route-knowledge.ts`.
import { isIdentifier } from "../ipc-bounded-values";
import {
  isKnowledgeCitationArray,
  KNOWLEDGE_ACL_AUDIT_EVENT_TYPES,
  KNOWLEDGE_CHANNEL_POLICY_MODES,
  KNOWLEDGE_CHANNEL_TYPES,
  KNOWLEDGE_DOC_ORIGINS,
  KNOWLEDGE_DOC_STATUSES,
  KNOWLEDGE_EMBEDDING_MODES,
  KNOWLEDGE_LIMITS,
  KNOWLEDGE_OCR_MODES,
  KNOWLEDGE_ONNX_POOLINGS,
  KNOWLEDGE_RERANK_MODES,
  KNOWLEDGE_SOURCE_KINDS,
  KNOWLEDGE_SOURCE_STATUSES,
  type KnowledgeCitation,
} from "../knowledge";
import {
  decodeKbBuilderCancelResult,
  decodeKbBuilderSendResult,
  decodeKbBuildRun,
  decodeKbBuildRunDetail,
  decodeKbEnvironmentReport,
  decodeKbScanResult,
  decodeKbSmokeVerifyResult,
  decodeKbUndoBuildRunResult,
  parseApplyBuildPlanInput,
  parseKbBuilderCancelInput,
  parseKbBuilderSendInput,
  parseKbBuildRunIdInput,
  parseKbInspectEnvInput,
  parseKbScanSourceInput,
  parseKbSmokeVerifyInput,
} from "../knowledge-builder";
import { isDynamicRecord, isString } from "../runtime-values";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  count,
  empty,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";
import { decodeTeamProtocolV2Json, TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES } from "./v2";
import type { TeamProtocolV7BaseJsonObject, TeamProtocolV7BaseJsonValue } from "./v7-base";

export const KNOWLEDGE_CAPABILITY = "knowledge-v1";
export const KNOWLEDGE_BUILDER_CAPABILITY = "knowledge-builder-v1";

export const KNOWLEDGE_ROUTES = {
  listBases: "/v1/knowledge/bases/list",
  createBase: "/v1/knowledge/bases/create",
  updateBase: "/v1/knowledge/bases/update",
  deleteBase: "/v1/knowledge/bases/delete",

  listDocuments: "/v1/knowledge/documents/list",
  createFolder: "/v1/knowledge/folders/create",
  createNote: "/v1/knowledge/notes/create",
  updateNote: "/v1/knowledge/notes/update",
  moveDocuments: "/v1/knowledge/documents/move",
  renameDocument: "/v1/knowledge/documents/rename",
  deleteDocument: "/v1/knowledge/documents/delete",
  rebuildDocument: "/v1/knowledge/documents/rebuild",
  refreshDocument: "/v1/knowledge/documents/refresh",
  previewDocument: "/v1/knowledge/documents/preview",
  listDocumentChunks: "/v1/knowledge/documents/chunks",
  getDocumentToc: "/v1/knowledge/documents/toc",
  getDocumentBlobInfo: "/v1/knowledge/documents/blob-info",

  /** Binary upload endpoint handled outside JSON admin codecs (`POST`, <= 50 MB). */
  uploadDocument: "/v1/knowledge/documents/upload",
  /** Binary download/preview prefix (`GET /v1/knowledge/documents/:docId/blob`). */
  documentBlobPrefix: "/v1/knowledge/documents/",

  searchTest: "/v1/knowledge/search/test",

  getEngineSettings: "/v1/knowledge/engine/get",
  updateEngineSettings: "/v1/knowledge/engine/update",
  testEmbedding: "/v1/knowledge/engine/test-embedding",
  reindexAll: "/v1/knowledge/engine/reindex-all",

  listOnnxPresets: "/v1/knowledge/onnx/presets",
  getOnnxStatus: "/v1/knowledge/onnx/status",
  downloadOnnxModel: "/v1/knowledge/onnx/download",
  cancelOnnxDownload: "/v1/knowledge/onnx/cancel",
  deleteOnnxModel: "/v1/knowledge/onnx/delete",

  getBotKbs: "/v1/knowledge/acl/bot/get",
  setBotKbs: "/v1/knowledge/acl/bot/set",
  listChannelPolicies: "/v1/knowledge/acl/channels/list",
  setChannelPolicy: "/v1/knowledge/acl/channels/set",
  getKbBindings: "/v1/knowledge/acl/bindings/get",
  revokeKbBinding: "/v1/knowledge/acl/bindings/revoke",
  listAuditLogs: "/v1/knowledge/acl/audit/list",

  builderSend: "/v1/knowledge/builder/send",
  builderCancel: "/v1/knowledge/builder/cancel",
  scanSource: "/v1/knowledge/builder/scan",
  inspectEnv: "/v1/knowledge/builder/env",
  applyBuildPlan: "/v1/knowledge/builder/apply",
  getBuildRun: "/v1/knowledge/builder/runs/get",
  resumeBuildRun: "/v1/knowledge/builder/runs/resume",
  cancelBuildRun: "/v1/knowledge/builder/runs/cancel",
  undoBuildRun: "/v1/knowledge/builder/runs/undo",
  verifyBuild: "/v1/knowledge/builder/verify",
} as const;

export function knowledgeDocumentBlobPath(docId: string): string {
  return `/v1/knowledge/documents/${encodeURIComponent(docId)}/blob`;
}

const KNOWLEDGE_BLOB_PATH_RE = /^\/v1\/knowledge\/documents\/[^/]+\/blob$/u;

export function isKnowledgeBlobRoute(path: string): boolean {
  return KNOWLEDGE_BLOB_PATH_RE.test(new URL(path, "http://crewbot.invalid").pathname);
}

export function isKnowledgeUploadRoute(path: string): boolean {
  return new URL(path, "http://crewbot.invalid").pathname === KNOWLEDGE_ROUTES.uploadDocument;
}

const finiteNumber: AdminDecoder = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Invalid knowledge number.");
  return value;
};

const KNOWLEDGE_BUILDER_WIRE_JSON_BUDGET = Math.floor(TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES * 0.75);
const TEXT_ENCODER = new TextEncoder();

function builderWireJson<T>(decode: (value: unknown) => T): AdminDecoder {
  return (value) => {
    const parsed = decode(value);
    const encoded = JSON.stringify(parsed);
    if (encoded === undefined) throw new Error("Invalid knowledge builder JSON payload.");
    if (TEXT_ENCODER.encode(encoded).byteLength > KNOWLEDGE_BUILDER_WIRE_JSON_BUDGET) {
      throw new Error("Knowledge builder payload exceeds WebRTC frame budget.");
    }
    return decodeTeamProtocolV2Json(JSON.parse(encoded));
  };
}

const okResponse = fields({ ok: boolean });
const kbIdReq = fields({ kbId: identifier });
const docIdReq = fields({ docId: identifier });
const botIdReq = fields({ botId: identifier });
const modelIdReq = fields({ modelId: string(KNOWLEDGE_LIMITS.modelName) });

const embeddingMode = oneOf(...KNOWLEDGE_EMBEDDING_MODES);
const rerankMode = oneOf(...KNOWLEDGE_RERANK_MODES);
const ocrMode = oneOf(...KNOWLEDGE_OCR_MODES);
const docOrigin = oneOf(...KNOWLEDGE_DOC_ORIGINS);
const sourceKind = oneOf(...KNOWLEDGE_SOURCE_KINDS);
const sourceStatus = oneOf(...KNOWLEDGE_SOURCE_STATUSES);
const docStatus = oneOf(...KNOWLEDGE_DOC_STATUSES);
const channelType = oneOf(...KNOWLEDGE_CHANNEL_TYPES);
const channelPolicyMode = oneOf(...KNOWLEDGE_CHANNEL_POLICY_MODES);
const auditEventType = oneOf(...KNOWLEDGE_ACL_AUDIT_EVENT_TYPES);
const onnxPooling = oneOf(...KNOWLEDGE_ONNX_POOLINGS);

const knowledgeBase = fields({
  id: identifier,
  name: string(KNOWLEDGE_LIMITS.baseName),
  description: string(KNOWLEDGE_LIMITS.description),
  iconName: string(KNOWLEDGE_LIMITS.iconName),
  iconUrl: string(KNOWLEDGE_LIMITS.iconUrl),
  defaultOpen: boolean,
  maxDocuments: count,
  embeddingMode,
  embeddingModel: nullable(string(KNOWLEDGE_LIMITS.modelName)),
  embeddingDim: nullable(count),
  chunkSize: count,
  chunkOverlap: count,
  docCount: count,
  createdAt: finiteNumber,
  updatedAt: finiteNumber,
});

const knowledgeDocument = fields({
  id: identifier,
  kbId: identifier,
  path: string(KNOWLEDGE_LIMITS.path),
  filename: string(KNOWLEDGE_LIMITS.filename),
  title: string(KNOWLEDGE_LIMITS.docTitle),
  isDir: boolean,
  origin: docOrigin,
  userEdited: boolean,
  sourceKind,
  sourcePath: nullable(string(KNOWLEDGE_LIMITS.path)),
  sourceStatus,
  blobRelPath: string(KNOWLEDGE_LIMITS.path),
  mimeType: string(KNOWLEDGE_LIMITS.mimeType),
  contentHash: string(KNOWLEDGE_LIMITS.hash),
  byteSize: count,
  totalPages: nullable(count),
  noTextPages: count,
  status: docStatus,
  progress: count,
  chunkCount: count,
  errorMessage: nullable(string(KNOWLEDGE_LIMITS.errorMessage)),
  createdAt: finiteNumber,
  updatedAt: finiteNumber,
});

const knowledgeTocNode = fields({
  id: identifier,
  docId: identifier,
  kbId: identifier,
  parentId: nullable(identifier),
  level: count,
  title: string(KNOWLEDGE_LIMITS.docTitle),
  headingPath: string(KNOWLEDGE_LIMITS.headingPath),
  startPage: nullable(count),
  endPage: nullable(count),
  startChunk: count,
  endChunk: count,
  sortOrder: count,
});

const knowledgeChunk = fields(
  {
    id: identifier,
    kbId: identifier,
    docId: identifier,
    chunkIndex: count,
    headingPath: string(KNOWLEDGE_LIMITS.headingPath),
    pageStart: nullable(count),
    pageEnd: nullable(count),
    bboxJson: nullable(string(KNOWLEDGE_LIMITS.detailJson)),
    content: string(KNOWLEDGE_LIMITS.content),
    tokenCount: count,
    createdAt: finiteNumber,
  },
  {
    ftsRowid: count,
    contextPrefix: nullable(string(KNOWLEDGE_LIMITS.contextPrefix)),
    hasEmbedding: boolean,
  },
);

const knowledgeSearchHit = fields({
  chunkId: identifier,
  kbId: identifier,
  kbName: string(KNOWLEDGE_LIMITS.baseName),
  docId: identifier,
  docTitle: string(KNOWLEDGE_LIMITS.docTitle),
  docPath: string(KNOWLEDGE_LIMITS.path),
  origin: docOrigin,
  headingPath: string(KNOWLEDGE_LIMITS.headingPath),
  pageStart: nullable(count),
  pageEnd: nullable(count),
  score: finiteNumber,
  ftsScore: nullable(finiteNumber),
  vectorScore: nullable(finiteNumber),
  rrfScore: nullable(finiteNumber),
  rerankScore: nullable(finiteNumber),
  snippet: string(KNOWLEDGE_LIMITS.snippet),
});

const knowledgeSearchTestResult = fields({
  query: string(KNOWLEDGE_LIMITS.searchQuery),
  hits: list(knowledgeSearchHit, KNOWLEDGE_LIMITS.searchHits),
  usedVector: boolean,
  usedRerank: boolean,
  rerankFallbackWarning: nullable(string(KNOWLEDGE_LIMITS.errorMessage)),
  latencyMs: finiteNumber,
});

const knowledgeBlobInfo = fields({
  docId: identifier,
  kbId: identifier,
  path: string(KNOWLEDGE_LIMITS.path),
  filename: string(KNOWLEDGE_LIMITS.filename),
  title: string(KNOWLEDGE_LIMITS.docTitle),
  mimeType: string(KNOWLEDGE_LIMITS.mimeType),
  byteSize: count,
  blobRelPath: string(KNOWLEDGE_LIMITS.path),
  contentHash: string(KNOWLEDGE_LIMITS.hash),
  totalPages: nullable(count),
  noTextPages: count,
  status: docStatus,
});

const knowledgeDocumentPreview = fields({
  docId: identifier,
  kbId: identifier,
  path: string(KNOWLEDGE_LIMITS.path),
  filename: string(KNOWLEDGE_LIMITS.filename),
  title: string(KNOWLEDGE_LIMITS.docTitle),
  mimeType: string(KNOWLEDGE_LIMITS.mimeType),
  editable: boolean,
  text: string(KNOWLEDGE_LIMITS.noteBytes),
  truncated: boolean,
});

const knowledgeEngineSettings = fields({
  embeddingMode,
  remoteEmbeddingBaseUrl: string(KNOWLEDGE_LIMITS.url),
  hasRemoteEmbeddingApiKey: boolean,
  remoteEmbeddingModel: string(KNOWLEDGE_LIMITS.modelName),
  localOnnxModelId: string(KNOWLEDGE_LIMITS.modelName),
  localOnnxCustomMirrorUrl: string(KNOWLEDGE_LIMITS.url),
  rerankMode,
  rerankBaseUrl: string(KNOWLEDGE_LIMITS.url),
  hasRerankApiKey: boolean,
  rerankModel: string(KNOWLEDGE_LIMITS.modelName),
  rerankTimeoutMs: count,
  ocrMode,
  ocrBaseUrl: string(KNOWLEDGE_LIMITS.url),
  hasOcrApiKey: boolean,
  ocrModel: string(KNOWLEDGE_LIMITS.modelName),
  ocrTimeoutMs: count,
  defaultChunkSize: count,
  defaultChunkOverlap: count,
  updatedAt: finiteNumber,
});

const onnxModelPreset = fields({
  id: string(KNOWLEDGE_LIMITS.modelName),
  name: string(KNOWLEDGE_LIMITS.baseName),
  repoId: string(KNOWLEDGE_LIMITS.modelName),
  modelscopeRepoId: string(KNOWLEDGE_LIMITS.modelName),
  dim: count,
  maxTokens: count,
  approxSizeMb: finiteNumber,
  license: string(64),
  recommended: boolean,
  pooling: onnxPooling,
  queryPrefix: string(64),
  passagePrefix: string(64),
  languages: list(string(32), 32),
  description: string(KNOWLEDGE_LIMITS.description),
  installed: boolean,
});

const onnxRuntimeStatus = fields({
  runtimeInstalled: boolean,
  runtimeVersion: nullable(string(64)),
  activeModelId: string(KNOWLEDGE_LIMITS.modelName),
  downloadedModelIds: list(string(KNOWLEDGE_LIMITS.modelName), KNOWLEDGE_LIMITS.presets),
  downloadingModelId: nullable(string(KNOWLEDGE_LIMITS.modelName)),
  presets: list(onnxModelPreset, KNOWLEDGE_LIMITS.presets),
});

const embeddingProbeResult = fields(
  {
    ok: boolean,
    backend: embeddingMode,
    model: nullable(string(KNOWLEDGE_LIMITS.modelName)),
    dim: nullable(count),
    latencyMs: finiteNumber,
  },
  {
    error: nullable(string(KNOWLEDGE_LIMITS.errorMessage)),
  },
);

const reindexAllResult = fields({
  queuedCount: count,
  docIds: list(identifier, KNOWLEDGE_LIMITS.documents),
});

const moveDocumentsResult = fields({
  moved: list(knowledgeDocument, KNOWLEDGE_LIMITS.documents),
  reindexedDocIds: list(identifier, KNOWLEDGE_LIMITS.documents),
});

const botKbAcl = fields({
  botId: identifier,
  kbId: identifier,
  permBits: count,
  grantedBy: string(128),
  createdAt: finiteNumber,
});

const channelKbPolicy = fields({
  channelId: string(256),
  channelType,
  displayName: string(KNOWLEDGE_LIMITS.docTitle),
  policyMode: channelPolicyMode,
  kbIds: list(identifier, KNOWLEDGE_LIMITS.bases),
  updatedAt: finiteNumber,
});

const aclAuditEntry = fields({
  id: identifier,
  eventType: auditEventType,
  actor: string(256),
  botId: nullable(identifier),
  channelId: nullable(string(256)),
  kbId: nullable(identifier),
  detailJson: string(KNOWLEDGE_LIMITS.detailJson),
  createdAt: finiteNumber,
});

const kbBindings = fields({
  kbId: identifier,
  bots: list(botKbAcl, KNOWLEDGE_LIMITS.bindings),
  channels: list(channelKbPolicy, KNOWLEDGE_LIMITS.bindings),
});

export const KNOWLEDGE_UPLOAD_CODEC: OptionalRouteCodec = adminRoute(empty, knowledgeDocument);
export const KNOWLEDGE_BLOB_CODEC: OptionalRouteCodec = adminRoute(empty, empty);

export const KNOWLEDGE_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [KNOWLEDGE_ROUTES.listBases, adminRoute(empty, list(knowledgeBase, KNOWLEDGE_LIMITS.bases))],
  [
    KNOWLEDGE_ROUTES.createBase,
    adminRoute(
      fields(
        { name: string(KNOWLEDGE_LIMITS.baseName) },
        {
          description: string(KNOWLEDGE_LIMITS.description),
          iconName: string(KNOWLEDGE_LIMITS.iconName),
          iconUrl: string(KNOWLEDGE_LIMITS.iconUrl),
          defaultOpen: boolean,
          maxDocuments: count,
          embeddingMode,
          embeddingModel: nullable(string(KNOWLEDGE_LIMITS.modelName)),
          chunkSize: count,
          chunkOverlap: count,
        },
      ),
      knowledgeBase,
    ),
  ],
  [
    KNOWLEDGE_ROUTES.updateBase,
    adminRoute(
      fields(
        { kbId: identifier },
        {
          name: string(KNOWLEDGE_LIMITS.baseName),
          description: string(KNOWLEDGE_LIMITS.description),
          iconName: string(KNOWLEDGE_LIMITS.iconName),
          iconUrl: string(KNOWLEDGE_LIMITS.iconUrl),
          defaultOpen: boolean,
          maxDocuments: count,
          embeddingMode,
          embeddingModel: nullable(string(KNOWLEDGE_LIMITS.modelName)),
          chunkSize: count,
          chunkOverlap: count,
        },
      ),
      knowledgeBase,
    ),
  ],
  [KNOWLEDGE_ROUTES.deleteBase, adminRoute(kbIdReq, okResponse)],

  [
    KNOWLEDGE_ROUTES.listDocuments,
    adminRoute(
      fields({ kbId: identifier }, { prefix: nullable(string(KNOWLEDGE_LIMITS.path)) }),
      list(knowledgeDocument, KNOWLEDGE_LIMITS.documents),
    ),
  ],
  [
    KNOWLEDGE_ROUTES.createFolder,
    adminRoute(fields({ kbId: identifier, path: string(KNOWLEDGE_LIMITS.path) }), knowledgeDocument),
  ],
  [
    KNOWLEDGE_ROUTES.createNote,
    adminRoute(
      fields(
        {
          kbId: identifier,
          title: string(KNOWLEDGE_LIMITS.docTitle),
          content: string(KNOWLEDGE_LIMITS.noteBytes),
        },
        {
          folderPath: nullable(string(KNOWLEDGE_LIMITS.path)),
          format: oneOf("md", "txt"),
          origin: docOrigin,
        },
      ),
      knowledgeDocument,
    ),
  ],
  [
    KNOWLEDGE_ROUTES.updateNote,
    adminRoute(
      fields(
        { docId: identifier, content: string(KNOWLEDGE_LIMITS.noteBytes) },
        { title: string(KNOWLEDGE_LIMITS.docTitle) },
      ),
      knowledgeDocument,
    ),
  ],
  [
    KNOWLEDGE_ROUTES.moveDocuments,
    adminRoute(
      fields(
        {
          docIds: list(identifier, KNOWLEDGE_LIMITS.moveBatch),
          targetFolderPath: string(KNOWLEDGE_LIMITS.path),
        },
        { targetKbId: identifier },
      ),
      moveDocumentsResult,
    ),
  ],
  [
    KNOWLEDGE_ROUTES.renameDocument,
    adminRoute(fields({ docId: identifier, newName: string(KNOWLEDGE_LIMITS.docTitle) }), knowledgeDocument),
  ],
  [KNOWLEDGE_ROUTES.deleteDocument, adminRoute(docIdReq, okResponse)],
  [KNOWLEDGE_ROUTES.rebuildDocument, adminRoute(docIdReq, knowledgeDocument)],
  [KNOWLEDGE_ROUTES.refreshDocument, adminRoute(docIdReq, knowledgeDocument)],
  [KNOWLEDGE_ROUTES.previewDocument, adminRoute(docIdReq, knowledgeDocumentPreview)],
  [
    KNOWLEDGE_ROUTES.listDocumentChunks,
    adminRoute(
      fields({ docId: identifier }, { offset: count, limit: count }),
      list(knowledgeChunk, KNOWLEDGE_LIMITS.chunksPerDoc),
    ),
  ],
  [KNOWLEDGE_ROUTES.getDocumentToc, adminRoute(docIdReq, list(knowledgeTocNode, KNOWLEDGE_LIMITS.tocNodesPerDoc))],
  [KNOWLEDGE_ROUTES.getDocumentBlobInfo, adminRoute(docIdReq, knowledgeBlobInfo)],

  [
    KNOWLEDGE_ROUTES.searchTest,
    adminRoute(
      fields(
        { query: string(KNOWLEDGE_LIMITS.searchQuery) },
        {
          kbIds: list(identifier, KNOWLEDGE_LIMITS.bases),
          docIds: list(identifier, KNOWLEDGE_LIMITS.documents),
          topK: count,
        },
      ),
      knowledgeSearchTestResult,
    ),
  ],

  [KNOWLEDGE_ROUTES.getEngineSettings, adminRoute(empty, knowledgeEngineSettings)],
  [
    KNOWLEDGE_ROUTES.updateEngineSettings,
    adminRoute(
      fields(
        {},
        {
          embeddingMode,
          remoteEmbeddingBaseUrl: string(KNOWLEDGE_LIMITS.url),
          remoteEmbeddingApiKey: nullable(string(KNOWLEDGE_LIMITS.apiKey)),
          remoteEmbeddingModel: string(KNOWLEDGE_LIMITS.modelName),
          localOnnxModelId: string(KNOWLEDGE_LIMITS.modelName),
          localOnnxCustomMirrorUrl: string(KNOWLEDGE_LIMITS.url),
          rerankMode,
          rerankBaseUrl: string(KNOWLEDGE_LIMITS.url),
          rerankApiKey: nullable(string(KNOWLEDGE_LIMITS.apiKey)),
          rerankModel: string(KNOWLEDGE_LIMITS.modelName),
          rerankTimeoutMs: count,
          ocrMode,
          ocrBaseUrl: string(KNOWLEDGE_LIMITS.url),
          ocrApiKey: nullable(string(KNOWLEDGE_LIMITS.apiKey)),
          ocrModel: string(KNOWLEDGE_LIMITS.modelName),
          ocrTimeoutMs: count,
          defaultChunkSize: count,
          defaultChunkOverlap: count,
        },
      ),
      knowledgeEngineSettings,
    ),
  ],
  [
    KNOWLEDGE_ROUTES.testEmbedding,
    adminRoute(
      fields(
        {},
        {
          backend: embeddingMode,
          baseUrl: string(KNOWLEDGE_LIMITS.url),
          apiKey: string(KNOWLEDGE_LIMITS.apiKey),
          model: string(KNOWLEDGE_LIMITS.modelName),
          text: string(KNOWLEDGE_LIMITS.searchQuery),
        },
      ),
      embeddingProbeResult,
    ),
  ],
  [
    KNOWLEDGE_ROUTES.reindexAll,
    adminRoute(
      fields(
        {},
        {
          kbId: identifier,
          embeddingMode,
          embeddingModel: nullable(string(KNOWLEDGE_LIMITS.modelName)),
        },
      ),
      reindexAllResult,
    ),
  ],

  [KNOWLEDGE_ROUTES.listOnnxPresets, adminRoute(empty, list(onnxModelPreset, KNOWLEDGE_LIMITS.presets))],
  [KNOWLEDGE_ROUTES.getOnnxStatus, adminRoute(empty, onnxRuntimeStatus)],
  [
    KNOWLEDGE_ROUTES.downloadOnnxModel,
    adminRoute(
      fields({ modelId: string(KNOWLEDGE_LIMITS.modelName) }, { customMirrorUrl: string(KNOWLEDGE_LIMITS.url) }),
      onnxRuntimeStatus,
    ),
  ],
  [KNOWLEDGE_ROUTES.cancelOnnxDownload, adminRoute(modelIdReq, okResponse)],
  [KNOWLEDGE_ROUTES.deleteOnnxModel, adminRoute(modelIdReq, okResponse)],

  [KNOWLEDGE_ROUTES.getBotKbs, adminRoute(botIdReq, list(botKbAcl, KNOWLEDGE_LIMITS.bases))],
  [
    KNOWLEDGE_ROUTES.setBotKbs,
    adminRoute(
      fields(
        { botId: identifier, kbIds: list(identifier, KNOWLEDGE_LIMITS.bases) },
        { permBits: count, grantedBy: string(128) },
      ),
      list(botKbAcl, KNOWLEDGE_LIMITS.bases),
    ),
  ],
  [KNOWLEDGE_ROUTES.listChannelPolicies, adminRoute(empty, list(channelKbPolicy, KNOWLEDGE_LIMITS.bindings))],
  [
    KNOWLEDGE_ROUTES.setChannelPolicy,
    adminRoute(
      fields(
        { channelId: string(256), channelType, policyMode: channelPolicyMode },
        { displayName: string(KNOWLEDGE_LIMITS.docTitle), kbIds: list(identifier, KNOWLEDGE_LIMITS.bases) },
      ),
      channelKbPolicy,
    ),
  ],
  [KNOWLEDGE_ROUTES.getKbBindings, adminRoute(kbIdReq, kbBindings)],
  [
    KNOWLEDGE_ROUTES.revokeKbBinding,
    adminRoute(fields({ kbId: identifier, targetKind: oneOf("bot", "channel"), targetId: string(256) }), okResponse),
  ],
  [
    KNOWLEDGE_ROUTES.listAuditLogs,
    adminRoute(
      fields(
        {},
        {
          kbId: identifier,
          botId: identifier,
          channelId: string(256),
          eventType: auditEventType,
          limit: count,
          offset: count,
        },
      ),
      list(aclAuditEntry, KNOWLEDGE_LIMITS.auditLogs),
    ),
  ],

  [
    KNOWLEDGE_ROUTES.builderSend,
    adminRoute(builderWireJson(parseKbBuilderSendInput), builderWireJson(decodeKbBuilderSendResult)),
  ],
  [
    KNOWLEDGE_ROUTES.builderCancel,
    adminRoute(builderWireJson(parseKbBuilderCancelInput), builderWireJson(decodeKbBuilderCancelResult)),
  ],
  [
    KNOWLEDGE_ROUTES.scanSource,
    adminRoute(builderWireJson(parseKbScanSourceInput), builderWireJson(decodeKbScanResult)),
  ],
  [
    KNOWLEDGE_ROUTES.inspectEnv,
    adminRoute(builderWireJson(parseKbInspectEnvInput), builderWireJson(decodeKbEnvironmentReport)),
  ],
  [
    KNOWLEDGE_ROUTES.applyBuildPlan,
    adminRoute(builderWireJson(parseApplyBuildPlanInput), builderWireJson(decodeKbBuildRunDetail)),
  ],
  [
    KNOWLEDGE_ROUTES.getBuildRun,
    adminRoute(builderWireJson(parseKbBuildRunIdInput), builderWireJson(decodeKbBuildRunDetail)),
  ],
  [
    KNOWLEDGE_ROUTES.resumeBuildRun,
    adminRoute(builderWireJson(parseKbBuildRunIdInput), builderWireJson(decodeKbBuildRunDetail)),
  ],
  [
    KNOWLEDGE_ROUTES.cancelBuildRun,
    adminRoute(builderWireJson(parseKbBuildRunIdInput), builderWireJson(decodeKbBuildRun)),
  ],
  [
    KNOWLEDGE_ROUTES.undoBuildRun,
    adminRoute(builderWireJson(parseKbBuildRunIdInput), builderWireJson(decodeKbUndoBuildRunResult)),
  ],
  [
    KNOWLEDGE_ROUTES.verifyBuild,
    adminRoute(builderWireJson(parseKbSmokeVerifyInput), builderWireJson(decodeKbSmokeVerifyResult)),
  ],
]);

/**
 * Reads `selectedKbIds` off a `POST /v1/agents/:agentId/messages` request body.
 * Strictly distinguishes `undefined` (use default policy) from `[]` (explicitly mount zero KBs).
 */
export function decodeMessageSelectedKbIds(source: unknown): { selectedKbIds?: string[] } {
  if (!isDynamicRecord(source) || source.selectedKbIds === undefined) return {};
  if (
    !Array.isArray(source.selectedKbIds) ||
    source.selectedKbIds.length > KNOWLEDGE_LIMITS.bases ||
    !source.selectedKbIds.every(isIdentifier)
  ) {
    throw new Error("Invalid selectedKbIds.");
  }
  return { selectedKbIds: [...source.selectedKbIds] };
}

const CONVERSATION_CITATIONS_WIRE_BUDGET = 1_000_000;

function v1Citation(value: KnowledgeCitation): KnowledgeCitation {
  return {
    index: value.index,
    chunkId: value.chunkId,
    kbId: value.kbId,
    ...(value.kbName === undefined ? {} : { kbName: value.kbName }),
    docId: value.docId,
    docTitle: value.docTitle,
    pageStart: value.pageStart,
    pageEnd: value.pageEnd,
    headingPath: value.headingPath,
    snippet: value.snippet,
  };
}

/**
 * Re-attaches validated `citations` arrays to projected conversation messages/references for peers
 * that advertise `knowledge-v1`, keeping within the per-response wire budget.
 */
export function withKnowledgeCitations(
  projected: TeamProtocolV7BaseJsonValue,
  source: unknown,
): TeamProtocolV7BaseJsonValue {
  if (!isDynamicRecord(projected) || !isDynamicRecord(source)) return projected;
  const fromMessages = Array.isArray(source.messages) ? source.messages : [];
  const fromReferences = isDynamicRecord(source.references) ? Object.values(source.references) : [];

  const candidates: Array<{ id: string; value: TeamProtocolV7BaseJsonValue; size: number }> = [];
  for (const message of [...[...fromMessages].reverse(), ...fromReferences]) {
    if (!isDynamicRecord(message) || message.citations === undefined) continue;
    if (!isKnowledgeCitationArray(message.citations)) throw new Error("Invalid conversation citations.");
    const json = JSON.stringify(message.citations.map(v1Citation));
    if (isString(message.id)) candidates.push({ id: message.id, value: JSON.parse(json), size: json.length });
  }
  if (candidates.length === 0) return projected;

  const values = new Map<string, TeamProtocolV7BaseJsonValue>();
  let used = 0;
  for (const candidate of candidates) {
    if (values.has(candidate.id) || used + candidate.size > CONVERSATION_CITATIONS_WIRE_BUDGET) continue;
    values.set(candidate.id, candidate.value);
    used += candidate.size;
  }

  const attach = (message: TeamProtocolV7BaseJsonValue): TeamProtocolV7BaseJsonValue => {
    if (!isDynamicRecord(message) || !isString(message.id)) return message;
    const citations = values.get(message.id);
    return citations === undefined ? message : { ...message, citations };
  };

  const result: TeamProtocolV7BaseJsonObject = { ...projected };
  if (Array.isArray(result.messages)) result.messages = result.messages.map(attach);
  if (isDynamicRecord(result.references)) {
    result.references = Object.fromEntries(Object.entries(result.references).map(([id, value]) => [id, attach(value)]));
  }
  return result;
}

const MAXIMUM_CITATION_WALK_DEPTH = 12;

function collectKnowledgeCitations(
  value: unknown,
  into: Map<string, KnowledgeCitation[]>,
  budget: { used: number },
  depth: number,
): void {
  if (depth > MAXIMUM_CITATION_WALK_DEPTH) return;
  if (Array.isArray(value)) {
    for (let index = value.length - 1; index >= 0; index -= 1) {
      collectKnowledgeCitations(value[index], into, budget, depth + 1);
    }
    return;
  }
  if (!isDynamicRecord(value)) return;
  if (isString(value.id) && value.citations !== undefined && !into.has(value.id)) {
    if (!isKnowledgeCitationArray(value.citations)) throw new Error("Invalid conversation citations.");
    const sanitized = value.citations.map(v1Citation);
    const size = JSON.stringify(sanitized).length;
    if (budget.used + size <= CONVERSATION_CITATIONS_WIRE_BUDGET) {
      into.set(value.id, sanitized);
      budget.used += size;
    }
  }
  for (const child of Object.values(value)) {
    collectKnowledgeCitations(child, into, budget, depth + 1);
  }
}

function applyKnowledgeCitations(
  value: unknown,
  byMessageId: ReadonlyMap<string, KnowledgeCitation[]>,
  depth: number,
): void {
  if (depth > MAXIMUM_CITATION_WALK_DEPTH) return;
  if (Array.isArray(value)) {
    for (const item of value) applyKnowledgeCitations(item, byMessageId, depth + 1);
    return;
  }
  if (!isDynamicRecord(value)) return;
  if (isString(value.id)) {
    const citations = byMessageId.get(value.id);
    if (citations !== undefined) Object.assign(value, { citations });
  }
  for (const child of Object.values(value)) {
    applyKnowledgeCitations(child, byMessageId, depth + 1);
  }
}

/**
 * Sets validated `citations` arrays on matching conversation messages in `target` from `source`,
 * mutating `target` in place (mirroring `addSkillSuggestionNames`).
 */
export function addKnowledgeCitations(target: unknown, source: unknown): void {
  const byMessageId = new Map<string, KnowledgeCitation[]>();
  collectKnowledgeCitations(source, byMessageId, { used: 0 }, 0);
  if (byMessageId.size > 0) applyKnowledgeCitations(target, byMessageId, 0);
}

/**
 * Re-attaches validated `citations` arrays from `source` onto an already-serialized Team API JSON
 * frame for peers that advertise `knowledge-v1`.
 */
export function withKnowledgeCitationsFrame(encoded: string, source: unknown): string {
  const byMessageId = new Map<string, KnowledgeCitation[]>();
  collectKnowledgeCitations(source, byMessageId, { used: 0 }, 0);
  if (byMessageId.size === 0) return encoded;
  const parsed = decodeTeamProtocolV2Json(JSON.parse(encoded));
  applyKnowledgeCitations(parsed, byMessageId, 0);
  return JSON.stringify(parsed);
}
