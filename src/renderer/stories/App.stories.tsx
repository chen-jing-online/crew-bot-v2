import type { AgentEvent, AgentRuntimeSnapshot, ConversationReadState } from "@crewbot/contracts/ipc";
import type { ServerView } from "@crewbot/ui/features/servers/ServerMenu";
import { onCleanup } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { App } from "../src/App";
import {
  LEFT_PANEL_COLLAPSED_STORAGE_KEY,
  RAIL_EXPANDED_STORAGE_KEY,
  SERVER_VIEW_STORAGE_KEY,
} from "../src/layout-constants";
import { CrewBotPlayground } from "../src/preview/CrewBotPlayground";
import type { MockChannelSeed } from "../src/preview/mock-channels";
import { createMockCrewBot, type MockCrewBotOptions } from "../src/preview/mock-crewbot";
import {
  STORY_AGENT_STATUS,
  STORY_AGENT_SUMMARIES,
  STORY_APP_INFO,
  STORY_CONVERSATION_MESSAGES,
  STORY_SERVERS,
  STORY_SNAPSHOTS,
} from "./fixtures";

const [storyLocalServer, storyRemoteServer] = STORY_SERVERS;
if (!storyLocalServer || !storyRemoteServer) throw new Error("Story server fixtures need a local and a remote server.");

const meta = {
  title: "App",
  component: App,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof App>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Sets one stored layout value for the story, and puts the old value back when the story ends. */
function useStoredLayoutValue(key: string, value: string): void {
  const previous = window.localStorage.getItem(key);
  window.localStorage.setItem(key, value);
  onCleanup(() => {
    if (previous === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, previous);
  });
}

function SidebarStatePlayground(props: { compact: boolean; serverView?: ServerView; options?: MockCrewBotOptions }) {
  useStoredLayoutValue(LEFT_PANEL_COLLAPSED_STORAGE_KEY, props.compact ? "true" : "false");
  if (props.serverView) useStoredLayoutValue(SERVER_VIEW_STORAGE_KEY, props.serverView);
  return <CrewBotPlayground options={props.options} />;
}

export const Playground: Story = {
  render: () => <CrewBotPlayground />,
};

export const ExpandedSidebar: Story = {
  render: () => <SidebarStatePlayground compact={false} />,
};

/** The servers in a rail at the left of the sidebar, instead of the server menu. */
export const ServerRailView: Story = {
  render: () => <SidebarStatePlayground compact={false} serverView="rail" />,
};

const SLOW_REMOTE_LOAD_MS = 15_000;

/** The agents of the remote server arrive late: its first load stays on screen past the 10 s toast. */
function SlowRemotePlayground() {
  useStoredLayoutValue(LEFT_PANEL_COLLAPSED_STORAGE_KEY, "false");
  useStoredLayoutValue(SERVER_VIEW_STORAGE_KEY, "rail");
  return (
    <CrewBotPlayground
      dependencies={{
        createMock: (options) => {
          const mock = createMockCrewBot(options);
          const listAgents = mock.api.agent.listAgents;
          mock.api.agent.listAgents = async (serverId) => {
            if (serverId === storyRemoteServer?.id)
              await new Promise((resolve) => setTimeout(resolve, SLOW_REMOTE_LOAD_MS));
            return listAgents(serverId);
          };
          return mock;
        },
        renderApp: () => <App />,
      }}
    />
  );
}

/** Select the remote server in the rail: its first load covers the whole window. */
export const SlowRemoteServer: Story = {
  render: () => <SlowRemotePlayground />,
};

export const CompactSidebar: Story = {
  render: () => <SidebarStatePlayground compact={true} />,
};

export const LinuxWindow: Story = {
  render: () => (
    <SidebarStatePlayground compact={false} options={{ appInfo: { ...STORY_APP_INFO, platform: "linux" } }} />
  ),
};

const SIDEBAR_PINS_STORAGE_KEY = "crewbot:sidebar-pins:v1";

const DESKTOP_STORY_PINS = JSON.stringify({
  [storyLocalServer.id]: [{ kind: "agent", id: "chief" }],
});

const DESKTOP_STORY_SNAPSHOTS: NonNullable<MockCrewBotOptions["snapshots"]> = {
  ...STORY_SNAPSHOTS,
  chief: {
    agentId: "chief",
    threadId: "thread-chief",
    activeTurnId: null,
    revision: 1,
    messages: [],
  },
  research: {
    agentId: "research",
    threadId: "thread-research",
    activeTurnId: null,
    revision: 3,
    messages: STORY_CONVERSATION_MESSAGES,
  },
  sales: {
    agentId: "sales",
    threadId: "thread-sales",
    activeTurnId: "turn-sales-working",
    revision: 2,
    messages: STORY_SNAPSHOTS.sales?.messages ?? [],
  },
};

const DESKTOP_STORY_READS: Record<string, ConversationReadState> = {
  research: {
    unreadCount: 2,
    firstUnreadMessageId: "message-agent-1",
    throughMessageId: "message-user-1",
  },
};

const DESKTOP_STORY_RUNTIME_SNAPSHOT: AgentRuntimeSnapshot = {
  agents: STORY_AGENT_SUMMARIES.map((agent) => ({
    id: agent.id,
    name: agent.name,
    notifications: agent.notifications,
    preview: agent.preview,
    updatedAt: agent.updatedAt,
    avatarSeed: agent.avatarSeed,
    avatarHue: agent.avatarHue ?? null,
    avatarUrl: agent.avatarUrl ?? null,
  })),
  activeTurns: [{ agentId: "sales", threadId: "thread-sales", turnId: "turn-sales-working" }],
  work: [],
  latestMessages: [],
  attentionComplete: true,
  pendingPrompts: [],
  pendingApprovals: [],
  pendingBrowserTakeovers: [],
  failedTurns: [],
};

const DESKTOP_STORY_CHANNELS: MockChannelSeed[] = [
  {
    channel: {
      id: "channel-launch-plan",
      name: "launch-plan",
      title: "Launch plan",
      instructions: "Coordinate release milestones and announcement drafts.",
      members: [{ agentId: "chief" }, { agentId: "research" }],
      leadAgentId: "chief",
      archived: false,
      revision: 1,
      createdAt: "2026-08-18T09:00:00.000Z",
    },
    messages: [
      {
        id: "ch-msg-1",
        channelId: "channel-launch-plan",
        sequence: 1,
        author: { kind: "agent", id: "chief", name: "Chief" },
        taskId: null,
        superseded: false,
        message: {
          id: "ch-msg-1",
          author: "assistant",
          text: "Release checklist and notes are ready for final sign-off.",
          createdAt: "2026-08-19T09:50:00.000Z",
          status: "completed",
        },
      },
    ],
  },
  {
    channel: {
      id: "channel-design-review",
      name: "design-review",
      title: "Design review",
      instructions: "Share UI layout checks and visual QA screenshots.",
      members: [{ agentId: "chief" }, { agentId: "sales" }],
      leadAgentId: "sales",
      archived: false,
      revision: 1,
      createdAt: "2026-08-17T14:00:00.000Z",
    },
    messages: [
      {
        id: "ch-msg-2",
        channelId: "channel-design-review",
        sequence: 1,
        author: { kind: "agent", id: "sales", name: "Sales" },
        taskId: null,
        superseded: false,
        message: {
          id: "ch-msg-2",
          author: "assistant",
          text: "Updated the light-mode contrast tokens across the sidebar.",
          createdAt: "2026-08-19T08:40:00.000Z",
          status: "completed",
        },
      },
    ],
  },
];

function renderDesktopWindowStory(extraOptions?: Partial<MockCrewBotOptions>) {
  useStoredLayoutValue(RAIL_EXPANDED_STORAGE_KEY, "true");
  useStoredLayoutValue(LEFT_PANEL_COLLAPSED_STORAGE_KEY, "false");
  useStoredLayoutValue(SERVER_VIEW_STORAGE_KEY, "menu");
  useStoredLayoutValue(SIDEBAR_PINS_STORAGE_KEY, DESKTOP_STORY_PINS);
  const options: MockCrewBotOptions = {
    appInfo: { ...STORY_APP_INFO, platform: "win32" },
    snapshots: DESKTOP_STORY_SNAPSHOTS,
    queues: {},
    conversationReads: DESKTOP_STORY_READS,
    runtimeSnapshot: DESKTOP_STORY_RUNTIME_SNAPSHOT,
    channels: DESKTOP_STORY_CHANNELS,
    ...extraOptions,
  };
  return <CrewBotPlayground options={options} />;
}

/** macOS desktop window with expanded 188px page drawer, Home right pane, and populated drawer tabs. */
export const DesktopHomeWindow: Story = {
  render: () => renderDesktopWindowStory({ appInfo: { ...STORY_APP_INFO, platform: "darwin" } }),
};

/** Non-macOS desktop window with expanded 188px page drawer showing the top happy-face brand mark and Home right pane. */
export const DesktopWindow: Story = {
  render: () => renderDesktopWindowStory(),
};

/** Single local server variant so the server menu renders its simplified single-local layout. */
export const SingleLocalServerWindow: Story = {
  render: () => renderDesktopWindowStory({ servers: [storyLocalServer] }),
};

/** The home page with no conversation yet: the recent conversations row does not show. */
export const HomeNoHistoryWindow: Story = {
  render: () => renderDesktopWindowStory({ snapshots: {}, channels: [] }),
};

export const EmptyWorkspace: Story = {
  render: () => (
    <CrewBotPlayground
      options={{
        agents: [],
        servers: STORY_SERVERS.filter((server) => server.kind === "local"),
        presence: { serverId: "local", updatedAt: "2026-08-24T12:00:00.000Z", members: [] },
        directThreads: [],
        teamMembers: [],
        browserTabs: [],
      }}
    />
  ),
};

export const IncompatibleRemoteHost: Story = {
  render: () => (
    <CrewBotPlayground
      options={{
        servers: [
          { ...storyLocalServer, active: false },
          {
            ...storyRemoteServer,
            active: true,
            state: "incompatible",
            compatibility: {
              localAppVersion: "44.0.0",
              hostAppVersion: "42.0.0",
              localProtocol: { minimum: 2, maximum: 2 },
              hostProtocol: { minimum: 1, maximum: 1 },
              negotiatedProtocol: null,
              capabilities: [],
            },
            issue: {
              code: "host_update_required",
              message: "Update crew bot on the host.",
              retryable: true,
            },
          },
        ],
      }}
    />
  ),
};

export const DifferentRemoteVersions: Story = {
  render: () => (
    <CrewBotPlayground
      options={{
        servers: [
          { ...storyLocalServer, active: false },
          {
            ...storyRemoteServer,
            active: true,
            compatibility: {
              localAppVersion: "44.0.0",
              hostAppVersion: "43.0.0",
              localProtocol: { minimum: 1, maximum: 1 },
              hostProtocol: { minimum: 1, maximum: 1 },
              negotiatedProtocol: 1,
              capabilities: [
                "agent-runtime-snapshots",
                "browser-control",
                "conversation-pagination",
                "direct-messages",
                "sidebar-layout",
              ],
            },
            connectionSequence: 1,
          },
        ],
      }}
    />
  ),
};

/** A joined server has a new crew bot version. Entering it opens the update dialog each time. */
export const RemoteHostUpdate: Story = {
  render: () => (
    <CrewBotPlayground
      options={{
        servers: [
          storyLocalServer,
          {
            ...storyRemoteServer,
            active: false,
            compatibility: {
              localAppVersion: "0.24.0",
              hostAppVersion: "0.23.0",
              localProtocol: { minimum: 1, maximum: 1 },
              hostProtocol: { minimum: 1, maximum: 1 },
              negotiatedProtocol: 1,
              capabilities: ["host-admin-v1", "host-update-v1", "host-release-v1", "sidebar-layout"],
            },
            connectionSequence: 1,
          },
        ],
      }}
    />
  ),
};

export const Onboarding: Story = {
  render: () => (
    <CrewBotPlayground options={{ setupState: { completed: false, preferredProvider: null, preferredModel: null } }} />
  ),
};

export const SignedOut: Story = {
  render: () => <CrewBotPlayground options={{ authState: { status: "signed_out" } }} />,
};

export const AgentStarting: Story = {
  render: () => (
    <CrewBotPlayground
      options={{
        agentStatus: {
          ...STORY_AGENT_STATUS,
          phase: "starting",
          message: "Starting local agent CLIs…",
        },
        agents: STORY_AGENT_SUMMARIES.slice(0, 1),
      }}
    />
  ),
};

/**
 * The signed-out provider in the real shell. `sign-in-required` is the only input: the notice, the
 * model picker's label and the suppressed usage chip all read that one field.
 */
export const ProviderSignInRequired: Story = {
  render: () => (
    <CrewBotPlayground
      options={{
        agentStatus: {
          ...STORY_AGENT_STATUS,
          auth: { kind: "signed-out" },
          providers: STORY_AGENT_STATUS.providers?.map((provider) =>
            provider.id === "codex"
              ? {
                  ...provider,
                  state: "sign-in-required" as const,
                  email: null,
                  message: "Connect ChatGPT to continue.",
                }
              : provider,
          ),
        },
      }}
    />
  ),
};

/** One agent for each wait: a question, a command approval and a browser takeover. */
const STORY_WAITING_EVENTS: AgentEvent[] = [
  {
    type: "prompt",
    requestId: "story-question",
    agentId: "research",
    threadId: "thread-research",
    turnId: "turn-research-wait",
    questions: [
      {
        id: "region",
        header: "Region",
        question: "Which region should we launch in first?",
        isSecret: false,
        options: [
          { label: "EU", description: "Start with the EU store." },
          { label: "US", description: "Start with the US store." },
        ],
      },
    ],
  },
  {
    type: "approval",
    approval: {
      requestId: "story-approval",
      agentId: "chief",
      threadId: "thread-chief",
      turnId: "turn-chief-wait",
      kind: "command",
      command: "bun run release:publish",
      cwd: null,
      reason: null,
      grantRoot: null,
      permissions: null,
    },
  },
  {
    type: "browser-takeover-requested",
    request: {
      requestId: "story-takeover",
      agentId: "sales",
      threadId: "thread-sales",
      turnId: "turn-sales-wait",
      tabId: "story-tab",
    },
  },
];

/**
 * The "Needs you" group in the real shell. The waits arrive as agent events, so the sidebar reads
 * them through the same bridge as on desktop. Each subscriber gets them again, which is harmless:
 * a wait is kept per agent.
 */
function WaitingForInputPlayground(props: { compact: boolean }) {
  useStoredLayoutValue(LEFT_PANEL_COLLAPSED_STORAGE_KEY, props.compact ? "true" : "false");
  return (
    <CrewBotPlayground
      dependencies={{
        createMock: (options) => {
          const mock = createMockCrewBot(options);
          const subscribe = mock.api.agent.onEvent;
          mock.api.agent.onEvent = (listener) => {
            const unsubscribe = subscribe(listener);
            queueMicrotask(() => {
              for (const event of STORY_WAITING_EVENTS) mock.emitAgentEvent(event);
            });
            return unsubscribe;
          };
          return mock;
        },
        renderApp: () => <App />,
      }}
    />
  );
}

export const AgentsWaitingForInput: Story = {
  render: () => <WaitingForInputPlayground compact={false} />,
};

export const CompactAgentsWaitingForInput: Story = {
  render: () => <WaitingForInputPlayground compact />,
};
