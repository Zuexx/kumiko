// 提交圖分批載入：一次 5000 筆，捲到接近底部再載下一批。

export const PAGE = 5000;
/** 離底部剩幾列時開始載下一批 */
const NEAR = 200;
/** 不知道總數時「全部載入」用的上限 */
const ALL = 1_000_000_000;

const fmt = (n: number) => n.toLocaleString("en-US");

/** loaded：實際拿到幾筆；limit：這次要了幾筆；total：總數（算不出來為 null） */
export function hasMore(loaded: number, limit: number, total: number | null): boolean {
  return loaded >= limit && (total === null || loaded < total);
}

export function wantMore(s: { rowsLeft: number; loaded: number; limit: number; total: number | null; loading: boolean }): boolean {
  return !s.loading && s.rowsLeft < NEAR && hasMore(s.loaded, s.limit, s.total);
}

export function nextLimit(limit: number, total: number | null, all: boolean): number {
  if (all) return total ?? ALL;
  return limit + PAGE;
}

export function countText(loaded: number, total: number | null): string {
  if (total === null) return `已載入 ${fmt(loaded)} 筆`;
  if (loaded >= total) return `共 ${fmt(total)} 筆`;
  return `已載入 ${fmt(loaded)} / ${fmt(total)} 筆`;
}

export function searchHint(found: number, loaded: number): string {
  return `已載入的 ${fmt(loaded)} 筆裡找到 ${fmt(found)} 筆；更早的還沒找。`;
}
