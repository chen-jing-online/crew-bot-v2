/**
 * Generates all crew bot brand icons from the floating scallop master geometry (#06):
 *
 * - Default production mark `#8fd9fb` (Baby Blue) with `#191919` tilted-capsule eyes (11.29:1 AAA).
 * - `dev` (`#8fd9fb` + `D` badge) and `preview` (`#8fd9fb` + `P` badge) variants.
 * - Optical eye scaling (`1.15x` for `< 32px`, `1.0x` for `>= 32px`).
 * - Multi-size `.ico` (`256/128/64/48/32/24/16`), macOS `.icns`, `*-macos-safe-area.png` (`880/1024`),
 *   18 `build/logo-colors/*` PNGs, renderer assets, macOS tray template, and minimal DMG backgrounds.
 *
 * Run with `bun scripts/generate-brand-icons.ts`.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { SCALLOP_LOGO_PATH, SCALLOP_LOGO_VIEW_BOX, scallopLogoEyes } from "@crewbot/brand/scallop-logo-shape";
import { APP_LOGO_COLOR_HEX, type AppLogoColor } from "@crewbot/contracts/app-logo-color";
import { createCrewBotLogger } from "@crewbot/logging";
import sharp from "sharp";

const ROOT = resolve(import.meta.dirname, "..");
const logger = createCrewBotLogger("generate-brand-icons");

const MACOS_SAFE_SHARE = 880 / 1024;
const ICON_PNG_SIZE = 1600;
const ICO_SIZES = [256, 128, 64, 48, 32, 24, 16] as const;

type NonDefaultLogoColor = Exclude<AppLogoColor, "lavender">;

const LOGO_COLORS: readonly NonDefaultLogoColor[] = [
  "beige",
  "blue",
  "gold",
  "gray",
  "green",
  "pink",
  "rose",
  "terracotta",
  "white",
];

interface ScallopPalette {
  fill: string;
  eye: string;
  badge?: "D" | "P";
}

const VARIANT_PALETTES = {
  production: {
    fill: "#8fd9fb",
    eye: "#191919",
  },
  dev: {
    fill: "#8fd9fb",
    eye: "#191919",
    badge: "D",
  },
  preview: {
    fill: "#8fd9fb",
    eye: "#191919",
    badge: "P",
  },
} as const satisfies Record<"production" | "dev" | "preview", ScallopPalette>;

function logoColorPalette(color: NonDefaultLogoColor): ScallopPalette {
  const fill = APP_LOGO_COLOR_HEX[color];
  switch (color) {
    case "white":
    case "beige":
    case "gray":
    case "pink":
    case "gold":
      return { fill, eye: "#191919" };
    case "blue":
    case "green":
    case "rose":
    case "terracotta":
      return { fill, eye: "#fafafa" };
  }
}

function badgeMarkup(badge: "D" | "P" | undefined): string {
  if (badge === "D") {
    return [
      '<rect x="31.5" y="31.5" width="12.5" height="12.5" rx="3.5" fill="#f1c27d" stroke="#191919" stroke-width="1.2"/>',
      '<path d="M35.5 34.6 h2.1 a3.15 3.15 0 0 1 0 6.3 h-2.1 Z" fill="none" stroke="#191919" stroke-width="1.65" stroke-linejoin="round"/>',
    ].join("");
  }
  if (badge === "P") {
    return [
      '<rect x="31.5" y="31.5" width="12.5" height="12.5" rx="3.5" fill="#6aabf1" stroke="#191919" stroke-width="1.2"/>',
      '<path d="M35.7 41.1 V34.6 h2.4 a2 2 0 0 1 0 3.9 h-2.4" fill="none" stroke="#191919" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>',
    ].join("");
  }
  return "";
}

function scallopContent(palette: ScallopPalette, pixels: number): string {
  const eyes = scallopLogoEyes(pixels);
  return [
    `<path d="${SCALLOP_LOGO_PATH}" fill="${palette.fill}"/>`,
    ...eyes.map(
      (eye) =>
        `<rect x="${eye.x}" y="${eye.y}" width="${eye.width}" height="${eye.height}" rx="${eye.rx}" fill="${palette.eye}" transform="${eye.transform}"/>`,
    ),
    badgeMarkup(palette.badge),
  ].join("");
}

function iconSvg(pixels: number, palette: ScallopPalette, safeShare = 1): string {
  const inner = scallopContent(palette, pixels);
  if (safeShare === 1) {
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${pixels}" height="${pixels}" viewBox="${SCALLOP_LOGO_VIEW_BOX}">`,
      inner,
      "</svg>",
    ].join("");
  }
  const size = pixels * safeShare;
  const offset = (pixels - size) / 2;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pixels}" height="${pixels}" viewBox="0 0 ${pixels} ${pixels}">`,
    `<svg x="${offset}" y="${offset}" width="${size}" height="${size}" viewBox="2.5 2.7 43 43">`,
    inner,
    "</svg></svg>",
  ].join("");
}

function traySvg(pixels: number): string {
  const eyes = scallopLogoEyes(true);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pixels}" height="${pixels}" viewBox="2 2 44 44">`,
    "<defs>",
    '<mask id="tray-eye-mask">',
    '<rect x="0" y="0" width="48" height="48" fill="#ffffff"/>',
    ...eyes.map(
      (eye) =>
        `<rect x="${eye.x}" y="${eye.y}" width="${eye.width}" height="${eye.height}" rx="${eye.rx}" fill="#000000" transform="${eye.transform}"/>`,
    ),
    "</mask>",
    "</defs>",
    `<path d="${SCALLOP_LOGO_PATH}" fill="#000000" mask="url(#tray-eye-mask)"/>`,
    "</svg>",
  ].join("");
}

function dmgBackgroundSvg(scale: 1 | 2): string {
  const width = 680 * scale;
  const height = 506 * scale;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 680 506">`,
    '<rect width="680" height="506" fill="#191919"/>',
    '<g opacity="0.65" fill="none" stroke="#8fd9fb" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">',
    '<path d="M296 220 H382"/>',
    '<path d="M370 208 L384 220 L370 232"/>',
    "</g>",
    "</svg>",
  ].join("");
}

function pngFromSvg(svg: string): Promise<Buffer> {
  return sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
}

async function icoFromPalette(sizes: readonly number[], palette: ScallopPalette): Promise<Buffer> {
  const images = await Promise.all(sizes.map((size) => pngFromSvg(iconSvg(size, palette))));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, index) => {
    const image = images[index];
    if (!image) return;
    const entry = 6 + 16 * index;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(image.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += image.length;
  });
  return Buffer.concat([header, ...images]);
}

async function icnsFromPalette(palette: ScallopPalette): Promise<Buffer> {
  const entries: readonly [string, number][] = [
    ["icp4", 16],
    ["icp5", 32],
    ["icp6", 64],
    ["ic07", 128],
    ["ic08", 256],
    ["ic09", 512],
    ["ic10", 1024],
    ["ic11", 32],
    ["ic12", 64],
    ["ic13", 256],
    ["ic14", 512],
  ];
  const chunks: Buffer[] = [];
  for (const [type, size] of entries) {
    const image = await pngFromSvg(iconSvg(size, palette, MACOS_SAFE_SHARE));
    const head = Buffer.alloc(8);
    head.write(type, 0, "latin1");
    head.writeUInt32BE(image.length + 8, 4);
    chunks.push(head, image);
  }
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(8);
  head.write("icns", 0, "latin1");
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

async function writeAsset(relativePath: string, contents: Buffer | string): Promise<void> {
  const path = join(ROOT, relativePath);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents);
  logger.info(`Wrote ${relativePath}`);
}

await writeAsset("build/icon.svg", `${iconSvg(1024, VARIANT_PALETTES.production)}\n`);

for (const variant of ["production", "dev", "preview"] as const) {
  const palette = VARIANT_PALETTES[variant];
  const mainPng = await pngFromSvg(iconSvg(ICON_PNG_SIZE, palette));
  const macosPng = await pngFromSvg(iconSvg(ICON_PNG_SIZE, palette, MACOS_SAFE_SHARE));
  const icoBuffer = await icoFromPalette(ICO_SIZES, palette);

  await writeAsset(`build/icon-${variant}.png`, mainPng);
  await writeAsset(`build/icon-${variant}-macos-safe-area.png`, macosPng);
  await writeAsset(`build/icon-${variant}.ico`, icoBuffer);
  await writeAsset(`src/renderer/src/assets/crewbot-logo-${variant}.png`, mainPng);

  if (variant === "production") {
    await writeAsset("build/icon.ico", icoBuffer);
    await writeAsset("build/icon-production.icns", await icnsFromPalette(palette));
  }
}

for (const color of LOGO_COLORS) {
  const palette = logoColorPalette(color);
  await writeAsset(`build/logo-colors/icon-${color}.png`, await pngFromSvg(iconSvg(ICON_PNG_SIZE, palette)));
  await writeAsset(
    `build/logo-colors/icon-${color}-macos-safe-area.png`,
    await pngFromSvg(iconSvg(ICON_PNG_SIZE, palette, MACOS_SAFE_SHARE)),
  );
}

await writeAsset("build/macos/tray/tray-template.svg", `${traySvg(18)}\n`);
await writeAsset("build/macos/tray/trayTemplate.png", await pngFromSvg(traySvg(18)));
await writeAsset("build/macos/tray/trayTemplate@2x.png", await pngFromSvg(traySvg(36)));

await writeAsset("build/dmg-background.png", await pngFromSvg(dmgBackgroundSvg(1)));
await writeAsset("build/dmg-background@2x.png", await pngFromSvg(dmgBackgroundSvg(2)));
