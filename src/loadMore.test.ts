import { describe, expect, it } from "vitest";
import { countText, hasMore, nextLimit, PAGE, searchHint, wantMore } from "./loadMore";

describe("還有沒有更早的提交", () => {
  it("載入的筆數到上限才可能還有；知道總數時以總數為準", () => {
    expect(hasMore(5000, 5000, null)).toBe(true);
    expect(hasMore(5000, 5000, 12345)).toBe(true);
    expect(hasMore(5000, 5000, 5000)).toBe(false);
    expect(hasMore(320, 5000, null)).toBe(false);
  });
});

describe("捲到底自動載入", () => {
  const base = { loaded: 5000, limit: 5000, total: 12345, loading: false };
  it("離底部不到 200 列才載入", () => {
    expect(wantMore({ ...base, rowsLeft: 199 })).toBe(true);
    expect(wantMore({ ...base, rowsLeft: 800 })).toBe(false);
  });
  it("載入中或已經載完就不再載", () => {
    expect(wantMore({ ...base, rowsLeft: 0, loading: true })).toBe(false);
    expect(wantMore({ ...base, rowsLeft: 0, total: 5000 })).toBe(false);
  });
  it("每次多 5000 筆；全部載入用總數", () => {
    expect(PAGE).toBe(5000);
    expect(nextLimit(5000, 12345, false)).toBe(10000);
    expect(nextLimit(5000, 12345, true)).toBe(12345);
    expect(nextLimit(5000, null, true)).toBeGreaterThan(1e8);
  });
});

describe("文字", () => {
  it("欄位標題的筆數", () => {
    expect(countText(5000, 12345)).toBe("已載入 5,000 / 12,345 筆");
    expect(countText(12345, 12345)).toBe("共 12,345 筆");
    expect(countText(5000, null)).toBe("已載入 5,000 筆");
  });
  it("搜尋只找了已載入的", () => {
    expect(searchHint(812, 5000)).toBe("已載入的 5,000 筆裡找到 812 筆；更早的還沒找。");
  });
});
