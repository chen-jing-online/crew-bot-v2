import type { KbSmokeVerifyResult, KbSmokeVerifyStatus } from "@crewbot/contracts/knowledge-builder";
import type { AppTextKey } from "@crewbot/i18n";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Badge,
  Button,
  Check,
  CircleCheck,
  CircleX,
  LoaderCircle,
  MessageCirclePlus,
  RefreshCw,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  TriangleAlert,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createMemo, For, Show } from "solid-js";
import { EntryTypeIcon } from "../knowledge-icons";
import { partitionSmokeVerifyResults } from "./architect-types";

export interface ArchitectVerifyBaseOption {
  id: string;
  name: string;
}

export interface ArchitectStepVerifyProps {
  verifyResult: KbSmokeVerifyResult | null;
  verifying: boolean;
  verifyError: string | null;
  targetBases: readonly ArchitectVerifyBaseOption[];
  selectedKbId: string;
  onSelectKbId: (kbId: string) => void;
  onRerun: () => void;
  onAdjust?: (() => void) | undefined;
  onAddToChat?: ((kbId: string) => void) | undefined;
  onOpenDocument?: ((docId: string) => void) | undefined;
  onDone: () => void;
}

const VERIFY_STATUS_KEYS: Readonly<Record<KbSmokeVerifyStatus, AppTextKey>> = {
  verified: "knowledgeArchitect.verify.status.verified",
  partial: "knowledgeArchitect.verify.status.partial",
  empty: "knowledgeArchitect.verify.status.empty",
};

function verifyBadgeVariant(status: KbSmokeVerifyStatus): "success-light" | "warning-light" | "secondary" {
  if (status === "verified") return "success-light";
  if (status === "partial") return "warning-light";
  return "secondary";
}

export function ArchitectStepVerify(props: ArchitectStepVerifyProps) {
  const { t } = useText();
  const partitioned = createMemo(() => (props.verifyResult ? partitionSmokeVerifyResults(props.verifyResult) : null));
  const activeKbId = createMemo(() => props.selectedKbId || props.verifyResult?.kbId || "");
  const selectedBaseOption = createMemo(
    () => props.targetBases.find((base) => base.id === activeKbId()) ?? props.targetBases[0],
  );

  function handleAddToChat(event: MouseEvent & { currentTarget: HTMLElement }): void {
    const kbId = activeKbId();
    if (!kbId) return;
    props.onAddToChat?.(kbId);
    event.currentTarget.dispatchEvent(
      new CustomEvent("kb-architect-add-to-chat", {
        bubbles: true,
        detail: { kbId },
      }),
    );
  }

  return (
    <section class="kb-arch-step-layout" aria-label={t("knowledgeArchitect.verify.title")}>
      <div class="kb-arch-step-scroll">
        {/* Top 3+1 verify summary */}
        <div class="kb-arch-sec kb-arch-sec-first">
          <div class="kb-arch-verify-head">
            <Show
              when={props.verifyResult?.status === "verified"}
              fallback={<TriangleAlert class="kb-arch-verify-head-icon kb-arch-warn-text" aria-hidden="true" />}
            >
              <CircleCheck class="kb-arch-verify-head-icon kb-arch-ok-text" aria-hidden="true" />
            </Show>
            <strong class="kb-arch-verify-headline">
              {(() => {
                const part = partitioned();
                const status = props.verifyResult?.status;
                if (!part || !status) return t("knowledgeArchitect.verify.title");
                if (status === "verified") {
                  return t("knowledgeArchitect.verify.headlineVerified", {
                    hits: String(part.coreHitCount),
                  });
                }
                if (status === "partial") {
                  return t("knowledgeArchitect.verify.headlinePartial", {
                    hits: String(part.coreHitCount),
                    total: String(part.coreQueries.length),
                  });
                }
                return t("knowledgeArchitect.verify.headlineEmpty");
              })()}
            </strong>
            <Show when={props.verifyResult}>
              {(result) => (
                <Badge variant={verifyBadgeVariant(result().status)}>{t(VERIFY_STATUS_KEYS[result().status])}</Badge>
              )}
            </Show>
          </div>

          <div class="kb-arch-verify-subrow">
            <span class="kb-arch-muted-copy">
              {partitioned()
                ? t("knowledgeArchitect.verify.coreSectionTitle", {
                    hits: String(partitioned()?.coreHitCount ?? 0),
                    total: String(partitioned()?.coreQueries.length ?? 0),
                  })
                : t("knowledgeArchitect.verify.subtitle")}
            </span>
            <span class="kb-arch-foot-spacer" />
            <Button variant="ghost" size="xs" type="button" disabled={props.verifying} onClick={props.onRerun}>
              <RefreshCw aria-hidden="true" />
              <span>{t("knowledgeArchitect.verify.rerun")}</span>
            </Button>
          </div>

          <Show when={props.targetBases.length > 1}>
            <div class="kb-arch-field">
              <span class="kb-arch-field-label">{t("knowledgeArchitect.verify.selectBaseLabel")}</span>
              <Select<ArchitectVerifyBaseOption>
                options={[...props.targetBases]}
                value={selectedBaseOption()}
                onChange={(opt) => {
                  if (opt) props.onSelectKbId(opt.id);
                }}
                optionValue="id"
                optionTextValue="name"
                aria-label={t("knowledgeArchitect.verify.selectBaseLabel")}
                itemComponent={(itemProps) => (
                  <SelectItem item={itemProps.item}>{itemProps.item.rawValue.name}</SelectItem>
                )}
              >
                <SelectTrigger size="sm" aria-label={t("knowledgeArchitect.verify.selectBaseLabel")}>
                  <SelectValue<ArchitectVerifyBaseOption>>{(state) => state.selectedOption()?.name}</SelectValue>
                </SelectTrigger>
                <SelectContent class="kb-arch-portal-menu" />
              </Select>
            </div>
          </Show>
        </div>

        <Show when={props.verifying}>
          <div class="kb-arch-sec">
            <div class="kb-arch-metric-row">
              <LoaderCircle class="kb-arch-spin" aria-hidden="true" />
              <span>{t("knowledgeArchitect.verify.running")}</span>
            </div>
          </div>
        </Show>

        <Show when={props.verifyError}>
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

        {/* 3+1 single-line rows */}
        <Show when={partitioned()}>
          {(part) => (
            <div class="kb-arch-vq-list">
              <For each={part().coreQueries}>
                {(entry, idx) => (
                  <div class="kb-arch-vq">
                    <span class="kb-arch-vq-no kb-arch-num">{idx() + 1}</span>
                    <div class="kb-arch-vq-q">
                      <span class="kb-arch-vq-qtext">{entry.query}</span>
                      <Show
                        when={!entry.notFound}
                        fallback={<Badge variant="warning-light">{t("knowledgeArchitect.verify.noHit")}</Badge>}
                      >
                        <Badge variant="secondary">
                          {t("knowledgeArchitect.verify.hitSummary", { count: String(entry.hitCount) })}
                        </Badge>
                      </Show>
                    </div>

                    <Show when={entry.topHit}>
                      {(hit) => {
                        const scorePct = () => Math.max(4, Math.min(100, Math.round(hit().score * 100)));
                        return (
                          <div class="kb-arch-vq-a">
                            <EntryTypeIcon filename={hit().docTitle} class="kb-arch-vq-glyph" />
                            <span class="kb-arch-vq-doc kb-arch-truncate">{hit().docTitle}</span>
                            <Show when={hit().headingPath}>
                              <span class="kb-arch-dim-text" aria-hidden="true">
                                ›
                              </span>
                              <span class="kb-arch-truncate">{hit().headingPath}</span>
                            </Show>
                            <span class="kb-arch-vq-score kb-arch-num">
                              <span class="kb-arch-hairline kb-arch-vq-bar" aria-hidden="true">
                                <span class="kb-arch-hairline-fill" style={{ width: `${scorePct()}%` }} />
                              </span>
                              <span>{hit().score.toFixed(2)}</span>
                            </span>
                            <Show when={props.onOpenDocument}>
                              {(openDoc) => (
                                <Button
                                  variant="link"
                                  size="xs"
                                  type="button"
                                  class="kb-arch-inline-link"
                                  onClick={() => openDoc()(hit().docId)}
                                >
                                  {t("knowledgeArchitect.verify.openSource")}
                                </Button>
                              )}
                            </Show>
                          </div>
                        );
                      }}
                    </Show>
                  </div>
                )}
              </For>

              <Show when={part().outOfKbQuery}>
                {(refusal) => (
                  <div class="kb-arch-vq">
                    <span class="kb-arch-vq-no kb-arch-num">{part().coreQueries.length + 1}</span>
                    <div class="kb-arch-vq-q">
                      <span class="kb-arch-vq-qtext">{refusal().query}</span>
                      <Badge variant="outline">{t("knowledgeArchitect.verify.outOfKbBadge")}</Badge>
                    </div>
                    <div class="kb-arch-vq-a">
                      <Show
                        when={refusal().notFound}
                        fallback={<CircleX class="kb-arch-vq-status-icon kb-arch-bad-text" aria-hidden="true" />}
                      >
                        <Check class="kb-arch-vq-status-icon kb-arch-ok-text" aria-hidden="true" />
                      </Show>
                      <span class={refusal().notFound ? undefined : "kb-arch-bad-text"}>
                        {refusal().notFound
                          ? t("knowledgeArchitect.verify.refusalPassed")
                          : t("knowledgeArchitect.verify.refusalFailed")}
                      </span>
                    </div>
                    <Show when={!refusal().notFound && refusal().topHit}>
                      {(falseHit) => (
                        <div class="kb-arch-vq-a">
                          <span class="kb-arch-muted-copy">{`${falseHit().docTitle} — ${falseHit().snippet}`}</span>
                        </div>
                      )}
                    </Show>
                  </div>
                )}
              </Show>
            </div>
          )}
        </Show>
      </div>

      {/* Footer actions: Adjust again | Add to chat | Done, open base */}
      <footer class="kb-arch-sheet-foot">
        <Show when={props.onAdjust}>
          {(adjust) => (
            <Button variant="ghost" size="sm" type="button" onClick={adjust()}>
              {t("knowledgeArchitect.verify.adjustAgain")}
            </Button>
          )}
        </Show>
        <span class="kb-arch-foot-spacer" />
        <Button variant="outline" size="sm" type="button" disabled={!activeKbId()} onClick={handleAddToChat}>
          <MessageCirclePlus aria-hidden="true" />
          <span>{t("knowledgeArchitect.verify.addToChat")}</span>
        </Button>
        <Button variant="default" size="sm" type="button" onClick={props.onDone}>
          {t("knowledgeArchitect.verify.doneOpenKb")}
        </Button>
      </footer>
    </section>
  );
}
