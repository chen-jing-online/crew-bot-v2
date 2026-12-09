import { AppLogo } from "@crewbot/brand";
import { BRAND_NAME, BRAND_PUBLIC_URLS } from "@crewbot/contracts/brand";
import { AGENT_TEMPLATE_CARD, type AgentTemplatePreview } from "@crewbot/contracts/ipc";
import { ExpressionAvatarSvg, expressionFaceForSeed } from "@crewbot/ui/features/agents/AgentAvatar";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { loadImage, loadSvg } from "../../avatar-canvas";

/*
 * The share card: the image social sites show for a shared agent link.
 *
 * Layout: a neutral rounded card frame on the left holding the 1:1 monochrome expression avatar (or
 * uploaded photo), and on the right the brand mark, name, role, instructions, and "Add to crew bot".
 */

const { width: WIDTH, height: HEIGHT } = AGENT_TEMPLATE_CARD;
const HERO = { x: 40, y: 40, size: 550, radius: 40 };
const AVATAR_SIZE = 300;
const COLUMN = { x: 650, width: 490 };
export const FONT = '"Inter Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

export async function renderAgentTemplateCard(preview: AgentTemplatePreview): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The share card cannot be drawn.");
  await Promise.all([document.fonts.load(`700 64px ${FONT}`), document.fonts.load(`500 26px ${FONT}`)]);

  const colors = themeColors();
  context.fillStyle = colors.canvas;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  drawHero(context, colors);
  await drawAvatar(context, preview, colors);
  await drawColumn(context, preview, colors);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The share card cannot be encoded.");
  return new Uint8Array(await blob.arrayBuffer());
}

interface ThemeColors {
  canvas: string;
  heroFill: string;
  heroBorder: string;
  primary: string;
  secondary: string;
  muted: string;
  logo: string;
  logoEye: string;
}

/** The app's tokens, read from the document so the card follows the brand if it changes. */
function themeColors(): ThemeColors {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => {
    const value = style.getPropertyValue(name).trim();
    if (!value) throw new Error(`The share card needs the ${name} token.`);
    return value;
  };
  return {
    canvas: token("--crewbot-bg-native-canvas"),
    heroFill: token("--crewbot-bg-field"),
    heroBorder: token("--crewbot-border"),
    primary: token("--crewbot-text-primary"),
    secondary: token("--crewbot-text-secondary"),
    muted: token("--crewbot-text-muted"),
    logo: token("--crewbot-logo-production"),
    logoEye: token("--crewbot-logo-production-eye"),
  };
}

/** Flat neutral hero tile on the canvas (no per-agent color glow). */
function drawHero(context: CanvasRenderingContext2D, colors: Pick<ThemeColors, "heroFill" | "heroBorder">): void {
  const { x, y, size, radius } = HERO;
  context.save();
  context.beginPath();
  context.roundRect(x, y, size, size, radius);
  context.fillStyle = colors.heroFill;
  context.fill();
  context.lineWidth = 2;
  context.strokeStyle = colors.heroBorder;
  context.stroke();
  context.restore();
}

async function drawAvatar(
  context: CanvasRenderingContext2D,
  preview: AgentTemplatePreview,
  colors: Pick<ThemeColors, "primary">,
): Promise<void> {
  const cx = HERO.x + HERO.size / 2;
  const cy = HERO.y + HERO.size / 2;
  if (preview.avatarImage) {
    const { bytes, mimeType } = preview.avatarImage;
    const image = await loadImage(new Blob([new Uint8Array(bytes)], { type: mimeType }));
    const radius = AVATAR_SIZE / 2;
    const scale = Math.max(AVATAR_SIZE / image.naturalWidth, AVATAR_SIZE / image.naturalHeight);
    const drawWidth = image.naturalWidth * scale;
    const drawHeight = image.naturalHeight * scale;
    context.save();
    context.beginPath();
    context.arc(cx, cy, radius, 0, Math.PI * 2);
    context.clip();
    context.drawImage(image, cx - drawWidth / 2, cy - drawHeight / 2, drawWidth, drawHeight);
    context.restore();
    return;
  }
  const host = document.createElement("span");
  const face = expressionFaceForSeed(preview.avatarSeed);
  const dispose = render(() => <ExpressionAvatarSvg face={face} size={48} />, host);
  flush();
  const svg = host.querySelector("svg")?.cloneNode(true);
  dispose();
  if (!(svg instanceof SVGSVGElement)) return;
  svg.setAttribute("color", colors.primary);
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", colors.primary);
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const filled of svg.querySelectorAll(".expr-fill")) {
    filled.setAttribute("fill", colors.primary);
  }
  context.drawImage(
    await loadSvg(svg, AVATAR_SIZE),
    cx - AVATAR_SIZE / 2,
    cy - AVATAR_SIZE / 2,
    AVATAR_SIZE,
    AVATAR_SIZE,
  );
}

async function drawColumn(
  context: CanvasRenderingContext2D,
  preview: AgentTemplatePreview,
  colors: ThemeColors,
): Promise<void> {
  const { x, width } = COLUMN;
  context.textBaseline = "alphabetic";

  // The brand row: the mark and the wordmark.
  await drawLogo(context, x, 92, 44, colors);
  context.fillStyle = colors.primary;
  context.font = `600 28px ${FONT}`;
  context.fillText(BRAND_NAME, x + 58, 124);

  // `y` is always the baseline of the last line drawn.
  let y = 154;
  context.font = `700 60px ${FONT}`;
  context.fillStyle = colors.primary;
  for (const line of wrapLines(context, preview.name, width, 2)) {
    y += 68;
    context.fillText(line, x, y);
  }
  if (preview.title) {
    y += 58;
    context.font = `500 28px ${FONT}`;
    context.fillStyle = colors.muted;
    context.fillText(wrapLines(context, preview.title, width, 1)[0] ?? "", x, y);
  }

  // The instructions fill what is left above the pill, in whole lines.
  const pillTop = 510;
  const lineHeight = 36;
  y += 60;
  const lines = Math.max(0, Math.min(4, Math.floor((pillTop - 28 - y) / lineHeight) + 1));
  context.font = `400 25px ${FONT}`;
  context.fillStyle = colors.secondary;
  for (const line of wrapLines(context, preview.description.replace(/\s+/gu, " "), width, lines)) {
    context.fillText(line, x, y);
    y += lineHeight;
  }

  const label = `Add to ${BRAND_NAME}`;
  context.font = `600 24px ${FONT}`;
  const pillWidth = context.measureText(label).width + 64;
  context.fillStyle = colors.primary;
  context.beginPath();
  context.roundRect(x, pillTop, pillWidth, 60, 30);
  context.fill();
  context.fillStyle = colors.canvas;
  context.fillText(label, x + 32, pillTop + 38);
  const websiteHost = BRAND_PUBLIC_URLS.website ? new URL(BRAND_PUBLIC_URLS.website).host : null;
  if (websiteHost) {
    context.font = `500 24px ${FONT}`;
    context.fillStyle = colors.muted;
    context.fillText(websiteHost, x + pillWidth + 24, pillTop + 38);
  }
}

/** The app mark from `@crewbot/brand`, with its CSS colours written onto the shapes. */
export async function drawLogo(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  colors: Pick<ThemeColors, "logo" | "logoEye">,
): Promise<void> {
  const host = document.createElement("span");
  const dispose = render(() => <AppLogo variant="production" />, host);
  flush();
  const svg = host.querySelector("svg")?.cloneNode(true);
  dispose();
  if (!(svg instanceof SVGSVGElement)) return;
  // An image drawn from the SVG has no page styles: the strokes take `currentColor` from here.
  svg.setAttribute("color", colors.logoEye);
  context.drawImage(await loadSvg(svg, size), x, y, size, size);
}

/** Lines that fit `width`, at most `max`; the last one ends in an ellipsis when text is left over. */
function wrapLines(context: CanvasRenderingContext2D, text: string, width: number, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  const words = text.trim().split(" ");
  for (const [index, word] of words.entries()) {
    const next = line ? `${line} ${word}` : word;
    if (context.measureText(next).width <= width) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    if (lines.length === max) {
      lines[max - 1] = ellipsize(context, `${lines[max - 1]} ${words.slice(index).join(" ")}`, width);
      return lines;
    }
  }
  if (line && lines.length < max) lines.push(line);
  return lines.map((item) => (context.measureText(item).width > width ? ellipsize(context, item, width) : item));
}

/** Cuts at a word where it can, so the line does not end in half a word. */
export function ellipsize(context: CanvasRenderingContext2D, text: string, width: number): string {
  let value = text;
  while (value && context.measureText(`${value}…`).width > width) {
    const space = value.lastIndexOf(" ");
    value = space > 0 ? value.slice(0, space) : value.slice(0, -1);
  }
  return `${value.replace(/[\s,.;:]+$/u, "")}…`;
}
