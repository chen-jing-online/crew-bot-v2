import { EXPRESSION_FACES, type ExpressionFace, type ExpressionFaceId, expressionFaceById } from "./expression-faces";

export const EXPRESSION_SEED_SEGMENT = "expr";

const EXPRESSION_SEED_PATTERN = /:expr:([a-z]+)$/u;

/** Returns the avatar seed storing `faceId` for an agent without touching IPC contracts. */
export function expressionSeedForFace(agentId: string, faceId: ExpressionFaceId): string {
  return `${agentId}:${EXPRESSION_SEED_SEGMENT}:${faceId}`;
}

/** Extracts an explicit expression ID from a seed, or null for legacy/plain ID seeds. */
export function expressionFaceIdFromSeed(seed: string): ExpressionFaceId | null {
  const match = EXPRESSION_SEED_PATTERN.exec(seed.trim());
  const raw = match?.[1];
  if (!raw) return null;
  return expressionFaceById(raw)?.id ?? null;
}

/** FNV-1a 32-bit hash matching legacy avatar seed hashing for stable fallbacks. */
function stableHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Resolves any avatar seed (new `:expr:` seeds, legacy `:stick:` / `:face:` / `:flat:` /
 * `:wireframe:` seeds, curated slugs, or bare agent IDs) deterministically to one of the 16 faces.
 */
export function expressionFaceForSeed(
  seed: string,
  faces: readonly ExpressionFace[] = EXPRESSION_FACES,
): ExpressionFace {
  const named = expressionFaceIdFromSeed(seed);
  const exact = named ? faces.find((face) => face.id === named) : undefined;
  if (exact) return exact;
  const picked = faces[stableHash(`expression-face:${seed.trim()}`) % faces.length];
  if (!picked) throw new Error("No expression face is registered.");
  return picked;
}

/** Picks a random expression face other than `currentId`. */
export function randomExpressionFace(
  currentId: ExpressionFaceId | null,
  random: () => number = Math.random,
  faces: readonly ExpressionFace[] = EXPRESSION_FACES,
): ExpressionFace {
  const others = faces.filter((face) => face.id !== currentId);
  const pool = others.length > 0 ? others : faces;
  const index = Math.min(pool.length - 1, Math.max(0, Math.floor(random() * pool.length)));
  const picked = pool[index];
  if (!picked) throw new Error("No expression face is registered.");
  return picked;
}
