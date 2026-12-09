/**
 * Original "Neo-Charm · 极简东方吉物" pure vector mascot catalog.
 *
 * Every silhouette lives in `@norbert_bodziony/bloub`'s canonical `-158..158` coordinate
 * space (`RAYON = 100`, `DEMI_VIEWBOX = 158`) with a calibrated `faceAnchor` so all 16
 * live `BotEngine` eye expressions and pointer-following gazes remain strictly inside the
 * body contour with generous visual margin.
 */

export const NEO_CHARM_SILHOUETTES = [
  "daruma",
  "lantern",
  "maneki",
  "auspicious-cloud",
  "ingot",
  "bamboo-sprout",
  "koi",
  "fan",
] as const;

export type NeoCharmSilhouetteId = (typeof NEO_CHARM_SILHOUETTES)[number];

export type NeoCharmLabelKey =
  | "agentSettings.avatar.shape.daruma"
  | "agentSettings.avatar.shape.lantern"
  | "agentSettings.avatar.shape.maneki"
  | "agentSettings.avatar.shape.auspiciousCloud"
  | "agentSettings.avatar.shape.ingot"
  | "agentSettings.avatar.shape.bambooSprout"
  | "agentSettings.avatar.shape.koi"
  | "agentSettings.avatar.shape.fan";

export type NeoCharmSignatureMotion =
  | "tumbler-sway"
  | "lantern-swing"
  | "ear-tilt"
  | "cloud-float"
  | "ingot-hop"
  | "leaf-nod"
  | "koi-wag"
  | "fan-wave";

export type NeoCharmAccentTone = "highlight" | "shade" | "deep";

export type NeoCharmAccentElement =
  | {
      readonly kind: "path";
      readonly d: string;
      readonly tone: NeoCharmAccentTone;
      readonly opacity: number;
      readonly fill?: boolean;
      readonly strokeWidth?: number;
    }
  | {
      readonly kind: "rect";
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly rx: number;
      readonly tone: NeoCharmAccentTone;
      readonly opacity: number;
    };

export interface NeoCharmFaceAnchor {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface NeoCharmAvatarSpec {
  readonly id: NeoCharmSilhouetteId;
  readonly labelKey: NeoCharmLabelKey;
  readonly signatureMotion: NeoCharmSignatureMotion;
  readonly transformOrigin: string;
  readonly bodyPath: string;
  readonly extraMaskPaths?: readonly string[];
  readonly accents: readonly NeoCharmAccentElement[];
  readonly faceAnchor: NeoCharmFaceAnchor;
}

/** Unit-circle 64-point radii passed to `BotEngine` when sampling eyes for Neo-Charm mascots. */
export const NEO_CHARM_ENGINE_RADII: readonly number[] = Array.from({ length: 64 }, () => 1);

export const NEO_CHARM_AVATAR_BY_ID: Readonly<Record<NeoCharmSilhouetteId, NeoCharmAvatarSpec>> = {
  daruma: {
    id: "daruma",
    labelKey: "agentSettings.avatar.shape.daruma",
    signatureMotion: "tumbler-sway",
    transformOrigin: "50% 82%",
    bodyPath:
      "M 0 -104 C 54 -104 94 -64 104 6 C 110 54 88 96 42 103 C 16 107 -16 107 -42 103 C -88 96 -110 54 -104 6 C -94 -64 -54 -104 0 -104 Z",
    accents: [
      {
        kind: "path",
        d: "M -40 -78 C -14 -92 14 -92 40 -78",
        tone: "highlight",
        opacity: 0.3,
        strokeWidth: 8,
      },
      {
        kind: "path",
        d: "M -98 68 Q 0 88 98 68 L 108 114 L -108 114 Z",
        tone: "shade",
        opacity: 0.22,
        fill: true,
      },
      {
        kind: "path",
        d: "M -82 70 Q 0 88 82 70",
        tone: "highlight",
        opacity: 0.22,
        strokeWidth: 4.5,
      },
    ],
    faceAnchor: { x: 0, y: 2, scale: 0.84 },
  },
  lantern: {
    id: "lantern",
    labelKey: "agentSettings.avatar.shape.lantern",
    signatureMotion: "lantern-swing",
    transformOrigin: "50% 8%",
    bodyPath: "M 0 -84 C 66 -84 104 -50 104 -2 C 104 46 66 80 0 80 C -66 80 -104 46 -104 -2 C -104 -50 -66 -84 0 -84 Z",
    extraMaskPaths: [
      "M -16 -100 C -18 -126 18 -126 16 -100 L 28 -100 C 35 -100 38 -96 38 -90 C 38 -84 35 -80 28 -80 L -28 -80 C -35 -80 -38 -84 -38 -90 C -38 -96 -35 -100 -28 -100 Z M -7 -101 L 7 -101 C 7 -115 -7 -115 -7 -101 Z",
      "M -22 76 L 22 76 C 28 76 30 80 30 85 C 30 90 27 93 21 93 L 6 93 C 6 97 13 108 12 120 C 11 129 6 134 0 134 C -6 134 -11 129 -12 120 C -13 108 -6 97 -6 93 L -21 93 C -27 93 -30 90 -30 85 C -30 80 -28 76 -22 76 Z",
    ],
    accents: [
      {
        kind: "path",
        d: "M -58 -70 C -86 -34 -86 30 -58 66",
        tone: "highlight",
        opacity: 0.24,
        strokeWidth: 5,
      },
      {
        kind: "path",
        d: "M 58 -70 C 86 -34 86 30 58 66",
        tone: "highlight",
        opacity: 0.24,
        strokeWidth: 5,
      },
      {
        kind: "path",
        d: "M -42 -130 L 42 -130 L 42 -81 L -42 -81 Z",
        tone: "deep",
        opacity: 0.34,
        fill: true,
      },
      {
        kind: "path",
        d: "M -34 78 L 34 78 L 34 138 L -34 138 Z",
        tone: "deep",
        opacity: 0.3,
        fill: true,
      },
      {
        kind: "path",
        d: "M -20 -90 L 20 -90",
        tone: "highlight",
        opacity: 0.28,
        strokeWidth: 4,
      },
    ],
    faceAnchor: { x: 0, y: -2, scale: 0.75 },
  },
  maneki: {
    id: "maneki",
    labelKey: "agentSettings.avatar.shape.maneki",
    signatureMotion: "ear-tilt",
    transformOrigin: "50% 64%",
    bodyPath:
      "M 0 -80 C 14 -80 24 -79 34 -76 C 46 -98 62 -118 76 -114 C 92 -109 98 -82 95 -52 C 104 -32 108 -8 106 16 C 102 68 62 102 0 102 C -62 102 -102 68 -106 16 C -108 -8 -104 -32 -95 -52 C -98 -82 -92 -109 -76 -114 C -62 -118 -46 -98 -34 -76 C -24 -79 -14 -80 0 -80 Z",
    accents: [
      {
        kind: "path",
        d: "M -44 -74 C -54 -90 -64 -100 -72 -96 C -80 -92 -82 -76 -78 -60 C -66 -66 -54 -70 -44 -74 Z",
        tone: "highlight",
        opacity: 0.34,
        fill: true,
      },
      {
        kind: "path",
        d: "M 44 -74 C 54 -90 64 -100 72 -96 C 80 -92 82 -76 78 -60 C 66 -66 54 -70 44 -74 Z",
        tone: "highlight",
        opacity: 0.34,
        fill: true,
      },
      {
        kind: "path",
        d: "M -94 18 L -80 21 M -92 34 L -78 33",
        tone: "highlight",
        opacity: 0.26,
        strokeWidth: 4.5,
      },
      {
        kind: "path",
        d: "M 94 18 L 80 21 M 92 34 L 78 33",
        tone: "highlight",
        opacity: 0.26,
        strokeWidth: 4.5,
      },
    ],
    faceAnchor: { x: 0, y: 12, scale: 0.82 },
  },
  "auspicious-cloud": {
    id: "auspicious-cloud",
    labelKey: "agentSettings.avatar.shape.auspiciousCloud",
    signatureMotion: "cloud-float",
    transformOrigin: "50% 50%",
    bodyPath:
      "M 0 -98 C 42 -98 66 -76 66 -52 C 92 -58 122 -36 122 0 C 122 34 98 56 70 58 C 60 80 34 94 0 94 C -34 94 -60 80 -70 58 C -98 56 -122 34 -122 0 C -122 -36 -92 -58 -66 -52 C -66 -76 -42 -98 0 -98 Z",
    accents: [
      {
        kind: "path",
        d: "M -78 24 C -98 24 -106 4 -94 -12 C -84 -24 -68 -16 -72 -4",
        tone: "highlight",
        opacity: 0.34,
        strokeWidth: 5.5,
      },
      {
        kind: "path",
        d: "M 78 24 C 98 24 106 4 94 -12 C 84 -24 68 -16 72 -4",
        tone: "highlight",
        opacity: 0.34,
        strokeWidth: 5.5,
      },
      {
        kind: "path",
        d: "M -30 -76 C -12 -86 12 -86 30 -76",
        tone: "highlight",
        opacity: 0.24,
        strokeWidth: 5.5,
      },
    ],
    faceAnchor: { x: 0, y: 4, scale: 0.72 },
  },
  ingot: {
    id: "ingot",
    labelKey: "agentSettings.avatar.shape.ingot",
    signatureMotion: "ingot-hop",
    transformOrigin: "50% 80%",
    bodyPath:
      "M 0 -92 C 36 -92 62 -72 68 -42 C 90 -44 108 -52 120 -44 C 128 -38 124 -14 114 14 C 102 48 80 80 46 88 C 18 94 -18 94 -46 88 C -80 80 -102 48 -114 14 C -124 -14 -128 -38 -120 -44 C -108 -52 -90 -44 -68 -42 C -62 -72 -36 -92 0 -92 Z",
    accents: [
      {
        kind: "path",
        d: "M -30 -72 C -12 -82 12 -82 30 -72",
        tone: "highlight",
        opacity: 0.3,
        strokeWidth: 6,
      },
      {
        kind: "path",
        d: "M -94 56 Q 0 76 94 56 L 106 106 L -106 106 Z",
        tone: "shade",
        opacity: 0.22,
        fill: true,
      },
      {
        kind: "path",
        d: "M -108 -30 C -100 -14 -90 2 -78 14",
        tone: "highlight",
        opacity: 0.26,
        strokeWidth: 5,
      },
      {
        kind: "path",
        d: "M 108 -30 C 100 -14 90 2 78 14",
        tone: "highlight",
        opacity: 0.26,
        strokeWidth: 5,
      },
    ],
    faceAnchor: { x: 0, y: 10, scale: 0.72 },
  },
  "bamboo-sprout": {
    id: "bamboo-sprout",
    labelKey: "agentSettings.avatar.shape.bambooSprout",
    signatureMotion: "leaf-nod",
    transformOrigin: "50% 84%",
    bodyPath:
      "M -8 -74 C -8 -98 12 -120 44 -126 C 54 -128 58 -118 50 -106 C 38 -88 22 -78 10 -74 C 54 -72 86 -48 90 -8 C 94 34 94 76 64 96 C 46 107 -46 107 -64 96 C -94 76 -94 34 -90 -8 C -86 -48 -54 -72 -8 -74 Z",
    accents: [
      {
        kind: "path",
        d: "M -76 72 Q 0 84 76 72",
        tone: "shade",
        opacity: 0.26,
        strokeWidth: 6.5,
      },
      {
        kind: "path",
        d: "M -68 65 Q 0 76 68 65",
        tone: "highlight",
        opacity: 0.2,
        strokeWidth: 3.5,
      },
      {
        kind: "path",
        d: "M 4 -80 C 12 -96 24 -108 38 -116",
        tone: "highlight",
        opacity: 0.34,
        strokeWidth: 4.5,
      },
      {
        kind: "path",
        d: "M -68 -36 C -72 -8 -72 24 -68 48",
        tone: "highlight",
        opacity: 0.2,
        strokeWidth: 6,
      },
    ],
    faceAnchor: { x: 0, y: 12, scale: 0.76 },
  },
  koi: {
    id: "koi",
    labelKey: "agentSettings.avatar.shape.koi",
    signatureMotion: "koi-wag",
    transformOrigin: "46% 48%",
    bodyPath:
      "M -14 -100 C 38 -100 80 -62 82 -10 C 83 14 74 36 60 50 C 84 46 110 42 122 50 C 128 55 118 74 96 82 C 98 104 88 122 76 122 C 62 122 48 100 36 74 C 18 82 2 84 -14 84 C -68 84 -108 44 -108 -8 C -108 -60 -68 -100 -14 -100 Z",
    accents: [
      {
        kind: "path",
        d: "M -54 -76 C -34 -88 -12 -86 -10 -74 C -8 -62 -30 -54 -50 -58 C -64 -61 -66 -70 -54 -76 Z",
        tone: "highlight",
        opacity: 0.24,
        fill: true,
      },
      {
        kind: "path",
        d: "M 44 48 C 60 56 54 78 36 74 L 84 128 L 132 50 Z",
        tone: "shade",
        opacity: 0.16,
        fill: true,
      },
      {
        kind: "path",
        d: "M 58 58 Q 84 54 106 56",
        tone: "highlight",
        opacity: 0.34,
        strokeWidth: 4.5,
      },
      {
        kind: "path",
        d: "M 50 66 Q 68 84 74 106",
        tone: "highlight",
        opacity: 0.34,
        strokeWidth: 4.5,
      },
    ],
    faceAnchor: { x: -14, y: -8, scale: 0.76 },
  },
  fan: {
    id: "fan",
    labelKey: "agentSettings.avatar.shape.fan",
    signatureMotion: "fan-wave",
    transformOrigin: "50% 88%",
    bodyPath:
      "M 0 -106 C 58 -106 98 -68 98 -16 C 98 34 62 70 16 74 C 12 75 11 78 11 82 L 11 115 C 11 122 6 126 0 126 C -6 126 -11 122 -11 115 L -11 82 C -11 78 -12 75 -16 74 C -62 70 -98 34 -98 -16 C -98 -68 -58 -106 0 -106 Z",
    accents: [
      {
        kind: "path",
        d: "M -70 -64 C -48 -88 48 -88 70 -64",
        tone: "highlight",
        opacity: 0.26,
        strokeWidth: 5.5,
      },
      {
        kind: "path",
        d: "M -68 38 C -46 58 46 58 68 38",
        tone: "highlight",
        opacity: 0.18,
        strokeWidth: 4.5,
      },
      {
        kind: "path",
        d: "M -14 70 L 14 70 L 14 130 L -14 130 Z",
        tone: "deep",
        opacity: 0.3,
        fill: true,
      },
      {
        kind: "rect",
        x: -18,
        y: 66,
        width: 36,
        height: 11,
        rx: 5.5,
        tone: "deep",
        opacity: 0.34,
      },
    ],
    faceAnchor: { x: 0, y: -16, scale: 0.78 },
  },
};

export const NEO_CHARM_AVATARS: readonly NeoCharmAvatarSpec[] = NEO_CHARM_SILHOUETTES.map(
  (id) => NEO_CHARM_AVATAR_BY_ID[id],
);

const NEO_CHARM_ID_SET: ReadonlySet<string> = new Set(NEO_CHARM_SILHOUETTES);

export function isNeoCharmShape(shape: string): shape is NeoCharmSilhouetteId {
  return NEO_CHARM_ID_SET.has(shape);
}

export function neoCharmAvatarSpec(id: NeoCharmSilhouetteId): NeoCharmAvatarSpec {
  return NEO_CHARM_AVATAR_BY_ID[id];
}

function parseHex(hex: string): readonly [number, number, number] {
  const clean = hex.replace(/^#/, "").trim();
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return [Number.isFinite(r) ? r : 138, Number.isFinite(g) ? g : 148, Number.isFinite(b) ? b : 168];
}

function blendRgb(
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  ratio: number,
): string {
  const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
  const r = clamp(from[0] + (to[0] - from[0]) * ratio);
  const g = clamp(from[1] + (to[1] - from[1]) * ratio);
  const b = clamp(from[2] + (to[2] - from[2]) * ratio);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

/**
 * Computes light/dark-adaptive tonal highlight and shade fills derived solely from an
 * avatar's base hex color so decorative details stay refined across all 18 palette colors.
 */
export function neoCharmToneColor(inkHex: string, tone: NeoCharmAccentTone): string {
  const rgb = parseHex(inkHex);
  const luma = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  if (tone === "highlight") {
    return blendRgb(rgb, [255, 253, 248], luma > 0.62 ? 0.58 : 0.72);
  }
  if (tone === "deep") {
    return blendRgb(rgb, [16, 14, 20], luma < 0.25 ? 0.34 : 0.46);
  }
  return blendRgb(rgb, [18, 16, 22], luma < 0.25 ? 0.24 : 0.32);
}
