import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { zlibSync } from "fflate";
import type { ParsedPage } from "./kb-chunker";

export interface PdfParseResult {
  pages: ParsedPage[];
  totalPages: number;
  noTextPages: number;
  noTextPageNumbers: number[];
  isNoTextLayer: boolean;
}

export interface RenderedPdfPage {
  pageNumber: number;
  pngBytes: Uint8Array;
}

interface RawTextItem {
  str: string;
  x: number;
  y: number;
  hasEol: boolean;
}

interface RawPageLines {
  pageNumber: number;
  height: number;
  lines: Array<{ text: string; y: number }>;
  hasImage: boolean;
  effectiveCharCount: number;
  puaOrReplacementCount: number;
}

function ensureTrailingSlash(urlOrPath: string): string {
  return urlOrPath.endsWith("/") ? urlOrPath : `${urlOrPath}/`;
}

export function resolvePdfjsAssetDirs(pdfjsResourcesDir?: string): {
  cMapUrl: string | undefined;
  standardFontDataUrl: string | undefined;
  wasmUrl: string | undefined;
  workerSrc: string | undefined;
} {
  const candidates: string[] = [];
  if (pdfjsResourcesDir) {
    candidates.push(pdfjsResourcesDir);
  }
  const resourcesPath =
    "resourcesPath" in process && typeof process.resourcesPath === "string" ? process.resourcesPath : undefined;
  if (resourcesPath) {
    candidates.push(join(resourcesPath, "pdfjs"));
  }
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  candidates.push(resolve(moduleDir, "../../node_modules/pdfjs-dist"));
  candidates.push(resolve(moduleDir, "../../../node_modules/pdfjs-dist"));
  candidates.push(resolve(process.cwd(), "node_modules", "pdfjs-dist"));

  let cmapsDir: string | undefined;
  let fontsDir: string | undefined;
  let wasmDir: string | undefined;
  let workerPath: string | undefined;

  for (const base of candidates) {
    if (!cmapsDir && existsSync(join(base, "cmaps"))) {
      cmapsDir = join(base, "cmaps");
    }
    if (!fontsDir && existsSync(join(base, "standard_fonts"))) {
      fontsDir = join(base, "standard_fonts");
    }
    if (!wasmDir && existsSync(join(base, "wasm"))) {
      wasmDir = join(base, "wasm");
    }
    const localWorker = join(base, "legacy", "build", "pdf.worker.mjs");
    if (!workerPath && existsSync(localWorker)) {
      workerPath = localWorker;
    }
  }

  return {
    cMapUrl: cmapsDir ? ensureTrailingSlash(pathToFileURL(cmapsDir).href) : undefined,
    standardFontDataUrl: fontsDir ? ensureTrailingSlash(pathToFileURL(fontsDir).href) : undefined,
    wasmUrl: wasmDir ? ensureTrailingSlash(pathToFileURL(wasmDir).href) : undefined,
    workerSrc: workerPath ? pathToFileURL(workerPath).href : undefined,
  };
}

/** Collapses extraneous spaces inserted by PDF text extraction between adjacent CJK characters. */
export function cleanCjkPdfSpacing(text: string): string {
  return text.replace(/([\u4e00-\u9fff\u3400-\u4dbf])\s+(?=[\u4e00-\u9fff\u3400-\u4dbf])/g, "$1");
}

function normalizeMarginSignature(line: string): string {
  return line.trim().replace(/\d+/g, "#").replace(/\s+/g, " ");
}

function countCharsAndGarbage(text: string): { effective: number; garbage: number } {
  let effective = 0;
  let garbage = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (/\s/.test(ch)) continue;
    if ((code >= 0xe000 && code <= 0xf8ff) || code === 0xfffd || (code < 0x20 && code !== 0x09 && code !== 0x0a)) {
      garbage += 1;
    } else {
      effective += 1;
    }
  }
  return { effective, garbage };
}

function groupItemsIntoLines(items: RawTextItem[]): Array<{ text: string; y: number }> {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.y - b.y) > 2.5) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: Array<{ y: number; parts: RawTextItem[] }> = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - item.y) <= 2.5) {
      last.parts.push(item);
    } else {
      lines.push({ y: item.y, parts: [item] });
    }
  }

  return lines
    .map((line) => {
      line.parts.sort((a, b) => a.x - b.x);
      let joined = "";
      for (let i = 0; i < line.parts.length; i += 1) {
        const current = line.parts[i];
        if (!current) continue;
        if (i > 0 && joined && !joined.endsWith(" ") && !current.str.startsWith(" ")) {
          joined += " ";
        }
        joined += current.str;
      }
      return { text: cleanCjkPdfSpacing(joined.trim()), y: line.y };
    })
    .filter((line) => line.text.length > 0);
}

export async function parsePdfBuffer(
  data: Uint8Array,
  options?: { pdfjsResourcesDir?: string | undefined },
): Promise<PdfParseResult> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const assets = resolvePdfjsAssetDirs(options?.pdfjsResourcesDir);
  if (assets.workerSrc && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = assets.workerSrc;
  }

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(data),
    ...(assets.cMapUrl ? { cMapUrl: assets.cMapUrl, cMapPacked: true } : {}),
    ...(assets.standardFontDataUrl ? { standardFontDataUrl: assets.standardFontDataUrl } : {}),
    ...(assets.wasmUrl ? { wasmUrl: assets.wasmUrl } : {}),
    useSystemFonts: false,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });

  const pdfDoc = await loadingTask.promise;
  try {
    const numPages = pdfDoc.numPages;
    const rawPages: RawPageLines[] = [];
    const imageOps = new Set<number>([
      pdfjs.OPS.paintImageXObject,
      pdfjs.OPS.paintInlineImageXObject,
      pdfjs.OPS.paintImageMaskXObject,
      pdfjs.OPS.paintImageXObjectRepeat,
      pdfjs.OPS.paintImageMaskXObjectRepeat,
      pdfjs.OPS.beginInlineImage,
    ]);

    for (let pageNum = 1; pageNum <= numPages; pageNum += 1) {
      const page = await pdfDoc.getPage(pageNum);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const textContent = await page.getTextContent();
        const opList = await page.getOperatorList();
        const hasImage = opList.fnArray.some((fn) => imageOps.has(fn));

        const items: RawTextItem[] = [];
        for (const entry of textContent.items) {
          if (!("str" in entry)) continue;
          const str = typeof entry.str === "string" ? entry.str : "";
          if (!str) continue;
          const transform = Array.isArray(entry.transform) ? entry.transform : [1, 0, 0, 1, 0, 0];
          items.push({
            str,
            x: Number(transform[4] ?? 0),
            y: Number(transform[5] ?? 0),
            hasEol: Boolean("hasEOL" in entry && entry.hasEOL),
          });
        }

        const lines = groupItemsIntoLines(items);
        const fullRaw = lines.map((l) => l.text).join("\n");
        const { effective, garbage } = countCharsAndGarbage(fullRaw);

        rawPages.push({
          pageNumber: pageNum,
          height: viewport.height || 842,
          lines,
          hasImage,
          effectiveCharCount: effective,
          puaOrReplacementCount: garbage,
        });
      } finally {
        page.cleanup();
      }
    }

    const marginCounts = new Map<string, number>();
    if (numPages >= 2) {
      for (const page of rawPages) {
        const topThreshold = page.height * 0.92;
        const bottomThreshold = page.height * 0.08;
        const seenOnPage = new Set<string>();
        for (const line of page.lines) {
          if (line.y >= topThreshold || line.y <= bottomThreshold) {
            const sig = normalizeMarginSignature(line.text);
            if (sig && !seenOnPage.has(sig)) {
              seenOnPage.add(sig);
              marginCounts.set(sig, (marginCounts.get(sig) ?? 0) + 1);
            }
          }
        }
      }
    }

    const repeatThreshold = Math.max(2, Math.floor(numPages * 0.5));
    const repeatingMargins = new Set<string>();
    for (const [sig, count] of marginCounts) {
      if (count >= repeatThreshold) {
        repeatingMargins.add(sig);
      }
    }

    const noTextPageNumbers: number[] = [];
    let totalEffectiveChars = 0;
    const pages: ParsedPage[] = [];

    for (const page of rawPages) {
      const topThreshold = page.height * 0.92;
      const bottomThreshold = page.height * 0.08;
      const keptLines = page.lines.filter((line) => {
        if (repeatingMargins.size === 0) return true;
        if (line.y >= topThreshold || line.y <= bottomThreshold) {
          return !repeatingMargins.has(normalizeMarginSignature(line.text));
        }
        return true;
      });
      const text = keptLines
        .map((l) => l.text)
        .join("\n")
        .trim();
      const { effective, garbage } = countCharsAndGarbage(text);
      const total = effective + garbage;
      const garbageRatio = total > 0 ? garbage / total : 0;
      const pageLooksScanned = (effective < 40 && (page.hasImage || effective === 0)) || garbageRatio > 0.15;

      if (pageLooksScanned) {
        noTextPageNumbers.push(page.pageNumber);
      } else {
        totalEffectiveChars += effective;
      }

      if (text) {
        pages.push({ pageNumber: page.pageNumber, text });
      }
    }

    const noTextPages = noTextPageNumbers.length;
    const isNoTextLayer = numPages > 0 && (noTextPages === numPages || totalEffectiveChars === 0);

    return {
      pages,
      totalPages: numPages,
      noTextPages,
      noTextPageNumbers,
      isNoTextLayer,
    };
  } finally {
    if ("destroy" in pdfDoc && typeof pdfDoc.destroy === "function") {
      await Promise.resolve(pdfDoc.destroy());
    }
  }
}

export async function parsePdfFile(
  filePath: string,
  options?: { pdfjsResourcesDir?: string | undefined },
): Promise<PdfParseResult> {
  const bytes = await readFile(filePath);
  return parsePdfBuffer(new Uint8Array(bytes), options);
}

interface DecodedPdfImage {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
  kind?: number | undefined;
}

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    crc = (CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeUint32Be(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function buildPngChunk(chunkType: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + payload.length);
  writeUint32Be(out, 0, payload.length);
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = chunkType.charCodeAt(i) & 0xff;
  }
  out.set(payload, 8);
  const crc = crc32Bytes(out.subarray(4, 8 + payload.length));
  writeUint32Be(out, 8 + payload.length, crc);
  return out;
}

function normalizeImagePixels(img: DecodedPdfImage): {
  width: number;
  height: number;
  channels: 1 | 3 | 4;
  pixels: Uint8Array;
} | null {
  const { width, height, data, kind } = img;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return null;
  }
  const pixelCount = width * height;
  const bitRowBytes = Math.ceil(width / 8);

  if (kind === 1 || (data.length === bitRowBytes * height && pixelCount > data.length)) {
    const gray = new Uint8Array(pixelCount);
    for (let y = 0; y < height; y += 1) {
      const rowOffset = y * bitRowBytes;
      const outRow = y * width;
      for (let x = 0; x < width; x += 1) {
        const byte = data[rowOffset + (x >>> 3)] ?? 0;
        const bit = (byte >>> (7 - (x & 7))) & 1;
        gray[outRow + x] = bit === 1 ? 0xff : 0x00;
      }
    }
    return { width, height, channels: 1, pixels: gray };
  }

  if (
    (kind === 2 || kind === undefined) &&
    data.length >= pixelCount * 3 &&
    (kind === 2 || data.length === pixelCount * 3)
  ) {
    return { width, height, channels: 3, pixels: Uint8Array.from(data.subarray(0, pixelCount * 3)) };
  }

  if (
    (kind === 3 || kind === undefined) &&
    data.length >= pixelCount * 4 &&
    (kind === 3 || data.length === pixelCount * 4)
  ) {
    return { width, height, channels: 4, pixels: Uint8Array.from(data.subarray(0, pixelCount * 4)) };
  }

  if (data.length === pixelCount) {
    return { width, height, channels: 1, pixels: Uint8Array.from(data.subarray(0, pixelCount)) };
  }

  return null;
}

export function encodeRawImageToPng(
  width: number,
  height: number,
  channels: 1 | 3 | 4,
  pixels: Uint8Array,
): Uint8Array {
  const ihdr = new Uint8Array(13);
  writeUint32Be(ihdr, 0, width);
  writeUint32Be(ihdr, 4, height);
  ihdr[8] = 8;
  ihdr[9] = channels === 1 ? 0 : channels === 3 ? 2 : 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowBytes = width * channels;
  const raw = new Uint8Array((rowBytes + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const destOffset = y * (rowBytes + 1);
    raw[destOffset] = 0;
    raw.set(pixels.subarray(y * rowBytes, (y + 1) * rowBytes), destOffset + 1);
  }

  const ihdrChunk = buildPngChunk("IHDR", ihdr);
  const idatChunk = buildPngChunk("IDAT", zlibSync(raw));
  const iendChunk = buildPngChunk("IEND", new Uint8Array(0));

  const png = new Uint8Array(PNG_SIGNATURE.length + ihdrChunk.length + idatChunk.length + iendChunk.length);
  let offset = 0;
  png.set(PNG_SIGNATURE, offset);
  offset += PNG_SIGNATURE.length;
  png.set(ihdrChunk, offset);
  offset += ihdrChunk.length;
  png.set(idatChunk, offset);
  offset += idatChunk.length;
  png.set(iendChunk, offset);
  return png;
}

function decodePdfImageCandidate(raw: unknown): DecodedPdfImage | null {
  if (typeof raw !== "object" || raw === null) return null;
  if (!("width" in raw) || !("height" in raw) || !("data" in raw)) return null;
  const width = raw.width;
  const height = raw.height;
  const data = raw.data;
  if (typeof width !== "number" || typeof height !== "number") return null;
  if (!(data instanceof Uint8Array) && !(data instanceof Uint8ClampedArray)) return null;
  const kind = "kind" in raw && typeof raw.kind === "number" ? raw.kind : undefined;
  return { width, height, data, kind };
}

interface PdfObjectStore {
  has?: ((name: string) => boolean) | undefined;
  get: (name: string, callback?: (value: unknown) => void) => unknown;
}

function readPdfImageObject(store: PdfObjectStore, name: string): Promise<DecodedPdfImage | null> {
  if (store.has?.(name)) {
    try {
      return Promise.resolve(decodePdfImageCandidate(store.get(name)));
    } catch {
      return Promise.resolve(null);
    }
  }
  return new Promise((resolvePromise) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolvePromise(null);
      }
    }, 2000);
    try {
      store.get(name, (value: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolvePromise(decodePdfImageCandidate(value));
      });
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolvePromise(null);
      }
    }
  });
}

/**
 * Pure-JS fallback renderer for scanned PDF pages: extracts the primary embedded image XObject
 * or inline image on each requested page via `pdfjs-dist` and encodes it as a valid PNG using
 * `fflate` `zlibSync` with zero native canvas dependencies.
 */
export async function extractPdfPagesAsPng(
  data: Uint8Array,
  pageNumbers: readonly number[],
  options?: { pdfjsResourcesDir?: string | undefined },
): Promise<RenderedPdfPage[]> {
  if (pageNumbers.length === 0) return [];

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const assets = resolvePdfjsAssetDirs(options?.pdfjsResourcesDir);
  if (assets.workerSrc && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = assets.workerSrc;
  }

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(data),
    ...(assets.cMapUrl ? { cMapUrl: assets.cMapUrl, cMapPacked: true } : {}),
    ...(assets.standardFontDataUrl ? { standardFontDataUrl: assets.standardFontDataUrl } : {}),
    ...(assets.wasmUrl ? { wasmUrl: assets.wasmUrl } : {}),
    useSystemFonts: false,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });

  const pdfDoc = await loadingTask.promise;
  try {
    const rendered: RenderedPdfPage[] = [];
    for (const pageNumber of pageNumbers) {
      if (pageNumber < 1 || pageNumber > pdfDoc.numPages) continue;
      const page = await pdfDoc.getPage(pageNumber);
      try {
        const opList = await page.getOperatorList();
        let bestImage: ReturnType<typeof normalizeImagePixels> = null;
        let bestArea = 0;

        for (let i = 0; i < opList.fnArray.length; i += 1) {
          const fn = opList.fnArray[i];
          const args = opList.argsArray[i];
          let candidate: DecodedPdfImage | null = null;

          if (fn === pdfjs.OPS.paintInlineImageXObject) {
            candidate = decodePdfImageCandidate(Array.isArray(args) ? args[0] : undefined);
          } else if (fn === pdfjs.OPS.paintImageXObject || fn === pdfjs.OPS.paintImageXObjectRepeat) {
            const objName = Array.isArray(args) && typeof args[0] === "string" ? args[0] : undefined;
            if (objName) {
              const store: PdfObjectStore = objName.startsWith("g_") ? page.commonObjs : page.objs;
              candidate = await readPdfImageObject(store, objName);
            }
          }

          if (!candidate) continue;
          const normalized = normalizeImagePixels(candidate);
          if (!normalized) continue;
          const area = normalized.width * normalized.height;
          if (area > bestArea) {
            bestArea = area;
            bestImage = normalized;
          }
        }

        if (bestImage) {
          rendered.push({
            pageNumber,
            pngBytes: encodeRawImageToPng(bestImage.width, bestImage.height, bestImage.channels, bestImage.pixels),
          });
        }
      } finally {
        page.cleanup();
      }
    }
    return rendered;
  } finally {
    if ("destroy" in pdfDoc && typeof pdfDoc.destroy === "function") {
      await Promise.resolve(pdfDoc.destroy());
    }
  }
}
