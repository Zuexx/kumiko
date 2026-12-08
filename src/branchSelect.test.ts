import { describe, expect, it } from "vitest";
import { buildJobs, clickSelect, emptySel, planDelete, pruneSelection, refKey, tidyRows, upstreamOffers } from "./branchSelect";
import type { BranchStatus, Ref } from "./ipc/types";

const ref = (name: string, kind: "local" | "remote", extra: Partial<Ref> = {}): Ref => ({
  name, kind, remote: kind === "remote" ? name.split("/")[0] : null, hash: "h", upstream: null, ahead: 0, behind: 0, gone: false, remoteHead: false, ...extra,
});
const st = (name: string, kind: "local" | "remote", merged: boolean, time = 0): BranchStatus => ({ name, kind, merged, unique: merged ? 0 : 2, time });

describe("clickSelect", () => {
  const order = ["local:a", "local:b", "local:c", "local:d", "remote:origin/x", "remote:origin/y"];
  it("一般點擊：只選這個並設定起點", () => {
    const s = clickSelect(emptySel, order, "local:b", {});
    expect([...s.keys]).toEqual(["local:b"]);
    expect(s.anchor).toBe("local:b");
  });
  it("⌘/Ctrl 點擊：加入或取消", () => {
    let s = clickSelect(emptySel, order, "local:a", {});
    s = clickSelect(s, order, "local:c", { toggle: true });
    expect([...s.keys].sort()).toEqual(["local:a", "local:c"]);
    s = clickSelect(s, order, "local:a", { toggle: true });
    expect([...s.keys]).toEqual(["local:c"]);
  });
  it("Shift 點擊：從起點選到這個，取代原本的選取", () => {
    let s = clickSelect(emptySel, order, "local:a", {});
    s = clickSelect(s, order, "local:c", { toggle: true });
    s = clickSelect(s, order, "local:d", { range: true });
    expect([...s.keys].sort()).toEqual(["local:c", "local:d"]);
  });
  it("Shift 點擊：往上選也行", () => {
    let s = clickSelect(emptySel, order, "local:c", {});
    s = clickSelect(s, order, "local:a", { range: true });
    expect([...s.keys].sort()).toEqual(["local:a", "local:b", "local:c"]);
  });
  it("Shift 跨區（本機到遠端）當一般點擊", () => {
    let s = clickSelect(emptySel, order, "local:a", {});
    s = clickSelect(s, order, "remote:origin/y", { range: true });
    expect([...s.keys]).toEqual(["remote:origin/y"]);
  });
  it("沒有起點的 Shift 點擊當一般點擊", () => {
    expect([...clickSelect(emptySel, order, "local:b", { range: true }).keys]).toEqual(["local:b"]);
  });
});

describe("pruneSelection", () => {
  it("拿掉已經不存在的", () => {
    const s = { keys: new Set(["local:a", "local:gone"]), anchor: "local:gone" };
    const p = pruneSelection(s, ["local:a", "local:b"]);
    expect([...p.keys]).toEqual(["local:a"]);
    expect(p.anchor).toBeNull();
  });
  it("沒有變化就回傳同一個物件", () => {
    const s = { keys: new Set(["local:a"]), anchor: "local:a" };
    expect(pruneSelection(s, ["local:a"])).toBe(s);
  });
});

describe("planDelete", () => {
  const refs = [ref("main", "local"), ref("done", "local"), ref("wip", "local"), ref("other", "local"), ref("origin/old", "remote")];
  const status = [st("main", "local", true), st("done", "local", true), st("wip", "local", false), st("other", "local", true), st("origin/old", "remote", true)];
  const ctx = { head: "main", usedBy: new Map([["other", "/r/.worktrees/other"]]) };
  it("分成已合併、未合併、遠端、不能刪", () => {
    const p = planDelete(["local:main", "local:done", "local:wip", "local:other", "remote:origin/old"], refs, status, ctx);
    expect(p.merged.map((x) => x.name)).toEqual(["done"]);
    expect(p.unmerged.map((x) => x.name)).toEqual(["wip"]);
    expect(p.remote.map((x) => x.name)).toEqual(["origin/old"]);
    expect(p.blocked.map((x) => x.name).sort()).toEqual(["main", "other"]);
    expect(p.blocked.find((x) => x.name === "main")!.reason).toMatch(/目前|current/);
    expect(p.blocked.find((x) => x.name === "other")!.reason).toContain("/r/.worktrees/other");
  });
  it("沒有狀態資料的當未合併（比較保守）", () => {
    const p = planDelete(["local:done"], refs, [], ctx);
    expect(p.unmerged.map((x) => x.name)).toEqual(["done"]);
  });
});

describe("buildJobs", () => {
  const refs = [ref("done", "local", { upstream: "origin/done" }), ref("wip", "local"), ref("origin/old", "remote")];
  const status = [st("done", "local", true), st("wip", "local", false), st("origin/old", "remote", true)];
  const plan = planDelete(["local:done", "local:wip", "remote:origin/old"], refs, status, { head: "main", usedBy: new Map() });
  it("只送有勾的；未合併的用 -D", () => {
    const j = buildJobs(plan, new Set(["done", "wip", "origin/old"]), new Set());
    expect(j.local).toEqual([{ name: "done", force: false }, { name: "wip", force: true }]);
    expect(j.remote).toEqual([{ remote: "origin", branch: "old" }]);
  });
  it("沒勾的不送", () => {
    const j = buildJobs(plan, new Set(["done"]), new Set());
    expect(j.local).toEqual([{ name: "done", force: false }]);
    expect(j.remote).toEqual([]);
  });
  it("一併刪除遠端：勾了就加上游，不重複", () => {
    const j = buildJobs(plan, new Set(["done", "origin/old"]), new Set(["origin/done", "origin/old"]));
    expect(j.remote).toEqual([{ remote: "origin", branch: "done" }, { remote: "origin", branch: "old" }]);
  });
});

describe("upstreamOffers", () => {
  it("只列有勾的本機分支的上游，且上游本身不在遠端清單裡", () => {
    const refs = [ref("a", "local", { upstream: "origin/a" }), ref("b", "local", { upstream: "origin/b" }), ref("c", "local"), ref("origin/b", "remote")];
    const status = [st("a", "local", true), st("b", "local", true), st("c", "local", true), st("origin/b", "remote", true)];
    const plan = planDelete(["local:a", "local:b", "local:c", "remote:origin/b"], refs, status, { head: "main", usedBy: new Map() });
    expect(upstreamOffers(plan, new Set(["a", "b", "c", "origin/b"]))).toEqual(["origin/a"]);
    expect(upstreamOffers(plan, new Set(["c"]))).toEqual([]);
  });
  it("上游已經不存在（gone）就不提供", () => {
    const refs = [ref("a", "local", { upstream: "origin/a", gone: true })];
    const plan = planDelete(["local:a"], refs, [st("a", "local", true)], { head: "main", usedBy: new Map() });
    expect(upstreamOffers(plan, new Set(["a"]))).toEqual([]);
  });
});

describe("tidyRows", () => {
  const DAY = 86400;
  const now = 1000 * DAY;
  const refs = [
    ref("main", "local"), ref("merged", "local"), ref("gone", "local", { gone: true }), ref("old", "local"), ref("fresh", "local"),
    ref("origin/r1", "remote"), ref("origin/main", "remote", { remoteHead: true }),
  ];
  const status = [
    st("main", "local", true, now), st("merged", "local", true, now), st("gone", "local", false, now), st("old", "local", false, now - 100 * DAY),
    st("fresh", "local", false, now - DAY), st("origin/r1", "remote", true, now), st("origin/main", "remote", true, now),
  ];
  const ctx = { head: "main", usedBy: new Map<string, string>() };
  const names = (f: Parameters<typeof tidyRows>[3]) => tidyRows(refs, status, ctx, f, now).filter((r) => !r.blocked).map((r) => r.name);
  it("沒有任何條件：所有本機可刪的都列（遠端不列）", () => {
    expect(names({ merged: false, gone: false, stale: false, remote: false })).toEqual(["merged", "gone", "old", "fresh"]);
  });
  it("條件之間是「或」", () => {
    expect(names({ merged: true, gone: true, stale: false, remote: false })).toEqual(["merged", "gone"]);
    expect(names({ merged: false, gone: false, stale: true, remote: false })).toEqual(["old"]);
  });
  it("遠端只在開「遠端」時才列，且不列遠端預設分支", () => {
    expect(names({ merged: true, gone: false, stale: false, remote: true })).toEqual(["merged", "origin/r1"]);
  });
  it("不能刪的（目前分支）仍列出但標灰並附原因", () => {
    const rows = tidyRows(refs, status, ctx, { merged: true, gone: false, stale: false, remote: false }, now);
    const m = rows.find((r) => r.name === "main")!;
    expect(m.blocked).toBeTruthy();
  });
});

describe("refKey", () => {
  it("本機與遠端不同 key", () => {
    expect(refKey(ref("a", "local"))).toBe("local:a");
    expect(refKey(ref("origin/a", "remote"))).toBe("remote:origin/a");
  });
});
