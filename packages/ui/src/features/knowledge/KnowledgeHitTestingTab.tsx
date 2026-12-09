import type { KnowledgeBase, KnowledgeSearchHit, KnowledgeSearchTestResult } from "@crewbot/contracts/knowledge";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Button,
  FieldHost,
  IconButton,
  Input,
  Minus,
  Plus,
  Search,
  TriangleAlert,
} from "@crewbot/ui";
import { SlidingTabs } from "@crewbot/ui/sliding-tabs";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Show } from "solid-js";
import { EntryTypeIcon } from "./knowledge-icons";
import type { KnowledgePort } from "./knowledge-port";

export type HitTestingMode = "hybrid" | "fts" | "vector";

export interface KnowledgeHitTestingTabProps {
  port: KnowledgePort;
  selectedBase: KnowledgeBase;
  bases: readonly KnowledgeBase[];
  onOpenHit: (hit: KnowledgeSearchHit) => void;
  onOpenChunk?: ((hit: KnowledgeSearchHit) => void) | undefined;
  onSelectHit?: ((hit: KnowledgeSearchHit) => void) | undefined;
}

interface SnippetSegment {
  text: string;
  matched: boolean;
}

function splitSnippetHighlights(snippet: string, query: string): SnippetSegment[] {
  const tokens = query
    .trim()
    .split(/\s+/u)
    .map((tok) => tok.trim())
    .filter((tok) => tok.length >= 1);
  if (tokens.length === 0 || !snippet) {
    return [{ text: snippet, matched: false }];
  }
  const escaped = tokens.map((tok) => tok.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "giu");
  const segments: SnippetSegment[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null = regex.exec(snippet);
  while (match !== null) {
    if (match.index > cursor) {
      segments.push({ text: snippet.slice(cursor, match.index), matched: false });
    }
    const token = match[0];
    if (token.length > 0) {
      segments.push({ text: token, matched: true });
      cursor = match.index + token.length;
    } else {
      regex.lastIndex += 1;
    }
    match = regex.exec(snippet);
  }
  if (cursor < snippet.length) {
    segments.push({ text: snippet.slice(cursor), matched: false });
  }
  return segments.length > 0 ? segments : [{ text: snippet, matched: false }];
}

function formatScoreValue(value: number | null, decimals: number): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  return value.toFixed(decimals);
}

function scoreBarPercent(value: number | null, scaleMax = 1): number {
  if (value === null || !Number.isFinite(value) || scaleMax <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((value / scaleMax) * 100)));
}

/** Hit-Testing Playground tab with a single `.ui-field-host` query bar and 3-column hairline result rows. */
export function KnowledgeHitTestingTab(props: KnowledgeHitTestingTabProps): JSX.Element {
  const { t, errorMessage } = useText();
  const [query, setQuery] = createSignal("");
  const [submittedQuery, setSubmittedQuery] = createSignal("");
  const [mode, setMode] = createSignal<HitTestingMode>("hybrid");
  const [topK, setTopK] = createSignal(5);
  const [running, setRunning] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [result, setResult] = createSignal<KnowledgeSearchTestResult | null>(null);

  async function runSearch(event?: SubmitEvent): Promise<void> {
    event?.preventDefault();
    const trimmed = query().trim();
    if (!trimmed || running()) return;
    setRunning(true);
    setError(null);
    setSubmittedQuery(trimmed);
    try {
      const res = await props.port.searchTest({
        query: trimmed,
        kbIds: [props.selectedBase.id],
        topK: topK(),
      });
      setResult(res);
    } catch (err) {
      setError(errorMessage(err, t("knowledge.search.failed")));
    } finally {
      setRunning(false);
    }
  }

  const displayedHits = createMemo(() => {
    const res = result();
    if (!res) return [];
    const currentMode = mode();
    if (currentMode === "fts") {
      return [...res.hits].sort((a, b) => (b.ftsScore ?? -1) - (a.ftsScore ?? -1));
    }
    if (currentMode === "vector") {
      return [...res.hits].sort((a, b) => (b.vectorScore ?? -1) - (a.vectorScore ?? -1));
    }
    return res.hits;
  });

  function handleOpenHit(hit: KnowledgeSearchHit): void {
    if (props.onOpenChunk) {
      props.onOpenChunk(hit);
    } else if (props.onSelectHit) {
      props.onSelectHit(hit);
    } else {
      props.onOpenHit(hit);
    }
  }

  return (
    <section class="kb-search-tab kb-hit-tab" aria-label={t("knowledge.search.title")}>
      <form class="kb-hit-bar" onSubmit={(event) => void runSearch(event)}>
        <FieldHost class="kb-hit-host">
          <Search class="kb-hit-search-icon" aria-hidden="true" />
          <Input
            class="kb-hit-input"
            value={query()}
            onValueChange={setQuery}
            placeholder={t("knowledge.search.queryPlaceholder")}
            aria-label={t("knowledge.search.queryPlaceholder")}
          />
          <SlidingTabs.Root
            value={mode()}
            onChange={(next) => {
              if (next === "hybrid" || next === "fts" || next === "vector") {
                setMode(next);
              }
            }}
          >
            <SlidingTabs.List class="kb-segmented-tabs kb-hit-mode-tabs">
              <SlidingTabs.Trigger value="hybrid">{t("knowledge.search.modeAll")}</SlidingTabs.Trigger>
              <SlidingTabs.Trigger value="fts">{t("knowledge.search.modeFullText")}</SlidingTabs.Trigger>
              <SlidingTabs.Trigger value="vector">{t("knowledge.search.modeVector")}</SlidingTabs.Trigger>
            </SlidingTabs.List>
          </SlidingTabs.Root>
          <span class="kb-hit-topk-label">{t("knowledge.search.topKShort")}</span>
          <span class="kb-hit-topk-stepper">
            <IconButton
              variant="ghost"
              size="icon-xs"
              type="button"
              label={t("knowledge.search.topKDecrease")}
              disabled={topK() <= 1}
              onClick={() => setTopK((prev) => Math.max(1, prev - 1))}
            >
              <Minus aria-hidden="true" />
            </IconButton>
            <span class="kb-hit-topk-value">{topK()}</span>
            <IconButton
              variant="ghost"
              size="icon-xs"
              type="button"
              label={t("knowledge.search.topKIncrease")}
              disabled={topK() >= 50}
              onClick={() => setTopK((prev) => Math.min(50, prev + 1))}
            >
              <Plus aria-hidden="true" />
            </IconButton>
          </span>
        </FieldHost>
        <Button
          variant="default"
          class="kb-hit-submit"
          type="submit"
          loading={running()}
          loadingLabel={t("knowledge.search.running")}
          disabled={!query().trim()}
        >
          {t("knowledge.search.testButton")}
        </Button>
      </form>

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

      <Show
        when={result()}
        fallback={
          <div class="kb-empty-inline">
            <p class="kb-muted-copy">{t("knowledge.search.emptyPrompt")}</p>
          </div>
        }
      >
        {(res) => (
          <div class="kb-hit-results">
            <div class="kb-hit-summary">
              <span class="kb-hit-summary-meta">
                {t("knowledge.search.summaryMeta", {
                  count: displayedHits().length,
                  ms: Math.round(res().latencyMs),
                })}
              </span>
              <span class="kb-hit-legend">
                <span class="kb-hit-legend-item">
                  <span class="kb-hairline kb-hit-legend-bar">
                    <span class="kb-hairline-fill kb-hairline-fill-muted" style={{ width: "100%" }} />
                  </span>
                  <span>{t("knowledge.search.legendLexical")}</span>
                </span>
                <span class="kb-hit-legend-item">
                  <span class="kb-hairline kb-hit-legend-bar">
                    <span class="kb-hairline-fill" style={{ width: "100%" }} />
                  </span>
                  <span>{t("knowledge.search.legendFusion")}</span>
                </span>
              </span>
            </div>

            <Show when={res().rerankFallbackWarning}>
              {(warning) => (
                <Alert tone="warning" report={false}>
                  <AlertIcon>
                    <TriangleAlert />
                  </AlertIcon>
                  <AlertContent>
                    <AlertDescription>{warning()}</AlertDescription>
                  </AlertContent>
                </Alert>
              )}
            </Show>

            <Show
              when={displayedHits().length > 0}
              fallback={
                <div class="kb-empty-inline">
                  <p class="kb-muted-copy">{t("knowledge.search.noHitsRetry")}</p>
                </div>
              }
            >
              <div class="kb-hit-list">
                <For each={displayedHits()}>
                  {(hit, index) => {
                    const fts = () => formatScoreValue(hit.ftsScore, 2);
                    const vec = () => formatScoreValue(hit.vectorScore, 2);
                    const rrf = () => formatScoreValue(hit.rrfScore, 3);
                    const rerank = () => formatScoreValue(hit.rerankScore, 2);
                    const pageLabel = () => {
                      if (hit.pageStart === null || hit.pageStart <= 0) return null;
                      if (hit.pageEnd !== null && hit.pageEnd > hit.pageStart) {
                        return t("knowledge.preview.pageRange", { start: hit.pageStart, end: hit.pageEnd });
                      }
                      return t("knowledge.preview.pageSingle", { page: hit.pageStart });
                    };
                    const segments = () => splitSnippetHighlights(hit.snippet, submittedQuery() || query());

                    return (
                      <Button variant="ghost" type="button" class="kb-hit-row" onClick={() => handleOpenHit(hit)}>
                        <span class="kb-hit-rank">{index() + 1}</span>
                        <div class="kb-hit-content">
                          <div class="kb-hit-source">
                            <EntryTypeIcon filename={hit.docPath || hit.docTitle} class="kb-hit-glyph" />
                            <strong class="kb-hit-doc-title kb-truncate" title={hit.docTitle}>
                              {hit.docTitle}
                            </strong>
                            <Show when={hit.headingPath}>
                              <span class="kb-hit-sep" aria-hidden="true">
                                ›
                              </span>
                              <span class="kb-hit-heading kb-truncate" title={hit.headingPath}>
                                {hit.headingPath}
                              </span>
                            </Show>
                            <Show when={pageLabel()}>
                              {(label) => (
                                <>
                                  <span class="kb-hit-sep" aria-hidden="true">
                                    ·
                                  </span>
                                  <span class="kb-hit-page">{label()}</span>
                                </>
                              )}
                            </Show>
                          </div>
                          <p class="kb-hit-snippet">
                            <For each={segments()}>
                              {(seg) => (
                                <Show when={seg.matched} fallback={seg.text}>
                                  <mark class="kb-hit-mark">{seg.text}</mark>
                                </Show>
                              )}
                            </For>
                          </p>
                        </div>

                        <div class="kb-hit-scores" aria-hidden="true">
                          <span class="kb-hit-score-label">{t("knowledge.search.labelFts")}</span>
                          <span class="kb-hairline">
                            <span
                              class="kb-hairline-fill kb-hairline-fill-muted"
                              style={{ width: `${scoreBarPercent(hit.ftsScore)}%` }}
                            />
                          </span>
                          <span class="kb-hit-score-val">{fts() ?? t("knowledge.search.scoreDash")}</span>

                          <span class="kb-hit-score-label">{t("knowledge.search.labelVector")}</span>
                          <span class="kb-hairline">
                            <span
                              class="kb-hairline-fill kb-hairline-fill-muted"
                              style={{ width: `${scoreBarPercent(hit.vectorScore)}%` }}
                            />
                          </span>
                          <span class="kb-hit-score-val">{vec() ?? t("knowledge.search.scoreDash")}</span>

                          <span class="kb-hit-score-label">{t("knowledge.search.labelRrf")}</span>
                          <span class="kb-hairline">
                            <span
                              class="kb-hairline-fill"
                              style={{ width: `${scoreBarPercent(hit.rrfScore, 0.033)}%` }}
                            />
                          </span>
                          <span class="kb-hit-score-val">{rrf() ?? t("knowledge.search.scoreDash")}</span>

                          <span class="kb-hit-score-label">{t("knowledge.search.labelRerank")}</span>
                          <span class="kb-hairline">
                            <span class="kb-hairline-fill" style={{ width: `${scoreBarPercent(hit.rerankScore)}%` }} />
                          </span>
                          <span class="kb-hit-score-val">{rerank() ?? t("knowledge.search.scoreDash")}</span>
                        </div>
                      </Button>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        )}
      </Show>
    </section>
  );
}
