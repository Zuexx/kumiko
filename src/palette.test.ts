import { describe, expect, it } from "vitest";
import { fuzzy, loadRecent, paletteResults, parseQuery, pushRecent, saveRecent, type PalItem } from "./palette";

describe("輸入的前綴", () => {
  it("> 動作、@ 分支、# 提交、/ 檔案，其他是全部", () => {
    expect(parseQuery("")).toEqual({ mode: "all", text: "" });
    expect(parseQuery("  fix ")).toEqual({ mode: "all", text: "fix" });
    expect(parseQuery(">推")).toEqual({ mode: "act", text: "推" });
    expect(parseQuery("@ main")).toEqual({ mode: "branch", text: "main" });
    expect(parseQuery("#a1b2")).toEqual({ mode: "commit", text: "a1b2" });
    expect(parseQuery("/src")).toEqual({ mode: "file", text: "src" });
  });
});

describe("模糊比對", () => {
  it("連續字串最好，越前面越好；不分大小寫", () => {
    const a = fuzzy("fix", "fix/scroll")!, b = fuzzy("fix", "origin/fix/login")!;
    expect(a.score).toBeGreaterThan(b.score);
    expect(a.hits).toEqual([0, 1, 2]);
    expect(fuzzy("FIX", "fix/scroll")).not.toBeNull();
  });
  it("跳著打也找得到，但分數比連續的低", () => {
    const s = fuzzy("fsc", "fix/scroll")!;
    expect(s.hits).toEqual([0, 4, 5]);
    expect(s.score).toBeLessThan(fuzzy("scr", "fix/scroll")!.score);
    expect(fuzzy("xyz", "fix/scroll")).toBeNull();
  });
});

const items: PalItem[] = [
  { id: "act:push", group: "act", label: "推送" },
  { id: "act:fetch", group: "act", label: "擷取" },
  { id: "act:forcepush", group: "act", label: "建立分支…" },
  { id: "br:fix/scroll", group: "branch", label: "fix/scroll" },
  { id: "br:main", group: "branch", label: "main" },
  { id: "c:1", group: "commit", label: "fix: toolbar 小字被切掉", hay: "9c8d7e6 Zuexx" },
  { id: "c:2", group: "commit", label: "f i x 不連續的不算", hay: "1111111 Zuexx" },
  { id: "f:src/fixtures/a.ts", group: "file", label: "src/fixtures/a.ts" },
];

describe("結果", () => {
  it("沒打字：最近用過在最前面，其餘動作接著列", () => {
    const g = paletteResults(items, "", ["br:main", "act:fetch", "gone"]);
    expect(g.map((x) => x.group)).toEqual(["recent", "act"]);
    expect(g[0].items.map((x) => x.item.id)).toEqual(["br:main", "act:fetch"]);
    expect(g[1].items.map((x) => x.item.id)).toEqual(["act:push", "act:forcepush"]);
  });
  it("打字：依動作、分支、提交、檔案分組；提交只算連續的字", () => {
    const g = paletteResults(items, "fix", []);
    expect(g.map((x) => x.group)).toEqual(["branch", "commit", "file"]);
    expect(g[1].items.map((x) => x.item.id)).toEqual(["c:1"]);
  });
  it("提交可以用編號或作者找", () => {
    expect(paletteResults(items, "#9c8d", [])[0].items.map((x) => x.item.id)).toEqual(["c:1"]);
  });
  it("前綴只列那一類；沒打字時列全部", () => {
    expect(paletteResults(items, ">", []).map((x) => x.group)).toEqual(["act"]);
    expect(paletteResults(items, "@", [])[0].items.length).toBe(2);
    expect(paletteResults(items, "@fix", [])[0].items.map((x) => x.item.id)).toEqual(["br:fix/scroll"]);
  });
  it("每組最多 limit 筆", () => {
    const many: PalItem[] = Array.from({ length: 30 }, (_, i) => ({ id: "c" + i, group: "commit", label: "修正 " + i }));
    expect(paletteResults(many, "修正", [], 6)[0].items.length).toBe(6);
  });
});

describe("最近用過", () => {
  it("新的放最前面、不重複、最多 8 筆，存在 localStorage", () => {
    let l: string[] = [];
    for (let i = 0; i < 10; i++) l = pushRecent(l, "a" + i);
    l = pushRecent(l, "a5");
    expect(l[0]).toBe("a5");
    expect(l.length).toBe(8);
    expect(new Set(l).size).toBe(8);
    const m = new Map<string, string>();
    const kv = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadRecent(kv)).toEqual([]);
    saveRecent(l, kv);
    expect(loadRecent(kv)).toEqual(l);
    m.set("kumiko.paletteRecent", "壞掉");
    expect(loadRecent(kv)).toEqual([]);
  });
});
