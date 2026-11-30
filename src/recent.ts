// 最近開啟的儲存庫清單。

import type { RepoInfo } from "./ipc/api";

export interface RecentRepo extends RepoInfo {
  /** 上次開啟時間（毫秒）；舊版資料沒有時為 0 */
  openedAt: number;
}

export const MAX_RECENT = 12;

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** Windows 路徑不分大小寫與斜線方向 */
export const sameRoot = (a: string, b: string) => norm(a) === norm(b);

export function addRecent(list: RecentRepo[], info: RepoInfo, now: number): RecentRepo[] {
  const rest = list.filter((x) => !sameRoot(x.root, info.root)).map((x) => ({ ...x, openedAt: x.openedAt ?? 0 }));
  return [{ ...info, openedAt: now }, ...rest].slice(0, MAX_RECENT);
}

export const removeRecent = (list: RecentRepo[], root: string) => list.filter((x) => !sameRoot(x.root, root));
