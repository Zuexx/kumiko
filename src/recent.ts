import type { RepoInfo } from "./ipc/types";

export interface RecentRepo extends RepoInfo {
  openedAt: number;
}

export const MAX_RECENT = 12;

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

export const sameRoot = (a: string, b: string) => norm(a) === norm(b);

export function addRecent(list: RecentRepo[], info: RepoInfo, now: number): RecentRepo[] {
  const rest = list.filter((x) => !sameRoot(x.root, info.root)).map((x) => ({ ...x, openedAt: x.openedAt ?? 0 }));
  return [{ ...info, openedAt: now }, ...rest].slice(0, MAX_RECENT);
}

export const removeRecent = (list: RecentRepo[], root: string) => list.filter((x) => !sameRoot(x.root, root));
