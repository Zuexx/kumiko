// 側欄眼睛：哪些分支不畫在提交圖上。每個儲存庫各自記，存在 kumiko.hidden（{ 根目錄: [完整參照名稱] }）。

import type { Ref, Refs } from "./ipc/api";

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };
const KEY = "kumiko.hidden";

/** 後端認得的完整名稱；標籤不能藏，回 null */
export function refFull(r: Ref): string | null {
  return r.kind === "local" ? "refs/heads/" + r.name : r.kind === "remote" ? "refs/remotes/" + r.name : null;
}

function readAll(s: KV | undefined): Record<string, string[]> {
  try {
    const v = JSON.parse(s?.getItem(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

export function loadHidden(root: string, s: KV | undefined = ls()): Set<string> {
  const v = readAll(s)[root];
  return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
}

export function saveHidden(root: string, hidden: Set<string>, s: KV | undefined = ls()) {
  const all = readAll(s);
  if (hidden.size) all[root] = [...hidden].sort();
  else delete all[root];
  try { s?.setItem(KEY, JSON.stringify(all)); } catch { /* 忽略 */ }
}

/** 這個分支現在藏著嗎（目前分支一律顯示） */
export function isHidden(r: Ref, hidden: Set<string>, headBranch: string | null): boolean {
  const f = refFull(r);
  return !!f && hidden.has(f) && !(r.kind === "local" && r.name === headBranch);
}

/** 拿掉藏起來的分支，給提交圖的分支標籤用 */
export function visibleRefs(refs: Refs | null, hidden: Set<string>): Refs | null {
  if (!refs || !hidden.size) return refs;
  return { ...refs, refs: refs.refs.filter((r) => !isHidden(r, hidden, refs.headBranch)) };
}

/** 切換一個或多個分支：全都藏著就全部顯示，否則全部藏起來 */
export function toggleHidden(hidden: Set<string>, names: string[]): Set<string> {
  const n = new Set(hidden);
  const allHidden = names.length > 0 && names.every((x) => n.has(x));
  for (const x of names) allHidden ? n.delete(x) : n.add(x);
  return n;
}
