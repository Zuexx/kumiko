import { describe, expect, it } from "vitest";
import { tokens, wordDiff } from "./wordDiff";

const show = (segs: { t: string; ch: boolean }[]) => segs.map((s) => (s.ch ? `[${s.t}]` : s.t)).join("");

describe("tokens", () => {
  it("英數底線連成一個詞，空白連成一段，其他字元各自一個，中文一字一個", () => {
    expect(tokens("if (col_1 === -1)  中文")).toEqual(["if", " ", "(", "col_1", " ", "=", "=", "=", " ", "-", "1", ")", "  ", "中", "文"]);
  });
});

describe("wordDiff", () => {
  it("只標出真正改變的詞", () => {
    const d = wordDiff("    if (col === -1) col = lanes.length;", "    if (col < 0) col = firstFree(lanes);")!;
    expect(show(d.a)).toBe("    if (col [=== -1]) col = lanes[.length];");
    expect(show(d.b)).toBe("    if (col [< 0]) col = [firstFree(]lanes[)];");
  });

  it("兩段變更之間只隔著空白時合併成一段", () => {
    const d = wordDiff("a b c", "a x y c")!;
    expect(d.b).toEqual([{ t: "a ", ch: false }, { t: "x y ", ch: true }, { t: "c", ch: false }]);
  });

  it("整行重寫（相同的詞不到三成）時不標", () => {
    expect(wordDiff("const lanes = [];", "return widest(rows);")).toBeNull();
  });

  it("太長的行不標", () => {
    expect(wordDiff("x".repeat(501), "y" + "x".repeat(500))).toBeNull();
  });

  it("一模一樣時沒有變更片段", () => {
    const d = wordDiff("abc", "abc")!;
    expect(d.a).toEqual([{ t: "abc", ch: false }]);
  });

  it("空行對有內容的行：不標", () => {
    expect(wordDiff("", "abc")).toBeNull();
  });
});
