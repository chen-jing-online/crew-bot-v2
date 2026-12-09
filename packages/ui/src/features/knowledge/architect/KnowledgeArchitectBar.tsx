import type { KnowledgeBase } from "@crewbot/contracts/knowledge";
import type {
  KbBuildPlan,
  KbBuildProgressEvent,
  KbBuildRunDetail,
  KbEnvironmentReport,
  KbScanResult,
  KbSmokeVerifyResult,
  KbUndoBuildRunResult,
} from "@crewbot/contracts/knowledge-builder";
import type { AppTextKey } from "@crewbot/i18n";
import {
  Badge,
  Button,
  Check,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  Cloud,
  ConfirmDialog,
  Cpu,
  DropdownMenu,
  FieldHost,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  IconButton,
  Input,
  ListChecks,
  Minimize2,
  Pause,
  Plus,
  Popover,
  Send,
  Sparkles,
  Square,
  Textarea,
  Type,
  X,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createEffect, createMemo, createSignal, For, Match, Show, Switch, untrack } from "solid-js";
import type { KnowledgeArchitectTriggerRequest } from "../knowledge-port";
import { ArchitectStepBuild } from "./ArchitectStepBuild";
import { ArchitectStepPlan } from "./ArchitectStepPlan";
import { type ArchitectScanPhase, ArchitectStepScan } from "./ArchitectStepScan";
import { ArchitectStepVerify, type ArchitectVerifyBaseOption } from "./ArchitectStepVerify";
import {
  type ArchitectAgentOption,
  type ArchitectDisclosureSummary,
  type ArchitectDrawerMode,
  type ArchitectExternalChannelOption,
  type ArchitectModelSummary,
  type ArchitectStep,
  type ArchitectToolTraceItem,
  buildExternalChannelAllowlist,
  buildLocalFallbackPlan,
  createApplyBuildPlanPayload,
  deriveScanRootFromSelectedFiles,
  extractExternalChannelOptions,
  folderBaseName,
  type KnowledgeArchitectCalls,
  resolveBaseIdsForDefaultOpen,
} from "./architect-types";

export interface KnowledgeArchitectBarProps {
  calls: KnowledgeArchitectCalls;
  bases: readonly KnowledgeBase[];
  selectedBase: KnowledgeBase | null;
  agents: readonly ArchitectAgentOption[];
  modelSummary?: ArchitectModelSummary | null | undefined;
  triggerRequest?: KnowledgeArchitectTriggerRequest | null | undefined;
  readerOpen?: boolean | undefined;
  onClearTriggerRequest?: (() => void) | undefined;
  onRefreshBases?: (() => Promise<void>) | undefined;
  onRefreshDocuments?: ((kbId?: string) => Promise<void>) | undefined;
  onSelectBase?: ((kbId: string) => void) | undefined;
  onAddToChat?: ((kbId: string) => void) | undefined;
  onImportFromLibrary?: (() => void) | undefined;
  onHighlightDoc?: ((docId: string) => void) | undefined;
  onOpenPreview?: ((docId: string) => void) | undefined;

  // Optional initial preview state for Storybook and deterministic unit tests
  initialMode?: ArchitectDrawerMode | undefined;
  initialStep?: ArchitectStep | undefined;
  initialRootPath?: string | undefined;
  initialScanPhase?: ArchitectScanPhase | undefined;
  initialScanResult?: KbScanResult | null | undefined;
  initialEnvReport?: KbEnvironmentReport | null | undefined;
  initialToolTrace?: readonly ArchitectToolTraceItem[] | undefined;
  initialStreamText?: string | undefined;
  initialDisclosure?: ArchitectDisclosureSummary | null | undefined;
  initialPlan?: KbBuildPlan | null | undefined;
  initialRunDetail?: KbBuildRunDetail | null | undefined;
  initialLiveProgress?: KbBuildProgressEvent | null | undefined;
  initialUndoResult?: KbUndoBuildRunResult | null | undefined;
  initialVerifyResult?: KbSmokeVerifyResult | null | undefined;
  initialExternalChannels?: readonly ArchitectExternalChannelOption[] | undefined;
}

const STEP_ORDER: readonly Exclude<ArchitectStep, "idle">[] = ["scanning", "plan", "building", "verify"];

const STEP_LABEL_KEYS: Readonly<Record<Exclude<ArchitectStep, "idle">, AppTextKey>> = {
  scanning: "knowledgeArchitect.step.scan",
  plan: "knowledgeArchitect.step.plan",
  building: "knowledgeArchitect.step.build",
  verify: "knowledgeArchitect.step.verify",
};

function stepIndex(step: ArchitectStep): number {
  if (step === "idle") return -1;
  return STEP_ORDER.indexOf(step);
}

function carriesDroppedFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") === true;
}

function countDraggedItems(transfer: DataTransfer | null): number {
  if (!transfer) return 1;
  if (transfer.items.length > 0) return transfer.items.length;
  if (transfer.files.length > 0) return transfer.files.length;
  return 1;
}

function hasDroppedDirectory(transfer: DataTransfer | null): boolean {
  if (!transfer) return false;
  for (const item of transfer.items) {
    if (item.kind !== "file") continue;
    if (item.webkitGetAsEntry()?.isDirectory === true) return true;
  }
  return false;
}

function extractDroppedFiles(transfer: DataTransfer | null): File[] {
  if (!transfer) return [];
  const files: File[] = [];
  for (const file of transfer.files) {
    files.push(file);
  }
  return files;
}

export function KnowledgeArchitectBar(props: KnowledgeArchitectBarProps) {
  const { t, errorMessage } = useText();

  let rootRef: HTMLElement | undefined;
  let textareaRef: HTMLTextAreaElement | undefined;
  const [rootEl, setRootEl] = createSignal<HTMLElement | undefined>(undefined);

  const [mode, setMode] = createSignal<ArchitectDrawerMode>(props.initialMode ?? "collapsed");
  const [step, setStep] = createSignal<ArchitectStep>(props.initialStep ?? "idle");
  const [prompt, setPrompt] = createSignal("");
  const [rootPath, setRootPath] = createSignal(props.initialRootPath ?? "");
  const [selectedFileNames, setSelectedFileNames] = createSignal<string[]>([]);
  const [manualPathOpen, setManualPathOpen] = createSignal(false);
  const [manualPathDraft, setManualPathDraft] = createSignal("");
  const [dragOver, setDragOver] = createSignal(false);
  const [dragCount, setDragCount] = createSignal(1);
  const [barNotice, setBarNotice] = createSignal<string | null>(null);
  const [endConfirmOpen, setEndConfirmOpen] = createSignal(false);

  // Step 1 state
  const [sessionId, setSessionId] = createSignal<string | null>(null);
  const [scanPhase, setScanPhase] = createSignal<ArchitectScanPhase>(props.initialScanPhase ?? "scanning");
  const [scanResult, setScanResult] = createSignal<KbScanResult | null>(props.initialScanResult ?? null);
  const [envReport, setEnvReport] = createSignal<KbEnvironmentReport | null>(props.initialEnvReport ?? null);
  const [toolTrace, setToolTrace] = createSignal<ArchitectToolTraceItem[]>(
    props.initialToolTrace ? props.initialToolTrace.map((item) => ({ ...item })) : [],
  );
  const [streamText, setStreamText] = createSignal(props.initialStreamText ?? "");
  const [disclosure, setDisclosure] = createSignal<ArchitectDisclosureSummary | null>(props.initialDisclosure ?? null);
  const [scanError, setScanError] = createSignal<string | null>(null);
  const [planningActive, setPlanningActive] = createSignal(false);

  // Step 2 state
  const [plan, setPlan] = createSignal<KbBuildPlan | null>(props.initialPlan ?? null);
  const [defaultOpenByRef, setDefaultOpenByRef] = createSignal<Record<string, boolean>>({});
  const [externalChannels, setExternalChannels] = createSignal<ArchitectExternalChannelOption[]>(
    props.initialExternalChannels ? props.initialExternalChannels.map((ch) => ({ ...ch })) : [],
  );
  // Anti-injection invariant: external IM groups start 100% unchecked.
  const [selectedExternalChannelIds, setSelectedExternalChannelIds] = createSignal<string[]>([]);
  const [applyingPlan, setApplyingPlan] = createSignal(false);
  const [applyError, setApplyError] = createSignal<string | null>(null);

  // Step 3 state
  const [runDetail, setRunDetail] = createSignal<KbBuildRunDetail | null>(props.initialRunDetail ?? null);
  const [liveProgress, setLiveProgress] = createSignal<KbBuildProgressEvent | null>(props.initialLiveProgress ?? null);
  const [undoResult, setUndoResult] = createSignal<KbUndoBuildRunResult | null>(props.initialUndoResult ?? null);
  const [busyBuildAction, setBusyBuildAction] = createSignal<"cancel" | "resume" | "undo" | null>(null);
  const [buildActionError, setBuildActionError] = createSignal<string | null>(null);

  // Step 4 state
  const [verifyResult, setVerifyResult] = createSignal<KbSmokeVerifyResult | null>(props.initialVerifyResult ?? null);
  const [verifying, setVerifying] = createSignal(false);
  const [verifyError, setVerifyError] = createSignal<string | null>(null);
  const [verifyKbId, setVerifyKbId] = createSignal<string>(
    props.initialVerifyResult?.kbId ?? props.initialRunDetail?.run.targetKbIds[0] ?? "",
  );

  let lastHandledTriggerNonce = 0;

  const modelLabel = createMemo(() => {
    const active = disclosure()?.modelLabel || props.modelSummary?.label;
    return active?.trim() || t("knowledgeArchitect.modelFallbackLabel");
  });

  const modelIsLocal = createMemo(() => envReport()?.activeModelIsLocal ?? props.modelSummary?.isLocal ?? false);

  const verifyBaseOptions = createMemo<ArchitectVerifyBaseOption[]>(() => {
    const ids = runDetail()?.run.targetKbIds ?? (verifyResult()?.kbId ? [verifyResult()?.kbId ?? ""] : []);
    const unique = [...new Set(ids.filter((id) => id.length > 0))];
    return unique.map((id) => ({
      id,
      name: props.bases.find((base) => base.id === id)?.name ?? id,
    }));
  });

  const activeBuildStatus = createMemo(() => liveProgress()?.status ?? runDetail()?.run.status ?? null);
  const buildCompleted = createMemo(() => liveProgress()?.completed ?? runDetail()?.run.completedItems ?? 0);
  const buildFailed = createMemo(() => liveProgress()?.failed ?? runDetail()?.run.failedItems ?? 0);
  const buildTotal = createMemo(() => liveProgress()?.total ?? runDetail()?.run.totalItems ?? 0);

  const activeBuildBaseName = createMemo(() => {
    const firstPlanBase = plan()?.bases[0];
    if (firstPlanBase?.target.mode === "create" && firstPlanBase.target.name.trim()) {
      return firstPlanBase.target.name.trim();
    }
    const kbId = runDetail()?.run.targetKbIds[0] ?? liveProgress()?.createdKbId;
    if (kbId) {
      const found = props.bases.find((base) => base.id === kbId);
      if (found) return found.name;
    }
    return props.selectedBase?.name ?? "";
  });

  const isInterruptedRun = createMemo(() => {
    const st = activeBuildStatus();
    if (!runDetail()) return false;
    return (st === "paused" || st === "cancelled") && buildTotal() > 0;
  });

  const edgeProgressPercent = createMemo(() => {
    const currentStep = step();
    if (currentStep === "idle") {
      if (isInterruptedRun() && buildTotal() > 0) {
        return Math.max(8, Math.min(95, Math.round(((buildCompleted() + buildFailed()) / buildTotal()) * 100)));
      }
      return 0;
    }
    if (currentStep === "scanning") {
      const phase = scanPhase();
      if (phase === "scanning") return 22;
      if (phase === "probing") return 32;
      if (phase === "planning") return 38;
      if (phase === "done") return 46;
      return 25;
    }
    if (currentStep === "plan") return 50;
    if (currentStep === "building") {
      const total = buildTotal();
      if (total <= 0) return activeBuildStatus() === "completed" ? 100 : 52;
      return Math.max(8, Math.min(100, Math.round(((buildCompleted() + buildFailed()) / total) * 100)));
    }
    return 100;
  });

  // Auto-minimize from both collapsed and expanded whenever .kb-workbench enters reading mode
  createEffect(
    () => rootEl(),
    (el) => {
      if (!el || typeof MutationObserver === "undefined") return;
      let observer: MutationObserver | undefined;
      let disposed = false;

      const attach = () => {
        if (disposed) return;
        const workbench = el.closest(".kb-workbench");
        if (!workbench) return;

        let wasReading = workbench.getAttribute("data-kb-reading") === "true";
        if (wasReading && untrack(mode) !== "minimized") {
          setMode("minimized");
        }

        observer = new MutationObserver(() => {
          const isReading = workbench.getAttribute("data-kb-reading") === "true";
          if (isReading && !wasReading && untrack(mode) !== "minimized") {
            setMode("minimized");
          }
          wasReading = isReading;
        });
        observer.observe(workbench, { attributes: true, attributeFilter: ["data-kb-reading"] });
      };

      if (el.closest(".kb-workbench")) {
        attach();
      } else {
        queueMicrotask(attach);
      }

      return () => {
        disposed = true;
        observer?.disconnect();
      };
    },
  );

  // Also support explicit readerOpen prop transitions
  createEffect(
    () => Boolean(props.readerOpen),
    (reading, prev) => {
      if (reading && !prev && untrack(mode) !== "minimized") {
        setMode("minimized");
      }
    },
  );

  async function refreshExternalChannels(): Promise<void> {
    try {
      const policies = await props.calls.listChannelPolicies();
      setExternalChannels(extractExternalChannelOptions(policies));
    } catch {
      // Non-blocking: empty external list preserves fail-closed default.
    }
  }

  // Subscribe to builder planner events
  createEffect(
    () => props.calls,
    (calls) =>
      calls.onBuilderEvent((event) => {
        const activeSid = sessionId();
        if (activeSid !== null && event.sessionId !== activeSid) return;
        if (activeSid === null) setSessionId(event.sessionId);

        switch (event.type) {
          case "text_delta":
            setStreamText((prev) => `${prev}${event.delta}`);
            break;
          case "tool_call":
            setToolTrace((prev) => [
              ...prev.filter((item) => item.callId !== event.callId),
              { callId: event.callId, toolName: event.toolName, status: "running" },
            ]);
            break;
          case "tool_result":
            setToolTrace((prev) =>
              prev.map((item) =>
                item.callId === event.callId
                  ? {
                      ...item,
                      status: "done",
                      summary: event.summary,
                      disclosedFileCount: event.disclosedFileCount,
                      zeroExternalDisclosure: event.zeroExternalDisclosure,
                    }
                  : item,
              ),
            );
            setDisclosure((prev) => ({
              disclosedFileCount: event.disclosedFileCount,
              zeroExternalDisclosure: event.zeroExternalDisclosure,
              totalRedactedCount: prev?.totalRedactedCount ?? 0,
              modelLabel: prev?.modelLabel || props.modelSummary?.label || "",
            }));
            break;
          case "plan_ready":
            setPlan(event.plan);
            setSelectedExternalChannelIds([]);
            setDefaultOpenByRef({});
            setScanPhase("done");
            setStep("plan");
            setMode("expanded");
            void refreshExternalChannels();
            break;
          case "error":
            setScanError(event.message);
            setScanPhase("error");
            break;
          case "done":
            setDisclosure({
              disclosedFileCount: event.result.disclosedFileCount,
              zeroExternalDisclosure: event.result.zeroExternalDisclosure,
              totalRedactedCount: event.result.totalRedactedCount,
              modelLabel: event.result.modelLabel,
            });
            if (event.result.plan) {
              setPlan(event.result.plan);
              setSelectedExternalChannelIds([]);
              setDefaultOpenByRef({});
              setScanPhase("done");
              setStep("plan");
              setMode("expanded");
              void refreshExternalChannels();
            }
            break;
        }
      }),
  );

  // Subscribe to live recoverable build progress events
  createEffect(
    () => props.calls,
    (calls) =>
      calls.onBuildProgress((event) => {
        const currentBuildId = runDetail()?.run.buildId;
        if (!currentBuildId || event.buildId !== currentBuildId) return;
        setLiveProgress(event);

        if (event.createdKbId) {
          void props.onRefreshBases?.();
        }
        if (event.createdDocId) {
          void props.onRefreshDocuments?.(event.createdKbId ?? undefined);
          props.onHighlightDoc?.(event.createdDocId);
        }

        if (
          event.status === "completed" ||
          event.status === "completed_with_errors" ||
          event.status === "cancelled" ||
          event.status === "paused"
        ) {
          void syncBuildRunDetail(
            event.buildId,
            event.status === "completed" || event.status === "completed_with_errors",
          );
        }
      }),
  );

  // React to workbench empty-state trigger buttons
  createEffect(
    () => props.triggerRequest ?? null,
    (req) => {
      if (!req || req.nonce === lastHandledTriggerNonce) return;
      lastHandledTriggerNonce = req.nonce;
      setMode("collapsed");
      setBarNotice(null);
      if (req.preset === "build-folder") {
        setPrompt(t("knowledgeArchitect.chipBuildPrompt"));
        void handlePickFolder();
      } else {
        setPrompt(t("knowledgeArchitect.chipOrganizePrompt"));
        void handlePickFolder();
      }
      props.onClearTriggerRequest?.();
    },
  );

  async function syncBuildRunDetail(buildId: string, autoVerifyIfReady: boolean): Promise<void> {
    try {
      const detail = await props.calls.getBuildRun({ buildId });
      setRunDetail(detail);
      await props.onRefreshBases?.();
      const firstKbId = detail.run.targetKbIds[0];
      if (firstKbId) {
        await props.onRefreshDocuments?.(firstKbId);
      }
      if (
        autoVerifyIfReady &&
        firstKbId &&
        detail.run.completedItems > 0 &&
        (detail.run.status === "completed" || detail.run.status === "completed_with_errors")
      ) {
        setVerifyKbId(firstKbId);
        await runSmokeVerify(firstKbId);
      }
    } catch {
      // Keep last known progress event visible.
    }
  }

  async function handlePickFolder(): Promise<void> {
    setBarNotice(null);
    if (!props.calls.pickDirectory) {
      setManualPathOpen(true);
      return;
    }
    try {
      const picked = await props.calls.pickDirectory();
      if (picked) {
        setRootPath(picked);
        setSelectedFileNames([]);
        setManualPathOpen(false);
      }
    } catch (error) {
      setBarNotice(errorMessage(error, t("knowledgeArchitect.scan.errorGeneric")));
    }
  }

  async function handlePickFiles(): Promise<void> {
    setBarNotice(null);
    if (!props.calls.pickFiles) {
      setManualPathOpen(true);
      return;
    }
    try {
      const picked = await props.calls.pickFiles();
      const derived = deriveScanRootFromSelectedFiles(picked);
      if (derived) {
        setRootPath(derived.rootPath);
        setSelectedFileNames(derived.fileNames);
        setManualPathOpen(false);
      }
    } catch (error) {
      setBarNotice(errorMessage(error, t("knowledgeArchitect.scan.errorGeneric")));
    }
  }

  function handleImportFromLibrary(): void {
    setBarNotice(null);
    if (props.onImportFromLibrary) {
      props.onImportFromLibrary();
      return;
    }
    setPrompt(t("knowledgeArchitect.chipLibraryPrompt"));
    textareaRef?.focus();
    rootRef?.dispatchEvent(new CustomEvent("kb-architect-import-library", { bubbles: true }));
  }

  function applyManualPath(): void {
    const cleaned = manualPathDraft().trim();
    if (!cleaned) return;
    setRootPath(cleaned);
    setSelectedFileNames([]);
    setManualPathDraft("");
    setManualPathOpen(false);
    setBarNotice(null);
  }

  function handleDrop(event: DragEvent): void {
    setDragOver(false);
    if (!carriesDroppedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();

    const files = extractDroppedFiles(event.dataTransfer);
    if (files.length === 0) return;
    const isDirDrop = hasDroppedDirectory(event.dataTransfer);
    const resolved = props.calls.resolveDroppedPaths?.(files) ?? [];
    if (resolved.length === 0) {
      setBarNotice(t("knowledgeArchitect.dropNoPathError"));
      return;
    }

    setBarNotice(null);
    if (isDirDrop) {
      const firstDir = resolved[0];
      if (firstDir) {
        setRootPath(firstDir);
        setSelectedFileNames([]);
      }
      return;
    }

    const derived = deriveScanRootFromSelectedFiles(resolved);
    if (derived) {
      setRootPath(derived.rootPath);
      setSelectedFileNames(derived.fileNames);
    } else if (resolved[0]) {
      setRootPath(resolved[0]);
      setSelectedFileNames([]);
    }
  }

  function buildEffectivePrompt(): string {
    const baseText = prompt().trim() || t("knowledgeArchitect.chipBuildPrompt");
    const pickedFiles = selectedFileNames();
    if (pickedFiles.length === 0) return baseText;
    const filterLine = t("knowledgeArchitect.filesFilterHint", { files: pickedFiles.join(", ") });
    return `${baseText}\n${filterLine}`;
  }

  async function refinePlanWithPrompt(): Promise<void> {
    const text = prompt().trim();
    if (!text || planningActive()) return;
    setPlanningActive(true);
    setScanError(null);
    setBarNotice(null);
    try {
      const targetRoot = rootPath().trim();
      const result = await props.calls.builderSend({
        ...(sessionId() ? { sessionId: sessionId() ?? undefined } : {}),
        prompt: text,
        ...(targetRoot ? { scanRootHint: targetRoot } : {}),
      });
      setSessionId(result.sessionId);
      setDisclosure({
        disclosedFileCount: result.disclosedFileCount,
        zeroExternalDisclosure: result.zeroExternalDisclosure,
        totalRedactedCount: result.totalRedactedCount,
        modelLabel: result.modelLabel,
      });
      if (result.plan) {
        setPlan(result.plan);
        setSelectedExternalChannelIds([]);
        setDefaultOpenByRef({});
        setScanPhase("done");
        setStep("plan");
        setMode("expanded");
        setPrompt("");
        await refreshExternalChannels();
      } else if (result.reply) {
        setStreamText(result.reply);
      }
    } catch (error) {
      setBarNotice(errorMessage(error, t("knowledgeArchitect.scan.errorGeneric")));
    } finally {
      setPlanningActive(false);
    }
  }

  async function startPlanning(): Promise<void> {
    if (step() === "plan" && scanResult() && prompt().trim()) {
      await refinePlanWithPrompt();
      return;
    }

    const targetRoot = rootPath().trim();
    if (!targetRoot) {
      setBarNotice(t("knowledgeArchitect.scan.needRootPath"));
      return;
    }

    setBarNotice(null);
    setScanError(null);
    setApplyError(null);
    setBuildActionError(null);
    setVerifyError(null);
    setUndoResult(null);
    setVerifyResult(null);
    setPlan(null);
    setSelectedExternalChannelIds([]);
    setDefaultOpenByRef({});
    setToolTrace([]);
    setStreamText("");
    setDisclosure(null);
    setMode("expanded");
    setStep("scanning");
    setScanPhase("scanning");
    setPlanningActive(true);

    let scanned: KbScanResult | null = null;
    let env: KbEnvironmentReport | null = null;

    try {
      scanned = await props.calls.scanSource({ rootPath: targetRoot });
      setScanResult(scanned);
      setDisclosure({
        disclosedFileCount: 0,
        zeroExternalDisclosure: true,
        totalRedactedCount: 0,
        modelLabel: props.modelSummary?.label ?? "",
      });

      setScanPhase("probing");
      env = await props.calls.inspectEnv({ scanSessionId: scanned.scanSessionId });
      setEnvReport(env);
      await refreshExternalChannels();

      setScanPhase("planning");
      const result = await props.calls.builderSend({
        ...(sessionId() ? { sessionId: sessionId() ?? undefined } : {}),
        prompt: buildEffectivePrompt(),
        scanRootHint: targetRoot,
      });
      setSessionId(result.sessionId);
      setDisclosure({
        disclosedFileCount: result.disclosedFileCount,
        zeroExternalDisclosure: result.zeroExternalDisclosure,
        totalRedactedCount: result.totalRedactedCount,
        modelLabel: result.modelLabel,
      });
      if (result.plan) {
        setPlan(result.plan);
        setSelectedExternalChannelIds([]);
        setDefaultOpenByRef({});
        setScanPhase("done");
        setStep("plan");
        setPrompt("");
      } else {
        setStreamText(result.reply);
        setScanPhase("error");
        setScanError(t("knowledgeArchitect.scan.errorGeneric"));
      }
    } catch (error) {
      setScanPhase("error");
      setScanError(errorMessage(error, t("knowledgeArchitect.scan.errorGeneric")));
    } finally {
      setPlanningActive(false);
    }
  }

  async function handleStopPlanning(): Promise<void> {
    const sid = sessionId();
    if (sid) {
      await props.calls.builderCancel({ sessionId: sid }).catch(() => undefined);
    }
    setPlanningActive(false);
    if (scanPhase() === "planning") {
      setScanPhase("error");
    }
  }

  function handleUseLocalFallback(): void {
    const scanned = scanResult();
    if (!scanned) return;
    const fallbackPlan = buildLocalFallbackPlan({
      scan: scanned,
      env: envReport(),
      defaultSummary: t("knowledgeArchitect.scan.fallbackSummary"),
    });
    setPlan(fallbackPlan);
    setSelectedExternalChannelIds([]);
    setDefaultOpenByRef({});
    setDisclosure({
      disclosedFileCount: 0,
      zeroExternalDisclosure: true,
      totalRedactedCount: 0,
      modelLabel: t("knowledgeArchitect.modelLocalBadge"),
    });
    setScanPhase("done");
    setScanError(null);
    setStep("plan");
    setMode("expanded");
  }

  // Direct UI-only build trigger (never called automatically by LLM)
  async function handleConfirmBuild(): Promise<void> {
    const currentPlan = plan();
    if (!currentPlan || applyingPlan()) return;
    setApplyingPlan(true);
    setApplyError(null);
    setUndoResult(null);
    setBuildActionError(null);

    try {
      const targetBaseRefs = currentPlan.bases.map((entry) => entry.refId);
      const externalAllowlist = buildExternalChannelAllowlist(
        selectedExternalChannelIds(),
        externalChannels(),
        targetBaseRefs,
      );
      const payload = createApplyBuildPlanPayload(currentPlan, externalAllowlist);
      const detail = await props.calls.applyBuildPlan(payload);
      setRunDetail(detail);
      setLiveProgress({
        buildId: detail.run.buildId,
        status: detail.run.status,
        completed: detail.run.completedItems,
        failed: detail.run.failedItems,
        total: detail.run.totalItems,
        currentItem: null,
        createdKbId: detail.run.createdNewKbIds[0] ?? null,
        createdDocId: null,
      });

      const defaultOpenUpdates = resolveBaseIdsForDefaultOpen(currentPlan, detail.run, defaultOpenByRef());
      for (const update of defaultOpenUpdates) {
        await props.calls.updateBaseDefaultOpen(update.kbId, update.defaultOpen).catch(() => undefined);
      }

      setStep("building");
      await props.onRefreshBases?.();
      const firstKbId = detail.run.targetKbIds[0];
      if (firstKbId) {
        props.onSelectBase?.(firstKbId);
        await props.onRefreshDocuments?.(firstKbId);
        setVerifyKbId(firstKbId);
      }

      if (
        (detail.run.status === "completed" || detail.run.status === "completed_with_errors") &&
        detail.run.completedItems > 0 &&
        firstKbId
      ) {
        await runSmokeVerify(firstKbId);
      }
    } catch (error) {
      setApplyError(errorMessage(error, t("knowledgeArchitect.build.applyFailed")));
    } finally {
      setApplyingPlan(false);
    }
  }

  async function handleCancelBuild(): Promise<void> {
    const buildId = runDetail()?.run.buildId;
    if (!buildId) return;
    setBusyBuildAction("cancel");
    setBuildActionError(null);
    try {
      const updatedRun = await props.calls.cancelBuildRun({ buildId });
      setRunDetail((prev) => (prev ? { ...prev, run: updatedRun } : null));
      setLiveProgress((prev) => (prev ? { ...prev, status: updatedRun.status, currentItem: null } : null));
    } catch (error) {
      setBuildActionError(errorMessage(error, t("knowledgeArchitect.build.actionFailed")));
    } finally {
      setBusyBuildAction(null);
    }
  }

  async function handleResumeRetry(): Promise<void> {
    const buildId = runDetail()?.run.buildId;
    if (!buildId) return;
    setBusyBuildAction("resume");
    setBuildActionError(null);
    try {
      const detail = await props.calls.resumeBuildRun({ buildId });
      setRunDetail(detail);
      setLiveProgress({
        buildId: detail.run.buildId,
        status: detail.run.status,
        completed: detail.run.completedItems,
        failed: detail.run.failedItems,
        total: detail.run.totalItems,
        currentItem: null,
        createdKbId: null,
        createdDocId: null,
      });
    } catch (error) {
      setBuildActionError(errorMessage(error, t("knowledgeArchitect.build.actionFailed")));
    } finally {
      setBusyBuildAction(null);
    }
  }

  async function handleUndoBuild(): Promise<void> {
    const buildId = runDetail()?.run.buildId;
    if (!buildId) return;
    setBusyBuildAction("undo");
    setBuildActionError(null);
    try {
      const undone = await props.calls.undoBuildRun({ buildId });
      setUndoResult(undone);
      setRunDetail((prev) => (prev ? { ...prev, run: { ...prev.run, status: "undone" } } : null));
      setLiveProgress((prev) => (prev ? { ...prev, status: "undone", currentItem: null } : null));
      await props.onRefreshBases?.();
      await props.onRefreshDocuments?.();
    } catch (error) {
      setBuildActionError(errorMessage(error, t("knowledgeArchitect.build.actionFailed")));
    } finally {
      setBusyBuildAction(null);
    }
  }

  async function runSmokeVerify(targetKbId?: string): Promise<void> {
    const kbId = targetKbId ?? verifyKbId() ?? runDetail()?.run.targetKbIds[0] ?? "";
    if (!kbId) return;
    setVerifyKbId(kbId);
    setStep("verify");
    setMode("expanded");
    setVerifying(true);
    setVerifyError(null);
    try {
      const queries = plan()?.recommendedVerifyQueries ?? [];
      const result = await props.calls.verifyBuild({ kbId, queries });
      setVerifyResult(result);
    } catch (error) {
      setVerifyError(errorMessage(error, t("knowledgeArchitect.verify.verifyFailed")));
    } finally {
      setVerifying(false);
    }
  }

  function resetSession(): void {
    setSessionId(null);
    setStep("idle");
    setScanResult(null);
    setEnvReport(null);
    setToolTrace([]);
    setStreamText("");
    setDisclosure(null);
    setScanError(null);
    setPlan(null);
    setDefaultOpenByRef({});
    setSelectedExternalChannelIds([]);
    setApplyError(null);
    setRunDetail(null);
    setLiveProgress(null);
    setUndoResult(null);
    setBuildActionError(null);
    setVerifyResult(null);
    setVerifyError(null);
    setBarNotice(null);
    setMode("collapsed");
  }

  const hasActiveWorkflow = createMemo(
    () => planningActive() || (step() === "building" && activeBuildStatus() === "running"),
  );

  function handleRequestEndSession(): void {
    if (hasActiveWorkflow()) {
      setEndConfirmOpen(true);
      return;
    }
    resetSession();
  }

  async function handleConfirmEndSession(): Promise<void> {
    setEndConfirmOpen(false);
    if (planningActive()) {
      await handleStopPlanning();
    }
    if (step() === "building" && activeBuildStatus() === "running") {
      await handleCancelBuild();
    }
    resetSession();
  }

  const showQuickChips = createMemo(
    () =>
      mode() === "collapsed" &&
      step() === "idle" &&
      !isInterruptedRun() &&
      prompt().trim().length === 0 &&
      !manualPathOpen(),
  );

  const collapsedStatusKind = createMemo<"interrupted" | "scanning" | "plan" | "building" | "verify" | null>(() => {
    if (mode() !== "collapsed" || dragOver()) return null;
    if (isInterruptedRun()) return "interrupted";
    if (step() === "scanning") return "scanning";
    if (step() === "plan" && plan()) return "plan";
    if (step() === "building" && runDetail()) return "building";
    if (step() === "verify") return "verify";
    return null;
  });

  const hideComposerInCollapsed = createMemo(() => collapsedStatusKind() === "building");

  const composerSendDisabled = createMemo(() => {
    if (step() === "idle") return !rootPath().trim() && !prompt().trim();
    return !prompt().trim();
  });

  return (
    <section
      ref={(el) => {
        rootRef = el;
        setRootEl(el);
      }}
      class="kb-arch-root"
      data-mode={mode()}
      data-dragging={dragOver() ? "true" : undefined}
      aria-label={t("knowledgeArchitect.regionLabel")}
      onDragEnter={(event) => {
        if (!carriesDroppedFiles(event)) return;
        setDragCount(countDraggedItems(event.dataTransfer));
        setDragOver(true);
      }}
      onDragOver={(event) => {
        if (!carriesDroppedFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setDragCount(countDraggedItems(event.dataTransfer));
      }}
      onDragLeave={(event) => {
        const current = event.currentTarget;
        if (event.relatedTarget instanceof Node && current.contains(event.relatedTarget)) return;
        setDragOver(false);
      }}
      onDrop={handleDrop}
    >
      <Show
        when={mode() !== "minimized"}
        fallback={
          <Button
            variant="outline"
            size="sm"
            type="button"
            class="kb-arch-mini"
            onClick={() => setMode(step() === "idle" && !isInterruptedRun() ? "collapsed" : "expanded")}
          >
            <Switch
              fallback={
                <>
                  <Sparkles class="kb-arch-mini-icon" aria-hidden="true" />
                  <span>{t("knowledgeArchitect.openButton")}</span>
                </>
              }
            >
              <Match when={step() === "building" && activeBuildStatus() === "running"}>
                <span class="kb-arch-spin-dot" aria-hidden="true" />
                <span class="kb-arch-num">
                  {t("knowledgeArchitect.mini.building", { percent: String(edgeProgressPercent()) })}
                </span>
                <span class="kb-arch-mini-edge" style={{ width: `${edgeProgressPercent()}%` }} aria-hidden="true" />
              </Match>
              <Match when={step() === "scanning" && planningActive()}>
                <span class="kb-arch-spin-dot" aria-hidden="true" />
                <span>{t("knowledgeArchitect.mini.scanning")}</span>
                <span class="kb-arch-mini-edge" style={{ width: `${edgeProgressPercent()}%` }} aria-hidden="true" />
              </Match>
              <Match when={step() === "verify"}>
                <CircleCheck class="kb-arch-mini-icon kb-arch-ok-text" aria-hidden="true" />
                <span>{t("knowledgeArchitect.mini.verifyReady")}</span>
              </Match>
            </Switch>
          </Button>
        }
      >
        <div class="kb-arch-shell">
          <Show when={showQuickChips()}>
            <div class="kb-arch-quick-chips">
              <Button
                variant="outline"
                size="sm"
                type="button"
                class="kb-arch-quick-chip"
                onClick={() => {
                  setPrompt(t("knowledgeArchitect.chipBuildPrompt"));
                  void handlePickFolder();
                }}
              >
                <FolderOpen aria-hidden="true" />
                <span>{t("knowledgeArchitect.chipBuildFromFolder")}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                type="button"
                class="kb-arch-quick-chip"
                onClick={handleImportFromLibrary}
              >
                <FolderInput aria-hidden="true" />
                <span>{t("knowledgeArchitect.chipImportFromLibrary")}</span>
              </Button>
              <Show
                when={props.selectedBase}
                fallback={
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    class="kb-arch-quick-chip"
                    onClick={() => {
                      setPrompt(t("knowledgeArchitect.chipDownloadsPdfPrompt"));
                      void handlePickFolder();
                    }}
                  >
                    <FileText aria-hidden="true" />
                    <span>{t("knowledgeArchitect.chipOrganizePdfs")}</span>
                  </Button>
                }
              >
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  class="kb-arch-quick-chip"
                  onClick={() => {
                    setPrompt(t("knowledgeArchitect.chipOrganizePrompt"));
                    void handlePickFolder();
                  }}
                >
                  <Sparkles aria-hidden="true" />
                  <span>{t("knowledgeArchitect.chipOrganizeCurrent")}</span>
                </Button>
              </Show>
            </div>
          </Show>

          {/* Single Growing Container */}
          <div
            class="kb-arch-card"
            data-mode={mode()}
            data-has-status={collapsedStatusKind() ? "true" : undefined}
            data-dragging={dragOver() ? "true" : undefined}
          >
            {/* 2px Ice-Blue Hairline Progress along top edge */}
            <Show when={edgeProgressPercent() > 0}>
              <div class="kb-arch-edge" aria-hidden="true">
                <span class="kb-arch-edge-fill" style={{ width: `${edgeProgressPercent()}%` }} />
              </div>
            </Show>

            {/* Expanded Header + Body (grows upward cleanly inside the same container) */}
            <Show when={mode() === "expanded"}>
              <header class="kb-arch-sheet-head">
                <div class="kb-arch-sheet-title-group">
                  <Sparkles class="kb-arch-accent-icon" aria-hidden="true" />
                  <strong class="kb-arch-sheet-title">{t("knowledgeArchitect.title")}</strong>
                </div>

                <ol class="kb-arch-stepper">
                  <For each={STEP_ORDER}>
                    {(itemStep, idx) => {
                      const activeIdx = () => stepIndex(step());
                      const state = () => (idx() < activeIdx() ? "done" : idx() === activeIdx() ? "active" : "pending");
                      return (
                        <>
                          <Show when={idx() > 0}>
                            <li class="kb-arch-stepper-line" aria-hidden="true" />
                          </Show>
                          <li class="kb-arch-stepper-item" data-state={state()}>
                            <Show
                              when={state() === "done"}
                              fallback={<span class="kb-arch-stepper-num">{idx() + 1}</span>}
                            >
                              <Check class="kb-arch-stepper-check" aria-hidden="true" />
                            </Show>
                            <span class="kb-arch-stepper-label">{t(STEP_LABEL_KEYS[itemStep])}</span>
                          </li>
                        </>
                      );
                    }}
                  </For>
                </ol>

                <span class="kb-arch-foot-spacer" />

                <div class="kb-arch-sheet-controls">
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    type="button"
                    label={t("knowledgeArchitect.collapse")}
                    tooltip={t("knowledgeArchitect.collapse")}
                    onClick={() => setMode("collapsed")}
                  >
                    <ChevronDown />
                  </IconButton>
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    type="button"
                    label={t("knowledgeArchitect.endSession")}
                    tooltip={t("knowledgeArchitect.endSession")}
                    onClick={handleRequestEndSession}
                  >
                    <X />
                  </IconButton>
                </div>
              </header>

              <div class="kb-arch-sheet-body">
                <Switch>
                  <Match when={step() === "scanning"}>
                    <ArchitectStepScan
                      phase={scanPhase()}
                      scanResult={scanResult()}
                      envReport={envReport()}
                      toolTrace={toolTrace()}
                      streamText={streamText()}
                      disclosure={disclosure()}
                      errorMessage={scanError()}
                      canUseLocalFallback={scanResult() !== null}
                      onUseLocalFallback={handleUseLocalFallback}
                      onRetry={() => void startPlanning()}
                    />
                  </Match>
                  <Match when={step() === "plan" && plan()}>
                    {(currentPlan) => (
                      <ArchitectStepPlan
                        plan={currentPlan()}
                        scanResult={scanResult()}
                        envReport={envReport()}
                        disclosure={disclosure()}
                        existingBases={props.bases}
                        agents={props.agents}
                        externalChannels={externalChannels()}
                        defaultOpenByRef={defaultOpenByRef()}
                        selectedExternalChannelIds={selectedExternalChannelIds()}
                        submitting={applyingPlan()}
                        applyError={applyError()}
                        onUpdatePlan={setPlan}
                        onToggleDefaultOpen={(baseRef, enabled) =>
                          setDefaultOpenByRef((prev) => ({ ...prev, [baseRef]: enabled }))
                        }
                        onToggleExternalChannel={(channelId, checked) =>
                          setSelectedExternalChannelIds((prev) =>
                            checked
                              ? prev.includes(channelId)
                                ? prev
                                : [...prev, channelId]
                              : prev.filter((id) => id !== channelId),
                          )
                        }
                        onBackToEdit={() => setStep("idle")}
                        onConfirmBuild={() => void handleConfirmBuild()}
                      />
                    )}
                  </Match>
                  <Match when={step() === "building"}>
                    <ArchitectStepBuild
                      runDetail={runDetail()}
                      liveProgress={liveProgress()}
                      undoResult={undoResult()}
                      busyAction={busyBuildAction()}
                      actionError={buildActionError()}
                      targetBaseName={activeBuildBaseName()}
                      onCancelBuild={() => void handleCancelBuild()}
                      onResumeRetry={() => void handleResumeRetry()}
                      onUndoBuild={() => void handleUndoBuild()}
                      onRunVerify={() => void runSmokeVerify()}
                    />
                  </Match>
                  <Match when={step() === "verify"}>
                    <ArchitectStepVerify
                      verifyResult={verifyResult()}
                      verifying={verifying()}
                      verifyError={verifyError()}
                      targetBases={verifyBaseOptions()}
                      selectedKbId={verifyKbId()}
                      onSelectKbId={(nextKbId) => {
                        setVerifyKbId(nextKbId);
                        void runSmokeVerify(nextKbId);
                      }}
                      onRerun={() => void runSmokeVerify(verifyKbId())}
                      onAdjust={() => {
                        if (plan()) {
                          setStep("plan");
                        } else {
                          setMode("collapsed");
                          textareaRef?.focus();
                        }
                      }}
                      onAddToChat={props.onAddToChat}
                      onOpenDocument={props.onOpenPreview}
                      onDone={() => {
                        const kbId = verifyKbId() || verifyResult()?.kbId;
                        if (kbId) props.onSelectBase?.(kbId);
                        setMode("collapsed");
                      }}
                    />
                  </Match>
                </Switch>
              </div>
            </Show>

            {/* Collapsed live status & interrupted-run recovery banner */}
            <Show when={collapsedStatusKind()}>
              {(kind) => (
                <div class="kb-arch-status" data-no-composer={hideComposerInCollapsed() ? "true" : undefined}>
                  <Switch>
                    <Match when={kind() === "interrupted"}>
                      <span class="kb-arch-num">
                        {t("knowledgeArchitect.status.interrupted", {
                          completed: String(buildCompleted()),
                          total: String(buildTotal()),
                        })}
                      </span>
                      <span class="kb-arch-foot-spacer" />
                      <Button
                        variant="default"
                        size="xs"
                        type="button"
                        onClick={() => {
                          setStep("building");
                          setMode("expanded");
                          void handleResumeRetry();
                        }}
                      >
                        {t("knowledgeArchitect.status.resumeBuild")}
                      </Button>
                    </Match>

                    <Match when={kind() === "scanning"}>
                      <span class="kb-arch-spin-dot" aria-hidden="true" />
                      <span class="kb-arch-truncate">
                        {t("knowledgeArchitect.status.scanning", {
                          path: rootPath() || folderBaseName(rootPath()),
                        })}
                      </span>
                      <Show when={scanResult()}>
                        {(scan) => (
                          <span class="kb-arch-dim-text kb-arch-num">
                            {t("knowledgeArchitect.status.scanningCount", {
                              count: String(scan().totalCandidatesSeen),
                            })}
                          </span>
                        )}
                      </Show>
                      <span class="kb-arch-foot-spacer" />
                      <Button variant="link" size="xs" type="button" onClick={() => setMode("expanded")}>
                        {t("knowledgeArchitect.expand")}
                      </Button>
                      <Show when={planningActive()}>
                        <Button variant="ghost" size="xs" type="button" onClick={() => void handleStopPlanning()}>
                          {t("knowledgeArchitect.stop")}
                        </Button>
                      </Show>
                    </Match>

                    <Match when={kind() === "plan"}>
                      <ListChecks class="kb-arch-status-icon" aria-hidden="true" />
                      <span class="kb-arch-truncate kb-arch-num">
                        {t("knowledgeArchitect.status.planReady", {
                          bases: String(plan()?.bases.length ?? 1),
                          files: String(plan()?.items.filter((i) => !i.exclude).length ?? 0),
                        })}
                      </span>
                      <span class="kb-arch-foot-spacer" />
                      <Button variant="default" size="xs" type="button" onClick={() => setMode("expanded")}>
                        {t("knowledgeArchitect.status.viewPlan")}
                      </Button>
                    </Match>

                    <Match when={kind() === "building"}>
                      <span class="kb-arch-spin-dot" aria-hidden="true" />
                      <span class="kb-arch-truncate">
                        {t("knowledgeArchitect.status.building", { name: activeBuildBaseName() })}
                      </span>
                      <strong class="kb-arch-num">{`${buildCompleted()} / ${buildTotal()}`}</strong>
                      <Show when={buildFailed() > 0}>
                        <span class="kb-arch-bad-text kb-arch-num">
                          {t("knowledgeArchitect.status.buildingFailed", { count: String(buildFailed()) })}
                        </span>
                      </Show>
                      <span class="kb-arch-foot-spacer" />
                      <Button variant="ghost" size="xs" type="button" onClick={() => void handleCancelBuild()}>
                        <Pause aria-hidden="true" />
                        <span>{t("knowledgeArchitect.build.pauseCancel")}</span>
                      </Button>
                      <Button variant="link" size="xs" type="button" onClick={() => setMode("expanded")}>
                        {t("knowledgeArchitect.expand")}
                      </Button>
                    </Match>

                    <Match when={kind() === "verify"}>
                      <CircleCheck class="kb-arch-status-icon kb-arch-ok-text" aria-hidden="true" />
                      <span>{t("knowledgeArchitect.status.verifyReady")}</span>
                      <span class="kb-arch-foot-spacer" />
                      <Button variant="default" size="xs" type="button" onClick={() => setMode("expanded")}>
                        {t("knowledgeArchitect.expand")}
                      </Button>
                    </Match>
                  </Switch>
                </div>
              )}
            </Show>

            {/* Bottom composer input bar (stays pinned and usable in both collapsed & expanded mode) */}
            <Show when={!hideComposerInCollapsed()}>
              <div class="kb-arch-composer-wrap">
                <Show when={manualPathOpen()}>
                  <div class="kb-arch-manual-path-row">
                    <Input
                      size="sm"
                      value={manualPathDraft()}
                      placeholder={t("knowledgeArchitect.manualPathPlaceholder")}
                      aria-label={t("knowledgeArchitect.enterPathManually")}
                      onValueChange={setManualPathDraft}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          applyManualPath();
                        }
                      }}
                    />
                    <Button variant="outline" size="sm" type="button" onClick={applyManualPath}>
                      {t("knowledgeArchitect.manualPathApply")}
                    </Button>
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      type="button"
                      label={t("common.cancel")}
                      onClick={() => setManualPathOpen(false)}
                    >
                      <X />
                    </IconButton>
                  </div>
                </Show>

                <Show when={barNotice()}>
                  {(notice) => <p class="kb-arch-field-error kb-arch-bar-notice">{notice()}</p>}
                </Show>

                <FieldHost
                  class="kb-arch-composer-card"
                  data-embedded={mode() === "expanded" || collapsedStatusKind() !== null ? "true" : undefined}
                  data-dragging={dragOver() ? "true" : undefined}
                >
                  <DropdownMenu.Root placement="top-start" gutter={6}>
                    <DropdownMenu.Trigger
                      class="kb-arch-icon-trigger"
                      aria-label={t("knowledgeArchitect.pickSource")}
                      title={t("knowledgeArchitect.pickSource")}
                    >
                      <Plus aria-hidden="true" />
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content class="ui-action-menu kb-arch-portal-menu" data-kb-top-layer="">
                        <DropdownMenu.Item onSelect={() => void handlePickFolder()}>
                          <FolderOpen aria-hidden="true" />
                          <span>{t("knowledgeArchitect.pickFolder")}</span>
                        </DropdownMenu.Item>
                        <DropdownMenu.Item onSelect={() => void handlePickFiles()}>
                          <FileText aria-hidden="true" />
                          <span>{t("knowledgeArchitect.pickFiles")}</span>
                        </DropdownMenu.Item>
                        <DropdownMenu.Item onSelect={handleImportFromLibrary}>
                          <FolderInput aria-hidden="true" />
                          <span>{t("knowledgeArchitect.pickFromLibrary")}</span>
                        </DropdownMenu.Item>
                        <DropdownMenu.Separator />
                        <DropdownMenu.Item onSelect={() => setManualPathOpen(true)}>
                          <Type aria-hidden="true" />
                          <span>{t("knowledgeArchitect.enterPathManually")}</span>
                        </DropdownMenu.Item>
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>

                  <div class="kb-arch-input-wrap">
                    <Show
                      when={!dragOver()}
                      fallback={
                        <div class="kb-arch-drag-hint" aria-live="polite">
                          <FolderInput aria-hidden="true" />
                          <span>{t("knowledgeArchitect.dropReleaseCount", { count: String(dragCount()) })}</span>
                        </div>
                      }
                    >
                      <Show when={rootPath()}>
                        <span class="kb-arch-path-capsule" title={rootPath()}>
                          <Folder class="kb-arch-capsule-icon" aria-hidden="true" />
                          <span class="kb-arch-truncate">{folderBaseName(rootPath())}</span>
                          <Show when={selectedFileNames().length > 0}>
                            <Badge variant="info-light">{String(selectedFileNames().length)}</Badge>
                          </Show>
                          <IconButton
                            variant="ghost"
                            size="icon-xs"
                            type="button"
                            class="kb-arch-capsule-remove"
                            label={t("knowledgeArchitect.removePath")}
                            onClick={() => {
                              setRootPath("");
                              setSelectedFileNames([]);
                            }}
                          >
                            <X />
                          </IconButton>
                        </span>
                      </Show>

                      <Textarea
                        ref={(el) => {
                          textareaRef = el;
                        }}
                        size="sm"
                        rows={1}
                        class="kb-arch-textarea"
                        value={prompt()}
                        placeholder={
                          mode() === "expanded"
                            ? t("knowledgeArchitect.expandedInputPlaceholder")
                            : t("knowledgeArchitect.inputPlaceholder")
                        }
                        aria-label={t("knowledgeArchitect.inputLabel")}
                        onValueChange={setPrompt}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault();
                            if (!planningActive()) void startPlanning();
                          }
                        }}
                      />
                    </Show>
                  </div>

                  <div class="kb-arch-bar-actions">
                    <Popover.Root placement="top-end" gutter={6}>
                      <Popover.Trigger
                        class="kb-arch-model-pill"
                        aria-label={t("knowledgeArchitect.modelTriggerLabel")}
                        title={modelLabel()}
                      >
                        <Show when={modelIsLocal()} fallback={<Cloud aria-hidden="true" />}>
                          <Cpu aria-hidden="true" />
                        </Show>
                        <span class="kb-arch-model-pill-label">{modelLabel()}</span>
                        <ChevronDown aria-hidden="true" />
                      </Popover.Trigger>
                      <Popover.Portal>
                        <Popover.Content class="kb-arch-model-popover" data-kb-top-layer="">
                          <div class="kb-arch-card-header-row">
                            <strong class="kb-arch-card-heading">{t("knowledgeArchitect.modelPopoverTitle")}</strong>
                            <Badge variant={modelIsLocal() ? "success-light" : "info-light"}>
                              {modelIsLocal()
                                ? t("knowledgeArchitect.modelLocalBadge")
                                : t("knowledgeArchitect.modelCloudBadge")}
                            </Badge>
                          </div>
                          <p class="kb-arch-mono-meta">{modelLabel()}</p>
                          <p class="kb-arch-muted-copy">
                            {modelIsLocal()
                              ? t("knowledgeArchitect.modelLocalHint")
                              : t("knowledgeArchitect.modelCloudHint")}
                          </p>
                        </Popover.Content>
                      </Popover.Portal>
                    </Popover.Root>

                    <Show when={step() !== "idle" && mode() === "collapsed"}>
                      <IconButton
                        variant="ghost"
                        size="icon-xs"
                        type="button"
                        label={t("knowledgeArchitect.expand")}
                        onClick={() => setMode("expanded")}
                      >
                        <ChevronUp />
                      </IconButton>
                    </Show>

                    <Show when={mode() === "collapsed"}>
                      <IconButton
                        variant="ghost"
                        size="icon-xs"
                        type="button"
                        label={t("knowledgeArchitect.minimize")}
                        onClick={() => setMode("minimized")}
                      >
                        <Minimize2 />
                      </IconButton>
                    </Show>

                    <Show
                      when={planningActive()}
                      fallback={
                        <IconButton
                          variant="default"
                          size="icon-sm"
                          type="button"
                          class="kb-arch-send-btn"
                          label={t("knowledgeArchitect.send")}
                          disabled={composerSendDisabled()}
                          onClick={() => void startPlanning()}
                        >
                          <Send />
                        </IconButton>
                      }
                    >
                      <IconButton
                        variant="outline"
                        size="icon-sm"
                        type="button"
                        class="kb-arch-send-btn"
                        label={t("knowledgeArchitect.stop")}
                        onClick={() => void handleStopPlanning()}
                      >
                        <Square />
                      </IconButton>
                    </Show>
                  </div>
                </FieldHost>
              </div>
            </Show>
          </div>
        </div>
      </Show>

      <ConfirmDialog
        open={endConfirmOpen()}
        tone="destructive"
        initialFocus="cancel"
        title={t("knowledgeArchitect.endSessionConfirmTitle")}
        description={t("knowledgeArchitect.endSessionConfirmDesc")}
        cancelLabel={t("common.cancel")}
        confirmLabel={t("knowledgeArchitect.endSessionConfirmBtn")}
        onCancel={() => setEndConfirmOpen(false)}
        onConfirm={() => void handleConfirmEndSession()}
      />
    </section>
  );
}
