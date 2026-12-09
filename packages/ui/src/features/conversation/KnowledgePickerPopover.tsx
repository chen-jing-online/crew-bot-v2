import {
  Badge,
  Ban,
  BookOpen,
  Button,
  Checkbox,
  ChevronDown,
  ExternalLink,
  FieldHost,
  Input,
  Popover,
  RotateCcw,
  Search,
  Spinner,
} from "@crewbot/ui";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";
import type { KnowledgeComposerBase } from "../../data";
import { useText } from "../../text";
import { BasePresetIcon } from "../knowledge/knowledge-icons";

export type KnowledgeSelectionMode = "default" | "explicit" | "disabled";

export interface KnowledgePickerPopoverProps {
  bases: readonly KnowledgeComposerBase[];
  loading?: boolean | undefined;
  mode: KnowledgeSelectionMode;
  activeIds: readonly string[];
  defaultIds: readonly string[];
  disabled?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onToggle: (kbId: string) => void;
  onDisableForTurn: () => void;
  onResetToDefault: () => void;
  onOpenWorkbench?: (() => void) | undefined;
}

/**
 * Searchable multi-select knowledge base picker anchored to the chat composer toolbar. Renders its
 * popup inside `<Popover.Portal>` with `data-kb-top-layer=""` so it is never clipped by the
 * composer frame or covered by modal layers.
 */
export function KnowledgePickerPopover(props: KnowledgePickerPopoverProps): JSX.Element {
  const { t } = useText();
  const [open, setOpen] = createSignal(props.defaultOpen === true);
  const [query, setQuery] = createSignal("");
  const rowIdPrefix = createUniqueId();

  const activeSet = createMemo(() => new Set(props.activeIds));
  const defaultSet = createMemo(() => new Set(props.defaultIds));

  const filteredBases = createMemo(() => {
    const needle = query().trim().toLocaleLowerCase();
    if (!needle) return props.bases;
    return props.bases.filter(
      (base) => base.name.toLocaleLowerCase().includes(needle) || base.description.toLocaleLowerCase().includes(needle),
    );
  });

  const triggerLabel = createMemo(() => {
    if (props.mode === "disabled") return t("knowledgeChat.picker.triggerDisabled");
    const count = props.activeIds.length;
    if (count > 0) return t("knowledgeChat.picker.triggerWithCount", { count });
    return t("knowledgeChat.picker.triggerLabel");
  });

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };

  return (
    <Popover.Root open={open()} onOpenChange={handleOpenChange} placement="top-start" gutter={6} modal={false}>
      <Popover.Trigger
        class={[
          "composer-toolbar-chip",
          "kb-picker-trigger",
          {
            "kb-picker-trigger-active": props.mode !== "disabled" && props.activeIds.length > 0,
            "kb-picker-trigger-disabled": props.mode === "disabled",
          },
        ]}
        disabled={props.disabled}
        aria-label={triggerLabel()}
        title={triggerLabel()}
      >
        <BookOpen aria-hidden="true" />
        <span class="composer-toolbar-chip-label">{triggerLabel()}</span>
        <ChevronDown class="composer-toolbar-chip-chevron" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content data-kb-top-layer="" class="kb-chat-popover">
          <div class="kb-chat-popover-header">
            <Popover.Title class="kb-chat-popover-title">{t("knowledgeChat.picker.title")}</Popover.Title>
            <Show when={props.onOpenWorkbench}>
              {(openWorkbench) => (
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  class="kb-chat-popover-manage"
                  onClick={() => {
                    handleOpenChange(false);
                    openWorkbench()();
                  }}
                >
                  <ExternalLink aria-hidden="true" />
                  <span>{t("knowledgeChat.picker.openWorkbench")}</span>
                </Button>
              )}
            </Show>
          </div>
          <FieldHost class="kb-chat-popover-search">
            <Search class="kb-chat-popover-search-icon" aria-hidden="true" />
            <Input
              size="sm"
              type="search"
              class="kb-chat-popover-search-input"
              value={query()}
              placeholder={t("knowledgeChat.picker.searchPlaceholder")}
              aria-label={t("knowledgeChat.picker.searchLabel")}
              onValueChange={setQuery}
              onKeyDown={(event) => event.stopPropagation()}
            />
          </FieldHost>
          <div class="kb-chat-popover-list">
            <Show
              when={!(props.loading && props.bases.length === 0)}
              fallback={
                <div class="kb-chat-popover-state">
                  <Spinner size="sm" label={t("knowledgeChat.picker.loading")} />
                  <span>{t("knowledgeChat.picker.loading")}</span>
                </div>
              }
            >
              <Show
                when={props.bases.length > 0}
                fallback={<p class="kb-chat-popover-empty">{t("knowledgeChat.picker.empty")}</p>}
              >
                <Show
                  when={filteredBases().length > 0}
                  fallback={<p class="kb-chat-popover-empty">{t("knowledgeChat.picker.noMatches")}</p>}
                >
                  <For each={filteredBases()}>
                    {(base) => {
                      const checked = () => props.mode !== "disabled" && activeSet().has(base.id);
                      const isDefault = () => defaultSet().has(base.id) || base.defaultOpen;
                      const checkboxId = `${rowIdPrefix}-${base.id}`;
                      return (
                        <label
                          for={checkboxId}
                          class={["kb-chat-popover-row", { "kb-chat-popover-row-checked": checked() }]}
                        >
                          <Checkbox
                            id={checkboxId}
                            checked={checked()}
                            onChange={() => props.onToggle(base.id)}
                            aria-label={base.name}
                          />
                          <BasePresetIcon
                            name={base.iconName ?? "book-open"}
                            iconUrl={base.iconUrl}
                            size="sm"
                            class="kb-chat-popover-row-icon"
                          />
                          <span class="kb-chat-popover-row-body">
                            <span class="kb-chat-popover-row-name" dir="auto">
                              {base.name}
                            </span>
                            <span class="kb-chat-popover-row-meta">
                              {t("knowledgeChat.picker.docCount", { count: base.docCount })}
                            </span>
                          </span>
                          <Show when={isDefault()}>
                            <Badge variant="outline" class="kb-chat-popover-badge">
                              {t("knowledgeChat.picker.defaultTag")}
                            </Badge>
                          </Show>
                        </label>
                      );
                    }}
                  </For>
                </Show>
              </Show>
            </Show>
          </div>
          <div class="kb-chat-popover-footer">
            <Button
              variant="ghost"
              size="xs"
              type="button"
              class="kb-chat-popover-action"
              disabled={props.mode === "disabled"}
              onClick={() => props.onDisableForTurn()}
            >
              <Ban aria-hidden="true" />
              <span>{t("knowledgeChat.picker.disableForTurn")}</span>
            </Button>
            <Show when={props.mode !== "default"}>
              <Button
                variant="ghost"
                size="xs"
                type="button"
                class="kb-chat-popover-action"
                onClick={() => props.onResetToDefault()}
              >
                <RotateCcw aria-hidden="true" />
                <span>{t("knowledgeChat.picker.resetDefault")}</span>
              </Button>
            </Show>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
