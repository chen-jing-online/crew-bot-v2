import { describe, expect, it } from "vitest";
import {
  CDP_MODIFIER_ALT,
  CDP_MODIFIER_CTRL,
  CDP_MODIFIER_META,
  CDP_MODIFIER_SHIFT,
  computeCdpModifiers,
  detectClipboardShortcut,
  isImeComposingEvent,
  mapKeyboardEventToCdpKey,
} from "./browser-key-map";

describe("browser-key-map CDP keyboard mapping", () => {
  it("computes CDP modifier bitmask (Alt=1, Ctrl=2, Meta=4, Shift=8)", () => {
    expect(computeCdpModifiers({})).toBe(0);
    expect(computeCdpModifiers({ altKey: true })).toBe(CDP_MODIFIER_ALT);
    expect(computeCdpModifiers({ ctrlKey: true })).toBe(CDP_MODIFIER_CTRL);
    expect(computeCdpModifiers({ metaKey: true })).toBe(CDP_MODIFIER_META);
    expect(computeCdpModifiers({ shiftKey: true })).toBe(CDP_MODIFIER_SHIFT);
    expect(computeCdpModifiers({ altKey: true, ctrlKey: true, metaKey: true, shiftKey: true })).toBe(15);
  });

  it("detects IME composing events across isComposing, keyCode=229, and Process key", () => {
    expect(isImeComposingEvent({ key: "a", isComposing: true })).toBe(true);
    expect(isImeComposingEvent({ key: "a", keyCode: 229, isComposing: false })).toBe(true);
    expect(isImeComposingEvent({ key: "Process", keyCode: 0, isComposing: false })).toBe(true);
    expect(isImeComposingEvent({ key: "a", keyCode: 65, isComposing: false })).toBe(false);
  });

  it("maps letters KeyA..KeyZ and digits Digit0..Digit9 with accurate windowsVirtualKeyCode", () => {
    for (let i = 0; i < 26; i += 1) {
      const upper = String.fromCharCode(65 + i);
      const lower = upper.toLowerCase();
      expect(mapKeyboardEventToCdpKey({ key: lower, code: `Key${upper}` })).toEqual({
        key: lower,
        code: `Key${upper}`,
        windowsVirtualKeyCode: 65 + i,
        text: lower,
        modifiers: 0,
      });
      expect(mapKeyboardEventToCdpKey({ key: upper, code: `Key${upper}`, shiftKey: true })).toEqual({
        key: upper,
        code: `Key${upper}`,
        windowsVirtualKeyCode: 65 + i,
        text: upper,
        modifiers: CDP_MODIFIER_SHIFT,
      });
    }

    for (let d = 0; d <= 9; d += 1) {
      expect(mapKeyboardEventToCdpKey({ key: String(d), code: `Digit${d}` })).toEqual({
        key: String(d),
        code: `Digit${d}`,
        windowsVirtualKeyCode: 48 + d,
        text: String(d),
        modifiers: 0,
      });
    }
  });

  it("maps symbols, function keys F1..F12, navigation, editing/control keys, and Numpad keys", () => {
    const symbolCases: Array<[string, string, number]> = [
      ["`", "Backquote", 192],
      ["-", "Minus", 189],
      ["=", "Equal", 187],
      ["[", "BracketLeft", 219],
      ["]", "BracketRight", 221],
      ["\\", "Backslash", 220],
      [";", "Semicolon", 186],
      ["'", "Quote", 222],
      [",", "Comma", 188],
      [".", "Period", 190],
      ["/", "Slash", 191],
    ];
    for (const [key, code, vk] of symbolCases) {
      expect(mapKeyboardEventToCdpKey({ key, code })).toEqual({
        key,
        code,
        windowsVirtualKeyCode: vk,
        text: key,
        modifiers: 0,
      });
    }

    for (let fn = 1; fn <= 12; fn += 1) {
      const name = `F${fn}`;
      expect(mapKeyboardEventToCdpKey({ key: name, code: name })).toEqual({
        key: name,
        code: name,
        windowsVirtualKeyCode: 111 + fn,
        text: "",
        modifiers: 0,
      });
    }

    const navAndControlCases: Array<[string, string, number, string]> = [
      ["ArrowLeft", "ArrowLeft", 37, ""],
      ["ArrowUp", "ArrowUp", 38, ""],
      ["ArrowRight", "ArrowRight", 39, ""],
      ["ArrowDown", "ArrowDown", 40, ""],
      ["Home", "Home", 36, ""],
      ["End", "End", 35, ""],
      ["PageUp", "PageUp", 33, ""],
      ["PageDown", "PageDown", 34, ""],
      ["Enter", "Enter", 13, "\r"],
      ["Tab", "Tab", 9, ""],
      ["Backspace", "Backspace", 8, ""],
      ["Delete", "Delete", 46, ""],
      ["Escape", "Escape", 27, ""],
      ["Insert", "Insert", 45, ""],
      [" ", "Space", 32, " "],
      ["CapsLock", "CapsLock", 20, ""],
      ["Shift", "ShiftLeft", 16, ""],
      ["Shift", "ShiftRight", 16, ""],
      ["Control", "ControlLeft", 17, ""],
      ["Control", "ControlRight", 17, ""],
      ["Alt", "AltLeft", 18, ""],
      ["Alt", "AltRight", 18, ""],
      ["Meta", "MetaLeft", 91, ""],
      ["Meta", "MetaRight", 92, ""],
    ];
    for (const [key, code, vk, expectedText] of navAndControlCases) {
      expect(mapKeyboardEventToCdpKey({ key, code })).toEqual({
        key,
        code,
        windowsVirtualKeyCode: vk,
        text: expectedText,
        modifiers: 0,
      });
    }

    const numpadCases: Array<[string, string, number, string]> = [
      ["0", "Numpad0", 96, "0"],
      ["5", "Numpad5", 101, "5"],
      ["9", "Numpad9", 105, "9"],
      ["*", "NumpadMultiply", 106, "*"],
      ["+", "NumpadAdd", 107, "+"],
      ["-", "NumpadSubtract", 109, "-"],
      [".", "NumpadDecimal", 110, "."],
      ["/", "NumpadDivide", 111, "/"],
      ["Enter", "NumpadEnter", 13, "\r"],
    ];
    for (const [key, code, vk, expectedText] of numpadCases) {
      expect(mapKeyboardEventToCdpKey({ key, code })).toEqual({
        key,
        code,
        windowsVirtualKeyCode: vk,
        text: expectedText,
        modifiers: 0,
      });
    }
  });

  it("clears text when Ctrl/Meta/Alt command modifiers are active and detects clipboard shortcuts", () => {
    expect(mapKeyboardEventToCdpKey({ key: "a", code: "KeyA", ctrlKey: true })).toEqual({
      key: "a",
      code: "KeyA",
      windowsVirtualKeyCode: 65,
      text: "",
      modifiers: CDP_MODIFIER_CTRL,
    });
    expect(mapKeyboardEventToCdpKey({ key: "Enter", code: "Enter", metaKey: true })).toEqual({
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      text: "",
      modifiers: CDP_MODIFIER_META,
    });

    expect(detectClipboardShortcut({ key: "c", code: "KeyC", ctrlKey: true })).toBe("copy");
    expect(detectClipboardShortcut({ key: "v", code: "KeyV", metaKey: true })).toBe("paste");
    expect(detectClipboardShortcut({ key: "ч", code: "KeyX", ctrlKey: true })).toBe("cut");
    expect(detectClipboardShortcut({ key: "c", code: "KeyC", ctrlKey: true, altKey: true })).toBeNull();
    expect(detectClipboardShortcut({ key: "c", code: "KeyC" })).toBeNull();
  });
});
