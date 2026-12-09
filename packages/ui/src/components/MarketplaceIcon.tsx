import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";

export interface MarketplaceIconProps extends Omit<Partial<JSX.SvgSVGAttributes<SVGSVGElement>>, `data-${string}`> {
  key?: string | number | undefined;
  class?: string | undefined;
  size?: string | number | undefined;
  color?: string | undefined;
  strokeWidth?: string | number | undefined;
  absoluteStrokeWidth?: boolean | undefined;
}

/**
 * Custom 24×24 geometric linear icon for Marketplace: three rounded squares representing installed
 * modules paired with a 45°-rotated diamond tile in the upper-right corner. Carries the `lucide`
 * class so stroke width inherits `--crewbot-icon-stroke` and `--crewbot-icon-stroke-lg`.
 */
export function MarketplaceIcon(props: MarketplaceIconProps) {
  const rest = omit(props, "size", "color", "strokeWidth", "absoluteStrokeWidth", "class", "key");
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={props.size ?? 24}
      height={props.size ?? 24}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={props.strokeWidth ?? 2}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      class={props.class ? `lucide lucide-marketplace ${props.class}` : "lucide lucide-marketplace"}
      {...rest}
    >
      <rect x="3" y="3" width="7" height="7" rx="2" />
      <rect x="3" y="14" width="7" height="7" rx="2" />
      <rect x="14" y="14" width="7" height="7" rx="2" />
      <rect x="14.75" y="3.75" width="5.5" height="5.5" rx="1.25" transform="rotate(45 17.5 6.5)" />
    </svg>
  );
}
