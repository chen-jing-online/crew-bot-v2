import { STICK_LOGO_VIEW_BOX } from "@crewbot/brand/stick-logo-shape";
import type { JSX } from "@solidjs/web";
import { cx } from "./utils";

export interface ServerPlushLogoProps {
  /** The server ID. Kept for the callers; every server without a logo shows the same mark. */
  seed: string;
  class?: string;
}

/**
 * The mark a server shows when it has no logo of its own: minimal frameless interlocked rings (#6)
 * drawn in `currentColor`.
 */
export function ServerPlushLogo(props: ServerPlushLogoProps): JSX.Element {
  return (
    <svg
      class={cx("ui-server-plush-logo", props.class)}
      viewBox={STICK_LOGO_VIEW_BOX}
      fill="none"
      aria-hidden="true"
      data-server={props.seed}
    >
      <circle cx="19.5" cy="24" r="7.5" stroke="currentColor" stroke-width="3.8" />
      <path d="M28.5 16.5 a7.5 7.5 0 1 1 -6.4 11.6" stroke="currentColor" stroke-width="3.8" stroke-linecap="round" />
    </svg>
  );
}
