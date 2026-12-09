import type { MarketplaceNavigation } from "./marketplace-view";

/** How a view change moves: deeper, back up, to another kind, or to other rows of the same list. */
type MarketplaceMotion = "forward" | "back" | "tab" | "swap";

/**
 * Applies a Marketplace view change synchronously without `document.startViewTransition`
 * blur or slide animations.
 */
export function moveView(_motion: MarketplaceMotion, update: () => void, _shared = false): void {
  update();
}

/**
 * Wraps Marketplace navigation while applying every tab, category, and detail transition instantly.
 */
export function createMovingNavigation(base: MarketplaceNavigation): MarketplaceNavigation {
  return {
    get state() {
      return base.state;
    },
    go: (view) => moveView("forward", () => base.go(view)),
    back: () => moveView("back", () => base.back()),
    backTo: (index) => moveView("back", () => base.backTo(index)),
    show: (tab, view) => {
      if (tab !== base.state.tab) moveView("tab", () => base.show(tab, view));
      else if (view) moveView("forward", () => base.show(tab, view));
      else if (base.state.stack.length > 1) moveView("back", () => base.show(tab));
      else base.show(tab);
    },
    reset: () => base.reset(),
    set: (change) => base.set(change),
  };
}
