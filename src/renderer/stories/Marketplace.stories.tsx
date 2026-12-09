import type { MarketplaceAgentSummary, MarketplaceSkillSummary } from "@crewbot/contracts/ipc";
import type { MarketplaceNavigation } from "@crewbot/ui/features/marketplace/marketplace-view";
import { onSettled } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { applyAppFonts } from "../src/app-fonts";
import {
  STORY_MARKETPLACE_AGENTS,
  STORY_MARKETPLACE_PLUGINS,
  STORY_MARKETPLACE_SKILLS,
  STORY_MCP_SERVERS,
} from "../src/preview/fixtures";
import { LOCAL_SKILL, MarketplaceStory, type StoryProps } from "./marketplace-story-support";
import { CONNECT_OUTCOMES } from "./mcp-connect-stage";

const meta = {
  title: "Settings/Marketplace",
  component: MarketplaceStory,
  args: { outcome: "connects" },
  argTypes: { outcome: { control: "select", options: CONNECT_OUTCOMES } },
  parameters: {
    layout: "fullscreen",
    a11y: { test: "error" },
    viewport: {
      options: {
        marketplaceDesktop: { name: "Marketplace — 1280 × 880", styles: { width: "1280px", height: "880px" } },
        marketplaceNarrow: { name: "Marketplace — 720 × 780", styles: { width: "720px", height: "780px" } },
      },
    },
  },
} satisfies Meta<typeof MarketplaceStory>;

export default meta;
type Story = StoryObj<typeof meta>;

const tab = (value: "agents" | "skills") => (nav: MarketplaceNavigation) =>
  nav.set((draft) => {
    draft.tab = value;
  });

/** A story that opens the window on the page `start` goes to. */
const at = (start: (nav: MarketplaceNavigation) => void, props: Omit<StoryProps, "start"> = {}): Story => ({
  render: (args) => <MarketplaceStory {...props} outcome={args.outcome} start={start} />,
});

export const Apps: Story = {};

export const Narrow: Story = { parameters: { viewport: { defaultViewport: "marketplaceNarrow" } } };

export const Agents = at(tab("agents"));

export const PluginApp = at((nav) => {
  nav.go({ kind: "app", id: STORY_MARKETPLACE_PLUGINS[0]?.slug ?? "" });
});

const plugin = (slug: string) => (nav: MarketplaceNavigation) => nav.go({ kind: "app", id: slug });

/** A key app: the page says which key the host saved, and never shows the key. */
export const PluginKey = at(plugin("resend"), { held: { resend: "connected" } });

/** The server refused the saved sign-in, so the page asks the user to sign in again. */
export const PluginSignInNeeded = at(plugin("notion"), { held: { notion: "signInNeeded" } });

/**
 * Three Notion accounts on a host that keeps a sign-in for each. A message tags an account by its
 * row name, such as `@Notion Work`. One account needs a new sign-in.
 */
export const PluginAccounts = at(plugin("notion"), {
  accounts: {
    notion: [
      { id: "notion-work", name: "Notion Work", signInNeeded: false, signedIn: true, renamable: true },
      { id: "notion-personal", name: "Notion Personal", signInNeeded: false, signedIn: true, renamable: true },
      { id: "notion-client", name: "Notion Acme", signInNeeded: true, signedIn: true, renamable: true },
    ],
  },
});

/** A listing with two ways in: sign-in first, and an API key as the other choice in the dialog. */
export const PluginComposio = at(plugin("composio"), { catalog: ["composio"], held: {} });

/** A desktop app: the server runs in an app on this computer, at a local address. */
export const PluginDesktop = at(plugin("figma"), { held: { figma: "connected" } });

/** Before the install on a Mac: the switch says whether the install asks macOS for each Apple app. */
export const PluginAppleApps = at(plugin("apple-apps"), { macOS: true });

/** After the install on a Mac: the button asks macOS again. */
export const PluginAppleAppsConnected = at(plugin("apple-apps"), {
  macOS: true,
  held: { "apple-apps": "connected" },
});

export const GitHub = at((nav) => {
  nav.go({ kind: "app", id: "github" });
});

export const CustomServer = at((nav) => {
  nav.go({ kind: "app", id: `custom:${STORY_MCP_SERVERS[0]?.id ?? ""}` });
});

/** The Skills tab: "Your skills" on top, then 6 rows of each catalog group. */
export const Skills = at(tab("skills"));

/** No agent has a skill yet: "Your skills" says what a skill is and how to get one. */
export const SkillsFirstUse = at(tab("skills"), { noSkills: true });

/** A group page: three featured skills, then the group in two columns, with a sort and Load more. */
export const SkillGroup = at((nav) => {
  tab("skills")(nav);
  nav.go({ kind: "skillGroup", group: "coding" });
});

const firstSkillPage = (nav: MarketplaceNavigation) => {
  const listing = STORY_MARKETPLACE_SKILLS[0];
  tab("skills")(nav);
  if (listing) nav.go({ kind: "skill", listing });
};

/** A skill on 12 of 50 agents: the agents section has a search, a switch, Update and Remove for each agent. */
export const SkillPage = at(firstSkillPage, { manyAgents: true });

/** A skill made on this computer: no listing, but the same agents section and dialog. */
export const LocalSkillPage = at((nav) => {
  tab("skills")(nav);
  nav.go({ kind: "localSkill", skillId: LOCAL_SKILL.skillId });
});

/** The agents dialog with 50 agents: a search, "All 50 agents", and one row for each agent. */
export const SkillAgentsDialog = at(firstSkillPage, {
  manyAgents: true,
  dialogSkill: STORY_MARKETPLACE_SKILLS[0]?.id ?? "",
});

export const AgentPage = at((nav) => {
  const listing = STORY_MARKETPLACE_AGENTS[0];
  tab("agents")(nav);
  if (listing) nav.go({ kind: "agent", listing });
});

export const NoMatch = at((nav) =>
  nav.set((draft) => {
    draft.query = "no listing has this name";
  }),
);

export const EmptyCatalog = at(tab("agents"), { empty: true });

/** A member of a joined server: no Add, no Add custom, no install menu and no Connect. */
export const Member: Story = { args: { member: true } };

/** A member of a host that lets only owners and admins connect apps: the page says whom to ask. */
export const MemberPluginApp = at(plugin("cloudflare"), {
  catalog: ["cloudflare"],
  member: true,
  held: {},
  blocked: { reason: "member", host: "Studio" },
});

/** The app has not read yet what the joined server serves: Connect waits, then connects. */
export const PluginAppChecking = at(plugin("cloudflare"), {
  catalog: ["cloudflare"],
  member: true,
  held: {},
  blocked: { reason: "checking" },
});

const connector = (id: string) => at((nav) => nav.go({ kind: "app", id }), { connected: true });

/** A chat channel: one connected Feishu app. */
export const FeishuConnected = connector("feishu");

/** A chat channel: one connected DingTalk app. */
export const DingTalkConnected = connector("dingtalk");

/** Letter-monogram skill icon matching real 64×64 catalog icons with top-right "+" badge. */
function letterBadgeIcon(letters: string, toneHex: string): string {
  const fontSize = letters.length > 1 ? 23 : 28;
  return `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="16" fill="${toneHex}" fill-opacity="0.14"/><rect x="1.5" y="1.5" width="61" height="61" rx="14.5" stroke="${toneHex}" stroke-opacity="0.35" stroke-width="3"/><text x="32" y="40" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="${fontSize}" font-weight="700" fill="${toneHex}">${letters}</text><rect x="44" y="8" width="12" height="12" rx="4" fill="${toneHex}" fill-opacity="0.22" stroke="${toneHex}" stroke-opacity="0.5" stroke-width="1.5"/><path d="M47 14h6M50 11v6" stroke="${toneHex}" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  )}`;
}

const M1_LETTER_SKILLS: readonly MarketplaceSkillSummary[] = [
  {
    id: "m1-skill-sp",
    slug: "superpowers",
    name: "Superpowers 工程工作流",
    tagline: "规范需求头脑风暴、计划拆解、TDD 与代码评审闭环。",
    description: "规范需求头脑风暴、计划拆解、TDD 与代码评审闭环。",
    category: "coding",
    creatorName: "obra",
    version: 3,
    installs: 2450,
    stars: 42300,
    featured: true,
    verified: true,
    section: "for-you",
    childCount: 14,
    iconUrl: letterBadgeIcon("SP", "#6366f1"),
    updatedAt: "2026-10-12T08:00:00.000Z",
  },
  {
    id: "m1-skill-d",
    slug: "doc-architect",
    name: "DOCX 文档精修",
    tagline: "按企业模板生成与校验 Word 排版、目录和修订批注。",
    description: "按企业模板生成与校验 Word 排版、目录和修订批注。",
    category: "documents",
    creatorName: "school",
    version: 2,
    installs: 1620,
    stars: 18500,
    featured: true,
    verified: true,
    section: "for-you",
    iconUrl: letterBadgeIcon("D", "#2563eb"),
    updatedAt: "2026-10-11T08:00:00.000Z",
  },
  {
    id: "m1-skill-f",
    slug: "frontend-design",
    name: "Frontend 设计系统",
    tagline: "聚焦排版层级、色彩对比度与交互微调的前端构建能力。",
    description: "聚焦排版层级、色彩对比度与交互微调的前端构建能力。",
    category: "design",
    creatorName: "school",
    version: 4,
    installs: 1940,
    stars: 27400,
    featured: true,
    verified: true,
    section: "for-you",
    iconUrl: letterBadgeIcon("F", "#ec4899"),
    updatedAt: "2026-10-10T08:00:00.000Z",
  },
  {
    id: "m1-skill-m",
    slug: "mcp-builder",
    name: "MCP 工具构建器",
    tagline: "快速脚手架化、校验并调试标准 Model Context Protocol 服务。",
    description: "快速脚手架化、校验并调试标准 Model Context Protocol 服务。",
    category: "coding",
    creatorName: "school",
    version: 2,
    installs: 1380,
    stars: 15200,
    featured: false,
    verified: true,
    section: "for-you",
    iconUrl: letterBadgeIcon("M", "#0d9488"),
    updatedAt: "2026-10-09T08:00:00.000Z",
  },
  {
    id: "m1-skill-p",
    slug: "pdf-toolkit",
    name: "PDF 解析与合并",
    tagline: "提取表格文本、按页拆分并保持矢量清晰度导出。",
    description: "提取表格文本、按页拆分并保持矢量清晰度导出。",
    category: "documents",
    creatorName: "school",
    version: 5,
    installs: 1190,
    stars: 12900,
    featured: false,
    verified: true,
    section: "for-you",
    iconUrl: letterBadgeIcon("P", "#ea580c"),
    updatedAt: "2026-10-08T08:00:00.000Z",
  },
  {
    id: "m1-skill-a",
    slug: "api-audit",
    name: "API 契约审计",
    tagline: "自动对照 OpenAPI 与调用方检查破坏性字段变更。",
    description: "自动对照 OpenAPI 与调用方检查破坏性字段变更。",
    category: "coding",
    creatorName: "school",
    version: 1,
    installs: 980,
    stars: 8900,
    featured: false,
    verified: false,
    section: "for-you",
    iconUrl: letterBadgeIcon("A", "#7c3aed"),
    updatedAt: "2026-10-07T08:00:00.000Z",
  },
  {
    id: "m1-skill-c",
    slug: "code-review",
    name: "变更缺陷扫描",
    tagline: "逐行核对 diff 识别并发竞态、边界空值与回归隐患。",
    description: "逐行核对 diff 识别并发竞态、边界空值与回归隐患。",
    category: "coding",
    creatorName: "school",
    version: 3,
    installs: 890,
    stars: 7600,
    featured: false,
    verified: true,
    section: "new",
    iconUrl: letterBadgeIcon("C", "#0284c7"),
    updatedAt: "2026-10-06T08:00:00.000Z",
  },
  {
    id: "m1-skill-s",
    slug: "sql-tuning",
    name: "SQL 执行计划诊断",
    tagline: "分析慢查询索引命中率并输出可落地的迁移建议。",
    description: "分析慢查询索引命中率并输出可落地的迁移建议。",
    category: "data-analytics",
    creatorName: "school",
    version: 2,
    installs: 740,
    stars: 6100,
    featured: false,
    verified: false,
    section: "new",
    iconUrl: letterBadgeIcon("S", "#16a34a"),
    updatedAt: "2026-10-05T08:00:00.000Z",
  },
  {
    id: "m1-skill-t",
    slug: "test-harness",
    name: "测试脚手架生成",
    tagline: "根据核心业务逻辑自动生成边界单测与回归断言。",
    description: "根据核心业务逻辑自动生成边界单测与回归断言。",
    category: "coding",
    creatorName: "school",
    version: 1,
    installs: 610,
    stars: 5300,
    featured: false,
    verified: true,
    section: "new",
    iconUrl: letterBadgeIcon("T", "#d97706"),
    updatedAt: "2026-10-04T08:00:00.000Z",
  },
];

const M1_SHOWCASE_AGENTS: readonly MarketplaceAgentSummary[] = [
  {
    id: "m1-agent-code-review",
    category: "coding",
    name: "代码变更审查员",
    title: "逐行审阅提交差异，精准定位高危逻辑缺陷、并发竞态与测试盲区，并给出最小化修复建议。",
    description: "专注于代码质量与变更风险控制，在合并前排查边界条件与回归问题。",
    creatorName: "sean",
    version: 4,
    installs: 1420,
    featured: true,
    verified: true,
    avatarSeed: "code-review-partner",
    avatarHue: 215,
    avatarUrl: null,
    skillCount: 3,
    routineCount: 1,
    activeRoutineCount: 1,
    updatedAt: "2026-10-12T08:00:00.000Z",
  },
  {
    id: "m1-agent-security-auditor",
    category: "coding",
    name: "安全审查专家",
    title: "持续排查权限越界、依赖漏洞与凭证泄露风险，输出按严重度分级的整改清单。",
    description: "围绕应用安全边界开展静态审计与最小权限验证。",
    creatorName: "sean",
    version: 3,
    installs: 1180,
    featured: true,
    verified: true,
    avatarSeed: "security-auditor",
    avatarHue: 0,
    avatarUrl: null,
    skillCount: 2,
    routineCount: 1,
    activeRoutineCount: 1,
    updatedAt: "2026-10-11T08:00:00.000Z",
  },
  {
    id: "m1-agent-ui-critic",
    category: "design",
    name: "界面体验审计员",
    title: "对照设计令牌检查留白节奏、视觉对齐、深浅色对比度与无障碍键盘焦点。",
    description: "帮助团队在上线前发现排版断层与样式回归。",
    creatorName: "sean",
    version: 2,
    installs: 960,
    featured: true,
    verified: true,
    avatarSeed: "design-critic",
    avatarHue: 280,
    avatarUrl: null,
    skillCount: 2,
    routineCount: 0,
    activeRoutineCount: 0,
    updatedAt: "2026-10-10T08:00:00.000Z",
  },
  {
    id: "m1-agent-doc-editor",
    category: "documents",
    name: "技术文档主编",
    title: "将零散会议纪要与变更记录整理为结构清晰、术语一致的发布说明与操作手册。",
    description: "擅长提炼复杂系统改动，保持文档与实现同步。",
    creatorName: "sean",
    version: 5,
    installs: 840,
    featured: true,
    verified: true,
    avatarSeed: "release-manager",
    avatarHue: 30,
    avatarUrl: null,
    skillCount: 2,
    routineCount: 2,
    activeRoutineCount: 1,
    updatedAt: "2026-10-09T08:00:00.000Z",
  },
  {
    id: "m1-agent-perf-hunter",
    category: "data-analytics",
    name: "性能剖析专家",
    title: "定位渲染卡顿、内存泄漏与慢查询热点，以基准数据驱动优化闭环。",
    description: "通过量化指标持续压缩启动耗时与关键路径延迟。",
    creatorName: "sean",
    version: 2,
    installs: 710,
    featured: false,
    verified: false,
    avatarSeed: "perf-hunter",
    avatarHue: 150,
    avatarUrl: null,
    skillCount: 2,
    routineCount: 1,
    activeRoutineCount: 0,
    updatedAt: "2026-10-08T08:00:00.000Z",
  },
  {
    id: "m1-agent-research-brief",
    category: "research",
    name: "方案调研助手",
    title: "系统梳理主流开源方案与协议细节，形成带引用依据的技术选型对比报告。",
    description: "高效完成前期技术预研并标注关键风险与权衡。",
    creatorName: "sean",
    version: 3,
    installs: 690,
    featured: false,
    verified: true,
    avatarSeed: "desk-researcher",
    avatarHue: 100,
    avatarUrl: null,
    skillCount: 1,
    routineCount: 1,
    activeRoutineCount: 1,
    updatedAt: "2026-10-07T08:00:00.000Z",
  },
];

const MK_SHOWCASE_SKILLS: readonly MarketplaceSkillSummary[] = [
  ...M1_LETTER_SKILLS,
  {
    id: "mk-skill-meeting",
    slug: "meeting-digest",
    name: "会议纪要与待办",
    tagline: "从会议录音与笔记提炼决议、行动项和负责人，附原文时间戳。",
    description: "从会议录音与笔记提炼决议、行动项和负责人，附原文时间戳。",
    category: "productivity",
    creatorName: "school",
    version: 3,
    installs: 2180,
    stars: 21600,
    featured: true,
    verified: true,
    section: "for-you",
    iconUrl: letterBadgeIcon("会", "#0f766e"),
    updatedAt: "2026-10-15T10:00:00.000Z",
  },
  {
    id: "mk-skill-research",
    slug: "market-radar",
    name: "竞品与论文速览",
    tagline: "按维度对比产品能力与公开资料，自动整理带来源引用的摘要表。",
    description: "按维度对比产品能力与公开资料，自动整理带来源引用的摘要表。",
    category: "research",
    creatorName: "school",
    version: 2,
    installs: 1410,
    stars: 11200,
    featured: false,
    verified: true,
    section: "new",
    iconUrl: letterBadgeIcon("研", "#4f46e5"),
    updatedAt: "2026-10-14T09:00:00.000Z",
  },
  {
    id: "mk-skill-auto",
    slug: "release-pipeline",
    name: "版本发布巡检",
    tagline: "串联变更日志、依赖审计与构建检查，自动汇总发布前清单。",
    description: "串联变更日志、依赖审计与构建检查，自动汇总发布前清单。",
    category: "automation",
    creatorName: "community",
    version: 2,
    installs: 920,
    stars: 6800,
    featured: false,
    verified: false,
    section: "new",
    iconUrl: letterBadgeIcon("发", "#c2410c"),
    updatedAt: "2026-10-13T16:30:00.000Z",
  },
  {
    id: "mk-skill-other",
    slug: "prompt-polish",
    name: "提示词结构化",
    tagline: "把零散需求改写为边界清晰、可复用的任务指令模板。",
    description: "把零散需求改写为边界清晰、可复用的任务指令模板。",
    category: "other",
    creatorName: "community",
    version: 1,
    installs: 670,
    stars: 4100,
    featured: false,
    verified: false,
    section: "new",
    iconUrl: letterBadgeIcon("提", "#6d28d9"),
    updatedAt: "2026-10-12T18:00:00.000Z",
  },
];

/** Skills tab displaying 64×64 letter-badge SVG icons (SP / D / F / M / P / A / C / S / T) centered cleanly. */
export const SkillsLetterShowcase = at(tab("skills"), { skillsOverride: M1_LETTER_SKILLS, noSkills: true });

/** Full MK redesigned Skills Discover showcase with starred Top 3 carousel, Top 5 leaderboard, For You, New, and 4 Scenarios. */
export const SkillsRedesign = at(tab("skills"), { skillsOverride: MK_SHOWCASE_SKILLS, noSkills: true });

/** Installed scope showing connected apps and installed skills under the redesigned header and cards. */
export const InstalledShowcase = at(
  (nav) =>
    nav.set((draft) => {
      draft.scope = "mine";
      draft.tab = "skills";
    }),
  { skillsOverride: MK_SHOWCASE_SKILLS, connected: true, held: { notion: "connected", linear: "connected" } },
);

/** Agents tab displaying redesigned 2-column live BloubBot template cards with Bot names as primary headings. */
export const AgentsShowcase = at(tab("agents"), { agentsOverride: M1_SHOWCASE_AGENTS, agentStates: {} });

/**
 * Marketplace mounted inside the real desktop titled window DOM shell
 * (`.app-window > .app-frame.app-frame-edge[data-window-page-kind="titled"] > .window-page`).
 */
export const InWindow: Story = {
  render: (args) => (
    <div class="app-window" style={{ display: "grid", height: "100dvh", "grid-template-rows": "minmax(0, 1fr)" }}>
      <div class="app-frame app-frame-edge" data-window-page-kind="titled" style={{ position: "relative" }}>
        <div class="window-page">
          <MarketplaceStory outcome={args.outcome} skillsOverride={MK_SHOWCASE_SKILLS} noSkills start={tab("skills")} />
        </div>
      </div>
    </div>
  ),
};

/**
 * Desktop window shell exercising the real MK-0 `applyAppFonts({ interfaceFont: "黑体", codeFont: null })`
 * runtime path so Latin text stays proportional ("Inter Variable", "Segoe UI") while Chinese uses 黑体.
 */
export const InWindowHeitiFont: Story = {
  render: (args) => {
    onSettled(() => {
      applyAppFonts({ interfaceFont: "黑体", codeFont: null });
      return () => applyAppFonts({ interfaceFont: null, codeFont: null });
    });
    return (
      <div class="app-window" style={{ display: "grid", height: "100dvh", "grid-template-rows": "minmax(0, 1fr)" }}>
        <div class="app-frame app-frame-edge" data-window-page-kind="titled" style={{ position: "relative" }}>
          <div class="window-page">
            <MarketplaceStory
              outcome={args.outcome}
              skillsOverride={MK_SHOWCASE_SKILLS}
              noSkills
              start={tab("skills")}
            />
          </div>
        </div>
      </div>
    );
  },
};
