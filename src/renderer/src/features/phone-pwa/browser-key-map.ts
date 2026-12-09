/** CDP `Input.dispatchKeyEvent` modifier bitmask constants. */
export const CDP_MODIFIER_ALT = 1;
export const CDP_MODIFIER_CTRL = 2;
export const CDP_MODIFIER_META = 4;
export const CDP_MODIFIER_SHIFT = 8;

const COMMAND_MODIFIER_MASK = CDP_MODIFIER_ALT | CDP_MODIFIER_CTRL | CDP_MODIFIER_META;

export interface ModifierEventLike {
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
}

export interface KeyboardEventLike extends ModifierEventLike {
  readonly key: string;
  readonly code?: string;
  readonly keyCode?: number;
  readonly isComposing?: boolean;
}

export interface CdpKeyDescriptor {
  readonly key: string;
  readonly code: string;
  readonly windowsVirtualKeyCode: number;
  readonly text: string;
  readonly modifiers: number;
}

interface KeyCodeEntry {
  readonly key: string;
  readonly code: string;
  readonly vk: number;
  readonly text?: string;
}

const CODE_TO_KEY_ENTRY: ReadonlyMap<string, KeyCodeEntry> = new Map<string, KeyCodeEntry>([
  // Letters A..Z (VK 65..90)
  ...[..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letter): [string, KeyCodeEntry] => [
    `Key${letter}`,
    { key: letter.toLowerCase(), code: `Key${letter}`, vk: letter.charCodeAt(0) },
  ]),

  // Top-row digits 0..9 (VK 48..57)
  ...[..."0123456789"].map((digit): [string, KeyCodeEntry] => [
    `Digit${digit}`,
    { key: digit, code: `Digit${digit}`, vk: digit.charCodeAt(0) },
  ]),

  // US layout symbols
  ["Backquote", { key: "`", code: "Backquote", vk: 192 }],
  ["Minus", { key: "-", code: "Minus", vk: 189 }],
  ["Equal", { key: "=", code: "Equal", vk: 187 }],
  ["BracketLeft", { key: "[", code: "BracketLeft", vk: 219 }],
  ["BracketRight", { key: "]", code: "BracketRight", vk: 221 }],
  ["Backslash", { key: "\\", code: "Backslash", vk: 220 }],
  ["IntlBackslash", { key: "\\", code: "IntlBackslash", vk: 226 }],
  ["Semicolon", { key: ";", code: "Semicolon", vk: 186 }],
  ["Quote", { key: "'", code: "Quote", vk: 222 }],
  ["Comma", { key: ",", code: "Comma", vk: 188 }],
  ["Period", { key: ".", code: "Period", vk: 190 }],
  ["Slash", { key: "/", code: "Slash", vk: 191 }],

  // Function keys F1..F24 (VK 112..135)
  ...Array.from({ length: 24 }, (_, idx): [string, KeyCodeEntry] => {
    const name = `F${idx + 1}`;
    return [name, { key: name, code: name, vk: 112 + idx }];
  }),

  // Arrows & navigation
  ["ArrowLeft", { key: "ArrowLeft", code: "ArrowLeft", vk: 37 }],
  ["ArrowUp", { key: "ArrowUp", code: "ArrowUp", vk: 38 }],
  ["ArrowRight", { key: "ArrowRight", code: "ArrowRight", vk: 39 }],
  ["ArrowDown", { key: "ArrowDown", code: "ArrowDown", vk: 40 }],
  ["PageUp", { key: "PageUp", code: "PageUp", vk: 33 }],
  ["PageDown", { key: "PageDown", code: "PageDown", vk: 34 }],
  ["End", { key: "End", code: "End", vk: 35 }],
  ["Home", { key: "Home", code: "Home", vk: 36 }],

  // Editing & control keys
  ["Backspace", { key: "Backspace", code: "Backspace", vk: 8 }],
  ["Tab", { key: "Tab", code: "Tab", vk: 9 }],
  ["Clear", { key: "Clear", code: "Clear", vk: 12 }],
  ["Enter", { key: "Enter", code: "Enter", vk: 13, text: "\r" }],
  ["Pause", { key: "Pause", code: "Pause", vk: 19 }],
  ["CapsLock", { key: "CapsLock", code: "CapsLock", vk: 20 }],
  ["Escape", { key: "Escape", code: "Escape", vk: 27 }],
  ["Space", { key: " ", code: "Space", vk: 32, text: " " }],
  ["PrintScreen", { key: "PrintScreen", code: "PrintScreen", vk: 44 }],
  ["Insert", { key: "Insert", code: "Insert", vk: 45 }],
  ["Delete", { key: "Delete", code: "Delete", vk: 46 }],
  ["ShiftLeft", { key: "Shift", code: "ShiftLeft", vk: 16 }],
  ["ShiftRight", { key: "Shift", code: "ShiftRight", vk: 16 }],
  ["ControlLeft", { key: "Control", code: "ControlLeft", vk: 17 }],
  ["ControlRight", { key: "Control", code: "ControlRight", vk: 17 }],
  ["AltLeft", { key: "Alt", code: "AltLeft", vk: 18 }],
  ["AltRight", { key: "Alt", code: "AltRight", vk: 18 }],
  ["MetaLeft", { key: "Meta", code: "MetaLeft", vk: 91 }],
  ["MetaRight", { key: "Meta", code: "MetaRight", vk: 92 }],
  ["ContextMenu", { key: "ContextMenu", code: "ContextMenu", vk: 93 }],
  ["NumLock", { key: "NumLock", code: "NumLock", vk: 144 }],
  ["ScrollLock", { key: "ScrollLock", code: "ScrollLock", vk: 145 }],

  // Numpad keys
  ...Array.from({ length: 10 }, (_, digit): [string, KeyCodeEntry] => [
    `Numpad${digit}`,
    { key: String(digit), code: `Numpad${digit}`, vk: 96 + digit },
  ]),
  ["NumpadMultiply", { key: "*", code: "NumpadMultiply", vk: 106 }],
  ["NumpadAdd", { key: "+", code: "NumpadAdd", vk: 107 }],
  ["NumpadSubtract", { key: "-", code: "NumpadSubtract", vk: 109 }],
  ["NumpadDecimal", { key: ".", code: "NumpadDecimal", vk: 110 }],
  ["NumpadDivide", { key: "/", code: "NumpadDivide", vk: 111 }],
  ["NumpadEnter", { key: "Enter", code: "NumpadEnter", vk: 13, text: "\r" }],
  ["NumpadEqual", { key: "=", code: "NumpadEqual", vk: 187 }],
]);

const KEY_TO_FALLBACK_CODE: ReadonlyMap<string, string> = new Map<string, string>([
  // Letters
  ...[..."abcdefghijklmnopqrstuvwxyz"].flatMap(
    (letter): Array<[string, string]> => [
      [letter, `Key${letter.toUpperCase()}`],
      [letter.toUpperCase(), `Key${letter.toUpperCase()}`],
    ],
  ),
  // Digits and US shifted digits
  ["0", "Digit0"],
  [")", "Digit0"],
  ["1", "Digit1"],
  ["!", "Digit1"],
  ["2", "Digit2"],
  ["@", "Digit2"],
  ["3", "Digit3"],
  ["#", "Digit3"],
  ["4", "Digit4"],
  ["$", "Digit4"],
  ["5", "Digit5"],
  ["%", "Digit5"],
  ["6", "Digit6"],
  ["^", "Digit6"],
  ["7", "Digit7"],
  ["&", "Digit7"],
  ["8", "Digit8"],
  ["*", "Digit8"],
  ["9", "Digit9"],
  ["(", "Digit9"],
  // US symbols & shifted twins
  ["`", "Backquote"],
  ["~", "Backquote"],
  ["-", "Minus"],
  ["_", "Minus"],
  ["=", "Equal"],
  ["+", "Equal"],
  ["[", "BracketLeft"],
  ["{", "BracketLeft"],
  ["]", "BracketRight"],
  ["}", "BracketRight"],
  ["\\", "Backslash"],
  ["|", "Backslash"],
  [";", "Semicolon"],
  [":", "Semicolon"],
  ["'", "Quote"],
  ['"', "Quote"],
  [",", "Comma"],
  ["<", "Comma"],
  [".", "Period"],
  [">", "Period"],
  ["/", "Slash"],
  ["?", "Slash"],
  // Named keys
  [" ", "Space"],
  ["Spacebar", "Space"],
  ["Enter", "Enter"],
  ["Tab", "Tab"],
  ["Backspace", "Backspace"],
  ["Delete", "Delete"],
  ["Del", "Delete"],
  ["Escape", "Escape"],
  ["Esc", "Escape"],
  ["Insert", "Insert"],
  ["CapsLock", "CapsLock"],
  ["Shift", "ShiftLeft"],
  ["Control", "ControlLeft"],
  ["Alt", "AltLeft"],
  ["Meta", "MetaLeft"],
  ["ArrowUp", "ArrowUp"],
  ["ArrowDown", "ArrowDown"],
  ["ArrowLeft", "ArrowLeft"],
  ["ArrowRight", "ArrowRight"],
  ["Home", "Home"],
  ["End", "End"],
  ["PageUp", "PageUp"],
  ["PageDown", "PageDown"],
  ["NumLock", "NumLock"],
  ["ScrollLock", "ScrollLock"],
  ["Pause", "Pause"],
  ["PrintScreen", "PrintScreen"],
  ["ContextMenu", "ContextMenu"],
  ...Array.from({ length: 24 }, (_, idx): [string, string] => [`F${idx + 1}`, `F${idx + 1}`]),
]);

export function computeCdpModifiers(event: ModifierEventLike): number {
  return (
    (event.altKey ? CDP_MODIFIER_ALT : 0) |
    (event.ctrlKey ? CDP_MODIFIER_CTRL : 0) |
    (event.metaKey ? CDP_MODIFIER_META : 0) |
    (event.shiftKey ? CDP_MODIFIER_SHIFT : 0)
  );
}

/**
 * Detects an in-progress IME composition keystroke (`isComposing`, legacy `keyCode === 229`,
 * or `key === "Process"`) so callers suppress raw `keydown`/`keyup` forwarding and commit
 * once on `compositionend` via CDP `Input.insertText`.
 */
export function isImeComposingEvent(event: Pick<KeyboardEventLike, "isComposing" | "keyCode" | "key">): boolean {
  return event.isComposing === true || event.keyCode === 229 || event.key === "Process";
}

export function detectClipboardShortcut(event: KeyboardEventLike): "copy" | "cut" | "paste" | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  const letter = /^[a-z]$/iu.test(event.key)
    ? event.key.toLowerCase()
    : event.code && /^Key[A-Z]$/u.test(event.code)
      ? event.code.slice(3).toLowerCase()
      : "";
  if (letter === "c") return "copy";
  if (letter === "x") return "cut";
  if (letter === "v") return "paste";
  return null;
}

export function mapKeyboardEventToCdpKey(event: KeyboardEventLike): CdpKeyDescriptor {
  const modifiers = computeCdpModifiers(event);
  const rawKey =
    event.key === "Spacebar" ? " " : event.key === "Esc" ? "Escape" : event.key === "Del" ? "Delete" : event.key;
  const rawCode = typeof event.code === "string" && event.code.length > 0 ? event.code : "";
  const resolvedCode = rawCode || KEY_TO_FALLBACK_CODE.get(rawKey) || "";
  const entry = CODE_TO_KEY_ENTRY.get(resolvedCode);

  const key = (rawKey.length > 0 ? rawKey : (entry?.key ?? "")).slice(0, 32);
  const code = (resolvedCode || entry?.code || "").slice(0, 32);

  let windowsVirtualKeyCode = entry?.vk;
  if (windowsVirtualKeyCode === undefined) {
    const fallbackCode = KEY_TO_FALLBACK_CODE.get(key);
    if (fallbackCode) {
      windowsVirtualKeyCode = CODE_TO_KEY_ENTRY.get(fallbackCode)?.vk;
    }
  }
  if (windowsVirtualKeyCode === undefined) {
    if (
      typeof event.keyCode === "number" &&
      Number.isInteger(event.keyCode) &&
      event.keyCode >= 0 &&
      event.keyCode <= 255
    ) {
      windowsVirtualKeyCode = event.keyCode;
    } else {
      windowsVirtualKeyCode = 0;
    }
  }

  const hasCommandModifier = (modifiers & COMMAND_MODIFIER_MASK) !== 0;
  let text = "";
  if (!hasCommandModifier) {
    if (entry?.text !== undefined) {
      text = entry.text;
    } else if (key.length === 1) {
      text = key;
    }
  }

  return {
    key,
    code,
    windowsVirtualKeyCode,
    text: text.slice(0, 8),
    modifiers,
  };
}
