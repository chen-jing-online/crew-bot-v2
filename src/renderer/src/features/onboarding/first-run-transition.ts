/** How a first-run change moves: to another step, or out to the app. */
export type FirstRunMotion = "step" | "open";

/**
 * Applies a first-run step change immediately without view-transition blur/slide effects,
 * matching the P-1 instant transition standard.
 */
export async function firstRunTransition(_motion: FirstRunMotion, update: () => void | Promise<void>): Promise<void> {
  await update();
}
