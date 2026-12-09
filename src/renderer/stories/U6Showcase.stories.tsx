import type { BrowserTab, ServerSummary } from "@crewbot/contracts/ipc";
import type { AgentMessage, AgentProfile } from "@crewbot/ui/data";
import { ComposerSendControl } from "@crewbot/ui/features/conversation/ComposerSendControl";
import { ConversationHeader as SharedConversationHeader } from "@crewbot/ui/features/conversation/ConversationHeader";
import { onCleanup, onSettled } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { createConversationController } from "../src/features/conversation/Conversation";
import { ConversationComposer } from "../src/features/conversation/ConversationComposer";
import {
  ConversationControllerProvider,
  useConversationController,
} from "../src/features/conversation/conversation-controller-context";
import {
  ConversationViewScopeContext,
  createConversationViewScope,
} from "../src/features/conversation/conversation-scope";
import type { ConversationProps } from "../src/features/conversation/conversation-types";
import { HomeGreeting } from "../src/features/conversation/HomeGreeting";
import { VOICE_LEVEL_COUNT } from "../src/features/conversation/stores/voice-store";
import { StaticI18nProvider } from "../src/i18n-context";
import {
  CONVERSATION_STORY_ARGS,
  CONVERSATION_STORY_ATTACHMENT,
  StoryAppProviders,
} from "./conversation-story-support";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_MODELS } from "./fixtures";
import { createMockCrewBot } from "./mock-crewbot";
import { STORY_LOCAL_SERVER } from "./server-settings-story";

const U6_PRIMARY_AGENT: AgentProfile = {
  ...STORY_AGENT,
  id: "agent-u6-main",
  name: "新助手",
  title: "",
  description: "",
  access: "full",
  workspacePath: "/workspace/crewbot-claude-ui",
  avatarHue: 215,
};

const U6_RESEARCH_AGENT: AgentProfile = {
  ...STORY_AGENT,
  id: "agent-u6-research",
  name: "调研助手",
  title: "竞品与资料整理",
  description: "收集并对比行业方案",
  access: "full",
  avatarHue: 150,
};

const U6_CODE_AGENT: AgentProfile = {
  ...STORY_AGENT,
  id: "agent-u6-code",
  name: "代码助手",
  title: "前端与构建排查",
  description: "代码重构与单元测试",
  access: "full",
  avatarHue: 55,
};

const {
  workspacePath: _u6MinimalWorkspacePath,
  additionalFolders: _u6MinimalAdditionalFolders,
  ...U6_MINIMAL_AGENT_BASE
} = U6_PRIMARY_AGENT;

const U6_MINIMAL_AGENT: AgentProfile = {
  ...U6_MINIMAL_AGENT_BASE,
  id: "agent-u6-minimal",
};

const U6_AGENTS: AgentProfile[] = [U6_PRIMARY_AGENT, U6_RESEARCH_AGENT, U6_CODE_AGENT];

const U6_LOCAL_SERVER: ServerSummary = {
  ...STORY_LOCAL_SERVER,
  id: "local",
  name: "本机",
  kind: "local",
  state: "online",
  active: true,
  role: "owner",
};

const U6_REMOTE_SERVER: ServerSummary = {
  ...U6_LOCAL_SERVER,
  id: "remote-work",
  name: "work-mac-studio",
  kind: "remote",
};

const U6_BROWSER_TABS: BrowserTab[] = [
  {
    id: "u6-tab-1",
    title: "界面重构规格对照",
    url: "https://docs.example.test/spec",
    loading: false,
    ownerThreadId: U6_PRIMARY_AGENT.threadId,
    ownerAgentId: U6_PRIMARY_AGENT.id,
  },
  {
    id: "u6-tab-2",
    title: "发版验收清单",
    url: "https://docs.example.test/release",
    loading: false,
    ownerThreadId: U6_PRIMARY_AGENT.threadId,
    ownerAgentId: U6_PRIMARY_AGENT.id,
  },
];

const U6_REPLY_SOURCE: AgentMessage = {
  id: "u6-msg-source",
  author: "agent",
  body: "可以把双层输入框外层改用 bg-field，上下文为空时自动收起成单层。",
  time: "09:12",
  kind: "text",
};

const U6_WAVE_LEVELS = Array.from({ length: VOICE_LEVEL_COUNT }, (_, index) =>
  Math.max(0.12, Math.abs(Math.sin(index * 0.75) * 0.65 + Math.cos(index * 1.4) * 0.25)),
);

function useStoryMockApi() {
  const previous = window.crewbot;
  const mock = createMockCrewBot();
  window.crewbot = mock.api;
  onCleanup(() => {
    mock.dispose();
    window.crewbot = previous;
  });
}

function ScopedComposerStage(props: {
  conversationProps: ConversationProps;
  home?: boolean | undefined;
  draftText?: string | undefined;
  replyToMessageId?: string | null | undefined;
  withAttachment?: boolean | undefined;
  recording?: boolean | undefined;
  noticeText?: string | undefined;
  showHeader?: boolean | undefined;
}) {
  const scope = createConversationViewScope(props.conversationProps);
  const controller = useConversationController();

  onSettled(() => {
    if (props.home) scope.setHomeTimeline(true);
    const agentId = props.conversationProps.agent?.id ?? "";
    if (props.draftText || props.replyToMessageId || props.withAttachment) {
      controller.setDrafts({
        [agentId]: {
          text: props.draftText ?? "",
          attachments: props.withAttachment
            ? [
                {
                  ...CONVERSATION_STORY_ATTACHMENT,
                  id: "att-u6-1",
                  name: "Q4_设计验收报告.pdf",
                  kind: "file",
                },
              ]
            : [],
          replyToMessageId: props.replyToMessageId ?? null,
        },
      });
    }
    if (props.recording) {
      controller.setVoicePhase("recording");
      controller.setVoiceElapsedSeconds(12);
      controller.setVoiceLevels(U6_WAVE_LEVELS);
    }
    if (props.noticeText) {
      controller.setConversationErrors({
        [`${props.conversationProps.server?.id ?? "local"}:${agentId}`]: props.noticeText,
      });
    }
  });

  if (props.home) {
    return (
      <ConversationViewScopeContext value={scope}>
        <main
          class="conversation-panel conversation-home"
          style={{
            width: "100%",
            "min-height": "760px",
            background: "var(--crewbot-bg-canvas)",
          }}
        >
          <SharedConversationHeader
            home
            agent={props.conversationProps.agent}
            onSettingsIntent={fn()}
            onOpenSettings={fn()}
            sidePanel={{ open: false, onToggle: fn() }}
          />
          <div class="conversation-scroll">
            <HomeGreeting />
          </div>
          <ConversationComposer />
        </main>
      </ConversationViewScopeContext>
    );
  }

  return (
    <ConversationViewScopeContext value={scope}>
      <div
        class="conversation-panel"
        style={{
          width: "100%",
          background: "var(--crewbot-bg-canvas)",
        }}
      >
        {props.showHeader ? (
          <SharedConversationHeader
            agent={props.conversationProps.agent}
            onSettingsIntent={fn()}
            onOpenSettings={fn()}
            headerMenu={{ pinned: false, onTogglePin: fn() }}
            pinnedMessages={{ pins: [], agents: U6_AGENTS, onJump: fn(), onUnpin: fn() }}
            sidePanel={{ open: false, onToggle: fn() }}
          />
        ) : null}
        <ConversationComposer />
      </div>
    </ConversationViewScopeContext>
  );
}

function makeStoryProps(overrides: Partial<ConversationProps> = {}): ConversationProps {
  return {
    ...CONVERSATION_STORY_ARGS,
    agentStatus: STORY_AGENT_STATUS,
    agent: U6_PRIMARY_AGENT,
    agents: U6_AGENTS,
    modelOptions: STORY_MODELS,
    messages: [U6_REPLY_SOURCE],
    server: U6_LOCAL_SERVER,
    browserTabs: [],
    agentAutoApproves: false,
    onUpdateAgentPermissions: async () => undefined,
    contextState: {
      agentId: U6_PRIMARY_AGENT.id,
      threadId: U6_PRIMARY_AGENT.threadId ?? "thread-u6-main",
      usage: {
        usedTokens: 42_000,
        windowTokens: 200_000,
        autoCompactAt: 160_000,
        nativeManaged: false,
      },
      compaction: null,
    },
    ...overrides,
  };
}

function HomeCrewStageShowcase() {
  useStoryMockApi();
  return (
    <StaticI18nProvider locale="zh">
      <StoryAppProviders>
        <ConversationControllerProvider controller={createConversationController({ onTypingChange: fn() })}>
          <ScopedComposerStage
            home
            conversationProps={makeStoryProps({
              messages: [],
              contextState: undefined,
            })}
          />
        </ConversationControllerProvider>
      </StoryAppProviders>
    </StaticI18nProvider>
  );
}

function ComposerFullContextShowcase() {
  useStoryMockApi();
  return (
    <StaticI18nProvider locale="zh">
      <StoryAppProviders>
        <div
          style={{
            display: "flex",
            "flex-direction": "column",
            gap: "24px",
            padding: "24px 32px",
            background: "var(--crewbot-bg-canvas)",
            "min-height": "760px",
          }}
        >
          <ConversationControllerProvider controller={createConversationController({ onTypingChange: fn() })}>
            <ScopedComposerStage
              conversationProps={makeStoryProps({
                browserTabs: U6_BROWSER_TABS,
                server: U6_REMOTE_SERVER,
                agentAutoApproves: true,
              })}
              draftText="请核对这两份设计文档的间距与令牌，列出需要微调的条目。"
              replyToMessageId={U6_REPLY_SOURCE.id}
              withAttachment
              noticeText="提示：当前会话已挂载工作目录与远程主机，发送后将保留上下文。"
            />
          </ConversationControllerProvider>

          <ConversationControllerProvider controller={createConversationController({ onTypingChange: fn() })}>
            <ScopedComposerStage
              conversationProps={makeStoryProps({
                browserTabs: [],
                server: U6_LOCAL_SERVER,
                agentAutoApproves: false,
              })}
              draftText="我想把周报改成三段式结构，突出本周已完成的关键改造…"
              recording
            />
          </ConversationControllerProvider>

          <div
            style={{
              display: "flex",
              "align-items": "center",
              "justify-content": "space-between",
              width: "min(720px, 100%)",
              margin: "0 auto",
              padding: "12px 16px",
              border: "1px solid var(--crewbot-border)",
              "border-radius": "var(--crewbot-radius-lg)",
              background: "var(--crewbot-bg-field)",
              color: "var(--crewbot-text-secondary)",
              "font-size": "var(--crewbot-text-sm)",
            }}
          >
            <span>主按钮 4 态：实时语音 · 可发送 · 生成中停止 · 空态禁用</span>
            <div style={{ display: "flex", "align-items": "center", gap: "12px" }}>
              <ComposerSendControl
                stop={false}
                onStop={fn()}
                voice="start"
                onVoice={fn()}
                label="发送"
                disabled={true}
                busy={false}
              />
              <ComposerSendControl stop={false} onStop={fn()} label="发送" disabled={false} busy={false} />
              <ComposerSendControl stop={true} onStop={fn()} label="发送" disabled={false} busy={false} />
              <ComposerSendControl stop={false} onStop={fn()} label="发送" disabled={true} busy={false} />
            </div>
          </div>
        </div>
      </StoryAppProviders>
    </StaticI18nProvider>
  );
}

function ComposerMinimalContextShowcase() {
  useStoryMockApi();
  return (
    <StaticI18nProvider locale="zh">
      <StoryAppProviders>
        <div
          style={{
            display: "flex",
            "flex-direction": "column",
            gap: "24px",
            padding: "40px 32px",
            background: "var(--crewbot-bg-canvas)",
            "min-height": "540px",
          }}
        >
          <ConversationControllerProvider controller={createConversationController({ onTypingChange: fn() })}>
            <ScopedComposerStage
              conversationProps={makeStoryProps({
                agent: U6_MINIMAL_AGENT,
                agents: [U6_MINIMAL_AGENT],
                browserTabs: [],
                server: U6_LOCAL_SERVER,
                agentAutoApproves: undefined,
                onUpdateAgentPermissions: undefined,
                contextState: undefined,
              })}
              draftText="无附加目录、无浏览器标签、本机模式下外层托盘自动隐藏，仅留内层输入卡。"
            />
          </ConversationControllerProvider>

          <ConversationControllerProvider controller={createConversationController({ onTypingChange: fn() })}>
            <ScopedComposerStage
              conversationProps={makeStoryProps({
                agent: U6_MINIMAL_AGENT,
                agents: [U6_MINIMAL_AGENT],
                browserTabs: [],
                server: U6_LOCAL_SERVER,
                agentAutoApproves: undefined,
                onUpdateAgentPermissions: undefined,
                contextState: undefined,
              })}
            />
          </ConversationControllerProvider>
        </div>
      </StoryAppProviders>
    </StaticI18nProvider>
  );
}

function HeaderWithoutModelPickerShowcase() {
  useStoryMockApi();
  return (
    <StaticI18nProvider locale="zh">
      <StoryAppProviders>
        <div
          style={{
            display: "flex",
            "flex-direction": "column",
            "justify-content": "space-between",
            "min-height": "560px",
            background: "var(--crewbot-bg-canvas)",
          }}
        >
          <ConversationControllerProvider controller={createConversationController({ onTypingChange: fn() })}>
            <ScopedComposerStage
              showHeader
              conversationProps={makeStoryProps({
                agent: { ...U6_PRIMARY_AGENT, title: "界面重构协作者" },
                browserTabs: U6_BROWSER_TABS.slice(0, 1),
                server: U6_LOCAL_SERVER,
                agentAutoApproves: false,
              })}
              draftText="顶部栏已移除重复模型选择器，仅保留在输入框左下工具行。"
            />
          </ConversationControllerProvider>
        </div>
      </StoryAppProviders>
    </StaticI18nProvider>
  );
}

const meta = {
  title: "U6 Showcase",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const HomeCrewStage: Story = {
  render: () => <HomeCrewStageShowcase />,
};

export const ComposerFullContext: Story = {
  render: () => <ComposerFullContextShowcase />,
};

export const ComposerMinimalContext: Story = {
  render: () => <ComposerMinimalContextShowcase />,
};

export const HeaderWithoutModelPicker: Story = {
  render: () => <HeaderWithoutModelPickerShowcase />,
};
