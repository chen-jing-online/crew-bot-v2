/**
 * CJK / unspaced-script bi-gram tokenizer and query builder for SQLite FTS5 (`unicode61`).
 *
 * SQLite's built-in `unicode61` tokenizer treats a continuous run of Han / Kana / Hangul / SE-Asian
 * characters as one token, so substring queries like `"季度财务报表"` or `"合同违约"` miss longer
 * sentences. This module keeps ASCII and spaced-script words intact while expanding every continuous
 * unspaced-script run into:
 *   `<full-run> <bi-gram-1> <bi-gram-2> ... <last-char>`
 *
 * Because overlapping 2-grams are emitted in exact order, a multi-character query becomes an FTS5
 * phrase of adjacent bi-grams (e.g. `"季度 度财 财务 务报 报表"`), matching any contiguous substring
 * natively inside FTS5 with BM25 ranking and zero false positives.
 */

const UNSPACED_CHAR_CLASS =
  "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}";

const UNSPACED_CHAR_RE = new RegExp(`[${UNSPACED_CHAR_CLASS}]`, "u");
const UNSPACED_RUN_RE = new RegExp(`[${UNSPACED_CHAR_CLASS}]+`, "gu");
const QUERY_TERM_RE = /[\p{L}\p{N}\p{M}]+/gu;
const SEGMENT_SPLIT_RE = new RegExp(`([${UNSPACED_CHAR_CLASS}]+|[^${UNSPACED_CHAR_CLASS}]+)`, "gu");

/** Returns true when `text` contains any CJK or other unspaced-script character. */
export function hasUnspacedScript(text: string): boolean {
  return UNSPACED_CHAR_RE.test(text);
}

/**
 * Expands a single continuous CJK / unspaced-script run into tokens for FTS5 indexing:
 * - length 1 ("税"): `"税"`
 * - length 2 ("合同"): `"合同 同"`
 * - length >= 3 ("合同违约"): `"合同违约 合同 同违 违约 约"`
 *
 * The trailing single character allows 1-character prefix queries (`"约"*`) to match the final
 * character of a run without breaking adjacency of the preceding bi-gram sequence.
 */
export function expandUnspacedRun(run: string): string {
  const chars = Array.from(run);
  if (chars.length <= 1) return run;
  if (chars.length === 2) return `${run} ${chars[1]}`;
  const tokens: string[] = [run];
  for (let index = 0; index < chars.length - 1; index += 1) {
    tokens.push(`${chars[index]}${chars[index + 1]}`);
  }
  tokens.push(chars[chars.length - 1] ?? "");
  return tokens.join(" ");
}

/**
 * Normalizes document text for SQLite FTS5 indexing (`tokenize='unicode61'`).
 * Pure ASCII / spaced-script text is returned unchanged so English, numbers, and accented Unicode
 * words keep identical tokenization.
 */
export function tokenizeCjkForFts(text: string): string {
  if (!UNSPACED_CHAR_RE.test(text)) return text;
  return text
    .replace(UNSPACED_RUN_RE, (run) => ` ${expandUnspacedRun(run)} `)
    .replace(/\s+/gu, " ")
    .trim();
}

function ftsQuote(token: string): string {
  return `"${token.replaceAll('"', '""')}"`;
}

/** Builds the FTS5 clause(s) for a single contiguous CJK or spaced-script segment. */
function segmentFtsExpression(segment: string): string | null {
  if (!segment) return null;
  if (UNSPACED_CHAR_RE.test(segment)) {
    const chars = Array.from(segment);
    if (chars.length === 1) return `${ftsQuote(segment)}*`;
    if (chars.length === 2) return ftsQuote(segment);
    const bigrams: string[] = [];
    for (let index = 0; index < chars.length - 1; index += 1) {
      bigrams.push(`${chars[index]}${chars[index + 1]}`);
    }
    return ftsQuote(bigrams.join(" "));
  }
  const letters = Array.from(segment);
  // unicode61 has no stemming: a long word also matches by its stem prefix, so "closing" finds "closes".
  if (letters.length < 6) return ftsQuote(segment);
  const stem = letters.slice(0, Math.max(4, letters.length - 3)).join("");
  return `(${ftsQuote(segment)} OR ${ftsQuote(stem)}*)`;
}

/**
 * Builds an FTS5 MATCH expression matching the tokens emitted by {@link tokenizeCjkForFts}.
 * Returns `null` when `query` contains no searchable letters or digits.
 */
export function buildCjkFtsQuery(query: string): string | null {
  const terms = query.match(QUERY_TERM_RE) ?? [];
  if (terms.length === 0) return null;

  const clauses: string[] = [];
  const seen = new Set<string>();

  for (const term of terms) {
    const segments = term.match(SEGMENT_SPLIT_RE) ?? [term];
    const parts = segments.map(segmentFtsExpression).filter((part): part is string => part !== null);
    if (parts.length === 0) continue;
    const clause = parts.length === 1 ? (parts[0] ?? "") : `(${parts.join(" AND ")})`;
    if (!seen.has(clause)) {
      seen.add(clause);
      clauses.push(clause);
    }
  }

  return clauses.length > 0 ? clauses.join(" OR ") : null;
}
