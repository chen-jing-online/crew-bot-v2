export const EXPRESSION_SIZE_TIERS = [18, 24, 32, 48] as const;
export type ExpressionSizeTier = (typeof EXPRESSION_SIZE_TIERS)[number];

/** Maps any rendered pixel width into one of the four canonical avatar/logo tiers. */
export function expressionSizeTier(size: number): ExpressionSizeTier {
  if (size <= 20) return 18;
  if (size < 32) return 24;
  if (size < 40) return 32;
  return 48;
}

/** Cheek blush ticks only appear at 32px and above so small sizes stay crisp. */
export function expressionShowsCheeks(size: number): boolean {
  return size >= 32;
}

/** ViewBox (48x48) stroke width per size tier so perceived line weight stays uniform. */
export function expressionStrokeWidth(tier: ExpressionSizeTier): 3 | 2.6 | 2.15 | 2 {
  switch (tier) {
    case 18:
      return 3;
    case 24:
      return 2.6;
    case 32:
      return 2.15;
    case 48:
      return 2;
  }
}
