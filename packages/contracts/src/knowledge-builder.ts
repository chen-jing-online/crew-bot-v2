import { INPUT_LIMITS } from "./input-limits";
import { integerInRange, isBoundedString, isFiniteNumber, isIdentifier } from "./ipc-bounded-values";
import {
  type ChannelType,
  KNOWLEDGE_CHANNEL_TYPES,
  KNOWLEDGE_EMBEDDING_MODES,
  KNOWLEDGE_LIMITS,
  KNOWLEDGE_MAX_FILE_BYTES,
  KNOWLEDGE_OCR_MODES,
  KNOWLEDGE_RERANK_MODES,
  type KnowledgeEmbeddingMode,
  type KnowledgeOcrMode,
  type KnowledgeRerankMode,
} from "./knowledge";
import { type DynamicRecord, isBoolean, isDynamicRecord, isOneOf, isString } from "./runtime-values";

export const KB_BUILDER_LIMITS = {
  maxScanFiles: 5_000,
  maxScanTotalBytes: 2 * 1024 * 1024 * 1024,
  maxSingleFileBytes: KNOWLEDGE_MAX_FILE_BYTES,
  scanSessionTtlMs: 2 * 60 * 60 * 1_000,
  maxIgnorePatterns: 64,
  maxIgnorePatternChars: 256,
  maxSampleFilesPerCall: 30,
  maxSampleFilesPerSession: 60,
  sampleExcerptChars: 600,
  sampleTocMaxNodes: 40,
  maxPlanBases: 50,
  maxPlanItems: 5_000,
  maxPlanAgents: 50,
  maxChannelAllowlistEntries: 100,
  maxVerifyCoreQueries: 3,
  fixedOutOfKbQuery: "请问量子反重力飞船第99号星际保修协议的违约金比例是多少？",
  maxPromptChars: 16_000,
  maxExcludedSamples: 10,
  maxScanDepth: 64,
  maxPlanSummaryChars: 2_000,
  maxRefIdChars: 64,
  maxTargetPathChars: 1_024,
  maxModelLabelChars: 256,
  maxReplyChars: 64_000,
  maxBuilderSteps: 16,
  frefPattern: /^fref_[A-Za-z0-9_-]{6,64}$/,
} as const;

export const KB_BUILDER_TOOL_NAMES = [
  "kb_inspect_environment",
  "kb_scan_source",
  "kb_sample_scanned_files",
  "kb_propose_build_plan",
] as const;
export type KbBuilderToolName = (typeof KB_BUILDER_TOOL_NAMES)[number];

export const KB_BUILD_RUN_STATUSES = [
  "running",
  "paused",
  "completed",
  "completed_with_errors",
  "cancelled",
  "undone",
] as const;
export type KbBuildRunStatus = (typeof KB_BUILD_RUN_STATUSES)[number];

export const KB_BUILD_ITEM_STATUSES = ["pending", "copying", "indexing", "done", "failed", "skipped"] as const;
export type KbBuildItemStatus = (typeof KB_BUILD_ITEM_STATUSES)[number];

export const KB_EXCLUDED_CATEGORIES = [
  "video",
  "archive",
  "image_ocr_off",
  "oversized",
  "unsupported",
  "symlink",
  "duplicate_hash",
  "blacklisted",
  "unreadable",
  "truncated_cap",
] as const;
export type KbExcludedCategory = (typeof KB_EXCLUDED_CATEGORIES)[number];

export const KB_BUILDER_EVENT_TYPES = [
  "text_delta",
  "tool_call",
  "tool_result",
  "plan_ready",
  "error",
  "done",
] as const;
export type KbBuilderEventType = (typeof KB_BUILDER_EVENT_TYPES)[number];

export const KB_SMOKE_VERIFY_STATUSES = ["verified", "partial", "empty"] as const;
export type KbSmokeVerifyStatus = (typeof KB_SMOKE_VERIFY_STATUSES)[number];

// --- Core DTOs ---

export interface KbExcludedSample {
  relativePath: string;
  byteSize: number;
  detail?: string | undefined;
}

export interface KbExcludedGroup {
  count: number;
  totalBytes: number;
  samples: KbExcludedSample[];
}

export type KbExcludedSummary = Record<KbExcludedCategory, KbExcludedGroup>;

export interface KbScanWhitelist {
  document: string[];
  spreadsheet: string[];
  pdf: string[];
  markdown: string[];
  presentation: string[];
  text: string[];
  image: string[];
  ocrEnabled: boolean;
}

export interface KbScanCostEstimate {
  rawDirBytes: number;
  filteredBytes: number;
  netNewDiskBytes: number;
  freeDiskBytes: number;
  diskEnough: boolean;
  over1GbWarning: boolean;
  estimatedTokensMin: number;
  estimatedTokensMax: number;
  estimatedCostCnyRange: [number, number];
  estimatedDurationSeconds: number;
  warnings: string[];
}

export interface KbScanItemSummary {
  fileRefId: string;
  relativePath: string;
  filename: string;
  ext: string;
  byteSize: number;
  mtimeMs: number;
  sha256: string;
  isDraftOrTemp: boolean;
  duplicateOfFileRefId: string | null;
  suggestedFolder: string;
}

export interface KbScanSourceInput {
  rootPath: string;
  maxDepth?: number | undefined;
  ignorePatterns?: string[] | undefined;
}

export interface KbScanResult {
  scanSessionId: string;
  rootLabel: string;
  expiresAt: string;
  truncated: boolean;
  totalCandidatesSeen: number;
  admittedCount: number;
  admittedBytes: number;
  whitelist: KbScanWhitelist;
  items: KbScanItemSummary[];
  excludedSummary: KbExcludedSummary;
  costEstimate: KbScanCostEstimate;
  dedupSavedBytes: number;
  draftOrTempCount: number;
}

export interface KbSampleScannedFilesInput {
  scanSessionId: string;
  fileRefIds: string[];
}

export interface KbSampleTocItem {
  title: string;
  level: number;
  page?: number | undefined;
}

export interface KbSampleFileSnippet {
  fileRefId: string;
  relativePath: string;
  ext: string;
  byteSize: number;
  excerpt: string;
  toc: KbSampleTocItem[];
  truncated: boolean;
  redactedCount: number;
  redactedKinds: string[];
  error?: string | undefined;
}

export interface KbSampleScannedFilesResult {
  scanSessionId: string;
  samples: KbSampleFileSnippet[];
  totalRedactedCount: number;
  disclosedFileCount: number;
  zeroExternalDisclosure: boolean;
  modelLabel: string;
}

export interface KbInspectEnvInput {
  scanSessionId?: string | undefined;
}

export interface KbEnvironmentReport {
  cloudEmbeddingConfigured: boolean;
  cloudRerankConfigured: boolean;
  cloudVisionOcrConfigured: boolean;
  localOnnxAvailable: boolean;
  installedOnnxModels: string[];
  activeModelIsLocal: boolean;
  scannedPageRatio: number | null;
  recommendedEmbeddingMode: KnowledgeEmbeddingMode;
  recommendedOcrMode: KnowledgeOcrMode;
  recommendedRerankMode: KnowledgeRerankMode;
  reasons: string[];
}

export type KbBuildPlanTargetBase =
  | {
      mode: "create";
      name: string;
      description?: string | undefined;
      iconName?: string | undefined;
      embeddingMode?: KnowledgeEmbeddingMode | undefined;
      chunkSize?: number | undefined;
      chunkOverlap?: number | undefined;
    }
  | {
      mode: "existing";
      kbId: string;
    };

export interface KbBuildPlanBaseEntry {
  refId: string;
  target: KbBuildPlanTargetBase;
  mountAgentIds?: string[] | undefined;
}

export interface KbBuildPlanItem {
  fileRefId: string;
  targetBaseRef: string;
  folderPath: string;
  title: string;
  exclude?: boolean | undefined;
}

export interface KbBuildPlan {
  planId: string;
  scanSessionId: string;
  summary: string;
  bases: KbBuildPlanBaseEntry[];
  items: KbBuildPlanItem[];
  recommendedVerifyQueries: string[];
}

export interface KbExternalChannelAllowlistEntry {
  channelId: string;
  channelType: Exclude<ChannelType, "desktop_channel">;
  displayName?: string | undefined;
  targetBaseRefs: string[];
}

export interface ApplyBuildPlanInput {
  plan: KbBuildPlan;
  externalChannelAllowlist?: KbExternalChannelAllowlistEntry[] | undefined;
}

export interface KbBuildRun {
  buildId: string;
  scanSessionId: string;
  planId: string;
  targetKbIds: string[];
  createdNewKbIds: string[];
  status: KbBuildRunStatus;
  totalItems: number;
  completedItems: number;
  failedItems: number;
  skippedItems: number;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface KbBuildItem {
  id: string;
  buildId: string;
  fileRefId: string;
  kbId: string;
  targetPath: string;
  title: string;
  docId: string | null;
  blobRelPath: string | null;
  action: "create" | "skip";
  status: KbBuildItemStatus;
  errorMessage: string | null;
  updatedAt: string;
}

export interface KbBuildRunDetail {
  run: KbBuildRun;
  items: KbBuildItem[];
}

export interface KbBuildProgressEvent {
  buildId: string;
  status: KbBuildRunStatus;
  completed: number;
  failed: number;
  total: number;
  currentItem: {
    itemId: string;
    fileRefId: string;
    title: string;
    status: KbBuildItemStatus;
  } | null;
  createdKbId: string | null;
  createdDocId: string | null;
}

export interface KbBuildRunIdInput {
  buildId: string;
}

export interface KbBuilderSendInput {
  sessionId?: string | undefined;
  prompt: string;
  scanRootHint?: string | undefined;
}

export interface KbBuilderSendResult {
  sessionId: string;
  reply: string;
  plan: KbBuildPlan | null;
  disclosedFileCount: number;
  zeroExternalDisclosure: boolean;
  modelLabel: string;
  totalRedactedCount: number;
}

export interface KbBuilderCancelInput {
  sessionId: string;
}

export interface KbBuilderCancelResult {
  cancelled: boolean;
}

export type KbBuilderEvent =
  | {
      type: "text_delta";
      sessionId: string;
      delta: string;
    }
  | {
      type: "tool_call";
      sessionId: string;
      toolName: KbBuilderToolName;
      callId: string;
    }
  | {
      type: "tool_result";
      sessionId: string;
      toolName: KbBuilderToolName;
      callId: string;
      summary: string;
      disclosedFileCount: number;
      zeroExternalDisclosure: boolean;
    }
  | {
      type: "plan_ready";
      sessionId: string;
      plan: KbBuildPlan;
    }
  | {
      type: "error";
      sessionId: string;
      message: string;
    }
  | {
      type: "done";
      sessionId: string;
      result: KbBuilderSendResult;
      disclosedFileCount: number;
      zeroExternalDisclosure: boolean;
    };

export interface KbSmokeVerifyInput {
  kbId: string;
  queries: string[];
}

export interface KbSmokeVerifyHit {
  docId: string;
  docTitle: string;
  headingPath: string;
  snippet: string;
  score: number;
}

export interface KbSmokeVerifyQueryResult {
  query: string;
  isOutOfKb: boolean;
  notFound: boolean;
  hitCount: number;
  topHit: KbSmokeVerifyHit | null;
}

export interface KbSmokeVerifyResult {
  kbId: string;
  status: KbSmokeVerifyStatus;
  results: KbSmokeVerifyQueryResult[];
}

export interface KbUndoBuildRunResult {
  buildId: string;
  status: "undone";
  deletedDocCount: number;
  deletedBaseCount: number;
  deletedCasCount: number;
  revertedAclCount: number;
}

// --- Forbidden Key Sets & Helpers ---

const FORBIDDEN_PLAN_PATH_KEYS = new Set<string>([
  "path",
  "filePath",
  "rootPath",
  "sourcePath",
  "absolutePath",
  "absPath",
  "dir",
  "directory",
  "cwd",
  "fsPath",
  "localPath",
]);

const FORBIDDEN_PLAN_CHANNEL_KEYS = new Set<string>([
  "channelBindings",
  "channelPolicies",
  "externalChannelAllowlist",
  "channels",
  "channelId",
  "channelType",
  "feishu",
  "dingtalk",
  "wecom",
  "qq",
]);

const ALLOWED_SCAN_SOURCE_KEYS = new Set<string>(["rootPath", "maxDepth", "ignorePatterns"]);
const ALLOWED_SAMPLE_FILES_KEYS = new Set<string>(["scanSessionId", "fileRefIds"]);
const ALLOWED_PLAN_KEYS = new Set<string>([
  "planId",
  "scanSessionId",
  "summary",
  "bases",
  "items",
  "recommendedVerifyQueries",
]);
const ALLOWED_PLAN_BASE_ENTRY_KEYS = new Set<string>(["refId", "target", "mountAgentIds"]);
const ALLOWED_PLAN_TARGET_CREATE_KEYS = new Set<string>([
  "mode",
  "name",
  "description",
  "iconName",
  "embeddingMode",
  "chunkSize",
  "chunkOverlap",
]);
const ALLOWED_PLAN_TARGET_EXISTING_KEYS = new Set<string>(["mode", "kbId"]);
const ALLOWED_PLAN_ITEM_KEYS = new Set<string>(["fileRefId", "targetBaseRef", "folderPath", "title", "exclude"]);
const ALLOWED_APPLY_PLAN_KEYS = new Set<string>(["plan", "externalChannelAllowlist"]);
const ALLOWED_CHANNEL_ALLOWLIST_ENTRY_KEYS = new Set<string>([
  "channelId",
  "channelType",
  "displayName",
  "targetBaseRefs",
]);
const ALLOWED_SMOKE_VERIFY_KEYS = new Set<string>(["kbId", "queries"]);
const ALLOWED_BUILDER_SEND_KEYS = new Set<string>(["sessionId", "prompt", "scanRootHint"]);
const ALLOWED_BUILDER_CANCEL_KEYS = new Set<string>(["sessionId"]);
const ALLOWED_INSPECT_ENV_KEYS = new Set<string>(["scanSessionId"]);
const ALLOWED_BUILD_RUN_ID_KEYS = new Set<string>(["buildId"]);

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isNonNegativeFinite(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

function isBoundedStringList(value: unknown, maxLen: number, maxItemLen: number): value is string[] {
  return Array.isArray(value) && value.length <= maxLen && value.every((item) => isBoundedString(item, maxItemLen));
}

function isIdentifierList(value: unknown, maxLen: number): value is string[] {
  return Array.isArray(value) && value.length <= maxLen && value.every(isIdentifier);
}

function isIsoDateString(value: unknown): value is string {
  return isBoundedString(value, 64) && value.length >= 10 && !Number.isNaN(Date.parse(value));
}

function isFileRefId(value: unknown): value is string {
  return isString(value) && KB_BUILDER_LIMITS.frefPattern.test(value);
}

function isInternalAgentId(value: unknown): value is string {
  return (
    isIdentifier(value) &&
    !value.includes(":") &&
    !value.includes("/") &&
    !value.includes("\\") &&
    !value.includes("..") &&
    !/\s/.test(value)
  );
}

function isExternalChannelType(value: unknown): value is Exclude<ChannelType, "desktop_channel"> {
  return isOneOf(KNOWLEDGE_CHANNEL_TYPES, value) && value !== "desktop_channel";
}

function assertAllowedKeys(rec: DynamicRecord, allowed: ReadonlySet<string>, label: string): void {
  for (const key of Object.keys(rec)) {
    if (!allowed.has(key)) {
      throw new Error(`Unknown key "${key}" in ${label}.`);
    }
  }
}

function assertNoForbiddenKeysInPlan(value: unknown, seen = new Set<DynamicRecord>(), depth = 0): void {
  if (depth > 32) {
    throw new Error("KbBuildPlan nesting depth exceeded.");
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      assertNoForbiddenKeysInPlan(item, seen, depth + 1);
    }
    return;
  }
  if (!isDynamicRecord(value)) return;
  if (seen.has(value)) {
    throw new Error("Circular reference in KbBuildPlan.");
  }
  seen.add(value);
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_PLAN_PATH_KEYS.has(key)) {
      throw new Error(`Forbidden filesystem path key "${key}" inside KbBuildPlan.`);
    }
    if (FORBIDDEN_PLAN_CHANNEL_KEYS.has(key)) {
      throw new Error(`Forbidden external channel key "${key}" inside KbBuildPlan.`);
    }
    assertNoForbiddenKeysInPlan(nested, seen, depth + 1);
  }
}

function isValidPlanFolderPath(raw: unknown): raw is string {
  if (!isBoundedString(raw, KB_BUILDER_LIMITS.maxTargetPathChars)) return false;
  if (raw === "") return true;
  if (raw.startsWith("/") || raw.startsWith("\\") || raw.includes("\\") || raw.includes(":") || raw.includes("..")) {
    return false;
  }
  const parts = raw.split("/");
  if (parts.some((part) => part === "." || part === ".." || part.length === 0)) {
    return false;
  }
  return true;
}

function isValidPlanTitle(raw: unknown): raw is string {
  if (!isString(raw)) return false;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > KNOWLEDGE_LIMITS.docTitle) return false;
  if (
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("..") ||
    trimmed.includes(":") ||
    trimmed === "."
  ) {
    return false;
  }
  return true;
}

function expectRecord(value: unknown, label: string): DynamicRecord {
  if (!isDynamicRecord(value)) throw new Error(`Invalid ${label}.`);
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

// --- Runtime Type Guards ---

export function isKbExcludedSample(value: unknown): value is KbExcludedSample {
  return (
    isDynamicRecord(value) &&
    !("absPath" in value) &&
    !("absolutePath" in value) &&
    isBoundedString(value.relativePath, INPUT_LIMITS.path) &&
    value.relativePath.length > 0 &&
    isNonNegativeInt(value.byteSize) &&
    (value.detail === undefined || isBoundedString(value.detail, KNOWLEDGE_LIMITS.errorMessage))
  );
}

export function isKbExcludedGroup(value: unknown): value is KbExcludedGroup {
  return (
    isDynamicRecord(value) &&
    isNonNegativeInt(value.count) &&
    isNonNegativeInt(value.totalBytes) &&
    Array.isArray(value.samples) &&
    value.samples.length <= KB_BUILDER_LIMITS.maxExcludedSamples &&
    value.samples.every(isKbExcludedSample)
  );
}

export function isKbExcludedSummary(value: unknown): value is KbExcludedSummary {
  if (!isDynamicRecord(value)) return false;
  for (const category of KB_EXCLUDED_CATEGORIES) {
    if (!isKbExcludedGroup(value[category])) return false;
  }
  return true;
}

export function isKbScanWhitelist(value: unknown): value is KbScanWhitelist {
  return (
    isDynamicRecord(value) &&
    isBoundedStringList(value.document, 32, 32) &&
    isBoundedStringList(value.spreadsheet, 32, 32) &&
    isBoundedStringList(value.pdf, 32, 32) &&
    isBoundedStringList(value.markdown, 32, 32) &&
    isBoundedStringList(value.presentation, 32, 32) &&
    isBoundedStringList(value.text, 32, 32) &&
    isBoundedStringList(value.image, 32, 32) &&
    isBoolean(value.ocrEnabled)
  );
}

export function isKbScanCostEstimate(value: unknown): value is KbScanCostEstimate {
  return (
    isDynamicRecord(value) &&
    isNonNegativeInt(value.rawDirBytes) &&
    isNonNegativeInt(value.filteredBytes) &&
    isNonNegativeInt(value.netNewDiskBytes) &&
    isNonNegativeInt(value.freeDiskBytes) &&
    isBoolean(value.diskEnough) &&
    isBoolean(value.over1GbWarning) &&
    isNonNegativeInt(value.estimatedTokensMin) &&
    isNonNegativeInt(value.estimatedTokensMax) &&
    Array.isArray(value.estimatedCostCnyRange) &&
    value.estimatedCostCnyRange.length === 2 &&
    isNonNegativeFinite(value.estimatedCostCnyRange[0]) &&
    isNonNegativeFinite(value.estimatedCostCnyRange[1]) &&
    isNonNegativeFinite(value.estimatedDurationSeconds) &&
    isBoundedStringList(value.warnings, 64, 512)
  );
}

export function isKbScanItemSummary(value: unknown): value is KbScanItemSummary {
  return (
    isDynamicRecord(value) &&
    !("absPath" in value) &&
    !("absolutePath" in value) &&
    isFileRefId(value.fileRefId) &&
    isBoundedString(value.relativePath, INPUT_LIMITS.path) &&
    value.relativePath.length > 0 &&
    isBoundedString(value.filename, KNOWLEDGE_LIMITS.filename) &&
    value.filename.length > 0 &&
    isBoundedString(value.ext, 32) &&
    isNonNegativeInt(value.byteSize) &&
    isNonNegativeFinite(value.mtimeMs) &&
    isBoundedString(value.sha256, KNOWLEDGE_LIMITS.hash) &&
    isBoolean(value.isDraftOrTemp) &&
    (value.duplicateOfFileRefId === null || isFileRefId(value.duplicateOfFileRefId)) &&
    isBoundedString(value.suggestedFolder, KB_BUILDER_LIMITS.maxTargetPathChars)
  );
}

export function isKbScanResult(value: unknown): value is KbScanResult {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.scanSessionId) &&
    isBoundedString(value.rootLabel, KNOWLEDGE_LIMITS.docTitle) &&
    isIsoDateString(value.expiresAt) &&
    isBoolean(value.truncated) &&
    isNonNegativeInt(value.totalCandidatesSeen) &&
    isNonNegativeInt(value.admittedCount) &&
    isNonNegativeInt(value.admittedBytes) &&
    isKbScanWhitelist(value.whitelist) &&
    Array.isArray(value.items) &&
    value.items.length <= KB_BUILDER_LIMITS.maxScanFiles &&
    value.items.every(isKbScanItemSummary) &&
    isKbExcludedSummary(value.excludedSummary) &&
    isKbScanCostEstimate(value.costEstimate) &&
    isNonNegativeInt(value.dedupSavedBytes) &&
    isNonNegativeInt(value.draftOrTempCount)
  );
}

export function isKbSampleTocItem(value: unknown): value is KbSampleTocItem {
  return (
    isDynamicRecord(value) &&
    isBoundedString(value.title, KNOWLEDGE_LIMITS.docTitle) &&
    integerInRange(value.level, 1, 6) &&
    (value.page === undefined || isNonNegativeInt(value.page))
  );
}

export function isKbSampleFileSnippet(value: unknown): value is KbSampleFileSnippet {
  return (
    isDynamicRecord(value) &&
    !("absPath" in value) &&
    !("absolutePath" in value) &&
    isFileRefId(value.fileRefId) &&
    isBoundedString(value.relativePath, INPUT_LIMITS.path) &&
    isBoundedString(value.ext, 32) &&
    isNonNegativeInt(value.byteSize) &&
    isBoundedString(value.excerpt, KB_BUILDER_LIMITS.sampleExcerptChars * 4) &&
    Array.isArray(value.toc) &&
    value.toc.length <= KB_BUILDER_LIMITS.sampleTocMaxNodes &&
    value.toc.every(isKbSampleTocItem) &&
    isBoolean(value.truncated) &&
    isNonNegativeInt(value.redactedCount) &&
    isBoundedStringList(value.redactedKinds, 32, 64) &&
    (value.error === undefined || isBoundedString(value.error, KNOWLEDGE_LIMITS.errorMessage))
  );
}

export function isKbSampleScannedFilesResult(value: unknown): value is KbSampleScannedFilesResult {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.scanSessionId) &&
    Array.isArray(value.samples) &&
    value.samples.length <= KB_BUILDER_LIMITS.maxSampleFilesPerCall &&
    value.samples.every(isKbSampleFileSnippet) &&
    isNonNegativeInt(value.totalRedactedCount) &&
    isNonNegativeInt(value.disclosedFileCount) &&
    isBoolean(value.zeroExternalDisclosure) &&
    isBoundedString(value.modelLabel, KB_BUILDER_LIMITS.maxModelLabelChars)
  );
}

export function isKbEnvironmentReport(value: unknown): value is KbEnvironmentReport {
  return (
    isDynamicRecord(value) &&
    isBoolean(value.cloudEmbeddingConfigured) &&
    isBoolean(value.cloudRerankConfigured) &&
    isBoolean(value.cloudVisionOcrConfigured) &&
    isBoolean(value.localOnnxAvailable) &&
    isBoundedStringList(value.installedOnnxModels, KNOWLEDGE_LIMITS.presets, KNOWLEDGE_LIMITS.modelName) &&
    isBoolean(value.activeModelIsLocal) &&
    (value.scannedPageRatio === null ||
      (isFiniteNumber(value.scannedPageRatio) && value.scannedPageRatio >= 0 && value.scannedPageRatio <= 1)) &&
    isOneOf(KNOWLEDGE_EMBEDDING_MODES, value.recommendedEmbeddingMode) &&
    isOneOf(KNOWLEDGE_OCR_MODES, value.recommendedOcrMode) &&
    isOneOf(KNOWLEDGE_RERANK_MODES, value.recommendedRerankMode) &&
    isBoundedStringList(value.reasons, 64, 512)
  );
}

export function isKbBuildPlanTargetBase(value: unknown): value is KbBuildPlanTargetBase {
  try {
    assertNoForbiddenKeysInPlan(value);
    parsePlanTargetBase(value);
    return true;
  } catch {
    return false;
  }
}

export function isKbBuildPlanBaseEntry(value: unknown): value is KbBuildPlanBaseEntry {
  try {
    assertNoForbiddenKeysInPlan(value);
    parsePlanBaseEntry(value);
    return true;
  } catch {
    return false;
  }
}

export function isKbBuildPlanItem(value: unknown): value is KbBuildPlanItem {
  try {
    assertNoForbiddenKeysInPlan(value);
    parsePlanItem(value);
    return true;
  } catch {
    return false;
  }
}

export function isKbBuildPlan(value: unknown): value is KbBuildPlan {
  try {
    parseKbBuildPlan(value);
    return true;
  } catch {
    return false;
  }
}

export function isKbExternalChannelAllowlistEntry(value: unknown): value is KbExternalChannelAllowlistEntry {
  try {
    parseExternalChannelAllowlistEntry(value);
    return true;
  } catch {
    return false;
  }
}

export function isApplyBuildPlanInput(value: unknown): value is ApplyBuildPlanInput {
  try {
    parseApplyBuildPlanInput(value);
    return true;
  } catch {
    return false;
  }
}

export function isKbBuildRun(value: unknown): value is KbBuildRun {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.buildId) &&
    isIdentifier(value.scanSessionId) &&
    isIdentifier(value.planId) &&
    isIdentifierList(value.targetKbIds, KB_BUILDER_LIMITS.maxPlanBases) &&
    isIdentifierList(value.createdNewKbIds, KB_BUILDER_LIMITS.maxPlanBases) &&
    isOneOf(KB_BUILD_RUN_STATUSES, value.status) &&
    isNonNegativeInt(value.totalItems) &&
    isNonNegativeInt(value.completedItems) &&
    isNonNegativeInt(value.failedItems) &&
    isNonNegativeInt(value.skippedItems) &&
    (value.errorMessage === null || isBoundedString(value.errorMessage, KNOWLEDGE_LIMITS.errorMessage)) &&
    isIsoDateString(value.createdAt) &&
    isIsoDateString(value.updatedAt) &&
    (value.finishedAt === null || isIsoDateString(value.finishedAt))
  );
}

export function isKbBuildItem(value: unknown): value is KbBuildItem {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.id) &&
    isIdentifier(value.buildId) &&
    isFileRefId(value.fileRefId) &&
    isIdentifier(value.kbId) &&
    isBoundedString(value.targetPath, KNOWLEDGE_LIMITS.path) &&
    isBoundedString(value.title, KNOWLEDGE_LIMITS.docTitle) &&
    (value.docId === null || isIdentifier(value.docId)) &&
    (value.blobRelPath === null || isBoundedString(value.blobRelPath, KNOWLEDGE_LIMITS.path)) &&
    (value.action === "create" || value.action === "skip") &&
    isOneOf(KB_BUILD_ITEM_STATUSES, value.status) &&
    (value.errorMessage === null || isBoundedString(value.errorMessage, KNOWLEDGE_LIMITS.errorMessage)) &&
    isIsoDateString(value.updatedAt)
  );
}

export function isKbBuildRunDetail(value: unknown): value is KbBuildRunDetail {
  return (
    isDynamicRecord(value) &&
    isKbBuildRun(value.run) &&
    Array.isArray(value.items) &&
    value.items.length <= KB_BUILDER_LIMITS.maxPlanItems &&
    value.items.every(isKbBuildItem)
  );
}

export function isKbBuildProgressEvent(value: unknown): value is KbBuildProgressEvent {
  if (!isDynamicRecord(value)) return false;
  if (
    !isIdentifier(value.buildId) ||
    !isOneOf(KB_BUILD_RUN_STATUSES, value.status) ||
    !isNonNegativeInt(value.completed) ||
    !isNonNegativeInt(value.failed) ||
    !isNonNegativeInt(value.total) ||
    !(value.createdKbId === null || isIdentifier(value.createdKbId)) ||
    !(value.createdDocId === null || isIdentifier(value.createdDocId))
  ) {
    return false;
  }
  if (value.currentItem !== null) {
    if (!isDynamicRecord(value.currentItem)) return false;
    if (
      !isIdentifier(value.currentItem.itemId) ||
      !isFileRefId(value.currentItem.fileRefId) ||
      !isBoundedString(value.currentItem.title, KNOWLEDGE_LIMITS.docTitle) ||
      !isOneOf(KB_BUILD_ITEM_STATUSES, value.currentItem.status)
    ) {
      return false;
    }
  }
  return true;
}

export function isKbBuilderSendResult(value: unknown): value is KbBuilderSendResult {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.sessionId) &&
    isBoundedString(value.reply, KB_BUILDER_LIMITS.maxReplyChars) &&
    (value.plan === null || isKbBuildPlan(value.plan)) &&
    isNonNegativeInt(value.disclosedFileCount) &&
    isBoolean(value.zeroExternalDisclosure) &&
    isBoundedString(value.modelLabel, KB_BUILDER_LIMITS.maxModelLabelChars) &&
    isNonNegativeInt(value.totalRedactedCount)
  );
}

export function isKbBuilderCancelResult(value: unknown): value is KbBuilderCancelResult {
  return isDynamicRecord(value) && isBoolean(value.cancelled);
}

export function isKbBuilderEvent(value: unknown): value is KbBuilderEvent {
  if (!isDynamicRecord(value) || !isOneOf(KB_BUILDER_EVENT_TYPES, value.type) || !isIdentifier(value.sessionId)) {
    return false;
  }
  switch (value.type) {
    case "text_delta":
      return isBoundedString(value.delta, KB_BUILDER_LIMITS.maxReplyChars);
    case "tool_call":
      return isOneOf(KB_BUILDER_TOOL_NAMES, value.toolName) && isIdentifier(value.callId);
    case "tool_result":
      return (
        isOneOf(KB_BUILDER_TOOL_NAMES, value.toolName) &&
        isIdentifier(value.callId) &&
        isBoundedString(value.summary, KB_BUILDER_LIMITS.maxPlanSummaryChars) &&
        isNonNegativeInt(value.disclosedFileCount) &&
        isBoolean(value.zeroExternalDisclosure)
      );
    case "plan_ready":
      return isKbBuildPlan(value.plan);
    case "error":
      return isBoundedString(value.message, KNOWLEDGE_LIMITS.errorMessage);
    case "done":
      return (
        isKbBuilderSendResult(value.result) &&
        isNonNegativeInt(value.disclosedFileCount) &&
        isBoolean(value.zeroExternalDisclosure)
      );
  }
}

export function isKbSmokeVerifyHit(value: unknown): value is KbSmokeVerifyHit {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.docId) &&
    isBoundedString(value.docTitle, KNOWLEDGE_LIMITS.docTitle) &&
    isBoundedString(value.headingPath, KNOWLEDGE_LIMITS.headingPath) &&
    isBoundedString(value.snippet, KNOWLEDGE_LIMITS.snippet) &&
    isFiniteNumber(value.score)
  );
}

export function isKbSmokeVerifyQueryResult(value: unknown): value is KbSmokeVerifyQueryResult {
  return (
    isDynamicRecord(value) &&
    isBoundedString(value.query, KNOWLEDGE_LIMITS.searchQuery) &&
    isBoolean(value.isOutOfKb) &&
    isBoolean(value.notFound) &&
    isNonNegativeInt(value.hitCount) &&
    (value.topHit === null || isKbSmokeVerifyHit(value.topHit))
  );
}

export function isKbSmokeVerifyResult(value: unknown): value is KbSmokeVerifyResult {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.kbId) &&
    isOneOf(KB_SMOKE_VERIFY_STATUSES, value.status) &&
    Array.isArray(value.results) &&
    value.results.length <= KB_BUILDER_LIMITS.maxVerifyCoreQueries + 1 &&
    value.results.every(isKbSmokeVerifyQueryResult)
  );
}

export function isKbUndoBuildRunResult(value: unknown): value is KbUndoBuildRunResult {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.buildId) &&
    value.status === "undone" &&
    isNonNegativeInt(value.deletedDocCount) &&
    isNonNegativeInt(value.deletedBaseCount) &&
    isNonNegativeInt(value.deletedCasCount) &&
    isNonNegativeInt(value.revertedAclCount)
  );
}

// --- Preload / Wire Decoders ---

export function decodeKbScanResult(value: unknown): KbScanResult {
  if (!isKbScanResult(value)) throw new Error("Invalid KB scan result.");
  return value;
}

export function decodeKbEnvironmentReport(value: unknown): KbEnvironmentReport {
  if (!isKbEnvironmentReport(value)) throw new Error("Invalid KB environment report.");
  return value;
}

export function decodeKbBuildRunDetail(value: unknown): KbBuildRunDetail {
  if (!isKbBuildRunDetail(value)) throw new Error("Invalid KB build run detail.");
  return value;
}

export function decodeKbBuildRun(value: unknown): KbBuildRun {
  if (!isKbBuildRun(value)) throw new Error("Invalid KB build run.");
  return value;
}

export function decodeKbBuildProgressEvent(value: unknown): KbBuildProgressEvent {
  if (!isKbBuildProgressEvent(value)) throw new Error("Invalid KB build progress event.");
  return value;
}

export function decodeKbBuilderSendResult(value: unknown): KbBuilderSendResult {
  if (!isKbBuilderSendResult(value)) throw new Error("Invalid KB builder send result.");
  return value;
}

export function decodeKbBuilderCancelResult(value: unknown): KbBuilderCancelResult {
  if (!isKbBuilderCancelResult(value)) throw new Error("Invalid KB builder cancel result.");
  return value;
}

export function decodeKbBuilderEvent(value: unknown): KbBuilderEvent {
  if (!isKbBuilderEvent(value)) throw new Error("Invalid KB builder event.");
  return value;
}

export function decodeKbSmokeVerifyResult(value: unknown): KbSmokeVerifyResult {
  if (!isKbSmokeVerifyResult(value)) throw new Error("Invalid KB smoke verify result.");
  return value;
}

export function decodeKbUndoBuildRunResult(value: unknown): KbUndoBuildRunResult {
  if (!isKbUndoBuildRunResult(value)) throw new Error("Invalid KB undo build run result.");
  return value;
}

// --- Strict Boundary Parsers ---

function parsePlanTargetBase(value: unknown): KbBuildPlanTargetBase {
  const rec = expectRecord(value, "KbBuildPlanTargetBase");
  if (rec.mode === "create") {
    assertAllowedKeys(rec, ALLOWED_PLAN_TARGET_CREATE_KEYS, "KbBuildPlanTargetBase(create)");
    const name = expectNonEmptyBoundedString(rec.name, "target.name", KNOWLEDGE_LIMITS.baseName);
    const description = optionalBoundedString(rec.description, "target.description", KNOWLEDGE_LIMITS.description);
    const iconName = optionalBoundedString(rec.iconName, "target.iconName", KNOWLEDGE_LIMITS.iconName);
    let embeddingMode: KnowledgeEmbeddingMode | undefined;
    if (rec.embeddingMode !== undefined) {
      if (!isOneOf(KNOWLEDGE_EMBEDDING_MODES, rec.embeddingMode)) {
        throw new Error("Invalid target.embeddingMode.");
      }
      embeddingMode = rec.embeddingMode;
    }
    const chunkSize = optionalIntRange(
      rec.chunkSize,
      "target.chunkSize",
      KNOWLEDGE_LIMITS.chunkSizeMin,
      KNOWLEDGE_LIMITS.chunkSizeMax,
    );
    const chunkOverlap = optionalIntRange(rec.chunkOverlap, "target.chunkOverlap", 0, KNOWLEDGE_LIMITS.chunkOverlapMax);
    if (chunkSize !== undefined && chunkOverlap !== undefined && chunkOverlap >= chunkSize) {
      throw new Error("target.chunkOverlap must be smaller than target.chunkSize.");
    }
    return {
      mode: "create",
      name,
      ...(description !== undefined ? { description } : {}),
      ...(iconName !== undefined ? { iconName } : {}),
      ...(embeddingMode !== undefined ? { embeddingMode } : {}),
      ...(chunkSize !== undefined ? { chunkSize } : {}),
      ...(chunkOverlap !== undefined ? { chunkOverlap } : {}),
    };
  }
  if (rec.mode === "existing") {
    assertAllowedKeys(rec, ALLOWED_PLAN_TARGET_EXISTING_KEYS, "KbBuildPlanTargetBase(existing)");
    if (!isIdentifier(rec.kbId)) throw new Error("Invalid target.kbId.");
    return { mode: "existing", kbId: rec.kbId };
  }
  throw new Error("Invalid target.mode.");
}

function parsePlanBaseEntry(value: unknown): KbBuildPlanBaseEntry {
  const rec = expectRecord(value, "KbBuildPlanBaseEntry");
  assertAllowedKeys(rec, ALLOWED_PLAN_BASE_ENTRY_KEYS, "KbBuildPlanBaseEntry");
  if (!isBoundedString(rec.refId, KB_BUILDER_LIMITS.maxRefIdChars) || !isIdentifier(rec.refId)) {
    throw new Error("Invalid base refId.");
  }
  const target = parsePlanTargetBase(rec.target);
  let mountAgentIds: string[] | undefined;
  if (rec.mountAgentIds !== undefined) {
    if (!Array.isArray(rec.mountAgentIds) || rec.mountAgentIds.length > KB_BUILDER_LIMITS.maxPlanAgents) {
      throw new Error("Invalid mountAgentIds.");
    }
    const validated: string[] = [];
    for (const agentId of rec.mountAgentIds) {
      if (!isInternalAgentId(agentId)) {
        throw new Error("Invalid internal agentId in mountAgentIds.");
      }
      validated.push(agentId);
    }
    mountAgentIds = validated;
  }
  return {
    refId: rec.refId,
    target,
    ...(mountAgentIds !== undefined ? { mountAgentIds } : {}),
  };
}

function parsePlanItem(value: unknown): KbBuildPlanItem {
  const rec = expectRecord(value, "KbBuildPlanItem");
  assertAllowedKeys(rec, ALLOWED_PLAN_ITEM_KEYS, "KbBuildPlanItem");
  if (!isFileRefId(rec.fileRefId)) {
    throw new Error("Invalid item.fileRefId.");
  }
  if (!isBoundedString(rec.targetBaseRef, KB_BUILDER_LIMITS.maxRefIdChars) || !isIdentifier(rec.targetBaseRef)) {
    throw new Error("Invalid item.targetBaseRef.");
  }
  if (!isValidPlanFolderPath(rec.folderPath)) {
    throw new Error("Invalid item.folderPath.");
  }
  if (!isValidPlanTitle(rec.title)) {
    throw new Error("Invalid item.title.");
  }
  const exclude = optionalBoolean(rec.exclude, "item.exclude");
  return {
    fileRefId: rec.fileRefId,
    targetBaseRef: rec.targetBaseRef,
    folderPath: rec.folderPath,
    title: rec.title.trim(),
    ...(exclude !== undefined ? { exclude } : {}),
  };
}

export function parseKbBuildPlan(value: unknown): KbBuildPlan {
  assertNoForbiddenKeysInPlan(value);
  const rec = expectRecord(value, "KbBuildPlan");
  assertAllowedKeys(rec, ALLOWED_PLAN_KEYS, "KbBuildPlan");

  if (!isIdentifier(rec.planId)) throw new Error("Invalid planId.");
  if (!isIdentifier(rec.scanSessionId)) throw new Error("Invalid scanSessionId.");
  const summary = expectNonEmptyBoundedString(rec.summary, "summary", KB_BUILDER_LIMITS.maxPlanSummaryChars);

  if (!Array.isArray(rec.bases) || rec.bases.length === 0 || rec.bases.length > KB_BUILDER_LIMITS.maxPlanBases) {
    throw new Error("Invalid bases list in KbBuildPlan.");
  }
  const bases: KbBuildPlanBaseEntry[] = [];
  const baseRefIds = new Set<string>();
  for (const entry of rec.bases) {
    const parsedBase = parsePlanBaseEntry(entry);
    if (baseRefIds.has(parsedBase.refId)) {
      throw new Error(`Duplicate base refId "${parsedBase.refId}" in KbBuildPlan.`);
    }
    baseRefIds.add(parsedBase.refId);
    bases.push(parsedBase);
  }

  if (!Array.isArray(rec.items) || rec.items.length > KB_BUILDER_LIMITS.maxPlanItems) {
    throw new Error("Invalid items list in KbBuildPlan.");
  }
  const items: KbBuildPlanItem[] = [];
  for (const item of rec.items) {
    const parsedItem = parsePlanItem(item);
    if (!baseRefIds.has(parsedItem.targetBaseRef)) {
      throw new Error(`Unknown targetBaseRef "${parsedItem.targetBaseRef}" in KbBuildPlan item.`);
    }
    items.push(parsedItem);
  }

  if (
    !Array.isArray(rec.recommendedVerifyQueries) ||
    rec.recommendedVerifyQueries.length > KB_BUILDER_LIMITS.maxVerifyCoreQueries
  ) {
    throw new Error("Invalid recommendedVerifyQueries in KbBuildPlan.");
  }
  const recommendedVerifyQueries: string[] = [];
  for (const query of rec.recommendedVerifyQueries) {
    recommendedVerifyQueries.push(
      expectNonEmptyBoundedString(query, "recommendedVerifyQueries[]", KNOWLEDGE_LIMITS.searchQuery),
    );
  }

  return {
    planId: rec.planId,
    scanSessionId: rec.scanSessionId,
    summary,
    bases,
    items,
    recommendedVerifyQueries,
  };
}

function parseExternalChannelAllowlistEntry(value: unknown): KbExternalChannelAllowlistEntry {
  const rec = expectRecord(value, "KbExternalChannelAllowlistEntry");
  assertAllowedKeys(rec, ALLOWED_CHANNEL_ALLOWLIST_ENTRY_KEYS, "KbExternalChannelAllowlistEntry");

  const channelId = expectNonEmptyBoundedString(rec.channelId, "channelId", 256);
  if (!isExternalChannelType(rec.channelType)) {
    throw new Error("Invalid external channelType (desktop_channel is not allowed).");
  }
  const displayName = optionalBoundedString(rec.displayName, "displayName", KNOWLEDGE_LIMITS.docTitle);
  if (
    !Array.isArray(rec.targetBaseRefs) ||
    rec.targetBaseRefs.length === 0 ||
    rec.targetBaseRefs.length > KB_BUILDER_LIMITS.maxPlanBases
  ) {
    throw new Error("Invalid targetBaseRefs in externalChannelAllowlist.");
  }
  const targetBaseRefs: string[] = [];
  for (const ref of rec.targetBaseRefs) {
    if (!isBoundedString(ref, KB_BUILDER_LIMITS.maxRefIdChars) || !isIdentifier(ref)) {
      throw new Error("Invalid targetBaseRef in externalChannelAllowlist.");
    }
    targetBaseRefs.push(ref);
  }
  return {
    channelId,
    channelType: rec.channelType,
    ...(displayName !== undefined ? { displayName } : {}),
    targetBaseRefs,
  };
}

export function parseApplyBuildPlanInput(value: unknown): ApplyBuildPlanInput {
  const rec = expectRecord(value, "ApplyBuildPlanInput");
  assertAllowedKeys(rec, ALLOWED_APPLY_PLAN_KEYS, "ApplyBuildPlanInput");

  const plan = parseKbBuildPlan(rec.plan);
  const baseRefIds = new Set(plan.bases.map((base) => base.refId));

  let externalChannelAllowlist: KbExternalChannelAllowlistEntry[] | undefined;
  if (rec.externalChannelAllowlist !== undefined) {
    if (
      !Array.isArray(rec.externalChannelAllowlist) ||
      rec.externalChannelAllowlist.length > KB_BUILDER_LIMITS.maxChannelAllowlistEntries
    ) {
      throw new Error("Invalid externalChannelAllowlist.");
    }
    externalChannelAllowlist = [];
    for (const rawEntry of rec.externalChannelAllowlist) {
      const entry = parseExternalChannelAllowlistEntry(rawEntry);
      for (const ref of entry.targetBaseRefs) {
        if (!baseRefIds.has(ref)) {
          throw new Error(`Unknown targetBaseRef "${ref}" in externalChannelAllowlist.`);
        }
      }
      externalChannelAllowlist.push(entry);
    }
  }

  return {
    plan,
    ...(externalChannelAllowlist !== undefined ? { externalChannelAllowlist } : {}),
  };
}

export function parseKbScanSourceInput(value: unknown): KbScanSourceInput {
  const rec = expectRecord(value, "KbScanSourceInput");
  assertAllowedKeys(rec, ALLOWED_SCAN_SOURCE_KEYS, "KbScanSourceInput");

  const rootPath = expectNonEmptyBoundedString(rec.rootPath, "rootPath", INPUT_LIMITS.path);
  const maxDepth = optionalIntRange(rec.maxDepth, "maxDepth", 1, KB_BUILDER_LIMITS.maxScanDepth);
  let ignorePatterns: string[] | undefined;
  if (rec.ignorePatterns !== undefined) {
    if (!Array.isArray(rec.ignorePatterns) || rec.ignorePatterns.length > KB_BUILDER_LIMITS.maxIgnorePatterns) {
      throw new Error("Invalid ignorePatterns.");
    }
    ignorePatterns = [];
    for (const pattern of rec.ignorePatterns) {
      ignorePatterns.push(
        expectNonEmptyBoundedString(pattern, "ignorePatterns[]", KB_BUILDER_LIMITS.maxIgnorePatternChars),
      );
    }
  }

  return {
    rootPath,
    ...(maxDepth !== undefined ? { maxDepth } : {}),
    ...(ignorePatterns !== undefined ? { ignorePatterns } : {}),
  };
}

export function parseKbSampleScannedFilesInput(value: unknown): KbSampleScannedFilesInput {
  const rec = expectRecord(value, "KbSampleScannedFilesInput");
  assertAllowedKeys(rec, ALLOWED_SAMPLE_FILES_KEYS, "KbSampleScannedFilesInput");

  if (!isIdentifier(rec.scanSessionId)) throw new Error("Invalid scanSessionId.");
  if (
    !Array.isArray(rec.fileRefIds) ||
    rec.fileRefIds.length === 0 ||
    rec.fileRefIds.length > KB_BUILDER_LIMITS.maxSampleFilesPerCall
  ) {
    throw new Error("Invalid fileRefIds.");
  }
  const fileRefIds: string[] = [];
  for (const fref of rec.fileRefIds) {
    if (!isFileRefId(fref)) {
      throw new Error("Invalid fileRefId in fileRefIds.");
    }
    fileRefIds.push(fref);
  }
  return { scanSessionId: rec.scanSessionId, fileRefIds };
}

export function parseKbSmokeVerifyInput(value: unknown): KbSmokeVerifyInput {
  const rec = expectRecord(value, "KbSmokeVerifyInput");
  assertAllowedKeys(rec, ALLOWED_SMOKE_VERIFY_KEYS, "KbSmokeVerifyInput");

  if (!isIdentifier(rec.kbId)) throw new Error("Invalid kbId.");
  if (!Array.isArray(rec.queries) || rec.queries.length > KB_BUILDER_LIMITS.maxVerifyCoreQueries) {
    throw new Error("Invalid queries.");
  }
  const queries: string[] = [];
  for (const query of rec.queries) {
    queries.push(expectNonEmptyBoundedString(query, "queries[]", KNOWLEDGE_LIMITS.searchQuery));
  }
  return { kbId: rec.kbId, queries };
}

export function parseKbBuilderSendInput(value: unknown): KbBuilderSendInput {
  const rec = expectRecord(value, "KbBuilderSendInput");
  assertAllowedKeys(rec, ALLOWED_BUILDER_SEND_KEYS, "KbBuilderSendInput");

  let sessionId: string | undefined;
  if (rec.sessionId !== undefined) {
    if (!isIdentifier(rec.sessionId)) throw new Error("Invalid sessionId.");
    sessionId = rec.sessionId;
  }
  const prompt = expectNonEmptyBoundedString(rec.prompt, "prompt", KB_BUILDER_LIMITS.maxPromptChars);
  const scanRootHint =
    rec.scanRootHint === undefined
      ? undefined
      : expectNonEmptyBoundedString(rec.scanRootHint, "scanRootHint", INPUT_LIMITS.path);

  return {
    ...(sessionId !== undefined ? { sessionId } : {}),
    prompt,
    ...(scanRootHint !== undefined ? { scanRootHint } : {}),
  };
}

export function parseKbBuilderCancelInput(value: unknown): KbBuilderCancelInput {
  const rec = expectRecord(value, "KbBuilderCancelInput");
  assertAllowedKeys(rec, ALLOWED_BUILDER_CANCEL_KEYS, "KbBuilderCancelInput");
  if (!isIdentifier(rec.sessionId)) throw new Error("Invalid sessionId.");
  return { sessionId: rec.sessionId };
}

export function parseKbInspectEnvInput(value: unknown): KbInspectEnvInput {
  if (value === undefined || value === null) return {};
  const rec = expectRecord(value, "KbInspectEnvInput");
  assertAllowedKeys(rec, ALLOWED_INSPECT_ENV_KEYS, "KbInspectEnvInput");
  if (rec.scanSessionId === undefined) return {};
  if (!isIdentifier(rec.scanSessionId)) throw new Error("Invalid scanSessionId.");
  return { scanSessionId: rec.scanSessionId };
}

export function parseKbBuildRunIdInput(value: unknown): KbBuildRunIdInput {
  const rec = expectRecord(value, "KbBuildRunIdInput");
  assertAllowedKeys(rec, ALLOWED_BUILD_RUN_ID_KEYS, "KbBuildRunIdInput");
  if (!isIdentifier(rec.buildId)) throw new Error("Invalid buildId.");
  return { buildId: rec.buildId };
}
