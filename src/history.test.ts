import { describe, expect, it } from "vitest";
import {
  ageLevels, blameBlocks, effectiveLayout, gapsBetween, historyNote,
  loadBlameView, loadDiffIgnoreWs, loadDiffLayout, loadDiffWords, loadHistoryView,
  saveDiffLayout, saveHistoryView,
} from "./history";

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe("設定存讀", () => {
  it("預設：歷史 A、追溯 A、差異自動、不忽略空白、標示字詞", () => {
    const s = mem();
    expect(loadHistoryView(s)).toBe("A");
    expect(loadBlameView(s)).toBe("A");
    expect(loadDiffLayout(s)).toBe("auto");
    expect(loadDiffIgnoreWs(s)).toBe(false);
    expect(loadDiffWords(s)).toBe(true);
  });
  it("存了就讀得回來，亂值用預設", () => {
    const s = mem({ "kumiko.blameView": "Z", "kumiko.diffWords": "false", "kumiko.diffIgnoreWs": "true" });
    saveHistoryView("C", s);
    saveDiffLayout("split", s);
    expect(loadHistoryView(s)).toBe("C");
    expect(loadDiffLayout(s)).toBe("split");
    expect(loadBlameView(s)).toBe("A");
    expect(loadDiffWords(s)).toBe(false);
    expect(loadDiffIgnoreWs(s)).toBe(true);
  });
});

describe("effectiveLayout", () => {
  it("自動：900px 以上並排", () => {
    expect(effectiveLayout("auto", 900, false)).toBe("split");
    expect(effectiveLayout("auto", 899, false)).toBe("unified");
  });
  it("明確指定就照用；有逐行留言一律單欄", () => {
    expect(effectiveLayout("split", 300, false)).toBe("split");
    expect(effectiveLayout("unified", 2000, false)).toBe("unified");
    expect(effectiveLayout("split", 2000, true)).toBe("unified");
  });
});

describe("blameBlocks", () => {
  it("同一個提交連續的行只有第一行標記", () => {
    expect(blameBlocks([{ c: 0 }, { c: 0 }, { c: 1 }, { c: 0 }, { c: 0 }])).toEqual([true, false, true, true, false]);
  });
});

describe("ageLevels", () => {
  it("最新 0、最舊 5，尚未提交 -1", () => {
    const cs = [{ time: 100, uncommitted: false }, { time: 600, uncommitted: false }, { time: 350, uncommitted: false }, { time: 0, uncommitted: true }];
    expect(ageLevels(cs)).toEqual([5, 0, 3, -1]);
  });
  it("依先後名次分級，不被很舊的一個提交壓扁", () => {
    const day = 86400;
    const cs = [0, 1, 2, 9, 200].map((d) => ({ time: 1e9 - d * day, uncommitted: false }));
    expect(ageLevels(cs)).toEqual([0, 1, 3, 4, 5]);
  });
  it("時間都一樣時都算最新", () => {
    expect(ageLevels([{ time: 5, uncommitted: false }, { time: 5, uncommitted: false }])).toEqual([0, 0]);
  });
});

describe("historyNote", () => {
  const e = (path: string, origPath: string | null = null) => ({ path, origPath });
  it("寫出筆數與改名前的檔名", () => {
    expect(historyNote([e("b.ts"), e("b.ts", "a.ts"), e("a.ts")], false)).toBe("以上 3 個提交改過這個檔案，含改名前的 a.ts");
  });
  it("沒有改名、超過上限", () => {
    expect(historyNote([e("a.ts")], true)).toBe("只列出最近 1 個改過這個檔案的提交");
  });
});

describe("gapsBetween", () => {
  it("兩筆之間有幾個沒改這個檔案的提交；不在提交圖範圍內的回 null", () => {
    const graph = ["h1", "x", "h2", "y", "z", "h3"];
    expect(gapsBetween(["h1", "h2", "h3", "h4"], graph)).toEqual([1, 2, null, null]);
  });
});
