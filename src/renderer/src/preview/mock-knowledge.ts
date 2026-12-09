import type { KnowledgeDesktopApi } from "@crewbot/contracts/ipc";
import type {
  AclAuditEntry,
  BotKbAcl,
  ChannelKbPolicy,
  KnowledgeBase,
  KnowledgeChunk,
  KnowledgeDocProgressEvent,
  KnowledgeDocument,
  KnowledgeEngineSettings,
  KnowledgeSearchHit,
  KnowledgeTocNode,
  OnnxDownloadProgress,
  OnnxModelPreset,
} from "@crewbot/contracts/knowledge";
import type { KbBuilderEvent, KbBuildProgressEvent, KbExcludedSummary } from "@crewbot/contracts/knowledge-builder";
import { clone } from "./mock-support";

export interface MockKnowledgeOptions {
  bases?: KnowledgeBase[] | undefined;
  documents?: KnowledgeDocument[] | undefined;
  noteTexts?: Record<string, string> | undefined;
  chunks?: Record<string, KnowledgeChunk[]> | undefined;
  toc?: Record<string, KnowledgeTocNode[]> | undefined;
  engineSettings?: Partial<KnowledgeEngineSettings> | undefined;
  botBindings?: BotKbAcl[] | undefined;
  channelPolicies?: ChannelKbPolicy[] | undefined;
  auditLogs?: AclAuditEntry[] | undefined;
  rerankFallbackWarning?: string | null | undefined;
}

const NOW = 1_776_000_000_000;

const DEFAULT_ONNX_PRESETS: OnnxModelPreset[] = [
  {
    id: "BAAI/bge-small-zh-v1.5",
    name: "BGE Small ZH v1.5",
    repoId: "BAAI/bge-small-zh-v1.5",
    modelscopeRepoId: "BAAI/bge-small-zh-v1.5",
    dim: 512,
    maxTokens: 512,
    approxSizeMb: 96,
    license: "MIT",
    recommended: true,
    pooling: "cls",
    queryPrefix: "为这个句子生成表示以用于检索相关文章：",
    passagePrefix: "",
    languages: ["zh", "en"],
    description: "Lightweight Chinese-first ONNX embedding model served from ModelScope CN.",
    installed: true,
  },
  {
    id: "jinaai/jina-embeddings-v2-base-zh",
    name: "Jina Embeddings v2 Base ZH",
    repoId: "jinaai/jina-embeddings-v2-base-zh",
    modelscopeRepoId: "jinaai/jina-embeddings-v2-base-zh",
    dim: 768,
    maxTokens: 2048,
    approxSizeMb: 310,
    license: "Apache-2.0",
    recommended: false,
    pooling: "mean",
    queryPrefix: "",
    passagePrefix: "",
    languages: ["zh", "en"],
    description: "Long-context bilingual Chinese/English embedding model for technical manuals.",
    installed: false,
  },
  {
    id: "intfloat/multilingual-e5-small",
    name: "Multilingual E5 Small",
    repoId: "intfloat/multilingual-e5-small",
    modelscopeRepoId: "intfloat/multilingual-e5-small",
    dim: 384,
    maxTokens: 512,
    approxSizeMb: 120,
    license: "MIT",
    recommended: false,
    pooling: "mean",
    queryPrefix: "query: ",
    passagePrefix: "passage: ",
    languages: ["zh", "en", "ja", "ko"],
    description: "Compact multilingual ONNX embedding model for mixed-language workspaces.",
    installed: false,
  },
];

const DEFAULT_SPEC_MARKDOWN = `# Hybrid RAG Specification

CrewBot indexes workspace documents locally using SQLite FTS5 full-text search combined with optional semantic vector embeddings.

## Indexing Pipeline

Every imported file is copied into content-addressed storage (\`blobs/cas\`) so cross-base moves preserve hashes without duplicating bytes.

### Chunking Strategy

Documents are split into 800-character segments with 120-character overlap while respecting Markdown heading boundaries and PDF page anchors.

## Citation Verification

Assistant replies emit verifiable inline markers that resolve strictly against the active turn's ACL-approved chunks. Unauthorized or fabricated citations are stripped and logged as \`CITE_STRIP\`.
`;

const DEFAULT_CHECKLIST_TEXT = `Release Checklist 2026-Q2
1. Verify SQLite FTS5 + ONNX vector probe latency < 50ms.
2. Confirm ACL CITE_STRIP audit entries capture unauthorized chunk references.
3. Run Playwright E2E and Vitest suites before tagging release.
`;

const DEFAULT_ONBOARDING_MARKDOWN = `# Team Onboarding Guide

Welcome to the Operations & Policies knowledge base.

## Access Policy

External IM groups default to deny-all until an administrator explicitly configures an allowlist.

## Support Escalation

Route security incidents to the host administrator via the Permissions & Audit tab.
`;

function createDefaultBases(): KnowledgeBase[] {
  return [
    {
      id: "kb-engineering",
      name: "Engineering Handbook",
      description: "Architecture specs, hybrid search runbooks, and release checklists.",
      iconName: "book",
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
      iconName: "shield",
      iconUrl: "",
      defaultOpen: false,
      maxDocuments: 500,
      embeddingMode: "local_onnx",
      embeddingModel: "BAAI/bge-small-zh-v1.5",
      embeddingDim: 512,
      chunkSize: 800,
      chunkOverlap: 120,
      docCount: 1,
      createdAt: NOW - 86_400_000 * 3,
      updatedAt: NOW - 7_200_000,
    },
  ];
}

function createDefaultDocuments(): KnowledgeDocument[] {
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
      byteSize: DEFAULT_SPEC_MARKDOWN.length,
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
      byteSize: DEFAULT_CHECKLIST_TEXT.length,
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
    {
      id: "dir-policies",
      kbId: "kb-operations",
      path: "Policies",
      filename: "Policies",
      title: "Policies",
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
      createdAt: NOW - 86_400_000 * 2,
      updatedAt: NOW - 86_400_000 * 2,
    },
    {
      id: "doc-onboarding",
      kbId: "kb-operations",
      path: "Policies/onboarding-guide.md",
      filename: "onboarding-guide.md",
      title: "Team Onboarding Guide",
      isDir: false,
      origin: "user",
      userEdited: false,
      sourceKind: "note",
      sourcePath: null,
      sourceStatus: "ok",
      blobRelPath: "cas/onboarding-guide.md",
      mimeType: "text/markdown",
      contentHash: "hash-onboarding",
      byteSize: DEFAULT_ONBOARDING_MARKDOWN.length,
      totalPages: null,
      noTextPages: 0,
      status: "ready",
      progress: 100,
      chunkCount: 2,
      errorMessage: null,
      createdAt: NOW - 86_400_000 * 2,
      updatedAt: NOW - 7_200_000,
    },
  ];
}

function createDefaultChunks(): Record<string, KnowledgeChunk[]> {
  return {
    "doc-rag-spec": [
      {
        id: "chunk-rag-0",
        kbId: "kb-engineering",
        docId: "doc-rag-spec",
        chunkIndex: 0,
        headingPath: "Hybrid RAG Specification > Indexing Pipeline",
        pageStart: null,
        pageEnd: null,
        bboxJson: null,
        content:
          "Every imported file is copied into content-addressed storage (blobs/cas) so cross-base moves preserve hashes without duplicating bytes.",
        tokenCount: 42,
        hasEmbedding: true,
        createdAt: NOW - 1_800_000,
      },
      {
        id: "chunk-rag-1",
        kbId: "kb-engineering",
        docId: "doc-rag-spec",
        chunkIndex: 1,
        headingPath: "Hybrid RAG Specification > Indexing Pipeline > Chunking Strategy",
        pageStart: null,
        pageEnd: null,
        bboxJson: null,
        content:
          "Documents are split into 800-character segments with 120-character overlap while respecting Markdown heading boundaries and PDF page anchors.",
        tokenCount: 38,
        hasEmbedding: true,
        createdAt: NOW - 1_800_000,
      },
      {
        id: "chunk-rag-2",
        kbId: "kb-engineering",
        docId: "doc-rag-spec",
        chunkIndex: 2,
        headingPath: "Hybrid RAG Specification > Citation Verification",
        pageStart: null,
        pageEnd: null,
        bboxJson: null,
        content:
          "Assistant replies emit verifiable inline markers that resolve strictly against the active turn's ACL-approved chunks. Unauthorized citations are logged as CITE_STRIP.",
        tokenCount: 45,
        hasEmbedding: true,
        createdAt: NOW - 1_800_000,
      },
    ],
    "doc-security-pdf": [
      {
        id: "chunk-sec-0",
        kbId: "kb-engineering",
        docId: "doc-security-pdf",
        chunkIndex: 0,
        headingPath: "Section 2 > External Channel Isolation",
        pageStart: 3,
        pageEnd: 3,
        bboxJson: null,
        content:
          "External IM channels such as Feishu and WeCom operate in deny-all mode by default until an administrator assigns an explicit allowlist of knowledge bases.",
        tokenCount: 44,
        hasEmbedding: true,
        createdAt: NOW - 3_600_000,
      },
      {
        id: "chunk-sec-1",
        kbId: "kb-engineering",
        docId: "doc-security-pdf",
        chunkIndex: 1,
        headingPath: "Section 4 > Content Security Policy",
        pageStart: 7,
        pageEnd: 8,
        bboxJson: null,
        content:
          "The crewbot-knowledge:// scheme streams content-addressed blobs with strict path validation and zero arbitrary filesystem exposure.",
        tokenCount: 36,
        hasEmbedding: true,
        createdAt: NOW - 3_600_000,
      },
    ],
    "doc-checklist": [
      {
        id: "chunk-check-0",
        kbId: "kb-engineering",
        docId: "doc-checklist",
        chunkIndex: 0,
        headingPath: "Release Checklist 2026-Q2",
        pageStart: null,
        pageEnd: null,
        bboxJson: null,
        content: DEFAULT_CHECKLIST_TEXT,
        tokenCount: 52,
        hasEmbedding: true,
        createdAt: NOW - 5_400_000,
      },
    ],
    "doc-onboarding": [
      {
        id: "chunk-onb-0",
        kbId: "kb-operations",
        docId: "doc-onboarding",
        chunkIndex: 0,
        headingPath: "Team Onboarding Guide > Access Policy",
        pageStart: null,
        pageEnd: null,
        bboxJson: null,
        content: "External IM groups default to deny-all until an administrator explicitly configures an allowlist.",
        tokenCount: 28,
        hasEmbedding: true,
        createdAt: NOW - 7_200_000,
      },
      {
        id: "chunk-onb-1",
        kbId: "kb-operations",
        docId: "doc-onboarding",
        chunkIndex: 1,
        headingPath: "Team Onboarding Guide > Support Escalation",
        pageStart: null,
        pageEnd: null,
        bboxJson: null,
        content: "Route security incidents to the host administrator via the Permissions & Audit tab.",
        tokenCount: 24,
        hasEmbedding: true,
        createdAt: NOW - 7_200_000,
      },
    ],
  };
}

function createDefaultToc(): Record<string, KnowledgeTocNode[]> {
  return {
    "doc-rag-spec": [
      {
        id: "toc-rag-1",
        docId: "doc-rag-spec",
        kbId: "kb-engineering",
        parentId: null,
        level: 1,
        title: "Hybrid RAG Specification",
        headingPath: "Hybrid RAG Specification",
        startPage: null,
        endPage: null,
        startChunk: 0,
        endChunk: 2,
        sortOrder: 0,
      },
      {
        id: "toc-rag-2",
        docId: "doc-rag-spec",
        kbId: "kb-engineering",
        parentId: "toc-rag-1",
        level: 2,
        title: "Indexing Pipeline",
        headingPath: "Hybrid RAG Specification > Indexing Pipeline",
        startPage: null,
        endPage: null,
        startChunk: 0,
        endChunk: 1,
        sortOrder: 1,
      },
      {
        id: "toc-rag-3",
        docId: "doc-rag-spec",
        kbId: "kb-engineering",
        parentId: "toc-rag-2",
        level: 3,
        title: "Chunking Strategy",
        headingPath: "Hybrid RAG Specification > Indexing Pipeline > Chunking Strategy",
        startPage: null,
        endPage: null,
        startChunk: 1,
        endChunk: 1,
        sortOrder: 2,
      },
      {
        id: "toc-rag-4",
        docId: "doc-rag-spec",
        kbId: "kb-engineering",
        parentId: "toc-rag-1",
        level: 2,
        title: "Citation Verification",
        headingPath: "Hybrid RAG Specification > Citation Verification",
        startPage: null,
        endPage: null,
        startChunk: 2,
        endChunk: 2,
        sortOrder: 3,
      },
    ],
    "doc-security-pdf": [
      {
        id: "toc-sec-1",
        docId: "doc-security-pdf",
        kbId: "kb-engineering",
        parentId: null,
        level: 1,
        title: "External Channel Isolation",
        headingPath: "Section 2 > External Channel Isolation",
        startPage: 3,
        endPage: 4,
        startChunk: 0,
        endChunk: 0,
        sortOrder: 0,
      },
      {
        id: "toc-sec-2",
        docId: "doc-security-pdf",
        kbId: "kb-engineering",
        parentId: null,
        level: 1,
        title: "Content Security Policy",
        headingPath: "Section 4 > Content Security Policy",
        startPage: 7,
        endPage: 8,
        startChunk: 1,
        endChunk: 1,
        sortOrder: 1,
      },
    ],
  };
}

function emptyExcludedSummary(): KbExcludedSummary {
  const empty = () => ({ count: 0, totalBytes: 0, samples: [] });
  return {
    video: empty(),
    archive: empty(),
    image_ocr_off: empty(),
    oversized: empty(),
    unsupported: empty(),
    symlink: empty(),
    duplicate_hash: empty(),
    blacklisted: empty(),
    unreadable: empty(),
    truncated_cap: empty(),
  };
}

function copySeedArray<T extends object>(items: readonly T[]): T[] {
  return items.map((item) => ({ ...item }));
}

function copySeedRecordOfArrays<T extends object>(record: Readonly<Record<string, readonly T[]>>): [string, T[]][] {
  return Object.entries(record).map(([key, list]) => [key, list.map((item) => ({ ...item }))]);
}

/**
 * Deterministic in-memory `KnowledgeDesktopApi` used by Storybook, preview mode, and renderer tests.
 * Copies caller-provided seed options via plain object/array spreads so reactive proxies (e.g. Storybook SolidJS args)
 * never trigger `structuredClone` `DataCloneError`.
 */
export function createMockKnowledge(options: MockKnowledgeOptions = {}): KnowledgeDesktopApi {
  let bases: KnowledgeBase[] = options.bases ? copySeedArray(options.bases) : createDefaultBases();
  let documents: KnowledgeDocument[] = options.documents ? copySeedArray(options.documents) : createDefaultDocuments();
  const noteTexts = new Map<string, string>(
    Object.entries(
      options.noteTexts
        ? { ...options.noteTexts }
        : {
            "doc-rag-spec": DEFAULT_SPEC_MARKDOWN,
            "doc-checklist": DEFAULT_CHECKLIST_TEXT,
            "doc-onboarding": DEFAULT_ONBOARDING_MARKDOWN,
            "doc-security-pdf": "Security Audit 2026 — extracted text preview.",
          },
    ),
  );
  const chunksByDoc = new Map<string, KnowledgeChunk[]>(
    options.chunks ? copySeedRecordOfArrays(options.chunks) : Object.entries(createDefaultChunks()),
  );
  const tocByDoc = new Map<string, KnowledgeTocNode[]>(
    options.toc ? copySeedRecordOfArrays(options.toc) : Object.entries(createDefaultToc()),
  );

  let engineSettings: KnowledgeEngineSettings = {
    embeddingMode: "local_onnx",
    remoteEmbeddingBaseUrl: "",
    hasRemoteEmbeddingApiKey: false,
    remoteEmbeddingModel: "text-embedding-3-small",
    localOnnxModelId: "BAAI/bge-small-zh-v1.5",
    localOnnxCustomMirrorUrl: "",
    rerankMode: "off",
    rerankBaseUrl: "",
    hasRerankApiKey: false,
    rerankModel: "BAAI/bge-reranker-v2-m3",
    rerankTimeoutMs: 6000,
    ocrMode: "off",
    ocrBaseUrl: "",
    hasOcrApiKey: false,
    ocrModel: "qwen-vl-max",
    ocrTimeoutMs: 15000,
    defaultChunkSize: 800,
    defaultChunkOverlap: 120,
    updatedAt: NOW - 1_200_000,
    ...options.engineSettings,
  };

  let presets = clone(DEFAULT_ONNX_PRESETS);
  let downloadingModelId: string | null = null;
  let botBindings: BotKbAcl[] = options.botBindings
    ? copySeedArray(options.botBindings)
    : [
        {
          botId: "agent-1",
          kbId: "kb-engineering",
          permBits: 1,
          grantedBy: "owner",
          createdAt: NOW - 86_400_000,
        },
      ];
  let channelPolicies: ChannelKbPolicy[] = options.channelPolicies
    ? options.channelPolicies.map((policy) => ({ ...policy, kbIds: [...policy.kbIds] }))
    : [
        {
          channelId: "ch-feishu-eng",
          channelType: "feishu_group",
          displayName: "Feishu · Engineering Support",
          policyMode: "RESTRICT_ALLOWLIST",
          kbIds: ["kb-engineering"],
          updatedAt: NOW - 3_600_000,
        },
        {
          channelId: "ch-wecom-sales",
          channelType: "wecom_group",
          displayName: "WeCom · External Customers",
          policyMode: "DENY_ALL",
          kbIds: [],
          updatedAt: NOW - 7_200_000,
        },
      ];
  let auditLogs: AclAuditEntry[] = options.auditLogs
    ? copySeedArray(options.auditLogs)
    : [
        {
          id: "audit-1",
          eventType: "CITE_STRIP",
          actor: "feishu:ou_9821",
          botId: "agent-1",
          channelId: "ch-wecom-sales",
          kbId: "kb-engineering",
          detailJson: JSON.stringify({ strippedChunkIds: ["chunk-sec-0"], reason: "channel_deny_all" }),
          createdAt: NOW - 900_000,
        },
        {
          id: "audit-2",
          eventType: "DENY_HIT",
          actor: "wecom:wx_4410",
          botId: "agent-1",
          channelId: "ch-wecom-sales",
          kbId: "kb-engineering",
          detailJson: JSON.stringify({ requestedKbIds: ["kb-engineering"] }),
          createdAt: NOW - 1_800_000,
        },
        {
          id: "audit-3",
          eventType: "GRANT",
          actor: "desktop:owner",
          botId: "agent-1",
          channelId: "ch-feishu-eng",
          kbId: "kb-engineering",
          detailJson: JSON.stringify({ kbId: "kb-engineering" }),
          createdAt: NOW - 2_400_000,
        },
      ];

  const docProgressListeners = new Set<(event: KnowledgeDocProgressEvent) => void>();
  const onnxProgressListeners = new Set<(event: OnnxDownloadProgress) => void>();
  const buildProgressListeners = new Set<(event: KbBuildProgressEvent) => void>();
  const builderEventListeners = new Set<(event: KbBuilderEvent) => void>();

  let nextId = 100;
  const makeId = (prefix: string) => `${prefix}-${++nextId}`;

  function syncBaseCounts(): void {
    bases = bases.map((base) => ({
      ...base,
      docCount: documents.filter((doc) => doc.kbId === base.id && !doc.isDir).length,
    }));
  }

  function onnxStatus() {
    return clone({
      runtimeInstalled: true,
      runtimeVersion: "1.21.0",
      activeModelId: engineSettings.localOnnxModelId,
      downloadedModelIds: presets.filter((preset) => preset.installed).map((preset) => preset.id),
      downloadingModelId,
      presets,
    });
  }

  return {
    listBases: async () => clone(bases),
    createBase: async (input) => {
      const now = Date.now();
      const created: KnowledgeBase = {
        id: makeId("kb"),
        name: input.name.trim(),
        description: input.description?.trim() ?? "",
        iconName: input.iconName ?? "book",
        iconUrl: input.iconUrl ?? "",
        defaultOpen: input.defaultOpen ?? false,
        maxDocuments: input.maxDocuments ?? 500,
        embeddingMode: input.embeddingMode ?? engineSettings.embeddingMode,
        embeddingModel:
          input.embeddingModel !== undefined
            ? input.embeddingModel
            : engineSettings.embeddingMode === "local_onnx"
              ? engineSettings.localOnnxModelId
              : engineSettings.embeddingMode === "remote"
                ? engineSettings.remoteEmbeddingModel
                : null,
        embeddingDim: engineSettings.embeddingMode === "off" ? null : 512,
        chunkSize: input.chunkSize ?? engineSettings.defaultChunkSize,
        chunkOverlap: input.chunkOverlap ?? engineSettings.defaultChunkOverlap,
        docCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      bases = [created, ...bases];
      return clone(created);
    },
    updateBase: async (input) => {
      const existing = bases.find((base) => base.id === input.kbId);
      if (!existing) throw new Error(`Knowledge base not found: ${input.kbId}`);
      const updated: KnowledgeBase = {
        ...existing,
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.iconName !== undefined ? { iconName: input.iconName } : {}),
        ...(input.iconUrl !== undefined ? { iconUrl: input.iconUrl } : {}),
        ...(input.defaultOpen !== undefined ? { defaultOpen: input.defaultOpen } : {}),
        ...(input.maxDocuments !== undefined ? { maxDocuments: input.maxDocuments } : {}),
        updatedAt: Date.now(),
      };
      bases = bases.map((base) => (base.id === updated.id ? updated : base));
      return clone(updated);
    },
    deleteBase: async (kbId) => {
      bases = bases.filter((base) => base.id !== kbId);
      documents = documents.filter((doc) => doc.kbId !== kbId);
    },

    listDocuments: async ({ kbId, prefix }) => {
      const normalizedPrefix = prefix?.replace(/^\/+|\/+$/gu, "") ?? "";
      return clone(
        documents.filter((doc) => {
          if (doc.kbId !== kbId) return false;
          if (!normalizedPrefix) return true;
          return doc.path === normalizedPrefix || doc.path.startsWith(`${normalizedPrefix}/`);
        }),
      );
    },
    createFolder: async ({ kbId, path }) => {
      const clean = path.replace(/^\/+|\/+$/gu, "");
      const leaf = clean.split("/").at(-1) ?? clean;
      const now = Date.now();
      const folder: KnowledgeDocument = {
        id: makeId("dir"),
        kbId,
        path: clean,
        filename: leaf,
        title: leaf,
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
        createdAt: now,
        updatedAt: now,
      };
      documents = [...documents, folder];
      return clone(folder);
    },
    pickFiles: async () => ["/mock/docs/quarterly-notes.md"],
    pickDirectory: async () => "/mock/company-docs",
    resolveDroppedPaths: (files) => files.map((file) => `/mock/dropped/${file.name}`),
    importFiles: async ({ kbId, folderPath, filePaths }) => {
      const now = Date.now();
      const created: KnowledgeDocument[] = filePaths.map((raw) => {
        const filename = raw.split(/[/\\]/u).at(-1) ?? "imported.md";
        const path = folderPath ? `${folderPath}/${filename}` : filename;
        const id = makeId("doc");
        noteTexts.set(id, `# ${filename}\n\nImported preview document.`);
        chunksByDoc.set(id, [
          {
            id: makeId("chunk"),
            kbId,
            docId: id,
            chunkIndex: 0,
            headingPath: filename,
            pageStart: null,
            pageEnd: null,
            bboxJson: null,
            content: `Imported content for ${filename}.`,
            tokenCount: 16,
            hasEmbedding: true,
            createdAt: now,
          },
        ]);
        return {
          id,
          kbId,
          path,
          filename,
          title: filename,
          isDir: false,
          origin: "user",
          userEdited: false,
          sourceKind: "upload",
          sourcePath: null,
          sourceStatus: "ok",
          blobRelPath: `cas/${id}`,
          mimeType: filename.endsWith(".pdf") ? "application/pdf" : "text/markdown",
          contentHash: `hash-${id}`,
          byteSize: 1024,
          totalPages: null,
          noTextPages: 0,
          status: "ready",
          progress: 100,
          chunkCount: 1,
          errorMessage: null,
          createdAt: now,
          updatedAt: now,
        };
      });
      documents = [...documents, ...created];
      syncBaseCounts();
      return clone(created);
    },
    importFromLibrary: async ({ kbId, folderPath, relativePaths }) => {
      const now = Date.now();
      const created: KnowledgeDocument[] = relativePaths.map((rel) => {
        const filename = rel.split(/[/\\]/u).at(-1) ?? rel;
        const path = folderPath ? `${folderPath}/${filename}` : filename;
        const id = makeId("doc");
        noteTexts.set(id, `# ${filename}\n\nImported from Library (${rel}).`);
        return {
          id,
          kbId,
          path,
          filename,
          title: filename,
          isDir: false,
          origin: "user",
          userEdited: false,
          sourceKind: "library_ref",
          sourcePath: rel,
          sourceStatus: "ok",
          blobRelPath: `cas/${id}`,
          mimeType: "text/markdown",
          contentHash: `hash-${id}`,
          byteSize: 512,
          totalPages: null,
          noTextPages: 0,
          status: "ready",
          progress: 100,
          chunkCount: 1,
          errorMessage: null,
          createdAt: now,
          updatedAt: now,
        };
      });
      documents = [...documents, ...created];
      syncBaseCounts();
      return clone(created);
    },
    createNote: async ({ kbId, folderPath, title, content, format }) => {
      const now = Date.now();
      const ext = format === "txt" ? "txt" : "md";
      const safeTitle = title.trim();
      const filename = safeTitle.toLowerCase().endsWith(`.${ext}`) ? safeTitle : `${safeTitle}.${ext}`;
      const path = folderPath ? `${folderPath}/${filename}` : filename;
      const id = makeId("doc");
      noteTexts.set(id, content);
      chunksByDoc.set(id, [
        {
          id: makeId("chunk"),
          kbId,
          docId: id,
          chunkIndex: 0,
          headingPath: safeTitle,
          pageStart: null,
          pageEnd: null,
          bboxJson: null,
          content: content.slice(0, 600),
          tokenCount: Math.max(1, Math.round(content.length / 4)),
          hasEmbedding: true,
          createdAt: now,
        },
      ]);
      const doc: KnowledgeDocument = {
        id,
        kbId,
        path,
        filename,
        title: safeTitle,
        isDir: false,
        origin: "user",
        userEdited: true,
        sourceKind: "note",
        sourcePath: null,
        sourceStatus: "ok",
        blobRelPath: `cas/${id}.${ext}`,
        mimeType: ext === "md" ? "text/markdown" : "text/plain",
        contentHash: `hash-${id}`,
        byteSize: content.length,
        totalPages: null,
        noTextPages: 0,
        status: "ready",
        progress: 100,
        chunkCount: 1,
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
      };
      documents = [...documents, doc];
      syncBaseCounts();
      return clone(doc);
    },
    updateNote: async ({ docId, title, content }) => {
      const existing = documents.find((doc) => doc.id === docId);
      if (!existing) throw new Error(`Document not found: ${docId}`);
      noteTexts.set(docId, content);
      const updated: KnowledgeDocument = {
        ...existing,
        ...(title !== undefined ? { title: title.trim() } : {}),
        byteSize: content.length,
        userEdited: true,
        updatedAt: Date.now(),
      };
      documents = documents.map((doc) => (doc.id === docId ? updated : doc));
      return clone(updated);
    },
    moveDocuments: async ({ docIds, targetKbId, targetFolderPath }) => {
      const moved: KnowledgeDocument[] = [];
      const reindexedDocIds: string[] = [];
      const cleanFolder = targetFolderPath.replace(/^\/+|\/+$/gu, "");
      documents = documents.map((doc) => {
        if (!docIds.includes(doc.id)) return doc;
        const leaf = doc.path.split("/").at(-1) ?? doc.filename;
        const nextKbId = targetKbId ?? doc.kbId;
        const nextPath = cleanFolder ? `${cleanFolder}/${leaf}` : leaf;
        const sourceBase = bases.find((base) => base.id === doc.kbId);
        const destBase = bases.find((base) => base.id === nextKbId);
        if (
          nextKbId !== doc.kbId &&
          (sourceBase?.embeddingMode !== destBase?.embeddingMode ||
            sourceBase?.embeddingModel !== destBase?.embeddingModel)
        ) {
          reindexedDocIds.push(doc.id);
        }
        const updated: KnowledgeDocument = {
          ...doc,
          kbId: nextKbId,
          path: nextPath,
          updatedAt: Date.now(),
        };
        moved.push(updated);
        return updated;
      });
      syncBaseCounts();
      return clone({ moved, reindexedDocIds });
    },
    renameDocument: async ({ docId, newName }) => {
      const existing = documents.find((doc) => doc.id === docId);
      if (!existing) throw new Error(`Document not found: ${docId}`);
      const segments = existing.path.split("/");
      segments[segments.length - 1] = newName.trim();
      const updated: KnowledgeDocument = {
        ...existing,
        path: segments.join("/"),
        filename: newName.trim(),
        title: newName.trim(),
        updatedAt: Date.now(),
      };
      documents = documents.map((doc) => (doc.id === docId ? updated : doc));
      return clone(updated);
    },
    deleteDocument: async (docId) => {
      const target = documents.find((doc) => doc.id === docId);
      if (!target) return;
      documents = documents.filter((doc) => {
        if (doc.id === docId) return false;
        if (target.isDir && doc.kbId === target.kbId && doc.path.startsWith(`${target.path}/`)) return false;
        return true;
      });
      syncBaseCounts();
    },
    rebuildDocument: async (docId) => {
      const existing = documents.find((doc) => doc.id === docId);
      if (!existing) throw new Error(`Document not found: ${docId}`);
      const updated: KnowledgeDocument = {
        ...existing,
        status: "ready",
        progress: 100,
        errorMessage: null,
        updatedAt: Date.now(),
      };
      documents = documents.map((doc) => (doc.id === docId ? updated : doc));
      for (const listener of docProgressListeners) {
        listener({
          docId: updated.id,
          kbId: updated.kbId,
          status: updated.status,
          progress: 100,
          chunkCount: updated.chunkCount,
          totalPages: updated.totalPages,
          noTextPages: updated.noTextPages,
          errorMessage: null,
        });
      }
      return clone(updated);
    },
    refreshDocument: async (docId) => {
      const existing = documents.find((doc) => doc.id === docId);
      if (!existing) throw new Error(`Document not found: ${docId}`);
      return clone(existing);
    },
    getDocumentPreview: async (docId) => {
      const doc = documents.find((candidate) => candidate.id === docId);
      if (!doc) throw new Error(`Document not found: ${docId}`);
      const text = noteTexts.get(docId) ?? "";
      return clone({
        docId: doc.id,
        kbId: doc.kbId,
        path: doc.path,
        filename: doc.filename,
        title: doc.title,
        mimeType: doc.mimeType,
        editable: doc.mimeType === "text/markdown" || doc.mimeType === "text/plain",
        text,
        truncated: false,
      });
    },
    listDocumentChunks: async ({ docId, offset = 0, limit = 500 }) => {
      const list = chunksByDoc.get(docId) ?? [];
      return clone(list.slice(offset, offset + limit));
    },
    getDocumentToc: async (docId) => clone(tocByDoc.get(docId) ?? []),
    getDocumentBlobInfo: async (docId) => {
      const doc = documents.find((candidate) => candidate.id === docId);
      if (!doc) throw new Error(`Document not found: ${docId}`);
      return clone({
        docId: doc.id,
        kbId: doc.kbId,
        path: doc.path,
        filename: doc.filename,
        title: doc.title,
        mimeType: doc.mimeType,
        byteSize: doc.byteSize,
        blobRelPath: doc.blobRelPath,
        contentHash: doc.contentHash,
        totalPages: doc.totalPages,
        noTextPages: doc.noTextPages,
        status: doc.status,
      });
    },

    searchTest: async ({ query, kbIds, topK = 8 }) => {
      const q = query.trim().toLowerCase();
      const allowedKbSet = kbIds && kbIds.length > 0 ? new Set(kbIds) : null;
      const baseNameMap = new Map(bases.map((base) => [base.id, base.name]));
      const docMap = new Map(documents.map((doc) => [doc.id, doc]));
      const hits: KnowledgeSearchHit[] = [];

      for (const list of chunksByDoc.values()) {
        for (const chunk of list) {
          if (allowedKbSet && !allowedKbSet.has(chunk.kbId)) continue;
          const doc = docMap.get(chunk.docId);
          if (!doc) continue;
          const hay = `${doc.title} ${chunk.headingPath} ${chunk.content}`.toLowerCase();
          const matched = q.length === 0 || hay.includes(q) || q.split(/\s+/u).some((tok) => tok && hay.includes(tok));
          if (!matched) continue;
          const ftsScore = 0.84;
          const vectorScore = engineSettings.embeddingMode === "off" ? null : 0.91;
          const rrfScore = vectorScore !== null ? 0.031 : 0.016;
          const rerankScore = engineSettings.rerankMode === "remote" ? 0.94 : null;
          hits.push({
            chunkId: chunk.id,
            kbId: chunk.kbId,
            kbName: baseNameMap.get(chunk.kbId) ?? chunk.kbId,
            docId: doc.id,
            docTitle: doc.title,
            docPath: doc.path,
            origin: doc.origin,
            headingPath: chunk.headingPath,
            pageStart: chunk.pageStart,
            pageEnd: chunk.pageEnd,
            score: rerankScore ?? vectorScore ?? ftsScore,
            ftsScore,
            vectorScore,
            rrfScore,
            rerankScore,
            snippet: chunk.content.slice(0, 220),
          });
        }
      }

      return clone({
        query,
        hits: hits.slice(0, topK),
        usedVector: engineSettings.embeddingMode !== "off",
        usedRerank: engineSettings.rerankMode === "remote",
        rerankFallbackWarning: options.rerankFallbackWarning ?? null,
        latencyMs: 22,
      });
    },

    getEngineSettings: async () => clone(engineSettings),
    updateEngineSettings: async (input) => {
      engineSettings = {
        ...engineSettings,
        ...(input.embeddingMode !== undefined ? { embeddingMode: input.embeddingMode } : {}),
        ...(input.remoteEmbeddingBaseUrl !== undefined ? { remoteEmbeddingBaseUrl: input.remoteEmbeddingBaseUrl } : {}),
        ...(input.remoteEmbeddingApiKey !== undefined
          ? { hasRemoteEmbeddingApiKey: Boolean(input.remoteEmbeddingApiKey) }
          : {}),
        ...(input.remoteEmbeddingModel !== undefined ? { remoteEmbeddingModel: input.remoteEmbeddingModel } : {}),
        ...(input.localOnnxModelId !== undefined ? { localOnnxModelId: input.localOnnxModelId } : {}),
        ...(input.localOnnxCustomMirrorUrl !== undefined
          ? { localOnnxCustomMirrorUrl: input.localOnnxCustomMirrorUrl }
          : {}),
        ...(input.rerankMode !== undefined ? { rerankMode: input.rerankMode } : {}),
        ...(input.rerankBaseUrl !== undefined ? { rerankBaseUrl: input.rerankBaseUrl } : {}),
        ...(input.rerankApiKey !== undefined ? { hasRerankApiKey: Boolean(input.rerankApiKey) } : {}),
        ...(input.rerankModel !== undefined ? { rerankModel: input.rerankModel } : {}),
        ...(input.rerankTimeoutMs !== undefined ? { rerankTimeoutMs: input.rerankTimeoutMs } : {}),
        ...(input.ocrMode !== undefined ? { ocrMode: input.ocrMode } : {}),
        ...(input.ocrBaseUrl !== undefined ? { ocrBaseUrl: input.ocrBaseUrl } : {}),
        ...(input.ocrApiKey !== undefined ? { hasOcrApiKey: Boolean(input.ocrApiKey) } : {}),
        ...(input.ocrModel !== undefined ? { ocrModel: input.ocrModel } : {}),
        ...(input.ocrTimeoutMs !== undefined ? { ocrTimeoutMs: input.ocrTimeoutMs } : {}),
        ...(input.defaultChunkSize !== undefined ? { defaultChunkSize: input.defaultChunkSize } : {}),
        ...(input.defaultChunkOverlap !== undefined ? { defaultChunkOverlap: input.defaultChunkOverlap } : {}),
        updatedAt: Date.now(),
      };
      return clone(engineSettings);
    },
    testEmbedding: async (input) => {
      const backend = input?.backend ?? engineSettings.embeddingMode;
      const model =
        input?.model ??
        (backend === "local_onnx" ? engineSettings.localOnnxModelId : engineSettings.remoteEmbeddingModel);
      const preset = presets.find((p) => p.id === model);
      return clone({
        ok: true,
        backend,
        model: backend === "off" ? null : model,
        dim: backend === "off" ? null : (preset?.dim ?? 512),
        latencyMs: 18,
      });
    },
    reindexAll: async (input) => {
      const targets = documents.filter((doc) => !doc.isDir && (!input?.kbId || doc.kbId === input.kbId));
      return clone({
        queuedCount: targets.length,
        docIds: targets.map((doc) => doc.id),
      });
    },

    listOnnxPresets: async () => clone(presets),
    getOnnxStatus: async () => onnxStatus(),
    downloadOnnxModel: async ({ modelId }) => {
      downloadingModelId = modelId;
      for (const listener of onnxProgressListeners) {
        listener({
          modelId,
          stage: "downloading",
          source: "modelscope",
          file: "onnx/model_quantized.onnx",
          downloadedBytes: 50_000_000,
          totalBytes: 100_000_000,
          percent: 50,
          speedBytesPerSec: 12_500_000,
          error: null,
        });
      }
      presets = presets.map((preset) => (preset.id === modelId ? { ...preset, installed: true } : preset));
      downloadingModelId = null;
      for (const listener of onnxProgressListeners) {
        listener({
          modelId,
          stage: "ready",
          source: "modelscope",
          file: "onnx/model_quantized.onnx",
          downloadedBytes: 100_000_000,
          totalBytes: 100_000_000,
          percent: 100,
          speedBytesPerSec: 12_500_000,
          error: null,
        });
      }
      return onnxStatus();
    },
    cancelOnnxDownload: async (modelId) => {
      if (downloadingModelId === modelId) downloadingModelId = null;
    },
    deleteOnnxModel: async (modelId) => {
      presets = presets.map((preset) => (preset.id === modelId ? { ...preset, installed: false } : preset));
    },

    getBotKbs: async (botId) => clone(botBindings.filter((binding) => binding.botId === botId)),
    setBotKbs: async ({ botId, kbIds, permBits = 1, grantedBy = "owner" }) => {
      const now = Date.now();
      botBindings = [
        ...botBindings.filter((binding) => binding.botId !== botId),
        ...kbIds.map((kbId) => ({ botId, kbId, permBits, grantedBy, createdAt: now })),
      ];
      auditLogs = [
        {
          id: makeId("audit"),
          eventType: "GRANT",
          actor: grantedBy,
          botId,
          channelId: null,
          kbId: kbIds[0] ?? null,
          detailJson: JSON.stringify({ botId, kbIds }),
          createdAt: now,
        },
        ...auditLogs,
      ];
      return clone(botBindings.filter((binding) => binding.botId === botId));
    },
    listChannelPolicies: async () => clone(channelPolicies),
    setChannelPolicy: async ({ channelId, channelType, displayName, policyMode, kbIds = [] }) => {
      const now = Date.now();
      const existing = channelPolicies.find((policy) => policy.channelId === channelId);
      const updated: ChannelKbPolicy = {
        channelId,
        channelType,
        displayName: displayName ?? existing?.displayName ?? channelId,
        policyMode,
        kbIds: policyMode === "RESTRICT_ALLOWLIST" ? [...kbIds] : [],
        updatedAt: now,
      };
      channelPolicies = existing
        ? channelPolicies.map((policy) => (policy.channelId === channelId ? updated : policy))
        : [...channelPolicies, updated];
      return clone(updated);
    },
    getKbBindings: async (kbId) =>
      clone({
        kbId,
        bots: botBindings.filter((binding) => binding.kbId === kbId),
        channels: channelPolicies.filter(
          (policy) => policy.policyMode === "RESTRICT_ALLOWLIST" && policy.kbIds.includes(kbId),
        ),
      }),
    revokeKbBinding: async ({ kbId, targetKind, targetId }) => {
      if (targetKind === "bot") {
        botBindings = botBindings.filter((binding) => !(binding.kbId === kbId && binding.botId === targetId));
      } else {
        channelPolicies = channelPolicies.map((policy) =>
          policy.channelId === targetId
            ? { ...policy, kbIds: policy.kbIds.filter((id) => id !== kbId), updatedAt: Date.now() }
            : policy,
        );
      }
      auditLogs = [
        {
          id: makeId("audit"),
          eventType: "REVOKE",
          actor: "owner",
          botId: targetKind === "bot" ? targetId : null,
          channelId: targetKind === "channel" ? targetId : null,
          kbId,
          detailJson: JSON.stringify({ action: "revoke", targetKind, targetId }),
          createdAt: Date.now(),
        },
        ...auditLogs,
      ];
    },
    listAuditLogs: async (input) => {
      const filtered = auditLogs.filter((entry) => {
        if (input?.kbId && entry.kbId !== input.kbId) return false;
        if (input?.eventType && entry.eventType !== input.eventType) return false;
        return true;
      });
      const offset = input?.offset ?? 0;
      const limit = input?.limit ?? 100;
      return clone(filtered.slice(offset, offset + limit));
    },

    builderSend: async ({ sessionId, prompt }) => ({
      sessionId: sessionId ?? makeId("builder-session"),
      reply: `Preview builder received: ${prompt}`,
      plan: null,
      disclosedFileCount: 0,
      zeroExternalDisclosure: true,
      modelLabel: "preview-local",
      totalRedactedCount: 0,
    }),
    builderCancel: async () => ({ cancelled: true }),
    scanSource: async ({ rootPath }) => ({
      scanSessionId: makeId("scan"),
      rootLabel: rootPath,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      truncated: false,
      totalCandidatesSeen: 0,
      admittedCount: 0,
      admittedBytes: 0,
      whitelist: {
        document: [".docx"],
        spreadsheet: [".xlsx"],
        pdf: [".pdf"],
        markdown: [".md"],
        presentation: [".pptx"],
        text: [".txt"],
        image: [],
        ocrEnabled: engineSettings.ocrMode !== "off",
      },
      items: [],
      excludedSummary: emptyExcludedSummary(),
      costEstimate: {
        rawDirBytes: 0,
        filteredBytes: 0,
        netNewDiskBytes: 0,
        freeDiskBytes: 50_000_000_000,
        diskEnough: true,
        over1GbWarning: false,
        estimatedTokensMin: 0,
        estimatedTokensMax: 0,
        estimatedCostCnyRange: [0, 0],
        estimatedDurationSeconds: 0,
        warnings: [],
      },
      dedupSavedBytes: 0,
      draftOrTempCount: 0,
    }),
    inspectEnv: async () => ({
      cloudEmbeddingConfigured: engineSettings.hasRemoteEmbeddingApiKey,
      cloudRerankConfigured: engineSettings.hasRerankApiKey,
      cloudVisionOcrConfigured: engineSettings.hasOcrApiKey,
      localOnnxAvailable: true,
      installedOnnxModels: presets.filter((preset) => preset.installed).map((preset) => preset.id),
      activeModelIsLocal: engineSettings.embeddingMode === "local_onnx",
      scannedPageRatio: 0,
      recommendedEmbeddingMode: "local_onnx",
      recommendedOcrMode: "off",
      recommendedRerankMode: "off",
      reasons: [],
    }),
    applyBuildPlan: async ({ plan }) => {
      const nowIso = new Date().toISOString();
      return {
        run: {
          buildId: makeId("build"),
          scanSessionId: plan.scanSessionId,
          planId: plan.planId,
          targetKbIds: [],
          createdNewKbIds: [],
          status: "completed",
          totalItems: plan.items.length,
          completedItems: plan.items.length,
          failedItems: 0,
          skippedItems: 0,
          errorMessage: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          finishedAt: nowIso,
        },
        items: [],
      };
    },
    getBuildRun: async ({ buildId }) => {
      const nowIso = new Date().toISOString();
      return {
        run: {
          buildId,
          scanSessionId: "scan-preview",
          planId: "plan-preview",
          targetKbIds: [],
          createdNewKbIds: [],
          status: "completed",
          totalItems: 0,
          completedItems: 0,
          failedItems: 0,
          skippedItems: 0,
          errorMessage: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          finishedAt: nowIso,
        },
        items: [],
      };
    },
    resumeBuildRun: async ({ buildId }) => {
      const nowIso = new Date().toISOString();
      return {
        run: {
          buildId,
          scanSessionId: "scan-preview",
          planId: "plan-preview",
          targetKbIds: [],
          createdNewKbIds: [],
          status: "completed",
          totalItems: 0,
          completedItems: 0,
          failedItems: 0,
          skippedItems: 0,
          errorMessage: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          finishedAt: nowIso,
        },
        items: [],
      };
    },
    cancelBuildRun: async ({ buildId }) => {
      const nowIso = new Date().toISOString();
      return {
        buildId,
        scanSessionId: "scan-preview",
        planId: "plan-preview",
        targetKbIds: [],
        createdNewKbIds: [],
        status: "cancelled",
        totalItems: 0,
        completedItems: 0,
        failedItems: 0,
        skippedItems: 0,
        errorMessage: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        finishedAt: nowIso,
      };
    },
    undoBuildRun: async ({ buildId }) => ({
      buildId,
      status: "undone",
      deletedDocCount: 0,
      deletedBaseCount: 0,
      deletedCasCount: 0,
      revertedAclCount: 0,
    }),
    verifyBuild: async ({ kbId, queries }) => ({
      kbId,
      status: "verified",
      results: queries.map((query) => ({
        query,
        isOutOfKb: false,
        notFound: false,
        hitCount: 1,
        topHit: null,
      })),
    }),

    onDocProgress: (listener) => {
      docProgressListeners.add(listener);
      return () => docProgressListeners.delete(listener);
    },
    onOnnxDownloadProgress: (listener) => {
      onnxProgressListeners.add(listener);
      return () => onnxProgressListeners.delete(listener);
    },
    onBuildProgress: (listener) => {
      buildProgressListeners.add(listener);
      return () => buildProgressListeners.delete(listener);
    },
    onBuilderEvent: (listener) => {
      builderEventListeners.add(listener);
      return () => builderEventListeners.delete(listener);
    },
  };
}
