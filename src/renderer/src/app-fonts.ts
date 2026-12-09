import type { AppAppearancePreference, AppFontFamily } from "@crewbot/contracts/app-appearance";
import { type Accessor, createSignal, onSettled } from "solid-js";
import { appPort } from "./app-port";

/** A font name in quotes, as a CSS font list needs it. The preload let no quote or backslash through. */
function quotedFontFamily(font: AppFontFamily): string {
  return `"${font}"`;
}

/**
 * Default Latin UI fonts placed ahead of a Chinese interface font so ASCII letters and digits render
 * with proportional metrics instead of the half-width monospaced Latin glyphs bundled in legacy CJK
 * fonts (such as SimHei / 黑体, SimSun / 宋体, FangSong, KaiTi). Because Inter Variable and Segoe UI
 * contain no Han ideographs, Chinese characters still fall straight through to the user's chosen font.
 */
const DEFAULT_LATIN_INTERFACE_FONTS = '"Inter Variable", "Segoe UI"';

/** Matches any Han (CJK Unified Ideograph) character in a localized font name such as "黑体" or "微软雅黑". */
const HAN_SCRIPT_PATTERN = /\p{Script=Han}/u;

/**
 * Known Chinese font families whose PostScript/English names contain only ASCII characters.
 * Matched case-insensitively as an exact name or as a token prefix followed by space, `-`, or `_`
 * (covering variants such as `SimSun-ExtB`, `FangSong_GB2312`, `DengXian Light`, `Microsoft YaHei UI`,
 * `PingFang SC`, `Noto Sans SC`, `Source Han Sans CN`).
 */
const KNOWN_CHINESE_FONT_PREFIXES = [
  "simhei",
  "simsun",
  "nsimsun",
  "fangsong",
  "kaiti",
  "dengxian",
  "youyuan",
  "lisu",
  "microsoft yahei",
  "microsoft jhenghei",
  "mingliu",
  "pmingliu",
  "dfkai-sb",
  "pingfang",
  "stheiti",
  "stsong",
  "stkaiti",
  "stfangsong",
  "stxihei",
  "stzhongsong",
  "hiragino sans gb",
  "songti",
  "heiti",
  "yuanti",
  "baoli",
  "lantinghei",
  "libian",
  "wawati",
  "xingkai",
  "weibei",
  "noto sans sc",
  "noto sans tc",
  "noto sans cjk",
  "noto serif sc",
  "noto serif tc",
  "noto serif cjk",
  "source han sans",
  "source han serif",
  "lxgw wenkai",
  "harmonyos sans sc",
  "alibaba puhuiti",
] as const;

/**
 * Returns true when `font` is a Chinese font family according to two rules:
 * 1. The family name contains at least one Han character (e.g. "黑体", "宋体", "微软雅黑").
 * 2. Its trimmed lowercase name matches or starts with a known Romanized Chinese font family
 *    (followed by end-of-string, space, hyphen, or underscore), e.g. "SimHei", "SimSun-ExtB",
 *    "FangSong_GB2312", "KaiTi", "DengXian Light", "Microsoft YaHei UI", "PingFang SC".
 */
export function isChineseFontFamily(font: string): boolean {
  const trimmed = font.trim();
  if (!trimmed) return false;
  if (HAN_SCRIPT_PATTERN.test(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  return KNOWN_CHINESE_FONT_PREFIXES.some((prefix) => {
    if (lower === prefix) return true;
    if (!lower.startsWith(prefix)) return false;
    const boundary = lower[prefix.length];
    return boundary === " " || boundary === "-" || boundary === "_";
  });
}

/**
 * Builds the `--crewbot-font-sans` value for a chosen interface font.
 * - Chinese interface fonts get `"Inter Variable", "Segoe UI"` prepended so English and digits stay
 *   proportional while Chinese characters render in the user's chosen font.
 * - Latin/English interface fonts stay first in the stack as chosen.
 */
export function interfaceFontStack(font: AppFontFamily): string {
  const quoted = quotedFontFamily(font);
  return isChineseFontFamily(font)
    ? `${DEFAULT_LATIN_INTERFACE_FONTS}, ${quoted}, var(--crewbot-font-sans-default)`
    : `${quoted}, var(--crewbot-font-sans-default)`;
}

/**
 * Puts the chosen interface font and code font before the default fonts on the root element, or
 * removes them for null. Chinese interface fonts receive default Latin UI fonts ahead of them so
 * English glyphs do not fall back to half-width monospace faces inside CJK system fonts.
 */
export function applyAppFonts(preference: Pick<AppAppearancePreference, "interfaceFont" | "codeFont">): void {
  const root = document.documentElement;
  if (preference.interfaceFont === null) {
    root.style.removeProperty("--crewbot-font-sans");
  } else {
    root.style.setProperty("--crewbot-font-sans", interfaceFontStack(preference.interfaceFont));
  }

  if (preference.codeFont === null) {
    root.style.removeProperty("--crewbot-font-mono");
  } else {
    root.style.setProperty(
      "--crewbot-font-mono",
      `${quotedFontFamily(preference.codeFont)}, var(--crewbot-font-mono-default)`,
    );
  }
}

/**
 * The fonts of this computer, for the font choices in Settings. Empty until main answers, and when
 * the list does not load: then the choices show only the default and the saved font.
 */
export function useInstalledFonts(): Accessor<readonly AppFontFamily[]> {
  const [fonts, setFonts] = createSignal<readonly AppFontFamily[]>([]);
  onSettled(() => {
    void appPort()
      .listInstalledFonts()
      .then((next) => setFonts(() => next))
      .catch(() => undefined);
  });
  return fonts;
}
