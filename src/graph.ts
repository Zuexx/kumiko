// 提交圖的車道配置。依日期排序逐列處理：每個欄位記著「往下預期遇到的提交」，
// 遇到該提交時畫節點，再把欄位交給它的第一個父提交，其餘父提交另開欄位。

export interface GraphRow {
  hash: string;
  parents: string[];
}

export interface RowLayout {
  /** 節點所在欄 */
  col: number;
  /** 進入這一列上緣時各欄預期的提交 */
  before: (string | null)[];
  /** 離開這一列下緣時各欄預期的提交 */
  after: (string | null)[];
  /** 第二個以後的父提交所在欄 */
  extra: number[];
  /** before／after 各欄是哪個子提交連下來的線 */
  beforeFrom: (string | null)[];
  afterFrom: (string | null)[];
}

export function layoutGraph(rows: GraphRow[]): { rows: RowLayout[]; maxLanes: number } {
  let lanes: (string | null)[] = [];
  let froms: (string | null)[] = [];
  const out: RowLayout[] = [];
  let maxLanes = 1;
  for (const c of rows) {
    const before = lanes.slice();
    let col = before.indexOf(c.hash);
    if (col < 0) {
      col = before.indexOf(null);
      if (col < 0) col = before.length;
    }
    const beforeFrom = froms.slice();
    const after = before.slice();
    const afterFrom = beforeFrom.slice();
    while (after.length <= col) { after.push(null); afterFrom.push(null); }
    before.forEach((h, i) => {
      if (h === c.hash && i !== col) { after[i] = null; afterFrom[i] = null; }
    });
    after[col] = c.parents[0] ?? null;
    afterFrom[col] = c.parents.length ? c.hash : null;
    const extra: number[] = [];
    for (const p of c.parents.slice(1)) {
      let j = after.indexOf(p);
      if (j < 0) {
        j = after.indexOf(null);
        if (j < 0) {
          j = after.length;
          after.push(null);
          afterFrom.push(null);
        }
        after[j] = p;
        afterFrom[j] = c.hash;
      }
      extra.push(j);
    }
    while (after.length && after[after.length - 1] === null) { after.pop(); afterFrom.pop(); }
    out.push({ col, before, after, extra, beforeFrom, afterFrom });
    maxLanes = Math.max(maxLanes, before.length, after.length, col + 1);
    lanes = after;
    froms = afterFrom;
  }
  return { rows: out, maxLanes };
}

/** 從 start 往下走的所有祖先（只限已載入的提交）。 */
export function ancestors(start: string, parentsOf: Map<string, string[]>): Set<string> {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const h = stack.pop()!;
    if (seen.has(h)) continue;
    const ps = parentsOf.get(h);
    if (!ps) continue;
    seen.add(h);
    for (const p of ps) stack.push(p);
  }
  return seen;
}

/**
 * 分支聚焦：tip 獨有（base 沒有）的提交，加上它從 base 分出去的分岔點。
 * 已經合併回 base 的分支：沿 base 的第一父提交找到把它帶進來的合併提交，
 * 標出那次合併帶進來的提交、分岔點與合併點。
 * tip 本身就在 base 的第一父鏈上（例如聚焦主幹自己）時，沿第一父提交往下標出一段。
 */
export function focusBranch(tip: string, base: string | null, parentsOf: Map<string, string[]>) {
  const anc = ancestors(tip, parentsOf);
  let stop = base ? ancestors(base, parentsOf) : new Set<string>();
  let uniq = [...anc].filter((h) => !stop.has(h));
  let mergedAt: string | null = null;
  if (!uniq.length && base) {
    for (let h: string | undefined = base; h && h !== tip && parentsOf.has(h); h = parentsOf.get(h)![0]) {
      const ps = parentsOf.get(h)!;
      if (ps.length < 2) continue;
      const main = ancestors(ps[0], parentsOf);
      if (main.has(tip)) continue;
      stop = main;
      uniq = [...anc].filter((x) => !main.has(x));
      mergedAt = h;
      break;
    }
  }
  const fork = new Set<string>();
  for (const u of uniq) for (const p of parentsOf.get(u) ?? []) if (stop.has(p)) fork.add(p);
  if (!uniq.length) {
    let h: string | undefined = tip;
    for (let k = 0; k < 40 && h && parentsOf.has(h); k++) {
      uniq.push(h);
      h = parentsOf.get(h)![0];
    }
  }
  return { set: new Set([...uniq, ...fork, ...(mergedAt ? [mergedAt] : [])]), fork };
}

/**
 * 一段線（子提交 from 連往父提交 to，畫在 row 這一列）要不要亮。
 * 聚焦分支時兩端都在分支上才亮；搜尋時沿用整列是否符合。
 */
export function edgeLit(
  from: string | null,
  to: string | null,
  row: string,
  focus: { set: Set<string> } | null,
  matches: Set<string> | null,
): boolean {
  if (focus) return !!from && !!to && focus.set.has(from) && focus.set.has(to);
  if (matches) return matches.has(row);
  return true;
}
