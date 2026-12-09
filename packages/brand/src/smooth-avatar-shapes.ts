/**
 * Pure polar-coordinate silhouette geometry (64 points, r(theta_k), theta_k = 2*pi*k/64)
 * for the 7 active ultra-smooth rounded Bot shapes, compatible with `@norbert_bodziony/bloub`'s
 * `BotEngine` Catmull-Rom contour renderer with zero third-party dependencies.
 */

export const SMOOTH_ROUNDED_SILHOUETTES = [
  "clover",
  "blossom",
  "mochi",
  "trilobe",
  "scallop",
  "pillow",
  "shield",
] as const;

export type SmoothRoundedSilhouetteId = (typeof SMOOTH_ROUNDED_SILHOUETTES)[number];

export type SmoothRoundedLabelKey =
  | "agentSettings.avatar.shape.clover"
  | "agentSettings.avatar.shape.blossom"
  | "agentSettings.avatar.shape.mochi"
  | "agentSettings.avatar.shape.trilobe"
  | "agentSettings.avatar.shape.scallop"
  | "agentSettings.avatar.shape.pillow"
  | "agentSettings.avatar.shape.shield";

export const SMOOTH_ROUNDED_LABEL_KEYS: Readonly<Record<SmoothRoundedSilhouetteId, SmoothRoundedLabelKey>> = {
  clover: "agentSettings.avatar.shape.clover",
  blossom: "agentSettings.avatar.shape.blossom",
  mochi: "agentSettings.avatar.shape.mochi",
  trilobe: "agentSettings.avatar.shape.trilobe",
  scallop: "agentSettings.avatar.shape.scallop",
  pillow: "agentSettings.avatar.shape.pillow",
  shield: "agentSettings.avatar.shape.shield",
};

/** Retired legacy custom silhouette IDs kept solely for deterministic seed migration in `bloub-avatar.ts`. */
export const LEGACY_SMOOTH_SILHOUETTES = ["pear"] as const;

export type LegacySmoothSilhouetteId = (typeof LEGACY_SMOOTH_SILHOUETTES)[number];

const SMOOTH_ROUNDED_SHAPE_SET: ReadonlySet<string> = new Set(SMOOTH_ROUNDED_SILHOUETTES);

export function isSmoothRoundedShape(shape: string): shape is SmoothRoundedSilhouetteId {
  return SMOOTH_ROUNDED_SHAPE_SET.has(shape);
}

interface Point {
  readonly x: number;
  readonly y: number;
}

const N = 64;
const TWO_PI = 2 * Math.PI;
const ANGLES: readonly number[] = Array.from({ length: N }, (_, i) => (i / N) * TWO_PI);
const COS: readonly number[] = ANGLES.map(Math.cos);
const SIN: readonly number[] = ANGLES.map(Math.sin);

function normalize(radii: readonly number[], targetMax: number): number[] {
  const max = Math.max(...radii);
  if (max <= 0) return [...radii];
  const scale = targetMax / max;
  return radii.map((r) => r * scale);
}

function smoothPeriodic(radii: readonly number[], sigma: number, passes = 1): number[] {
  const half = Math.ceil(sigma * 3);
  const weights: number[] = [];
  let weightSum = 0;
  for (let k = -half; k <= half; k += 1) {
    const w = Math.exp(-(k * k) / (2 * sigma * sigma));
    weights.push(w);
    weightSum += w;
  }

  let current = [...radii];
  for (let pass = 0; pass < passes; pass += 1) {
    const next = new Array<number>(N);
    for (let i = 0; i < N; i += 1) {
      let acc = 0;
      for (let k = -half; k <= half; k += 1) {
        const idx = (((i + k) % N) + N) % N;
        acc += (current[idx] ?? 0) * (weights[k + half] ?? 0);
      }
      next[i] = acc / weightSum;
    }
    current = next;
  }
  return current;
}

/**
 * Samples a clockwise polygon in screen coordinates (x right, y down) with corner rounding
 * radius `rc`, using outward edge normal `(dy / d, -dx / d)`.
 */
function roundedPolyPts(verts: readonly Point[], rc: number, segs = 16): Point[] {
  const count = verts.length;
  const out: Point[] = [];
  const outwardAngle = (a: Point, b: Point): number => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 1;
    return Math.atan2(-dx / d, dy / d);
  };

  for (let i = 0; i < count; i += 1) {
    const prev = verts[(i - 1 + count) % count];
    const curr = verts[i];
    const next = verts[(i + 1) % count];
    if (!prev || !curr || !next) continue;
    const start = outwardAngle(prev, curr);
    let delta = outwardAngle(curr, next) - start;
    while (delta > Math.PI) delta -= TWO_PI;
    while (delta < -Math.PI) delta += TWO_PI;
    for (let step = 0; step <= segs; step += 1) {
      const angle = start + (delta * step) / segs;
      out.push({
        x: curr.x + Math.cos(angle) * rc,
        y: curr.y + Math.sin(angle) * rc,
      });
    }
  }
  return out;
}

/** Ray-casts from `(cx, cy)` along all 64 polar angles against a closed polygon. */
function samplePolygon(poly: readonly Point[], cx: number, cy: number): number[] {
  const radii = new Array<number>(N).fill(0);
  const m = poly.length;
  for (let i = 0; i < N; i += 1) {
    const dx = COS[i] ?? 0;
    const dy = SIN[i] ?? 0;
    let best = 0;
    for (let j = 0; j < m; j += 1) {
      const a = poly[j];
      const b = poly[(j + 1) % m];
      if (!a || !b) continue;
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const denom = dx * ey - dy * ex;
      if (Math.abs(denom) < 1e-9) continue;
      const rx = a.x - cx;
      const ry = a.y - cy;
      const t = (rx * ey - ry * ex) / denom;
      const u = (rx * dy - ry * dx) / denom;
      if (t > best && u >= 0 && u <= 1) best = t;
    }
    radii[i] = best;
  }
  return radii;
}

function superellipse(p: number, rx = 1, ry = 1): number[] {
  return ANGLES.map((_, i) => (Math.abs((COS[i] ?? 0) / rx) ** p + Math.abs((SIN[i] ?? 0) / ry) ** p) ** (-1 / p));
}

const MOCHI_VERTS: readonly Point[] = [
  { x: -0.26, y: -0.38 },
  { x: 0.26, y: -0.38 },
  { x: 0.46, y: 0.34 },
  { x: -0.46, y: 0.34 },
];

const SHIELD_VERTS: readonly Point[] = [
  { x: -0.5, y: -0.44 },
  { x: 0, y: -0.54 },
  { x: 0.5, y: -0.44 },
  { x: 0.48, y: 0.06 },
  { x: 0, y: 0.56 },
  { x: -0.48, y: 0.06 },
];

export const CUSTOM_SMOOTH_SHAPE_RADII: Readonly<Record<SmoothRoundedSilhouetteId, readonly number[]>> = {
  clover: normalize(
    ANGLES.map((a) => 0.91 + 0.135 * Math.cos(4 * (a - Math.PI / 4)) - 0.012 * Math.cos(8 * (a - Math.PI / 4))),
    1.09,
  ),
  blossom: normalize(
    ANGLES.map((a) => 0.92 + 0.115 * Math.cos(5 * (a + Math.PI / 2))),
    1.08,
  ),
  mochi: normalize(smoothPeriodic(samplePolygon(roundedPolyPts(MOCHI_VERTS, 0.48, 16), 0, 0.02), 1.4, 2), 1.07),
  trilobe: normalize(
    ANGLES.map((a) => 0.94 + 0.12 * Math.cos(3 * (a + Math.PI / 2)) + 0.01 * Math.cos(6 * (a + Math.PI / 2))),
    1.09,
  ),
  scallop: normalize(
    ANGLES.map((a) => 0.96 + 0.068 * Math.cos(8 * a)),
    1.05,
  ),
  pillow: normalize(superellipse(2.85, 1.08, 0.92), 1.1),
  shield: normalize(smoothPeriodic(samplePolygon(roundedPolyPts(SHIELD_VERTS, 0.34, 16), 0, 0), 1.3, 2), 1.08),
};
