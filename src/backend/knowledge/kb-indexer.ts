import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import type { KnowledgeBase, KnowledgeDocProgressEvent, KnowledgeDocument } from "@crewbot/contracts/knowledge";
import {
  gcUnreferencedBlobs,
  KnowledgeError,
  resolveBlobAbsPath,
  type StatfsFn,
  sha256Hex,
  storeBufferToCas,
} from "./kb-cas";
import { buildIndexedChunkText, chunkParsedPages, type ParsedPage } from "./kb-chunker";
import type { KbDatabase, KnowledgeEngineSettingsInternal } from "./kb-db";
import type { KbEmbeddingEngine } from "./kb-embedding";
import { isRemoteVisionOcrConfigured, type OcrFetchFn, type RemoteVisionOcrConfig, runRemoteVisionOcr } from "./kb-ocr";
import { parseDocxBuffer, parsePptxBuffer, parseXlsxBuffer } from "./kb-parser-ooxml";
import { extractPdfPagesAsPng, parsePdfBuffer, type RenderedPdfPage } from "./kb-parser-pdf";
import { inferKnowledgeMimeType, isImageKnowledgeFile, parsePlainTextBuffer } from "./kb-parser-text";

export { inferKnowledgeMimeType, sha256Hex };

/** Global serial indexing concurrency to keep parser/OCR/embedding memory strictly bounded. */
export const INDEX_CONCURRENCY = 1;

export type DocProgressListener = (event: KnowledgeDocProgressEvent) => void;

export type KbEmbedTextsHook = (
  kb: KnowledgeBase,
  texts: readonly string[],
  settings: KnowledgeEngineSettingsInternal,
) => Promise<{ vectors: Float32Array[]; dim: number } | null>;

export type PdfPageRenderer = (
  pdfBytes: Uint8Array,
  pageNumbers: readonly number[],
  options?: { pdfjsResourcesDir?: string | undefined },
) => Promise<RenderedPdfPage[]>;

export interface KbIndexerOptions {
  db: KbDatabase;
  blobsDir: string;
  pdfjsResourcesDir?: string | undefined;
  onProgress?: DocProgressListener | undefined;
  maxRowsPerXlsxSheet?: number | undefined;
  maxColsPerXlsxSheet?: number | undefined;
  embedTexts?: KbEmbedTextsHook | undefined;
  embeddingEngine?: KbEmbeddingEngine | undefined;
  ocrFetchFn?: OcrFetchFn | undefined;
  pdfPageRenderer?: PdfPageRenderer | undefined;
  statfsFn?: StatfsFn | undefined;
  onOcrWarning?: ((docId: string, warning: string) => void) | undefined;
  onDocumentIndexed?: ((kbId: string, docId: string) => void) | undefined;
}

function buildOcrConfig(settings: KnowledgeEngineSettingsInternal): RemoteVisionOcrConfig {
  return {
    mode: settings.ocrMode,
    baseUrl: settings.ocrBaseUrl,
    apiKey: settings.ocrApiKey,
    model: settings.ocrModel,
    timeoutMs: settings.ocrTimeoutMs,
  };
}

export class KbIndexer {
  #serialQueue: Promise<void> = Promise.resolve();
  #embedTexts: KbEmbedTextsHook | undefined;

  constructor(private readonly options: KbIndexerOptions) {
    const engine = options.embeddingEngine;
    this.#embedTexts =
      options.embedTexts ?? (engine ? (kb, texts, settings) => engine.embedForBase(kb, texts, settings) : undefined);
  }

  setEmbedTextsHook(hook: KbEmbedTextsHook | undefined): void {
    this.#embedTexts = hook;
  }

  #emitProgress(doc: KnowledgeDocument): void {
    this.options.onProgress?.({
      docId: doc.id,
      kbId: doc.kbId,
      status: doc.status,
      progress: doc.progress,
      chunkCount: doc.chunkCount,
      totalPages: doc.totalPages,
      noTextPages: doc.noTextPages,
      errorMessage: doc.errorMessage,
    });
  }

  /** Serializes all document indexing jobs globally (`INDEX_CONCURRENCY = 1`). */
  enqueueDocument(
    docId: string,
    overrides?: { chunkSize?: number | undefined; chunkOverlap?: number | undefined },
  ): Promise<KnowledgeDocument> {
    const doc = this.options.db.getDocument(docId);
    if (!doc) {
      return Promise.reject(new KnowledgeError("NOT_FOUND", `Document not found: ${docId}`));
    }
    const task = this.#serialQueue.catch(() => undefined).then(() => this.processDocument(docId, overrides));
    this.#serialQueue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  /**
   * Startup crash recovery: resets any documents stuck in active indexing stages
   * (`reading | ocr | chunking | embedding`) back to `pending`, then enqueues all pending/queued
   * files onto the global serial queue.
   */
  resumePendingJobs(): { resumedCount: number; docIds: string[]; done: Promise<KnowledgeDocument[]> } {
    const pending = this.options.db.resetInterruptedDocuments();
    const promises = pending.map((doc) => this.enqueueDocument(doc.id));
    return {
      resumedCount: pending.length,
      docIds: pending.map((doc) => doc.id),
      done: Promise.all(promises),
    };
  }

  async processDocument(
    docId: string,
    overrides?: { chunkSize?: number | undefined; chunkOverlap?: number | undefined },
  ): Promise<KnowledgeDocument> {
    const doc = this.options.db.getDocument(docId);
    if (!doc) throw new KnowledgeError("NOT_FOUND", `Document not found: ${docId}`);
    if (doc.isDir) return doc;

    const kb = this.options.db.getBase(doc.kbId);
    if (!kb) throw new KnowledgeError("NOT_FOUND", `Knowledge base not found: ${doc.kbId}`);

    const settings = this.options.db.getEngineSettingsInternal();
    const chunkSize = overrides?.chunkSize ?? kb.chunkSize ?? settings.defaultChunkSize;
    const chunkOverlap = overrides?.chunkOverlap ?? kb.chunkOverlap ?? settings.defaultChunkOverlap;
    const ocrConfig = buildOcrConfig(settings);

    try {
      const readingDoc = this.options.db.updateDocumentStatus(docId, { status: "reading", progress: 15 });
      if (readingDoc) this.#emitProgress(readingDoc);

      const blobAbsPath = resolveBlobAbsPath(this.options.blobsDir, doc.blobRelPath);
      const bytes = new Uint8Array(await readFile(blobAbsPath));
      const ext = extname(doc.filename || doc.blobRelPath).toLowerCase();

      let pages: ParsedPage[] = [];
      let totalPages: number | null = null;
      let noTextPages = 0;

      if (isImageKnowledgeFile(ext ? `file${ext}` : doc.filename)) {
        if (!isRemoteVisionOcrConfigured(ocrConfig)) {
          const failedDoc = this.options.db.replaceDocumentIndex(docId, {
            status: "no_text_layer",
            totalPages: 1,
            noTextPages: 1,
            errorMessage: "图片文档需要开启并配置视觉模型 OCR 后才能提取文字。",
            tocNodes: [],
            chunks: [],
          });
          this.#emitProgress(failedDoc);
          return failedDoc;
        }
        const ocrDoc = this.options.db.updateDocumentStatus(docId, { status: "ocr", progress: 35, totalPages: 1 });
        if (ocrDoc) this.#emitProgress(ocrDoc);

        const ocrResult = await runRemoteVisionOcr({
          imageBytes: bytes,
          mimeType: doc.mimeType || inferKnowledgeMimeType(doc.filename),
          config: ocrConfig,
          fetchFn: this.options.ocrFetchFn,
        });
        if (ocrResult.warning) {
          this.options.onOcrWarning?.(docId, ocrResult.warning);
        }
        if (!ocrResult.text) {
          const noTextDoc = this.options.db.replaceDocumentIndex(docId, {
            status: "no_text_layer",
            totalPages: 1,
            noTextPages: 1,
            errorMessage: ocrResult.rejectedAsRefusal
              ? "视觉模型 OCR 返回了拒答内容，已拦截以防止污染索引。"
              : "未从图片中提取到可用文字。",
            tocNodes: [],
            chunks: [],
          });
          this.#emitProgress(noTextDoc);
          return noTextDoc;
        }
        pages = [{ pageNumber: 1, text: ocrResult.text }];
        totalPages = 1;
        noTextPages = 0;
      } else if (ext === ".pdf" || doc.mimeType === "application/pdf") {
        const parsed = await parsePdfBuffer(bytes, {
          pdfjsResourcesDir: this.options.pdfjsResourcesDir,
        });
        pages = [...parsed.pages];
        totalPages = parsed.totalPages;
        noTextPages = parsed.noTextPages;

        if (parsed.noTextPageNumbers.length > 0 && isRemoteVisionOcrConfigured(ocrConfig)) {
          const ocrDoc = this.options.db.updateDocumentStatus(docId, {
            status: "ocr",
            progress: 40,
            totalPages: parsed.totalPages,
            noTextPages: parsed.noTextPages,
          });
          if (ocrDoc) this.#emitProgress(ocrDoc);

          const renderPages = this.options.pdfPageRenderer ?? extractPdfPagesAsPng;
          const renderedPages = await renderPages(bytes, parsed.noTextPageNumbers, {
            pdfjsResourcesDir: this.options.pdfjsResourcesDir,
          });
          let remainingNoText = parsed.noTextPages;
          for (const rendered of renderedPages) {
            const ocrResult = await runRemoteVisionOcr({
              imageBytes: rendered.pngBytes,
              mimeType: "image/png",
              config: ocrConfig,
              fetchFn: this.options.ocrFetchFn,
            });
            if (ocrResult.warning) {
              this.options.onOcrWarning?.(docId, ocrResult.warning);
            }
            if (ocrResult.text) {
              remainingNoText = Math.max(0, remainingNoText - 1);
              const existingIdx = pages.findIndex((p) => p.pageNumber === rendered.pageNumber);
              if (existingIdx >= 0) {
                pages[existingIdx] = { pageNumber: rendered.pageNumber, text: ocrResult.text };
              } else {
                pages.push({ pageNumber: rendered.pageNumber, text: ocrResult.text });
              }
            }
          }
          pages.sort((a, b) => a.pageNumber - b.pageNumber);
          noTextPages = remainingNoText;
        }

        const hasAnyText = pages.some((p) => p.text.trim().length > 0);
        if (!hasAnyText || (parsed.isNoTextLayer && noTextPages === parsed.totalPages)) {
          const updated = this.options.db.replaceDocumentIndex(docId, {
            status: "no_text_layer",
            totalPages,
            noTextPages,
            errorMessage: "未检测到可用文字层（疑似扫描件），可开启视觉模型 OCR 后重新索引。",
            tocNodes: [],
            chunks: [],
          });
          this.#emitProgress(updated);
          return updated;
        }
      } else if (ext === ".docx") {
        const parsed = parseDocxBuffer(bytes);
        pages = parsed.pages;
        totalPages = parsed.totalPages;
      } else if (ext === ".pptx") {
        const parsed = parsePptxBuffer(bytes);
        pages = parsed.pages;
        totalPages = parsed.totalPages;
      } else if (ext === ".xlsx" || ext === ".xlsm") {
        const parsed = parseXlsxBuffer(bytes, {
          maxRowsPerSheet: this.options.maxRowsPerXlsxSheet,
          maxColsPerSheet: this.options.maxColsPerXlsxSheet,
        });
        pages = parsed.pages;
        totalPages = parsed.totalPages;
      } else if (ext === ".xls") {
        throw new KnowledgeError(
          "UNSUPPORTED_FILE_TYPE",
          "Legacy binary .xls format is unsupported; convert to .xlsx.",
        );
      } else {
        const parsed = parsePlainTextBuffer(bytes, doc.filename || ext);
        pages = parsed.pages;
        totalPages = parsed.totalPages;
      }

      const chunkingDoc = this.options.db.updateDocumentStatus(docId, {
        status: "chunking",
        progress: 65,
        totalPages,
        noTextPages,
      });
      if (chunkingDoc) this.#emitProgress(chunkingDoc);

      const chunked = chunkParsedPages(pages, { docId, chunkSize, chunkOverlap });

      let embeddings: Float32Array[] | undefined;
      let embeddingDim: number | null = null;
      if (kb.embeddingMode !== "off" && this.#embedTexts && chunked.chunks.length > 0) {
        const embeddingDoc = this.options.db.updateDocumentStatus(docId, {
          status: "embedding",
          progress: 82,
          totalPages,
          noTextPages,
        });
        if (embeddingDoc) this.#emitProgress(embeddingDoc);

        const textsToEmbed = chunked.chunks.map((chunk) =>
          buildIndexedChunkText(doc.title, chunk.headingPath, chunk.content, chunk.contextPrefix),
        );
        const embedded = await this.#embedTexts(kb, textsToEmbed, settings);
        if (embedded && embedded.vectors.length === chunked.chunks.length) {
          embeddings = embedded.vectors;
          embeddingDim = embedded.dim;
        }
      }

      const readyDoc = this.options.db.replaceDocumentIndex(docId, {
        status: "ready",
        totalPages,
        noTextPages,
        errorMessage: null,
        tocNodes: chunked.tocNodes,
        chunks: chunked.chunks,
        embeddings,
        embeddingDim,
      });
      this.options.onDocumentIndexed?.(readyDoc.kbId, readyDoc.id);
      this.#emitProgress(readyDoc);
      return readyDoc;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failedDoc = this.options.db.updateDocumentStatus(docId, {
        status: "failed",
        progress: 0,
        errorMessage: message.slice(0, 1_800),
      });
      if (failedDoc) {
        this.#emitProgress(failedDoc);
        return failedDoc;
      }
      throw error;
    }
  }

  /** Rebuilds chunks & FTS/vector index from the stored CAS blob without touching external sourcePath. */
  async rebuildDocument(docId: string): Promise<KnowledgeDocument> {
    const doc = this.options.db.getDocument(docId);
    if (!doc) throw new KnowledgeError("NOT_FOUND", `Document not found: ${docId}`);
    if (doc.isDir) return doc;
    const queued = this.options.db.updateDocumentStatus(docId, {
      status: "queued",
      progress: 0,
      errorMessage: null,
    });
    if (queued) this.#emitProgress(queued);
    return this.enqueueDocument(docId);
  }

  /**
   * Refreshes a document from `sourcePath`.
   * - If source is missing on disk, marks `source_status = "source_missing"` without deleting the doc.
   * - If `content_hash` is unchanged and document is already `ready`, skips reindexing.
   * - Otherwise writes new CAS blob, updates DB, GCs unreferenced old blob, and enqueues indexing.
   */
  async refreshDocument(docId: string): Promise<KnowledgeDocument> {
    const doc = this.options.db.getDocument(docId);
    if (!doc) throw new KnowledgeError("NOT_FOUND", `Document not found: ${docId}`);
    if (doc.isDir) return doc;
    if (!doc.sourcePath) {
      return this.rebuildDocument(docId);
    }

    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await readFile(doc.sourcePath));
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
          ? error.code
          : "";
      if (code === "ENOENT") {
        const marked = this.options.db.updateDocumentContentMeta(docId, { sourceStatus: "source_missing" });
        return marked ?? doc;
      }
      throw error;
    }

    const nextHash = sha256Hex(bytes);
    if (nextHash === doc.contentHash && doc.status === "ready") {
      if (doc.sourceStatus !== "ok") {
        const restored = this.options.db.updateDocumentContentMeta(docId, { sourceStatus: "ok" });
        return restored ?? doc;
      }
      return doc;
    }

    const prevBlobRelPath = doc.blobRelPath;
    const stored = await storeBufferToCas(this.options.blobsDir, bytes, doc.filename || doc.sourcePath, {
      statfsFn: this.options.statfsFn,
    });

    const queued = this.options.db.updateDocumentStatus(docId, {
      status: "queued",
      progress: 0,
      errorMessage: null,
      byteSize: stored.byteSize,
      contentHash: stored.contentHash,
      blobRelPath: stored.blobRelPath,
      sourceStatus: "ok",
    });
    if (prevBlobRelPath && prevBlobRelPath !== stored.blobRelPath) {
      await gcUnreferencedBlobs(this.options.db, this.options.blobsDir, [prevBlobRelPath]);
    }
    if (queued) this.#emitProgress(queued);
    return this.enqueueDocument(docId);
  }

  /**
   * Saves an in-app Markdown/TXT note edit. Skips reindexing when `content_hash` (and title) did
   * not change and the document is already `ready`.
   */
  async updateNoteContent(
    docId: string,
    input: { title?: string | undefined; content: string },
  ): Promise<{ document: KnowledgeDocument; skippedReindex: boolean }> {
    const doc = this.options.db.getDocument(docId);
    if (!doc || doc.isDir) throw new KnowledgeError("NOT_FOUND", `Document not found: ${docId}`);

    const bytes = new TextEncoder().encode(input.content);
    const nextHash = sha256Hex(bytes);
    const nextTitle = input.title !== undefined ? input.title.trim() : doc.title;

    if (nextHash === doc.contentHash && nextTitle === doc.title && doc.status === "ready") {
      return { document: doc, skippedReindex: true };
    }

    const prevBlobRelPath = doc.blobRelPath;
    const stored = await storeBufferToCas(this.options.blobsDir, bytes, doc.filename || ".md", {
      statfsFn: this.options.statfsFn,
    });

    const updated = this.options.db.updateDocumentContentMeta(docId, {
      title: nextTitle,
      blobRelPath: stored.blobRelPath,
      contentHash: stored.contentHash,
      byteSize: stored.byteSize,
      userEdited: true,
      status: "queued",
      progress: 0,
      errorMessage: null,
    });
    if (prevBlobRelPath && prevBlobRelPath !== stored.blobRelPath) {
      await gcUnreferencedBlobs(this.options.db, this.options.blobsDir, [prevBlobRelPath]);
    }
    if (updated) this.#emitProgress(updated);
    const indexed = await this.enqueueDocument(docId);
    return { document: indexed, skippedReindex: false };
  }
}
