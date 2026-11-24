import { describe, expect, it } from "vitest";
import { SECTIONS, SETTING_DEFAULTS, LAYOUT_SETTINGS, currentSection, loadCloneRoot, loadCloneByOwner } from "./settings";
import { loadTheme } from "./themes";
import { loadSyntax } from "./syntaxScheme";
import { loadStashView } from "./stash";
import { loadFileMenuView } from "./fileMenu";
import { loadOrganizeView } from "./organize";
import { loadFetchInterval } from "./autoFetch";
import { loadConflictView } from "./conflict";
import { loadMergeView } from "./merge";
import { loadPrView } from "./pr";
import { loadUndoView } from "./undo";
import { loadTabView } from "./tabs";
import { loadRefEditView } from "./refEdit";
import { loadNewRepoView } from "./newRepo";
import { loadBlameView, loadDiffLayout, loadHistoryView } from "./history";

const empty = { getItem: () => null, setItem: () => {} };

describe("設定頁", () => {
  it("恢復預設的值和各設定沒存過時讀到的一樣", () => {
    expect(SETTING_DEFAULTS).toEqual({
      theme: loadTheme(),
      syntax: loadSyntax(empty),
      tabView: loadTabView(empty),
      undoView: loadUndoView(empty),
      prView: loadPrView(empty),
      conflictView: loadConflictView(empty),
      mergeView: loadMergeView(empty),
      refEditView: loadRefEditView(empty),
      historyView: loadHistoryView(empty),
      blameView: loadBlameView(empty),
      diffLayout: loadDiffLayout(empty),
      newRepoView: loadNewRepoView(empty),
      stashView: loadStashView(empty),
      fileMenuView: loadFileMenuView(empty),
      organizeView: loadOrganizeView(empty),
      fetchInterval: loadFetchInterval(empty),
      cloneRoot: loadCloneRoot(empty),
      cloneByOwner: loadCloneByOwner(empty),
    });
  });

  it("每個設定都排進某個分類，而且只出現一次", () => {
    const keys = SECTIONS.flatMap((s) => s.keys);
    expect(keys.sort()).toEqual(Object.keys(SETTING_DEFAULTS).sort());
  });

  it("下載位置的設定：預設空字串與勾選，存過的讀得回來", () => {
    expect(SETTING_DEFAULTS.cloneRoot).toBe("");
    expect(SETTING_DEFAULTS.cloneByOwner).toBe(true);
    const mem = (v: string | null) => ({ getItem: () => v, setItem: () => {} });
    expect(loadCloneRoot(mem("/data/repos"))).toBe("/data/repos");
    expect(loadCloneByOwner(mem("false"))).toBe(false);
    expect(loadCloneByOwner(mem("true"))).toBe(true);
    expect(loadCloneByOwner(mem("壞"))).toBe(true);
  });

  it("版面設定的每個選項都有縮圖，預設值是其中一個選項", () => {
    for (const [key, s] of Object.entries(LAYOUT_SETTINGS)) {
      expect(s.opts.length).toBeGreaterThan(1);
      for (const o of s.opts) expect(o.rects.length).toBeGreaterThan(0);
      expect(s.opts.map((o) => o.id)).toContain(SETTING_DEFAULTS[key as keyof typeof SETTING_DEFAULTS]);
    }
  });

  it("標籤與分支的編輯方式放在「編輯與確認」", () => {
    expect(SECTIONS.find((s) => s.id === "confirm")!.keys).toContain("refEditView");
    expect(LAYOUT_SETTINGS.refEditView.opts.map((o) => o.id)).toEqual(["A", "B"]);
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
