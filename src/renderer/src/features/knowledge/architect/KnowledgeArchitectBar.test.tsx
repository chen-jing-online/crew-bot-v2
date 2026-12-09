import type { ChannelKbPolicy, KnowledgeBase } from "@crewbot/contracts/knowledge";
import type {
  ApplyBuildPlanInput,
  KbBuilderEvent,
  KbBuildPlan,
  KbBuildProgressEvent,
  KbBuildRunDetail,
  KbEnvironmentReport,
  KbExcludedSummary,
  KbScanResult,
  KbSmokeVerifyResult,
  KbUndoBuildRunResult,
} from "@crewbot/contracts/knowledge-builder";
import {
  ARCHITECT_OVER_1GB_BYTES,
  type ArchitectExternalChannelOption,
  type KnowledgeArchitectCalls,
} from "@crewbot/ui/features/knowledge/architect/architect-types";
import { KnowledgeArchitectBar } from "@crewbot/ui/features/knowledge/architect/KnowledgeArchitectBar";
import type { KnowledgePort } from "@crewbot/ui/features/knowledge/knowledge-port";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../../i18n-context";
import { createMockKnowledge } from "../../../preview/mock-knowledge";
import { createKnowledgeArchitectCalls } from "./knowledge-architect-port";

function makeExcludedSummary(): KbExcludedSummary {
  return {
    video: {
      count: 2,
      totalBytes: 320 * 1024 * 1024,
      samples: [
        { relativePath: "media/demo-walkthrough.mp4", byteSize: 200 * 1024 * 1024 },
        { relativePath: "media/recording.mov", byteSize: 120 * 1024 * 1024 },
      ],
    },
    archive: { count: 0, totalBytes: 0, samples: [] },
    image_ocr_off: { count: 0, totalBytes: 0, samples: [] },
    oversized: { count: 0, totalBytes: 0, samples: [] },
    unsupported: { count: 0, totalBytes: 0, samples: [] },
    symlink: { count: 0, totalBytes: 0, samples: [] },
    duplicate_hash: { count: 0, totalBytes: 0, samples: [] },
    blacklisted: { count: 0, totalBytes: 0, samples: [] },
    unreadable: { count: 0, totalBytes: 0, samples: [] },
    truncated_cap: { count: 0, totalBytes: 0, samples: [] },
  };
}

function makeScanResult(overrides: Partial<KbScanResult> = {}): KbScanResult {
  return {
    scanSessionId: "scan_session_01",
    rootLabel: "docs",
    expiresAt: "2026-12-08T12:00:00Z",
    truncated: false,
    totalCandidatesSeen: 4,
    admittedCount: 2,
    admittedBytes: 4 * 1024 * 1024,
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
    excludedSummary: makeExcludedSummary(),
    costEstimate: {
      rawDirBytes: 324 * 1024 * 1024,
      filteredBytes: 4 * 1024 * 1024,
      netNewDiskBytes: 4 * 1024 * 1024,
      freeDiskBytes: 20 * 1024 * 1024 * 1024,
      diskEnough: true,
      over1GbWarning: false,
      estimatedTokensMin: 0,
      estimatedTokensMax: 0,
      estimatedCostCnyRange: [0, 0],
      estimatedDurationSeconds: 12,
      warnings: [],
    },
    dedupSavedBytes: 0,
    draftOrTempCount: 1,
    items: [
      {
        fileRefId: "fref_onboard01",
        relativePath: "handbook/onboarding.md",
        filename: "onboarding.md",
        ext: ".md",
        byteSize: 2 * 1024 * 1024,
        mtimeMs: 1_700_000_000_000,
        sha256: "a".repeat(64),
        isDraftOrTemp: false,
        duplicateOfFileRefId: null,
        suggestedFolder: "handbook",
      },
      {
        fileRefId: "fref_reimb002",
        relativePath: "finance/reimbursement.pdf",
        filename: "reimbursement.pdf",
        ext: ".pdf",
        byteSize: 2 * 1024 * 1024,
        mtimeMs: 1_700_000_000_000,
        sha256: "b".repeat(64),
        isDraftOrTemp: true,
        duplicateOfFileRefId: null,
        suggestedFolder: "finance",
      },
    ],
    ...overrides,
  };
}

function makeEnvReport(overrides: Partial<KbEnvironmentReport> = {}): KbEnvironmentReport {
  return {
    cloudEmbeddingConfigured: false,
    cloudRerankConfigured: false,
    cloudVisionOcrConfigured: false,
    localOnnxAvailable: true,
    installedOnnxModels: ["bge-small-zh-v1.5"],
    activeModelIsLocal: false,
    scannedPageRatio: 0.15,
    recommendedEmbeddingMode: "local_onnx",
    recommendedOcrMode: "off",
    recommendedRerankMode: "off",
    reasons: ["Local ONNX runtime ready"],
    ...overrides,
  };
}

function makeBuildPlan(overrides: Partial<KbBuildPlan> = {}): KbBuildPlan {
  return {
    planId: "plan_01",
    scanSessionId: "scan_session_01",
    summary: "Organize handbook and finance documents into one clean knowledge base.",
    bases: [
      {
        refId: "ref_kb_1",
        target: {
          mode: "create",
          name: "Company Operations KB",
          description: "Employee onboarding and finance procedures",
          embeddingMode: "local_onnx",
          chunkSize: 800,
          chunkOverlap: 120,
        },
        mountAgentIds: ["agent-1"],
      },
    ],
    items: [
      {
        fileRefId: "fref_onboard01",
        targetBaseRef: "ref_kb_1",
        folderPath: "handbook",
        title: "onboarding.md",
        exclude: false,
      },
      {
        fileRefId: "fref_reimb002",
        targetBaseRef: "ref_kb_1",
        folderPath: "finance",
        title: "reimbursement.pdf",
        exclude: false,
      },
    ],
    recommendedVerifyQueries: ["How do new hires onboard?", "Reimbursement policy", "Expense limit"],
    ...overrides,
  };
}

function makeRunDetail(overrides: Partial<KbBuildRunDetail> = {}): KbBuildRunDetail {
  return {
    run: {
      buildId: "build_01",
      scanSessionId: "scan_session_01",
      planId: "plan_01",
      status: "running",
      totalItems: 2,
      completedItems: 0,
      failedItems: 0,
      skippedItems: 0,
      targetKbIds: ["kb-new-1"],
      createdNewKbIds: ["kb-new-1"],
      errorMessage: null,
      createdAt: "2026-12-08T10:01:00Z",
      updatedAt: "2026-12-08T10:01:00Z",
      finishedAt: null,
    },
    items: [
      {
        id: "item-1",
        buildId: "build_01",
        fileRefId: "fref_onboard01",
        kbId: "kb-new-1",
        targetPath: "handbook/onboarding.md",
        title: "onboarding.md",
        docId: null,
        blobRelPath: null,
        action: "create",
        status: "indexing",
        errorMessage: null,
        updatedAt: "2026-12-08T10:01:01Z",
      },
      {
        id: "item-2",
        buildId: "build_01",
        fileRefId: "fref_reimb002",
        kbId: "kb-new-1",
        targetPath: "finance/reimbursement.pdf",
        title: "reimbursement.pdf",
        docId: null,
        blobRelPath: null,
        action: "create",
        status: "pending",
        errorMessage: null,
        updatedAt: "2026-12-08T10:01:01Z",
      },
    ],
    ...overrides,
  };
}

function makeVerifyResult(): KbSmokeVerifyResult {
  return {
    kbId: "kb-new-1",
    status: "verified",
    results: [
      {
        query: "How do new hires onboard?",
        isOutOfKb: false,
        hitCount: 3,
        notFound: false,
        topHit: {
          docId: "doc-1",
          docTitle: "onboarding.md",
          headingPath: "Day 1 Checklist",
          snippet: "Complete IT setup and review the engineering handbook on day one.",
          score: 0.94,
        },
      },
      {
        query: "Reimbursement policy",
        isOutOfKb: false,
        hitCount: 2,
        notFound: false,
        topHit: {
          docId: "doc-2",
          docTitle: "reimbursement.pdf",
          headingPath: "Travel Expenses",
          snippet: "Submit original receipts within 14 days of returning.",
          score: 0.88,
        },
      },
      {
        query: "Expense limit",
        isOutOfKb: false,
        hitCount: 1,
        notFound: false,
        topHit: {
          docId: "doc-2",
          docTitle: "reimbursement.pdf",
          headingPath: "Meal Caps",
          snippet: "Standard domestic meal allowance is capped per business day.",
          score: 0.81,
        },
      },
      {
        query: "Mars orbital refueling schedule for 2099",
        isOutOfKb: true,
        hitCount: 0,
        notFound: true,
        topHit: null,
      },
    ],
  };
}

function makeTestBase(): KnowledgeBase {
  return {
    id: "kb-new-1",
    name: "Company Operations KB",
    description: "Employee onboarding and finance procedures",
    iconName: "book",
    iconUrl: "",
    defaultOpen: false,
    maxDocuments: 100,
    embeddingMode: "local_onnx",
    embeddingModel: "bge-small-zh-v1.5",
    embeddingDim: 512,
    chunkSize: 800,
    chunkOverlap: 120,
    docCount: 2,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };
}

interface TestHarness {
  calls: KnowledgeArchitectCalls;
  emitBuilderEvent: (event: KbBuilderEvent) => void;
  emitBuildProgress: (event: KbBuildProgressEvent) => void;
  applySpy: ReturnType<typeof vi.fn<(input: ApplyBuildPlanInput) => Promise<KbBuildRunDetail>>>;
  defaultOpenSpy: ReturnType<typeof vi.fn<(kbId: string, defaultOpen: boolean) => Promise<KnowledgeBase>>>;
  cancelBuildSpy: ReturnType<typeof vi.fn>;
  resumeBuildSpy: ReturnType<typeof vi.fn>;
  undoBuildSpy: ReturnType<typeof vi.fn>;
  verifyBuildSpy: ReturnType<typeof vi.fn>;
  scanSourceSpy: ReturnType<typeof vi.fn>;
  inspectEnvSpy: ReturnType<typeof vi.fn>;
  builderSendSpy: ReturnType<typeof vi.fn>;
}

function createHarness(overrides: Partial<KnowledgeArchitectCalls> = {}): TestHarness {
  const builderListeners = new Set<(event: KbBuilderEvent) => void>();
  const progressListeners = new Set<(event: KbBuildProgressEvent) => void>();

  const scanSourceSpy = vi.fn(async () => makeScanResult());
  const inspectEnvSpy = vi.fn(async () => makeEnvReport());
  const builderSendSpy = vi.fn(async () => {
    const plan = makeBuildPlan();
    for (const listener of builderListeners) {
      listener({
        type: "tool_call",
        sessionId: "sess-1",
        callId: "c1",
        toolName: "kb_sample_scanned_files",
      });
      listener({
        type: "tool_result",
        sessionId: "sess-1",
        callId: "c1",
        toolName: "kb_sample_scanned_files",
        summary: "sampled 3 files after redaction",
        disclosedFileCount: 3,
        zeroExternalDisclosure: false,
      });
    }
    return {
      sessionId: "sess-1",
      reply: "Plan drafted",
      plan,
      disclosedFileCount: 3,
      zeroExternalDisclosure: false,
      totalRedactedCount: 7,
      modelLabel: "Claude Sonnet 4",
    };
  });
  const applySpy = vi.fn(async (_input: ApplyBuildPlanInput) => makeRunDetail());
  const defaultOpenSpy = vi.fn(async (_kbId: string, defaultOpen: boolean) => ({
    ...makeTestBase(),
    defaultOpen,
  }));
  const cancelBuildSpy = vi.fn(async () => ({ ...makeRunDetail().run, status: "cancelled" as const }));
  const resumeBuildSpy = vi.fn(async () => {
    const baseDetail = makeRunDetail();
    return makeRunDetail({
      run: {
        ...baseDetail.run,
        status: "completed_with_errors",
        completedItems: 1,
        failedItems: 1,
      },
      items: baseDetail.items.map((item, idx) =>
        idx === 0
          ? { ...item, status: "done" as const, docId: "doc-1" }
          : { ...item, status: "failed" as const, errorMessage: "Encrypted PDF cannot be read" },
      ),
    });
  });
  const undoBuildSpy = vi.fn(
    async (): Promise<KbUndoBuildRunResult> => ({
      buildId: "build_01",
      status: "undone",
      deletedDocCount: 1,
      deletedBaseCount: 1,
      deletedCasCount: 1,
      revertedAclCount: 1,
    }),
  );
  const verifyBuildSpy = vi.fn(async () => makeVerifyResult());

  const defaultPolicies: ChannelKbPolicy[] = [
    {
      channelId: "ch-desktop-1",
      channelType: "desktop_channel",
      displayName: "General",
      policyMode: "INHERIT_BOT",
      kbIds: [],
      updatedAt: 1_700_000_000_000,
    },
    {
      channelId: "ch-feishu-1",
      channelType: "feishu_group",
      displayName: "Ops Feishu Group",
      policyMode: "DENY_ALL",
      kbIds: [],
      updatedAt: 1_700_000_000_000,
    },
    {
      channelId: "ch-ding-1",
      channelType: "dingtalk_group",
      displayName: "Sales DingTalk Group",
      policyMode: "DENY_ALL",
      kbIds: [],
      updatedAt: 1_700_000_000_000,
    },
  ];

  const calls: KnowledgeArchitectCalls = {
    pickDirectory: vi.fn(async () => "D:/CompanyDocs/docs"),
    pickFiles: vi.fn(async () => []),
    resolveDroppedPaths: vi.fn(() => []),
    scanSource: scanSourceSpy,
    inspectEnv: inspectEnvSpy,
    builderSend: builderSendSpy,
    builderCancel: vi.fn(async () => ({ cancelled: true })),
    applyBuildPlan: applySpy,
    getBuildRun: vi.fn(async () =>
      makeRunDetail({
        run: { ...makeRunDetail().run, status: "completed", completedItems: 2, failedItems: 0 },
      }),
    ),
    resumeBuildRun: resumeBuildSpy,
    cancelBuildRun: cancelBuildSpy,
    undoBuildRun: undoBuildSpy,
    verifyBuild: verifyBuildSpy,
    updateBaseDefaultOpen: defaultOpenSpy,
    listChannelPolicies: vi.fn(async () => defaultPolicies),
    onBuilderEvent: (listener) => {
      builderListeners.add(listener);
      return () => {
        builderListeners.delete(listener);
      };
    },
    onBuildProgress: (listener) => {
      progressListeners.add(listener);
      return () => {
        progressListeners.delete(listener);
      };
    },
    ...overrides,
  };

  return {
    calls,
    emitBuilderEvent: (event) => {
      for (const listener of builderListeners) listener(event);
    },
    emitBuildProgress: (event) => {
      for (const listener of progressListeners) listener(event);
    },
    applySpy,
    defaultOpenSpy,
    cancelBuildSpy,
    resumeBuildSpy,
    undoBuildSpy,
    verifyBuildSpy,
    scanSourceSpy,
    inspectEnvSpy,
    builderSendSpy,
  };
}

describe("KnowledgeArchitectBar", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("auto-minimizes on [data-kb-reading='true'] from both collapsed and expanded modes and restores on click", async () => {
    const harness = createHarness();
    const [reading, setReading] = createSignal(false);

    render(() => (
      <StaticI18nProvider locale="en">
        <div class="kb-workbench" data-kb-reading={reading() ? "true" : undefined}>
          <KnowledgeArchitectBar
            calls={harness.calls}
            bases={[]}
            selectedBase={null}
            agents={[{ id: "agent-1", name: "Alex" }]}
            initialMode="collapsed"
          />
        </div>
      </StaticI18nProvider>
    ));

    expect(
      screen.getByRole("textbox", { name: "Describe how to organize or build a knowledge base" }),
    ).toBeInTheDocument();
    setReading(true);

    const miniBtn1 = await screen.findByRole("button", { name: "AI KB Architect" });
    expect(miniBtn1).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();

    cleanup();

    // Also auto-minimizes from expanded mode (Step 2 Plan), and restores back to expanded when clicked
    const [readingExpanded, setReadingExpanded] = createSignal(false);
    render(() => (
      <StaticI18nProvider locale="en">
        <div class="kb-workbench" data-kb-reading={readingExpanded() ? "true" : undefined}>
          <KnowledgeArchitectBar
            calls={harness.calls}
            bases={[]}
            selectedBase={null}
            agents={[{ id: "agent-1", name: "Alex" }]}
            initialMode="expanded"
            initialStep="plan"
            initialScanResult={makeScanResult()}
            initialEnvReport={makeEnvReport()}
            initialPlan={makeBuildPlan()}
          />
        </div>
      </StaticI18nProvider>
    ));

    expect(screen.getByRole("button", { name: "Confirm & build" })).toBeInTheDocument();
    setReadingExpanded(true);

    const miniBtn2 = await screen.findByRole("button", { name: "AI KB Architect" });
    expect(screen.queryByRole("button", { name: "Confirm & build" })).toBeNull();

    setReadingExpanded(false);
    await fireEvent.click(miniBtn2);
    expect(await screen.findByRole("button", { name: "Confirm & build" })).toBeInTheDocument();
  });

  it("scans locally, discloses redacted sampling, and never auto-triggers applyBuildPlan", async () => {
    const harness = createHarness();

    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeArchitectBar
          calls={harness.calls}
          bases={[]}
          selectedBase={null}
          agents={[{ id: "agent-1", name: "Alex" }]}
          modelSummary={{ provider: "claude", modelId: "claude-sonnet-4", label: "Claude Sonnet 4", isLocal: false }}
        />
      </StaticI18nProvider>
    ));

    await fireEvent.click(screen.getByRole("button", { name: "Build from local folder" }));
    expect(await screen.findByText("docs")).toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: "Start planning" }));

    await waitFor(() => {
      expect(harness.scanSourceSpy).toHaveBeenCalledWith({ rootPath: "D:/CompanyDocs/docs" });
      expect(harness.inspectEnvSpy).toHaveBeenCalledWith({ scanSessionId: "scan_session_01" });
      expect(harness.builderSendSpy).toHaveBeenCalledTimes(1);
    });

    expect(
      await screen.findByText("Locally PII-redacted (7 redactions) before sending 3 file excerpts to Claude Sonnet 4."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm & build" })).toBeInTheDocument();
    expect(harness.applySpy).not.toHaveBeenCalled();
  });

  it("offers zero-external-disclosure local fallback when LLM planning fails", async () => {
    const harness = createHarness({
      builderSend: vi.fn(async () => {
        throw new Error("Remote model timed out");
      }),
    });

    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeArchitectBar
          calls={harness.calls}
          bases={[]}
          selectedBase={null}
          agents={[{ id: "agent-1", name: "Alex" }]}
          initialRootPath="D:/CompanyDocs/docs"
        />
      </StaticI18nProvider>
    ));

    await fireEvent.click(screen.getByRole("button", { name: "Start planning" }));
    const fallbackBtn = await screen.findByRole("button", { name: "Generate local plan without LLM" });
    await fireEvent.click(fallbackBtn);

    expect(
      await screen.findByText("Zero external disclosure: no file excerpts were sent to any remote model."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm & build" })).toBeEnabled();
    expect(harness.applySpy).not.toHaveBeenCalled();
  });

  it("enforces disk 1.5x guard (canConfirmBuildPlan), over-1GB red alert, excluded summary accordion, and live recompute on uncheck", async () => {
    const bigBytes = ARCHITECT_OVER_1GB_BYTES + 120 * 1024 * 1024;
    const smallBytes = 10 * 1024 * 1024;
    const tightFreeDisk = ARCHITECT_OVER_1GB_BYTES + 200 * 1024 * 1024;

    const scan = makeScanResult({
      admittedBytes: bigBytes + smallBytes,
      costEstimate: {
        rawDirBytes: bigBytes + smallBytes + 320 * 1024 * 1024,
        filteredBytes: bigBytes + smallBytes,
        netNewDiskBytes: bigBytes + smallBytes,
        freeDiskBytes: tightFreeDisk,
        diskEnough: false,
        over1GbWarning: true,
        estimatedTokensMin: 0,
        estimatedTokensMax: 0,
        estimatedCostCnyRange: [0, 0],
        estimatedDurationSeconds: 95,
        warnings: [],
      },
      items: [
        {
          fileRefId: "fref_massive01",
          relativePath: "archive/massive-manual.pdf",
          filename: "massive-manual.pdf",
          ext: ".pdf",
          byteSize: bigBytes,
          mtimeMs: 1_700_000_000_000,
          sha256: "c".repeat(64),
          isDraftOrTemp: false,
          duplicateOfFileRefId: null,
          suggestedFolder: "archive",
        },
        {
          fileRefId: "fref_quick002",
          relativePath: "guides/quickstart.md",
          filename: "quickstart.md",
          ext: ".md",
          byteSize: smallBytes,
          mtimeMs: 1_700_000_000_000,
          sha256: "d".repeat(64),
          isDraftOrTemp: false,
          duplicateOfFileRefId: null,
          suggestedFolder: "guides",
        },
      ],
    });

    const plan = makeBuildPlan({
      items: [
        {
          fileRefId: "fref_massive01",
          targetBaseRef: "ref_kb_1",
          folderPath: "archive",
          title: "massive-manual.pdf",
          exclude: false,
        },
        {
          fileRefId: "fref_quick002",
          targetBaseRef: "ref_kb_1",
          folderPath: "guides",
          title: "quickstart.md",
          exclude: false,
        },
      ],
    });

    const harness = createHarness();

    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeArchitectBar
          calls={harness.calls}
          bases={[]}
          selectedBase={null}
          agents={[{ id: "agent-1", name: "Alex" }]}
          initialMode="expanded"
          initialStep="plan"
          initialScanResult={scan}
          initialEnvReport={makeEnvReport()}
          initialPlan={plan}
        />
      </StaticI18nProvider>
    ));

    const confirmBtn = screen.getByRole("button", { name: "Confirm & build" });
    expect(confirmBtn).toBeDisabled();
    expect(screen.getByText("Not enough free disk space.")).toBeInTheDocument();
    expect(screen.getByText(/Insufficient disk space:/)).toBeInTheDocument();
    expect(screen.getByText(/Net new knowledge storage exceeds 1 GB/)).toBeInTheDocument();

    // Expand excluded categories and inspect video sample
    await fireEvent.click(screen.getByRole("button", { name: /Excluded 2 items/ }));
    await fireEvent.click(screen.getByRole("button", { name: /Videos/ }));
    expect(screen.getByText("media/demo-walkthrough.mp4")).toBeInTheDocument();

    // Unchecking the massive file lifts both the 1.5x disk block and the >1GB alert
    const bigCheckbox = screen.getByRole("checkbox", { name: "Include massive-manual.pdf" });
    await fireEvent.click(bigCheckbox);

    await waitFor(() => {
      expect(confirmBtn).toBeEnabled();
      expect(screen.queryByText("Not enough free disk space.")).not.toBeInTheDocument();
      expect(screen.queryByText(/Insufficient disk space:/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Net new knowledge storage exceeds 1 GB/)).not.toBeInTheDocument();
    });
  });

  it("keeps external IM groups unchecked by default, shows 12px warning only on check, passes allowlist on manual check, and applies default_open separately", async () => {
    const externalChannels: ArchitectExternalChannelOption[] = [
      {
        channelId: "ch-feishu-1",
        channelType: "feishu_group",
        displayName: "Ops Feishu Group",
        currentPolicyMode: "DENY_ALL",
        existingKbIds: [],
      },
      {
        channelId: "ch-ding-1",
        channelType: "dingtalk_group",
        displayName: "Sales DingTalk Group",
        currentPolicyMode: "DENY_ALL",
        existingKbIds: [],
      },
    ];

    const harness1 = createHarness();
    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeArchitectBar
          calls={harness1.calls}
          bases={[]}
          selectedBase={null}
          agents={[{ id: "agent-1", name: "Alex" }]}
          initialMode="expanded"
          initialStep="plan"
          initialScanResult={makeScanResult()}
          initialEnvReport={makeEnvReport()}
          initialPlan={makeBuildPlan()}
          initialExternalChannels={externalChannels}
        />
      </StaticI18nProvider>
    ));

    expect(screen.getByText(/High risk: external IM groups are ALL unchecked by default/)).toBeInTheDocument();
    const feishuBox = screen.getByRole("checkbox", { name: "Ops Feishu Group" });
    const dingBox = screen.getByRole("checkbox", { name: "Sales DingTalk Group" });
    expect(feishuBox).not.toBeChecked();
    expect(dingBox).not.toBeChecked();
    expect(screen.queryByText("Once checked, this group will open with allowlist-only access.")).toBeNull();

    // Enable default_open switch
    await fireEvent.click(screen.getByRole("switch", { name: "Enable by default (default_open)" }));

    // Confirm without checking any external IM group
    await fireEvent.click(screen.getByRole("button", { name: "Confirm & build" }));

    await waitFor(() => {
      expect(harness1.applySpy).toHaveBeenCalledTimes(1);
    });
    const firstPayload = harness1.applySpy.mock.calls[0]?.[0];
    expect(firstPayload?.externalChannelAllowlist).toBeUndefined();
    expect(JSON.stringify(firstPayload?.plan)).not.toContain("defaultOpen");
    await waitFor(() => {
      expect(harness1.defaultOpenSpy).toHaveBeenCalledWith("kb-new-1", true);
    });

    cleanup();

    // Second run: user explicitly checks one external IM group -> 12px per-row warning appears
    const harness2 = createHarness();
    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeArchitectBar
          calls={harness2.calls}
          bases={[]}
          selectedBase={null}
          agents={[{ id: "agent-1", name: "Alex" }]}
          initialMode="expanded"
          initialStep="plan"
          initialScanResult={makeScanResult()}
          initialEnvReport={makeEnvReport()}
          initialPlan={makeBuildPlan()}
          initialExternalChannels={externalChannels}
        />
      </StaticI18nProvider>
    ));

    await fireEvent.click(screen.getByRole("checkbox", { name: "Ops Feishu Group" }));
    expect(screen.getByText("Once checked, this group will open with allowlist-only access.")).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "Confirm & build" }));

    await waitFor(() => {
      expect(harness2.applySpy).toHaveBeenCalledTimes(1);
    });
    const secondPayload = harness2.applySpy.mock.calls[0]?.[0];
    expect(secondPayload?.externalChannelAllowlist).toEqual([
      {
        channelId: "ch-feishu-1",
        channelType: "feishu_group",
        displayName: "Ops Feishu Group",
        targetBaseRefs: ["ref_kb_1"],
      },
    ]);
    expect(JSON.stringify(secondPayload?.plan)).not.toContain("ch-feishu-1");
  });

  it("pins Needs attention failures at top, caps completed list to recent 2 items, and supports Skip + safe undo", async () => {
    const harness = createHarness();
    const detailWithManyDone: KbBuildRunDetail = {
      run: {
        buildId: "build_01",
        scanSessionId: "scan_session_01",
        planId: "plan_01",
        status: "completed_with_errors",
        totalItems: 7,
        completedItems: 4,
        failedItems: 1,
        skippedItems: 0,
        targetKbIds: ["kb-new-1"],
        createdNewKbIds: ["kb-new-1"],
        errorMessage: null,
        createdAt: "2026-12-08T10:01:00Z",
        updatedAt: "2026-12-08T10:02:00Z",
        finishedAt: "2026-12-08T10:02:00Z",
      },
      items: [
        {
          id: "d1",
          buildId: "build_01",
          fileRefId: "f1",
          kbId: "kb-new-1",
          targetPath: "a/done-1.md",
          title: "done-1.md",
          docId: "doc-1",
          blobRelPath: "cas/1",
          action: "create",
          status: "done",
          errorMessage: null,
          updatedAt: "2026-12-08T10:01:05Z",
        },
        {
          id: "d2",
          buildId: "build_01",
          fileRefId: "f2",
          kbId: "kb-new-1",
          targetPath: "a/done-2.md",
          title: "done-2.md",
          docId: "doc-2",
          blobRelPath: "cas/2",
          action: "create",
          status: "done",
          errorMessage: null,
          updatedAt: "2026-12-08T10:01:10Z",
        },
        {
          id: "d3",
          buildId: "build_01",
          fileRefId: "f3",
          kbId: "kb-new-1",
          targetPath: "a/done-3.md",
          title: "done-3.md",
          docId: "doc-3",
          blobRelPath: "cas/3",
          action: "create",
          status: "done",
          errorMessage: null,
          updatedAt: "2026-12-08T10:01:15Z",
        },
        {
          id: "d4",
          buildId: "build_01",
          fileRefId: "f4",
          kbId: "kb-new-1",
          targetPath: "a/done-4.md",
          title: "done-4.md",
          docId: "doc-4",
          blobRelPath: "cas/4",
          action: "create",
          status: "done",
          errorMessage: null,
          updatedAt: "2026-12-08T10:01:20Z",
        },
        {
          id: "f5",
          buildId: "build_01",
          fileRefId: "f5",
          kbId: "kb-new-1",
          targetPath: "b/broken.pdf",
          title: "broken.pdf",
          docId: null,
          blobRelPath: null,
          action: "create",
          status: "failed",
          errorMessage: "Corrupted PDF stream",
          updatedAt: "2026-12-08T10:01:25Z",
        },
        {
          id: "p6",
          buildId: "build_01",
          fileRefId: "f6",
          kbId: "kb-new-1",
          targetPath: "c/queued-1.md",
          title: "queued-1.md",
          docId: null,
          blobRelPath: null,
          action: "create",
          status: "pending",
          errorMessage: null,
          updatedAt: "2026-12-08T10:01:30Z",
        },
        {
          id: "p7",
          buildId: "build_01",
          fileRefId: "f7",
          kbId: "kb-new-1",
          targetPath: "c/queued-2.md",
          title: "queued-2.md",
          docId: null,
          blobRelPath: null,
          action: "create",
          status: "pending",
          errorMessage: null,
          updatedAt: "2026-12-08T10:01:35Z",
        },
      ],
    };

    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeArchitectBar
          calls={harness.calls}
          bases={[makeTestBase()]}
          selectedBase={makeTestBase()}
          agents={[{ id: "agent-1", name: "Alex" }]}
          initialMode="expanded"
          initialStep="building"
          initialRunDetail={detailWithManyDone}
        />
      </StaticI18nProvider>
    ));

    // Pinned Needs attention + recent-2 cap + "+ 2 queued"
    expect(screen.getByText("Needs attention")).toBeInTheDocument();
    expect(screen.getByText("broken.pdf")).toBeInTheDocument();
    expect(screen.getByText("Corrupted PDF stream")).toBeInTheDocument();
    expect(screen.getByText("done-4.md")).toBeInTheDocument();
    expect(screen.getByText("done-3.md")).toBeInTheDocument();
    expect(screen.queryByText("done-2.md")).toBeNull();
    expect(screen.queryByText("done-1.md")).toBeNull();
    expect(screen.getByText("+ 2 queued")).toBeInTheDocument();

    // Skipping failed item removes it from Needs attention and adjusts active total (4 / 6)
    await fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(screen.queryByText("Needs attention")).toBeNull();
    expect(screen.getByText("4 / 6")).toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: "Undo this build" }));
    expect(await screen.findByText("Undo this knowledge base build?")).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "Undo build" }));

    await waitFor(() => {
      expect(harness.undoBuildSpy).toHaveBeenCalledWith({ buildId: "build_01" });
    });
  });

  it("handles live progress, cancel, resume/retry failed items, and confirmed safe undo", async () => {
    const harness = createHarness();
    const onRefreshBases = vi.fn(async () => undefined);
    const onRefreshDocuments = vi.fn(async () => undefined);
    const onHighlightDoc = vi.fn();

    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeArchitectBar
          calls={harness.calls}
          bases={[makeTestBase()]}
          selectedBase={makeTestBase()}
          agents={[{ id: "agent-1", name: "Alex" }]}
          initialMode="expanded"
          initialStep="building"
          initialRunDetail={makeRunDetail()}
          onRefreshBases={onRefreshBases}
          onRefreshDocuments={onRefreshDocuments}
          onHighlightDoc={onHighlightDoc}
        />
      </StaticI18nProvider>
    ));

    harness.emitBuildProgress({
      buildId: "build_01",
      status: "running",
      completed: 1,
      failed: 0,
      total: 2,
      currentItem: { itemId: "item-1", fileRefId: "fref_onboard01", title: "onboarding.md", status: "done" },
      createdKbId: "kb-new-1",
      createdDocId: "doc-1",
    });

    await waitFor(() => {
      expect(onRefreshDocuments).toHaveBeenCalledWith("kb-new-1");
      expect(onHighlightDoc).toHaveBeenCalledWith("doc-1");
    });

    await fireEvent.click(screen.getByRole("button", { name: "Pause / cancel" }));
    await waitFor(() => {
      expect(harness.cancelBuildSpy).toHaveBeenCalledWith({ buildId: "build_01" });
    });

    const resumeBtn = await screen.findByRole("button", { name: "Resume / retry failed" });
    await fireEvent.click(resumeBtn);
    await waitFor(() => {
      expect(harness.resumeBuildSpy).toHaveBeenCalledWith({ buildId: "build_01" });
    });

    expect(await screen.findByText("Encrypted PDF cannot be read")).toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: "Undo this build" }));
    expect(await screen.findByText("Undo this knowledge base build?")).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "Undo build" }));

    await waitFor(() => {
      expect(harness.undoBuildSpy).toHaveBeenCalledWith({ buildId: "build_01" });
    });
    expect(
      await screen.findByText(
        "Undone safely (original files untouched): removed 1 documents, 1 bases, 1 internal blobs, and reverted 1 permission changes.",
      ),
    ).toBeInTheDocument();
  });

  it("auto-runs 3+1 smoke retrieval verification on completion, opens hit sources, and fires Add-to-Chat callback & event", async () => {
    const harness = createHarness();
    const onOpenPreview = vi.fn();
    const onAddToChat = vi.fn();
    const eventListener = vi.fn();

    render(() => (
      <StaticI18nProvider locale="en">
        <div
          ref={(el) => {
            el.addEventListener("kb-architect-add-to-chat", (event: Event) => {
              if (event instanceof CustomEvent) eventListener(event.detail);
            });
          }}
        >
          <KnowledgeArchitectBar
            calls={harness.calls}
            bases={[makeTestBase()]}
            selectedBase={makeTestBase()}
            agents={[{ id: "agent-1", name: "Alex" }]}
            initialMode="expanded"
            initialStep="building"
            initialPlan={makeBuildPlan()}
            initialRunDetail={makeRunDetail()}
            onOpenPreview={onOpenPreview}
            onAddToChat={onAddToChat}
          />
        </div>
      </StaticI18nProvider>
    ));

    harness.emitBuildProgress({
      buildId: "build_01",
      status: "completed",
      completed: 2,
      failed: 0,
      total: 2,
      currentItem: null,
      createdKbId: "kb-new-1",
      createdDocId: "doc-2",
    });

    await waitFor(() => {
      expect(harness.verifyBuildSpy).toHaveBeenCalledWith({
        kbId: "kb-new-1",
        queries: ["How do new hires onboard?", "Reimbursement policy", "Expense limit"],
      });
    });

    expect(await screen.findByText("Real knowledge queries (3/3 hit)")).toBeInTheDocument();
    expect(screen.getByText("Out-of-KB")).toBeInTheDocument();
    expect(screen.getByText("Refusal verified (no false match for out-of-KB query)")).toBeInTheDocument();
    expect(screen.getByText("Mars orbital refueling schedule for 2099")).toBeInTheDocument();
    expect(screen.queryByText(/quality score|质量打分/iu)).not.toBeInTheDocument();

    const openButtons = screen.getAllByRole("button", { name: "Open document" });
    const firstOpenButton = openButtons[0];
    expect(firstOpenButton).toBeDefined();
    if (firstOpenButton) {
      await fireEvent.click(firstOpenButton);
    }
    expect(onOpenPreview).toHaveBeenCalledWith("doc-1");

    // Step 4 "Add to chat" calls onAddToChat AND dispatches bubbling kb-architect-add-to-chat event
    await fireEvent.click(screen.getByRole("button", { name: "Add to chat" }));
    expect(onAddToChat).toHaveBeenCalledWith("kb-new-1");
    expect(eventListener).toHaveBeenCalledWith({ kbId: "kb-new-1" });

    await fireEvent.click(screen.getByRole("button", { name: "Re-run verification" }));
    await waitFor(() => {
      expect(harness.verifyBuildSpy).toHaveBeenCalledTimes(2);
    });
  });

  it("gates createKnowledgeArchitectCalls on canManage and builder capability presence", () => {
    const mockApi = createMockKnowledge();
    const basePort: KnowledgePort = {
      canManage: true,
      listBases: mockApi.listBases,
      createBase: mockApi.createBase,
      updateBase: mockApi.updateBase,
      deleteBase: mockApi.deleteBase,
      listDocuments: mockApi.listDocuments,
      createFolder: mockApi.createFolder,
      createNote: mockApi.createNote,
      updateNote: mockApi.updateNote,
      moveDocuments: mockApi.moveDocuments,
      renameDocument: mockApi.renameDocument,
      deleteDocument: mockApi.deleteDocument,
      rebuildDocument: mockApi.rebuildDocument,
      refreshDocument: mockApi.refreshDocument,
      getDocumentPreview: mockApi.getDocumentPreview,
      listDocumentChunks: mockApi.listDocumentChunks,
      getDocumentToc: mockApi.getDocumentToc,
      getDocumentBlobInfo: mockApi.getDocumentBlobInfo,
      getDocumentBlobUrl: () => null,
      searchTest: mockApi.searchTest,
    };

    expect(createKnowledgeArchitectCalls({ ...basePort, canManage: false })).toBeNull();
    expect(createKnowledgeArchitectCalls(basePort)).toBeNull();
  });
});
