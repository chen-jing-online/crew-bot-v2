import type {
  KnowledgeChunk,
  KnowledgeDocOrigin,
  KnowledgeSearchHit,
  MountedKnowledgeBaseHint,
} from "@crewbot/contracts/knowledge";
import { isDynamicRecord } from "@crewbot/contracts/runtime-values";
import {
  KB_HINT_MAX_DESCRIPTION_CHARS,
  KB_HINT_MAX_NAME_CHARS,
  KB_PERM_READ_SECTION,
  KB_PERM_SEARCH,
  recordAclDenyHit,
  resolveEffectiveKbIds,
  type TurnKnowledgeScope,
} from "./kb-acl";
import { buildSearchFtsQuery } from "./kb-bigram";
import type { TurnCitationPool } from "./kb-citation-verifier";
import type { KbDatabase } from "./kb-db";

export interface KnowledgeToolInputSchema {
  type: "object";
  additionalProperties: false;
  required?: readonly string[];
  properties: Record<
    string,
    { type: string; description?: string; items?: { type: string }; minimum?: number; maximum?: number }
  >;
}

export interface KnowledgeToolSchemaDefinition {
  name: string;
  description: string;
  inputSchema: KnowledgeToolInputSchema;
}

export interface KbSearchToolRequest {
  query: string;
  kbIds: readonly string[];
  docIds?: readonly string[] | undefined;
  topK: number;
}

export type KbSearchExecutor = (params: KbSearchToolRequest) => Promise<KnowledgeSearchHit[]> | KnowledgeSearchHit[];

export type KbToolResult =
  | {
      knowledgeBases: Array<{
        kb_id: string;
        name: string;
        description: string;
        document_count: number;
        documents?: Array<{
          doc_id: string;
          path: string;
          title: string;
          total_pages: number | null;
          chunk_count: number;
          toc: Array<{
            title: string;
            heading_path: string;
            level: number;
            start_page: number | null;
            end_page: number | null;
          }>;
        }>;
      }>;
      denied?: boolean;
    }
  | {
      hits: Array<{
        chunk_id: string;
        kb_id: string;
        kb_name: string;
        doc_id: string;
        doc_title: string;
        page_start: number | null;
        page_end: number | null;
        heading_path: string;
        origin: KnowledgeDocOrigin;
        score: number;
        snippet: string;
      }>;
      error?: string;
    }
  | {
      doc_id: string;
      kb_id: string;
      doc_title: string;
      total_pages: number | null;
      chunks: Array<{
        chunk_id: string;
        chunk_index: number;
        heading_path: string;
        page_start: number | null;
        page_end: number | null;
        content: string;
      }>;
    }
  | { error: string };

export const KB_TOOL_NAMES = new Set<string>(["kb_list", "kb_search", "kb_read_section"]);

export const KB_SEARCH_BASE_DESCRIPTION =
  "Search authorized local knowledge bases using hybrid BM25/vector retrieval. Use focused keywords, names, or clause numbers rather than conversational prose. Cite factual answers strictly using `[cite:<chunk_id>]` from returned hits.";

export function clipCatalogText(raw: string, limit = KB_HINT_MAX_DESCRIPTION_CHARS): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized.length <= limit) return normalized;
  return `${normalized.slice(0, Math.max(1, limit - 3)).trimEnd()}...`;
}

/**
 * Dynamically builds the LLM-facing `kb_search` description by injecting the mounted KBs'
 * names (<=80 chars) and descriptions (<=240 chars). Never includes filesystem paths.
 */
export function formatKbSearchDescription(mountedKbs: readonly MountedKnowledgeBaseHint[] | null | undefined): string {
  if (!mountedKbs || mountedKbs.length === 0) {
    return KB_SEARCH_BASE_DESCRIPTION;
  }
  const lines: string[] = [];
  for (const item of mountedKbs) {
    const id = item.id.trim();
    const name = clipCatalogText(item.name || id, KB_HINT_MAX_NAME_CHARS);
    if (!name) continue;
    const description = clipCatalogText(item.description || "", KB_HINT_MAX_DESCRIPTION_CHARS);
    const label = id && id !== name ? `${name} (${id})` : name;
    lines.push(description ? `- ${label}: ${description}` : `- ${label}`);
  }
  if (lines.length === 0) {
    return KB_SEARCH_BASE_DESCRIPTION;
  }
  return `${KB_SEARCH_BASE_DESCRIPTION}\nMounted knowledge bases:\n${lines.join("\n")}`;
}

export const KB_DYNAMIC_TOOL_DEFINITIONS: readonly KnowledgeToolSchemaDefinition[] = [
  {
    name: "kb_list",
    description:
      "List local knowledge bases and documents you are currently authorized to read. Optionally include document Table of Contents (TOC) trees for structured drill-down.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        include_toc: {
          type: "boolean",
          description: "When true, include document list and section TOC nodes for matched knowledge bases.",
        },
        kb_id: {
          type: "string",
          description: "Optional knowledge base id to inspect.",
        },
      },
    },
  },
  {
    name: "kb_search",
    description: KB_SEARCH_BASE_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["query"],
      properties: {
        query: {
          type: "string",
          description: "Focused search question, keywords, or clause numbers.",
        },
        kb_ids: {
          type: "array",
          items: { type: "string" },
          description: "Optional subset of knowledge base IDs within your authorized scope.",
        },
        doc_ids: {
          type: "array",
          items: { type: "string" },
          description: "Optional subset of document IDs to restrict search.",
        },
        top_k: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Maximum number of hits to return (default 8).",
        },
      },
    },
  },
  {
    name: "kb_read_section",
    description:
      "Read a full section or adjacent context chunks from an authorized document by chunk_id or heading_path.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["doc_id"],
      properties: {
        doc_id: {
          type: "string",
          description: "Target document id (doc_...).",
        },
        chunk_id: {
          type: "string",
          description: "Optional anchor chunk id (chk_...) to expand surrounding context.",
        },
        heading_path: {
          type: "string",
          description: "Optional heading path or section title from TOC.",
        },
        before: {
          type: "integer",
          minimum: 0,
          maximum: 20,
          description: "Number of preceding chunks to include when chunk_id is given.",
        },
        after: {
          type: "integer",
          minimum: 0,
          maximum: 20,
          description: "Number of following chunks to include when chunk_id is given.",
        },
      },
    },
  },
];

/**
 * Middleware helper: hides all `kb_*` tools when `mountedKbs` is empty, and dynamically injects
 * mounted KB names & descriptions (<=240 chars) into `kb_search` when non-empty.
 */
export function buildKnowledgeToolDefinitions(
  mountedKbs: readonly MountedKnowledgeBaseHint[] | null | undefined,
): KnowledgeToolSchemaDefinition[] {
  if (!mountedKbs || mountedKbs.length === 0) {
    return [];
  }
  const searchDescription = formatKbSearchDescription(mountedKbs);
  return KB_DYNAMIC_TOOL_DEFINITIONS.map((def) =>
    def.name === "kb_search" ? { ...def, description: searchDescription } : def,
  );
}

export interface KbToolExecutionContext {
  kbDb: KbDatabase;
  scope: TurnKnowledgeScope;
  citationPool?: TurnCitationPool | undefined;
  /** Optional async hybrid search executor (defaults to direct SQLite FTS5 search on `kbDb`). */
  searchFn?: KbSearchExecutor | undefined;
}

interface ParsedKbToolArgs {
  kbId?: string | undefined;
  includeToc: boolean;
  query?: string | undefined;
  kbIds?: string[] | undefined;
  docIds?: string[] | undefined;
  topK?: number | undefined;
  docId?: string | undefined;
  chunkId?: string | undefined;
  headingPath?: string | undefined;
  before?: number | undefined;
  after?: number | undefined;
}

function asNonEmptyString(val: unknown): string | undefined {
  return typeof val === "string" && val.trim() ? val.trim() : undefined;
}

function asIntegerNumber(val: unknown): number | undefined {
  return typeof val === "number" && Number.isInteger(val) ? val : undefined;
}

function asNonEmptyStringArray(val: unknown): string[] | undefined {
  if (!Array.isArray(val)) return undefined;
  return val.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function parseKbToolArgs(rawArgs: unknown): ParsedKbToolArgs {
  if (!isDynamicRecord(rawArgs)) {
    return { includeToc: false };
  }
  return {
    kbId: asNonEmptyString(rawArgs.kb_id),
    includeToc: Boolean(rawArgs.include_toc),
    query: asNonEmptyString(rawArgs.query),
    kbIds: asNonEmptyStringArray(rawArgs.kb_ids),
    docIds: asNonEmptyStringArray(rawArgs.doc_ids),
    topK: asIntegerNumber(rawArgs.top_k),
    docId: asNonEmptyString(rawArgs.doc_id),
    chunkId: asNonEmptyString(rawArgs.chunk_id),
    headingPath: asNonEmptyString(rawArgs.heading_path),
    before: asIntegerNumber(rawArgs.before),
    after: asIntegerNumber(rawArgs.after),
  };
}

function readRowString(row: unknown, key: string): string {
  if (!isDynamicRecord(row)) return "";
  const val = row[key];
  return typeof val === "string" ? val : "";
}

function readRowNumber(row: unknown, key: string, fallback = 0): number {
  if (!isDynamicRecord(row)) return fallback;
  const val = row[key];
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

function readRowNullableNumber(row: unknown, key: string): number | null {
  if (!isDynamicRecord(row)) return null;
  const val = row[key];
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function makeSnippet(content: string): string {
  const clean = content.replace(/\s+/g, " ").trim();
  return clean.length <= 280 ? clean : `${clean.slice(0, 277)}...`;
}

/** Lightweight FTS5 fallback used when no async hybrid `searchFn` is injected. */
function searchChunksFtsFallback(kbDb: KbDatabase, params: KbSearchToolRequest): KnowledgeSearchHit[] {
  const built = buildSearchFtsQuery(params.query);
  if (!built || params.kbIds.length === 0) return [];
  const kbPlaceholders = params.kbIds.map(() => "?").join(", ");
  const sqlParams: Array<string | number> = [built.matchExpr, ...params.kbIds];
  let docClause = "";
  if (params.docIds && params.docIds.length > 0) {
    docClause = `AND c.doc_id IN (${params.docIds.map(() => "?").join(", ")})`;
    sqlParams.push(...params.docIds);
  }
  const limit = Math.max(1, Math.min(50, params.topK));
  sqlParams.push(limit);

  const rows = kbDb.db
    .prepare(
      `SELECT c.id AS chunk_id, c.kb_id, b.name AS kb_name, c.doc_id,
              d.title AS doc_title, d.path AS doc_path, d.origin AS doc_origin,
              c.heading_path, c.page_start, c.page_end, c.content,
              bm25(knowledge_chunks_fts, 3.0, 2.0, 1.0) AS rank_score
       FROM knowledge_chunks_fts
       JOIN knowledge_chunks c ON c.fts_rowid = knowledge_chunks_fts.rowid
       JOIN knowledge_documents d ON d.id = c.doc_id
       JOIN knowledge_bases b ON b.id = c.kb_id
       WHERE knowledge_chunks_fts MATCH ?
         AND c.kb_id IN (${kbPlaceholders})
         AND d.status = 'ready'
         AND d.is_dir = 0
         ${docClause}
       ORDER BY rank_score ASC
       LIMIT ?`,
    )
    .all(...sqlParams);

  return rows.map((row) => {
    const rawBm25 = readRowNumber(row, "rank_score", 0);
    const ftsScore = Math.abs(rawBm25);
    const origin: KnowledgeDocOrigin = readRowString(row, "doc_origin") === "generated" ? "generated" : "user";
    const weighted = origin === "generated" ? ftsScore * 0.72 : ftsScore;
    return {
      chunkId: readRowString(row, "chunk_id"),
      kbId: readRowString(row, "kb_id"),
      kbName: readRowString(row, "kb_name"),
      docId: readRowString(row, "doc_id"),
      docTitle: readRowString(row, "doc_title"),
      docPath: readRowString(row, "doc_path"),
      origin,
      headingPath: readRowString(row, "heading_path"),
      pageStart: readRowNullableNumber(row, "page_start"),
      pageEnd: readRowNullableNumber(row, "page_end"),
      score: weighted,
      ftsScore,
      vectorScore: null,
      rrfScore: null,
      rerankScore: null,
      snippet: makeSnippet(readRowString(row, "content")),
    };
  });
}

export async function executeKbTool(
  toolName: string,
  rawArgs: unknown,
  ctx: KbToolExecutionContext,
): Promise<KbToolResult> {
  const args = parseKbToolArgs(rawArgs);

  if (toolName === "kb_list") {
    const effective = resolveEffectiveKbIds(ctx.kbDb, ctx.scope, KB_PERM_SEARCH);
    const effectiveSet = new Set(effective);
    const requestedKbId = args.kbId;

    if (requestedKbId && !effectiveSet.has(requestedKbId)) {
      recordAclDenyHit(ctx.kbDb, ctx.scope, {
        tool: "kb_list",
        kbId: requestedKbId,
        reason: "requested_kb_not_authorized",
      });
      return { knowledgeBases: [], denied: true };
    }

    const targetIds = requestedKbId ? [requestedKbId] : effective;
    const includeToc = args.includeToc;

    const bases = targetIds
      .map((kbId) => ctx.kbDb.getBase(kbId))
      .filter((b): b is NonNullable<typeof b> => b !== null)
      .map((base) => {
        const docs = includeToc ? ctx.kbDb.listDocuments(base.id).filter((d) => !d.isDir && d.status === "ready") : [];
        return {
          kb_id: base.id,
          name: base.name,
          description: base.description,
          document_count: base.docCount,
          ...(includeToc
            ? {
                documents: docs.map((d) => ({
                  doc_id: d.id,
                  path: d.path,
                  title: d.title,
                  total_pages: d.totalPages,
                  chunk_count: d.chunkCount,
                  toc: ctx.kbDb.getDocumentToc(d.id).map((n) => ({
                    title: n.title,
                    heading_path: n.headingPath,
                    level: n.level,
                    start_page: n.startPage,
                    end_page: n.endPage,
                  })),
                })),
              }
            : {}),
        };
      });

    return { knowledgeBases: bases };
  }

  if (toolName === "kb_search") {
    const query = args.query ?? "";
    if (!query) {
      return { error: "query is required.", hits: [] };
    }

    const effective = resolveEffectiveKbIds(ctx.kbDb, ctx.scope, KB_PERM_SEARCH);
    if (effective.length === 0) {
      recordAclDenyHit(ctx.kbDb, ctx.scope, {
        tool: "kb_search",
        kbId: args.kbIds?.[0] ?? null,
        reason: "empty_effective_kb_scope",
      });
      return { error: "Access denied: no authorized knowledge bases for this turn.", hits: [] };
    }

    const effectiveSet = new Set(effective);
    const requestedKbIds = args.kbIds;
    let targetKbIds = effective;
    if (requestedKbIds && requestedKbIds.length > 0) {
      const denied = requestedKbIds.filter((id) => !effectiveSet.has(id));
      for (const kbId of denied) {
        recordAclDenyHit(ctx.kbDb, ctx.scope, {
          tool: "kb_search",
          kbId,
          reason: "requested_kb_not_in_effective_scope",
        });
      }
      targetKbIds = requestedKbIds.filter((id) => effectiveSet.has(id));
      if (targetKbIds.length === 0) {
        return { error: "Access denied for requested knowledge base IDs.", hits: [] };
      }
    }

    const rawTopK = args.topK;
    const topK = rawTopK !== undefined && rawTopK > 0 ? Math.min(50, rawTopK) : 8;
    const searchRequest: KbSearchToolRequest = {
      query,
      kbIds: targetKbIds,
      ...(args.docIds ? { docIds: args.docIds } : {}),
      topK,
    };

    let rawHits: KnowledgeSearchHit[];
    try {
      rawHits = ctx.searchFn ? await ctx.searchFn(searchRequest) : searchChunksFtsFallback(ctx.kbDb, searchRequest);
    } catch {
      return { error: "Knowledge search failed.", hits: [] };
    }

    // Belt-and-suspenders ACL guard: never surface a hit whose KB is outside live effective scope.
    const hits = rawHits.filter((hit) => effectiveSet.has(hit.kbId));
    ctx.citationPool?.registerSearchHits(hits);

    return {
      hits: hits.map((h) => ({
        chunk_id: h.chunkId,
        kb_id: h.kbId,
        kb_name: h.kbName,
        doc_id: h.docId,
        doc_title: h.docTitle,
        page_start: h.pageStart,
        page_end: h.pageEnd,
        heading_path: h.headingPath,
        origin: h.origin,
        score: h.score,
        snippet: h.snippet,
      })),
    };
  }

  if (toolName === "kb_read_section") {
    const docId = args.docId ?? "";
    if (!docId) {
      return { error: "doc_id is required." };
    }

    const doc = ctx.kbDb.getDocument(docId);
    if (!doc || doc.isDir) {
      return { error: `Document not found: ${docId}` };
    }

    const effective = resolveEffectiveKbIds(ctx.kbDb, ctx.scope, KB_PERM_READ_SECTION);
    const effectiveSet = new Set(effective);

    if (!effectiveSet.has(doc.kbId)) {
      recordAclDenyHit(ctx.kbDb, ctx.scope, {
        tool: "kb_read_section",
        kbId: doc.kbId,
        docId: doc.id,
        reason: "doc_kb_not_authorized",
      });
      return { error: `Access denied for document ${docId}.` };
    }

    const before = args.before !== undefined ? Math.max(0, Math.min(20, args.before)) : 2;
    const after = args.after !== undefined ? Math.max(0, Math.min(20, args.after)) : 2;

    let chunks: KnowledgeChunk[];
    const chunkId = args.chunkId;
    const headingPath = args.headingPath;

    if (chunkId) {
      const anchor = ctx.kbDb.getChunkById(chunkId);
      if (!anchor || anchor.docId !== doc.id) {
        return { error: `Chunk not found in document: ${chunkId}` };
      }
      chunks = ctx.kbDb.getAdjacentChunks(doc.id, anchor.chunkIndex, before, after);
    } else if (headingPath) {
      chunks = ctx.kbDb.getChunksByHeadingPath(doc.id, headingPath);
    } else {
      chunks = ctx.kbDb.listDocumentChunks(doc.id, 0, Math.max(1, 1 + before + after));
    }

    const kbName = ctx.kbDb.getBase(doc.kbId)?.name;
    ctx.citationPool?.registerChunks(chunks, doc.title, kbName);

    return {
      doc_id: doc.id,
      kb_id: doc.kbId,
      doc_title: doc.title,
      total_pages: doc.totalPages,
      chunks: chunks.map((c) => ({
        chunk_id: c.id,
        chunk_index: c.chunkIndex,
        heading_path: c.headingPath,
        page_start: c.pageStart,
        page_end: c.pageEnd,
        content: c.content,
      })),
    };
  }

  return { error: `Unknown knowledge tool: ${toolName}` };
}
