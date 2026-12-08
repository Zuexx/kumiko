import { describe, expect, it } from "vitest";
import type { ActionPreview, CommitLine, Stash } from "./ipc/types";
import { actionCopy, autoStashOf, isPushRejected, menuState } from "./commitActions";

const line = (n: number, pushed = false): CommitLine => ({ sha: `${n}`.padStart(40, "0"), subject: `c${n}`, pushed });
const P = (o: Partial<ActionPreview> = {}): ActionPreview => ({
  branch: "main", operation: null, isHead: false, inHead: true, isMerge: false, subject: "修正登入",
  dirtyFiles: [], replacedFiles: [], leave: [line(2), line(1)], join: [], ...o,
});
const SHA = "abc1234def5678";
const text = (r: (string | { b: string })[]) => r.map((x) => (typeof x === "string" ? x : x.b)).join("");

describe("menuState", () => {
  it("在目前分支上的提交：不能複製、可以反轉與退回", () => {
    const m = menuState(P());
    expect(m.pick).toBe("已經在 main 上了");
    expect(m.revert).toBeNull();
    expect(m.reset).toBeNull();
    expect(m.resetLabel).toBe("把 main 退回到這裡…");
    expect(m.resetDanger).toBe(false);
  });
  it("別條分支的提交", () => {
    const m = menuState(P({ inHead: false }));
    expect(m.pick).toBeNull();
    expect(m.revert).toBe("不在目前分支 main 上");
    expect(m.resetLabel).toBe("把 main 移到這裡…");
    expect(m.resetDanger).toBe(true);
    expect(menuState(P({ inHead: false, isMerge: true })).pick).toBe("合併提交不能複製");
  });
  it("就是 HEAD", () => {
    expect(menuState(P({ isHead: true })).reset).toBe("main 已經在這裡了");
  });
  it("分離 HEAD", () => {
    const m = menuState(P({ branch: null, inHead: false }));
    expect(m.reset).toBe("目前不在分支上");
    expect(m.pick).toBeNull();
  });
  it("有進行中的操作就全部停用", () => {
    const m = menuState(P({ operation: "合併", inHead: false }));
    expect([m.pick, m.revert, m.reset]).toEqual(Array(3).fill("先完成或中止進行中的合併"));
  });
});

describe("actionCopy", () => {
  it("往旁邊移時沒有保留檔案，照完全丟棄", () => {
    const c = actionCopy("reset", P({ inHead: false, join: [line(9)] }), SHA, "soft", false);
    expect(c.canSoft).toBe(false);
    expect(c.danger).toBe(true);
    expect(c.ok).toBe("丟掉並移動");
  });
  it("完全丟棄要勾選，保留檔案不用", () => {
    const h = actionCopy("reset", P(), SHA, "hard", false);
    expect(h.confirm).toBe("我了解上面紅字列出的會被丟掉");
    expect(h.ok).toBe("丟掉並退回");
    expect(h.danger).toBe(true);
    const s = actionCopy("reset", P(), SHA, "soft", false);
    expect(s.confirm).toBeNull();
    expect(s.ok).toBe("退回");
    expect(s.danger).toBe(false);
  });
  it("離開超過 5 筆就折疊，並算出已推送的", () => {
    const leave = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => line(n, n > 6));
    const c = actionCopy("reset", P({ leave }), SHA, "hard", false);
    expect(c.leave.shown).toHaveLength(5);
    expect(c.leave.more).toBe(3);
    expect(c.warnPushed).toBe(2);
  });
  it("有未提交的變更時先說會自動存入暫存區（完全丟棄除外）", () => {
    for (const [k, m] of [["pick", "soft"], ["revert", "soft"], ["reset", "soft"]] as const) {
      expect(text(actionCopy(k, P({ inHead: k !== "pick" }), SHA, m, true).steps[0])).toContain("自動存入暫存區");
    }
    expect(actionCopy("reset", P(), SHA, "hard", true).steps.map(text).join()).not.toContain("自動存入暫存區");
  });
  it("揀選的說明", () => {
    const c = actionCopy("pick", P({ inHead: false }), SHA, "soft", false);
    expect(text(c.lead)).toBe("main 會多一個新提交，內容和 abc1234「修正登入」 一樣。原本那個提交不受影響。");
    expect(c.ok).toBe("複製");
    const d = actionCopy("pick", P({ inHead: false, branch: null }), SHA, "soft", false);
    expect(text(d.lead)).toContain("目前的 HEAD 會多一個新提交");
  });
  it("反轉合併提交的說明", () => {
    const c = actionCopy("revert", P({ isMerge: true }), SHA, "soft", false);
    expect(text(c.lead)).toContain("這次合併帶進來的變更全部改回去");
    expect(c.ok).toBe("新增抵消提交");
  });
});

it("isPushRejected", () => {
  expect(isPushRejected("! [rejected] main -> main (non-fast-forward)")).toBe(true);
  expect(isPushRejected(" ! [rejected]        main -> main (fetch first)")).toBe(true);
  expect(isPushRejected("Permission denied")).toBe(false);
});

it("autoStashOf", () => {
  const s = (message: string): Stash => ({ name: "stash@{0}", hash: "h", message, time: 0, base: null });
  expect(autoStashOf([s("On main: 別的"), s("On main: Kumiko：操作前自動存入")])?.message).toContain("操作前");
  expect(autoStashOf([s("On main: Kumiko：拖放合併前自動存入")])).not.toBeNull();
  expect(autoStashOf([s("On main: 別的")])).toBeNull();
});

describe("完全丟棄會蓋掉未追蹤檔案", () => {
  it("沒有的話照舊說未追蹤檔案不受影響", () => {
    expect(actionCopy("reset", P({ inHead: false }), SHA, "hard", false).safe).toContain("未追蹤的新檔案不會被動到");
  });
  it("有的話不再保證，改說下面列的會被蓋掉", () => {
    const c = actionCopy("reset", P({ inHead: false, replacedFiles: ["f.txt"] }), SHA, "hard", false);
    expect(c.safe).not.toContain("未追蹤的新檔案不會被動到");
    expect(c.safe).toContain("會被提交裡的同名檔案蓋掉");
  });
});
