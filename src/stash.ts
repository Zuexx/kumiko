// 暫存區管理的純邏輯：版面設定、訊息顯示、把暫存畫進提交圖。

import type { Stash } from "./ipc/api";
import { tr } from "./i18n";

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export type StashView = "A" | "B" | "C";
export const STASH_VIEWS: { id: StashView; label: string }[] = [
  { id: "A", label: tr("右側詳情") },
  { id: "B", label: tr("圖上節點") },
  { id: "C", label: tr("側欄展開") },
];

export function loadStashView(s: KV | undefined = ls()): StashView {
  try {
    const v = s?.getItem("kumiko.stashView");
    if (v === "A" || v === "B" || v === "C") return v;
  } catch { /* 無法存取時用預設 */ }
  return "A";
}
export function saveStashView(v: StashView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.stashView", v); } catch { /* 忽略 */ }
}

/** Kumiko 自動存入的暫存訊息寫進 git 時固定是中文（前端靠它認），顯示時才翻 */
function autoText(t: string): string {
  if (t === "Kumiko：拖放合併前自動存入") return tr("Kumiko：拖放合併前自動存入"); // i18n-ok
  if (t === "Kumiko：操作前自動存入") return tr("Kumiko：操作前自動存入"); // i18n-ok
  return t;
}

/** "On main: 訊息" → 分支與訊息；沒寫訊息的 "WIP on main: abc 摘要" 時 named 為 false */
export function stashLabel(message: string): { branch: string | null; text: string; named: boolean } {
  const m = /^(WIP on|On) ([^:]+): ([\s\S]*)$/.exec(message);
  if (!m) return { branch: null, text: message, named: true };
  return { branch: m[2], text: autoText(m[3]), named: m[1] === "On" };
}

export interface StashRow { hash: string; parents: string[]; stash?: Stash }

/** 把每筆暫存插在它存入時所在的提交正上方（基礎沒載入就不畫）；同一個基礎的新的在上面 */
export function withStashes<R extends { hash: string }>(rows: R[], stashes: Stash[]): (R | (StashRow & { stash: Stash }))[] {
  if (!stashes.length) return rows;
  const at = new Map<string, Stash[]>();
  for (const s of stashes) {
    if (!s.base) continue;
    at.set(s.base, [...(at.get(s.base) ?? []), s]);
  }
  const out: (R | (StashRow & { stash: Stash }))[] = [];
  for (const r of rows) {
    for (const s of at.get(r.hash) ?? []) out.push({ hash: s.hash, parents: [r.hash], stash: s });
    out.push(r);
  }
  return out;
}
