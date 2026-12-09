import type { AppThemePalette } from "@crewbot/contracts/app-appearance";

/** `color-mix` of one palette color into transparency, as the base palettes use translucent ink. */
function clear(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

function mix(color: string, other: string, percent: number): string {
  return `color-mix(in srgb, ${color}, ${other} ${percent}%)`;
}

/**
 * The tokens that a palette sets, over the light or dark palette that its scheme names. A palette
 * gives twelve colors; the other tokens of each family come from them, as the base palettes make
 * their hover, soft and strong steps from one color. Tokens not listed here keep the base value:
 * illustrations, provider logos, charts and the file colors stay as they are in each scheme.
 *
 * Cards, sheets and controls are a step above the canvas: lighter than it in both base palettes. A
 * dark palette gives that step as `surface`. A light theme has no color lighter than its background
 * (Catppuccin Latte's `surface` is darker), so a light palette makes the step from its canvas and
 * white, as the base light palette is white over a grey canvas, and uses `surface` for the tab bar.
 */
function paletteTokens({ scheme, colors }: AppThemePalette): Record<string, string> {
  const raised = scheme === "light" ? mix(colors.canvas, "#ffffff", 70) : colors.surface;
  const tabsBar = scheme === "light" ? mix(colors.canvas, colors.surface, 30) : colors.surface;
  return {
    "--crewbot-bg-canvas": colors.canvas,
    "--crewbot-bg-canvas-clear": clear(colors.canvas, 0),
    "--crewbot-bg-frame": colors.frame,
    "--crewbot-bg-sidebar": colors.sidebar,
    "--crewbot-bg-native-sidebar": colors.sidebar,
    "--crewbot-bg-sheet": raised,
    "--crewbot-bg-sheet-inset": colors.frame,
    "--crewbot-bg-grouped": raised,
    "--crewbot-bg-surface": raised,
    "--crewbot-bg-surface-raised": mix(raised, colors.text, 3),
    "--crewbot-bg-control": raised,
    "--crewbot-bg-control-hover": mix(raised, colors.text, 4),
    "--crewbot-bg-control-active": mix(raised, colors.text, 8),
    "--crewbot-tabs-bar-bg": tabsBar,
    "--crewbot-tabs-pill-bg": scheme === "light" ? raised : mix(colors.surface, colors.text, 8),
    "--crewbot-marketplace-detail-bg": colors.frame,
    "--crewbot-bg-overlay": raised,
    "--crewbot-scroll-edge-overlay": clear(colors.canvas, 72),

    "--crewbot-border": clear(colors.border, 35),
    "--crewbot-border-strong": clear(colors.border, 50),
    "--crewbot-border-grouped": colors.border,
    "--crewbot-dialog-ring": clear(colors.border, 70),
    "--crewbot-image-outline": clear(colors.border, 60),
    "--crewbot-hover": clear(colors.text, 5),

    "--crewbot-text-primary": colors.text,
    "--crewbot-text-secondary": mix(colors.text, colors.textMuted, 25),
    "--crewbot-text-muted": colors.textMuted,
    "--crewbot-text-dim": mix(colors.textMuted, colors.canvas, 30),
    "--crewbot-text-placeholder": colors.textMuted,
    "--crewbot-text-readable": colors.textMuted,
    "--crewbot-text-grouped-secondary": colors.textMuted,
    "--crewbot-settings-text-muted": colors.textMuted,

    // The inverted element (the default button, a checked switch, the user's bubble) is the text
    // color on the canvas, as it is in both base palettes.
    "--crewbot-primary-btn-bg": colors.text,
    "--crewbot-primary-btn-fg": colors.canvas,
    "--crewbot-surface-light": colors.text,
    "--crewbot-text-on-light": colors.canvas,
    "--crewbot-text-muted-on-light": clear(colors.canvas, 64),
    "--crewbot-text-dim-on-light": clear(colors.canvas, 40),
    "--crewbot-border-on-light": clear(colors.canvas, 16),

    "--crewbot-accent": colors.accent,
    "--crewbot-accent-text": colors.text,
    "--crewbot-accent-soft": clear(colors.text, 8),
    "--crewbot-accent-strong": clear(colors.text, 16),
    "--crewbot-text-on-accent": colors.accentForeground,

    "--crewbot-success": colors.success,
    "--crewbot-success-text": colors.success,
    "--crewbot-success-soft": clear(colors.success, 14),
    "--crewbot-success-wash": clear(colors.success, 6),
    "--crewbot-warning": colors.warning,
    "--crewbot-warning-text": colors.warning,
    "--crewbot-warning-soft": clear(colors.warning, 14),
    "--crewbot-danger": colors.danger,
    "--crewbot-danger-fill": colors.danger,
    "--crewbot-danger-hover": mix(colors.danger, colors.text, 15),
    "--crewbot-danger-text": colors.danger,
    "--crewbot-danger-soft": clear(colors.danger, 14),
    "--crewbot-danger-soft-hover": clear(colors.danger, 22),
    "--crewbot-danger-focus": clear(colors.danger, 36),
    "--crewbot-danger-border": clear(colors.danger, 45),
  };
}

let applied: string[] = [];

/**
 * Sets the palette tokens on the root element, or removes them for null. Inline properties on the
 * root win over `tokens.css` and `tokens-light.css`, so the base palette shows again once they go.
 * The preload let only hex colors through, so each value is a color or a `color-mix` of colors.
 */
export function applyThemePalette(palette: AppThemePalette | null): void {
  const style = document.documentElement.style;
  for (const name of applied) style.removeProperty(name);
  applied = [];
  if (palette === null) return;
  for (const [name, value] of Object.entries(paletteTokens(palette))) {
    style.setProperty(name, value);
    applied.push(name);
  }
}
