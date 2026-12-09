const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/;
const ASCII_WORD_OR_CLAUSE_RE = /^[a-z0-9_.-]+$/;

const STOPWORDS = new Set([
  "的",
  "了",
  "呢",
  "吗",
  "啊",
  "吧",
  "呀",
  "哦",
  "嘛",
  "么",
  "着",
  "过",
  "是",
  "有",
  "在",
  "和",
  "与",
  "或",
  "及",
  "并",
  "而",
  "把",
  "被",
  "对",
  "给",
  "从",
  "到",
  "向",
  "按",
  "于",
  "为",
  "以",
  "这",
  "那",
  "这个",
  "那个",
  "这些",
  "那些",
  "怎么",
  "怎样",
  "如何",
  "什么",
  "为什么",
  "为何",
  "哪里",
  "哪个",
  "哪些",
  "多少",
  "几",
  "谁",
  "何时",
  "时候",
  "今年",
  "去年",
  "明年",
  "今天",
  "昨天",
  "明天",
  "现在",
  "目前",
  "当前",
  "最近",
  "请问",
  "一下",
  "告诉",
  "我",
  "我们",
  "你",
  "你们",
  "他",
  "她",
  "它",
  "可以",
  "能否",
  "是否",
  "应该",
  "需要",
  "想要",
  "有关",
  "关于",
  "根据",
  "按照",
  "进行",
  "the",
  "a",
  "an",
  "is",
  "are",
  "was",
  "were",
  "what",
  "how",
  "when",
  "where",
  "which",
  "who",
  "why",
  "can",
  "could",
  "should",
  "do",
  "does",
  "for",
  "of",
  "in",
  "on",
  "to",
  "with",
  "and",
  "or",
]);

const QUERY_PHRASE_NOISE = [
  "为什么",
  "怎么回事",
  "多少钱",
  "怎么样",
  "有没有",
  "是什么",
  "请问",
  "怎么",
  "怎样",
  "如何",
  "什么",
  "哪些",
  "哪个",
  "多少",
  "今年",
  "去年",
  "明年",
  "现在",
  "目前",
  "当前",
  "可以",
  "能否",
  "是否",
  "应该",
  "需要",
  "一下",
  "关于",
  "我们",
  "你们",
];

// Chinese legal/policy clause markers (e.g. "第12条", "第三章") stay intact so clause lookups retain high BM25 weight.
const CLAUSE_MARKER_RE = /第[一二三四五六七八九十百千万0-9]+[编章节条款项]/g;
const PUNCTUATION_STRIP_RE = /[？?！!。，,、；;：:""''()（）[\]【】]/g;

export interface BigramTokenization {
  text: string;
  tokens: string[];
}

export interface BuiltFtsQuery {
  matchExpr: string;
  allTerms: string[];
  strongTerms: string[];
}

function isCjkChar(ch: string): boolean {
  return CJK_CHAR_RE.test(ch);
}

function isAsciiTokenChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 45 ||
    code === 46
  );
}

/**
 * Segment text into FTS5-friendly `Bigram+首字` tokens for CJK runs and lowercase words for Latin/digits.
 * Example: `报销发票` -> `["报", "报销", "销发", "发票"]`.
 */
export function tokenizeBigramTokens(input: string): string[] {
  const normalized = input.normalize("NFKC").toLowerCase();
  const tokens: string[] = [];

  for (const match of normalized.matchAll(CLAUSE_MARKER_RE)) {
    const clause = match[0];
    if (clause) tokens.push(clause);
  }

  let idx = 0;
  while (idx < normalized.length) {
    const ch = normalized[idx] ?? "";
    if (isCjkChar(ch)) {
      let end = idx + 1;
      while (end < normalized.length && isCjkChar(normalized[end] ?? "")) {
        end += 1;
      }
      const run = normalized.slice(idx, end);
      const first = run[0];
      if (first) tokens.push(first);
      for (let j = 0; j < run.length - 1; j += 1) {
        tokens.push(run.slice(j, j + 2));
      }
      idx = end;
      continue;
    }
    if (isAsciiTokenChar(ch)) {
      let end = idx + 1;
      while (end < normalized.length && isAsciiTokenChar(normalized[end] ?? "")) {
        end += 1;
      }
      const raw = normalized.slice(idx, end).replace(/^[.-]+|[.-]+$/g, "");
      if (raw.length > 0 && ASCII_WORD_OR_CLAUSE_RE.test(raw)) {
        // FTS5 unicode61 splits on `.` and `-`, so emit both the joined code and sub-segments.
        const compact = raw.replace(/[.-]/g, "");
        tokens.push(compact);
        for (const sub of raw.split(/[.-]+/)) {
          if (sub.length > 0 && sub !== compact) {
            tokens.push(sub);
          }
        }
      }
      idx = end;
      continue;
    }
    idx += 1;
  }

  return tokens;
}

export function tokenizeBigramText(input: string): string {
  return tokenizeBigramTokens(input).join(" ");
}

export function estimateTokenCount(input: string): number {
  return tokenizeBigramTokens(input).length;
}

function escapeFtsTerm(term: string): string {
  return `"${term.replace(/"/g, '""')}"`;
}

/**
 * Strip natural-language question noise and build an OR-based FTS5 query so full sentences
 * do not degrade into zero-hit implicit AND queries.
 */
export function buildSearchFtsQuery(rawQuery: string): BuiltFtsQuery | null {
  let cleaned = rawQuery.normalize("NFKC").toLowerCase().trim();
  if (!cleaned) return null;

  const preservedClauses: string[] = [];
  for (const match of cleaned.matchAll(CLAUSE_MARKER_RE)) {
    if (match[0]) preservedClauses.push(match[0]);
  }

  for (const noise of QUERY_PHRASE_NOISE) {
    cleaned = cleaned.split(noise).join(" ");
  }

  cleaned = cleaned.replace(PUNCTUATION_STRIP_RE, " ");

  const rawTokens = tokenizeBigramTokens(cleaned);
  const combined = [...preservedClauses, ...rawTokens];
  const deduped: string[] = [];
  const seen = new Set<string>();

  for (const tok of combined) {
    if (!tok || seen.has(tok) || STOPWORDS.has(tok)) continue;
    seen.add(tok);
    deduped.push(tok);
  }

  if (deduped.length === 0) {
    for (const tok of tokenizeBigramTokens(rawQuery)) {
      if (tok && !seen.has(tok)) {
        seen.add(tok);
        deduped.push(tok);
      }
    }
  }

  if (deduped.length === 0) return null;

  const strongTerms = deduped.filter((term) => term.length >= 2);
  const weakTerms = deduped.filter((term) => term.length < 2);
  const termsForFts = (strongTerms.length > 0 ? [...strongTerms, ...weakTerms] : deduped).slice(0, 48);

  return {
    matchExpr: termsForFts.map(escapeFtsTerm).join(" OR "),
    allTerms: termsForFts,
    strongTerms: strongTerms.slice(0, 48),
  };
}
