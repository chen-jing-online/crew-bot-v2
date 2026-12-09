import type {
  KbBuildItem,
  KbBuildItemStatus,
  KbBuildProgressEvent,
  KbBuildRunDetail,
  KbBuildRunStatus,
  KbUndoBuildRunResult,
} from "@crewbot/contracts/knowledge-builder";
import type { AppTextKey } from "@crewbot/i18n";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Badge,
  Button,
  Check,
  CircleAlert,
  CircleCheck,
  Clock3,
  ConfirmDialog,
  Pause,
  Play,
  Search,
  TriangleAlert,
  Undo2,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createMemo, createSignal, For, Show } from "solid-js";

export interface ArchitectStepBuildProps {
  runDetail: KbBuildRunDetail | null;
  liveProgress: KbBuildProgressEvent | null;
  undoResult: KbUndoBuildRunResult | null;
  busyAction: "cancel" | "resume" | "undo" | null;
  actionError: string | null;
  targetBaseName?: string | undefined;
  onCancelBuild: () => void;
  onResumeRetry: () => void;
  onUndoBuild: () => void;
  onRunVerify: () => void;
}

const RUN_STATUS_KEYS: Readonly<Record<KbBuildRunStatus, AppTextKey>> = {
  running: "knowledgeArchitect.build.status.running",
  paused: "knowledgeArchitect.build.status.paused",
  completed: "knowledgeArchitect.build.status.completed",
  completed_with_errors: "knowledgeArchitect.build.status.completed_with_errors",
  cancelled: "knowledgeArchitect.build.status.cancelled",
  undone: "knowledgeArchitect.build.status.undone",
};

const ITEM_STATUS_KEYS: Readonly<Record<KbBuildItemStatus, AppTextKey>> = {
  pending: "knowledgeArchitect.build.itemStatus.pending",
  copying: "knowledgeArchitect.build.itemStatus.copying",
  indexing: "knowledgeArchitect.build.itemStatus.indexing",
  done: "knowledgeArchitect.build.itemStatus.done",
  failed: "knowledgeArchitect.build.itemStatus.failed",
  skipped: "knowledgeArchitect.build.itemStatus.skipped",
};

function statusBadgeVariant(
  status: KbBuildRunStatus,
): "info-light" | "success-light" | "warning-light" | "destructive-light" | "secondary" {
  if (status === "running") return "info-light";
  if (status === "completed") return "success-light";
  if (status === "completed_with_errors") return "destructive-light";
  if (status === "paused" || status === "cancelled") return "warning-light";
  return "secondary";
}

export function ArchitectStepBuild(props: ArchitectStepBuildProps) {
  const { t } = useText();
  const [undoConfirmOpen, setUndoConfirmOpen] = createSignal(false);
  const [locallySkippedIds, setLocallySkippedIds] = createSignal<string[]>([]);

  const skippedSet = createMemo(() => new Set(locallySkippedIds()));

  const status = createMemo<KbBuildRunStatus>(
    () => props.liveProgress?.status ?? props.runDetail?.run.status ?? "running",
  );
  const completed = createMemo(() => props.liveProgress?.completed ?? props.runDetail?.run.completedItems ?? 0);
  const rawTotal = createMemo(() => props.liveProgress?.total ?? props.runDetail?.run.totalItems ?? 0);
  const activeTotal = createMemo(() => Math.max(0, rawTotal() - locallySkippedIds().length));

  const items = createMemo<readonly KbBuildItem[]>(() => props.runDetail?.items ?? []);

  const failedItems = createMemo(() =>
    items().filter((item) => item.status === "failed" && !skippedSet().has(item.id)),
  );
  const failedCount = createMemo(() => {
    if (items().length > 0) return failedItems().length;
    return props.liveProgress?.failed ?? props.runDetail?.run.failedItems ?? 0;
  });

  const progressPercent = createMemo(() => {
    const tCount = activeTotal();
    if (tCount <= 0) return status() === "completed" ? 100 : 0;
    return Math.min(100, Math.round(((completed() + failedCount()) / tCount) * 100));
  });

  const copiedCount = createMemo(() => {
    if (items().length === 0) return completed();
    return items().filter((item) => item.status === "copying" || item.status === "indexing" || item.status === "done")
      .length;
  });

  const indexedCount = createMemo(() => {
    if (items().length === 0) return completed();
    return items().filter((item) => item.status === "indexing" || item.status === "done").length;
  });

  const activeProcessingItems = createMemo(() => {
    const list = items().filter((item) => item.status === "copying" || item.status === "indexing");
    const live = props.liveProgress?.currentItem;
    if (live && (live.status === "copying" || live.status === "indexing")) {
      const exists = list.some((item) => item.id === live.itemId);
      if (!exists) {
        return [
          {
            id: live.itemId,
            title: live.title,
            status: live.status,
          },
          ...list,
        ];
      }
    }
    return list;
  });

  // Cap completed items display to the most recent 2 items
  const recentDoneItems = createMemo(() =>
    items()
      .filter((item) => item.status === "done")
      .slice(-2)
      .reverse(),
  );

  const pendingCount = createMemo(() => items().filter((item) => item.status === "pending").length);

  const canResumeOrRetry = createMemo(
    () => status() === "paused" || status() === "cancelled" || status() === "completed_with_errors",
  );
  const canUndo = createMemo(() => status() !== "running" && status() !== "undone" && props.runDetail !== null);
  const canVerify = createMemo(
    () =>
      (status() === "completed" || (status() === "completed_with_errors" && completed() > 0)) &&
      (props.runDetail?.run.targetKbIds.length ?? 0) > 0,
  );

  function skipFailedItem(itemId: string): void {
    setLocallySkippedIds((prev) => (prev.includes(itemId) ? prev : [...prev, itemId]));
  }

  return (
    <section class="kb-arch-step-layout" aria-label={t("knowledgeArchitect.build.title")}>
      <div class="kb-arch-step-scroll">
        {/* Top big counter + 4px hairline bar + stage counts */}
        <div class="kb-arch-sec kb-arch-sec-first">
          <div class="kb-arch-build-sum">
            <div class="kb-arch-build-headline">
              <span class="kb-arch-build-big kb-arch-num">{`${completed()} / ${activeTotal()}`}</span>
              <Show when={props.targetBaseName}>
                {(name) => (
                  <span class="kb-arch-muted-copy">
                    {t("knowledgeArchitect.build.buildingBaseLabel", { name: name() })}
                  </span>
                )}
              </Show>
              <span class="kb-arch-foot-spacer" />
              <Badge variant={statusBadgeVariant(status())}>{t(RUN_STATUS_KEYS[status()])}</Badge>
            </div>

            <div
              class="kb-arch-hairline kb-arch-build-bar"
              role="progressbar"
              aria-label={t("knowledgeArchitect.build.title")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPercent()}
            >
              <span class="kb-arch-hairline-fill" style={{ width: `${progressPercent()}%` }} />
            </div>

            <div class="kb-arch-build-stages kb-arch-num">
              <span>{t("knowledgeArchitect.build.stageCopy", { count: String(copiedCount()) })}</span>
              <span class="kb-arch-dot" aria-hidden="true">
                ·
              </span>
              <span>{t("knowledgeArchitect.build.stageIndex", { count: String(indexedCount()) })}</span>
              <span class="kb-arch-dot" aria-hidden="true">
                ·
              </span>
              <span>{t("knowledgeArchitect.build.stageDone", { count: String(completed()) })}</span>
              <Show when={failedCount() > 0}>
                <span class="kb-arch-dot" aria-hidden="true">
                  ·
                </span>
                <span class="kb-arch-bad-text">
                  {t("knowledgeArchitect.build.stageFailed", { count: String(failedCount()) })}
                </span>
              </Show>
            </div>
          </div>
        </div>

        {/* Pinned "Needs attention" section at top when failures exist */}
        <Show when={failedItems().length > 0}>
          <div class="kb-arch-sec">
            <div class="kb-arch-sec-h">
              <span>{t("knowledgeArchitect.build.needsAttentionTitle")}</span>
              <span class="kb-arch-sec-sub kb-arch-num">
                {t("knowledgeArchitect.build.needsAttentionCount", { count: String(failedItems().length) })}
              </span>
              <span class="kb-arch-foot-spacer" />
              <Button
                variant="link"
                size="xs"
                type="button"
                disabled={props.busyAction === "resume"}
                onClick={props.onResumeRetry}
              >
                {t("knowledgeArchitect.build.retryAll")}
              </Button>
            </div>

            <div class="kb-arch-blist">
              <For each={failedItems()}>
                {(item) => (
                  <div class="kb-arch-bi kb-arch-bi-failed">
                    <CircleAlert class="kb-arch-bi-icon kb-arch-bad-text" aria-hidden="true" />
                    <span class="kb-arch-truncate" title={item.title}>
                      {item.title}
                    </span>
                    <div class="kb-arch-bi-status">
                      <Show when={item.errorMessage}>
                        {(msg) => (
                          <span class="kb-arch-bad-text kb-arch-truncate" title={msg()}>
                            {msg()}
                          </span>
                        )}
                      </Show>
                      <Button variant="link" size="xs" type="button" onClick={() => skipFailedItem(item.id)}>
                        {t("knowledgeArchitect.build.skipItem")}
                      </Button>
                      <Button
                        variant="link"
                        size="xs"
                        type="button"
                        disabled={props.busyAction === "resume"}
                        onClick={props.onResumeRetry}
                      >
                        {t("knowledgeArchitect.build.retryItem")}
                      </Button>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>

        {/* "In progress" section: active items + recent 2 completed + "+ N queued" */}
        <Show when={activeProcessingItems().length > 0 || recentDoneItems().length > 0 || pendingCount() > 0}>
          <div class="kb-arch-sec">
            <div class="kb-arch-sec-h">
              <span>{t("knowledgeArchitect.build.inProgressTitle")}</span>
            </div>

            <div class="kb-arch-blist">
              <For each={activeProcessingItems()}>
                {(item) => (
                  <div class="kb-arch-bi">
                    <span class="kb-arch-spin-dot" aria-hidden="true" />
                    <span class="kb-arch-truncate">{item.title}</span>
                    <span class="kb-arch-bi-status">{t(ITEM_STATUS_KEYS[item.status])}</span>
                  </div>
                )}
              </For>

              <For each={recentDoneItems()}>
                {(item) => (
                  <div class="kb-arch-bi" data-done="true">
                    <Check class="kb-arch-bi-icon" aria-hidden="true" />
                    <span class="kb-arch-truncate kb-arch-muted-copy">{item.title}</span>
                    <span class="kb-arch-bi-status">{t("knowledgeArchitect.build.itemStatus.done")}</span>
                  </div>
                )}
              </For>

              <Show when={pendingCount() > 0}>
                <div class="kb-arch-bi" data-queued="true">
                  <Clock3 class="kb-arch-bi-icon kb-arch-dim-text" aria-hidden="true" />
                  <span class="kb-arch-truncate kb-arch-muted-copy">
                    {t("knowledgeArchitect.build.queuedSummary", { count: String(pendingCount()) })}
                  </span>
                  <span class="kb-arch-bi-status" />
                </div>
              </Show>
            </div>
          </div>
        </Show>

        <Show when={props.undoResult}>
          {(undo) => (
            <div class="kb-arch-sec">
              <Alert tone="success" report={false}>
                <AlertIcon>
                  <CircleCheck />
                </AlertIcon>
                <AlertContent>
                  <AlertDescription>
                    {t("knowledgeArchitect.build.undoResultSummary", {
                      docs: String(undo().deletedDocCount),
                      bases: String(undo().deletedBaseCount),
                      blobs: String(undo().deletedCasCount),
                      acls: String(undo().revertedAclCount),
                    })}
                  </AlertDescription>
                </AlertContent>
              </Alert>
            </div>
          )}
        </Show>

        <Show when={props.actionError}>
          {(err) => (
            <div class="kb-arch-sec">
              <Alert tone="danger" report={false}>
                <AlertIcon>
                  <TriangleAlert />
                </AlertIcon>
                <AlertContent>
                  <AlertDescription>{err()}</AlertDescription>
                </AlertContent>
              </Alert>
            </div>
          )}
        </Show>
      </div>

      {/* Footer: left destructive undo + right cancel / pause / resume / verify */}
      <footer class="kb-arch-sheet-foot">
        <Show when={canUndo()}>
          <div class="kb-arch-undo-group">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              class="kb-arch-danger-ghost-btn"
              loading={props.busyAction === "undo"}
              onClick={() => setUndoConfirmOpen(true)}
            >
              <Undo2 aria-hidden="true" />
              <span>{t("knowledgeArchitect.build.undoAction")}</span>
            </Button>
            <span class="kb-arch-foot-note">{t("knowledgeArchitect.build.undoHint")}</span>
          </div>
        </Show>

        <span class="kb-arch-foot-spacer" />

        <Show when={status() === "running"}>
          <Button
            variant="outline"
            size="sm"
            type="button"
            loading={props.busyAction === "cancel"}
            onClick={props.onCancelBuild}
          >
            <Pause aria-hidden="true" />
            <span>{t("knowledgeArchitect.build.pauseCancel")}</span>
          </Button>
        </Show>

        <Show when={canResumeOrRetry()}>
          <Button
            variant="default"
            size="sm"
            type="button"
            loading={props.busyAction === "resume"}
            onClick={props.onResumeRetry}
          >
            <Play aria-hidden="true" />
            <span>{t("knowledgeArchitect.build.resumeRetry")}</span>
          </Button>
        </Show>

        <Show when={canVerify()}>
          <Button variant="outline" size="sm" type="button" onClick={props.onRunVerify}>
            <Search aria-hidden="true" />
            <span>{t("knowledgeArchitect.build.runVerifyNow")}</span>
          </Button>
        </Show>
      </footer>

      <ConfirmDialog
        open={undoConfirmOpen()}
        tone="destructive"
        initialFocus="cancel"
        title={t("knowledgeArchitect.build.undoConfirmTitle")}
        description={t("knowledgeArchitect.build.undoConfirmDescription")}
        cancelLabel={t("common.cancel")}
        confirmLabel={t("knowledgeArchitect.build.undoConfirmButton")}
        onCancel={() => setUndoConfirmOpen(false)}
        onConfirm={() => {
          setUndoConfirmOpen(false);
          props.onUndoBuild();
        }}
      />
    </section>
  );
}
