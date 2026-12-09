import { type AvatarColor, type AvatarHue, nearestAvatarHue } from "@crewbot/contracts/ipc";
import {
  COLOR_BY_ID,
  type ColorId,
  EXPRESSIONS,
  type ExpressionId,
  SHAPE_BY_ID,
  SHAPES,
  type ShapeId,
} from "@norbert_bodziony/bloub";
import {
  isNeoCharmShape,
  NEO_CHARM_AVATAR_BY_ID,
  NEO_CHARM_AVATARS,
  NEO_CHARM_ENGINE_RADII,
  NEO_CHARM_SILHOUETTES,
  type NeoCharmAccentElement,
  type NeoCharmAccentTone,
  type NeoCharmAvatarSpec,
  type NeoCharmFaceAnchor,
  type NeoCharmLabelKey,
  type NeoCharmSignatureMotion,
  type NeoCharmSilhouetteId,
  neoCharmAvatarSpec,
  neoCharmToneColor,
} from "./neo-charm-avatars";
import {
  CUSTOM_SMOOTH_SHAPE_RADII,
  isSmoothRoundedShape,
  LEGACY_SMOOTH_SILHOUETTES,
  type LegacySmoothSilhouetteId,
  SMOOTH_ROUNDED_LABEL_KEYS,
  SMOOTH_ROUNDED_SILHOUETTES,
  type SmoothRoundedLabelKey,
  type SmoothRoundedSilhouetteId,
} from "./smooth-avatar-shapes";

export {
  CUSTOM_SMOOTH_SHAPE_RADII,
  isNeoCharmShape,
  isSmoothRoundedShape,
  LEGACY_SMOOTH_SILHOUETTES,
  type LegacySmoothSilhouetteId,
  NEO_CHARM_AVATAR_BY_ID,
  NEO_CHARM_AVATARS,
  NEO_CHARM_SILHOUETTES,
  type NeoCharmAccentElement,
  type NeoCharmAccentTone,
  type NeoCharmAvatarSpec,
  type NeoCharmFaceAnchor,
  type NeoCharmLabelKey,
  type NeoCharmSignatureMotion,
  type NeoCharmSilhouetteId,
  neoCharmAvatarSpec,
  neoCharmToneColor,
  SMOOTH_ROUNDED_LABEL_KEYS,
  SMOOTH_ROUNDED_SILHOUETTES,
  type SmoothRoundedLabelKey,
  type SmoothRoundedSilhouetteId,
};

/** Alias retained for callers that iterate custom smooth rounded shapes. */
export const CUSTOM_SMOOTH_SILHOUETTES = SMOOTH_ROUNDED_SILHOUETTES;
/** Alias retained for type-compatible smooth silhouette callers and migration fixtures. */
export type CustomSmoothSilhouetteId = SmoothRoundedSilhouetteId;

export type BuiltinAvatarSilhouetteId = Exclude<ShapeId, "goutte">;
export type SupportedAvatarSilhouetteId = BuiltinAvatarSilhouetteId | SmoothRoundedSilhouetteId | NeoCharmSilhouetteId;

/**
 * Deterministic backwards-compatible migration map from retired legacy custom silhouette IDs
 * so historical saved seeds resolve cleanly without error.
 */
export const LEGACY_SHAPE_FALLBACK: Readonly<Record<LegacySmoothSilhouetteId, NeoCharmSilhouetteId>> = {
  pear: "daruma",
};

export interface BloubAvatarProfile {
  shape: SupportedAvatarSilhouetteId;
  /** A `#rrggbb` colour, which Bloub draws as given. */
  color: string;
  expression: ExpressionId;
}

const AUTOMATIC_COLORS = ["rouge", "orange", "ambre", "vert", "turquoise", "bleu", "violet", "rose"] as const;
const UNSUPPORTED_AVATAR_SILHOUETTE = "goutte" as const satisfies ShapeId;

export const BUILTIN_AVATAR_SILHOUETTES = [
  "cercle",
  "galet",
  "triangle",
  "losange",
  "nuage",
  "hexagone",
  "capsule",
  "pentagone",
  "squircle",
  "carre",
] as const satisfies readonly BuiltinAvatarSilhouetteId[];

export const PICKER_BASIC_SILHOUETTES = [
  "cercle",
  "galet",
  "triangle",
  "losange",
  "nuage",
  "hexagone",
  "pentagone",
] as const satisfies readonly BuiltinAvatarSilhouetteId[];

export type PickerBasicSilhouetteId = (typeof PICKER_BASIC_SILHOUETTES)[number];
export type PickerAvatarSilhouetteId = NeoCharmSilhouetteId | SmoothRoundedSilhouetteId | PickerBasicSilhouetteId;

/** Curated 22 picker silhouettes in display order: 8 Neo-Charm + 7 Smooth Rounded + 7 Basic. */
export const PICKER_AVATAR_SILHOUETTES: readonly PickerAvatarSilhouetteId[] = [
  ...NEO_CHARM_SILHOUETTES,
  ...SMOOTH_ROUNDED_SILHOUETTES,
  ...PICKER_BASIC_SILHOUETTES,
];

export const SUPPORTED_AVATAR_SILHOUETTES: readonly SupportedAvatarSilhouetteId[] = [
  ...BUILTIN_AVATAR_SILHOUETTES,
  ...SMOOTH_ROUNDED_SILHOUETTES,
  ...NEO_CHARM_SILHOUETTES,
];

const BUILTIN_SHAPE_SET: ReadonlySet<string> = new Set(BUILTIN_AVATAR_SILHOUETTES);
const PICKER_BASIC_SHAPE_SET: ReadonlySet<string> = new Set(PICKER_BASIC_SILHOUETTES);
const PICKER_AVATAR_SHAPE_SET: ReadonlySet<string> = new Set(PICKER_AVATAR_SILHOUETTES);

export function isBuiltinBloubShape(
  shape: SupportedAvatarSilhouetteId | LegacySmoothSilhouetteId,
): shape is BuiltinAvatarSilhouetteId {
  return BUILTIN_SHAPE_SET.has(shape);
}

export function isPickerBasicShape(shape: string): shape is PickerBasicSilhouetteId {
  return PICKER_BASIC_SHAPE_SET.has(shape);
}

export function isPickerAvatarShape(shape: string): shape is PickerAvatarSilhouetteId {
  return PICKER_AVATAR_SHAPE_SET.has(shape);
}

/** Resolves any active or retired legacy silhouette ID to a currently supported silhouette ID. */
export function resolveLegacyAvatarShape(shape: string): SupportedAvatarSilhouetteId | null {
  const active = SUPPORTED_SHAPE_MAP.get(shape);
  if (active) return active;
  return LEGACY_FALLBACK_MAP.get(shape) ?? null;
}

/** Returns a 64-point polar radii array for any built-in, smooth rounded, or Neo-Charm avatar silhouette. */
export function avatarShapeRadii(shape: SupportedAvatarSilhouetteId | LegacySmoothSilhouetteId): readonly number[] {
  if (isBuiltinBloubShape(shape)) {
    const builtin = SHAPE_BY_ID.get(shape);
    if (!builtin) throw new Error(`Unknown built-in Bloub shape: ${shape}`);
    return builtin.radii;
  }
  if (isSmoothRoundedShape(shape)) {
    return CUSTOM_SMOOTH_SHAPE_RADII[shape];
  }
  return NEO_CHARM_ENGINE_RADII;
}

// Bloub has no lime or indigo. They have the OKLCH lightness and chroma of its other colours.
const HUE_COLORS: Readonly<Record<AvatarHue, string>> = {
  0: colorHex("rouge"),
  30: colorHex("orange"),
  55: colorHex("ambre"),
  100: "#8ece34",
  150: colorHex("vert"),
  185: colorHex("turquoise"),
  215: colorHex("bleu"),
  245: "#5d67ee",
  280: colorHex("violet"),
  320: colorHex("rose"),
};

/** The eyes a person can pick, in the order Bloub lists them. */
export const AVATAR_EXPRESSIONS: readonly ExpressionId[] = EXPRESSIONS.map((option) => option.id);

/**
 * High-distinctiveness default expressions for automatic (non-explicit) seeds so neighboring
 * bots show varied eye silhouettes (crescent, asymmetric, squinted, wide, sleepy) instead of
 * clustering on plain oval dots.
 */
export const AUTOMATIC_AVATAR_EXPRESSIONS = [
  "heureux",
  "curieux",
  "mefiant",
  "fier",
  "blase",
  "surpris",
  "hilare",
  "attentif",
  "timide",
  "confus",
  "excite",
  "somnolent",
] as const satisfies readonly ExpressionId[];

const SUPPORTED_SHAPE_MAP = new Map<string, SupportedAvatarSilhouetteId>(
  SUPPORTED_AVATAR_SILHOUETTES.map((shape) => [shape, shape]),
);
const LEGACY_FALLBACK_MAP = new Map<string, NeoCharmSilhouetteId>(
  LEGACY_SMOOTH_SILHOUETTES.map((legacy) => [legacy, LEGACY_SHAPE_FALLBACK[legacy]]),
);
const EXPRESSION_ID_MAP = new Map<string, ExpressionId>(
  AVATAR_EXPRESSIONS.map((expression) => [expression, expression]),
);

/** The hues, which browser profiles and channel pictures also take. */
export const AVATAR_HUE_CHOICES: ReadonlyArray<{ hue: AvatarHue; label: string }> = [
  { hue: 0, label: "Red" },
  { hue: 30, label: "Orange" },
  { hue: 55, label: "Yellow" },
  { hue: 100, label: "Lime" },
  { hue: 150, label: "Green" },
  { hue: 185, label: "Cyan" },
  { hue: 215, label: "Blue" },
  { hue: 245, label: "Indigo" },
  { hue: 280, label: "Violet" },
  { hue: 320, label: "Magenta" },
];

/** The preset colours that are not hues. Bloub has no pink, sky blue, navy, wine or sand. */
export const AVATAR_COLOR_PRESETS = {
  pink: "#f27ba5",
  sky: "#38bdf8",
  navy: "#34479c",
  wine: "#a8324e",
  brown: "#8b5e3c",
  sand: "#d6b98c",
  grey: "#a3a3a3",
} as const satisfies Record<string, AvatarColor>;
export type AvatarColorPresetId = keyof typeof AVATAR_COLOR_PRESETS;

/** One colour in an agent colour picker. It saves `hue` and `color` as `avatarHue` and `avatarColor`. */
export type AvatarColorChoice =
  | { kind: "hue"; hue: AvatarHue; color: null; swatch: string }
  | { kind: "preset"; preset: AvatarColorPresetId; hue: AvatarHue | null; color: AvatarColor; swatch: string };

function hueChoice(hue: AvatarHue): AvatarColorChoice {
  return { kind: "hue", hue, color: null, swatch: HUE_COLORS[hue] };
}

function presetChoice(preset: AvatarColorPresetId): AvatarColorChoice {
  const color = AVATAR_COLOR_PRESETS[preset];
  return { kind: "preset", preset, hue: nearestAvatarHue(color), color, swatch: color };
}

/** The colours of the agent pickers, in the order they show: two rows of 9 with the automatic colour. */
export const AVATAR_COLOR_CHOICES: readonly AvatarColorChoice[] = [
  hueChoice(0),
  hueChoice(30),
  hueChoice(55),
  hueChoice(100),
  hueChoice(150),
  hueChoice(185),
  presetChoice("sky"),
  hueChoice(215),
  presetChoice("navy"),
  hueChoice(245),
  hueChoice(280),
  hueChoice(320),
  presetChoice("pink"),
  presetChoice("wine"),
  presetChoice("brown"),
  presetChoice("sand"),
  presetChoice("grey"),
];

/** True when an agent with this hue and colour shows the choice as selected. */
export function isAvatarColorChoice(
  choice: AvatarColorChoice,
  hue: AvatarHue | null,
  color: AvatarColor | null | undefined,
): boolean {
  return choice.color === null ? (color ?? null) === null && hue === choice.hue : color === choice.color;
}

const CURATED_BOT_SILHOUETTE: Readonly<Record<string, PickerAvatarSilhouetteId>> = {
  "code-review-partner": "triangle",
  "application-security-reviewer": "triangle",
  "debugging-partner": "hexagone",
  "qa-tester": "hexagone",
  "pr-shepherd": "mochi",
  "ops-digest": "mochi",
  "request-triage-desk": "mochi",
  "skill-smith": "pillow",
  "hiring-partner": "pillow",
  "call-coach": "pillow",
  "project-partner": "losange",
  "launch-coordinator": "losange",
  "search-content-planner": "losange",
  "prototype-builder": "pentagone",
  "design-critic": "pentagone",
  "handoff-spec-writer": "pentagone",
  "accessibility-desk": "pentagone",
  "copy-editor": "cercle",
  "chief-of-staff": "cercle",
  "home-care-log": "cercle",
  "research-analyst": "nuage",
  "prospect-researcher": "nuage",
  "customer-support-partner": "galet",
  "bill-tracker": "galet",
  "campaign-analyst": "shield",
  "spend-auditor": "shield",
  "dr-eggbot": "scallop",
};

const EXPLICIT_CUSTOM_SEED_PATTERN = /:s:([a-z0-9-]+):([a-z0-9-]+)$/;
const EXPLICIT_FACE_SEED_PATTERN = /(?::(?:face|flat|wireframe|avatar):\d+(?::\d+)?|:s:[a-z0-9-]+:[a-z0-9-]+)$/;
const MAX_AVATAR_SEED_LENGTH = 128;

function parseCustomFaceSeed(seed: string): { shape: SupportedAvatarSilhouetteId; expression: ExpressionId } | null {
  const match = EXPLICIT_CUSTOM_SEED_PATTERN.exec(seed.trim());
  if (!match) return null;
  const shape = match[1] ? resolveLegacyAvatarShape(match[1]) : null;
  const expression = match[2] ? EXPRESSION_ID_MAP.get(match[2]) : undefined;
  if (!shape || !expression) return null;
  return { shape, expression };
}

function curatedSilhouetteForSeed(seed: string): SupportedAvatarSilhouetteId | null {
  const normalized = seed.trim();
  if (!normalized || EXPLICIT_FACE_SEED_PATTERN.test(normalized)) {
    return null;
  }
  const slug = normalized.startsWith("crewbot-curated-agent-")
    ? normalized.slice("crewbot-curated-agent-".length)
    : normalized;
  return CURATED_BOT_SILHOUETTE[slug] ?? null;
}

/**
 * The face and colour that an agent draws. `color` is the agent's `avatarColor`: it wins over `hue`.
 * Without both, the seed chooses the colour.
 */
export function bloubAvatarProfile(
  seed: string,
  hue: AvatarHue | null,
  color: AvatarColor | null = null,
): BloubAvatarProfile {
  const explicitCustom = parseCustomFaceSeed(seed);
  if (explicitCustom) {
    return {
      shape: explicitCustom.shape,
      expression: explicitCustom.expression,
      color: color ?? (hue === null ? colorHex(automaticColor(seed)) : HUE_COLORS[hue]),
    };
  }

  const isExplicitSeed = EXPLICIT_FACE_SEED_PATTERN.test(seed.trim());
  const curatedSilhouette = curatedSilhouetteForSeed(seed);
  const storedSilhouette = requiredItem(SHAPES, stableIndex(`${seed}:shape`, SHAPES.length)).id;
  const hashedSilhouette: SupportedAvatarSilhouetteId = isExplicitSeed
    ? storedSilhouette === UNSUPPORTED_AVATAR_SILHOUETTE
      ? requiredItem(
          BUILTIN_AVATAR_SILHOUETTES,
          stableIndex(`${seed}:shape:replacement`, BUILTIN_AVATAR_SILHOUETTES.length),
        )
      : storedSilhouette
    : isPickerBasicShape(storedSilhouette)
      ? storedSilhouette
      : requiredItem(
          PICKER_AVATAR_SILHOUETTES,
          mixedStableIndex(`${seed}:shape:curated22`, PICKER_AVATAR_SILHOUETTES.length),
        );
  const silhouette = curatedSilhouette ?? hashedSilhouette;
  const expression = isExplicitSeed
    ? requiredItem(EXPRESSIONS, stableIndex(`${seed}:expression`, EXPRESSIONS.length)).id
    : requiredItem(
        AUTOMATIC_AVATAR_EXPRESSIONS,
        mixedStableIndex(`${seed}:eyes:v2`, AUTOMATIC_AVATAR_EXPRESSIONS.length),
      );

  return {
    shape: silhouette,
    expression,
    color: color ?? (hue === null ? colorHex(automaticColor(seed)) : HUE_COLORS[hue]),
  };
}

export function avatarHueSwatch(hue: AvatarHue): string {
  return HUE_COLORS[hue];
}

export function avatarHeadColor(seed: string, hue: AvatarHue | null, color: AvatarColor | null = null): string {
  return bloubAvatarProfile(seed, hue, color).color;
}

/**
 * The colour of a server's plush logo, which shows when the server has no logo of its own. It is
 * the automatic colour of an agent with the same seed. Each colour has a picture in
 * `packages/ui/src/assets/plush/server/<colour>.webp`: the grey Bloub squircle body, tinted with `tintRamp` of
 * `@norbert_bodziony/bloub/plush` in this colour and cropped to the fur.
 */
export type ServerPlushColor = (typeof AUTOMATIC_COLORS)[number];

export function serverPlushColor(serverId: string): ServerPlushColor {
  return automaticColor(serverId);
}

function automaticColor(seed: string): ServerPlushColor {
  return requiredItem(AUTOMATIC_COLORS, stableIndex(`${seed}:color`, AUTOMATIC_COLORS.length));
}

export function avatarCandidateSeeds(agentId: string, currentSeed: string, batch: number): string[] {
  const candidates: string[] = [];
  const firstProfile = bloubAvatarProfile(currentSeed, null);
  const unseenBasicIds = new Set<PickerBasicSilhouetteId>(PICKER_BASIC_SILHOUETTES);
  const customShapes: readonly (NeoCharmSilhouetteId | SmoothRoundedSilhouetteId)[] = [
    ...NEO_CHARM_SILHOUETTES,
    ...SMOOTH_ROUNDED_SILHOUETTES,
  ];
  const unseenCustomIds = new Set<NeoCharmSilhouetteId | SmoothRoundedSilhouetteId>(customShapes);
  const usedExpressions = new Set<ExpressionId>();

  if (isPickerAvatarShape(firstProfile.shape)) {
    candidates.push(currentSeed);
    usedExpressions.add(firstProfile.expression);
    if (isPickerBasicShape(firstProfile.shape)) {
      unseenBasicIds.delete(firstProfile.shape);
    } else {
      unseenCustomIds.delete(firstProfile.shape);
    }
  }
  let index = 1;

  while (unseenBasicIds.size > 0) {
    const candidate = `${agentId}:avatar:${batch}:${index}`;
    index += 1;
    if (candidates.includes(candidate)) continue;
    const profile = bloubAvatarProfile(candidate, null);
    if (!isPickerBasicShape(profile.shape) || !unseenBasicIds.delete(profile.shape)) continue;
    candidates.push(candidate);
    usedExpressions.add(profile.expression);
  }

  let customOffset = 0;
  for (const shape of customShapes) {
    if (!unseenCustomIds.has(shape)) continue;
    const expression =
      AVATAR_EXPRESSIONS.find((candidate) => !usedExpressions.has(candidate)) ??
      AVATAR_EXPRESSIONS[(batch + customOffset) % AVATAR_EXPRESSIONS.length] ??
      "neutre";
    customOffset += 1;
    const candidate = avatarSeedForFace(agentId, { shape, expression });
    if (candidates.includes(candidate)) continue;
    candidates.push(candidate);
    usedExpressions.add(expression);
  }

  while (candidates.length < 12) {
    const candidate = `${agentId}:avatar:${batch}:${index}`;
    index += 1;
    if (candidates.includes(candidate)) continue;
    const profile = bloubAvatarProfile(candidate, null);
    if (!isPickerAvatarShape(profile.shape) || usedExpressions.has(profile.expression)) continue;
    candidates.push(candidate);
    usedExpressions.add(profile.expression);
  }

  return candidates;
}

/** About 50 times the tries that one shape and eyes pair needs on average. */
const FACE_SEED_TRIES = 10_000;

/**
 * How a generated agent face is drawn. `flat` is the Bloub that agents had before the plush;
 * `wireframe` draws the line-art sketch fish.
 */
export type AvatarStyle = "plush" | "flat" | "wireframe";

export const AVATAR_STYLES: readonly AvatarStyle[] = ["plush", "flat", "wireframe"];

/** The seed segment of each style. Plush keeps the segment that faces had before styles existed. */
const STYLE_SEED_SEGMENT: Readonly<Record<AvatarStyle, string>> = {
  plush: "face",
  flat: "flat",
  wireframe: "wireframe",
};

const WIREFRAME_SEED_PATTERN = /:wireframe:\d+$/;

/**
 * The style that a seed draws. Non-wireframe seeds always render as flat vector avatars;
 * wireframe seeds remain supported for fish/wireframe callers.
 */
export function avatarStyleForSeed(seed: string): "flat" | "wireframe" {
  if (WIREFRAME_SEED_PATTERN.test(seed)) return "wireframe";
  return "flat";
}

/** The seed of the agent's own face in a style: the agent ID for the plush, and the same face flat. */
export function avatarDefaultSeed(agentId: string, style: AvatarStyle): string {
  if (style === "plush") return agentId;
  const face = bloubAvatarProfile(agentId, null);
  return avatarSeedForFace(agentId, { shape: face.shape, expression: face.expression }, style);
}

function customSeedBase(agentId: string, suffixLength: number): string {
  let stripped = agentId.trim().toLowerCase();
  while (EXPLICIT_FACE_SEED_PATTERN.test(stripped)) {
    stripped = stripped.replace(EXPLICIT_FACE_SEED_PATTERN, "");
  }
  const cleaned = stripped.replace(/[^a-z0-9:-]+/gu, "-").replace(/^[:]+|[:]+$/gu, "");
  const fallback = cleaned || "agent";
  const maxBaseLength = Math.max(1, MAX_AVATAR_SEED_LENGTH - suffixLength);
  return fallback.slice(0, maxBaseLength).replace(/:+$/u, "") || "a";
}

/**
 * A seed that draws the given shape and eyes. Only the seed is saved, so a face that a person
 * builds must come from a seed: every app then draws it, with no new saved field. The same agent
 * and choice always give the same seed. Built-in shapes keep the exact hash search;
 * the 8 Neo-Charm mascots and 7 smooth rounded shapes encode deterministically as `${base}:s:${shape}:${expression}`.
 */
export function avatarSeedForFace(
  agentId: string,
  face: { shape: SupportedAvatarSilhouetteId | LegacySmoothSilhouetteId; expression: ExpressionId },
  style: AvatarStyle = "plush",
): string {
  const resolvedShape = resolveLegacyAvatarShape(face.shape) ?? "daruma";
  if (!isBuiltinBloubShape(resolvedShape)) {
    const suffix = `:s:${resolvedShape}:${face.expression}`;
    const base = customSeedBase(agentId, suffix.length);
    return `${base}${suffix}`;
  }
  for (let index = 0; index < FACE_SEED_TRIES; index += 1) {
    const candidate = `${agentId}:${STYLE_SEED_SEGMENT[style]}:${index}`;
    const profile = bloubAvatarProfile(candidate, null);
    if (profile.shape === resolvedShape && profile.expression === face.expression) return candidate;
  }
  throw new Error("No avatar seed draws this face.");
}

/** The hue that draws an automatic colour, so the colour can stay when the seed changes. */
export function avatarHueForColor(color: string): AvatarHue | null {
  return AVATAR_HUE_CHOICES.find((option) => HUE_COLORS[option.hue] === color)?.hue ?? null;
}

function stableIndex(value: string, length: number): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % length;
}

/** FNV-1a with a Murmur3 fmix32 avalanche pass so shared prefixes (e.g. `school-agent-*`) scatter evenly. */
function mixedStableIndex(value: string, length: number): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) % length;
}

function colorHex(color: ColorId): string {
  const value = COLOR_BY_ID.get(color)?.hex;
  if (!value) throw new Error(`Bloub did not return a color for ${color}.`);
  return value;
}

function requiredItem<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error("Bloub avatar options are empty.");
  return item;
}
