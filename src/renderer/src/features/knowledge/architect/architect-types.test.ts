import type { ChannelKbPolicy } from "@crewbot/contracts/knowledge";
import {
  KB_BUILDER_LIMITS,
  type KbBuildPlan,
  type KbBuildRun,
  type KbEnvironmentReport,
  type KbExcludedSummary,
  type KbScanResult,
  type KbSmokeVerifyResult,
  parseKbBuildPlan,
} from "@crewbot/contracts/knowledge-builder";
import {
  ARCHITECT_OVER_1GB_BYTES,
  buildExternalChannelAllowlist,
  buildLocalFallbackPlan,
  canConfirmBuildPlan,
  computeDynamicPlanCost,
  createApplyBuildPlanPayload,
  deriveScanRootFromSelectedFiles,
  extractExternalChannelOptions,
  folderBaseName,
  formatByteSize,
  groupPlanItemsByBaseAndFolder,
  normalizeAndValidatePlanFolderPath,
  parentDirectoryOfPath,
  partitionSmokeVerifyResults,
  resolveBaseIdsForDefaultOpen,
  summarizeExcludedCategories,
  togglePlanFolderExcluded,
  togglePlanItemExcluded,
  updatePlanItemFolderPath,
} from "@crewbot/ui/features/knowledge/architect/architect-types";
import { describe, expect, it } from "vitest";

function makeEmptyExcludedSummary(): KbExcludedSummary {
  return {
    video: { count: 0, totalBytes: 0, samples: [] },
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

function makeScanResult(overrides?: Partial<KbScanResult>): KbScanResult {
  const excluded = makeEmptyExcludedSummary();
  excluded.video = {
    count: 2,
    totalBytes: 500 * 1024 * 1024,
    samples: [{ relativePath: "media/demo.mp4", byteSize: 300 * 1024 * 1024 }],
  };
  excluded.archive = {
    count: 1,
    totalBytes: 120 * 1024 * 1024,
    samples: [{ relativePath: "backup.zip", byteSize: 120 * 1024 * 1024 }],
  };
  excluded.duplicate_hash = {
    count: 1,
    totalBytes: 2 * 1024 * 1024,
    samples: [{ relativePath: "hr/copy.pdf", byteSize: 2 * 1024 * 1024, detail: "Duplicate of fref_doc001" }],
  };

  return {
    scanSessionId: "scan_demo0001",
    rootLabel: "CompanyDocs",
    expiresAt: "2026-12-09T10:00:00.000Z",
    truncated: false,
    totalCandidatesSeen: 8,
    admittedCount: 3,
    admittedBytes: 10 * 1024 * 1024,
    whitelist: {
      document: [".docx"],
      spreadsheet: [".xlsx", ".csv"],
      pdf: [".pdf"],
      markdown: [".md"],
      presentation: [".pptx"],
      text: [".txt"],
      image: [],
      ocrEnabled: false,
    },
    items: [
      {
        fileRefId: "fref_doc001",
        relativePath: "hr/handbook.pdf",
        filename: "handbook.pdf",
        ext: ".pdf",
        byteSize: 2 * 1024 * 1024,
        mtimeMs: 1_700_000_000_000,
        sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        isDraftOrTemp: false,
        duplicateOfFileRefId: null,
        suggestedFolder: "hr",
      },
      {
        fileRefId: "fref_doc002",
        relativePath: "hr/handbook-copy.pdf",
        filename: "handbook-copy.pdf",
        ext: ".pdf",
        byteSize: 2 * 1024 * 1024,
        mtimeMs: 1_700_000_001_000,
        sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        isDraftOrTemp: true,
        duplicateOfFileRefId: "fref_doc001",
        suggestedFolder: "hr",
      },
      {
        fileRefId: "fref_doc003",
        relativePath: "finance/reimbursement.md",
        filename: "reimbursement.md",
        ext: ".md",
        byteSize: 6 * 1024 * 1024,
        mtimeMs: 1_700_000_002_000,
        sha256: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        isDraftOrTemp: false,
        duplicateOfFileRefId: null,
        suggestedFolder: "finance",
      },
    ],
    excludedSummary: excluded,
    costEstimate: {
      rawDirBytes: 630 * 1024 * 1024,
      filteredBytes: 8 * 1024 * 1024,
      netNewDiskBytes: 8 * 1024 * 1024,
      freeDiskBytes: 100 * 1024 * 1024,
      diskEnough: true,
      over1GbWarning: false,
      estimatedTokensMin: 0,
      estimatedTokensMax: 0,
      estimatedCostCnyRange: [0, 0],
      estimatedDurationSeconds: 5,
      warnings: [],
    },
    dedupSavedBytes: 2 * 1024 * 1024,
    draftOrTempCount: 1,
    ...overrides,
  };
}

function makePlan(overrides?: Partial<KbBuildPlan>): KbBuildPlan {
  return {
    planId: "plan_demo0001",
    scanSessionId: "scan_demo0001",
    summary: "Organize company HR and finance manuals into one knowledge base.",
    bases: [
      {
        refId: "base_main",
        target: {
          mode: "create",
          name: "Company Manuals",
          description: "HR and finance policies",
          embeddingMode: "off",
        },
        mountAgentIds: ["agent_hr"],
      },
    ],
    items: [
      {
        fileRefId: "fref_doc001",
        targetBaseRef: "base_main",
        folderPath: "hr",
        title: "handbook.pdf",
      },
      {
        fileRefId: "fref_doc002",
        targetBaseRef: "base_main",
        folderPath: "hr",
        title: "handbook-copy.pdf",
      },
      {
        fileRefId: "fref_doc003",
        targetBaseRef: "base_main",
        folderPath: "finance",
        title: "reimbursement.md",
      },
    ],
    recommendedVerifyQueries: ["reimbursement policy", "annual leave", "travel expense"],
    ...overrides,
  };
}

describe("computeDynamicPlanCost & canConfirmBuildPlan", () => {
  it("enforces the 1.5x disk safety threshold and recovers when large files are unchecked", () => {
    const scan = makeScanResult({
      costEstimate: {
        rawDirBytes: 10 * 1024 * 1024,
        filteredBytes: 8 * 1024 * 1024,
        netNewDiskBytes: 8 * 1024 * 1024,
        // 10 MB free < 8 MB * 1.5 (12 MB) -> must block confirm
        freeDiskBytes: 10 * 1024 * 1024,
        diskEnough: false,
        over1GbWarning: false,
        estimatedTokensMin: 0,
        estimatedTokensMax: 0,
        estimatedCostCnyRange: [0, 0],
        estimatedDurationSeconds: 5,
        warnings: ["Low disk space"],
      },
    });
    const plan = makePlan();

    const blockedCost = computeDynamicPlanCost(plan, scan);
    expect(blockedCost.netNewDiskBytes).toBe(8 * 1024 * 1024);
    expect(blockedCost.requiredDiskBytes).toBe(12 * 1024 * 1024);
    expect(blockedCost.diskEnough).toBe(false);
    expect(canConfirmBuildPlan(plan, blockedCost, false)).toEqual({
      allowed: false,
      reason: "disk_insufficient",
    });

    // Unchecking the 6 MB finance document drops unique bytes to 2 MB -> required 3 MB <= 10 MB free.
    const trimmedPlan = togglePlanItemExcluded(plan, 2, true);
    const recoveredCost = computeDynamicPlanCost(trimmedPlan, scan);
    expect(recoveredCost.activeItemCount).toBe(2);
    expect(recoveredCost.excludedItemCount).toBe(1);
    expect(recoveredCost.dedupSavedBytes).toBe(2 * 1024 * 1024);
    expect(recoveredCost.netNewDiskBytes).toBe(2 * 1024 * 1024);
    expect(recoveredCost.requiredDiskBytes).toBe(3 * 1024 * 1024);
    expect(recoveredCost.diskEnough).toBe(true);
    expect(canConfirmBuildPlan(trimmedPlan, recoveredCost, false)).toEqual({
      allowed: true,
      reason: null,
    });
  });

  it("raises over1GbWarning strictly above 1 GiB and recomputes remote token/CNY ranges", () => {
    const bigBytes = ARCHITECT_OVER_1GB_BYTES + 1;
    const scan = makeScanResult({
      admittedCount: 1,
      admittedBytes: bigBytes,
      items: [
        {
          fileRefId: "fref_big001",
          relativePath: "archive/spec.pdf",
          filename: "spec.pdf",
          ext: ".pdf",
          byteSize: bigBytes,
          mtimeMs: 1_700_000_000_000,
          sha256: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
          isDraftOrTemp: false,
          duplicateOfFileRefId: null,
          suggestedFolder: "archive",
        },
      ],
      costEstimate: {
        rawDirBytes: bigBytes,
        filteredBytes: bigBytes,
        netNewDiskBytes: bigBytes,
        freeDiskBytes: bigBytes * 3,
        diskEnough: true,
        over1GbWarning: true,
        estimatedTokensMin: 0,
        estimatedTokensMax: 0,
        estimatedCostCnyRange: [0, 0],
        estimatedDurationSeconds: 120,
        warnings: [],
      },
    });
    const plan = makePlan({
      bases: [{ refId: "base_main", target: { mode: "create", name: "Big KB", embeddingMode: "remote" } }],
      items: [{ fileRefId: "fref_big001", targetBaseRef: "base_main", folderPath: "archive", title: "spec.pdf" }],
    });

    const remoteCost = computeDynamicPlanCost(plan, scan);
    expect(remoteCost.over1GbWarning).toBe(true);
    expect(remoteCost.diskEnough).toBe(true);
    expect(remoteCost.estimatedTokensMin).toBeGreaterThan(0);
    expect(remoteCost.estimatedTokensMax).toBeGreaterThan(remoteCost.estimatedTokensMin);
    expect(remoteCost.estimatedCostCnyRange[1]).toBeGreaterThan(remoteCost.estimatedCostCnyRange[0]);

    const localCost = computeDynamicPlanCost(plan, scan, "local_onnx");
    expect(localCost.estimatedTokensMin).toBe(0);
    expect(localCost.estimatedTokensMax).toBe(0);
    expect(localCost.estimatedCostCnyRange).toEqual([0, 0]);
  });

  it("blocks confirmation when all items are excluded, base name is blank, or submission is active", () => {
    const scan = makeScanResult();
    const emptyPlan = makePlan({
      items: makePlan().items.map((item) => ({ ...item, exclude: true })),
    });
    const emptyCost = computeDynamicPlanCost(emptyPlan, scan);
    expect(canConfirmBuildPlan(emptyPlan, emptyCost, false)).toEqual({
      allowed: false,
      reason: "no_active_items",
    });

    const unnamedPlan = makePlan({
      bases: [{ refId: "base_main", target: { mode: "create", name: "   " } }],
    });
    const okCost = computeDynamicPlanCost(unnamedPlan, scan);
    expect(canConfirmBuildPlan(unnamedPlan, okCost, false)).toEqual({
      allowed: false,
      reason: "invalid_base_name",
    });
    expect(canConfirmBuildPlan(makePlan(), okCost, true)).toEqual({
      allowed: false,
      reason: "submitting",
    });
  });
});

describe("summarizeExcludedCategories", () => {
  it("returns only non-zero exclusion buckets in canonical order with accurate totals", () => {
    const scan = makeScanResult();
    const overview = summarizeExcludedCategories(scan.excludedSummary);
    expect(overview.rows.map((row) => row.category)).toEqual(["video", "archive", "duplicate_hash"]);
    expect(overview.totalExcludedCount).toBe(4);
    expect(overview.totalExcludedBytes).toBe((500 + 120 + 2) * 1024 * 1024);
    expect(overview.rows[0]?.samples[0]?.relativePath).toBe("media/demo.mp4");
  });
});

describe("external IM channel isolation & ApplyBuildPlanInput construction", () => {
  const policies: ChannelKbPolicy[] = [
    {
      channelId: "desktop_chan_1",
      channelType: "desktop_channel",
      displayName: "General",
      policyMode: "INHERIT_BOT",
      kbIds: [],
      updatedAt: 1,
    },
    {
      channelId: "oc_feishu_1",
      channelType: "feishu_group",
      displayName: "Ops Feishu Group",
      policyMode: "DENY_ALL",
      kbIds: [],
      updatedAt: 2,
    },
    {
      channelId: "dt_group_1",
      channelType: "dingtalk_group",
      displayName: "Finance DingTalk",
      policyMode: "DENY_ALL",
      kbIds: [],
      updatedAt: 3,
    },
    {
      channelId: "oc_feishu_1",
      channelType: "feishu_group",
      displayName: "Duplicate Entry",
      policyMode: "DENY_ALL",
      kbIds: [],
      updatedAt: 4,
    },
  ];

  it("filters out desktop channels and leaves external IM allowlist undefined by default", () => {
    const options = extractExternalChannelOptions(policies);
    expect(options.map((ch) => ch.channelId)).toEqual(["dt_group_1", "oc_feishu_1"]);
    expect(options.map((ch) => ch.channelType)).toEqual(["dingtalk_group", "feishu_group"]);

    // Default unchecked state -> undefined allowlist.
    const defaultAllowlist = buildExternalChannelAllowlist([], options, ["base_main"]);
    expect(defaultAllowlist).toBeUndefined();

    const payload = createApplyBuildPlanPayload(makePlan(), defaultAllowlist);
    expect(payload.externalChannelAllowlist).toBeUndefined();
    expect("externalChannelAllowlist" in payload.plan).toBe(false);
    expect("channelPolicies" in payload.plan).toBe(false);
  });

  it("passes manually opted-in external IM channels strictly via top-level externalChannelAllowlist", () => {
    const options = extractExternalChannelOptions(policies);
    const allowlist = buildExternalChannelAllowlist(["oc_feishu_1"], options, ["base_main"]);
    expect(allowlist).toEqual([
      {
        channelId: "oc_feishu_1",
        channelType: "feishu_group",
        displayName: "Ops Feishu Group",
        targetBaseRefs: ["base_main"],
      },
    ]);

    const payload = createApplyBuildPlanPayload(makePlan(), allowlist);
    expect(payload.externalChannelAllowlist).toHaveLength(1);
    expect(payload.externalChannelAllowlist?.[0]?.channelId).toBe("oc_feishu_1");
    expect(payload.plan.bases[0]?.mountAgentIds).toEqual(["agent_hr"]);
  });
});

describe("folder tree grouping, validation, and local fallback plan", () => {
  it("validates plan folder paths and rejects traversal or absolute prefixes", () => {
    expect(normalizeAndValidatePlanFolderPath("")).toEqual({ ok: true, value: "" });
    expect(normalizeAndValidatePlanFolderPath("finance/2026")).toEqual({ ok: true, value: "finance/2026" });
    expect(normalizeAndValidatePlanFolderPath("/etc/passwd")).toEqual({ ok: false, reason: "absolute" });
    expect(normalizeAndValidatePlanFolderPath("C:/docs")).toEqual({ ok: false, reason: "absolute" });
    expect(normalizeAndValidatePlanFolderPath("hr/../secret")).toEqual({ ok: false, reason: "traversal" });
    expect(normalizeAndValidatePlanFolderPath("hr\\sub")).toEqual({ ok: false, reason: "invalid_chars" });
    expect(normalizeAndValidatePlanFolderPath("hr//sub")).toEqual({ ok: false, reason: "invalid_chars" });
  });

  it("groups items by base and folder, supports folder-wide toggle and valid path moves", () => {
    const scan = makeScanResult();
    const initial = makePlan();
    const groups = groupPlanItemsByBaseAndFolder(initial, scan);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.folders.map((folder) => folder.folderPath)).toEqual(["finance", "hr"]);
    expect(groups[0]?.folders[1]?.items).toHaveLength(2);

    const toggled = togglePlanFolderExcluded(initial, "base_main", "hr", true);
    const toggledGroups = groupPlanItemsByBaseAndFolder(toggled, scan);
    expect(toggledGroups[0]?.activeCount).toBe(1);

    const moved = updatePlanItemFolderPath(initial, 2, "ops/finance");
    expect(moved.items[2]?.folderPath).toBe("ops/finance");
    const invalidMove = updatePlanItemFolderPath(initial, 2, "../escape");
    expect(invalidMove.items[2]?.folderPath).toBe("finance");
  });

  it("builds a contract-valid zero-LLM local fallback plan excluding duplicate hashes by default", () => {
    const scan = makeScanResult();
    const env: KbEnvironmentReport = {
      cloudEmbeddingConfigured: false,
      cloudRerankConfigured: false,
      cloudVisionOcrConfigured: false,
      localOnnxAvailable: true,
      installedOnnxModels: ["bge-small-zh-v1.5"],
      activeModelIsLocal: true,
      scannedPageRatio: 0.05,
      recommendedEmbeddingMode: "local_onnx",
      recommendedOcrMode: "off",
      recommendedRerankMode: "off",
      reasons: ["Local ONNX ready"],
    };

    const plan = buildLocalFallbackPlan({
      scan,
      env,
      defaultSummary: "Local folder import plan",
    });

    expect(() => parseKbBuildPlan(plan)).not.toThrow();
    expect(plan.bases[0]?.target).toEqual({
      mode: "create",
      name: "CompanyDocs",
      embeddingMode: "local_onnx",
    });
    expect(plan.items[0]?.exclude).toBeUndefined();
    expect(plan.items[1]?.exclude).toBe(true);
    expect(plan.items[2]?.exclude).toBeUndefined();
    expect(plan.recommendedVerifyQueries).toEqual(["handbook", "reimbursement"]);
  });
});

describe("path derivation, post-apply defaultOpen, and smoke verify partitioning", () => {
  it("derives common scan root from Windows and POSIX file paths", () => {
    expect(parentDirectoryOfPath("D:\\Docs\\Finance\\q1.pdf")).toBe("D:\\Docs\\Finance");
    expect(folderBaseName("D:\\Docs\\Finance\\")).toBe("Finance");

    const winDerived = deriveScanRootFromSelectedFiles(["D:\\Docs\\Finance\\q1.pdf", "D:\\Docs\\HR\\handbook.md"]);
    expect(winDerived).toEqual({
      rootPath: "D:\\Docs",
      fileNames: ["q1.pdf", "handbook.md"],
    });

    const posixDerived = deriveScanRootFromSelectedFiles(["/Users/demo/notes/a.md", "/Users/demo/notes/b.md"]);
    expect(posixDerived).toEqual({
      rootPath: "/Users/demo/notes",
      fileNames: ["a.md", "b.md"],
    });
  });

  it("maps post-apply defaultOpen toggles to created and existing base IDs", () => {
    const plan = makePlan({
      bases: [
        { refId: "b_new", target: { mode: "create", name: "New KB" } },
        { refId: "b_old", target: { mode: "existing", kbId: "kb_existing_1" } },
      ],
    });
    const run: KbBuildRun = {
      buildId: "bld_001",
      scanSessionId: "scan_demo0001",
      planId: "plan_demo0001",
      targetKbIds: ["kb_created_1", "kb_existing_1"],
      createdNewKbIds: ["kb_created_1"],
      status: "running",
      totalItems: 3,
      completedItems: 0,
      failedItems: 0,
      skippedItems: 0,
      errorMessage: null,
      createdAt: "2026-12-09T00:00:00.000Z",
      updatedAt: "2026-12-09T00:00:00.000Z",
      finishedAt: null,
    };

    expect(resolveBaseIdsForDefaultOpen(plan, run, { b_new: true, b_old: false })).toEqual([
      { kbId: "kb_created_1", defaultOpen: true },
      { kbId: "kb_existing_1", defaultOpen: false },
    ]);
  });

  it("partitions 3 real queries and 1 out-of-KB refusal test honestly", () => {
    const result: KbSmokeVerifyResult = {
      kbId: "kb_created_1",
      status: "verified",
      results: [
        {
          query: "reimbursement policy",
          isOutOfKb: false,
          notFound: false,
          hitCount: 3,
          topHit: {
            docId: "doc_1",
            docTitle: "reimbursement.md",
            headingPath: "Expense > Rules",
            snippet: "Submit invoices within 30 days.",
            score: 0.91,
          },
        },
        {
          query: "annual leave",
          isOutOfKb: false,
          notFound: false,
          hitCount: 2,
          topHit: {
            docId: "doc_2",
            docTitle: "handbook.pdf",
            headingPath: "Leave",
            snippet: "Employees receive 10 days annual leave.",
            score: 0.84,
          },
        },
        {
          query: "travel expense",
          isOutOfKb: false,
          notFound: true,
          hitCount: 0,
          topHit: null,
        },
        {
          query: KB_BUILDER_LIMITS.fixedOutOfKbQuery,
          isOutOfKb: true,
          notFound: true,
          hitCount: 0,
          topHit: null,
        },
      ],
    };

    const part = partitionSmokeVerifyResults(result);
    expect(part.coreQueries).toHaveLength(3);
    expect(part.coreHitCount).toBe(2);
    expect(part.outOfKbQuery?.isOutOfKb).toBe(true);
    expect(part.refusalPassed).toBe(true);
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(1536 * 1024)).toBe("1.5 MB");
    expect(formatByteSize(2 * 1024 * 1024 * 1024)).toBe("2.00 GB");
  });
});
