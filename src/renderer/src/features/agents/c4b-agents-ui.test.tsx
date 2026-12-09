import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AgentFolderList, UpdateAgentInput } from "@crewbot/contracts/ipc";
import type { AgentProfile } from "@crewbot/ui/data";
import {
  AGENT_DETAIL_CARD_KINDS,
  AgentDetailView,
  type AgentsDirectoryItem,
  AgentsDirectoryView,
  filterAndSortDirectoryAgents,
} from "@crewbot/ui/features/agents/AgentAvatar";
import {
  createFirstAgentDraft,
  FIRST_AGENT_SUGGESTIONS,
  type FirstAgentDraft,
  FirstAgentSetup,
} from "@crewbot/ui/features/agents/FirstAgentSetup";
import AgentSettingsPanel from "@crewbot/ui/features/conversation/AgentSettingsPanel";
import { fireEvent, screen } from "@solidjs/testing-library";
import type { JSX } from "@solidjs/web";
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_MODELS, storyRuntimeSettings } from "../../preview/fixtures";

async function settle(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    const dispose = cleanups.pop();
    dispose?.();
  }
  document.body.innerHTML = "";
});

function mountUi(factory: () => JSX.Element): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(() => <StaticI18nProvider locale="zh">{factory()}</StaticI18nProvider>, host);
  cleanups.push(() => {
    dispose();
    host.remove();
  });
  return host;
}

const DIRECTORY_ITEMS: readonly AgentsDirectoryItem[] = [
  {
    id: "chief",
    name: "B 总控助手",
    title: "项目协调",
    description: "梳理每日任务与跨团队进展",
    avatarSeed: "chief:expr:smile",
    avatarUrl: null,
    updatedAtMs: 300,
    updatedLabel: "刚刚",
    working: false,
    pinned: true,
    hidden: false,
  },
  {
    id: "research",
    name: "C 调研助手",
    title: "资料检索",
    description: "核对文档并整理调研摘要",
    avatarSeed: "research:expr:glasses",
    avatarUrl: null,
    updatedAtMs: 500,
    updatedLabel: "5 分钟前",
    working: true,
    pinned: false,
    hidden: false,
  },
  {
    id: "alpha",
    name: "A Alpha 助手",
    title: "代码审查",
    description: "检查提交记录与测试覆盖",
    avatarSeed: "alpha:expr:wink",
    avatarUrl: null,
    updatedAtMs: 200,
    updatedLabel: "1 小时前",
    working: false,
    pinned: false,
    hidden: false,
  },
  {
    id: "legacy",
    name: "Z 归档助手",
    title: "旧版归档",
    description: "已隐藏的备份助手",
    avatarSeed: "legacy:expr:sleep",
    avatarUrl: null,
    updatedAtMs: 100,
    updatedLabel: "昨天",
    working: false,
    pinned: false,
    hidden: true,
  },
];

describe("C-4b AgentsDirectoryView & AgentDetailView", () => {
  it("switches active/hidden tabs, filters search, sorts items, isolates pin/unhide actions, and enters detail cards", async () => {
    const selected: string[] = [];
    const toggledPins: string[] = [];
    const unhidden: string[] = [];
    const backCalls: number[] = [];
    const settingsCalls: number[] = [];
    const sentMessages: string[] = [];
    const editedCards: string[] = [];

    expect(
      filterAndSortDirectoryAgents(DIRECTORY_ITEMS, { tab: "active", query: "", sort: "recent" }).map(
        (item) => item.id,
      ),
    ).toEqual(["research", "chief", "alpha"]);
    expect(
      filterAndSortDirectoryAgents(DIRECTORY_ITEMS, { tab: "active", query: "", sort: "name" }).map((item) => item.id),
    ).toEqual(["alpha", "chief", "research"]);
    expect(
      filterAndSortDirectoryAgents(DIRECTORY_ITEMS, { tab: "active", query: "", sort: "pinned" }).map(
        (item) => item.id,
      ),
    ).toEqual(["chief", "research", "alpha"]);

    mountUi(() => (
      <AgentsDirectoryView
        items={DIRECTORY_ITEMS}
        onSelectAgent={(id) => selected.push(id)}
        onNewAgent={() => {}}
        onTogglePin={(id) => toggledPins.push(id)}
        onUnhide={(id) => unhidden.push(id)}
      />
    ));
    await settle();

    // Active tab shows active agents and omits hidden agents.
    expect(screen.getByText("B 总控助手")).toBeTruthy();
    expect(screen.queryByText("Z 归档助手")).toBeNull();

    // Pin button click must stay isolated from card selection.
    screen.getByRole("button", { name: "取消置顶" }).click();
    await settle();
    expect(toggledPins).toEqual(["chief"]);
    expect(selected).toEqual([]);

    // Switch to Hidden tab and click Unhide.
    screen.getByRole("tab", { name: "已隐藏" }).click();
    await settle();
    expect(screen.getByText("Z 归档助手")).toBeTruthy();
    screen.getByRole("button", { name: "取消隐藏" }).click();
    await settle();
    expect(unhidden).toEqual(["legacy"]);
    expect(selected).toEqual([]);

    // Switch back to Active tab, open search, verify empty search state, clear search.
    screen.getByRole("tab", { name: "我的助手" }).click();
    await settle();
    screen.getByRole("button", { name: "搜索助手" }).click();
    await settle();
    const searchInput = screen.getByRole("textbox", { name: "搜索助手" });
    fireEvent.input(searchInput, { target: { value: "不存在的关键词" } });
    await settle();
    expect(screen.getByText("没有匹配的助手")).toBeTruthy();

    screen.getByRole("button", { name: "清空搜索" }).click();
    await settle();
    expect(screen.getByText("C 调研助手")).toBeTruthy();

    // Open card body to enter detail.
    screen.getByRole("button", { name: /C 调研助手/ }).click();
    await settle();
    expect(selected).toEqual(["research"]);

    // Verify AgentDetailView renders 5 cards in C13, C11, C15, C12, C14 order + quick composer + navigation.
    expect(AGENT_DETAIL_CARD_KINDS).toEqual(["instructions", "memories", "files", "skills", "routines"]);
    mountUi(() => (
      <AgentDetailView
        agent={{
          id: "research",
          name: "调研助手",
          title: "资料检索",
          description: "核对文档并整理调研摘要",
          avatarSeed: "research:expr:glasses",
          avatarUrl: null,
        }}
        threads={[{ id: "thread-1", title: "竞品结构分析", updatedLabel: "昨天" }]}
        cards={{
          instructions: "先给出明确结论，再列依据。",
          memories: "已记录 2 条记忆",
          files: "共 4 个工作区条目",
          skills: "已启用 3 项技能",
          routines: "1 个定时任务",
        }}
        onBack={() => backCalls.push(1)}
        onOpenSettings={() => settingsCalls.push(1)}
        onStartChat={(msg) => {
          sentMessages.push(msg);
        }}
        onOpenThread={() => {}}
        onEditCard={(card) => editedCards.push(card)}
      />
    ));
    await settle();

    const cardHeadings = screen.getAllByRole("heading", { level: 2 }).map((el) => el.textContent);
    expect(cardHeadings).toContain("指令");
    expect(cardHeadings.slice(-5)).toEqual(["指令", "记忆", "文件", "技能", "定时任务"]);

    const composer = screen.getByRole("textbox", { name: "向 调研助手 发起新对话…" });
    fireEvent.input(composer, { target: { value: "整理本周进展" } });
    await settle();
    screen.getByRole("button", { name: "发送消息" }).click();
    await settle();
    expect(sentMessages).toEqual(["整理本周进展"]);

    screen.getAllByRole("button", { name: "编辑" })[0]?.click();
    expect(editedCards).toEqual(["instructions"]);

    screen.getByRole("button", { name: "设置" }).click();
    expect(settingsCalls).toEqual([1]);

    screen.getByRole("button", { name: "所有助手" }).click();
    expect(backCalls).toEqual([1]);
  });
});

describe("C-4b FirstAgentSetup modal", () => {
  it("expands template drawer, populates draft fields, and submits without mutating FirstAgentDraft shape", async () => {
    const submitted: FirstAgentDraft[] = [];

    function Harness() {
      const [draft, setDraft] = createSignal<FirstAgentDraft>(createFirstAgentDraft(() => 0));
      return (
        <FirstAgentSetup
          value={draft()}
          suggestions={FIRST_AGENT_SUGGESTIONS}
          mode="additional"
          modelOptions={STORY_MODELS}
          agentStatus={STORY_AGENT_STATUS}
          onChange={(next) => setDraft(next)}
          onSubmit={(next) => {
            submitted.push(next);
          }}
          onCancel={() => {}}
        />
      );
    }

    mountUi(() => <Harness />);
    await settle();

    const toggle = screen.getByRole("button", { name: /从模板开始/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    toggle.click();
    await settle();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    const secondSuggestion = screen.getByRole("button", { name: /行程规划师/ });
    secondSuggestion.click();
    await settle();

    screen.getByRole("button", { name: "创建" }).click();
    await settle();

    expect(submitted).toHaveLength(1);
    expect(submitted[0]?.name).toBe("行程规划师");
    expect(submitted[0]?.suggestionId).toBe(FIRST_AGENT_SUGGESTIONS[1]?.id);
    expect(submitted[0]?.provider).toBeTruthy();
    expect(submitted[0]?.model).toBeTruthy();
  });

  it("enforces equal-height left-aligned template card layout and 2-line description clamping in first-agent-setup.css", () => {
    const css = readFileSync(resolve(process.cwd(), "packages/ui/src/features/agents/first-agent-setup.css"), "utf8");

    const listItemBlock = /\.new-agent-template-list\s*>\s*li\s*\{([^}]*)\}/u.exec(css)?.[1] ?? "";
    expect(listItemBlock).toContain("display: flex;");
    expect(listItemBlock).toContain("min-width: 0;");

    const cardBlock = /\.ui-button\.new-agent-template-item\s*\{([^}]*)\}/u.exec(css)?.[1] ?? "";
    expect(cardBlock).toContain("height: auto;");
    expect(cardBlock).toContain("min-height: 68px;");
    expect(cardBlock).toContain("justify-content: flex-start;");
    expect(cardBlock).toContain("white-space: normal;");
    expect(cardBlock).toContain("padding: var(--crewbot-space-3);");
    expect(cardBlock).toContain("line-height: var(--crewbot-leading-md);");

    const selectedBlock =
      /\.ui-button\.new-agent-template-item\[aria-pressed="true"\]\s*\{([^}]*)\}/u.exec(css)?.[1] ?? "";
    expect(selectedBlock).toContain("border-color: var(--crewbot-accent);");
    expect(selectedBlock).toContain("background: var(--crewbot-bg-selected);");

    const focusBlock = /\.ui-button\.new-agent-template-item:focus-visible\s*\{([^}]*)\}/u.exec(css)?.[1] ?? "";
    expect(focusBlock).toContain("outline: var(--crewbot-focus-outline);");

    const smallBlock = /\.new-agent-template-copy small\s*\{([^}]*)\}/u.exec(css)?.[1] ?? "";
    expect(smallBlock).toContain("line-height: var(--crewbot-leading-sm);");
    expect(smallBlock).toContain("-webkit-line-clamp: 2;");
    expect(smallBlock).toContain("white-space: normal;");
  });

  it("opens the flat BloubBot avatar picker from the Edit avatar button and updates shape, eyes, and color", async () => {
    const onCancel = vi.fn();
    let latestDraft: FirstAgentDraft | undefined;

    function Harness() {
      const [draft, setDraft] = createSignal<FirstAgentDraft>(createFirstAgentDraft(() => 0));
      latestDraft = draft();
      return (
        <FirstAgentSetup
          value={draft()}
          suggestions={FIRST_AGENT_SUGGESTIONS}
          mode="additional"
          modelOptions={STORY_MODELS}
          agentStatus={STORY_AGENT_STATUS}
          onChange={(next) => {
            latestDraft = next;
            setDraft(next);
          }}
          onSubmit={() => {}}
          onCancel={onCancel}
        />
      );
    }

    mountUi(() => <Harness />);
    await settle();

    const editButtons = screen.getAllByRole("button", { name: "编辑助手头像" });
    expect(editButtons).toHaveLength(2);
    const editAvatarButton = editButtons[1];
    if (!editAvatarButton) throw new Error("Expected secondary edit avatar button");
    await fireEvent.click(editAvatarButton);
    await settle();

    expect(screen.queryByText("毛绒")).toBeNull();
    expect(screen.queryByText("Plush")).toBeNull();
    const shapeChoice = screen.getByRole("button", { name: "形状 2" });
    const eyesChoice = screen.getByRole("button", { name: "眼睛 3" });
    const redChoice = screen.getByRole("button", { name: "红色 头像颜色" });
    expect(shapeChoice).toBeInTheDocument();
    expect(eyesChoice).toBeInTheDocument();
    expect(redChoice).toBeInTheDocument();

    await fireEvent.click(shapeChoice);
    await settle();
    await fireEvent.click(eyesChoice);
    await settle();
    await fireEvent.click(redChoice);
    await settle();

    expect(latestDraft?.avatarSeed).toMatch(/^first-bot:flat:\d+$/);
    expect(latestDraft?.avatarHue).toBe(0);
    expect(latestDraft?.avatarColor).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "新建助手" })).toBeInTheDocument();
  });
});

describe("C-4b AgentSettingsPanel D0 & legacy chatColor compatibility", () => {
  it("renders 6 left nav sections, omits AgentChatColorRow, and loads/saves agent carrying legacy chatColor cleanly", async () => {
    type AgentPatch = Omit<UpdateAgentInput, "agentId">;
    const updateCalls: Array<{ agentId: string; updates: AgentPatch }> = [];
    const sampleFolders: AgentFolderList = {
      workspace: "/tmp/ws",
      shared: "/tmp/shared",
      folders: [],
      excluded: [],
    };
    const cancelledFolders = async () => ({ outcome: "cancelled" as const, list: sampleFolders });
    const folderCalls = {
      list: async () => sampleFolders,
      choose: cancelledFolders,
      add: cancelledFolders,
      remove: cancelledFolders,
      drop: cancelledFolders,
      exclude: cancelledFolders,
      addExclusion: cancelledFolders,
      include: cancelledFolders,
    };

    const legacyAgent: AgentProfile = {
      ...STORY_AGENT,
      chatColor: "#3b82f6",
    };

    const onUpdateAgent = vi.fn(async (agentId: string, updates: AgentPatch) => {
      updateCalls.push({ agentId, updates });
    });

    mountUi(() => (
      <AgentSettingsPanel
        agent={legacyAgent}
        runtimeSettings={storyRuntimeSettings(legacyAgent)}
        agentStatus={STORY_AGENT_STATUS}
        modelOptions={STORY_MODELS}
        working={false}
        autoApprove={true}
        computerUseEditable={true}
        backupModelsEditable={true}
        folders={folderCalls}
        onClose={() => {}}
        onUpdateAgent={onUpdateAgent}
        onUpdateRuntimeSettings={async () => true}
        onSetAgentAvatar={async () => {}}
        onStartNewChat={async () => {}}
        onDeleteHistory={async () => {}}
      />
    ));
    await settle();

    // All 6 left navigation buttons are rendered inside the navigation landmark.
    const nav = screen.getByRole("navigation", { name: "助手设置" });
    const navLabels = [...nav.querySelectorAll("button")].map((el) => el.textContent?.trim());
    expect(navLabels).toEqual(["基本信息", "模型", "权限", "文件夹", "备用模型", "高级"]);

    // AgentChatColorRow is completely removed from AgentSettingsPanel.
    expect(screen.queryByText("聊天颜色")).toBeNull();
    expect(screen.queryByText("Chat color")).toBeNull();

    // Update name while agent still holds legacy `chatColor` and verify save succeeds without error.
    const nameInput = screen.getByRole("textbox", { name: "助手名称" });
    fireEvent.input(nameInput, { target: { value: "总控助手 V2" } });
    fireEvent.blur(nameInput);
    await settle();

    // Switch through all nav sections including Permissions and toggle Computer Use.
    screen.getByRole("button", { name: "模型" }).click();
    await settle();
    expect(screen.getByRole("heading", { name: "模型", level: 2 })).toBeTruthy();

    screen.getByRole("button", { name: "权限" }).click();
    await settle();
    expect(screen.getByRole("heading", { name: "权限", level: 2 })).toBeTruthy();
    screen.getByRole("switch", { name: "Computer Use" }).click();
    await settle();

    screen.getByRole("button", { name: "文件夹" }).click();
    await settle();
    expect(screen.getByRole("heading", { name: "文件夹", level: 2 })).toBeTruthy();

    screen.getByRole("button", { name: "备用模型" }).click();
    await settle();
    expect(screen.getByRole("heading", { name: "备用模型", level: 2 })).toBeTruthy();

    screen.getByRole("button", { name: "高级" }).click();
    await settle();
    expect(screen.getByRole("heading", { name: "高级", level: 2 })).toBeTruthy();

    expect(onUpdateAgent).toHaveBeenCalled();
    expect(updateCalls.some((call) => call.agentId === legacyAgent.id)).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens the avatar editor popover in AgentSettingsPanel, selects shape/eyes/color with zero plush options, and keeps the edit dialog open", async () => {
    const onClose = vi.fn();
    const onUpdateAgent = vi.fn(async () => undefined);
    const sampleFolders: AgentFolderList = {
      workspace: "/tmp/ws",
      shared: "/tmp/shared",
      folders: [],
      excluded: [],
    };
    const cancelledFolders = async () => ({ outcome: "cancelled" as const, list: sampleFolders });
    const folderCalls = {
      list: async () => sampleFolders,
      choose: cancelledFolders,
      add: cancelledFolders,
      remove: cancelledFolders,
      drop: cancelledFolders,
      exclude: cancelledFolders,
      addExclusion: cancelledFolders,
      include: cancelledFolders,
    };

    mountUi(() => (
      <AgentSettingsPanel
        agent={STORY_AGENT}
        runtimeSettings={storyRuntimeSettings(STORY_AGENT)}
        agentStatus={STORY_AGENT_STATUS}
        modelOptions={STORY_MODELS}
        working={false}
        autoApprove={true}
        computerUseEditable={true}
        backupModelsEditable={true}
        folders={folderCalls}
        onClose={onClose}
        onUpdateAgent={onUpdateAgent}
        onUpdateRuntimeSettings={async () => true}
        onSetAgentAvatar={async () => {}}
        onStartNewChat={async () => {}}
        onDeleteHistory={async () => {}}
      />
    ));
    await settle();

    const editButtons = screen.getAllByRole("button", { name: "编辑助手头像" });
    expect(editButtons).toHaveLength(2);
    const editAvatarButton = editButtons[1];
    if (!editAvatarButton) throw new Error("Expected secondary edit avatar button");
    await fireEvent.click(editAvatarButton);
    await settle();

    expect(screen.getByRole("button", { name: /上传图片/ })).toBeInTheDocument();
    expect(screen.queryByText("毛绒")).toBeNull();
    expect(screen.queryByText("Plush")).toBeNull();

    const shapeChoice = screen.getByRole("button", { name: "形状 2" });
    await fireEvent.pointerDown(shapeChoice, { button: 0, pointerType: "mouse" });
    await fireEvent.click(shapeChoice);
    await settle();

    const redChoice = screen.getByRole("button", { name: "红色 头像颜色" });
    await fireEvent.pointerDown(redChoice, { button: 0, pointerType: "mouse" });
    await fireEvent.click(redChoice);
    await settle();

    expect(onUpdateAgent).toHaveBeenCalledWith(
      STORY_AGENT.id,
      expect.objectContaining({ avatarSeed: expect.stringMatching(/:flat:\d+$/) }),
    );
    expect(onUpdateAgent).toHaveBeenCalledWith(STORY_AGENT.id, { avatarHue: 0, avatarColor: null });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: `${STORY_AGENT.name} · 设置` })).toBeInTheDocument();
  });

  it("opens ProviderModelPicker in a portal with anchor-width class inside AgentSettingsPanel without closing the settings dialog", async () => {
    const onClose = vi.fn();
    const onUpdateRuntimeSettings = vi.fn(async () => true);
    const sampleFolders: AgentFolderList = {
      workspace: "/tmp/ws",
      shared: "/tmp/shared",
      folders: [],
      excluded: [],
    };
    const cancelledFolders = async () => ({ outcome: "cancelled" as const, list: sampleFolders });
    const folderCalls = {
      list: async () => sampleFolders,
      choose: cancelledFolders,
      add: cancelledFolders,
      remove: cancelledFolders,
      drop: cancelledFolders,
      exclude: cancelledFolders,
      addExclusion: cancelledFolders,
      include: cancelledFolders,
    };

    mountUi(() => (
      <AgentSettingsPanel
        agent={STORY_AGENT}
        runtimeSettings={storyRuntimeSettings(STORY_AGENT)}
        agentStatus={STORY_AGENT_STATUS}
        modelOptions={STORY_MODELS}
        working={false}
        autoApprove={true}
        computerUseEditable={true}
        backupModelsEditable={true}
        folders={folderCalls}
        onClose={onClose}
        onUpdateAgent={async () => {}}
        onUpdateRuntimeSettings={onUpdateRuntimeSettings}
        onSetAgentAvatar={async () => {}}
        onStartNewChat={async () => {}}
        onDeleteHistory={async () => {}}
      />
    ));
    await settle();

    screen.getByRole("button", { name: "模型" }).click();
    await settle();

    const modelTrigger = screen.getByRole("button", { name: /模型:/ });
    const settingsDialog = screen.getByRole("dialog", { name: `${STORY_AGENT.name} · 设置` });
    fireEvent.click(modelTrigger);
    await settle();

    const popover = screen.getByRole("dialog", { name: "选择助手模型" });
    expect(popover.closest("[data-popper-positioner]")).toBeTruthy();
    expect(popover).toHaveAttribute("data-kb-top-layer", "");
    expect(settingsDialog.contains(popover)).toBe(false);

    // Clicking inside the portaled picker selects a model while keeping the settings dialog open.
    const claudeTab = screen.getByRole("tab", { name: /Claude/i });
    fireEvent.pointerDown(claudeTab, { button: 0, pointerType: "mouse" });
    fireEvent.click(claudeTab);
    await settle();

    const claudePanel = screen.getByRole("tabpanel", { name: /Claude/i });
    const claudeModel = claudePanel.querySelector<HTMLButtonElement>('[role="option"]');
    expect(claudeModel).toBeTruthy();
    if (claudeModel) {
      fireEvent.pointerDown(claudeModel, { button: 0, pointerType: "mouse" });
      fireEvent.click(claudeModel);
      await settle();
    }

    expect(onUpdateRuntimeSettings).toHaveBeenCalledWith(
      STORY_AGENT.id,
      expect.objectContaining({ provider: "claude" }),
      expect.objectContaining({ provider: "claude" }),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: `${STORY_AGENT.name} · 设置` })).toBeInTheDocument();

    // Pressing Escape closes only the model picker popover and keeps the settings dialog open.
    fireEvent.keyDown(popover, { key: "Escape" });
    await settle();
    expect(screen.queryByRole("dialog", { name: "选择助手模型" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: `${STORY_AGENT.name} · 设置` })).toBeInTheDocument();
  });
});
