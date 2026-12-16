import { describe, expect, it } from "vitest";
import type { PrThread } from "./ipc/types";
import type { DiffLine } from "./diff";
import { anchorOf, lineLabel, placeThreads, rangeOf, threadChanged, threadCounts } from "./lineComments";

const add = (n: number): DiffLine => ({ kind: "add", text: "", n });
const del = (o: number): DiffLine => ({ kind: "del", text: "", o });
const ctx = (o: number, n: number): DiffLine => ({ kind: "ctx", text: "", o, n });
const hunk: DiffLine = { kind: "hunk", text: "@@" };
const th = (o: Partial<PrThread>): PrThread => ({
  id: "1", status: "active", resolvable: true, system: false, path: "a.ts", side: "new", start: 1, end: 1, comments: [], ...o,
});

describe("anchorOf", () => {
  it("add／ctx 用新檔行號，del 用舊檔行號，hunk／note 沒有", () => {
    expect(anchorOf(add(5))).toEqual({ side: "new", line: 5 });
    expect(anchorOf(ctx(4, 6))).toEqual({ side: "new", line: 6 });
    expect(anchorOf(del(3))).toEqual({ side: "old", line: 3 });
    expect(anchorOf(hunk)).toBeNull();
    expect(anchorOf({ kind: "note", text: "x" })).toBeNull();
  });
});

describe("rangeOf", () => {
  it("跨 add／del 混合時只取最後一行的 side", () => {
    expect(rangeOf([add(10), del(7), add(11)])).toEqual({ side: "new", start: 10, end: 11 });
    expect(rangeOf([add(10), add(11), del(7)])).toEqual({ side: "old", start: 7, end: 7 });
  });
  it("全部沒有行號回 null", () => {
    expect(rangeOf([hunk])).toBeNull();
    expect(rangeOf([])).toBeNull();
  });
});

describe("placeThreads", () => {
  const lines: DiffLine[] = [hunk, ctx(12, 12), del(13), add(13), add(14), add(15)];
  it("新檔 13–15 行的串掛在 n==15 那列，舊檔第 13 行的串掛在 del 列", () => {
    const a = th({ id: "1", start: 13, end: 15 });
    const b = th({ id: "2", side: "old", start: 13, end: 13 });
    const { at, unplaced } = placeThreads(lines, [a, b], "a.ts");
    expect(at.get(5)).toEqual([a]);
    expect(at.get(2)).toEqual([b]);
    expect(unplaced).toEqual([]);
  });
  it("找不到的進 unplaced，別的檔案與 system 的串不出現", () => {
    const lost = th({ id: "3", start: 99, end: 99 });
    const { at, unplaced } = placeThreads(lines, [lost, th({ id: "4", path: "b.ts" }), th({ id: "5", system: true })], "a.ts");
    expect(unplaced).toEqual([lost]);
    expect(at.size).toBe(0);
  });
});

describe("threadCounts", () => {
  it("路徑 → 非 system 串數", () => {
    const m = threadCounts([th({}), th({ id: "2" }), th({ id: "3", path: "b.ts" }), th({ id: "4", system: true }), th({ id: "5", path: null })]);
    expect([...m]).toEqual([["a.ts", 2], ["b.ts", 1]]);
  });
});

describe("lineLabel", () => {
  it("單行與多行", () => {
    expect(lineLabel(12, 12)).toBe("第 12 行");
    expect(lineLabel(12, 15)).toBe("第 12–15 行");
  });
});

describe("threadChanged", () => {
  const lines: DiffLine[] = [hunk, ctx(12, 12), add(13)];
  it("放得進目前差異就沒變更", () => {
    expect(threadChanged(th({ end: 13 }), lines)).toBe(false);
  });
  it("行號對不上、或檔案已不在差異裡算變更", () => {
    expect(threadChanged(th({ end: 40 }), lines)).toBe(true);
    expect(threadChanged(th({ end: 13 }), undefined)).toBe(true);
  });
  it("沒有差異內容（二進位或太大）、沒有行號的串不標", () => {
    expect(threadChanged(th({ end: 40 }), null)).toBe(false);
    expect(threadChanged(th({ start: null, end: null }), lines)).toBe(false);
    expect(threadChanged(th({ path: null }), undefined)).toBe(false);
  });
});
