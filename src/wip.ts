// 工作目錄狀態分成未暫存、已暫存、衝突三區。

import type { Status } from "./ipc/api";
import type { FileItem } from "./filetree";

export type WipKind = "unstaged" | "staged" | "conflict";
export interface WipFile extends FileItem { kind: WipKind; untracked: boolean; resolved?: boolean }

export function wipFiles(status: Status) {
  const unstaged: WipFile[] = [], staged: WipFile[] = [], conflicts: WipFile[] = [];
  const resolved = new Set(status.resolved);
  for (const e of status.entries) {
    if (e.conflicted) { conflicts.push({ key: "c:" + e.path, path: e.path, status: "U", kind: "conflict", untracked: false }); continue; }
    const res = resolved.has(e.path) ? { resolved: true } : {};
    if (e.index !== ".") staged.push({ key: "s:" + e.path, path: e.path, origPath: e.origPath, status: e.index, kind: "staged", untracked: false, ...res });
    if (e.untracked) unstaged.push({ key: "u:" + e.path, path: e.path, status: "A", kind: "unstaged", untracked: true });
    // 已暫存那筆有按鈕了，同一個檔案在未暫存區就不重複放
    else if (e.worktree !== ".") unstaged.push({ key: "u:" + e.path, path: e.path, status: e.worktree, kind: "unstaged", untracked: false, ...(e.index === "." ? res : {}) });
  }
  return { unstaged, staged, conflicts };
}

/** 中止時會不見的改動：rebase 的中止會整個重設工作區（合併、cherry-pick、revert 的中止會保留沒加入的改動）。
 *  開始前的改動已被 autostash 收起來，所以這裡只剩停下之後才改、沒加入的已追蹤檔案。 */
export function lostOnAbort(status: Status): string[] {
  if (status.operation !== "rebase") return [];
  return status.entries.filter((e) => !e.conflicted && !e.untracked && e.worktree !== ".").map((e) => e.path);
}
