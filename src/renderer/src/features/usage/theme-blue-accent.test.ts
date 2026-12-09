import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const darkTokensCss = readFileSync(resolve(ROOT, "packages/brand/src/tokens.css"), "utf8");
const lightTokensCss = readFileSync(resolve(ROOT, "packages/brand/src/tokens-light.css"), "utf8");
const iconSvg = readFileSync(resolve(ROOT, "build/icon.svg"), "utf8");
const marketplaceCss = readFileSync(resolve(ROOT, "packages/ui/src/features/marketplace/marketplace.css"), "utf8");
const routineCalendarCss = readFileSync(
  resolve(ROOT, "packages/ui/src/features/conversation/styles/routine-calendar.css"),
  "utf8",
);

function parseCustomProperties(css: string): Map<string, string> {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//gu, "");
  const map = new Map<string, string>();
  const matches = withoutComments.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/giu);
  for (const match of matches) {
    const name = match[1]?.trim();
    const value = match[2]?.trim().toLowerCase();
    if (name && value) {
      map.set(name, value);
    }
  }
  return map;
}

function relativeLuminance(hex: string): number {
  const normalized = hex.replace(/^#/u, "").toLowerCase();
  if (!/^[0-9a-f]{6}$/u.test(normalized)) {
    throw new Error(`Expected 6-digit hex color, received: ${hex}`);
  }
  const channels = [0, 2, 4].map((offset) => {
    const srgb = Number.parseInt(normalized.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const r = channels[0] ?? 0;
  const g = channels[1] ?? 0;
  const b = channels[2] ?? 0;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function requireToken(tokens: Map<string, string>, name: string): string {
  const value = tokens.get(name);
  if (!value) throw new Error(`Missing expected CSS token: ${name}`);
  return value;
}

describe("THEME-1 8-step Baby Blue accent palette and monochrome skeleton guard", () => {
  const darkTokens = parseCustomProperties(darkTokensCss);
  const lightTokens = parseCustomProperties(lightTokensCss);

  it("preserves the monochrome light and dark surface skeletons untouched", () => {
    // Light skeleton
    expect(lightTokens.get("--crewbot-bg-canvas")).toBe("#ffffff");
    expect(lightTokens.get("--crewbot-bg-sidebar")).toBe("#fafafa");
    expect(lightTokens.get("--crewbot-bg-card")).toBe("#ffffff");
    expect(lightTokens.get("--crewbot-border")).toBe("#e5e5e5");
    expect(lightTokens.get("--crewbot-text-primary")).toBe("#191919");
    expect(lightTokens.get("--crewbot-text-secondary")).toBe("#666666");
    expect(lightTokens.get("--crewbot-primary-btn-bg")).toBe("#191919");
    expect(lightTokens.get("--crewbot-primary-btn-fg")).toBe("#ffffff");

    // Dark skeleton
    expect(darkTokens.get("--crewbot-bg-canvas")).toBe("#191919");
    expect(darkTokens.get("--crewbot-bg-sidebar")).toBe("#1f1f1f");
    expect(darkTokens.get("--crewbot-bg-card")).toBe("#202020");
    expect(darkTokens.get("--crewbot-border")).toBe("#2a2a2a");
    expect(darkTokens.get("--crewbot-text-primary")).toBe("#efefef");
    expect(darkTokens.get("--crewbot-primary-btn-bg")).toBe("#efefef");
    expect(darkTokens.get("--crewbot-primary-btn-fg")).toBe("#191919");
  });

  it("removes all legacy terracotta and purple brand hexes from tokens.css and tokens-light.css", () => {
    const combinedLower = `${darkTokensCss}\n${lightTokensCss}`.toLowerCase();
    const removedLegacyHexes = [
      "#8f62ff",
      "#b5532f",
      "#e08a67",
      "#c2603b",
      "#8e3a1c",
      "#d25f25",
      "#e3a07f",
      "#f2d3c3",
      "#b9643f",
      "#eba284",
      "#d6adf2",
      "#ec4899",
    ];
    for (const hex of removedLegacyHexes) {
      expect(combinedLower, `Legacy hex ${hex} must not appear in tokens.css or tokens-light.css`).not.toContain(hex);
    }
  });

  it("lands all 8 reference blues with #8fd9fb Baby Blue as the primary accent and brand mark", () => {
    const combinedLower = `${darkTokensCss}\n${lightTokensCss}`.toLowerCase();
    const eightReferenceBlues = [
      "#d8ebf2", // #1 ICE BLUE
      "#b4cde6", // #2 MISTY BLUE
      "#b3ebf2", // #3 PASTEL BLUE
      "#8fd9fb", // #4 BABY BLUE (primary accent)
      "#87ceeb", // #5 SKY BLUE
      "#90d5ff", // #6 LIGHT BLUE
      "#00f0ff", // #7 ELECTRIC BLUE (dark heatmap peak L4)
      "#6495ed", // #8 CORNFLOWER
    ];
    for (const hex of eightReferenceBlues) {
      expect(combinedLower, `Reference blue ${hex} must be declared in tokens.css or tokens-light.css`).toContain(hex);
    }

    // Baby Blue primary accent anchors (dark & light)
    expect(darkTokens.get("--crewbot-accent")).toBe("#8fd9fb");
    expect(darkTokens.get("--crewbot-chart-usage-1")).toBe("#8fd9fb");
    expect(darkTokens.get("--crewbot-chart-usage-bar")).toBe("#8fd9fb");
    expect(darkTokens.get("--crewbot-brand-mark-fill")).toBe("#8fd9fb");
    expect(darkTokens.get("--crewbot-brand-mark-eye")).toBe("#191919");
    expect(darkTokens.get("--crewbot-logo-production")).toBe("#8fd9fb");
    expect(darkTokens.get("--crewbot-logo-eye")).toBe("#191919");

    expect(lightTokens.get("--crewbot-chart-usage-1")).toBe("#8fd9fb");
    expect(lightTokens.get("--crewbot-chart-usage-bar")).toBe("#8fd9fb");
    expect(lightTokens.get("--crewbot-brand-mark-fill")).toBe("#8fd9fb");
    expect(lightTokens.get("--crewbot-brand-mark-eye")).toBe("#191919");

    // 4-step usage stack & heat scales
    expect(darkTokens.get("--crewbot-chart-usage-2")).toBe("#6495ed");
    expect(darkTokens.get("--crewbot-chart-usage-3")).toBe("#b3ebf2");
    expect(darkTokens.get("--crewbot-chart-usage-4")).toBe("#b4cde6");
    expect(darkTokens.get("--crewbot-chart-heat-3")).toBe("#87ceeb");
    expect(darkTokens.get("--crewbot-chart-heat-4")).toBe("#00f0ff");

    expect(lightTokens.get("--crewbot-chart-heat-1")).toBe("#d8ebf2");
    expect(lightTokens.get("--crewbot-chart-heat-2")).toBe("#8fd9fb");
    expect(lightTokens.get("--crewbot-chart-heat-3")).toBe("#87ceeb");
    expect(lightTokens.get("--crewbot-chart-heat-4")).toBe("#6495ed");
    expect(darkTokens.get("--school-sky")).toBe("#d8ebf2");
    expect(darkTokens.get("--school-sky-ink")).toBe("#191919");
  });

  it("satisfies WCAG AA/AAA contrast ratios for brand mark, light text accents, dark chart accents, and user avatar", () => {
    const markFill = requireToken(darkTokens, "--crewbot-brand-mark-fill");
    const markEye = requireToken(darkTokens, "--crewbot-brand-mark-eye");
    expect(contrastRatio(markEye, markFill)).toBeGreaterThanOrEqual(10.0);

    const lightInfoFg = requireToken(lightTokens, "--crewbot-info-fg");
    const lightInfoBg = requireToken(lightTokens, "--crewbot-info-bg");
    expect(contrastRatio(lightInfoFg, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightInfoFg, lightInfoBg)).toBeGreaterThanOrEqual(4.5);

    const darkCardBg = requireToken(darkTokens, "--crewbot-bg-card");
    expect(contrastRatio(requireToken(darkTokens, "--crewbot-info-fg"), darkCardBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(requireToken(darkTokens, "--crewbot-chart-usage-1"), darkCardBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(requireToken(darkTokens, "--crewbot-chart-usage-2"), darkCardBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(requireToken(darkTokens, "--crewbot-chart-heat-4"), darkCardBg)).toBeGreaterThanOrEqual(4.5);

    const avatarUser = requireToken(darkTokens, "--crewbot-avatar-user");
    expect(contrastRatio("#ffffff", avatarUser)).toBeGreaterThanOrEqual(4.5);
  });

  it("ships Baby Blue build/icon.svg with #191919 eyes and uses readable text tokens in marketplace & calendar CSS", () => {
    expect(iconSvg).toContain('fill="#8fd9fb"');
    expect(iconSvg).toContain('fill="#191919"');
    expect(iconSvg.toLowerCase()).not.toContain("#8f62ff");

    expect(marketplaceCss).toMatch(
      /\.marketplace-rank-num\[data-top="true"\]\s*\{\s*color:\s*var\(--crewbot-info-fg\);/u,
    );
    expect(routineCalendarCss).toMatch(/\.routine-day-now\s*\{[^}]*color:\s*var\(--crewbot-info-fg\);/u);
    expect(routineCalendarCss).toMatch(/\.routine-today-now-label\s*\{[^}]*color:\s*var\(--crewbot-info-fg\);/u);
    expect(routineCalendarCss).toMatch(
      /\.routine-today-pin\.ui-button\s*\{[^}]*color:\s*var\(--crewbot-text-primary\);/u,
    );
  });
});
