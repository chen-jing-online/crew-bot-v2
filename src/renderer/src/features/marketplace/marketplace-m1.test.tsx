import {
  DINGTALK_MARK_PATH,
  FEISHU_BOTTOM_WING_PATH,
  FEISHU_FOLD_SHADOW_PATH,
  FEISHU_MARK_PATH,
  FEISHU_TOP_WING_PATH,
  QQ_MARK_PATH,
  WECOM_MARK_PATH,
} from "@crewbot/brand/connector-mark-shape";
import type { MarketplaceAgentSummary, MarketplaceSkillSummary } from "@crewbot/contracts/ipc";
import {
  DingTalkMark,
  DingTalkTile,
  FeishuMark,
  FeishuTile,
  QQMark,
  QQTile,
  WeComMark,
  WeComTile,
} from "@crewbot/ui/features/settings/brand-marks";
import { render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { MarketplaceStory } from "../../../stories/marketplace-story-support";

const LEGACY_HAND_DRAWN_PATHS = {
  feishu:
    "M3 9.6 13.1 4.7c1.5-.7 3.3 0 3.9 1.5l1 2.5L8.2 13.5Z M8.2 13.5 21 8.4l-3.5 8.2c-.8 1.8-2.9 2.6-4.7 1.8L4.4 14.9c1.3.2 2.6-.3 3.8-1.4Z",
  qq: "M12 3c-3.3 0-5.5 2.6-5.5 6.1v1.3c-.9 1.2-1.8 2.8-1.8 4.3 0 .8.3 1.2.7 1.2.3 0 .7-.3 1-.8.3 1 .9 1.9 1.6 2.6-1.1.4-1.8 1-1.8 1.6 0 .9 1.6 1.7 3.5 1.7 1 0 1.8-.2 2.3-.5.5.3 1.4.5 2.3.5 1.9 0 3.5-.8 3.5-1.7 0-.6-.7-1.2-1.8-1.6.7-.7 1.3-1.6 1.6-2.6.3.5.7.8 1 .8.4 0 .7-.4.7-1.2 0-1.5-.9-3.1-1.8-4.3V9.1C17.5 5.6 15.3 3 12 3Z",
  wecom:
    "M9.5 4C5.4 4 2 6.8 2 10.3c0 2 1.1 3.7 2.8 4.9L4.2 17.5l2.7-1.4c.8.2 1.7.4 2.6.4h.4a5.6 5.6 0 0 1-.2-1.5c0-3.6 3.4-6.4 7.6-6.4h.3C16.9 6 13.6 4 9.5 4Z M17.1 10c-3.3 0-5.9 2.2-5.9 4.9s2.6 4.9 5.9 4.9c.7 0 1.3-.1 1.9-.3l2.1 1.1-.5-1.8c1.5-.9 2.4-2.3 2.4-3.9 0-2.7-2.6-4.9-5.9-4.9Z",
  dingtalk:
    "M5 4.5c4.6 1.6 9.6 2.2 14.3 1.9-.7 2.6-2.4 4.6-4.9 5.6l2.4.2-3.6 5.3.6-3.2-4.3-.6 2.3-1.6C8.4 10.9 6 8.2 5 4.5Z M8.6 19.5l2.2-3.4 1.3.2Z",
} as const;

const SAMPLE_AGENTS: readonly MarketplaceAgentSummary[] = [
  {
    id: "agent-code-review",
    category: "coding",
    name: "代码变更审查员",
    title: "逐行审阅提交差异并定位高危缺陷",
    description: "辅助开发团队在合并前发现回归与安全隐患。",
    creatorName: "sean",
    version: 4,
    installs: 520,
    featured: true,
    verified: true,
    avatarSeed: "code-review-partner",
    avatarHue: 215,
    avatarUrl: null,
    skillCount: 2,
    routineCount: 1,
    activeRoutineCount: 1,
    updatedAt: "2026-10-12T08:00:00.000Z",
  },
  {
    id: "agent-sec-audit",
    category: "research",
    name: "安全审查专家",
    title: "",
    description: "排查依赖漏洞、权限越界与敏感凭证泄露。",
    creatorName: "sean",
    version: 2,
    installs: 310,
    featured: true,
    verified: false,
    avatarSeed: "security-auditor",
    avatarHue: 0,
    avatarUrl: null,
    skillCount: 1,
    routineCount: 0,
    activeRoutineCount: 0,
    updatedAt: "2026-10-11T08:00:00.000Z",
  },
];

const SAMPLE_SKILLS: readonly MarketplaceSkillSummary[] = [
  {
    id: "skill-sp",
    slug: "superpowers",
    name: "Superpowers",
    tagline: "规范研发流程与代码评审。",
    description: "规范研发流程与代码评审。",
    category: "coding",
    creatorName: "obra",
    version: 1,
    installs: 420,
    featured: true,
    verified: true,
    section: "for-you",
    iconUrl: `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16"/><text x="32" y="40">SP</text></svg>')}`,
    updatedAt: "2026-10-12T08:00:00.000Z",
  },
  {
    id: "skill-fallback",
    slug: "plain-skill",
    name: "Plain Skill",
    tagline: "无图标回退示例。",
    description: "无图标回退示例。",
    category: "coding",
    creatorName: "school",
    version: 1,
    installs: 120,
    featured: false,
    verified: false,
    section: "for-you",
    iconUrl: null,
    updatedAt: "2026-10-12T08:00:00.000Z",
  },
];

afterEach(() => {
  document.body.innerHTML = "";
});

describe("M-1 official connector vector marks and marketplace cards", () => {
  it("uses official SVG paths rather than legacy hand-drawn placeholders and renders all 4 domestic brand tiles and marks", () => {
    expect(FEISHU_MARK_PATH).not.toBe(LEGACY_HAND_DRAWN_PATHS.feishu);
    expect(FEISHU_TOP_WING_PATH.startsWith("M135.837 130.957")).toBe(true);
    expect(FEISHU_BOTTOM_WING_PATH.startsWith("M102.581 204.609")).toBe(true);
    expect(FEISHU_FOLD_SHADOW_PATH.startsWith("M229.566 100.517")).toBe(true);

    expect(QQ_MARK_PATH).not.toBe(LEGACY_HAND_DRAWN_PATHS.qq);
    expect(QQ_MARK_PATH.startsWith("M21.395 15.035")).toBe(true);

    expect(WECOM_MARK_PATH).not.toBe(LEGACY_HAND_DRAWN_PATHS.wecom);
    expect(WECOM_MARK_PATH.startsWith("m17.326 8.158")).toBe(true);

    expect(DINGTALK_MARK_PATH).not.toBe(LEGACY_HAND_DRAWN_PATHS.dingtalk);
    expect(DINGTALK_MARK_PATH.startsWith("M573.7 252.5")).toBe(true);

    render(() => (
      <section aria-label="Official brand marks">
        <fieldset aria-label="FeishuTile">
          <FeishuTile />
        </fieldset>
        <fieldset aria-label="WeComTile">
          <WeComTile />
        </fieldset>
        <fieldset aria-label="DingTalkTile">
          <DingTalkTile />
        </fieldset>
        <fieldset aria-label="QQTile">
          <QQTile />
        </fieldset>
        <fieldset aria-label="FeishuMark">
          <FeishuMark />
        </fieldset>
        <fieldset aria-label="WeComMark">
          <WeComMark />
        </fieldset>
        <fieldset aria-label="DingTalkMark">
          <DingTalkMark />
        </fieldset>
        <fieldset aria-label="QQMark">
          <QQMark />
        </fieldset>
      </section>
    ));

    const feishuTileGroup = screen.getByRole("group", { name: "FeishuTile" });
    expect(feishuTileGroup.querySelector('[aria-hidden="true"]')?.getAttribute("viewBox")).toBe("0 0 256 256");
    const feishuFills = [...feishuTileGroup.querySelectorAll("path")].map((path) => path.getAttribute("fill"));
    expect(feishuFills).toEqual(["#00D6B9", "#3370FF", "#133C9A"]);

    const wecomTileGroup = screen.getByRole("group", { name: "WeComTile" });
    expect(wecomTileGroup.querySelector("rect")?.getAttribute("fill")).toBe("#2B7CE9");
    expect(wecomTileGroup.querySelector("path")?.getAttribute("d")).toBe(WECOM_MARK_PATH);

    const dingtalkTileGroup = screen.getByRole("group", { name: "DingTalkTile" });
    expect(dingtalkTileGroup.querySelector("g")?.getAttribute("transform")).toBe("scale(0.0234375)");
    expect(dingtalkTileGroup.querySelector("path")?.getAttribute("d")).toBe(DINGTALK_MARK_PATH);

    const qqTileGroup = screen.getByRole("group", { name: "QQTile" });
    expect(qqTileGroup.querySelector("rect")?.getAttribute("fill")).toBe("#1EBAFC");
    expect(qqTileGroup.querySelector("path")?.getAttribute("d")).toBe(QQ_MARK_PATH);

    const feishuMarkGroup = screen.getByRole("group", { name: "FeishuMark" });
    expect(feishuMarkGroup.querySelectorAll("path")).toHaveLength(3);

    const dingtalkMarkGroup = screen.getByRole("group", { name: "DingTalkMark" });
    expect(dingtalkMarkGroup.querySelector("g")?.getAttribute("transform")).toBe("scale(0.0234375)");
    expect(dingtalkMarkGroup.querySelector("path")?.getAttribute("d")).toBe(DINGTALK_MARK_PATH);

    expect(screen.getByRole("group", { name: "WeComMark" }).querySelector("path")?.getAttribute("d")).toBe(
      WECOM_MARK_PATH,
    );
    expect(screen.getByRole("group", { name: "QQMark" }).querySelector("path")?.getAttribute("d")).toBe(QQ_MARK_PATH);
  });

  it("renders redesigned agent template cards with Bot name as h3, description body, data-avatar-hover and motion=always flat BloubBot", async () => {
    render(() => (
      <MarketplaceStory
        outcome="connects"
        agentsOverride={SAMPLE_AGENTS}
        agentStates={{}}
        start={(nav) =>
          nav.set((draft) => {
            draft.scope = "discover";
            draft.tab = "agents";
          })
        }
      />
    ));

    const firstHeadings = await screen.findAllByRole("heading", { level: 3, name: "代码变更审查员" });
    const secondHeadings = await screen.findAllByRole("heading", { level: 3, name: "安全审查专家" });
    const firstCard = firstHeadings[0]?.closest("article");
    const secondCard = secondHeadings[0]?.closest("article");

    expect(firstCard).not.toBeNull();
    expect(secondCard).not.toBeNull();
    expect(firstCard?.hasAttribute("data-avatar-hover")).toBe(true);
    expect(secondCard?.hasAttribute("data-avatar-hover")).toBe(true);
    expect(firstCard?.querySelector("p")?.textContent).toBe("逐行审阅提交差异并定位高危缺陷");
    expect(secondCard?.querySelector("p")?.textContent).toBe("排查依赖漏洞、权限越界与敏感凭证泄露。");
    expect(firstCard?.classList.contains("marketplace-purpose-card")).toBe(false);
    expect(firstCard?.classList.contains("marketplace-agent-card")).toBe(true);

    for (const card of [firstCard, secondCard]) {
      const avatar = card?.querySelector('[data-avatar="generated"]');
      expect(avatar).not.toBeNull();
      expect(avatar?.classList.contains("agent-avatar-motion-always")).toBe(true);
      expect(avatar?.querySelectorAll("image")).toHaveLength(0);
      expect(avatar?.querySelectorAll("path").length).toBeGreaterThan(0);
    }
  });

  it("renders official connector cards and skill cards with centered icon media and fallback marks", async () => {
    const { unmount } = render(() => (
      <MarketplaceStory
        outcome="connects"
        start={(nav) =>
          nav.set((draft) => {
            draft.scope = "discover";
            draft.tab = "apps";
          })
        }
      />
    ));

    const feishuHeading = (await screen.findAllByRole("heading", { level: 3, name: "Feishu" }))[0];
    const dingtalkHeading = (await screen.findAllByRole("heading", { level: 3, name: "DingTalk" }))[0];
    const wecomHeading = (await screen.findAllByRole("heading", { level: 3, name: "WeCom" }))[0];
    const qqHeading = (await screen.findAllByRole("heading", { level: 3, name: "QQ" }))[0];

    const feishuCard = feishuHeading?.closest("article");
    expect(feishuCard?.querySelector("path")?.getAttribute("d")).toBe(FEISHU_TOP_WING_PATH);
    expect(dingtalkHeading?.closest("article")?.querySelector("path")?.getAttribute("d")).toBe(DINGTALK_MARK_PATH);
    expect(wecomHeading?.closest("article")?.querySelector("path")?.getAttribute("d")).toBe(WECOM_MARK_PATH);
    expect(qqHeading?.closest("article")?.querySelector("path")?.getAttribute("d")).toBe(QQ_MARK_PATH);

    unmount();

    render(() => (
      <MarketplaceStory
        outcome="connects"
        skillsOverride={SAMPLE_SKILLS}
        noSkills
        start={(nav) =>
          nav.set((draft) => {
            draft.scope = "discover";
            draft.tab = "skills";
          })
        }
      />
    ));

    const spCard = (await screen.findAllByRole("heading", { level: 3, name: "Superpowers" }))[0]?.closest("article");
    const fallbackCard = (await screen.findAllByRole("heading", { level: 3, name: "Plain Skill" }))[0]?.closest(
      "article",
    );

    expect(spCard?.querySelector('[data-kind="icon"] img')).not.toBeNull();
    expect(fallbackCard?.querySelector('[data-kind="none"] path')).not.toBeNull();
  });
});
