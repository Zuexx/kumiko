import { describe, it, expect } from "vitest";
import { osLabel, copyText, ABOUT_URL } from "./about";

describe("osLabel", () => {
  it("把作業系統與架構轉成好讀的名稱", () => {
    expect(osLabel("macos", "aarch64")).toBe("macOS arm64");
    expect(osLabel("macos", "x86_64")).toBe("macOS x64");
    expect(osLabel("windows", "x86_64")).toBe("Windows x64");
  });
  it("不認得的原樣顯示，空的回空字串", () => {
    expect(osLabel("linux", "x86_64")).toBe("linux x64");
    expect(osLabel("", "")).toBe("");
  });
});

describe("copyText", () => {
  it("包含版號與作業系統", () => {
    expect(copyText("0.1.0-beta.2", "macos", "aarch64")).toBe("Kumiko 0.1.0-beta.2（macOS arm64）");
  });
  it("不知道作業系統時仍有版號", () => {
    expect(copyText("0.1.0-beta.2", "", "")).toBe("Kumiko 0.1.0-beta.2");
  });
  it("GitHub 連結", () => expect(ABOUT_URL).toBe("https://github.com/Zuexx/kumiko"));
});
