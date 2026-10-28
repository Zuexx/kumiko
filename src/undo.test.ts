import { describe, expect, it } from "vitest";
import type { UndoStep } from "./api";
import { backRange, isTypingTarget, loadUndoView, saveUndoView, stepEffect, stepPlain, stepSource, stepTitle } from "./undo";

const d = { branch: null, from: null, to: null, subject: null, source: null, remote: null, sha: null, files: [] };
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
  it("已復原的步驟", () => {
    expect(stepEffect(s("commit"), true)).toBe("已復原，可重做");
  });
  it("Kumiko 外的來源", () => {
    expect(stepSource(s("reset", { to: "HEAD~1" }, { external: true, message: "reset: moving to HEAD~1" }))).toBe("終端機 · git reset");
    expect(stepSource(s("commit"))).toBeNull();
    expect(stepPlain(s("reset", { branch: "main", to: "HEAD~1" }, { external: true }))).toBe("重設 main 到 HEAD~1");
    expect(stepPlain(s("rebase", { branch: "feat" }, { external: true }))).toBe("重定基底 feat");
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
