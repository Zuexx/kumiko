import { describe, expect, it } from "vitest";
import type { Ref, Refs } from "./ipc/types";
import { isHidden, loadHidden, refFull, saveHidden, toggleHidden, visibleRefs } from "./hidden";

const ref = (o: Partial<Ref>): Ref =>
  ({ name: "x", kind: "local", remote: null, hash: "h", upstream: null, ahead: 0, behind: 0, gone: false, remoteHead: false, ...o });
const kv = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("藏起來的分支", () => {
  it("完整名稱：本機、遠端；標籤不能藏", () => {
    expect(refFull(ref({ name: "feat/a" }))).toBe("refs/heads/feat/a");
    expect(refFull(ref({ name: "origin/feat/a", kind: "remote", remote: "origin" }))).toBe("refs/remotes/origin/feat/a");
    expect(refFull(ref({ name: "v1", kind: "tag" }))).toBeNull();
  });
  it("每個儲存庫各自記，清空就刪掉那一筆，壞掉的值當成沒有", () => {
    const s = kv();
    expect(loadHidden("D:/a", s).size).toBe(0);
    saveHidden("D:/a", new Set(["refs/heads/x"]), s);
    saveHidden("D:/b", new Set(["refs/heads/y"]), s);
    expect([...loadHidden("D:/a", s)]).toEqual(["refs/heads/x"]);
    expect([...loadHidden("D:/b", s)]).toEqual(["refs/heads/y"]);
    saveHidden("D:/a", new Set(), s);
    expect(JSON.parse(s.m.get("kumiko.hidden")!)).toEqual({ "D:/b": ["refs/heads/y"] });
    s.m.set("kumiko.hidden", "壞掉");
    expect(loadHidden("D:/b", s).size).toBe(0);
    s.m.set("kumiko.hidden", JSON.stringify({ "D:/b": "不是陣列" }));
    expect(loadHidden("D:/b", s).size).toBe(0);
  });
  it("目前分支一律顯示；提交圖標籤拿掉藏起來的分支", () => {
    const refs: Refs = {
      headBranch: "main", headHash: "h", remotes: ["origin"], stashes: [],
      refs: [ref({ name: "main" }), ref({ name: "side" }), ref({ name: "origin/side", kind: "remote", remote: "origin" }), ref({ name: "v1", kind: "tag" })],
    };
    const h = new Set(["refs/heads/main", "refs/heads/side"]);
    expect(isHidden(refs.refs[0], h, "main")).toBe(false);
    expect(isHidden(refs.refs[1], h, "main")).toBe(true);
    expect(visibleRefs(refs, h)!.refs.map((r) => r.name)).toEqual(["main", "origin/side", "v1"]);
    expect(visibleRefs(refs, new Set())).toBe(refs);
    expect(visibleRefs(null, h)).toBeNull();
  });
  it("一次切換多個：全都藏著才全部顯示，否則全部藏起來", () => {
    const a = toggleHidden(new Set(["x"]), ["x", "y"]);
    expect([...a].sort()).toEqual(["x", "y"]);
    expect([...toggleHidden(a, ["x", "y"])]).toEqual([]);
    expect([...toggleHidden(new Set(), ["x"])]).toEqual(["x"]);
  });
});
