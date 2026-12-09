/**
 * ATX heading outline extraction for Markdown knowledge document previews.
 * Records heading level and occurrence index so repeated heading titles still scroll accurately.
 */

export interface KnowledgeMdOutlineItem {
  level: number;
  title: string;
  occurrence: number;
}

export function stripFrontmatter(content: string): string {
  if (!content.startsWith("---\n") && !content.startsWith("---\r\n")) return content;
  const end = content.search(/\r?\n---(?:\r?\n|$)/u);
  if (end < 0) return content;
  const after = content.indexOf("\n", end + 4);
  return after < 0 ? "" : content.slice(after + 1);
}

export function stripMdInlineMarks(text: string): string {
  return text
    .replace(/\\(.)/gu, "$1")
    .replace(/[*_`~]+/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

export function extractKnowledgeMdOutline(content: string): KnowledgeMdOutlineItem[] {
  const items: KnowledgeMdOutlineItem[] = [];
  const seen = new Map<string, number>();
  let inFence = false;
  for (const line of stripFrontmatter(content).split(/\r?\n/u)) {
    if (/^\s{0,3}(?:```|~~~)/u.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/u.exec(line);
    if (!match) continue;
    const hashes = match[1];
    const rawHeading = match[2];
    if (!hashes || !rawHeading) continue;
    const title = stripMdInlineMarks(rawHeading.replace(/\s*#+\s*$/u, "").trim());
    if (!title) continue;
    const occurrence = seen.get(title) ?? 0;
    seen.set(title, occurrence + 1);
    items.push({ level: hashes.length, title, occurrence });
  }
  return items;
}
