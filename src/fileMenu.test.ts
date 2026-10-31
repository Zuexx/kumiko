import { describe, expect, it } from "vitest";
import { escapeIgnore, fullPath, ignoreRules, loadFileMenuView, saveFileMenuView } from "./fileMenu";

describe("忽略規則", () => {
  it("一般檔案：只有這個檔、同副檔名、整個資料夾", () => {
    expect(ignoreRules("logs/debug.log")).toEqual([
      { pattern: "/logs/debug.log", label: "只有這個檔案" },
      { pattern: "*.log", label: "所有 .log 檔" },
      { pattern: "/logs/", label: "整個 logs 資料夾" },
    ]);
  });
  it("根目錄的檔案沒有資料夾選項；沒副檔名或點開頭的檔沒有副檔名選項", () => {
    expect(ignoreRules("Makefile").map((r) => r.pattern)).toEqual(["/Makefile"]);
    expect(ignoreRules(".env").map((r) => r.pattern)).toEqual(["/.env"]);
    expect(ignoreRules("src/a.test.ts").map((r) => r.pattern)).toEqual(["/src/a.test.ts", "*.ts", "/src/"]);
  });
  it("資料夾取最近的一層", () => {
    expect(ignoreRules("a/b/c.txt")[2]).toEqual({ pattern: "/a/b/", label: "整個 a/b 資料夾" });
  });
  it("特殊字元要跳脫", () => {
    expect(escapeIgnore("a[1]*?.txt")).toBe("a\\[1\\]\\*\\?.txt");
    expect(escapeIgnore("#x")).toBe("\\#x");
    expect(escapeIgnore("!x")).toBe("\\!x");
    expect(escapeIgnore("x ")).toBe("x\\ ");
    expect(ignoreRules("#notes.md")[0].pattern).toBe("/#notes.md");
  });
});

describe("完整路徑", () => {
  it("Windows 用反斜線", () => {
    expect(fullPath("D:\\work\\repo", "src/a.ts")).toBe("D:\\work\\repo\\src\\a.ts");
    expect(fullPath("D:/work/repo", "src/a.ts")).toBe("D:\\work\\repo\\src\\a.ts");
  });
  it("其他系統用斜線", () => {
    expect(fullPath("/home/me/repo/", "src/a.ts")).toBe("/home/me/repo/src/a.ts");
  });
});

describe("設定", () => {
  it("預設 B，壞值回預設", () => {
    const m = new Map<string, string>();
    const kv = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadFileMenuView(kv)).toBe("B");
    saveFileMenuView("C", kv);
    expect(loadFileMenuView(kv)).toBe("C");
    m.set("kumiko.fileMenuView", "Z");
    expect(loadFileMenuView(kv)).toBe("B");
  });
});
