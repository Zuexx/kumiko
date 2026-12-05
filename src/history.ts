import { tr } from "./i18n";

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export type HistoryView = "A" | "B" | "C";
export const HISTORY_VIEWS: { id: HistoryView; label: string }[] = [
  { id: "A", label: tr("中央整頁") },
  { id: "B", label: tr("提交圖篩選") },
  { id: "C", label: tr("右欄時間軸") },
];
export type BlameView = "A" | "B" | "C";
export const BLAME_VIEWS: { id: BlameView; label: string }[] = [
  { id: "A", label: tr("左側註記") },
  { id: "B", label: tr("年代色條") },
  { id: "C", label: tr("行尾淡字") },
];
export type DiffLayout = "auto" | "split" | "unified";
export const DIFF_LAYOUTS: { id: DiffLayout; label: string }[] = [
  { id: "auto", label: tr("自動") },
  { id: "split", label: tr("並排") },
  { id: "unified", label: tr("單欄") },
];

function loadOne<T extends string>(key: string, ok: readonly T[], def: T, s: KV | undefined): T {
  try {
    const v = s?.getItem(key);
    if (v && (ok as readonly string[]).includes(v)) return v as T;
  } catch {}
  return def;
}
function saveOne(key: string, v: string, s: KV | undefined) {
  try { s?.setItem(key, v); } catch {}
}

export const loadHistoryView = (s: KV | undefined = ls()) => loadOne<HistoryView>("kumiko.historyView", ["A", "B", "C"], "A", s);
export const saveHistoryView = (v: HistoryView, s: KV | undefined = ls()) => saveOne("kumiko.historyView", v, s);
export const loadBlameView = (s: KV | undefined = ls()) => loadOne<BlameView>("kumiko.blameView", ["A", "B", "C"], "A", s);
export const saveBlameView = (v: BlameView, s: KV | undefined = ls()) => saveOne("kumiko.blameView", v, s);
export const loadDiffLayout = (s: KV | undefined = ls()) => loadOne<DiffLayout>("kumiko.diffLayout", ["auto", "split", "unified"], "auto", s);
export const DIFF_LAYOUT_EVENT = "kumiko:diffLayout";
declare global {
  interface WindowEventMap { [DIFF_LAYOUT_EVENT]: CustomEvent<DiffLayout> }
}
export function saveDiffLayout(v: DiffLayout, s: KV | undefined = ls()) {
  saveOne("kumiko.diffLayout", v, s);
  if (typeof globalThis.dispatchEvent === "function") globalThis.dispatchEvent(new CustomEvent(DIFF_LAYOUT_EVENT, { detail: v }));
}
export const loadDiffIgnoreWs = (s: KV | undefined = ls()) => loadOne("kumiko.diffIgnoreWs", ["true", "false"], "false", s) === "true";
export const saveDiffIgnoreWs = (v: boolean, s: KV | undefined = ls()) => saveOne("kumiko.diffIgnoreWs", String(v), s);
export const loadDiffWords = (s: KV | undefined = ls()) => loadOne("kumiko.diffWords", ["true", "false"], "true", s) === "true";
export const saveDiffWords = (v: boolean, s: KV | undefined = ls()) => saveOne("kumiko.diffWords", String(v), s);

export const SPLIT_MIN_WIDTH = 900;
export function effectiveLayout(setting: DiffLayout, width: number, inline: boolean): "split" | "unified" {
  if (inline) return "unified";
  if (setting === "auto") return width >= SPLIT_MIN_WIDTH ? "split" : "unified";
  return setting;
}

export function blameBlocks(lines: { c: number }[]): boolean[] {
  return lines.map((l, i) => i === 0 || lines[i - 1].c !== l.c);
}

export function ageLevels(commits: { time: number; uncommitted: boolean }[]): number[] {
  const times = [...new Set(commits.filter((c) => !c.uncommitted).map((c) => c.time))].sort((a, b) => b - a);
  const rank = new Map(times.map((t, i) => [t, i]));
  return commits.map((c) => {
    if (c.uncommitted) return -1;
    if (times.length < 2) return 0;
    return Math.round((rank.get(c.time)! / (times.length - 1)) * 5);
  });
}

export function historyNote(entries: { path: string; origPath: string | null }[], more: boolean): string {
  if (more) return tr("只列出最近 {length} 個改過這個檔案的提交", { length: entries.length });
  const olds = [...new Set(entries.map((e) => e.origPath).filter((p): p is string => !!p))];
  return tr("以上 {n} 個提交改過這個檔案", { n: entries.length }) + (olds.length ? tr("，含改名前的 {olds}", { olds: olds.join(tr("、")) }) : "");
}

export function gapsBetween(hits: string[], graph: string[]): (number | null)[] {
  const at = new Map(graph.map((h, i) => [h, i]));
  return hits.map((h, i) => {
    const a = at.get(h), b = at.get(hits[i + 1]);
    return a === undefined || b === undefined ? null : b - a - 1;
  });
}
