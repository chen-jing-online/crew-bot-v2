/**
 * Draws every crewbot icon from the stick figure renderer, so the icons are the same brush strokes
 * as the avatars: the guitarist at rest, filled outlines only.
 *
 * - App icons (dev, preview and production are one icon): a white rounded tile with the figure in
 *   near-black. From 48px up the brush is 2.4 wide and the figure is the area "9 13 84 84" of its box;
 *   at 16, 24 and 32px the brush is 5 wide, steadier, and the area is "11 15 80 80".
 * - The macOS images put the tile on the macOS icon grid (824 of 1024 pixels).
 * - The macOS menu bar template: plain black on transparent, the small brush.
 * - The in-app logo (`packages/brand/src/stick-logo-shape.ts`): the paths only, filled with
 *   `currentColor` by `AppLogo`.
 * - The wordmark (`packages/brand/src/wordmark-shape.ts`): "crewbot" in single brush strokes.
 *
 * Every file keeps the size and format it had. The ICO and ICNS files hold PNG images.
 *
 * Run with `bun scripts/generate-stick-icons.ts`.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createCrewBotLogger } from "@crewbot/logging";
import { brushPath } from "@crewbot/ui/features/agents/stick/stick-brush";
import { STICK_FIGURES } from "@crewbot/ui/features/agents/stick/stick-figures";
import { poseAt, renderFigure, type StickPathItem } from "@crewbot/ui/features/agents/stick/stick-pose";
import sharp from "sharp";

const ROOT = resolve(import.meta.dirname, "..");
const logger = createCrewBotLogger("generate-stick-icons");

const TILE_COLOR = "#FFFFFF";
const INK = "#0E0E10";
/** The corner of the tile, in a 1024 square. */
const TILE_CORNER = 225 / 1024;
/** How much of the tile the figure's area fills. */
const CONTENT_SHARE = 0.86;
/** The macOS icon grid: the tile is 824 of 1024 pixels. */
const MACOS_TILE_SHARE = 824 / 1024;

const LARGE = { width: 2.4, size: 1024, viewBox: [9, 13, 84, 84] } as const;
const SMALL = { width: 5, size: 16, viewBox: [11, 15, 80, 80] } as const;
type Style = typeof LARGE | typeof SMALL;

const figure = STICK_FIGURES.find((candidate) => candidate.id === "guitarist");
if (!figure) throw new Error("The guitarist figure is missing.");
const restStrokes = poseAt(figure, null, 0);

function figurePaths(style: Style): StickPathItem[] {
  return renderFigure(restStrokes, { seed: figure?.seed ?? 0, size: style.size, width: style.width });
}

function pathElements(paths: readonly StickPathItem[], fill: string): string {
  return paths
    .map((path) => `<path d="${path.d}" fill="${fill}"${path.op < 1 ? ` opacity="${path.op}"` : ""}/>`)
    .join("");
}

/** The tile with the figure, as an SVG of `pixels` square. `tileShare` places the tile on the macOS grid. */
function tileSvg(pixels: number, style: Style, tileShare = 1): string {
  const tile = pixels * tileShare;
  const tileOffset = (pixels - tile) / 2;
  const content = tile * CONTENT_SHARE;
  const contentOffset = tileOffset + (tile - content) / 2;
  const corner = tile * TILE_CORNER;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pixels}" height="${pixels}" viewBox="0 0 ${pixels} ${pixels}">`,
    `<rect x="${tileOffset}" y="${tileOffset}" width="${tile}" height="${tile}" rx="${corner}" fill="${TILE_COLOR}"/>`,
    `<svg x="${contentOffset}" y="${contentOffset}" width="${content}" height="${content}" viewBox="${style.viewBox.join(" ")}">`,
    pathElements(figurePaths(style), INK),
    "</svg></svg>",
  ].join("");
}

/** The figure alone in black on transparent, for the macOS menu bar template. */
function traySvg(pixels: number): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pixels}" height="${pixels}" viewBox="${SMALL.viewBox.join(" ")}">`,
    pathElements(figurePaths(SMALL), "#000000"),
    "</svg>",
  ].join("");
}

function png(svg: string): Promise<Buffer> {
  return sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
}

function styleFor(pixels: number): Style {
  return pixels < 48 ? SMALL : LARGE;
}

async function iconPng(pixels: number, tileShare = 1): Promise<Buffer> {
  return png(tileSvg(pixels, styleFor(pixels), tileShare));
}

/** An ICO file of PNG images, largest first, as the earlier files were. */
async function ico(sizes: readonly number[]): Promise<Buffer> {
  const images = await Promise.all(sizes.map((size) => iconPng(size)));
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

/** An ICNS file of PNG images on the macOS grid. 16 and 32 pixel images use the small brush. */
async function icns(): Promise<Buffer> {
  const entries: [string, number][] = [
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
    const image = await iconPng(size, MACOS_TILE_SHARE);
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

/** "crewbot" in single strokes: x-height 50, ascender 80, descender 27, baseline at 0. */
const LETTERS: Record<string, { width: number; strokes: [number, number][][]; dots?: [number, number][] }> = {
  s: {
    width: 32,
    strokes: [
      [
        [30, -44],
        [22, -50],
        [10, -49],
        [3, -42],
        [7, -32],
        [25, -21],
        [30, -10],
        [24, -1],
        [10, 0],
        [2, -6],
      ],
    ],
  },
  t: {
    width: 26,
    strokes: [
      [
        [11, -74],
        [11, -10],
        [15, -1],
        [25, -3],
      ],
      [
        [2, -48],
        [24, -49],
      ],
    ],
  },
  i: {
    width: 10,
    strokes: [
      [
        [5, -50],
        [5, 0],
      ],
    ],
    dots: [[5, -69]],
  },
  c: {
    width: 34,
    strokes: [
      [
        [32, -42],
        [24, -50],
        [12, -49],
        [4, -38],
        [3, -20],
        [8, -6],
        [18, 0],
        [29, -3],
        [33, -9],
      ],
    ],
  },
  k: {
    width: 32,
    strokes: [
      [
        [4, -80],
        [4, 0],
      ],
      [
        [29, -50],
        [5, -22],
      ],
      [
        [13, -31],
        [31, 0],
      ],
    ],
  },
  a: {
    width: 38,
    strokes: [
      [
        [33, -38],
        [25, -50],
        [12, -49],
        [3, -36],
        [3, -14],
        [11, -1],
        [24, -1],
        [33, -14],
      ],
      [
        [33, -50],
        [33, -6],
        [37, 0],
      ],
    ],
  },
  g: {
    width: 38,
    strokes: [
      [
        [33, -38],
        [25, -50],
        [12, -49],
        [3, -36],
        [3, -16],
        [11, -3],
        [24, -3],
        [33, -16],
      ],
      [
        [33, -50],
        [33, 12],
        [27, 23],
        [14, 26],
        [4, 20],
      ],
    ],
  },
  e: {
    width: 36,
    strokes: [
      [
        [4, -24],
        [33, -26],
        [31, -40],
        [21, -50],
        [9, -48],
        [3, -36],
        [3, -16],
        [10, -3],
        [22, 0],
        [33, -6],
      ],
    ],
  },
  n: {
    width: 36,
    strokes: [
      [
        [4, -50],
        [4, 0],
      ],
      [
        [4, -33],
        [12, -47],
        [23, -50],
        [31, -43],
        [33, -29],
        [33, 0],
      ],
    ],
  },
};

const WORDMARK_TEXT = "crewbot";
const WORDMARK_GAP = 7;
/** The wordmark keeps the scale of the earlier one: the mark is 240 units, the name about four marks. */
const WORDMARK_SCALE = 2.2;
const WORDMARK_BRUSH = 6.2;

/** Multiplies every number in a path made of M, L and Z commands. */
function scalePath(d: string, scale: number): string {
  return d.replace(/-?\d+(?:\.\d+)?/g, (value) => (Number(value) * scale).toFixed(2));
}

function wordmark(): { d: string; width: number } {
  const parts: string[] = [];
  let x = 0;
  let strokeIndex = 0;
  for (const letter of WORDMARK_TEXT) {
    const shape = LETTERS[letter];
    if (!shape) throw new Error(`No letter shape for "${letter}".`);
    for (const stroke of shape.strokes) {
      // Drawn at the letter scale, where the brush wobble suits the stroke, then scaled up.
      const points = stroke.map(([px, py]): [number, number] => [x + px, py]);
      parts.push(
        scalePath(brushPath(points, WORDMARK_BRUSH, 4200 + strokeIndex * 31, { tin: 3, tout: 4 }), WORDMARK_SCALE),
      );
      strokeIndex += 1;
    }
    for (const [px, py] of shape.dots ?? []) {
      const cx = (x + px) * WORDMARK_SCALE;
      const cy = py * WORDMARK_SCALE;
      const r = (WORDMARK_BRUSH * WORDMARK_SCALE) / 1.6;
      parts.push(
        `M${(cx - r).toFixed(2)} ${cy.toFixed(2)}A${r} ${r} 0 1 0 ${(cx + r).toFixed(2)} ${cy.toFixed(2)}A${r} ${r} 0 1 0 ${(cx - r).toFixed(2)} ${cy.toFixed(2)}Z`,
      );
    }
    x += shape.width + WORDMARK_GAP;
  }
  return { d: parts.join(""), width: Math.round((x - WORDMARK_GAP) * WORDMARK_SCALE) };
}

async function write(relativePath: string, contents: Buffer | string): Promise<void> {
  const path = join(ROOT, relativePath);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents);
  logger.info(`Wrote ${relativePath}`);
}

const ICON_PNG_SIZE = 1600;
const ICO_SIZES = [256, 128, 64, 48, 32, 16] as const;
const LOGO_COLORS = ["beige", "blue", "gold", "gray", "green", "pink", "rose", "terracotta", "white"] as const;

const icon = await iconPng(ICON_PNG_SIZE);
const macosIcon = await iconPng(ICON_PNG_SIZE, MACOS_TILE_SHARE);
for (const variant of ["dev", "preview", "production"] as const) {
  await write(`build/icon-${variant}.png`, icon);
  await write(`build/icon-${variant}-macos-safe-area.png`, macosIcon);
  await write(`build/icon-${variant}.ico`, await ico(ICO_SIZES));
  await write(`src/renderer/src/assets/crewbot-logo-${variant}.png`, icon);
}
await write("build/icon.ico", await ico(ICO_SIZES));
await write("build/icon-production.icns", await icns());
await write("build/icon.svg", `${tileSvg(1024, LARGE)}\n`);
for (const color of LOGO_COLORS) {
  await write(`build/logo-colors/icon-${color}.png`, icon);
  await write(`build/logo-colors/icon-${color}-macos-safe-area.png`, macosIcon);
}
await write("build/macos/tray/trayTemplate.png", await png(traySvg(18)));
await write("build/macos/tray/trayTemplate@2x.png", await png(traySvg(36)));
await write("build/macos/tray/tray-template.svg", `${traySvg(18)}\n`);

const logoPaths = figurePaths(LARGE);
await write(
  "packages/brand/src/stick-logo-shape.ts",
  [
    "// Generated by scripts/generate-stick-icons.ts from the guitarist stick figure at rest. Do not edit by",
    "// hand: change the figure or the script, and run it again.",
    "",
    "/** The area of the figure's 100x100 box that the logo shows. */",
    `export const STICK_LOGO_VIEW_BOX = "${LARGE.viewBox.join(" ")}";`,
    "",
    "/** Each brush stroke of the logo as a filled outline. `opacity` is below 1 only for a fading stroke. */",
    `export const STICK_LOGO_PATHS: readonly { d: string; opacity: number }[] = ${JSON.stringify(
      logoPaths.map((path) => ({ d: path.d, opacity: path.op })),
      null,
      2,
    )};`,
    "",
  ].join("\n"),
);

const mark = wordmark();
await write(
  "packages/brand/src/wordmark-shape.ts",
  [
    "// The name in the crewbot logo as plain outlines, so a logo file looks the same everywhere. Generated by",
    "// scripts/generate-stick-icons.ts: each letter is one or two single brush strokes, drawn with the stick",
    "// figure brush. To change them, change the letter strokes in the script and run it again.",
    "",
    "/** The ink of the name is this wide, in the units of `APP_LOGO_SIZE`. */",
    `export const WORDMARK_WIDTH = ${mark.width};`,
    "",
    "/**",
    " * Each part as an SVG path `d`, with the ink starting at x = 0 and the baseline at y = 0. The name is",
    " * all in `light`; `medium` stays for the callers that draw two parts.",
    " */",
    "export const WORDMARK_PATHS = {",
    `  light: "${mark.d}",`,
    '  medium: "",',
    "} as const;",
    "",
  ].join("\n"),
);
