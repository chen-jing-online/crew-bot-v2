import type { ServerSummary } from "@crewbot/contracts/ipc";
import type { AgentProfile } from "@crewbot/ui/data";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  STORY_AGENT,
  STORY_AGENT_STATUS,
  STORY_AGENTS,
  STORY_MODELS,
  STORY_PRESENCE,
  STORY_SERVERS,
} from "../../../stories/fixtures";
import { AppProviders } from "../../app-providers";
import { StaticI18nProvider } from "../../i18n-context";
import { createMockCrewBot } from "../../preview/mock-crewbot";
import { createConversationController } from "./Conversation";
import { ConversationView } from "./ConversationView";
import { ConversationControllerProvider } from "./conversation-controller-context";
import type { ConversationProps } from "./conversation-types";

const DEMO_AGENT: AgentProfile = {
  ...STORY_AGENT,
  id: "agent-p5",
  name: "主助手",
  title: "日常协作助手",
  description: "日常工作流协作者",
  access: "full",
  workspacePath: "/workspace/demo-project",
};

const LOCAL_SERVER: ServerSummary = {
  ...(STORY_SERVERS[0] ?? {
    id: "local",
    name: "This computer",
    kind: "local",
    state: "online",
    active: true,
    role: "owner",
  }),
  id: "local",
  name: "This computer",
  kind: "local",
  state: "online",
  active: true,
  role: "owner",
};

function makeConversationProps(overrides: Partial<ConversationProps> = {}): ConversationProps {
  return {
    agentStatus: STORY_AGENT_STATUS,
    agent: DEMO_AGENT,
    agents: [DEMO_AGENT, ...STORY_AGENTS.slice(1)],
    modelOptions: STORY_MODELS,
    messages: [],
    unreadCount: 0,
    firstUnreadMessageId: null,
    loaded: true,
    activeTurnId: null,
    globalOverlayOpen: false,
    settingsRequest: null,
    messageFocusRequest: null,
    queue: undefined,
    browserTabs: [],
    activeBrowserTabId: null,
    browserVisibilitySuspended: false,
    browserControlState: { sessions: [] },
    server: LOCAL_SERVER,
    presence: STORY_PRESENCE,
    currentUserEmail: "member@example.test",
    isOwnSender: () => true,
    prompt: undefined,
    approval: undefined,
    browserTakeover: undefined,
    onSelectAgent: vi.fn(),
    onUpdateAgent: vi.fn(async () => undefined),
    onSetAgentAvatar: vi.fn(async () => undefined),
    onSendMessage: vi.fn(async () => ({ messageId: "m-1" })),
    onMarkRead: vi.fn(async () => undefined),
    onTypingChange: vi.fn(),
    onAnswerPrompt: vi.fn(async () => true),
    onRespondToApproval: vi.fn(async () => true),
    onRespondToBrowserTakeover: vi.fn(async () => true),
    onCancelQueuedMessage: vi.fn(),
    onSteerQueuedMessage: vi.fn(),
    onUpdateQueuedMessage: vi.fn(async () => true),
    onReorderQueue: vi.fn(),
    onActivateBrowserTab: vi.fn(),
    onCloseBrowserTab: vi.fn(),
    onStop: vi.fn(),
    ...overrides,
  };
}

function renderConversation(conversationProps: ConversationProps) {
  const previousApi = window.crewbot;
  const mock = createMockCrewBot();
  window.crewbot = mock.api;
  const controller = createConversationController({ onTypingChange: vi.fn() });
  const view = render(() => (
    <AppProviders>
      <StaticI18nProvider locale="zh">
        <ConversationControllerProvider controller={controller}>
          <ConversationView {...conversationProps} />
        </ConversationControllerProvider>
      </StaticI18nProvider>
    </AppProviders>
  ));
  return {
    ...view,
    controller,
    dispose: () => {
      cleanup();
      mock.dispose();
      window.crewbot = previousApi;
    },
  };
}

describe("POLISH-5 back-to-chat from empty home", () => {
  beforeEach(() => {
    vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) =>
      window.setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 50 }), 0),
    );
    vi.stubGlobal("cancelIdleCallback", (id: number) => window.clearTimeout(id));
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("shows Back to chat on an empty agent home only when previous chat history exists", async () => {
    const onReturnToPreviousConversation = vi.fn();
    const withHistory = renderConversation(
      makeConversationProps({
        messages: [],
        onReturnToPreviousConversation,
        returnToPreviousConversationLabel: "返回对话: 研发助手",
      }),
    );

    try {
      const backButton = await screen.findByRole("button", { name: "返回对话: 研发助手" });
      expect(backButton).toHaveTextContent("返回对话");
      await fireEvent.click(backButton);
      expect(onReturnToPreviousConversation).toHaveBeenCalledOnce();
    } finally {
      withHistory.dispose();
      cleanup();
    }

    const noHistory = renderConversation(
      makeConversationProps({
        messages: [],
        onReturnToPreviousConversation: undefined,
      }),
    );

    try {
      await waitFor(() => {
        expect(screen.getByRole("banner")).toHaveAttribute("data-home", "");
      });
      expect(screen.queryByRole("button", { name: /返回对话/ })).toBeNull();
    } finally {
      noHistory.dispose();
    }
  });
});
