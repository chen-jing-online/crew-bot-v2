import { XMLParser } from "fast-xml-parser";
import { unzipSync } from "fflate";
import type { ParsedPage } from "./kb-chunker";
import { decodeTextBufferWithFallback, parseHtmlText } from "./kb-parser-text";

export const DEFAULT_XLSX_MAX_ROWS_PER_SHEET = 5_000;
export const DEFAULT_XLSX_MAX_COLS_PER_SHEET = 200;

export interface OoxmlParseResult {
  pages: ParsedPage[];
  totalPages: number | null;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  preserveOrder: true,
  trimValues: false,
  parseTagValue: false,
});

interface OrderedNode {
  [tag: string]: string | OrderedNode[] | Record<string, string | undefined> | undefined;
}

function isOrderedNode(value: unknown): value is OrderedNode {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseOrderedXml(xmlText: string): OrderedNode[] {
  const parsed = xmlParser.parse(xmlText);
  return Array.isArray(parsed) ? parsed.filter((item): item is OrderedNode => isOrderedNode(item)) : [];
}

function decodeXmlUtf8(bytes: Uint8Array | undefined): string {
  if (!bytes) return "";
  return new TextDecoder("utf-8").decode(bytes);
}

function nodeTagName(node: OrderedNode): string | null {
  for (const key of Object.keys(node)) {
    if (key !== ":@" && key !== "#text") return key;
  }
  return null;
}

function nodeAttrs(node: OrderedNode): Record<string, string | undefined> {
  const raw = node[":@"];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw;
}

function nodeChildren(node: OrderedNode, tag: string): OrderedNode[] {
  const val = node[tag];
  return Array.isArray(val) ? val : [];
}

function isSkippedDocxContainer(tag: string): boolean {
  return tag === "mc:Fallback" || tag.endsWith(":Fallback") || tag === "w:del" || tag === "w:delText";
}

function collectTextRecursive(nodes: OrderedNode[], out: string[], nestedTextBoxes?: OrderedNode[]): void {
  for (const node of nodes) {
    if (typeof node["#text"] === "string") {
      out.push(node["#text"]);
      continue;
    }
    const tag = nodeTagName(node);
    if (!tag || isSkippedDocxContainer(tag)) continue;
    if (tag === "w:txbxContent") {
      if (nestedTextBoxes) {
        nestedTextBoxes.push(node);
      } else {
        collectTextRecursive(nodeChildren(node, tag), out);
      }
      continue;
    }
    if (tag === "w:tab" || tag === "a:tab") {
      out.push("\t");
      continue;
    }
    if (tag === "w:br" || tag === "a:br" || tag === "w:cr") {
      out.push("\n");
      continue;
    }
    collectTextRecursive(nodeChildren(node, tag), out, nestedTextBoxes);
  }
}

function escapeMdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function formatMarkdownTable(rows: string[][]): string {
  const nonEmpty = rows.filter((row) => row.some((cell) => cell.trim().length > 0));
  if (nonEmpty.length === 0) return "";
  const colCount = Math.max(...nonEmpty.map((r) => r.length), 1);
  const padRow = (row: string[]) =>
    `| ${Array.from({ length: colCount }, (_, i) => escapeMdCell(row[i] ?? "")).join(" | ")} |`;

  const header = padRow(nonEmpty[0] ?? []);
  const sep = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const body = nonEmpty.slice(1).map(padRow);
  return [header, sep, ...body].join("\n");
}

function parseDocxHeadingLevel(styleVal: string | undefined, styleMap: Map<string, string>): number | null {
  if (!styleVal) return null;
  const resolved = styleMap.get(styleVal) ?? styleVal;
  const headingMatch = /^(?:heading|标题)\s*([1-6])$/i.exec(resolved) ?? /^([1-6])$/.exec(resolved);
  if (headingMatch?.[1]) {
    return Number(headingMatch[1]);
  }
  if (/^title$/i.test(resolved)) return 1;
  return null;
}

function extractDocxStyleMap(files: Record<string, Uint8Array>): Map<string, string> {
  const map = new Map<string, string>();
  const raw = decodeXmlUtf8(files["word/styles.xml"]);
  if (!raw) return map;
  const tree = parseOrderedXml(raw);
  const stylesNode = tree.find((n) => nodeTagName(n) === "w:styles");
  if (!stylesNode) return map;
  for (const styleNode of nodeChildren(stylesNode, "w:styles")) {
    if (nodeTagName(styleNode) !== "w:style") continue;
    const styleId = nodeAttrs(styleNode)["@_w:styleId"];
    if (!styleId) continue;
    const nameNode = nodeChildren(styleNode, "w:style").find((n) => nodeTagName(n) === "w:name");
    const styleName = nameNode ? nodeAttrs(nameNode)["@_w:val"] : undefined;
    if (styleName) {
      map.set(styleId, styleName);
    }
  }
  return map;
}

function extractDocxRelsMap(files: Record<string, Uint8Array>): Map<string, string> {
  const map = new Map<string, string>();
  const relsXml = decodeXmlUtf8(files["word/_rels/document.xml.rels"]);
  if (!relsXml) return map;
  const tree = parseOrderedXml(relsXml);
  const relsNode = tree.find((n) => nodeTagName(n) === "Relationships");
  if (!relsNode) return map;
  for (const rel of nodeChildren(relsNode, "Relationships")) {
    if (nodeTagName(rel) !== "Relationship") continue;
    const attrs = nodeAttrs(rel);
    const id = attrs["@_Id"] ?? "";
    const target = (attrs["@_Target"] ?? "").replace(/^\/+/, "");
    if (id && target) {
      map.set(id, target.startsWith("word/") ? target : `word/${target}`);
    }
  }
  return map;
}

function extractParagraphBlocks(
  pChildren: OrderedNode[],
  styleMap: Map<string, string>,
  files: Record<string, Uint8Array>,
  relsMap: Map<string, string>,
  depth: number,
): string[] {
  let headingLevel: number | null = null;
  const textParts: string[] = [];
  const textBoxes: OrderedNode[] = [];

  for (const child of pChildren) {
    const tag = nodeTagName(child);
    if (!tag || isSkippedDocxContainer(tag)) continue;
    if (tag === "w:pPr") {
      for (const pr of nodeChildren(child, tag)) {
        if (nodeTagName(pr) === "w:pStyle") {
          const val = nodeAttrs(pr)["@_w:val"];
          if (typeof val === "string") {
            headingLevel = parseDocxHeadingLevel(val, styleMap);
          }
        }
      }
      continue;
    }
    collectTextRecursive([child], textParts, textBoxes);
  }

  const results: string[] = [];
  const text = textParts.join("").trim();
  if (text) {
    if (headingLevel !== null && headingLevel >= 1 && headingLevel <= 6) {
      results.push(`${"#".repeat(headingLevel)} ${text}`);
    } else {
      results.push(text);
    }
  }

  for (const box of textBoxes) {
    walkDocxBlockNodes(nodeChildren(box, "w:txbxContent"), styleMap, files, relsMap, results, depth + 1);
  }

  return results;
}

function extractDocxTableRows(
  tblChildren: OrderedNode[],
  styleMap: Map<string, string>,
  files: Record<string, Uint8Array>,
  relsMap: Map<string, string>,
  depth: number,
): string[][] {
  const rows: string[][] = [];

  const collectCellsFromRow = (rowChildren: OrderedNode[], cells: string[]) => {
    for (const child of rowChildren) {
      const tag = nodeTagName(child);
      if (!tag || isSkippedDocxContainer(tag)) continue;
      if (tag === "w:tc") {
        const cellBlocks: string[] = [];
        walkDocxBlockNodes(nodeChildren(child, "w:tc"), styleMap, files, relsMap, cellBlocks, depth + 1);
        cells.push(cellBlocks.join(" "));
      } else if (tag === "w:sdt" || tag === "w:sdtContent" || tag === "w:ins") {
        collectCellsFromRow(nodeChildren(child, tag), cells);
      }
    }
  };

  const walkRows = (nodes: OrderedNode[]) => {
    for (const node of nodes) {
      const tag = nodeTagName(node);
      if (!tag || isSkippedDocxContainer(tag)) continue;
      if (tag === "w:tr") {
        const cells: string[] = [];
        collectCellsFromRow(nodeChildren(node, "w:tr"), cells);
        if (cells.length > 0) rows.push(cells);
      } else if (tag === "w:sdt" || tag === "w:sdtContent" || tag === "w:ins") {
        walkRows(nodeChildren(node, tag));
      }
    }
  };

  walkRows(tblChildren);
  return rows;
}

function expandDocxAltChunk(
  node: OrderedNode,
  files: Record<string, Uint8Array>,
  relsMap: Map<string, string>,
  depth: number,
): string {
  if (depth > 4) return "";
  const rId = nodeAttrs(node)["@_r:id"] ?? "";
  const targetPath = relsMap.get(rId);
  if (!targetPath) return "";
  const payload = files[targetPath];
  if (!payload) return "";
  const lower = targetPath.toLowerCase();
  if (lower.endsWith(".html") || lower.endsWith(".htm") || lower.endsWith(".xhtml")) {
    return parseHtmlText(decodeTextBufferWithFallback(payload));
  }
  if (lower.endsWith(".txt")) {
    return decodeTextBufferWithFallback(payload).trim();
  }
  if (lower.endsWith(".docx")) {
    try {
      return parseDocxBuffer(payload)
        .pages.map((p) => p.text)
        .join("\n\n");
    } catch {
      return "";
    }
  }
  return "";
}

/**
 * Deeply traverses DOCX XML blocks in document order: extracts headings, tables (as Markdown),
 * content controls (`w:sdt`), tracked insertions (`w:ins`), text boxes (`w:txbxContent`), and
 * `w:altChunk` embedded parts while skipping `mc:Fallback` duplicates and deleted `w:del` runs.
 */
function walkDocxBlockNodes(
  nodes: OrderedNode[],
  styleMap: Map<string, string>,
  files: Record<string, Uint8Array>,
  relsMap: Map<string, string>,
  outBlocks: string[],
  depth = 0,
): void {
  if (depth > 32) return;
  for (const child of nodes) {
    const tag = nodeTagName(child);
    if (!tag || isSkippedDocxContainer(tag)) continue;

    if (tag === "w:p") {
      const blocks = extractParagraphBlocks(nodeChildren(child, "w:p"), styleMap, files, relsMap, depth);
      outBlocks.push(...blocks);
    } else if (tag === "w:tbl") {
      const rows = extractDocxTableRows(nodeChildren(child, "w:tbl"), styleMap, files, relsMap, depth);
      const tableMd = formatMarkdownTable(rows);
      if (tableMd) outBlocks.push(tableMd);
    } else if (tag === "w:altChunk") {
      const expanded = expandDocxAltChunk(child, files, relsMap, depth);
      if (expanded) outBlocks.push(expanded);
    } else {
      walkDocxBlockNodes(nodeChildren(child, tag), styleMap, files, relsMap, outBlocks, depth + 1);
    }
  }
}

export function parseDocxBuffer(bytes: Uint8Array): OoxmlParseResult {
  const files = unzipSync(bytes);
  const docXml = decodeXmlUtf8(files["word/document.xml"]);
  if (!docXml) {
    throw new Error("DOCX archive is missing word/document.xml");
  }

  const styleMap = extractDocxStyleMap(files);
  const relsMap = extractDocxRelsMap(files);
  const tree = parseOrderedXml(docXml);
  const blocks: string[] = [];

  const docNode = tree.find((n) => nodeTagName(n) === "w:document");
  const bodyNode = docNode ? nodeChildren(docNode, "w:document").find((n) => nodeTagName(n) === "w:body") : undefined;
  const bodyChildren = bodyNode ? nodeChildren(bodyNode, "w:body") : [];

  walkDocxBlockNodes(bodyChildren, styleMap, files, relsMap, blocks, 0);

  const text = blocks.join("\n\n").trim();
  return {
    pages: text ? [{ pageNumber: 1, text }] : [],
    totalPages: null,
  };
}

function extractDrawingParagraphs(xmlText: string): string[] {
  const tree = parseOrderedXml(xmlText);
  const paragraphs: string[] = [];

  const walk = (nodes: OrderedNode[]) => {
    for (const node of nodes) {
      const tag = nodeTagName(node);
      if (!tag || isSkippedDocxContainer(tag)) continue;
      if (tag === "a:p") {
        const parts: string[] = [];
        collectTextRecursive(nodeChildren(node, tag), parts);
        const text = parts.join("").trim();
        if (text) paragraphs.push(text);
      } else {
        walk(nodeChildren(node, tag));
      }
    }
  };
  walk(tree);
  return paragraphs;
}

function resolveSlideNotesPath(files: Record<string, Uint8Array>, slideNum: number): string | null {
  const relsXml = decodeXmlUtf8(files[`ppt/slides/_rels/slide${slideNum}.xml.rels`]);
  if (relsXml) {
    const tree = parseOrderedXml(relsXml);
    const relsNode = tree.find((n) => nodeTagName(n) === "Relationships");
    if (relsNode) {
      for (const rel of nodeChildren(relsNode, "Relationships")) {
        if (nodeTagName(rel) !== "Relationship") continue;
        const attrs = nodeAttrs(rel);
        const type = attrs["@_Type"] ?? "";
        const target = attrs["@_Target"] ?? "";
        if (type.includes("notesSlide") && target) {
          const normalized = target.replace(/^\.\.\//, "ppt/").replace(/^\/+/, "");
          if (files[normalized]) return normalized;
        }
      }
    }
  }
  const fallback = `ppt/notesSlides/notesSlide${slideNum}.xml`;
  return files[fallback] ? fallback : null;
}

export function parsePptxBuffer(bytes: Uint8Array): OoxmlParseResult {
  const files = unzipSync(bytes);
  const slideEntries = Object.keys(files)
    .map((name) => {
      const m = /^ppt\/slides\/slide(\d+)\.xml$/.exec(name);
      return m?.[1] ? { name, slideNumber: Number(m[1]) } : null;
    })
    .filter((entry): entry is { name: string; slideNumber: number } => entry !== null)
    .sort((a, b) => a.slideNumber - b.slideNumber);

  const pages: ParsedPage[] = [];
  for (const slide of slideEntries) {
    const slideXml = decodeXmlUtf8(files[slide.name]);
    const slideLines = extractDrawingParagraphs(slideXml);
    const notesPath = resolveSlideNotesPath(files, slide.slideNumber);
    const notesLines = notesPath ? extractDrawingParagraphs(decodeXmlUtf8(files[notesPath])) : [];

    const combinedParts = [`## 第 ${slide.slideNumber} 页`, ...slideLines];
    if (notesLines.length > 0) {
      combinedParts.push(`[演讲者备注] ${notesLines.join(" ")}`);
    }
    const text = combinedParts.join("\n").trim();
    if (text) {
      pages.push({ pageNumber: slide.slideNumber, text });
    }
  }

  return {
    pages,
    totalPages: slideEntries.length,
  };
}

function columnRefToIndex(ref: string): number {
  const match = /^([A-Z]+)/i.exec(ref.trim());
  if (!match?.[1]) return 0;
  const letters = match[1].toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function parseSharedStrings(xmlText: string): string[] {
  if (!xmlText) return [];
  const tree = parseOrderedXml(xmlText);
  const sst = tree.find((n) => nodeTagName(n) === "sst");
  if (!sst) return [];
  const strings: string[] = [];
  for (const child of nodeChildren(sst, "sst")) {
    if (nodeTagName(child) !== "si") continue;
    const parts: string[] = [];
    collectTextRecursive(nodeChildren(child, "si"), parts);
    strings.push(parts.join(""));
  }
  return strings;
}

function resolveWorkbookSheets(files: Record<string, Uint8Array>): Array<{ name: string; path: string }> {
  const relMap = new Map<string, string>();
  const relsXml = decodeXmlUtf8(files["xl/_rels/workbook.xml.rels"]);
  if (relsXml) {
    const relTree = parseOrderedXml(relsXml);
    const relsNode = relTree.find((n) => nodeTagName(n) === "Relationships");
    if (relsNode) {
      for (const rel of nodeChildren(relsNode, "Relationships")) {
        if (nodeTagName(rel) !== "Relationship") continue;
        const attrs = nodeAttrs(rel);
        const id = attrs["@_Id"] ?? "";
        const target = (attrs["@_Target"] ?? "").replace(/^\/+/, "");
        if (id && target) {
          relMap.set(id, target.startsWith("xl/") ? target : `xl/${target}`);
        }
      }
    }
  }

  const sheets: Array<{ name: string; path: string }> = [];
  const wbXml = decodeXmlUtf8(files["xl/workbook.xml"]);
  if (wbXml) {
    const wbTree = parseOrderedXml(wbXml);
    const wbNode = wbTree.find((n) => nodeTagName(n) === "workbook");
    const sheetsNode = wbNode ? nodeChildren(wbNode, "workbook").find((n) => nodeTagName(n) === "sheets") : undefined;
    if (sheetsNode) {
      for (const sheetNode of nodeChildren(sheetsNode, "sheets")) {
        if (nodeTagName(sheetNode) !== "sheet") continue;
        const attrs = nodeAttrs(sheetNode);
        const name = attrs["@_name"] ?? "Sheet";
        const rId = attrs["@_r:id"] ?? "";
        const targetPath = relMap.get(rId);
        if (targetPath && files[targetPath]) {
          sheets.push({ name, path: targetPath });
        }
      }
    }
  }

  if (sheets.length > 0) return sheets;

  return Object.keys(files)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
    .sort()
    .map((path, idx) => ({ name: `Sheet${idx + 1}`, path }));
}

export function parseXlsxBuffer(
  bytes: Uint8Array,
  options?: { maxRowsPerSheet?: number | undefined; maxColsPerSheet?: number | undefined },
): OoxmlParseResult {
  const maxRows = options?.maxRowsPerSheet ?? DEFAULT_XLSX_MAX_ROWS_PER_SHEET;
  const maxCols = options?.maxColsPerSheet ?? DEFAULT_XLSX_MAX_COLS_PER_SHEET;
  const files = unzipSync(bytes);
  const sharedStrings = parseSharedStrings(decodeXmlUtf8(files["xl/sharedStrings.xml"]));
  const sheets = resolveWorkbookSheets(files);
  const pages: ParsedPage[] = [];

  for (let sheetIndex = 0; sheetIndex < sheets.length; sheetIndex += 1) {
    const sheet = sheets[sheetIndex];
    if (!sheet) continue;
    const sheetXml = decodeXmlUtf8(files[sheet.path]);
    if (!sheetXml) continue;

    const tree = parseOrderedXml(sheetXml);
    const wsNode = tree.find((n) => nodeTagName(n) === "worksheet");
    const sheetDataNode = wsNode
      ? nodeChildren(wsNode, "worksheet").find((n) => nodeTagName(n) === "sheetData")
      : undefined;
    const rowNodes = sheetDataNode ? nodeChildren(sheetDataNode, "sheetData") : [];

    const populatedRows: Array<{ cells: Map<number, string> }> = [];
    let maxColSeen = 0;
    let truncated = false;

    for (const rowNode of rowNodes) {
      if (nodeTagName(rowNode) !== "row") continue;
      if (populatedRows.length >= maxRows) {
        truncated = true;
        break;
      }
      const cellMap = new Map<number, string>();
      let nextColFallback = 0;
      for (const cellNode of nodeChildren(rowNode, "row")) {
        if (nodeTagName(cellNode) !== "c") continue;
        const attrs = nodeAttrs(cellNode);
        const ref = typeof attrs["@_r"] === "string" ? attrs["@_r"] : "";
        const colIdx = ref ? columnRefToIndex(ref) : nextColFallback;
        nextColFallback = colIdx + 1;
        if (colIdx >= maxCols) continue;

        const cellType = typeof attrs["@_t"] === "string" ? attrs["@_t"] : "";
        let valueText = "";
        for (const inner of nodeChildren(cellNode, "c")) {
          const innerTag = nodeTagName(inner);
          if (innerTag === "v") {
            const parts: string[] = [];
            collectTextRecursive(nodeChildren(inner, "v"), parts);
            const rawVal = parts.join("");
            if (cellType === "s") {
              const ssIdx = Number(rawVal);
              valueText = Number.isInteger(ssIdx) ? (sharedStrings[ssIdx] ?? "") : rawVal;
            } else if (cellType === "b") {
              valueText = rawVal === "1" ? "TRUE" : "FALSE";
            } else {
              valueText = rawVal;
            }
          } else if (innerTag === "is") {
            const parts: string[] = [];
            collectTextRecursive(nodeChildren(inner, "is"), parts);
            valueText = parts.join("");
          }
        }
        if (valueText.trim().length > 0) {
          cellMap.set(colIdx, valueText.trim());
          if (colIdx + 1 > maxColSeen) maxColSeen = colIdx + 1;
        }
      }
      if (cellMap.size > 0) {
        populatedRows.push({ cells: cellMap });
      }
    }

    const totalCols = Math.min(maxCols, Math.max(1, maxColSeen));
    const denseRows = populatedRows.map((row) => Array.from({ length: totalCols }, (_, c) => row.cells.get(c) ?? ""));
    const mdTable = formatMarkdownTable(denseRows);
    const parts = [`## 工作表：${sheet.name}`];
    if (mdTable) parts.push(mdTable);
    if (truncated) {
      parts.push(`> [已截断：超过单工作表最大行数上限 ${maxRows} 行]`);
    }
    pages.push({
      pageNumber: sheetIndex + 1,
      text: parts.join("\n\n"),
    });
  }

  return {
    pages,
    totalPages: sheets.length,
  };
}
