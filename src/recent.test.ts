import { describe, expect, it } from "vitest";
import { addRecent, removeRecent, sameRoot, MAX_RECENT, type RecentRepo } from "./recent";

const r = (root: string, openedAt = 0): RecentRepo => ({ root, name: root.split("/").pop()!, openedAt });

describe("sameRoot", () => {
  it("Windows 路徑不分大小寫、斜線方向", () => {
    expect(sameRoot("D:/Labs/gitlane", "d:\\labs\\Gitlane")).toBe(true);
    expect(sameRoot("D:/Labs/gitlane", "D:/Labs/gitlane2")).toBe(false);
  });

  it("結尾斜線不影響", () => {
    expect(sameRoot("D:/a/b/", "D:/a/b")).toBe(true);
  });
});

describe("addRecent", () => {
  it("新開的放最前面並記下時間", () => {
    const l = addRecent([r("D:/a", 1)], { root: "D:/b", name: "b" }, 99);
    expect(l.map((x) => x.root)).toEqual(["D:/b", "D:/a"]);
    expect(l[0].openedAt).toBe(99);
  });

  it("重複開啟同一個儲存庫只留一筆並移到最前面", () => {
    const l = addRecent([r("D:/a", 1), r("D:/b", 2)], { root: "d:\\B", name: "B" }, 50);
    expect(l.map((x) => x.root)).toEqual(["d:\\B", "D:/a"]);
  });

  it(`最多保留 ${MAX_RECENT} 筆`, () => {
    const many = Array.from({ length: MAX_RECENT }, (_, i) => r(`D:/r${i}`, i));
    const l = addRecent(many, { root: "D:/new", name: "new" }, 100);
    expect(l).toHaveLength(MAX_RECENT);
    expect(l[0].root).toBe("D:/new");
    expect(l.some((x) => x.root === `D:/r${MAX_RECENT - 1}`)).toBe(false);
  });

  it("舊版存的資料沒有 openedAt 也能讀", () => {
    const old = [{ root: "D:/a", name: "a" }] as RecentRepo[];
    const l = addRecent(old, { root: "D:/b", name: "b" }, 5);
    expect(l[1]).toEqual({ root: "D:/a", name: "a", openedAt: 0 });
  });
});

describe("removeRecent", () => {
  it("依路徑移除", () => {
    expect(removeRecent([r("D:/a"), r("D:/b")], "d:/A").map((x) => x.root)).toEqual(["D:/b"]);
  });
});
