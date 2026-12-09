import type { KbBuilderToolName, KbEnvironmentReport, KbScanResult } from "@crewbot/contracts/knowledge-builder";
import type { AppTextKey } from "@crewbot/i18n";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Badge,
  Button,
  CircleAlert,
  CircleCheck,
  Cpu,
  FolderOpen,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createSignal, For, Show } from "solid-js";
import { type ArchitectDisclosureSummary, type ArchitectToolTraceItem, formatByteSize } from "./architect-types";

export type ArchitectScanPhase = "scanning" | "probing" | "planning" | "done" | "error";

export interface ArchitectStepScanProps {
  phase: ArchitectScanPhase;
  scanResult: KbScanResult | null;
  envReport: KbEnvironmentReport | null;
  toolTrace: readonly ArchitectToolTraceItem[];
  streamText: string;
  disclosure: ArchitectDisclosureSummary | null;
  errorMessage: string | null;
  canUseLocalFallback: boolean;
  onUseLocalFallback: () => void;
  onRetry: () => void;
}

const TOOL_LABEL_KEYS: Readonly<Record<KbBuilderToolName, AppTextKey>> = {
  kb_inspect_environment: "knowledgeArchitect.scan.toolInspectEnv",
  kb_scan_source: "knowledgeArchitect.scan.toolScanSource",
  kb_sample_scanned_files: "knowledgeArchitect.scan.toolSampleFiles",
  kb_propose_build_plan: "knowledgeArchitect.scan.toolProposePlan",
};

export function ArchitectStepScan(props: ArchitectStepScanProps) {
  const { t } = useText();
  const [disclosureDetailOpen, setDisclosureDetailOpen] = createSignal(false);

  const stageText = () => {
    if (props.phase === "scanning") return t("knowledgeArchitect.scan.scanningLocal");
    if (props.phase === "probing") return t("knowledgeArchitect.scan.probingEnv");
    return t("knowledgeArchitect.scan.planningWithAi");
  };

  const scannedPdfPercent = () => {
    const ratio = props.envReport?.scannedPageRatio;
    if (ratio === null || ratio === undefined || ratio <= 0) return null;
    return Math.round(ratio * 100);
  };

  const missingLocalModel = () => {
    const env = props.envReport;
    return env !== null && env.recommendedEmbeddingMode === "local_onnx" && env.installedOnnxModels.length === 0;
  };

  const showFooter = () => props.phase === "error" || (props.phase === "planning" && props.canUseLocalFallback);

  return (
    <section class="kb-arch-step-layout" aria-label={t("knowledgeArchitect.scan.title")}>
      <div class="kb-arch-step-scroll">
        <div class="kb-arch-step-head">
          <span class="kb-arch-step-title">
            <Sparkles aria-hidden="true" />
            <span>{t("knowledgeArchitect.scan.title")}</span>
          </span>
          <Show when={props.phase === "scanning" || props.phase === "probing" || props.phase === "planning"}>
            <Badge variant="info-light" class="kb-arch-disclosure-badge">
              <LoaderCircle class="kb-arch-spin" aria-hidden="true" />
              <span>{stageText()}</span>
            </Badge>
          </Show>
        </div>

        <Show when={props.disclosure}>
          {(info) => (
            <div class="kb-arch-disclose" data-zero-external={info().zeroExternalDisclosure ? "true" : "false"}>
              <ShieldCheck class="kb-arch-disclose-icon" aria-hidden="true" />
              <div class="kb-arch-disclose-body">
                <p class="kb-arch-disclose-copy">
                  <span>
                    {info().zeroExternalDisclosure
                      ? t("knowledgeArchitect.scan.disclosureZeroExternal")
                      : t("knowledgeArchitect.scan.disclosureRedacted", {
                          redactedCount: String(info().totalRedactedCount),
                          fileCount: String(info().disclosedFileCount),
                          model: info().modelLabel || t("knowledgeArchitect.modelFallbackLabel"),
                        })}
                  </span>
                  <Show when={!info().zeroExternalDisclosure}>
                    <Button
                      variant="link"
                      size="xs"
                      type="button"
                      class="kb-arch-inline-link"
                      aria-expanded={disclosureDetailOpen() ? "true" : "false"}
                      onClick={() => setDisclosureDetailOpen((open) => !open)}
                    >
                      {disclosureDetailOpen()
                        ? t("knowledgeArchitect.scan.hideDisclosedToggle")
                        : t("knowledgeArchitect.scan.viewDisclosedToggle")}
                    </Button>
                  </Show>
                </p>

                <Show when={!info().zeroExternalDisclosure && disclosureDetailOpen()}>
                  <div class="kb-arch-disclose-detail">
                    <p class="kb-arch-muted-copy">
                      {t("knowledgeArchitect.scan.disclosedDetailCopy", {
                        redactedCount: String(info().totalRedactedCount),
                        fileCount: String(info().disclosedFileCount),
                        model: info().modelLabel || t("knowledgeArchitect.modelFallbackLabel"),
                      })}
                    </p>
                    <Show when={props.toolTrace.filter((item) => item.summary).length > 0}>
                      <ul class="kb-arch-disclose-trace">
                        <For each={props.toolTrace.filter((item) => item.summary)}>
                          {(item) => (
                            <li class="kb-arch-muted-copy">
                              {`${t(TOOL_LABEL_KEYS[item.toolName])}: ${item.summary ?? ""}`}
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                  </div>
                </Show>
              </div>
            </div>
          )}
        </Show>

        <Show when={props.scanResult || props.envReport}>
          <div class="kb-arch-sec">
            <Show when={props.scanResult}>
              {(scan) => (
                <div class="kb-arch-metric-row">
                  <FolderOpen class="kb-arch-inline-icon" aria-hidden="true" />
                  <span class="kb-arch-num">
                    {t("knowledgeArchitect.scan.summaryLine", {
                      admitted: String(scan().admittedCount),
                      total: String(scan().totalCandidatesSeen),
                      size: formatByteSize(scan().admittedBytes),
                    })}
                  </span>
                </div>
              )}
            </Show>

            <Show when={props.envReport}>
              {(env) => (
                <div class="kb-arch-env-block">
                  <div class="kb-arch-metric-row">
                    <Cpu class="kb-arch-inline-icon" aria-hidden="true" />
                    <span>
                      {t("knowledgeArchitect.scan.envSummary", {
                        embedding: env().recommendedEmbeddingMode,
                        ocr: env().recommendedOcrMode,
                        rerank: env().recommendedRerankMode,
                      })}
                    </span>
                    <Show when={scannedPdfPercent() !== null}>
                      <Badge variant="warning-light" class="kb-arch-disclosure-badge">
                        {t("knowledgeArchitect.scan.scannedPdfRatio", {
                          percent: String(scannedPdfPercent() ?? 0),
                        })}
                      </Badge>
                    </Show>
                  </div>
                  <Show when={missingLocalModel()}>
                    <p class="kb-arch-warn-copy">{t("knowledgeArchitect.scan.envMissingLocalModel")}</p>
                  </Show>
                </div>
              )}
            </Show>
          </div>
        </Show>

        <Show when={props.toolTrace.length > 0}>
          <div class="kb-arch-sec">
            <ul class="kb-arch-tool-list">
              <For each={props.toolTrace}>
                {(entry) => (
                  <li class="kb-arch-tool-row">
                    <span class="kb-arch-tool-state" aria-hidden="true">
                      <Show when={entry.status === "done"} fallback={<LoaderCircle class="kb-arch-spin" />}>
                        <CircleCheck />
                      </Show>
                    </span>
                    <span class="kb-arch-tool-name">{t(TOOL_LABEL_KEYS[entry.toolName])}</span>
                    <Badge variant={entry.status === "done" ? "secondary" : "info-light"}>
                      {entry.status === "done"
                        ? t("knowledgeArchitect.scan.toolDone")
                        : t("knowledgeArchitect.scan.toolRunning")}
                    </Badge>
                    <Show when={entry.summary}>
                      {(summary) => <span class="kb-arch-tool-summary">{summary()}</span>}
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>

        <Show when={props.streamText.trim().length > 0}>
          <div class="kb-arch-sec">
            <div class="kb-arch-stream-box">{props.streamText}</div>
          </div>
        </Show>

        <Show when={props.errorMessage}>
          {(err) => (
            <div class="kb-arch-sec">
              <Alert tone="danger" report={false}>
                <AlertIcon>
                  <CircleAlert />
                </AlertIcon>
                <AlertContent>
                  <AlertDescription>{err()}</AlertDescription>
                </AlertContent>
              </Alert>
            </div>
          )}
        </Show>
      </div>

      <Show when={showFooter()}>
        <footer class="kb-arch-sheet-foot">
          <span class="kb-arch-foot-spacer" />
          <Show when={props.canUseLocalFallback}>
            <Button variant="outline" size="sm" type="button" onClick={props.onUseLocalFallback}>
              <ShieldCheck aria-hidden="true" />
              <span>{t("knowledgeArchitect.scan.useLocalFallback")}</span>
            </Button>
          </Show>
          <Show when={props.phase === "error"}>
            <Button variant="default" size="sm" type="button" onClick={props.onRetry}>
              <RefreshCw aria-hidden="true" />
              <span>{t("knowledgeArchitect.send")}</span>
            </Button>
          </Show>
        </footer>
      </Show>
    </section>
  );
}
