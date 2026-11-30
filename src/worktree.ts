// 工作樹的純邏輯：預設資料夾、列的標籤、分支被哪個工作樹使用。

import type { Worktree } from "./ipc/api";
import { tr } from "./i18n";

const isWinPath = (p: string) => /^[A-Za-z]:/.test(p) || p.includes("\\");

/** 比較路徑用：統一斜線、去尾端斜線；Windows 路徑不分大小寫 */
export function normPath(p: string): string {
  const s = p.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[A-Za-z]:/.test(s) ? s.toLowerCase() : s;
}
export const samePath = (a: string, b: string) => normPath(a) === normPath(b);

/** 新工作樹的預設資料夾：主工作樹/.worktrees/<分支名稱，/ 換成 ->。fromRemote：分支是 origin/xxx 的形式，去掉遠端名稱 */
export function defaultWorktreeDir(mainPath: string, branch: string, fromRemote = false): string {
  const name = (fromRemote ? branch.slice(branch.indexOf("/") + 1) : branch).replace(/\//g, "-");
  const sep = isWinPath(mainPath) ? "\\" : "/";
  return `${mainPath.replace(/[\\/]+$/, "")}${sep}.worktrees${sep}${name}`;
}

export const displayPath = (p: string, win: boolean) => (win ? p.replace(/\//g, "\\") : p);

export const rowLabel = (w: Worktree) => w.branch ?? w.head.slice(0, 7);

const folderName = (p: string) => normPath(p).split("/").pop() ?? p;

/** 列右側：目前分頁自己顯示「目前」，其他顯示資料夾名 */
export const rightText = (w: Worktree, current: string) => (samePath(w.path, current) ? tr("目前") : folderName(w.path));

/** 分支名稱 → 正在使用它的其他工作樹路徑（排除目前分頁自己） */
export function worktreeUsage(list: Worktree[], current: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const w of list) if (w.branch && !samePath(w.path, current)) m.set(w.branch, w.path);
  return m;
}

/** 可以拿來新增工作樹的本機分支：沒被任何工作樹（含目前所在）使用 */
export function addableBranches(local: string[], list: Worktree[]): string[] {
  const used = new Set(list.map((w) => w.branch).filter((b): b is string => !!b));
  return local.filter((b) => !used.has(b));
}
