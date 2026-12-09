// Stacked daily bar chart for the Usage page (tokens / cost, top 3 providers + merged "Other").
import type { HostAnalytics } from "@crewbot/contracts/ipc";
import {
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
import { createMemo, For, Show } from "solid-js";
import { useText } from "../../text";
import {
  type UsageMetric,
  usageCompact,
  usageCost,
  usageExactCost,
  usageNumber,
  usageOtherSeries,
  usageProviderName,
  usageRankedSeriesColor,
  usageStackedSeries,
  usageTotalSeries,
} from "./usage-format";

interface RankedBarSeries {
  key: string;
  rank: number;
  color: string;
  label: string;
  isTop: boolean;
}

/** Estimates SVG tick label pixel width generously so currency labels like `US$45,000.00` never clip. */
function estimateLabelWidth(label: string): number {
  let px = 0;
  for (const ch of label) {
    px += ch.charCodeAt(0) > 0x7f ? 12 : 7.5;
  }
  return Math.ceil(px);
}

export function UsageChart(props: { result: HostAnalytics; metric: UsageMetric }) {
  const text = useText();
  const { t, format } = text;
  const chart = createMemo(() => usageStackedSeries(props.result.providerDaily, props.result.daily, props.metric));
  const named = () => chart().series.length > 0 && chart().series[0] !== usageTotalSeries;

  const seriesMeta = createMemo<RankedBarSeries[]>(() => {
    const keys = chart().series;
    return keys.map((key, rank) => ({
      key,
      rank,
      color: usageRankedSeriesColor(rank, key),
      label:
        key === usageOtherSeries
          ? t("usage.chart.other")
          : key === usageTotalSeries
            ? t("app.chart.total")
            : usageProviderName(key),
      isTop: rank === keys.length - 1,
    }));
  });

  const seriesByKey = createMemo(() => new Map(seriesMeta().map((entry) => [entry.key, entry])));

  const formatTick = (value: number) => (props.metric === "cost" ? usageCost(value, text) : usageCompact(value, text));

  const formatValue = (value: number) =>
    props.metric === "cost"
      ? usageExactCost(value, text)
      : t("usage.tokensAmount", { tokens: usageNumber(value, text) });

  // Explicit computed width avoids solid-recharts' `width="auto"` under-measurement that clipped `US$0.45` to `JS$0.45`.
  const yAxisWidth = createMemo(() => {
    const { rows, series } = chart();
    let maxDailyTotal = 0;
    for (const row of rows) {
      let sum = 0;
      for (const key of series) {
        const value = row[key];
        if (typeof value === "number" && Number.isFinite(value)) sum += value;
      }
      if (sum > maxDailyTotal) maxDailyTotal = sum;
    }
    const samples = [0, maxDailyTotal, maxDailyTotal * 1.2].map(formatTick);
    const widest = samples.reduce((best, label) => Math.max(best, estimateLabelWidth(label)), 24);
    return Math.max(46, widest + 18);
  });

  return (
    <div class="agent-usage-chart-wrap">
      <Show when={named()}>
        <div class="agent-usage-chart-legend" aria-hidden="true">
          <For each={seriesMeta()}>
            {(entry) => (
              <span class="agent-usage-legend-item">
                <span class="agent-usage-legend-swatch" style={{ background: entry.color }} />
                <span>{entry.label}</span>
              </span>
            )}
          </For>
        </div>
      </Show>
      <ChartContainer
        label={props.metric === "cost" ? t("usage.chart.costDescription") : t("usage.chart.tokensDescription")}
      >
        <BarChart
          data={chart().rows}
          margin={{ top: 10, right: 8, bottom: 0, left: 6 }}
          barCategoryGap="20%"
          accessibilityLayer
          role="img"
          tabIndex={0}
          aria-label={props.metric === "cost" ? t("usage.chart.costLabel") : t("usage.chart.tokensLabel")}
        >
          <CartesianGrid vertical={false} stroke="var(--crewbot-border)" />
          <XAxis
            dataKey="date"
            tickLine={false}
            axisLine={false}
            minTickGap={44}
            tickMargin={10}
            stroke="var(--crewbot-text-dim)"
            tickFormatter={(value) => {
              // The chart also formats non-date probe values while measuring ticks.
              const day = new Date(`${String(value)}T12:00:00Z`);
              return Number.isNaN(day.getTime())
                ? String(value)
                : format.date(day, { month: "short", day: "numeric", timeZone: "UTC" });
            }}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={yAxisWidth()}
            tickCount={4}
            interval={0}
            stroke="var(--crewbot-text-dim)"
            tickFormatter={(value) => formatTick(Number(value))}
          />
          <ChartTooltip
            cursor={{ fill: "var(--crewbot-hover)" }}
            content={(contentProps: TooltipContentProps) => (
              <ChartTooltipContent
                {...contentProps}
                formatValue={formatValue}
                series={
                  named()
                    ? (key: string) => {
                        const entry = seriesByKey().get(key);
                        return {
                          name: entry?.label ?? usageProviderName(key),
                          mark: (
                            <span
                              class="agent-usage-legend-swatch"
                              style={{ background: entry?.color ?? usageRankedSeriesColor(3, key) }}
                              aria-hidden="true"
                            />
                          ),
                        };
                      }
                    : undefined
                }
                total={named()}
              />
            )}
          />
          <For each={seriesMeta()}>
            {(entry) => (
              <Bar
                class={`agent-usage-bar-series agent-usage-bar-rank-${entry.rank}`}
                dataKey={entry.key}
                name={entry.label}
                stackId="usage"
                fill={entry.color}
                radius={entry.isTop ? [3, 3, 0, 0] : [0, 0, 0, 0]}
                maxBarSize={24}
                isAnimationActive={false}
              />
            )}
          </For>
        </BarChart>
      </ChartContainer>
    </div>
  );
}
