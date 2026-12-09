import type { KnowledgeBase, KnowledgeEmbeddingMode } from "@crewbot/contracts/knowledge";
import {
  KB_BUILDER_LIMITS,
  type KbBuildPlan,
  type KbEnvironmentReport,
  type KbExcludedCategory,
  type KbScanResult,
} from "@crewbot/contracts/knowledge-builder";
import type { AppTextKey } from "@crewbot/i18n";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Archive,
  ArrowRight,
  Badge,
  Ban,
  BookOpen,
  Bot,
  Button,
  Check,
  Checkbox,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Copy,
  File,
  Film,
  Folder,
  Image,
  Input,
  Link2,
  Pencil,
  Popover,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ShieldCheck,
  SwitchField,
  Textarea,
  TriangleAlert,
  UsersRound,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { EntryTypeIcon } from "../knowledge-icons";
import {
  type ArchitectAgentOption,
  type ArchitectDisclosureSummary,
  type ArchitectExternalChannelOption,
  type ConfirmPlanBlockReason,
  canConfirmBuildPlan,
  computeDynamicPlanCost,
  type ExternalChannelType,
  formatByteSize,
  groupPlanItemsByBaseAndFolder,
  normalizeAndValidatePlanFolderPath,
  summarizeExcludedCategories,
  togglePlanFolderExcluded,
  togglePlanItemExcluded,
  updatePlanItemFolderPath,
} from "./architect-types";

export interface ArchitectStepPlanProps {
  plan: KbBuildPlan;
  scanResult: KbScanResult | null;
  envReport: KbEnvironmentReport | null;
  disclosure: ArchitectDisclosureSummary | null;
  existingBases: readonly KnowledgeBase[];
  agents: readonly ArchitectAgentOption[];
  externalChannels: readonly ArchitectExternalChannelOption[];
  defaultOpenByRef: Readonly<Record<string, boolean>>;
  selectedExternalChannelIds: readonly string[];
  submitting: boolean;
  applyError: string | null;
  onUpdatePlan: (next: KbBuildPlan) => void;
  onToggleDefaultOpen: (baseRef: string, enabled: boolean) => void;
  onToggleExternalChannel: (channelId: string, checked: boolean) => void;
  onBackToEdit: () => void;
  onConfirmBuild: () => void;
}

interface EmbeddingSelectOption {
  value: KnowledgeEmbeddingMode;
  label: string;
}

const EXCLUDED_CATEGORY_KEYS: Readonly<Record<KbExcludedCategory, AppTextKey>> = {
  video: "knowledgeArchitect.plan.excludedCategory.video",
  archive: "knowledgeArchitect.plan.excludedCategory.archive",
  image_ocr_off: "knowledgeArchitect.plan.excludedCategory.image_ocr_off",
  oversized: "knowledgeArchitect.plan.excludedCategory.oversized",
  unsupported: "knowledgeArchitect.plan.excludedCategory.unsupported",
  symlink: "knowledgeArchitect.plan.excludedCategory.symlink",
  duplicate_hash: "knowledgeArchitect.plan.excludedCategory.duplicate_hash",
  blacklisted: "knowledgeArchitect.plan.excludedCategory.blacklisted",
  unreadable: "knowledgeArchitect.plan.excludedCategory.unreadable",
  truncated_cap: "knowledgeArchitect.plan.excludedCategory.truncated_cap",
};

const EXTERNAL_CHANNEL_TYPE_KEYS: Readonly<Record<ExternalChannelType, AppTextKey>> = {
  feishu_group: "knowledgeArchitect.plan.externalChannelType.feishu_group",
  feishu_p2p: "knowledgeArchitect.plan.externalChannelType.feishu_p2p",
  dingtalk_group: "knowledgeArchitect.plan.externalChannelType.dingtalk_group",
  wecom_group: "knowledgeArchitect.plan.externalChannelType.wecom_group",
  qq_group: "knowledgeArchitect.plan.externalChannelType.qq_group",
};

const BLOCK_REASON_KEYS: Readonly<Record<ConfirmPlanBlockReason, AppTextKey>> = {
  submitting: "knowledgeArchitect.plan.disabledSubmitting",
  disk_insufficient: "knowledgeArchitect.plan.disabledDiskInsufficient",
  no_active_items: "knowledgeArchitect.plan.disabledNoItems",
  invalid_base_name: "knowledgeArchitect.plan.disabledInvalidName",
};

function ExcludedCategoryGlyph(props: { category: KbExcludedCategory }) {
  return (
    <Switch fallback={<File class="kb-arch-xtbl-icon" aria-hidden="true" />}>
      <Match when={props.category === "video"}>
        <Film class="kb-arch-xtbl-icon" aria-hidden="true" />
      </Match>
      <Match when={props.category === "archive"}>
        <Archive class="kb-arch-xtbl-icon" aria-hidden="true" />
      </Match>
      <Match when={props.category === "image_ocr_off"}>
        <Image class="kb-arch-xtbl-icon" aria-hidden="true" />
      </Match>
      <Match when={props.category === "oversized"}>
        <Ban class="kb-arch-xtbl-icon" aria-hidden="true" />
      </Match>
      <Match when={props.category === "symlink"}>
        <Link2 class="kb-arch-xtbl-icon" aria-hidden="true" />
      </Match>
      <Match when={props.category === "duplicate_hash"}>
        <Copy class="kb-arch-xtbl-icon" aria-hidden="true" />
      </Match>
      <Match when={props.category === "blacklisted"}>
        <Folder class="kb-arch-xtbl-icon" aria-hidden="true" />
      </Match>
      <Match when={props.category === "unreadable"}>
        <CircleAlert class="kb-arch-xtbl-icon" aria-hidden="true" />
      </Match>
      <Match when={props.category === "truncated_cap"}>
        <TriangleAlert class="kb-arch-xtbl-icon" aria-hidden="true" />
      </Match>
    </Switch>
  );
}

export function ArchitectStepPlan(props: ArchitectStepPlanProps) {
  const { t } = useText();
  const [disclosureDetailOpen, setDisclosureDetailOpen] = createSignal(false);
  const [excludedOpen, setExcludedOpen] = createSignal(false);
  const [expandedExcludedCategory, setExpandedExcludedCategory] = createSignal<KbExcludedCategory | null>(null);
  const [collapsedBases, setCollapsedBases] = createSignal<Record<string, boolean>>({});
  const [collapsedFolders, setCollapsedFolders] = createSignal<Record<string, boolean>>({});
  const [invalidFolderIndices, setInvalidFolderIndices] = createSignal<Record<number, boolean>>({});

  const cost = createMemo(() => computeDynamicPlanCost(props.plan, props.scanResult));
  const confirmCheck = createMemo(() => canConfirmBuildPlan(props.plan, cost(), props.submitting));
  const excludedOverview = createMemo(() =>
    props.scanResult ? summarizeExcludedCategories(props.scanResult.excludedSummary) : null,
  );
  const treeGroups = createMemo(() => groupPlanItemsByBaseAndFolder(props.plan, props.scanResult));
  const maxFileMb = Math.round(KB_BUILDER_LIMITS.maxSingleFileBytes / (1024 * 1024));

  const embeddingOptions = createMemo<EmbeddingSelectOption[]>(() => [
    { value: "local_onnx", label: t("knowledgeArchitect.plan.embeddingLocalOnnx") },
    { value: "remote", label: t("knowledgeArchitect.plan.embeddingRemote") },
    { value: "off", label: t("knowledgeArchitect.plan.embeddingOff") },
  ]);

  function updateCreateBaseField(
    refId: string,
    patch: {
      name?: string;
      description?: string;
      embeddingMode?: KnowledgeEmbeddingMode;
    },
  ): void {
    props.onUpdatePlan({
      ...props.plan,
      bases: props.plan.bases.map((entry) => {
        if (entry.refId !== refId || entry.target.mode !== "create") return entry;
        return {
          ...entry,
          target: {
            ...entry.target,
            ...(patch.name !== undefined ? { name: patch.name } : {}),
            ...(patch.description !== undefined ? { description: patch.description } : {}),
            ...(patch.embeddingMode !== undefined ? { embeddingMode: patch.embeddingMode } : {}),
          },
        };
      }),
    });
  }

  function toggleBaseAllItems(baseRefId: string, include: boolean): void {
    props.onUpdatePlan({
      ...props.plan,
      items: props.plan.items.map((item) => (item.targetBaseRef === baseRefId ? { ...item, exclude: !include } : item)),
    });
  }

  function toggleAgentMount(agentId: string, checked: boolean): void {
    props.onUpdatePlan({
      ...props.plan,
      bases: props.plan.bases.map((entry) => {
        const current = new Set(entry.mountAgentIds ?? []);
        if (checked) current.add(agentId);
        else current.delete(agentId);
        return {
          ...entry,
          mountAgentIds: [...current],
        };
      }),
    });
  }

  const mountedAgentIdSet = createMemo(() => {
    const ids = new Set<string>();
    for (const entry of props.plan.bases) {
      for (const agentId of entry.mountAgentIds ?? []) {
        ids.add(agentId);
      }
    }
    return ids;
  });

  const selectedExternalSet = createMemo(() => new Set(props.selectedExternalChannelIds));

  function handleFolderPathInput(itemIndex: number, raw: string): void {
    const validated = normalizeAndValidatePlanFolderPath(raw);
    if (!validated.ok) {
      setInvalidFolderIndices((current) => ({ ...current, [itemIndex]: true }));
      return;
    }
    setInvalidFolderIndices((current) => {
      if (!current[itemIndex]) return current;
      const next = { ...current };
      delete next[itemIndex];
      return next;
    });
    props.onUpdatePlan(updatePlanItemFolderPath(props.plan, itemIndex, validated.value));
  }

  return (
    <section class="kb-arch-step-layout" aria-label={t("knowledgeArchitect.plan.title")}>
      <div class="kb-arch-step-scroll">
        {/* Top summary + Step 1 disclosure strip */}
        <Show when={props.plan.summary.trim().length > 0}>
          <p class="kb-arch-say">{props.plan.summary}</p>
        </Show>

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
                  </div>
                </Show>
              </div>
            </div>
          )}
        </Show>

        {/* Section 1: Base info */}
        <div class="kb-arch-sec">
          <div class="kb-arch-sec-h">
            <span>{t("knowledgeArchitect.plan.secBaseInfo")}</span>
          </div>

          <For each={props.plan.bases}>
            {(entry) => {
              const existingName = () => {
                if (entry.target.mode !== "existing") return "";
                const existingId = entry.target.kbId;
                return props.existingBases.find((candidate) => candidate.id === existingId)?.name ?? existingId;
              };
              const isDefaultOpen = () => props.defaultOpenByRef[entry.refId] === true;
              const currentEmbeddingMode = (): KnowledgeEmbeddingMode =>
                (entry.target.mode === "create" ? entry.target.embeddingMode : undefined) ??
                props.envReport?.recommendedEmbeddingMode ??
                "off";
              const selectedEmbeddingOption = () =>
                embeddingOptions().find((opt) => opt.value === currentEmbeddingMode()) ?? embeddingOptions()[0];

              return (
                <div class="kb-arch-base-block">
                  <Show when={entry.target.mode === "existing"}>
                    <div class="kb-arch-card-header-row">
                      <Badge variant="secondary">{t("knowledgeArchitect.plan.existingBaseTag")}</Badge>
                      <strong class="kb-arch-card-heading">{existingName()}</strong>
                    </div>
                  </Show>

                  <Show when={entry.target.mode === "create" ? entry.target : null}>
                    {(createTarget) => (
                      <div class="kb-arch-form-grid">
                        <label class="kb-arch-field">
                          <span class="kb-arch-field-label">{t("knowledgeArchitect.plan.baseNameLabel")}</span>
                          <Input
                            size="sm"
                            value={createTarget().name}
                            invalid={createTarget().name.trim().length === 0}
                            placeholder={t("knowledgeArchitect.plan.baseNamePlaceholder")}
                            aria-label={t("knowledgeArchitect.plan.baseNameLabel")}
                            onValueChange={(value) => updateCreateBaseField(entry.refId, { name: value })}
                          />
                        </label>

                        <div class="kb-arch-field">
                          <span class="kb-arch-field-label">{t("knowledgeArchitect.plan.embeddingModeLabel")}</span>
                          <Select<EmbeddingSelectOption>
                            options={embeddingOptions()}
                            value={selectedEmbeddingOption()}
                            onChange={(opt) => {
                              if (opt) updateCreateBaseField(entry.refId, { embeddingMode: opt.value });
                            }}
                            optionValue="value"
                            optionTextValue="label"
                            aria-label={t("knowledgeArchitect.plan.embeddingModeLabel")}
                            itemComponent={(itemProps) => (
                              <SelectItem item={itemProps.item}>{itemProps.item.rawValue.label}</SelectItem>
                            )}
                          >
                            <SelectTrigger
                              size="sm"
                              class="kb-arch-select-trigger"
                              aria-label={t("knowledgeArchitect.plan.embeddingModeLabel")}
                            >
                              <SelectValue<EmbeddingSelectOption>>
                                {(state) => state.selectedOption()?.label}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent class="kb-arch-portal-menu" />
                          </Select>
                        </div>

                        <label class="kb-arch-field kb-arch-field-full">
                          <span class="kb-arch-field-label">{t("knowledgeArchitect.plan.baseDescriptionLabel")}</span>
                          <Textarea
                            size="sm"
                            rows={2}
                            value={createTarget().description ?? ""}
                            placeholder={t("knowledgeArchitect.plan.baseDescriptionPlaceholder")}
                            aria-label={t("knowledgeArchitect.plan.baseDescriptionLabel")}
                            onValueChange={(value) => updateCreateBaseField(entry.refId, { description: value })}
                          />
                          <span class="kb-arch-field-hint">{t("knowledgeArchitect.plan.baseDescriptionHint")}</span>
                        </label>

                        <Show
                          when={createTarget().chunkSize !== undefined || createTarget().chunkOverlap !== undefined}
                        >
                          <span class="kb-arch-muted-copy kb-arch-field-full">
                            {t("knowledgeArchitect.plan.chunkParams", {
                              chunkSize: String(createTarget().chunkSize ?? 800),
                              chunkOverlap: String(createTarget().chunkOverlap ?? 120),
                            })}
                          </span>
                        </Show>
                      </div>
                    )}
                  </Show>

                  <SwitchField
                    size="sm"
                    checked={isDefaultOpen()}
                    onChange={(checked) => props.onToggleDefaultOpen(entry.refId, checked)}
                    label={t("knowledgeArchitect.plan.defaultOpenLabel")}
                    description={t("knowledgeArchitect.plan.defaultOpenHint")}
                  />
                </div>
              );
            }}
          </For>
        </div>

        {/* Section 2: Volume & Cost 1-line Ledger + 3-state Disk Check */}
        <div class="kb-arch-sec">
          <div class="kb-arch-sec-h">
            <span>{t("knowledgeArchitect.plan.costCardTitle")}</span>
            <Show when={cost().dedupSavedBytes > 0}>
              <span class="kb-arch-sec-sub kb-arch-num">
                {t("knowledgeArchitect.plan.dedupSaved", { size: formatByteSize(cost().dedupSavedBytes) })}
              </span>
            </Show>
          </div>

          <div class="kb-arch-ledger">
            <div class="kb-arch-ledger-fig">
              <small>{t("knowledgeArchitect.plan.ledgerRaw")}</small>
              <strong class="kb-arch-num">{formatByteSize(cost().rawDirBytes)}</strong>
            </div>
            <ArrowRight class="kb-arch-ledger-arrow" aria-hidden="true" />
            <div class="kb-arch-ledger-fig">
              <small>{t("knowledgeArchitect.plan.ledgerFiltered")}</small>
              <strong class="kb-arch-num">{formatByteSize(cost().selectedBytes)}</strong>
            </div>
            <ArrowRight class="kb-arch-ledger-arrow" aria-hidden="true" />
            <div class="kb-arch-ledger-fig">
              <small>{t("knowledgeArchitect.plan.ledgerNetNew")}</small>
              <strong class="kb-arch-num kb-arch-ledger-big">{formatByteSize(cost().netNewDiskBytes)}</strong>
            </div>

            <div class="kb-arch-ledger-fig kb-arch-ledger-cost">
              <small class="kb-arch-num">
                {cost().estimatedTokensMax > 0
                  ? t("knowledgeArchitect.plan.ledgerTokensDuration", {
                      minTokens: String(cost().estimatedTokensMin),
                      maxTokens: String(cost().estimatedTokensMax),
                      seconds: String(cost().estimatedDurationSeconds),
                    })
                  : t("knowledgeArchitect.plan.ledgerDurationOnly", {
                      seconds: String(cost().estimatedDurationSeconds),
                    })}
              </small>
              <strong class="kb-arch-num">
                {cost().estimatedTokensMax > 0
                  ? t("knowledgeArchitect.plan.ledgerCostRange", {
                      minCny: cost().estimatedCostCnyRange[0].toFixed(4),
                      maxCny: cost().estimatedCostCnyRange[1].toFixed(4),
                    })
                  : t("knowledgeArchitect.plan.ledgerCostFree")}
              </strong>
            </div>
          </div>

          {/* 3-state disk check: ok / over1GbWarning warn / !diskEnough danger */}
          <Show
            when={cost().diskEnough}
            fallback={
              <div class="kb-arch-diskline" data-state="danger" role="alert">
                <TriangleAlert class="kb-arch-disk-icon" aria-hidden="true" />
                <span>
                  {t("knowledgeArchitect.plan.diskInsufficientError", {
                    requiredSize: formatByteSize(cost().requiredDiskBytes),
                    freeSize: formatByteSize(cost().freeDiskBytes),
                  })}
                </span>
              </div>
            }
          >
            <Show
              when={!cost().over1GbWarning}
              fallback={
                <div class="kb-arch-diskline" data-state="warn">
                  <TriangleAlert class="kb-arch-disk-icon" aria-hidden="true" />
                  <span>
                    {t("knowledgeArchitect.plan.over1GbAlert", {
                      netSize: formatByteSize(cost().netNewDiskBytes),
                    })}
                  </span>
                </div>
              }
            >
              <div class="kb-arch-diskline" data-state="ok">
                <CircleCheck class="kb-arch-disk-icon" aria-hidden="true" />
                <span class="kb-arch-num">
                  {t("knowledgeArchitect.plan.diskFreeLine", {
                    requiredSize: formatByteSize(cost().requiredDiskBytes),
                    freeSize: formatByteSize(cost().freeDiskBytes),
                  })}
                </span>
              </div>
            </Show>
          </Show>

          <Show when={!cost().diskEnough && cost().over1GbWarning}>
            <div class="kb-arch-diskline" data-state="warn">
              <TriangleAlert class="kb-arch-disk-icon" aria-hidden="true" />
              <span>
                {t("knowledgeArchitect.plan.over1GbAlert", {
                  netSize: formatByteSize(cost().netNewDiskBytes),
                })}
              </span>
            </div>
          </Show>
        </div>

        {/* Section 3: Excluded summary (collapsible 4-col table, 0-count hidden) */}
        <Show when={props.scanResult}>
          {(scan) => (
            <div class="kb-arch-sec">
              <div class="kb-arch-sec-h">
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  class="kb-arch-sec-toggle"
                  disabled={(excludedOverview()?.totalExcludedCount ?? 0) === 0}
                  aria-expanded={excludedOpen() ? "true" : "false"}
                  onClick={() => setExcludedOpen((open) => !open)}
                >
                  <Show when={excludedOpen()} fallback={<ChevronRight aria-hidden="true" />}>
                    <ChevronDown aria-hidden="true" />
                  </Show>
                  <span>{t("knowledgeArchitect.plan.whitelistTitle")}</span>
                  <Show when={(excludedOverview()?.totalExcludedCount ?? 0) > 0}>
                    <span class="kb-arch-sec-sub kb-arch-num">
                      {t("knowledgeArchitect.plan.excludedSummaryCount", {
                        count: String(excludedOverview()?.totalExcludedCount ?? 0),
                        size: formatByteSize(excludedOverview()?.totalExcludedBytes ?? 0),
                      })}
                    </span>
                  </Show>
                </Button>
                <span class="kb-arch-sec-note">
                  {t("knowledgeArchitect.plan.whitelistDetail", {
                    imagesNote: scan().whitelist.ocrEnabled
                      ? t("knowledgeArchitect.plan.whitelistImagesOn")
                      : t("knowledgeArchitect.plan.whitelistImagesOff"),
                    maxMb: String(maxFileMb),
                  })}
                </span>
              </div>

              <Show when={(excludedOverview()?.totalExcludedCount ?? 0) === 0}>
                <p class="kb-arch-muted-copy">{t("knowledgeArchitect.plan.excludedNone")}</p>
              </Show>

              <Show when={excludedOpen() && (excludedOverview()?.rows.length ?? 0) > 0}>
                <div class="kb-arch-xtbl">
                  <div class="kb-arch-xtbl-head">
                    <span aria-hidden="true" />
                    <span>{t("knowledgeArchitect.plan.excludedColCategory")}</span>
                    <span class="kb-arch-xtbl-num">{t("knowledgeArchitect.plan.excludedColCount")}</span>
                    <span class="kb-arch-xtbl-num">{t("knowledgeArchitect.plan.excludedColSize")}</span>
                  </div>
                  <For each={excludedOverview()?.rows ?? []}>
                    {(row) => {
                      const isExpanded = () => expandedExcludedCategory() === row.category;
                      return (
                        <div class="kb-arch-xtbl-group">
                          <Button
                            variant="ghost"
                            size="sm"
                            type="button"
                            class="kb-arch-xtbl-row"
                            aria-expanded={isExpanded() ? "true" : "false"}
                            onClick={() =>
                              setExpandedExcludedCategory((current) => (current === row.category ? null : row.category))
                            }
                          >
                            <ExcludedCategoryGlyph category={row.category} />
                            <span class="kb-arch-xtbl-cat">{t(EXCLUDED_CATEGORY_KEYS[row.category])}</span>
                            <span class="kb-arch-xtbl-num">
                              {t("knowledgeArchitect.plan.excludedItemCount", { count: String(row.count) })}
                            </span>
                            <span class="kb-arch-xtbl-num">{formatByteSize(row.totalBytes)}</span>
                          </Button>
                          <Show when={isExpanded() && row.samples.length > 0}>
                            <ul class="kb-arch-xtbl-samples">
                              <For each={row.samples}>
                                {(sample) => (
                                  <li class="kb-arch-xtbl-sample-item">
                                    <span class="kb-arch-truncate">
                                      <span>{t("knowledgeArchitect.plan.excludedSamplesPrefix")}</span>
                                      <span>{sample.relativePath}</span>
                                    </span>
                                    <span class="kb-arch-mono-meta">{formatByteSize(sample.byteSize)}</span>
                                  </li>
                                )}
                              </For>
                            </ul>
                          </Show>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </div>
          )}
        </Show>

        {/* Section 4: Folder & File Plan Tree (16px 16px 16px alignment formula) */}
        <div class="kb-arch-sec">
          <div class="kb-arch-sec-h">
            <span>{t("knowledgeArchitect.plan.treeTitle")}</span>
            <span class="kb-arch-sec-sub kb-arch-num">
              {t("knowledgeArchitect.plan.treeSelectedCount", {
                active: String(cost().activeItemCount),
                total: String(props.plan.items.length),
              })}
            </span>
          </div>

          <div class="kb-arch-ptree">
            <For each={treeGroups()}>
              {(baseGroup) => {
                const baseLabel = () => {
                  if (baseGroup.base.target.mode === "create") {
                    return baseGroup.base.target.name.trim() || t("knowledgeArchitect.plan.newBaseTag");
                  }
                  const kbId = baseGroup.base.target.kbId;
                  return props.existingBases.find((b) => b.id === kbId)?.name ?? kbId;
                };
                const baseCollapsed = () => collapsedBases()[baseGroup.base.refId] === true;
                const baseAllChecked = () => baseGroup.activeCount === baseGroup.totalCount && baseGroup.totalCount > 0;
                const baseMixed = () => baseGroup.activeCount > 0 && baseGroup.activeCount < baseGroup.totalCount;

                return (
                  <div class="kb-arch-ptree-group">
                    <div class="kb-arch-pt kb-arch-pt-base" style={{ "--depth": "0" }}>
                      <Button
                        variant="ghost"
                        size="xs"
                        type="button"
                        class="kb-arch-pt-chev"
                        aria-label={baseLabel()}
                        onClick={() =>
                          setCollapsedBases((prev) => ({
                            ...prev,
                            [baseGroup.base.refId]: !prev[baseGroup.base.refId],
                          }))
                        }
                      >
                        <Show when={!baseCollapsed()} fallback={<ChevronRight aria-hidden="true" />}>
                          <ChevronDown aria-hidden="true" />
                        </Show>
                      </Button>

                      <span class="kb-arch-pt-check" data-mixed={baseMixed() ? "true" : undefined}>
                        <Checkbox
                          checked={baseAllChecked()}
                          aria-checked={baseMixed() ? "mixed" : undefined}
                          aria-label={t("knowledgeArchitect.plan.treeBaseToggle", { base: baseLabel() })}
                          onChange={(event) => toggleBaseAllItems(baseGroup.base.refId, event.currentTarget.checked)}
                        />
                      </span>

                      <BookOpen class="kb-arch-pt-glyph" aria-hidden="true" />
                      <span class="kb-arch-pt-name kb-arch-truncate">{baseLabel()}</span>
                      <span class="kb-arch-pt-meta kb-arch-num">
                        {t("knowledgeArchitect.plan.treeFolderCount", {
                          active: String(baseGroup.activeCount),
                          total: String(baseGroup.totalCount),
                        })}
                      </span>
                      <span class="kb-arch-pt-meta kb-arch-num">{formatByteSize(baseGroup.totalBytes)}</span>
                    </div>

                    <Show when={!baseCollapsed()}>
                      <For each={baseGroup.folders}>
                        {(folder) => {
                          const folderKey = `${baseGroup.base.refId}::${folder.folderPath}`;
                          const folderLabel = () => folder.folderPath || t("knowledgeArchitect.plan.treeRootFolder");
                          const folderCollapsed = () => collapsedFolders()[folderKey] === true;
                          const folderAllChecked = () =>
                            folder.activeCount === folder.totalCount && folder.totalCount > 0;
                          const folderMixed = () => folder.activeCount > 0 && folder.activeCount < folder.totalCount;

                          return (
                            <div class="kb-arch-ptree-folder">
                              <div class="kb-arch-pt" style={{ "--depth": "1" }}>
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  type="button"
                                  class="kb-arch-pt-chev"
                                  aria-label={folderLabel()}
                                  onClick={() =>
                                    setCollapsedFolders((prev) => ({
                                      ...prev,
                                      [folderKey]: !prev[folderKey],
                                    }))
                                  }
                                >
                                  <Show when={!folderCollapsed()} fallback={<ChevronRight aria-hidden="true" />}>
                                    <ChevronDown aria-hidden="true" />
                                  </Show>
                                </Button>

                                <span class="kb-arch-pt-check" data-mixed={folderMixed() ? "true" : undefined}>
                                  <Checkbox
                                    checked={folderAllChecked()}
                                    aria-checked={folderMixed() ? "mixed" : undefined}
                                    aria-label={t("knowledgeArchitect.plan.treeFolderToggle", {
                                      folder: folderLabel(),
                                    })}
                                    onChange={(event) =>
                                      props.onUpdatePlan(
                                        togglePlanFolderExcluded(
                                          props.plan,
                                          baseGroup.base.refId,
                                          folder.folderPath,
                                          !event.currentTarget.checked,
                                        ),
                                      )
                                    }
                                  />
                                </span>

                                <EntryTypeIcon isDir open={!folderCollapsed()} class="kb-arch-pt-glyph" />
                                <span class="kb-arch-pt-name kb-arch-truncate">{folderLabel()}</span>
                                <span class="kb-arch-pt-meta kb-arch-num">
                                  {t("knowledgeArchitect.plan.treeFolderCount", {
                                    active: String(folder.activeCount),
                                    total: String(folder.totalCount),
                                  })}
                                </span>
                                <span class="kb-arch-pt-meta kb-arch-num">{formatByteSize(folder.totalBytes)}</span>
                              </div>

                              <Show when={!folderCollapsed()}>
                                <For each={folder.items}>
                                  {(entry) => (
                                    <div
                                      class="kb-arch-pt"
                                      style={{ "--depth": "2" }}
                                      data-excluded={entry.item.exclude ? "true" : undefined}
                                    >
                                      <span class="kb-arch-pt-spacer" aria-hidden="true" />

                                      <span class="kb-arch-pt-check">
                                        <Checkbox
                                          checked={!entry.item.exclude}
                                          aria-label={t("knowledgeArchitect.plan.treeFileToggle", {
                                            title: entry.item.title,
                                          })}
                                          onChange={(event) =>
                                            props.onUpdatePlan(
                                              togglePlanItemExcluded(
                                                props.plan,
                                                entry.itemIndex,
                                                !event.currentTarget.checked,
                                              ),
                                            )
                                          }
                                        />
                                      </span>

                                      <EntryTypeIcon filename={entry.item.title} class="kb-arch-pt-glyph" />
                                      <span class="kb-arch-pt-name kb-arch-truncate">{entry.item.title}</span>

                                      <div class="kb-arch-pt-tags">
                                        <Show when={entry.scanItem?.isDraftOrTemp}>
                                          <Badge variant="warning-light">
                                            {t("knowledgeArchitect.plan.draftBadge")}
                                          </Badge>
                                        </Show>
                                        <Show when={entry.scanItem?.duplicateOfFileRefId}>
                                          <Badge variant="secondary">
                                            {t("knowledgeArchitect.plan.duplicateBadge")}
                                          </Badge>
                                        </Show>
                                        <Popover.Root placement="bottom-end" gutter={4}>
                                          <Popover.Trigger
                                            as={Button}
                                            variant="ghost"
                                            size="xs"
                                            type="button"
                                            class="kb-arch-pt-edit-btn"
                                            aria-label={t("knowledgeArchitect.plan.treeEditPath")}
                                            title={t("knowledgeArchitect.plan.treeEditPath")}
                                          >
                                            <Pencil aria-hidden="true" />
                                          </Popover.Trigger>
                                          <Popover.Portal>
                                            <Popover.Content class="kb-arch-path-popover" data-kb-top-layer="">
                                              <span class="kb-arch-field-label">
                                                {t("knowledgeArchitect.plan.treeFolderPathLabel", {
                                                  title: entry.item.title,
                                                })}
                                              </span>
                                              <Input
                                                size="sm"
                                                value={entry.item.folderPath}
                                                invalid={invalidFolderIndices()[entry.itemIndex] === true}
                                                aria-label={t("knowledgeArchitect.plan.treeFolderPathLabel", {
                                                  title: entry.item.title,
                                                })}
                                                placeholder={t("knowledgeArchitect.plan.treeRootFolder")}
                                                onValueChange={(value) => handleFolderPathInput(entry.itemIndex, value)}
                                              />
                                              <Show when={invalidFolderIndices()[entry.itemIndex]}>
                                                <span class="kb-arch-field-error">
                                                  {t("knowledgeArchitect.plan.treeFolderPathInvalid")}
                                                </span>
                                              </Show>
                                            </Popover.Content>
                                          </Popover.Portal>
                                        </Popover.Root>
                                      </div>

                                      <span class="kb-arch-pt-meta kb-arch-num">
                                        {entry.scanItem ? formatByteSize(entry.scanItem.byteSize) : "—"}
                                      </span>
                                    </div>
                                  )}
                                </For>
                              </Show>
                            </div>
                          );
                        }}
                      </For>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </div>

        {/* Section 5: Permissions (Assistants + External Channels warning block ONLY here) */}
        <div class="kb-arch-sec">
          <div class="kb-arch-sec-h">
            <span>{t("knowledgeArchitect.plan.securityZoneTitle")}</span>
          </div>

          <div class="kb-arch-grant">
            <span class="kb-arch-field-label">{t("knowledgeArchitect.plan.mountAgentsLabel")}</span>
            <Show
              when={props.agents.length > 0}
              fallback={<p class="kb-arch-muted-copy">{t("knowledgeArchitect.plan.mountAgentsEmpty")}</p>}
            >
              <For each={props.agents}>
                {(agent, idx) => {
                  const controlId = `kb-arch-agent-${agent.id}`;
                  return (
                    <label for={controlId} class="kb-arch-gr">
                      <Checkbox
                        id={controlId}
                        checked={mountedAgentIdSet().has(agent.id)}
                        aria-label={agent.name}
                        onChange={(event) => toggleAgentMount(agent.id, event.currentTarget.checked)}
                      />
                      <span class="kb-arch-who" aria-hidden="true">
                        <Bot />
                      </span>
                      <span class="kb-arch-truncate">{agent.name}</span>
                      <Show when={idx() === 0}>
                        <span class="kb-arch-muted-copy">{t("knowledgeArchitect.plan.agentSuggested")}</span>
                      </Show>
                    </label>
                  );
                }}
              </For>
            </Show>
          </div>

          <div class="kb-arch-guard">
            <div class="kb-arch-guard-head">
              <TriangleAlert aria-hidden="true" />
              <span>{t("knowledgeArchitect.plan.externalChannelsTitle")}</span>
            </div>
            <p class="kb-arch-guard-desc">{t("knowledgeArchitect.plan.externalChannelsRiskWarning")}</p>

            <Show
              when={props.externalChannels.length > 0}
              fallback={<p class="kb-arch-muted-copy">{t("knowledgeArchitect.plan.externalChannelsEmpty")}</p>}
            >
              <div class="kb-arch-guard-list">
                <For each={props.externalChannels}>
                  {(channel) => {
                    const controlId = `kb-arch-ext-${channel.channelId}`;
                    const isChecked = () => selectedExternalSet().has(channel.channelId);
                    return (
                      <div class="kb-arch-guard-item">
                        <label for={controlId} class="kb-arch-gr">
                          <Checkbox
                            id={controlId}
                            checked={isChecked()}
                            aria-label={channel.displayName}
                            onChange={(event) =>
                              props.onToggleExternalChannel(channel.channelId, event.currentTarget.checked)
                            }
                          />
                          <span class="kb-arch-who" aria-hidden="true">
                            <UsersRound />
                          </span>
                          <span class="kb-arch-truncate">{channel.displayName}</span>
                          <span class="kb-arch-muted-copy">{t(EXTERNAL_CHANNEL_TYPE_KEYS[channel.channelType])}</span>
                        </label>
                        <Show when={isChecked()}>
                          <p class="kb-arch-guard-row-warn">
                            {t("knowledgeArchitect.plan.externalChannelCheckedHint")}
                          </p>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        </div>

        <Show when={props.applyError}>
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

      {/* Section 6: Footer */}
      <footer class="kb-arch-sheet-foot">
        <span class="kb-arch-foot-note">{t("knowledgeArchitect.plan.footerSafetyNote")}</span>
        <span class="kb-arch-foot-spacer" />
        <Button variant="ghost" size="sm" type="button" disabled={props.submitting} onClick={props.onBackToEdit}>
          {t("knowledgeArchitect.plan.backToEdit")}
        </Button>

        <div class="kb-arch-confirm-wrap">
          <Show when={!confirmCheck().allowed && confirmCheck().reason}>
            {(reason) => <span class="kb-arch-field-error">{t(BLOCK_REASON_KEYS[reason()])}</span>}
          </Show>
          <Button
            variant="default"
            size="sm"
            type="button"
            disabled={!confirmCheck().allowed}
            loading={props.submitting}
            loadingLabel={t("knowledgeArchitect.plan.confirming")}
            onClick={props.onConfirmBuild}
          >
            <Check aria-hidden="true" />
            <span>{t("knowledgeArchitect.plan.confirmBuild")}</span>
          </Button>
        </div>
      </footer>
    </section>
  );
}
