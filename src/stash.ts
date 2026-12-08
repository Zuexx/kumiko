import { AUTO_STASH_MSG } from "./backendText";
import type { Stash } from "./ipc/types";
import { ACTION_STASH_MSG } from "./commitActions";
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
  } catch {}
  return "A";
}
export function saveStashView(v: StashView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.stashView", v); } catch {}
}

function autoText(t: string): string {
  if (t === AUTO_STASH_MSG) return tr("Kumiko：拖放合併前自動存入");
  if (t === ACTION_STASH_MSG) return tr("Kumiko：操作前自動存入");
  return t;
}

export function stashLabel(message: string): { branch: string | null; text: string; named: boolean } {
  const m = /^(WIP on|On) ([^:]+): ([\s\S]*)$/.exec(message);
  if (!m) return { branch: null, text: message, named: true };
  return { branch: m[2], text: autoText(m[3]), named: m[1] === "On" };
}

export interface StashRow { hash: string; parents: string[]; stash?: Stash }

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
