import type { CentralAuthUser, HostStatus, ServerSummary, UpdateStatus } from "@crewbot/contracts/ipc";
import { Button } from "@crewbot/ui";
import { ConversationHeader } from "@crewbot/ui/features/conversation/ConversationHeader";
import {
  SIDE_PANEL_DEFAULT_WIDTH,
  SIDE_PANEL_MIN_WIDTH,
  SidePanelHeader,
  SidePanelLauncher,
  SidePanelResizer,
} from "@crewbot/ui/features/conversation/SidePanel";
import { DEFAULT_GENERAL_SETTINGS, type GeneralSettingsValue } from "@crewbot/ui/features/settings/app-settings";
import { PageRail } from "@crewbot/ui/features/window/PageRail";
import { createSignal, onCleanup, Show } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { UnifiedSettingsDialog } from "../src/features/settings/UnifiedSettingsDialog";
import { AgentUsagePanel } from "../src/features/usage/AgentUsagePanel";
import { RailAccountMenuView } from "../src/features/window/RailAccountMenu";
import { StaticI18nProvider } from "../src/i18n-context";
import { LayoutProvider } from "../src/layout";
import { PlatformProvider } from "../src/platform";
import { STORY_HOST_STATUS, STORY_MCP_SERVERS, STORY_PRESENCE } from "../src/preview/fixtures";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_MODELS } from "./fixtures";
import { createMockCrewBot } from "./mock-crewbot";
import { STORY_LOCAL_SERVER } from "./server-settings-story";

const U5_APP_INFO = {
  name: "crewbot",
  version: "0.69.0",
  platform: "win32",
  variant: "production",
} as const;

const U5_DEMO_USER: CentralAuthUser = {
  id: "user-lin",
  email: "lin@example.com",
  name: "林晓",
  avatarUrl: null,
  hasPassword: true,
};

const U5_DEMO_AGENT = {
  ...STORY_AGENT,
  id: "agent-u5",
  name: "新助手",
  title: "竞品资料对比",
};

const U5_UPDATE_STATUS: UpdateStatus = {
  phase: "idle",
  currentVersion: "0.69.0",
  availableVersion: null,
  progress: null,
  checkedAt: null,
  message: null,
  errorCode: null,
};

const U5_LOCAL_SERVER: ServerSummary = {
  ...STORY_LOCAL_SERVER,
  kind: "local",
  state: "online",
  active: true,
  role: "owner",
};

const U5_HOST_STATUS: HostStatus = {
  ...STORY_HOST_STATUS,
  configured: true,
  phase: "online",
};

function U5WorkbenchFrame(props: { containerWidth?: string | undefined; emptyOverview?: boolean | undefined }) {
  const [panelWidth, setPanelWidth] = createSignal(SIDE_PANEL_DEFAULT_WIDTH);
  const [maximized, setMaximized] = createSignal(false);
  const [activeTab, setActiveTab] = createSignal<"overview" | "browser" | "doc-1">("overview");
  const [searchFocusRequest, setSearchFocusRequest] = createSignal(0);

  const openOverview = () => {
    setActiveTab("overview");
    setSearchFocusRequest((value) => value + 1);
  };
  const headerPanes = () => (props.emptyOverview ? ([] as const) : (["browser"] as const));
  const selectedPane = () => (!props.emptyOverview && activeTab() === "browser" ? "browser" : null);
  const isOverview = () => (props.emptyOverview ? true : activeTab() === "overview");
  const selectedFileKey = () => (activeTab() === "doc-1" ? "doc-1" : null);
  const headerFiles = () =>
    props.emptyOverview
      ? undefined
      : {
          items: [{ key: "doc-1", name: "竞品对比分析.md", folder: false }],
          get selectedKey() {
            return selectedFileKey();
          },
          onSelect: () => setActiveTab("doc-1"),
          onClose: fn(),
          onMove: fn(),
        };

  return (
    <StaticI18nProvider locale="zh">
      <PlatformProvider appInfo={U5_APP_INFO} landingPreview={true}>
        <LayoutProvider>
          <div
            style={{
              display: "flex",
              width: "100%",
              height: "100dvh",
              "align-items": "stretch",
              "justify-content": "center",
              padding: props.containerWidth ? "24px" : "0",
              background: "var(--crewbot-bg-sidebar)",
              "box-sizing": "border-box",
            }}
          >
            <div
              class={[
                "conversation-panel browser-panel-active side-panel-docked",
                { "side-panel-maximized": maximized() },
              ]}
              style={{
                position: "relative",
                width: props.containerWidth ?? "100%",
                height: "100%",
                border: props.containerWidth ? "1px solid var(--crewbot-border)" : "0",
                "border-radius": props.containerWidth ? "var(--crewbot-radius-card)" : "0",
                overflow: "hidden",
                background: "var(--crewbot-bg-canvas)",
                "--browser-panel-width": `${panelWidth()}px`,
                "--side-panel-width": `${panelWidth()}px`,
              }}
            >
              <ConversationHeader
                agent={U5_DEMO_AGENT}
                onSettingsIntent={fn()}
                onOpenSettings={fn()}
                headerMenu={{
                  pinned: false,
                  onTogglePin: fn(),
                }}
                modelPicker={{
                  provider: "codex",
                  value: STORY_AGENT.model,
                  reasoningEffort: "medium",
                  modelOptions: STORY_MODELS,
                  agentStatus: STORY_AGENT_STATUS,
                  onChange: fn(),
                  onReasoningEffortChange: fn(),
                }}
                sidePanel={{
                  open: true,
                  onToggle: fn(),
                }}
              />

              <div
                style={{
                  display: "flex",
                  flex: "1 1 0",
                  "flex-direction": "column",
                  gap: "12px",
                  padding: "20px 24px",
                  "max-width": "640px",
                }}
              >
                <div
                  style={{
                    "align-self": "flex-end",
                    "max-width": "82%",
                    padding: "10px 14px",
                    "border-radius": "var(--crewbot-radius-xl)",
                    background: "var(--crewbot-bg-field)",
                    color: "var(--crewbot-text-primary)",
                    "font-size": "var(--crewbot-text-lg)",
                    "line-height": "1.55",
                  }}
                >
                  帮我整理三家竞品的定价方案与核心功能矩阵，生成对比文档。
                </div>
                <div
                  style={{
                    color: "var(--crewbot-text-primary)",
                    "font-size": "var(--crewbot-text-lg)",
                    "line-height": "1.65",
                  }}
                >
                  已启动资料抓取与对比汇总，生成的分析文档、子助手进度与排队任务会实时同步在右侧总览栏中。
                </div>
              </div>

              <SidePanelHeader
                panes={headerPanes()}
                selected={selectedPane()}
                overviewSelected={isOverview()}
                available={["browser", "files", "voice"]}
                maximized={maximized()}
                files={headerFiles()}
                onSelect={(pane) => {
                  if (!props.emptyOverview && pane === "browser") setActiveTab("browser");
                }}
                onSelectOverview={openOverview}
                onFocusSearch={openOverview}
                onClose={fn()}
                onToggleMaximized={() => setMaximized((value) => !value)}
                onCollapse={fn()}
              />

              <Show
                when={props.emptyOverview || activeTab() === "overview"}
                fallback={
                  <aside id="side-panel-active-pane" class="browser-panel" aria-label="侧边面板内容">
                    <SidePanelResizer
                      controls="side-panel-active-pane"
                      value={panelWidth()}
                      defaultValue={SIDE_PANEL_DEFAULT_WIDTH}
                      min={SIDE_PANEL_MIN_WIDTH}
                      max={640}
                      onResize={setPanelWidth}
                      onResizeEnd={setPanelWidth}
                      onReset={() => setPanelWidth(SIDE_PANEL_DEFAULT_WIDTH)}
                    />
                    <div
                      style={{
                        display: "flex",
                        flex: "1 1 0",
                        "flex-direction": "column",
                        gap: "var(--crewbot-space-2)",
                        padding: "var(--crewbot-space-4)",
                        background: "var(--crewbot-bg-canvas)",
                        color: "var(--crewbot-text-primary)",
                      }}
                    >
                      <div style={{ "font-size": "var(--crewbot-text-lg)", "font-weight": "500" }}>
                        {activeTab() === "browser" ? "内置浏览器 · 百度" : "竞品对比分析.md"}
                      </div>
                      <div style={{ "font-size": "var(--crewbot-text-md)", color: "var(--crewbot-text-secondary)" }}>
                        点击右上角 + 可立即回到侧边栏首页并自动聚焦顶部搜索框。
                      </div>
                    </div>
                  </aside>
                }
              >
                <aside id="side-panel-overview" class="browser-panel side-panel-empty" aria-label="侧边面板">
                  <SidePanelResizer
                    controls="side-panel-overview"
                    value={panelWidth()}
                    defaultValue={SIDE_PANEL_DEFAULT_WIDTH}
                    min={SIDE_PANEL_MIN_WIDTH}
                    max={640}
                    onResize={setPanelWidth}
                    onResizeEnd={setPanelWidth}
                    onReset={() => setPanelWidth(SIDE_PANEL_DEFAULT_WIDTH)}
                  />
                  <SidePanelLauncher
                    available={["browser", "files", "voice"]}
                    onOpen={(pane) => {
                      if (!props.emptyOverview && pane === "browser") setActiveTab("browser");
                    }}
                    onOpenUrl={fn()}
                    onOpenSideQuestion={fn()}
                    onOpenAgentSettings={fn()}
                    onCloseAllTabs={props.emptyOverview ? undefined : fn()}
                    onCollapse={fn()}
                    onViewAllFiles={fn()}
                    searchFocusRequest={searchFocusRequest()}
                    recentFiles={
                      props.emptyOverview
                        ? []
                        : [
                            {
                              id: "f-1",
                              name: "竞品对比分析.md",
                              meta: "刚刚",
                              onSelect: () => setActiveTab("doc-1"),
                            },
                            {
                              id: "f-2",
                              name: "Q4调研原始表.csv",
                              meta: "18 KB",
                              onSelect: fn(),
                            },
                          ]
                    }
                    subagents={
                      props.emptyOverview
                        ? []
                        : [
                            {
                              id: "sub-1",
                              title: "抓 36 氪近一周新闻稿",
                              status: "running",
                              meta: "运行中",
                              onSelect: fn(),
                            },
                            {
                              id: "sub-2",
                              title: "汇总定价与功能矩阵",
                              status: "completed",
                              meta: "已完成",
                              onSelect: fn(),
                            },
                          ]
                    }
                    threadsAndQuestions={
                      props.emptyOverview
                        ? []
                        : [
                            {
                              id: "th-1",
                              title: "补充海外竞品对比",
                              kind: "thread",
                              active: true,
                              meta: "•",
                              onSelect: fn(),
                            },
                          ]
                    }
                    tasks={
                      props.emptyOverview
                        ? []
                        : [
                            {
                              id: "task-1",
                              title: "导出汇总表格并附上引用出处",
                              kind: "queued",
                              meta: "排队中",
                              onSelect: fn(),
                            },
                          ]
                    }
                  />
                </aside>
              </Show>
            </div>
          </div>
        </LayoutProvider>
      </PlatformProvider>
    </StaticI18nProvider>
  );
}

function U5RailShowcase() {
  return (
    <StaticI18nProvider locale="zh">
      <PlatformProvider appInfo={U5_APP_INFO} landingPreview={true}>
        <LayoutProvider>
          <div
            style={{
              display: "grid",
              "grid-template-columns": "auto auto minmax(0, 1fr)",
              width: "100%",
              height: "100dvh",
              background: "var(--crewbot-bg-canvas)",
            }}
          >
            <div style={{ display: "flex", height: "100%", "border-inline-end": "1px solid var(--crewbot-border)" }}>
              <PageRail
                hidden={false}
                current="marketplace"
                expanded={true}
                onExpandedChange={fn()}
                pinned={["routines", "schedule", "library"]}
                onPinChange={fn()}
                usageRows={[]}
                onOpenSearch={fn()}
                onAgents={fn()}
                onRoutines={fn()}
                onSchedule={fn()}
                onLibrary={fn()}
                onMarketplace={fn()}
                onSettings={fn()}
                logo={{ variant: "production" }}
                help={
                  <Button type="button" variant="ghost" class="window-rail-button" aria-label="帮助">
                    ?
                  </Button>
                }
                account={
                  <RailAccountMenuView
                    account={U5_DEMO_USER}
                    expanded={true}
                    platform="win32"
                    canRestartToUpdate={false}
                    onRestartToUpdate={fn()}
                    onOpenSettings={fn()}
                    onOpenUsage={fn()}
                    language="zh"
                    onChangeLanguage={fn()}
                    onOpenWhatsNew={fn()}
                    onOpenLink={fn()}
                    onSignOut={fn()}
                  />
                }
              />
            </div>
            <div style={{ display: "flex", height: "100%", "border-inline-end": "1px solid var(--crewbot-border)" }}>
              <PageRail
                hidden={false}
                current="marketplace"
                expanded={false}
                onExpandedChange={fn()}
                pinned={["routines", "schedule", "library"]}
                onPinChange={fn()}
                usageRows={[]}
                onOpenSearch={fn()}
                onAgents={fn()}
                onRoutines={fn()}
                onSchedule={fn()}
                onLibrary={fn()}
                onMarketplace={fn()}
                onSettings={fn()}
                logo={{ variant: "production" }}
                help={
                  <Button type="button" variant="ghost" class="window-rail-button" aria-label="帮助">
                    ?
                  </Button>
                }
                account={
                  <RailAccountMenuView
                    account={U5_DEMO_USER}
                    expanded={false}
                    platform="win32"
                    canRestartToUpdate={false}
                    onRestartToUpdate={fn()}
                    onOpenSettings={fn()}
                    onOpenUsage={fn()}
                    language="zh"
                    onChangeLanguage={fn()}
                    onOpenWhatsNew={fn()}
                    onOpenLink={fn()}
                    onSignOut={fn()}
                  />
                }
              />
            </div>
            <div
              style={{
                display: "flex",
                "flex-direction": "column",
                "justify-content": "center",
                padding: "48px",
                gap: "8px",
              }}
            >
              <h2 style={{ margin: "0", "font-size": "var(--crewbot-text-xl)", color: "var(--crewbot-text-primary)" }}>
                市场入口已上移至主导航组
              </h2>
              <p style={{ margin: "0", "font-size": "var(--crewbot-text-md)", color: "var(--crewbot-text-secondary)" }}>
                展开态与收起态均位于顶部导航组（紧随固定页与对话之后、更多菜单之前），底部仅保留辅助动作与账号卡。
              </p>
            </div>
          </div>
        </LayoutProvider>
      </PlatformProvider>
    </StaticI18nProvider>
  );
}

function U5SettingsPersonalityHarness() {
  const mock = createMockCrewBot();
  const previousApi = window.crewbot;
  window.crewbot = mock.api;
  onCleanup(() => {
    mock.dispose();
    window.crewbot = previousApi;
  });
  const [personalValue, setPersonalValue] = createSignal<GeneralSettingsValue>({
    ...DEFAULT_GENERAL_SETTINGS,
  });

  return (
    <StaticI18nProvider locale="zh">
      <PlatformProvider appInfo={U5_APP_INFO} landingPreview={true}>
        <LayoutProvider>
          <div style={{ width: "100%", height: "100dvh", background: "var(--crewbot-bg-sidebar)" }}>
            <UnifiedSettingsDialog
              open={true}
              onClose={fn()}
              requestSection="agents"
              requestNonce={1}
              personal={{
                value: personalValue(),
                onValueChange: setPersonalValue,
                appInfo: U5_APP_INFO,
                updateStatus: U5_UPDATE_STATUS,
                onUpdateAction: fn(async () => undefined),
                account: U5_DEMO_USER,
                onUpdateAccountName: fn(async () => undefined),
                onUpdateAccountAvatar: fn(async () => undefined),
                onSetChatColor: fn(async () => undefined),
              }}
              server={{
                platform: "win32",
                server: U5_LOCAL_SERVER,
                hostStatus: U5_HOST_STATUS,
                members: STORY_PRESENCE.members,
                invites: [],
                onRetry: fn(async () => undefined),
                onSaveIdentity: fn(async () => undefined),
                onSetPublished: fn(async () => undefined),
                onCreateInvite: fn(async () => ({
                  id: "inv-1",
                  inviteUrl: "https://example.com/invite",
                  expiresAt: "2026-12-01T00:00:00.000Z",
                  role: "member" as const,
                  usedAt: null,
                  email: null,
                  permanent: false,
                  useCount: 0,
                })),
                onUpdateMember: fn(async () => undefined),
                onRemoveMember: fn(async () => undefined),
                onRevokeInvite: fn(async () => undefined),
                mcpServers: STORY_MCP_SERVERS,
                storage: {
                  hostName: "这台电脑",
                  canManage: true,
                  onOpenAgent: fn(),
                  onShowMessage: fn(),
                  backgroundProcesses: true,
                },
                hostTimezone: {},
                hostTurnLimits: {},
                hostMemoryLimit: {},
                memoryReview: {},
                skillLearning: {},
                browsingMemory: {},
                hostPersonality: {},
                agentDefaults: { listAgents: mock.api.agent.listAgents },
              }}
              renderUsage={(info) => (
                <AgentUsagePanel serverId={info.serverId} hostName={info.hostName} onBack={info.onBack} />
              )}
            />
          </div>
        </LayoutProvider>
      </PlatformProvider>
    </StaticI18nProvider>
  );
}

const meta = {
  title: "U5/Showcase",
  parameters: {
    layout: "fullscreen",
    a11y: { test: "off" },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const SidePanelOverview: Story = {
  render: () => <U5WorkbenchFrame />,
};

export const NarrowHeaderNoOverlap: Story = {
  render: () => <U5WorkbenchFrame containerWidth="726px" emptyOverview={true} />,
};

export const RailMarketplaceTop: Story = {
  render: () => <U5RailShowcase />,
};

export const SettingsPersonalityInAgents: Story = {
  render: () => <U5SettingsPersonalityHarness />,
};
