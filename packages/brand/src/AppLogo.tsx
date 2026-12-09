import { BRAND_NAME } from "@crewbot/contracts/brand";
import { createSignal, onSettled } from "solid-js";
import { expressionSizeTier } from "./expression-sizing";
import { SCALLOP_LOGO_PATH, SCALLOP_LOGO_VIEW_BOX, scallopLogoEyes } from "./scallop-logo-shape";

export type AppLogoAnimation = "none" | "blink" | "look-around" | "surprised";
export type AppLogoVariant = "production" | "dev" | "preview";

const DEFAULT_LOGO_SIZE = 32;

export interface AppLogoProps {
  variant: AppLogoVariant;
  /** Explicit pixel size for four-tier scaling (18 / 24 / 32 / 48px); falls back to ResizeObserver. */
  size?: number | undefined;
  /** Kept for compatibility with callers passing an animation preset. */
  animation?: AppLogoAnimation;
  /** Makes the logo a focusable control. */
  interactive?: boolean;
  /** Kept for the earlier callers; the logo no longer follows the pointer. */
  pointerArea?: HTMLElement | undefined;
  class?: string;
}

/**
 * The floating scallop brand mark (`#06`), colored from `--crewbot-brand-mark-*` tokens in
 * `logo.css` so desktop icon and in-app logo match identically.
 */
export function AppLogo(props: AppLogoProps) {
  let element: SVGSVGElement | undefined;
  const [measuredSize, setMeasuredSize] = createSignal(DEFAULT_LOGO_SIZE);

  onSettled(() => {
    if (!element) return;
    const measure = () => {
      if (props.size !== undefined) return;
      const width = element?.getBoundingClientRect().width ?? 0;
      if (width > 0) setMeasuredSize(Math.round(width));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  });

  const effectiveSize = () => props.size ?? measuredSize();
  const tier = () => expressionSizeTier(effectiveSize());
  const eyes = () => scallopLogoEyes(tier());
  const className = () => ["app-logo", props.class].filter(Boolean).join(" ");

  return (
    <svg
      ref={element}
      class={className()}
      data-animation={props.animation ?? "none"}
      data-interactive={props.interactive ? "true" : undefined}
      data-variant={props.variant}
      data-size-tier={String(tier())}
      width={props.size}
      height={props.size}
      viewBox={SCALLOP_LOGO_VIEW_BOX}
      fill="none"
      aria-hidden={props.interactive ? undefined : "true"}
      aria-label={props.interactive ? `${BRAND_NAME} logo` : undefined}
      role={props.interactive ? "img" : undefined}
      tabindex={props.interactive ? 0 : undefined}
    >
      <path class="app-logo-body" d={SCALLOP_LOGO_PATH} />
      {eyes().map((eye) => (
        <rect
          class="app-logo-eye"
          x={eye.x}
          y={eye.y}
          width={eye.width}
          height={eye.height}
          rx={eye.rx}
          transform={eye.transform}
        />
      ))}
    </svg>
  );
}
