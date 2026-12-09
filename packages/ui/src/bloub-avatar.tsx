import {
  avatarShapeRadii,
  bloubAvatarProfile,
  isNeoCharmShape,
  isSmoothRoundedShape,
} from "@crewbot/brand/bloub-avatar";
import type { AvatarColor, AvatarHue } from "@crewbot/contracts/ipc";
import { BloubBot } from "@norbert_bodziony/bloub";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { FishAvatarSvg, type FishAvatarSvgProps } from "./features/agents/FishAvatarSvg";
import { NeoCharmAvatarSvg, type NeoCharmAvatarSvgProps } from "./features/agents/NeoCharmAvatarSvg";
import { SmoothBloubSvg, type SmoothBloubSvgProps } from "./features/agents/SmoothBloubSvg";

export {
  FishAvatarSvg,
  type FishAvatarSvgProps,
  NeoCharmAvatarSvg,
  type NeoCharmAvatarSvgProps,
  SmoothBloubSvg,
  type SmoothBloubSvgProps,
};

/**
 * When an avatar animates, which is a performance decision and not a state one: `hover` and `idle`
 * rest until a pointer or focus reaches them, `always` runs. What the avatar *expresses* is its
 * `AvatarMood` - see `@crewbot/brand/bloub-avatar-motion`.
 */
export type AvatarMotion = "hover" | "always" | "idle";
export {
  AUTOMATIC_AVATAR_EXPRESSIONS,
  AVATAR_COLOR_CHOICES,
  AVATAR_EXPRESSIONS,
  AVATAR_HUE_CHOICES,
  AVATAR_STYLES,
  type AvatarColorChoice,
  type AvatarStyle,
  avatarDefaultSeed,
  avatarHeadColor,
  avatarHueForColor,
  avatarHueSwatch,
  avatarSeedForFace,
  avatarShapeRadii,
  avatarStyleForSeed,
  type BloubAvatarProfile,
  BUILTIN_AVATAR_SILHOUETTES,
  type BuiltinAvatarSilhouetteId,
  bloubAvatarProfile,
  CUSTOM_SMOOTH_SHAPE_RADII,
  CUSTOM_SMOOTH_SILHOUETTES,
  type CustomSmoothSilhouetteId,
  isAvatarColorChoice,
  isBuiltinBloubShape,
  isNeoCharmShape,
  isPickerAvatarShape,
  isPickerBasicShape,
  isSmoothRoundedShape,
  LEGACY_SHAPE_FALLBACK,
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
  PICKER_AVATAR_SILHOUETTES,
  PICKER_BASIC_SILHOUETTES,
  type PickerAvatarSilhouetteId,
  type PickerBasicSilhouetteId,
  resolveLegacyAvatarShape,
  SMOOTH_ROUNDED_LABEL_KEYS,
  SMOOTH_ROUNDED_SILHOUETTES,
  type SmoothRoundedLabelKey,
  type SmoothRoundedSilhouetteId,
  SUPPORTED_AVATAR_SILHOUETTES,
  type SupportedAvatarSilhouetteId,
} from "@crewbot/brand/bloub-avatar";
export {
  type AvatarMicroMotion,
  type AvatarMood,
  avatarMoodIsBusy,
  avatarMoodPresentation,
  createWorkingGazeScript,
  SHAPE_SAFE_STATES,
  type ShapeSafeStateId,
  type WorkingGazeKind,
} from "@crewbot/brand/bloub-avatar-motion";
export {
  FISH_AVATAR_STYLES,
  FISH_EXPRESSIONS,
  FISH_SPECIES,
  FISH_SPECIES_IDS,
  type FishAvatarProfile,
  type FishAvatarStyle,
  type FishColorPalette,
  type FishSpeciesDescriptor,
  type FishSpeciesId,
  fishAvatarProfile,
  fishCandidateSeeds,
  fishColorPalette,
  fishDefaultSeed,
  fishSeedForFace,
  fishSpeciesForSilhouette,
  fishStyleForAvatarStyle,
  fishStyleForSeed,
  silhouetteForFishSpecies,
} from "@crewbot/brand/fish-avatar";

/**
 * A still avatar as a plain SVG element, for places that build DOM by hand, such as a mention chip in
 * the composer: the Neo-Charm mascot or flat geometric BloubBot that the seed, hue, and color name.
 */
export function createStaticAvatarSvg(
  seed: string,
  hue: AvatarHue | null,
  color: AvatarColor | null = null,
): SVGSVGElement {
  const host = document.createElement("span");
  const dispose = mountStaticAvatar(host, seed, hue, color);
  const svg = host.querySelector("svg");
  if (!svg) {
    dispose();
    throw new Error("Bloub did not render an SVG avatar.");
  }
  const result = svg.cloneNode(true);
  if (!(result instanceof SVGSVGElement)) {
    dispose();
    throw new Error("Bloub did not clone an SVG avatar.");
  }
  dispose();
  return result;
}

function mountStaticAvatar(
  host: HTMLElement,
  seed: string,
  hue: AvatarHue | null,
  color: AvatarColor | null,
): () => void {
  const profile = bloubAvatarProfile(seed, hue, color);
  const dispose = render(
    () =>
      isNeoCharmShape(profile.shape) ? (
        <NeoCharmAvatarSvg
          size={100}
          shape={profile.shape}
          color={profile.color}
          expression={profile.expression}
          frozenAt={0}
          ariaLabel=""
        />
      ) : isSmoothRoundedShape(profile.shape) ? (
        <SmoothBloubSvg
          size={100}
          radii={avatarShapeRadii(profile.shape)}
          color={profile.color}
          expression={profile.expression}
          frozenAt={0}
          ariaLabel=""
        />
      ) : (
        <BloubBot
          size={100}
          shape={profile.shape}
          color={profile.color}
          expression={profile.expression}
          frozenAt={0}
          ariaLabel=""
        />
      ),
    host,
  );
  flush();
  const svg = host.querySelector("svg");
  if (!svg) {
    dispose();
    throw new Error("Bloub did not render an SVG avatar.");
  }
  svg.removeAttribute("role");
  svg.removeAttribute("aria-label");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  return dispose;
}
