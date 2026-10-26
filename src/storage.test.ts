import { describe, expect, it } from "vitest";
import { migrateKeys } from "./storage";

const fake = (init: Record<string, string>) => {
  const m = new Map(Object.entries(init));
  return {
    m,
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};

describe("migrateKeys", () => {
  it("舊名稱的設定搬到新鍵名並刪掉舊的，其他鍵不動", () => {
    const s = fake({ "gitlane.theme": "\"A\"", "gitlane.recent": "[]", other: "1" });
    migrateKeys(s, "gitlane.", "kumiko.");
    expect(Object.fromEntries(s.m)).toEqual({ "kumiko.theme": "\"A\"", "kumiko.recent": "[]", other: "1" });
  });

  it("新鍵已經有值時不覆蓋", () => {
    const s = fake({ "gitlane.theme": "\"A\"", "kumiko.theme": "\"C\"" });
    migrateKeys(s, "gitlane.", "kumiko.");
    expect(Object.fromEntries(s.m)).toEqual({ "kumiko.theme": "\"C\"" });
  });

  it("沒有儲存空間時不出錯", () => {
    expect(() => migrateKeys(undefined, "gitlane.", "kumiko.")).not.toThrow();
  });
});
