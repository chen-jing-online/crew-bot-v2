import { brushPath, dotPath, headPath, STICK_DEFAULT_WOB, type StickBrushOptions } from "./stick-brush";
import {
  STICK_JOINT_KEYS,
  type StickAction,
  type StickFigure,
  type StickKeyframe,
  type StickPoint,
  type StickPose,
  type StickPropDef,
} from "./stick-schema";

/** One stroke of a figure at one moment, before the brush draws it. */
export type StickStroke =
  | { kind: "head"; c: StickPoint; r: number }
  | {
      kind: "line";
      pts: StickPoint[];
      w: number;
      smooth: boolean;
      taper: readonly [number, number] | null;
      op: number;
    }
  | { kind: "dot"; c: StickPoint; r: number; op: number };

/** One drawn path. Every stroke, dots too, is a filled outline. */
export interface StickPathItem {
  d: string;
  op: number;
}

/** The base brush width in viewBox units. */
export const STICK_BASE_WIDTH = 2;
/** Below this size in CSS pixels a figure draws with heavier, steadier strokes. */
export const STICK_SMALL_SIZE = 32;
/** Each stroke's seed is the figure seed plus its index times this. */
export const STICK_STROKE_SEED_STEP = 31;

type StickEase = NonNullable<StickKeyframe["ease"]>;

const EASES: Readonly<Record<StickEase, (t: number) => number>> = {
  linear: (t) => t,
  inOut: (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
  out: (t) => t * (2 - t),
};

const lerp = (a: StickPoint, b: StickPoint, t: number): StickPoint => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];

const rotate = (point: StickPoint, centre: StickPoint, angle: number): StickPoint => {
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const x = point[0] - centre[0];
  const y = point[1] - centre[1];
  return [centre[0] + x * cos - y * sin, centre[1] + x * sin + y * cos];
};

/** A keyframe's pose: each joint it leaves out is the figure's resting joint. */
function keyframePose(rest: StickPose, keyframe: StickKeyframe): StickPose {
  const next: StickPose = { ...rest };
  const override = keyframe.pose;
  if (!override) return next;
  if (override.r !== undefined) next.r = override.r;
  for (const key of STICK_JOINT_KEYS) {
    const point = override[key];
    if (point !== undefined) next[key] = point;
  }
  return next;
}

interface PropState {
  pts: StickPoint[] | null;
  c: StickPoint | null;
  op: number;
  rot: number;
}

function keyframeProp(prop: StickPropDef, keyframe: StickKeyframe | null, rest: StickPose, pose: StickPose): PropState {
  const frame = keyframe?.props?.[prop.id];
  const shift: StickPoint = prop.attach
    ? [pose[prop.attach][0] - rest[prop.attach][0], pose[prop.attach][1] - rest[prop.attach][1]]
    : [0, 0];
  const moved = (point: StickPoint): StickPoint => [point[0] + shift[0], point[1] + shift[1]];
  return {
    pts: frame?.pts ?? prop.pts?.map(moved) ?? null,
    c: frame?.c ?? (prop.c ? moved(prop.c) : null),
    op: frame?.op ?? prop.op ?? 1,
    rot: frame?.rot ?? 0,
  };
}

function mixProp(a: PropState, b: PropState, t: number): PropState {
  const pts =
    a.pts && b.pts && a.pts.length === b.pts.length
      ? a.pts.map((point, index) => lerp(point, b.pts?.[index] ?? point, t))
      : t < 1
        ? a.pts
        : b.pts;
  const c = a.c && b.c ? lerp(a.c, b.c, t) : t < 1 ? a.c : b.c;
  return { pts, c, op: a.op + (b.op - a.op) * t, rot: a.rot + (b.rot - a.rot) * t };
}

function mixPose(a: StickPose, b: StickPose, t: number): StickPose {
  const out: StickPose = { ...a, r: a.r + (b.r - a.r) * t };
  for (const key of STICK_JOINT_KEYS) out[key] = lerp(a[key], b[key], t);
  return out;
}

function centroid(points: readonly StickPoint[]): StickPoint {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point[0];
    y += point[1];
  }
  return points.length ? [x / points.length, y / points.length] : [0, 0];
}

/** The two keyframes around `k` and how far between them, eased by the earlier keyframe's curve. */
function keyframeSpan(action: StickAction, k: number): { a: StickKeyframe; b: StickKeyframe; t: number } | null {
  const frames = action.keyframes;
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (!first || !last) return null;
  if (k <= first.t) return { a: first, b: first, t: 0 };
  if (k >= last.t) return { a: last, b: last, t: 0 };
  for (let index = 0; index < frames.length - 1; index += 1) {
    const a = frames[index];
    const b = frames[index + 1];
    if (!a || !b || k > b.t) continue;
    const span = b.t - a.t;
    const linear = span > 0 ? (k - a.t) / span : 1;
    return { a, b, t: EASES[a.ease ?? "linear"](linear) };
  }
  return { a: last, b: last, t: 0 };
}

/** The pose and prop states at progress `k` (0..1) of an action, or the resting ones when no action runs. */
function stateAt(figure: StickFigure, actionIndex: number | null, k: number): { pose: StickPose; props: PropState[] } {
  const action = actionIndex === null ? undefined : figure.actions[actionIndex];
  const span = action ? keyframeSpan(action, Math.max(0, Math.min(1, k))) : null;
  if (!span) {
    return { pose: figure.rest, props: figure.props.map((prop) => keyframeProp(prop, null, figure.rest, figure.rest)) };
  }
  const poseA = keyframePose(figure.rest, span.a);
  const poseB = keyframePose(figure.rest, span.b);
  const pose = mixPose(poseA, poseB, span.t);
  const props = figure.props.map((prop) =>
    mixProp(keyframeProp(prop, span.a, figure.rest, poseA), keyframeProp(prop, span.b, figure.rest, poseB), span.t),
  );
  return { pose, props };
}

/**
 * The strokes of a figure at progress `k` of one of its actions, or at rest when `actionIndex` is null.
 * Order: head, neck to hip, both arms from the shoulder, both legs from the hip, then the props in
 * the order the figure lists them. Stroke seeds follow this order, so it must not change.
 */
export function poseAt(figure: StickFigure, actionIndex: number | null, k: number): StickStroke[] {
  const { pose, props } = stateAt(figure, actionIndex, k);
  const shoulder = lerp(pose.n, pose.p, 0.1);
  const limb = (pts: StickPoint[]): StickStroke => ({ kind: "line", pts, w: 1, smooth: true, taper: null, op: 1 });
  const strokes: StickStroke[] = [
    { kind: "head", c: pose.h, r: pose.r },
    limb([pose.n, pose.p]),
    limb([shoulder, pose.eL, pose.hL]),
    limb([shoulder, pose.eR, pose.hR]),
    limb([pose.p, pose.kL, pose.fL, pose.tL]),
    limb([pose.p, pose.kR, pose.fR, pose.tR]),
  ];
  figure.props.forEach((prop, index) => {
    const state = props[index];
    if (!state) return;
    const pivot = prop.attach ? pose[prop.attach] : centroid(state.pts ?? (state.c ? [state.c] : []));
    const turn = (point: StickPoint) => (state.rot ? rotate(point, pivot, state.rot) : point);
    if (prop.kind === "dot") {
      if (state.c) strokes.push({ kind: "dot", c: turn(state.c), r: prop.r ?? 1, op: state.op });
      return;
    }
    if (!state.pts) return;
    strokes.push({
      kind: "line",
      pts: state.pts.map(turn),
      w: prop.w ?? 1,
      smooth: prop.smooth ?? true,
      taper: prop.taper ?? null,
      op: state.op,
    });
  });
  return strokes;
}

export interface StickRenderOptions {
  seed: number;
  /** Rendered size in CSS pixels. */
  size: number;
  /** Added to every stroke seed while an action runs, so the line trembles a little. */
  jitter?: number;
  /**
   * The brush width in viewBox units, in place of the one the size picks (2, or 3 below 32px). The
   * app icons draw a cropped figure, so they need their own. The size still picks the steadier line.
   */
  width?: number | undefined;
}

/** The path data of each stroke. A stroke at or below 1% opacity draws nothing but keeps its seed slot. */
export function renderFigure(strokes: readonly StickStroke[], options: StickRenderOptions): StickPathItem[] {
  const small = options.size < STICK_SMALL_SIZE;
  const width = options.width ?? STICK_BASE_WIDTH * (small ? 1.5 : 1);
  const items: StickPathItem[] = [];
  strokes.forEach((stroke, index) => {
    const seed = options.seed + index * STICK_STROKE_SEED_STEP + (options.jitter ?? 0);
    if (stroke.kind === "head") {
      const d = headPath(stroke.c, stroke.r, width, seed, small);
      if (d) items.push({ d, op: 1 });
      return;
    }
    if (stroke.op <= 0.01) return;
    if (stroke.kind === "dot") {
      items.push({ d: dotPath(stroke.c, stroke.r), op: stroke.op });
      return;
    }
    const brush: StickBrushOptions = { noSmooth: !stroke.smooth };
    if (stroke.taper) {
      brush.tin = stroke.taper[0];
      brush.tout = stroke.taper[1];
    }
    if (small) brush.wob = STICK_DEFAULT_WOB * 0.5;
    const d = brushPath(stroke.pts, width * stroke.w, seed, brush);
    if (d) items.push({ d, op: stroke.op });
  });
  return items;
}

/** The trembling offset for an action that has run `elapsedMs`: it changes every 120ms and cycles through 3. */
export function stickJitter(elapsedMs: number): number {
  return Math.floor(elapsedMs / 120) % 3;
}
