import type { KnowledgeChunk, KnowledgeCitation, KnowledgeSearchHit } from "@crewbot/contracts/knowledge";
import type { KbDatabase } from "./kb-db";

export interface VerifiedCitationSource {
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

export interface CitationVerificationResult {
  /** Text ready for desktop storage/rendering (valid `[cite:<chunkId>]` preserved, forged stripped). */
  text: string;
  /** Structured citations ordered by first appearance `[1..N]`. */
  citations: KnowledgeCitation[];
  /** Forged or unauthorized chunk IDs stripped from output. */
  strippedIds: string[];
}

export interface ExternalImCitationResult extends CitationVerificationResult {
  /** Clean plain-text response with `[1]` markers and a readable reference footnote list; zero `[cite:...]` remains. */
  externalText: string;
}

const CITE_TAG_RE = /\[cite:\s*([a-zA-Z0-9_-]+)\s*\]/g;

function summarizeSnippet(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  return clean.length <= 240 ? clean : `${clean.slice(0, 237)}...`;
}

function formatPageLabel(pageStart: number | null, pageEnd: number | null): string {
  if (pageStart === null) return "";
  if (pageEnd !== null && pageEnd !== pageStart) {
    return ` P.${pageStart}-${pageEnd}`;
  }
  return ` P.${pageStart}`;
}

export class TurnCitationPool {
  private readonly sources = new Map<string, VerifiedCitationSource>();

  registerSearchHits(hits: readonly KnowledgeSearchHit[]): void {
    for (const hit of hits) {
      this.sources.set(hit.chunkId, {
        chunkId: hit.chunkId,
        kbId: hit.kbId,
        ...(hit.kbName ? { kbName: hit.kbName } : {}),
        docId: hit.docId,
        docTitle: hit.docTitle,
        pageStart: hit.pageStart,
        pageEnd: hit.pageEnd,
        headingPath: hit.headingPath,
        snippet: summarizeSnippet(hit.snippet),
      });
    }
  }

  registerChunks(chunks: readonly KnowledgeChunk[], docTitle: string, kbName?: string): void {
    for (const chunk of chunks) {
      this.sources.set(chunk.id, {
        chunkId: chunk.id,
        kbId: chunk.kbId,
        ...(kbName ? { kbName } : {}),
        docId: chunk.docId,
        docTitle,
        pageStart: chunk.pageStart,
        pageEnd: chunk.pageEnd,
        headingPath: chunk.headingPath,
        snippet: summarizeSnippet(chunk.content),
      });
    }
  }

  has(chunkId: string): boolean {
    return this.sources.has(chunkId);
  }

  get(chunkId: string): VerifiedCitationSource | undefined {
    return this.sources.get(chunkId);
  }

  size(): number {
    return this.sources.size;
  }
}

function cleanupStrippedSpacing(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([，。！？；：,.!?;:])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Verify all `[cite:<chunkId>]` markers against the turn's authorized pool and live ACL,
 * strip forged/revoked markers while writing `CITE_STRIP` audit records, and return structured
 * `KnowledgeCitation[]`.
 */
export function verifyCitations(
  rawText: string,
  pool: TurnCitationPool,
  auditContext?: {
    kbDb?: KbDatabase | undefined;
    botId?: string | undefined;
    channelId?: string | null | undefined;
    allowedKbIds?: ReadonlySet<string> | undefined;
  },
): CitationVerificationResult {
  const assignedIndexByChunk = new Map<string, number>();
  const citations: KnowledgeCitation[] = [];
  const strippedIds: string[] = [];

  const sanitized = rawText.replace(CITE_TAG_RE, (_full, rawId: string) => {
    const chunkId = rawId.trim();
    const source = pool.get(chunkId);
    const kbAllowed =
      source !== undefined && (auditContext?.allowedKbIds === undefined || auditContext.allowedKbIds.has(source.kbId));

    if (!source || !kbAllowed) {
      strippedIds.push(chunkId);
      try {
        auditContext?.kbDb?.appendAuditLog({
          eventType: "CITE_STRIP",
          actor: auditContext.botId ?? "assistant",
          botId: auditContext.botId ?? null,
          channelId: auditContext.channelId ?? null,
          kbId: source?.kbId ?? null,
          detail: {
            chunkId,
            reason: !source ? "unverified_or_forged_chunk_id" : "kb_access_revoked",
          },
        });
      } catch {
        // Audit write failure must never leave forged citations unstripped.
      }
      return "";
    }

    if (!assignedIndexByChunk.has(chunkId)) {
      const nextIndex = citations.length + 1;
      assignedIndexByChunk.set(chunkId, nextIndex);
      citations.push({
        index: nextIndex,
        chunkId: source.chunkId,
        kbId: source.kbId,
        ...(source.kbName ? { kbName: source.kbName } : {}),
        docId: source.docId,
        docTitle: source.docTitle,
        pageStart: source.pageStart,
        pageEnd: source.pageEnd,
        headingPath: source.headingPath,
        snippet: source.snippet,
      });
    }

    return `[cite:${chunkId}]`;
  });

  const text = strippedIds.length > 0 ? cleanupStrippedSpacing(sanitized) : sanitized;
  return { text, citations, strippedIds };
}

/**
 * Render verified `[cite:<chunkId>]` markers into `[1]` markers plus readable plain-text footnotes
 * and strip any remaining unverified `[cite:...]` tags.
 */
export function renderExternalImFootnotes(rawText: string, citations: readonly KnowledgeCitation[]): string {
  const indexMap = new Map<string, number>();
  for (const c of citations) {
    indexMap.set(c.chunkId, c.index);
  }

  let body = rawText.replace(CITE_TAG_RE, (_full, rawId: string) => {
    const idx = indexMap.get(rawId.trim());
    return idx ? `[${idx}]` : "";
  });
  body = cleanupStrippedSpacing(body);

  if (citations.length === 0) {
    return body;
  }

  const footnoteLines = citations.map((c) => {
    const pageStr = formatPageLabel(c.pageStart, c.pageEnd);
    const heading = c.headingPath ? ` (${c.headingPath})` : "";
    return `[${c.index}] ${c.docTitle}${pageStr}${heading}`;
  });

  return `${body}\n\n参考来源：\n${footnoteLines.join("\n")}`;
}

/**
 * Verify citations AND rewrite every valid `[cite:<chunkId>]` into readable plain-text footnotes
 * suitable for Feishu / DingTalk / WeCom / QQ groups (never leaking raw `[cite:...]` markers).
 */
export function formatCitationsForExternalIm(
  rawText: string,
  pool: TurnCitationPool,
  auditContext?: {
    kbDb?: KbDatabase | undefined;
    botId?: string | undefined;
    channelId?: string | null | undefined;
    allowedKbIds?: ReadonlySet<string> | undefined;
  },
): ExternalImCitationResult {
  const verified = verifyCitations(rawText, pool, auditContext);
  return {
    ...verified,
    externalText: renderExternalImFootnotes(verified.text, verified.citations),
  };
}
