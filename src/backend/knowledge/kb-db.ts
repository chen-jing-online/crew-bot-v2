import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import {
  type AclAuditEntry,
  type AclAuditEventType,
  type BotKbAcl,
  type ChannelKbPolicy,
  type ChannelPolicyMode,
  type ChannelType,
  isChannelKbPolicy,
  KNOWLEDGE_LIMITS,
  type KnowledgeBase,
  type KnowledgeBlobInfo,
  type KnowledgeChunk,
  type KnowledgeDocOrigin,
  type KnowledgeDocStatus,
  type KnowledgeDocument,
  type KnowledgeEmbeddingMode,
  type KnowledgeEngineSettings,
  type KnowledgeKbBindings,
  type KnowledgeOcrMode,
  type KnowledgeRerankMode,
  type KnowledgeSourceKind,
  type KnowledgeSourceStatus,
  type KnowledgeTocNode,
  type UpdateKnowledgeEngineSettingsInput,
} from "@crewbot/contracts/knowledge";
import {
  isKbBuildPlan,
  isKbExcludedSummary,
  isKbScanCostEstimate,
  isKbScanWhitelist,
  KB_BUILD_ITEM_STATUSES,
  KB_BUILD_RUN_STATUSES,
  KB_EXCLUDED_CATEGORIES,
  type KbBuildItem,
  type KbBuildItemStatus,
  type KbBuildPlan,
  type KbBuildRun,
  type KbBuildRunDetail,
  type KbBuildRunStatus,
  type KbExcludedCategory,
  type KbExcludedSummary,
  type KbScanCostEstimate,
  type KbScanWhitelist,
} from "@crewbot/contracts/knowledge-builder";
import { isDynamicRecord } from "@crewbot/contracts/runtime-values";
import { tokenizeBigramText } from "./kb-bigram";
import { KnowledgeError } from "./kb-cas";
import type { ChunkDraft, TocNodeDraft } from "./kb-chunker";
import { ancestorDirs, normalizeKbPath, pathBasename, pathIsDirectChild, pathParent } from "./kb-relpath";

const DIR_MIME_TYPE = "application/x-directory";
const ACTIVE_INDEXING_STATUSES = new Set<KnowledgeDocStatus>(["reading", "ocr", "chunking", "embedding"]);

export const DEFAULT_LOCAL_ONNX_MODEL_ID = "BAAI/bge-small-zh-v1.5";

export interface KnowledgeEngineSettingsInternal extends KnowledgeEngineSettings {
  remoteEmbeddingApiKey: string;
  rerankApiKey: string;
  ocrApiKey: string;
}

export interface KbChunkVectorRow {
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
  content: string;
  embedding: Float32Array;
  embeddingDim: number;
}

export interface KbVectorWatermark {
  count: number;
  maxRowid: number;
  maxUpdatedAt: number;
  embeddingDim: number | null;
}

export interface KbScanSessionStats {
  rootLabel: string;
  truncated: boolean;
  totalCandidatesSeen: number;
  admittedCount: number;
  admittedBytes: number;
  whitelist: KbScanWhitelist;
  costEstimate: KbScanCostEstimate;
  dedupSavedBytes: number;
  draftOrTempCount: number;
}

export interface KbScanItemRecord {
  scanSessionId: string;
  fileRefId: string;
  absPath: string;
  relativePath: string;
  filename: string;
  ext: string;
  byteSize: number;
  mtimeMs: number;
  sha256: string;
  status: "admitted" | "excluded";
  excludedReason: KbExcludedCategory | null;
  isDraftOrTemp: boolean;
  duplicateOfFileRefId: string | null;
  suggestedFolder: string;
}

export interface KbScanSessionRecord {
  id: string;
  roots: string[];
  excludedSummary: KbExcludedSummary;
  stats: KbScanSessionStats;
  createdAt: string;
  expiresAt: string;
}

export interface KbAppliedAgentMount {
  agentId: string;
  kbId: string;
}

export interface KbPreviousChannelPolicySnapshot {
  channelId: string;
  previousPolicy: ChannelKbPolicy | null;
}

export interface KbBuildItemInternal extends KbBuildItem {
  sourceAbsPath: string;
  sourceSha256: string;
  sourceByteSize: number;
}

export interface KbBuildRunInternal {
  run: KbBuildRun;
  createdNewKb: boolean;
  appliedAgentMounts: KbAppliedAgentMount[];
  previousChannelPolicies: KbPreviousChannelPolicySnapshot[];
  plan: KbBuildPlan;
  items: KbBuildItemInternal[];
}

export function toPosixRelPath(pathValue: string): string {
  return pathValue.replace(/\\/g, "/").replace(/^\/+/, "");
}

/**
 * Normalizes an external `source_path` while preserving leading POSIX `/` slashes,
 * Windows drive letters, and UNC prefixes.
 */
export function normalizeSourcePath(pathValue: string | null | undefined): string | null {
  if (typeof pathValue !== "string") return null;
  const trimmed = pathValue.trim();
  return trimmed ? trimmed : null;
}

function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

type SqlRow = Record<string, SQLOutputValue>;

function rowStr(row: SqlRow, key: string): string {
  const val = row[key];
  return typeof val === "string" ? val : val == null ? "" : String(val);
}

function rowNullableStr(row: SqlRow, key: string): string | null {
  const val = row[key];
  return val == null ? null : typeof val === "string" ? val : String(val);
}

function rowNum(row: SqlRow, key: string, fallback = 0): number {
  const val = row[key];
  if (typeof val === "number") return val;
  if (typeof val === "bigint") return Number(val);
  if (val == null) return fallback;
  const parsed = Number(val);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function rowNullableNum(row: SqlRow, key: string): number | null {
  const val = row[key];
  if (val == null) return null;
  if (typeof val === "number") return val;
  if (typeof val === "bigint") return Number(val);
  const parsed = Number(val);
  return Number.isFinite(parsed) ? parsed : null;
}

function rowBool(row: SqlRow, key: string): boolean {
  return rowNum(row, key, 0) !== 0;
}

function parseEmbeddingMode(raw: string): KnowledgeEmbeddingMode {
  if (raw === "remote" || raw === "api") return "remote";
  if (raw === "local_onnx") return "local_onnx";
  return "off";
}

function parseRerankMode(raw: string): KnowledgeRerankMode {
  return raw === "remote" ? "remote" : "off";
}

function parseOcrMode(raw: string): KnowledgeOcrMode {
  return raw === "remote_vision" ? "remote_vision" : "off";
}

function parseDocOrigin(raw: string): KnowledgeDocOrigin {
  return raw === "generated" ? "generated" : "user";
}

function parseSourceKind(raw: string): KnowledgeSourceKind {
  if (raw === "library_ref" || raw === "note") return raw;
  return "upload";
}

function parseSourceStatus(raw: string): KnowledgeSourceStatus {
  return raw === "source_missing" ? "source_missing" : "ok";
}

function parseDocStatus(raw: string): KnowledgeDocStatus {
  if (
    raw === "pending" ||
    raw === "queued" ||
    raw === "reading" ||
    raw === "ocr" ||
    raw === "chunking" ||
    raw === "embedding" ||
    raw === "ready" ||
    raw === "no_text_layer" ||
    raw === "failed"
  ) {
    return raw;
  }
  return "pending";
}

function parseChannelType(raw: string): ChannelType {
  if (
    raw === "desktop_channel" ||
    raw === "feishu_group" ||
    raw === "feishu_p2p" ||
    raw === "dingtalk_group" ||
    raw === "wecom_group" ||
    raw === "qq_group"
  ) {
    return raw;
  }
  return "feishu_group";
}

function parsePolicyMode(raw: string): ChannelPolicyMode {
  if (raw === "RESTRICT_ALLOWLIST" || raw === "INHERIT_BOT") return raw;
  return "DENY_ALL";
}

function parseAuditEventType(raw: string): AclAuditEventType {
  if (raw === "GRANT" || raw === "REVOKE" || raw === "POLICY_CHANGE" || raw === "CITE_STRIP") return raw;
  return "DENY_HIT";
}

function parseBuildRunStatus(raw: string): KbBuildRunStatus {
  for (const status of KB_BUILD_RUN_STATUSES) {
    if (status === raw) return status;
  }
  return "paused";
}

function parseBuildItemStatus(raw: string): KbBuildItemStatus {
  for (const status of KB_BUILD_ITEM_STATUSES) {
    if (status === raw) return status;
  }
  return "pending";
}

function parseExcludedCategory(raw: string | null): KbExcludedCategory | null {
  if (!raw) return null;
  for (const category of KB_EXCLUDED_CATEGORIES) {
    if (category === raw) return category;
  }
  return null;
}

function createEmptyExcludedSummary(): KbExcludedSummary {
  return {
    video: { count: 0, totalBytes: 0, samples: [] },
    archive: { count: 0, totalBytes: 0, samples: [] },
    image_ocr_off: { count: 0, totalBytes: 0, samples: [] },
    oversized: { count: 0, totalBytes: 0, samples: [] },
    unsupported: { count: 0, totalBytes: 0, samples: [] },
    symlink: { count: 0, totalBytes: 0, samples: [] },
    duplicate_hash: { count: 0, totalBytes: 0, samples: [] },
    blacklisted: { count: 0, totalBytes: 0, samples: [] },
    unreadable: { count: 0, totalBytes: 0, samples: [] },
    truncated_cap: { count: 0, totalBytes: 0, samples: [] },
  };
}

function createDefaultScanStats(): KbScanSessionStats {
  return {
    rootLabel: "",
    truncated: false,
    totalCandidatesSeen: 0,
    admittedCount: 0,
    admittedBytes: 0,
    whitelist: {
      document: [],
      spreadsheet: [],
      pdf: [],
      markdown: [],
      presentation: [],
      text: [],
      image: [],
      ocrEnabled: false,
    },
    costEstimate: {
      rawDirBytes: 0,
      filteredBytes: 0,
      netNewDiskBytes: 0,
      freeDiskBytes: 0,
      diskEnough: true,
      over1GbWarning: false,
      estimatedTokensMin: 0,
      estimatedTokensMax: 0,
      estimatedCostCnyRange: [0, 0],
      estimatedDurationSeconds: 0,
      warnings: [],
    },
    dedupSavedBytes: 0,
    draftOrTempCount: 0,
  };
}

function parseStringArrayJson(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((item): item is string => typeof item === "string")) {
      return parsed;
    }
  } catch {
    // Return empty list on malformed metadata JSON.
  }
  return [];
}

function parseAppliedAgentMountsJson(raw: string): KbAppliedAgentMount[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: KbAppliedAgentMount[] = [];
    for (const item of parsed) {
      if (isDynamicRecord(item) && typeof item.agentId === "string" && typeof item.kbId === "string") {
        out.push({ agentId: item.agentId, kbId: item.kbId });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function parsePreviousChannelPoliciesJson(raw: string): KbPreviousChannelPolicySnapshot[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: KbPreviousChannelPolicySnapshot[] = [];
    for (const item of parsed) {
      if (
        isDynamicRecord(item) &&
        typeof item.channelId === "string" &&
        (item.previousPolicy === null || isChannelKbPolicy(item.previousPolicy))
      ) {
        out.push({ channelId: item.channelId, previousPolicy: item.previousPolicy });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function parseScanStatsJson(raw: string): KbScanSessionStats {
  const fallback = createDefaultScanStats();
  try {
    const parsed = JSON.parse(raw);
    if (!isDynamicRecord(parsed)) return fallback;
    return {
      rootLabel: typeof parsed.rootLabel === "string" ? parsed.rootLabel : fallback.rootLabel,
      truncated: typeof parsed.truncated === "boolean" ? parsed.truncated : fallback.truncated,
      totalCandidatesSeen:
        typeof parsed.totalCandidatesSeen === "number" ? parsed.totalCandidatesSeen : fallback.totalCandidatesSeen,
      admittedCount: typeof parsed.admittedCount === "number" ? parsed.admittedCount : fallback.admittedCount,
      admittedBytes: typeof parsed.admittedBytes === "number" ? parsed.admittedBytes : fallback.admittedBytes,
      whitelist: isKbScanWhitelist(parsed.whitelist) ? parsed.whitelist : fallback.whitelist,
      costEstimate: isKbScanCostEstimate(parsed.costEstimate) ? parsed.costEstimate : fallback.costEstimate,
      dedupSavedBytes: typeof parsed.dedupSavedBytes === "number" ? parsed.dedupSavedBytes : fallback.dedupSavedBytes,
      draftOrTempCount:
        typeof parsed.draftOrTempCount === "number" ? parsed.draftOrTempCount : fallback.draftOrTempCount,
    };
  } catch {
    return fallback;
  }
}

function toBlobBytes(vector: Uint8Array | Float32Array | null | undefined): Uint8Array | null {
  if (!vector) return null;
  if (vector instanceof Float32Array) {
    return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);
  }
  return vector;
}

function blobToFloat32Array(raw: SQLOutputValue | undefined): Float32Array | null {
  if (!(raw instanceof Uint8Array) || raw.byteLength === 0 || raw.byteLength % 4 !== 0) {
    return null;
  }
  const aligned = new Uint8Array(raw.byteLength);
  aligned.set(raw);
  return new Float32Array(aligned.buffer);
}

const KB_DDL = `
CREATE TABLE IF NOT EXISTS knowledge_bases (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  icon_name         TEXT NOT NULL DEFAULT '',
  icon_url          TEXT NOT NULL DEFAULT '',
  default_open      INTEGER NOT NULL DEFAULT 0,
  max_documents     INTEGER NOT NULL DEFAULT 100,
  embedding_mode    TEXT NOT NULL DEFAULT 'off',
  embedding_model   TEXT,
  embedding_dim     INTEGER,
  chunk_size        INTEGER NOT NULL DEFAULT 600,
  chunk_overlap     INTEGER NOT NULL DEFAULT 100,
  doc_count         INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_documents (
  id                TEXT PRIMARY KEY,
  kb_id             TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  path              TEXT NOT NULL,
  filename          TEXT NOT NULL,
  title             TEXT NOT NULL,
  is_dir            INTEGER NOT NULL DEFAULT 0,
  origin            TEXT NOT NULL DEFAULT 'user',
  user_edited       INTEGER NOT NULL DEFAULT 0,
  source_kind       TEXT NOT NULL DEFAULT 'upload',
  source_path       TEXT,
  source_status     TEXT NOT NULL DEFAULT 'ok',
  blob_rel_path     TEXT NOT NULL DEFAULT '',
  mime_type         TEXT NOT NULL DEFAULT 'application/octet-stream',
  content_hash      TEXT NOT NULL DEFAULT '',
  byte_size         INTEGER NOT NULL DEFAULT 0,
  total_pages       INTEGER,
  no_text_pages     INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'pending',
  progress          INTEGER NOT NULL DEFAULT 0,
  chunk_count       INTEGER NOT NULL DEFAULT 0,
  error_message     TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  UNIQUE(kb_id, path)
);
CREATE INDEX IF NOT EXISTS idx_kb_docs_kb_status ON knowledge_documents(kb_id, status);
CREATE INDEX IF NOT EXISTS idx_kb_docs_blob ON knowledge_documents(blob_rel_path);
CREATE INDEX IF NOT EXISTS idx_kb_docs_hash ON knowledge_documents(kb_id, content_hash);

CREATE TABLE IF NOT EXISTS knowledge_toc_nodes (
  id           TEXT PRIMARY KEY,
  doc_id       TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  kb_id        TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  parent_id    TEXT,
  level        INTEGER NOT NULL,
  title        TEXT NOT NULL,
  heading_path TEXT NOT NULL,
  start_page   INTEGER,
  end_page     INTEGER,
  start_chunk  INTEGER NOT NULL,
  end_chunk    INTEGER NOT NULL,
  sort_order   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_toc_doc ON knowledge_toc_nodes(doc_id, sort_order);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  fts_rowid      INTEGER PRIMARY KEY AUTOINCREMENT,
  id             TEXT NOT NULL UNIQUE,
  kb_id          TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  doc_id         TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  chunk_index    INTEGER NOT NULL,
  heading_path   TEXT NOT NULL DEFAULT '',
  page_start     INTEGER,
  page_end       INTEGER,
  context_prefix TEXT,
  bbox_json      TEXT,
  content        TEXT NOT NULL,
  title_bigram   TEXT NOT NULL DEFAULT '',
  heading_bigram TEXT NOT NULL DEFAULT '',
  content_bigram TEXT NOT NULL,
  token_count    INTEGER NOT NULL DEFAULT 0,
  embedding      BLOB,
  embedding_dim  INTEGER,
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_kb_doc ON knowledge_chunks(kb_id, doc_id, chunk_index);

CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_chunks_fts USING fts5(
  title_bigram,
  heading_bigram,
  content_bigram,
  content='knowledge_chunks',
  content_rowid='fts_rowid',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS bot_kb_acl (
  bot_id      TEXT NOT NULL,
  kb_id       TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  perm_bits   INTEGER NOT NULL DEFAULT 3,
  granted_by  TEXT NOT NULL DEFAULT 'user',
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (bot_id, kb_id)
);
CREATE INDEX IF NOT EXISTS idx_bot_kb_reverse ON bot_kb_acl(kb_id, bot_id);

CREATE TABLE IF NOT EXISTS channel_kb_policy (
  channel_id   TEXT PRIMARY KEY,
  channel_type TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  policy_mode  TEXT NOT NULL DEFAULT 'DENY_ALL',
  updated_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS channel_kb_allowlist (
  channel_id TEXT NOT NULL REFERENCES channel_kb_policy(channel_id) ON DELETE CASCADE,
  kb_id      TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, kb_id)
);
CREATE INDEX IF NOT EXISTS idx_channel_kb_reverse ON channel_kb_allowlist(kb_id, channel_id);

CREATE TABLE IF NOT EXISTS acl_audit_log (
  id          TEXT PRIMARY KEY,
  event_type  TEXT NOT NULL,
  actor       TEXT NOT NULL,
  bot_id      TEXT,
  channel_id  TEXT,
  kb_id       TEXT,
  detail_json TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_acl_audit_time ON acl_audit_log(created_at DESC);

CREATE TABLE IF NOT EXISTS knowledge_engine_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_scan_sessions (
  id TEXT PRIMARY KEY,
  roots_json TEXT NOT NULL,
  excluded_summary_json TEXT NOT NULL DEFAULT '{}',
  stats_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_scan_sessions_expires_at
  ON knowledge_scan_sessions(expires_at);

CREATE TABLE IF NOT EXISTS knowledge_scan_items (
  scan_session_id TEXT NOT NULL REFERENCES knowledge_scan_sessions(id) ON DELETE CASCADE,
  file_ref_id TEXT PRIMARY KEY,
  abs_path TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  filename TEXT NOT NULL,
  ext TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL,
  excluded_reason TEXT,
  is_draft_or_temp INTEGER NOT NULL DEFAULT 0,
  duplicate_of_file_ref_id TEXT,
  suggested_folder TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_kb_scan_items_session
  ON knowledge_scan_items(scan_session_id);
CREATE INDEX IF NOT EXISTS idx_kb_scan_items_sha256
  ON knowledge_scan_items(scan_session_id, sha256);

CREATE TABLE IF NOT EXISTS knowledge_build_runs (
  build_id TEXT PRIMARY KEY,
  scan_session_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  target_kb_ids_json TEXT NOT NULL DEFAULT '[]',
  created_new_kb INTEGER NOT NULL DEFAULT 0,
  created_kb_ids_json TEXT NOT NULL DEFAULT '[]',
  applied_agent_mounts_json TEXT NOT NULL DEFAULT '[]',
  previous_channel_policies_json TEXT NOT NULL DEFAULT '[]',
  plan_json TEXT NOT NULL,
  status TEXT NOT NULL,
  total_items INTEGER NOT NULL DEFAULT 0,
  completed_items INTEGER NOT NULL DEFAULT 0,
  failed_items INTEGER NOT NULL DEFAULT 0,
  skipped_items INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_kb_build_runs_status
  ON knowledge_build_runs(status);
CREATE INDEX IF NOT EXISTS idx_kb_build_runs_created_at
  ON knowledge_build_runs(created_at DESC);

CREATE TABLE IF NOT EXISTS knowledge_build_items (
  id TEXT PRIMARY KEY,
  build_id TEXT NOT NULL REFERENCES knowledge_build_runs(build_id) ON DELETE CASCADE,
  file_ref_id TEXT NOT NULL,
  source_abs_path TEXT NOT NULL,
  source_sha256 TEXT NOT NULL,
  source_byte_size INTEGER NOT NULL,
  kb_id TEXT NOT NULL,
  doc_id TEXT,
  blob_rel_path TEXT,
  target_path TEXT NOT NULL,
  title TEXT NOT NULL,
  action TEXT NOT NULL,
  status TEXT NOT NULL,
  error_message TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_build_items_run_status
  ON knowledge_build_items(build_id, status);
CREATE INDEX IF NOT EXISTS idx_kb_build_items_doc_id
  ON knowledge_build_items(doc_id);
`;

export class KbDatabase {
  readonly db: DatabaseSync;

  constructor(readonly dbPath: string) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA trusted_schema = OFF;");
    this.db.exec(KB_DDL);
  }

  close(): void {
    this.db.close();
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      this.db.exec("COMMIT;");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK;");
      } catch {
        // Ignore rollback failure if SQLite already closed the transaction.
      }
      throw error;
    }
  }

  private deleteFtsRows(rows: readonly SqlRow[]): void {
    if (rows.length === 0) return;
    const stmt = this.db.prepare(
      "INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts, rowid, title_bigram, heading_bigram, content_bigram) VALUES('delete', ?, ?, ?, ?)",
    );
    for (const row of rows) {
      stmt.run(
        rowNum(row, "fts_rowid"),
        rowStr(row, "title_bigram"),
        rowStr(row, "heading_bigram"),
        rowStr(row, "content_bigram"),
      );
    }
  }

  private mapBase(row: SqlRow): KnowledgeBase {
    return {
      id: rowStr(row, "id"),
      name: rowStr(row, "name"),
      description: rowStr(row, "description"),
      iconName: rowStr(row, "icon_name"),
      iconUrl: rowStr(row, "icon_url"),
      defaultOpen: rowBool(row, "default_open"),
      maxDocuments: rowNum(row, "max_documents", KNOWLEDGE_LIMITS.defaultMaxDocumentsPerBase),
      embeddingMode: parseEmbeddingMode(rowStr(row, "embedding_mode")),
      embeddingModel: rowNullableStr(row, "embedding_model"),
      embeddingDim: rowNullableNum(row, "embedding_dim"),
      chunkSize: rowNum(row, "chunk_size", 600),
      chunkOverlap: rowNum(row, "chunk_overlap", 100),
      docCount: rowNum(row, "doc_count", 0),
      createdAt: rowNum(row, "created_at"),
      updatedAt: rowNum(row, "updated_at"),
    };
  }

  private mapDocument(row: SqlRow): KnowledgeDocument {
    return {
      id: rowStr(row, "id"),
      kbId: rowStr(row, "kb_id"),
      path: rowStr(row, "path"),
      filename: rowStr(row, "filename"),
      title: rowStr(row, "title"),
      isDir: rowBool(row, "is_dir"),
      origin: parseDocOrigin(rowStr(row, "origin")),
      userEdited: rowBool(row, "user_edited"),
      sourceKind: parseSourceKind(rowStr(row, "source_kind")),
      sourcePath: rowNullableStr(row, "source_path"),
      sourceStatus: parseSourceStatus(rowStr(row, "source_status")),
      blobRelPath: rowStr(row, "blob_rel_path"),
      mimeType: rowStr(row, "mime_type"),
      contentHash: rowStr(row, "content_hash"),
      byteSize: rowNum(row, "byte_size"),
      totalPages: rowNullableNum(row, "total_pages"),
      noTextPages: rowNum(row, "no_text_pages"),
      status: parseDocStatus(rowStr(row, "status")),
      progress: rowNum(row, "progress"),
      chunkCount: rowNum(row, "chunk_count"),
      errorMessage: rowNullableStr(row, "error_message"),
      createdAt: rowNum(row, "created_at"),
      updatedAt: rowNum(row, "updated_at"),
    };
  }

  private mapTocNode(row: SqlRow): KnowledgeTocNode {
    return {
      id: rowStr(row, "id"),
      docId: rowStr(row, "doc_id"),
      kbId: rowStr(row, "kb_id"),
      parentId: rowNullableStr(row, "parent_id"),
      level: rowNum(row, "level", 1),
      title: rowStr(row, "title"),
      headingPath: rowStr(row, "heading_path"),
      startPage: rowNullableNum(row, "start_page"),
      endPage: rowNullableNum(row, "end_page"),
      startChunk: rowNum(row, "start_chunk"),
      endChunk: rowNum(row, "end_chunk"),
      sortOrder: rowNum(row, "sort_order"),
    };
  }

  private mapChunk(row: SqlRow): KnowledgeChunk {
    return {
      ftsRowid: rowNum(row, "fts_rowid"),
      id: rowStr(row, "id"),
      kbId: rowStr(row, "kb_id"),
      docId: rowStr(row, "doc_id"),
      chunkIndex: rowNum(row, "chunk_index"),
      headingPath: rowStr(row, "heading_path"),
      pageStart: rowNullableNum(row, "page_start"),
      pageEnd: rowNullableNum(row, "page_end"),
      contextPrefix: rowNullableStr(row, "context_prefix"),
      bboxJson: rowNullableStr(row, "bbox_json"),
      content: rowStr(row, "content"),
      tokenCount: rowNum(row, "token_count"),
      ...(row.has_embedding !== undefined ? { hasEmbedding: rowBool(row, "has_embedding") } : {}),
      createdAt: rowNum(row, "created_at"),
    };
  }

  // --- Knowledge Bases ---

  listBases(): KnowledgeBase[] {
    const rows = this.db.prepare("SELECT * FROM knowledge_bases ORDER BY created_at ASC").all();
    return rows.map((r) => this.mapBase(r));
  }

  getBase(kbId: string): KnowledgeBase | null {
    const row = this.db.prepare("SELECT * FROM knowledge_bases WHERE id = ?").get(kbId);
    return row ? this.mapBase(row) : null;
  }

  listDefaultOpenBaseIds(): string[] {
    const rows = this.db.prepare("SELECT id FROM knowledge_bases WHERE default_open = 1 ORDER BY created_at ASC").all();
    return rows.map((r) => rowStr(r, "id"));
  }

  createBase(input: {
    id?: string | undefined;
    name: string;
    description?: string | undefined;
    iconName?: string | undefined;
    iconUrl?: string | undefined;
    defaultOpen?: boolean | undefined;
    maxDocuments?: number | undefined;
    embeddingMode?: KnowledgeEmbeddingMode | undefined;
    embeddingModel?: string | null | undefined;
    embeddingDim?: number | null | undefined;
    chunkSize?: number | undefined;
    chunkOverlap?: number | undefined;
  }): KnowledgeBase {
    const now = Date.now();
    const id = input.id ?? newId("kb");
    const settings = this.getEngineSettings();
    const chunkSize = input.chunkSize ?? settings.defaultChunkSize;
    const chunkOverlap = Math.min(input.chunkOverlap ?? settings.defaultChunkOverlap, Math.floor(chunkSize / 2));
    const maxDocuments = input.maxDocuments ?? KNOWLEDGE_LIMITS.defaultMaxDocumentsPerBase;
    const embeddingMode = input.embeddingMode ?? settings.embeddingMode;
    const embeddingModel =
      input.embeddingModel !== undefined
        ? input.embeddingModel
        : embeddingMode === "remote"
          ? settings.remoteEmbeddingModel || null
          : embeddingMode === "local_onnx"
            ? settings.localOnnxModelId || DEFAULT_LOCAL_ONNX_MODEL_ID
            : null;
    this.db
      .prepare(
        `INSERT INTO knowledge_bases(
           id, name, description, icon_name, icon_url, default_open, max_documents,
           embedding_mode, embedding_model, embedding_dim, chunk_size, chunk_overlap,
           doc_count, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(
        id,
        input.name.trim(),
        (input.description ?? "").trim(),
        (input.iconName ?? "").trim(),
        (input.iconUrl ?? "").trim(),
        input.defaultOpen ? 1 : 0,
        maxDocuments,
        embeddingMode,
        embeddingModel,
        input.embeddingDim ?? null,
        chunkSize,
        chunkOverlap,
        now,
        now,
      );
    const created = this.getBase(id);
    if (!created) throw new Error("Failed to read created knowledge base.");
    return created;
  }

  updateBase(input: {
    kbId: string;
    name?: string | undefined;
    description?: string | undefined;
    iconName?: string | undefined;
    iconUrl?: string | undefined;
    defaultOpen?: boolean | undefined;
    maxDocuments?: number | undefined;
    embeddingMode?: KnowledgeEmbeddingMode | undefined;
    embeddingModel?: string | null | undefined;
    embeddingDim?: number | null | undefined;
    chunkSize?: number | undefined;
    chunkOverlap?: number | undefined;
  }): KnowledgeBase {
    const existing = this.getBase(input.kbId);
    if (!existing) throw new KnowledgeError("NOT_FOUND", `Knowledge base not found: ${input.kbId}`);
    const chunkSize = input.chunkSize ?? existing.chunkSize;
    const chunkOverlap = Math.min(input.chunkOverlap ?? existing.chunkOverlap, Math.floor(chunkSize / 2));
    const nextEmbeddingMode = input.embeddingMode ?? existing.embeddingMode;
    const nextEmbeddingModel = input.embeddingModel !== undefined ? input.embeddingModel : existing.embeddingModel;
    const modelChanged = nextEmbeddingMode !== existing.embeddingMode || nextEmbeddingModel !== existing.embeddingModel;
    const nextEmbeddingDim =
      input.embeddingDim !== undefined ? input.embeddingDim : modelChanged ? null : existing.embeddingDim;
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE knowledge_bases
         SET name = ?, description = ?, icon_name = ?, icon_url = ?, default_open = ?,
             max_documents = ?, embedding_mode = ?, embedding_model = ?, embedding_dim = ?,
             chunk_size = ?, chunk_overlap = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.name !== undefined ? input.name.trim() : existing.name,
        input.description !== undefined ? input.description.trim() : existing.description,
        input.iconName !== undefined ? input.iconName.trim() : existing.iconName,
        input.iconUrl !== undefined ? input.iconUrl.trim() : existing.iconUrl,
        input.defaultOpen !== undefined ? (input.defaultOpen ? 1 : 0) : existing.defaultOpen ? 1 : 0,
        input.maxDocuments ?? existing.maxDocuments,
        nextEmbeddingMode,
        nextEmbeddingModel,
        nextEmbeddingDim,
        chunkSize,
        chunkOverlap,
        now,
        input.kbId,
      );
    const updated = this.getBase(input.kbId);
    if (!updated) throw new Error("Failed to read updated knowledge base.");
    return updated;
  }

  updateBaseEmbeddingDim(kbId: string, embeddingDim: number | null): void {
    this.db
      .prepare("UPDATE knowledge_bases SET embedding_dim = ?, updated_at = ? WHERE id = ?")
      .run(embeddingDim, Date.now(), kbId);
  }

  /** Deletes KB + cleans FTS5 external content entries atomically before deleting base rows. */
  deleteBase(kbId: string): { deleted: boolean; removedBlobRelPaths: string[] } {
    return this.transaction(() => {
      const docRows = this.db
        .prepare("SELECT blob_rel_path FROM knowledge_documents WHERE kb_id = ? AND is_dir = 0 AND blob_rel_path != ''")
        .all(kbId);
      const ftsRows = this.db
        .prepare("SELECT fts_rowid, title_bigram, heading_bigram, content_bigram FROM knowledge_chunks WHERE kb_id = ?")
        .all(kbId);
      this.deleteFtsRows(ftsRows);
      this.db.prepare("DELETE FROM knowledge_chunks WHERE kb_id = ?").run(kbId);
      const res = this.db.prepare("DELETE FROM knowledge_bases WHERE id = ?").run(kbId);
      return {
        deleted: res.changes > 0,
        removedBlobRelPaths: docRows.map((d) => rowStr(d, "blob_rel_path")).filter(Boolean),
      };
    });
  }

  // --- Folders (is_dir = 1) & Documents ---

  private ensureFolderUnlocked(kbId: string, folderPath: string, now: number): KnowledgeDocument {
    const rel = normalizeKbPath(folderPath);
    if (!rel) throw new KnowledgeError("INVALID_INPUT", "Invalid knowledge folder path.");
    const chain = [...ancestorDirs(rel), rel];
    for (const dirPath of chain) {
      const existing = this.db
        .prepare("SELECT * FROM knowledge_documents WHERE kb_id = ? AND path = ?")
        .get(kbId, dirPath);
      if (existing) {
        if (!rowBool(existing, "is_dir")) {
          throw new KnowledgeError("CONFLICT", `Path exists and is not a folder: ${dirPath}`);
        }
        continue;
      }
      const leaf = pathBasename(dirPath);
      this.db
        .prepare(
          `INSERT INTO knowledge_documents(
             id, kb_id, path, filename, title, is_dir, origin, user_edited, source_kind,
             source_path, source_status, blob_rel_path, mime_type, content_hash, byte_size,
             total_pages, no_text_pages, status, progress, chunk_count, error_message,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 1, 'user', 0, 'upload', NULL, 'ok', '', ?, '', 0, NULL, 0, 'ready', 100, 0, NULL, ?, ?)`,
        )
        .run(newId("dir"), kbId, dirPath, leaf, leaf, DIR_MIME_TYPE, now, now);
    }
    const row = this.db.prepare("SELECT * FROM knowledge_documents WHERE kb_id = ? AND path = ?").get(kbId, rel);
    if (!row) throw new Error("Failed to read created knowledge folder.");
    return this.mapDocument(row);
  }

  ensureFolder(kbId: string, folderPath: string): KnowledgeDocument {
    if (!this.getBase(kbId)) throw new KnowledgeError("NOT_FOUND", `Knowledge base not found: ${kbId}`);
    return this.transaction(() => this.ensureFolderUnlocked(kbId, folderPath, Date.now()));
  }

  listDocuments(kbId: string, prefix?: string | null): KnowledgeDocument[] {
    const rows = this.db
      .prepare("SELECT * FROM knowledge_documents WHERE kb_id = ? ORDER BY is_dir DESC, path ASC")
      .all(kbId);
    const docs = rows.map((r) => this.mapDocument(r));
    if (prefix === undefined || prefix === null) {
      return docs;
    }
    const normalizedPrefix = normalizeKbPath(prefix);
    return docs.filter((doc) => pathIsDirectChild(doc.path, normalizedPrefix));
  }

  getDocument(docId: string): KnowledgeDocument | null {
    const row = this.db.prepare("SELECT * FROM knowledge_documents WHERE id = ?").get(docId);
    return row ? this.mapDocument(row) : null;
  }

  getDocumentByPath(kbId: string, relPath: string): KnowledgeDocument | null {
    const normalized = normalizeKbPath(relPath);
    if (!normalized) return null;
    const row = this.db.prepare("SELECT * FROM knowledge_documents WHERE kb_id = ? AND path = ?").get(kbId, normalized);
    return row ? this.mapDocument(row) : null;
  }

  listSubtree(doc: KnowledgeDocument): KnowledgeDocument[] {
    if (!doc.isDir) return [doc];
    const prefix = `${doc.path}/`;
    const rows = this.db
      .prepare(
        `SELECT * FROM knowledge_documents
         WHERE kb_id = ? AND (path = ? OR substr(path, 1, ?) = ?)
         ORDER BY is_dir DESC, path ASC`,
      )
      .all(doc.kbId, doc.path, prefix.length, prefix);
    return rows.map((r) => this.mapDocument(r));
  }

  createDocumentRecord(input: {
    id?: string | undefined;
    kbId: string;
    path: string;
    filename?: string | undefined;
    title?: string | undefined;
    origin?: KnowledgeDocOrigin | undefined;
    userEdited?: boolean | undefined;
    sourceKind: KnowledgeSourceKind;
    sourcePath?: string | null | undefined;
    sourceStatus?: KnowledgeSourceStatus | undefined;
    blobRelPath: string;
    mimeType: string;
    byteSize: number;
    contentHash: string;
    status?: KnowledgeDocStatus | undefined;
  }): KnowledgeDocument {
    const relPath = normalizeKbPath(input.path);
    if (!relPath) throw new KnowledgeError("INVALID_INPUT", "Invalid knowledge document path.");
    const filename = (input.filename ?? pathBasename(relPath)).trim();
    const title = (input.title ?? filename).trim();
    const now = Date.now();
    const id = input.id ?? newId("doc");

    return this.transaction(() => {
      const base = this.getBase(input.kbId);
      if (!base) throw new KnowledgeError("NOT_FOUND", `Knowledge base not found: ${input.kbId}`);

      const existing = this.db
        .prepare("SELECT id FROM knowledge_documents WHERE kb_id = ? AND path = ?")
        .get(input.kbId, relPath);
      if (existing) {
        throw new KnowledgeError("CONFLICT", `Document path already exists: ${relPath}`);
      }

      if (base.maxDocuments > 0) {
        const res = this.db
          .prepare(
            "UPDATE knowledge_bases SET doc_count = doc_count + 1, updated_at = ? WHERE id = ? AND doc_count < ?",
          )
          .run(now, input.kbId, base.maxDocuments);
        if (res.changes !== 1) {
          throw new KnowledgeError(
            "DOC_LIMIT_EXCEEDED",
            `Knowledge base supports at most ${base.maxDocuments} documents.`,
          );
        }
      } else {
        this.db
          .prepare("UPDATE knowledge_bases SET doc_count = doc_count + 1, updated_at = ? WHERE id = ?")
          .run(now, input.kbId);
      }

      for (const ancestor of ancestorDirs(relPath)) {
        this.ensureFolderUnlocked(input.kbId, ancestor, now);
      }

      this.db
        .prepare(
          `INSERT INTO knowledge_documents(
             id, kb_id, path, filename, title, is_dir, origin, user_edited,
             source_kind, source_path, source_status, blob_rel_path, mime_type,
             content_hash, byte_size, status, progress, chunk_count, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
        )
        .run(
          id,
          input.kbId,
          relPath,
          filename,
          title,
          input.origin ?? "user",
          input.userEdited ? 1 : 0,
          input.sourceKind,
          normalizeSourcePath(input.sourcePath),
          input.sourceStatus ?? "ok",
          toPosixRelPath(input.blobRelPath),
          input.mimeType,
          input.contentHash,
          input.byteSize,
          input.status ?? "pending",
          now,
          now,
        );

      const created = this.getDocument(id);
      if (!created) throw new Error("Failed to read created document.");
      return created;
    });
  }

  updateDocumentStatus(
    docId: string,
    patch: {
      status: KnowledgeDocStatus;
      progress: number;
      errorMessage?: string | null | undefined;
      totalPages?: number | null | undefined;
      noTextPages?: number | undefined;
      byteSize?: number | undefined;
      contentHash?: string | undefined;
      blobRelPath?: string | undefined;
      sourceStatus?: KnowledgeSourceStatus | undefined;
    },
  ): KnowledgeDocument | null {
    const existing = this.getDocument(docId);
    if (!existing) return null;
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE knowledge_documents
         SET status = ?, progress = ?, error_message = ?, total_pages = ?, no_text_pages = ?,
             byte_size = ?, content_hash = ?, blob_rel_path = ?, source_status = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status,
        patch.progress,
        patch.errorMessage === undefined ? null : patch.errorMessage,
        patch.totalPages === undefined ? existing.totalPages : patch.totalPages,
        patch.noTextPages === undefined ? existing.noTextPages : patch.noTextPages,
        patch.byteSize === undefined ? existing.byteSize : patch.byteSize,
        patch.contentHash === undefined ? existing.contentHash : patch.contentHash,
        patch.blobRelPath === undefined ? existing.blobRelPath : toPosixRelPath(patch.blobRelPath),
        patch.sourceStatus === undefined ? existing.sourceStatus : patch.sourceStatus,
        now,
        docId,
      );
    return this.getDocument(docId);
  }

  updateDocumentContentMeta(
    docId: string,
    patch: {
      title?: string | undefined;
      blobRelPath?: string | undefined;
      contentHash?: string | undefined;
      byteSize?: number | undefined;
      userEdited?: boolean | undefined;
      sourceStatus?: KnowledgeSourceStatus | undefined;
      status?: KnowledgeDocStatus | undefined;
      progress?: number | undefined;
      errorMessage?: string | null | undefined;
    },
  ): KnowledgeDocument | null {
    const existing = this.getDocument(docId);
    if (!existing) return null;
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE knowledge_documents
         SET title = ?, blob_rel_path = ?, content_hash = ?, byte_size = ?, user_edited = ?,
             source_status = ?, status = ?, progress = ?, error_message = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.title !== undefined ? patch.title.trim() : existing.title,
        patch.blobRelPath !== undefined ? toPosixRelPath(patch.blobRelPath) : existing.blobRelPath,
        patch.contentHash !== undefined ? patch.contentHash : existing.contentHash,
        patch.byteSize !== undefined ? patch.byteSize : existing.byteSize,
        patch.userEdited !== undefined ? (patch.userEdited ? 1 : 0) : existing.userEdited ? 1 : 0,
        patch.sourceStatus !== undefined ? patch.sourceStatus : existing.sourceStatus,
        patch.status !== undefined ? patch.status : existing.status,
        patch.progress !== undefined ? patch.progress : existing.progress,
        patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage,
        now,
        docId,
      );
    return this.getDocument(docId);
  }

  /**
   * Atomically replaces TOC nodes, chunks, optional embedding vectors, and FTS5 entries for a document.
   * Explicitly deletes prior external-content FTS5 rows inside the transaction before deleting chunks.
   */
  replaceDocumentIndex(
    docId: string,
    payload: {
      status: KnowledgeDocStatus;
      totalPages: number | null;
      noTextPages: number;
      errorMessage: string | null;
      tocNodes: readonly TocNodeDraft[];
      chunks: readonly ChunkDraft[];
      embeddings?: ReadonlyArray<Uint8Array | Float32Array | null> | undefined;
      embeddingDim?: number | null | undefined;
    },
  ): KnowledgeDocument {
    return this.transaction(() => {
      const doc = this.getDocument(docId);
      if (!doc) throw new KnowledgeError("NOT_FOUND", `Document not found: ${docId}`);

      const oldFts = this.db
        .prepare(
          "SELECT fts_rowid, title_bigram, heading_bigram, content_bigram FROM knowledge_chunks WHERE doc_id = ?",
        )
        .all(docId);
      this.deleteFtsRows(oldFts);
      this.db.prepare("DELETE FROM knowledge_chunks WHERE doc_id = ?").run(docId);
      this.db.prepare("DELETE FROM knowledge_toc_nodes WHERE doc_id = ?").run(docId);

      const insertToc = this.db.prepare(
        `INSERT INTO knowledge_toc_nodes(
           id, doc_id, kb_id, parent_id, level, title, heading_path,
           start_page, end_page, start_chunk, end_chunk, sort_order
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const node of payload.tocNodes) {
        insertToc.run(
          node.id,
          docId,
          doc.kbId,
          node.parentId,
          node.level,
          node.title,
          node.headingPath,
          node.startPage,
          node.endPage,
          node.startChunk,
          node.endChunk,
          node.sortOrder,
        );
      }

      const titleBigram = tokenizeBigramText(doc.title);
      const now = Date.now();
      const insertChunk = this.db.prepare(
        `INSERT INTO knowledge_chunks(
           id, kb_id, doc_id, chunk_index, heading_path, page_start, page_end,
           context_prefix, bbox_json, content, title_bigram, heading_bigram, content_bigram,
           token_count, embedding, embedding_dim, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insertFts = this.db.prepare(
        "INSERT INTO knowledge_chunks_fts(rowid, title_bigram, heading_bigram, content_bigram) VALUES (?, ?, ?, ?)",
      );

      for (let i = 0; i < payload.chunks.length; i += 1) {
        const chunk = payload.chunks[i];
        if (!chunk) continue;
        const chunkId = newId("chk");
        const headingBigram = tokenizeBigramText(chunk.headingPath);
        const contentSource = chunk.contextPrefix ? `${chunk.contextPrefix}\n${chunk.content}` : chunk.content;
        const contentBigram = tokenizeBigramText(contentSource);
        const embeddingBytes = toBlobBytes(payload.embeddings?.[i]);
        const embeddingDim = embeddingBytes ? (payload.embeddingDim ?? null) : null;

        const res = insertChunk.run(
          chunkId,
          doc.kbId,
          docId,
          chunk.chunkIndex,
          chunk.headingPath,
          chunk.pageStart,
          chunk.pageEnd,
          chunk.contextPrefix ?? null,
          chunk.content,
          titleBigram,
          headingBigram,
          contentBigram,
          chunk.tokenCount,
          embeddingBytes,
          embeddingDim,
          now,
        );
        insertFts.run(Number(res.lastInsertRowid), titleBigram, headingBigram, contentBigram);
      }

      if (payload.embeddingDim && payload.embeddingDim > 0) {
        this.db
          .prepare("UPDATE knowledge_bases SET embedding_dim = ?, updated_at = ? WHERE id = ?")
          .run(payload.embeddingDim, now, doc.kbId);
      }

      this.db
        .prepare(
          `UPDATE knowledge_documents
           SET status = ?, progress = 100, error_message = ?, total_pages = ?,
               no_text_pages = ?, chunk_count = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          payload.status,
          payload.errorMessage,
          payload.totalPages,
          payload.noTextPages,
          payload.chunks.length,
          now,
          docId,
        );

      const updated = this.getDocument(docId);
      if (!updated) throw new Error("Failed to read indexed document.");
      return updated;
    });
  }

  /**
   * Renames a document (file or folder), rewriting descendant paths via SQL `substr` for folders
   * and atomically refreshing `title_bigram` + FTS5 entries for files.
   */
  renameDocument(docId: string, newName: string): KnowledgeDocument {
    const cleaned = newName.trim();
    if (!cleaned || cleaned.includes("/") || cleaned.includes("\\") || cleaned === "." || cleaned === "..") {
      throw new KnowledgeError("INVALID_INPUT", "Invalid knowledge document name.");
    }

    return this.transaction(() => {
      const existing = this.getDocument(docId);
      if (!existing) throw new KnowledgeError("NOT_FOUND", `Document not found: ${docId}`);

      const parent = pathParent(existing.path);
      const nextPath = normalizeKbPath(parent ? `${parent}/${cleaned}` : cleaned);
      if (nextPath === existing.path && existing.title === cleaned) {
        return existing;
      }
      if (nextPath !== existing.path) {
        const collision = this.db
          .prepare("SELECT id FROM knowledge_documents WHERE kb_id = ? AND path = ?")
          .get(existing.kbId, nextPath);
        if (collision) {
          throw new KnowledgeError("MOVE_NAME_TAKEN", `Target path already exists: ${nextPath}`);
        }
      }

      const now = Date.now();
      if (existing.isDir) {
        const prefix = `${existing.path}/`;
        this.db
          .prepare(
            `UPDATE knowledge_documents
             SET path = ? || substr(path, ?), updated_at = ?
             WHERE kb_id = ? AND substr(path, 1, ?) = ?`,
          )
          .run(nextPath, existing.path.length + 1, now, existing.kbId, prefix.length, prefix);
        this.db
          .prepare("UPDATE knowledge_documents SET path = ?, filename = ?, title = ?, updated_at = ? WHERE id = ?")
          .run(nextPath, cleaned, cleaned, now, docId);
      } else {
        const newTitleBigram = tokenizeBigramText(cleaned);
        const oldFts = this.db
          .prepare(
            "SELECT fts_rowid, title_bigram, heading_bigram, content_bigram FROM knowledge_chunks WHERE doc_id = ?",
          )
          .all(docId);
        this.deleteFtsRows(oldFts);

        this.db
          .prepare("UPDATE knowledge_documents SET path = ?, filename = ?, title = ?, updated_at = ? WHERE id = ?")
          .run(nextPath, cleaned, cleaned, now, docId);
        this.db.prepare("UPDATE knowledge_chunks SET title_bigram = ? WHERE doc_id = ?").run(newTitleBigram, docId);

        const insertFts = this.db.prepare(
          "INSERT INTO knowledge_chunks_fts(rowid, title_bigram, heading_bigram, content_bigram) VALUES (?, ?, ?, ?)",
        );
        for (const row of oldFts) {
          insertFts.run(
            rowNum(row, "fts_rowid"),
            newTitleBigram,
            rowStr(row, "heading_bigram"),
            rowStr(row, "content_bigram"),
          );
        }
      }

      const updated = this.getDocument(docId);
      if (!updated) throw new Error("Failed to read renamed document.");
      return updated;
    });
  }

  /**
   * Moves one or more files/folders into `targetFolderPath` (`""` = root) within the same KB or
   * across KBs.
   * - Same-KB move: batch-rewrites subtree prefixes using SQL `substr` (no `LIKE`), zero reindex.
   * - Cross-KB move: zero CAS blob copy; reuses existing chunks & vectors in-place when both KBs
   *   share the same `(embeddingMode, embeddingModel)` and the file is `ready`; otherwise cleans
   *   FTS5/chunks and queues for reindex.
   */
  moveDocuments(input: { docIds: readonly string[]; targetKbId?: string | undefined; targetFolderPath: string }): {
    moved: KnowledgeDocument[];
    reindexedDocIds: string[];
  } {
    const targetFolder = normalizeKbPath(input.targetFolderPath);
    const uniqueIds = [...new Set(input.docIds)];
    if (uniqueIds.length === 0) return { moved: [], reindexedDocIds: [] };

    return this.transaction(() => {
      const loaded: KnowledgeDocument[] = [];
      for (const docId of uniqueIds) {
        const doc = this.getDocument(docId);
        if (!doc) throw new KnowledgeError("NOT_FOUND", `Document not found: ${docId}`);
        loaded.push(doc);
      }

      // Skip items whose ancestor folder is also in the same move batch.
      const dirPathsByKb = new Map<string, string[]>();
      for (const doc of loaded) {
        if (doc.isDir) {
          const list = dirPathsByKb.get(doc.kbId) ?? [];
          list.push(doc.path);
          dirPathsByKb.set(doc.kbId, list);
        }
      }
      const roots = loaded.filter((doc) => {
        const dirs = dirPathsByKb.get(doc.kbId);
        if (!dirs) return true;
        return !dirs.some((dirPath) => dirPath !== doc.path && doc.path.startsWith(`${dirPath}/`));
      });

      const moved: KnowledgeDocument[] = [];
      const reindexedDocIds: string[] = [];
      const now = Date.now();

      for (const current of roots) {
        // Re-read in case an earlier iteration affected base counters.
        const doc = this.getDocument(current.id);
        if (!doc) continue;
        const sourceBase = this.getBase(doc.kbId);
        if (!sourceBase) throw new KnowledgeError("NOT_FOUND", `Knowledge base not found: ${doc.kbId}`);

        const destKbId = input.targetKbId?.trim() || doc.kbId;
        const destBase = destKbId === doc.kbId ? sourceBase : this.getBase(destKbId);
        if (!destBase) throw new KnowledgeError("NOT_FOUND", `Target knowledge base not found: ${destKbId}`);

        if (targetFolder) {
          const folder = this.getDocumentByPath(destBase.id, targetFolder);
          if (!folder?.isDir) {
            throw new KnowledgeError("NOT_FOUND", `Target folder not found: ${targetFolder}`);
          }
        }

        const leaf = pathBasename(doc.path);
        const newPath = normalizeKbPath(targetFolder ? `${targetFolder}/${leaf}` : leaf);

        if (destBase.id === sourceBase.id) {
          if (doc.isDir && (targetFolder === doc.path || targetFolder.startsWith(`${doc.path}/`))) {
            throw new KnowledgeError("MOVE_INVALID", "A folder cannot be moved into itself or a subfolder.");
          }
          if (targetFolder === pathParent(doc.path)) {
            moved.push(doc);
            continue;
          }
          const collision = this.getDocumentByPath(destBase.id, newPath);
          if (collision) {
            throw new KnowledgeError("MOVE_NAME_TAKEN", `Target folder already contains: ${leaf}`);
          }
          if (doc.isDir) {
            const prefix = `${doc.path}/`;
            this.db
              .prepare(
                `UPDATE knowledge_documents
                 SET path = ? || substr(path, ?), updated_at = ?
                 WHERE kb_id = ? AND substr(path, 1, ?) = ?`,
              )
              .run(newPath, doc.path.length + 1, now, doc.kbId, prefix.length, prefix);
          }
          this.db
            .prepare("UPDATE knowledge_documents SET path = ?, filename = ?, updated_at = ? WHERE id = ?")
            .run(newPath, leaf, now, doc.id);
          const updated = this.getDocument(doc.id);
          if (updated) moved.push(updated);
          continue;
        }

        // Cross-KB move
        const collision = this.getDocumentByPath(destBase.id, newPath);
        if (collision) {
          throw new KnowledgeError("MOVE_NAME_TAKEN", `Target folder already contains: ${leaf}`);
        }
        const subtree = this.listSubtree(doc);
        const files = subtree.filter((item) => !item.isDir);
        if (files.some((file) => ACTIVE_INDEXING_STATUSES.has(file.status))) {
          throw new KnowledgeError("MOVE_BUSY", "Documents currently being indexed cannot move across bases.");
        }

        if (files.length > 0) {
          if (destBase.maxDocuments > 0) {
            const res = this.db
              .prepare(
                `UPDATE knowledge_bases
                 SET doc_count = doc_count + ?, updated_at = ?
                 WHERE id = ? AND doc_count + ? <= ?`,
              )
              .run(files.length, now, destBase.id, files.length, destBase.maxDocuments);
            if (res.changes !== 1) {
              throw new KnowledgeError(
                "DOC_LIMIT_EXCEEDED",
                `Target knowledge base supports at most ${destBase.maxDocuments} documents.`,
              );
            }
          } else {
            this.db
              .prepare("UPDATE knowledge_bases SET doc_count = doc_count + ?, updated_at = ? WHERE id = ?")
              .run(files.length, now, destBase.id);
          }
          this.db
            .prepare(
              `UPDATE knowledge_bases
               SET doc_count = CASE WHEN doc_count > ? THEN doc_count - ? ELSE 0 END, updated_at = ?
               WHERE id = ?`,
            )
            .run(files.length, files.length, now, sourceBase.id);
        }

        if (doc.isDir) {
          const prefix = `${doc.path}/`;
          this.db
            .prepare(
              `UPDATE knowledge_documents
               SET kb_id = ?, path = ? || substr(path, ?), updated_at = ?
               WHERE kb_id = ? AND substr(path, 1, ?) = ?`,
            )
            .run(destBase.id, newPath, doc.path.length + 1, now, sourceBase.id, prefix.length, prefix);
        }
        this.db
          .prepare("UPDATE knowledge_documents SET kb_id = ?, path = ?, filename = ?, updated_at = ? WHERE id = ?")
          .run(destBase.id, newPath, leaf, now, doc.id);

        const compatibleDim =
          sourceBase.embeddingDim === null ||
          destBase.embeddingDim === null ||
          sourceBase.embeddingDim === destBase.embeddingDim;
        const sameEmbeddingModel =
          sourceBase.embeddingMode === destBase.embeddingMode &&
          (sourceBase.embeddingMode === "off" ||
            (sourceBase.embeddingModel === destBase.embeddingModel && compatibleDim));

        for (const file of files) {
          if (sameEmbeddingModel && file.status === "ready") {
            this.db.prepare("UPDATE knowledge_chunks SET kb_id = ? WHERE doc_id = ?").run(destBase.id, file.id);
            this.db.prepare("UPDATE knowledge_toc_nodes SET kb_id = ? WHERE doc_id = ?").run(destBase.id, file.id);
          } else {
            const oldFts = this.db
              .prepare(
                "SELECT fts_rowid, title_bigram, heading_bigram, content_bigram FROM knowledge_chunks WHERE doc_id = ?",
              )
              .all(file.id);
            this.deleteFtsRows(oldFts);
            this.db.prepare("DELETE FROM knowledge_chunks WHERE doc_id = ?").run(file.id);
            this.db.prepare("DELETE FROM knowledge_toc_nodes WHERE doc_id = ?").run(file.id);
            this.db
              .prepare(
                `UPDATE knowledge_documents
                 SET status = 'pending', progress = 0, chunk_count = 0, error_message = NULL, updated_at = ?
                 WHERE id = ?`,
              )
              .run(now, file.id);
            reindexedDocIds.push(file.id);
          }
        }

        if (sameEmbeddingModel && sourceBase.embeddingDim && !destBase.embeddingDim) {
          this.db
            .prepare("UPDATE knowledge_bases SET embedding_dim = ?, updated_at = ? WHERE id = ?")
            .run(sourceBase.embeddingDim, now, destBase.id);
        }

        const updated = this.getDocument(doc.id);
        if (updated) moved.push(updated);
      }

      return { moved, reindexedDocIds };
    });
  }

  /**
   * Deletes a file or a folder (and all descendants) atomically, cleaning FTS5 rows in-transaction
   * and returning candidate `blob_rel_path` values for reference-counted physical GC.
   */
  deleteDocument(docId: string): { deleted: boolean; removedBlobRelPaths: string[] } {
    return this.transaction(() => {
      const existing = this.getDocument(docId);
      if (!existing) return { deleted: false, removedBlobRelPaths: [] };

      const subtree = this.listSubtree(existing);
      const fileRows = subtree.filter((row) => !row.isDir);
      const removedBlobRelPaths: string[] = [];

      for (const file of fileRows) {
        const oldFts = this.db
          .prepare(
            "SELECT fts_rowid, title_bigram, heading_bigram, content_bigram FROM knowledge_chunks WHERE doc_id = ?",
          )
          .all(file.id);
        this.deleteFtsRows(oldFts);
        this.db.prepare("DELETE FROM knowledge_chunks WHERE doc_id = ?").run(file.id);
        if (file.blobRelPath) {
          removedBlobRelPaths.push(file.blobRelPath);
        }
      }

      const ids = subtree.map((row) => row.id);
      if (ids.length > 0) {
        const placeholders = ids.map(() => "?").join(", ");
        this.db.prepare(`DELETE FROM knowledge_documents WHERE id IN (${placeholders})`).run(...ids);
      }

      if (fileRows.length > 0) {
        this.db
          .prepare(
            `UPDATE knowledge_bases
             SET doc_count = CASE WHEN doc_count > ? THEN doc_count - ? ELSE 0 END, updated_at = ?
             WHERE id = ?`,
          )
          .run(fileRows.length, fileRows.length, Date.now(), existing.kbId);
      }

      return { deleted: true, removedBlobRelPaths };
    });
  }

  countBlobReferences(blobRelPath: string): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM knowledge_documents WHERE blob_rel_path = ?")
      .get(toPosixRelPath(blobRelPath));
    return row ? rowNum(row, "cnt", 0) : 0;
  }

  /**
   * Crash recovery on startup: resets documents interrupted mid-pipeline
   * (`reading | ocr | chunking | embedding`) back to `pending`, then returns all pending/queued files.
   */
  resetInterruptedDocuments(): KnowledgeDocument[] {
    const now = Date.now();
    return this.transaction(() => {
      this.db
        .prepare(
          `UPDATE knowledge_documents
           SET status = 'pending', progress = 0, error_message = NULL, updated_at = ?
           WHERE is_dir = 0 AND status IN ('reading', 'ocr', 'chunking', 'embedding')`,
        )
        .run(now);
      const rows = this.db
        .prepare(
          `SELECT * FROM knowledge_documents
           WHERE is_dir = 0 AND status IN ('pending', 'queued')
           ORDER BY updated_at ASC, id ASC`,
        )
        .all();
      return rows.map((r) => this.mapDocument(r));
    });
  }

  listAllIndexableDocIds(kbId?: string): string[] {
    const rows = kbId
      ? this.db
          .prepare("SELECT id FROM knowledge_documents WHERE kb_id = ? AND is_dir = 0 ORDER BY created_at ASC")
          .all(kbId)
      : this.db.prepare("SELECT id FROM knowledge_documents WHERE is_dir = 0 ORDER BY kb_id ASC, created_at ASC").all();
    return rows.map((r) => rowStr(r, "id"));
  }

  /**
   * Marks all non-directory documents (in one KB or globally) back to `pending` for full reindex,
   * optionally updating KB embedding mode/model and clearing stale embeddings.
   */
  markAllDocumentsForReindex(options?: {
    kbId?: string | undefined;
    embeddingMode?: KnowledgeEmbeddingMode | undefined;
    embeddingModel?: string | null | undefined;
  }): KnowledgeDocument[] {
    const now = Date.now();
    return this.transaction(() => {
      if (options?.kbId) {
        if (options.embeddingMode !== undefined || options.embeddingModel !== undefined) {
          const base = this.getBase(options.kbId);
          if (!base) throw new KnowledgeError("NOT_FOUND", `Knowledge base not found: ${options.kbId}`);
          this.db
            .prepare(
              `UPDATE knowledge_bases
               SET embedding_mode = ?, embedding_model = ?, embedding_dim = NULL, updated_at = ?
               WHERE id = ?`,
            )
            .run(
              options.embeddingMode ?? base.embeddingMode,
              options.embeddingModel !== undefined ? options.embeddingModel : base.embeddingModel,
              now,
              options.kbId,
            );
        }
        this.db
          .prepare("UPDATE knowledge_chunks SET embedding = NULL, embedding_dim = NULL WHERE kb_id = ?")
          .run(options.kbId);
        this.db
          .prepare(
            `UPDATE knowledge_documents
             SET status = 'pending', progress = 0, error_message = NULL, updated_at = ?
             WHERE kb_id = ? AND is_dir = 0`,
          )
          .run(now, options.kbId);
        const rows = this.db
          .prepare("SELECT * FROM knowledge_documents WHERE kb_id = ? AND is_dir = 0 ORDER BY created_at ASC")
          .all(options.kbId);
        return rows.map((r) => this.mapDocument(r));
      }

      if (options?.embeddingMode !== undefined && options?.embeddingModel !== undefined) {
        this.db
          .prepare(
            `UPDATE knowledge_bases
             SET embedding_mode = ?, embedding_model = ?, embedding_dim = NULL, updated_at = ?`,
          )
          .run(options.embeddingMode, options.embeddingModel, now);
      } else if (options?.embeddingMode !== undefined) {
        this.db
          .prepare(
            `UPDATE knowledge_bases
             SET embedding_mode = ?, embedding_dim = NULL, updated_at = ?`,
          )
          .run(options.embeddingMode, now);
      } else if (options?.embeddingModel !== undefined) {
        this.db
          .prepare(
            `UPDATE knowledge_bases
             SET embedding_model = ?, embedding_dim = NULL, updated_at = ?`,
          )
          .run(options.embeddingModel, now);
      } else {
        this.db.prepare("UPDATE knowledge_bases SET embedding_dim = NULL, updated_at = ?").run(now);
      }
      this.db.prepare("UPDATE knowledge_chunks SET embedding = NULL, embedding_dim = NULL").run();
      this.db
        .prepare(
          `UPDATE knowledge_documents
           SET status = 'pending', progress = 0, error_message = NULL, updated_at = ?
           WHERE is_dir = 0`,
        )
        .run(now);
      const rows = this.db
        .prepare("SELECT * FROM knowledge_documents WHERE is_dir = 0 ORDER BY kb_id ASC, created_at ASC")
        .all();
      return rows.map((r) => this.mapDocument(r));
    });
  }

  // --- Chunks, Vectors & TOC ---

  listDocumentChunks(docId: string, offset = 0, limit = 500): KnowledgeChunk[] {
    const rows = this.db
      .prepare(
        `SELECT fts_rowid, id, kb_id, doc_id, chunk_index, heading_path, page_start, page_end,
                context_prefix, bbox_json, content, token_count,
                CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END AS has_embedding,
                created_at
         FROM knowledge_chunks
         WHERE doc_id = ?
         ORDER BY chunk_index ASC
         LIMIT ? OFFSET ?`,
      )
      .all(docId, limit, offset);
    return rows.map((r) => this.mapChunk(r));
  }

  getChunkById(chunkId: string): KnowledgeChunk | null {
    const row = this.db
      .prepare(
        `SELECT fts_rowid, id, kb_id, doc_id, chunk_index, heading_path, page_start, page_end,
                context_prefix, bbox_json, content, token_count,
                CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END AS has_embedding,
                created_at
         FROM knowledge_chunks
         WHERE id = ?`,
      )
      .get(chunkId);
    return row ? this.mapChunk(row) : null;
  }

  getAdjacentChunks(docId: string, centerIndex: number, before = 2, after = 2): KnowledgeChunk[] {
    const start = Math.max(0, centerIndex - Math.max(0, before));
    const end = centerIndex + Math.max(0, after);
    const rows = this.db
      .prepare(
        `SELECT fts_rowid, id, kb_id, doc_id, chunk_index, heading_path, page_start, page_end,
                context_prefix, bbox_json, content, token_count,
                CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END AS has_embedding,
                created_at
         FROM knowledge_chunks
         WHERE doc_id = ? AND chunk_index >= ? AND chunk_index <= ?
         ORDER BY chunk_index ASC`,
      )
      .all(docId, start, end);
    return rows.map((r) => this.mapChunk(r));
  }

  getChunksByHeadingPath(docId: string, headingPath: string): KnowledgeChunk[] {
    const toc = this.db
      .prepare(
        `SELECT start_chunk, end_chunk FROM knowledge_toc_nodes
         WHERE doc_id = ? AND (heading_path = ? OR heading_path LIKE ? OR title = ?)
         ORDER BY sort_order ASC
         LIMIT 1`,
      )
      .get(docId, headingPath, `%${headingPath}%`, headingPath);

    if (toc) {
      const rows = this.db
        .prepare(
          `SELECT fts_rowid, id, kb_id, doc_id, chunk_index, heading_path, page_start, page_end,
                  context_prefix, bbox_json, content, token_count,
                  CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END AS has_embedding,
                  created_at
           FROM knowledge_chunks
           WHERE doc_id = ? AND chunk_index >= ? AND chunk_index <= ?
           ORDER BY chunk_index ASC`,
        )
        .all(docId, rowNum(toc, "start_chunk"), rowNum(toc, "end_chunk"));
      return rows.map((r) => this.mapChunk(r));
    }

    const rows = this.db
      .prepare(
        `SELECT fts_rowid, id, kb_id, doc_id, chunk_index, heading_path, page_start, page_end,
                context_prefix, bbox_json, content, token_count,
                CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END AS has_embedding,
                created_at
         FROM knowledge_chunks
         WHERE doc_id = ? AND heading_path LIKE ?
         ORDER BY chunk_index ASC
         LIMIT 32`,
      )
      .all(docId, `%${headingPath}%`);
    return rows.map((r) => this.mapChunk(r));
  }

  getDocumentToc(docId: string): KnowledgeTocNode[] {
    const rows = this.db
      .prepare("SELECT * FROM knowledge_toc_nodes WHERE doc_id = ? ORDER BY sort_order ASC")
      .all(docId);
    return rows.map((r) => this.mapTocNode(r));
  }

  getDocumentBlobInfo(docId: string): KnowledgeBlobInfo | null {
    const doc = this.getDocument(docId);
    if (!doc || doc.isDir) return null;
    return {
      docId: doc.id,
      kbId: doc.kbId,
      path: doc.path,
      filename: doc.filename,
      title: doc.title,
      mimeType: doc.mimeType,
      byteSize: doc.byteSize,
      blobRelPath: doc.blobRelPath,
      contentHash: doc.contentHash,
      totalPages: doc.totalPages,
      noTextPages: doc.noTextPages,
      status: doc.status,
    };
  }

  /**
   * Loads ready, non-directory chunk vectors for one KB so Module 2 can lazily populate its
   * bounded Float32Array LRU cosine cache.
   */
  listChunkEmbeddingsForKb(kbId: string): KbChunkVectorRow[] {
    const rows = this.db
      .prepare(
        `SELECT
           c.id AS chunk_id,
           c.kb_id AS kb_id,
           b.name AS kb_name,
           c.doc_id AS doc_id,
           d.title AS doc_title,
           d.path AS doc_path,
           d.origin AS origin,
           c.heading_path AS heading_path,
           c.page_start AS page_start,
           c.page_end AS page_end,
           c.content AS content,
           c.embedding AS embedding,
           c.embedding_dim AS embedding_dim
         FROM knowledge_chunks c
         JOIN knowledge_documents d ON d.id = c.doc_id
         JOIN knowledge_bases b ON b.id = c.kb_id
         WHERE c.kb_id = ?
           AND d.is_dir = 0
           AND d.status = 'ready'
           AND c.embedding IS NOT NULL
         ORDER BY c.fts_rowid ASC`,
      )
      .all(kbId);

    const out: KbChunkVectorRow[] = [];
    for (const row of rows) {
      const vec = blobToFloat32Array(row.embedding);
      if (!vec) continue;
      const embeddingDim = rowNullableNum(row, "embedding_dim") ?? vec.length;
      if (embeddingDim !== vec.length) continue;
      out.push({
        chunkId: rowStr(row, "chunk_id"),
        kbId: rowStr(row, "kb_id"),
        kbName: rowStr(row, "kb_name"),
        docId: rowStr(row, "doc_id"),
        docTitle: rowStr(row, "doc_title"),
        docPath: rowStr(row, "doc_path"),
        origin: parseDocOrigin(rowStr(row, "origin")),
        headingPath: rowStr(row, "heading_path"),
        pageStart: rowNullableNum(row, "page_start"),
        pageEnd: rowNullableNum(row, "page_end"),
        content: rowStr(row, "content"),
        embedding: vec,
        embeddingDim,
      });
    }
    return out;
  }

  /** Lightweight O(1)-ish watermark for per-KB vector LRU staleness checks. */
  getKbVectorWatermark(kbId: string): KbVectorWatermark {
    const row = this.db
      .prepare(
        `SELECT
           COUNT(c.fts_rowid) AS cnt,
           COALESCE(MAX(c.fts_rowid), 0) AS max_rowid,
           COALESCE(MAX(d.updated_at), 0) AS max_updated_at,
           MAX(c.embedding_dim) AS embedding_dim
         FROM knowledge_chunks c
         JOIN knowledge_documents d ON d.id = c.doc_id
         WHERE c.kb_id = ? AND d.is_dir = 0 AND d.status = 'ready' AND c.embedding IS NOT NULL`,
      )
      .get(kbId);
    if (!row) {
      return { count: 0, maxRowid: 0, maxUpdatedAt: 0, embeddingDim: null };
    }
    return {
      count: rowNum(row, "cnt", 0),
      maxRowid: rowNum(row, "max_rowid", 0),
      maxUpdatedAt: rowNum(row, "max_updated_at", 0),
      embeddingDim: rowNullableNum(row, "embedding_dim"),
    };
  }

  // --- Engine Settings (`knowledge_engine_settings`) ---

  getEngineSettingsInternal(): KnowledgeEngineSettingsInternal {
    const rows = this.db.prepare("SELECT key, value, updated_at FROM knowledge_engine_settings").all();
    const map = new Map<string, string>();
    let updatedAt = 0;
    for (const row of rows) {
      map.set(rowStr(row, "key"), rowStr(row, "value"));
      updatedAt = Math.max(updatedAt, rowNum(row, "updated_at", 0));
    }

    const remoteEmbeddingApiKey = map.get("remote_embedding_api_key") ?? "";
    const rerankApiKey = map.get("rerank_api_key") ?? "";
    const ocrApiKey = map.get("ocr_api_key") ?? "";
    const parseIntSetting = (key: string, fallback: number): number => {
      const raw = map.get(key);
      if (!raw) return fallback;
      const n = Number(raw);
      return Number.isInteger(n) ? n : fallback;
    };

    return {
      embeddingMode: parseEmbeddingMode(map.get("embedding_mode") ?? "off"),
      remoteEmbeddingBaseUrl: map.get("remote_embedding_base_url") ?? "",
      remoteEmbeddingApiKey,
      hasRemoteEmbeddingApiKey: remoteEmbeddingApiKey.length > 0,
      remoteEmbeddingModel: map.get("remote_embedding_model") ?? "",
      localOnnxModelId: map.get("local_onnx_model_id") || DEFAULT_LOCAL_ONNX_MODEL_ID,
      localOnnxCustomMirrorUrl: map.get("local_onnx_custom_mirror_url") ?? "",
      rerankMode: parseRerankMode(map.get("rerank_mode") ?? "off"),
      rerankBaseUrl: map.get("rerank_base_url") ?? "",
      rerankApiKey,
      hasRerankApiKey: rerankApiKey.length > 0,
      rerankModel: map.get("rerank_model") ?? "",
      rerankTimeoutMs: parseIntSetting("rerank_timeout_ms", 15_000),
      ocrMode: parseOcrMode(map.get("ocr_mode") ?? "off"),
      ocrBaseUrl: map.get("ocr_base_url") ?? "",
      ocrApiKey,
      hasOcrApiKey: ocrApiKey.length > 0,
      ocrModel: map.get("ocr_model") ?? "",
      ocrTimeoutMs: parseIntSetting("ocr_timeout_ms", 60_000),
      defaultChunkSize: parseIntSetting("default_chunk_size", 600),
      defaultChunkOverlap: parseIntSetting("default_chunk_overlap", 100),
      updatedAt,
    };
  }

  getEngineSettings(): KnowledgeEngineSettings {
    const {
      remoteEmbeddingApiKey: _ek,
      rerankApiKey: _rk,
      ocrApiKey: _ok,
      ...redacted
    } = this.getEngineSettingsInternal();
    return redacted;
  }

  updateEngineSettings(input: UpdateKnowledgeEngineSettingsInput): KnowledgeEngineSettings {
    const now = Date.now();
    const pairs: Array<[string, string]> = [];
    const pushStr = (key: string, val: string | undefined) => {
      if (val !== undefined) pairs.push([key, val.trim()]);
    };
    const pushSecret = (key: string, val: string | null | undefined) => {
      if (val === null) pairs.push([key, ""]);
      else if (val !== undefined) pairs.push([key, val.trim()]);
    };
    const pushNum = (key: string, val: number | undefined) => {
      if (val !== undefined) pairs.push([key, String(val)]);
    };

    pushStr("embedding_mode", input.embeddingMode);
    pushStr("remote_embedding_base_url", input.remoteEmbeddingBaseUrl);
    pushSecret("remote_embedding_api_key", input.remoteEmbeddingApiKey);
    pushStr("remote_embedding_model", input.remoteEmbeddingModel);
    pushStr("local_onnx_model_id", input.localOnnxModelId);
    pushStr("local_onnx_custom_mirror_url", input.localOnnxCustomMirrorUrl);
    pushStr("rerank_mode", input.rerankMode);
    pushStr("rerank_base_url", input.rerankBaseUrl);
    pushSecret("rerank_api_key", input.rerankApiKey);
    pushStr("rerank_model", input.rerankModel);
    pushNum("rerank_timeout_ms", input.rerankTimeoutMs);
    pushStr("ocr_mode", input.ocrMode);
    pushStr("ocr_base_url", input.ocrBaseUrl);
    pushSecret("ocr_api_key", input.ocrApiKey);
    pushStr("ocr_model", input.ocrModel);
    pushNum("ocr_timeout_ms", input.ocrTimeoutMs);
    pushNum("default_chunk_size", input.defaultChunkSize);
    pushNum("default_chunk_overlap", input.defaultChunkOverlap);

    if (pairs.length > 0) {
      this.transaction(() => {
        const upsert = this.db.prepare(
          `INSERT INTO knowledge_engine_settings(key, value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        );
        for (const [k, v] of pairs) {
          upsert.run(k, v, now);
        }
      });
    }

    return this.getEngineSettings();
  }

  // --- Maintenance ---

  optimizeFts(): void {
    this.db.exec("INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts) VALUES('optimize');");
  }

  rebuildFts(): void {
    this.db.exec("INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts) VALUES('rebuild');");
  }

  integrityCheck(): boolean {
    this.db.exec("INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts) VALUES('integrity-check');");
    return true;
  }

  vacuum(): void {
    this.db.exec("VACUUM;");
  }

  // --- ACL & Audit ---

  getBotKbs(botId: string): BotKbAcl[] {
    const rows = this.db.prepare("SELECT * FROM bot_kb_acl WHERE bot_id = ? ORDER BY created_at ASC").all(botId);
    return rows.map((r) => ({
      botId: rowStr(r, "bot_id"),
      kbId: rowStr(r, "kb_id"),
      permBits: rowNum(r, "perm_bits", 3),
      grantedBy: rowStr(r, "granted_by") || "user",
      createdAt: rowNum(r, "created_at"),
    }));
  }

  setBotKbs(input: {
    botId: string;
    kbIds: readonly string[];
    permBits?: number | undefined;
    grantedBy?: string | undefined;
    actor?: string | undefined;
  }): BotKbAcl[] {
    const now = Date.now();
    const permBits = input.permBits ?? 3;
    const grantedBy = input.grantedBy ?? "user";
    const actor = input.actor ?? grantedBy;
    const uniqueKbIds = [...new Set(input.kbIds)];

    return this.transaction(() => {
      const prevRows = this.getBotKbs(input.botId);
      const prevSet = new Set(prevRows.map((r) => r.kbId));
      const nextSet = new Set(uniqueKbIds);

      for (const kbId of prevSet) {
        if (!nextSet.has(kbId)) {
          this.db.prepare("DELETE FROM bot_kb_acl WHERE bot_id = ? AND kb_id = ?").run(input.botId, kbId);
          this.insertAuditLogUnlocked({
            eventType: "REVOKE",
            actor,
            botId: input.botId,
            channelId: null,
            kbId,
            detail: { scope: "bot_kb_acl" },
          });
        }
      }

      const insertStmt = this.db.prepare(
        `INSERT INTO bot_kb_acl(bot_id, kb_id, perm_bits, granted_by, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(bot_id, kb_id) DO UPDATE SET perm_bits = excluded.perm_bits, granted_by = excluded.granted_by`,
      );

      for (const kbId of uniqueKbIds) {
        if (!prevSet.has(kbId)) {
          insertStmt.run(input.botId, kbId, permBits, grantedBy, now);
          this.insertAuditLogUnlocked({
            eventType: "GRANT",
            actor,
            botId: input.botId,
            channelId: null,
            kbId,
            detail: { scope: "bot_kb_acl", permBits },
          });
        } else {
          insertStmt.run(input.botId, kbId, permBits, grantedBy, now);
        }
      }

      return this.getBotKbs(input.botId);
    });
  }

  listChannelPolicies(): ChannelKbPolicy[] {
    const policyRows = this.db.prepare("SELECT * FROM channel_kb_policy ORDER BY updated_at DESC").all();
    const allowRows = this.db
      .prepare("SELECT channel_id, kb_id FROM channel_kb_allowlist ORDER BY created_at ASC")
      .all();

    const allowMap = new Map<string, string[]>();
    for (const row of allowRows) {
      const cid = rowStr(row, "channel_id");
      const list = allowMap.get(cid) ?? [];
      list.push(rowStr(row, "kb_id"));
      allowMap.set(cid, list);
    }

    return policyRows.map((row) => {
      const channelId = rowStr(row, "channel_id");
      return {
        channelId,
        channelType: parseChannelType(rowStr(row, "channel_type")),
        displayName: rowStr(row, "display_name"),
        policyMode: parsePolicyMode(rowStr(row, "policy_mode")),
        kbIds: allowMap.get(channelId) ?? [],
        updatedAt: rowNum(row, "updated_at"),
      };
    });
  }

  getChannelPolicy(channelId: string): ChannelKbPolicy | null {
    const row = this.db.prepare("SELECT * FROM channel_kb_policy WHERE channel_id = ?").get(channelId);
    if (!row) return null;
    const allowRows = this.db
      .prepare("SELECT kb_id FROM channel_kb_allowlist WHERE channel_id = ? ORDER BY created_at ASC")
      .all(channelId);
    return {
      channelId: rowStr(row, "channel_id"),
      channelType: parseChannelType(rowStr(row, "channel_type")),
      displayName: rowStr(row, "display_name"),
      policyMode: parsePolicyMode(rowStr(row, "policy_mode")),
      kbIds: allowRows.map((r) => rowStr(r, "kb_id")),
      updatedAt: rowNum(row, "updated_at"),
    };
  }

  setChannelPolicy(input: {
    channelId: string;
    channelType: ChannelType;
    displayName?: string | undefined;
    policyMode: ChannelPolicyMode;
    kbIds?: readonly string[] | undefined;
    actor?: string | undefined;
  }): ChannelKbPolicy {
    if (input.channelType !== "desktop_channel" && input.policyMode === "INHERIT_BOT") {
      throw new KnowledgeError("INVALID_INPUT", "External IM channels cannot use INHERIT_BOT policy.");
    }
    const now = Date.now();
    const actor = input.actor ?? "user";
    const uniqueKbIds = [...new Set(input.kbIds ?? [])];

    return this.transaction(() => {
      const prev = this.getChannelPolicy(input.channelId);
      const displayName = input.displayName ?? prev?.displayName ?? input.channelId;

      this.db
        .prepare(
          `INSERT INTO channel_kb_policy(channel_id, channel_type, display_name, policy_mode, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(channel_id) DO UPDATE SET
             channel_type = excluded.channel_type,
             display_name = excluded.display_name,
             policy_mode = excluded.policy_mode,
             updated_at = excluded.updated_at`,
        )
        .run(input.channelId, input.channelType, displayName, input.policyMode, now);

      this.db.prepare("DELETE FROM channel_kb_allowlist WHERE channel_id = ?").run(input.channelId);
      if (input.policyMode === "RESTRICT_ALLOWLIST") {
        const stmt = this.db.prepare(
          "INSERT INTO channel_kb_allowlist(channel_id, kb_id, created_at) VALUES (?, ?, ?)",
        );
        for (const kbId of uniqueKbIds) {
          stmt.run(input.channelId, kbId, now);
        }
      }

      this.insertAuditLogUnlocked({
        eventType: "POLICY_CHANGE",
        actor,
        botId: null,
        channelId: input.channelId,
        kbId: null,
        detail: {
          channelType: input.channelType,
          prevMode: prev?.policyMode ?? null,
          nextMode: input.policyMode,
          kbIds: input.policyMode === "RESTRICT_ALLOWLIST" ? uniqueKbIds : [],
        },
      });

      const updated = this.getChannelPolicy(input.channelId);
      if (!updated) throw new Error("Failed to read updated channel policy.");
      return updated;
    });
  }

  getKbBindings(kbId: string): KnowledgeKbBindings {
    const botRows = this.db.prepare("SELECT * FROM bot_kb_acl WHERE kb_id = ? ORDER BY created_at ASC").all(kbId);
    const bots: BotKbAcl[] = botRows.map((r) => ({
      botId: rowStr(r, "bot_id"),
      kbId: rowStr(r, "kb_id"),
      permBits: rowNum(r, "perm_bits", 3),
      grantedBy: rowStr(r, "granted_by") || "user",
      createdAt: rowNum(r, "created_at"),
    }));

    const chRows = this.db
      .prepare(
        `SELECT p.*
         FROM channel_kb_allowlist a
         JOIN channel_kb_policy p ON p.channel_id = a.channel_id
         WHERE a.kb_id = ?
         ORDER BY p.updated_at DESC`,
      )
      .all(kbId);
    const channels: ChannelKbPolicy[] = chRows.map((r) => {
      const chId = rowStr(r, "channel_id");
      return (
        this.getChannelPolicy(chId) ?? {
          channelId: chId,
          channelType: parseChannelType(rowStr(r, "channel_type")),
          displayName: rowStr(r, "display_name"),
          policyMode: parsePolicyMode(rowStr(r, "policy_mode")),
          kbIds: [kbId],
          updatedAt: rowNum(r, "updated_at"),
        }
      );
    });

    return { kbId, bots, channels };
  }

  revokeKbBinding(input: {
    kbId: string;
    targetKind: "bot" | "channel";
    targetId: string;
    actor?: string | undefined;
  }): boolean {
    const actor = input.actor ?? "user";
    return this.transaction(() => {
      if (input.targetKind === "bot") {
        const res = this.db
          .prepare("DELETE FROM bot_kb_acl WHERE bot_id = ? AND kb_id = ?")
          .run(input.targetId, input.kbId);
        if (res.changes > 0) {
          this.insertAuditLogUnlocked({
            eventType: "REVOKE",
            actor,
            botId: input.targetId,
            channelId: null,
            kbId: input.kbId,
            detail: { scope: "reverse_revoke_bot" },
          });
        }
        return res.changes > 0;
      }

      const res = this.db
        .prepare("DELETE FROM channel_kb_allowlist WHERE channel_id = ? AND kb_id = ?")
        .run(input.targetId, input.kbId);
      if (res.changes > 0) {
        this.insertAuditLogUnlocked({
          eventType: "REVOKE",
          actor,
          botId: null,
          channelId: input.targetId,
          kbId: input.kbId,
          detail: { scope: "reverse_revoke_channel" },
        });
      }
      return res.changes > 0;
    });
  }

  private insertAuditLogUnlocked(input: {
    eventType: AclAuditEventType;
    actor: string;
    botId: string | null;
    channelId: string | null;
    kbId: string | null;
    detail: Record<string, string | number | boolean | null | string[]>;
  }): AclAuditEntry {
    const id = newId("aud");
    const createdAt = Date.now();
    const detailJson = JSON.stringify(input.detail);
    this.db
      .prepare(
        `INSERT INTO acl_audit_log(id, event_type, actor, bot_id, channel_id, kb_id, detail_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.eventType, input.actor, input.botId, input.channelId, input.kbId, detailJson, createdAt);
    return {
      id,
      eventType: input.eventType,
      actor: input.actor,
      botId: input.botId,
      channelId: input.channelId,
      kbId: input.kbId,
      detailJson,
      createdAt,
    };
  }

  appendAuditLog(input: {
    eventType: AclAuditEventType;
    actor: string;
    botId?: string | null | undefined;
    channelId?: string | null | undefined;
    kbId?: string | null | undefined;
    detail?: Record<string, string | number | boolean | null | string[]> | undefined;
  }): AclAuditEntry {
    return this.insertAuditLogUnlocked({
      eventType: input.eventType,
      actor: input.actor,
      botId: input.botId ?? null,
      channelId: input.channelId ?? null,
      kbId: input.kbId ?? null,
      detail: input.detail ?? {},
    });
  }

  listAuditLogs(filter?: {
    kbId?: string | undefined;
    botId?: string | undefined;
    channelId?: string | undefined;
    eventType?: AclAuditEventType | undefined;
    limit?: number | undefined;
    offset?: number | undefined;
  }): AclAuditEntry[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (filter?.kbId) {
      clauses.push("kb_id = ?");
      params.push(filter.kbId);
    }
    if (filter?.botId) {
      clauses.push("bot_id = ?");
      params.push(filter.botId);
    }
    if (filter?.channelId) {
      clauses.push("channel_id = ?");
      params.push(filter.channelId);
    }
    if (filter?.eventType) {
      clauses.push("event_type = ?");
      params.push(filter.eventType);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.min(2_000, Math.max(1, filter?.limit ?? 100));
    const offset = Math.max(0, filter?.offset ?? 0);
    const rows = this.db
      .prepare(`SELECT * FROM acl_audit_log ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset);
    return rows.map((r) => ({
      id: rowStr(r, "id"),
      eventType: parseAuditEventType(rowStr(r, "event_type")),
      actor: rowStr(r, "actor"),
      botId: rowNullableStr(r, "bot_id"),
      channelId: rowNullableStr(r, "channel_id"),
      kbId: rowNullableStr(r, "kb_id"),
      detailJson: rowStr(r, "detail_json") || "{}",
      createdAt: rowNum(r, "created_at"),
    }));
  }

  // --- KB-1.5 Scan Sessions & Build Runs ---

  private mapScanItem(row: SqlRow): KbScanItemRecord {
    const rawStatus = rowStr(row, "status");
    return {
      scanSessionId: rowStr(row, "scan_session_id"),
      fileRefId: rowStr(row, "file_ref_id"),
      absPath: rowStr(row, "abs_path"),
      relativePath: rowStr(row, "rel_path"),
      filename: rowStr(row, "filename"),
      ext: rowStr(row, "ext"),
      byteSize: rowNum(row, "byte_size"),
      mtimeMs: rowNum(row, "mtime_ms"),
      sha256: rowStr(row, "sha256"),
      status: rawStatus === "excluded" ? "excluded" : "admitted",
      excludedReason: parseExcludedCategory(rowNullableStr(row, "excluded_reason")),
      isDraftOrTemp: rowBool(row, "is_draft_or_temp"),
      duplicateOfFileRefId: rowNullableStr(row, "duplicate_of_file_ref_id"),
      suggestedFolder: rowStr(row, "suggested_folder"),
    };
  }

  private mapBuildRunRow(row: SqlRow): {
    run: KbBuildRun;
    createdNewKb: boolean;
    appliedAgentMounts: KbAppliedAgentMount[];
    previousChannelPolicies: KbPreviousChannelPolicySnapshot[];
    plan: KbBuildPlan;
  } {
    const run: KbBuildRun = {
      buildId: rowStr(row, "build_id"),
      scanSessionId: rowStr(row, "scan_session_id"),
      planId: rowStr(row, "plan_id"),
      targetKbIds: parseStringArrayJson(rowStr(row, "target_kb_ids_json")),
      createdNewKbIds: parseStringArrayJson(rowStr(row, "created_kb_ids_json")),
      status: parseBuildRunStatus(rowStr(row, "status")),
      totalItems: rowNum(row, "total_items"),
      completedItems: rowNum(row, "completed_items"),
      failedItems: rowNum(row, "failed_items"),
      skippedItems: rowNum(row, "skipped_items"),
      errorMessage: rowNullableStr(row, "error_message"),
      createdAt: rowStr(row, "created_at"),
      updatedAt: rowStr(row, "updated_at"),
      finishedAt: rowNullableStr(row, "finished_at"),
    };

    let plan: KbBuildPlan = {
      planId: run.planId,
      scanSessionId: run.scanSessionId,
      summary: "",
      bases: [],
      items: [],
      recommendedVerifyQueries: [],
    };
    try {
      const parsedPlan = JSON.parse(rowStr(row, "plan_json"));
      if (isKbBuildPlan(parsedPlan)) {
        plan = parsedPlan;
      }
    } catch {
      // Fall back to empty plan skeleton if persisted plan_json cannot be parsed.
    }

    return {
      run,
      createdNewKb: rowBool(row, "created_new_kb"),
      appliedAgentMounts: parseAppliedAgentMountsJson(rowStr(row, "applied_agent_mounts_json")),
      previousChannelPolicies: parsePreviousChannelPoliciesJson(rowStr(row, "previous_channel_policies_json")),
      plan,
    };
  }

  private mapBuildItemInternal(row: SqlRow): KbBuildItemInternal {
    const rawAction = rowStr(row, "action");
    return {
      id: rowStr(row, "id"),
      buildId: rowStr(row, "build_id"),
      fileRefId: rowStr(row, "file_ref_id"),
      sourceAbsPath: rowStr(row, "source_abs_path"),
      sourceSha256: rowStr(row, "source_sha256"),
      sourceByteSize: rowNum(row, "source_byte_size"),
      kbId: rowStr(row, "kb_id"),
      targetPath: rowStr(row, "target_path"),
      title: rowStr(row, "title"),
      docId: rowNullableStr(row, "doc_id"),
      blobRelPath: rowNullableStr(row, "blob_rel_path"),
      action: rawAction === "skip" ? "skip" : "create",
      status: parseBuildItemStatus(rowStr(row, "status")),
      errorMessage: rowNullableStr(row, "error_message"),
      updatedAt: rowStr(row, "updated_at"),
    };
  }

  private toPublicBuildItem(item: KbBuildItemInternal): KbBuildItem {
    return {
      id: item.id,
      buildId: item.buildId,
      fileRefId: item.fileRefId,
      kbId: item.kbId,
      targetPath: item.targetPath,
      title: item.title,
      docId: item.docId,
      blobRelPath: item.blobRelPath,
      action: item.action,
      status: item.status,
      errorMessage: item.errorMessage,
      updatedAt: item.updatedAt,
    };
  }

  saveScanSession(input: {
    id: string;
    roots: readonly string[];
    excludedSummary: KbExcludedSummary;
    stats: KbScanSessionStats;
    items: readonly KbScanItemRecord[];
    createdAt: string;
    expiresAt: string;
  }): void {
    this.transaction(() => {
      this.db.prepare("DELETE FROM knowledge_scan_sessions WHERE id = ?").run(input.id);
      this.db
        .prepare(
          `INSERT INTO knowledge_scan_sessions(
             id, roots_json, excluded_summary_json, stats_json, created_at, expires_at
           ) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.id,
          JSON.stringify(input.roots),
          JSON.stringify(input.excludedSummary),
          JSON.stringify(input.stats),
          input.createdAt,
          input.expiresAt,
        );

      const insertItem = this.db.prepare(
        `INSERT INTO knowledge_scan_items(
           scan_session_id, file_ref_id, abs_path, rel_path, filename, ext,
           byte_size, mtime_ms, sha256, status, excluded_reason,
           is_draft_or_temp, duplicate_of_file_ref_id, suggested_folder
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of input.items) {
        insertItem.run(
          input.id,
          item.fileRefId,
          item.absPath,
          item.relativePath,
          item.filename,
          item.ext,
          item.byteSize,
          item.mtimeMs,
          item.sha256,
          item.status,
          item.excludedReason,
          item.isDraftOrTemp ? 1 : 0,
          item.duplicateOfFileRefId,
          item.suggestedFolder,
        );
      }
    });
  }

  getScanSession(scanSessionId: string, nowIso?: string): KbScanSessionRecord | null {
    const row = this.db.prepare("SELECT * FROM knowledge_scan_sessions WHERE id = ?").get(scanSessionId);
    if (!row) return null;
    const expiresAt = rowStr(row, "expires_at");
    const nowMs = Date.parse(nowIso ?? new Date().toISOString());
    const expMs = Date.parse(expiresAt);
    if (Number.isNaN(expMs) || expMs <= nowMs) {
      return null;
    }

    let excludedSummary = createEmptyExcludedSummary();
    try {
      const parsedSummary = JSON.parse(rowStr(row, "excluded_summary_json"));
      if (isKbExcludedSummary(parsedSummary)) {
        excludedSummary = parsedSummary;
      }
    } catch {
      // Keep default empty summary.
    }

    return {
      id: rowStr(row, "id"),
      roots: parseStringArrayJson(rowStr(row, "roots_json")),
      excludedSummary,
      stats: parseScanStatsJson(rowStr(row, "stats_json")),
      createdAt: rowStr(row, "created_at"),
      expiresAt,
    };
  }

  getScanItemsByFrefs(scanSessionId: string, fileRefIds?: readonly string[]): KbScanItemRecord[] {
    if (fileRefIds === undefined) {
      const rows = this.db
        .prepare("SELECT * FROM knowledge_scan_items WHERE scan_session_id = ? ORDER BY rel_path ASC")
        .all(scanSessionId);
      return rows.map((r) => this.mapScanItem(r));
    }
    if (fileRefIds.length === 0) return [];

    const out: KbScanItemRecord[] = [];
    const chunkSize = 500;
    for (let offset = 0; offset < fileRefIds.length; offset += chunkSize) {
      const slice = fileRefIds.slice(offset, offset + chunkSize);
      const placeholders = slice.map(() => "?").join(", ");
      const rows = this.db
        .prepare(`SELECT * FROM knowledge_scan_items WHERE scan_session_id = ? AND file_ref_id IN (${placeholders})`)
        .all(scanSessionId, ...slice);
      for (const row of rows) {
        out.push(this.mapScanItem(row));
      }
    }
    return out;
  }

  purgeExpiredScanSessions(nowIso?: string): number {
    const cutoff = nowIso ?? new Date().toISOString();
    const res = this.db
      .prepare(
        `DELETE FROM knowledge_scan_sessions
         WHERE expires_at <= ?
           AND id NOT IN (
             SELECT scan_session_id
             FROM knowledge_build_runs
             WHERE status NOT IN ('completed', 'undone')
           )`,
      )
      .run(cutoff);
    return Number(res.changes);
  }

  getAgentKnowledgeBases(agentId: string): BotKbAcl[] {
    return this.getBotKbs(agentId);
  }

  setAgentKnowledgeBases(input: {
    agentId: string;
    kbIds: readonly string[];
    permBits?: number | undefined;
    grantedBy?: string | undefined;
    actor?: string | undefined;
  }): BotKbAcl[] {
    return this.setBotKbs({
      botId: input.agentId,
      kbIds: input.kbIds,
      permBits: input.permBits,
      grantedBy: input.grantedBy,
      actor: input.actor,
    });
  }

  grantAgentKnowledgeBase(agentId: string, kbId: string, actor = "kb_builder"): boolean {
    return this.transaction(() => {
      const existing = this.db.prepare("SELECT 1 FROM bot_kb_acl WHERE bot_id = ? AND kb_id = ?").get(agentId, kbId);
      if (existing) return false;
      this.db
        .prepare("INSERT INTO bot_kb_acl(bot_id, kb_id, perm_bits, granted_by, created_at) VALUES (?, ?, 3, ?, ?)")
        .run(agentId, kbId, actor, Date.now());
      this.insertAuditLogUnlocked({
        eventType: "GRANT",
        actor,
        botId: agentId,
        channelId: null,
        kbId,
        detail: { scope: "kb_builder_mount", permBits: 3 },
      });
      return true;
    });
  }

  revokeAgentKnowledgeBase(agentId: string, kbId: string, actor = "kb_builder"): boolean {
    return this.revokeKbBinding({
      kbId,
      targetKind: "bot",
      targetId: agentId,
      actor,
    });
  }

  deleteChannelPolicy(channelId: string, actor = "kb_builder"): boolean {
    return this.transaction(() => {
      const prev = this.getChannelPolicy(channelId);
      if (!prev) return false;
      const res = this.db.prepare("DELETE FROM channel_kb_policy WHERE channel_id = ?").run(channelId);
      if (res.changes > 0) {
        this.insertAuditLogUnlocked({
          eventType: "POLICY_CHANGE",
          actor,
          botId: null,
          channelId,
          kbId: null,
          detail: {
            channelType: prev.channelType,
            prevMode: prev.policyMode,
            nextMode: null,
            scope: "kb_builder_undo",
          },
        });
      }
      return res.changes > 0;
    });
  }

  createBuildRun(input: {
    buildId?: string | undefined;
    scanSessionId: string;
    planId: string;
    targetKbIds: readonly string[];
    createdNewKb: boolean;
    createdNewKbIds: readonly string[];
    appliedAgentMounts?: readonly KbAppliedAgentMount[] | undefined;
    previousChannelPolicies?: readonly KbPreviousChannelPolicySnapshot[] | undefined;
    plan: KbBuildPlan;
    status?: KbBuildRunStatus | undefined;
    items: ReadonlyArray<{
      id?: string | undefined;
      fileRefId: string;
      sourceAbsPath: string;
      sourceSha256: string;
      sourceByteSize: number;
      kbId: string;
      targetPath: string;
      title: string;
      action: "create" | "skip";
      status?: KbBuildItemStatus | undefined;
      errorMessage?: string | null | undefined;
    }>;
  }): KbBuildRunDetail {
    const buildId = input.buildId ?? newId("bld");
    const nowIso = new Date().toISOString();
    const totalItems = input.items.length;
    let completedItems = 0;
    let failedItems = 0;
    let skippedItems = 0;
    for (const item of input.items) {
      const st = item.status ?? (item.action === "skip" ? "skipped" : "pending");
      if (st === "done") completedItems += 1;
      else if (st === "failed") failedItems += 1;
      else if (st === "skipped") skippedItems += 1;
    }

    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO knowledge_build_runs(
             build_id, scan_session_id, plan_id, target_kb_ids_json,
             created_new_kb, created_kb_ids_json, applied_agent_mounts_json,
             previous_channel_policies_json, plan_json, status,
             total_items, completed_items, failed_items, skipped_items,
             error_message, created_at, updated_at, finished_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`,
        )
        .run(
          buildId,
          input.scanSessionId,
          input.planId,
          JSON.stringify(input.targetKbIds),
          input.createdNewKb ? 1 : 0,
          JSON.stringify(input.createdNewKbIds),
          JSON.stringify(input.appliedAgentMounts ?? []),
          JSON.stringify(input.previousChannelPolicies ?? []),
          JSON.stringify(input.plan),
          input.status ?? "running",
          totalItems,
          completedItems,
          failedItems,
          skippedItems,
          nowIso,
          nowIso,
        );

      const insertItem = this.db.prepare(
        `INSERT INTO knowledge_build_items(
           id, build_id, file_ref_id, source_abs_path, source_sha256, source_byte_size,
           kb_id, doc_id, blob_rel_path, target_path, title, action, status, error_message, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of input.items) {
        const itemId = item.id ?? newId("bli");
        const status = item.status ?? (item.action === "skip" ? "skipped" : "pending");
        insertItem.run(
          itemId,
          buildId,
          item.fileRefId,
          item.sourceAbsPath,
          item.sourceSha256,
          item.sourceByteSize,
          item.kbId,
          item.targetPath,
          item.title,
          item.action,
          status,
          item.errorMessage ?? null,
          nowIso,
        );
      }
    });

    const detail = this.getBuildRunDetail(buildId);
    if (!detail) throw new Error("Failed to read created knowledge build run.");
    return detail;
  }

  getBuildRunInternal(buildId: string): KbBuildRunInternal | null {
    const row = this.db.prepare("SELECT * FROM knowledge_build_runs WHERE build_id = ?").get(buildId);
    if (!row) return null;
    const mapped = this.mapBuildRunRow(row);
    const itemRows = this.db
      .prepare("SELECT * FROM knowledge_build_items WHERE build_id = ? ORDER BY rowid ASC")
      .all(buildId);
    const items = itemRows.map((r) => this.mapBuildItemInternal(r));
    return {
      ...mapped,
      items,
    };
  }

  getBuildRunDetail(buildId: string): KbBuildRunDetail | null {
    const internal = this.getBuildRunInternal(buildId);
    if (!internal) return null;
    return {
      run: internal.run,
      items: internal.items.map((item) => this.toPublicBuildItem(item)),
    };
  }

  listBuildRuns(limit = 50): KbBuildRun[] {
    const bounded = Math.min(200, Math.max(1, limit));
    const rows = this.db.prepare("SELECT * FROM knowledge_build_runs ORDER BY created_at DESC LIMIT ?").all(bounded);
    return rows.map((row) => this.mapBuildRunRow(row).run);
  }

  updateBuildRun(
    buildId: string,
    patch: {
      status?: KbBuildRunStatus | undefined;
      errorMessage?: string | null | undefined;
      finishedAt?: string | null | undefined;
      targetKbIds?: readonly string[] | undefined;
      createdNewKbIds?: readonly string[] | undefined;
      appliedAgentMounts?: readonly KbAppliedAgentMount[] | undefined;
      previousChannelPolicies?: readonly KbPreviousChannelPolicySnapshot[] | undefined;
    },
  ): KbBuildRun | null {
    const row = this.db.prepare("SELECT * FROM knowledge_build_runs WHERE build_id = ?").get(buildId);
    if (!row) return null;
    const current = this.mapBuildRunRow(row);
    const nowIso = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE knowledge_build_runs
         SET status = ?,
             error_message = ?,
             finished_at = ?,
             target_kb_ids_json = ?,
             created_kb_ids_json = ?,
             applied_agent_mounts_json = ?,
             previous_channel_policies_json = ?,
             updated_at = ?
         WHERE build_id = ?`,
      )
      .run(
        patch.status ?? current.run.status,
        patch.errorMessage !== undefined ? patch.errorMessage : current.run.errorMessage,
        patch.finishedAt !== undefined ? patch.finishedAt : current.run.finishedAt,
        patch.targetKbIds !== undefined ? JSON.stringify(patch.targetKbIds) : JSON.stringify(current.run.targetKbIds),
        patch.createdNewKbIds !== undefined
          ? JSON.stringify(patch.createdNewKbIds)
          : JSON.stringify(current.run.createdNewKbIds),
        patch.appliedAgentMounts !== undefined
          ? JSON.stringify(patch.appliedAgentMounts)
          : JSON.stringify(current.appliedAgentMounts),
        patch.previousChannelPolicies !== undefined
          ? JSON.stringify(patch.previousChannelPolicies)
          : JSON.stringify(current.previousChannelPolicies),
        nowIso,
        buildId,
      );

    const updated = this.db.prepare("SELECT * FROM knowledge_build_runs WHERE build_id = ?").get(buildId);
    return updated ? this.mapBuildRunRow(updated).run : null;
  }

  updateBuildItem(
    itemId: string,
    patch: {
      status?: KbBuildItemStatus | undefined;
      docId?: string | null | undefined;
      blobRelPath?: string | null | undefined;
      errorMessage?: string | null | undefined;
    },
  ): KbBuildItemInternal | null {
    const row = this.db.prepare("SELECT * FROM knowledge_build_items WHERE id = ?").get(itemId);
    if (!row) return null;
    const current = this.mapBuildItemInternal(row);
    const nowIso = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE knowledge_build_items
         SET status = ?, doc_id = ?, blob_rel_path = ?, error_message = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? current.status,
        patch.docId !== undefined ? patch.docId : current.docId,
        patch.blobRelPath !== undefined ? patch.blobRelPath : current.blobRelPath,
        patch.errorMessage !== undefined ? patch.errorMessage : current.errorMessage,
        nowIso,
        itemId,
      );

    const updated = this.db.prepare("SELECT * FROM knowledge_build_items WHERE id = ?").get(itemId);
    return updated ? this.mapBuildItemInternal(updated) : null;
  }

  private recomputeBuildRunCountsUnlocked(buildId: string, nowIso: string): KbBuildRun | null {
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_cnt,
           SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done_cnt,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_cnt,
           SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END) AS skipped_cnt
         FROM knowledge_build_items
         WHERE build_id = ?`,
      )
      .get(buildId);
    const total = row ? rowNum(row, "total_cnt", 0) : 0;
    const completed = row ? rowNum(row, "done_cnt", 0) : 0;
    const failed = row ? rowNum(row, "failed_cnt", 0) : 0;
    const skipped = row ? rowNum(row, "skipped_cnt", 0) : 0;

    this.db
      .prepare(
        `UPDATE knowledge_build_runs
         SET total_items = ?, completed_items = ?, failed_items = ?, skipped_items = ?, updated_at = ?
         WHERE build_id = ?`,
      )
      .run(total, completed, failed, skipped, nowIso, buildId);

    const updated = this.db.prepare("SELECT * FROM knowledge_build_runs WHERE build_id = ?").get(buildId);
    return updated ? this.mapBuildRunRow(updated).run : null;
  }

  recomputeBuildRunCounts(buildId: string): KbBuildRun | null {
    return this.transaction(() => this.recomputeBuildRunCountsUnlocked(buildId, new Date().toISOString()));
  }

  markInterruptedBuildRuns(): number {
    const nowIso = new Date().toISOString();
    return this.transaction(() => {
      const runRows = this.db.prepare("SELECT build_id FROM knowledge_build_runs WHERE status = 'running'").all();
      if (runRows.length === 0) return 0;

      this.db
        .prepare(
          `UPDATE knowledge_build_runs
           SET status = 'paused',
               error_message = 'Interrupted by host restart; ready to resume.',
               updated_at = ?
           WHERE status = 'running'`,
        )
        .run(nowIso);

      for (const runRow of runRows) {
        const buildId = rowStr(runRow, "build_id");
        const activeItems = this.db
          .prepare(
            "SELECT id, doc_id FROM knowledge_build_items WHERE build_id = ? AND status IN ('copying', 'indexing')",
          )
          .all(buildId);
        for (const itemRow of activeItems) {
          const itemId = rowStr(itemRow, "id");
          const docId = rowNullableStr(itemRow, "doc_id");
          const readyDoc = docId
            ? this.db.prepare("SELECT 1 FROM knowledge_documents WHERE id = ? AND status = 'ready'").get(docId)
            : undefined;
          const nextStatus: KbBuildItemStatus = readyDoc ? "done" : "pending";
          this.db
            .prepare("UPDATE knowledge_build_items SET status = ?, error_message = NULL, updated_at = ? WHERE id = ?")
            .run(nextStatus, nowIso, itemId);
        }
        this.recomputeBuildRunCountsUnlocked(buildId, nowIso);
      }

      return runRows.length;
    });
  }
}
