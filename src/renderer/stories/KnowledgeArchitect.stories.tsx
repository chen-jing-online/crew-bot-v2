import type { ChannelKbPolicy, KnowledgeBase } from "@crewbot/contracts/knowledge";
import type {
  KbBuildPlan,
  KbBuildProgressEvent,
  KbBuildRunDetail,
  KbEnvironmentReport,
  KbExcludedSummary,
  KbScanResult,
  KbSmokeVerifyResult,
} from "@crewbot/contracts/knowledge-builder";
import {
  ARCHITECT_OVER_1GB_BYTES,
  type ArchitectDisclosureSummary,
  type ArchitectDrawerMode,
  type ArchitectExternalChannelOption,
  type ArchitectStep,
  type ArchitectToolTraceItem,
  type KnowledgeArchitectCalls,
} from "@crewbot/ui/features/knowledge/architect/architect-types";
import { KnowledgeArchitectBar } from "@crewbot/ui/features/knowledge/architect/KnowledgeArchitectBar";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const STORY_AGENTS = [
  { id: "agent-1", name: "Alex" },
  { id: "agent-2", name: "Researcher" },
  { id: "agent-3", name: "Operations Helper" },
] as const;

const PRIMARY_STORY_BASE: KnowledgeBase = {
  id: "kb-existing-1",
  name: "Engineering Handbook",
  description: "Architecture decisions, deployment playbooks, and onboarding notes.",
  iconName: "book-open",
  iconUrl: "",
  defaultOpen: true,
  maxDocuments: 100,
  embeddingMode: "local_onnx",
  embeddingModel: "bge-small-zh-v1.5",
  embeddingDim: 512,
  chunkSize: 800,
  chunkOverlap: 120,
  docCount: 18,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
};

const STORY_BASES: readonly KnowledgeBase[] = [PRIMARY_STORY_BASE];

const STORY_EXTERNAL_CHANNELS: readonly ArchitectExternalChannelOption[] = [
  {
    channelId: "ch-feishu-ops",
    channelType: "feishu_group",
    displayName: "Customer Support (Feishu)",
    currentPolicyMode: "DENY_ALL",
    existingKbIds: [],
  },
  {
    channelId: "ch-ding-sales",
    channelType: "dingtalk_group",
    displayName: "Field Sales (DingTalk)",
    currentPolicyMode: "DENY_ALL",
    existingKbIds: [],
  },
];

function makeExcludedSummary(): KbExcludedSummary {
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
    image_ocr_off: {
      count: 4,
      totalBytes: 12 * 1024 * 1024,
      samples: [{ relativePath: "assets/whiteboard-photo.png", byteSize: 4 * 1024 * 1024 }],
    },
    oversized: {
      count: 1,
      totalBytes: 74 * 1024 * 1024,
      samples: [{ relativePath: "raw/full-catalog-print.pdf", byteSize: 74 * 1024 * 1024 }],
    },
    unsupported: { count: 0, totalBytes: 0, samples: [] },
    symlink: { count: 0, totalBytes: 0, samples: [] },
    duplicate_hash: { count: 1, totalBytes: 2 * 1024 * 1024, samples: [] },
    blacklisted: { count: 0, totalBytes: 0, samples: [] },
    unreadable: { count: 0, totalBytes: 0, samples: [] },
    truncated_cap: { count: 0, totalBytes: 0, samples: [] },
  };
}

function makeNormalScan(): KbScanResult {
  return {
    scanSessionId: "scan_story_01",
    rootLabel: "ProductDocs",
    expiresAt: "2026-12-08T12:00:00Z",
    truncated: false,
    totalCandidatesSeen: 13,
    admittedCount: 4,
    admittedBytes: 18 * 1024 * 1024,
    whitelist: {
      document: [".docx"],
      spreadsheet: [".xlsx"],
      pdf: [".pdf"],
      markdown: [".md"],
      presentation: [".pptx"],
      text: [".txt"],
      image: [".png", ".jpg", ".webp"],
      ocrEnabled: false,
    },
    excludedSummary: makeExcludedSummary(),
    costEstimate: {
      rawDirBytes: 611 * 1024 * 1024,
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
        fileRefId: "fref_story001",
        relativePath: "handbook/onboarding.md",
        filename: "onboarding.md",
        ext: ".md",
        byteSize: 4 * 1024 * 1024,
        mtimeMs: 1_700_000_000_000,
        sha256: "a".repeat(64),
        isDraftOrTemp: false,
        duplicateOfFileRefId: null,
        suggestedFolder: "handbook",
      },
      {
        fileRefId: "fref_story002",
        relativePath: "handbook/architecture-2026.pdf",
        filename: "architecture-2026.pdf",
        ext: ".pdf",
        byteSize: 8 * 1024 * 1024,
        mtimeMs: 1_700_000_000_000,
        sha256: "b".repeat(64),
        isDraftOrTemp: false,
        duplicateOfFileRefId: null,
        suggestedFolder: "handbook",
      },
      {
        fileRefId: "fref_story003",
        relativePath: "policies/expense-draft.docx",
        filename: "expense-draft.docx",
        ext: ".docx",
        byteSize: 3 * 1024 * 1024,
        mtimeMs: 1_700_000_000_000,
        sha256: "c".repeat(64),
        isDraftOrTemp: true,
        duplicateOfFileRefId: null,
        suggestedFolder: "policies",
      },
      {
        fileRefId: "fref_story004",
        relativePath: "policies/expense-copy.docx",
        filename: "expense-copy.docx",
        ext: ".docx",
        byteSize: 3 * 1024 * 1024,
        mtimeMs: 1_700_000_000_000,
        sha256: "c".repeat(64),
        isDraftOrTemp: false,
        duplicateOfFileRefId: "fref_story003",
        suggestedFolder: "policies",
      },
    ],
  };
}

function makeTightDiskScan(): KbScanResult {
  const largeSize = ARCHITECT_OVER_1GB_BYTES + 180 * 1024 * 1024;
  return {
    ...makeNormalScan(),
    scanSessionId: "scan_story_tight",
    admittedCount: 2,
    admittedBytes: largeSize + 8 * 1024 * 1024,
    costEstimate: {
      rawDirBytes: largeSize + 300 * 1024 * 1024,
      filteredBytes: largeSize + 8 * 1024 * 1024,
      netNewDiskBytes: largeSize + 8 * 1024 * 1024,
      freeDiskBytes: ARCHITECT_OVER_1GB_BYTES + 240 * 1024 * 1024,
      diskEnough: false,
      over1GbWarning: true,
      estimatedTokensMin: 0,
      estimatedTokensMax: 0,
      estimatedCostCnyRange: [0, 0],
      estimatedDurationSeconds: 95,
      warnings: [],
    },
    dedupSavedBytes: 0,
    draftOrTempCount: 0,
    items: [
      {
        fileRefId: "fref_huge0001",
        relativePath: "archive/legacy-manuals-bundle.pdf",
        filename: "legacy-manuals-bundle.pdf",
        ext: ".pdf",
        byteSize: largeSize,
        mtimeMs: 1_700_000_000_000,
        sha256: "d".repeat(64),
        isDraftOrTemp: false,
        duplicateOfFileRefId: null,
        suggestedFolder: "archive",
      },
      {
        fileRefId: "fref_small002",
        relativePath: "guides/quickstart.md",
        filename: "quickstart.md",
        ext: ".md",
        byteSize: 8 * 1024 * 1024,
        mtimeMs: 1_700_000_000_000,
        sha256: "e".repeat(64),
        isDraftOrTemp: false,
        duplicateOfFileRefId: null,
        suggestedFolder: "guides",
      },
    ],
  };
}

function makeEnvReport(): KbEnvironmentReport {
  return {
    cloudEmbeddingConfigured: false,
    cloudRerankConfigured: false,
    cloudVisionOcrConfigured: false,
    localOnnxAvailable: true,
    installedOnnxModels: ["bge-small-zh-v1.5"],
    activeModelIsLocal: false,
    scannedPageRatio: 0.18,
    recommendedEmbeddingMode: "local_onnx",
    recommendedOcrMode: "off",
    recommendedRerankMode: "off",
    reasons: ["Local ONNX runtime ready"],
  };
}

function makeNormalPlan(): KbBuildPlan {
  return {
    planId: "plan_story_01",
    scanSessionId: "scan_story_01",
    summary: "Group onboarding and architecture manuals under handbook/, and move reimbursement guides to policies/.",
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
        fileRefId: "fref_story001",
        targetBaseRef: "ref_kb_1",
        folderPath: "handbook",
        title: "onboarding.md",
        exclude: false,
      },
      {
        fileRefId: "fref_story002",
        targetBaseRef: "ref_kb_1",
        folderPath: "handbook",
        title: "architecture-2026.pdf",
        exclude: false,
      },
      {
        fileRefId: "fref_story003",
        targetBaseRef: "ref_kb_1",
        folderPath: "policies",
        title: "expense-draft.docx",
        exclude: false,
      },
      {
        fileRefId: "fref_story004",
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

function makeTightDiskPlan(): KbBuildPlan {
  return {
    ...makeNormalPlan(),
    planId: "plan_story_tight",
    scanSessionId: "scan_story_tight",
    items: [
      {
        fileRefId: "fref_huge0001",
        targetBaseRef: "ref_kb_1",
        folderPath: "archive",
        title: "legacy-manuals-bundle.pdf",
        exclude: false,
      },
      {
        fileRefId: "fref_small002",
        targetBaseRef: "ref_kb_1",
        folderPath: "guides",
        title: "quickstart.md",
        exclude: false,
      },
    ],
  };
}

function makePartialFailureRun(): KbBuildRunDetail {
  return {
    run: {
      buildId: "build_story_01",
      scanSessionId: "scan_story_01",
      planId: "plan_story_01",
      status: "completed_with_errors",
      totalItems: 5,
      completedItems: 3,
      failedItems: 1,
      skippedItems: 0,
      targetKbIds: ["kb-existing-1"],
      createdNewKbIds: [],
      errorMessage: null,
      createdAt: "2026-12-08T10:02:00Z",
      updatedAt: "2026-12-08T10:03:00Z",
      finishedAt: "2026-12-08T10:03:00Z",
    },
    items: [
      {
        id: "bi-1",
        buildId: "build_story_01",
        fileRefId: "fref_story001",
        kbId: "kb-existing-1",
        targetPath: "handbook/onboarding.md",
        title: "onboarding.md",
        docId: "doc-1",
        blobRelPath: "blobs/aa.md",
        action: "create",
        status: "done",
        errorMessage: null,
        updatedAt: "2026-12-08T10:02:10Z",
      },
      {
        id: "bi-2",
        buildId: "build_story_01",
        fileRefId: "fref_story002",
        kbId: "kb-existing-1",
        targetPath: "handbook/architecture-2026.pdf",
        title: "architecture-2026.pdf",
        docId: "doc-2",
        blobRelPath: "blobs/bb.pdf",
        action: "create",
        status: "done",
        errorMessage: null,
        updatedAt: "2026-12-08T10:02:20Z",
      },
      {
        id: "bi-3",
        buildId: "build_story_01",
        fileRefId: "fref_story003",
        kbId: "kb-existing-1",
        targetPath: "handbook/deploy-checklist.md",
        title: "deploy-checklist.md",
        docId: "doc-3",
        blobRelPath: "blobs/cc.md",
        action: "create",
        status: "done",
        errorMessage: null,
        updatedAt: "2026-12-08T10:02:40Z",
      },
      {
        id: "bi-4",
        buildId: "build_story_01",
        fileRefId: "fref_story004",
        kbId: "kb-existing-1",
        targetPath: "policies/expense-draft.docx",
        title: "expense-draft.docx",
        docId: null,
        blobRelPath: null,
        action: "create",
        status: "failed",
        errorMessage: "File is password-protected and could not be extracted.",
        updatedAt: "2026-12-08T10:02:58Z",
      },
      {
        id: "bi-5",
        buildId: "build_story_01",
        fileRefId: "fref_story005",
        kbId: "kb-existing-1",
        targetPath: "policies/travel-faq.md",
        title: "travel-faq.md",
        docId: null,
        blobRelPath: null,
        action: "create",
        status: "pending",
        errorMessage: null,
        updatedAt: "2026-12-08T10:02:59Z",
      },
    ],
  };
}

function makeSmokeVerify(): KbSmokeVerifyResult {
  return {
    kbId: "kb-existing-1",
    status: "verified",
    results: [
      {
        query: "How do new engineers set up dev tools?",
        isOutOfKb: false,
        hitCount: 3,
        notFound: false,
        topHit: {
          docId: "doc-1",
          docTitle: "onboarding.md",
          headingPath: "Local Environment Setup",
          snippet: "Install Bun 1.3+, clone the workspace, and run bun install followed by bun run typecheck.",
          score: 0.93,
        },
      },
      {
        query: "Architecture deployment tiers",
        isOutOfKb: false,
        hitCount: 2,
        notFound: false,
        topHit: {
          docId: "doc-2",
          docTitle: "architecture-2026.pdf",
          headingPath: "Section 3 · Runtime Topology",
          snippet:
            "The local SQLite CAS store isolates blobs from source folders and serves hybrid FTS5 + ONNX queries.",
          score: 0.87,
        },
      },
      {
        query: "Expense submission deadline",
        isOutOfKb: false,
        hitCount: 1,
        notFound: false,
        topHit: {
          docId: "doc-3",
          docTitle: "expense-policy.md",
          headingPath: "Reimbursement Window",
          snippet: "Attach itemized PDF receipts within 14 calendar days of trip completion.",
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

function createStoryCalls(): KnowledgeArchitectCalls {
  const policies: ChannelKbPolicy[] = STORY_EXTERNAL_CHANNELS.map((ch) => ({
    channelId: ch.channelId,
    channelType: ch.channelType,
    displayName: ch.displayName,
    policyMode: ch.currentPolicyMode,
    kbIds: [...ch.existingKbIds],
    updatedAt: 1_700_000_000_000,
  }));

  return {
    pickDirectory: async () => "D:/Workspace/ProductDocs",
    pickFiles: async () => ["D:/Workspace/ProductDocs/handbook/onboarding.md"],
    resolveDroppedPaths: () => ["D:/Workspace/ProductDocs"],
    scanSource: async () => makeNormalScan(),
    inspectEnv: async () => makeEnvReport(),
    builderSend: async () => ({
      sessionId: "story-sess-1",
      reply: "Plan drafted",
      plan: makeNormalPlan(),
      disclosedFileCount: 3,
      zeroExternalDisclosure: false,
      totalRedactedCount: 6,
      modelLabel: "Claude Sonnet 4",
    }),
    builderCancel: async () => ({ cancelled: true }),
    applyBuildPlan: async () => makePartialFailureRun(),
    getBuildRun: async () => makePartialFailureRun(),
    resumeBuildRun: async () => makePartialFailureRun(),
    cancelBuildRun: async () => ({ ...makePartialFailureRun().run, status: "cancelled" }),
    undoBuildRun: async ({ buildId }) => ({
      buildId,
      status: "undone",
      deletedDocCount: 3,
      deletedBaseCount: 0,
      deletedCasCount: 3,
      revertedAclCount: 1,
    }),
    verifyBuild: async () => makeSmokeVerify(),
    updateBaseDefaultOpen: async (_kbId, defaultOpen) => ({ ...PRIMARY_STORY_BASE, defaultOpen }),
    listChannelPolicies: async () => policies,
    onBuilderEvent: () => () => undefined,
    onBuildProgress: () => () => undefined,
  };
}

type StoryVariant =
  | "collapsed"
  | "collapsed-plan-ready"
  | "collapsed-interrupted"
  | "minimized-building"
  | "step1-scan"
  | "step2-plan"
  | "step2-disk-block"
  | "step3-partial-failure"
  | "step4-verify";

interface ArchitectStoryProps {
  variant: StoryVariant;
}

function KnowledgeArchitectStory(props: ArchitectStoryProps) {
  const calls = createStoryCalls();

  const config = (): {
    mode: ArchitectDrawerMode;
    step: ArchitectStep;
    rootPath?: string;
    scanResult?: KbScanResult | null;
    envReport?: KbEnvironmentReport | null;
    toolTrace?: readonly ArchitectToolTraceItem[];
    disclosure?: ArchitectDisclosureSummary | null;
    plan?: KbBuildPlan | null;
    runDetail?: KbBuildRunDetail | null;
    liveProgress?: KbBuildProgressEvent | null;
    verifyResult?: KbSmokeVerifyResult | null;
    externalChannels?: readonly ArchitectExternalChannelOption[];
  } => {
    switch (props.variant) {
      case "collapsed":
        return { mode: "collapsed", step: "idle" };
      case "collapsed-plan-ready":
        return {
          mode: "collapsed",
          step: "plan",
          rootPath: "D:/Workspace/ProductDocs",
          scanResult: makeNormalScan(),
          envReport: makeEnvReport(),
          plan: makeNormalPlan(),
          externalChannels: STORY_EXTERNAL_CHANNELS,
        };
      case "collapsed-interrupted": {
        const baseDetail = makePartialFailureRun();
        const interruptedDetail: KbBuildRunDetail = {
          ...baseDetail,
          run: {
            ...baseDetail.run,
            status: "paused",
          },
        };
        return {
          mode: "collapsed",
          step: "idle",
          rootPath: "D:/Workspace/ProductDocs",
          runDetail: interruptedDetail,
        };
      }
      case "minimized-building": {
        const detail = makePartialFailureRun();
        return {
          mode: "minimized",
          step: "building",
          rootPath: "D:/Workspace/ProductDocs",
          runDetail: {
            ...detail,
            run: {
              ...detail.run,
              status: "running",
            },
          },
          liveProgress: {
            buildId: detail.run.buildId,
            status: "running",
            completed: 3,
            failed: 0,
            total: 5,
            currentItem: null,
            createdKbId: null,
            createdDocId: null,
          },
        };
      }
      case "step1-scan":
        return {
          mode: "expanded",
          step: "scanning",
          rootPath: "D:/Workspace/ProductDocs",
          scanResult: makeNormalScan(),
          envReport: makeEnvReport(),
          disclosure: {
            disclosedFileCount: 3,
            zeroExternalDisclosure: false,
            totalRedactedCount: 6,
            modelLabel: "Claude Sonnet 4",
          },
          toolTrace: [
            { callId: "t1", toolName: "kb_inspect_environment", status: "done", summary: "local_onnx ready" },
            { callId: "t2", toolName: "kb_scan_source", status: "done", summary: "4 admitted, 9 excluded" },
            {
              callId: "t3",
              toolName: "kb_sample_scanned_files",
              status: "done",
              summary: "3 excerpts redacted (6 PII items)",
            },
            { callId: "t4", toolName: "kb_propose_build_plan", status: "running" },
          ],
        };
      case "step2-plan":
        return {
          mode: "expanded",
          step: "plan",
          rootPath: "D:/Workspace/ProductDocs",
          scanResult: makeNormalScan(),
          envReport: makeEnvReport(),
          disclosure: {
            disclosedFileCount: 3,
            zeroExternalDisclosure: false,
            totalRedactedCount: 6,
            modelLabel: "Claude Sonnet 4",
          },
          plan: makeNormalPlan(),
          externalChannels: STORY_EXTERNAL_CHANNELS,
        };
      case "step2-disk-block":
        return {
          mode: "expanded",
          step: "plan",
          rootPath: "D:/Workspace/ProductDocs",
          scanResult: makeTightDiskScan(),
          envReport: makeEnvReport(),
          disclosure: {
            disclosedFileCount: 0,
            zeroExternalDisclosure: true,
            totalRedactedCount: 0,
            modelLabel: "Local model",
          },
          plan: makeTightDiskPlan(),
          externalChannels: STORY_EXTERNAL_CHANNELS,
        };
      case "step3-partial-failure": {
        const detail = makePartialFailureRun();
        return {
          mode: "expanded",
          step: "building",
          rootPath: "D:/Workspace/ProductDocs",
          runDetail: detail,
          liveProgress: {
            buildId: detail.run.buildId,
            status: detail.run.status,
            completed: detail.run.completedItems,
            failed: detail.run.failedItems,
            total: detail.run.totalItems,
            currentItem: null,
            createdKbId: null,
            createdDocId: null,
          },
        };
      }
      case "step4-verify":
        return {
          mode: "expanded",
          step: "verify",
          rootPath: "D:/Workspace/ProductDocs",
          runDetail: makePartialFailureRun(),
          verifyResult: makeSmokeVerify(),
        };
    }
  };

  const c = config();

  return (
    <div
      style={{
        height: "100vh",
        width: "100%",
        display: "flex",
        "align-items": "flex-end",
        "justify-content": "center",
        padding: "24px",
        "box-sizing": "border-box",
      }}
    >
      <KnowledgeArchitectBar
        calls={calls}
        bases={STORY_BASES}
        selectedBase={STORY_BASES[0] ?? null}
        agents={STORY_AGENTS}
        modelSummary={{ provider: "claude", modelId: "claude-sonnet-4", label: "Claude Sonnet 4", isLocal: false }}
        onOpenPreview={fn()}
        onAddToChat={fn()}
        initialMode={c.mode}
        initialStep={c.step}
        initialRootPath={c.rootPath}
        initialScanPhase="planning"
        initialScanResult={c.scanResult}
        initialEnvReport={c.envReport}
        initialToolTrace={c.toolTrace}
        initialDisclosure={c.disclosure}
        initialPlan={c.plan}
        initialRunDetail={c.runDetail}
        initialLiveProgress={c.liveProgress}
        initialVerifyResult={c.verifyResult}
        initialExternalChannels={c.externalChannels}
      />
    </div>
  );
}

const meta = {
  title: "Knowledge/ArchitectBar",
  component: KnowledgeArchitectStory,
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof KnowledgeArchitectStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const CollapsedPill: Story = {
  args: { variant: "collapsed" },
};

export const CollapsedPlanReady: Story = {
  args: { variant: "collapsed-plan-ready" },
};

export const CollapsedInterruptedRun: Story = {
  args: { variant: "collapsed-interrupted" },
};

export const MinimizedCapsule: Story = {
  args: { variant: "minimized-building" },
};

export const Step1ScanAndDisclosure: Story = {
  args: { variant: "step1-scan" },
};

export const Step2BuildPlanNormal: Story = {
  args: { variant: "step2-plan" },
};

export const Step2DiskInsufficientAndOver1Gb: Story = {
  args: { variant: "step2-disk-block" },
};

export const Step3BuildProgressAndPartialFailure: Story = {
  args: { variant: "step3-partial-failure" },
};

export const Step4SmokeSearchVerified: Story = {
  args: { variant: "step4-verify" },
};
