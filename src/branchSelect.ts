// 多選分支與刪除的純邏輯：選取（⌘/Shift 點擊）、刪除計畫、整理分支的篩選。

import type { BranchDeletion, BranchStatus, Ref } from "./ipc/api";
import { tr } from "./i18n";

export const refKey = (r: Pick<Ref, "kind" | "name">) => `${r.kind}:${r.name}`;
const section = (key: string) => key.slice(0, key.indexOf(":"));

export interface Sel { keys: ReadonlySet<string>; anchor: string | null }
export const emptySel: Sel = { keys: new Set(), anchor: null };

/** 側欄點擊：一般點擊單選、⌘/Ctrl 切換、Shift 從起點選到這個（同一區才算，否則當一般點擊） */
export function clickSelect(sel: Sel, order: string[], key: string, mod: { toggle?: boolean; range?: boolean }): Sel {
  if (mod.range && sel.anchor && section(sel.anchor) === section(key)) {
    const a = order.indexOf(sel.anchor);
    const b = order.indexOf(key);
    if (a >= 0 && b >= 0) {
      const [lo, hi] = a < b ? [a, b] : [b, a];
      return { keys: new Set(order.slice(lo, hi + 1).filter((k) => section(k) === section(key))), anchor: sel.anchor };
    }
  }
  if (mod.toggle) {
    const keys = new Set(sel.keys);
    if (keys.has(key)) keys.delete(key); else keys.add(key);
    return { keys, anchor: key };
  }
  return { keys: new Set([key]), anchor: key };
}

/** 清單更新後，拿掉已經不存在的選取；沒變就回傳原物件 */
export function pruneSelection(sel: Sel, existing: string[]): Sel {
  const ok = new Set(existing);
  const keys = [...sel.keys].filter((k) => ok.has(k));
  const anchor = sel.anchor && ok.has(sel.anchor) ? sel.anchor : null;
  if (keys.length === sel.keys.size && anchor === sel.anchor) return sel;
  return { keys: new Set(keys), anchor };
}

export interface DeleteCtx {
  head: string | null;
  /** 分支名稱 → 正在使用它的其他工作樹路徑 */
  usedBy: ReadonlyMap<string, string>;
}
export interface PlanItem { name: string; ref: Ref; unique: number }
export interface DeletePlan {
  merged: PlanItem[];
  unmerged: PlanItem[];
  remote: PlanItem[];
  blocked: { name: string; reason: string }[];
}

export function blockReason(r: Ref, ctx: DeleteCtx): string | null {
  if (r.kind !== "local") return null;
  if (r.name === ctx.head) return tr("目前所在的分支");
  const wt = ctx.usedBy.get(r.name);
  if (wt) return tr("工作樹 {path} 正在使用", { path: wt });
  return null;
}

export function planDelete(keys: string[], refs: Ref[], status: BranchStatus[], ctx: DeleteCtx): DeletePlan {
  const byKey = new Map(refs.map((r) => [refKey(r), r]));
  const st = new Map(status.map((s) => [`${s.kind}:${s.name}`, s]));
  const plan: DeletePlan = { merged: [], unmerged: [], remote: [], blocked: [] };
  for (const k of keys) {
    const r = byKey.get(k);
    if (!r) continue;
    const s = st.get(k);
    const item = { name: r.name, ref: r, unique: s?.unique ?? 0 };
    const why = blockReason(r, ctx);
    if (why) plan.blocked.push({ name: r.name, reason: why });
    else if (r.kind === "remote") plan.remote.push(item);
    else if (s?.merged) plan.merged.push(item);
    else plan.unmerged.push(item);
  }
  return plan;
}

/** 勾了本機分支時，可以一併刪除的遠端上游（上游已消失或本來就在刪除清單裡的不列） */
export function upstreamOffers(plan: DeletePlan, checked: ReadonlySet<string>): string[] {
  const inRemote = new Set(plan.remote.map((x) => x.name));
  const out: string[] = [];
  for (const it of [...plan.merged, ...plan.unmerged]) {
    const up = it.ref.upstream;
    if (!checked.has(it.name) || !up || it.ref.gone || inRemote.has(up)) continue;
    if (!out.includes(up)) out.push(up);
  }
  return out;
}

export interface Jobs { local: BranchDeletion[]; remote: { remote: string; branch: string }[] }

/** 把對話框的勾選變成實際要做的事。未合併的用 -D；upstream 是勾了「一併刪除遠端」的遠端分支名稱 */
export function buildJobs(plan: DeletePlan, checked: ReadonlySet<string>, upstream: ReadonlySet<string>): Jobs {
  const local = [
    ...plan.merged.filter((x) => checked.has(x.name)).map((x) => ({ name: x.name, force: false })),
    ...plan.unmerged.filter((x) => checked.has(x.name)).map((x) => ({ name: x.name, force: true })),
  ];
  const remoteNames: string[] = [];
  for (const n of upstream) if (!remoteNames.includes(n)) remoteNames.push(n);
  for (const x of plan.remote) if (checked.has(x.name) && !remoteNames.includes(x.name)) remoteNames.push(x.name);
  const remote = remoteNames.map((full) => {
    const i = full.indexOf("/");
    return { remote: full.slice(0, i), branch: full.slice(i + 1) };
  });
  return { local, remote };
}

export interface TidyFilter { merged: boolean; gone: boolean; stale: boolean; remote: boolean }
export interface TidyRow { key: string; name: string; kind: "local" | "remote"; merged: boolean; gone: boolean; time: number; unique: number; blocked: string | null }

export const STALE_DAYS = 90;

/** 整理分支視窗的列。條件（已合併／上游已消失／久未更新）是「或」，都沒開就全列；遠端分支要開「遠端」才列，遠端預設分支永遠不列 */
export function tidyRows(refs: Ref[], status: BranchStatus[], ctx: DeleteCtx, f: TidyFilter, now: number): TidyRow[] {
  const st = new Map(status.map((s) => [`${s.kind}:${s.name}`, s]));
  const any = f.merged || f.gone || f.stale;
  const rows: TidyRow[] = [];
  for (const r of refs) {
    if (r.kind === "tag") continue;
    if (r.kind === "remote" && (!f.remote || r.remoteHead)) continue;
    const s = st.get(refKey(r));
    const merged = s?.merged ?? false;
    const time = s?.time ?? 0;
    const stale = time > 0 && now - time > STALE_DAYS * 86400;
    if (any && !((f.merged && merged) || (f.gone && r.gone) || (f.stale && stale))) continue;
    rows.push({ key: refKey(r), name: r.name, kind: r.kind, merged, gone: r.gone, time, unique: s?.unique ?? 0, blocked: blockReason(r, ctx) });
  }
  return rows;
}
