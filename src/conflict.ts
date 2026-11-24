// 衝突編輯器的純邏輯：解析 git 寫進工作目錄的衝突標記、記錄每處衝突選了哪些行、組回檔案內容。

import { tr } from "./i18n";

export interface CtxSeg { kind: "ctx"; lines: string[] }
export interface ConflictSeg { kind: "conf"; ours: string[]; theirs: string[]; base: string[] | null }
export type Seg = CtxSeg | ConflictSeg;

export interface ParsedConflicts {
  segs: Seg[];
  eol: "\n" | "\r\n";
  /** 檔尾有沒有換行 */
  finalEol: boolean;
  oursLabel: string | null;
  theirsLabel: string | null;
  conflicts: number;
}

type Side = "o" | "t";
/** o：目前（ours）；t：合併進來（theirs）；e：手動編輯 */
export interface ResultLine { text: string; from: Side | "e" }

/** 一處衝突的選擇。o/t 是各自保留的行索引；first 決定兩邊都有時誰在前；edit 有值時取代勾選結果。 */
export interface Pick { o: number[]; t: number[]; first: Side; edit?: string[] | null }
export type BlockMode = "o" | "t" | "ot" | "to";

const marker = (line: string, m: string) => line === m || line.startsWith(m + " ");

export function parseConflicts(text: string): ParsedConflicts {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const finalEol = text.endsWith("\n");
  const body = finalEol ? text.slice(0, -eol.length) : text;
  const lines = text === "" ? [] : body.split(eol);
  const segs: Seg[] = [];
  let oursLabel: string | null = null, theirsLabel: string | null = null;
  const ctx = (l: string[]) => {
    if (!l.length) return;
    const last = segs[segs.length - 1];
    if (last?.kind === "ctx") last.lines.push(...l);
    else segs.push({ kind: "ctx", lines: [...l] });
  };

  let i = 0;
  while (i < lines.length) {
    if (!marker(lines[i], "<<<<<<<")) { ctx([lines[i++]]); continue; }
    // 往下找完整的 ||||||| ／ ======= ／ >>>>>>>，找不到就當一般內容
    const ours: string[] = [], theirs: string[] = [];
    let base: string[] | null = null, part: "o" | "b" | "t" = "o", j = i + 1, end = -1;
    for (; j < lines.length; j++) {
      const l = lines[j];
      if (part === "o" && marker(l, "|||||||")) { base = []; part = "b"; continue; }
      if (part !== "t" && l === "=======") { part = "t"; continue; }
      if (part === "t" && marker(l, ">>>>>>>")) { end = j; break; }
      if (marker(l, "<<<<<<<")) break;
      (part === "o" ? ours : part === "b" ? base! : theirs).push(l);
    }
    if (end < 0) { ctx([lines[i++]]); continue; }
    // 取消解決後 git 重寫的標記只寫 ours／theirs，不是分支名稱
    const label = (l: string, generic: string) => { const v = l.slice(8).trim(); return v && v !== generic ? v : null; };
    oursLabel ??= label(lines[i], "ours");
    theirsLabel ??= label(lines[end], "theirs");
    segs.push({ kind: "conf", ours, theirs, base });
    i = end + 1;
  }
  return { segs, eol, finalEol, oursLabel, theirsLabel, conflicts: segs.filter((s) => s.kind === "conf").length };
}

export const emptyPick = (): Pick => ({ o: [], t: [], first: "o" });

export const isResolved = (p: Pick) => p.edit != null || p.o.length + p.t.length > 0;

export function pickMode(c: ConflictSeg, mode: BlockMode): Pick {
  const all = (n: number) => Array.from({ length: n }, (_, k) => k);
  return { o: mode.includes("o") ? all(c.ours.length) : [], t: mode.includes("t") ? all(c.theirs.length) : [], first: mode[0] as Side,
    // 選了空的一邊仍要算已解決：用空的手動內容表示「這塊刪掉」
    edit: (mode === "o" && !c.ours.length) || (mode === "t" && !c.theirs.length) ? [] : null };
}

export function modeOf(c: ConflictSeg, p: Pick): BlockMode | "mix" | "" {
  if (!isResolved(p)) return "";
  // 手動內容只有「選了空的一邊」這種情況能對回整塊模式
  if (p.edit != null) return p.edit.length ? "mix" : !c.ours.length ? "o" : !c.theirs.length ? "t" : "mix";
  const fo = p.o.length === c.ours.length, ft = p.t.length === c.theirs.length;
  if (fo && !p.t.length) return "o";
  if (ft && !p.o.length) return "t";
  if (fo && ft) return p.first === "o" ? "ot" : "to";
  return "mix";
}

export function toggleLine(p: Pick, side: Side, k: number): Pick {
  const was = p[side].includes(k);
  const empty = !p.o.length && !p.t.length;
  const next = was ? p[side].filter((x) => x !== k) : [...p[side], k].sort((a, b) => a - b);
  return { ...p, [side]: next, first: empty && !was ? side : p.first, edit: null };
}

export function resultOf(c: ConflictSeg, p: Pick): ResultLine[] | null {
  if (!isResolved(p)) return null;
  if (p.edit != null) return p.edit.map((text) => ({ text, from: "e" as const }));
  const o = p.o.map((k) => ({ text: c.ours[k], from: "o" as const }));
  const t = p.t.map((k) => ({ text: c.theirs[k], from: "t" as const }));
  return p.first === "o" ? [...o, ...t] : [...t, ...o];
}

/** 每處衝突都解決了才回傳完整檔案內容，否則 null。picks 依衝突出現順序。 */
export function buildText(p: ParsedConflicts, picks: Pick[]): string | null {
  const out: string[] = [];
  let n = 0;
  for (const s of p.segs) {
    if (s.kind === "ctx") { out.push(...s.lines); continue; }
    const r = resultOf(s, picks[n++] ?? emptyPick());
    if (!r) return null;
    out.push(...r.map((l) => l.text));
  }
  if (!out.length) return "";
  return out.join(p.eol) + (p.finalEol ? p.eol : "");
}

// ---------- 預設版面 ----------

/** A 三窗格、B 單欄卡片、C 三欄並排 */
export type ConflictView = "A" | "B" | "C";
export const CONFLICT_VIEWS: { id: ConflictView; label: string }[] = [
  { id: "C", label: tr("三欄並排") },
  { id: "A", label: tr("三窗格") },
  { id: "B", label: tr("單欄卡片") },
];

type KV = Pick2<Storage, "getItem" | "setItem">;
type Pick2<T, K extends keyof T> = { [P in K]: T[P] };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadConflictView(s: KV | undefined = ls()): ConflictView {
  try {
    const v = s?.getItem("kumiko.conflictView");
    if (v === "A" || v === "B" || v === "C") return v;
  } catch { /* 無法存取時用預設 */ }
  return "C";
}

export function saveConflictView(v: ConflictView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.conflictView", v); } catch { /* 忽略 */ }
}

/** 上色用：把共同段落和每處衝突取的行（pick 拿第 n 處衝突要放的行）接成一份文件；start[si] 是第 si 段的第一行在文件裡的位置 */
export function sideDoc(p: ParsedConflicts, pick: (c: ConflictSeg, n: number) => string[]): { lines: string[]; start: number[] } {
  const lines: string[] = [], start: number[] = [];
  let n = 0;
  for (const s of p.segs) {
    start.push(lines.length);
    lines.push(...(s.kind === "ctx" ? s.lines : pick(s, n++)));
  }
  return { lines, start };
}
