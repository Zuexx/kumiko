import type { PrThread } from "./ipc/types";
import type { DiffLine } from "./diff";
import { tr } from "./i18n";

export type Side = "new" | "old";

export function anchorOf(l: DiffLine): { side: Side; line: number } | null {
  if ((l.kind === "add" || l.kind === "ctx") && l.n !== undefined) return { side: "new", line: l.n };
  if (l.kind === "del" && l.o !== undefined) return { side: "old", line: l.o };
  return null;
}

export function rangeOf(lines: DiffLine[]): { side: Side; start: number; end: number } | null {
  const anchors = lines.map(anchorOf).filter((a): a is { side: Side; line: number } => a !== null);
  const last = anchors[anchors.length - 1];
  if (!last) return null;
  const nums = anchors.filter((a) => a.side === last.side).map((a) => a.line);
  return { side: last.side, start: Math.min(...nums), end: Math.max(...nums) };
}

export function placeThreads(lines: DiffLine[], threads: PrThread[], path: string): { at: Map<number, PrThread[]>; unplaced: PrThread[] } {
  const at = new Map<number, PrThread[]>();
  const unplaced: PrThread[] = [];
  for (const t of threads) {
    if (t.system || t.path !== path) continue;
    const side = t.side ?? "new";
    const idx = lines.findIndex((l) => {
      const a = anchorOf(l);
      return a !== null && a.side === side && a.line === t.end;
    });
    if (idx < 0) { unplaced.push(t); continue; }
    at.set(idx, [...(at.get(idx) ?? []), t]);
  }
  return { at, unplaced };
}

export function threadCounts(threads: PrThread[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of threads) if (!t.system && t.path) m.set(t.path, (m.get(t.path) ?? 0) + 1);
  return m;
}

export function lineLabel(start: number, end: number): string {
  return start === end ? tr("第 {end} 行", { end }) : tr("第 {start}–{end} 行", { start, end });
}

export function threadChanged(t: PrThread, lines: DiffLine[] | null | undefined): boolean {
  if (!t.path || t.end === null || lines === null) return false;
  if (lines === undefined) return true;
  return placeThreads(lines, [t], t.path).unplaced.length > 0;
}
