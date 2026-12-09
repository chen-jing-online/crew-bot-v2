import type { AnalyticsDay } from "@crewbot/contracts/ipc";
import type { AppTextKey } from "@crewbot/i18n";
import { Button, SlidingTabs } from "@crewbot/ui";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type TooltipContentProps,
  XAxis,
  YAxis,
} from "@crewbot/ui/chart";
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { useText } from "../../text";
import { usageCompact, usageNumber } from "./usage-format";
import {
  buildHeatmapModel,
  HEATMAP_CELL_COUNT,
  HEATMAP_DAYS_PER_WEEK,
  HEATMAP_WEEKS,
  type HeatmapDayCell,
  type HeatmapView,
} from "./usage-heatmap";

export type UsageHeatmapPhase = "loading" | "ready" | "error" | "unsupported";

export interface UsageHeatmapProps {
  phase: UsageHeatmapPhase;
  daily: readonly AnalyticsDay[];
  startDate: string;
  endDate: string;
  /** Currently active period range from the header filter (used to decide jump vs out-of-range hint). */
  rangeStartDate: string;
  rangeEndDate: string;
  selectedDate: string | null;
  onSelectDayInRange: (date: string) => void;
  onSwitchToYear?: ((date: string) => void) | undefined;
  onRetry: () => void;
}

const HEATMAP_VIEWS = ["daily", "weekly", "cumulative"] as const satisfies readonly HeatmapView[];
const HEATMAP_VIEW_LABELS = {
  daily: "usage.heatmap.view.daily",
  weekly: "usage.heatmap.view.weekly",
  cumulative: "usage.heatmap.view.cumulative",
} as const satisfies Record<HeatmapView, AppTextKey>;

// Sunday=0 .. Saturday=6 reference UTC dates (2026-11-22 is Sunday) for localized weekday labels.
const WEEKDAY_SAMPLES = [
  null,
  "2026-11-23T12:00:00Z", // Mon
  null,
  "2026-11-25T12:00:00Z", // Wed
  null,
  "2026-11-27T12:00:00Z", // Fri
  null,
] as const;

const LEGEND_LEVELS = [0, 1, 2, 3, 4] as const;

function estimateLabelWidth(label: string): number {
  let px = 0;
  for (const ch of label) {
    px += ch.charCodeAt(0) > 0x7f ? 12 : 7.5;
  }
  return Math.ceil(px);
}

export function UsageHeatmap(props: UsageHeatmapProps) {
  const text = useText();
  const { t, format } = text;
  const [view, setView] = createSignal<HeatmapView>("daily");
  const [hoveredCell, setHoveredCell] = createSignal<HeatmapDayCell | null>(null);
  const [outOfRangeDate, setOutOfRangeDate] = createSignal<string | null>(null);
  const [focusedIndex, setFocusedIndex] = createSignal<number>(HEATMAP_CELL_COUNT - 1);

  const model = createMemo(() => buildHeatmapModel(props.daily, props.endDate, props.startDate));

  createEffect(
    () => model().latestActiveIndex,
    (latest) => {
      setFocusedIndex(latest);
    },
  );

  // Clear stale out-of-range hint if the user expands the period range to include that date.
  createEffect(
    () => [props.rangeStartDate, props.rangeEndDate] as const,
    ([start, end]) => {
      const pending = outOfRangeDate();
      if (pending && pending >= start && pending <= end) {
        setOutOfRangeDate(null);
      }
    },
  );

  let scrollBox: HTMLDivElement | undefined;
  const cellElements = new Map<number, HTMLElement>();

  function scrollToLatest(): void {
    if (scrollBox) {
      scrollBox.scrollLeft = scrollBox.scrollWidth;
    }
  }

  onSettled(() => {
    scrollToLatest();
  });

  createEffect(
    () => [props.phase, view(), props.endDate] as const,
    ([phase, activeView]) => {
      if (phase === "ready" && activeView === "daily") {
        queueMicrotask(scrollToLatest);
      }
    },
  );

  const shortDate = (isoDate: string): string => {
    const date = new Date(`${isoDate}T12:00:00Z`);
    if (Number.isNaN(date.getTime())) return isoDate;
    return format.date(date, { month: "short", day: "numeric", timeZone: "UTC" });
  };

  const monthLabel = (isoDate: string): string => {
    const date = new Date(`${isoDate}T12:00:00Z`);
    if (Number.isNaN(date.getTime())) return "";
    return format.date(date, { month: "short", timeZone: "UTC" });
  };

  const weekdayLabels = createMemo(() =>
    WEEKDAY_SAMPLES.map((sample) =>
      sample ? format.date(new Date(sample), { weekday: "narrow", timeZone: "UTC" }) : "",
    ),
  );

  const cellText = (cell: HeatmapDayCell): string =>
    cell.tokens > 0
      ? t("usage.heatmap.cellTooltip", {
          date: shortDate(cell.date),
          tokens: usageCompact(cell.tokens, text),
        })
      : t("usage.heatmap.cellTooltipEmpty", { date: shortDate(cell.date) });

  const summaryText = createMemo(() =>
    t("usage.heatmap.summary", {
      active: format.number(model().activeDays),
      streak: format.number(model().longestStreak),
      tokens: usageCompact(model().totalTokens, text),
    }),
  );

  function handleSelectCell(cell: HeatmapDayCell): void {
    if (cell.future) return;
    setFocusedIndex(cell.index);
    setHoveredCell(cell);
    if (cell.date >= props.rangeStartDate && cell.date <= props.rangeEndDate) {
      setOutOfRangeDate(null);
      props.onSelectDayInRange(cell.date);
    } else {
      setOutOfRangeDate(cell.date);
    }
  }

  function moveFocus(nextIndex: number): void {
    const cells = model().cells;
    let clamped = Math.max(0, Math.min(cells.length - 1, nextIndex));
    while (clamped > 0 && cells[clamped]?.future) {
      clamped -= 1;
    }
    const targetCell = cells[clamped];
    if (!targetCell || targetCell.future) return;
    setFocusedIndex(clamped);
    setHoveredCell(targetCell);
    cellElements.get(clamped)?.focus();
  }

  function handleCellKeyDown(cell: HeatmapDayCell, event: KeyboardEvent): void {
    const cells = model().cells;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveFocus(cell.index - HEATMAP_DAYS_PER_WEEK);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      const next = cell.index + HEATMAP_DAYS_PER_WEEK;
      if (next < cells.length && !cells[next]?.future) {
        moveFocus(next);
      } else {
        moveFocus(model().latestActiveIndex);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(cell.index - 1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (cell.index + 1 < cells.length && !cells[cell.index + 1]?.future) {
        moveFocus(cell.index + 1);
      }
    } else if (event.key === "Home") {
      event.preventDefault();
      moveFocus(cell.weekIndex * HEATMAP_DAYS_PER_WEEK);
    } else if (event.key === "End") {
      event.preventDefault();
      moveFocus(Math.min(model().latestActiveIndex, (cell.weekIndex + 1) * HEATMAP_DAYS_PER_WEEK - 1));
    }
  }

  const weeklyYAxisWidth = createMemo(() => {
    const maxVal = model().weeks.reduce((max, item) => Math.max(max, item.tokens), 0);
    const samples = [0, maxVal, maxVal * 1.2].map((value) => usageCompact(value, text));
    const widest = samples.reduce((best, label) => Math.max(best, estimateLabelWidth(label)), 24);
    return Math.max(46, widest + 18);
  });

  const cumulativeYAxisWidth = createMemo(() => {
    const points = model().cumulative;
    const maxVal = points[points.length - 1]?.cumulativeTokens ?? 0;
    const samples = [0, maxVal, maxVal * 1.15].map((value) => usageCompact(value, text));
    const widest = samples.reduce((best, label) => Math.max(best, estimateLabelWidth(label)), 24);
    return Math.max(46, widest + 18);
  });

  const tooltipLeftPercent = createMemo(() => {
    const cell = hoveredCell();
    if (!cell) return 50;
    const raw = ((cell.weekIndex + 0.5) / HEATMAP_WEEKS) * 100;
    return Math.max(14, Math.min(86, raw));
  });

  return (
    <Show when={props.phase !== "unsupported"}>
      <section class="agent-usage-card usage-heatmap" aria-label={t("usage.heatmap.title")}>
        <div class="agent-usage-section-header">
          <h3>{t("usage.heatmap.title")}</h3>
          <Show when={props.phase === "ready"}>
            <SlidingTabs.Root
              value={view()}
              onChange={(value) => {
                const next = HEATMAP_VIEWS.find((candidate) => candidate === value);
                if (next) setView(next);
              }}
            >
              <SlidingTabs.List class="usage-heatmap-tabs" aria-label={t("usage.heatmap.viewLabel")}>
                <For each={HEATMAP_VIEWS}>
                  {(item) => <SlidingTabs.Trigger value={item}>{t(HEATMAP_VIEW_LABELS[item])}</SlidingTabs.Trigger>}
                </For>
              </SlidingTabs.List>
            </SlidingTabs.Root>
          </Show>
        </div>

        <Show when={props.phase === "loading"}>
          <div class="usage-heatmap-loading" role="status">
            <span>{t("usage.panel.loading")}</span>
            <div class="usage-heatmap-skeleton" />
          </div>
        </Show>

        <Show when={props.phase === "error"}>
          <div class="usage-heatmap-error" role="alert">
            <p>{t("usage.heatmap.loadFailed")}</p>
            <Button variant="secondary" size="sm" onClick={() => props.onRetry()}>
              {t("common.retry")}
            </Button>
          </div>
        </Show>

        <Show when={props.phase === "ready"}>
          <Show when={view() === "daily"}>
            <div
              class="usage-heatmap-stage"
              role="img"
              aria-label={summaryText()}
              onMouseLeave={() => setHoveredCell(null)}
            >
              <Show when={hoveredCell()}>
                {(cell) => (
                  <div
                    class="usage-heatmap-tooltip"
                    role="status"
                    aria-live="polite"
                    style={{ left: `${tooltipLeftPercent()}%` }}
                  >
                    {cellText(cell())}
                  </div>
                )}
              </Show>
              <div ref={scrollBox} class="usage-heatmap-scroll">
                <div class="usage-heatmap-inner">
                  <div class="usage-heatmap-days" aria-hidden="true">
                    <For each={weekdayLabels()}>{(label) => <span>{label}</span>}</For>
                  </div>
                  <div class="usage-heatmap-columns">
                    <div class="usage-heatmap-months" aria-hidden="true">
                      <For each={model().months}>
                        {(mark) => (
                          <span class="usage-heatmap-month" style={{ "grid-column": `${mark.weekIndex + 1} / span 4` }}>
                            {monthLabel(mark.date)}
                          </span>
                        )}
                      </For>
                    </div>
                    <div class="usage-heatmap-grid">
                      <For each={model().cells}>
                        {(cell) => (
                          <Show
                            when={!cell.future}
                            fallback={<span class="usage-heatmap-cell-future" aria-hidden="true" />}
                          >
                            <Button
                              ref={(el) => {
                                cellElements.set(cell.index, el);
                              }}
                              type="button"
                              variant="ghost"
                              class="usage-heatmap-cell"
                              data-level={cell.level}
                              data-week={cell.weekIndex}
                              data-selected={props.selectedDate === cell.date ? "" : undefined}
                              style={{ "--usage-heat-col": String(cell.weekIndex) }}
                              tabindex={focusedIndex() === cell.index ? 0 : -1}
                              aria-label={cellText(cell)}
                              aria-pressed={props.selectedDate === cell.date ? "true" : undefined}
                              onMouseEnter={() => setHoveredCell(cell)}
                              onFocus={() => {
                                setFocusedIndex(cell.index);
                                setHoveredCell(cell);
                              }}
                              onBlur={() => setHoveredCell(null)}
                              onClick={() => handleSelectCell(cell)}
                              onKeyDown={(event) => handleCellKeyDown(cell, event)}
                            />
                          </Show>
                        )}
                      </For>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </Show>

          <Show when={view() === "weekly"}>
            <div class="usage-heatmap-chart">
              <ChartContainer label={t("usage.heatmap.weeklyLabel")}>
                <BarChart
                  data={model().weeks}
                  margin={{ top: 8, right: 8, bottom: 0, left: 6 }}
                  barCategoryGap="16%"
                  accessibilityLayer
                  role="img"
                  tabIndex={0}
                  aria-label={t("usage.heatmap.weeklyLabel")}
                >
                  <CartesianGrid vertical={false} stroke="var(--crewbot-border)" />
                  <XAxis
                    dataKey="startDate"
                    tickLine={false}
                    axisLine={false}
                    minTickGap={48}
                    tickMargin={8}
                    stroke="var(--crewbot-text-dim)"
                    tickFormatter={(value) => shortDate(String(value))}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={weeklyYAxisWidth()}
                    tickCount={4}
                    interval={0}
                    stroke="var(--crewbot-text-dim)"
                    tickFormatter={(value) => usageCompact(Number(value), text)}
                  />
                  <ChartTooltip
                    cursor={{ fill: "var(--crewbot-hover)" }}
                    content={(contentProps: TooltipContentProps) => (
                      <ChartTooltipContent
                        {...contentProps}
                        formatValue={(value) => t("usage.tokensAmount", { tokens: usageNumber(value, text) })}
                      />
                    )}
                  />
                  <Bar
                    class="agent-usage-bar-series agent-usage-bar-rank-0"
                    dataKey="tokens"
                    fill="var(--crewbot-chart-usage-1)"
                    radius={[2, 2, 0, 0]}
                    maxBarSize={14}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ChartContainer>
            </div>
          </Show>

          <Show when={view() === "cumulative"}>
            <div class="usage-heatmap-chart">
              <ChartContainer label={t("usage.heatmap.cumulativeLabel")}>
                <AreaChart
                  data={model().cumulative}
                  margin={{ top: 8, right: 8, bottom: 0, left: 6 }}
                  accessibilityLayer
                  role="img"
                  tabIndex={0}
                  aria-label={t("usage.heatmap.cumulativeLabel")}
                >
                  <CartesianGrid vertical={false} stroke="var(--crewbot-border)" />
                  <XAxis
                    dataKey="date"
                    tickLine={false}
                    axisLine={false}
                    minTickGap={56}
                    tickMargin={8}
                    stroke="var(--crewbot-text-dim)"
                    tickFormatter={(value) => shortDate(String(value))}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={cumulativeYAxisWidth()}
                    tickCount={4}
                    interval={0}
                    stroke="var(--crewbot-text-dim)"
                    tickFormatter={(value) => usageCompact(Number(value), text)}
                  />
                  <ChartTooltip
                    cursor={{ stroke: "var(--crewbot-text-dim)", strokeWidth: 1 }}
                    content={(contentProps: TooltipContentProps) => (
                      <ChartTooltipContent
                        {...contentProps}
                        formatValue={(value) => t("usage.tokensAmount", { tokens: usageNumber(value, text) })}
                      />
                    )}
                  />
                  <Area
                    dataKey="cumulativeTokens"
                    type="monotone"
                    stroke="var(--crewbot-chart-usage-1)"
                    fill="var(--crewbot-chart-usage-1)"
                    fillOpacity={0.14}
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ChartContainer>
            </div>
          </Show>

          <Show when={outOfRangeDate()}>
            {(date) => (
              <div class="usage-heatmap-range-hint" role="status">
                <span>{t("usage.heatmap.outOfRangeHint", { date: shortDate(date()) })}</span>
                <Show when={props.onSwitchToYear}>
                  {(switchToYear) => (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        const chosen = date();
                        setOutOfRangeDate(null);
                        switchToYear()(chosen);
                      }}
                    >
                      {t("usage.heatmap.switchToYear")}
                    </Button>
                  )}
                </Show>
              </div>
            )}
          </Show>

          <div class="usage-heatmap-foot">
            <span>
              {t("usage.heatmap.stats", {
                active: format.number(model().activeDays),
                streak: format.number(model().longestStreak),
              })}
            </span>
            <Show when={view() === "daily"}>
              <span class="usage-heatmap-legend" aria-hidden="true">
                <span>{t("usage.heatmap.less")}</span>
                <For each={LEGEND_LEVELS}>
                  {(level) => <span class="usage-heatmap-legend-swatch" data-level={level} />}
                </For>
                <span>{t("usage.heatmap.more")}</span>
              </span>
            </Show>
          </div>
        </Show>
      </section>
    </Show>
  );
}
