import {
  type AnalyticsDay,
  analyticsRange,
  type ClientAgentSummary,
  type HostAnalytics,
  type HostAnalyticsInput,
  WORKFLOWS_USAGE_ID,
} from "@crewbot/contracts/ipc";
import {
  ArrowLeft,
  Button,
  ErrorReference,
  IconButton,
  RefreshCw,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SlidingTabs,
} from "@crewbot/ui";
import type { AccountUsageProviderRow } from "@crewbot/ui/features/account/account-usage-view";
import { AgentUsageReport } from "@crewbot/ui/features/usage/AgentUsageReport";
import type { UsageHeatmapPhase } from "@crewbot/ui/features/usage/UsageHeatmap";
import {
  type UsageAgentLabel,
  type UsageMetric,
  type UsagePeriod,
  usagePeriodDays,
  usagePeriodLabels,
  usagePeriods,
} from "@crewbot/ui/features/usage/usage-format";
import { useText } from "@crewbot/ui/text";
import { errorReference } from "@crewbot/user-errors";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createStore, For, onSettled, Show } from "solid-js";
import { desktopAnalytics } from "../../analytics";
import { createPageHeaderFrame } from "../window/page-header-frame";
import { type UsagePort, usagePort } from "./usage-port";

const HEATMAP_DAYS = 365;

interface AgentUsagePanelProps {
  /** The agent the usage starts on; with none, the usage of all agents. */
  agentId?: string | undefined;
  agentName?: string;
  serverId: string;
  hostName: string;
  onBack: () => void;
  /** The web client reads the host through its own connection. The default is the desktop bridge. */
  port?: UsagePort;
  /** The machine use of the server, before the filters. The desktop app shows it to owners and admins. */
  machine?: JSX.Element;
  /** Official provider plan limits; omitted when the host/client cannot supply them. */
  planLimitRows?: readonly AccountUsageProviderRow[] | undefined;
}
interface UsageState {
  range: HostAnalyticsInput;
  result: HostAnalytics | null;
  phase: "loading" | "ready" | "unsupported" | "error";
  errorReference: string | null;
  metric: UsageMetric;
  period: UsagePeriod;
  serverId: string;
  agents: ClientAgentSummary[];
  pendingSelectedDate: string | null;
}

interface HeatmapState {
  phase: UsageHeatmapPhase;
  daily: AnalyticsDay[];
  startDate: string;
  endDate: string;
}

/** The report range for a period. With no agent, the report is for all agents. */
function usageRange(days: number, agentId: string | undefined): HostAnalyticsInput {
  // `analyticsRange` needs an agent id; the panel keeps only the dates it computes.
  const { startDate, endDate, timeZone } = analyticsRange("", days);
  return agentId === undefined ? { startDate, endDate, timeZone } : { startDate, endDate, timeZone, agentId };
}

export function AgentUsagePanel(props: AgentUsagePanelProps) {
  const { t } = useText();
  const port = () => props.port ?? usagePort();
  const initialHeatmapRange = usageRange(HEATMAP_DAYS, props.agentId);
  const [state, setState] = createStore<UsageState>({
    range: usageRange(usagePeriodDays["30d"], props.agentId),
    agents: [],
    result: null,
    phase: "loading",
    errorReference: null,
    metric: "tokens",
    period: "30d",
    serverId: props.serverId,
    pendingSelectedDate: null,
  });
  const [heatmap, setHeatmap] = createStore<HeatmapState>({
    phase: "loading",
    daily: [],
    startDate: initialHeatmapRange.startDate,
    endDate: initialHeatmapRange.endDate,
  });
  let generation = 0;
  let heatmapGeneration = 0;
  /**
   * A refresh nobody asked for keeps the report on screen. Clearing `result` unmounts
   * `AgentUsageReport`, which returns on the next response with its breakdown back to
   * Agent and scrolled to the total - and a turn completes while the report is open
   * often enough that this is the common case, not the rare one. Only a request the
   * user made may blank the body: the first load, a filter change, Refresh.
   */
  async function load(range = state.range, background = false): Promise<void> {
    const request = ++generation;
    const serverId = props.serverId;
    const agentId = range.agentId;
    if (!background)
      setState((draft) => {
        draft.phase = "loading";
        draft.result = null;
      });
    try {
      const [result, agents] = await Promise.all([
        // Electron cannot clone the Solid store proxy across the context bridge.
        port().agent.getHostAnalytics({ ...range }, serverId),
        port().agent.listAgents(serverId),
      ]);
      if (request === generation && props.serverId === serverId && state.range.agentId === agentId)
        setState((draft) => {
          draft.agents = agents;
          draft.serverId = serverId;
          draft.result = result;
          draft.phase = result ? "ready" : "unsupported";
        });
    } catch (error) {
      // A background refresh that fails leaves the last good report where it is rather
      // than replacing it with an error the user cannot act on; the next turn retries.
      // Only while a report is on screen, though: a background request that overtakes the
      // first load takes the generation with it, so the foreground response is discarded
      // too, and a silent failure would leave the panel on Loading with no Retry.
      if (background && state.result) return;
      if (request === generation && props.serverId === serverId && state.range.agentId === agentId)
        setState((draft) => {
          draft.result = null;
          draft.phase = "error";
          draft.errorReference = errorReference(error);
        });
    }
  }
  /** Independent 365-day request for the activity heatmap; follows agent/server only, never period. */
  async function loadHeatmap(background = false): Promise<void> {
    const request = ++heatmapGeneration;
    const serverId = props.serverId;
    const agentId = state.range.agentId;
    const range = usageRange(HEATMAP_DAYS, agentId);
    if (!background) {
      setHeatmap((draft) => {
        draft.phase = "loading";
        draft.startDate = range.startDate;
        draft.endDate = range.endDate;
      });
    }
    try {
      const result = await port().agent.getHostAnalytics({ ...range }, serverId);
      if (request === heatmapGeneration && props.serverId === serverId && state.range.agentId === agentId) {
        setHeatmap((draft) => {
          draft.daily = result?.daily ?? [];
          draft.startDate = result?.startDate ?? range.startDate;
          draft.endDate = result?.endDate ?? range.endDate;
          draft.phase = result ? "ready" : "unsupported";
        });
      }
    } catch {
      if (background && heatmap.phase === "ready") return;
      if (request === heatmapGeneration && props.serverId === serverId && state.range.agentId === agentId) {
        setHeatmap((draft) => {
          draft.daily = [];
          draft.phase = "error";
        });
      }
    }
  }

  createEffect(
    () => [props.agentId, props.serverId],
    () => {
      setState((draft) => {
        if (props.agentId === undefined) delete draft.range.agentId;
        else draft.range.agentId = props.agentId;
        draft.agents = [];
        draft.pendingSelectedDate = null;
      });
    },
  );
  // One view for each report the user asks for: the first one, and each filter or period change.
  createEffect(
    () => [state.range.agentId, props.serverId, state.period] as const,
    ([agentId, , range]) => {
      desktopAnalytics.track("usage_viewed", {
        scope: agentId ? "agent" : "server",
        range,
        filtered: agentId !== props.agentId,
      });
    },
  );
  createEffect(
    () => [state.range.agentId, props.serverId, state.range.startDate, state.range.endDate],
    () => {
      void load();
    },
  );
  // Primitive memo guarantees period changes (which replace `state.range` with the same `agentId`)
  // never trigger an extra 365-day heatmap fetch.
  const heatmapScopeKey = createMemo(() => `${props.serverId}\u0000${state.range.agentId ?? ""}`);
  createEffect(heatmapScopeKey, () => {
    void loadHeatmap();
  });
  onSettled(() => {
    const unsubscribe = port().agent.onScopedEvent(({ serverId, event }) => {
      if (
        serverId === props.serverId &&
        event.type === "turn-completed" &&
        (!state.range.agentId || event.agentId === state.range.agentId)
      ) {
        void load(state.range, true);
        void loadHeatmap(true);
      }
    });
    const reconnect = port().servers.onEvent((servers) => {
      if (servers.some((server) => server.id === props.serverId && server.state === "online")) {
        void load(state.range, true);
        void loadHeatmap(true);
      }
    });
    return () => {
      generation++;
      heatmapGeneration++;
      unsubscribe();
      reconnect();
    };
  });
  // The filter and the per-agent table both name an agent by id, and props.agentName only
  // names the panel's own agent, so it must not label another agent's row.
  const agentLabel = (id: string): UsageAgentLabel => {
    if (id === WORKFLOWS_USAGE_ID) return { name: t("usage.panel.workflows"), provider: "" };
    const agent = state.agents.find((candidate) => candidate.id === id);
    return {
      name: agent?.name ?? (id === props.agentId ? props.agentName : undefined) ?? id,
      provider: agent?.provider ?? "",
    };
  };
  let reportBody: HTMLDivElement | undefined;
  let heading: HTMLHeadingElement | undefined;
  const headerFrame = createPageHeaderFrame();
  onSettled(() => {
    heading?.focus();
  });
  return (
    <section class="agent-usage" aria-label={t("usage.panel.label")}>
      <div ref={reportBody} class="agent-usage-body">
        <div class="agent-usage-container">
          <header class="agent-usage-header">
            <div class="agent-usage-title-group">
              <Show when={headerFrame() !== "window"}>
                <IconButton
                  class="agent-usage-back"
                  variant="ghost"
                  label={t("common.back")}
                  onClick={() => props.onBack()}
                >
                  <ArrowLeft />
                </IconButton>
              </Show>
              <h1 ref={heading} tabindex={-1} class="agent-usage-title">
                {t("usage.panel.title")}
                <Show when={headerFrame() !== "window" && props.hostName}>
                  <span class="agent-usage-host">
                    {" "}
                    <span aria-hidden="true">/</span> {props.hostName}
                  </span>
                </Show>
              </h1>
            </div>
            <div class="agent-usage-controls">
              {props.machine}
              <Select
                options={[
                  "all",
                  ...[
                    ...new Set([
                      ...state.agents.map((agent) => agent.id),
                      ...(state.result?.agents.some((agent) => agent.agentId === WORKFLOWS_USAGE_ID)
                        ? [WORKFLOWS_USAGE_ID]
                        : []),
                      ...(state.range.agentId ? [state.range.agentId] : []),
                    ]),
                  ].map((id) => `agent:${id}`),
                ]}
                value={state.range.agentId ? `agent:${state.range.agentId}` : "all"}
                onChange={(value) => {
                  if (!value) return;
                  const nextAgentId = value === "all" ? undefined : value.slice(6);
                  if (nextAgentId === state.range.agentId) return;
                  setState((draft) => {
                    if (nextAgentId === undefined) delete draft.range.agentId;
                    else draft.range.agentId = nextAgentId;
                    draft.pendingSelectedDate = null;
                  });
                }}
                itemComponent={(itemProps) => (
                  <SelectItem item={itemProps.item}>
                    {itemProps.item.rawValue === "all"
                      ? t("usage.panel.allAgents")
                      : agentLabel(itemProps.item.rawValue.slice(6)).name}
                  </SelectItem>
                )}
              >
                <SelectTrigger aria-label={t("usage.panel.agents")} size="sm">
                  <SelectValue<string>>
                    {(selection) =>
                      selection.selectedOption() === "all"
                        ? t("usage.panel.allAgents")
                        : agentLabel(selection.selectedOption().slice(6)).name
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent />
              </Select>
              <SlidingTabs.Root
                value={state.period}
                onChange={(value) => {
                  const next = usagePeriods.find((period) => period === value);
                  if (!next || next === state.period) return;
                  setState((draft) => {
                    draft.period = next;
                    draft.range = usageRange(usagePeriodDays[next], draft.range.agentId);
                    draft.pendingSelectedDate = null;
                  });
                }}
              >
                <SlidingTabs.List class="agent-usage-period-tabs" aria-label={t("usage.panel.period")}>
                  <For each={usagePeriods}>
                    {(period) => (
                      <SlidingTabs.Trigger value={period}>{t(usagePeriodLabels[period])}</SlidingTabs.Trigger>
                    )}
                  </For>
                </SlidingTabs.List>
              </SlidingTabs.Root>
              <IconButton
                variant="outline"
                label={t("usage.panel.refresh")}
                disabled={state.phase === "loading"}
                onClick={() => {
                  void load();
                  void loadHeatmap();
                }}
              >
                <RefreshCw />
              </IconButton>
            </div>
          </header>
          <Show when={state.phase === "loading"}>
            <div class="agent-usage-loading" role="status">
              <span>{t("usage.panel.loading")}</span>
              <div class="agent-usage-placeholder" />
            </div>
          </Show>
          <Show when={state.phase === "unsupported"}>
            <p class="agent-usage-notice" role="status">
              {t("usage.panel.unsupported")}
            </p>
          </Show>
          <Show when={state.phase === "error"}>
            <div class="agent-usage-notice">
              <p role="alert">
                {t("usage.panel.loadFailed")}
                <ErrorReference reference={state.errorReference} />
              </p>
              <Button variant="secondary" onClick={() => void load()}>
                {t("common.retry")}
              </Button>
            </div>
          </Show>
          <Show
            when={
              state.serverId === props.serverId &&
              state.result &&
              state.result.agentId === state.range.agentId &&
              state.result.startDate === state.range.startDate &&
              state.result.endDate === state.range.endDate &&
              state.result
            }
          >
            {(result) => (
              <AgentUsageReport
                result={result()}
                metric={state.metric}
                onMetricChange={(metric) =>
                  setState((draft) => {
                    draft.metric = metric;
                  })
                }
                agentLabel={agentLabel}
                planLimitRows={props.planLimitRows}
                heatmap={{
                  phase: heatmap.phase,
                  daily: heatmap.daily,
                  startDate: heatmap.startDate,
                  endDate: heatmap.endDate,
                  onRetry: () => void loadHeatmap(),
                }}
                initialSelectedDate={state.pendingSelectedDate}
                onConsumeSelectedDate={() =>
                  setState((draft) => {
                    draft.pendingSelectedDate = null;
                  })
                }
                onSwitchToYear={
                  state.period === "1y"
                    ? undefined
                    : (date) =>
                        setState((draft) => {
                          draft.pendingSelectedDate = date;
                          draft.period = "1y";
                          draft.range = usageRange(usagePeriodDays["1y"], draft.range.agentId);
                        })
                }
                onReady={() => {
                  // Start each loaded report at its total, after the tabs settle their initial selection.
                  if (reportBody) reportBody.scrollTop = 0;
                }}
              />
            )}
          </Show>
        </div>
      </div>
    </section>
  );
}
