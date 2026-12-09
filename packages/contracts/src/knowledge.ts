import { INPUT_LIMITS } from "./input-limits";
import { integerInRange, isBoundedString, isFiniteNumber, isIdentifier } from "./ipc-bounded-values";
import { type DynamicRecord, isBoolean, isDynamicRecord, isOneOf, isString } from "./runtime-values";

export const KNOWLEDGE_EMBEDDING_MODES = ["off", "remote", "local_onnx"] as const;
export type KnowledgeEmbeddingMode = (typeof KNOWLEDGE_EMBEDDING_MODES)[number];

export const KNOWLEDGE_DOC_ORIGINS = ["user", "generated"] as const;
export type KnowledgeDocOrigin = (typeof KNOWLEDGE_DOC_ORIGINS)[number];

export const KNOWLEDGE_SOURCE_KINDS = ["upload", "library_ref", "note"] as const;
export type KnowledgeSourceKind = (typeof KNOWLEDGE_SOURCE_KINDS)[number];

export const KNOWLEDGE_SOURCE_STATUSES = ["ok", "source_missing"] as const;
export type KnowledgeSourceStatus = (typeof KNOWLEDGE_SOURCE_STATUSES)[number];

export const KNOWLEDGE_DOC_STATUSES = [
  "pending",
  "queued",
  "reading",
  "ocr",
  "chunking",
  "embedding",
  "ready",
  "no_text_layer",
  "failed",
] as const;
export type KnowledgeDocStatus = (typeof KNOWLEDGE_DOC_STATUSES)[number];

export const KNOWLEDGE_OCR_MODES = ["off", "remote_vision"] as const;
export type KnowledgeOcrMode = (typeof KNOWLEDGE_OCR_MODES)[number];

export const KNOWLEDGE_RERANK_MODES = ["off", "remote"] as const;
export type KnowledgeRerankMode = (typeof KNOWLEDGE_RERANK_MODES)[number];

export const KNOWLEDGE_ONNX_DOWNLOAD_STAGES = [
  "probing",
  "downloading",
  "verifying",
  "ready",
  "cancelled",
  "failed",
] as const;
export type OnnxDownloadStage = (typeof KNOWLEDGE_ONNX_DOWNLOAD_STAGES)[number];

export const KNOWLEDGE_ONNX_SOURCES = ["custom", "modelscope", "hf-mirror", "huggingface"] as const;
export type OnnxDownloadSource = (typeof KNOWLEDGE_ONNX_SOURCES)[number];

export const KNOWLEDGE_ONNX_POOLINGS = ["cls", "mean"] as const;
export type OnnxPoolingMode = (typeof KNOWLEDGE_ONNX_POOLINGS)[number];

export const KNOWLEDGE_CHANNEL_TYPES = [
  "desktop_channel",
  "feishu_group",
  "feishu_p2p",
  "dingtalk_group",
  "wecom_group",
  "qq_group",
] as const;
export type ChannelType = (typeof KNOWLEDGE_CHANNEL_TYPES)[number];

export const KNOWLEDGE_CHANNEL_POLICY_MODES = ["DENY_ALL", "RESTRICT_ALLOWLIST", "INHERIT_BOT"] as const;
export type ChannelPolicyMode = (typeof KNOWLEDGE_CHANNEL_POLICY_MODES)[number];

export const KNOWLEDGE_ACL_AUDIT_EVENT_TYPES = ["GRANT", "REVOKE", "POLICY_CHANGE", "DENY_HIT", "CITE_STRIP"] as const;
export type AclAuditEventType = (typeof KNOWLEDGE_ACL_AUDIT_EVENT_TYPES)[number];

export const KNOWLEDGE_ERROR_CODES = [
  "INSUFFICIENT_DISK_SPACE",
  "FILE_TOO_LARGE",
  "UNSUPPORTED_FILE_TYPE",
  "DOC_LIMIT_EXCEEDED",
  "MOVE_INVALID",
  "MOVE_NAME_TAKEN",
  "MOVE_BUSY",
  "OCR_DISABLED",
  "NOT_FOUND",
  "CONFLICT",
  "INVALID_INPUT",
] as const;
export type KnowledgeErrorCode = (typeof KNOWLEDGE_ERROR_CODES)[number];

/** Default maximum size for a single ingested knowledge document (50 MB). */
export const KNOWLEDGE_MAX_FILE_BYTES = 50 * 1024 * 1024;

export const KNOWLEDGE_LIMITS = {
  bases: 200,
  documents: 20_000,
  maxDocumentsPerBase: 10_000,
  defaultMaxDocumentsPerBase: 100,
  chunksPerDoc: 50_000,
  tocNodesPerDoc: 10_000,
  searchHits: 100,
  citations: 128,
  bindings: 2_000,
  auditLogs: 2_000,
  importBatch: 200,
  moveBatch: 500,
  baseName: 120,
  description: 2_000,
  iconName: 64,
  iconUrl: 2_048,
  docTitle: 300,
  filename: 300,
  path: 1_024,
  url: 2_048,
  apiKey: 512,
  modelName: 256,
  noteBytes: 4_000_000,
  previewChars: 200_000,
  chunkSizeMin: 100,
  chunkSizeMax: 4_000,
  chunkOverlapMax: 1_000,
  searchQuery: 1_000,
  snippet: 4_000,
  headingPath: 512,
  contextPrefix: 2_000,
  content: 64_000,
  mimeType: 160,
  hash: 128,
  detailJson: 16_000,
  errorMessage: 2_000,
  presets: 64,
  timeoutMinMs: 1_000,
  timeoutMaxMs: 300_000,
} as const;

export interface KnowledgeBase {
  id: string;
  name: string;
  description: string;
  iconName: string;
  iconUrl: string;
  defaultOpen: boolean;
  maxDocuments: number;
  embeddingMode: KnowledgeEmbeddingMode;
  embeddingModel: string | null;
  embeddingDim: number | null;
  chunkSize: number;
  chunkOverlap: number;
  docCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface KnowledgeDocument {
  id: string;
  kbId: string;
  path: string;
  filename: string;
  title: string;
  isDir: boolean;
  origin: KnowledgeDocOrigin;
  userEdited: boolean;
  sourceKind: KnowledgeSourceKind;
  sourcePath: string | null;
  sourceStatus: KnowledgeSourceStatus;
  blobRelPath: string;
  mimeType: string;
  contentHash: string;
  byteSize: number;
  totalPages: number | null;
  noTextPages: number;
  status: KnowledgeDocStatus;
  progress: number;
  chunkCount: number;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface KnowledgeTocNode {
  id: string;
  docId: string;
  kbId: string;
  parentId: string | null;
  level: number;
  title: string;
  headingPath: string;
  startPage: number | null;
  endPage: number | null;
  startChunk: number;
  endChunk: number;
  sortOrder: number;
}

export interface KnowledgeChunk {
  ftsRowid?: number | undefined;
  id: string;
  kbId: string;
  docId: string;
  chunkIndex: number;
  headingPath: string;
  pageStart: number | null;
  pageEnd: number | null;
  contextPrefix?: string | null | undefined;
  bboxJson: string | null;
  content: string;
  tokenCount: number;
  hasEmbedding?: boolean | undefined;
  createdAt: number;
}

export interface KnowledgeSearchHit {
  chunkId: string;
  kbId: string;
  kbName: string;
  docId: string;
  docTitle: string;
  docPath: string;
  origin: KnowledgeDocOrigin;
  headingPath: string;
  pageStart: number | null;
  pageEnd: number | null;
  score: number;
  ftsScore: number | null;
  vectorScore: number | null;
  rrfScore: number | null;
  rerankScore: number | null;
  snippet: string;
}

export interface KnowledgeSearchTestResult {
  query: string;
  hits: KnowledgeSearchHit[];
  usedVector: boolean;
  usedRerank: boolean;
  rerankFallbackWarning: string | null;
  latencyMs: number;
}

export interface KnowledgeCitation {
  index: number;
  chunkId: string;
  kbId: string;
  kbName?: string | undefined;
  docId: string;
  docTitle: string;
  pageStart: number | null;
  pageEnd: number | null;
  headingPath: string;
  snippet: string;
}

export interface MountedKnowledgeBaseHint {
  id: string;
  name: string;
  description: string;
}

export interface KnowledgeBlobInfo {
  docId: string;
  kbId: string;
  path: string;
  filename: string;
  title: string;
  mimeType: string;
  byteSize: number;
  blobRelPath: string;
  contentHash: string;
  totalPages: number | null;
  noTextPages: number;
  status: KnowledgeDocStatus;
}

export interface KnowledgeDocumentPreview {
  docId: string;
  kbId: string;
  path: string;
  filename: string;
  title: string;
  mimeType: string;
  editable: boolean;
  text: string;
  truncated: boolean;
}

export interface KnowledgeEngineSettings {
  embeddingMode: KnowledgeEmbeddingMode;
  remoteEmbeddingBaseUrl: string;
  hasRemoteEmbeddingApiKey: boolean;
  remoteEmbeddingModel: string;
  localOnnxModelId: string;
  localOnnxCustomMirrorUrl: string;
  rerankMode: KnowledgeRerankMode;
  rerankBaseUrl: string;
  hasRerankApiKey: boolean;
  rerankModel: string;
  rerankTimeoutMs: number;
  ocrMode: KnowledgeOcrMode;
  ocrBaseUrl: string;
  hasOcrApiKey: boolean;
  ocrModel: string;
  ocrTimeoutMs: number;
  defaultChunkSize: number;
  defaultChunkOverlap: number;
  updatedAt: number;
}

export interface OnnxModelPreset {
  id: string;
  name: string;
  repoId: string;
  modelscopeRepoId: string;
  dim: number;
  maxTokens: number;
  approxSizeMb: number;
  license: string;
  recommended: boolean;
  pooling: OnnxPoolingMode;
  queryPrefix: string;
  passagePrefix: string;
  languages: string[];
  description: string;
  installed: boolean;
}

export interface OnnxRuntimeStatus {
  runtimeInstalled: boolean;
  runtimeVersion: string | null;
  activeModelId: string;
  downloadedModelIds: string[];
  downloadingModelId: string | null;
  presets: OnnxModelPreset[];
}

export interface OnnxDownloadProgress {
  modelId: string;
  stage: OnnxDownloadStage;
  source: OnnxDownloadSource | null;
  file: string | null;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number;
  speedBytesPerSec: number | null;
  error: string | null;
}

export interface EmbeddingProbeResult {
  ok: boolean;
  backend: KnowledgeEmbeddingMode;
  model: string | null;
  dim: number | null;
  latencyMs: number;
  error?: string | null | undefined;
}

export interface ReindexAllResult {
  queuedCount: number;
  docIds: string[];
}

export interface MoveKnowledgeDocumentsResult {
  moved: KnowledgeDocument[];
  reindexedDocIds: string[];
}

export interface BotKbAcl {
  botId: string;
  kbId: string;
  permBits: number;
  grantedBy: string;
  createdAt: number;
}

export type BotKbAclEntry = BotKbAcl;

export interface ChannelKbPolicy {
  channelId: string;
  channelType: ChannelType;
  displayName: string;
  policyMode: ChannelPolicyMode;
  kbIds: string[];
  updatedAt: number;
}

export interface AclAuditEntry {
  id: string;
  eventType: AclAuditEventType;
  actor: string;
  botId: string | null;
  channelId: string | null;
  kbId: string | null;
  detailJson: string;
  createdAt: number;
}

export type AclAuditLogEntry = AclAuditEntry;

export interface KnowledgeKbBindings {
  kbId: string;
  bots: BotKbAcl[];
  channels: ChannelKbPolicy[];
}

export interface KnowledgeDocProgressEvent {
  docId: string;
  kbId: string;
  status: KnowledgeDocStatus;
  progress: number;
  chunkCount: number;
  totalPages: number | null;
  noTextPages: number;
  errorMessage: string | null;
}

// --- IPC Inputs ---

export interface CreateKnowledgeBaseInput {
  name: string;
  description?: string | undefined;
  iconName?: string | undefined;
  iconUrl?: string | undefined;
  defaultOpen?: boolean | undefined;
  maxDocuments?: number | undefined;
  embeddingMode?: KnowledgeEmbeddingMode | undefined;
  embeddingModel?: string | null | undefined;
  chunkSize?: number | undefined;
  chunkOverlap?: number | undefined;
}

export interface UpdateKnowledgeBaseInput {
  kbId: string;
  name?: string | undefined;
  description?: string | undefined;
  iconName?: string | undefined;
  iconUrl?: string | undefined;
  defaultOpen?: boolean | undefined;
  maxDocuments?: number | undefined;
  embeddingMode?: KnowledgeEmbeddingMode | undefined;
  embeddingModel?: string | null | undefined;
  chunkSize?: number | undefined;
  chunkOverlap?: number | undefined;
}

export interface ListKnowledgeDocumentsInput {
  kbId: string;
  prefix?: string | null | undefined;
}

export interface CreateKnowledgeFolderInput {
  kbId: string;
  path: string;
}

export interface ImportKnowledgeFilesInput {
  kbId: string;
  folderPath?: string | null | undefined;
  filePaths: string[];
}

export interface ImportKnowledgeFromLibraryInput {
  kbId: string;
  folderPath?: string | null | undefined;
  agentId: string;
  relativePaths: string[];
}

export interface CreateKnowledgeNoteInput {
  kbId: string;
  folderPath?: string | null | undefined;
  title: string;
  content: string;
  format?: "md" | "txt" | undefined;
  origin?: KnowledgeDocOrigin | undefined;
}

export interface UpdateKnowledgeNoteInput {
  docId: string;
  title?: string | undefined;
  content: string;
}

export interface MoveKnowledgeDocumentsInput {
  docIds: string[];
  targetKbId?: string | undefined;
  targetFolderPath: string;
}

export interface RenameKnowledgeDocumentInput {
  docId: string;
  newName: string;
}

export interface ListKnowledgeDocumentChunksInput {
  docId: string;
  offset?: number | undefined;
  limit?: number | undefined;
}

export interface KnowledgeSearchTestInput {
  query: string;
  kbIds?: string[] | undefined;
  docIds?: string[] | undefined;
  topK?: number | undefined;
}

export interface UpdateKnowledgeEngineSettingsInput {
  embeddingMode?: KnowledgeEmbeddingMode | undefined;
  remoteEmbeddingBaseUrl?: string | undefined;
  remoteEmbeddingApiKey?: string | null | undefined;
  remoteEmbeddingModel?: string | undefined;
  localOnnxModelId?: string | undefined;
  localOnnxCustomMirrorUrl?: string | undefined;
  rerankMode?: KnowledgeRerankMode | undefined;
  rerankBaseUrl?: string | undefined;
  rerankApiKey?: string | null | undefined;
  rerankModel?: string | undefined;
  rerankTimeoutMs?: number | undefined;
  ocrMode?: KnowledgeOcrMode | undefined;
  ocrBaseUrl?: string | undefined;
  ocrApiKey?: string | null | undefined;
  ocrModel?: string | undefined;
  ocrTimeoutMs?: number | undefined;
  defaultChunkSize?: number | undefined;
  defaultChunkOverlap?: number | undefined;
}

export interface TestEmbeddingInput {
  backend?: KnowledgeEmbeddingMode | undefined;
  baseUrl?: string | undefined;
  apiKey?: string | undefined;
  model?: string | undefined;
  text?: string | undefined;
}

export interface ReindexAllInput {
  kbId?: string | undefined;
  embeddingMode?: KnowledgeEmbeddingMode | undefined;
  embeddingModel?: string | null | undefined;
}

export interface DownloadOnnxModelInput {
  modelId: string;
  customMirrorUrl?: string | undefined;
}

export interface SetBotKbsInput {
  botId: string;
  kbIds: string[];
  permBits?: number | undefined;
  grantedBy?: string | undefined;
}

export interface SetChannelKbPolicyInput {
  channelId: string;
  channelType: ChannelType;
  displayName?: string | undefined;
  policyMode: ChannelPolicyMode;
  kbIds?: string[] | undefined;
}

export interface RevokeKbBindingInput {
  kbId: string;
  targetKind: "bot" | "channel";
  targetId: string;
}

export interface ListAclAuditLogsInput {
  kbId?: string | undefined;
  botId?: string | undefined;
  channelId?: string | undefined;
  eventType?: AclAuditEventType | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

// --- Runtime Guards ---

function isNullableIdentifier(value: unknown): value is string | null {
  return value === null || isIdentifier(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isNullableNonNegativeInt(value: unknown): value is number | null {
  return value === null || isNonNegativeInt(value);
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value);
}

function isIdentifierList(value: unknown, maxLen: number): value is string[] {
  return Array.isArray(value) && value.length <= maxLen && value.every(isIdentifier);
}

function isBoundedStringList(value: unknown, maxLen: number, maxItemLen: number): value is string[] {
  return Array.isArray(value) && value.length <= maxLen && value.every((item) => isBoundedString(item, maxItemLen));
}

export function isKnowledgeBase(value: unknown): value is KnowledgeBase {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.id) &&
    isBoundedString(value.name, KNOWLEDGE_LIMITS.baseName) &&
    isBoundedString(value.description, KNOWLEDGE_LIMITS.description) &&
    isBoundedString(value.iconName, KNOWLEDGE_LIMITS.iconName) &&
    isBoundedString(value.iconUrl, KNOWLEDGE_LIMITS.iconUrl) &&
    isBoolean(value.defaultOpen) &&
    integerInRange(value.maxDocuments, 0, KNOWLEDGE_LIMITS.maxDocumentsPerBase) &&
    isOneOf(KNOWLEDGE_EMBEDDING_MODES, value.embeddingMode) &&
    (value.embeddingModel === null || isBoundedString(value.embeddingModel, KNOWLEDGE_LIMITS.modelName)) &&
    (value.embeddingDim === null || integerInRange(value.embeddingDim, 1, 16_384)) &&
    integerInRange(value.chunkSize, KNOWLEDGE_LIMITS.chunkSizeMin, KNOWLEDGE_LIMITS.chunkSizeMax) &&
    integerInRange(value.chunkOverlap, 0, KNOWLEDGE_LIMITS.chunkOverlapMax) &&
    isNonNegativeInt(value.docCount) &&
    isFiniteNumber(value.createdAt) &&
    isFiniteNumber(value.updatedAt)
  );
}

export function isKnowledgeDocument(value: unknown): value is KnowledgeDocument {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.id) &&
    isIdentifier(value.kbId) &&
    isBoundedString(value.path, KNOWLEDGE_LIMITS.path) &&
    isBoundedString(value.filename, KNOWLEDGE_LIMITS.filename) &&
    isBoundedString(value.title, KNOWLEDGE_LIMITS.docTitle) &&
    isBoolean(value.isDir) &&
    isOneOf(KNOWLEDGE_DOC_ORIGINS, value.origin) &&
    isBoolean(value.userEdited) &&
    isOneOf(KNOWLEDGE_SOURCE_KINDS, value.sourceKind) &&
    (value.sourcePath === null || isBoundedString(value.sourcePath, KNOWLEDGE_LIMITS.path)) &&
    isOneOf(KNOWLEDGE_SOURCE_STATUSES, value.sourceStatus) &&
    isBoundedString(value.blobRelPath, KNOWLEDGE_LIMITS.path) &&
    isBoundedString(value.mimeType, KNOWLEDGE_LIMITS.mimeType) &&
    isBoundedString(value.contentHash, KNOWLEDGE_LIMITS.hash) &&
    isNonNegativeInt(value.byteSize) &&
    isNullableNonNegativeInt(value.totalPages) &&
    isNonNegativeInt(value.noTextPages) &&
    isOneOf(KNOWLEDGE_DOC_STATUSES, value.status) &&
    integerInRange(value.progress, 0, 100) &&
    isNonNegativeInt(value.chunkCount) &&
    (value.errorMessage === null || isBoundedString(value.errorMessage, KNOWLEDGE_LIMITS.errorMessage)) &&
    isFiniteNumber(value.createdAt) &&
    isFiniteNumber(value.updatedAt)
  );
}

export function isKnowledgeTocNode(value: unknown): value is KnowledgeTocNode {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.id) &&
    isIdentifier(value.docId) &&
    isIdentifier(value.kbId) &&
    isNullableIdentifier(value.parentId) &&
    integerInRange(value.level, 1, 6) &&
    isBoundedString(value.title, KNOWLEDGE_LIMITS.docTitle) &&
    isBoundedString(value.headingPath, KNOWLEDGE_LIMITS.headingPath) &&
    isNullableNonNegativeInt(value.startPage) &&
    isNullableNonNegativeInt(value.endPage) &&
    isNonNegativeInt(value.startChunk) &&
    isNonNegativeInt(value.endChunk) &&
    isNonNegativeInt(value.sortOrder)
  );
}

export function isKnowledgeChunk(value: unknown): value is KnowledgeChunk {
  return (
    isDynamicRecord(value) &&
    (value.ftsRowid === undefined || isNonNegativeInt(value.ftsRowid)) &&
    isIdentifier(value.id) &&
    isIdentifier(value.kbId) &&
    isIdentifier(value.docId) &&
    isNonNegativeInt(value.chunkIndex) &&
    isBoundedString(value.headingPath, KNOWLEDGE_LIMITS.headingPath) &&
    isNullableNonNegativeInt(value.pageStart) &&
    isNullableNonNegativeInt(value.pageEnd) &&
    (value.contextPrefix === undefined ||
      value.contextPrefix === null ||
      isBoundedString(value.contextPrefix, KNOWLEDGE_LIMITS.contextPrefix)) &&
    (value.bboxJson === null || isBoundedString(value.bboxJson, KNOWLEDGE_LIMITS.detailJson)) &&
    isBoundedString(value.content, KNOWLEDGE_LIMITS.content) &&
    isNonNegativeInt(value.tokenCount) &&
    (value.hasEmbedding === undefined || isBoolean(value.hasEmbedding)) &&
    isFiniteNumber(value.createdAt)
  );
}

export function isKnowledgeSearchHit(value: unknown): value is KnowledgeSearchHit {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.chunkId) &&
    isIdentifier(value.kbId) &&
    isBoundedString(value.kbName, KNOWLEDGE_LIMITS.baseName) &&
    isIdentifier(value.docId) &&
    isBoundedString(value.docTitle, KNOWLEDGE_LIMITS.docTitle) &&
    isBoundedString(value.docPath, KNOWLEDGE_LIMITS.path) &&
    isOneOf(KNOWLEDGE_DOC_ORIGINS, value.origin) &&
    isBoundedString(value.headingPath, KNOWLEDGE_LIMITS.headingPath) &&
    isNullableNonNegativeInt(value.pageStart) &&
    isNullableNonNegativeInt(value.pageEnd) &&
    isFiniteNumber(value.score) &&
    isNullableFiniteNumber(value.ftsScore) &&
    isNullableFiniteNumber(value.vectorScore) &&
    isNullableFiniteNumber(value.rrfScore) &&
    isNullableFiniteNumber(value.rerankScore) &&
    isBoundedString(value.snippet, KNOWLEDGE_LIMITS.snippet)
  );
}

export function isKnowledgeSearchTestResult(value: unknown): value is KnowledgeSearchTestResult {
  return (
    isDynamicRecord(value) &&
    isBoundedString(value.query, KNOWLEDGE_LIMITS.searchQuery) &&
    Array.isArray(value.hits) &&
    value.hits.length <= KNOWLEDGE_LIMITS.searchHits &&
    value.hits.every(isKnowledgeSearchHit) &&
    isBoolean(value.usedVector) &&
    isBoolean(value.usedRerank) &&
    (value.rerankFallbackWarning === null ||
      isBoundedString(value.rerankFallbackWarning, KNOWLEDGE_LIMITS.errorMessage)) &&
    isFiniteNumber(value.latencyMs) &&
    value.latencyMs >= 0
  );
}

export function isKnowledgeCitation(value: unknown): value is KnowledgeCitation {
  return (
    isDynamicRecord(value) &&
    integerInRange(value.index, 1, KNOWLEDGE_LIMITS.citations * 10) &&
    isIdentifier(value.chunkId) &&
    isIdentifier(value.kbId) &&
    (value.kbName === undefined || isBoundedString(value.kbName, KNOWLEDGE_LIMITS.baseName)) &&
    isIdentifier(value.docId) &&
    isBoundedString(value.docTitle, KNOWLEDGE_LIMITS.docTitle) &&
    isNullableNonNegativeInt(value.pageStart) &&
    isNullableNonNegativeInt(value.pageEnd) &&
    isBoundedString(value.headingPath, KNOWLEDGE_LIMITS.headingPath) &&
    isBoundedString(value.snippet, KNOWLEDGE_LIMITS.snippet)
  );
}

export function isKnowledgeCitationArray(value: unknown): value is KnowledgeCitation[] {
  return Array.isArray(value) && value.length <= KNOWLEDGE_LIMITS.citations && value.every(isKnowledgeCitation);
}

export function isKnowledgeBlobInfo(value: unknown): value is KnowledgeBlobInfo {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.docId) &&
    isIdentifier(value.kbId) &&
    isBoundedString(value.path, KNOWLEDGE_LIMITS.path) &&
    isBoundedString(value.filename, KNOWLEDGE_LIMITS.filename) &&
    isBoundedString(value.title, KNOWLEDGE_LIMITS.docTitle) &&
    isBoundedString(value.mimeType, KNOWLEDGE_LIMITS.mimeType) &&
    isNonNegativeInt(value.byteSize) &&
    isBoundedString(value.blobRelPath, KNOWLEDGE_LIMITS.path) &&
    isBoundedString(value.contentHash, KNOWLEDGE_LIMITS.hash) &&
    isNullableNonNegativeInt(value.totalPages) &&
    isNonNegativeInt(value.noTextPages) &&
    isOneOf(KNOWLEDGE_DOC_STATUSES, value.status)
  );
}

export function isKnowledgeDocumentPreview(value: unknown): value is KnowledgeDocumentPreview {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.docId) &&
    isIdentifier(value.kbId) &&
    isBoundedString(value.path, KNOWLEDGE_LIMITS.path) &&
    isBoundedString(value.filename, KNOWLEDGE_LIMITS.filename) &&
    isBoundedString(value.title, KNOWLEDGE_LIMITS.docTitle) &&
    isBoundedString(value.mimeType, KNOWLEDGE_LIMITS.mimeType) &&
    isBoolean(value.editable) &&
    isBoundedString(value.text, KNOWLEDGE_LIMITS.noteBytes) &&
    isBoolean(value.truncated)
  );
}

export function isKnowledgeEngineSettings(value: unknown): value is KnowledgeEngineSettings {
  return (
    isDynamicRecord(value) &&
    isOneOf(KNOWLEDGE_EMBEDDING_MODES, value.embeddingMode) &&
    isBoundedString(value.remoteEmbeddingBaseUrl, KNOWLEDGE_LIMITS.url) &&
    isBoolean(value.hasRemoteEmbeddingApiKey) &&
    isBoundedString(value.remoteEmbeddingModel, KNOWLEDGE_LIMITS.modelName) &&
    isBoundedString(value.localOnnxModelId, KNOWLEDGE_LIMITS.modelName) &&
    isBoundedString(value.localOnnxCustomMirrorUrl, KNOWLEDGE_LIMITS.url) &&
    isOneOf(KNOWLEDGE_RERANK_MODES, value.rerankMode) &&
    isBoundedString(value.rerankBaseUrl, KNOWLEDGE_LIMITS.url) &&
    isBoolean(value.hasRerankApiKey) &&
    isBoundedString(value.rerankModel, KNOWLEDGE_LIMITS.modelName) &&
    integerInRange(value.rerankTimeoutMs, KNOWLEDGE_LIMITS.timeoutMinMs, KNOWLEDGE_LIMITS.timeoutMaxMs) &&
    isOneOf(KNOWLEDGE_OCR_MODES, value.ocrMode) &&
    isBoundedString(value.ocrBaseUrl, KNOWLEDGE_LIMITS.url) &&
    isBoolean(value.hasOcrApiKey) &&
    isBoundedString(value.ocrModel, KNOWLEDGE_LIMITS.modelName) &&
    integerInRange(value.ocrTimeoutMs, KNOWLEDGE_LIMITS.timeoutMinMs, KNOWLEDGE_LIMITS.timeoutMaxMs) &&
    integerInRange(value.defaultChunkSize, KNOWLEDGE_LIMITS.chunkSizeMin, KNOWLEDGE_LIMITS.chunkSizeMax) &&
    integerInRange(value.defaultChunkOverlap, 0, KNOWLEDGE_LIMITS.chunkOverlapMax) &&
    isFiniteNumber(value.updatedAt)
  );
}

export function isOnnxModelPreset(value: unknown): value is OnnxModelPreset {
  return (
    isDynamicRecord(value) &&
    isBoundedString(value.id, KNOWLEDGE_LIMITS.modelName) &&
    value.id.length > 0 &&
    isBoundedString(value.name, KNOWLEDGE_LIMITS.baseName) &&
    isBoundedString(value.repoId, KNOWLEDGE_LIMITS.modelName) &&
    isBoundedString(value.modelscopeRepoId, KNOWLEDGE_LIMITS.modelName) &&
    integerInRange(value.dim, 1, 16_384) &&
    integerInRange(value.maxTokens, 16, 65_536) &&
    isFiniteNumber(value.approxSizeMb) &&
    value.approxSizeMb >= 0 &&
    isBoundedString(value.license, 64) &&
    isBoolean(value.recommended) &&
    isOneOf(KNOWLEDGE_ONNX_POOLINGS, value.pooling) &&
    isBoundedString(value.queryPrefix, 64) &&
    isBoundedString(value.passagePrefix, 64) &&
    isBoundedStringList(value.languages, 32, 32) &&
    isBoundedString(value.description, KNOWLEDGE_LIMITS.description) &&
    isBoolean(value.installed)
  );
}

export function isOnnxRuntimeStatus(value: unknown): value is OnnxRuntimeStatus {
  return (
    isDynamicRecord(value) &&
    isBoolean(value.runtimeInstalled) &&
    (value.runtimeVersion === null || isBoundedString(value.runtimeVersion, 64)) &&
    isBoundedString(value.activeModelId, KNOWLEDGE_LIMITS.modelName) &&
    isBoundedStringList(value.downloadedModelIds, KNOWLEDGE_LIMITS.presets, KNOWLEDGE_LIMITS.modelName) &&
    (value.downloadingModelId === null || isBoundedString(value.downloadingModelId, KNOWLEDGE_LIMITS.modelName)) &&
    Array.isArray(value.presets) &&
    value.presets.length <= KNOWLEDGE_LIMITS.presets &&
    value.presets.every(isOnnxModelPreset)
  );
}

export function isOnnxDownloadProgress(value: unknown): value is OnnxDownloadProgress {
  return (
    isDynamicRecord(value) &&
    isBoundedString(value.modelId, KNOWLEDGE_LIMITS.modelName) &&
    isOneOf(KNOWLEDGE_ONNX_DOWNLOAD_STAGES, value.stage) &&
    (value.source === null || isOneOf(KNOWLEDGE_ONNX_SOURCES, value.source)) &&
    (value.file === null || isBoundedString(value.file, KNOWLEDGE_LIMITS.path)) &&
    isNonNegativeInt(value.downloadedBytes) &&
    isNullableNonNegativeInt(value.totalBytes) &&
    isFiniteNumber(value.percent) &&
    value.percent >= 0 &&
    value.percent <= 100 &&
    isNullableFiniteNumber(value.speedBytesPerSec) &&
    (value.error === null || isBoundedString(value.error, KNOWLEDGE_LIMITS.errorMessage))
  );
}

export function isEmbeddingProbeResult(value: unknown): value is EmbeddingProbeResult {
  return (
    isDynamicRecord(value) &&
    isBoolean(value.ok) &&
    isOneOf(KNOWLEDGE_EMBEDDING_MODES, value.backend) &&
    (value.model === null || isBoundedString(value.model, KNOWLEDGE_LIMITS.modelName)) &&
    (value.dim === null || integerInRange(value.dim, 1, 16_384)) &&
    isFiniteNumber(value.latencyMs) &&
    value.latencyMs >= 0 &&
    (value.error === undefined || value.error === null || isBoundedString(value.error, KNOWLEDGE_LIMITS.errorMessage))
  );
}

export function isReindexAllResult(value: unknown): value is ReindexAllResult {
  return (
    isDynamicRecord(value) &&
    isNonNegativeInt(value.queuedCount) &&
    isIdentifierList(value.docIds, KNOWLEDGE_LIMITS.documents)
  );
}

export function isMoveKnowledgeDocumentsResult(value: unknown): value is MoveKnowledgeDocumentsResult {
  return (
    isDynamicRecord(value) &&
    Array.isArray(value.moved) &&
    value.moved.length <= KNOWLEDGE_LIMITS.documents &&
    value.moved.every(isKnowledgeDocument) &&
    isIdentifierList(value.reindexedDocIds, KNOWLEDGE_LIMITS.documents)
  );
}

export function isBotKbAclEntry(value: unknown): value is BotKbAcl {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.botId) &&
    isIdentifier(value.kbId) &&
    integerInRange(value.permBits, 0, 255) &&
    isBoundedString(value.grantedBy, INPUT_LIMITS.identifier) &&
    isFiniteNumber(value.createdAt)
  );
}

export function isChannelKbPolicy(value: unknown): value is ChannelKbPolicy {
  return (
    isDynamicRecord(value) &&
    isBoundedString(value.channelId, 256) &&
    value.channelId.length > 0 &&
    isOneOf(KNOWLEDGE_CHANNEL_TYPES, value.channelType) &&
    isBoundedString(value.displayName, KNOWLEDGE_LIMITS.docTitle) &&
    isOneOf(KNOWLEDGE_CHANNEL_POLICY_MODES, value.policyMode) &&
    isIdentifierList(value.kbIds, KNOWLEDGE_LIMITS.bases) &&
    isFiniteNumber(value.updatedAt)
  );
}

export function isAclAuditLogEntry(value: unknown): value is AclAuditEntry {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.id) &&
    isOneOf(KNOWLEDGE_ACL_AUDIT_EVENT_TYPES, value.eventType) &&
    isBoundedString(value.actor, 256) &&
    (value.botId === null || isIdentifier(value.botId)) &&
    (value.channelId === null || isBoundedString(value.channelId, 256)) &&
    isNullableIdentifier(value.kbId) &&
    isBoundedString(value.detailJson, KNOWLEDGE_LIMITS.detailJson) &&
    isFiniteNumber(value.createdAt)
  );
}

export function isKnowledgeKbBindings(value: unknown): value is KnowledgeKbBindings {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.kbId) &&
    Array.isArray(value.bots) &&
    value.bots.length <= KNOWLEDGE_LIMITS.bindings &&
    value.bots.every(isBotKbAclEntry) &&
    Array.isArray(value.channels) &&
    value.channels.length <= KNOWLEDGE_LIMITS.bindings &&
    value.channels.every(isChannelKbPolicy)
  );
}

export function isKnowledgeDocProgressEvent(value: unknown): value is KnowledgeDocProgressEvent {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.docId) &&
    isIdentifier(value.kbId) &&
    isOneOf(KNOWLEDGE_DOC_STATUSES, value.status) &&
    integerInRange(value.progress, 0, 100) &&
    isNonNegativeInt(value.chunkCount) &&
    isNullableNonNegativeInt(value.totalPages) &&
    isNonNegativeInt(value.noTextPages) &&
    (value.errorMessage === null || isBoundedString(value.errorMessage, KNOWLEDGE_LIMITS.errorMessage))
  );
}

// --- Preload Decoders (main -> renderer boundary) ---

export function decodeKnowledgeBase(value: unknown): KnowledgeBase {
  if (!isKnowledgeBase(value)) throw new Error("Invalid knowledge base.");
  return value;
}

export function decodeKnowledgeBases(value: unknown): KnowledgeBase[] {
  if (!Array.isArray(value) || value.length > KNOWLEDGE_LIMITS.bases || !value.every(isKnowledgeBase)) {
    throw new Error("Invalid knowledge base list.");
  }
  return value;
}

export function decodeKnowledgeDocument(value: unknown): KnowledgeDocument {
  if (!isKnowledgeDocument(value)) throw new Error("Invalid knowledge document.");
  return value;
}

export function decodeKnowledgeDocuments(value: unknown): KnowledgeDocument[] {
  if (!Array.isArray(value) || value.length > KNOWLEDGE_LIMITS.documents || !value.every(isKnowledgeDocument)) {
    throw new Error("Invalid knowledge document list.");
  }
  return value;
}

export function decodeMoveKnowledgeDocumentsResult(value: unknown): MoveKnowledgeDocumentsResult {
  if (!isMoveKnowledgeDocumentsResult(value)) throw new Error("Invalid move knowledge documents result.");
  return value;
}

export function decodeKnowledgeTocNodes(value: unknown): KnowledgeTocNode[] {
  if (!Array.isArray(value) || value.length > KNOWLEDGE_LIMITS.tocNodesPerDoc || !value.every(isKnowledgeTocNode)) {
    throw new Error("Invalid knowledge TOC nodes.");
  }
  return value;
}

export function decodeKnowledgeChunks(value: unknown): KnowledgeChunk[] {
  if (!Array.isArray(value) || value.length > KNOWLEDGE_LIMITS.chunksPerDoc || !value.every(isKnowledgeChunk)) {
    throw new Error("Invalid knowledge chunks.");
  }
  return value;
}

export function decodeKnowledgeBlobInfo(value: unknown): KnowledgeBlobInfo {
  if (!isKnowledgeBlobInfo(value)) throw new Error("Invalid knowledge blob info.");
  return value;
}

export function decodeKnowledgeDocumentPreview(value: unknown): KnowledgeDocumentPreview {
  if (!isKnowledgeDocumentPreview(value)) throw new Error("Invalid knowledge document preview.");
  return value;
}

export function decodeKnowledgeSearchHits(value: unknown): KnowledgeSearchHit[] {
  if (!Array.isArray(value) || value.length > KNOWLEDGE_LIMITS.searchHits || !value.every(isKnowledgeSearchHit)) {
    throw new Error("Invalid knowledge search hits.");
  }
  return value;
}

export function decodeKnowledgeSearchTestResult(value: unknown): KnowledgeSearchTestResult {
  if (!isKnowledgeSearchTestResult(value)) throw new Error("Invalid knowledge search test result.");
  return value;
}

export function decodeKnowledgeEngineSettings(value: unknown): KnowledgeEngineSettings {
  if (!isKnowledgeEngineSettings(value)) throw new Error("Invalid knowledge engine settings.");
  return value;
}

export function decodeOnnxModelPresets(value: unknown): OnnxModelPreset[] {
  if (!Array.isArray(value) || value.length > KNOWLEDGE_LIMITS.presets || !value.every(isOnnxModelPreset)) {
    throw new Error("Invalid ONNX model presets.");
  }
  return value;
}

export function decodeOnnxRuntimeStatus(value: unknown): OnnxRuntimeStatus {
  if (!isOnnxRuntimeStatus(value)) throw new Error("Invalid ONNX runtime status.");
  return value;
}

export function decodeOnnxDownloadProgress(value: unknown): OnnxDownloadProgress {
  if (!isOnnxDownloadProgress(value)) throw new Error("Invalid ONNX download progress.");
  return value;
}

export function decodeEmbeddingProbeResult(value: unknown): EmbeddingProbeResult {
  if (!isEmbeddingProbeResult(value)) throw new Error("Invalid embedding probe result.");
  return value;
}

export function decodeReindexAllResult(value: unknown): ReindexAllResult {
  if (!isReindexAllResult(value)) throw new Error("Invalid reindex all result.");
  return value;
}

export function decodeBotKbAclEntries(value: unknown): BotKbAcl[] {
  if (!Array.isArray(value) || value.length > KNOWLEDGE_LIMITS.bases || !value.every(isBotKbAclEntry)) {
    throw new Error("Invalid bot knowledge ACL entries.");
  }
  return value;
}

export function decodeChannelKbPolicies(value: unknown): ChannelKbPolicy[] {
  if (!Array.isArray(value) || value.length > KNOWLEDGE_LIMITS.bindings || !value.every(isChannelKbPolicy)) {
    throw new Error("Invalid channel knowledge policies.");
  }
  return value;
}

export function decodeChannelKbPolicy(value: unknown): ChannelKbPolicy {
  if (!isChannelKbPolicy(value)) throw new Error("Invalid channel knowledge policy.");
  return value;
}

export function decodeKnowledgeKbBindings(value: unknown): KnowledgeKbBindings {
  if (!isKnowledgeKbBindings(value)) throw new Error("Invalid knowledge bindings.");
  return value;
}

export function decodeAclAuditLogEntries(value: unknown): AclAuditEntry[] {
  if (!Array.isArray(value) || value.length > KNOWLEDGE_LIMITS.auditLogs || !value.every(isAclAuditLogEntry)) {
    throw new Error("Invalid ACL audit logs.");
  }
  return value;
}

export function decodeKnowledgeDocProgressEvent(value: unknown): KnowledgeDocProgressEvent {
  if (!isKnowledgeDocProgressEvent(value)) throw new Error("Invalid document progress event.");
  return value;
}

export function decodePickedKnowledgeFiles(value: unknown): string[] {
  if (!isBoundedStringList(value, KNOWLEDGE_LIMITS.importBatch, KNOWLEDGE_LIMITS.path)) {
    throw new Error("Invalid picked knowledge file paths.");
  }
  return value;
}

export function decodePickedKnowledgeDirectory(value: unknown): string | null {
  if (value === null) return null;
  if (!isBoundedString(value, KNOWLEDGE_LIMITS.path) || value.trim().length === 0) {
    throw new Error("Invalid picked knowledge directory path.");
  }
  return value;
}

// --- Main Input Parsers (renderer / HTTP -> main boundary) ---

function expectRecord(value: unknown, message: string): DynamicRecord {
  if (!isDynamicRecord(value)) throw new Error(message);
  return value;
}

function expectIdentifier(value: unknown, field: string): string {
  if (!isIdentifier(value)) throw new Error(`Invalid ${field}.`);
  return value;
}

function expectNonEmptyBoundedString(value: unknown, field: string, maxLen: number): string {
  if (!isString(value)) throw new Error(`${field} must be a string.`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) throw new Error(`Invalid ${field}.`);
  return trimmed;
}

function optionalBoundedString(value: unknown, field: string, maxLen: number): string | undefined {
  if (value === undefined) return undefined;
  if (!isBoundedString(value, maxLen)) throw new Error(`Invalid ${field}.`);
  return value;
}

function optionalNullableBoundedString(value: unknown, field: string, maxLen: number): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isBoundedString(value, maxLen)) throw new Error(`Invalid ${field}.`);
  return value;
}

function optionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (!isBoolean(value)) throw new Error(`Invalid ${field}.`);
  return value;
}

function optionalIntRange(value: unknown, field: string, min: number, max: number): number | undefined {
  if (value === undefined) return undefined;
  if (!integerInRange(value, min, max)) throw new Error(`Invalid ${field}.`);
  return value;
}

export function parseKnowledgeId(value: unknown, field = "id"): string {
  return expectIdentifier(value, field);
}

export function parseCreateKnowledgeBaseInput(value: unknown): CreateKnowledgeBaseInput {
  const rec = expectRecord(value, "Invalid create knowledge base input.");
  const name = expectNonEmptyBoundedString(rec.name, "name", KNOWLEDGE_LIMITS.baseName);
  const description = optionalBoundedString(rec.description, "description", KNOWLEDGE_LIMITS.description);
  const iconName = optionalBoundedString(rec.iconName, "iconName", KNOWLEDGE_LIMITS.iconName);
  const iconUrl = optionalBoundedString(rec.iconUrl, "iconUrl", KNOWLEDGE_LIMITS.iconUrl);
  const defaultOpen = optionalBoolean(rec.defaultOpen, "defaultOpen");
  const maxDocuments = optionalIntRange(rec.maxDocuments, "maxDocuments", 0, KNOWLEDGE_LIMITS.maxDocumentsPerBase);
  const embeddingMode =
    rec.embeddingMode === undefined
      ? undefined
      : isOneOf(KNOWLEDGE_EMBEDDING_MODES, rec.embeddingMode)
        ? rec.embeddingMode
        : (() => {
            throw new Error("Invalid embeddingMode.");
          })();
  const embeddingModel = optionalNullableBoundedString(
    rec.embeddingModel,
    "embeddingModel",
    KNOWLEDGE_LIMITS.modelName,
  );
  const chunkSize = optionalIntRange(
    rec.chunkSize,
    "chunkSize",
    KNOWLEDGE_LIMITS.chunkSizeMin,
    KNOWLEDGE_LIMITS.chunkSizeMax,
  );
  const chunkOverlap = optionalIntRange(rec.chunkOverlap, "chunkOverlap", 0, KNOWLEDGE_LIMITS.chunkOverlapMax);
  return {
    name,
    description,
    iconName,
    iconUrl,
    defaultOpen,
    maxDocuments,
    embeddingMode,
    embeddingModel,
    chunkSize,
    chunkOverlap,
  };
}

export function parseUpdateKnowledgeBaseInput(value: unknown): UpdateKnowledgeBaseInput {
  const rec = expectRecord(value, "Invalid update knowledge base input.");
  const kbId = expectIdentifier(rec.kbId, "kbId");
  const name =
    rec.name === undefined ? undefined : expectNonEmptyBoundedString(rec.name, "name", KNOWLEDGE_LIMITS.baseName);
  const description = optionalBoundedString(rec.description, "description", KNOWLEDGE_LIMITS.description);
  const iconName = optionalBoundedString(rec.iconName, "iconName", KNOWLEDGE_LIMITS.iconName);
  const iconUrl = optionalBoundedString(rec.iconUrl, "iconUrl", KNOWLEDGE_LIMITS.iconUrl);
  const defaultOpen = optionalBoolean(rec.defaultOpen, "defaultOpen");
  const maxDocuments = optionalIntRange(rec.maxDocuments, "maxDocuments", 0, KNOWLEDGE_LIMITS.maxDocumentsPerBase);
  const embeddingMode =
    rec.embeddingMode === undefined
      ? undefined
      : isOneOf(KNOWLEDGE_EMBEDDING_MODES, rec.embeddingMode)
        ? rec.embeddingMode
        : (() => {
            throw new Error("Invalid embeddingMode.");
          })();
  const embeddingModel = optionalNullableBoundedString(
    rec.embeddingModel,
    "embeddingModel",
    KNOWLEDGE_LIMITS.modelName,
  );
  const chunkSize = optionalIntRange(
    rec.chunkSize,
    "chunkSize",
    KNOWLEDGE_LIMITS.chunkSizeMin,
    KNOWLEDGE_LIMITS.chunkSizeMax,
  );
  const chunkOverlap = optionalIntRange(rec.chunkOverlap, "chunkOverlap", 0, KNOWLEDGE_LIMITS.chunkOverlapMax);
  return {
    kbId,
    name,
    description,
    iconName,
    iconUrl,
    defaultOpen,
    maxDocuments,
    embeddingMode,
    embeddingModel,
    chunkSize,
    chunkOverlap,
  };
}

export function parseListKnowledgeDocumentsInput(value: unknown): ListKnowledgeDocumentsInput {
  const rec = expectRecord(value, "Invalid list documents input.");
  return {
    kbId: expectIdentifier(rec.kbId, "kbId"),
    prefix: optionalNullableBoundedString(rec.prefix, "prefix", KNOWLEDGE_LIMITS.path),
  };
}

export function parseCreateKnowledgeFolderInput(value: unknown): CreateKnowledgeFolderInput {
  const rec = expectRecord(value, "Invalid create folder input.");
  return {
    kbId: expectIdentifier(rec.kbId, "kbId"),
    path: expectNonEmptyBoundedString(rec.path, "path", KNOWLEDGE_LIMITS.path),
  };
}

export function parseImportKnowledgeFilesInput(value: unknown): ImportKnowledgeFilesInput {
  const rec = expectRecord(value, "Invalid import files input.");
  const kbId = expectIdentifier(rec.kbId, "kbId");
  const folderPath = optionalNullableBoundedString(rec.folderPath, "folderPath", KNOWLEDGE_LIMITS.path);
  if (
    !Array.isArray(rec.filePaths) ||
    rec.filePaths.length === 0 ||
    rec.filePaths.length > KNOWLEDGE_LIMITS.importBatch ||
    !rec.filePaths.every((item) => isBoundedString(item, KNOWLEDGE_LIMITS.path) && item.trim().length > 0)
  ) {
    throw new Error("Invalid filePaths.");
  }
  return { kbId, folderPath, filePaths: rec.filePaths };
}

export function parseImportKnowledgeFromLibraryInput(value: unknown): ImportKnowledgeFromLibraryInput {
  const rec = expectRecord(value, "Invalid import from library input.");
  const kbId = expectIdentifier(rec.kbId, "kbId");
  const folderPath = optionalNullableBoundedString(rec.folderPath, "folderPath", KNOWLEDGE_LIMITS.path);
  const agentId = expectIdentifier(rec.agentId, "agentId");
  if (
    !Array.isArray(rec.relativePaths) ||
    rec.relativePaths.length === 0 ||
    rec.relativePaths.length > KNOWLEDGE_LIMITS.importBatch ||
    !rec.relativePaths.every((item) => isBoundedString(item, KNOWLEDGE_LIMITS.path) && item.trim().length > 0)
  ) {
    throw new Error("Invalid relativePaths.");
  }
  return { kbId, folderPath, agentId, relativePaths: rec.relativePaths };
}

export function parseCreateKnowledgeNoteInput(value: unknown): CreateKnowledgeNoteInput {
  const rec = expectRecord(value, "Invalid create note input.");
  const kbId = expectIdentifier(rec.kbId, "kbId");
  const folderPath = optionalNullableBoundedString(rec.folderPath, "folderPath", KNOWLEDGE_LIMITS.path);
  const title = expectNonEmptyBoundedString(rec.title, "title", KNOWLEDGE_LIMITS.docTitle);
  if (!isBoundedString(rec.content, KNOWLEDGE_LIMITS.noteBytes)) {
    throw new Error("Invalid note content.");
  }
  const format =
    rec.format === undefined
      ? undefined
      : rec.format === "md" || rec.format === "txt"
        ? rec.format
        : (() => {
            throw new Error("Invalid format.");
          })();
  const origin =
    rec.origin === undefined
      ? undefined
      : isOneOf(KNOWLEDGE_DOC_ORIGINS, rec.origin)
        ? rec.origin
        : (() => {
            throw new Error("Invalid origin.");
          })();
  return { kbId, folderPath, title, content: rec.content, format, origin };
}

export function parseUpdateKnowledgeNoteInput(value: unknown): UpdateKnowledgeNoteInput {
  const rec = expectRecord(value, "Invalid update note input.");
  const docId = expectIdentifier(rec.docId, "docId");
  const title =
    rec.title === undefined ? undefined : expectNonEmptyBoundedString(rec.title, "title", KNOWLEDGE_LIMITS.docTitle);
  if (!isBoundedString(rec.content, KNOWLEDGE_LIMITS.noteBytes)) {
    throw new Error("Invalid note content.");
  }
  return { docId, title, content: rec.content };
}

export function parseMoveKnowledgeDocumentsInput(value: unknown): MoveKnowledgeDocumentsInput {
  const rec = expectRecord(value, "Invalid move documents input.");
  if (!isIdentifierList(rec.docIds, KNOWLEDGE_LIMITS.moveBatch) || rec.docIds.length === 0) {
    throw new Error("Invalid docIds.");
  }
  const targetKbId = rec.targetKbId === undefined ? undefined : expectIdentifier(rec.targetKbId, "targetKbId");
  if (!isBoundedString(rec.targetFolderPath, KNOWLEDGE_LIMITS.path)) {
    throw new Error("Invalid targetFolderPath.");
  }
  return { docIds: rec.docIds, targetKbId, targetFolderPath: rec.targetFolderPath };
}

export function parseRenameKnowledgeDocumentInput(value: unknown): RenameKnowledgeDocumentInput {
  const rec = expectRecord(value, "Invalid rename document input.");
  const rawName = rec.newName !== undefined ? rec.newName : rec.title;
  return {
    docId: expectIdentifier(rec.docId, "docId"),
    newName: expectNonEmptyBoundedString(rawName, "newName", KNOWLEDGE_LIMITS.docTitle),
  };
}

export function parseListKnowledgeDocumentChunksInput(value: unknown): ListKnowledgeDocumentChunksInput {
  const rec = expectRecord(value, "Invalid list chunks input.");
  const docId = expectIdentifier(rec.docId, "docId");
  const offset =
    rec.offset === undefined
      ? undefined
      : isNonNegativeInt(rec.offset)
        ? rec.offset
        : (() => {
            throw new Error("Invalid offset.");
          })();
  const limit = optionalIntRange(rec.limit, "limit", 1, 2_000);
  return { docId, offset, limit };
}

export function parseKnowledgeSearchTestInput(value: unknown): KnowledgeSearchTestInput {
  const rec = expectRecord(value, "Invalid search test input.");
  const query = expectNonEmptyBoundedString(rec.query, "query", KNOWLEDGE_LIMITS.searchQuery);
  const kbIds =
    rec.kbIds === undefined
      ? undefined
      : isIdentifierList(rec.kbIds, KNOWLEDGE_LIMITS.bases)
        ? rec.kbIds
        : (() => {
            throw new Error("Invalid kbIds.");
          })();
  const docIds =
    rec.docIds === undefined
      ? undefined
      : isIdentifierList(rec.docIds, KNOWLEDGE_LIMITS.documents)
        ? rec.docIds
        : (() => {
            throw new Error("Invalid docIds.");
          })();
  const topK = optionalIntRange(rec.topK, "topK", 1, KNOWLEDGE_LIMITS.searchHits);
  return { query, kbIds, docIds, topK };
}

export function parseUpdateKnowledgeEngineSettingsInput(value: unknown): UpdateKnowledgeEngineSettingsInput {
  const rec = expectRecord(value, "Invalid engine settings input.");
  const embeddingMode =
    rec.embeddingMode === undefined
      ? undefined
      : isOneOf(KNOWLEDGE_EMBEDDING_MODES, rec.embeddingMode)
        ? rec.embeddingMode
        : (() => {
            throw new Error("Invalid embeddingMode.");
          })();
  const rerankMode =
    rec.rerankMode === undefined
      ? undefined
      : isOneOf(KNOWLEDGE_RERANK_MODES, rec.rerankMode)
        ? rec.rerankMode
        : (() => {
            throw new Error("Invalid rerankMode.");
          })();
  const ocrMode =
    rec.ocrMode === undefined
      ? undefined
      : isOneOf(KNOWLEDGE_OCR_MODES, rec.ocrMode)
        ? rec.ocrMode
        : (() => {
            throw new Error("Invalid ocrMode.");
          })();
  return {
    embeddingMode,
    remoteEmbeddingBaseUrl: optionalBoundedString(
      rec.remoteEmbeddingBaseUrl,
      "remoteEmbeddingBaseUrl",
      KNOWLEDGE_LIMITS.url,
    ),
    remoteEmbeddingApiKey: optionalNullableBoundedString(
      rec.remoteEmbeddingApiKey,
      "remoteEmbeddingApiKey",
      KNOWLEDGE_LIMITS.apiKey,
    ),
    remoteEmbeddingModel: optionalBoundedString(
      rec.remoteEmbeddingModel,
      "remoteEmbeddingModel",
      KNOWLEDGE_LIMITS.modelName,
    ),
    localOnnxModelId: optionalBoundedString(rec.localOnnxModelId, "localOnnxModelId", KNOWLEDGE_LIMITS.modelName),
    localOnnxCustomMirrorUrl: optionalBoundedString(
      rec.localOnnxCustomMirrorUrl,
      "localOnnxCustomMirrorUrl",
      KNOWLEDGE_LIMITS.url,
    ),
    rerankMode,
    rerankBaseUrl: optionalBoundedString(rec.rerankBaseUrl, "rerankBaseUrl", KNOWLEDGE_LIMITS.url),
    rerankApiKey: optionalNullableBoundedString(rec.rerankApiKey, "rerankApiKey", KNOWLEDGE_LIMITS.apiKey),
    rerankModel: optionalBoundedString(rec.rerankModel, "rerankModel", KNOWLEDGE_LIMITS.modelName),
    rerankTimeoutMs: optionalIntRange(
      rec.rerankTimeoutMs,
      "rerankTimeoutMs",
      KNOWLEDGE_LIMITS.timeoutMinMs,
      KNOWLEDGE_LIMITS.timeoutMaxMs,
    ),
    ocrMode,
    ocrBaseUrl: optionalBoundedString(rec.ocrBaseUrl, "ocrBaseUrl", KNOWLEDGE_LIMITS.url),
    ocrApiKey: optionalNullableBoundedString(rec.ocrApiKey, "ocrApiKey", KNOWLEDGE_LIMITS.apiKey),
    ocrModel: optionalBoundedString(rec.ocrModel, "ocrModel", KNOWLEDGE_LIMITS.modelName),
    ocrTimeoutMs: optionalIntRange(
      rec.ocrTimeoutMs,
      "ocrTimeoutMs",
      KNOWLEDGE_LIMITS.timeoutMinMs,
      KNOWLEDGE_LIMITS.timeoutMaxMs,
    ),
    defaultChunkSize: optionalIntRange(
      rec.defaultChunkSize,
      "defaultChunkSize",
      KNOWLEDGE_LIMITS.chunkSizeMin,
      KNOWLEDGE_LIMITS.chunkSizeMax,
    ),
    defaultChunkOverlap: optionalIntRange(
      rec.defaultChunkOverlap,
      "defaultChunkOverlap",
      0,
      KNOWLEDGE_LIMITS.chunkOverlapMax,
    ),
  };
}

export function parseTestEmbeddingInput(value: unknown): TestEmbeddingInput | undefined {
  if (value === undefined) return undefined;
  const rec = expectRecord(value, "Invalid test embedding input.");
  const backend =
    rec.backend === undefined
      ? undefined
      : isOneOf(KNOWLEDGE_EMBEDDING_MODES, rec.backend)
        ? rec.backend
        : (() => {
            throw new Error("Invalid backend.");
          })();
  return {
    backend,
    baseUrl: optionalBoundedString(rec.baseUrl, "baseUrl", KNOWLEDGE_LIMITS.url),
    apiKey: optionalBoundedString(rec.apiKey, "apiKey", KNOWLEDGE_LIMITS.apiKey),
    model: optionalBoundedString(rec.model, "model", KNOWLEDGE_LIMITS.modelName),
    text: optionalBoundedString(rec.text, "text", KNOWLEDGE_LIMITS.searchQuery),
  };
}

export function parseReindexAllInput(value: unknown): ReindexAllInput | undefined {
  if (value === undefined) return undefined;
  const rec = expectRecord(value, "Invalid reindex all input.");
  const kbId = rec.kbId === undefined ? undefined : expectIdentifier(rec.kbId, "kbId");
  const embeddingMode =
    rec.embeddingMode === undefined
      ? undefined
      : isOneOf(KNOWLEDGE_EMBEDDING_MODES, rec.embeddingMode)
        ? rec.embeddingMode
        : (() => {
            throw new Error("Invalid embeddingMode.");
          })();
  const embeddingModel = optionalNullableBoundedString(
    rec.embeddingModel,
    "embeddingModel",
    KNOWLEDGE_LIMITS.modelName,
  );
  return { kbId, embeddingMode, embeddingModel };
}

export function parseDownloadOnnxModelInput(value: unknown): DownloadOnnxModelInput {
  const rec = expectRecord(value, "Invalid download ONNX model input.");
  return {
    modelId: expectNonEmptyBoundedString(rec.modelId, "modelId", KNOWLEDGE_LIMITS.modelName),
    customMirrorUrl: optionalBoundedString(rec.customMirrorUrl, "customMirrorUrl", KNOWLEDGE_LIMITS.url),
  };
}

export function parseOnnxModelId(value: unknown): string {
  return expectNonEmptyBoundedString(value, "modelId", KNOWLEDGE_LIMITS.modelName);
}

export function parseSetBotKbsInput(value: unknown): SetBotKbsInput {
  const rec = expectRecord(value, "Invalid set bot kbs input.");
  const botId = expectIdentifier(rec.botId, "botId");
  if (!isIdentifierList(rec.kbIds, KNOWLEDGE_LIMITS.bases)) {
    throw new Error("Invalid kbIds.");
  }
  const permBits = optionalIntRange(rec.permBits, "permBits", 1, 255);
  const grantedBy =
    rec.grantedBy === undefined
      ? undefined
      : expectNonEmptyBoundedString(rec.grantedBy, "grantedBy", INPUT_LIMITS.identifier);
  return { botId, kbIds: rec.kbIds, permBits, grantedBy };
}

export function parseSetChannelKbPolicyInput(value: unknown): SetChannelKbPolicyInput {
  const rec = expectRecord(value, "Invalid set channel policy input.");
  const channelId = expectNonEmptyBoundedString(rec.channelId, "channelId", 256);
  if (!isOneOf(KNOWLEDGE_CHANNEL_TYPES, rec.channelType)) {
    throw new Error("Invalid channelType.");
  }
  const channelType = rec.channelType;
  if (!isOneOf(KNOWLEDGE_CHANNEL_POLICY_MODES, rec.policyMode)) {
    throw new Error("Invalid policyMode.");
  }
  const policyMode = rec.policyMode;
  if (channelType !== "desktop_channel" && policyMode === "INHERIT_BOT") {
    throw new Error("External IM channels cannot use INHERIT_BOT policy.");
  }
  const displayName = optionalBoundedString(rec.displayName, "displayName", KNOWLEDGE_LIMITS.docTitle);
  const kbIds =
    rec.kbIds === undefined
      ? undefined
      : isIdentifierList(rec.kbIds, KNOWLEDGE_LIMITS.bases)
        ? rec.kbIds
        : (() => {
            throw new Error("Invalid kbIds.");
          })();
  return { channelId, channelType, displayName, policyMode, kbIds };
}

export function parseRevokeKbBindingInput(value: unknown): RevokeKbBindingInput {
  const rec = expectRecord(value, "Invalid revoke binding input.");
  const kbId = expectIdentifier(rec.kbId, "kbId");
  if (rec.targetKind !== "bot" && rec.targetKind !== "channel") {
    throw new Error("Invalid targetKind.");
  }
  const targetId = expectNonEmptyBoundedString(rec.targetId, "targetId", 256);
  return { kbId, targetKind: rec.targetKind, targetId };
}

export function parseListAclAuditLogsInput(value: unknown): ListAclAuditLogsInput | undefined {
  if (value === undefined) return undefined;
  const rec = expectRecord(value, "Invalid list audit logs input.");
  const kbId = rec.kbId === undefined ? undefined : expectIdentifier(rec.kbId, "kbId");
  const botId = rec.botId === undefined ? undefined : expectIdentifier(rec.botId, "botId");
  const channelId =
    rec.channelId === undefined ? undefined : expectNonEmptyBoundedString(rec.channelId, "channelId", 256);
  const eventType =
    rec.eventType === undefined
      ? undefined
      : isOneOf(KNOWLEDGE_ACL_AUDIT_EVENT_TYPES, rec.eventType)
        ? rec.eventType
        : (() => {
            throw new Error("Invalid eventType.");
          })();
  const limit = optionalIntRange(rec.limit, "limit", 1, KNOWLEDGE_LIMITS.auditLogs);
  const offset =
    rec.offset === undefined
      ? undefined
      : isNonNegativeInt(rec.offset)
        ? rec.offset
        : (() => {
            throw new Error("Invalid offset.");
          })();
  return { kbId, botId, channelId, eventType, limit, offset };
}
