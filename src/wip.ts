// 工作目錄狀態分成未暫存、已暫存、衝突三區。

import type { Status } from "./api";
import type { FileItem } from "./filetree";

export type WipKind = "unstaged" | "staged" | "conflict";
export interface WipFile extends FileItem { kind: WipKind; untracked: boolean; resolved?: boolean }

export function wipFiles(status: Status) {
  const unstaged: WipFile[] = [], staged: WipFile[] = [], conflicts: WipFile[] = [];
  const resolved = new Set(status.resolved);
  for (const e of status.entries) {
    if (e.conflicted) { conflicts.push({ key: "c:" + e.path, path: e.path, status: "U", kind: "conflict", untracked: false }); continue; }
    if (e.index !== ".") staged.push({ key: "s:" + e.path, path: e.path, origPath: e.origPath, status: e.index, kind: "staged", untracked: false, ...(resolved.has(e.path) ? { resolved: true } : {}) });
    if (e.untracked) unstaged.push({ key: "u:" + e.path, path: e.path, status: "A", kind: "unstaged", untracked: true });
    else if (e.worktree !== ".") unstaged.push({ key: "u:" + e.path, path: e.path, status: e.worktree, kind: "unstaged", untracked: false });
  }
  return { unstaged, staged, conflicts };
}
