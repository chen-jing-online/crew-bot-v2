import type { AgentFolderList, AgentStatus, AgentTemplateDetail, ClientAgentModelOption } from "@crewbot/contracts/ipc";
import { ConfirmDialog, Toaster } from "@crewbot/ui";
import type { AgentProfile } from "@crewbot/ui/data";
import {
  AgentAvatar,
  AgentDetailEditDialog,
  AgentDetailView,
  type AgentsDirectoryItem,
  AgentsDirectoryView,
} from "@crewbot/ui/features/agents/AgentAvatar";
import { AgentTemplateInstallDialog } from "@crewbot/ui/features/agents/AgentTemplateInstallDialog";
import {
  createFirstAgentDraft,
  FIRST_AGENT_SUGGESTIONS,
  type FirstAgentDraft,
  FirstAgentSetup,
} from "@crewbot/ui/features/agents/FirstAgentSetup";
import type { AgentFolderCalls } from "@crewbot/ui/features/conversation/AgentFolders";
import { AgentInstructionsView } from "@crewbot/ui/features/conversation/AgentInstructionsView";
import AgentSettingsPanel from "@crewbot/ui/features/conversation/AgentSettingsPanel";
import { createSignal } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const C4B_MODELS: ClientAgentModelOption[] = [
  {
    provider: "codex",
    id: "gpt-5.6-luna",
    name: "GPT-5.6 Luna",
    description: "日常推理与多步骤协作主模型。",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high"],
  },
  {
    provider: "codex",
    id: "gpt-5.6-mini",
    name: "GPT-5.6 Mini",
    description: "轻量快速响应模型。",
    defaultReasoningEffort: "low",
    supportedReasoningEfforts: ["low", "medium"],
  },
  {
    provider: "antigravity",
    id: "gemini-3.1-pro",
    name: "Gemini 3.1 Pro",
    description: "长文档分析与结构化规划模型。",
    defaultReasoningEffort: "high",
    supportedReasoningEfforts: ["low", "high"],
  },
];

const C4B_AGENT_STATUS: AgentStatus = {
  phase: "ready",
  cliVersion: "0.144.1",
  auth: { kind: "chatgpt", email: "member@example.com" },
  providers: [
    { id: "codex", state: "available", version: "0.144.1", message: null, email: "member@example.com" },
    { id: "antigravity", state: "available", version: "1.4.0", message: null, email: "member@example.com" },
  ],
  capabilities: { chat: "ready", browser: "ready", computerUse: "ready" },
  message: null,
  fullAccess: true,
};

const C4B_DIRECTORY_ITEMS: AgentsDirectoryItem[] = [
  {
    id: "chief",
    name: "总控助手",
    title: "项目协调与每日节奏规划",
    description: "整理会议纪要、跟踪里程碑并推动跨模块协作。",
    avatarSeed: "chief:expr:smile",
    avatarUrl: null,
    updatedAtMs: 1_755_600_000_000,
    updatedLabel: "刚刚",
    working: true,
    pinned: true,
    hidden: false,
  },
  {
    id: "research",
    name: "调研助手",
    title: "一手资料检索与结构化综述",
    description: "沉淀产品对比、竞品报告与事实核查记录。",
    avatarSeed: "research:expr:glasses",
    avatarUrl: null,
    updatedAtMs: 1_755_590_000_000,
    updatedLabel: "12 分钟前",
    working: false,
    pinned: true,
    hidden: false,
  },
  {
    id: "writer",
    name: "写作搭档",
    title: "长文润色与版本发布说明",
    description: "按统一语气起草版本公告、设计说明和团队周报。",
    avatarSeed: "writer:expr:wink",
    avatarUrl: null,
    updatedAtMs: 1_755_560_000_000,
    updatedLabel: "2 小时前",
    working: false,
    pinned: false,
    hidden: false,
  },
  {
    id: "ops",
    name: "巡检助手",
    title: "日志巡检与定时任务汇总",
    description: "每日检查任务运行状态，标记失败步骤与重试建议。",
    avatarSeed: "ops:expr:robot",
    avatarUrl: null,
    updatedAtMs: 1_755_500_000_000,
    updatedLabel: "昨天",
    working: false,
    pinned: false,
    hidden: false,
  },
  {
    id: "design",
    name: "设计走查",
    title: "界面一致性与令牌检查",
    description: "对照深浅两套设计令牌与字号体系审核交互细节。",
    avatarSeed: "design:expr:star",
    avatarUrl: null,
    updatedAtMs: 1_755_430_000_000,
    updatedLabel: "2 天前",
    working: false,
    pinned: false,
    hidden: false,
  },
  {
    id: "qa",
    name: "测试助手",
    title: "回归用例与异常复现",
    description: "按清单核对边界状态、无障碍属性与门禁结果。",
    avatarSeed: "qa:expr:monocle",
    avatarUrl: null,
    updatedAtMs: 1_755_350_000_000,
    updatedLabel: "3 天前",
    working: false,
    pinned: false,
    hidden: false,
  },
  {
    id: "archive-notes",
    name: "季度复盘归档",
    title: "上季度汇报资料梳理",
    description: "阶段性专项归档助手，需要时可恢复到主列表。",
    avatarSeed: "archive-notes:expr:sleep",
    avatarUrl: null,
    updatedAtMs: 1_755_100_000_000,
    updatedLabel: "上周",
    working: false,
    pinned: false,
    hidden: true,
  },
  {
    id: "archive-draft",
    name: "旧版文案草稿箱",
    title: "历史宣传页文案模板",
    description: "已隐藏的草稿整理助手，随时可重新启用。",
    avatarSeed: "archive-draft:expr:meh",
    avatarUrl: null,
    updatedAtMs: 1_755_000_000_000,
    updatedLabel: "两周前",
    working: false,
    pinned: false,
    hidden: true,
  },
];

const C4B_AGENT_PROFILE: AgentProfile = {
  id: "research",
  provider: "codex",
  name: "调研助手",
  title: "一手资料检索与结构化综述",
  description: "面向产品与工程决策整理事实摘要，优先核查原始资料并输出可执行清单。",
  notifications: true,
  model: "gpt-5.6-luna",
  reasoningEffort: "medium",
  access: "workspace",
  computerUse: true,
  allowAutomation: false,
  allowNewChat: true,
  quickAcknowledgement: false,
  busyMessageMode: "queue",
  chatColor: "#3b82f6",
  threadId: "thread-research-main",
  workspacePath: "/workspace/crewbot/agents/research",
  preview: "已完成本轮资料汇总与要点核查。",
  updatedAt: "2026-08-19T10:00:00.000Z",
  time: "12 分钟前",
  avatarSeed: "research:expr:glasses",
  avatarHue: null,
  avatarUrl: null,
};

const C4B_FOLDERS: AgentFolderList = {
  workspace: "/workspace/crewbot/agents/research",
  shared: "/workspace/crewbot/shared",
  folders: [{ path: "/workspace/docs/briefs", found: true }],
  excluded: ["/workspace/docs/briefs/private"],
};

function showcaseFolders(): AgentFolderCalls {
  const unchanged = async () => ({ outcome: "cancelled", list: C4B_FOLDERS }) as const;
  return {
    list: async () => C4B_FOLDERS,
    choose: unchanged,
    add: unchanged,
    remove: unchanged,
    drop: unchanged,
    exclude: unchanged,
    addExclusion: unchanged,
    include: unchanged,
  };
}

const C4B_TEMPLATE_DETAIL: AgentTemplateDetail = {
  id: "tpl-research-brief",
  creatorName: "工作区成员",
  name: "结构化调研助手",
  title: "把零散资料压缩为可验证的三段式结论",
  description:
    "## 工作方式\n\n- 先列出已验证的一手证据与来源路径\n- 用简明对比表总结备选方案的取舍\n- 明确标出仍待确认的假设",
  avatarSeed: "template-brief:expr:glasses",
  avatarHue: 0,
  avatarUrl: null,
  updatedAt: "2026-08-19T10:00:00.000Z",
  skills: [
    {
      kind: "embedded",
      slug: "evidence-matrix",
      name: "evidence-matrix",
      markdown: "# Evidence Matrix\n\n1. Check primary sources first.\n2. Record version and date.\n",
    },
    {
      kind: "marketplace",
      skillId: "skill-summary",
      versionId: "skill-summary-v2",
      slug: "executive-brief",
      name: "结构化简报",
      version: 2,
    },
  ],
  routines: [
    {
      name: "weekly-digest",
      instruction: "每周五上午整理本周新增资料与待核实问题。",
      active: true,
      schedule: { kind: "weekly", weekday: 5, time: "09:30" },
    },
  ],
};

function DirectoryCanvas(props: { tab?: "active" | "hidden" }) {
  return (
    <AgentsDirectoryView
      items={C4B_DIRECTORY_ITEMS}
      initialTab={props.tab ?? "active"}
      onSelectAgent={fn()}
      onNewAgent={fn()}
      onTogglePin={fn()}
      onUnhide={fn()}
    />
  );
}

function DetailCanvas() {
  return (
    <AgentDetailView
      agent={C4B_AGENT_PROFILE}
      threads={[
        { id: "t-1", title: "深浅色设计规范对比与验收要点", updatedLabel: "12 分钟前", active: true },
        { id: "t-2", title: "多语言 15 语种键名审计汇总", updatedLabel: "昨天" },
        { id: "t-3", title: "季度版本发布前检查清单梳理", updatedLabel: "3 天前" },
      ]}
      cards={{
        instructions: "优先输出结论和核查依据，不确定项单独列出。",
        memories: "已记录 6 条记忆",
        files: "共 4 个工作区条目",
        skills: "已启用 3 项技能",
        routines: "2 个定时任务",
      }}
      onBack={fn()}
      onOpenSettings={fn()}
      onStartChat={fn(async () => undefined)}
      onOpenThread={fn()}
      onEditCard={fn()}
    />
  );
}

const meta = {
  title: "Agents/C4bShowcase",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const DirectoryActive: Story = {
  render: () => <DirectoryCanvas tab="active" />,
};

export const DirectoryHidden: Story = {
  render: () => <DirectoryCanvas tab="hidden" />,
};

export const DetailOverview: Story = {
  render: () => <DetailCanvas />,
};

export const DetailEditDialog: Story = {
  render: () => (
    <>
      <DetailCanvas />
      <AgentDetailEditDialog open={true} onOpenChange={fn()} title="指令" wide={true} hideHeader={true}>
        <AgentInstructionsView
          agentId={C4B_AGENT_PROFILE.id}
          folder={C4B_AGENT_PROFILE.workspacePath}
          working={false}
          calls={{
            read: async () => ({
              fileName: "AGENTS.md",
              text: "## 行为准则\n\n- 先输出核心结论，再列出已核对的源码与文件依据。\n- 不捏造未读取的字段或测试结果。\n- 所有面向用户的列表按既定顺序整理。",
              exists: true,
            }),
            save: async (_agentId, text) => ({
              fileName: "AGENTS.md",
              text,
              exists: true,
            }),
            watch: () => () => {},
            openLink: fn(),
          }}
          onBack={fn()}
          onClose={fn()}
        />
      </AgentDetailEditDialog>
    </>
  ),
};

export const NewAgentModal: Story = {
  render: () => {
    const base = createFirstAgentDraft(() => 1);
    const [draft, setDraft] = createSignal<FirstAgentDraft>({
      ...base,
      name: "行程规划助手",
      purpose: "整理每日日程优先级、出行方案对比和关键时间节点提醒。",
      avatarSeed: "planner:expr:happy",
      provider: "codex",
      model: "gpt-5.6-luna",
    });
    return (
      <>
        <DirectoryCanvas tab="active" />
        <FirstAgentSetup
          value={draft()}
          suggestions={FIRST_AGENT_SUGGESTIONS}
          mode="additional"
          modelOptions={C4B_MODELS}
          agentStatus={C4B_AGENT_STATUS}
          onChange={(next) => setDraft(next)}
          onSubmit={fn()}
          onCancel={fn()}
        />
      </>
    );
  },
};

export const AgentSettingsGeneral: Story = {
  render: () => (
    <>
      <DetailCanvas />
      <AgentSettingsPanel
        agent={C4B_AGENT_PROFILE}
        runtimeSettings={{
          provider: "codex",
          model: C4B_AGENT_PROFILE.model,
          reasoningEffort: C4B_AGENT_PROFILE.reasoningEffort,
        }}
        agentStatus={C4B_AGENT_STATUS}
        modelOptions={C4B_MODELS}
        working={false}
        autoApprove={true}
        initialSection="general"
        folders={showcaseFolders()}
        backupModelsEditable={true}
        computerUseEditable={true}
        automationEditable={true}
        busyMessageModeEditable={true}
        newChatEditable={true}
        quickAcknowledgementEditable={true}
        notificationLevel={{ current: null, serverLevel: "needs-me", onOpen: fn() }}
        defaultBusyMessageMode="queue"
        onUpdatePermissions={fn(async () => undefined)}
        onClose={fn()}
        onUpdateAgent={fn(async () => undefined)}
        onUpdateRuntimeSettings={fn(async () => true)}
        onSetAgentAvatar={fn(async () => undefined)}
        onStartNewChat={fn(async () => undefined)}
        onDeleteHistory={fn(async () => undefined)}
      />
    </>
  ),
};

export const AgentSettingsSubpages: Story = {
  render: () => (
    <>
      <DetailCanvas />
      <AgentSettingsPanel
        agent={C4B_AGENT_PROFILE}
        runtimeSettings={{
          provider: "codex",
          model: C4B_AGENT_PROFILE.model,
          reasoningEffort: C4B_AGENT_PROFILE.reasoningEffort,
        }}
        agentStatus={C4B_AGENT_STATUS}
        modelOptions={C4B_MODELS}
        working={false}
        autoApprove={true}
        initialSection="advanced"
        folders={showcaseFolders()}
        backupModelsEditable={true}
        computerUseEditable={true}
        automationEditable={true}
        busyMessageModeEditable={true}
        newChatEditable={true}
        quickAcknowledgementEditable={true}
        defaultBusyMessageMode="queue"
        onUpdatePermissions={fn(async () => undefined)}
        onClose={fn()}
        onUpdateAgent={fn(async () => undefined)}
        onUpdateRuntimeSettings={fn(async () => true)}
        onSetAgentAvatar={fn(async () => undefined)}
        onStartNewChat={fn(async () => undefined)}
        onDeleteHistory={fn(async () => undefined)}
      />
    </>
  ),
};

export const TemplateInstall: Story = {
  render: () => (
    <>
      <DirectoryCanvas tab="active" />
      <Toaster />
      <AgentTemplateInstallDialog
        open={true}
        onOpenChange={fn()}
        detail={C4B_TEMPLATE_DETAIL}
        loading={false}
        onInstall={fn(async () => undefined)}
        onOpenLink={fn()}
      />
    </>
  ),
};

export const ConfirmDialogs: Story = {
  render: () => (
    <>
      <DetailCanvas />
      <ConfirmDialog
        open={true}
        tone="destructive"
        initialFocus="cancel"
        media={<AgentAvatar agent={C4B_AGENT_PROFILE} class="confirm-dialog-avatar" />}
        title={`删除与 ${C4B_AGENT_PROFILE.name} 的对话历史记录？`}
        description="此对话的所有消息和文件都会从 crewbot 中删除，智能体也会忘记它们。此操作无法撤销。侧边线程、指令、模型、工具、记忆、工作区和浏览器不会改变。"
        confirmLabel="删除历史记录"
        pendingLabel="正在删除…"
        cancelLabel="取消"
        onConfirm={fn(async () => undefined)}
        onCancel={fn()}
      />
    </>
  ),
};
