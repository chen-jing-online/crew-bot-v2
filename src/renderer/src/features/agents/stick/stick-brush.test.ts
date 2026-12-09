import { createHash } from "node:crypto";
import { brushPath, headPath } from "@crewbot/ui/features/agents/stick/stick-brush";
import { STICK_FIGURES } from "@crewbot/ui/features/agents/stick/stick-figures";
import { poseAt, renderFigure } from "@crewbot/ui/features/agents/stick/stick-pose";
import type { StickFigure } from "@crewbot/ui/features/agents/stick/stick-schema";
import { stickFigureProblems } from "@crewbot/ui/features/agents/stick/stick-verify";
import { describe, expect, it } from "vitest";

const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 16);

function guitarist(): StickFigure {
  const figure = STICK_FIGURES.find((candidate) => candidate.id === "guitarist");
  if (!figure) throw new Error("The guitarist figure is missing.");
  return figure;
}

describe("stick brush", () => {
  it("draws the same outline for the same input", () => {
    const points: [number, number][] = [
      [10, 10],
      [50, 40],
      [80, 20],
    ];
    expect(brushPath(points, 2, 1100)).toBe(brushPath(points, 2, 1100));
    expect(brushPath(points, 2, 1100)).not.toBe(brushPath(points, 2, 1131));
  });

  // The hashes were taken from the approved prototype's `brush` with the same input, so the port
  // draws exactly what the prototype drew.
  it("matches the prototype brush", () => {
    const stroke = brushPath(
      [
        [10, 10],
        [50, 40],
        [80, 20],
      ],
      2,
      1100,
    );
    expect(stroke.length).toBe(3287);
    expect(hash(stroke)).toBe("7d463a52fdfabc1a");
    const head = headPath([50, 30], 7.4, 2, 1100, false);
    expect(head.length).toBe(2041);
    expect(hash(head)).toBe("ecfc82d56fa13adf");
  });

  it("returns nothing for a stroke too short to see", () => {
    expect(
      brushPath(
        [
          [10, 10],
          [10.01, 10.01],
        ],
        2,
        1,
      ),
    ).toBe("");
  });

  it("draws every stroke as a closed fill outline", () => {
    const items = renderFigure(poseAt(guitarist(), null, 0), { seed: 1100, size: 128 });
    expect(items.length).toBeGreaterThan(6);
    for (const item of items) expect(item.d).toMatch(/^M.*Z$/);
  });
});

describe("poseAt", () => {
  it("is the resting pose at the start and end of every action", () => {
    const figure = guitarist();
    const rest = renderFigure(poseAt(figure, null, 0), { seed: figure.seed, size: 64 });
    figure.actions.forEach((_, actionIndex) => {
      for (const k of [0, 1]) {
        const strokes = poseAt(figure, actionIndex, k);
        const head = strokes[0];
        expect(head?.kind).toBe("head");
        if (head?.kind === "head") {
          expect(head.c[0]).toBeCloseTo(figure.rest.h[0], 1);
          expect(head.c[1]).toBeCloseTo(figure.rest.h[1], 1);
        }
        const bodyAt = renderFigure(strokes, { seed: figure.seed, size: 64 }).slice(0, 6);
        expect(bodyAt).toEqual(rest.slice(0, 6));
      }
    });
  });

  it("moves between keyframes", () => {
    const figure = guitarist();
    const rest = poseAt(figure, null, 0);
    const mid = poseAt(figure, 1, 0.5 / 6);
    expect(mid[0]).not.toEqual(rest[0]);
  });

  it("follows the joint order of the prototype", () => {
    const figure = guitarist();
    const strokes = poseAt(figure, null, 0);
    const neck = strokes[1];
    expect(neck?.kind === "line" ? neck.pts : null).toEqual([figure.rest.n, figure.rest.p]);
    expect(strokes.length).toBe(6 + figure.props.length);
  });
});

describe("stick figure rules", () => {
  it("accepts every shipped figure", () => {
    for (const figure of STICK_FIGURES) expect(stickFigureProblems(figure)).toEqual([]);
  });

  it("reports a last keyframe that leaves the resting pose", () => {
    const figure = structuredClone(guitarist());
    const last = figure.actions[0].keyframes.at(-1);
    if (last?.pose) last.pose.hR = [10, 90];
    figure.actions[1].dur = 500;
    expect(stickFigureProblems(figure)).toEqual([
      "action 0 (strum): the last keyframe differs from rest at hR",
      "action 1 (headbang): dur 500 is outside 1600..3000",
    ]);
  });
});
