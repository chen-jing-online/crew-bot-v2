import type { ConnectorQrState } from "@crewbot/contracts/ipc";
import {
  type ChannelQrOnboarding,
  DingTalkConnectDialog,
  FeishuConnectDialog,
  QQConnectDialog,
  WeComConnectDialog,
} from "@crewbot/ui/features/connectors/ConnectorDetailPanel";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { STORY_AGENT_SUMMARIES } from "./fixtures";

const AGENTS = STORY_AGENT_SUMMARIES.map((agent) => ({ id: agent.id }));

function makeQrOnboarding(state: ConnectorQrState): ChannelQrOnboarding {
  return {
    state,
    onStart: fn(),
    onCancel: fn(),
  };
}

const DINGTALK_WAITING: ConnectorQrState = {
  sessionId: "story-dingtalk-001",
  platform: "dingtalk",
  status: "waiting",
  qrUrl: "https://example.com/dingtalk/app-registration?code=DEMO-DING-001",
  userCode: "DING-2026-8421",
  expiresAt: Date.now() + 60 * 60_000,
  workspaceId: null,
  error: null,
};

const FEISHU_WAITING: ConnectorQrState = {
  sessionId: "story-feishu-001",
  platform: "feishu",
  status: "waiting",
  qrUrl: "https://example.com/feishu/app-registration?code=DEMO-FEISHU-001",
  userCode: "LARK-9042-7315",
  expiresAt: Date.now() + 10 * 60_000,
  workspaceId: null,
  error: null,
};

const WECOM_WAITING: ConnectorQrState = {
  sessionId: "story-wecom-001",
  platform: "wecom",
  status: "waiting",
  qrUrl: "https://example.com/wecom/ai-bot-auth?scode=DEMO-WECOM-001",
  userCode: null,
  expiresAt: Date.now() + 5 * 60_000,
  workspaceId: null,
  error: null,
};

const QQ_WAITING: ConnectorQrState = {
  sessionId: "story-qq-001",
  platform: "qq",
  status: "waiting",
  qrUrl: "https://example.com/qqbot/connect?task_id=DEMO-QQ-001&_wv=2",
  userCode: null,
  expiresAt: Date.now() + 5 * 60_000,
  workspaceId: null,
  error: null,
};

const meta = {
  title: "Settings/ConnectorQrOnboarding",
  component: DingTalkConnectDialog,
  parameters: { layout: "padded", a11y: { test: "error" } },
} satisfies Meta<typeof DingTalkConnectDialog>;

export default meta;
type DingTalkStory = StoryObj<typeof DingTalkConnectDialog>;
type FeishuStory = StoryObj<typeof FeishuConnectDialog>;
type WeComStory = StoryObj<typeof WeComConnectDialog>;
type QQStory = StoryObj<typeof QQConnectDialog>;

const sharedHandlers = {
  open: true,
  start: "app" as const,
  connections: [],
  agents: AGENTS,
  busy: false,
  onConnectApp: fn(async () => true),
  onAddOrchestrator: fn(),
  onOpenConsole: fn(),
  onClose: fn(),
};

/** DingTalk QR waiting state with 3-step guide, white QR card, user code + copy, and mode switch. */
export const DingTalkQrWaiting: DingTalkStory = {
  render: (args) => <DingTalkConnectDialog {...args} />,
  args: {
    ...sharedHandlers,
    qrOnboarding: makeQrOnboarding(DINGTALK_WAITING),
  },
};

/** Feishu QR waiting state with China (Feishu) / Global (Lark) region switch and user code. */
export const FeishuQrWaiting: FeishuStory = {
  render: (args) => <FeishuConnectDialog {...args} />,
  args: {
    ...sharedHandlers,
    qrOnboarding: makeQrOnboarding(FEISHU_WAITING),
  },
};

/** WeCom QR waiting state (ideal for verifying high-contrast white QR card in dark mode). */
export const WeComQrWaiting: WeComStory = {
  render: (args) => <WeComConnectDialog {...args} />,
  args: {
    ...sharedHandlers,
    qrOnboarding: makeQrOnboarding(WECOM_WAITING),
  },
};

/** QQ QR waiting state with generated bind task link. */
export const QQQrWaiting: QQStory = {
  render: (args) => <QQConnectDialog {...args} />,
  args: {
    ...sharedHandlers,
    qrOnboarding: makeQrOnboarding(QQ_WAITING),
  },
};

/** Manual credential entry fallback with the top dual mode switch active on Manual. */
export const ManualFallback: DingTalkStory = {
  render: (args) => <DingTalkConnectDialog {...args} />,
  args: {
    ...sharedHandlers,
    initialMode: "manual",
    qrOnboarding: makeQrOnboarding(DINGTALK_WAITING),
  },
};

/** Expired QR code state offering Regenerate and quick switch to manual setup. */
export const QrExpired: DingTalkStory = {
  render: (args) => <DingTalkConnectDialog {...args} />,
  args: {
    ...sharedHandlers,
    qrOnboarding: makeQrOnboarding({
      ...DINGTALK_WAITING,
      status: "expired",
      qrUrl: null,
      userCode: null,
    }),
  },
};

/** Failed QR onboarding state with error alert, Regenerate, and Manual fallback. */
export const QrFailed: FeishuStory = {
  render: (args) => <FeishuConnectDialog {...args} />,
  args: {
    ...sharedHandlers,
    qrOnboarding: makeQrOnboarding({
      ...FEISHU_WAITING,
      status: "failed",
      qrUrl: null,
      userCode: null,
      error: "Authorization was denied on the mobile app.",
    }),
  },
};
