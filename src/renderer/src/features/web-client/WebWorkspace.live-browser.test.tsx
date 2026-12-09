import type { BrowserTab, ClientAgentSummary } from "@crewbot/contracts/ipc";
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import type { Element as SolidElement } from "solid-js";
import { createSignal, createStore, For } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import type { ConversationProps } from "../conversation/conversation-types";

const SAMPLE_TABS: BrowserTab[] = [
  {
    id: "tab_sidebar_1",
    title: "CrewBot Docs",
    url: "https://docs.crewbot.test",
    loading: false,
    ownerThreadId: "thread_agent_1",
    ownerAgentId: "agent_1",
  },
  {
    id: "tab_sidebar_2",
    title: "GitHub Pull Request",
    url: "https://github.com/example/repo/pull/42",
    loading: false,
    ownerThreadId: "thread_agent_1",
    ownerAgentId: "agent_1",
  },
];

const SAMPLE_AGENT: ClientAgentSummary = {
  id: "agent_1",
  name: "Builder",
  title: "Engineer",
  description: "Helps build features",
  notifications: true,
  provider: "claude",
  model: "claude-sonnet-4-5",
  reasoningEffort: "medium",
  workspacePath: "/workspace",
  threadId: "thread_agent_1",
  preview: "",
  updatedAt: null,
  avatarSeed: "seed_1",
  avatarHue: null,
  avatarUrl: null,
};

const mockActivateBrowserTab = vi.fn();

interface MockWorkspaceState {
  hosts: Array<{
    hostId: string;
    name: string;
    logoKey: string | null;
    devicePublicKey: string;
    membershipId: string;
    role: "owner";
  }>;
  host: {
    hostId: string;
    name: string;
    logoKey: string | null;
    devicePublicKey: string;
    membershipId: string;
    role: "owner";
  };
  hostsLoaded: boolean;
  hostsLoading: boolean;
  hostsError: null;
  hostStates: Record<string, string>;
  status: "connecting" | "online";
  workspaceLoaded: boolean;
  synced: boolean;
  hostOffline: boolean;
  connectionError: null;
  otherTab: boolean;
  hostRestart: null;
  incompatibility: null;
  recovery: null;
  revocationRevision: number;
  capabilities: string[];
  agents: ClientAgentSummary[];
  agentsLoaded: boolean;
  agentsFromFrame: boolean;
  frameChannels: never[];
  selectedId: string;
  conversations: Record<
    string,
    {
      page: {
        agentId: string;
        threadId: string;
        messages: never[];
        activeTurnId: null;
        readState: { agentId: string; lastReadMessageId: null; unreadCount: number };
        references: Record<string, never>;
        pageInfo: { hasOlder: boolean; olderCursor: null };
      };
      draft: string;
      attachments: never[];
      loading: boolean;
      olderError: null;
    }
  >;
  queues: Record<string, never>;
  approvals: never[];
  prompts: never[];
  progress: Record<string, never>;
  takeovers: never[];
  contextStates: Record<string, never>;
  browserTabs: BrowserTab[];
  activeBrowserTabId: string | null;
  browserControlState: { sessions: never[] };
  presence: { serverId: string; members: never[]; updatedAt: string };
  sidebarLayout: { revision: number; agentOrder: string[]; sections: never[] };
  userHiddenAgents: never[];
  hiddenIds: string[];
  duplicatingAgentIds: string[];
  uploading: boolean;
  error: null;
  models: never[];
  reads: Record<string, never>;
  memberId: string;
  waits: Record<string, never>;
  messagePins: Record<string, never>;
  routines: Record<string, never>;
}

vi.mock("./web-client-context", () => ({
  createWebWorkspace: () => {
    const initialState: MockWorkspaceState = {
      hosts: [
        {
          hostId: "host_1",
          name: "Studio Desktop",
          logoKey: null,
          devicePublicKey: "pub_key",
          membershipId: "member_1",
          role: "owner",
        },
      ],
      host: {
        hostId: "host_1",
        name: "Studio Desktop",
        logoKey: null,
        devicePublicKey: "pub_key",
        membershipId: "member_1",
        role: "owner",
      },
      hostsLoaded: true,
      hostsLoading: false,
      hostsError: null,
      hostStates: { host_1: "online" },
      status: "connecting",
      workspaceLoaded: true,
      synced: true,
      hostOffline: false,
      connectionError: null,
      otherTab: false,
      hostRestart: null,
      incompatibility: null,
      recovery: null,
      revocationRevision: 0,
      capabilities: ["browser-control", "browser-view", "browser-view-clipboard"],
      agents: [SAMPLE_AGENT],
      agentsLoaded: true,
      agentsFromFrame: false,
      frameChannels: [],
      selectedId: "agent_1",
      conversations: {
        agent_1: {
          page: {
            agentId: "agent_1",
            threadId: "thread_agent_1",
            messages: [],
            activeTurnId: null,
            readState: { agentId: "agent_1", lastReadMessageId: null, unreadCount: 0 },
            references: {},
            pageInfo: { hasOlder: false, olderCursor: null },
          },
          draft: "",
          attachments: [],
          loading: false,
          olderError: null,
        },
      },
      queues: {},
      approvals: [],
      prompts: [],
      progress: {},
      takeovers: [],
      contextStates: {},
      browserTabs: SAMPLE_TABS,
      activeBrowserTabId: "tab_sidebar_1",
      browserControlState: { sessions: [] },
      presence: { serverId: "host_1", members: [], updatedAt: "" },
      sidebarLayout: { revision: 1, agentOrder: ["agent_1"], sections: [] },
      userHiddenAgents: [],
      hiddenIds: [],
      duplicatingAgentIds: [],
      uploading: false,
      error: null,
      models: [],
      reads: {},
      memberId: "member_1",
      waits: {},
      messagePins: {},
      routines: {},
    };

    const [state, setState] = createStore<MockWorkspaceState>(initialState);
    const [pinnedSidebarItems] = createSignal<readonly string[]>([]);
    const [duplicatingSectionIds] = createSignal<ReadonlySet<string>>(new Set());

    queueMicrotask(() => {
      setState((draft) => {
        draft.status = "online";
      });
    });

    return {
      state,
      orderedHosts: () => state.hosts,
      hostViews: () => state.hosts,
      shownAgents: () => [SAMPLE_AGENT],
      profiles: () => [SAMPLE_AGENT],
      selected: () => SAMPLE_AGENT,
      conversation: () => state.conversations.agent_1,
      stepLines: () => [],
      duplicatingSectionIds,
      preferences: {
        pinnedSidebarItems,
        setPinnedSidebarItems: vi.fn(),
        togglePinnedSidebarItem: vi.fn(),
        setCollapsedSections: vi.fn(),
        collapsedSections: () => new Set<string>(),
      },
      onHostEvent: vi.fn(() => () => undefined),
      onHostNotice: vi.fn(() => () => undefined),
      retryPanels: vi.fn(),
      reorderHosts: vi.fn(),
      leaveHost: vi.fn(async () => undefined),
      removeOwnedHost: vi.fn(async () => undefined),
      retryHosts: vi.fn(async () => undefined),
      reconnect: vi.fn(async () => undefined),
      useHere: vi.fn(async () => undefined),
      joinInvite: vi.fn(async () => undefined),
      activateBrowserTab: (tabId: string) => {
        mockActivateBrowserTab(tabId);
        if (state.browserTabs.some((tab) => tab.id === tabId)) {
          setState((draft) => {
            draft.activeBrowserTabId = tabId;
          });
        }
      },
      runtime: {
        admin: {
          request: vi.fn(async () => ({})),
          download: vi.fn(async () => ({})),
          team: {
            getPresence: vi.fn(async () => ({ serverId: "host_1", members: [], updatedAt: "" })),
            listMembers: vi.fn(async () => []),
            listInvites: vi.fn(async () => []),
          },
        },
        browser: {
          startLiveView: vi.fn(async () => undefined),
          stopLiveView: vi.fn(async () => undefined),
          sendLiveViewInput: vi.fn(async () => undefined),
          onLiveViewEvent: vi.fn(() => () => undefined),
        },
        models: vi.fn(async () => []),
        status: vi.fn(async () => ({
          phase: "ready",
          cliVersion: "1.0.0",
          auth: { kind: "ready" },
          capabilities: { chat: "available", browser: "available", computerUse: "unavailable" },
          message: null,
          fullAccess: true,
        })),
        setTyping: vi.fn(),
        listAgentNotificationLevels: vi.fn(async () => ({ server: null, agents: [] })),
        closeBrowserTab: vi.fn(async () => undefined),
        channels: {
          listChannels: vi.fn(async () => []),
          onPictures: vi.fn(() => () => undefined),
        },
      },
      connect: vi.fn(async () => undefined),
      select: vi.fn(async () => undefined),
      refresh: vi.fn(async () => undefined),
      refreshHosts: vi.fn(async () => undefined),
      run: vi.fn(async (fn: () => unknown) => fn()),
      send: vi.fn(async () => "msg_1"),
      markRead: vi.fn(async () => undefined),
      older: vi.fn(async () => undefined),
      loadLatest: vi.fn(async () => undefined),
      openSearchMessage: vi.fn(async () => undefined),
      respondToBrowserTakeover: vi.fn(async () => undefined),
      cancelQueued: vi.fn(async () => undefined),
      steerQueued: vi.fn(async () => undefined),
      updateQueued: vi.fn(async () => true),
      reorderQueue: vi.fn(async () => undefined),
    };
  },
}));

vi.mock("../../WorkspaceFrame", () => ({
  WorkspaceFrame: (props: { children?: SolidElement }) => <main>{props.children}</main>,
}));

vi.mock("../../components/ProviderSignInDialogs", () => ({
  ProviderSignInDialogs: () => null,
}));

vi.mock("../conversation/Conversation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../conversation/Conversation")>();
  return {
    ...actual,
    Conversation: (props: ConversationProps) => (
      <section aria-label="Mock conversation" data-active-browser-tab={props.activeBrowserTabId ?? ""}>
        <For each={props.browserTabs}>
          {(tab) => (
            <button type="button" onClick={() => props.onActivateBrowserTab(tab.id)}>
              {`Sidebar tab: ${tab.title}`}
            </button>
          )}
        </For>
      </section>
    ),
  };
});

import { WebWorkspace } from "./WebWorkspace";

describe("WebWorkspace sidebar browser card live open", () => {
  it("activates the clicked browser tab and immediately invokes onOpenLiveBrowser(tabId)", async () => {
    mockActivateBrowserTab.mockClear();
    const onOpenLiveBrowser = vi.fn();

    const { unmount } = render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <WebWorkspace
          accountId="acct_1"
          accountFetch={vi.fn(async () => new Response("{}", { status: 404 }))}
          onSessionCheck={vi.fn(async () => undefined)}
          onLogout={vi.fn(async () => undefined)}
          onOpenLiveBrowser={onOpenLiveBrowser}
          language="en"
          onChangeLanguage={() => undefined}
          appearance="dark"
          onChangeAppearance={() => undefined}
        />
      </StaticI18nProvider>
    ));

    try {
      const secondTabBtn = await waitFor(() =>
        screen.getByRole("button", { name: "Sidebar tab: GitHub Pull Request" }),
      );
      fireEvent.click(secondTabBtn);

      expect(mockActivateBrowserTab).toHaveBeenCalledTimes(1);
      expect(mockActivateBrowserTab).toHaveBeenCalledWith("tab_sidebar_2");
      expect(onOpenLiveBrowser).toHaveBeenCalledTimes(1);
      expect(onOpenLiveBrowser).toHaveBeenCalledWith("tab_sidebar_2");
      await waitFor(() => {
        expect(screen.getByRole("region", { name: "Mock conversation" })).toHaveAttribute(
          "data-active-browser-tab",
          "tab_sidebar_2",
        );
      });
    } finally {
      unmount();
    }
  });
});
