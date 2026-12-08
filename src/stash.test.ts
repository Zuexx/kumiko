import { describe, expect, it } from "vitest";
import { loadStashView, saveStashView, stashLabel, withStashes } from "./stash";
import type { Stash } from "./ipc/types";

const kv = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

const st = (i: number, base: string | null, message = `On main: s${i}`): Stash =>
  ({ name: `stash@{${i}}`, hash: `s${i}`, message, time: 0, base });

describe("stashLabel", () => {
  it("拿掉 On 分支前綴", () => {
    expect(stashLabel("On main: 登入頁做到一半")).toEqual({ branch: "main", text: "登入頁做到一半", named: true });
  });
  it("沒寫訊息的 WIP 留下提交摘要", () => {
    expect(stashLabel("WIP on feature/x: 5f61aa8 打包安裝檔")).toEqual({ branch: "feature/x", text: "5f61aa8 打包安裝檔", named: false });
  });
  it("訊息裡的冒號不影響", () => {
    expect(stashLabel("On main: 修正：登入")).toEqual({ branch: "main", text: "修正：登入", named: true });
  });
  it("看不懂的格式原樣顯示", () => {
    expect(stashLabel("Kumiko：拖放合併前自動存入")).toEqual({ branch: null, text: "Kumiko：拖放合併前自動存入", named: true });
  });
});

describe("withStashes", () => {
  const rows = [
    { hash: "a", parents: ["b"] },
    { hash: "b", parents: ["c"] },
    { hash: "c", parents: [] },
  ];
  it("暫存插在它的基礎提交正上方", () => {
    const out = withStashes(rows, [st(0, "b")]);
    expect(out.map((r) => r.hash)).toEqual(["a", "s0", "b", "c"]);
    expect(out[1]).toMatchObject({ parents: ["b"], stash: { name: "stash@{0}" } });
  });
  it("同一個基礎的新的在上面", () => {
    expect(withStashes(rows, [st(0, "c"), st(1, "c")]).map((r) => r.hash)).toEqual(["a", "b", "s0", "s1", "c"]);
  });
  it("基礎不在已載入的提交裡、或沒有基礎就不畫", () => {
    expect(withStashes(rows, [st(0, "zzz"), st(1, null)]).map((r) => r.hash)).toEqual(["a", "b", "c"]);
  });
  it("沒有暫存時回傳同一個陣列", () => {
    expect(withStashes(rows, [])).toBe(rows);
  });
});

describe("版面設定", () => {
  it("預設 A，存了就讀回來，亂值回預設", () => {
    expect(loadStashView(kv())).toBe("A");
    const s = kv();
    saveStashView("C", s);
    expect(loadStashView(s)).toBe("C");
    expect(loadStashView(kv({ "kumiko.stashView": "Z" }))).toBe("A");
  });
});
