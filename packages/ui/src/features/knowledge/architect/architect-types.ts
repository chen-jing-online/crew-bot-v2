import type {
  ChannelKbPolicy,
  ChannelPolicyMode,
  ChannelType,
  KnowledgeBase,
  KnowledgeEmbeddingMode,
} from "@crewbot/contracts/knowledge";
import { KNOWLEDGE_LIMITS } from "@crewbot/contracts/knowledge";
import {
  type ApplyBuildPlanInput,
  KB_BUILDER_LIMITS,
  KB_EXCLUDED_CATEGORIES,
  type KbBuilderCancelInput,
  type KbBuilderCancelResult,
  type KbBuilderEvent,
  type KbBuilderSendInput,
  type KbBuilderSendResult,
  type KbBuilderToolName,
  type KbBuildPlan,
  type KbBuildPlanBaseEntry,
  type KbBuildPlanItem,
  type KbBuildPlanTargetBase,
  type KbBuildProgressEvent,
  type KbBuildRun,
  type KbBuildRunDetail,
  type KbBuildRunIdInput,
  type KbEnvironmentReport,
  type KbExcludedCategory,
  type KbExcludedSample,
  type KbExcludedSummary,
  type KbExternalChannelAllowlistEntry,
  type KbInspectEnvInput,
  type KbScanItemSummary,
  type KbScanResult,
  type KbScanSourceInput,
  type KbSmokeVerifyInput,
  type KbSmokeVerifyQueryResult,
  type KbSmokeVerifyResult,
  type KbUndoBuildRunResult,
  parseApplyBuildPlanInput,
  parseKbBuildPlan,
} from "@crewbot/contracts/knowledge-builder";

export const ARCHITECT_DISK_SAFETY_MULTIPLIER = 1.5;
export const ARCHITECT_OVER_1GB_BYTES = 1024 * 1024 * 1024;

const REMOTE_TOKENS_PER_BYTE_MIN = 0.25;
const REMOTE_TOKENS_PER_BYTE_MAX = 0.6;
const REMOTE_CNY_PER_TOKEN_MIN = 0.000_000_7;
const REMOTE_CNY_PER_TOKEN_MAX = 0.000_001_5;

export type ArchitectDrawerMode = "minimized" | "collapsed" | "expanded";
export type ArchitectStep = "idle" | "scanning" | "plan" | "building" | "verify";
export type ExternalChannelType = Exclude<ChannelType, "desktop_channel">;

export interface ArchitectAgentOption {
  id: string;
  name: string;
  avatarColor?: string | undefined;
}

export interface ArchitectExternalChannelOption {
  channelId: string;
  channelType: ExternalChannelType;
  displayName: string;
  currentPolicyMode: ChannelPolicyMode;
  existingKbIds: string[];
}

export interface ArchitectModelSummary {
  provider: string;
  modelId: string;
  label: string;
  isLocal: boolean;
}

export interface ArchitectToolTraceItem {
  callId: string;
  toolName: KbBuilderToolName;
  status: "running" | "done";
  summary?: string | undefined;
  disclosedFileCount?: number | undefined;
  zeroExternalDisclosure?: boolean | undefined;
}

export interface ArchitectDisclosureSummary {
  disclosedFileCount: number;
  zeroExternalDisclosure: boolean;
  totalRedactedCount: number;
  modelLabel: string;
}

/** Platform-agnostic action contract injected into the shared Knowledge Architect UI. */
export interface KnowledgeArchitectCalls {
  pickDirectory?: (() => Promise<string | null>) | undefined;
  pickFiles?: (() => Promise<string[]>) | undefined;
  resolveDroppedPaths?: ((files: readonly File[]) => string[]) | undefined;
  scanSource: (input: KbScanSourceInput) => Promise<KbScanResult>;
  inspectEnv: (input: KbInspectEnvInput) => Promise<KbEnvironmentReport>;
  builderSend: (input: KbBuilderSendInput) => Promise<KbBuilderSendResult>;
  builderCancel: (input: KbBuilderCancelInput) => Promise<KbBuilderCancelResult>;
  applyBuildPlan: (input: ApplyBuildPlanInput) => Promise<KbBuildRunDetail>;
  getBuildRun: (input: KbBuildRunIdInput) => Promise<KbBuildRunDetail>;
  resumeBuildRun: (input: KbBuildRunIdInput) => Promise<KbBuildRunDetail>;
  cancelBuildRun: (input: KbBuildRunIdInput) => Promise<KbBuildRun>;
  undoBuildRun: (input: KbBuildRunIdInput) => Promise<KbUndoBuildRunResult>;
  verifyBuild: (input: KbSmokeVerifyInput) => Promise<KbSmokeVerifyResult>;
  updateBaseDefaultOpen: (kbId: string, defaultOpen: boolean) => Promise<KnowledgeBase>;
  listChannelPolicies: () => Promise<ChannelKbPolicy[]>;
  onBuilderEvent: (listener: (event: KbBuilderEvent) => void) => () => void;
  onBuildProgress: (listener: (event: KbBuildProgressEvent) => void) => () => void;
}

export interface ArchitectDynamicCostSummary {
  rawDirBytes: number;
  activeItemCount: number;
  excludedItemCount: number;
  selectedBytes: number;
  dedupSavedBytes: number;
  netNewDiskBytes: number;
  requiredDiskBytes: number;
  freeDiskBytes: number;
  diskEnough: boolean;
  over1GbWarning: boolean;
  estimatedTokensMin: number;
  estimatedTokensMax: number;
  estimatedCostCnyRange: [number, number];
  estimatedDurationSeconds: number;
  warnings: string[];
}

export type ConfirmPlanBlockReason = "submitting" | "disk_insufficient" | "no_active_items" | "invalid_base_name";

export interface ConfirmPlanCheck {
  allowed: boolean;
  reason: ConfirmPlanBlockReason | null;
}

export interface ArchitectExcludedCategoryRow {
  category: KbExcludedCategory;
  count: number;
  totalBytes: number;
  samples: KbExcludedSample[];
}

export interface ArchitectExcludedOverview {
  rows: ArchitectExcludedCategoryRow[];
  totalExcludedCount: number;
  totalExcludedBytes: number;
}

export type PlanFolderPathError = "absolute" | "traversal" | "invalid_chars" | "too_long";

export type PlanFolderPathResult = { ok: true; value: string } | { ok: false; reason: PlanFolderPathError };

export interface ArchitectPlanTreeItem {
  itemIndex: number;
  item: KbBuildPlanItem;
  scanItem: KbScanItemSummary | null;
}

export interface ArchitectPlanFolderGroup {
  folderPath: string;
  items: ArchitectPlanTreeItem[];
  activeCount: number;
  totalCount: number;
  totalBytes: number;
}

export interface ArchitectPlanBaseGroup {
  base: KbBuildPlanBaseEntry;
  folders: ArchitectPlanFolderGroup[];
  activeCount: number;
  totalCount: number;
  totalBytes: number;
}

export interface SmokeVerifyPartition {
  coreQueries: KbSmokeVerifyQueryResult[];
  outOfKbQuery: KbSmokeVerifyQueryResult | null;
  coreHitCount: number;
  refusalPassed: boolean;
}

export interface LocalFallbackPlanParams {
  scan: KbScanResult;
  env: KbEnvironmentReport | null;
  defaultSummary: string;
  planId?: string | undefined;
  targetBase?:
    | { mode: "existing"; kbId: string }
    | { mode: "create"; name: string; description?: string | undefined }
    | undefined;
  verifyQueries?: readonly string[] | undefined;
}

function isExternalChannelType(channelType: ChannelType): channelType is ExternalChannelType {
  return channelType !== "desktop_channel";
}

function normalizePosixSegmentKey(folderPath: string, title: string): string {
  const cleanFolder = folderPath.trim().replace(/^\/+|\/+$/g, "");
  const cleanTitle = title.trim();
  return cleanFolder ? `${cleanFolder}/${cleanTitle}`.toLowerCase() : cleanTitle.toLowerCase();
}

function matchScanItem(
  item: KbBuildPlanItem,
  byFref: ReadonlyMap<string, KbScanItemSummary>,
  byRelPath: ReadonlyMap<string, KbScanItemSummary>,
  byFilename: ReadonlyMap<string, KbScanItemSummary>,
): KbScanItemSummary | null {
  const direct = byFref.get(item.fileRefId);
  if (direct) return direct;
  const key = normalizePosixSegmentKey(item.folderPath, item.title);
  return byRelPath.get(key) ?? byFilename.get(item.title.trim().toLowerCase()) ?? null;
}

function buildScanItemLookups(scan: KbScanResult | null): {
  byFref: Map<string, KbScanItemSummary>;
  byRelPath: Map<string, KbScanItemSummary>;
  byFilename: Map<string, KbScanItemSummary>;
} {
  const byFref = new Map<string, KbScanItemSummary>();
  const byRelPath = new Map<string, KbScanItemSummary>();
  const byFilename = new Map<string, KbScanItemSummary>();
  if (!scan) return { byFref, byRelPath, byFilename };

  for (const entry of scan.items) {
    byFref.set(entry.fileRefId, entry);
    byRelPath.set(entry.relativePath.trim().toLowerCase(), entry);
    const filenameKey = entry.filename.trim().toLowerCase();
    if (!byFilename.has(filenameKey)) {
      byFilename.set(filenameKey, entry);
    }
  }
  return { byFref, byRelPath, byFilename };
}

/** Filters channel policies to external IM groups only (never desktop channels). */
export function extractExternalChannelOptions(policies: readonly ChannelKbPolicy[]): ArchitectExternalChannelOption[] {
  const seen = new Set<string>();
  const result: ArchitectExternalChannelOption[] = [];

  for (const policy of policies) {
    if (!isExternalChannelType(policy.channelType)) continue;
    if (seen.has(policy.channelId)) continue;
    seen.add(policy.channelId);
    result.push({
      channelId: policy.channelId,
      channelType: policy.channelType,
      displayName: policy.displayName.trim() || policy.channelId,
      currentPolicyMode: policy.policyMode,
      existingKbIds: [...policy.kbIds],
    });
  }

  return result.sort((left, right) => {
    const byType = left.channelType.localeCompare(right.channelType);
    if (byType !== 0) return byType;
    return left.displayName.localeCompare(right.displayName);
  });
}

/**
 * Builds the top-level `externalChannelAllowlist` argument for `applyBuildPlan`.
 * Returns `undefined` when the user has not manually opted in any external IM group.
 */
export function buildExternalChannelAllowlist(
  selectedChannelIds: readonly string[],
  channels: readonly ArchitectExternalChannelOption[],
  targetBaseRefs: readonly string[],
): KbExternalChannelAllowlistEntry[] | undefined {
  const cleanBaseRefs = [...new Set(targetBaseRefs.map((ref) => ref.trim()).filter((ref) => ref.length > 0))];
  if (selectedChannelIds.length === 0 || cleanBaseRefs.length === 0) return undefined;

  const selectedSet = new Set(selectedChannelIds);
  const entries: KbExternalChannelAllowlistEntry[] = [];
  for (const channel of channels) {
    if (!selectedSet.has(channel.channelId)) continue;
    entries.push({
      channelId: channel.channelId,
      channelType: channel.channelType,
      displayName: channel.displayName,
      targetBaseRefs: cleanBaseRefs,
    });
  }

  return entries.length > 0 ? entries : undefined;
}

function sanitizePlanTarget(target: KbBuildPlanTargetBase): KbBuildPlanTargetBase {
  if (target.mode === "existing") {
    return { mode: "existing", kbId: target.kbId };
  }
  return {
    mode: "create",
    name: target.name.trim(),
    ...(target.description !== undefined ? { description: target.description } : {}),
    ...(target.iconName !== undefined ? { iconName: target.iconName } : {}),
    ...(target.embeddingMode !== undefined ? { embeddingMode: target.embeddingMode } : {}),
    ...(target.chunkSize !== undefined ? { chunkSize: target.chunkSize } : {}),
    ...(target.chunkOverlap !== undefined ? { chunkOverlap: target.chunkOverlap } : {}),
  };
}

/**
 * Produces a strictly validated `ApplyBuildPlanInput` where UI-only fields (such as `defaultOpen`)
 * are stripped and external IM channels travel exclusively via `externalChannelAllowlist`.
 */
export function createApplyBuildPlanPayload(
  plan: KbBuildPlan,
  externalChannelAllowlist?: readonly KbExternalChannelAllowlistEntry[] | undefined,
): ApplyBuildPlanInput {
  const sanitizedPlan: KbBuildPlan = {
    planId: plan.planId,
    scanSessionId: plan.scanSessionId,
    summary: plan.summary.trim(),
    bases: plan.bases.map((entry) => ({
      refId: entry.refId,
      target: sanitizePlanTarget(entry.target),
      ...(entry.mountAgentIds && entry.mountAgentIds.length > 0
        ? { mountAgentIds: [...new Set(entry.mountAgentIds)] }
        : {}),
    })),
    items: plan.items.map((item) => ({
      fileRefId: item.fileRefId,
      targetBaseRef: item.targetBaseRef,
      folderPath: item.folderPath,
      title: item.title.trim(),
      ...(item.exclude !== undefined ? { exclude: item.exclude } : {}),
    })),
    recommendedVerifyQueries: plan.recommendedVerifyQueries
      .map((query) => query.trim())
      .filter((query) => query.length > 0)
      .slice(0, KB_BUILDER_LIMITS.maxVerifyCoreQueries),
  };

  const payload: ApplyBuildPlanInput = {
    plan: sanitizedPlan,
    ...(externalChannelAllowlist && externalChannelAllowlist.length > 0
      ? {
          externalChannelAllowlist: externalChannelAllowlist.map((entry) => ({
            channelId: entry.channelId,
            channelType: entry.channelType,
            ...(entry.displayName !== undefined ? { displayName: entry.displayName } : {}),
            targetBaseRefs: [...entry.targetBaseRefs],
          })),
        }
      : {}),
  };

  return parseApplyBuildPlanInput(payload);
}

/**
 * Recomputes selected volume, CAS-aware net disk requirement (`×1.5` safety margin), `>1 GiB` alert,
 * and remote token/cost estimates whenever the user toggles items or switches embedding mode.
 */
export function computeDynamicPlanCost(
  plan: KbBuildPlan,
  scan: KbScanResult | null,
  embeddingModeOverride?: KnowledgeEmbeddingMode | undefined,
): ArchitectDynamicCostSummary {
  let activeItemCount = 0;
  let excludedItemCount = 0;
  for (const item of plan.items) {
    if (item.exclude) excludedItemCount += 1;
    else activeItemCount += 1;
  }

  if (!scan) {
    return {
      rawDirBytes: 0,
      activeItemCount,
      excludedItemCount,
      selectedBytes: 0,
      dedupSavedBytes: 0,
      netNewDiskBytes: 0,
      requiredDiskBytes: 0,
      freeDiskBytes: 0,
      diskEnough: true,
      over1GbWarning: false,
      estimatedTokensMin: 0,
      estimatedTokensMax: 0,
      estimatedCostCnyRange: [0, 0],
      estimatedDurationSeconds: activeItemCount === 0 ? 0 : Math.max(1, Math.ceil(activeItemCount * 0.5)),
      warnings: [],
    };
  }

  const { byFref, byRelPath, byFilename } = buildScanItemLookups(scan);
  const seenHashes = new Set<string>();
  let selectedBytes = 0;
  let uniqueSelectedBytes = 0;
  let dedupSavedBytes = 0;
  let uniqueCount = 0;
  let matchedCount = 0;

  for (const item of plan.items) {
    if (item.exclude) continue;
    const scanItem = matchScanItem(item, byFref, byRelPath, byFilename);
    if (!scanItem) continue;
    matchedCount += 1;
    selectedBytes += scanItem.byteSize;
    if (seenHashes.has(scanItem.sha256)) {
      dedupSavedBytes += scanItem.byteSize;
    } else {
      seenHashes.add(scanItem.sha256);
      uniqueSelectedBytes += scanItem.byteSize;
      uniqueCount += 1;
    }
  }

  // If the LLM re-scanned under a new scanSessionId and items couldn't be matched by ref/path,
  // fall back proportionally to the scanned cost estimate rather than reporting zero bytes.
  const unmatchedFallback = activeItemCount > 0 && matchedCount === 0 && scan.admittedCount > 0;
  const fallbackRatio = unmatchedFallback ? Math.min(1, activeItemCount / scan.admittedCount) : 1;
  const effectiveUniqueBytes = unmatchedFallback
    ? Math.round(scan.costEstimate.filteredBytes * fallbackRatio)
    : uniqueSelectedBytes;
  const effectiveSelectedBytes = unmatchedFallback ? Math.round(scan.admittedBytes * fallbackRatio) : selectedBytes;
  const effectiveDedupSaved = unmatchedFallback ? Math.round(scan.dedupSavedBytes * fallbackRatio) : dedupSavedBytes;

  // Conservative CAS-safe upper bound: never underestimates disk required when some blobs pre-exist.
  const netNewDiskBytes =
    activeItemCount === 0
      ? 0
      : unmatchedFallback
        ? Math.round(scan.costEstimate.netNewDiskBytes * fallbackRatio)
        : Math.min(effectiveUniqueBytes, scan.costEstimate.netNewDiskBytes);

  const freeDiskBytes = scan.costEstimate.freeDiskBytes;
  const requiredDiskBytes = Math.ceil(netNewDiskBytes * ARCHITECT_DISK_SAFETY_MULTIPLIER);
  const diskEnough = freeDiskBytes >= requiredDiskBytes;
  const over1GbWarning = netNewDiskBytes > ARCHITECT_OVER_1GB_BYTES;

  const firstCreateBase = plan.bases.find((entry) => entry.target.mode === "create");
  const inferredMode: KnowledgeEmbeddingMode =
    embeddingModeOverride ??
    (firstCreateBase?.target.mode === "create" ? firstCreateBase.target.embeddingMode : undefined) ??
    (scan.costEstimate.estimatedTokensMax > 0 ? "remote" : "off");

  let estimatedTokensMin = 0;
  let estimatedTokensMax = 0;
  let estimatedCostCnyRange: [number, number] = [0, 0];

  if (inferredMode === "remote" && effectiveUniqueBytes > 0) {
    estimatedTokensMin = Math.max(1, Math.round(effectiveUniqueBytes * REMOTE_TOKENS_PER_BYTE_MIN));
    estimatedTokensMax = Math.max(estimatedTokensMin, Math.round(effectiveUniqueBytes * REMOTE_TOKENS_PER_BYTE_MAX));
    const minCny = Number((estimatedTokensMin * REMOTE_CNY_PER_TOKEN_MIN).toFixed(4));
    const maxCny = Number((estimatedTokensMax * REMOTE_CNY_PER_TOKEN_MAX).toFixed(4));
    estimatedCostCnyRange = [minCny, Math.max(minCny, maxCny)];
  }

  const effectiveUniqueCount = unmatchedFallback ? activeItemCount : uniqueCount;
  const estimatedDurationSeconds =
    effectiveUniqueCount === 0
      ? 0
      : Math.max(1, Math.ceil(effectiveUniqueCount * 0.5 + effectiveUniqueBytes / (2 * 1024 * 1024)));

  return {
    rawDirBytes: scan.costEstimate.rawDirBytes,
    activeItemCount,
    excludedItemCount,
    selectedBytes: effectiveSelectedBytes,
    dedupSavedBytes: effectiveDedupSaved,
    netNewDiskBytes,
    requiredDiskBytes,
    freeDiskBytes,
    diskEnough,
    over1GbWarning,
    estimatedTokensMin,
    estimatedTokensMax,
    estimatedCostCnyRange,
    estimatedDurationSeconds,
    warnings: [...scan.costEstimate.warnings],
  };
}

/** Enforces UI confirmation gates before calling `applyBuildPlan`. */
export function canConfirmBuildPlan(
  plan: KbBuildPlan,
  cost: ArchitectDynamicCostSummary,
  submitting: boolean,
): ConfirmPlanCheck {
  if (submitting) return { allowed: false, reason: "submitting" };
  if (!cost.diskEnough) return { allowed: false, reason: "disk_insufficient" };
  if (cost.activeItemCount === 0) return { allowed: false, reason: "no_active_items" };
  for (const entry of plan.bases) {
    if (entry.target.mode === "create" && entry.target.name.trim().length === 0) {
      return { allowed: false, reason: "invalid_base_name" };
    }
  }
  return { allowed: true, reason: null };
}

/** Extracts non-empty exclusion buckets in canonical category order. */
export function summarizeExcludedCategories(summary: KbExcludedSummary): ArchitectExcludedOverview {
  const rows: ArchitectExcludedCategoryRow[] = [];
  let totalExcludedCount = 0;
  let totalExcludedBytes = 0;

  for (const category of KB_EXCLUDED_CATEGORIES) {
    const group = summary[category];
    if (group.count <= 0) continue;
    rows.push({
      category,
      count: group.count,
      totalBytes: group.totalBytes,
      samples: [...group.samples],
    });
    totalExcludedCount += group.count;
    totalExcludedBytes += group.totalBytes;
  }

  return { rows, totalExcludedCount, totalExcludedBytes };
}

/** Validates a virtual target folder path against the `KbBuildPlanItem.folderPath` contract rules. */
export function normalizeAndValidatePlanFolderPath(raw: string): PlanFolderPathResult {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: "" };
  if (trimmed.length > KB_BUILDER_LIMITS.maxTargetPathChars) {
    return { ok: false, reason: "too_long" };
  }
  if (trimmed.startsWith("/") || trimmed.startsWith("\\") || trimmed.includes(":")) {
    return { ok: false, reason: "absolute" };
  }
  if (trimmed.includes("\\")) {
    return { ok: false, reason: "invalid_chars" };
  }
  const parts = trimmed.split("/");
  if (parts.some((part) => part === ".." || part === ".")) {
    return { ok: false, reason: "traversal" };
  }
  if (parts.some((part) => part.length === 0)) {
    return { ok: false, reason: "invalid_chars" };
  }
  return { ok: true, value: trimmed };
}

/** Groups plan items by target base and virtual folder path while retaining exact indices for edits. */
export function groupPlanItemsByBaseAndFolder(plan: KbBuildPlan, scan: KbScanResult | null): ArchitectPlanBaseGroup[] {
  const { byFref, byRelPath, byFilename } = buildScanItemLookups(scan);
  const baseFoldersMap = new Map<string, Map<string, ArchitectPlanTreeItem[]>>();

  for (const base of plan.bases) {
    baseFoldersMap.set(base.refId, new Map<string, ArchitectPlanTreeItem[]>());
  }

  for (let index = 0; index < plan.items.length; index += 1) {
    const item = plan.items[index];
    if (!item) continue;
    let folderMap = baseFoldersMap.get(item.targetBaseRef);
    if (!folderMap) {
      folderMap = new Map<string, ArchitectPlanTreeItem[]>();
      baseFoldersMap.set(item.targetBaseRef, folderMap);
    }
    const folderKey = item.folderPath.trim();
    const list = folderMap.get(folderKey) ?? [];
    list.push({
      itemIndex: index,
      item,
      scanItem: matchScanItem(item, byFref, byRelPath, byFilename),
    });
    folderMap.set(folderKey, list);
  }

  return plan.bases.map((base) => {
    const folderMap = baseFoldersMap.get(base.refId) ?? new Map<string, ArchitectPlanTreeItem[]>();
    const folderKeys = [...folderMap.keys()].sort((left, right) => {
      if (left === "" && right !== "") return -1;
      if (right === "" && left !== "") return 1;
      return left.localeCompare(right);
    });

    let baseActive = 0;
    let baseTotal = 0;
    let baseBytes = 0;

    const folders: ArchitectPlanFolderGroup[] = folderKeys.map((folderPath) => {
      const items = folderMap.get(folderPath) ?? [];
      let activeCount = 0;
      let totalBytes = 0;
      for (const entry of items) {
        if (!entry.item.exclude) {
          activeCount += 1;
          totalBytes += entry.scanItem?.byteSize ?? 0;
        }
      }
      baseActive += activeCount;
      baseTotal += items.length;
      baseBytes += totalBytes;
      return {
        folderPath,
        items,
        activeCount,
        totalCount: items.length,
        totalBytes,
      };
    });

    return {
      base,
      folders,
      activeCount: baseActive,
      totalCount: baseTotal,
      totalBytes: baseBytes,
    };
  });
}

export function togglePlanItemExcluded(plan: KbBuildPlan, itemIndex: number, excluded: boolean): KbBuildPlan {
  if (itemIndex < 0 || itemIndex >= plan.items.length) return plan;
  return {
    ...plan,
    items: plan.items.map((item, idx) => (idx === itemIndex ? { ...item, exclude: excluded } : item)),
  };
}

export function togglePlanFolderExcluded(
  plan: KbBuildPlan,
  targetBaseRef: string,
  folderPath: string,
  excluded: boolean,
): KbBuildPlan {
  const normalizedTarget = folderPath.trim();
  return {
    ...plan,
    items: plan.items.map((item) =>
      item.targetBaseRef === targetBaseRef && item.folderPath.trim() === normalizedTarget
        ? { ...item, exclude: excluded }
        : item,
    ),
  };
}

export function updatePlanItemFolderPath(plan: KbBuildPlan, itemIndex: number, folderPath: string): KbBuildPlan {
  if (itemIndex < 0 || itemIndex >= plan.items.length) return plan;
  const validated = normalizeAndValidatePlanFolderPath(folderPath);
  if (!validated.ok) return plan;
  return {
    ...plan,
    items: plan.items.map((item, idx) => (idx === itemIndex ? { ...item, folderPath: validated.value } : item)),
  };
}

function stripTrailingSeparators(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (/^[A-Za-z]:[\\/]*$/.test(trimmed)) return `${trimmed.slice(0, 2)}\\`;
  if (trimmed === "/") return "/";
  return trimmed.replace(/[\\/]+$/, "");
}

/** Browser-safe parent directory extraction supporting both Windows and POSIX separators. */
export function parentDirectoryOfPath(filePath: string): string | null {
  const cleaned = stripTrailingSeparators(filePath);
  if (!cleaned || cleaned === "/" || /^[A-Za-z]:\\$/.test(cleaned)) return null;
  const lastSlash = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  if (lastSlash < 0) return null;
  if (lastSlash === 0) return "/";
  const parent = cleaned.slice(0, lastSlash);
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}\\`;
  return parent;
}

/** Extracts a concise folder leaf label for path capsules. */
export function folderBaseName(dirPath: string): string {
  const cleaned = stripTrailingSeparators(dirPath);
  if (!cleaned) return "";
  const lastSlash = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  if (lastSlash < 0) return cleaned;
  const leaf = cleaned.slice(lastSlash + 1);
  return leaf || cleaned;
}

function splitPathParts(dirPath: string): { separator: "/" | "\\"; prefix: string; segments: string[] } {
  const usesBackslash = dirPath.includes("\\") && !dirPath.includes("/");
  const separator: "/" | "\\" = usesBackslash ? "\\" : "/";
  const cleaned = stripTrailingSeparators(dirPath);
  if (cleaned.startsWith("/")) {
    return {
      separator: "/",
      prefix: "/",
      segments: cleaned.slice(1).split("/").filter(Boolean),
    };
  }
  const driveMatch = /^([A-Za-z]:)(?:[\\/](.*))?$/.exec(cleaned);
  if (driveMatch?.[1]) {
    const rest = driveMatch[2] ?? "";
    return {
      separator,
      prefix: `${driveMatch[1]}${separator}`,
      segments: rest.split(/[\\/]+/).filter(Boolean),
    };
  }
  return {
    separator,
    prefix: "",
    segments: cleaned.split(/[\\/]+/).filter(Boolean),
  };
}

/**
 * Derives a common directory root and leaf filenames when the user drops or picks individual files,
 * since `kb_scan_source` requires a directory root.
 */
export function deriveScanRootFromSelectedFiles(
  filePaths: readonly string[],
): { rootPath: string; fileNames: string[] } | null {
  const parents: string[] = [];
  const fileNames: string[] = [];

  for (const raw of filePaths) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const parent = parentDirectoryOfPath(trimmed);
    if (!parent) continue;
    parents.push(parent);
    const leaf = folderBaseName(trimmed);
    if (leaf) fileNames.push(leaf);
  }

  const firstParent = parents[0];
  if (!firstParent) return null;
  if (parents.length === 1) {
    return { rootPath: firstParent, fileNames };
  }

  const base = splitPathParts(firstParent);
  let commonLen = base.segments.length;
  for (let i = 1; i < parents.length; i += 1) {
    const candidate = parents[i];
    if (!candidate) continue;
    const parts = splitPathParts(candidate);
    if (parts.prefix.toLowerCase() !== base.prefix.toLowerCase()) {
      return { rootPath: firstParent, fileNames };
    }
    const limit = Math.min(commonLen, parts.segments.length);
    let matched = 0;
    while (matched < limit) {
      const a = base.segments[matched];
      const b = parts.segments[matched];
      if (!a || !b) break;
      const same = base.separator === "\\" ? a.toLowerCase() === b.toLowerCase() : a === b;
      if (!same) break;
      matched += 1;
    }
    commonLen = matched;
  }

  const commonSegments = base.segments.slice(0, commonLen);
  if (commonSegments.length === 0) {
    return { rootPath: firstParent, fileNames };
  }
  const rootPath = `${base.prefix}${commonSegments.join(base.separator)}`;
  return { rootPath, fileNames };
}

function sanitizePlanTitle(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[/\\:]/g, "_")
    .replace(/\.\./g, "_")
    .trim()
    .slice(0, KNOWLEDGE_LIMITS.docTitle);
  if (!cleaned || cleaned === ".") return fallback;
  return cleaned;
}

function sanitizeSuggestedFolder(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter((part) => part.length > 0 && part !== "." && part !== ".." && !part.includes(":"))
    .join("/")
    .slice(0, KB_BUILDER_LIMITS.maxTargetPathChars);
  const checked = normalizeAndValidatePlanFolderPath(cleaned);
  return checked.ok ? checked.value : "";
}

/**
 * Builds a deterministic, contract-valid `KbBuildPlan` directly from local `KbScanResult` +
 * `KbEnvironmentReport` with zero LLM calls (used when no LLM is configured or planner fails).
 */
export function buildLocalFallbackPlan(params: LocalFallbackPlanParams): KbBuildPlan {
  const baseRef = "kb_local_1";
  const planId = params.planId ?? `plan_local_${params.scan.scanSessionId.replace(/[^A-Za-z0-9_-]/g, "")}`;

  const target: KbBuildPlanTargetBase =
    params.targetBase?.mode === "existing"
      ? { mode: "existing", kbId: params.targetBase.kbId }
      : {
          mode: "create",
          name: (params.targetBase?.name.trim() || params.scan.rootLabel.trim() || "Knowledge Base").slice(
            0,
            KNOWLEDGE_LIMITS.baseName,
          ),
          ...(params.targetBase?.description !== undefined
            ? { description: params.targetBase.description.slice(0, KNOWLEDGE_LIMITS.description) }
            : {}),
          ...(params.env?.recommendedEmbeddingMode !== undefined
            ? { embeddingMode: params.env.recommendedEmbeddingMode }
            : {}),
        };

  const items: KbBuildPlanItem[] = params.scan.items.slice(0, KB_BUILDER_LIMITS.maxPlanItems).map((item, idx) => ({
    fileRefId: item.fileRefId,
    targetBaseRef: baseRef,
    folderPath: sanitizeSuggestedFolder(item.suggestedFolder),
    title: sanitizePlanTitle(item.filename, `document_${idx + 1}`),
    ...(item.duplicateOfFileRefId !== null ? { exclude: true } : {}),
  }));

  const derivedQueries: string[] = [];
  if (params.verifyQueries && params.verifyQueries.length > 0) {
    for (const query of params.verifyQueries) {
      const trimmed = query.trim().slice(0, KNOWLEDGE_LIMITS.searchQuery);
      if (trimmed && !derivedQueries.includes(trimmed)) {
        derivedQueries.push(trimmed);
      }
      if (derivedQueries.length >= KB_BUILDER_LIMITS.maxVerifyCoreQueries) break;
    }
  } else {
    for (const item of items) {
      if (item.exclude) continue;
      const stem = item.title.replace(/\.[^.]+$/, "").trim();
      if (stem && !derivedQueries.includes(stem)) {
        derivedQueries.push(stem.slice(0, KNOWLEDGE_LIMITS.searchQuery));
      }
      if (derivedQueries.length >= KB_BUILDER_LIMITS.maxVerifyCoreQueries) break;
    }
  }

  return parseKbBuildPlan({
    planId: planId.slice(0, 64),
    scanSessionId: params.scan.scanSessionId,
    summary: params.defaultSummary.trim().slice(0, KB_BUILDER_LIMITS.maxPlanSummaryChars) || params.scan.rootLabel,
    bases: [{ refId: baseRef, target }],
    items,
    recommendedVerifyQueries: derivedQueries,
  });
}

/**
 * Resolves base IDs that require a post-apply `updateBase({ kbId, defaultOpen })` call,
 * because `defaultOpen` is intentionally outside `KbBuildPlanTargetBase`.
 */
export function resolveBaseIdsForDefaultOpen(
  plan: KbBuildPlan,
  run: KbBuildRun,
  defaultOpenByRef: Readonly<Record<string, boolean>>,
): Array<{ kbId: string; defaultOpen: boolean }> {
  const updates: Array<{ kbId: string; defaultOpen: boolean }> = [];
  let createdIdx = 0;

  for (const entry of plan.bases) {
    const desired = defaultOpenByRef[entry.refId];
    if (entry.target.mode === "create") {
      const createdKbId = run.createdNewKbIds[createdIdx];
      createdIdx += 1;
      if (createdKbId && desired === true) {
        updates.push({ kbId: createdKbId, defaultOpen: true });
      }
    } else if (desired !== undefined) {
      updates.push({ kbId: entry.target.kbId, defaultOpen: desired });
    }
  }

  return updates;
}

/** Separates real verification queries from the fixed out-of-KB refusal query. */
export function partitionSmokeVerifyResults(result: KbSmokeVerifyResult): SmokeVerifyPartition {
  const coreQueries: KbSmokeVerifyQueryResult[] = [];
  let outOfKbQuery: KbSmokeVerifyQueryResult | null = null;

  for (const entry of result.results) {
    if (entry.isOutOfKb) {
      outOfKbQuery = entry;
    } else {
      coreQueries.push(entry);
    }
  }

  const coreHitCount = coreQueries.filter((entry) => !entry.notFound).length;
  const refusalPassed = outOfKbQuery?.notFound === true;

  return {
    coreQueries,
    outOfKbQuery,
    coreHitCount,
    refusalPassed,
  };
}

/** Formats byte counts using compact SI/IEC-aligned technical units (B / KB / MB / GB). */
export function formatByteSize(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe === 0) return "0 B";
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  if (safe >= gb) return `${(safe / gb).toFixed(2)} GB`;
  if (safe >= mb) return `${(safe / mb).toFixed(1)} MB`;
  if (safe >= kb) return `${Math.round(safe / kb)} KB`;
  return `${Math.round(safe)} B`;
}
