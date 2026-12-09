import { extname } from "node:path";
import type { ParsedPage } from "./kb-chunker";

export const DEFAULT_CSV_MAX_ROWS = 5_000;
export const DEFAULT_CSV_MAX_COLS = 200;

export const OCR_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([".png", ".jpg", ".jpeg", ".webp"]);

export const EDITABLE_TEXT_EXTENSIONS: ReadonlySet<string> = new Set([".md", ".markdown", ".txt"]);

const MIME_BY_EXT: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xlsm": "application/vnd.ms-excel.sheet.macroEnabled.12",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".rst": "text/x-rst",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".json": "application/json",
  ".jsonl": "application/jsonl",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".xml": "application/xml",
  ".html": "text/html",
  ".htm": "text/html",
  ".ts": "text/typescript",
  ".tsx": "text/typescript",
  ".js": "text/javascript",
  ".jsx": "text/javascript",
  ".py": "text/x-python",
  ".rs": "text/rust",
  ".go": "text/x-go",
  ".java": "text/x-java",
  ".css": "text/css",
  ".sql": "text/x-sql",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

export const SUPPORTED_NON_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(
  Object.keys(MIME_BY_EXT).filter((ext) => !OCR_IMAGE_EXTENSIONS.has(ext)),
);

export function inferKnowledgeMimeType(filePathOrName: string): string {
  const ext = extname(filePathOrName).toLowerCase();
  return MIME_BY_EXT[ext] ?? "text/plain";
}

export function isImageKnowledgeFile(filePathOrName: string): boolean {
  return OCR_IMAGE_EXTENSIONS.has(extname(filePathOrName).toLowerCase());
}

export function isSupportedKnowledgeFile(filePathOrName: string, ocrEnabled: boolean): boolean {
  const ext = extname(filePathOrName).toLowerCase();
  if (OCR_IMAGE_EXTENSIONS.has(ext)) return ocrEnabled;
  return SUPPORTED_NON_IMAGE_EXTENSIONS.has(ext);
}

/**
 * Decodes raw text bytes preferring UTF-8 (stripping UTF-8 BOM), falling back to GB18030/GBK
 * for legacy Chinese Windows documents.
 */
export function decodeTextBufferWithFallback(bytes: Uint8Array): string {
  const clean =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(clean);
  } catch {
    try {
      return new TextDecoder("gb18030").decode(clean);
    } catch {
      return new TextDecoder("utf-8").decode(clean);
    }
  }
}

const HTML_ENTITY_MAP: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&(?:nbsp|amp|lt|gt|quot|apos|#39);/gi, (match) => HTML_ENTITY_MAP[match.toLowerCase()] ?? match)
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

/**
 * Extracts readable plain text from HTML/XHTML, stripping script/style/noscript/template subtrees
 * and preserving block element line breaks.
 */
export function parseHtmlText(rawHtml: string): string {
  const withoutHidden = rawHtml
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi, "\n");
  const withHeadings = withoutHidden.replace(
    /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
    (_m, level: string, inner: string) => {
      const hashes = "#".repeat(Math.min(6, Math.max(1, Number(level))));
      const clean = inner
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return clean ? `\n${hashes} ${clean}\n` : "\n";
    },
  );
  const withBlockBreaks = withHeadings
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(?:p|div|li|tr|article|section|header|footer|blockquote|pre|table|ul|ol|dt|dd)\b[^>]*>/gi, "\n")
    .replace(/<\/?(?:td|th)\b[^>]*>/gi, "\t")
    .replace(/<[^>]+>/g, "");
  const decoded = decodeHtmlEntities(withBlockBreaks);
  return decoded
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \f\v]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

function escapeMdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function formatDelimitedAsMarkdownTable(text: string, delimiter: string, maxRows: number, maxCols: number): string {
  const rawLines = text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0);
  if (rawLines.length === 0) return "";

  const truncated = rawLines.length > maxRows;
  const rows = rawLines.slice(0, maxRows).map((line) => parseDelimitedLine(line, delimiter).slice(0, maxCols));
  const nonEmpty = rows.filter((row) => row.some((cell) => cell.length > 0));
  if (nonEmpty.length === 0) return "";

  const colCount = Math.max(1, Math.min(maxCols, ...[Math.max(...nonEmpty.map((r) => r.length))]));
  const padRow = (row: string[]) =>
    `| ${Array.from({ length: colCount }, (_, idx) => escapeMdCell(row[idx] ?? "")).join(" | ")} |`;

  const header = padRow(nonEmpty[0] ?? []);
  const sep = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const body = nonEmpty.slice(1).map(padRow);
  const lines = [header, sep, ...body];
  if (truncated) {
    lines.push("", `> [已截断：超过最大行数上限 ${maxRows} 行]`);
  }
  return lines.join("\n");
}

export interface TextParseResult {
  pages: ParsedPage[];
  totalPages: number | null;
}

export function parsePlainTextBuffer(
  bytes: Uint8Array,
  filenameOrExt?: string,
  options?: { maxRows?: number | undefined; maxCols?: number | undefined },
): TextParseResult {
  const decoded = decodeTextBufferWithFallback(bytes).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const ext = filenameOrExt ? extname(filenameOrExt).toLowerCase() : "";

  let text: string;
  if (ext === ".html" || ext === ".htm") {
    text = parseHtmlText(decoded);
  } else if (ext === ".json") {
    try {
      text = JSON.stringify(JSON.parse(decoded), null, 2);
    } catch {
      text = decoded.trim();
    }
  } else if (ext === ".csv") {
    text = formatDelimitedAsMarkdownTable(
      decoded,
      ",",
      options?.maxRows ?? DEFAULT_CSV_MAX_ROWS,
      options?.maxCols ?? DEFAULT_CSV_MAX_COLS,
    );
  } else if (ext === ".tsv") {
    text = formatDelimitedAsMarkdownTable(
      decoded,
      "\t",
      options?.maxRows ?? DEFAULT_CSV_MAX_ROWS,
      options?.maxCols ?? DEFAULT_CSV_MAX_COLS,
    );
  } else {
    text = decoded.trim();
  }

  return {
    pages: text ? [{ pageNumber: 1, text }] : [],
    totalPages: null,
  };
}
