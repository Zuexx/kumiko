import { afterEach, describe, expect, it } from "vitest";
import { LANG_ORDER, langLabel, localeShort, needsReload } from "./lang";
import { setLocale } from "./i18n";

afterEach(() => setLocale("zh"));

describe("介面語言選單", () => {
  it("順序：跟系統、中文、英文", () => {
    expect(LANG_ORDER).toEqual(["system", "zh", "en"]);
  });
  it("語言名稱用自己的文字，跟系統會說目前是哪個", () => {
    expect(langLabel("zh", "en-US")).toBe("繁體中文");
    expect(langLabel("en", "zh-TW")).toBe("English");
    expect(langLabel("system", "en-US")).toBe("跟系統（目前是 English）");
    setLocale("en");
    expect(langLabel("system", "zh-TW")).toBe("System (currently 繁體中文)");
  });
  it("工具列上的短名", () => {
    expect(localeShort()).toBe("中文");
    setLocale("en");
    expect(localeShort()).toBe("EN");
  });
  it("實際語言變了才要重新載入", () => {
    expect(needsReload("en", "zh-TW", "zh")).toBe(true);
    expect(needsReload("zh", "zh-TW", "zh")).toBe(false);
    expect(needsReload("system", "zh-TW", "zh")).toBe(false);
    expect(needsReload("system", "en-US", "zh")).toBe(true);
  });
});
