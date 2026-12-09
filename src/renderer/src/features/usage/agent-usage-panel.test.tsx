import { type AnalyticsDay, type AnalyticsProviderDay, emptyAnalyticsTotals } from "@crewbot/contracts/ipc";
import { accountUsageProviderRows } from "@crewbot/ui/features/account/account-usage-view";
import {
  usageOtherSeries,
  usageRankedSeriesColor,
  usageSeriesColor,
  usageStackedSeries,
} from "@crewbot/ui/features/usage/usage-format";
import {
  buildHeatmapModel,
  classifyHeatLevel,
  computeQuartileThresholds,
  HEATMAP_CELL_COUNT,
  HEATMAP_WEEKS,
} from "@crewbot/ui/features/usage/usage-heatmap";
import { fireEvent, render, screen, within } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { LayoutProvider } from "../../layout";
import { PlatformProvider } from "../../platform";
import { mockHostAnalytics } from "../../preview/mock-agent-analytics";
import { AgentUsagePanel } from "./AgentUsagePanel";
import type { UsagePort } from "./usage-port";

const STORY_APP_INFO = {
  name: "crewbot",
  version: "0.69.0",
  platform: "win32",
  variant: "production",
} as const;

const NOW_SECONDS = Math.floor(Date.parse("2026-11-27T12:00:00Z") / 1_000);

function spanDaysOf(input: { startDate: string; endDate: string }): number {
  return Math.round((Date.parse(input.endDate) - Date.parse(input.startDate)) / 86_400_000) + 1;
}

function createUsagePort(options?: { empty?: boolean; unpriced?: boolean; failHeatmapOnce?: boolean }) {
  let failHeatmap = Boolean(options?.failHeatmapOnce);
  const getHostAnalytics = vi.fn(async (input) => {
    const span = spanDaysOf(input);
    if (failHeatmap && span > 300) {
      failHeatmap = false;
      throw new Error("Heatmap request failed");
    }
    const data = mockHostAnalytics(input, [
      { id: "writer", provider: "qwen", model: "qwen3-coder" },
      { id: "ops", provider: "minimax", model: "minimax-m2" },
      { id: "chief", provider: "codex", model: "gpt-6-astra" },
      { id: "sales-outbound", provider: "grok", model: "grok-4.6" },
      { id: "research", provider: "kimi", model: "kimi-k2.5" },
    ]);
    if (options?.empty) {
      return { ...data, totals: emptyAnalyticsTotals(), models: [], daily: [], agents: [], providerDaily: [] };
    }
    if (options?.unpriced) {
      return { ...data, totals: { ...data.totals, estimatedCostUsd: null } };
    }
    return data;
  });
  const port: UsagePort = {
    agent: {
      getHostAnalytics,
      listAgents: async () => [],
      onScopedEvent: () => () => undefined,
    },
    servers: {
      onEvent: () => () => undefined,
    },
  };
  return { port, getHostAnalytics };
}

describe("usage-heatmap model and quartiles", () => {
  it("maps zero to level 0, classifies positive days into 1..4 quartiles, and builds a 53x7 grid with streaks", () => {
    const thresholds = computeQuartileThresholds([0, 0, 100, 200, 300, 400, 500, 600, 700, 800]);
    expect(thresholds).not.toBeNull();
    expect(classifyHeatLevel(0, thresholds)).toBe(0);
    expect(classifyHeatLevel(100, thresholds)).toBe(1);
    expect(classifyHeatLevel(350, thresholds)).toBe(2);
    expect(classifyHeatLevel(550, thresholds)).toBe(3);
    expect(classifyHeatLevel(800, thresholds)).toBe(4);

    const daily: AnalyticsDay[] = [
      { ...emptyAnalyticsTotals(), date: "2026-11-20", processedTokens: 100, cachedInput: 0 },
      { ...emptyAnalyticsTotals(), date: "2026-11-21", processedTokens: 300, cachedInput: 0 },
      { ...emptyAnalyticsTotals(), date: "2026-11-22", processedTokens: 600, cachedInput: 0 },
      { ...emptyAnalyticsTotals(), date: "2026-11-23", processedTokens: 0, cachedInput: 0 },
      { ...emptyAnalyticsTotals(), date: "2026-11-24", processedTokens: 1_200, cachedInput: 0 },
      { ...emptyAnalyticsTotals(), date: "2026-11-27", processedTokens: 2_500, cachedInput: 0 },
    ];
    const model = buildHeatmapModel(daily, "2026-11-27", "2025-11-28");

    expect(model.cells).toHaveLength(HEATMAP_CELL_COUNT);
    expect(model.weeks).toHaveLength(HEATMAP_WEEKS);
    expect(model.activeDays).toBe(5);
    expect(model.longestStreak).toBe(3);
    expect(model.totalTokens).toBe(4_700);

    // Latest non-future cell sits in the rightmost week (weekIndex = 52).
    const latest = model.cells[model.latestActiveIndex];
    expect(latest?.date).toBe("2026-11-27");
    expect(latest?.weekIndex).toBe(HEATMAP_WEEKS - 1);
    expect(latest?.level).toBe(4);

    // Zero-token day stays strictly at level 0.
    const zeroDay = model.cells.find((cell) => cell.date === "2026-11-23");
    expect(zeroDay?.level).toBe(0);

    // Cumulative series is monotonically non-decreasing and ends at totalTokens.
    for (let i = 1; i < model.cumulative.length; i += 1) {
      expect(model.cumulative[i]?.cumulativeTokens ?? 0).toBeGreaterThanOrEqual(
        model.cumulative[i - 1]?.cumulativeTokens ?? 0,
      );
    }
    expect(model.cumulative[model.cumulative.length - 1]?.cumulativeTokens).toBe(4_700);
  });
});

describe("usageStackedSeries and usageRankedSeriesColor", () => {
  it("ranks top 3 providers by Token volume, merges 4th+ into Other, and preserves order on Cost switch", () => {
    const daily: AnalyticsDay[] = [
      {
        ...emptyAnalyticsTotals(),
        date: "2026-11-26",
        processedTokens: 1_000,
        cachedInput: 0,
        estimatedCostUsd: 100,
      },
    ];
    // Cost order (qwen > minimax > codex > grok > kimi) is deliberately opposite to Token order (kimi > grok > codex > minimax > qwen).
    const cells: AnalyticsProviderDay[] = [
      { date: "2026-11-26", provider: "kimi", processedTokens: 500, cachedInput: 0, estimatedCostUsd: 1 },
      { date: "2026-11-26", provider: "grok", processedTokens: 300, cachedInput: 0, estimatedCostUsd: 2 },
      { date: "2026-11-26", provider: "codex", processedTokens: 120, cachedInput: 0, estimatedCostUsd: 5 },
      { date: "2026-11-26", provider: "minimax", processedTokens: 50, cachedInput: 0, estimatedCostUsd: 30 },
      { date: "2026-11-26", provider: "qwen", processedTokens: 30, cachedInput: 0, estimatedCostUsd: 62 },
    ];

    const byTokens = usageStackedSeries(cells, daily, "tokens");
    const byCost = usageStackedSeries(cells, daily, "cost");

    expect(byTokens.series).toEqual(["kimi", "grok", "codex", usageOtherSeries]);
    expect(byCost.series).toEqual(["kimi", "grok", "codex", usageOtherSeries]);
    expect(byTokens.rows[0]?.[usageOtherSeries]).toBe(80);
    expect(byCost.rows[0]?.[usageOtherSeries]).toBe(92);

    expect(byTokens.series.map((key, rank) => usageRankedSeriesColor(rank, key))).toEqual([
      "var(--crewbot-chart-usage-1)",
      "var(--crewbot-chart-usage-2)",
      "var(--crewbot-chart-usage-3)",
      "var(--crewbot-chart-usage-4)",
    ]);
    // Keeps legacy usageSeriesColor intact for other surfaces.
    expect(usageSeriesColor("codex")).toBe("var(--crewbot-chart-series-codex)");
    expect(usageSeriesColor("grok")).toBe("var(--crewbot-chart-series-grok)");
  });
});

describe("AgentUsagePanel", () => {
  it("renders header, KPIs, quota bar, chart metric switch, token mix, breakdown columns, and footer disclaimer", async () => {
    const { port, getHostAnalytics } = createUsagePort();
    const planLimitRows = accountUsageProviderRows(
      {
        limits: [
          {
            id: "kimi",
            primary: { usedPercent: 38, windowDurationMins: 300, resetsAt: NOW_SECONDS + 7_200 },
            secondary: { usedPercent: 20, windowDurationMins: 10_080, resetsAt: NOW_SECONDS + 345_600 },
          },
          {
            id: "codex",
            primary: null,
            secondary: { usedPercent: 82, windowDurationMins: 10_080, resetsAt: NOW_SECONDS + 172_800 },
          },
        ],
      },
      [
        { id: "kimi", state: "available" },
        { id: "grok", state: "available" },
        { id: "codex", state: "available" },
      ],
    );

    render(() => (
      <PlatformProvider appInfo={STORY_APP_INFO} landingPreview={true}>
        <LayoutProvider>
          <AgentUsagePanel
            hostName="Local host"
            serverId="local"
            onBack={() => undefined}
            port={port}
            planLimitRows={planLimitRows}
          />
        </LayoutProvider>
      </PlatformProvider>
    ));

    expect(await screen.findByRole("heading", { level: 1, name: "Usage" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Daily tokens" })).toBeInTheDocument();

    // Four KPI cards.
    expect(screen.getByText("Total tokens")).toBeInTheDocument();
    expect(screen.getAllByText("Estimated cost").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Turns")).toBeInTheDocument();
    expect(screen.getByText("Top provider")).toBeInTheDocument();

    // Quota bar states.
    expect(screen.getByText("Quota")).toBeInTheDocument();
    expect(screen.getByText("62% left")).toBeInTheDocument();
    expect(screen.getByText("80% left")).toBeInTheDocument();
    expect(screen.getByText("Only 18% left")).toBeInTheDocument();
    expect(screen.getByText("No official remaining quota data")).toBeInTheDocument();

    // Token mix 5 rows.
    expect(screen.getByRole("heading", { name: "Token mix" })).toBeInTheDocument();
    expect(screen.getByText("Cache reads")).toBeInTheDocument();
    expect(screen.getByText("New input")).toBeInTheDocument();
    expect(screen.getByText("Cache writes")).toBeInTheDocument();
    expect(screen.getByText("Output")).toBeInTheDocument();
    expect(screen.getByText("Messages (you / assistant)")).toBeInTheDocument();

    // Breakdown table column order: Agent -> Tokens -> Share -> Estimated cost.
    const agentTabPanel = screen.getByRole("tabpanel");
    const headers = within(agentTabPanel)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent?.trim());
    expect(headers).toEqual(["Agent", "Tokens", "Share", "Estimated cost"]);

    // Footer disclaimer.
    expect(
      screen.getByText(/Costs are estimated from official API pricing; actual charges for subscription plans/i),
    ).toBeInTheDocument();

    // Chart card metric switch toggles between Tokens and Cost without reloading from host.
    const metricTabs = screen.getByRole("tablist", { name: "Usage metric" });
    await fireEvent.click(within(metricTabs).getByRole("tab", { name: "Cost" }));
    expect(await screen.findByRole("heading", { name: "Daily cost" })).toBeInTheDocument();

    // Period segmented buttons reload main analytics only (never re-fetching 365-day heatmap).
    const heatmapCallsBefore = getHostAnalytics.mock.calls.filter((call) => spanDaysOf(call[0]) > 300).length;
    expect(heatmapCallsBefore).toBe(1);

    const tab30d = screen.getByRole("tab", { name: "30 days" });
    expect(tab30d).toHaveAttribute("aria-selected", "true");
    await fireEvent.click(screen.getByRole("tab", { name: "7 days" }));
    await vi.waitFor(() => {
      const shortCalls = getHostAnalytics.mock.calls.filter((call) => spanDaysOf(call[0]) <= 30).length;
      expect(shortCalls).toBeGreaterThanOrEqual(2);
    });
    expect(await screen.findByText("Total tokens")).toBeInTheDocument();
    const heatmapCallsAfterPeriod = getHostAnalytics.mock.calls.filter((call) => spanDaysOf(call[0]) > 300).length;
    expect(heatmapCallsAfterPeriod).toBe(1);
  });

  it("isolates 365-day heatmap errors from the rest of the page and recovers on retry", async () => {
    const { port, getHostAnalytics } = createUsagePort({ failHeatmapOnce: true });
    render(() => (
      <PlatformProvider appInfo={STORY_APP_INFO} landingPreview={true}>
        <LayoutProvider>
          <AgentUsagePanel hostName="Local host" serverId="local" onBack={() => undefined} port={port} />
        </LayoutProvider>
      </PlatformProvider>
    ));

    // Rest of the page loads normally even when the 365-day heatmap request rejects.
    expect(await screen.findByRole("heading", { name: "Daily tokens" })).toBeInTheDocument();
    expect(screen.getByText("Total tokens")).toBeInTheDocument();
    expect(await screen.findByText("Could not load 1-year activity.")).toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() => {
      const heatmapCalls = getHostAnalytics.mock.calls.filter((call) => spanDaysOf(call[0]) > 300).length;
      expect(heatmapCalls).toBe(2);
    });
    expect(await screen.findByRole("tablist", { name: "Activity view" })).toBeInTheDocument();
  });

  it("supports heatmap view switching, keyboard arrow focus, in-range day jump, and out-of-range 1-year hint", async () => {
    const { port, getHostAnalytics } = createUsagePort();
    const { container } = render(() => (
      <PlatformProvider appInfo={STORY_APP_INFO} landingPreview={true}>
        <LayoutProvider>
          <AgentUsagePanel hostName="Local host" serverId="local" onBack={() => undefined} port={port} />
        </LayoutProvider>
      </PlatformProvider>
    ));

    await screen.findByRole("tablist", { name: "Activity view" });
    // Screen reader img container with summary label.
    const heatmapImg = container.querySelector('.usage-heatmap-stage[role="img"]');
    expect(heatmapImg).not.toBeNull();
    expect(heatmapImg?.getAttribute("aria-label")).toMatch(/Past year:/);

    const cells = Array.from(container.querySelectorAll(".usage-heatmap-cell"));
    expect(cells.length).toBeGreaterThanOrEqual(365);
    const firstCell = cells[0];
    const lastCell = cells[cells.length - 1];
    expect(firstCell?.getAttribute("data-week")).toBe("0");
    expect(lastCell?.getAttribute("data-week")).toBe(String(HEATMAP_WEEKS - 1));
    if (firstCell instanceof HTMLElement && lastCell instanceof HTMLElement) {
      expect(firstCell.style.getPropertyValue("--usage-heat-col")).toBe("0");
      expect(lastCell.style.getPropertyValue("--usage-heat-col")).toBe(String(HEATMAP_WEEKS - 1));
    }

    // Keyboard arrow moves focus from latest cell to the previous week cell (7 days earlier).
    const latestCell = cells[cells.length - 1];
    const previousWeekCell = cells[cells.length - 8];
    expect(latestCell).toBeDefined();
    expect(previousWeekCell).toBeDefined();
    expect(latestCell?.getAttribute("aria-label")).toBeTruthy();
    if (latestCell instanceof HTMLElement && previousWeekCell instanceof HTMLElement) {
      latestCell.focus();
      expect(latestCell).toHaveFocus();
      await fireEvent.keyDown(latestCell, { key: "ArrowLeft" });
      expect(previousWeekCell).toHaveFocus();
    }

    // Clicking an in-range day (latest cell) switches breakdown to Day and highlights the row.
    if (latestCell) {
      await fireEvent.click(latestCell);
    }
    const dayTab = screen.getByRole("tab", { name: "Day" });
    expect(dayTab).toHaveAttribute("aria-selected", "true");
    await vi.waitFor(() => {
      expect(container.querySelector("tbody tr[data-selected-day]")).not.toBeNull();
    });

    // Clicking an out-of-range day (around 6 months ago: outside 30d, inside 1y) shows the 1-year switch hint.
    const olderCell = cells[Math.floor(cells.length / 2)];
    if (olderCell) {
      await fireEvent.click(olderCell);
    }
    expect(await screen.findByText(/Switch to 1 year to view/i)).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "Switch to 1 year" }));
    await vi.waitFor(() => {
      expect(screen.getByRole("tab", { name: "1 year" })).toHaveAttribute("aria-selected", "true");
    });
    expect(await screen.findByRole("heading", { name: "Daily tokens" })).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.getByRole("tab", { name: "Day" })).toHaveAttribute("aria-selected", "true");
      expect(container.querySelector("tbody tr[data-selected-day]")).not.toBeNull();
    });

    // Clicking Refresh reloads both main report and 365-day heatmap.
    const heatmapCallsBeforeRefresh = getHostAnalytics.mock.calls.filter((call) => spanDaysOf(call[0]) > 300).length;
    await fireEvent.click(screen.getByRole("button", { name: "Refresh usage" }));
    await vi.waitFor(() => {
      const heatmapCallsAfterRefresh = getHostAnalytics.mock.calls.filter((call) => spanDaysOf(call[0]) > 300).length;
      expect(heatmapCallsAfterRefresh).toBeGreaterThan(heatmapCallsBeforeRefresh);
    });
    expect(await screen.findByRole("tablist", { name: "Activity view" })).toBeInTheDocument();

    // Switching heatmap views: Weekly -> Cumulative -> Daily.
    const freshViewTabs = screen.getByRole("tablist", { name: "Activity view" });
    await fireEvent.click(within(freshViewTabs).getByRole("tab", { name: "Weekly" }));
    expect(await screen.findByLabelText("Weekly token activity over the past year")).toBeInTheDocument();

    await fireEvent.click(within(freshViewTabs).getByRole("tab", { name: "Cumulative" }));
    expect(await screen.findByLabelText("Cumulative tokens over the past year")).toBeInTheDocument();
  });

  it("re-fetches the 365-day heatmap when the selected agent changes", async () => {
    const { port, getHostAnalytics } = createUsagePort();
    const [agentId, setAgentId] = createSignal<string | undefined>(undefined);
    render(() => (
      <PlatformProvider appInfo={STORY_APP_INFO} landingPreview={true}>
        <LayoutProvider>
          <AgentUsagePanel
            hostName="Local host"
            serverId="local"
            agentId={agentId()}
            onBack={() => undefined}
            port={port}
          />
        </LayoutProvider>
      </PlatformProvider>
    ));

    await screen.findByRole("tablist", { name: "Activity view" });
    expect(getHostAnalytics.mock.calls.filter((call) => spanDaysOf(call[0]) > 300)).toHaveLength(1);

    setAgentId("chief");
    await vi.waitFor(() => {
      const chiefHeatmapCalls = getHostAnalytics.mock.calls.filter(
        (call) => spanDaysOf(call[0]) > 300 && call[0].agentId === "chief",
      );
      expect(chiefHeatmapCalls.length).toBeGreaterThanOrEqual(1);
    });
  });

  it("shows No data without estimating on empty reports and hides quota bar when omitted", async () => {
    const { port } = createUsagePort({ empty: true });
    render(() => (
      <PlatformProvider appInfo={STORY_APP_INFO} landingPreview={true}>
        <LayoutProvider>
          <AgentUsagePanel hostName="Local host" serverId="local" onBack={() => undefined} port={port} />
        </LayoutProvider>
      </PlatformProvider>
    ));

    expect(await screen.findAllByText("No usage recorded in this range.")).not.toHaveLength(0);
    expect(screen.getAllByText("No data").length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByText("Quota")).toBeNull();
  });

  it("switches cleanly across all four breakdown tabs (Agent, Model, Day, Skill)", async () => {
    const { port } = createUsagePort();
    render(() => (
      <PlatformProvider appInfo={STORY_APP_INFO} landingPreview={true}>
        <LayoutProvider>
          <AgentUsagePanel hostName="Local host" serverId="local" onBack={() => undefined} port={port} />
        </LayoutProvider>
      </PlatformProvider>
    ));

    const breakdownTabs = await screen.findByRole("tablist", { name: "Usage breakdown" });
    for (const [tabName, firstHeader] of [
      ["Agent", "Agent"],
      ["Model", "Model"],
      ["Day", "Date"],
      ["Skill", "Skill"],
    ] as const) {
      const tab = within(breakdownTabs).getByRole("tab", { name: tabName });
      await fireEvent.click(tab);
      expect(tab).toHaveAttribute("aria-selected", "true");
      const activePanel = screen.getByRole("tabpanel");
      const headers = within(activePanel)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent?.trim());
      expect(headers.slice(0, 4)).toEqual([firstHeader, "Tokens", "Share", "Estimated cost"]);
    }
  });
});
