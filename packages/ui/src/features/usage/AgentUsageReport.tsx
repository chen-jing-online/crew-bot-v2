import { type AnalyticsDay, type AnalyticsTotals, analyticsTokens, type HostAnalytics } from "@crewbot/contracts/ipc";
import { SlidingTabs } from "@crewbot/ui";
import { createEffect, createMemo, createStore, For, onSettled, Show } from "solid-js";
import { useText } from "../../text";
import { type AccountUsageProviderRow, accountUsageRowKey } from "../account/account-usage-view";
import { UsageChart } from "./UsageChart";
import { UsageHeatmap, type UsageHeatmapPhase } from "./UsageHeatmap";
import { UsageProviderMark } from "./UsageProviderMark";
import {
  type UsageAgentLabel,
  type UsageMetric,
  usageCompact,
  usageCost,
  usageExactCost,
  usageMetricLabels,
  usageNumber,
  usageProviderName,
  usageProviders,
} from "./usage-format";

const LOW_QUOTA_THRESHOLD = 20;
const DAY_MS = 86_400_000;
const METRIC_SWITCH_ORDER = ["tokens", "cost"] as const satisfies readonly UsageMetric[];

// The fields that `Date.prototype.toLocaleString()` shows when it gets no options.
const UPDATED_AT_FORMAT: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
};

function Amount(props: { value: number | null; cost?: boolean }) {
  const text = useText();
  return (
    <Show when={props.value !== null} fallback={text.t("usage.kpi.none")}>
      <span aria-hidden="true">{props.cost ? usageCost(props.value, text) : usageCompact(props.value, text)}</span>
      <span class="sr-only">{props.cost ? usageExactCost(props.value, text) : usageNumber(props.value, text)}</span>
    </Show>
  );
}

function ShareCell(props: { ratio: number | null }) {
  const { t, format } = useText();
  const clamped = () => (props.ratio === null ? 0 : Math.max(0, Math.min(100, props.ratio * 100)));
  return (
    <td>
      <Show when={props.ratio !== null} fallback={t("usage.kpi.none")}>
        <span class="agent-usage-share-cell">
          <span class="agent-usage-share-bar" aria-hidden="true">
            <span class="agent-usage-share-fill" style={{ width: `${clamped()}%` }} />
          </span>
          <span class="agent-usage-share-pct">
            {format.percent(props.ratio ?? 0, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
          </span>
        </span>
      </Show>
    </td>
  );
}

/** Shared column headers in U-2 order: Name -> Tokens -> Share (bar) -> Estimated cost. */
function BreakdownColumns(props: { label: string }) {
  const { t } = useText();
  return (
    <tr>
      <th scope="col">{props.label}</th>
      <th scope="col">{t("usage.column.tokens")}</th>
      <th scope="col">{t("usage.column.share")}</th>
      <th scope="col">{t("usage.column.cost")}</th>
    </tr>
  );
}

function BreakdownCells(props: {
  row: AnalyticsTotals;
  cost: boolean;
  share: (amount: number | null) => number | null;
}) {
  return (
    <>
      <td>
        <Amount value={analyticsTokens(props.row)} />
      </td>
      <ShareCell ratio={props.share(props.cost ? props.row.estimatedCostUsd : analyticsTokens(props.row))} />
      <td>
        <Amount value={props.row.estimatedCostUsd} cost />
      </td>
    </>
  );
}

export interface UsageHeatmapData {
  phase: UsageHeatmapPhase;
  daily: readonly AnalyticsDay[];
  startDate: string;
  endDate: string;
  onRetry: () => void;
}

export function AgentUsageReport(props: {
  result: HostAnalytics;
  metric: UsageMetric;
  onMetricChange?: ((metric: UsageMetric) => void) | undefined;
  agentLabel: (agentId: string) => UsageAgentLabel;
  /** Official plan limits for connected provider accounts; omitted when unavailable (e.g. web). */
  planLimitRows?: readonly AccountUsageProviderRow[] | undefined;
  /** Independent 365-day activity heatmap data; isolated so its failure never breaks the page. */
  heatmap?: UsageHeatmapData | undefined;
  initialSelectedDate?: string | null | undefined;
  onConsumeSelectedDate?: (() => void) | undefined;
  onSwitchToYear?: ((date: string) => void) | undefined;
  onReady: () => void;
}) {
  const text = useText();
  const { t, format } = text;
  // The host report answers "which teammate spent this" first, so the split by agent is
  // the tab that opens; if jumping from an out-of-range heatmap day, we switch to Day once
  // the tab triggers have finished registering with Kobalte.
  const [state, setState] = createStore<{ breakdown: string; selectedDate: string | null }>({
    breakdown: "agent",
    selectedDate: null,
  });
  const dayRowElements = new Map<string, HTMLTableRowElement>();
  const totals = () => props.result.totals;

  function scrollToDayRow(date: string): void {
    queueMicrotask(() => {
      const row = dayRowElements.get(date);
      if (row) {
        row.scrollIntoView({ behavior: "smooth", block: "nearest" });
        row.focus({ preventScroll: true });
      }
    });
  }

  function focusDayRow(date: string): void {
    setState((draft) => {
      draft.breakdown = "day";
      draft.selectedDate = date;
    });
    scrollToDayRow(date);
  }

  onSettled(() =>
    queueMicrotask(() => {
      const pending = props.initialSelectedDate;
      if (pending && pending >= props.result.startDate && pending <= props.result.endDate) {
        focusDayRow(pending);
        props.onConsumeSelectedDate?.();
      } else {
        props.onReady();
      }
    }),
  );

  // If the user switched to 1 year while the report stayed mounted, reveal that row once the new range arrives.
  createEffect(
    () => [props.initialSelectedDate, props.result.startDate, props.result.endDate] as const,
    ([pending, start, end]) => {
      if (pending && pending >= start && pending <= end) {
        queueMicrotask(() => {
          focusDayRow(pending);
          props.onConsumeSelectedDate?.();
        });
      }
    },
    { defer: true },
  );
  const cost = () => props.metric === "cost";
  const hasUsage = () => totals().turns > 0 || totals().userMessages > 0 || totals().processedTokens > 0;
  const periodDays = createMemo(() => {
    const start = Date.parse(`${props.result.startDate}T00:00:00Z`);
    const end = Date.parse(`${props.result.endDate}T00:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return Math.max(1, props.result.daily.length);
    return Math.max(1, Math.round((end - start) / DAY_MS) + 1);
  });
  const topProvider = createMemo(() => {
    const sorted = usageProviders(props.result.models).sort((a, b) => b.tokens - a.tokens);
    const first = sorted[0];
    if (!first || first.tokens <= 0) return null;
    const total = sorted.reduce((sum, item) => sum + item.tokens, 0);
    return { provider: first.provider, share: total > 0 ? first.tokens / total : 0 };
  });
  const dailyAverageTurns = createMemo(() => {
    const turns = totals().turns;
    if (turns <= 0) return null;
    const avg = turns / periodDays();
    return format.number(avg, { maximumFractionDigits: avg >= 10 ? 0 : 1 });
  });
  const mixSegments = createMemo(() => {
    const current = totals();
    return [
      { kind: "cached", value: current.cachedInput ?? 0 },
      { kind: "input", value: current.uncachedInput ?? 0 },
      { kind: "write", value: current.cacheCreation ?? 0 },
      { kind: "output", value: current.output ?? 0 },
    ].filter((segment) => segment.value > 0);
  });
  const models = createMemo(() =>
    [...props.result.models].sort((a, b) =>
      cost() ? (b.estimatedCostUsd ?? -1) - (a.estimatedCostUsd ?? -1) : analyticsTokens(b) - analyticsTokens(a),
    ),
  );
  const agents = createMemo(() =>
    [...props.result.agents].sort((a, b) =>
      cost() ? (b.estimatedCostUsd ?? -1) - (a.estimatedCostUsd ?? -1) : analyticsTokens(b) - analyticsTokens(a),
    ),
  );
  const partial = () =>
    totals().missingUsageTurns > 0 || totals().unpricedRecords > 0 || totals().incompleteRecords > 0;
  const shareRatio = (amount: number | null): number | null => {
    const total = cost() ? totals().estimatedCostUsd : analyticsTokens(totals());
    if (amount === null || total === null) return null;
    return total > 0 ? amount / total : 0;
  };
  return (
    <>
      <Show when={!hasUsage()}>
        <p class="agent-usage-notice" role="status">
          {t("usage.empty")}
        </p>
      </Show>
      <Show when={partial()}>
        <p class="agent-usage-notice" role="status">
          {t("usage.partial", {
            turns: totals().missingUsageTurns,
            unpriced: totals().unpricedRecords,
            incomplete: totals().incompleteRecords,
          })}
        </p>
      </Show>
      <section class="agent-usage-kpis" aria-label={t("usage.summary")}>
        <article class="agent-usage-kpi">
          <p class="agent-usage-kpi-label">{t("usage.kpi.totalTokens")}</p>
          <p class="agent-usage-kpi-value">
            <Show when={totals().processedTokens > 0} fallback={t("usage.kpi.none")}>
              <Amount value={totals().processedTokens} />
            </Show>
          </p>
          <p class="agent-usage-kpi-sub">
            <Show when={totals().processedTokens > 0} fallback={t("usage.kpi.none")}>
              <Show when={totals().cachedInput !== null} fallback={t("usage.kpi.cachedReadsUnavailable")}>
                {t("usage.kpi.cachedReads", { tokens: usageCompact(totals().cachedInput, text) })}
              </Show>
            </Show>
          </p>
        </article>
        <article class="agent-usage-kpi">
          <p class="agent-usage-kpi-label">{t("usage.kpi.estimatedCost")}</p>
          <p class="agent-usage-kpi-value">
            <Show when={totals().estimatedCostUsd !== null} fallback={t("usage.kpi.none")}>
              <Amount value={totals().estimatedCostUsd} cost />
            </Show>
          </p>
          <p class="agent-usage-kpi-sub">{t("usage.kpi.estimatedCostSub")}</p>
        </article>
        <article class="agent-usage-kpi">
          <p class="agent-usage-kpi-label">{t("usage.kpi.turns")}</p>
          <p class="agent-usage-kpi-value">
            <Show when={totals().turns > 0} fallback={t("usage.kpi.none")}>
              {t("usage.kpi.turnsValue", { count: totals().turns, turns: usageNumber(totals().turns, text) })}
            </Show>
          </p>
          <p class="agent-usage-kpi-sub">
            <Show when={totals().turns > 0 && dailyAverageTurns()} fallback={t("usage.kpi.none")}>
              {(daily) =>
                t("usage.kpi.turnsSub", {
                  sessions: t("usage.sessions", {
                    count: totals().sessions,
                    sessions: usageNumber(totals().sessions, text),
                  }),
                  daily: daily(),
                })
              }
            </Show>
          </p>
        </article>
        <article class="agent-usage-kpi">
          <p class="agent-usage-kpi-label">{t("usage.kpi.topProvider")}</p>
          <p class="agent-usage-kpi-value">
            <Show when={topProvider()} fallback={t("usage.kpi.none")}>
              {(top) => usageProviderName(top().provider)}
            </Show>
          </p>
          <p class="agent-usage-kpi-sub">
            <Show when={topProvider()} fallback={t("usage.kpi.none")}>
              {(top) =>
                t("usage.kpi.topProviderSub", {
                  share: format.percent(top().share, { maximumFractionDigits: 0 }),
                })
              }
            </Show>
          </p>
        </article>
      </section>
      <Show when={props.planLimitRows && props.planLimitRows.length > 0}>
        <section class="agent-usage-quota" aria-label={t("usage.quota.label")}>
          <span class="agent-usage-quota-heading">{t("usage.quota.label")}</span>
          <div class="agent-usage-quota-list">
            <For each={props.planLimitRows} keyed={accountUsageRowKey}>
              {(row) => (
                <div class="agent-usage-quota-group">
                  <strong class="agent-usage-quota-name">{row().name}</strong>
                  <Show
                    when={row().windows.length > 0}
                    fallback={<span class="agent-usage-quota-na">{t("usage.quota.noOfficialData")}</span>}
                  >
                    <For each={row().windows}>
                      {(win) => {
                        const low = () => win.remainingPercent < LOW_QUOTA_THRESHOLD;
                        const pct = () => format.percent(win.remainingPercent / 100, { maximumFractionDigits: 0 });
                        const clamped = () => Math.max(0, Math.min(100, win.remainingPercent));
                        return (
                          <span class="agent-usage-quota-window" title={win.resetsAtLabel ?? undefined}>
                            <span class="agent-usage-quota-window-label">{win.label}</span>
                            <span class="agent-usage-quota-bar" aria-hidden="true">
                              <span
                                class="agent-usage-quota-fill"
                                data-low={low() ? "" : undefined}
                                style={{ width: `${clamped()}%` }}
                              />
                            </span>
                            <span class="agent-usage-quota-pct" data-low={low() ? "" : undefined}>
                              {low()
                                ? t("usage.quota.lowRemaining", { percent: pct() })
                                : t("usage.quota.remaining", { percent: pct() })}
                            </span>
                          </span>
                        );
                      }}
                    </For>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </section>
      </Show>
      <Show when={props.heatmap}>
        {(heatmap) => (
          <UsageHeatmap
            phase={heatmap().phase}
            daily={heatmap().daily}
            startDate={heatmap().startDate}
            endDate={heatmap().endDate}
            rangeStartDate={props.result.startDate}
            rangeEndDate={props.result.endDate}
            selectedDate={state.selectedDate}
            onSelectDayInRange={focusDayRow}
            onSwitchToYear={props.onSwitchToYear}
            onRetry={heatmap().onRetry}
          />
        )}
      </Show>
      <div class="agent-usage-charts-grid">
        <section class="agent-usage-card agent-usage-trend" aria-label={t("usage.dailyTrend")}>
          <div class="agent-usage-section-header">
            <h3>{cost() ? t("usage.dailyCost") : t("usage.dailyTokens")}</h3>
            <Show when={props.onMetricChange}>
              {(onChange) => (
                <SlidingTabs.Root
                  value={props.metric}
                  onChange={(value) => {
                    const next = METRIC_SWITCH_ORDER.find((metric) => metric === value);
                    if (next) onChange()(next);
                  }}
                >
                  <SlidingTabs.List class="agent-usage-metric-tabs" aria-label={t("usage.panel.metric")}>
                    <For each={METRIC_SWITCH_ORDER}>
                      {(metric) => (
                        <SlidingTabs.Trigger value={metric}>{t(usageMetricLabels[metric])}</SlidingTabs.Trigger>
                      )}
                    </For>
                  </SlidingTabs.List>
                </SlidingTabs.Root>
              )}
            </Show>
          </div>
          <UsageChart result={props.result} metric={props.metric} />
        </section>
        <section class="agent-usage-card agent-usage-mix" aria-label={t("usage.mix.title")}>
          <div class="agent-usage-section-header">
            <h3>{t("usage.mix.title")}</h3>
          </div>
          <div class="agent-usage-mix-bar" aria-hidden="true">
            <For each={mixSegments()}>
              {(segment) => (
                <span
                  class={`agent-usage-mix-seg agent-usage-mix-seg-${segment.kind}`}
                  style={{ "flex-grow": String(segment.value) }}
                />
              )}
            </For>
          </div>
          <dl class="agent-usage-mix-list">
            <div class="agent-usage-mix-row">
              <dt>{t("usage.mix.cachedInput")}</dt>
              <dd>
                <Amount value={totals().cachedInput} />
              </dd>
            </div>
            <div class="agent-usage-mix-row">
              <dt>{t("usage.mix.uncachedInput")}</dt>
              <dd>
                <Amount value={totals().uncachedInput} />
              </dd>
            </div>
            <div class="agent-usage-mix-row">
              <dt>{t("usage.mix.cacheCreation")}</dt>
              <dd>
                <Amount value={totals().cacheCreation} />
              </dd>
            </div>
            <div class="agent-usage-mix-row">
              <dt>{t("usage.mix.output")}</dt>
              <dd>
                <Amount value={totals().output} />
              </dd>
            </div>
            <div class="agent-usage-mix-row">
              <dt>{t("usage.mix.messages")}</dt>
              <dd>
                {`${usageNumber(totals().userMessages, text)} / ${usageNumber(totals().assistantMessages, text)}`}
              </dd>
            </div>
          </dl>
        </section>
      </div>
      <SlidingTabs.Root
        value={state.breakdown}
        onChange={(value) =>
          setState((draft) => {
            draft.breakdown = value;
          })
        }
      >
        <div class="agent-usage-section-header">
          <h3>{t("usage.breakdown.title")}</h3>
          <SlidingTabs.List class="agent-usage-breakdown-tabs" aria-label={t("usage.breakdown.label")}>
            <SlidingTabs.Trigger value="agent">{t("usage.breakdown.agent")}</SlidingTabs.Trigger>
            <SlidingTabs.Trigger value="model">{t("usage.breakdown.model")}</SlidingTabs.Trigger>
            <SlidingTabs.Trigger value="day">{t("usage.breakdown.day")}</SlidingTabs.Trigger>
            {/* Only this computer counts skill loads; a report from another host has none. */}
            <Show when={props.result.skills}>
              <SlidingTabs.Trigger value="skill">{t("usage.breakdown.skill")}</SlidingTabs.Trigger>
            </Show>
          </SlidingTabs.List>
        </div>
        {/* Every panel is force-mounted, and the grid slot is what makes the hidden ones
            share one cell instead of each reserving its own height below the visible table.
            The hidden panels also get no height, so the open table alone sets the height. */}
        <SlidingTabs.ContentSlot class="agent-usage-breakdown">
          <SlidingTabs.Content value="agent">
            <div class="agent-usage-table">
              <table>
                <caption class="sr-only">{t("usage.breakdown.byAgent")}</caption>
                <thead>
                  <BreakdownColumns label={t("usage.breakdown.agent")} />
                </thead>
                <tbody>
                  <For
                    each={agents()}
                    fallback={
                      <tr>
                        <td colspan={4} class="agent-usage-table-empty">
                          {t("usage.empty")}
                        </td>
                      </tr>
                    }
                  >
                    {(agent) => (
                      <tr>
                        <th scope="row">
                          <span class="agent-usage-model-name">
                            <UsageProviderMark provider={props.agentLabel(agent.agentId).provider} />
                            <span>{props.agentLabel(agent.agentId).name}</span>
                          </span>
                        </th>
                        <BreakdownCells row={agent} cost={cost()} share={shareRatio} />
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
          </SlidingTabs.Content>
          <SlidingTabs.Content value="model">
            <div class="agent-usage-table">
              <table>
                <caption class="sr-only">{t("usage.breakdown.byModel")}</caption>
                <thead>
                  <BreakdownColumns label={t("usage.breakdown.model")} />
                </thead>
                <tbody>
                  <For
                    each={models()}
                    fallback={
                      <tr>
                        <td colspan={4} class="agent-usage-table-empty">
                          {t("usage.empty")}
                        </td>
                      </tr>
                    }
                  >
                    {(model) => (
                      <tr>
                        <th scope="row">
                          <span class="agent-usage-model-name">
                            <UsageProviderMark provider={model.provider} />
                            <span>
                              {model.model || t("usage.unknownModel")}
                              {/* The logo carries the provider for a reader who sees it, and the
                                  row stays one line high; the name is still spoken. */}
                              <span class="sr-only">{usageProviderName(model.provider)}</span>
                            </span>
                          </span>
                        </th>
                        <BreakdownCells row={model} cost={cost()} share={shareRatio} />
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
          </SlidingTabs.Content>
          <SlidingTabs.Content value="day">
            <div class="agent-usage-table">
              <table tabindex={-1}>
                <caption class="sr-only">{t("usage.breakdown.byDay")}</caption>
                <thead>
                  <BreakdownColumns label={t("usage.column.date")} />
                </thead>
                <tbody>
                  <For
                    each={[...props.result.daily].reverse()}
                    fallback={
                      <tr>
                        <td colspan={4} class="agent-usage-table-empty">
                          {t("usage.empty")}
                        </td>
                      </tr>
                    }
                  >
                    {(day) => (
                      <tr
                        ref={(el) => {
                          dayRowElements.set(day.date, el);
                        }}
                        tabindex={state.selectedDate === day.date ? -1 : undefined}
                        data-selected-day={state.selectedDate === day.date ? "" : undefined}
                      >
                        <th scope="row">{day.date}</th>
                        <BreakdownCells row={day} cost={cost()} share={shareRatio} />
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
          </SlidingTabs.Content>
          <Show when={props.result.skills}>
            {(skills) => (
              <SlidingTabs.Content value="skill">
                <div class="agent-usage-table">
                  <table>
                    <caption class="sr-only">{t("usage.breakdown.bySkill")}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t("usage.breakdown.skill")}</th>
                        <th scope="col">{t("usage.column.tokens")}</th>
                        <th scope="col">{t("usage.column.share")}</th>
                        <th scope="col">{t("usage.column.cost")}</th>
                        <th scope="col">{t("usage.column.loads")}</th>
                        <th scope="col">{t("usage.column.agents")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For
                        each={skills()}
                        fallback={
                          <tr>
                            <td colspan={6} class="agent-usage-table-empty">
                              {t("usage.breakdown.skillEmpty")}
                            </td>
                          </tr>
                        }
                      >
                        {(skill) => (
                          <tr>
                            <th scope="row">{skill.skill}</th>
                            <td>
                              <Amount value={skill.tokens} />
                            </td>
                            <ShareCell ratio={skill.share} />
                            <td>
                              <Amount value={skill.estimatedCostUsd} cost />
                            </td>
                            <td>{format.number(skill.loads)}</td>
                            <td>{format.number(skill.agents)}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>
              </SlidingTabs.Content>
            )}
          </Show>
        </SlidingTabs.ContentSlot>
      </SlidingTabs.Root>
      <footer class="agent-usage-footer">
        <p>
          {t("usage.footer", {
            started: format.date(new Date(props.result.collectionStartedAt)),
            updated: props.result.updatedAt
              ? format.date(new Date(props.result.updatedAt), UPDATED_AT_FORMAT)
              : t("usage.updatedNever"),
          })}{" "}
          · {t("usage.footer.estimateDisclaimer")}
        </p>
        <details>
          <summary>{t("usage.about.title")}</summary>
          <p>{t("usage.about.body")}</p>
          <p>{t("usage.about.tokens")}</p>
        </details>
      </footer>
    </>
  );
}
