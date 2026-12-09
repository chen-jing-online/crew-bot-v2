import { Show } from "solid-js";
import { StickFigureSvg } from "./features/agents/stick/StickFigureSvg";
import { stickFigureById } from "./features/agents/stick/stick-figures";
import { cx } from "./utils";

/** Kept for callers such as `SocialFollowToast` that explicitly display the mascot. */
export type PlushMascotFace = "idle" | "wide" | "wink" | "happy";

const MASCOT = "guitarist";
const DRAW_SIZE = 64;

export function PlushMascot(props: { face?: PlushMascotFace; working?: boolean; class?: string }) {
  const figure = stickFigureById(MASCOT);
  return (
    <span class={cx("ui-plush-mascot", props.class)} data-face={props.face ?? "idle"} aria-hidden="true">
      <Show when={figure}>
        {(shown) => (
          <StickFigureSvg figure={shown()} size={DRAW_SIZE} state={props.working ? "working" : "idle"} interactive />
        )}
      </Show>
    </span>
  );
}

export interface PlushLoaderProps {
  /** Kept for caller compatibility; inline loaders stay compact and quiet. */
  size?: number;
  layout?: "row" | "stack";
  /** What the loader waits for, for a screen reader. Without it, the loader is decoration. */
  label?: string;
  class?: string;
}

/**
 * Quiet inline loading indicator (G7): centered neutral 16px circular spinner ring with zero mascot.
 */
export function PlushLoader(props: PlushLoaderProps) {
  return (
    <span
      class={cx("ui-plush-loader", props.class)}
      data-layout={props.layout ?? "row"}
      role="status"
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
    >
      <span class="ui-plush-spinner" aria-hidden="true" />
    </span>
  );
}
