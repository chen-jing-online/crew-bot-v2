import type { BrowserTab, ClientAgentModelOption, DraftAttachment, ServerSummary } from "@crewbot/contracts/ipc";
import type { AgentProfile } from "@crewbot/ui/data";
import { onCleanup, onSettled } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { setDeveloperMode } from "../src/developer-mode-preference";
import { AuthProvider } from "../src/features/account/account-context";
import { createConversationController } from "../src/features/conversation/Conversation";
import { ConversationComposer } from "../src/features/conversation/ConversationComposer";
import { ConversationControllerProvider } from "../src/features/conversation/conversation-controller-context";
import {
  ConversationViewScopeContext,
  createConversationViewScope,
} from "../src/features/conversation/conversation-scope";
import type { ConversationProps } from "../src/features/conversation/conversation-types";
import { SetupProvider } from "../src/features/onboarding/onboarding-context";
import { ServersProvider } from "../src/features/servers/servers-context";
import { SettingsProvider } from "../src/features/settings/settings-context";
import { UsageProvider } from "../src/features/usage/usage-context";
import { PlatformProvider } from "../src/platform";
import { createMockCrewBot } from "../src/preview/mock-crewbot";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_AGENTS, STORY_MODELS, STORY_PRESENCE, STORY_SERVERS } from "./fixtures";

const FABLE_MODEL: ClientAgentModelOption = {
  provider: "claude",
  id: "claude-fable-5-2",
  name: "Claude Fable 5.2 (1M context)",
  description: "Fast Claude model with 1M context window.",
  defaultReasoningEffort: "high",
  supportedReasoningEfforts: ["low", "medium", "high"],
};

const STORY_COMPOSER_MODELS: ClientAgentModelOption[] = [FABLE_MODEL, ...STORY_MODELS];

const BASE_AGENT: AgentProfile = {
  ...STORY_AGENT,
  id: "agent-research",
  provider: "claude",
  model: "claude-fable-5-2",
  reasoningEffort: "high",
  name: "研究助手",
  access: "full",
  workspacePath: "/workspace/agent-d830a6c7-a280-47cb",
};

const LOCAL_SERVER: ServerSummary = {
  ...STORY_SERVERS[0],
  id: "local",
  name: "This computer",
  kind: "local",
  state: "online",
  active: true,
};

const OPEN_PAGE_TAB: BrowserTab = {
  id: "tab-jd-orders",
  title: "京东 · 我的订单",
  url: "https://order.jd.com/center/list.action",
  loading: false,
  ownerThreadId: BASE_AGENT.threadId,
  ownerAgentId: BASE_AGENT.id,
};

const SAMPLE_ATTACHMENTS: DraftAttachment[] = [
  {
    id: "att-sales",
    name: "第三季度销售.xlsx",
    size: 42_000,
    kind: "file",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    previewKind: "none",
    previewUrl: null,
  },
  {
    id: "att-shot",
    name: "截图 2026-12-07.png",
    size: 128_000,
    kind: "image",
    mimeType: "image/png",
    previewKind: "image",
    previewUrl: "data:image/png;base64,iVBORw0KGgo=",
  },
];

interface StoryHarnessProps {
  agent?: AgentProfile;
  browserTabs?: BrowserTab[];
  draftText?: string;
  attachments?: DraftAttachment[];
  attachPageOn?: boolean;
  openAddMenu?: boolean;
  developerMode?: boolean;
  voicePreparingProgress?: number | null;
  width?: string;
}

function makeProps(agent: AgentProfile, browserTabs: BrowserTab[]): ConversationProps {
  return {
    agentStatus: STORY_AGENT_STATUS,
    agent,
    agents: [agent, ...STORY_AGENTS.slice(1)],
    modelOptions: STORY_COMPOSER_MODELS,
    messages: [
      {
        id: "m-1",
        author: "you",
        body: "Hello",
        time: "10:00",
        kind: "text",
      },
    ],
    unreadCount: 0,
    firstUnreadMessageId: null,
    loaded: true,
    activeTurnId: null,
    globalOverlayOpen: false,
    settingsRequest: null,
    messageFocusRequest: null,
    queue: undefined,
    browserTabs,
    activeBrowserTabId: browserTabs[0]?.id ?? null,
    browserVisibilitySuspended: false,
    browserControlState: { sessions: [] },
    server: LOCAL_SERVER,
    presence: STORY_PRESENCE,
    currentUserEmail: "member@example.test",
    isOwnSender: () => true,
    prompt: undefined,
    approval: undefined,
    browserTakeover: undefined,
    onSelectAgent: () => undefined,
    onUpdateAgent: async () => undefined,
    onSetAgentAvatar: async () => undefined,
    onSendMessage: async () => ({ messageId: "m-next" }),
    onMarkRead: async () => undefined,
    onTypingChange: () => undefined,
    onAnswerPrompt: async () => true,
    onRespondToApproval: async () => true,
    onRespondToBrowserTakeover: async () => true,
    onCancelQueuedMessage: () => undefined,
    onSteerQueuedMessage: () => undefined,
    onUpdateQueuedMessage: async () => true,
    onReorderQueue: () => undefined,
    onActivateBrowserTab: () => undefined,
    onCloseBrowserTab: () => undefined,
    onStop: () => undefined,
  };
}

function ScopedComposerStage(props: StoryHarnessProps) {
  const agent = props.agent ?? BASE_AGENT;
  const conversationProps = makeProps(agent, props.browserTabs ?? []);
  const scope = createConversationViewScope(conversationProps);
  onSettled(() => {
    if (props.draftText || props.attachments?.length) {
      scope.updateCurrentDraft({
        text: props.draftText ?? "",
        attachments: props.attachments ?? [],
      });
    }
    if (props.attachPageOn) scope.setAttachCurrentPage(true);
    if (props.openAddMenu) scope.setShowComposerActions(true);
  });
  return (
    <ConversationViewScopeContext value={scope}>
      <ConversationComposer />
    </ConversationViewScopeContext>
  );
}

function ComposerStateFrame(props: StoryHarnessProps) {
  const previousApi = window.crewbot;
  const mock = createMockCrewBot();
  window.crewbot = mock.api;
  const controller = createConversationController({ onTypingChange: () => undefined });
  onSettled(() => {
    setDeveloperMode(Boolean(props.developerMode));
    if (props.voicePreparingProgress !== undefined && props.voicePreparingProgress !== null) {
      controller.setVoicePhase("preparing");
      controller.setVoiceModelProgress(props.voicePreparingProgress);
    }
  });
  onCleanup(() => {
    setDeveloperMode(false);
    mock.dispose();
    window.crewbot = previousApi;
  });
  return (
    <div
      style={{
        width: props.width ?? "820px",
        "max-width": "calc(100vw - 48px)",
        padding: "24px",
        background: "var(--crewbot-bg-canvas)",
      }}
    >
      <PlatformProvider>
        <AuthProvider>
          <SetupProvider>
            <SettingsProvider>
              <ServersProvider>
                <UsageProvider>
                  <ConversationControllerProvider controller={controller}>
                    <ScopedComposerStage {...props} />
                  </ConversationControllerProvider>
                </UsageProvider>
              </ServersProvider>
            </SettingsProvider>
          </SetupProvider>
        </AuthProvider>
      </PlatformProvider>
    </div>
  );
}

const meta = {
  title: "Conversation/ComposerContextBar",
  parameters: { layout: "centered" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const DefaultBare: Story = {
  render: () => <ComposerStateFrame voicePreparingProgress={38} />,
};

export const AttachmentsAndPageOn: Story = {
  render: () => (
    <ComposerStateFrame
      browserTabs={[OPEN_PAGE_TAB]}
      attachments={SAMPLE_ATTACHMENTS}
      draftText="帮我把这个月的订单整理进表格"
      attachPageOn
    />
  ),
};

export const AttachmentsAndPageOff: Story = {
  render: () => <ComposerStateFrame browserTabs={[OPEN_PAGE_TAB]} attachments={SAMPLE_ATTACHMENTS} />,
};

export const ProjectSelected: Story = {
  render: () => (
    <ComposerStateFrame
      agent={{
        ...BASE_AGENT,
        additionalFolders: ["/Users/demo/Documents/周报素材"],
      }}
    />
  ),
};

export const PlusMenuOpen: Story = {
  render: () => (
    <div style={{ "padding-top": "260px" }}>
      <ComposerStateFrame browserTabs={[OPEN_PAGE_TAB]} openAddMenu />
    </div>
  ),
};

export const DeveloperMode: Story = {
  render: () => <ComposerStateFrame browserTabs={[OPEN_PAGE_TAB]} developerMode />,
};

export const NarrowWidthWrap: Story = {
  render: () => (
    <ComposerStateFrame
      width="420px"
      browserTabs={[OPEN_PAGE_TAB]}
      attachments={SAMPLE_ATTACHMENTS}
      draftText="帮我把这个月的订单整理进表格"
      attachPageOn
    />
  ),
};
