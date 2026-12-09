import { BookOpen, Button, IconButton, OctagonX, RotateCcw, X } from "@crewbot/ui";
import type { JSX } from "@solidjs/web";
import { createMemo, For, Show } from "solid-js";
import type { KnowledgeComposerBase, KnowledgeMessageTrace } from "../../data";
import { useText } from "../../text";
import { BasePresetIcon } from "../knowledge/knowledge-icons";
import type { KnowledgeSelectionMode } from "./KnowledgePickerPopover";

export interface KnowledgeMountedPillsProps {
  bases: readonly KnowledgeComposerBase[];
  mode: KnowledgeSelectionMode;
  activeIds: readonly string[];
  hasDefaults: boolean;
  disabled?: boolean | undefined;
  onRemove: (kbId: string) => void;
  onResetToDefault: () => void;
}

export interface UserMessageKbTraceProps {
  trace?: KnowledgeMessageTrace | undefined;
}

/**
 * Top composer context strip showing currently mounted knowledge bases (with remove `×` buttons
 * and a count badge when multiple are mounted) or an explicit "Knowledge off this turn" pill with
 * one-click restore back to assistant defaults.
 */
export function KnowledgeMountedPills(props: KnowledgeMountedPillsProps): JSX.Element {
  const { t } = useText();
  const baseById = createMemo(() => new Map(props.bases.map((base) => [base.id, base])));
  const mountedBases = createMemo(() => {
    if (props.mode === "disabled") return [];
    const lookup = baseById();
    return props.activeIds.map(
      (id) => lookup.get(id) ?? { id, name: id, description: "", docCount: 0, defaultOpen: false },
    );
  });

  const visible = createMemo(() => props.mode === "disabled" || mountedBases().length > 0);

  return (
    <Show when={visible()}>
      <section class="kb-mounted-pills" aria-label={t("knowledgeChat.pills.groupLabel")}>
        <Show
          when={props.mode !== "disabled"}
          fallback={
            <span class="composer-context-chip kb-mounted-pill kb-mounted-pill-disabled">
              <OctagonX aria-hidden="true" />
              <span class="composer-context-label">{t("knowledgeChat.pills.disabledBadge")}</span>
              <Show when={props.hasDefaults}>
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  class="kb-mounted-pill-restore"
                  disabled={props.disabled}
                  onClick={() => props.onResetToDefault()}
                >
                  <RotateCcw aria-hidden="true" />
                  <span>{t("knowledgeChat.pills.restoreDefault")}</span>
                </Button>
              </Show>
            </span>
          }
        >
          <Show when={mountedBases().length > 1}>
            <span class="kb-mounted-count-badge">
              {t("knowledgeChat.pills.countBadge", { count: mountedBases().length })}
            </span>
          </Show>
          <For each={mountedBases()}>
            {(base) => (
              <span class="composer-context-chip kb-mounted-pill" title={base.name}>
                <BasePresetIcon
                  name={base.iconName ?? "book-open"}
                  iconUrl={base.iconUrl}
                  size="sm"
                  class="kb-mounted-pill-ava"
                />
                <span class="composer-context-label" dir="auto">
                  {base.name}
                </span>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  type="button"
                  class="composer-context-chip-remove kb-mounted-pill-remove"
                  label={t("knowledgeChat.pills.remove", { name: base.name })}
                  disabled={props.disabled}
                  onClick={() => props.onRemove(base.id)}
                >
                  <X aria-hidden="true" />
                </IconButton>
              </span>
            )}
          </For>
        </Show>
      </section>
    </Show>
  );
}

/**
 * Compact read-only knowledge trace rendered under a sent user message bubble when the turn used
 * an explicit knowledge base selection or an explicit `[]` opt-out.
 */
export function UserMessageKbTrace(props: UserMessageKbTraceProps): JSX.Element {
  const { t } = useText();
  return (
    <Show when={props.trace}>
      {(trace) => (
        <section class="kb-message-trace" aria-label={t("knowledgeChat.trace.groupLabel")}>
          <Show
            when={trace().mode === "explicit" && trace().items.length > 0}
            fallback={
              <span class="kb-message-trace-chip kb-message-trace-chip-none">
                <OctagonX aria-hidden="true" />
                <span class="kb-message-trace-label">{t("knowledgeChat.trace.noneUsed")}</span>
              </span>
            }
          >
            <For each={trace().items}>
              {(base) => (
                <span class="kb-message-trace-chip" title={base.name}>
                  <BookOpen aria-hidden="true" />
                  <span class="kb-message-trace-label" dir="auto">
                    {base.name}
                  </span>
                </span>
              )}
            </For>
          </Show>
        </section>
      )}
    </Show>
  );
}
