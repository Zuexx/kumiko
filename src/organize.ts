// 整理提交的清單（純函式、不可變）：合併、拆回、上下移、丟掉、改訊息、視窗內復原，
// 最後轉成後端要的由舊到新的 Group[]。清單新的在前，跟提交圖同方向。

import { tr } from "./i18n";

export type OrganizeView = "A" | "B" | "C";
export const ORGANIZE_VIEWS: { id: OrganizeView; label: string }[] = [
  { id: "A", label: tr("對話框") },
  { id: "B", label: tr("提交圖上方") },
  { id: "C", label: tr("右側面板") },
];

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadOrganizeView(s: KV | undefined = ls()): OrganizeView {
  try {
    const v = s?.getItem("kumiko.organizeView");
    if (v === "A" || v === "B" || v === "C") return v;
  } catch { /* 無法存取時用預設 */ }
  return "A";
}
export function saveOrganizeView(v: OrganizeView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.organizeView", v); } catch { /* 忽略 */ }
}

/** 後端 organize_range 的一筆 */
export interface OrgCommit { sha: string; subject: string; body: string; files: string[]; moreFiles: number }

export interface OrgItem {
  /** 由舊到新；ids[0] 是留下的那筆，也是這列的 key */
  ids: string[];
  /** 第一行（可改） */
  msg: string;
  /** ids[0] 原本的內文 */
  body: string;
  /** ids[0] 原本的第一行 */
  orig: string;
  drop: boolean;
  files: string[];
}

export interface OrgState {
  items: OrgItem[];
  /** 視窗內 ⌘Z 用 */
  past: OrgItem[][];
  /** 打開時的清單（拆回、還原、判斷換位置用） */
  start: OrgItem[];
}

export interface Group { shas: string[]; message: string | null; drop: boolean }

export type Chip = "keep" | "squash" | "reword" | "move" | "drop";

const key = (i: OrgItem) => i.ids[0];

export function init(commits: OrgCommit[]): OrgState {
  const items = commits.map((c) => ({ ids: [c.sha], msg: c.subject, body: c.body, orig: c.subject, drop: false, files: c.files }));
  return { items, past: [], start: items };
}

function next(s: OrgState, items: OrgItem[]): OrgState {
  return { ...s, items, past: [...s.past, s.items] };
}

/** 合併成一筆：2 筆以上、不用相鄰；放在最早那筆（清單最下面）的位置，訊息用它的 */
export function squash(s: OrgState, keys: string[]): OrgState {
  const picked = s.items.filter((i) => keys.includes(key(i)));
  if (picked.length < 2) return s;
  const oldest = picked[picked.length - 1];
  const merged: OrgItem = {
    ...oldest,
    ids: [...picked].reverse().flatMap((i) => i.ids),
    drop: false,
    files: [...new Set([...picked].reverse().flatMap((i) => i.files))],
  };
  return next(s, s.items.flatMap((i) => (i === oldest ? [merged] : picked.includes(i) ? [] : [i])));
}

/** 拆回原本的幾筆，依原本順序放在同一個位置 */
export function unsquash(s: OrgState, k: string): OrgState {
  const it = s.items.find((i) => key(i) === k);
  if (!it || it.ids.length < 2) return s;
  const back = s.start.filter((o) => it.ids.includes(key(o)));
  return next(s, s.items.flatMap((i) => (i === it ? back : [i])));
}

/** 上移（-1，往新的那邊）／下移（+1） */
export function move(s: OrgState, k: string, dir: -1 | 1): OrgState {
  const at = s.items.findIndex((i) => key(i) === k);
  return at < 0 ? s : moveTo(s, k, at + dir);
}

export function moveTo(s: OrgState, k: string, to: number): OrgState {
  const at = s.items.findIndex((i) => key(i) === k);
  if (at < 0 || to < 0 || to >= s.items.length || to === at) return s;
  const items = [...s.items];
  const [m] = items.splice(at, 1);
  items.splice(to, 0, m);
  return next(s, items);
}

/** 選到的全部已丟掉就取消丟掉，否則全部丟掉 */
export function toggleDrop(s: OrgState, keys: string[]): OrgState {
  const picked = s.items.filter((i) => keys.includes(key(i)));
  if (!picked.length) return s;
  const drop = !picked.every((i) => i.drop);
  return next(s, s.items.map((i) => (picked.includes(i) ? { ...i, drop } : i)));
}

/** 改第一行；內文保留。空白或沒變不算 */
export function reword(s: OrgState, k: string, text: string): OrgState {
  const msg = text.split("\n")[0].trim();
  const it = s.items.find((i) => key(i) === k);
  if (!it || !msg || msg === it.msg) return s;
  return next(s, s.items.map((i) => (i === it ? { ...i, msg } : i)));
}

export function reset(s: OrgState): OrgState {
  return s.items === s.start ? s : next(s, s.start);
}

export function undo(s: OrgState): OrgState {
  if (!s.past.length) return s;
  return { ...s, items: s.past[s.past.length - 1], past: s.past.slice(0, -1) };
}

/** 留下來的列，照原本順序排時各自在第幾個 */
function keptOrder(s: OrgState): { now: string[]; was: string[] } {
  const now = s.items.filter((i) => !i.drop).map(key);
  const was = s.start.map(key).filter((k) => now.includes(k));
  return { now, was };
}

export function chip(s: OrgState, it: OrgItem): Chip {
  if (it.drop) return "drop";
  if (it.ids.length > 1) return "squash";
  if (it.msg !== it.orig) return "reword";
  const { now, was } = keptOrder(s);
  return now.indexOf(key(it)) !== was.indexOf(key(it)) ? "move" : "keep";
}

export interface Summary {
  before: number;
  after: number;
  /** 合併成一筆的組數 */
  groups: number;
  rewords: number;
  /** 丟掉的提交筆數 */
  drops: number;
  /** 列的順序換了 */
  moved: boolean;
  /** 提交實際重做的順序變了或有丟掉：可能會衝突 */
  risky: boolean;
  changed: boolean;
}

export function summary(s: OrgState): Summary {
  const kept = s.items.filter((i) => !i.drop);
  const { now, was } = keptOrder(s);
  const moved = now.join() !== was.join();
  // 由舊到新實際套用的順序，跟原本由舊到新的順序比
  const applied = [...kept].reverse().flatMap((i) => i.ids);
  const orig = [...s.start].reverse().map(key).filter((k) => applied.includes(k));
  const drops = s.items.filter((i) => i.drop).reduce((n, i) => n + i.ids.length, 0);
  const sum = {
    before: s.start.length,
    after: kept.length,
    groups: kept.filter((i) => i.ids.length > 1).length,
    rewords: kept.filter((i) => i.ids.length === 1 && i.msg !== i.orig).length,
    drops,
    moved,
    risky: drops > 0 || applied.join() !== orig.join(),
  };
  return { ...sum, changed: sum.groups > 0 || sum.rewords > 0 || sum.drops > 0 || sum.moved || sum.risky };
}

/** 轉成後端的 Group[]（由舊到新）。訊息沒改給 null，改了給「新的第一行＋原本內文」 */
export function toGroups(s: OrgState): Group[] {
  return [...s.items].reverse().map((i) => ({
    shas: i.ids,
    message: i.msg !== i.orig ? (i.body ? `${i.msg}\n\n${i.body}` : i.msg) : null,
    drop: i.drop,
  }));
}

/** 從 HEAD 沿第一個父提交走 n 步的提交（提交圖右鍵判斷在不在可整理範圍內）；中途沒載入就停 */
export function firstParents(head: string | null, n: number, parentOf: (hash: string) => string | undefined): Set<string> {
  const out = new Set<string>();
  for (let h = head ?? undefined; h && out.size < n; h = parentOf(h)) out.add(h);
  return out;
}
