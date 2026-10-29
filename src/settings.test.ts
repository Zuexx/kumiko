import { describe, expect, it } from "vitest";
import { SECTIONS, SETTING_DEFAULTS, LAYOUT_SETTINGS, currentSection } from "./settings";
import { loadTheme } from "./themes";
import { loadConflictView } from "./conflict";
import { loadMergeView } from "./merge";
import { loadPrView } from "./pr";
import { loadUndoView } from "./undo";
import { loadTabView } from "./tabs";

const empty = { getItem: () => null, setItem: () => {} };

describe("設定頁", () => {
  it("恢復預設的值和各設定沒存過時讀到的一樣", () => {
    expect(SETTING_DEFAULTS).toEqual({
      theme: loadTheme(),
      tabView: loadTabView(empty),
      undoView: loadUndoView(empty),
      prView: loadPrView(empty),
      conflictView: loadConflictView(empty),
      mergeView: loadMergeView(empty),
    });
  });

  it("每個設定都排進某個分類，而且只出現一次", () => {
    const keys = SECTIONS.flatMap((s) => s.keys);
    expect(keys.sort()).toEqual(Object.keys(SETTING_DEFAULTS).sort());
  });

  it("版面設定的每個選項都有縮圖，預設值是其中一個選項", () => {
    for (const [key, s] of Object.entries(LAYOUT_SETTINGS)) {
      expect(s.opts.length).toBeGreaterThan(1);
      for (const o of s.opts) expect(o.rects.length).toBeGreaterThan(0);
      expect(s.opts.map((o) => o.id)).toContain(SETTING_DEFAULTS[key as keyof typeof SETTING_DEFAULTS]);
    }
  });

  it("捲動時左邊亮起畫面頂端所在的分類", () => {
    const tops = [{ id: "look", top: 0 }, { id: "layout", top: 400 }, { id: "confirm", top: 900 }];
    expect(currentSection(tops, 0)).toBe("look");
    expect(currentSection(tops, 380)).toBe("layout");
    expect(currentSection(tops, 899)).toBe("confirm");
    expect(currentSection(tops, 5000)).toBe("confirm");
  });

  it("捲到底時亮起最後一個分類，即使它的標題沒到頂端", () => {
    const tops = [{ id: "look", top: 0 }, { id: "layout", top: 400 }, { id: "acct", top: 900 }];
    expect(currentSection(tops, 600, true)).toBe("acct");
  });
});
