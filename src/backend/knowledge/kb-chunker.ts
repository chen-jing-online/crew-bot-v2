import { estimateTokenCount } from "./kb-bigram";

export interface ParsedPage {
  pageNumber: number;
  text: string;
}

export interface ChunkDraft {
  chunkIndex: number;
  headingPath: string;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  contextPrefix?: string | null | undefined;
  tokenCount: number;
}

export interface TocNodeDraft {
  id: string;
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

export interface ChunkDocumentResult {
  chunks: ChunkDraft[];
  tocNodes: TocNodeDraft[];
}

const MD_HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*$/;
const CLAUSE_HEADING_RE =
  /^(?:第[一二三四五六七八九十百千万0-9]+[编章节条款]|(?:[一二三四五六七八九十]+、)|\d+(?:\.\d+){1,3}\s+\S)/;

interface SectionBlock {
  headingPath: string;
  level: number;
  pageStart: number | null;
  pageEnd: number | null;
  kind: "text" | "table";
  text: string;
  tocOrderIndex: number | null;
}

interface PendingTocEntry {
  id: string;
  parentId: string | null;
  level: number;
  title: string;
  headingPath: string;
  startPage: number | null;
  endPage: number | null;
  sortOrder: number;
  startChunk: number;
  endChunk: number;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  return /^\|(?:\s*:?-{2,}:?\s*\|)+$/.test(trimmed);
}

function isTableRowLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length >= 2;
}

/**
 * Builds the contextualized index/embedding text (`[docTitle > headingPath]` + optional
 * `contextPrefix`) without mutating the clean display `content`.
 */
export function buildIndexedChunkText(
  docTitle: string,
  headingPath: string,
  content: string,
  contextPrefix?: string | null,
): string {
  const cleanTitle = docTitle.trim();
  const cleanHeading = headingPath.trim();
  const header = cleanHeading
    ? cleanTitle
      ? `[${cleanTitle} > ${cleanHeading}]`
      : `[${cleanHeading}]`
    : cleanTitle
      ? `[${cleanTitle}]`
      : "";
  const extraPrefix = contextPrefix?.trim() ?? "";
  return [header, extraPrefix, content].filter((part) => part.length > 0).join("\n");
}

/**
 * Split an oversized Markdown table while preserving the original header row and separator row
 * at the start of every produced table chunk.
 */
function splitOversizedMarkdownTable(tableText: string, chunkSize: number): string[] {
  const lines = tableText.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length <= 2) return [tableText];

  const headerLine = lines[0] ?? "";
  const separatorLine = lines[1] ?? "";
  if (!isTableRowLine(headerLine) || !isTableSeparatorLine(separatorLine)) {
    return splitByParagraphAndPunctuation(tableText, chunkSize, 0);
  }

  const headerPrefix = `${headerLine}\n${separatorLine}`;
  const bodyLines = lines.slice(2);
  if (bodyLines.length === 0) return [headerPrefix];

  const pieces: string[] = [];
  let currentRows: string[] = [];
  let currentLen = headerPrefix.length;

  for (const row of bodyLines) {
    const addition = row.length + 1;
    if (currentRows.length > 0 && currentLen + addition > chunkSize) {
      pieces.push(`${headerPrefix}\n${currentRows.join("\n")}`);
      currentRows = [row];
      currentLen = headerPrefix.length + addition;
    } else {
      currentRows.push(row);
      currentLen += addition;
    }
  }

  if (currentRows.length > 0) {
    pieces.push(`${headerPrefix}\n${currentRows.join("\n")}`);
  }
  return pieces;
}

function splitLongUnitBySentences(text: string, chunkSize: number, chunkOverlap: number): string[] {
  if (text.length <= chunkSize) return [text];

  const sentences = text
    .split(/(?<=[。！？；.!?\n])/)
    .map((s) => s.trim())
    .filter(Boolean);

  const rawSlices: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if (sentence.length > chunkSize) {
      if (current) {
        rawSlices.push(current);
        current = "";
      }
      const clauses = sentence.split(/(?<=[，,、])/).filter(Boolean);
      let clauseBuf = "";
      for (const clause of clauses) {
        if (clause.length > chunkSize) {
          if (clauseBuf) {
            rawSlices.push(clauseBuf);
            clauseBuf = "";
          }
          const step = Math.max(1, chunkSize - Math.min(chunkOverlap, Math.floor(chunkSize / 2)));
          for (let pos = 0; pos < clause.length; pos += step) {
            rawSlices.push(clause.slice(pos, pos + chunkSize));
            if (pos + chunkSize >= clause.length) break;
          }
        } else if (clauseBuf.length + clause.length > chunkSize && clauseBuf.length > 0) {
          rawSlices.push(clauseBuf);
          clauseBuf = clause;
        } else {
          clauseBuf += clause;
        }
      }
      if (clauseBuf) rawSlices.push(clauseBuf);
      continue;
    }

    if (current.length + sentence.length + 1 > chunkSize && current.length > 0) {
      rawSlices.push(current);
      if (chunkOverlap > 0) {
        const tail = current.slice(Math.max(0, current.length - chunkOverlap));
        current = tail.length + sentence.length + 1 <= chunkSize ? `${tail}\n${sentence}` : sentence;
      } else {
        current = sentence;
      }
    } else {
      current = current ? `${current}\n${sentence}` : sentence;
    }
  }
  if (current) rawSlices.push(current);
  return rawSlices;
}

function splitByParagraphAndPunctuation(text: string, chunkSize: number, chunkOverlap: number): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= chunkSize) return [trimmed];

  const paragraphs = trimmed
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let buf = "";

  for (const para of paragraphs) {
    if (para.length > chunkSize) {
      if (buf) {
        chunks.push(buf);
        buf = "";
      }
      chunks.push(...splitLongUnitBySentences(para, chunkSize, chunkOverlap));
      continue;
    }
    if (buf.length + para.length + 2 > chunkSize && buf.length > 0) {
      chunks.push(buf);
      if (chunkOverlap > 0) {
        const tail = buf.slice(Math.max(0, buf.length - chunkOverlap)).trim();
        buf = tail && tail.length + para.length + 2 <= chunkSize ? `${tail}\n\n${para}` : para;
      } else {
        buf = para;
      }
    } else {
      buf = buf ? `${buf}\n\n${para}` : para;
    }
  }

  if (buf) chunks.push(buf);
  return chunks;
}

export function chunkParsedPages(
  pages: readonly ParsedPage[],
  options?: { docId?: string; chunkSize?: number; chunkOverlap?: number },
): ChunkDocumentResult {
  const docId = options?.docId ?? "doc";
  const chunkSize = Math.max(100, options?.chunkSize ?? 600);
  const chunkOverlap = Math.max(0, Math.min(options?.chunkOverlap ?? 100, Math.floor(chunkSize / 2)));

  const headingStack: Array<{ id: string; level: number; title: string }> = [];
  const tocEntries: PendingTocEntry[] = [];
  const blocks: SectionBlock[] = [];

  let activeTocOrderIndex: number | null = null;
  let currentPath = "";
  let bufferLines: string[] = [];
  let bufferStartPage: number | null = null;
  let bufferEndPage: number | null = null;

  const flushTextBuffer = () => {
    const joined = bufferLines.join("\n").trim();
    if (joined) {
      blocks.push({
        headingPath: currentPath,
        level: headingStack[headingStack.length - 1]?.level ?? 1,
        pageStart: bufferStartPage,
        pageEnd: bufferEndPage,
        kind: "text",
        text: joined,
        tocOrderIndex: activeTocOrderIndex,
      });
    }
    bufferLines = [];
    bufferStartPage = null;
    bufferEndPage = null;
  };

  const pushHeading = (level: number, title: string, pageNumber: number | null) => {
    flushTextBuffer();
    while (headingStack.length > 0 && (headingStack[headingStack.length - 1]?.level ?? 0) >= level) {
      headingStack.pop();
    }
    const parent = headingStack[headingStack.length - 1] ?? null;
    const sortOrder = tocEntries.length;
    const id = `${docId}_toc_${sortOrder}`;
    headingStack.push({ id, level, title });
    currentPath = headingStack.map((h) => h.title).join(" > ");
    tocEntries.push({
      id,
      parentId: parent?.id ?? null,
      level,
      title,
      headingPath: currentPath,
      startPage: pageNumber,
      endPage: pageNumber,
      sortOrder,
      startChunk: Number.POSITIVE_INFINITY,
      endChunk: -1,
    });
    activeTocOrderIndex = sortOrder;
  };

  for (const page of pages) {
    const lines = page.text.replace(/\r\n/g, "\n").split("\n");
    let i = 0;
    while (i < lines.length) {
      const rawLine = lines[i] ?? "";
      const trimmed = rawLine.trim();

      const mdMatch = MD_HEADING_RE.exec(trimmed);
      if (mdMatch?.[1] && mdMatch[2]) {
        pushHeading(mdMatch[1].length, mdMatch[2].trim(), page.pageNumber);
        bufferLines.push(rawLine);
        bufferStartPage = page.pageNumber;
        bufferEndPage = page.pageNumber;
        i += 1;
        continue;
      }

      if (isTableRowLine(trimmed) && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1] ?? "")) {
        flushTextBuffer();
        const tableLines = [trimmed, (lines[i + 1] ?? "").trim()];
        i += 2;
        while (i < lines.length && isTableRowLine(lines[i] ?? "")) {
          tableLines.push((lines[i] ?? "").trim());
          i += 1;
        }
        blocks.push({
          headingPath: currentPath,
          level: headingStack[headingStack.length - 1]?.level ?? 1,
          pageStart: page.pageNumber,
          pageEnd: page.pageNumber,
          kind: "table",
          text: tableLines.join("\n"),
          tocOrderIndex: activeTocOrderIndex,
        });
        continue;
      }

      if (CLAUSE_HEADING_RE.test(trimmed) && trimmed.length <= 120) {
        const level = /^第.+[编]/.test(trimmed)
          ? 1
          : /^第.+章/.test(trimmed)
            ? 2
            : /^第.+节|^[一二三四五六七八九十]+、/.test(trimmed)
              ? 3
              : 4;
        pushHeading(level, trimmed, page.pageNumber);
      }

      if (bufferStartPage === null) bufferStartPage = page.pageNumber;
      bufferEndPage = page.pageNumber;
      bufferLines.push(rawLine);
      i += 1;
    }
  }
  flushTextBuffer();

  const chunks: ChunkDraft[] = [];
  for (const block of blocks) {
    const pieces =
      block.kind === "table"
        ? splitOversizedMarkdownTable(block.text, chunkSize)
        : splitByParagraphAndPunctuation(block.text, chunkSize, chunkOverlap);

    for (const piece of pieces) {
      const cleanPiece = piece.trim();
      if (!cleanPiece) continue;
      const chunkIndex = chunks.length;
      chunks.push({
        chunkIndex,
        headingPath: block.headingPath,
        pageStart: block.pageStart,
        pageEnd: block.pageEnd,
        content: cleanPiece,
        tokenCount: estimateTokenCount(cleanPiece),
      });

      if (block.tocOrderIndex !== null) {
        const activeEntry = tocEntries[block.tocOrderIndex];
        if (activeEntry) {
          let cursor: PendingTocEntry | undefined = activeEntry;
          while (cursor) {
            cursor.startChunk = Math.min(cursor.startChunk, chunkIndex);
            cursor.endChunk = Math.max(cursor.endChunk, chunkIndex);
            if (block.pageStart !== null) {
              cursor.startPage =
                cursor.startPage === null ? block.pageStart : Math.min(cursor.startPage, block.pageStart);
            }
            if (block.pageEnd !== null) {
              cursor.endPage = cursor.endPage === null ? block.pageEnd : Math.max(cursor.endPage, block.pageEnd);
            }
            cursor = cursor.parentId ? tocEntries.find((t) => t.id === cursor?.parentId) : undefined;
          }
        }
      }
    }
  }

  const tocNodes: TocNodeDraft[] = tocEntries
    .filter((t) => t.endChunk >= 0 && Number.isFinite(t.startChunk))
    .map((t) => ({
      id: t.id,
      parentId: t.parentId,
      level: t.level,
      title: t.title,
      headingPath: t.headingPath,
      startPage: t.startPage,
      endPage: t.endPage,
      startChunk: t.startChunk,
      endChunk: t.endChunk,
      sortOrder: t.sortOrder,
    }));

  return { chunks, tocNodes };
}
