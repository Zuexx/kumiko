// 從單一檔案的差異挑出部分變更行，組成可交給 git apply 的 patch。
//
// 正向（暫存）：沒選的刪除行保留成情境行，沒選的新增行拿掉。
// 反向（取消暫存、捨棄，搭配 git apply -R）：沒選的新增行保留成情境行，沒選的刪除行拿掉。

import { parseDiff, type DiffLine } from "./diff";

const isChange = (l: DiffLine) => l.kind === "add" || l.kind === "del";

/** 第 hunk 個區塊（省略時為全部）的變更行在 parseDiff 結果中的索引 */
export function changeIndices(lines: DiffLine[], hunk?: number): number[] {
  const out: number[] = [];
  let h = -1;
  lines.forEach((l, i) => {
    if (l.kind === "hunk") h++;
    else if (isChange(l) && (hunk === undefined || h === hunk)) out.push(i);
  });
  return out;
}

/** a、b 兩行之間（含兩端、不分先後）的變更行索引，給拖曳與 Shift 範圍選取用 */
export function rangeIndices(lines: DiffLine[], a: number, b: number, keep: (l: DiffLine) => boolean = isChange): number[] {
  const out: number[] = [];
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (keep(lines[i])) out.push(i);
  return out;
}

/** selected 是 parseDiff(text) 的索引；沒選到任何變更行時回傳 null */
export function buildPatch(text: string, selected: Set<number>, reverse: boolean): string | null {
  const lines = parseDiff(text);
  const raw = text.split("\n");
  const header = raw.slice(0, raw.findIndex((l) => l.startsWith("@@ "))).join("\n") + "\n";

  // 依區塊分組
  const hunks: { head: string; items: number[] }[] = [];
  lines.forEach((l, i) => {
    if (l.kind === "hunk") hunks.push({ head: l.text, items: [] });
    else hunks[hunks.length - 1]?.items.push(i);
  });

  let body = "";
  let shift = 0; // 前面區塊造成的行數增減
  for (const h of hunks) {
    if (!h.items.some((i) => selected.has(i) && isChange(lines[i]))) continue;
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(h.head)!;
    const out: string[] = [];
    let oldN = 0, newN = 0, kept = false;
    for (const i of h.items) {
      const l = lines[i];
      const sel = selected.has(i);
      const keepAs = (sign: string) => { out.push(sign + l.text); kept = true; };
      if (l.kind === "note") { if (kept) out.push("\\ " + l.text); continue; }
      kept = false;
      if (l.kind === "ctx") { keepAs(" "); oldN++; newN++; }
      else if (l.kind === "del") {
        if (sel) { keepAs("-"); oldN++; }
        else if (!reverse) { keepAs(" "); oldN++; newN++; }
      } else if (l.kind === "add") {
        if (sel) { keepAs("+"); newN++; }
        else if (reverse) { keepAs(" "); oldN++; newN++; }
      }
    }
    // 正向時舊檔那側原封不動，反向時新檔那側原封不動
    const oldStart = reverse ? +m[2] - shift : +m[1];
    const newStart = reverse ? +m[2] : +m[1] + shift;
    shift += newN - oldN;
    body += `@@ -${oldStart},${oldN} +${newStart},${newN} @@${m[3]}\n` + out.map((x) => x + "\n").join("");
  }
  return body ? header + body : null;
}
