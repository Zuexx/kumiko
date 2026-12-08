import { describe, expect, it } from "vitest";
import type { UndoStep } from "./ipc/types";
import { afterPick, backRange, isTypingTarget, loadUndoView, remoteConfirm, saveUndoView, stepEffect, stepPlain, stepSource, stepTitle } from "./undo";

const d = { branch: null, from: null, to: null, subject: null, source: null, remote: null, sha: null, files: [], index: null };
const s = (kind: string, detail: Partial<UndoStep["detail"]> = {}, extra: Partial<UndoStep> = {}): UndoStep =>
  ({ id: kind, kind, time: 0, external: false, undone: false, detail: { ...d, ...detail }, message: null, ...extra });

describe("說明文字", () => {
  it("提交", () => {
    expect(stepPlain(s("commit", { subject: "加按鈕" }))).toBe("提交「加按鈕」");
    expect(stepEffect(s("commit"), false)).toBe("復原後：分支退回上一筆，變更留在已暫存區");
  });
  it("切換與合併", () => {
    expect(stepPlain(s("checkout", { from: "main", to: "feat" }))).toBe("切換到 feat");
    expect(stepEffect(s("checkout", { from: "main", to: "feat" }), false)).toBe("復原後：切回 main");
    expect(stepPlain(s("merge", { source: "feat", branch: "main" }))).toBe("合併 feat 到 main");
  });
  it("捨棄列出檔案數", () => {
    expect(stepPlain(s("discard", { files: ["a", "b", "c"] }))).toBe("捨棄 3 個檔案的變更");
    expect(stepPlain(s("discard", { files: ["src/a.ts"] }))).toBe("捨棄 src/a.ts 的變更");
  });
  it("一次刪除多個分支", () => {
    const st = s("deleteBranches", { files: ["a", "b", "c"] });
    expect(stepPlain(st)).toBe("刪除 3 個分支");
    expect(stepEffect(st, false)).toBe("復原後：在原位置重建這 3 個分支");
  });
  it("分支改名", () => {
    expect(stepPlain(s("renameBranch", { from: "feature/login", to: "feature/sign-in" }))).toBe("把分支 feature/login 改名成 feature/sign-in");
    expect(stepEffect(s("renameBranch", { from: "a", to: "b" }), false)).toBe("復原後：改回 a");
    expect(stepEffect(s("renameBranch", { from: "a", to: "b", remote: "origin" }), false)).toBe("復原後：改回 a（origin 上的名稱不會改回來）");
  });
  it("已復原的步驟", () => {
    expect(stepEffect(s("commit"), true)).toBe("已復原，可重做");
  });
  it("Kumiko 外的來源", () => {
    expect(stepSource(s("reset", { to: "HEAD~1" }, { external: true, message: "reset: moving to HEAD~1" }))).toBe("終端機 · git reset");
    expect(stepSource(s("commit"))).toBeNull();
    expect(stepPlain(s("reset", { branch: "main", to: "HEAD~1" }, { external: true }))).toBe("重設 main 到 HEAD~1");
    expect(stepPlain(s("rebase", { branch: "feat" }, { external: true }))).toBe("重定基底 feat");
    expect(stepPlain(s("organize", { branch: "feat", subject: "6 → 4" }))).toBe("整理提交（6 → 4）");
    expect(stepEffect(s("organize", { branch: "feat", subject: "6 → 4" }), false)).toBe("復原後：feat 回到整理前");
  });
  it("暫存的步驟只顯示訊息，不帶 On 分支前綴", () => {
    expect(stepPlain(s("stashDrop", { subject: "On main: 登入頁" }))).toBe("刪除暫存「登入頁」");
    expect(stepPlain(s("stashRename", { from: "On main: a", to: "On main: b" }))).toBe("暫存改名為「b」");
    expect(stepEffect(s("stashRename", { from: "On main: a", to: "On main: b" }), false)).toBe("復原後：改回「a」");
    expect(stepEffect(s("stashDrop", { subject: "On main: x" }), false)).toBe("復原後：放回暫存區原本的位置");
    expect(stepEffect(s("stashBranch", { branch: "x" }), false)).toBe("無法自動復原");
  });
  it("忽略", () => {
    expect(stepPlain(s("ignore", { subject: "*.log" }))).toBe("忽略 *.log");
    expect(stepEffect(s("ignore", { subject: "*.log", files: ["build.log"] }), false)).toBe("復原後：從 .gitignore 拿掉這條規則，1 個檔案恢復追蹤");
  });
  it("標題中的分支用程式字型", () => {
    expect(stepTitle(s("checkout", { to: "feat" }))).toEqual(["切換到 ", { code: "feat" }]);
  });
});

describe("退回範圍", () => {
  it("從最新未復原的一步到指定的一步", () => {
    const list = [s("a", {}, { id: "a", undone: true }), s("b", {}, { id: "b" }), s("c", {}, { id: "c" }), s("d", {}, { id: "d" })];
    expect(backRange(list, 2).map((x) => x.id)).toEqual(["b", "c"]);
    expect(backRange(list, 0)).toEqual([]);
  });
});

describe("設定", () => {
  it("預設 A，壞值回預設", () => {
    const m = new Map<string, string>();
    const kv = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadUndoView(kv)).toBe("A");
    saveUndoView("C", kv);
    expect(loadUndoView(kv)).toBe("C");
    m.set("kumiko.undoView", "Z");
    expect(loadUndoView(kv)).toBe("A");
  });
});

describe("isTypingTarget", () => {
  it("輸入框、文字區、可編輯元素算在打字", () => {
    expect(isTypingTarget({ tagName: "TEXTAREA" } as unknown as Element)).toBe(true);
    expect(isTypingTarget({ tagName: "INPUT", type: "text" } as unknown as Element)).toBe(true);
    expect(isTypingTarget({ tagName: "INPUT", type: "checkbox" } as unknown as Element)).toBe(false);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true } as unknown as Element)).toBe(true);
    expect(isTypingTarget({ tagName: "BUTTON" } as unknown as Element)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe("已推送的選擇", () => {
  it("新增反轉提交後就停，不再往下退（否則會把剛做的反轉退掉）", () => {
    expect(afterPick("revert", 2)).toBe(0);
    expect(afterPick("local", 2)).toBe(2);
  });
});

describe("遠端分支要先確認", () => {
  const del = s("deleteRemote", { remote: "origin", branch: "feat" });
  it("復原是推回去、重做是再刪一次", () => {
    expect(remoteConfirm(del, false)?.ok).toBe("推回遠端");
    expect(remoteConfirm(del, true)?.title).toBe("要再刪除遠端分支 origin/feat 嗎？");
  });
  it("其他步驟不用確認", () => {
    expect(remoteConfirm(s("commit"), true)).toBeNull();
  });
});
