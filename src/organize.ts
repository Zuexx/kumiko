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
  } catch {}
  return "A";
}
export function saveOrganizeView(v: OrganizeView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.organizeView", v); } catch {}
}

export interface OrgCommit { sha: string; subject: string; body: string; files: string[]; moreFiles: number }

export interface OrgItem {
  ids: string[];
  msg: string;
  body: string;
  orig: string;
  drop: boolean;
  files: string[];
}

export interface OrgState {
  items: OrgItem[];
  past: OrgItem[][];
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

export function unsquash(s: OrgState, k: string): OrgState {
  const it = s.items.find((i) => key(i) === k);
  if (!it || it.ids.length < 2) return s;
  const back = s.start.filter((o) => it.ids.includes(key(o)));
  return next(s, s.items.flatMap((i) => (i === it ? back : [i])));
}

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

export function toggleDrop(s: OrgState, keys: string[]): OrgState {
  const picked = s.items.filter((i) => keys.includes(key(i)));
  if (!picked.length) return s;
  const drop = !picked.every((i) => i.drop);
  return next(s, s.items.map((i) => (picked.includes(i) ? { ...i, drop } : i)));
}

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
  groups: number;
  rewords: number;
  drops: number;
  moved: boolean;
  risky: boolean;
  changed: boolean;
}

export function summary(s: OrgState): Summary {
  const kept = s.items.filter((i) => !i.drop);
  const { now, was } = keptOrder(s);
  const moved = now.join() !== was.join();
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

export function toGroups(s: OrgState): Group[] {
  return [...s.items].reverse().map((i) => ({
    shas: i.ids,
    message: i.msg !== i.orig ? (i.body ? `${i.msg}\n\n${i.body}` : i.msg) : null,
    drop: i.drop,
  }));
}

export function firstParents(head: string | null, n: number, parentOf: (hash: string) => string | undefined): Set<string> {
  const out = new Set<string>();
  for (let h = head ?? undefined; h && out.size < n; h = parentOf(h)) out.add(h);
  return out;
}
