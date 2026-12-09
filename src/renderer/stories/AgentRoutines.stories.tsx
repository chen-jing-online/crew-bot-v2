import type { Routine, RoutineResultDelivery, RoutineResultDestination, RoutineRun } from "@crewbot/contracts/ipc";
import type { AgentProfile } from "@crewbot/ui/data";
import { useText } from "@crewbot/ui/text";
import { onCleanup } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import {
  AgentRoutinesSettings,
  type RoutineEntryMode,
  type RoutineSelectionRequest,
} from "../src/features/conversation/AgentRoutinesSettings";
import AgentSettingsPanel from "../src/features/conversation/AgentSettingsPanel";
import { desktopEventRoutinesApi } from "../src/features/conversation/routine-webhooks-api";
import { agentRoutinesPort, eventRoutinesPort } from "../src/features/conversation/routines-port";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_MODELS, storyRuntimeSettings } from "./fixtures";
import { createMockCrewBot, type MockCrewBotOptions } from "./mock-crewbot";

const DEMO_ZH_AGENT: AgentProfile = {
  ...STORY_AGENT,
  id: "chief",
  name: "新助手",
  avatarHue: 150,
};

const morningBrief: Routine = {
  id: "routine-morning-brief",
  agentId: "chief",
  name: "Morning brief",
  instruction: "Summarize the important market and product changes since yesterday.",
  active: true,
  timezone: "Europe/Warsaw",
  trigger: {
    id: "trigger-weekdays",
    routineId: "routine-morning-brief",
    schedule: { kind: "weekdays", time: "07:00" },
    nextRunAt: "2027-08-26T05:00:00.000Z",
    createdAt: "2026-08-25T09:00:00.000Z",
    updatedAt: "2026-08-25T09:00:00.000Z",
  },
  createdAt: "2026-08-25T09:00:00.000Z",
  updatedAt: "2026-08-25T09:00:00.000Z",
};

const weeklyPlanning: Routine = {
  id: "routine-weekly-planning",
  agentId: "chief",
  name: "Weekly planning",
  instruction: "Review open work and prepare the priorities for next week.",
  active: false,
  timezone: "Europe/Warsaw",
  trigger: {
    id: "trigger-weekly-planning",
    routineId: "routine-weekly-planning",
    schedule: { kind: "weekly", weekday: 5, time: "16:00" },
    nextRunAt: "2027-08-28T14:00:00.000Z",
    createdAt: "2026-08-25T09:00:00.000Z",
    updatedAt: "2026-08-25T09:00:00.000Z",
  },
  createdAt: "2026-08-25T09:00:00.000Z",
  updatedAt: "2026-08-25T09:00:00.000Z",
};

const zhDemoRoutines: Routine[] = [
  {
    id: "routine-zh-morning",
    agentId: "chief",
    name: "晨间简报",
    instruction: "汇总昨天的行业新闻和我关注的 5 个竞品动态，按重要程度排序，控制在 300 字内。",
    active: true,
    timezone: "Asia/Taipei",
    trigger: {
      id: "trigger-zh-morning",
      routineId: "routine-zh-morning",
      schedule: {
        kind: "advanced",
        months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
        days: { kind: "days-of-week", days: [1, 5] },
        time: { kind: "at-time", time: "09:00" },
      },
      nextRunAt: "2026-12-04T01:00:00.000Z",
      createdAt: "2026-11-30T09:00:00.000Z",
      updatedAt: "2026-11-30T09:00:00.000Z",
    },
    createdAt: "2026-11-30T09:03:00.000Z",
    updatedAt: "2026-11-30T09:03:00.000Z",
  },
  {
    id: "routine-zh-weekly",
    agentId: "chief",
    name: "周报整理",
    instruction: "整理本周已完成的工作与下周重点跟进事项。",
    active: true,
    timezone: "Asia/Taipei",
    trigger: {
      id: "trigger-zh-weekly",
      routineId: "routine-zh-weekly",
      schedule: { kind: "weekly", weekday: 5, time: "18:00" },
      nextRunAt: "2026-12-04T10:00:00.000Z",
      createdAt: "2026-11-30T09:00:00.000Z",
      updatedAt: "2026-11-30T09:00:00.000Z",
    },
    createdAt: "2026-11-30T09:02:00.000Z",
    updatedAt: "2026-11-30T09:02:00.000Z",
  },
  {
    id: "routine-zh-renewal",
    agentId: "chief",
    name: "续费提醒",
    instruction: "检查即将到期的云服务订阅并发出提醒。",
    active: false,
    timezone: "Asia/Taipei",
    trigger: {
      id: "trigger-zh-renewal",
      routineId: "routine-zh-renewal",
      schedule: { kind: "once", date: "2027-12-15", time: "10:00" },
      nextRunAt: "2027-12-15T02:00:00.000Z",
      createdAt: "2026-11-30T09:00:00.000Z",
      updatedAt: "2026-11-30T09:00:00.000Z",
    },
    createdAt: "2026-11-30T09:01:00.000Z",
    updatedAt: "2026-11-30T09:01:00.000Z",
  },
];

const storyRoutines = [morningBrief, weeklyPlanning];

const fullPanelRuns: RoutineRun[] = [
  storyRun("run-today", "succeeded", "scheduled", 0),
  storyRun("run-manual", "needs-attention", "manual", 4),
  storyRun("run-yesterday", "failed", "scheduled", 28),
];

function RoutinesStory(props: {
  routines?: Routine[];
  runs?: RoutineRun[];
  runsByRoutineId?: Record<string, RoutineRun[]>;
  localHost?: boolean;
  entryMode?: RoutineEntryMode;
  selectionRequest?: RoutineSelectionRequest | null;
  results?: Pick<MockCrewBotOptions, "routineResultOptions" | "routineResultDestinations" | "routineResultDeliveries">;
}) {
  const { locale } = useText();
  const activeAgent = () => (locale() === "zh" ? DEMO_ZH_AGENT : STORY_AGENT);
  const previousApi = window.crewbot;
  const mock = createMockCrewBot({
    routines: { chief: props.routines ?? (locale() === "zh" ? zhDemoRoutines : storyRoutines) },
    ...props.results,
  });
  window.crewbot = mock.api;
  if (props.runsByRoutineId) {
    mock.api.agent.listRoutineRuns = async (input) => structuredClone(props.runsByRoutineId?.[input.routineId] ?? []);
  } else if (props.runs) {
    mock.api.agent.listRoutineRuns = async () => structuredClone(props.runs ?? []);
  }
  const port = agentRoutinesPort("chief", undefined, props.localHost ?? true, mock.api.agent);
  onCleanup(() => {
    mock.dispose();
    window.crewbot = previousApi;
  });
  return (
    <main style={{ width: "100vw", height: "100dvh", background: "var(--crewbot-bg-canvas)" }}>
      <AgentRoutinesSettings
        agent={activeAgent()}
        entryMode={props.entryMode ?? "from-settings"}
        selectionRequest={props.selectionRequest}
        port={port}
        onCountChange={fn()}
        onBack={fn()}
        onClose={fn()}
      />
    </main>
  );
}

/** A legacy webhook routine stored in the database stays visible as read-only in the list. */
function WebhookRoutineStory() {
  const previousApi = window.crewbot;
  const mock = createMockCrewBot({ routines: { chief: [] } });
  window.crewbot = mock.api;
  const owner = { kind: "agent", id: "chief" } as const;
  const api = desktopEventRoutinesApi("story-server", false, true);
  const seeded = api.saveRoutine({
    owner,
    name: "Deploy review",
    instruction: "Check the new production deployment and report regressions.",
    active: true,
    timezone: "Europe/Warsaw",
    trigger: {
      kind: "webhook",
      eventType: "deployment.created",
      filters: [{ pointer: "/deployment/environment", value: "production" }],
    },
  });
  const port = eventRoutinesPort(
    owner,
    {
      ...api,
      listRoutines: async (input) => {
        await seeded;
        return api.listRoutines(input);
      },
    },
    agentRoutinesPort("chief"),
  );
  onCleanup(() => {
    mock.dispose();
    window.crewbot = previousApi;
  });
  return (
    <main style={{ width: "100vw", height: "100dvh", background: "var(--crewbot-bg-canvas)" }}>
      <AgentRoutinesSettings agent={STORY_AGENT} port={port} onCountChange={fn()} onBack={fn()} onClose={fn()} />
    </main>
  );
}

function FullSettingsPanelStory() {
  const previousApi = window.crewbot;
  const previousWidth = window.localStorage.getItem("crewbot:settings-panel-width");
  const mock = createMockCrewBot({ routines: { chief: storyRoutines } });
  window.crewbot = mock.api;
  mock.api.agent.listRoutineRuns = async (input) =>
    input.routineId === morningBrief.id ? structuredClone(fullPanelRuns) : [];
  window.localStorage.setItem("crewbot:settings-panel-width", "380");

  onCleanup(() => {
    mock.dispose();
    window.crewbot = previousApi;
    if (previousWidth === null) {
      window.localStorage.removeItem("crewbot:settings-panel-width");
      return;
    }
    window.localStorage.setItem("crewbot:settings-panel-width", previousWidth);
  });

  return (
    <main class="agent-memories-story-stage">
      <AgentSettingsPanel
        onOpenUsage={fn()}
        agent={STORY_AGENT}
        runtimeSettings={storyRuntimeSettings(STORY_AGENT)}
        agentStatus={STORY_AGENT_STATUS}
        modelOptions={STORY_MODELS}
        working={false}
        maxWidth={() => 640}
        onClose={fn()}
        onWidthChange={fn()}
        onUpdateAgent={async (agentId, updates) => {
          await mock.api.agent.updateAgent({ agentId, ...updates });
        }}
        onUpdateRuntimeSettings={async (agentId, _settings, updates) => {
          await mock.api.agent.updateAgent({ agentId, ...updates });
          return true;
        }}
        onSetAgentAvatar={async (agentId, image) => {
          await mock.api.agent.setAvatar({ agentId, image });
        }}
      />
    </main>
  );
}

const meta = {
  title: "Settings/Agent Routines",
  component: AgentRoutinesSettings,
  args: { port: agentRoutinesPort("chief", undefined, false, createMockCrewBot().api.agent), onCountChange: fn() },
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof AgentRoutinesSettings>;

export default meta;
type Story = StoryObj<typeof meta>;

export const RoutineList: Story = {
  render: () => (
    <RoutinesStory
      runsByRoutineId={{
        "routine-zh-weekly": [
          {
            id: "run-zh-failed",
            routineId: "routine-zh-weekly",
            agentId: "chief",
            triggerId: "trigger-zh-weekly",
            kind: "scheduled",
            scheduledFor: hoursAgo(4),
            routineName: "周报整理",
            instruction: "整理本周已完成的工作与下周重点跟进事项。",
            deliveryId: "delivery-zh-failed",
            status: "failed",
            error: "Example failure",
            createdAt: hoursAgo(4),
            updatedAt: hoursAgo(4),
          },
        ],
      }}
    />
  ),
};

export const CreateModal: Story = {
  render: () => (
    <RoutinesStory routines={[]} entryMode="direct" selectionRequest={{ routineId: null, routineName: "", nonce: 1 }} />
  ),
};

export const EmptyDraft: Story = {
  render: () => <RoutinesStory routines={[]} />,
};

const runStatuses: RoutineRun["status"][] = [
  "queued",
  "running",
  "needs-attention",
  "succeeded",
  "failed",
  "interrupted",
  "cancelled",
];

export const RunHistoryStatuses: Story = {
  render: () => (
    <RoutinesStory
      entryMode="direct"
      selectionRequest={{ routineId: morningBrief.id, routineName: morningBrief.name, nonce: 1 }}
      routines={storyRoutines}
      runs={runStatuses.map((status, index) => ({
        id: `run-${status}`,
        routineId: morningBrief.id,
        agentId: morningBrief.agentId,
        triggerId: morningBrief.trigger.id,
        kind: index === 0 ? "manual" : "scheduled",
        scheduledFor: new Date(Date.now() - index * 3_600_000).toISOString(),
        routineName: morningBrief.name,
        instruction: morningBrief.instruction,
        deliveryId: `delivery-${status}`,
        status,
        error: status === "failed" ? "Example failure" : null,
        createdAt: new Date(Date.now() - index * 3_600_000).toISOString(),
        updatedAt: new Date().toISOString(),
      }))}
    />
  ),
};

export const MissedRuns: Story = {
  render: () => (
    <RoutinesStory
      localHost
      entryMode="direct"
      selectionRequest={{ routineId: morningBrief.id, routineName: morningBrief.name, nonce: 1 }}
      routines={[
        {
          ...morningBrief,
          missedPolicy: "run-once",
          trigger: { ...morningBrief.trigger, schedule: { kind: "hourly", minute: 0 } },
        },
        weeklyPlanning,
      ]}
      runs={[
        { ...storyRun("run-late", "succeeded", "scheduled", 1), createdAt: hoursAgo(0.5) },
        {
          ...storyRun("run-skipped", "cancelled", "scheduled", 5),
          deliveryId: null,
          missed: { count: 4, until: hoursAgo(2) },
        },
        {
          ...storyRun("run-skipped-yesterday", "cancelled", "scheduled", 30),
          deliveryId: null,
          missed: { count: 1, until: null },
        },
      ]}
    />
  ),
};

const newsChannel: RoutineResultDestination = {
  connectionId: "connection-feishu",
  platform: "feishu",
  connectionName: "Acme",
  placeId: "C-news",
  placeName: "news",
};

function storyDelivery(
  runId: string,
  status: RoutineResultDelivery["status"],
  reason: RoutineResultDelivery["reason"],
  hours: number,
): RoutineResultDelivery {
  return {
    runId,
    status,
    reason,
    attempts: 1,
    destination: newsChannel,
    updatedAt: hoursAgo(hours),
    sentAt: status === "sent" ? hoursAgo(hours) : null,
  };
}

export const ResultDestination: Story = {
  render: () => (
    <RoutinesStory
      localHost
      entryMode="direct"
      selectionRequest={{ routineId: morningBrief.id, routineName: morningBrief.name, nonce: 1 }}
      routines={storyRoutines}
      runs={[
        storyRun("run-sent", "succeeded", "scheduled", 0),
        storyRun("run-expired", "succeeded", "scheduled", 24),
        storyRun("run-restart", "succeeded", "scheduled", 48),
      ]}
      results={{
        routineResultOptions: [
          {
            connectionId: "connection-feishu",
            platform: "feishu",
            connectionName: "Acme",
            places: [
              { id: "C-general", name: "general" },
              { id: "C-news", name: "news" },
            ],
            placesFailed: false,
          },
        ],
        routineResultDestinations: { [morningBrief.id]: newsChannel },
        routineResultDeliveries: {
          [morningBrief.id]: [
            storyDelivery("run-sent", "sent", null, 0),
            storyDelivery("run-expired", "failed", "expired", 0),
            storyDelivery("run-restart", "uncertain", "restart", 48),
          ],
        },
      }}
    />
  ),
};

export const WebhookRoutine: Story = {
  render: () => <WebhookRoutineStory />,
};

export const FullSidePanel: Story = {
  render: () => <FullSettingsPanelStory />,
  parameters: { layout: "fullscreen" },
};

/** Counted back from the start of this hour, so an hourly run in a story falls on its schedule. */
function hoursAgo(hours: number): string {
  const hour = new Date();
  hour.setMinutes(0, 0, 0);
  return new Date(hour.getTime() - hours * 3_600_000).toISOString();
}

function storyRun(id: string, status: RoutineRun["status"], kind: RoutineRun["kind"], hours: number): RoutineRun {
  const scheduledFor = hoursAgo(hours);
  return {
    id,
    routineId: morningBrief.id,
    agentId: morningBrief.agentId,
    triggerId: kind === "manual" ? null : morningBrief.trigger.id,
    kind,
    scheduledFor,
    routineName: morningBrief.name,
    instruction: morningBrief.instruction,
    deliveryId: `delivery-${id}`,
    status,
    error: status === "failed" ? "The agent could not complete this run." : null,
    createdAt: scheduledFor,
    updatedAt: scheduledFor,
  };
}
