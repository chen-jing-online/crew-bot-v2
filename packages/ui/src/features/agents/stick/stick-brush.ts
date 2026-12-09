import type { StickPoint } from "./stick-schema";

/**
 * The hand-drawn brush. Each stroke is a filled outline, never a stroked line: the width swells and
 * tapers along the stroke and the centre line wobbles a little. Ported unchanged from the approved
 * prototype, so its constants are the design and not tuning knobs. The same input always gives the
 * same path string.
 */

export interface StickBrushOptions {
  /** Distance over which the start widens from 30% to full width. Default 5. */
  tin?: number;
  /** Distance over which the end narrows to 12% width. Default 7. */
  tout?: number;
  /** How far the centre line strays, in viewBox units. Default 0.28. */
  wob?: number;
  /** Skip the two Chaikin passes. */
  noSmooth?: boolean;
}

export const STICK_DEFAULT_WOB = 0.28;

/** Mulberry32. */
export function stickRng(start: number): () => number {
  let a = start;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const noiseCache = new Map<number, (x: number) => number>();

/** Smooth 1D value noise in -1..1, repeating every 64 units. */
export function stickNoise(seed: number): (x: number) => number {
  const cached = noiseCache.get(seed);
  if (cached) return cached;
  const random = stickRng(seed * 9973 + 17);
  const values: number[] = [];
  for (let index = 0; index < 64; index += 1) values.push(random() * 2 - 1);
  const at = (index: number) => values[((index % 64) + 64) % 64] ?? 0;
  const sample = (x: number) => {
    const i = Math.floor(x);
    const fraction = x - i;
    const a = at(i);
    const b = at(i + 1);
    const u = fraction * fraction * (3 - 2 * fraction);
    return a + (b - a) * u;
  };
  noiseCache.set(seed, sample);
  return sample;
}

const easeOut = (t: number) => t * (2 - t);

export function chaikin(points: readonly StickPoint[]): StickPoint[] {
  if (points.length < 3) return points.map((point) => [point[0], point[1]]);
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return [];
  const out: StickPoint[] = [[first[0], first[1]]];
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    if (!a || !b) continue;
    out.push(
      [a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25],
      [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75],
    );
  }
  out.push([last[0], last[1]]);
  return out;
}

/** The filled outline of one brush stroke along `points`, or "" for a stroke too short to draw. */
export function brushPath(
  points: readonly StickPoint[],
  width: number,
  seed: number,
  options: StickBrushOptions = {},
): string {
  let path: StickPoint[] = points.map((point) => [point[0], point[1]]);
  if (!options.noSmooth) path = chaikin(chaikin(path));
  const cumulative = [0];
  let length = 0;
  for (let index = 1; index < path.length; index += 1) {
    const a = path[index - 1];
    const b = path[index];
    if (!a || !b) continue;
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cumulative.push(length);
  }
  if (length < 0.05) return "";

  const count = Math.max(6, Math.ceil(length / 0.6));
  const samples: [number, number, number][] = [];
  let segment = 0;
  for (let index = 0; index <= count; index += 1) {
    const s = (length * index) / count;
    while (segment < cumulative.length - 2 && (cumulative[segment + 1] ?? 0) < s) segment += 1;
    const from = path[segment];
    const to = path[segment + 1];
    const start = cumulative[segment] ?? 0;
    const end = cumulative[segment + 1] ?? 0;
    if (!from || !to) continue;
    const span = end - start || 1;
    const f = (s - start) / span;
    samples.push([from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f, s]);
  }

  const widthNoise = stickNoise(seed * 7 + 1);
  const pathNoise = stickNoise(seed * 13 + 5);
  const tin = Math.min(length * 0.35, options.tin ?? 5);
  const tout = Math.min(length * 0.4, options.tout ?? 7);
  const wob = options.wob ?? STICK_DEFAULT_WOB;
  const left: StickPoint[] = [];
  const right: StickPoint[] = [];
  for (let index = 0; index < samples.length; index += 1) {
    const a = samples[Math.max(0, index - 1)];
    const b = samples[Math.min(samples.length - 1, index + 1)];
    const sample = samples[index];
    if (!a || !b || !sample) continue;
    let tx = b[0] - a[0];
    let ty = b[1] - a[1];
    const tangentLength = Math.hypot(tx, ty) || 1;
    tx /= tangentLength;
    ty /= tangentLength;
    const nx = -ty;
    const ny = tx;
    const s = sample[2];
    const drift = wob * pathNoise(s * 0.09);
    const cx = sample[0] + nx * drift;
    const cy = sample[1] + ny * drift;
    const easeIn = 0.3 + 0.7 * easeOut(Math.min(1, s / tin));
    const easeEnd = 0.12 + 0.88 * easeOut(Math.min(1, (length - s) / tout));
    const halfWidth = (width * (0.9 + 0.18 * widthNoise(s * 0.22)) * easeIn * easeEnd) / 2;
    left.push([cx + nx * halfWidth, cy + ny * halfWidth]);
    right.push([cx - nx * halfWidth, cy - ny * halfWidth]);
  }
  const outline = left.concat(right.reverse());
  return `M${outline.map((point) => `${point[0].toFixed(2)} ${point[1].toFixed(2)}`).join("L")}Z`;
}

/** Points on a hand-drawn circle that overshoots its start a little, as a pen stroke does. */
export function circlePoints(centre: StickPoint, radius: number, seed: number, sweep?: number): StickPoint[] {
  const random = stickRng(seed * 31 + 3);
  const start = random() * Math.PI * 2;
  const arc = sweep ?? Math.PI * 2 + 0.45;
  const count = Math.max(18, Math.round(radius * 7));
  const radiusNoise = stickNoise(seed + 77);
  const out: StickPoint[] = [];
  for (let index = 0; index <= count; index += 1) {
    const angle = start + (arc * index) / count;
    const r = radius * (1 + 0.03 * radiusNoise(index * 0.35));
    out.push([centre[0] + Math.cos(angle) * r, centre[1] + Math.sin(angle) * r]);
  }
  return out;
}

/** The head: one circular brush stroke that thins where the pen lifts. */
export function headPath(centre: StickPoint, radius: number, width: number, seed: number, small: boolean): string {
  return brushPath(circlePoints(centre, radius, seed), width * 0.95, seed, {
    tin: 2,
    tout: 4,
    wob: small ? 0.05 : 0.08,
    noSmooth: true,
  });
}

/** A filled disc as a path, so a dot is a fill like every other stroke. */
export function dotPath(centre: StickPoint, radius: number): string {
  const [x, y] = centre;
  const r = radius.toFixed(2);
  return `M${(x - radius).toFixed(2)} ${y.toFixed(2)}A${r} ${r} 0 1 0 ${(x + radius).toFixed(2)} ${y.toFixed(2)}A${r} ${r} 0 1 0 ${(x - radius).toFixed(2)} ${y.toFixed(2)}Z`;
}
