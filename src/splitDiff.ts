// 並排差異：把單欄的差異行排成左右兩欄，並找出可以做字詞標示的刪除／新增配對。
import type { DiffLine } from "./diff";

/** 一列並排：區塊標頭、說明（例如檔尾沒有換行），或左右各一行（索引指向原本的 lines，null 表示補空） */
export type SplitRow = { hunk: number } | { note: number } | { l: number | null; r: number | null };

/** 一段連續的變更：刪除的索引、新增的索引；說明行另外收集 */
function runs(lines: DiffLine[], visit: (dels: number[], adds: number[], notes: number[]) => void, other: (i: number) => void) {
  let i = 0;
  while (i < lines.length) {
    const k = lines[i].kind;
    if (k !== "del" && k !== "add") { other(i++); continue; }
    const dels: number[] = [], adds: number[] = [], notes: number[] = [];
    while (i < lines.length && (lines[i].kind === "del" || (lines[i].kind === "note" && !adds.length))) {
      (lines[i].kind === "del" ? dels : notes).push(i++);
    }
    while (i < lines.length && (lines[i].kind === "add" || lines[i].kind === "note")) {
      (lines[i].kind === "add" ? adds : notes).push(i++);
    }
    visit(dels, adds, notes);
  }
}

/** 刪除行索引 ↔ 新增行索引（兩個方向都放） */
export function pairs(lines: DiffLine[]): Map<number, number> {
  const m = new Map<number, number>();
  runs(lines, (dels, adds) => {
    for (let j = 0; j < Math.min(dels.length, adds.length); j++) {
      m.set(dels[j], adds[j]);
      m.set(adds[j], dels[j]);
    }
  }, () => {});
  return m;
}

export function splitRows(lines: DiffLine[]): SplitRow[] {
  const out: SplitRow[] = [];
  runs(lines, (dels, adds, notes) => {
    for (let j = 0; j < Math.max(dels.length, adds.length); j++) out.push({ l: dels[j] ?? null, r: adds[j] ?? null });
    for (const n of notes) out.push({ note: n });
  }, (i) => {
    const k = lines[i].kind;
    out.push(k === "hunk" ? { hunk: i } : k === "note" ? { note: i } : { l: i, r: i });
  });
  return out;
}
