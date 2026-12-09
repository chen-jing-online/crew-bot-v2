import { CUSTOM_SMOOTH_SHAPE_RADII } from "./smooth-avatar-shapes";

/** ViewBox of the floating scallop brand mark (`AppLogo` and generated desktop icons). */
export const SCALLOP_LOGO_VIEW_BOX = "0 0 48 48";

const CENTER_X = 24;
const CENTER_Y = 24.2;
const SCALE = 20.4;
const POINT_COUNT = 64;
const TWO_PI = 2 * Math.PI;
const EYE_DX_FACTOR = 0.245;
const EYE_Y_FACTOR = 0.19;
const EYE_RX_FACTOR = 0.145;
const EYE_RY_FACTOR = 0.088;
const EYE_TILT_DEG = 11;
const SMALL_EYE_SCALE = 1.15;

export interface ScallopEyeGeometry {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rx: number;
  readonly cx: number;
  readonly cy: number;
  readonly angle: number;
  readonly transform: string;
}

function fmt(value: number): string {
  return value.toFixed(2);
}

function buildScallopPath(): string {
  const radii = CUSTOM_SMOOTH_SHAPE_RADII.scallop;
  const pts = radii.map((r, i) => {
    const theta = (i / POINT_COUNT) * TWO_PI;
    return {
      x: CENTER_X + Math.cos(theta) * r * SCALE,
      y: CENTER_Y + Math.sin(theta) * r * SCALE,
    };
  });

  const first = pts[0];
  if (!first) return "";

  const commands: string[] = [`M${fmt(first.x)} ${fmt(first.y)}`];
  for (let i = 0; i < POINT_COUNT; i += 1) {
    const p0 = pts[(i - 1 + POINT_COUNT) % POINT_COUNT];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % POINT_COUNT];
    const p3 = pts[(i + 2) % POINT_COUNT];
    if (!p0 || !p1 || !p2 || !p3) continue;

    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;

    commands.push(`C${fmt(c1x)} ${fmt(c1y)},${fmt(c2x)} ${fmt(c2y)},${fmt(p2.x)} ${fmt(p2.y)}`);
  }
  commands.push("Z");
  return commands.join("");
}

/** Precomputed closed Catmull-Rom cubic Bezier SVG path for the 64-point `scallop` silhouette. */
export const SCALLOP_LOGO_PATH = buildScallopPath();

/**
 * Returns the left and right tilted-capsule eye geometries for the scallop brand mark.
 * Small tiers (`<= 24px` or pixel size `< 32`) apply a `1.15x` optical boost for legibility.
 */
export function scallopLogoEyes(tierOrSmall: number | boolean): readonly [ScallopEyeGeometry, ScallopEyeGeometry] {
  const isSmall = typeof tierOrSmall === "boolean" ? tierOrSmall : tierOrSmall < 32;
  const eyeScale = isSmall ? SMALL_EYE_SCALE : 1;
  const dx = EYE_DX_FACTOR * SCALE;
  const ey = CENTER_Y - EYE_Y_FACTOR * SCALE;
  const rx = EYE_RX_FACTOR * SCALE * eyeScale;
  const ry = EYE_RY_FACTOR * SCALE * eyeScale;
  const width = 2 * rx;
  const height = 2 * ry;

  const makeEye = (cx: number, angle: number): ScallopEyeGeometry => ({
    x: Number(fmt(cx - rx)),
    y: Number(fmt(ey - ry)),
    width: Number(fmt(width)),
    height: Number(fmt(height)),
    rx: Number(fmt(ry)),
    cx: Number(fmt(cx)),
    cy: Number(fmt(ey)),
    angle,
    transform: `rotate(${angle} ${fmt(cx)} ${fmt(ey)})`,
  });

  return [makeEye(CENTER_X - dx, EYE_TILT_DEG), makeEye(CENTER_X + dx, -EYE_TILT_DEG)] as const;
}
