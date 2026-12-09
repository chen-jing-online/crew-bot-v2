import { emptyAnalyticsTotals, type HostAnalytics, type MachineMetrics } from "@crewbot/contracts/ipc";
import { accountUsageProviderRows } from "@crewbot/ui/features/account/account-usage-view";
import { UsageMachineMeter } from "@crewbot/ui/features/usage/UsageMachineMeter";
import { useText } from "@crewbot/ui/text";
import { createMemo, onCleanup } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { AgentUsagePanel } from "../src/features/usage/AgentUsagePanel";
import { LayoutProvider } from "../src/layout";
import { PlatformProvider } from "../src/platform";
import { mockHostAnalytics } from "../src/preview/mock-agent-analytics";
import { createMockCrewBot } from "./mock-crewbot";

const USAGE_STORY_APP_INFO = {
  name: "crewbot",
  version: "0.69.0",
  platform: "win32",
  variant: "production",
} as const;

const STORY_NOW_SECONDS = Math.floor(Date.parse("2026-11-27T12:00:00Z") / 1_000);

function UsageStory(props: {
  state:
    | "ready"
    | "empty"
    | "partial"
    | "loading"
    | "error"
    | "heatmap-error"
    | "unsupported"
    | "large"
    | "small"
    | "long";
  narrow?: boolean;
  agentId?: string;
  /** The machine use in the header, as an owner or admin sees it. */
  machine?: "normal" | "high";
}) {
  const previous = window.crewbot;
  const mock = createMockCrewBot();
  window.crewbot = mock.api;
  const baseListAgents = mock.api.agent.listAgents;
  mock.api.agent.listAgents = async (serverId) =>
    (await baseListAgents(serverId)).map((agent) => (agent.id === "research" ? { ...agent, provider: "kimi" } : agent));
  mock.api.agent.getHostAnalytics = async (input) => {
    const spanDays = Math.round((Date.parse(input.endDate) - Date.parse(input.startDate)) / 86_400_000) + 1;
    if (props.state === "error") throw new Error("Host is offline.");
    if (props.state === "heatmap-error" && spanDays > 300) throw new Error("Heatmap window timed out.");
    if (props.state === "unsupported") return null;
    if (props.state === "loading") return new Promise<HostAnalytics>(() => {});
    const data = mockHostAnalytics(input, [
      { id: "writer", provider: "qwen", model: "qwen3-coder" },
      { id: "ops", provider: "minimax", model: "minimax-m2" },
      { id: "chief", provider: "codex", model: "gpt-6-astra" },
      { id: "sales-outbound", provider: "grok", model: "grok-4.6" },
      { id: "research", provider: "kimi", model: "kimi-k2.5" },
    ]);
    const factor = props.state === "large" ? 100_000 : props.state === "small" ? 0.0001 : 1;
    data.totals.estimatedCostUsd = (data.totals.estimatedCostUsd ?? 0) * factor;
    // Give the 365-day heatmap realistic quiet days and varied intensity levels (0..4).
    data.daily = data.daily.map((day, idx) => {
      const zeroOut = spanDays > 300 && (idx < 45 || idx % 7 === 0 || idx % 13 === 2 || idx % 17 === 5);
      if (zeroOut) {
        return {
          ...emptyAnalyticsTotals(),
          date: day.date,
        };
      }
      const boost = spanDays > 300 ? ((idx * 19 + 7) % 11) / 4 + 0.35 : 1;
      return {
        ...day,
        processedTokens: Math.round(day.processedTokens * boost),
        cachedInput: day.cachedInput === null ? null : Math.round(day.cachedInput * boost),
        uncachedInput: day.uncachedInput === null ? null : Math.round(day.uncachedInput * boost),
        output: day.output === null ? null : Math.round(day.output * boost),
        estimatedCostUsd: day.estimatedCostUsd === null ? null : day.estimatedCostUsd * factor * boost,
      };
    });
    data.models = data.models.map((model) => ({
      ...model,
      model: props.state === "long" ? `${model.model}-long-context-experimental-model-name` : model.model,
      estimatedCostUsd: model.estimatedCostUsd === null ? null : model.estimatedCostUsd * factor,
    }));
    data.agents = data.agents.map((agent) => ({
      ...agent,
      estimatedCostUsd: agent.estimatedCostUsd === null ? null : agent.estimatedCostUsd * factor,
    }));
    data.providerDaily = data.providerDaily.map((cell) => ({
      ...cell,
      estimatedCostUsd: cell.estimatedCostUsd === null ? null : cell.estimatedCostUsd * factor,
    }));
    if (props.state === "empty")
      return { ...data, totals: emptyAnalyticsTotals(), models: [], daily: [], agents: [], providerDaily: [] };
    if (props.state === "partial")
      return { ...data, totals: { ...data.totals, missingUsageTurns: 3, unpricedRecords: 2 } };
    return data;
  };
  onCleanup(() => {
    mock.dispose();
    // Storybook can mount the next render before it disposes this one. Restore only our own mock,
    // or the next render loses its bridge.
    if (window.crewbot === mock.api) window.crewbot = previous;
  });
  const text = useText();
  const planLimitRows = createMemo(() => {
    if (props.state === "empty") return undefined;
    return accountUsageProviderRows(
      {
        limits: [
          {
            id: "kimi",
            primary: { usedPercent: 38, windowDurationMins: 300, resetsAt: STORY_NOW_SECONDS + 2 * 3_600 },
            secondary: { usedPercent: 20, windowDurationMins: 10_080, resetsAt: STORY_NOW_SECONDS + 4 * 86_400 },
          },
          {
            id: "codex",
            primary: null,
            secondary: { usedPercent: 82, windowDurationMins: 10_080, resetsAt: STORY_NOW_SECONDS + 2 * 86_400 },
          },
        ],
      },
      [
        { id: "kimi", state: "available" },
        { id: "grok", state: "available" },
        { id: "codex", state: "available" },
      ],
      text,
    );
  });
  // A named function, not a ternary in the prop: Solid reads the prop in a tracked scope.
  const machine = () => {
    const load = props.machine;
    return load && <UsageMachineMeter metrics={machineMetrics(load)} onOpenStorage={fn()} />;
  };
  return (
    <PlatformProvider appInfo={USAGE_STORY_APP_INFO} landingPreview={true}>
      <LayoutProvider>
        <main
          style={{
            width: props.narrow ? "390px" : "100%",
            height: "900px",
            overflow: "hidden",
            background: "var(--crewbot-bg-canvas)",
          }}
        >
          <AgentUsagePanel
            hostName="Local host"
            serverId="local"
            agentId={props.agentId}
            onBack={fn()}
            machine={machine()}
            planLimitRows={planLimitRows()}
          />
        </main>
      </LayoutProvider>
    </PlatformProvider>
  );
}
const GB = 1024 ** 3;

/** A 4 vCPU, 8 GB server. When it is busy, memory is almost full. */
function machineMetrics(load: "normal" | "high"): MachineMetrics {
  return {
    diskUsedBytes: 31 * GB,
    diskFreeBytes: 45 * GB,
    diskTotalBytes: 76 * GB,
    memoryAvailableBytes: Math.round((load === "high" ? 0.3 : 2.5) * GB),
    memoryTotalBytes: Math.round(7.6 * GB),
    cpuPercent: load === "high" ? 94 : 37,
    cpuMillicores: 4000,
    checkedAt: "2026-11-04T12:00:00.000Z",
  };
}

const meta = {
  title: "Agents/Usage",
  component: UsageStory,
  args: { state: "ready" },
} satisfies Meta<typeof UsageStory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Usage: Story = {};
export const Empty: Story = { args: { state: "empty" } };
export const Partial: Story = { args: { state: "partial" } };
export const Loading: Story = { args: { state: "loading" } };
export const ErrorState: Story = { args: { state: "error" } };
export const HeatmapError: Story = { args: { state: "heatmap-error" } };
export const Unsupported: Story = { args: { state: "unsupported" } };

export const Narrow: Story = { args: { narrow: true } };
export const LargeNumbers: Story = { args: { state: "large" } };
export const SmallCosts: Story = { args: { state: "small" } };
export const LongModelNames: Story = { args: { state: "long", narrow: true } };

export const SingleAgent: Story = { args: { agentId: "chief" } };

/** CPU and memory before the filters. A click shows the details; the disk row opens Storage. */
export const Machine: Story = { args: { machine: "normal" } };
export const MachineHigh: Story = { args: { machine: "high" } };
export const MachineNarrow: Story = { args: { machine: "normal", narrow: true } };
