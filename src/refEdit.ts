// 標籤與分支編輯的純邏輯：建議版號、名稱檢查、上游清單、改名時要不要動遠端、側欄雲朵斜線、設定。
import type { Ref } from "./ipc/api";
import { tr } from "./i18n";

export type RefEditView = "A" | "B";
export const REF_EDIT_VIEWS: { id: RefEditView; label: string }[] = [
  { id: "A", label: tr("對話框") },
  { id: "B", label: tr("就地") },
];

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadRefEditView(s: KV | undefined = ls()): RefEditView {
  try {
    const v = s?.getItem("kumiko.refEditView");
    if (v === "A" || v === "B") return v;
  } catch { /* 無法存取時用預設 */ }
  return "A";
}
export function saveRefEditView(v: RefEditView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.refEditView", v); } catch { /* 忽略 */ }
}
export function loadTagPush(s: KV | undefined = ls()): boolean {
  try { return s?.getItem("kumiko.tagPush") !== "false"; } catch { return true; }
}
export function saveTagPush(v: boolean, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.tagPush", String(v)); } catch { /* 忽略 */ }
}

// ---------- 建議版號 ----------

interface Ver { v: string; nums: [number, number, number]; pre: { label: string; n: number } | null }

function parseVer(name: string): Ver | null {
  const m = /^(v?)(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+)\.(\d+))?$/.exec(name);
  if (!m) return null;
  return { v: m[1], nums: [+m[2], +m[3], +m[4]], pre: m[5] ? { label: m[5], n: +m[6] } : null };
}

function cmpVer(a: Ver, b: Ver): number {
  for (let i = 0; i < 3; i++) if (a.nums[i] !== b.nums[i]) return a.nums[i] - b.nums[i];
  if (!a.pre || !b.pre) return (a.pre ? -1 : 0) - (b.pre ? -1 : 0);
  return a.pre.label !== b.pre.label ? a.pre.label.localeCompare(b.pre.label) : a.pre.n - b.pre.n;
}

const fmt = (v: string, [x, y, z]: number[], pre?: { label: string; n: number }) => `${v}${x}.${y}.${z}${pre ? `-${pre.label}.${pre.n}` : ""}`;

/** 依現有標籤建議下一個版號：fill 預填、latest 最新的版號標籤、others 其他建議 */
export function suggestTags(names: string[]): { fill: string; latest: string | null; others: string[] } {
  let best: { name: string; ver: Ver } | null = null;
  for (const name of names) {
    const ver = parseVer(name);
    if (ver && (!best || cmpVer(ver, best.ver) > 0)) best = { name, ver };
  }
  if (!best) return { fill: "v0.1.0", latest: null, others: [] };
  const { v, nums: [x, y, z], pre } = best.ver;
  const taken = new Set(names);
  let fill: string;
  let others: string[];
  if (pre) {
    let n = pre.n + 1;
    while (taken.has(fmt(v, [x, y, z], { label: pre.label, n }))) n++;
    fill = fmt(v, [x, y, z], { label: pre.label, n });
    others = [fmt(v, [x, y, z])];
  } else {
    let p = z + 1;
    while (taken.has(fmt(v, [x, y, p]))) p++;
    fill = fmt(v, [x, y, p]);
    others = [fmt(v, [x, y + 1, 0]), fmt(v, [x + 1, 0, 0])];
  }
  return { fill, latest: best.name, others: others.filter((o) => !taken.has(o)) };
}

// ---------- 名稱檢查 ----------

export const BAD_REF_NAME = tr("名稱不能有空格、~ ^ : ? * [ \\ 或 ..");

/** 前端即時檢查（規則同 git check-ref-format，後端還會再檢查一次）；沒問題回 null */
export function refNameError(name: string, existing: string[], kind: "tag" | "branch"): string | null {
  if (!name.trim()) return tr("請輸入名稱");
  const bad = /[\s~^:?*[\\\x00-\x1f\x7f]|\.\.|@\{|\/\/|^[./]|\/\.|[/.]$|\.lock$|\.lock\/|^@$/;
  if (bad.test(name)) return BAD_REF_NAME;
  if (existing.includes(name)) return kind === "tag" ? tr("已經有叫 {name} 的標籤", { name }) : tr("已經有叫 {name} 的分支", { name });
  return null;
}

// ---------- 上游 ----------

const branchPart = (r: Ref) => (r.remote ? r.name.slice(r.remote.length + 1) : r.name);

/** 設定上游的清單：同名的排第一，其餘依名稱；query 不分大小寫 */
export function upstreamChoices(branch: Ref, refs: Ref[], query: string): { name: string; same: boolean; current: boolean }[] {
  const q = query.trim().toLowerCase();
  return refs
    .filter((r) => r.kind === "remote" && (!q || r.name.toLowerCase().includes(q)))
    .map((r) => ({ name: r.name, same: branchPart(r) === branch.name, current: r.name === branch.upstream }))
    .sort((a, b) => Number(b.same) - Number(a.same) || a.name.localeCompare(b.name));
}

// ---------- 改名 ----------

export interface RenamePlan {
  /** 要不要問「遠端也一起改名／只改本機」 */
  ask: boolean;
  remote: string | null;
  /** 遠端改名不能選的原因 */
  disabled: string | null;
  /** 刪掉遠端舊名稱會關閉的 PR */
  closes: number[];
  defaultRemote: boolean;
  /** 上游名稱和分支不同時，不受影響的遠端分支 */
  untouched: string | null;
}

export function renamePlan(branch: Ref, refs: Ref[], openPrs: { number: number; head: string; crossRepo: boolean }[]): RenamePlan {
  const none: RenamePlan = { ask: false, remote: null, disabled: null, closes: [], defaultRemote: false, untouched: null };
  const up = branch.upstream ? refs.find((r) => r.kind === "remote" && r.name === branch.upstream) : undefined;
  if (!up || !up.remote) return none;
  if (branchPart(up) !== branch.name) return { ...none, untouched: up.name };
  const disabled = up.remoteHead ? tr("這是 {remote} 的預設分支，要先到網站上改預設分支", { remote: up.remote }) : null;
  const closes = openPrs.filter((p) => !p.crossRepo && p.head === branch.name).map((p) => p.number);
  return { ask: true, remote: up.remote, disabled, closes, defaultRemote: !disabled && closes.length === 0, untouched: null };
}

// ---------- 側欄 ----------

/** 側欄要不要畫雲朵斜線：只在本機的標籤、沒有上游的本機分支；remoteTags 為 null 表示還不知道 */
export function cloudSlash(r: Ref, remotes: string[], remoteTags: Set<string> | null): boolean {
  if (remotes.length === 0) return false;
  if (r.kind === "tag") return remoteTags !== null && !remoteTags.has(r.name);
  return r.kind === "local" && !r.upstream && !r.gone;
}
