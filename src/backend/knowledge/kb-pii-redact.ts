import { type DynamicRecord, isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { redactText } from "@crewbot/logging";

export interface RedactForLlmResult {
  text: string;
  redactedCount: number;
  redactedKinds: string[];
}

const LOGGING_GENERIC_MARKER = /\[redacted(?:-unscanned)?\]/g;
const LOGGING_EMAIL_MARKER = /\[redacted-email\]/g;

const EXPLICIT_SECRET_FALLBACK =
  /(?<![A-Za-z0-9_-])(?:sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,})|Bearer\s+[A-Za-z0-9._-]{12,}/g;

const CN_ID_CARD_18 = /(?<!\d)([1-9]\d{5})((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(\d{3}[\dXx])(?!\d)/g;

const CN_ID_CARD_15 = /(?<!\d)([1-9]\d{5})(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(\d{3})(?!\d)/g;

const BANK_CARD_CANDIDATE = /(?<!\d)\d(?:[ -]?\d){15,18}(?!\d)/g;

const CN_MOBILE_PHONE = /(?<!\d)(?<!\d-)(?:\+?86[ \t-]?)?(?:1[3-9]\d{9}|1[3-9]\d([ -])\d{4}\1\d{4})(?!\d)(?!-\d)/g;

const EMAIL_FALLBACK = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

function countMatches(text: string, pattern: RegExp) {
  const re = new RegExp(pattern.source, pattern.flags);
  const matches = text.match(re);
  return matches ? matches.length : 0;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

function passesLuhn(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits.charCodeAt(i) - 48);
    if (digit < 0 || digit > 9) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function addKind(kinds: string[], kind: string): void {
  if (!kinds.includes(kind)) {
    kinds.push(kind);
  }
}

export function redactTextForLlm(input: string): RedactForLlmResult {
  if (!input) {
    return { text: input, redactedCount: 0, redactedKinds: [] };
  }

  let redactedCount = 0;
  const redactedKinds: string[] = [];

  const beforeGeneric = countMatches(input, LOGGING_GENERIC_MARKER);
  const beforeEmail = countMatches(input, LOGGING_EMAIL_MARKER);
  let text = redactText(input);
  const afterGeneric = countMatches(text, LOGGING_GENERIC_MARKER);
  const afterEmail = countMatches(text, LOGGING_EMAIL_MARKER);

  const loggingSecretDelta = Math.max(0, afterGeneric - beforeGeneric);
  if (loggingSecretDelta > 0) {
    redactedCount += loggingSecretDelta;
    addKind(redactedKinds, "api_key_or_secret");
  }

  const loggingEmailDelta = Math.max(0, afterEmail - beforeEmail);
  if (loggingEmailDelta > 0) {
    redactedCount += loggingEmailDelta;
    addKind(redactedKinds, "email");
    if (beforeEmail === 0) {
      text = text.replace(LOGGING_EMAIL_MARKER, "[REDACTED_EMAIL]");
    }
  }

  text = text.replace(EXPLICIT_SECRET_FALLBACK, () => {
    redactedCount += 1;
    addKind(redactedKinds, "api_key_or_secret");
    return "[REDACTED_SECRET]";
  });

  text = text.replace(CN_ID_CARD_18, (full, _area, yearStr: string, monthStr: string, dayStr: string) => {
    if (!isValidCalendarDate(Number(yearStr), Number(monthStr), Number(dayStr))) {
      return full;
    }
    redactedCount += 1;
    addKind(redactedKinds, "cn_id_card_18");
    return "[REDACTED_ID_CARD]";
  });

  text = text.replace(CN_ID_CARD_15, (full, _area, yyStr: string, monthStr: string, dayStr: string) => {
    if (!isValidCalendarDate(1900 + Number(yyStr), Number(monthStr), Number(dayStr))) {
      return full;
    }
    redactedCount += 1;
    addKind(redactedKinds, "cn_id_card_15");
    return "[REDACTED_ID_CARD]";
  });

  text = text.replace(BANK_CARD_CANDIDATE, (full) => {
    if (full.includes(" ") && full.includes("-")) {
      return full;
    }
    const digits = full.replace(/[ -]/g, "");
    if (digits.length < 16 || digits.length > 19 || /^(\d)\1+$/.test(digits) || !passesLuhn(digits)) {
      return full;
    }
    redactedCount += 1;
    addKind(redactedKinds, "bank_card");
    return "[REDACTED_BANK_CARD]";
  });

  text = text.replace(CN_MOBILE_PHONE, () => {
    redactedCount += 1;
    addKind(redactedKinds, "cn_mobile");
    return "[REDACTED_PHONE]";
  });

  text = text.replace(EMAIL_FALLBACK, () => {
    redactedCount += 1;
    addKind(redactedKinds, "email");
    return "[REDACTED_EMAIL]";
  });

  return { text, redactedCount, redactedKinds };
}

type RedactedTree =
  | string
  | number
  | boolean
  | bigint
  | null
  | undefined
  | RedactedTree[]
  | { [key: string]: RedactedTree };

const MAX_REDACT_DEPTH = 32;

function redactPlainRecord(
  node: DynamicRecord,
  seen: Set<DynamicRecord | readonly unknown[]>,
  kinds: string[],
  counter: { count: number },
  depth: number,
): { [key: string]: RedactedTree } {
  const out: { [key: string]: RedactedTree } = {};
  for (const [key, entry] of Object.entries(node)) {
    out[key] = redactTreeNode(entry, seen, kinds, counter, depth + 1);
  }
  return out;
}

function redactTreeNode(
  node: unknown,
  seen: Set<DynamicRecord | readonly unknown[]>,
  kinds: string[],
  counter: { count: number },
  depth: number,
): RedactedTree {
  if (isString(node)) {
    const res = redactTextForLlm(node);
    counter.count += res.redactedCount;
    for (const kind of res.redactedKinds) {
      addKind(kinds, kind);
    }
    return res.text;
  }
  if (node === null || node === undefined) {
    return node;
  }
  if (typeof node === "number" || typeof node === "boolean" || typeof node === "bigint") {
    return node;
  }
  if (depth >= MAX_REDACT_DEPTH) {
    return "[too deep]";
  }
  if (Array.isArray(node)) {
    if (seen.has(node)) return "[circular]";
    seen.add(node);
    const out: RedactedTree[] = [];
    for (const item of node) {
      out.push(redactTreeNode(item, seen, kinds, counter, depth + 1));
    }
    return out;
  }
  if (isDynamicRecord(node)) {
    if (seen.has(node)) return "[circular]";
    seen.add(node);
    return redactPlainRecord(node, seen, kinds, counter, depth);
  }
  return String(node);
}

export function redactStringsForLlm<T>(value: T): { value: T; redactedCount: number; redactedKinds: string[] } {
  const kinds: string[] = [];
  const counter = { count: 0 };
  const seen = new Set<DynamicRecord | readonly unknown[]>();

  if (isString(value)) {
    const res = redactTextForLlm(value);
    const typedText: T = JSON.parse(JSON.stringify(res.text));
    return {
      value: typedText,
      redactedCount: res.redactedCount,
      redactedKinds: res.redactedKinds,
    };
  }

  if (Array.isArray(value)) {
    seen.add(value);
    const redactedItems = value.map((item) => redactTreeNode(item, seen, kinds, counter, 1));
    try {
      const cloned = structuredClone(value);
      cloned.splice(0, cloned.length, ...redactedItems);
      return {
        value: cloned,
        redactedCount: counter.count,
        redactedKinds: kinds,
      };
    } catch {
      const parsed: T = JSON.parse(JSON.stringify(redactedItems));
      return {
        value: parsed,
        redactedCount: counter.count,
        redactedKinds: kinds,
      };
    }
  }

  if (isDynamicRecord(value)) {
    seen.add(value);
    const redactedRecord = redactPlainRecord(value, seen, kinds, counter, 0);
    try {
      const cloned = structuredClone(value);
      Object.assign(cloned, redactedRecord);
      return {
        value: cloned,
        redactedCount: counter.count,
        redactedKinds: kinds,
      };
    } catch {
      const parsed: T = JSON.parse(JSON.stringify(redactedRecord));
      return {
        value: parsed,
        redactedCount: counter.count,
        redactedKinds: kinds,
      };
    }
  }

  return {
    value,
    redactedCount: 0,
    redactedKinds: kinds,
  };
}
