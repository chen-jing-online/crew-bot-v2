import type { AvatarColor, AvatarHue } from "@crewbot/contracts/ipc";
import { EXPRESSIONS, type ExpressionId, type ShapeId } from "@norbert_bodziony/bloub";
import {
  type AvatarStyle,
  avatarCandidateSeeds,
  avatarDefaultSeed,
  avatarSeedForFace,
  avatarStyleForSeed,
  bloubAvatarProfile,
  type SupportedAvatarSilhouetteId,
} from "./bloub-avatar";

export type FishSpeciesId =
  | "goldfish"
  | "puffer"
  | "shark"
  | "ray"
  | "angler"
  | "swordfish"
  | "seahorse"
  | "angelfish"
  | "clownfish"
  | "whale";

export type FishAvatarStyle = "sketch3d" | "wireframe";

export const FISH_AVATAR_STYLES: readonly FishAvatarStyle[] = ["sketch3d", "wireframe"];

export interface FishSpeciesDescriptor {
  readonly id: FishSpeciesId;
  readonly silhouette: SupportedAvatarSilhouetteId;
  readonly zhName: string;
  readonly enName: string;
}

/**
 * 10 fish templates aligned with the 2x5 avatar editor shape grid.
 * Each maps 1-to-1 with a legacy SupportedAvatarSilhouetteId so existing seeds and
 * face-selection helpers work without schema migration.
 */
export const FISH_SPECIES: readonly FishSpeciesDescriptor[] = [
  { id: "goldfish", silhouette: "cercle", zhName: "圆润金鱼", enName: "Goldfish" },
  { id: "puffer", silhouette: "galet", zhName: "鼓肚河豚", enName: "Pufferfish" },
  { id: "shark", silhouette: "triangle", zhName: "流线鲨鱼", enName: "Shark" },
  { id: "ray", silhouette: "losange", zhName: "宽翼鳐鱼", enName: "Manta Ray" },
  { id: "angler", silhouette: "nuage", zhName: "提灯安康鱼", enName: "Anglerfish" },
  { id: "swordfish", silhouette: "hexagone", zhName: "长吻剑鱼", enName: "Swordfish" },
  { id: "seahorse", silhouette: "capsule", zhName: "卷尾海马", enName: "Seahorse" },
  { id: "angelfish", silhouette: "pentagone", zhName: "高挑神仙鱼", enName: "Angelfish" },
  { id: "clownfish", silhouette: "squircle", zhName: "条纹小丑鱼", enName: "Clownfish" },
  { id: "whale", silhouette: "carre", zhName: "喷水小鲸鱼", enName: "Mini Whale" },
] as const;

export const FISH_SPECIES_IDS: readonly FishSpeciesId[] = FISH_SPECIES.map((s) => s.id);

export const FISH_EXPRESSIONS: readonly ExpressionId[] = EXPRESSIONS.map((option) => option.id);

const SILHOUETTE_TO_SPECIES: Readonly<Partial<Record<SupportedAvatarSilhouetteId, FishSpeciesId>>> = {
  cercle: "goldfish",
  galet: "puffer",
  triangle: "shark",
  losange: "ray",
  nuage: "angler",
  hexagone: "swordfish",
  capsule: "seahorse",
  pentagone: "angelfish",
  squircle: "clownfish",
  carre: "whale",
};

const SPECIES_TO_SILHOUETTE: Readonly<Record<FishSpeciesId, SupportedAvatarSilhouetteId>> = {
  goldfish: "cercle",
  puffer: "galet",
  shark: "triangle",
  ray: "losange",
  angler: "nuage",
  swordfish: "hexagone",
  seahorse: "capsule",
  angelfish: "pentagone",
  clownfish: "squircle",
  whale: "carre",
};

export function fishSpeciesForSilhouette(shape: SupportedAvatarSilhouetteId | ShapeId): FishSpeciesId {
  if (shape === "goutte") return "goldfish";
  return SILHOUETTE_TO_SPECIES[shape] ?? "goldfish";
}

export function silhouetteForFishSpecies(species: FishSpeciesId): SupportedAvatarSilhouetteId {
  return SPECIES_TO_SILHOUETTE[species];
}

export function fishStyleForAvatarStyle(style: AvatarStyle): FishAvatarStyle {
  return style === "wireframe" ? "wireframe" : "sketch3d";
}

export function avatarStyleForFishStyle(style: FishAvatarStyle): AvatarStyle {
  return style === "wireframe" ? "wireframe" : "plush";
}

export function fishStyleForSeed(seed: string): FishAvatarStyle {
  return fishStyleForAvatarStyle(avatarStyleForSeed(seed));
}

export interface FishColorPalette {
  readonly fill: string;
  readonly extrude: string;
  readonly wash: string;
  readonly wireLight: string;
  readonly wireDark: string;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, "").trim();
  if (clean.length === 3) {
    const r = Number.parseInt((clean[0] ?? "f") + (clean[0] ?? "f"), 16);
    const g = Number.parseInt((clean[1] ?? "6") + (clean[1] ?? "6"), 16);
    const b = Number.parseInt((clean[2] ?? "5") + (clean[2] ?? "5"), 16);
    return [r, g, b];
  }
  const r = Number.parseInt(clean.slice(0, 2) || "f0", 16);
  const g = Number.parseInt(clean.slice(2, 4) || "60", 16);
  const b = Number.parseInt(clean.slice(4, 6) || "4d", 16);
  return [Number.isFinite(r) ? r : 240, Number.isFinite(g) ? g : 96, Number.isFinite(b) ? b : 77];
}

function mixRgb(a: readonly [number, number, number], b: readonly [number, number, number], t: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(a[0] + (b[0] - a[0]) * t);
  const g = clamp(a[1] + (b[1] - a[1]) * t);
  const bl = clamp(a[2] + (b[2] - a[2]) * t);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${bl.toString(16).padStart(2, "0")}`;
}

/**
 * Derives 2.5D watercolor fill, extruded depth shade, highlight wash, and adaptive light/dark
 * wireframe stroke tones from any avatar hex color.
 */
export function fishColorPalette(baseHex: string): FishColorPalette {
  const rgb = parseHexRgb(baseHex);
  const luma = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;

  const fill = baseHex;
  const extrude = mixRgb(rgb, [24, 18, 28], luma < 0.32 ? 0.22 : 0.28);
  const wash = mixRgb(rgb, [255, 252, 245], 0.38);
  const wireLight = luma > 0.72 ? mixRgb(rgb, [35, 30, 25], 0.35) : mixRgb(rgb, [30, 26, 22], 0.14);
  const wireDark = luma < 0.45 ? mixRgb(rgb, [255, 252, 246], 0.42) : mixRgb(rgb, [255, 252, 246], 0.16);

  return {
    fill,
    extrude,
    wash,
    wireLight,
    wireDark,
  };
}

export interface FishAvatarProfile {
  readonly species: FishSpeciesId;
  readonly shape: SupportedAvatarSilhouetteId;
  readonly color: string;
  readonly palette: FishColorPalette;
  readonly expression: ExpressionId;
  readonly style: FishAvatarStyle;
}

const CURATED_FISH_SPECIES: Readonly<Record<string, FishSpeciesId>> = {
  "pr-shepherd": "seahorse",
  "ops-digest": "seahorse",
  "request-triage-desk": "seahorse",
  "skill-smith": "clownfish",
  "hiring-partner": "clownfish",
  "call-coach": "clownfish",
  "campaign-analyst": "whale",
  "spend-auditor": "whale",
  "dr-eggbot": "whale",
};

const EXPLICIT_SEED_PATTERN = /(?::(?:face|flat|wireframe|avatar):\d+(?::\d+)?|:s:[a-z0-9-]+:[a-z0-9-]+)$/;

function curatedFishSpeciesForSeed(seed: string): FishSpeciesId | null {
  const normalized = seed.trim();
  if (!normalized || EXPLICIT_SEED_PATTERN.test(normalized)) return null;
  const slug = normalized.startsWith("crewbot-curated-agent-")
    ? normalized.slice("crewbot-curated-agent-".length)
    : normalized;
  return CURATED_FISH_SPECIES[slug] ?? null;
}

export function fishAvatarProfile(
  seed: string,
  hue: AvatarHue | null,
  color: AvatarColor | null = null,
): FishAvatarProfile {
  const base = bloubAvatarProfile(seed, hue, color);
  const species = curatedFishSpeciesForSeed(seed) ?? fishSpeciesForSilhouette(base.shape);
  return {
    species,
    shape: base.shape,
    color: base.color,
    palette: fishColorPalette(base.color),
    expression: base.expression,
    style: fishStyleForSeed(seed),
  };
}

export function fishDefaultSeed(agentId: string, style: FishAvatarStyle = "sketch3d"): string {
  return avatarDefaultSeed(agentId, avatarStyleForFishStyle(style));
}

export function fishSeedForFace(
  agentId: string,
  face: { species: FishSpeciesId; expression: ExpressionId },
  style: FishAvatarStyle = "sketch3d",
): string {
  return avatarSeedForFace(
    agentId,
    { shape: silhouetteForFishSpecies(face.species), expression: face.expression },
    avatarStyleForFishStyle(style),
  );
}

export function fishCandidateSeeds(agentId: string, currentSeed: string, batch: number): string[] {
  return avatarCandidateSeeds(agentId, currentSeed, batch);
}
