import { mkdirSync } from "node:fs";
import { readFile, realpath, rm, stat } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import type {
  AclAuditEntry,
  BotKbAcl,
  ChannelKbPolicy,
  CreateKnowledgeBaseInput,
  CreateKnowledgeFolderInput,
  CreateKnowledgeNoteInput,
  DownloadOnnxModelInput,
  EmbeddingProbeResult,
  ImportKnowledgeFilesInput,
  ImportKnowledgeFromLibraryInput,
  KnowledgeBase,
  KnowledgeBlobInfo,
  KnowledgeChunk,
  KnowledgeDocOrigin,
  KnowledgeDocProgressEvent,
  KnowledgeDocument,
  KnowledgeDocumentPreview,
  KnowledgeEngineSettings,
  KnowledgeKbBindings,
  KnowledgeSearchHit,
  KnowledgeSearchTestInput,
  KnowledgeSearchTestResult,
  KnowledgeSourceKind,
  KnowledgeTocNode,
  ListAclAuditLogsInput,
  ListKnowledgeDocumentChunksInput,
  ListKnowledgeDocumentsInput,
  MoveKnowledgeDocumentsInput,
  MoveKnowledgeDocumentsResult,
  OnnxDownloadProgress,
  OnnxModelPreset,
  OnnxRuntimeStatus,
  ReindexAllInput,
  ReindexAllResult,
  RenameKnowledgeDocumentInput,
  RevokeKbBindingInput,
  SetBotKbsInput,
  SetChannelKbPolicyInput,
  TestEmbeddingInput,
  UpdateKnowledgeBaseInput,
  UpdateKnowledgeEngineSettingsInput,
  UpdateKnowledgeNoteInput,
} from "@crewbot/contracts/knowledge";
import { KNOWLEDGE_LIMITS, KNOWLEDGE_MAX_FILE_BYTES } from "@crewbot/contracts/knowledge";
import type {
  ApplyBuildPlanInput,
  KbBuilderCancelInput,
  KbBuilderCancelResult,
  KbBuilderEvent,
  KbBuilderSendInput,
  KbBuilderSendResult,
  KbBuildProgressEvent,
  KbBuildRun,
  KbBuildRunDetail,
  KbBuildRunIdInput,
  KbEnvironmentReport,
  KbInspectEnvInput,
  KbScanResult,
  KbScanSourceInput,
  KbSmokeVerifyInput,
  KbSmokeVerifyResult,
  KbUndoBuildRunResult,
} from "@crewbot/contracts/knowledge-builder";
import { createKnowledgeAgentBridge, type KnowledgeAgentBridge } from "../backend/knowledge/kb-bridge";
import { KbBuildRunner } from "../backend/knowledge/kb-build-runner";
import { type KbBuilderLlmDriver, KbBuilderSessionManager } from "../backend/knowledge/kb-builder-session";
import {
  gcUnreferencedBlobs,
  KnowledgeError,
  resolveBlobAbsPath,
  type StatfsFn,
  sha256Hex,
  storeBufferToCas,
  storeFileToCas,
} from "../backend/knowledge/kb-cas";
import { KbDatabase } from "../backend/knowledge/kb-db";
import { inspectKnowledgeEnvironment } from "../backend/knowledge/kb-environment";
import { KbOnnxManager } from "../backend/knowledge/kb-onnx";
import {
  decodeTextBufferWithFallback,
  EDITABLE_TEXT_EXTENSIONS,
  inferKnowledgeMimeType,
  isImageKnowledgeFile,
  isSupportedKnowledgeFile,
} from "../backend/knowledge/kb-parser-text";
import { joinKbPath, normalizeKbPath } from "../backend/knowledge/kb-relpath";
import { KbScanner } from "../backend/knowledge/kb-scanner";
import type { KbSearchToolRequest } from "../backend/knowledge/kb-tools";
import { type KnowledgeHostFactory, KnowledgeHostSupervisor } from "../backend/knowledge/knowledge-host-supervisor";
import type { ResumePendingResult } from "../backend/knowledge/knowledge-protocol";
import { isPathInside } from "../backend/path-containment";
import { forkKnowledgeHostProcess } from "./knowledge-host-process";

export interface KnowledgeServiceOptions {
  userDataPath: string;
  sharedRoot: string;
  resolveAgentWorkspace: (agentId: string) => { workspacePath: string; additionalFolders: string[] } | null;
  pdfjsResourcesDir?: string | undefined;
  hostFactory?: KnowledgeHostFactory | undefined;
  indexTimeoutMs?: number | undefined;
  statfsFn?: StatfsFn | undefined;
  builderLlm?: KbBuilderLlmDriver | undefined;
  onnxManager?: Pick<KbOnnxManager, "getStatus"> | undefined;
  onDocProgress?: ((event: KnowledgeDocProgressEvent) => void) | undefined;
  onOnnxDownloadProgress?: ((event: OnnxDownloadProgress) => void) | undefined;
  onBuildProgress?: ((event: KbBuildProgressEvent) => void) | undefined;
  onBuilderEvent?: ((event: KbBuilderEvent) => void) | undefined;
}

export interface ImportKnowledgeBufferInput {
  kbId: string;
  folderPath?: string | null | undefined;
  filename: string;
  bytes: Uint8Array;
  origin?: KnowledgeDocOrigin | undefined;
  sourceKind?: KnowledgeSourceKind | undefined;
}

export interface ResolvedDocumentBlobStream {
  doc: KnowledgeDocument;
  absPath: string;
  mimeType: string;
  byteSize: number;
  filename: string;
}

const TEXT_PREVIEW_MIME_PREFIXES = ["text/", "application/json", "application/yaml", "application/xml"];

function sanitizeIndexErrorMessage(error: unknown): string {
  if (error instanceof KnowledgeError) {
    return error.message;
  }
  if (error instanceof Error) {
    if (/timed out/i.test(error.message)) {
      return "Document indexing timed out in isolated worker.";
    }
    if (/exited unexpectedly/i.test(error.message)) {
      return "Document indexing worker terminated unexpectedly.";
    }
  }
  return "Document indexing failed in isolated worker.";
}

function isMissingFileError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

function sanitizeLeafName(raw: string): string {
  const cleaned = raw.replace(/[/\\]/g, "_").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new KnowledgeError("INVALID_INPUT", "Invalid knowledge document filename.");
  }
  return cleaned;
}

function noteFilename(title: string, format: "md" | "txt"): string {
  const safe = sanitizeLeafName(title);
  const ext = extname(safe).toLowerCase();
  if (ext === ".md" || ext === ".markdown" || ext === ".txt") {
    return safe;
  }
  return `${safe}.${format}`;
}

function isEditableDoc(doc: KnowledgeDocument): boolean {
  if (doc.isDir) return false;
  if (doc.sourceKind === "note") return true;
  return EDITABLE_TEXT_EXTENSIONS.has(extname(doc.filename).toLowerCase());
}

function isDirectTextReadableMime(mimeType: string): boolean {
  const lower = mimeType.toLowerCase();
  return TEXT_PREVIEW_MIME_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/**
 * Main-process owner of local knowledge storage (`{userDataPath}/knowledge/`), CAS blob management,
 * ACL snapshots, host supervisor orchestration, and Library import resolution.
 */
export class KnowledgeService {
  readonly kbRoot: string;
  readonly dbPath: string;
  readonly blobsDir: string;
  readonly onnxModelsDir: string;
  readonly onnxRuntimeDir: string;
  readonly db: KbDatabase;
  readonly agentBridge: KnowledgeAgentBridge;
  readonly #supervisor: KnowledgeHostSupervisor;
  readonly #onnxManager: Pick<KbOnnxManager, "getStatus">;
  readonly #scanner: KbScanner;
  readonly #buildRunner: KbBuildRunner;
  readonly #builderSessionManager: KbBuilderSessionManager;
  readonly #pdfjsResourcesDir: string;
  readonly #resolveAgentWorkspace: KnowledgeServiceOptions["resolveAgentWorkspace"];
  readonly #sharedRoot: string;
  readonly #statfsFn: StatfsFn | undefined;
  readonly #docProgressListeners = new Set<(event: KnowledgeDocProgressEvent) => void>();
  readonly #onnxProgressListeners = new Set<(event: OnnxDownloadProgress) => void>();
  readonly #buildProgressListeners = new Set<(event: KbBuildProgressEvent) => void>();
  readonly #builderEventListeners = new Set<(event: KbBuilderEvent) => void>();

  constructor(options: KnowledgeServiceOptions) {
    this.kbRoot = join(options.userDataPath, "knowledge");
    this.dbPath = join(this.kbRoot, "kb.db");
    this.blobsDir = join(this.kbRoot, "blobs");
    this.onnxModelsDir = join(this.kbRoot, "onnx-models");
    this.onnxRuntimeDir = join(this.kbRoot, "onnx-runtime");
    this.#sharedRoot = resolve(options.sharedRoot);
    this.#resolveAgentWorkspace = options.resolveAgentWorkspace;
    this.#statfsFn = options.statfsFn;

    mkdirSync(this.blobsDir, { recursive: true });
    mkdirSync(this.onnxModelsDir, { recursive: true });
    mkdirSync(this.onnxRuntimeDir, { recursive: true });

    this.db = new KbDatabase(this.dbPath);
    // Reset any documents and build runs interrupted by an unexpected process crash before serving queries.
    this.db.resetInterruptedDocuments();
    this.db.markInterruptedBuildRuns();

    if (options.onDocProgress) {
      this.#docProgressListeners.add(options.onDocProgress);
    }
    if (options.onOnnxDownloadProgress) {
      this.#onnxProgressListeners.add(options.onOnnxDownloadProgress);
    }
    if (options.onBuildProgress) {
      this.#buildProgressListeners.add(options.onBuildProgress);
    }
    if (options.onBuilderEvent) {
      this.#builderEventListeners.add(options.onBuilderEvent);
    }

    const emitDocProgress = (event: KnowledgeDocProgressEvent) => {
      for (const listener of this.#docProgressListeners) {
        try {
          listener(event);
        } catch {
          // Ignore UI broadcast errors.
        }
      }
    };

    const emitOnnxProgress = (event: OnnxDownloadProgress) => {
      for (const listener of this.#onnxProgressListeners) {
        try {
          listener(event);
        } catch {
          // Ignore UI broadcast errors.
        }
      }
    };

    const emitBuildProgress = (event: KbBuildProgressEvent) => {
      for (const listener of this.#buildProgressListeners) {
        try {
          listener(event);
        } catch {
          // Ignore UI broadcast errors.
        }
      }
    };

    const emitBuilderEvent = (event: KbBuilderEvent) => {
      for (const listener of this.#builderEventListeners) {
        try {
          listener(event);
        } catch {
          // Ignore UI broadcast errors.
        }
      }
    };

    const resourcesPath =
      "resourcesPath" in process && typeof process.resourcesPath === "string" ? process.resourcesPath : process.cwd();
    const pdfjsResourcesDir = options.pdfjsResourcesDir ?? join(resourcesPath, "pdfjs");
    this.#pdfjsResourcesDir = pdfjsResourcesDir;

    this.#supervisor = new KnowledgeHostSupervisor({
      createHost: options.hostFactory ?? (() => forkKnowledgeHostProcess()),
      initCommand: {
        type: "init",
        dbPath: this.dbPath,
        blobsDir: this.blobsDir,
        onnxModelsDir: this.onnxModelsDir,
        onnxRuntimeDir: this.onnxRuntimeDir,
        pdfjsResourcesDir,
      },
      ...(options.indexTimeoutMs !== undefined ? { defaultTimeoutMs: options.indexTimeoutMs } : {}),
      onDocProgress: emitDocProgress,
      onOnnxDownloadProgress: emitOnnxProgress,
    });

    this.#onnxManager =
      options.onnxManager ??
      new KbOnnxManager({
        onnxModelsDir: this.onnxModelsDir,
        onnxRuntimeDir: this.onnxRuntimeDir,
      });

    this.#scanner = new KbScanner({
      db: this.db,
      blobsDir: this.blobsDir,
      dataDir: this.kbRoot,
      statfsFn: this.#statfsFn,
      pdfjsResourcesDir,
    });

    this.#buildRunner = new KbBuildRunner({
      db: this.db,
      blobsDir: this.blobsDir,
      dataDir: this.kbRoot,
      scanner: this.#scanner,
      indexDocument: (docId) => this.#indexViaSupervisor(docId),
      searchTest: (input) =>
        this.searchTest({
          kbIds: input.kbIds,
          query: input.query,
          topK: input.topK,
        }).then((result) => result.hits),
      emitProgress: emitBuildProgress,
      statfsFn: this.#statfsFn,
    });

    const llmDriver: KbBuilderLlmDriver = options.builderLlm ?? {
      runPrompt: () =>
        Promise.reject(new KnowledgeError("INVALID_INPUT", "AI Knowledge Builder LLM driver is not configured.")),
    };

    this.#builderSessionManager = new KbBuilderSessionManager({
      db: this.db,
      scanner: this.#scanner,
      llmDriver,
      onnxManager: this.#onnxManager,
      pdfjsResourcesDir,
      emitEvent: emitBuilderEvent,
    });

    this.agentBridge = createKnowledgeAgentBridge(this.db, {
      searchFn: (req) => this.#searchViaHost(req),
    });
  }

  onDocProgress(listener: (event: KnowledgeDocProgressEvent) => void): () => void {
    this.#docProgressListeners.add(listener);
    return () => {
      this.#docProgressListeners.delete(listener);
    };
  }

  onOnnxDownloadProgress(listener: (event: OnnxDownloadProgress) => void): () => void {
    this.#onnxProgressListeners.add(listener);
    return () => {
      this.#onnxProgressListeners.delete(listener);
    };
  }

  onBuildProgress(listener: (event: KbBuildProgressEvent) => void): () => void {
    this.#buildProgressListeners.add(listener);
    return () => {
      this.#buildProgressListeners.delete(listener);
    };
  }

  onBuilderEvent(listener: (event: KbBuilderEvent) => void): () => void {
    this.#builderEventListeners.add(listener);
    return () => {
      this.#builderEventListeners.delete(listener);
    };
  }

  /** Resumes any pending/interrupted indexing jobs inside the isolated `knowledge-host`. */
  resumePendingJobs(): Promise<ResumePendingResult> {
    return this.#supervisor.request({ type: "resume-pending" }, 300_000);
  }

  async close(): Promise<void> {
    this.#builderSessionManager.dispose();
    await this.#buildRunner.cancelActiveRuns();
    await this.#supervisor.close();
    this.db.close();
  }

  #searchViaHost(request: KbSearchToolRequest): Promise<KnowledgeSearchHit[]> {
    return this.#supervisor.request({
      type: "search",
      query: request.query,
      kbIds: [...request.kbIds],
      ...(request.docIds ? { docIds: [...request.docIds] } : {}),
      topK: request.topK,
    });
  }

  #emitDocProgress(doc: KnowledgeDocument): void {
    const event: KnowledgeDocProgressEvent = {
      docId: doc.id,
      kbId: doc.kbId,
      status: doc.status,
      progress: doc.progress,
      chunkCount: doc.chunkCount,
      totalPages: doc.totalPages,
      noTextPages: doc.noTextPages,
      errorMessage: doc.errorMessage,
    };
    for (const listener of this.#docProgressListeners) {
      try {
        listener(event);
      } catch {
        // Ignore UI broadcast errors.
      }
    }
  }

  async #indexViaSupervisor(docId: string): Promise<KnowledgeDocument> {
    try {
      await this.#supervisor.request({ type: "index-document", docId });
    } catch (error) {
      const failedDoc = this.db.updateDocumentStatus(docId, {
        status: "failed",
        progress: 100,
        errorMessage: sanitizeIndexErrorMessage(error),
      });
      if (!failedDoc) {
        throw new KnowledgeError("NOT_FOUND", `Document disappeared after indexing failure: ${docId}`);
      }
      this.#emitDocProgress(failedDoc);
      return failedDoc;
    }
    const updated = this.db.getDocument(docId);
    if (!updated) throw new KnowledgeError("NOT_FOUND", `Document disappeared after indexing: ${docId}`);
    return updated;
  }

  #assertSupportedFile(filenameOrPath: string): void {
    const ocrEnabled = this.db.getEngineSettings().ocrMode !== "off";
    if (!isSupportedKnowledgeFile(filenameOrPath, ocrEnabled)) {
      if (isImageKnowledgeFile(filenameOrPath)) {
        throw new KnowledgeError("OCR_DISABLED", "Image documents require Vision OCR to be enabled first.");
      }
      throw new KnowledgeError("UNSUPPORTED_FILE_TYPE", `Unsupported knowledge file type: ${extname(filenameOrPath)}`);
    }
  }

  #isInsideRoot(root: string, candidate: string): boolean {
    const resolvedRoot = resolve(root);
    const resolvedCandidate = resolve(candidate);
    return process.platform === "win32"
      ? isPathInside(resolvedRoot.toLowerCase(), resolvedCandidate.toLowerCase())
      : isPathInside(resolvedRoot, resolvedCandidate);
  }

  #isInsideKbRoot(candidate: string): boolean {
    return this.#isInsideRoot(this.kbRoot, candidate);
  }

  async #isInsideKbRootCanonical(candidate: string): Promise<boolean> {
    if (this.#isInsideKbRoot(candidate)) return true;
    const realKbRoot = await realpath(this.kbRoot).catch(() => resolve(this.kbRoot));
    const realCandidate = await realpath(candidate).catch(() => resolve(candidate));
    return (
      this.#isInsideRoot(realKbRoot, realCandidate) ||
      this.#isInsideRoot(this.kbRoot, realCandidate) ||
      this.#isInsideRoot(realKbRoot, candidate)
    );
  }

  // --- Knowledge Bases ---

  listBases(): KnowledgeBase[] {
    return this.db.listBases();
  }

  createBase(input: CreateKnowledgeBaseInput): KnowledgeBase {
    return this.db.createBase(input);
  }

  updateBase(input: UpdateKnowledgeBaseInput): KnowledgeBase {
    return this.db.updateBase(input);
  }

  async deleteBase(kbId: string): Promise<void> {
    const res = this.db.deleteBase(kbId);
    await gcUnreferencedBlobs(this.db, this.blobsDir, res.removedBlobRelPaths);
    // Clean up any empty legacy `{blobsDir}/{kbId}` directory without touching shared `blobs/cas/`.
    await rm(join(this.blobsDir, kbId), { recursive: true, force: true }).catch(() => undefined);
  }

  // --- Folders & Documents ---

  listDocuments(input: ListKnowledgeDocumentsInput): KnowledgeDocument[] {
    return this.db.listDocuments(input.kbId, input.prefix);
  }

  createFolder(input: CreateKnowledgeFolderInput): KnowledgeDocument {
    return this.db.ensureFolder(input.kbId, input.path);
  }

  async importFiles(input: ImportKnowledgeFilesInput): Promise<KnowledgeDocument[]> {
    const kb = this.db.getBase(input.kbId);
    if (!kb) throw new KnowledgeError("NOT_FOUND", `Knowledge base not found: ${input.kbId}`);

    const created: KnowledgeDocument[] = [];
    for (const rawPath of input.filePaths) {
      const sourceAbs = resolve(rawPath);
      if (this.#isInsideKbRoot(sourceAbs)) {
        throw new KnowledgeError("INVALID_INPUT", "Cannot import internal knowledge storage files.");
      }
      let realSource: string;
      try {
        realSource = await realpath(sourceAbs);
      } catch (error) {
        if (isMissingFileError(error)) {
          throw new KnowledgeError("NOT_FOUND", `Source file not found: ${basename(sourceAbs)}`);
        }
        throw error;
      }
      if (await this.#isInsideKbRootCanonical(realSource)) {
        throw new KnowledgeError("INVALID_INPUT", "Cannot import internal knowledge storage files.");
      }
      const doc = await this.#ingestLocalFile({
        kbId: kb.id,
        folderPath: input.folderPath ?? null,
        sourceKind: "upload",
        sourceAbsPath: realSource,
      });
      created.push(doc);
    }
    return created;
  }

  async importBuffer(input: ImportKnowledgeBufferInput): Promise<KnowledgeDocument> {
    const kb = this.db.getBase(input.kbId);
    if (!kb) throw new KnowledgeError("NOT_FOUND", `Knowledge base not found: ${input.kbId}`);

    const leaf = sanitizeLeafName(input.filename);
    this.#assertSupportedFile(leaf);
    const relPath = joinKbPath(input.folderPath ?? null, leaf);

    const cas = await storeBufferToCas(this.blobsDir, input.bytes, leaf, {
      statfsFn: this.#statfsFn,
    });

    let doc: KnowledgeDocument;
    try {
      doc = this.db.createDocumentRecord({
        kbId: kb.id,
        path: relPath,
        filename: leaf,
        title: leaf,
        origin: input.origin ?? "user",
        sourceKind: input.sourceKind ?? "upload",
        sourcePath: null,
        blobRelPath: cas.blobRelPath,
        mimeType: inferKnowledgeMimeType(leaf),
        byteSize: cas.byteSize,
        contentHash: cas.contentHash,
        status: "queued",
      });
    } catch (error) {
      await gcUnreferencedBlobs(this.db, this.blobsDir, [cas.blobRelPath]).catch(() => undefined);
      throw error;
    }

    this.#emitDocProgress(doc);
    return this.#indexViaSupervisor(doc.id);
  }

  async importFromLibrary(input: ImportKnowledgeFromLibraryInput): Promise<KnowledgeDocument[]> {
    const kb = this.db.getBase(input.kbId);
    if (!kb) throw new KnowledgeError("NOT_FOUND", `Knowledge base not found: ${input.kbId}`);

    const agentRoots = this.#resolveAgentWorkspace(input.agentId);
    if (!agentRoots) throw new KnowledgeError("NOT_FOUND", `Unknown agent: ${input.agentId}`);
    const allowedRoots = [
      resolve(agentRoots.workspacePath),
      this.#sharedRoot,
      ...agentRoots.additionalFolders.map((f) => resolve(f)),
    ];
    const resolvedRoots = await Promise.all(
      allowedRoots.map(async (root) => ({
        lexical: root,
        canonical: await realpath(root).catch(() => root),
      })),
    );

    const created: KnowledgeDocument[] = [];
    for (const relPath of input.relativePaths) {
      let matchedAbs: string | null = null;
      for (const root of resolvedRoots) {
        const candidate = resolve(root.lexical, relPath);
        if (!this.#isInsideRoot(root.lexical, candidate) || this.#isInsideKbRoot(candidate)) continue;
        try {
          const realCandidate = await realpath(candidate);
          if (!this.#isInsideRoot(root.canonical, realCandidate)) continue;
          if (await this.#isInsideKbRootCanonical(realCandidate)) continue;
          const st = await stat(realCandidate);
          if (st.isFile()) {
            matchedAbs = realCandidate;
            break;
          }
        } catch {
          // Try next allowed root.
        }
      }
      if (!matchedAbs) {
        throw new KnowledgeError("NOT_FOUND", `Library file not found or outside allowed agent folders: ${relPath}`);
      }
      const doc = await this.#ingestLocalFile({
        kbId: kb.id,
        folderPath: input.folderPath ?? null,
        sourceKind: "library_ref",
        sourceAbsPath: matchedAbs,
      });
      created.push(doc);
    }
    return created;
  }

  async #ingestLocalFile(params: {
    kbId: string;
    folderPath: string | null;
    sourceKind: "upload" | "library_ref";
    sourceAbsPath: string;
  }): Promise<KnowledgeDocument> {
    const leaf = sanitizeLeafName(basename(params.sourceAbsPath));
    this.#assertSupportedFile(leaf);
    const relPath = joinKbPath(params.folderPath, leaf);

    const cas = await storeFileToCas(this.blobsDir, params.sourceAbsPath, {
      statfsFn: this.#statfsFn,
    });

    let doc: KnowledgeDocument;
    try {
      doc = this.db.createDocumentRecord({
        kbId: params.kbId,
        path: relPath,
        filename: leaf,
        title: leaf,
        sourceKind: params.sourceKind,
        sourcePath: params.sourceAbsPath,
        blobRelPath: cas.blobRelPath,
        mimeType: inferKnowledgeMimeType(leaf),
        byteSize: cas.byteSize,
        contentHash: cas.contentHash,
        status: "queued",
      });
    } catch (error) {
      await gcUnreferencedBlobs(this.db, this.blobsDir, [cas.blobRelPath]).catch(() => undefined);
      throw error;
    }

    this.#emitDocProgress(doc);
    return this.#indexViaSupervisor(doc.id);
  }

  async createNote(input: CreateKnowledgeNoteInput): Promise<KnowledgeDocument> {
    const kb = this.db.getBase(input.kbId);
    if (!kb) throw new KnowledgeError("NOT_FOUND", `Knowledge base not found: ${input.kbId}`);

    const format = input.format ?? "md";
    const filename = noteFilename(input.title, format);
    const relPath = joinKbPath(input.folderPath ?? null, filename);
    const bytes = new TextEncoder().encode(input.content);
    const cas = await storeBufferToCas(this.blobsDir, bytes, filename, {
      statfsFn: this.#statfsFn,
    });

    let doc: KnowledgeDocument;
    try {
      doc = this.db.createDocumentRecord({
        kbId: kb.id,
        path: relPath,
        filename,
        title: input.title.trim(),
        origin: input.origin ?? "user",
        userEdited: input.origin !== "generated",
        sourceKind: "note",
        sourcePath: null,
        blobRelPath: cas.blobRelPath,
        mimeType: format === "txt" ? "text/plain" : "text/markdown",
        byteSize: cas.byteSize,
        contentHash: cas.contentHash,
        status: "queued",
      });
    } catch (error) {
      await gcUnreferencedBlobs(this.db, this.blobsDir, [cas.blobRelPath]).catch(() => undefined);
      throw error;
    }

    this.#emitDocProgress(doc);
    return this.#indexViaSupervisor(doc.id);
  }

  async updateNote(input: UpdateKnowledgeNoteInput): Promise<KnowledgeDocument> {
    let existing = this.db.getDocument(input.docId);
    if (!existing || existing.isDir) {
      throw new KnowledgeError("NOT_FOUND", `Document not found: ${input.docId}`);
    }
    if (!isEditableDoc(existing)) {
      throw new KnowledgeError("INVALID_INPUT", "Only Markdown and plain-text notes can be edited in place.");
    }

    const trimmedTitle = input.title?.trim();
    if (trimmedTitle && trimmedTitle !== existing.title) {
      existing = this.db.renameDocument(existing.id, trimmedTitle);
    }

    const bytes = new TextEncoder().encode(input.content);
    const nextHash = sha256Hex(bytes);

    // KB-1 rule: if note content hash did not change and document is already ready, skip reindex.
    if (nextHash === existing.contentHash && existing.status === "ready") {
      if (!existing.userEdited) {
        const marked = this.db.updateDocumentContentMeta(existing.id, { userEdited: true });
        return marked ?? existing;
      }
      return existing;
    }

    const previousBlobRelPath = existing.blobRelPath;
    const cas = await storeBufferToCas(this.blobsDir, bytes, existing.filename, {
      statfsFn: this.#statfsFn,
    });

    const queued = this.db.updateDocumentContentMeta(existing.id, {
      blobRelPath: cas.blobRelPath,
      contentHash: cas.contentHash,
      byteSize: cas.byteSize,
      userEdited: true,
      status: "queued",
      progress: 0,
      errorMessage: null,
    });
    if (!queued) {
      await gcUnreferencedBlobs(this.db, this.blobsDir, [cas.blobRelPath]).catch(() => undefined);
      throw new KnowledgeError("NOT_FOUND", `Document disappeared during note update: ${existing.id}`);
    }

    if (previousBlobRelPath && previousBlobRelPath !== cas.blobRelPath) {
      await gcUnreferencedBlobs(this.db, this.blobsDir, [previousBlobRelPath]).catch(() => undefined);
    }

    this.#emitDocProgress(queued);
    return this.#indexViaSupervisor(existing.id);
  }

  async moveDocuments(input: MoveKnowledgeDocumentsInput): Promise<MoveKnowledgeDocumentsResult> {
    const res = this.db.moveDocuments(input);
    for (const docId of res.reindexedDocIds) {
      await this.#indexViaSupervisor(docId);
    }
    const refreshedMoved = res.moved.map((item) => this.db.getDocument(item.id) ?? item);
    return {
      moved: refreshedMoved,
      reindexedDocIds: res.reindexedDocIds,
    };
  }

  renameDocument(input: RenameKnowledgeDocumentInput): KnowledgeDocument {
    return this.db.renameDocument(input.docId, input.newName);
  }

  async deleteDocument(docId: string): Promise<void> {
    const res = this.db.deleteDocument(docId);
    await gcUnreferencedBlobs(this.db, this.blobsDir, res.removedBlobRelPaths);
  }

  async rebuildDocument(docId: string): Promise<KnowledgeDocument> {
    const existing = this.db.getDocument(docId);
    if (!existing || existing.isDir) {
      throw new KnowledgeError("NOT_FOUND", `Document not found: ${docId}`);
    }
    const queued = this.db.updateDocumentStatus(docId, { status: "queued", progress: 0, errorMessage: null });
    if (queued) this.#emitDocProgress(queued);
    return this.#indexViaSupervisor(docId);
  }

  async refreshDocument(docId: string): Promise<KnowledgeDocument> {
    const existing = this.db.getDocument(docId);
    if (!existing || existing.isDir) {
      throw new KnowledgeError("NOT_FOUND", `Document not found: ${docId}`);
    }
    if (!existing.sourcePath) {
      return this.rebuildDocument(docId);
    }

    let realSourcePath: string;
    let fileStat: Awaited<ReturnType<typeof stat>>;
    try {
      realSourcePath = await realpath(existing.sourcePath);
      fileStat = await stat(realSourcePath);
    } catch (error) {
      if (isMissingFileError(error)) {
        const missingDoc = this.db.updateDocumentContentMeta(docId, { sourceStatus: "source_missing" });
        return missingDoc ?? existing;
      }
      throw error;
    }

    if (await this.#isInsideKbRootCanonical(realSourcePath)) {
      throw new KnowledgeError("INVALID_INPUT", "Cannot refresh from internal knowledge storage files.");
    }
    if (!fileStat.isFile()) {
      const missingDoc = this.db.updateDocumentContentMeta(docId, { sourceStatus: "source_missing" });
      return missingDoc ?? existing;
    }
    if (fileStat.size > KNOWLEDGE_MAX_FILE_BYTES) {
      throw new KnowledgeError(
        "FILE_TOO_LARGE",
        `Knowledge document exceeds the ${Math.round(KNOWLEDGE_MAX_FILE_BYTES / (1024 * 1024))} MB limit.`,
      );
    }

    let rawBytes: Buffer;
    try {
      rawBytes = await readFile(realSourcePath);
    } catch (error) {
      if (isMissingFileError(error)) {
        const missingDoc = this.db.updateDocumentContentMeta(docId, { sourceStatus: "source_missing" });
        return missingDoc ?? existing;
      }
      throw error;
    }

    const bytes = new Uint8Array(rawBytes);
    const nextHash = sha256Hex(bytes);
    if (nextHash === existing.contentHash && existing.status === "ready") {
      if (existing.sourceStatus !== "ok") {
        const restored = this.db.updateDocumentContentMeta(docId, { sourceStatus: "ok" });
        return restored ?? existing;
      }
      return existing;
    }

    const previousBlobRelPath = existing.blobRelPath;
    const cas = await storeBufferToCas(this.blobsDir, bytes, existing.filename, {
      statfsFn: this.#statfsFn,
    });

    const queued = this.db.updateDocumentContentMeta(docId, {
      blobRelPath: cas.blobRelPath,
      contentHash: cas.contentHash,
      byteSize: cas.byteSize,
      sourceStatus: "ok",
      status: "queued",
      progress: 0,
      errorMessage: null,
    });
    if (!queued) {
      await gcUnreferencedBlobs(this.db, this.blobsDir, [cas.blobRelPath]).catch(() => undefined);
      throw new KnowledgeError("NOT_FOUND", `Document disappeared during refresh: ${docId}`);
    }

    if (previousBlobRelPath && previousBlobRelPath !== cas.blobRelPath) {
      await gcUnreferencedBlobs(this.db, this.blobsDir, [previousBlobRelPath]).catch(() => undefined);
    }

    this.#emitDocProgress(queued);
    return this.#indexViaSupervisor(docId);
  }

  async getDocumentPreview(docId: string): Promise<KnowledgeDocumentPreview> {
    const doc = this.db.getDocument(docId);
    if (!doc || doc.isDir) {
      throw new KnowledgeError("NOT_FOUND", `Document not found: ${docId}`);
    }

    const editable = isEditableDoc(doc);
    const maxChars = KNOWLEDGE_LIMITS.previewChars;
    let rawText = "";

    if ((editable || isDirectTextReadableMime(doc.mimeType)) && doc.blobRelPath) {
      try {
        const absPath = resolveBlobAbsPath(this.blobsDir, doc.blobRelPath);
        const raw = await readFile(absPath);
        rawText = decodeTextBufferWithFallback(new Uint8Array(raw));
      } catch {
        rawText = "";
      }
    }

    if (!rawText) {
      const chunks = this.db.listDocumentChunks(doc.id, 0, 500);
      rawText = chunks.map((chunk) => chunk.content).join("\n\n");
    }

    const truncated = rawText.length > maxChars;
    const text = truncated ? rawText.slice(0, maxChars) : rawText;

    return {
      docId: doc.id,
      kbId: doc.kbId,
      path: normalizeKbPath(doc.path),
      filename: doc.filename,
      title: doc.title,
      mimeType: doc.mimeType,
      editable,
      text,
      truncated,
    };
  }

  resolveDocumentBlobForStream(docId: string): ResolvedDocumentBlobStream {
    const doc = this.db.getDocument(docId);
    if (!doc || doc.isDir || !doc.blobRelPath) {
      throw new KnowledgeError("NOT_FOUND", `Document blob not found: ${docId}`);
    }
    const absPath = resolveBlobAbsPath(this.blobsDir, doc.blobRelPath);
    return {
      doc,
      absPath,
      mimeType: doc.mimeType,
      byteSize: doc.byteSize,
      filename: doc.filename,
    };
  }

  listDocumentChunks(input: ListKnowledgeDocumentChunksInput): KnowledgeChunk[] {
    return this.db.listDocumentChunks(input.docId, input.offset ?? 0, input.limit ?? 500);
  }

  getDocumentToc(docId: string): KnowledgeTocNode[] {
    return this.db.getDocumentToc(docId);
  }

  getDocumentBlobInfo(docId: string): KnowledgeBlobInfo {
    const info = this.db.getDocumentBlobInfo(docId);
    if (!info) throw new KnowledgeError("NOT_FOUND", `Document not found: ${docId}`);
    return info;
  }

  // --- Hybrid Search Test, Engine Settings & ONNX ---

  searchTest(input: KnowledgeSearchTestInput): Promise<KnowledgeSearchTestResult> {
    const targetKbs = input.kbIds && input.kbIds.length > 0 ? input.kbIds : this.db.listBases().map((b) => b.id);
    return this.#supervisor.request({
      type: "test-search",
      query: input.query,
      kbIds: targetKbs,
      ...(input.docIds ? { docIds: input.docIds } : {}),
      topK: input.topK ?? 10,
    });
  }

  getEngineSettings(): KnowledgeEngineSettings {
    return this.db.getEngineSettings();
  }

  updateEngineSettings(input: UpdateKnowledgeEngineSettingsInput): KnowledgeEngineSettings {
    return this.db.updateEngineSettings(input);
  }

  testEmbedding(input?: TestEmbeddingInput): Promise<EmbeddingProbeResult> {
    return this.#supervisor.request({ type: "test-embedding", ...(input ? { input } : {}) }, 60_000);
  }

  reindexAll(input?: ReindexAllInput): Promise<ReindexAllResult> {
    return this.#supervisor.request(
      {
        type: "reindex-all",
        ...(input?.kbId !== undefined ? { kbId: input.kbId } : {}),
        ...(input?.embeddingMode !== undefined ? { embeddingMode: input.embeddingMode } : {}),
        ...(input?.embeddingModel !== undefined ? { embeddingModel: input.embeddingModel } : {}),
      },
      300_000,
    );
  }

  listOnnxPresets(): Promise<OnnxModelPreset[]> {
    return this.#supervisor.request({ type: "list-onnx-presets" }, 30_000);
  }

  getOnnxStatus(): Promise<OnnxRuntimeStatus> {
    return this.#supervisor.request({ type: "onnx-status" }, 30_000);
  }

  downloadOnnxModel(input: DownloadOnnxModelInput): Promise<OnnxRuntimeStatus> {
    return this.#supervisor.request(
      {
        type: "download-onnx-model",
        modelId: input.modelId,
        ...(input.customMirrorUrl !== undefined ? { customMirrorUrl: input.customMirrorUrl } : {}),
      },
      600_000,
    );
  }

  async cancelOnnxDownload(modelId: string): Promise<void> {
    await this.#supervisor.request({ type: "cancel-onnx-download", modelId }, 30_000);
  }

  async deleteOnnxModel(modelId: string): Promise<void> {
    await this.#supervisor.request({ type: "delete-onnx-model", modelId }, 30_000);
  }

  // --- ACL & Audit ---

  getBotKbs(botId: string): BotKbAcl[] {
    return this.db.getBotKbs(botId);
  }

  setBotKbs(input: SetBotKbsInput): BotKbAcl[] {
    return this.db.setBotKbs({
      botId: input.botId,
      kbIds: input.kbIds,
      permBits: input.permBits,
      grantedBy: input.grantedBy,
      actor: "user",
    });
  }

  listChannelPolicies(): ChannelKbPolicy[] {
    return this.db.listChannelPolicies();
  }

  setChannelPolicy(input: SetChannelKbPolicyInput): ChannelKbPolicy {
    return this.db.setChannelPolicy({ ...input, actor: "user" });
  }

  getKbBindings(kbId: string): KnowledgeKbBindings {
    return this.db.getKbBindings(kbId);
  }

  revokeKbBinding(input: RevokeKbBindingInput): void {
    this.db.revokeKbBinding({ ...input, actor: "user" });
  }

  listAuditLogs(input?: ListAclAuditLogsInput): AclAuditEntry[] {
    return this.db.listAuditLogs(input);
  }

  // --- AI Knowledge Builder (KB-1.5) ---

  scanSource(input: KbScanSourceInput): Promise<KbScanResult> {
    return this.#scanner.scanSource(input);
  }

  inspectEnvironment(input?: KbInspectEnvInput): Promise<KbEnvironmentReport> {
    return inspectKnowledgeEnvironment({
      db: this.db,
      onnxManager: this.#onnxManager,
      scanSessionId: input?.scanSessionId,
      pdfjsResourcesDir: this.#pdfjsResourcesDir,
    });
  }

  builderSend(input: KbBuilderSendInput): Promise<KbBuilderSendResult> {
    return this.#builderSessionManager.sendTurn(input);
  }

  builderCancel(input: KbBuilderCancelInput): KbBuilderCancelResult {
    return this.#builderSessionManager.cancelTurn(input.sessionId);
  }

  applyBuildPlan(input: ApplyBuildPlanInput): Promise<KbBuildRunDetail> {
    return this.#buildRunner.applyBuildPlan(input);
  }

  getBuildRun(input: KbBuildRunIdInput): KbBuildRunDetail {
    return this.#buildRunner.getBuildRun(input.buildId);
  }

  resumeBuildRun(input: KbBuildRunIdInput): Promise<KbBuildRunDetail> {
    return this.#buildRunner.resumeBuildRun(input.buildId);
  }

  cancelBuildRun(input: KbBuildRunIdInput): KbBuildRun {
    return this.#buildRunner.cancelBuildRun(input.buildId);
  }

  undoBuildRun(input: KbBuildRunIdInput): Promise<KbUndoBuildRunResult> {
    return this.#buildRunner.undoBuildRun(input.buildId);
  }

  verifyBuild(input: KbSmokeVerifyInput): Promise<KbSmokeVerifyResult> {
    return this.#buildRunner.verifyKnowledgeBuild(input.kbId, input.queries);
  }
}
