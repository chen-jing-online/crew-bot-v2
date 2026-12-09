import type { KnowledgeBase, KnowledgeDocument } from "@crewbot/contracts/knowledge";
import type {
  KbBuildPlan,
  KbBuildProgressEvent,
  KbBuildRunDetail,
  KbEnvironmentReport,
  KbExcludedSummary,
  KbScanResult,
  KbSmokeVerifyResult,
} from "@crewbot/contracts/knowledge-builder";
import type {
  ArchitectDisclosureSummary,
  ArchitectExternalChannelOption,
  ArchitectStep,
  KnowledgeArchitectCalls,
} from "@crewbot/ui/features/knowledge/architect/architect-types";
import { KnowledgeArchitectBar } from "@crewbot/ui/features/knowledge/architect/KnowledgeArchitectBar";
import { KnowledgeEngineDrawer } from "@crewbot/ui/features/knowledge/KnowledgeEngineDrawer";
import { KnowledgeWorkbench } from "@crewbot/ui/features/knowledge/KnowledgeWorkbench";
import type {
  KnowledgeArchitectSlotContext,
  KnowledgeDeepLinkTarget,
  KnowledgePort,
} from "@crewbot/ui/features/knowledge/knowledge-port";
import { createEffect } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { createKnowledgeArchitectCalls } from "../src/features/knowledge/architect/knowledge-architect-port";
import { createMockKnowledge, type MockKnowledgeOptions } from "../src/preview/mock-knowledge";

const STORY_AGENTS = [
  { id: "agent-1", name: "Alex" },
  { id: "agent-2", name: "Researcher" },
  { id: "agent-3", name: "Security Reviewer" },
] as const;

const STORY_CHANNELS = [
  { id: "ch-desktop-1", name: "Engineering" },
  { id: "ch-desktop-2", name: "Product Releases" },
] as const;

const STORY_EXTERNAL_CHANNELS: readonly ArchitectExternalChannelOption[] = [
  {
    channelId: "ch-feishu-eng",
    channelType: "feishu_group",
    displayName: "Feishu · Engineering Support",
    currentPolicyMode: "DENY_ALL",
    existingKbIds: [],
  },
  {
    channelId: "ch-wecom-sales",
    channelType: "wecom_group",
    displayName: "WeCom · External Customers",
    currentPolicyMode: "DENY_ALL",
    existingKbIds: [],
  },
];

const NOW = 1_776_000_000_000;

function createOverviewSeedBases(): KnowledgeBase[] {
  return [
    {
      id: "kb-engineering",
      name: "Engineering Handbook",
      description: "Architecture specs, hybrid search runbooks, and release checklists.",
      iconName: "code",
      iconUrl: "",
      defaultOpen: true,
      maxDocuments: 500,
      embeddingMode: "local_onnx",
      embeddingModel: "BAAI/bge-small-zh-v1.5",
      embeddingDim: 512,
      chunkSize: 800,
      chunkOverlap: 120,
      docCount: 6,
      createdAt: NOW - 86_400_000 * 7,
      updatedAt: NOW - 3_600_000,
    },
    {
      id: "kb-operations",
      name: "Operations & Policies",
      description: "Onboarding manuals, security checklists, and channel governance rules.",
      iconName: "scale",
      iconUrl: "",
      defaultOpen: false,
      maxDocuments: 500,
      embeddingMode: "local_onnx",
      embeddingModel: "BAAI/bge-small-zh-v1.5",
      embeddingDim: 512,
      chunkSize: 800,
      chunkOverlap: 120,
      docCount: 12,
      createdAt: NOW - 86_400_000 * 3,
      updatedAt: NOW - 7_200_000,
    },
    {
      id: "kb-product",
      name: "Product Release Archive",
      description: "Customer feedback digests, launch retrospectives, and roadmap Q&A.",
      iconName: "sparkles",
      iconUrl: "",
      defaultOpen: false,
      maxDocuments: 500,
      embeddingMode: "remote",
      embeddingModel: "text-embedding-3-small",
      embeddingDim: 1536,
      chunkSize: 800,
      chunkOverlap: 120,
      docCount: 24,
      createdAt: NOW - 86_400_000 * 2,
      updatedAt: NOW - 1_200_000,
    },
  ];
}

function createDeskDocumentsWithStatuses(): KnowledgeDocument[] {
  return [
    {
      id: "dir-arch",
      kbId: "kb-engineering",
      path: "Architecture",
      filename: "Architecture",
      title: "Architecture",
      isDir: true,
      origin: "user",
      userEdited: false,
      sourceKind: "upload",
      sourcePath: null,
      sourceStatus: "ok",
      blobRelPath: "",
      mimeType: "inode/directory",
      contentHash: "",
      byteSize: 0,
      totalPages: null,
      noTextPages: 0,
      status: "ready",
      progress: 100,
      chunkCount: 0,
      errorMessage: null,
      createdAt: NOW - 86_400_000 * 6,
      updatedAt: NOW - 86_400_000 * 6,
    },
    {
      id: "dir-arch-2026",
      kbId: "kb-engineering",
      path: "Architecture/2026",
      filename: "2026",
      title: "2026",
      isDir: true,
      origin: "user",
      userEdited: false,
      sourceKind: "upload",
      sourcePath: null,
      sourceStatus: "ok",
      blobRelPath: "",
      mimeType: "inode/directory",
      contentHash: "",
      byteSize: 0,
      totalPages: null,
      noTextPages: 0,
      status: "ready",
      progress: 100,
      chunkCount: 0,
      errorMessage: null,
      createdAt: NOW - 86_400_000 * 5,
      updatedAt: NOW - 86_400_000 * 5,
    },
    {
      id: "doc-rag-spec",
      kbId: "kb-engineering",
      path: "Architecture/2026/hybrid-rag-spec.md",
      filename: "hybrid-rag-spec.md",
      title: "Hybrid RAG Specification",
      isDir: false,
      origin: "user",
      userEdited: true,
      sourceKind: "note",
      sourcePath: null,
      sourceStatus: "ok",
      blobRelPath: "cas/rag-spec.md",
      mimeType: "text/markdown",
      contentHash: "hash-rag-spec",
      byteSize: 640,
      totalPages: null,
      noTextPages: 0,
      status: "ready",
      progress: 100,
      chunkCount: 3,
      errorMessage: null,
      createdAt: NOW - 86_400_000 * 4,
      updatedAt: NOW - 1_800_000,
    },
    {
      id: "doc-security-pdf",
      kbId: "kb-engineering",
      path: "Architecture/security-audit-2026.pdf",
      filename: "security-audit-2026.pdf",
      title: "Security Audit 2026",
      isDir: false,
      origin: "user",
      userEdited: false,
      sourceKind: "upload",
      sourcePath: null,
      sourceStatus: "ok",
      blobRelPath: "cas/security-audit-2026.pdf",
      mimeType: "application/pdf",
      contentHash: "hash-sec-pdf",
      byteSize: 412_800,
      totalPages: 12,
      noTextPages: 0,
      status: "ready",
      progress: 100,
      chunkCount: 2,
      errorMessage: null,
      createdAt: NOW - 86_400_000 * 3,
      updatedAt: NOW - 3_600_000,
    },
    {
      id: "doc-checklist",
      kbId: "kb-engineering",
      path: "release-checklist.txt",
      filename: "release-checklist.txt",
      title: "Release Checklist",
      isDir: false,
      origin: "user",
      userEdited: false,
      sourceKind: "note",
      sourcePath: null,
      sourceStatus: "ok",
      blobRelPath: "cas/release-checklist.txt",
      mimeType: "text/plain",
      contentHash: "hash-checklist",
      byteSize: 224,
      totalPages: null,
      noTextPages: 0,
      status: "ready",
      progress: 100,
      chunkCount: 1,
      errorMessage: null,
      createdAt: NOW - 86_400_000 * 2,
      updatedAt: NOW - 5_400_000,
    },
    {
      id: "doc-embedding-notes",
      kbId: "kb-engineering",
      path: "vector-benchmark-2026.md",
      filename: "vector-benchmark-2026.md",
      title: "Vector Benchmark 2026",
      isDir: false,
      origin: "user",
      userEdited: false,
      sourceKind: "upload",
      sourcePath: null,
      sourceStatus: "ok",
      blobRelPath: "cas/vector-benchmark.md",
      mimeType: "text/markdown",
      contentHash: "hash-bench",
      byteSize: 89_400,
      totalPages: null,
      noTextPages: 0,
      status: "embedding",
      progress: 64,
      chunkCount: 0,
      errorMessage: null,
      createdAt: NOW - 900_000,
      updatedAt: NOW - 300_000,
    },
    {
      id: "doc-scanned-pdf",
      kbId: "kb-engineering",
      path: "legacy-scan.pdf",
      filename: "legacy-scan.pdf",
      title: "Legacy Hardware Diagram (Scanned)",
      isDir: false,
      origin: "user",
      userEdited: false,
      sourceKind: "upload",
      sourcePath: null,
      sourceStatus: "ok",
      blobRelPath: "cas/legacy-scan.pdf",
      mimeType: "application/pdf",
      contentHash: "hash-scan",
      byteSize: 1_240_000,
      totalPages: 4,
      noTextPages: 4,
      status: "no_text_layer",
      progress: 100,
      chunkCount: 0,
      errorMessage: null,
      createdAt: NOW - 86_400_000,
      updatedAt: NOW - 86_400_000,
    },
    {
      id: "doc-failed-docx",
      kbId: "kb-engineering",
      path: "corrupt-export.docx",
      filename: "corrupt-export.docx",
      title: "Corrupt Export",
      isDir: false,
      origin: "user",
      userEdited: false,
      sourceKind: "upload",
      sourcePath: null,
      sourceStatus: "ok",
      blobRelPath: "cas/corrupt-export.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      contentHash: "hash-corrupt",
      byteSize: 14_200,
      totalPages: null,
      noTextPages: 0,
      status: "failed",
      progress: 100,
      chunkCount: 0,
      errorMessage: "Failed to parse OOXML archive header.",
      createdAt: NOW - 43_200_000,
      updatedAt: NOW - 43_200_000,
    },
  ];
}

function createStoryPort(
  options: MockKnowledgeOptions = {},
  config: { canManage?: boolean; emitVectorizingOnMount?: boolean } = {},
): KnowledgePort {
  const api = createMockKnowledge(options);
  return {
    canManage: config.canManage ?? true,
    listBases: api.listBases,
    createBase: api.createBase,
    updateBase: api.updateBase,
    deleteBase: api.deleteBase,
    listDocuments: api.listDocuments,
    createFolder: api.createFolder,
    pickFiles: api.pickFiles,
    pickDirectory: api.pickDirectory,
    resolveDroppedPaths: api.resolveDroppedPaths,
    importFiles: api.importFiles,
    listLibraryFiles: async () => [
      {
        id: "lib-1",
        agentId: "agent-1",
        agentName: "Alex",
        name: "release-brief.md",
        relativePath: "docs/release-brief.md",
        size: 3240,
        mimeType: "text/markdown",
      },
    ],
    importFromLibrary: api.importFromLibrary,
    createNote: api.createNote,
    updateNote: api.updateNote,
    moveDocuments: api.moveDocuments,
    renameDocument: api.renameDocument,
    deleteDocument: api.deleteDocument,
    rebuildDocument: api.rebuildDocument,
    refreshDocument: api.refreshDocument,
    getDocumentPreview: api.getDocumentPreview,
    listDocumentChunks: api.listDocumentChunks,
    getDocumentToc: api.getDocumentToc,
    getDocumentBlobInfo: api.getDocumentBlobInfo,
    getDocumentBlobUrl: (docId, page) =>
      page
        ? `crewbot-knowledge://doc/${encodeURIComponent(docId)}#page=${page}`
        : `crewbot-knowledge://doc/${encodeURIComponent(docId)}`,
    downloadDocument: async () => undefined,
    searchTest: api.searchTest,
    getEngineSettings: api.getEngineSettings,
    updateEngineSettings: api.updateEngineSettings,
    testEmbedding: api.testEmbedding,
    reindexAll: api.reindexAll,
    listOnnxPresets: api.listOnnxPresets,
    getOnnxStatus: api.getOnnxStatus,
    downloadOnnxModel: api.downloadOnnxModel,
    cancelOnnxDownload: api.cancelOnnxDownload,
    deleteOnnxModel: api.deleteOnnxModel,
    getBotKbs: api.getBotKbs,
    setBotKbs: api.setBotKbs,
    listChannelPolicies: api.listChannelPolicies,
    setChannelPolicy: api.setChannelPolicy,
    getKbBindings: api.getKbBindings,
    revokeKbBinding: api.revokeKbBinding,
    listAuditLogs: api.listAuditLogs,
    builderSend: api.builderSend,
    builderCancel: api.builderCancel,
    scanSource: api.scanSource,
    inspectEnv: (input) => api.inspectEnv(input ?? {}),
    applyBuildPlan: api.applyBuildPlan,
    getBuildRun: api.getBuildRun,
    resumeBuildRun: api.resumeBuildRun,
    cancelBuildRun: api.cancelBuildRun,
    undoBuildRun: api.undoBuildRun,
    verifyBuild: api.verifyBuild,
    onDocProgress: (listener) => {
      const unsub = api.onDocProgress(listener);
      if (config.emitVectorizingOnMount) {
        queueMicrotask(() => {
          listener({
            kbId: "kb-product",
            docId: "doc-vec-1",
            status: "ready",
            progress: 100,
            chunkCount: 12,
            totalPages: null,
            noTextPages: 0,
            errorMessage: null,
          });
          listener({
            kbId: "kb-product",
            docId: "doc-vec-2",
            status: "embedding",
            progress: 58,
            chunkCount: 0,
            totalPages: null,
            noTextPages: 0,
            errorMessage: null,
          });
        });
      }
      return unsub;
    },
    onOnnxDownloadProgress: api.onOnnxDownloadProgress,
    onBuildProgress: api.onBuildProgress,
    onBuilderEvent: api.onBuilderEvent,
  };
}

function makeStoryExcludedSummary(): KbExcludedSummary {
  return {
    video: {
      count: 2,
      totalBytes: 420 * 1024 * 1024,
      samples: [
        { relativePath: "recordings/kickoff-demo.mp4", byteSize: 260 * 1024 * 1024 },
        { relativePath: "recordings/screen-capture.mov", byteSize: 160 * 1024 * 1024 },
      ],
    },
    archive: {
      count: 1,
      totalBytes: 85 * 1024 * 1024,
      samples: [{ relativePath: "backups/2025-export.zip", byteSize: 85 * 1024 * 1024 }],
    },
    image_ocr_off: { count: 0, totalBytes: 0, samples: [] },
    oversized: { count: 0, totalBytes: 0, samples: [] },
    unsupported: { count: 0, totalBytes: 0, samples: [] },
    symlink: { count: 0, totalBytes: 0, samples: [] },
    duplicate_hash: { count: 1, totalBytes: 2 * 1024 * 1024, samples: [] },
    blacklisted: { count: 0, totalBytes: 0, samples: [] },
    unreadable: { count: 0, totalBytes: 0, samples: [] },
    truncated_cap: { count: 0, totalBytes: 0, samples: [] },
  };
}

function makeStoryScan(): KbScanResult {
  return {
    scanSessionId: "scan_wb_01",
    rootLabel: "ProductDocs",
    expiresAt: "2026-12-09T12:00:00Z",
    truncated: false,
    totalCandidatesSeen: 8,
    admittedCount: 4,
    admittedBytes: 18 * 1024 * 1024,
    whitelist: {
      document: [".docx"],
      spreadsheet: [".xlsx"],
      pdf: [".pdf"],
      markdown: [".md"],
      presentation: [".pptx"],
      text: [".txt"],
      image: [".png", ".jpg"],
      ocrEnabled: false,
    },
    excludedSummary: makeStoryExcludedSummary(),
    costEstimate: {
      rawDirBytes: 525 * 1024 * 1024,
      filteredBytes: 18 * 1024 * 1024,
      netNewDiskBytes: 15 * 1024 * 1024,
      freeDiskBytes: 24 * 1024 * 1024 * 1024,
      diskEnough: true,
      over1GbWarning: false,
      estimatedTokensMin: 0,
      estimatedTokensMax: 0,
      estimatedCostCnyRange: [0, 0],
      estimatedDurationSeconds: 18,
      warnings: [],
    },
    dedupSavedBytes: 3 * 1024 * 1024,
    draftOrTempCount: 1,
    items: [
      {
        fileRefId: "fref_wb_01",
        relativePath: "handbook/onboarding.md",
        filename: "onboarding.md",
        ext: ".md",
        byteSize: 4 * 1024 * 1024,
        mtimeMs: NOW,
        sha256: "a".repeat(64),
        isDraftOrTemp: false,
        duplicateOfFileRefId: null,
        suggestedFolder: "handbook",
      },
      {
        fileRefId: "fref_wb_02",
        relativePath: "handbook/architecture-2026.pdf",
        filename: "architecture-2026.pdf",
        ext: ".pdf",
        byteSize: 8 * 1024 * 1024,
        mtimeMs: NOW,
        sha256: "b".repeat(64),
        isDraftOrTemp: false,
        duplicateOfFileRefId: null,
        suggestedFolder: "handbook",
      },
      {
        fileRefId: "fref_wb_03",
        relativePath: "policies/expense-draft.docx",
        filename: "expense-draft.docx",
        ext: ".docx",
        byteSize: 3 * 1024 * 1024,
        mtimeMs: NOW,
        sha256: "c".repeat(64),
        isDraftOrTemp: true,
        duplicateOfFileRefId: null,
        suggestedFolder: "policies",
      },
      {
        fileRefId: "fref_wb_04",
        relativePath: "policies/expense-copy.docx",
        filename: "expense-copy.docx",
        ext: ".docx",
        byteSize: 3 * 1024 * 1024,
        mtimeMs: NOW,
        sha256: "c".repeat(64),
        isDraftOrTemp: false,
        duplicateOfFileRefId: "fref_wb_03",
        suggestedFolder: "policies",
      },
    ],
  };
}

function makeStoryEnv(): KbEnvironmentReport {
  return {
    cloudEmbeddingConfigured: false,
    cloudRerankConfigured: false,
    cloudVisionOcrConfigured: false,
    localOnnxAvailable: true,
    installedOnnxModels: ["BAAI/bge-small-zh-v1.5"],
    activeModelIsLocal: false,
    scannedPageRatio: 0.14,
    recommendedEmbeddingMode: "local_onnx",
    recommendedOcrMode: "off",
    recommendedRerankMode: "off",
    reasons: ["Local ONNX runtime ready"],
  };
}

function makeStoryPlan(): KbBuildPlan {
  return {
    planId: "plan_wb_01",
    scanSessionId: "scan_wb_01",
    summary:
      "Group onboarding and architecture manuals under handbook/, and place expense policy drafts under policies/.",
    bases: [
      {
        refId: "ref_kb_1",
        target: {
          mode: "create",
          name: "Product & Operations KB",
          description: "Internal onboarding handbook, architecture specifications, and finance policies.",
          embeddingMode: "local_onnx",
          chunkSize: 800,
          chunkOverlap: 120,
        },
        mountAgentIds: ["agent-1", "agent-2"],
      },
    ],
    items: [
      {
        fileRefId: "fref_wb_01",
        targetBaseRef: "ref_kb_1",
        folderPath: "handbook",
        title: "onboarding.md",
        exclude: false,
      },
      {
        fileRefId: "fref_wb_02",
        targetBaseRef: "ref_kb_1",
        folderPath: "handbook",
        title: "architecture-2026.pdf",
        exclude: false,
      },
      {
        fileRefId: "fref_wb_03",
        targetBaseRef: "ref_kb_1",
        folderPath: "policies",
        title: "expense-draft.docx",
        exclude: false,
      },
      {
        fileRefId: "fref_wb_04",
        targetBaseRef: "ref_kb_1",
        folderPath: "policies",
        title: "expense-copy.docx",
        exclude: true,
      },
    ],
    recommendedVerifyQueries: [
      "How do new engineers set up dev tools?",
      "Architecture deployment tiers",
      "Expense rules",
    ],
  };
}

function makeStoryBuildDetail(): KbBuildRunDetail {
  return {
    run: {
      buildId: "build_wb_01",
      scanSessionId: "scan_wb_01",
      planId: "plan_wb_01",
      status: "completed_with_errors",
      totalItems: 5,
      completedItems: 3,
      failedItems: 1,
      skippedItems: 0,
      targetKbIds: ["kb-engineering"],
      createdNewKbIds: [],
      errorMessage: null,
      createdAt: "2026-12-09T03:00:00Z",
      updatedAt: "2026-12-09T03:02:00Z",
      finishedAt: "2026-12-09T03:02:00Z",
    },
    items: [
      {
        id: "bi-1",
        buildId: "build_wb_01",
        fileRefId: "fref_wb_01",
        kbId: "kb-engineering",
        targetPath: "handbook/onboarding.md",
        title: "onboarding.md",
        docId: "doc-1",
        blobRelPath: "cas/1",
        action: "create",
        status: "done",
        errorMessage: null,
        updatedAt: "2026-12-09T03:00:20Z",
      },
      {
        id: "bi-2",
        buildId: "build_wb_01",
        fileRefId: "fref_wb_02",
        kbId: "kb-engineering",
        targetPath: "handbook/architecture-2026.pdf",
        title: "architecture-2026.pdf",
        docId: "doc-2",
        blobRelPath: "cas/2",
        action: "create",
        status: "done",
        errorMessage: null,
        updatedAt: "2026-12-09T03:00:40Z",
      },
      {
        id: "bi-3",
        buildId: "build_wb_01",
        fileRefId: "fref_wb_03",
        kbId: "kb-engineering",
        targetPath: "handbook/deploy-runbook.md",
        title: "deploy-runbook.md",
        docId: "doc-3",
        blobRelPath: "cas/3",
        action: "create",
        status: "done",
        errorMessage: null,
        updatedAt: "2026-12-09T03:01:00Z",
      },
      {
        id: "bi-4",
        buildId: "build_wb_01",
        fileRefId: "fref_wb_04",
        kbId: "kb-engineering",
        targetPath: "policies/expense-draft.docx",
        title: "expense-draft.docx",
        docId: null,
        blobRelPath: null,
        action: "create",
        status: "failed",
        errorMessage: "Password-protected document cannot be extracted.",
        updatedAt: "2026-12-09T03:01:30Z",
      },
      {
        id: "bi-5",
        buildId: "build_wb_01",
        fileRefId: "fref_wb_05",
        kbId: "kb-engineering",
        targetPath: "policies/travel-faq.md",
        title: "travel-faq.md",
        docId: null,
        blobRelPath: null,
        action: "create",
        status: "pending",
        errorMessage: null,
        updatedAt: "2026-12-09T03:01:45Z",
      },
    ],
  };
}

function makeStoryVerifyResult(): KbSmokeVerifyResult {
  return {
    kbId: "kb-engineering",
    status: "verified",
    results: [
      {
        query: "How do new engineers set up dev tools?",
        isOutOfKb: false,
        hitCount: 3,
        notFound: false,
        topHit: {
          docId: "doc-rag-spec",
          docTitle: "hybrid-rag-spec.md",
          headingPath: "Indexing Pipeline",
          snippet: "CrewBot indexes workspace documents locally using SQLite FTS5 and ONNX embeddings.",
          score: 0.93,
        },
      },
      {
        query: "Architecture deployment tiers",
        isOutOfKb: false,
        hitCount: 2,
        notFound: false,
        topHit: {
          docId: "doc-security-pdf",
          docTitle: "security-audit-2026.pdf",
          headingPath: "Section 4 · Content Security Policy",
          snippet: "The crewbot-knowledge:// scheme streams content-addressed blobs safely.",
          score: 0.87,
        },
      },
      {
        query: "Release checklist items",
        isOutOfKb: false,
        hitCount: 1,
        notFound: false,
        topHit: {
          docId: "doc-checklist",
          docTitle: "release-checklist.txt",
          headingPath: "Release Checklist 2026-Q2",
          snippet: "Verify SQLite FTS5 + ONNX vector probe latency < 50ms.",
          score: 0.82,
        },
      },
      {
        query: "Antarctic penguin migration census 2098",
        isOutOfKb: true,
        hitCount: 0,
        notFound: true,
        topHit: null,
      },
    ],
  };
}

interface ArchitectSlotPreset {
  step: ArchitectStep;
}

function renderArchitectFromSlot(ctx: KnowledgeArchitectSlotContext, preset?: ArchitectSlotPreset) {
  const calls: KnowledgeArchitectCalls | null = createKnowledgeArchitectCalls(ctx.port);
  if (!calls) return null;

  const disclosure: ArchitectDisclosureSummary = {
    disclosedFileCount: 3,
    zeroExternalDisclosure: false,
    totalRedactedCount: 6,
    modelLabel: "Claude Sonnet 4",
  };

  if (preset?.step === "plan") {
    return (
      <KnowledgeArchitectBar
        calls={calls}
        bases={ctx.bases()}
        selectedBase={ctx.selectedBase()}
        agents={STORY_AGENTS}
        modelSummary={{ provider: "claude", modelId: "claude-sonnet-4", label: "Claude Sonnet 4", isLocal: false }}
        triggerRequest={ctx.triggerRequest()}
        onClearTriggerRequest={ctx.clearTriggerRequest}
        onRefreshBases={ctx.onRefreshBases}
        onRefreshDocuments={ctx.onRefreshDocuments}
        onSelectBase={ctx.onSelectBase}
        onHighlightDoc={ctx.onHighlightDoc}
        onOpenPreview={(docId) => ctx.onOpenPreview(docId)}
        onAddToChat={fn()}
        initialMode="expanded"
        initialStep="plan"
        initialRootPath="D:/Workspace/ProductDocs"
        initialScanResult={makeStoryScan()}
        initialEnvReport={makeStoryEnv()}
        initialDisclosure={disclosure}
        initialPlan={makeStoryPlan()}
        initialExternalChannels={STORY_EXTERNAL_CHANNELS}
      />
    );
  }

  if (preset?.step === "building") {
    const detail = makeStoryBuildDetail();
    const liveProgress: KbBuildProgressEvent = {
      buildId: detail.run.buildId,
      status: detail.run.status,
      completed: detail.run.completedItems,
      failed: detail.run.failedItems,
      total: detail.run.totalItems,
      currentItem: null,
      createdKbId: null,
      createdDocId: null,
    };
    return (
      <KnowledgeArchitectBar
        calls={calls}
        bases={ctx.bases()}
        selectedBase={ctx.selectedBase()}
        agents={STORY_AGENTS}
        modelSummary={{ provider: "claude", modelId: "claude-sonnet-4", label: "Claude Sonnet 4", isLocal: false }}
        triggerRequest={ctx.triggerRequest()}
        onClearTriggerRequest={ctx.clearTriggerRequest}
        onRefreshBases={ctx.onRefreshBases}
        onRefreshDocuments={ctx.onRefreshDocuments}
        onSelectBase={ctx.onSelectBase}
        onHighlightDoc={ctx.onHighlightDoc}
        onOpenPreview={(docId) => ctx.onOpenPreview(docId)}
        onAddToChat={fn()}
        initialMode="expanded"
        initialStep="building"
        initialRootPath="D:/Workspace/ProductDocs"
        initialRunDetail={detail}
        initialLiveProgress={liveProgress}
      />
    );
  }

  if (preset?.step === "verify") {
    return (
      <KnowledgeArchitectBar
        calls={calls}
        bases={ctx.bases()}
        selectedBase={ctx.selectedBase()}
        agents={STORY_AGENTS}
        modelSummary={{ provider: "claude", modelId: "claude-sonnet-4", label: "Claude Sonnet 4", isLocal: false }}
        triggerRequest={ctx.triggerRequest()}
        onClearTriggerRequest={ctx.clearTriggerRequest}
        onRefreshBases={ctx.onRefreshBases}
        onRefreshDocuments={ctx.onRefreshDocuments}
        onSelectBase={ctx.onSelectBase}
        onHighlightDoc={ctx.onHighlightDoc}
        onOpenPreview={(docId) => ctx.onOpenPreview(docId)}
        onAddToChat={fn()}
        initialMode="expanded"
        initialStep="verify"
        initialRootPath="D:/Workspace/ProductDocs"
        initialRunDetail={makeStoryBuildDetail()}
        initialVerifyResult={makeStoryVerifyResult()}
      />
    );
  }

  return (
    <KnowledgeArchitectBar
      calls={calls}
      bases={ctx.bases()}
      selectedBase={ctx.selectedBase()}
      agents={STORY_AGENTS}
      modelSummary={{ provider: "claude", modelId: "claude-sonnet-4", label: "Claude Sonnet 4", isLocal: false }}
      triggerRequest={ctx.triggerRequest()}
      onClearTriggerRequest={ctx.clearTriggerRequest}
      onRefreshBases={ctx.onRefreshBases}
      onRefreshDocuments={ctx.onRefreshDocuments}
      onSelectBase={ctx.onSelectBase}
      onHighlightDoc={ctx.onHighlightDoc}
      onOpenPreview={(docId) => ctx.onOpenPreview(docId)}
      onAddToChat={fn()}
    />
  );
}

interface KnowledgeStoryProps {
  seed?: MockKnowledgeOptions;
  canManage?: boolean;
  emitVectorizingOnMount?: boolean;
  deepLinkTarget?: KnowledgeDeepLinkTarget | null;
  withArchitect?: boolean;
  architectPreset?: ArchitectSlotPreset;
  openEngineDrawer?: boolean;
  autoAction?: "hit-testing" | "acl-audit" | "icon-picker";
  containerWidth?: string;
  containerHeight?: string;
}

function KnowledgeWorkbenchStory(props: KnowledgeStoryProps) {
  let hostRef: HTMLDivElement | undefined;
  const port = createStoryPort(props.seed, {
    canManage: props.canManage ?? true,
    emitVectorizingOnMount: props.emitVectorizingOnMount,
  });

  createEffect(
    () => props.autoAction,
    (action) => {
      if (!action || !hostRef) return;
      let done = false;
      let searchSubmitted = false;

      const tryAdvance = () => {
        if (!hostRef || done) return;
        if (action === "icon-picker") {
          const newBaseBtn = hostRef.querySelector<HTMLButtonElement>("button.kb-slip-new");
          if (newBaseBtn) {
            done = true;
            newBaseBtn.click();
          }
          return;
        }
        if (action === "acl-audit") {
          const tabs = Array.from(hostRef.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
          const aclTab = tabs.find((tab) => /permissions|权限/iu.test(tab.textContent ?? ""));
          if (aclTab && aclTab.getAttribute("aria-selected") !== "true") {
            done = true;
            aclTab.click();
          }
          return;
        }
        if (action === "hit-testing") {
          const tabs = Array.from(hostRef.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
          const hitTab = tabs.find((tab) => /hit testing|检索测试/iu.test(tab.textContent ?? ""));
          if (hitTab && hitTab.getAttribute("aria-selected") !== "true") {
            hitTab.click();
            return;
          }
          const hitInput = hostRef.querySelector<HTMLInputElement>("input.kb-hit-input");
          const submitBtn = hostRef.querySelector<HTMLButtonElement>("button.kb-hit-submit");
          if (hitInput && submitBtn && !searchSubmitted) {
            searchSubmitted = true;
            hitInput.value = "CITE_STRIP";
            hitInput.dispatchEvent(new Event("input", { bubbles: true }));
            done = true;
            queueMicrotask(() => submitBtn.click());
          }
        }
      };

      const observer = new MutationObserver(() => {
        tryAdvance();
      });
      observer.observe(hostRef, { childList: true, subtree: true });
      requestAnimationFrame(tryAdvance);

      return () => observer.disconnect();
    },
  );

  return (
    <div
      ref={hostRef}
      style={{
        height: props.containerHeight ?? "100vh",
        width: props.containerWidth ?? "100%",
        display: "flex",
        "max-width": "100%",
        overflow: "hidden",
      }}
    >
      <KnowledgeWorkbench
        port={port}
        agents={STORY_AGENTS}
        channels={STORY_CHANNELS}
        deepLinkTarget={props.deepLinkTarget ? { ...props.deepLinkTarget } : null}
        onAddToChat={fn()}
        onOpenLink={fn()}
        architectSlot={
          props.withArchitect || props.architectPreset
            ? (ctx) => renderArchitectFromSlot(ctx, props.architectPreset)
            : undefined
        }
      />
      {props.openEngineDrawer ? (
        <KnowledgeEngineDrawer
          open
          port={port}
          hasAnyDocuments
          baseCount={2}
          totalDocCount={7}
          onClose={fn()}
          onReindexed={fn()}
        />
      ) : null}
    </div>
  );
}

const meta = {
  title: "Knowledge/Workbench",
  component: KnowledgeWorkbenchStory,
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof KnowledgeWorkbenchStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Overview: Story = {
  args: {
    seed: { bases: createOverviewSeedBases() },
    emitVectorizingOnMount: true,
    withArchitect: true,
  },
};

export const Empty: Story = {
  args: {
    seed: { bases: [], documents: [] },
    withArchitect: true,
  },
};

export const Desk: Story = {
  args: {
    seed: { documents: createDeskDocumentsWithStatuses() },
    deepLinkTarget: { kbId: "kb-engineering" },
    withArchitect: true,
  },
};

export const Reading: Story = {
  args: {
    seed: { documents: createDeskDocumentsWithStatuses() },
    deepLinkTarget: { kbId: "kb-engineering", docId: "doc-rag-spec", mode: "file" },
    withArchitect: true,
    containerWidth: "1280px",
  },
};

export const HitTesting: Story = {
  args: {
    deepLinkTarget: { kbId: "kb-engineering" },
    autoAction: "hit-testing",
  },
};

export const AclAudit: Story = {
  args: {
    deepLinkTarget: { kbId: "kb-engineering" },
    autoAction: "acl-audit",
  },
};

export const IconPicker: Story = {
  args: {
    seed: { bases: createOverviewSeedBases() },
    autoAction: "icon-picker",
  },
};

export const EngineDrawer: Story = {
  args: {
    seed: { bases: createOverviewSeedBases() },
    openEngineDrawer: true,
  },
};

export const ArchitectPlan: Story = {
  args: {
    seed: { bases: createOverviewSeedBases() },
    architectPreset: { step: "plan" },
  },
};

export const ArchitectBuild: Story = {
  args: {
    seed: { bases: createOverviewSeedBases() },
    architectPreset: { step: "building" },
  },
};

export const ArchitectVerify: Story = {
  args: {
    seed: { bases: createOverviewSeedBases() },
    architectPreset: { step: "verify" },
  },
};

export const Narrow360: Story = {
  args: {
    seed: { documents: createDeskDocumentsWithStatuses() },
    deepLinkTarget: { kbId: "kb-engineering" },
    withArchitect: true,
    containerWidth: "360px",
    containerHeight: "780px",
  },
};
