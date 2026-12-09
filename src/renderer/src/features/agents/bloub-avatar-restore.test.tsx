import { AppLogo } from "@crewbot/brand";
import {
  avatarCandidateSeeds,
  avatarSeedForFace,
  avatarShapeRadii,
  BUILTIN_AVATAR_SILHOUETTES,
  bloubAvatarProfile,
  isNeoCharmShape,
  isSmoothRoundedShape,
  LEGACY_SHAPE_FALLBACK,
  LEGACY_SMOOTH_SILHOUETTES,
  NEO_CHARM_AVATARS,
  NEO_CHARM_SILHOUETTES,
  PICKER_AVATAR_SILHOUETTES,
  PICKER_BASIC_SILHOUETTES,
  SMOOTH_ROUNDED_SILHOUETTES,
  SUPPORTED_AVATAR_SILHOUETTES,
} from "@crewbot/brand/bloub-avatar";
import { FISH_SPECIES_IDS } from "@crewbot/brand/fish-avatar";
import { SCALLOP_LOGO_PATH } from "@crewbot/brand/scallop-logo-shape";
import type { AgentFolderList, AvatarColor, AvatarHue } from "@crewbot/contracts/ipc";
import { ServerPlushLogo } from "@crewbot/ui";
import { createStaticAvatarSvg } from "@crewbot/ui/bloub-avatar";
import { AgentAvatar, BloubAvatarPicker, randomFlatAvatarFace } from "@crewbot/ui/features/agents/AgentAvatar";
import {
  createFirstAgentDraft,
  FIRST_AGENT_SUGGESTIONS,
  type FirstAgentDraft,
  FirstAgentSetup,
} from "@crewbot/ui/features/agents/FirstAgentSetup";
import AgentSettingsPanel from "@crewbot/ui/features/conversation/AgentSettingsPanel";
import { fireEvent, screen, within } from "@solidjs/testing-library";
import type { JSX } from "@solidjs/web";
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_MODELS, storyRuntimeSettings } from "../../preview/fixtures";

const PROTOCOL_SEED_REGEX = /^[a-z0-9:-]{1,128}$/u;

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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mountUi(factory: () => JSX.Element, locale: "zh" | "en" = "zh"): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(() => <StaticI18nProvider locale={locale}>{factory()}</StaticI18nProvider>, host);
  cleanups.push(() => {
    dispose();
    host.remove();
  });
  return host;
}

describe("B-3 interlocked-rings brand mark and Neo-Charm vector avatar catalog", () => {
  it("renders AppLogo and ServerPlushLogo with interlocked rings and zero legacy raster paths", async () => {
    const host = mountUi(() => (
      <div>
        <AppLogo variant="production" size={48} interactive />
        <AppLogo variant="dev" size={24} interactive />
        <ServerPlushLogo seed="server-demo" />
      </div>
    ));
    await settle();

    const logos = screen.getAllByRole("img", { name: /logo/i });
    expect(logos).toHaveLength(2);
    for (const logo of logos) {
      expect(logo.querySelectorAll("path")).toHaveLength(1);
      expect(logo.querySelector("path")?.getAttribute("d")).toBe(SCALLOP_LOGO_PATH);
      expect(logo.querySelectorAll("rect")).toHaveLength(2);
      expect(logo.querySelectorAll("circle")).toHaveLength(0);
      expect(logo.querySelectorAll("image")).toHaveLength(0);
    }

    const serverLogo = host.querySelector('[data-server="server-demo"]');
    expect(serverLogo).not.toBeNull();
    expect(serverLogo?.getAttribute("viewBox")).toBe("0 0 48 48");
    expect(serverLogo?.querySelectorAll("circle")).toHaveLength(1);
    expect(serverLogo?.querySelectorAll("path")).toHaveLength(1);
  });

  it("exposes exactly 22 curated picker silhouettes, excludes pear/capsule/squircle/carre/fish, and migrates pear safely", async () => {
    expect(BUILTIN_AVATAR_SILHOUETTES).toHaveLength(10);
    expect(NEO_CHARM_SILHOUETTES).toHaveLength(8);
    expect(SMOOTH_ROUNDED_SILHOUETTES).toHaveLength(7);
    expect(PICKER_BASIC_SILHOUETTES).toHaveLength(7);
    expect(PICKER_AVATAR_SILHOUETTES).toHaveLength(22);
    expect(SUPPORTED_AVATAR_SILHOUETTES).toHaveLength(25);
    expect(PICKER_AVATAR_SILHOUETTES).toEqual([
      ...NEO_CHARM_SILHOUETTES,
      ...SMOOTH_ROUNDED_SILHOUETTES,
      ...PICKER_BASIC_SILHOUETTES,
    ]);

    const excludedFromPicker = ["pear", "capsule", "squircle", "carre", ...FISH_SPECIES_IDS] as const;
    const pickerIds: readonly string[] = PICKER_AVATAR_SILHOUETTES;
    for (const excluded of excludedFromPicker) {
      expect(pickerIds).not.toContain(excluded);
    }

    // Legacy retired shape ("pear") maps deterministically to "daruma".
    expect(LEGACY_SMOOTH_SILHOUETTES).toEqual(["pear"]);
    expect(LEGACY_SHAPE_FALLBACK.pear).toBe("daruma");
    const activeIds: readonly string[] = SUPPORTED_AVATAR_SILHOUETTES;
    for (const legacyId of LEGACY_SMOOTH_SILHOUETTES) {
      expect(activeIds).not.toContain(legacyId);
      expect(isNeoCharmShape(legacyId)).toBe(false);
      expect(isSmoothRoundedShape(legacyId)).toBe(false);

      const migratedTarget = LEGACY_SHAPE_FALLBACK[legacyId];
      expect(migratedTarget).toBe("daruma");
      expect(isNeoCharmShape(migratedTarget)).toBe(true);
      expect(PICKER_AVATAR_SILHOUETTES).toContain(migratedTarget);

      const legacySeed = `historical-agent:s:${legacyId}:heureux`;
      const profile = bloubAvatarProfile(legacySeed, 215, null);
      expect(profile.shape).toBe(migratedTarget);
      expect(profile.expression).toBe("heureux");

      const normalizedSeed = avatarSeedForFace("historical-agent", { shape: legacyId, expression: "curieux" });
      expect(normalizedSeed).toBe(`historical-agent:s:${migratedTarget}:curieux`);
      expect(PROTOCOL_SEED_REGEX.test(normalizedSeed)).toBe(true);

      const staticSvg = createStaticAvatarSvg(legacySeed, 185, null);
      expect(staticSvg).toBeInstanceOf(SVGSVGElement);
      expect(staticSvg.getAttribute("data-neo-charm")).toBe(migratedTarget);
      expect(staticSvg.querySelectorAll("image, img")).toHaveLength(0);
      expect(staticSvg.querySelector("mask")).not.toBeNull();
    }

    // Automatic hashed seeds and curated defaults stay strictly inside the 22 curated shapes.
    for (let i = 0; i < 60; i += 1) {
      const profile = bloubAvatarProfile(`auto-hashed-bot-${i}`, null);
      expect(pickerIds).toContain(profile.shape);
    }
    for (const curated of ["pr-shepherd", "skill-smith", "campaign-analyst", "dr-eggbot"]) {
      const profile = bloubAvatarProfile(`crewbot-curated-agent-${curated}`, null);
      expect(pickerIds).toContain(profile.shape);
    }

    // Candidate generator covers all 22 curated picker shapes with zero excluded shapes.
    const candidates = avatarCandidateSeeds("agent-cand", "agent-cand", 0);
    const seenShapes = new Set<string>(candidates.map((seed) => bloubAvatarProfile(seed, null).shape));
    expect(seenShapes.size).toBe(22);
    for (const excluded of excludedFromPicker) {
      expect(seenShapes.has(excluded)).toBe(false);
    }

    // randomFlatAvatarFace samples exclusively from the 22 curated shapes.
    for (let step = 0; step < 44; step += 1) {
      const sample = (step + 0.37) / 44;
      const shuffled = randomFlatAvatarFace({ shape: "daruma", expression: "heureux" }, () => sample);
      expect(pickerIds).toContain(shuffled.shape);
      expect(excludedFromPicker).not.toContain(shuffled.shape);
    }
  });

  it("renders all 7 smooth rounded shapes via SmoothBloubSvg with 64-point radii in AgentAvatar and createStaticAvatarSvg", async () => {
    const host = mountUi(() => (
      <div>
        {SMOOTH_ROUNDED_SILHOUETTES.map((shape) => {
          const seed = avatarSeedForFace(`smooth-bot-${shape}`, { shape, expression: "heureux" });
          return <AgentAvatar seed={seed} hue={185} motion="idle" autoPlayIdle={false} />;
        })}
      </div>
    ));
    await settle();

    const svgs = [...host.querySelectorAll('[data-avatar="generated"] svg')];
    expect(svgs).toHaveLength(7);

    for (const [index, shape] of SMOOTH_ROUNDED_SILHOUETTES.entries()) {
      const radii = avatarShapeRadii(shape);
      expect(radii).toHaveLength(64);
      for (const r of radii) {
        expect(Number.isFinite(r)).toBe(true);
        expect(r).toBeGreaterThan(0);
      }

      const svg = svgs[index];
      expect(svg).toBeDefined();
      expect(svg?.getAttribute("viewBox")).toBe("-158 -158 316 316");
      expect(svg?.getAttribute("data-neo-charm")).toBeNull();
      expect(svg?.querySelectorAll("image, img")).toHaveLength(0);
      const mask = svg?.querySelector('mask[id^="smooth-bot-mask-"]');
      expect(mask).not.toBeNull();
      const maskPaths = [...(mask?.querySelectorAll("path") ?? [])];
      expect(maskPaths.length).toBeGreaterThanOrEqual(2);
      for (const path of maskPaths) {
        expect((path.getAttribute("d") ?? "").length).toBeGreaterThan(8);
      }

      const staticSeed = avatarSeedForFace("mention-chip", { shape, expression: "curieux" });
      expect(PROTOCOL_SEED_REGEX.test(staticSeed)).toBe(true);
      const staticSvg = createStaticAvatarSvg(staticSeed, 30, null);
      expect(staticSvg).toBeInstanceOf(SVGSVGElement);
      expect(staticSvg.getAttribute("viewBox")).toBe("-158 -158 316 316");
      expect(staticSvg.querySelector('mask[id^="smooth-bot-mask-"]')).not.toBeNull();
      expect(staticSvg.querySelectorAll("image, img")).toHaveLength(0);
    }
  });

  it("renders all 8 Neo-Charm vector mascots as valid masked SVGs in AgentAvatar and createStaticAvatarSvg", async () => {
    const sampleColors: ReadonlyArray<readonly [AvatarHue | null, AvatarColor | null]> = [
      [0, null],
      [30, null],
      [55, null],
      [150, null],
      [185, null],
      [215, null],
      [null, "#34479c"],
      [null, "#d6b98c"],
    ];

    const host = mountUi(() => (
      <div>
        {NEO_CHARM_AVATARS.map((charm, index) => {
          const palette = sampleColors[index] ?? [215, null];
          const seed = avatarSeedForFace(`charm-bot-${charm.id}`, { shape: charm.id, expression: "heureux" });
          return <AgentAvatar seed={seed} hue={palette[0]} color={palette[1]} motion="idle" autoPlayIdle={false} />;
        })}
      </div>
    ));
    await settle();

    const svgs = [...host.querySelectorAll('[data-avatar="generated"] svg')];
    expect(svgs).toHaveLength(8);

    for (const [index, charm] of NEO_CHARM_AVATARS.entries()) {
      const svg = svgs[index];
      expect(svg).toBeDefined();
      expect(svg?.getAttribute("viewBox")).toBe("-158 -158 316 316");
      expect(svg?.getAttribute("data-neo-charm")).toBe(charm.id);
      expect(svg?.getAttribute("data-neo-charm-motion")).toBe(charm.signatureMotion);
      expect(svg?.querySelectorAll("image, img")).toHaveLength(0);
      expect(svg?.textContent?.trim()).toBe("");

      const mask = svg?.querySelector("mask");
      expect(mask).not.toBeNull();
      const maskPaths = [...(mask?.querySelectorAll("path") ?? [])];
      expect(maskPaths.length).toBeGreaterThanOrEqual(3);
      for (const path of maskPaths) {
        expect((path.getAttribute("d") ?? "").length).toBeGreaterThan(8);
      }

      const staticSeed = avatarSeedForFace("mention-chip", { shape: charm.id, expression: "curieux" });
      expect(PROTOCOL_SEED_REGEX.test(staticSeed)).toBe(true);
      const staticSvg = createStaticAvatarSvg(staticSeed, 30, null);
      expect(staticSvg).toBeInstanceOf(SVGSVGElement);
      expect(staticSvg.getAttribute("viewBox")).toBe("-158 -158 316 316");
      expect(staticSvg.getAttribute("data-neo-charm")).toBe(charm.id);
      expect(staticSvg.querySelectorAll("image, img")).toHaveLength(0);
      expect(staticSvg.querySelector("mask")).not.toBeNull();
    }
  });

  it("renders flat vector BloubBot with zero PlushBot raster images across all legacy and current seeds", async () => {
    const seeds = [
      "chief:flat:0",
      "chief:face:3",
      "chief:expr:smile",
      "chief:stick:guitarist",
      "chief:avatar:1:2",
      "chief:s:daruma:heureux",
      "chief:s:clover:curieux",
      "crewbot-curated-agent-code-review-partner",
      "bare-agent-id",
    ];
    const host = mountUi(() => (
      <div>
        {seeds.map((seed) => (
          <AgentAvatar seed={seed} motion="idle" />
        ))}
      </div>
    ));
    await settle();

    const svgs = [...host.querySelectorAll('[data-avatar="generated"] svg')];
    expect(svgs).toHaveLength(seeds.length);
    for (const svg of svgs) {
      expect(svg.querySelectorAll("image")).toHaveLength(0);
      expect(svg.querySelectorAll("path").length).toBeGreaterThan(0);
    }

    const staticSvg = createStaticAvatarSvg("bare-agent-id", 215, null);
    expect(staticSvg).toBeInstanceOf(SVGSVGElement);
    expect(staticSvg.querySelectorAll("image")).toHaveLength(0);
    expect(staticSvg.querySelectorAll("path").length).toBeGreaterThan(0);
  });

  it("presents 3 labeled shape groups (8 Oriental Charms, 7 Rounded classics, 7 Basic Shapes = 22) in BloubAvatarPicker", async () => {
    const onSelectShape = vi.fn();
    mountUi(
      () => (
        <BloubAvatarPicker
          seed="picker-bot"
          hue={215}
          color={null}
          onSelectShape={onSelectShape}
          onSelectExpression={() => {}}
          onSelectColor={() => {}}
          onRandom={() => {}}
        />
      ),
      "zh",
    );
    await settle();

    const shapesGroup = screen.getByRole("group", { name: "头像形状" });
    const charmGroup = within(shapesGroup).getByRole("group", { name: "东方吉物" });
    const smoothGroup = within(shapesGroup).getByRole("group", { name: "圆润经典" });
    const basicGroup = within(shapesGroup).getByRole("group", { name: "基础几何" });
    expect(Boolean(charmGroup.compareDocumentPosition(smoothGroup) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(smoothGroup.compareDocumentPosition(basicGroup) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    const expectedZhCharmNames = ["圆滚达摩", "小灯笼", "招财猫耳", "祥云团", "小元宝", "竹节芽", "锦鲤尾", "团扇"];
    const charmButtons = within(charmGroup).getAllByRole("button");
    expect(charmButtons).toHaveLength(8);
    expect(charmButtons.map((button) => button.getAttribute("aria-label"))).toEqual(expectedZhCharmNames);

    const expectedZhSmoothNames = ["四叶团子", "五瓣柔花", "糯米圆拱", "软饭团", "柔波徽章", "柔云方枕", "柔圆盾徽"];
    const smoothButtons = within(smoothGroup).getAllByRole("button");
    expect(smoothButtons).toHaveLength(7);
    expect(smoothButtons.map((button) => button.getAttribute("aria-label"))).toEqual(expectedZhSmoothNames);
    expect(smoothButtons.map((button) => button.getAttribute("title"))).toEqual(expectedZhSmoothNames);

    const basicButtons = within(basicGroup).getAllByRole("button");
    expect(basicButtons).toHaveLength(7);
    expect(within(shapesGroup).getAllByRole("button")).toHaveLength(22);

    // Excluded shapes and fish silhouettes must not appear in picker thumbnails.
    const renderedShapes = [...shapesGroup.querySelectorAll<HTMLElement>('[data-avatar="generated"]')].map((el) =>
      el.getAttribute("data-shape"),
    );
    expect(renderedShapes).toEqual([...PICKER_AVATAR_SILHOUETTES]);
    for (const absent of ["pear", "capsule", "squircle", "carre", ...FISH_SPECIES_IDS]) {
      expect(renderedShapes).not.toContain(absent);
    }

    await fireEvent.click(within(charmGroup).getByRole("button", { name: "圆滚达摩" }));
    expect(onSelectShape).toHaveBeenCalledWith("daruma");

    await fireEvent.click(within(charmGroup).getByRole("button", { name: "团扇" }));
    expect(onSelectShape).toHaveBeenCalledWith("fan");

    await fireEvent.click(within(smoothGroup).getByRole("button", { name: "四叶团子" }));
    expect(onSelectShape).toHaveBeenCalledWith("clover");

    await fireEvent.click(within(smoothGroup).getByRole("button", { name: "柔波徽章" }));
    expect(onSelectShape).toHaveBeenCalledWith("scallop");

    await fireEvent.click(within(smoothGroup).getByRole("button", { name: "柔圆盾徽" }));
    expect(onSelectShape).toHaveBeenCalledWith("shield");

    await fireEvent.click(within(basicGroup).getByRole("button", { name: "形状 1" }));
    expect(onSelectShape).toHaveBeenCalledWith("cercle");

    cleanups.pop()?.();
    document.body.innerHTML = "";

    mountUi(
      () => (
        <BloubAvatarPicker
          seed="picker-bot"
          hue={215}
          color={null}
          onSelectShape={() => {}}
          onSelectExpression={() => {}}
          onSelectColor={() => {}}
          onRandom={() => {}}
        />
      ),
      "en",
    );
    await settle();

    const enCharmGroup = screen.getByRole("group", { name: "Oriental Charms" });
    const enSmoothGroup = screen.getByRole("group", { name: "Rounded classics" });
    const enBasicGroup = screen.getByRole("group", { name: "Basic Shapes" });
    expect(Boolean(enCharmGroup.compareDocumentPosition(enSmoothGroup) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(enSmoothGroup.compareDocumentPosition(enBasicGroup) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    const expectedEnCharmNames = [
      "Daruma",
      "Lantern",
      "Lucky Cat",
      "Auspicious Cloud",
      "Gold Ingot",
      "Bamboo Sprout",
      "Koi",
      "Round Fan",
    ];
    expect(
      within(enCharmGroup)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(expectedEnCharmNames);

    const expectedEnSmoothNames = ["Clover", "Blossom", "Mochi", "Onigiri", "Scallop", "Pillow", "Shield"];
    expect(
      within(enSmoothGroup)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(expectedEnSmoothNames);
    expect(within(enBasicGroup).getAllByRole("button")).toHaveLength(7);
  });

  it("preserves centered D0 and 560px dialog layouts and opens zero-plush BloubAvatarPicker popovers", async () => {
    const sampleFolders: AgentFolderList = {
      workspace: "/tmp/ws",
      shared: "/tmp/shared",
      folders: [],
      excluded: [],
    };
    const unchanged = async () => ({ outcome: "cancelled" as const, list: sampleFolders });
    const folders = {
      list: async () => sampleFolders,
      choose: unchanged,
      add: unchanged,
      remove: unchanged,
      drop: unchanged,
      exclude: unchanged,
      addExclusion: unchanged,
      include: unchanged,
    };

    mountUi(() => (
      <AgentSettingsPanel
        agent={STORY_AGENT}
        runtimeSettings={storyRuntimeSettings(STORY_AGENT)}
        agentStatus={STORY_AGENT_STATUS}
        modelOptions={STORY_MODELS}
        working={false}
        autoApprove={true}
        folders={folders}
        onClose={() => {}}
        onUpdateAgent={async () => {}}
        onUpdateRuntimeSettings={async () => true}
        onSetAgentAvatar={async () => {}}
      />
    ));
    await settle();

    expect(screen.getByRole("dialog", { name: `${STORY_AGENT.name} · 设置` })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "助手设置" })).toBeInTheDocument();
    const settingsEditButtons = screen.getAllByRole("button", { name: "编辑助手头像" });
    const openSettingsPicker = settingsEditButtons[1];
    if (!openSettingsPicker) throw new Error("Expected AgentSettingsPanel edit avatar button");
    await fireEvent.click(openSettingsPicker);
    await settle();

    expect(screen.getByRole("dialog", { name: "头像编辑器" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "头像形状" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "东方吉物" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "圆润经典" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "基础几何" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "头像眼睛" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "头像颜色" })).toBeInTheDocument();
    expect(screen.queryByText("头像风格")).toBeNull();
    expect(screen.queryByText("毛绒")).toBeNull();
    expect(screen.queryByText("Plush")).toBeNull();

    cleanups.pop()?.();
    document.body.innerHTML = "";

    function SetupHarness() {
      const [draft, setDraft] = createSignal<FirstAgentDraft>(createFirstAgentDraft(() => 0));
      return (
        <FirstAgentSetup
          value={draft()}
          suggestions={FIRST_AGENT_SUGGESTIONS}
          mode="additional"
          modelOptions={STORY_MODELS}
          agentStatus={STORY_AGENT_STATUS}
          onChange={setDraft}
          onSubmit={() => {}}
          onCancel={() => {}}
        />
      );
    }

    mountUi(() => <SetupHarness />);
    await settle();

    expect(screen.getByRole("dialog", { name: "新建助手" })).toBeInTheDocument();
    const setupEditButtons = screen.getAllByRole("button", { name: "编辑助手头像" });
    const openSetupPicker = setupEditButtons[1];
    if (!openSetupPicker) throw new Error("Expected FirstAgentSetup edit avatar button");
    await fireEvent.click(openSetupPicker);
    await settle();

    expect(screen.getByRole("dialog", { name: "头像编辑器" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "头像形状" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "东方吉物" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "圆润经典" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "基础几何" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "头像眼睛" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "头像颜色" })).toBeInTheDocument();
    expect(screen.queryByText("毛绒")).toBeNull();
  });
});
