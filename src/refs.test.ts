import { describe, expect, it } from "vitest";
import type { Commit, Ref, Refs } from "./ipc/types";
import { baseTip, groupPills, searchCommits } from "./refs";

const ref = (kind: Ref["kind"], name: string, hash: string, remote: string | null = null): Ref =>
  ({ kind, name, hash, remote, upstream: null, ahead: 0, behind: 0, gone: false, remoteHead: false });
const refsOf = (list: Ref[], headBranch: string | null = null, headHash: string | null = null): Refs =>
  ({ headBranch, headHash, refs: list, remotes: [], stashes: [] });
const brief = (r: Refs, hash: string) =>
  (groupPills(r).get(hash) ?? []).map((p) => `${p.name}[${[...p.kinds].sort().join(",")}]`);

describe("groupPills", () => {
  it("同一提交上同名的本機與 origin 分支合成一個標籤", () => {
    const r = refsOf([ref("local", "main", "h1"), ref("remote", "origin/main", "h1", "origin")], "main");
    const p = groupPills(r).get("h1")!;
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ name: "main", local: "main", remote: "origin/main" });
    expect([...p[0].kinds].sort()).toEqual(["head", "remote"]);
  });

  it("不同提交上的同名分支不合併", () => {
    const r = refsOf([ref("local", "main", "h1"), ref("remote", "origin/main", "h2", "origin")]);
    expect(brief(r, "h1")).toEqual(["main[local]"]);
    expect(brief(r, "h2")).toEqual(["main[remote]"]);
  });

  it("origin 以外的遠端保留完整名稱、不和本機合併", () => {
    const r = refsOf([ref("local", "main", "h1"), ref("remote", "upstream/main", "h1", "upstream")]);
    expect(brief(r, "h1")).toEqual(["main[local]", "upstream/main[remote]"]);
  });

  it("遠端名稱含斜線的分支取遠端之後的部分", () => {
    const r = refsOf([ref("remote", "origin/feature/x", "h1", "origin")]);
    expect(groupPills(r).get("h1")![0]).toMatchObject({ name: "feature/x", remote: "origin/feature/x" });
  });

  it("排序：目前分支、本機、遠端、標籤", () => {
    const r = refsOf([
      ref("tag", "v1", "h1"), ref("remote", "upstream/x", "h1", "upstream"),
      ref("local", "other", "h1"), ref("local", "main", "h1"),
    ], "main");
    expect(brief(r, "h1")).toEqual(["main[head]", "other[local]", "upstream/x[remote]", "v1[tag]"]);
  });

  it("標籤與同名分支分開", () => {
    const r = refsOf([ref("local", "v1", "h1"), ref("tag", "v1", "h1")]);
    expect(brief(r, "h1")).toEqual(["v1[local]", "v1[tag]"]);
  });

  it("還沒載入參照時是空的", () => {
    expect(groupPills(null).size).toBe(0);
  });
});

describe("baseTip", () => {
  it("優先用本機 main", () => {
    expect(baseTip(refsOf([ref("local", "develop", "d"), ref("local", "main", "m")], null, "x"))).toBe("m");
  });

  it("沒有本機時用 origin 上的同名分支", () => {
    expect(baseTip(refsOf([ref("remote", "origin/master", "om", "origin")], null, "x"))).toBe("om");
  });

  it("依 main、master、development、develop、trunk 的順序找", () => {
    expect(baseTip(refsOf([ref("local", "trunk", "t"), ref("local", "develop", "d")]))).toBe("d");
  });

  it("都沒有就用 HEAD", () => {
    expect(baseTip(refsOf([ref("local", "feature", "f")], "feature", "f"))).toBe("f");
    expect(baseTip(null)).toBeNull();
  });
});

describe("searchCommits", () => {
  const c = (hash: string, subject: string, author: string): Commit =>
    ({ hash, subject, author, parents: [], email: "", avatar: "", time: 0, body: "" });
  const list = [c("abc123", "修正登入", "小明"), c("def456", "Add README", "Alice")];

  it("比對標題、作者（不分大小寫）與雜湊開頭", () => {
    expect([...searchCommits(list, "登入")!]).toEqual(["abc123"]);
    expect([...searchCommits(list, "alice")!]).toEqual(["def456"]);
    expect([...searchCommits(list, "readme")!]).toEqual(["def456"]);
    expect([...searchCommits(list, "DEF")!]).toEqual(["def456"]);
  });

  it("雜湊只比對開頭", () => {
    expect([...searchCommits(list, "123")!]).toEqual([]);
  });

  it("空白查詢回傳 null（表示不篩選）", () => {
    expect(searchCommits(list, "  ")).toBeNull();
  });
});
