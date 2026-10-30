import { describe, expect, it } from "vitest";
import { parseDiff } from "./diff";
import { pairs, splitRows } from "./splitDiff";

const TEXT = [
  "@@ -1,6 +1,6 @@",
  " a",
  "-b",
  "-c",
  "+B",
  " d",
  "+e",
  " f",
  "-g",
  "\\ No newline at end of file",
  "+G",
].join("\n");

describe("pairs", () => {
  it("連續的刪除接新增依序配對，兩個方向都查得到", () => {
    const lines = parseDiff(TEXT);
    const p = pairs(lines);
    // 索引：0 hunk, 1 a, 2 -b, 3 -c, 4 +B, 5 d, 6 +e, 7 f, 8 -g, 9 note, 10 +G
    expect(p.get(2)).toBe(4);
    expect(p.get(4)).toBe(2);
    expect(p.has(3)).toBe(false);
    expect(p.has(6)).toBe(false);
    expect(p.get(8)).toBe(10);
  });
});

describe("splitRows", () => {
  it("情境行兩邊都有，刪除新增左右對齊，少的一邊補空", () => {
    const lines = parseDiff(TEXT);
    expect(splitRows(lines)).toEqual([
      { hunk: 0 },
      { l: 1, r: 1 },
      { l: 2, r: 4 },
      { l: 3, r: null },
      { l: 5, r: 5 },
      { l: null, r: 6 },
      { l: 7, r: 7 },
      { l: 8, r: 10 },
      { note: 9 },
    ]);
  });
});
