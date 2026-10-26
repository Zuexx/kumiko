import { afterEach, describe, expect, it, vi } from "vitest";
import { alpha, hue, inkable, initials, relTime } from "./themes";

describe("alpha", () => {
  it("十六進位色碼轉成 rgba", () => {
    expect(alpha("#7aa2f7", 0.5)).toBe("rgba(122,162,247,0.5)");
    expect(alpha("#000000", 1)).toBe("rgba(0,0,0,1)");
  });
});

describe("initials", () => {
  it("取前兩個詞的首字並轉大寫", () => {
    expect(initials("ada lovelace")).toBe("AL");
    expect(initials("john-doe")).toBe("JD");
    expect(initials("single")).toBe("S");
  });

  it("去掉 [bot] 字尾", () => {
    expect(initials("dependabot[bot]")).toBe("D");
  });

  it("中文名取第一個字", () => {
    expect(initials("測試")).toBe("測");
  });

  it("空名字給問號", () => {
    expect(initials("")).toBe("?");
  });
});

describe("hue", () => {
  it("同名同色、落在 0–359", () => {
    expect(hue("zuexx")).toBe(hue("zuexx"));
    for (const s of ["a", "測試", "dependabot[bot]", ""]) {
      const h = hue(s);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(360);
    }
  });
});

describe("relTime", () => {
  afterEach(() => vi.useRealTimers());
  const at = (agoSec: number) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2_000_000_000_000));
    return relTime(2_000_000_000 - agoSec);
  };

  it("各級距", () => {
    expect(at(10)).toBe("剛剛");
    expect(at(5 * 60)).toBe("5 分鐘前");
    expect(at(3 * 3600)).toBe("3 小時前");
    expect(at(2 * 86400)).toBe("2 天前");
    expect(at(60 * 86400)).toBe("2 個月前");
    expect(at(800 * 86400)).toBe("2 年前");
  });

  it("未來的時間（時鐘不準）當作剛剛", () => {
    expect(at(-500)).toBe("剛剛");
  });
});

describe("inkable", () => {
  it("只有 Lofi 不提供水墨", () => {
    expect(["A", "B", "C", "E"].filter((t) => inkable(t as never))).toEqual(["A", "B", "C"]);
  });
});
