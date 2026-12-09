import { avatarSeedForFace } from "@crewbot/brand/bloub-avatar";
import { STICK_FIGURES } from "@crewbot/ui/features/agents/stick/stick-figures";
import type { StickFigure } from "@crewbot/ui/features/agents/stick/stick-schema";
import {
  randomStickFigure,
  stickFigureForSeed,
  stickFigureIdFromSeed,
  stickSeedForFigure,
} from "@crewbot/ui/features/agents/stick/stick-seed";
import { describe, expect, it } from "vitest";

const registeredIds = STICK_FIGURES.map((figure) => figure.id);

/** The three earlier seed formats: the agent id, a face seed, and a curated bot. */
const EARLIER_SEEDS = [
  "agent-7f3c2a",
  avatarSeedForFace("agent-7f3c2a", { shape: "triangle", expression: "curieux" }, "plush"),
  avatarSeedForFace("agent-7f3c2a", { shape: "cercle", expression: "attentif" }, "flat"),
  avatarSeedForFace("agent-7f3c2a", { shape: "galet", expression: "neutre" }, "wireframe"),
  "crewbot-curated-agent-research",
];

describe("stick figure seeds", () => {
  it("writes and reads the figure of a stick seed", () => {
    const seed = stickSeedForFigure("agent-7f3c2a", "umbrella-walker");
    expect(seed).toBe("agent-7f3c2a:stick:umbrella-walker");
    expect(stickFigureIdFromSeed(seed)).toBe("umbrella-walker");
    expect(stickFigureForSeed(seed).id).toBe("umbrella-walker");
  });

  it("maps every earlier seed format to a registered figure, the same one each time", () => {
    expect(EARLIER_SEEDS[1]).toMatch(/:face:\d+$/);
    expect(EARLIER_SEEDS[2]).toMatch(/:flat:\d+$/);
    expect(EARLIER_SEEDS[3]).toMatch(/:wireframe:\d+$/);
    for (const seed of EARLIER_SEEDS) {
      expect(stickFigureIdFromSeed(seed)).toBeNull();
      const first = stickFigureForSeed(seed).id;
      expect(registeredIds).toContain(first);
      for (let attempt = 0; attempt < 5; attempt += 1) expect(stickFigureForSeed(seed).id).toBe(first);
    }
  });

  it("spreads earlier seeds over the registered figures", () => {
    const shown = new Set(Array.from({ length: 200 }, (_, index) => stickFigureForSeed(`agent-${index}`).id));
    expect(shown.size).toBe(registeredIds.length);
  });

  it("maps a stick seed whose figure is gone to a registered figure", () => {
    const seed = stickSeedForFigure("agent-1", "retired-figure");
    expect(registeredIds).toContain(stickFigureForSeed(seed).id);
  });

  it("picks among the figures it is given, so a new figure count can move an earlier seed", () => {
    const only: readonly StickFigure[] = STICK_FIGURES.slice(0, 1);
    expect(stickFigureForSeed("agent-7f3c2a", only).id).toBe(only[0]?.id);
  });

  it("picks a random figure other than the current one", () => {
    for (const figure of STICK_FIGURES) {
      expect(randomStickFigure(figure.id, () => 0.99).id).not.toBe(figure.id);
    }
  });
});
