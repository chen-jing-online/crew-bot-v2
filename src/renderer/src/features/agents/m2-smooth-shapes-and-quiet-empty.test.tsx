import {
  AVATAR_EXPRESSIONS,
  avatarCandidateSeeds,
  avatarSeedForFace,
  avatarShapeRadii,
  BUILTIN_AVATAR_SILHOUETTES,
  bloubAvatarProfile,
  isBuiltinBloubShape,
  isSmoothRoundedShape,
  LEGACY_SHAPE_FALLBACK,
  NEO_CHARM_SILHOUETTES,
  PICKER_AVATAR_SILHOUETTES,
  PICKER_BASIC_SILHOUETTES,
  SMOOTH_ROUNDED_SILHOUETTES,
  SUPPORTED_AVATAR_SILHOUETTES,
} from "@crewbot/brand/bloub-avatar";
import { createStaticAvatarSvg } from "@crewbot/ui/bloub-avatar";
import { AgentAvatar, BloubAvatarPicker } from "@crewbot/ui/features/agents/AgentAvatar";
import { AgentMemoriesEmpty } from "@crewbot/ui/features/conversation/AgentMemoriesEmpty";
import { SocialFollowToast } from "@crewbot/ui/features/social-follow/SocialFollowToast";
import { SOCIAL_NETWORKS } from "@crewbot/ui/features/social-follow/social-networks";
import { fireEvent, screen, within } from "@solidjs/testing-library";
import type { JSX } from "@solidjs/web";
import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiagramBoardEmpty } from "../../../../../packages/ui/src/features/diagrams/DiagramBoardEmpty";
import { moveView } from "../../../../../packages/ui/src/features/marketplace/marketplace-motion";
import { StaticI18nProvider } from "../../i18n-context";
import { firstRunTransition } from "../onboarding/first-run-transition";
import { ServerInvitesEmpty } from "../servers/ServerInvitesEmpty";

const PROTOCOL_SEED_REGEX = /^[a-z0-9:-]{1,128}$/u;

const cleanups: Array<() => void> = [];

async function settle(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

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

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("M-2 smooth Bot shapes and quiet static empty states", () => {
  it("provides 22 curated picker silhouettes (8 Neo-Charm + 7 smooth + 7 basic) with valid 64-point radii and protocol-safe seed round-trip", () => {
    expect(BUILTIN_AVATAR_SILHOUETTES).toHaveLength(10);
    expect(SMOOTH_ROUNDED_SILHOUETTES).toHaveLength(7);
    expect(NEO_CHARM_SILHOUETTES).toHaveLength(8);
    expect(PICKER_BASIC_SILHOUETTES).toHaveLength(7);
    expect(PICKER_AVATAR_SILHOUETTES).toHaveLength(22);
    expect(SUPPORTED_AVATAR_SILHOUETTES).toHaveLength(25);
    expect(PICKER_AVATAR_SILHOUETTES).toEqual([
      ...NEO_CHARM_SILHOUETTES,
      ...SMOOTH_ROUNDED_SILHOUETTES,
      ...PICKER_BASIC_SILHOUETTES,
    ]);

    for (const shape of SUPPORTED_AVATAR_SILHOUETTES) {
      const radii = avatarShapeRadii(shape);
      expect(radii).toHaveLength(64);
      for (const r of radii) {
        expect(Number.isFinite(r)).toBe(true);
        expect(r).toBeGreaterThan(0);
      }
    }

    const longAgentId = `${"crewbot-curated-agent-code-review-partner-".repeat(4)}tail`;
    const customShapes = [...NEO_CHARM_SILHOUETTES, ...SMOOTH_ROUNDED_SILHOUETTES];
    for (const shape of customShapes) {
      expect(isBuiltinBloubShape(shape)).toBe(false);
      for (const expression of [AVATAR_EXPRESSIONS[0] ?? "neutre", "heureux", "curieux", "surpris"] as const) {
        const seed = avatarSeedForFace("crewbot-curated-agent-code-review-partner", { shape, expression });
        expect(seed).toBe(`crewbot-curated-agent-code-review-partner:s:${shape}:${expression}`);
        expect(PROTOCOL_SEED_REGEX.test(seed)).toBe(true);

        const decoded = bloubAvatarProfile(seed, 185);
        expect(decoded.shape).toBe(shape);
        expect(decoded.expression).toBe(expression);

        const reencoded = avatarSeedForFace(seed, { shape: "maneki", expression: "attentif" });
        expect(reencoded).toBe("crewbot-curated-agent-code-review-partner:s:maneki:attentif");
        expect(PROTOCOL_SEED_REGEX.test(reencoded)).toBe(true);

        const truncatedSeed = avatarSeedForFace(longAgentId, { shape, expression });
        expect(truncatedSeed.length).toBeLessThanOrEqual(128);
        expect(PROTOCOL_SEED_REGEX.test(truncatedSeed)).toBe(true);
        const decodedLong = bloubAvatarProfile(truncatedSeed, null);
        expect(decodedLong.shape).toBe(shape);
        expect(decodedLong.expression).toBe(expression);
      }
    }

    // Legacy pear seed falls back deterministically to daruma.
    expect(bloubAvatarProfile("legacy-bot:s:pear:curieux", 185)).toMatchObject({
      shape: LEGACY_SHAPE_FALLBACK.pear,
      expression: "curieux",
    });

    // Built-in shapes keep exact hash-based seed format and curated defaults.
    expect(bloubAvatarProfile("crewbot-curated-agent-code-review-partner", 215).shape).toBe("triangle");
    for (const builtin of BUILTIN_AVATAR_SILHOUETTES) {
      expect(isBuiltinBloubShape(builtin)).toBe(true);
      const legacySeed = avatarSeedForFace("agent-legacy", { shape: builtin, expression: "attentif" }, "flat");
      expect(legacySeed).toMatch(/^agent-legacy:flat:\d+$/u);
      expect(PROTOCOL_SEED_REGEX.test(legacySeed)).toBe(true);
      const decoded = bloubAvatarProfile(legacySeed, 30);
      expect(decoded.shape).toBe(builtin);
      expect(decoded.expression).toBe("attentif");
    }

    // Candidate generator covers all 22 curated picker silhouettes without looping or emitting excluded shapes.
    const candidates = avatarCandidateSeeds("agent-cand", "agent-cand", 0);
    const seenShapes = new Set<string>(candidates.map((seed) => bloubAvatarProfile(seed, null).shape));
    expect(seenShapes.size).toBe(22);
    for (const excluded of ["pear", "capsule", "squircle", "carre"]) {
      expect(seenShapes.has(excluded)).toBe(false);
    }
  });

  it("renders all 7 smooth rounded shapes via SmoothBloubSvg as valid masked vector SVGs in AgentAvatar and createStaticAvatarSvg", async () => {
    const host = mountUi(() => (
      <div>
        {SMOOTH_ROUNDED_SILHOUETTES.map((shape) => (
          <AgentAvatar
            seed={avatarSeedForFace("render-bot", { shape, expression: "heureux" })}
            hue={185}
            motion="idle"
          />
        ))}
      </div>
    ));
    await settle();

    const svgs = [...host.querySelectorAll('[data-avatar="generated"] svg')];
    expect(svgs).toHaveLength(7);
    for (const [index, shape] of SMOOTH_ROUNDED_SILHOUETTES.entries()) {
      expect(isSmoothRoundedShape(shape)).toBe(true);
      const svg = svgs[index];
      expect(svg?.getAttribute("viewBox")).toBe("-158 -158 316 316");
      expect(svg?.querySelectorAll("img, image")).toHaveLength(0);
      const mask = svg?.querySelector('mask[id^="smooth-bot-mask-"]');
      expect(mask).not.toBeNull();
      const maskPaths = [...(mask?.querySelectorAll("path") ?? [])];
      expect(maskPaths.length).toBeGreaterThanOrEqual(2);
      for (const path of maskPaths) {
        expect((path.getAttribute("d") ?? "").length).toBeGreaterThan(8);
      }
    }

    for (const shape of SMOOTH_ROUNDED_SILHOUETTES) {
      const seed = avatarSeedForFace("static-bot", { shape, expression: "curieux" });
      const staticSvg = createStaticAvatarSvg(seed, 30, null);
      expect(staticSvg).toBeInstanceOf(SVGSVGElement);
      expect(staticSvg.getAttribute("viewBox")).toBe("-158 -158 316 316");
      expect(staticSvg.querySelectorAll("img, image")).toHaveLength(0);
      expect(staticSvg.querySelector('mask[id^="smooth-bot-mask-"]')).not.toBeNull();
      expect(staticSvg.querySelectorAll("path").length).toBeGreaterThanOrEqual(3);
    }
  });

  it("renders all 22 curated shapes in BloubAvatarPicker and selects Neo-Charm, smooth, and basic shapes cleanly", async () => {
    const onSelectShape = vi.fn();
    mountUi(() => (
      <BloubAvatarPicker
        seed="picker-bot"
        hue={215}
        color={null}
        onSelectShape={onSelectShape}
        onSelectExpression={() => {}}
        onSelectColor={() => {}}
        onRandom={() => {}}
      />
    ));
    await settle();

    const shapeGroup = screen.getByRole("group", { name: "头像形状" });
    const shapeButtons = within(shapeGroup).getAllByRole("button");
    expect(shapeButtons).toHaveLength(22);

    await fireEvent.click(within(shapeGroup).getByRole("button", { name: "圆滚达摩" }));
    expect(onSelectShape).toHaveBeenCalledWith("daruma");

    await fireEvent.click(within(shapeGroup).getByRole("button", { name: "团扇" }));
    expect(onSelectShape).toHaveBeenCalledWith("fan");

    await fireEvent.click(within(shapeGroup).getByRole("button", { name: "四叶团子" }));
    expect(onSelectShape).toHaveBeenCalledWith("clover");

    await fireEvent.click(within(shapeGroup).getByRole("button", { name: "柔波徽章" }));
    expect(onSelectShape).toHaveBeenCalledWith("scallop");

    await fireEvent.click(within(shapeGroup).getByRole("button", { name: "柔圆盾徽" }));
    expect(onSelectShape).toHaveBeenCalledWith("shield");

    await fireEvent.click(within(shapeGroup).getByRole("button", { name: "形状 1" }));
    expect(onSelectShape).toHaveBeenCalledWith("cercle");
  });

  it("mounts quiet empty states with zero setInterval timers and zero fake backdrop lists", async () => {
    const intervalSpy = vi.spyOn(window, "setInterval");
    const onCreateRoutine = vi.fn();
    const onAddMemory = vi.fn();
    const onInvite = vi.fn();

    const host = mountUi(() => (
      <div>
        <DiagramBoardEmpty onCreateRoutine={onCreateRoutine} />
        <AgentMemoriesEmpty ownerNoun="agent" ownerLabel="Chief" addDisabled={false} onAdd={onAddMemory} />
        <ServerInvitesEmpty samples={[]} row={() => <div />} disabled={false} onInvite={onInvite} />
      </div>
    ));
    await settle();

    expect(intervalSpy).not.toHaveBeenCalled();
    // None of the 4 empty states render inert demo backdrops or fake sample lists.
    expect(host.querySelectorAll("[inert]")).toHaveLength(0);
    expect(host.querySelectorAll("ul, li")).toHaveLength(0);
    expect(host.querySelectorAll("[data-still], [data-leaving], [data-clearing]")).toHaveLength(0);

    await fireEvent.click(screen.getByRole("button", { name: "创建自动化任务" }));
    expect(onCreateRoutine).toHaveBeenCalledTimes(1);

    await fireEvent.click(screen.getByRole("button", { name: "添加记忆" }));
    expect(onAddMemory).toHaveBeenCalledTimes(1);

    await fireEvent.click(screen.getByRole("button", { name: "邀请成员" }));
    expect(onInvite).toHaveBeenCalledTimes(1);
  });

  it("executes moveView and firstRunTransition synchronously with zero document.startViewTransition calls", async () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(document, "startViewTransition");
    const startViewTransition = vi.fn();
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      writable: true,
      value: startViewTransition,
    });
    cleanups.push(() => {
      if (originalDescriptor) Object.defineProperty(document, "startViewTransition", originalDescriptor);
      else Reflect.deleteProperty(document, "startViewTransition");
    });

    let moved = false;
    moveView(
      "forward",
      () => {
        moved = true;
      },
      true,
    );
    expect(moved).toBe(true);

    let transitioned = false;
    await firstRunTransition("step", () => {
      transitioned = true;
    });
    expect(transitioned).toBe(true);
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it("renders SocialFollowToast cleanly without mascot or flying hearts", async () => {
    const toastHost = mountUi(() => (
      <SocialFollowToast
        step={{
          kind: "posted",
          network: SOCIAL_NETWORKS.x,
          result: "opened",
        }}
        onPost={() => {}}
        onFollow={() => {}}
        onClose={() => {}}
      />
    ));
    await settle();

    expect(toastHost.querySelectorAll("[data-face]")).toHaveLength(0);
    expect(toastHost.querySelectorAll("[data-index]")).toHaveLength(0);
    expect(toastHost.querySelector('svg[data-variant="production"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "关闭" })).toBeInTheDocument();
  });
});
