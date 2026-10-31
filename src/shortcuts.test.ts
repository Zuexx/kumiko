import { describe, expect, it } from "vitest";
import { keyParts, matchShortcut } from "./shortcuts";

const k = (key: string, o: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) =>
  ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });

describe("快捷鍵", () => {
  it("Windows 用 Ctrl", () => {
    expect(matchShortcut(k("p", { ctrlKey: true }), false)).toBe("palette");
    expect(matchShortcut(k("P", { ctrlKey: true, shiftKey: true }), false)).toBe("push");
    expect(matchShortcut(k("L", { ctrlKey: true, shiftKey: true }), false)).toBe("pull");
    expect(matchShortcut(k("S", { ctrlKey: true, shiftKey: true }), false)).toBe("stash");
    expect(matchShortcut(k("b", { ctrlKey: true }), false)).toBe("branch");
    expect(matchShortcut(k("f", { ctrlKey: true }), false)).toBe("search");
    expect(matchShortcut(k("/", { ctrlKey: true }), false)).toBe("shortcuts");
    expect(matchShortcut(k(",", { ctrlKey: true }), false)).toBe("settings");
    expect(matchShortcut(k("F5"), false)).toBe("fetch");
  });
  it("Mac 用 ⌘，Ctrl 不算", () => {
    expect(matchShortcut(k("p", { metaKey: true }), true)).toBe("palette");
    expect(matchShortcut(k("p", { ctrlKey: true }), true)).toBe(null);
  });
  it("多按或少按修飾鍵都不算", () => {
    expect(matchShortcut(k("p", { ctrlKey: true, altKey: true }), false)).toBe(null);
    expect(matchShortcut(k("b", { ctrlKey: true, shiftKey: true }), false)).toBe(null);
    expect(matchShortcut(k("p"), false)).toBe(null);
    expect(matchShortcut(k("F5", { ctrlKey: true }), false)).toBe(null);
  });
  it("顯示用的按鍵", () => {
    expect(keyParts("Ctrl+Shift+P", false)).toEqual(["Ctrl", "Shift", "P"]);
    expect(keyParts("Ctrl+Shift+P", true)).toEqual(["⇧", "⌘", "P"]);
    expect(keyParts("F5", true)).toEqual(["F5"]);
  });
});
