import { tr } from "./i18n";

export const PAGE = 5000;
const NEAR = 200;
const ALL = 1_000_000_000;

const fmt = (n: number) => n.toLocaleString("en-US");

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
  if (total === null) return tr("已載入 {v} 筆", { v: fmt(loaded) });
  if (loaded >= total) return tr("共 {v} 筆", { v: fmt(total) });
  return tr("已載入 {v} / {v2} 筆", { v: fmt(loaded), v2: fmt(total) });
}

export function searchHint(found: number, loaded: number): string {
  return tr("已載入的 {v} 筆裡找到 {v2} 筆；更早的還沒找。", { v: fmt(loaded), v2: fmt(found) });
}
