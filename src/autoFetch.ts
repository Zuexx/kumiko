// 定時自動擷取的純邏輯：間隔設定、該不該擷取、失敗原因、擷取按鈕下方的字。

import { tr } from "./i18n";

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

/** 分鐘；0＝關閉 */
export type FetchInterval = 0 | 5 | 10 | 30;
export const FETCH_INTERVALS: { id: FetchInterval; label: string }[] = [
  { id: 0, label: tr("關閉") },
  { id: 5, label: tr("5 分鐘") },
  { id: 10, label: tr("10 分鐘") },
  { id: 30, label: tr("30 分鐘") },
];

export function loadFetchInterval(s: KV | undefined = ls()): FetchInterval {
  try {
    const v = Number(s?.getItem("kumiko.fetchInterval") ?? NaN);
    if (v === 0 || v === 5 || v === 10 || v === 30) return v;
  } catch { /* 無法存取時用預設 */ }
  return 10;
}
export function saveFetchInterval(v: FetchInterval, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.fetchInterval", String(v)); } catch { /* 忽略 */ }
}

/** 時間都是毫秒；last 為 null＝這次開啟後還沒擷取過 */
export function fetchDue({ now, last, minutes, paused }: { now: number; last: number | null; minutes: number; paused: boolean }): boolean {
  if (!minutes || paused) return false;
  return last === null || now - last >= minutes * 60_000;
}

export type FetchProblem = "auth" | "offline" | "other";

export function fetchProblem(err: string): FetchProblem {
  if (/could not read (Username|Password)|Authentication failed|Permission denied|terminal prompts disabled|Invalid username or password|returned error: 40[13]/i.test(err)) return "auth";
  if (/Could not resolve host|Connection timed out|Failed to connect|Network is unreachable|Connection refused|Operation timed out/i.test(err)) return "offline";
  return "other";
}

export interface FetchState { busy: boolean; last: number | null; problem: FetchProblem | null }

const ago = (ms: number) => {
  const d = Math.max(0, ms / 1000);
  if (d < 60) return tr("剛剛");
  if (d < 3600) return tr("{v} 分鐘前", { v: Math.round(d / 60) });
  return tr("{v} 小時前", { v: Math.round(d / 3600) });
};

export function fetchSub(s: FetchState, now: number): string {
  if (s.busy) return tr("擷取中…");
  if (s.problem) return { auth: tr("需要登入"), offline: tr("連不上"), other: tr("擷取失敗") }[s.problem];
  return s.last === null ? "" : ago(now - s.last);
}
