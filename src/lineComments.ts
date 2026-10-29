// 逐行留言的定位：把討論串對到 diff 的列，與服務無關（只看 side／行號）。

import type { PrThread } from "./api";
import type { DiffLine } from "./diff";

export type Side = "new" | "old";

export function anchorOf(l: DiffLine): { side: Side; line: number } | null {
  if ((l.kind === "add" || l.kind === "ctx") && l.n !== undefined) return { side: "new", line: l.n };
  if (l.kind === "del" && l.o !== undefined) return { side: "old", line: l.o };
  return null;
}

/** 以最後一行的 side 為準，只用同 side 的行算起訖 */
export function rangeOf(lines: DiffLine[]): { side: Side; start: number; end: number } | null {
  const anchors = lines.map(anchorOf).filter((a): a is { side: Side; line: number } => a !== null);
  const last = anchors[anchors.length - 1];
  if (!last) return null;
  const nums = anchors.filter((a) => a.side === last.side).map((a) => a.line);
  return { side: last.side, start: Math.min(...nums), end: Math.max(...nums) };
}

/** 串掛在 side 相符、行號等於 end 的那一列（列索引）；找不到的放 unplaced */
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

/** 路徑 → 非 system 的串數 */
export function threadCounts(threads: PrThread[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of threads) if (!t.system && t.path) m.set(t.path, (m.get(t.path) ?? 0) + 1);
  return m;
}
