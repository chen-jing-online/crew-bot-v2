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
  KnowledgeDocProgressEvent,
  KnowledgeDocument,
  KnowledgeDocumentPreview,
  KnowledgeEngineSettings,
  KnowledgeKbBindings,
  KnowledgeSearchTestInput,
  KnowledgeSearchTestResult,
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

/** Deep-link target used when navigating from a chat citation to the Knowledge page. */
export interface KnowledgeDeepLinkTarget {
  kbId?: string | undefined;
  docId?: string | undefined;
  page?: number | undefined;
  chunkId?: string | undefined;
  mode?: "file" | "chunks" | "toc" | undefined;
}

/** One agent summary used for ACL binding labels and Library import grouping. */
export interface KnowledgeAgentOption {
  id: string;
  name: string;
}

/** One desktop channel summary used for ACL policy management. */
export interface KnowledgeChannelOption {
  id: string;
  name: string;
}

/** One file from the server Library that can be imported one-way into a knowledge base. */
export interface KnowledgeLibraryFileOption {
  id: string;
  agentId: string;
  agentName: string;
  name: string;
  relativePath: string;
  size: number;
  mimeType: string;
}

/** Trigger request passed from workbench empty states to the bottom KB Architect Bar slot. */
export interface KnowledgeArchitectTriggerRequest {
  nonce: number;
  preset: "build-folder" | "organize-base";
  kbId?: string | undefined;
}

/** Context handed to the Commit 2 KB Architect Bar slot without coupling workbench internals. */
export interface KnowledgeArchitectSlotContext {
  port: KnowledgePort;
  bases: () => readonly KnowledgeBase[];
  selectedBase: () => KnowledgeBase | null;
  currentFolder: () => string;
  onRefreshBases: () => Promise<void>;
  onRefreshDocuments: (kbId?: string) => Promise<void>;
  onSelectBase: (kbId: string) => void;
  onHighlightDoc: (docId: string) => void;
  onOpenPreview: (docId: string, options?: { page?: number; mode?: "file" | "chunks" | "toc" }) => void;
  triggerRequest: () => KnowledgeArchitectTriggerRequest | null;
  clearTriggerRequest: () => void;
}

/**
 * Platform-agnostic contract for knowledge base operations across Electron desktop,
 * remote WebWorkspace, Mobile PWA, and Storybook/Vitest mocks.
 */
export interface KnowledgePort {
  /** Whether the active host allows write/admin mutations (false for read-only remote members). */
  canManage?: boolean | undefined;

  // --- Knowledge Bases ---
  listBases: () => Promise<KnowledgeBase[]>;
  createBase: (input: CreateKnowledgeBaseInput) => Promise<KnowledgeBase>;
  updateBase: (input: UpdateKnowledgeBaseInput) => Promise<KnowledgeBase>;
  deleteBase: (kbId: string) => Promise<void>;

  // --- Folders & Documents ---
  listDocuments: (input: ListKnowledgeDocumentsInput) => Promise<KnowledgeDocument[]>;
  createFolder: (input: CreateKnowledgeFolderInput) => Promise<KnowledgeDocument>;
  pickFiles?: (() => Promise<string[]>) | undefined;
  pickDirectory?: (() => Promise<string | null>) | undefined;
  resolveDroppedPaths?: ((files: readonly File[]) => string[]) | undefined;
  importFiles?: ((input: ImportKnowledgeFilesInput) => Promise<KnowledgeDocument[]>) | undefined;
  /** Uploads browser `File` objects (used by drag-and-drop or remote HTTP upload). */
  uploadBrowserFiles?:
    | ((input: {
        kbId: string;
        folderPath?: string | null | undefined;
        files: readonly File[];
        onProgress?: (progress: { index: number; total: number; filename: string; percent: number }) => void;
      }) => Promise<KnowledgeDocument[]>)
    | undefined;
  listLibraryFiles?: (() => Promise<KnowledgeLibraryFileOption[]>) | undefined;
  importFromLibrary?: ((input: ImportKnowledgeFromLibraryInput) => Promise<KnowledgeDocument[]>) | undefined;
  createNote: (input: CreateKnowledgeNoteInput) => Promise<KnowledgeDocument>;
  updateNote: (input: UpdateKnowledgeNoteInput) => Promise<KnowledgeDocument>;
  moveDocuments: (input: MoveKnowledgeDocumentsInput) => Promise<MoveKnowledgeDocumentsResult>;
  renameDocument: (input: RenameKnowledgeDocumentInput) => Promise<KnowledgeDocument>;
  deleteDocument: (docId: string) => Promise<void>;
  rebuildDocument: (docId: string) => Promise<KnowledgeDocument>;
  refreshDocument: (docId: string) => Promise<KnowledgeDocument>;
  getDocumentPreview: (docId: string) => Promise<KnowledgeDocumentPreview>;
  listDocumentChunks: (input: ListKnowledgeDocumentChunksInput) => Promise<KnowledgeChunk[]>;
  getDocumentToc: (docId: string) => Promise<KnowledgeTocNode[]>;
  getDocumentBlobInfo: (docId: string) => Promise<KnowledgeBlobInfo>;
  /** Returns a renderable URL for PDF (`#page=N`), image, or spreadsheet bytes, or null if unavailable. */
  getDocumentBlobUrl: (docId: string, page?: number | null) => Promise<string | null> | string | null;
  /** Fetches raw document bytes when a binary previewer (e.g. XLSX) needs an `Uint8Array`. */
  fetchDocumentBytes?: ((docId: string) => Promise<Uint8Array | null>) | undefined;
  /** Saves/downloads the original stored document to the user's device. */
  downloadDocument?: ((docId: string, filename: string) => Promise<void>) | undefined;

  // --- Hybrid Hit-Testing ---
  searchTest: (input: KnowledgeSearchTestInput) => Promise<KnowledgeSearchTestResult>;

  // --- Engine Settings & ONNX ---
  getEngineSettings?: (() => Promise<KnowledgeEngineSettings>) | undefined;
  updateEngineSettings?: ((input: UpdateKnowledgeEngineSettingsInput) => Promise<KnowledgeEngineSettings>) | undefined;
  testEmbedding?: ((input?: TestEmbeddingInput) => Promise<EmbeddingProbeResult>) | undefined;
  reindexAll?: ((input?: ReindexAllInput) => Promise<ReindexAllResult>) | undefined;
  listOnnxPresets?: (() => Promise<OnnxModelPreset[]>) | undefined;
  getOnnxStatus?: (() => Promise<OnnxRuntimeStatus>) | undefined;
  downloadOnnxModel?: ((input: DownloadOnnxModelInput) => Promise<OnnxRuntimeStatus>) | undefined;
  cancelOnnxDownload?: ((modelId: string) => Promise<void>) | undefined;
  deleteOnnxModel?: ((modelId: string) => Promise<void>) | undefined;

  // --- ACL & Audit ---
  getBotKbs?: ((botId: string) => Promise<BotKbAcl[]>) | undefined;
  setBotKbs?: ((input: SetBotKbsInput) => Promise<BotKbAcl[]>) | undefined;
  listChannelPolicies?: (() => Promise<ChannelKbPolicy[]>) | undefined;
  setChannelPolicy?: ((input: SetChannelKbPolicyInput) => Promise<ChannelKbPolicy>) | undefined;
  getKbBindings?: ((kbId: string) => Promise<KnowledgeKbBindings>) | undefined;
  revokeKbBinding?: ((input: RevokeKbBindingInput) => Promise<void>) | undefined;
  listAuditLogs?: ((input?: ListAclAuditLogsInput) => Promise<AclAuditEntry[]>) | undefined;

  // --- AI Knowledge Builder (Commit 2 optional capabilities) ---
  builderSend?: ((input: KbBuilderSendInput) => Promise<KbBuilderSendResult>) | undefined;
  builderCancel?: ((input: KbBuilderCancelInput) => Promise<KbBuilderCancelResult>) | undefined;
  scanSource?: ((input: KbScanSourceInput) => Promise<KbScanResult>) | undefined;
  inspectEnv?: ((input?: KbInspectEnvInput) => Promise<KbEnvironmentReport>) | undefined;
  applyBuildPlan?: ((input: ApplyBuildPlanInput) => Promise<KbBuildRunDetail>) | undefined;
  getBuildRun?: ((input: KbBuildRunIdInput) => Promise<KbBuildRunDetail>) | undefined;
  resumeBuildRun?: ((input: KbBuildRunIdInput) => Promise<KbBuildRunDetail>) | undefined;
  cancelBuildRun?: ((input: KbBuildRunIdInput) => Promise<KbBuildRun>) | undefined;
  undoBuildRun?: ((input: KbBuildRunIdInput) => Promise<KbUndoBuildRunResult>) | undefined;
  verifyBuild?: ((input: KbSmokeVerifyInput) => Promise<KbSmokeVerifyResult>) | undefined;

  // --- Real-time Event Subscriptions ---
  onDocProgress?: ((listener: (event: KnowledgeDocProgressEvent) => void) => () => void) | undefined;
  onOnnxDownloadProgress?: ((listener: (event: OnnxDownloadProgress) => void) => () => void) | undefined;
  onBuildProgress?: ((listener: (event: KbBuildProgressEvent) => void) => () => void) | undefined;
  onBuilderEvent?: ((listener: (event: KbBuilderEvent) => void) => () => void) | undefined;
}
