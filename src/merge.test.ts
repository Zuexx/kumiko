import { describe, expect, it } from "vitest";
import type { MergePreview, Refs } from "./ipc/types";
import { canDrop, defaultMergeMsg, loadMergeView, makesCommit, mergeCopy, mergeMessageArg, saveMergeView, type Rich } from "./merge";

const ref = (name: string, kind: "local" | "remote" | "tag") =>
  ({ name, kind, remote: kind === "remote" ? "origin" : null, hash: "a", upstream: null, ahead: 0, behind: 0, gone: false, remoteHead: false });
const refs: Refs = {
  headBranch: "main", headHash: "a", remotes: ["origin"], stashes: [],
  refs: [ref("main", "local"), ref("feat", "local"), ref("origin/feat", "remote"), ref("v1", "tag")],
};
const pv = (o: Partial<MergePreview>): MergePreview => ({ kind: "merge", sourceOnly: 2, targetOnly: 1, needSwitch: false, dirty: false, ...o });
const text = (r: Rich) => r.map((x) => (typeof x === "string" ? x : x.b)).join("");

describe("canDrop", () => {
  it("只能放到別的本機分支", () => {
    expect(canDrop("feat", "main", refs)).toBe(true);
    expect(canDrop("origin/feat", "main", refs)).toBe(true);
    expect(canDrop("main", "main", refs)).toBe(false);
    expect(canDrop("main", "origin/feat", refs)).toBe(false);
    expect(canDrop("main", "v1", refs)).toBe(false);
    expect(canDrop("main", null, refs)).toBe(false);
  });
});

describe("mergeCopy", () => {
  it("一般合併：說明、一步、附衝突提醒", () => {
    const c = mergeCopy(pv({}), "feat", "main", "main", false);
    expect(text(c.lead)).toContain("main 會多一筆合併提交，把 feat 的 2 筆提交帶進來");
    expect(c.steps.map(text)).toEqual(["把 feat 合併進 main"]);
    expect([c.note, c.ok, c.stash, c.afterLabel]).toEqual([true, "合併", false, "合併後"]);
  });
  it("快轉：按鈕是快轉、沒有衝突提醒；勾選後改回合併", () => {
    const c = mergeCopy(pv({ kind: "ff", targetOnly: 0 }), "main", "old", "old", false);
    expect(text(c.lead)).toContain("往前移");
    expect([c.note, c.ok, c.afterLabel]).toEqual([false, "快轉", "快轉後"]);
    expect(c.steps.map(text)).toEqual(["把 old 往前移到 main"]);
    const n = mergeCopy(pv({ kind: "ff", targetOnly: 0 }), "main", "old", "old", true);
    expect([n.note, n.ok, n.afterLabel]).toEqual([true, "合併", "合併後"]);
  });
  it("要先切換：多一步、按鈕改字", () => {
    const c = mergeCopy(pv({ needSwitch: true }), "main", "feat", "main", false);
    expect(c.steps.map(text)).toEqual(["先切換到 feat（目前在 main）", "把 main 合併進 feat"]);
    expect([c.ok, c.stash]).toEqual(["切換並合併", false]);
  });
  it("要切換又有未提交變更：存入暫存區", () => {
    const c = mergeCopy(pv({ needSwitch: true, dirty: true }), "main", "feat", "main", false);
    expect([c.ok, c.stash]).toEqual(["存入暫存區並合併", true]);
  });
  it("有變更但不用切換：不存入暫存區", () => {
    expect(mergeCopy(pv({ dirty: true }), "feat", "main", "main", false).stash).toBe(false);
  });
  it("已包含：沒有步驟也沒有執行按鈕", () => {
    const c = mergeCopy(pv({ kind: "included", sourceOnly: 0 }), "old", "main", "main", false);
    expect(text(c.lead)).toContain("已經包含");
    expect([c.steps.length, c.ok, c.note, c.stash]).toEqual([0, null, false, false]);
  });
  it("分離 HEAD 時切換步驟寫明", () => {
    const c = mergeCopy(pv({ needSwitch: true }), "main", "feat", null, false);
    expect(text(c.steps[0])).toBe("先切換到 feat（目前不在任何分支上）");
  });
});

describe("確認方式設定", () => {
  it("預設 A，存了讀回，亂值退回 A", () => {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadMergeView(s)).toBe("A");
    saveMergeView("C", s);
    expect(loadMergeView(s)).toBe("C");
    m.set("kumiko.mergeView", "Z");
    expect(loadMergeView(s)).toBe("A");
    expect(loadMergeView(undefined)).toBe("A");
  });
});

describe("合併訊息", () => {
  const pv = (kind: MergePreview["kind"]): MergePreview => ({ kind, sourceOnly: 1, targetOnly: 1, needSwitch: false, dirty: false });
  it("只有會產生合併提交時才要訊息", () => {
    expect(makesCommit(pv("merge"), false)).toBe(true);
    expect(makesCommit(pv("ff"), false)).toBe(false);
    expect(makesCommit(pv("ff"), true)).toBe(true);
    expect(makesCommit(pv("included"), true)).toBe(false);
  });
  it("預填和 git 一樣：main／master 不加 into，遠端分支寫 remote-tracking", () => {
    expect(defaultMergeMsg("feat", "main", false)).toBe("Merge branch 'feat'");
    expect(defaultMergeMsg("feat", "dev", false)).toBe("Merge branch 'feat' into dev");
    expect(defaultMergeMsg("origin/feat", "master", true)).toBe("Merge remote-tracking branch 'origin/feat'");
  });
  it("沒改或清空交給 git，改過才送", () => {
    const d = "Merge branch 'feat'";
    expect(mergeMessageArg(d, d)).toBeNull();
    expect(mergeMessageArg("  \n", d)).toBeNull();
    expect(mergeMessageArg(" 合併新功能 \n", d)).toBe("合併新功能");
  });
});
