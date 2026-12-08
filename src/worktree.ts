import type { Worktree } from "./ipc/types";
import { tr } from "./i18n";

const isWinPath = (p: string) => /^[A-Za-z]:/.test(p) || p.includes("\\");

export function normPath(p: string): string {
  const s = p.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[A-Za-z]:/.test(s) ? s.toLowerCase() : s;
}
export const samePath = (a: string, b: string) => normPath(a) === normPath(b);

export function defaultWorktreeDir(mainPath: string, branch: string, fromRemote = false): string {
  const name = (fromRemote ? branch.slice(branch.indexOf("/") + 1) : branch).replace(/\//g, "-");
  const sep = isWinPath(mainPath) ? "\\" : "/";
  return `${mainPath.replace(/[\\/]+$/, "")}${sep}.worktrees${sep}${name}`;
}

export const displayPath = (p: string, win: boolean) => (win ? p.replace(/\//g, "\\") : p);

export const rowLabel = (w: Worktree) => w.branch ?? w.head.slice(0, 7);

const folderName = (p: string) => normPath(p).split("/").pop() ?? p;

export const rightText = (w: Worktree, current: string) => (samePath(w.path, current) ? tr("目前") : folderName(w.path));

export function worktreeUsage(list: Worktree[], current: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const w of list) if (w.branch && !samePath(w.path, current)) m.set(w.branch, w.path);
  return m;
}

export function addableBranches(local: string[], list: Worktree[]): string[] {
  const used = new Set(list.map((w) => w.branch).filter((b): b is string => !!b));
  return local.filter((b) => !used.has(b));
}
