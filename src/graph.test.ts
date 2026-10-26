import { describe, expect, it } from "vitest";
import { ancestors, focusBranch, layoutGraph, type GraphRow } from "./graph";

// 由新到舊排列，跟 log 輸出一樣
const linear: GraphRow[] = [
  { hash: "c", parents: ["b"] },
  { hash: "b", parents: ["a"] },
  { hash: "a", parents: [] },
];

//  m   合併 f 進 main
//  |\
//  | f
//  b |
//  |/
//  a
const merged: GraphRow[] = [
  { hash: "m", parents: ["b", "f"] },
  { hash: "f", parents: ["a"] },
  { hash: "b", parents: ["a"] },
  { hash: "a", parents: [] },
];

const parentsOf = (rows: GraphRow[]) => new Map(rows.map((r) => [r.hash, r.parents]));

describe("layoutGraph", () => {
  it("直線歷史只用一條車道", () => {
    const g = layoutGraph(linear);
    expect(g.maxLanes).toBe(1);
    expect(g.rows.map((r) => r.col)).toEqual([0, 0, 0]);
    expect(g.rows[2].after).toEqual([]);
  });

  it("合併提交把第二個父提交開在新車道，分岔點收回同一條", () => {
    const g = layoutGraph(merged);
    expect(g.maxLanes).toBe(2);
    expect(g.rows[0]).toMatchObject({ col: 0, after: ["b", "f"], extra: [1] });
    expect(g.rows[1].col).toBe(1); // f 在第二條車道
    expect(g.rows[2].col).toBe(0); // b 回到主線
    expect(g.rows[3]).toMatchObject({ col: 0, before: ["a", "a"], after: [] });
  });

  it("沒有子提交的分支頭開在空出來的車道", () => {
    const rows: GraphRow[] = [
      { hash: "x", parents: ["a"] },
      { hash: "y", parents: ["a"] },
      { hash: "a", parents: [] },
    ];
    const g = layoutGraph(rows);
    expect(g.rows.map((r) => r.col)).toEqual([0, 1, 0]);
  });
});

describe("ancestors", () => {
  it("包含自己與所有已載入的祖先", () => {
    expect(ancestors("m", parentsOf(merged))).toEqual(new Set(["m", "b", "f", "a"]));
  });

  it("沒載入的提交不算", () => {
    expect(ancestors("zzz", parentsOf(merged)).size).toBe(0);
  });
});

describe("focusBranch", () => {
  //  f2  feature
  //  f1
  //  | b  main
  //  |/
  //  a
  const rows: GraphRow[] = [
    { hash: "f2", parents: ["f1"] },
    { hash: "b", parents: ["a"] },
    { hash: "f1", parents: ["a"] },
    { hash: "a", parents: [] },
  ];

  it("標出分支獨有的提交與分岔點", () => {
    const f = focusBranch("f2", "b", parentsOf(rows));
    expect(f.set).toEqual(new Set(["f2", "f1", "a"]));
    expect(f.fork).toEqual(new Set(["a"]));
  });

  it("已合併回主線的分支改沿第一父提交標出一段", () => {
    const f = focusBranch("b", "b", parentsOf(rows));
    expect([...f.set]).toEqual(["b", "a"]);
    expect(f.fork.size).toBe(0);
  });
});
