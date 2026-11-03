import { describe, expect, it } from "vitest";
import { errorText, progressText, CHECK_EVERY_MS, notesList } from "./update";

describe("自動更新", () => {
  it("錯誤碼換成說明", () => {
    expect(errorText("UPDATE_NO_ACCOUNT")).toContain("GitHub");
    expect(errorText("GH_NO_ACCESS")).toContain("Kumiko");
    expect(errorText("GH_NET")).toContain("網路");
    expect(errorText("GH_AUTH_EXPIRED")).toContain("過期");
    expect(errorText("something odd")).toContain("something odd");
  });

  it("下載進度用 MB 顯示，不知道總大小時只顯示已下載", () => {
    expect(progressText(19_293_798, 31_037_850)).toBe("下載中 18.4 / 29.6 MB");
    expect(progressText(5_242_880, null)).toBe("下載中 5.0 MB");
  });

  it("每 6 小時檢查一次", () => {
    expect(CHECK_EVERY_MS).toBe(6 * 3600 * 1000);
  });

  it("說明只取「這一版的變更」底下的條列", () => {
    const body = "# 安裝說明\n- 下載 dmg\n\n## 這一版的變更 · Changes\n\n- 修表格\n- 修標籤\n";
    expect(notesList(body)).toEqual(["修表格", "修標籤"]);
    expect(notesList("- a\n- b")).toEqual(["a", "b"]);
    expect(notesList(null)).toEqual([]);
  });
});
