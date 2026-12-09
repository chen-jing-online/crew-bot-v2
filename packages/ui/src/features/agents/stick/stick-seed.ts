import { STICK_FIGURES } from "./stick-figures";
import type { StickFigure } from "./stick-schema";

/**
 * Which stick figure an agent shows. Only the avatar seed is saved, so the choice lives in the seed:
 * `${agentId}:stick:<figureId>`, in the style of the earlier face seeds (`${agentId}:face:<n>`).
 *
 * Every other seed is an earlier one: the agent id alone, a face seed (`:face:`, `:flat:` or
 * `:wireframe:` with a number), or a curated `crewbot-curated-agent-<slug>`. Those still parse in
 * `@crewbot/brand/bloub-avatar`; here they map to a registered figure through a stable hash, so the
 * same seed always shows the same figure. When figures are added or removed, the hash picks among a
 * different number of figures, so an earlier seed can then show another figure. A stick seed names
 * its figure and keeps it, unless that figure is no longer registered.
 */

export const STICK_SEED_SEGMENT = "stick";

const STICK_SEED_PATTERN = /:stick:([a-z0-9]+(?:-[a-z0-9]+)*)$/;

/** The seed that shows `figureId` for an agent. */
export function stickSeedForFigure(agentId: string, figureId: string): string {
  return `${agentId}:${STICK_SEED_SEGMENT}:${figureId}`;
}

/** The figure id a stick seed names, or null for an earlier seed. */
export function stickFigureIdFromSeed(seed: string): string | null {
  return STICK_SEED_PATTERN.exec(seed.trim())?.[1] ?? null;
}

/** FNV-1a, the hash the earlier avatar seeds use too. */
function stableHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** The figure a seed shows: the one a stick seed names, else a stable pick for an earlier seed. */
export function stickFigureForSeed(seed: string, figures: readonly StickFigure[] = STICK_FIGURES): StickFigure {
  const named = stickFigureIdFromSeed(seed);
  const exact = named ? figures.find((figure) => figure.id === named) : undefined;
  if (exact) return exact;
  const picked = figures[stableHash(`stick-figure:${seed.trim()}`) % figures.length];
  if (!picked) throw new Error("No stick figure is registered.");
  return picked;
}

/** A figure other than `currentId`, chosen at random. */
export function randomStickFigure(
  currentId: string | null,
  random: () => number = Math.random,
  figures: readonly StickFigure[] = STICK_FIGURES,
): StickFigure {
  const others = figures.filter((figure) => figure.id !== currentId);
  const pool = others.length > 0 ? others : figures;
  const picked = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  if (!picked) throw new Error("No stick figure is registered.");
  return picked;
}
