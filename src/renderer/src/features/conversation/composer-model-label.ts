const VENDOR_PREFIX_PATTERN = /^(?:claude|openai|google|anthropic|xai)\s+/iu;
const PARENTHETICAL_SUFFIX_PATTERN = /\s*\([^)]*\)/gu;

export function compactComposerModelName(name: string): string {
  const withoutParens = name.replace(PARENTHETICAL_SUFFIX_PATTERN, "").replace(/\s+/gu, " ").trim();
  const base = withoutParens || name.trim();
  const stripped = base.replace(VENDOR_PREFIX_PATTERN, "").trim();
  return stripped || base;
}
