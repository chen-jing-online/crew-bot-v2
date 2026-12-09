import type { KnowledgeCitation } from "@crewbot/contracts/knowledge";

/** Matches verified or raw `[cite:<chunkId>]` markers emitted by the backend citation verifier. */
const KNOWLEDGE_CITE_MARKER_RE = /\[cite:\s*([a-zA-Z0-9_-]+)\s*\]/gu;

/**
 * Matches a partial trailing citation prefix at the tip of a streaming text segment (`[`, `[c`,
 * `[ci`, `[cit`, `[cite`, `[cite:`, `[cite: `, `[cite:chk_123`). Stripping this tail while
 * streaming prevents raw bracket flicker before the closing `]` arrives.
 */
const STREAMING_CITE_TAIL_RE = /\[(?:c(?:i(?:t(?:e(?::(?:\s*[a-zA-Z0-9_-]*\s*)?)?)?)?)?)?$/u;

export type KnowledgeCitationSegment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "citation"; readonly citation: KnowledgeCitation; readonly raw: string };

/** Deduplicated citation card model for the compact strip shown below an assistant message. */
export interface KnowledgeCitationStripItem {
  readonly key: string;
  readonly index: number;
  readonly indices: readonly number[];
  readonly chunkIds: readonly string[];
  readonly citation: KnowledgeCitation;
}

export interface KnowledgeCitationPageRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Normalizes a citation's page bounds for display. Returns `null` when the citation has no valid
 * 1-based page number (e.g., plain text or Markdown notes).
 */
export function citationPageRange(
  citation: Pick<KnowledgeCitation, "pageStart" | "pageEnd">,
): KnowledgeCitationPageRange | null {
  const start = citation.pageStart;
  if (typeof start !== "number" || !Number.isFinite(start) || start < 1) return null;
  const rawEnd = citation.pageEnd;
  const end = typeof rawEnd === "number" && Number.isFinite(rawEnd) && rawEnd >= start ? rawEnd : start;
  return { start: Math.trunc(start), end: Math.trunc(end) };
}

/** Indexes citations by `chunkId`, keeping the first-seen entry when a chunk is cited more than once. */
export function indexKnowledgeCitationsByChunkId(
  citations: readonly KnowledgeCitation[] | undefined,
): Map<string, KnowledgeCitation> {
  const map = new Map<string, KnowledgeCitation>();
  if (!citations) return map;
  for (const citation of citations) {
    if (!map.has(citation.chunkId)) map.set(citation.chunkId, citation);
  }
  return map;
}

/**
 * Strips an incomplete trailing `[cite:...` fragment from a plain non-code text fragment during
 * streaming. Leaves web citations like `[1]` and completed markers untouched.
 */
export function stripIncompleteCitationTail(text: string): string {
  return text.replace(STREAMING_CITE_TAIL_RE, "");
}

/**
 * Rewrites only the non-code portions of a Markdown string, preserving fenced code blocks
 * (including an unclosed streaming fence) and inline code spans (including an unclosed streaming
 * backtick span) verbatim.
 */
function mapMarkdownNonCodeSegments(
  source: string,
  transform: (segment: string, isTrailing: boolean) => string,
): string {
  const output: string[] = [];
  let index = 0;
  let plainStart = 0;
  let lineStart = true;

  const flushPlain = (end: number, isTrailing: boolean) => {
    if (end <= plainStart) return;
    output.push(transform(source.slice(plainStart, end), isTrailing));
  };

  while (index < source.length) {
    if (lineStart) {
      let indent = index;
      while (indent < source.length && indent - index < 3 && source[indent] === " ") indent += 1;
      const fenceChar = source[indent];
      if (fenceChar === "`" || fenceChar === "~") {
        let fenceEnd = indent;
        while (fenceEnd < source.length && source[fenceEnd] === fenceChar) fenceEnd += 1;
        const fenceLength = fenceEnd - indent;
        if (fenceLength >= 3) {
          let infoEnd = fenceEnd;
          while (infoEnd < source.length && source[infoEnd] !== "\n") infoEnd += 1;
          const infoString = source.slice(fenceEnd, infoEnd);
          // CommonMark: backtick fence info strings cannot contain backticks.
          if (fenceChar === "~" || !infoString.includes("`")) {
            flushPlain(index, false);
            let cursor = infoEnd < source.length ? infoEnd + 1 : infoEnd;
            let closed = false;
            while (cursor < source.length) {
              let closeIndent = cursor;
              while (closeIndent < source.length && closeIndent - cursor < 3 && source[closeIndent] === " ") {
                closeIndent += 1;
              }
              let closeFenceEnd = closeIndent;
              while (closeFenceEnd < source.length && source[closeFenceEnd] === fenceChar) closeFenceEnd += 1;
              let lineEnd = closeFenceEnd;
              while (lineEnd < source.length && source[lineEnd] !== "\n") lineEnd += 1;
              const trailing = source.slice(closeFenceEnd, lineEnd).trim();
              const nextCursor = lineEnd < source.length ? lineEnd + 1 : lineEnd;
              if (closeFenceEnd - closeIndent >= fenceLength && trailing === "") {
                output.push(source.slice(index, nextCursor));
                index = nextCursor;
                plainStart = index;
                lineStart = true;
                closed = true;
                break;
              }
              cursor = nextCursor;
            }
            if (!closed) {
              output.push(source.slice(index));
              return output.join("");
            }
            continue;
          }
        }
      }
    }

    const ch = source[index];
    if (ch === "\\") {
      index += index + 1 < source.length ? 2 : 1;
      lineStart = false;
      continue;
    }

    if (ch === "`") {
      let tickEnd = index;
      while (tickEnd < source.length && source[tickEnd] === "`") tickEnd += 1;
      const tickCount = tickEnd - index;
      const closing = findClosingBackticks(source, tickEnd, tickCount);
      if (closing !== -1) {
        flushPlain(index, false);
        const spanEnd = closing + tickCount;
        output.push(source.slice(index, spanEnd));
        index = spanEnd;
        plainStart = index;
        lineStart = false;
        continue;
      }
      // Unclosed inline code span: keep the remainder raw so streaming code stays untouched.
      flushPlain(index, false);
      output.push(source.slice(index));
      return output.join("");
    }

    lineStart = ch === "\n";
    index += 1;
  }

  flushPlain(source.length, true);
  return output.join("");
}

function findClosingBackticks(source: string, from: number, count: number): number {
  let cursor = from;
  while (cursor < source.length) {
    if (source[cursor] !== "`") {
      cursor += 1;
      continue;
    }
    let end = cursor;
    while (end < source.length && source[end] === "`") end += 1;
    if (end - cursor === count) return cursor;
    cursor = end;
  }
  return -1;
}

/**
 * Prepares assistant Markdown text for flicker-free knowledge citation rendering:
 * - Preserves fenced code blocks, inline code spans, and numeric web citations (`[1]`) verbatim.
 * - While `streaming` is true: strips incomplete trailing `[cite:...` prefixes and hides unverified
 *   `[cite:<chunkId>]` markers until verified `citations` arrive.
 * - Once settled (`streaming` is false): keeps markers backed by `citations` and defensively strips
 *   any unmatched `[cite:<chunkId>]` markers.
 */
export function sanitizeStreamingKnowledgeText(
  body: string,
  streaming: boolean,
  citations?: readonly KnowledgeCitation[],
): string {
  if (!body.includes("[")) return body;
  const verifiedByChunkId = indexKnowledgeCitationsByChunkId(citations);

  return mapMarkdownNonCodeSegments(body, (segment, isTrailing) => {
    let next = segment.replace(KNOWLEDGE_CITE_MARKER_RE, (raw, chunkId: string) =>
      verifiedByChunkId.has(chunkId) ? raw : "",
    );
    if (streaming && isTrailing) {
      next = stripIncompleteCitationTail(next);
    }
    return next;
  });
}

/**
 * Splits a plain text fragment (already separated from code spans and Markdown links) into plain
 * text runs and verified inline knowledge citations. Unmatched `[cite:...]` markers are omitted,
 * while web URL citation markers like `[1]` stay untouched inside text segments.
 */
export function parseKnowledgeCitationSegments(
  text: string,
  citations: readonly KnowledgeCitation[] | undefined,
): KnowledgeCitationSegment[] {
  if (!text) return [];
  if (!text.includes("[cite:")) return [{ kind: "text", text }];

  const verifiedByChunkId = indexKnowledgeCitationsByChunkId(citations);
  const segments: KnowledgeCitationSegment[] = [];
  let lastIndex = 0;

  const pushText = (value: string) => {
    if (!value) return;
    const previous = segments[segments.length - 1];
    if (previous?.kind === "text") {
      segments[segments.length - 1] = { kind: "text", text: previous.text + value };
      return;
    }
    segments.push({ kind: "text", text: value });
  };

  for (const match of text.matchAll(KNOWLEDGE_CITE_MARKER_RE)) {
    const start = match.index;
    const raw = match[0];
    const chunkId = match[1];
    if (start === undefined || chunkId === undefined) continue;
    if (start > lastIndex) pushText(text.slice(lastIndex, start));
    const citation = verifiedByChunkId.get(chunkId);
    if (citation) {
      segments.push({ kind: "citation", citation, raw });
    }
    lastIndex = start + raw.length;
  }

  if (lastIndex < text.length) pushText(text.slice(lastIndex));
  return segments;
}

/**
 * Deduplicates verified citations by `(docId, pageStart, pageEnd)` in first-appearance order for
 * the bottom citation strip while retaining every underlying citation index and chunk id.
 */
export function buildKnowledgeCitationStripItems(
  citations: readonly KnowledgeCitation[] | undefined,
): KnowledgeCitationStripItem[] {
  if (!citations || citations.length === 0) return [];
  const ordered = [...citations].sort((left, right) => left.index - right.index);
  const byKey = new Map<
    string,
    {
      index: number;
      indices: number[];
      chunkIds: string[];
      citation: KnowledgeCitation;
    }
  >();

  for (const citation of ordered) {
    const range = citationPageRange(citation);
    const key = `${citation.docId}:${range ? `${range.start}-${range.end}` : "all"}`;
    const existing = byKey.get(key);
    if (existing) {
      if (!existing.indices.includes(citation.index)) existing.indices.push(citation.index);
      if (!existing.chunkIds.includes(citation.chunkId)) existing.chunkIds.push(citation.chunkId);
    } else {
      byKey.set(key, {
        index: citation.index,
        indices: [citation.index],
        chunkIds: [citation.chunkId],
        citation,
      });
    }
  }

  return [...byKey.entries()].map(([key, entry]) => ({
    key,
    index: entry.index,
    indices: entry.indices,
    chunkIds: entry.chunkIds,
    citation: entry.citation,
  }));
}
