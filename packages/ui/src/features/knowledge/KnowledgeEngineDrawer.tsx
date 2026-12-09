import type {
  EmbeddingProbeResult,
  KnowledgeEmbeddingMode,
  KnowledgeEngineSettings,
  KnowledgeOcrMode,
  KnowledgeRerankMode,
  OnnxDownloadProgress,
  OnnxModelPreset,
  OnnxRuntimeStatus,
  UpdateKnowledgeEngineSettingsInput,
} from "@crewbot/contracts/knowledge";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  AlertTitle,
  Badge,
  Button,
  Check,
  ConfirmDialog,
  Dialog,
  Download,
  Field,
  FieldHost,
  IconButton,
  Input,
  Link2,
  Spinner,
  SwitchField,
  Trash2,
  TriangleAlert,
  X,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { KnowledgePort } from "./knowledge-port";

export interface KnowledgeEngineDrawerProps {
  open: boolean;
  port: KnowledgePort;
  hasAnyDocuments: boolean;
  baseCount?: number | undefined;
  totalDocCount?: number | undefined;
  initialSection?: "embedding" | "rerank" | "ocr" | undefined;
  onClose: () => void;
  onReindexed?: ((queuedCount: number) => void) | undefined;
}

const EMBEDDING_MODES: readonly KnowledgeEmbeddingMode[] = ["off", "local_onnx", "remote"];

/**
 * Right slide-out Knowledge Engine Settings Drawer:
 * - 3-item vertical radio list (`off` / `local_onnx` / `remote`) expanding in-place
 * - Local ONNX ModelScope preset rows + 2px hairline download progress + `.ui-field-host` mirror + 3 readiness checks
 * - Optional `/rerank` config & live connectivity test
 * - Optional Vision OCR toggle with explicit Qwen-VL privacy notice
 * - Destructive `ConfirmDialog` triggering `reindexAll` whenever Embedding or OCR settings changed
 */
export function KnowledgeEngineDrawer(props: KnowledgeEngineDrawerProps): JSX.Element {
  const { t, errorMessage } = useText();

  const [loading, setLoading] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [savedNotice, setSavedNotice] = createSignal<string | null>(null);

  const [savedSettings, setSavedSettings] = createSignal<KnowledgeEngineSettings | null>(null);
  const [embeddingMode, setEmbeddingMode] = createSignal<KnowledgeEmbeddingMode>("off");
  const [remoteBaseUrl, setRemoteBaseUrl] = createSignal("");
  const [remoteApiKey, setRemoteApiKey] = createSignal("");
  const [remoteModel, setRemoteModel] = createSignal("");
  const [localOnnxModelId, setLocalOnnxModelId] = createSignal("BAAI/bge-small-zh-v1.5");
  const [customMirrorUrl, setCustomMirrorUrl] = createSignal("");

  const [rerankMode, setRerankMode] = createSignal<KnowledgeRerankMode>("off");
  const [rerankBaseUrl, setRerankBaseUrl] = createSignal("");
  const [rerankApiKey, setRerankApiKey] = createSignal("");
  const [rerankModel, setRerankModel] = createSignal("");
  const [rerankTimeoutMs, setRerankTimeoutMs] = createSignal("8000");

  const [ocrMode, setOcrMode] = createSignal<KnowledgeOcrMode>("off");
  const [ocrBaseUrl, setOcrBaseUrl] = createSignal("");
  const [ocrApiKey, setOcrApiKey] = createSignal("");
  const [ocrModel, setOcrModel] = createSignal("");
  const [ocrTimeoutMs, setOcrTimeoutMs] = createSignal("30000");

  const [chunkSize, setChunkSize] = createSignal("800");
  const [chunkOverlap, setChunkOverlap] = createSignal("120");

  const [onnxStatus, setOnnxStatus] = createSignal<OnnxRuntimeStatus | null>(null);
  const [presets, setPresets] = createSignal<OnnxModelPreset[]>([]);
  const [downloadProgress, setDownloadProgress] = createSignal<OnnxDownloadProgress | null>(null);
  const [downloadingModelId, setDownloadingModelId] = createSignal<string | null>(null);

  const [probing, setProbing] = createSignal(false);
  const [probeResult, setProbeResult] = createSignal<EmbeddingProbeResult | null>(null);
  const [rerankTesting, setRerankTesting] = createSignal(false);
  const [rerankTestMessage, setRerankTestMessage] = createSignal<{
    tone: "neutral" | "warning" | "danger";
    text: string;
  } | null>(null);
  const [reindexConfirmOpen, setReindexConfirmOpen] = createSignal(false);

  let embeddingSectionRef: HTMLElement | undefined;
  let rerankSectionRef: HTMLElement | undefined;
  let ocrSectionRef: HTMLElement | undefined;
  const radioRefs = new Map<KnowledgeEmbeddingMode, HTMLButtonElement>();

  function hydrate(settings: KnowledgeEngineSettings): void {
    setSavedSettings(settings);
    setEmbeddingMode(settings.embeddingMode);
    setRemoteBaseUrl(settings.remoteEmbeddingBaseUrl);
    setRemoteApiKey("");
    setRemoteModel(settings.remoteEmbeddingModel);
    setLocalOnnxModelId(settings.localOnnxModelId || "BAAI/bge-small-zh-v1.5");
    setCustomMirrorUrl(settings.localOnnxCustomMirrorUrl);
    setRerankMode(settings.rerankMode);
    setRerankBaseUrl(settings.rerankBaseUrl);
    setRerankApiKey("");
    setRerankModel(settings.rerankModel);
    setRerankTimeoutMs(String(settings.rerankTimeoutMs));
    setOcrMode(settings.ocrMode);
    setOcrBaseUrl(settings.ocrBaseUrl);
    setOcrApiKey("");
    setOcrModel(settings.ocrModel);
    setOcrTimeoutMs(String(settings.ocrTimeoutMs));
    setChunkSize(String(settings.defaultChunkSize));
    setChunkOverlap(String(settings.defaultChunkOverlap));
  }

  async function refreshOnnx(): Promise<void> {
    if (!props.port.getOnnxStatus) return;
    try {
      const status = await props.port.getOnnxStatus();
      setOnnxStatus(status);
      setPresets(status.presets);
      setDownloadingModelId(status.downloadingModelId);
    } catch {
      if (props.port.listOnnxPresets) {
        const fallbackPresets = await props.port.listOnnxPresets().catch(() => []);
        setPresets(fallbackPresets);
      }
    }
  }

  createEffect(
    () => ({ open: props.open, port: props.port, section: props.initialSection }),
    ({ open, port, section }) => {
      if (!open) return;
      let active = true;
      setLoading(true);
      setError(null);
      setSavedNotice(null);
      setProbeResult(null);
      setRerankTestMessage(null);

      void (async () => {
        try {
          const [settings, status] = await Promise.all([
            port.getEngineSettings?.(),
            port.getOnnxStatus?.().catch(() => null),
          ]);
          if (!active) return;
          if (settings) hydrate(settings);
          if (status) {
            setOnnxStatus(status);
            setPresets(status.presets);
            setDownloadingModelId(status.downloadingModelId);
          }
        } catch (err) {
          if (active) setError(errorMessage(err, t("knowledge.engine.saveFailed")));
        } finally {
          if (active) {
            setLoading(false);
            if (section) {
              requestAnimationFrame(() => {
                const target =
                  section === "ocr" ? ocrSectionRef : section === "rerank" ? rerankSectionRef : embeddingSectionRef;
                target?.scrollIntoView?.({ behavior: "auto", block: "start" });
              });
            }
          }
        }
      })();

      const unsub = port.onOnnxDownloadProgress?.((event) => {
        setDownloadProgress(event);
        if (event.stage === "ready" || event.stage === "cancelled" || event.stage === "failed") {
          setDownloadingModelId(null);
          void refreshOnnx();
        } else {
          setDownloadingModelId(event.modelId);
        }
      });

      return () => {
        active = false;
        unsub?.();
      };
    },
  );

  const selectedPresetInstalled = createMemo(() => {
    const modelId = localOnnxModelId();
    const status = onnxStatus();
    if (status?.downloadedModelIds.includes(modelId)) return true;
    return Boolean(presets().find((preset) => preset.id === modelId)?.installed);
  });

  function needsReindex(): boolean {
    const prev = savedSettings();
    if (!prev) return false;
    return (
      prev.embeddingMode !== embeddingMode() ||
      (embeddingMode() === "remote" && prev.remoteEmbeddingModel !== remoteModel().trim()) ||
      (embeddingMode() === "local_onnx" && prev.localOnnxModelId !== localOnnxModelId()) ||
      prev.ocrMode !== ocrMode()
    );
  }

  function buildPayload(): UpdateKnowledgeEngineSettingsInput {
    const parsedRerankTimeout = Number.parseInt(rerankTimeoutMs(), 10);
    const parsedOcrTimeout = Number.parseInt(ocrTimeoutMs(), 10);
    const parsedChunkSize = Number.parseInt(chunkSize(), 10);
    const parsedChunkOverlap = Number.parseInt(chunkOverlap(), 10);
    return {
      embeddingMode: embeddingMode(),
      remoteEmbeddingBaseUrl: remoteBaseUrl().trim(),
      ...(remoteApiKey().trim() ? { remoteEmbeddingApiKey: remoteApiKey().trim() } : {}),
      remoteEmbeddingModel: remoteModel().trim(),
      localOnnxModelId: localOnnxModelId(),
      localOnnxCustomMirrorUrl: customMirrorUrl().trim(),
      rerankMode: rerankMode(),
      rerankBaseUrl: rerankBaseUrl().trim(),
      ...(rerankApiKey().trim() ? { rerankApiKey: rerankApiKey().trim() } : {}),
      rerankModel: rerankModel().trim(),
      ...(Number.isInteger(parsedRerankTimeout) && parsedRerankTimeout >= 1_000
        ? { rerankTimeoutMs: parsedRerankTimeout }
        : {}),
      ocrMode: ocrMode(),
      ocrBaseUrl: ocrBaseUrl().trim(),
      ...(ocrApiKey().trim() ? { ocrApiKey: ocrApiKey().trim() } : {}),
      ocrModel: ocrModel().trim(),
      ...(Number.isInteger(parsedOcrTimeout) && parsedOcrTimeout >= 1_000 ? { ocrTimeoutMs: parsedOcrTimeout } : {}),
      ...(Number.isInteger(parsedChunkSize) && parsedChunkSize >= 100 ? { defaultChunkSize: parsedChunkSize } : {}),
      ...(Number.isInteger(parsedChunkOverlap) && parsedChunkOverlap >= 0
        ? { defaultChunkOverlap: parsedChunkOverlap }
        : {}),
    };
  }

  async function commitSave(triggerReindex: boolean): Promise<void> {
    if (!props.port.updateEngineSettings) return;
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const updated = await props.port.updateEngineSettings(buildPayload());
      hydrate(updated);
      if (triggerReindex && props.port.reindexAll) {
        const res = await props.port.reindexAll({
          embeddingMode: updated.embeddingMode,
          embeddingModel:
            updated.embeddingMode === "remote"
              ? updated.remoteEmbeddingModel
              : updated.embeddingMode === "local_onnx"
                ? updated.localOnnxModelId
                : null,
        });
        setSavedNotice(t("knowledge.engine.reindexQueued", { count: res.queuedCount }));
        props.onReindexed?.(res.queuedCount);
      } else {
        props.onClose();
      }
    } catch (err) {
      setError(errorMessage(err, t("knowledge.engine.saveFailed")));
    } finally {
      setSaving(false);
      setReindexConfirmOpen(false);
    }
  }

  function handleSaveClick(): void {
    if (needsReindex()) {
      setReindexConfirmOpen(true);
      return;
    }
    void commitSave(false);
  }

  async function runProbe(): Promise<void> {
    if (!props.port.testEmbedding || probing()) return;
    setProbing(true);
    setProbeResult(null);
    try {
      const mode = embeddingMode();
      const res = await props.port.testEmbedding({
        backend: mode,
        ...(mode === "remote"
          ? {
              baseUrl: remoteBaseUrl().trim(),
              ...(remoteApiKey().trim() ? { apiKey: remoteApiKey().trim() } : {}),
              model: remoteModel().trim(),
            }
          : mode === "local_onnx"
            ? { model: localOnnxModelId() }
            : {}),
      });
      setProbeResult(res);
    } catch (err) {
      setProbeResult({
        ok: false,
        backend: embeddingMode(),
        model: embeddingMode() === "remote" ? remoteModel().trim() : localOnnxModelId(),
        dim: null,
        latencyMs: 0,
        error: errorMessage(err, t("knowledge.engine.probeFailed")),
      });
    } finally {
      setProbing(false);
    }
  }

  async function runRerankTest(): Promise<void> {
    if (rerankTesting() || !props.port.updateEngineSettings) return;
    setRerankTesting(true);
    setRerankTestMessage(null);
    try {
      const updated = await props.port.updateEngineSettings({
        rerankMode: rerankMode(),
        rerankBaseUrl: rerankBaseUrl().trim(),
        ...(rerankApiKey().trim() ? { rerankApiKey: rerankApiKey().trim() } : {}),
        rerankModel: rerankModel().trim(),
      });
      hydrate(updated);
      if (!props.hasAnyDocuments) {
        setRerankTestMessage({ tone: "neutral", text: t("knowledge.engine.rerankTestNoDocs") });
        return;
      }
      const res = await props.port.searchTest({ query: "test", topK: 3 });
      if (res.rerankFallbackWarning) {
        setRerankTestMessage({
          tone: "warning",
          text: t("knowledge.engine.rerankTestFallback", { reason: res.rerankFallbackWarning }),
        });
      } else {
        setRerankTestMessage({
          tone: "neutral",
          text: t("knowledge.engine.rerankTestOk", { ms: Math.round(res.latencyMs) }),
        });
      }
    } catch (err) {
      setRerankTestMessage({
        tone: "danger",
        text: errorMessage(err, t("knowledge.engine.probeFailed")),
      });
    } finally {
      setRerankTesting(false);
    }
  }

  async function handleDownloadPreset(modelId: string): Promise<void> {
    if (!props.port.downloadOnnxModel) return;
    setLocalOnnxModelId(modelId);
    setDownloadingModelId(modelId);
    setDownloadProgress({
      modelId,
      stage: "probing",
      source: "modelscope",
      file: null,
      downloadedBytes: 0,
      totalBytes: null,
      percent: 0,
      speedBytesPerSec: null,
      error: null,
    });
    try {
      const status = await props.port.downloadOnnxModel({
        modelId,
        ...(customMirrorUrl().trim() ? { customMirrorUrl: customMirrorUrl().trim() } : {}),
      });
      setOnnxStatus(status);
      setPresets(status.presets);
      setDownloadingModelId(status.downloadingModelId);
    } catch (err) {
      setDownloadingModelId(null);
      setError(errorMessage(err, t("knowledge.engine.saveFailed")));
    }
  }

  async function handleCancelDownload(modelId: string): Promise<void> {
    if (!props.port.cancelOnnxDownload) return;
    await props.port.cancelOnnxDownload(modelId).catch(() => undefined);
    setDownloadingModelId(null);
    await refreshOnnx();
  }

  async function handleDeletePreset(modelId: string): Promise<void> {
    if (!props.port.deleteOnnxModel) return;
    await props.port.deleteOnnxModel(modelId).catch(() => undefined);
    await refreshOnnx();
  }

  function selectEmbeddingMode(mode: KnowledgeEmbeddingMode): void {
    setEmbeddingMode(mode);
    setProbeResult(null);
  }

  function handleRadioKeyDown(mode: KnowledgeEmbeddingMode, event: KeyboardEvent): void {
    const idx = EMBEDDING_MODES.indexOf(mode);
    if (idx < 0) return;
    let nextIdx = -1;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIdx = (idx + 1) % EMBEDDING_MODES.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIdx = (idx - 1 + EMBEDDING_MODES.length) % EMBEDDING_MODES.length;
    }
    if (nextIdx >= 0) {
      event.preventDefault();
      const nextMode = EMBEDDING_MODES[nextIdx];
      if (nextMode) {
        selectEmbeddingMode(nextMode);
        radioRefs.get(nextMode)?.focus();
      }
    }
  }

  const footerNoticeText = () => {
    if (props.baseCount !== undefined && props.totalDocCount !== undefined) {
      return t("knowledge.engine.footerReindexCounts", {
        bases: props.baseCount,
        docs: props.totalDocCount,
      });
    }
    return t("knowledge.engine.footerReindexGeneric");
  };

  return (
    <>
      <Dialog.Root
        open={props.open}
        onOpenChange={(open) => {
          if (!open && !saving() && !reindexConfirmOpen()) props.onClose();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay class="kb-dialog-overlay" />
          <Dialog.Content class="kb-drawer kb-engine-drawer">
            <header class="kb-drawer-header">
              <Dialog.Title as="h2" class="kb-drawer-title">
                {t("knowledge.engine.drawerTitle")}
              </Dialog.Title>
              <Dialog.CloseButton
                as={IconButton}
                variant="ghost"
                size="icon-xs"
                label={t("knowledge.engine.close")}
                disabled={saving()}
              >
                <X aria-hidden="true" />
              </Dialog.CloseButton>
            </header>

            <div class="kb-drawer-body kb-engine-body">
              <Show
                when={!loading()}
                fallback={
                  <div class="kb-centered-state">
                    <Spinner size="md" label={t("knowledge.preview.loading")} />
                  </div>
                }
              >
                <Show when={error()}>
                  {(message) => (
                    <Alert tone="danger" report={false}>
                      <AlertIcon>
                        <TriangleAlert />
                      </AlertIcon>
                      <AlertContent>
                        <AlertDescription>{message()}</AlertDescription>
                      </AlertContent>
                    </Alert>
                  )}
                </Show>

                <Show when={savedNotice()}>
                  {(notice) => (
                    <Alert tone="success" report={false}>
                      <AlertIcon>
                        <Check />
                      </AlertIcon>
                      <AlertContent>
                        <AlertDescription>{notice()}</AlertDescription>
                      </AlertContent>
                    </Alert>
                  )}
                </Show>

                {/* Embedding Section: 3-item vertical radio list expanding in-place */}
                <section
                  ref={(el) => {
                    embeddingSectionRef = el;
                  }}
                  class="kb-engine-section"
                >
                  <h3 class="kb-section-title">{t("knowledge.engine.vectorSection")}</h3>
                  <div class="kb-engine-radio-list" role="radiogroup" aria-label={t("knowledge.engine.vectorSection")}>
                    {/* Option 1: Full-text search only */}
                    <div class="kb-engine-opt" data-selected={embeddingMode() === "off" ? "true" : "false"}>
                      <Button
                        ref={(el: HTMLButtonElement) => {
                          radioRefs.set("off", el);
                        }}
                        variant="ghost"
                        type="button"
                        role="radio"
                        aria-checked={embeddingMode() === "off" ? "true" : "false"}
                        class="kb-engine-radio-btn"
                        onClick={() => selectEmbeddingMode("off")}
                        onKeyDown={(event: KeyboardEvent) => handleRadioKeyDown("off", event)}
                      >
                        <span class="kb-engine-radio-dot" aria-hidden="true" />
                        <span class="kb-engine-radio-copy">
                          <span class="kb-engine-radio-title">{t("knowledge.engine.radioOffTitle")}</span>
                          <span class="kb-engine-radio-desc">{t("knowledge.engine.radioOffDesc")}</span>
                        </span>
                      </Button>
                    </div>

                    {/* Option 2: Local ONNX model */}
                    <div class="kb-engine-opt" data-selected={embeddingMode() === "local_onnx" ? "true" : "false"}>
                      <Button
                        ref={(el: HTMLButtonElement) => {
                          radioRefs.set("local_onnx", el);
                        }}
                        variant="ghost"
                        type="button"
                        role="radio"
                        aria-checked={embeddingMode() === "local_onnx" ? "true" : "false"}
                        class="kb-engine-radio-btn"
                        onClick={() => selectEmbeddingMode("local_onnx")}
                        onKeyDown={(event: KeyboardEvent) => handleRadioKeyDown("local_onnx", event)}
                      >
                        <span class="kb-engine-radio-dot" aria-hidden="true" />
                        <span class="kb-engine-radio-copy">
                          <span class="kb-engine-radio-title">{t("knowledge.engine.radioLocalTitle")}</span>
                          <span class="kb-engine-radio-desc">{t("knowledge.engine.radioLocalDesc")}</span>
                        </span>
                      </Button>

                      <Show when={embeddingMode() === "local_onnx"}>
                        <div class="kb-engine-opt-sub">
                          <div class="kb-onnx-preset-list">
                            <For each={presets()}>
                              {(preset) => {
                                const isSelected = () => localOnnxModelId() === preset.id;
                                const isDownloading = () => downloadingModelId() === preset.id;
                                const activeProg = () =>
                                  downloadProgress()?.modelId === preset.id ? downloadProgress() : null;
                                return (
                                  <div class="kb-onnx-preset-row" data-selected={isSelected() ? "true" : "false"}>
                                    <div class="kb-onnx-preset-main">
                                      <Button
                                        variant="ghost"
                                        size="xs"
                                        type="button"
                                        class="kb-onnx-preset-select"
                                        aria-pressed={isSelected() ? "true" : "false"}
                                        onClick={() => setLocalOnnxModelId(preset.id)}
                                      >
                                        <span class="kb-onnx-preset-name kb-truncate" title={preset.name}>
                                          {preset.name}
                                        </span>
                                        <Show when={preset.recommended}>
                                          <Badge variant="outline">{t("knowledge.engine.recommendedTag")}</Badge>
                                        </Show>
                                      </Button>
                                      <div class="kb-onnx-preset-meta">
                                        <Show
                                          when={isDownloading() && activeProg()}
                                          fallback={t("knowledge.engine.presetMetaLine", {
                                            mb: preset.approxSizeMb,
                                            license: preset.license,
                                            dim: preset.dim,
                                          })}
                                        >
                                          {(prog) =>
                                            t("knowledge.engine.downloadingMeta", {
                                              percent: Math.round(prog().percent),
                                              dim: preset.dim,
                                              license: preset.license,
                                            })
                                          }
                                        </Show>
                                      </div>
                                    </div>

                                    <div class="kb-onnx-preset-actions">
                                      <Show
                                        when={!isDownloading()}
                                        fallback={
                                          <Button
                                            variant="ghost"
                                            size="xs"
                                            type="button"
                                            onClick={() => void handleCancelDownload(preset.id)}
                                          >
                                            {t("knowledge.engine.cancelDownload")}
                                          </Button>
                                        }
                                      >
                                        <Show
                                          when={!preset.installed}
                                          fallback={
                                            <>
                                              <Show when={isSelected()}>
                                                <span class="kb-engine-active-tag">
                                                  <Check aria-hidden="true" />
                                                  <span>{t("knowledge.engine.presetActive")}</span>
                                                </span>
                                              </Show>
                                              <IconButton
                                                variant="ghost"
                                                size="icon-xs"
                                                label={t("knowledge.engine.deleteWeights")}
                                                onClick={() => void handleDeletePreset(preset.id)}
                                              >
                                                <Trash2 aria-hidden="true" />
                                              </IconButton>
                                            </>
                                          }
                                        >
                                          <Button
                                            variant="outline"
                                            size="xs"
                                            type="button"
                                            disabled={downloadingModelId() !== null}
                                            onClick={() => void handleDownloadPreset(preset.id)}
                                          >
                                            <Download aria-hidden="true" />
                                            <span>{t("knowledge.engine.download")}</span>
                                          </Button>
                                        </Show>
                                      </Show>
                                    </div>

                                    <Show when={isDownloading() && activeProg()}>
                                      {(prog) => (
                                        <div class="kb-hairline kb-onnx-preset-hairline">
                                          <span
                                            class="kb-hairline-fill"
                                            style={{ width: `${Math.max(2, Math.round(prog().percent))}%` }}
                                          />
                                        </div>
                                      )}
                                    </Show>
                                  </div>
                                );
                              }}
                            </For>
                          </div>

                          <Field label={t("knowledge.engine.customMirrorTitle")}>
                            <FieldHost class="kb-engine-mirror-host">
                              <Link2 class="kb-engine-mirror-icon" aria-hidden="true" />
                              <Input
                                value={customMirrorUrl()}
                                onValueChange={setCustomMirrorUrl}
                                placeholder={t("knowledge.engine.customMirrorEmptyHint")}
                              />
                            </FieldHost>
                          </Field>

                          {/* 3-row Readiness Checklist + Live Encode Probe */}
                          <div class="kb-readiness-list">
                            <div class="kb-readiness-row">
                              <Show
                                when={onnxStatus()?.runtimeInstalled}
                                fallback={
                                  <>
                                    <TriangleAlert class="kb-engine-warn-icon" aria-hidden="true" />
                                    <span>{t("knowledge.engine.checkRuntimeMissing")}</span>
                                  </>
                                }
                              >
                                <Check class="kb-engine-ok-icon" aria-hidden="true" />
                                <span>{t("knowledge.engine.checkRuntimeReady")}</span>
                              </Show>
                            </div>
                            <div class="kb-readiness-row">
                              <Show
                                when={selectedPresetInstalled()}
                                fallback={
                                  <>
                                    <TriangleAlert class="kb-engine-warn-icon" aria-hidden="true" />
                                    <span>{t("knowledge.engine.checkWeightsMissing")}</span>
                                  </>
                                }
                              >
                                <Check class="kb-engine-ok-icon" aria-hidden="true" />
                                <span>{t("knowledge.engine.checkWeightsReady")}</span>
                              </Show>
                            </div>
                            <div class="kb-readiness-row">
                              <Show
                                when={probeResult()}
                                fallback={<Check class="kb-engine-ok-icon" aria-hidden="true" />}
                              >
                                {(probe) => (
                                  <Show
                                    when={probe().ok}
                                    fallback={<TriangleAlert class="kb-engine-bad-icon" aria-hidden="true" />}
                                  >
                                    <Check class="kb-engine-ok-icon" aria-hidden="true" />
                                  </Show>
                                )}
                              </Show>
                              <span>{t("knowledge.engine.checkProbeLabel")}</span>
                              <span class="kb-readiness-spacer" />
                              <Show
                                when={probeResult()}
                                fallback={<span class="kb-muted-copy">{t("knowledge.engine.probeIdle")}</span>}
                              >
                                {(probe) => (
                                  <span class={probe().ok ? "kb-readiness-probe-val" : "kb-readiness-probe-err"}>
                                    {probe().ok
                                      ? t("knowledge.engine.probeResultDimMs", {
                                          dim: probe().dim ?? 0,
                                          ms: Math.round(probe().latencyMs),
                                        })
                                      : (probe().error ?? t("knowledge.engine.probeFailed"))}
                                  </span>
                                )}
                              </Show>
                              <Button
                                variant="ghost"
                                size="xs"
                                type="button"
                                loading={probing()}
                                loadingLabel={t("knowledge.engine.probeRunning")}
                                onClick={() => void runProbe()}
                              >
                                {probeResult() ? t("knowledge.engine.probeRetry") : t("knowledge.engine.probeRun")}
                              </Button>
                            </div>
                          </div>
                        </div>
                      </Show>
                    </div>

                    {/* Option 3: Cloud OpenAI-compatible API */}
                    <div class="kb-engine-opt" data-selected={embeddingMode() === "remote" ? "true" : "false"}>
                      <Button
                        ref={(el: HTMLButtonElement) => {
                          radioRefs.set("remote", el);
                        }}
                        variant="ghost"
                        type="button"
                        role="radio"
                        aria-checked={embeddingMode() === "remote" ? "true" : "false"}
                        class="kb-engine-radio-btn"
                        onClick={() => selectEmbeddingMode("remote")}
                        onKeyDown={(event: KeyboardEvent) => handleRadioKeyDown("remote", event)}
                      >
                        <span class="kb-engine-radio-dot" aria-hidden="true" />
                        <span class="kb-engine-radio-copy">
                          <span class="kb-engine-radio-title">{t("knowledge.engine.radioRemoteTitle")}</span>
                          <span class="kb-engine-radio-desc">{t("knowledge.engine.radioRemoteDesc")}</span>
                        </span>
                      </Button>

                      <Show when={embeddingMode() === "remote"}>
                        <div class="kb-engine-opt-sub kb-engine-fields">
                          <Field label={t("knowledge.engine.remoteBaseUrlLabel")}>
                            <Input
                              value={remoteBaseUrl()}
                              onValueChange={setRemoteBaseUrl}
                              placeholder={t("knowledge.engine.remoteBaseUrlPlaceholder")}
                            />
                          </Field>
                          <Field label={t("knowledge.engine.remoteApiKeyLabel")}>
                            <Input
                              type="password"
                              value={remoteApiKey()}
                              onValueChange={setRemoteApiKey}
                              placeholder={
                                savedSettings()?.hasRemoteEmbeddingApiKey
                                  ? t("knowledge.engine.apiKeySavedPlaceholder")
                                  : t("knowledge.engine.apiKeyPlaceholder")
                              }
                            />
                          </Field>
                          <Field label={t("knowledge.engine.remoteModelLabel")}>
                            <Input
                              value={remoteModel()}
                              onValueChange={setRemoteModel}
                              placeholder={t("knowledge.engine.remoteModelPlaceholder")}
                            />
                          </Field>
                          <div class="kb-engine-probe-row">
                            <Button
                              variant="outline"
                              size="xs"
                              type="button"
                              loading={probing()}
                              loadingLabel={t("knowledge.engine.probeRunning")}
                              onClick={() => void runProbe()}
                            >
                              {t("knowledge.engine.probeRun")}
                            </Button>
                            <Show when={probeResult()}>
                              {(probe) => (
                                <Badge variant={probe().ok ? "info-light" : "destructive-light"}>
                                  {probe().ok
                                    ? t("knowledge.engine.probeSuccess", {
                                        dim: probe().dim ?? 0,
                                        ms: Math.round(probe().latencyMs),
                                      })
                                    : (probe().error ?? t("knowledge.engine.probeFailed"))}
                                </Badge>
                              )}
                            </Show>
                          </div>
                        </div>
                      </Show>
                    </div>
                  </div>
                </section>

                {/* Rerank Section */}
                <section
                  ref={(el) => {
                    rerankSectionRef = el;
                  }}
                  class="kb-engine-section"
                >
                  <SwitchField
                    label={t("knowledge.engine.rerankHeading")}
                    description={t("knowledge.engine.rerankDesc")}
                    checked={rerankMode() === "remote"}
                    onChange={(checked) => setRerankMode(checked ? "remote" : "off")}
                  />
                  <Show when={rerankMode() === "remote"}>
                    <div class="kb-engine-fields">
                      <Field label={t("knowledge.engine.remoteBaseUrlLabel")}>
                        <Input value={rerankBaseUrl()} onValueChange={setRerankBaseUrl} />
                      </Field>
                      <Field label={t("knowledge.engine.remoteApiKeyLabel")}>
                        <Input
                          type="password"
                          value={rerankApiKey()}
                          onValueChange={setRerankApiKey}
                          placeholder={
                            savedSettings()?.hasRerankApiKey
                              ? t("knowledge.engine.apiKeySavedPlaceholder")
                              : t("knowledge.engine.apiKeyPlaceholder")
                          }
                        />
                      </Field>
                      <div class="kb-engine-two-col">
                        <Field label={t("knowledge.engine.remoteModelLabel")}>
                          <Input value={rerankModel()} onValueChange={setRerankModel} />
                        </Field>
                        <Field label={t("knowledge.engine.timeoutLabel")}>
                          <Input type="number" value={rerankTimeoutMs()} onValueChange={setRerankTimeoutMs} />
                        </Field>
                      </div>
                      <div class="kb-engine-probe-row">
                        <Button
                          variant="outline"
                          size="xs"
                          type="button"
                          loading={rerankTesting()}
                          onClick={() => void runRerankTest()}
                        >
                          {t("knowledge.engine.rerankTest")}
                        </Button>
                        <Show when={rerankTestMessage()}>
                          {(msg) => (
                            <Badge
                              variant={
                                msg().tone === "danger"
                                  ? "destructive-light"
                                  : msg().tone === "warning"
                                    ? "warning-light"
                                    : "info-light"
                              }
                            >
                              {msg().text}
                            </Badge>
                          )}
                        </Show>
                      </div>
                    </div>
                  </Show>
                </section>

                {/* Vision OCR Section */}
                <section
                  ref={(el) => {
                    ocrSectionRef = el;
                  }}
                  class="kb-engine-section"
                >
                  <SwitchField
                    label={t("knowledge.engine.ocrHeading")}
                    description={t("knowledge.engine.ocrQwenNotice")}
                    checked={ocrMode() === "remote_vision"}
                    onChange={(checked) => setOcrMode(checked ? "remote_vision" : "off")}
                  />
                  <Show when={ocrMode() === "remote_vision"}>
                    <Alert tone="warning" report={false}>
                      <AlertIcon>
                        <TriangleAlert />
                      </AlertIcon>
                      <AlertContent>
                        <AlertTitle>{t("knowledge.engine.ocrPrivacyTitle")}</AlertTitle>
                        <AlertDescription>{t("knowledge.engine.ocrQwenNotice")}</AlertDescription>
                      </AlertContent>
                    </Alert>
                    <div class="kb-engine-fields">
                      <Field label={t("knowledge.engine.remoteBaseUrlLabel")}>
                        <Input value={ocrBaseUrl()} onValueChange={setOcrBaseUrl} />
                      </Field>
                      <Field label={t("knowledge.engine.remoteApiKeyLabel")}>
                        <Input
                          type="password"
                          value={ocrApiKey()}
                          onValueChange={setOcrApiKey}
                          placeholder={
                            savedSettings()?.hasOcrApiKey
                              ? t("knowledge.engine.apiKeySavedPlaceholder")
                              : t("knowledge.engine.apiKeyPlaceholder")
                          }
                        />
                      </Field>
                      <div class="kb-engine-two-col">
                        <Field label={t("knowledge.engine.remoteModelLabel")}>
                          <Input value={ocrModel()} onValueChange={setOcrModel} />
                        </Field>
                        <Field label={t("knowledge.engine.timeoutLabel")}>
                          <Input type="number" value={ocrTimeoutMs()} onValueChange={setOcrTimeoutMs} />
                        </Field>
                      </div>
                    </div>
                  </Show>
                </section>

                {/* Chunking defaults */}
                <section class="kb-engine-section">
                  <h3 class="kb-section-title">{t("knowledge.engine.chunkSection")}</h3>
                  <div class="kb-engine-two-col">
                    <Field label={t("knowledge.engine.chunkSizeLabel")}>
                      <Input type="number" value={chunkSize()} onValueChange={setChunkSize} />
                    </Field>
                    <Field label={t("knowledge.engine.chunkOverlapLabel")}>
                      <Input type="number" value={chunkOverlap()} onValueChange={setChunkOverlap} />
                    </Field>
                  </div>
                </section>
              </Show>
            </div>

            <footer class="kb-drawer-footer kb-engine-footer">
              <div class="kb-engine-footer-notice">
                <TriangleAlert class="kb-engine-warn-icon" aria-hidden="true" />
                <span>{footerNoticeText()}</span>
              </div>
              <div class="kb-engine-footer-actions">
                <Button variant="secondary" type="button" disabled={saving()} onClick={props.onClose}>
                  {t("common.cancel")}
                </Button>
                <Button
                  variant="default"
                  type="button"
                  loading={saving()}
                  loadingLabel={t("knowledge.engine.saving")}
                  disabled={loading()}
                  onClick={handleSaveClick}
                >
                  {t("knowledge.engine.saveButton")}
                </Button>
              </div>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <ConfirmDialog
        open={reindexConfirmOpen()}
        tone="destructive"
        title={t("knowledge.engine.rebuildTitle")}
        description={t("knowledge.engine.rebuildDescription", {
          docs: props.totalDocCount ?? 0,
        })}
        confirmLabel={t("knowledge.engine.rebuildConfirm")}
        pending={saving()}
        onCancel={() => setReindexConfirmOpen(false)}
        onConfirm={() => commitSave(true)}
      />
    </>
  );
}
