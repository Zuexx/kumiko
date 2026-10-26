import { describe, expect, it } from "vitest";
import { ancestors, edgeLit, focusBranch, layoutGraph, type GraphRow } from "./graph";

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

describe("layoutGraph 車道來源", () => {
  it("每條車道記著是哪個子提交連下來的", () => {
    const g = layoutGraph(merged);
    expect(g.rows[0].afterFrom).toEqual(["m", "m"]);
    // f 那列：主線車道仍是 m 連往 b 的線；f 自己的車道換成 f 連往 a
    expect(g.rows[1]).toMatchObject({ before: ["b", "f"], beforeFrom: ["m", "m"], after: ["b", "a"], afterFrom: ["m", "f"] });
    expect(g.rows[2].afterFrom).toEqual(["b", "f"]);
  });
});

describe("edgeLit", () => {
  const focus = { set: new Set(["m", "b", "a"]), fork: new Set<string>() };

  it("沒有聚焦也沒有搜尋時全部亮", () => {
    expect(edgeLit("m", "f", "m", null, null)).toBe(true);
  });

  it("聚焦時兩端都在分支上才亮，不看這一列是哪個提交", () => {
    expect(edgeLit("m", "b", "f", focus, null)).toBe(true);
    // 已合併的分支沿主線聚焦時，合併提交連到旁支的線不該亮
    expect(edgeLit("m", "f", "m", focus, null)).toBe(false);
    expect(edgeLit("f", "a", "f", focus, null)).toBe(false);
  });

  it("搜尋時照舊依這一列的提交是否符合", () => {
    const matches = new Set(["f"]);
    expect(edgeLit("m", "b", "f", null, matches)).toBe(true);
    expect(edgeLit("m", "b", "b", null, matches)).toBe(false);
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

  it("已合併回主線的分支只標它自己帶進來的提交、分岔點與合併點", () => {
    //  m2  合併 g
    //  |\n    //  | g2
    //  | g1
    //  m1 |  合併 f（更早）
    //  |\ |
    //  | f |
    //  |/  |
    //  b --+
    //  a
    const r: GraphRow[] = [
      { hash: "m2", parents: ["m1", "g2"] },
      { hash: "g2", parents: ["g1"] },
      { hash: "g1", parents: ["b"] },
      { hash: "m1", parents: ["b", "f"] },
      { hash: "f", parents: ["b"] },
      { hash: "b", parents: ["a"] },
      { hash: "a", parents: [] },
    ];
    const f = focusBranch("g2", "m2", parentsOf(r));
    expect(f.set).toEqual(new Set(["g2", "g1", "b", "m2"]));
    expect(f.fork).toEqual(new Set(["b"]));
    // 同一條主線上較早合併的分支也一樣
    expect(focusBranch("f", "m2", parentsOf(r)).set).toEqual(new Set(["f", "b", "m1"]));
  });

  it("主幹自己（或快轉進去的分支）沿第一父提交標出一段", () => {
    const f = focusBranch("b", "b", parentsOf(rows));
    expect([...f.set]).toEqual(["b", "a"]);
    expect(f.fork.size).toBe(0);
  });
});
