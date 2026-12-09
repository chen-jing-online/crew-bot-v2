import {
  AVATAR_EXPRESSIONS,
  avatarSeedForFace,
  bloubAvatarProfile,
  LEGACY_SHAPE_FALLBACK,
  NEO_CHARM_AVATARS,
  NEO_CHARM_SILHOUETTES,
  PICKER_BASIC_SILHOUETTES,
  SMOOTH_ROUNDED_SILHOUETTES,
} from "@crewbot/brand/bloub-avatar";
import type { AvatarMood } from "@crewbot/brand/bloub-avatar-motion";
import {
  AgentAvatar,
  BloubAvatarPicker,
  IDLE_AUTONOMOUS_ACTIONS,
  seedStaggerMs,
} from "@crewbot/ui/features/agents/AgentAvatar";
import { STATE_BY_ID } from "@norbert_bodziony/bloub";
import { fireEvent } from "@solidjs/testing-library";
import type { JSX } from "@solidjs/web";
import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";

const MARKETPLACE_TOP_FIVE_SEEDS = [
  "school-agent-office-doc-assistant",
  "school-agent-cn-social-writer",
  "school-agent-contract-reviewer",
  "school-agent-print3d-preflight-slicer-bot",
  "grokbot-agent-bambu-iot-maker-bot",
] as const;

const cleanups: Array<() => void> = [];

function stubReducedMotion(matches: boolean): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matches && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

function mountUi(factory: () => JSX.Element): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(() => <StaticI18nProvider locale="zh">{factory()}</StaticI18nProvider>, host);
  flush();
  cleanups.push(() => {
    dispose();
    host.remove();
  });
  return host;
}

function setWindowFocused(focused: boolean): void {
  window.dispatchEvent(new Event(focused ? "focus" : "blur"));
  flush();
}

function advanceTimers(ms: number): void {
  vi.advanceTimersByTime(ms);
  flush();
}

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("POLISH-4 default bot eye diversification, Neo-Charm signature motions, and staggered 5s autonomous idle actions", () => {
  it("scatters default static expressions for the 5 marketplace seeds and round-trips Neo-Charm & Basic seeds cleanly", () => {
    const expressions = MARKETPLACE_TOP_FIVE_SEEDS.map((seed) => bloubAvatarProfile(seed, null).expression);
    expect(new Set(expressions).size).toBeGreaterThanOrEqual(4);

    // Explicit :s:<neo-charm|smooth>:<expression> and basic picker seeds round-trip all 16 expressions.
    for (const expression of AVATAR_EXPRESSIONS) {
      const charmShape = NEO_CHARM_SILHOUETTES[0];
      const charmSeed = avatarSeedForFace("custom-agent", { shape: charmShape, expression });
      expect(bloubAvatarProfile(charmSeed, 185)).toMatchObject({ shape: charmShape, expression });

      const smoothShape = SMOOTH_ROUNDED_SILHOUETTES[0];
      const smoothSeed = avatarSeedForFace("custom-agent", { shape: smoothShape, expression });
      expect(bloubAvatarProfile(smoothSeed, 185)).toMatchObject({ shape: smoothShape, expression });

      const builtinShape = PICKER_BASIC_SILHOUETTES[0];
      const legacySeed = avatarSeedForFace("custom-agent", { shape: builtinShape, expression }, "flat");
      expect(bloubAvatarProfile(legacySeed, 185)).toMatchObject({ shape: builtinShape, expression });

      // Retired legacy custom seed ("pear") migrates deterministically to "daruma" while keeping expression.
      expect(bloubAvatarProfile(`custom-agent:s:pear:${expression}`, 185)).toMatchObject({
        shape: LEGACY_SHAPE_FALLBACK.pear,
        expression,
      });
    }
  });

  it("restricts autonomous actions strictly to baseBody-safe states with upgraded micro-motions and staggered delays", () => {
    expect(IDLE_AUTONOMOUS_ACTIONS.length).toBeGreaterThanOrEqual(10);
    for (const action of IDLE_AUTONOMOUS_ACTIONS) {
      const stateInfo = STATE_BY_ID.get(action.state);
      expect(stateInfo?.baseBody).toBe(true);
      expect(action.state).not.toBe("notify");
      expect(action.microMotion).not.toBe("none");
      expect(action.holdMs).toBeGreaterThanOrEqual(1_100);
      expect(action.holdMs).toBeLessThanOrEqual(1_800);
    }

    // Covers signature mascot motion, wink, curious peek, happy crescent, surprised sparkle, confident smile, sleepy blink.
    expect(IDLE_AUTONOMOUS_ACTIONS.some((a) => a.microMotion === "signature")).toBe(true);
    expect(IDLE_AUTONOMOUS_ACTIONS.some((a) => a.state === "wink")).toBe(true);
    expect(IDLE_AUTONOMOUS_ACTIONS.some((a) => a.expression === "curieux" && a.microMotion === "peek")).toBe(true);
    expect(IDLE_AUTONOMOUS_ACTIONS.some((a) => a.expression === "heureux")).toBe(true);
    expect(IDLE_AUTONOMOUS_ACTIONS.some((a) => a.expression === "surpris" && a.microMotion === "sparkle")).toBe(true);
    expect(IDLE_AUTONOMOUS_ACTIONS.some((a) => a.expression === "fier")).toBe(true);
    expect(IDLE_AUTONOMOUS_ACTIONS.some((a) => a.expression === "somnolent")).toBe(true);

    const staggers = MARKETPLACE_TOP_FIVE_SEEDS.map((seed) => seedStaggerMs(seed));
    for (const delay of staggers) {
      expect(delay).toBeGreaterThanOrEqual(1_000);
      expect(delay).toBeLessThanOrEqual(4_800);
    }
    expect(new Set(staggers).size).toBeGreaterThanOrEqual(4);
  });

  it("plays a staggered idle action within 5s, triggers Neo-Charm signature micro-motion, and cycles without repeating", () => {
    vi.useFakeTimers();
    stubReducedMotion(false);
    const seed = avatarSeedForFace("neo-charm-idle", { shape: "lantern", expression: "attentif" });
    const resting = bloubAvatarProfile(seed, null).expression;
    const host = mountUi(() => <AgentAvatar seed={seed} motion="hover" />);
    // Deterministic random sequence after mount: action #0 ("wink" + "signature"), jitter 0, then distinct next action.
    const rolls = [0.01, 0.5, 0.45, 0.5];
    let cursor = 0;
    vi.spyOn(Math, "random").mockImplementation(() => {
      const value = rolls[cursor % rolls.length] ?? 0.5;
      cursor += 1;
      return value;
    });
    setWindowFocused(true);
    const avatar = host.querySelector<HTMLElement>('[data-avatar="generated"]');
    const svg = host.querySelector<SVGSVGElement>("svg[data-neo-charm='lantern']");
    expect(avatar).not.toBeNull();
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("data-neo-charm-motion")).toBe("lantern-swing");
    expect(avatar?.getAttribute("data-expression")).toBe(resting);
    expect(avatar?.getAttribute("data-avatar-state")).toBe("idle");
    expect(avatar?.getAttribute("data-micro-motion")).toBeNull();

    const stagger = seedStaggerMs(seed);
    expect(stagger).toBeLessThanOrEqual(4_800);

    // Advance right to the staggered first trigger -> signature micro-motion + wink plays.
    advanceTimers(stagger);
    const firstState = avatar?.getAttribute("data-avatar-state");
    const firstExpr = avatar?.getAttribute("data-expression");
    expect(firstState !== "idle" || firstExpr !== resting).toBe(true);
    expect(firstState).not.toBe("notify");
    expect(avatar?.getAttribute("data-micro-motion")).toBe("signature");
    expect(svg?.getAttribute("data-micro-motion")).toBe("signature");

    // After max holdMs (1800ms), returns smoothly to resting expression, idle state, and cleared micro-motion.
    advanceTimers(1_800);
    expect(avatar?.getAttribute("data-avatar-state")).toBe("idle");
    expect(avatar?.getAttribute("data-expression")).toBe(resting);
    expect(avatar?.getAttribute("data-micro-motion")).toBeNull();

    // Advancing to the ~5s cadence mark triggers action #2, distinct from action #1.
    advanceTimers(3_300);
    const secondState = avatar?.getAttribute("data-avatar-state");
    const secondExpr = avatar?.getAttribute("data-expression");
    expect(secondState !== "idle" || secondExpr !== resting).toBe(true);
    expect(`${secondState}:${secondExpr}`).not.toBe(`${firstState}:${firstExpr}`);
    expect(avatar?.getAttribute("data-micro-motion")).not.toBeNull();
  });

  it("never triggers autonomous actions or signature micro-motions under prefers-reduced-motion or autoPlayIdle={false}", () => {
    vi.useFakeTimers();

    // Case 1: prefers-reduced-motion: reduce across Neo-Charm mascots (even when window is focused)
    stubReducedMotion(true);
    const charmSeed = avatarSeedForFace("reduced-charm", { shape: "daruma", expression: "curieux" });
    const resting = bloubAvatarProfile(charmSeed, null).expression;
    const reducedHost = mountUi(() => <AgentAvatar seed={charmSeed} motion="hover" />);
    setWindowFocused(true);
    const reducedAvatar = reducedHost.querySelector<HTMLElement>('[data-avatar="generated"]');
    const reducedSvg = reducedHost.querySelector<SVGSVGElement>("svg[data-neo-charm='daruma']");
    advanceTimers(15_000);
    expect(reducedAvatar?.getAttribute("data-avatar-state")).toBe("idle");
    expect(reducedAvatar?.getAttribute("data-expression")).toBe(resting);
    expect(reducedAvatar?.getAttribute("data-micro-motion")).toBeNull();
    expect(reducedSvg?.getAttribute("data-micro-motion")).toBeNull();

    // Working mood also disables breathing under prefers-reduced-motion.
    const reducedWorkingHost = mountUi(() => <AgentAvatar seed={charmSeed} mood="working" activity="searching" />);
    const reducedWorkingAvatar = reducedWorkingHost.querySelector<HTMLElement>('[data-avatar="generated"]');
    expect(reducedWorkingAvatar?.getAttribute("data-breathe")).toBeNull();

    // Smooth rounded shapes also render via SmoothBloubSvg and stay frozen under prefers-reduced-motion.
    const smoothSeed = avatarSeedForFace("reduced-smooth", { shape: "scallop", expression: "heureux" });
    const reducedSmoothHost = mountUi(() => <AgentAvatar seed={smoothSeed} motion="hover" />);
    const reducedSmoothAvatar = reducedSmoothHost.querySelector<HTMLElement>('[data-avatar="generated"]');
    expect(reducedSmoothAvatar?.querySelector('mask[id^="smooth-bot-mask-"]')).not.toBeNull();
    advanceTimers(15_000);
    expect(reducedSmoothAvatar?.getAttribute("data-avatar-state")).toBe("idle");
    expect(reducedSmoothAvatar?.getAttribute("data-expression")).toBe("heureux");
    expect(reducedSmoothAvatar?.getAttribute("data-micro-motion")).toBeNull();

    // Case 2: explicit autoPlayIdle={false}
    stubReducedMotion(false);
    const seed = MARKETPLACE_TOP_FIVE_SEEDS[1];
    const seedResting = bloubAvatarProfile(seed, null).expression;
    const staticHost = mountUi(() => <AgentAvatar seed={seed} motion="hover" autoPlayIdle={false} />);
    setWindowFocused(true);
    const staticAvatar = staticHost.querySelector<HTMLElement>('[data-avatar="generated"]');
    advanceTimers(15_000);
    expect(staticAvatar?.getAttribute("data-avatar-state")).toBe("idle");
    expect(staticAvatar?.getAttribute("data-expression")).toBe(seedResting);
    expect(staticAvatar?.getAttribute("data-micro-motion")).toBeNull();

    // Case 3: BloubAvatarPicker keeps all 22 shape (8 Neo-Charm + 7 Smooth + 7 Basic) + 16 eye preview cells static
    const pickerHost = mountUi(() => (
      <BloubAvatarPicker
        seed={seed}
        hue={215}
        color={null}
        onSelectShape={() => {}}
        onSelectExpression={() => {}}
        onSelectColor={() => {}}
        onRandom={() => {}}
      />
    ));
    setWindowFocused(true);
    const snapshot = () =>
      [...pickerHost.querySelectorAll<HTMLElement>('[data-avatar="generated"]')].map(
        (node) =>
          `${node.getAttribute("data-avatar-state")}:${node.getAttribute("data-expression")}:${node.getAttribute("data-micro-motion") ?? ""}`,
      );
    const before = snapshot();
    expect(before).toHaveLength(38);
    advanceTimers(15_000);
    expect(snapshot()).toEqual(before);

    // Case 4: Unfocused window pauses autonomous idle playback
    const blurredHost = mountUi(() => <AgentAvatar seed={seed} motion="hover" />);
    setWindowFocused(false);
    const blurredAvatar = blurredHost.querySelector<HTMLElement>('[data-avatar="generated"]');
    advanceTimers(15_000);
    expect(blurredAvatar?.getAttribute("data-avatar-state")).toBe("idle");
    expect(blurredAvatar?.getAttribute("data-expression")).toBe(seedResting);
    expect(blurredAvatar?.getAttribute("data-micro-motion")).toBeNull();
  });

  it("yields to working mood, hover micro-bounce, and off-screen IntersectionObserver pauses without conflict", () => {
    vi.useFakeTimers();
    stubReducedMotion(false);

    const intersectNotifiers: Array<(intersecting: boolean) => void> = [];
    const notifyIntersect = (isIntersecting: boolean) => {
      for (const notify of intersectNotifiers) notify(isIntersecting);
      flush();
    };
    const emptyRect: DOMRectReadOnly = {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      top: 0,
      right: 100,
      bottom: 100,
      left: 0,
      toJSON: () => ({}),
    };
    class MockIntersectionObserver implements IntersectionObserver {
      readonly #callback: IntersectionObserverCallback;
      readonly root = null;
      readonly rootMargin = "";
      readonly scrollMargin = "";
      readonly thresholds: readonly number[] = [];
      constructor(callback: IntersectionObserverCallback) {
        this.#callback = callback;
      }
      observe(target: Element): void {
        intersectNotifiers.push((isIntersecting: boolean) => {
          const entry: IntersectionObserverEntry = {
            boundingClientRect: emptyRect,
            intersectionRatio: isIntersecting ? 1 : 0,
            intersectionRect: emptyRect,
            isIntersecting,
            rootBounds: null,
            target,
            time: Date.now(),
          };
          this.#callback([entry], this);
        });
      }
      disconnect(): void {}
      unobserve(): void {}
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);

    const seed = avatarSeedForFace("working-charm", { shape: "koi", expression: "curieux" });
    const resting = bloubAvatarProfile(seed, null).expression;
    const [mood, setMood] = createSignal<AvatarMood>("working");
    const host = mountUi(() => (
      <div data-avatar-hover="">
        <AgentAvatar seed={seed} mood={mood()} motion="hover" />
      </div>
    ));
    setWindowFocused(true);
    const avatar = host.querySelector<HTMLElement>('[data-avatar="generated"]');
    const wrapper = host.querySelector<HTMLElement>("[data-avatar-hover]");
    expect(avatar).not.toBeNull();
    expect(wrapper).not.toBeNull();

    // While mood="working", autonomous idle action never overrides "attentif" and breathing is active.
    advanceTimers(10_000);
    expect(avatar?.getAttribute("data-expression")).toBe("attentif");
    expect(avatar?.getAttribute("data-avatar-state")).toBe("idle");
    expect(avatar?.getAttribute("data-breathe")).toBe("0.03");

    // Switch to idle while scrolled out of view -> stays paused at rest.
    setMood("idle");
    notifyIntersect(false);
    advanceTimers(10_000);
    expect(avatar?.getAttribute("data-expression")).toBe(resting);
    expect(avatar?.getAttribute("data-avatar-state")).toBe("idle");
    expect(avatar?.getAttribute("data-micro-motion")).toBeNull();

    // Scroll back into view -> resumes staggered autonomous playback within 5s.
    notifyIntersect(true);
    advanceTimers(seedStaggerMs(seed));
    expect(
      avatar?.getAttribute("data-avatar-state") !== "idle" || avatar?.getAttribute("data-expression") !== resting,
    ).toBe(true);

    // Hover mid-action -> hover micro-bounce wins immediately and autonomous timers clear cleanly.
    if (wrapper) fireEvent.pointerEnter(wrapper);
    flush();
    const hoverState = avatar?.getAttribute("data-avatar-state");
    const hoverExpr = avatar?.getAttribute("data-expression");
    expect(avatar?.getAttribute("data-micro-motion")).toBe("bounce");
    advanceTimers(10_000);
    expect(avatar?.getAttribute("data-avatar-state")).toBe(hoverState);
    expect(avatar?.getAttribute("data-expression")).toBe(hoverExpr);
    expect(avatar?.getAttribute("data-micro-motion")).toBe("bounce");

    // Verify all 8 Neo-Charm mascots expose unique signature micro-motions.
    expect(new Set(NEO_CHARM_AVATARS.map((c) => c.signatureMotion)).size).toBe(8);
  });
});
