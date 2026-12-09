import type { KnowledgeCitation } from "@crewbot/contracts/knowledge";
import { Button, ChevronDown, ChevronUp } from "@crewbot/ui";
import { usesTouchLayout } from "@crewbot/ui/utils";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";
import { useText } from "../../text";
import { EntryTypeIcon } from "../knowledge/knowledge-icons";
import { AnchoredTooltip } from "./AnchoredTooltip";
import { buildKnowledgeCitationStripItems, citationPageRange } from "./knowledge-citations";

const DEFAULT_VISIBLE_STRIP_SOURCES = 4;

export interface KnowledgeCitationPillProps {
  citation: KnowledgeCitation;
  active?: boolean | undefined;
  onOpen?: ((citation: KnowledgeCitation) => void) | undefined;
}

export interface KnowledgeCitationsStripProps {
  citations: readonly KnowledgeCitation[];
  onOpen?: ((citation: KnowledgeCitation) => void) | undefined;
}

function formatCitationPage(
  citation: Pick<KnowledgeCitation, "pageStart" | "pageEnd">,
  t: ReturnType<typeof useText>["t"],
): string | null {
  const range = citationPageRange(citation);
  if (!range) return null;
  if (range.end > range.start) {
    return t("knowledgeChat.cite.pageRange", { start: range.start, end: range.end });
  }
  return t("knowledgeChat.cite.pageSingle", { page: range.start });
}

function tooltipTextForCitation(citation: KnowledgeCitation, pageLabel: string | null): string {
  const header = [citation.docTitle, citation.kbName, pageLabel].filter(Boolean).join(" · ");
  const snippet = citation.snippet.trim();
  if (!snippet) return header;
  const compact = snippet.length > 180 ? `${snippet.slice(0, 179)}…` : snippet;
  return `${header}\n${compact}`;
}

/**
 * Clickable inline citation pill rendered inside an assistant message for verified
 * `[cite:<chunkId>]` references. Hover/focus previews the snippet via `AnchoredTooltip`; click
 * opens the right-hand citation preview panel.
 */
export function KnowledgeCitationPill(props: KnowledgeCitationPillProps): JSX.Element {
  const { t } = useText();
  const tooltipId = `kb-cite-tooltip-${createUniqueId()}`;
  const [tooltip, setTooltip] = createSignal<{
    anchor: HTMLElement;
    content: string;
    light: boolean;
  } | null>(null);

  const pageLabel = createMemo(() => formatCitationPage(props.citation, t));
  const tooltipContent = createMemo(() => tooltipTextForCitation(props.citation, pageLabel()));

  const openTooltip = (anchor: HTMLElement) => {
    setTooltip({
      anchor,
      content: tooltipContent(),
      light: Boolean(anchor.closest('[data-slot="bubble"][data-author="user"]')),
    });
  };

  const closeTooltip = (anchor: HTMLElement) => {
    if (tooltip()?.anchor === anchor) setTooltip(null);
  };

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    if (!(event.currentTarget instanceof HTMLElement)) return;
    closeTooltip(event.currentTarget);
  };

  return (
    <span class="kb-cite-inline">
      <Button
        variant="ghost"
        type="button"
        class={["kb-cite-pill", { "kb-cite-pill-active": props.active === true }]}
        data-active={props.active ? "true" : undefined}
        aria-label={t("knowledgeChat.cite.openSource", {
          index: props.citation.index,
          title: props.citation.docTitle,
        })}
        aria-describedby={tooltip() ? tooltipId : undefined}
        onPointerEnter={(event) => openTooltip(event.currentTarget)}
        onMouseEnter={(event) => openTooltip(event.currentTarget)}
        onPointerLeave={(event) => closeTooltip(event.currentTarget)}
        onMouseLeave={(event) => closeTooltip(event.currentTarget)}
        onFocus={(event) => openTooltip(event.currentTarget)}
        onBlur={(event) => closeTooltip(event.currentTarget)}
        onKeyDown={closeOnEscape}
        onClick={(event) => {
          if (!usesTouchLayout()) setTooltip(null);
          else openTooltip(event.currentTarget);
          props.onOpen?.(props.citation);
        }}
      >
        <span class="kb-cite-pill-index">{props.citation.index}</span>
      </Button>
      <Show when={tooltip()}>
        {(active) => (
          <AnchoredTooltip id={tooltipId} anchor={active().anchor} content={active().content} light={active().light} />
        )}
      </Show>
    </span>
  );
}

/**
 * Deduplicated bottom citation strip rendered below a settled assistant message when the turn
 * produced verified knowledge base citations.
 */
export function KnowledgeCitationsStrip(props: KnowledgeCitationsStripProps): JSX.Element {
  const { t } = useText();
  const [expanded, setExpanded] = createSignal(false);
  const items = createMemo(() => buildKnowledgeCitationStripItems(props.citations));
  const hasOverflow = createMemo(() => items().length > DEFAULT_VISIBLE_STRIP_SOURCES);
  const visibleItems = createMemo(() =>
    expanded() || !hasOverflow() ? items() : items().slice(0, DEFAULT_VISIBLE_STRIP_SOURCES),
  );

  return (
    <Show when={items().length > 0}>
      <section class="kb-cite-strip" aria-label={t("knowledgeChat.cite.stripHeading", { count: items().length })}>
        <div class="kb-cite-strip-header">
          <span class="kb-cite-strip-heading">{t("knowledgeChat.cite.stripHeading", { count: items().length })}</span>
          <Show when={hasOverflow()}>
            <Button
              variant="ghost"
              size="xs"
              type="button"
              class="kb-cite-strip-toggle"
              aria-expanded={expanded() ? "true" : "false"}
              onClick={() => setExpanded((current) => !current)}
            >
              <span>
                {expanded()
                  ? t("knowledgeChat.cite.stripToggleHide")
                  : t("knowledgeChat.cite.stripToggleShow", { count: items().length })}
              </span>
              <Show when={expanded()} fallback={<ChevronDown aria-hidden="true" />}>
                <ChevronUp aria-hidden="true" />
              </Show>
            </Button>
          </Show>
        </div>
        <div class="kb-cite-strip-list">
          <For each={visibleItems()}>
            {(item) => {
              const page = () => formatCitationPage(item.citation, t);
              const location = () => page() ?? (item.citation.headingPath.trim() || null);
              return (
                <Button
                  variant="ghost"
                  type="button"
                  class="kb-cite-strip-item"
                  aria-label={t("knowledgeChat.cite.openSource", {
                    index: item.index,
                    title: item.citation.docTitle,
                  })}
                  title={item.citation.docTitle}
                  onClick={() => props.onOpen?.(item.citation)}
                >
                  <span class="kb-cite-strip-index">{item.index}</span>
                  <EntryTypeIcon filename={item.citation.docTitle} class="kb-cite-strip-icon" />
                  <span class="kb-cite-strip-title" dir="auto">
                    {item.citation.docTitle}
                  </span>
                  <Show when={location()}>
                    {(loc) => (
                      <>
                        <span class="kb-cite-strip-dot" aria-hidden="true">
                          ·
                        </span>
                        <span class="kb-cite-strip-meta" dir="auto">
                          {loc()}
                        </span>
                      </>
                    )}
                  </Show>
                </Button>
              );
            }}
          </For>
        </div>
      </section>
    </Show>
  );
}
