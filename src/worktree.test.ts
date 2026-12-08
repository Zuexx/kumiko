import { describe, expect, it } from "vitest";
import { addableBranches, defaultWorktreeDir, displayPath, rightText, rowLabel, worktreeUsage } from "./worktree";
import type { Worktree } from "./ipc/types";

const wt = (path: string, branch: string | null, extra: Partial<Worktree> = {}): Worktree => ({ path, branch, head: "abcdef1234567", isMain: false, prunable: false, dirty: 0, ...extra });

describe("defaultWorktreeDir", () => {
  it("放在主工作樹的 .worktrees 底下，分支名稱的 / 換成 -", () => {
    expect(defaultWorktreeDir("/r/app", "feat/login")).toBe("/r/app/.worktrees/feat-login");
  });
  it("Windows 路徑用反斜線", () => {
    expect(defaultWorktreeDir("C:\\r\\app", "fix/a")).toBe("C:\\r\\app\\.worktrees\\fix-a");
  });
  it("遠端分支用去掉遠端名稱的部分", () => {
    expect(defaultWorktreeDir("/r/app", "origin/feat/x", true)).toBe("/r/app/.worktrees/feat-x");
  });
});

describe("rowLabel", () => {
  it("有分支顯示分支，分離 HEAD 顯示短 hash", () => {
    expect(rowLabel(wt("/a", "main"))).toBe("main");
    expect(rowLabel(wt("/a", null))).toBe("abcdef1");
  });
});

describe("worktreeUsage", () => {
  it("分支 → 工作樹路徑，排除目前分頁自己", () => {
    const list = [wt("/r", "main", { isMain: true }), wt("/r/.worktrees/x", "x"), wt("/r/.worktrees/y", null)];
    const m = worktreeUsage(list, "/r");
    expect([...m]).toEqual([["x", "/r/.worktrees/x"]]);
  });
  it("在工作樹分頁裡看：主工作樹的分支算被別人用", () => {
    const list = [wt("/r", "main", { isMain: true }), wt("/r/.worktrees/x", "x")];
    expect([...worktreeUsage(list, "/r/.worktrees/x")]).toEqual([["main", "/r"]]);
  });
  it("路徑尾端斜線與大小寫（Windows）不影響", () => {
    const list = [wt("C:/r", "main", { isMain: true })];
    expect([...worktreeUsage(list, "c:\\r\\")]).toEqual([]);
  });
});

describe("addableBranches", () => {
  it("本機分支排除已被任何工作樹使用的（含目前所在）", () => {
    const list = [wt("/r", "main", { isMain: true }), wt("/r/.worktrees/x", "x")];
    expect(addableBranches(["main", "x", "y"], list)).toEqual(["y"]);
  });
});

describe("rightText / displayPath", () => {
  it("目前分頁的工作樹顯示「目前」，其他顯示資料夾名", () => {
    expect(rightText(wt("/r", "main", { isMain: true }), "/r")).toBe("目前");
    expect(rightText(wt("/r/.worktrees/x", "x"), "/r")).toBe("x");
  });
  it("displayPath 在 Windows 風格的路徑上換成反斜線", () => {
    expect(displayPath("C:/r/app", true)).toBe("C:\\r\\app");
    expect(displayPath("/r/app", false)).toBe("/r/app");
  });
});
