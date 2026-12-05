import { afterEach, describe, expect, it } from "vitest";
import { createElement, type ReactElement } from "react";
import { dateLocale, getLocale, loadLang, resolveLocale, saveLang, setLocale, tr, trk, trn, trParts, verbatim } from "./i18n";

afterEach(() => setLocale("zh"));

describe("語言", () => {
  it("跟系統：中文系統用中文，其他一律英文", () => {
    expect(resolveLocale("system", "zh-TW")).toBe("zh");
    expect(resolveLocale("system", "zh-Hant-HK")).toBe("zh");
    expect(resolveLocale("system", "zh-CN")).toBe("zh");
    expect(resolveLocale("system", "en-US")).toBe("en");
    expect(resolveLocale("system", "ja-JP")).toBe("en");
    expect(resolveLocale("system", undefined)).toBe("en");
    expect(resolveLocale("zh", "en-US")).toBe("zh");
    expect(resolveLocale("en", "zh-TW")).toBe("en");
  });
  it("存在 localStorage，壞掉的值當成跟系統", () => {
    const m = new Map<string, string>();
    const kv = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadLang(kv)).toBe("system");
    saveLang("en", kv);
    expect(loadLang(kv)).toBe("en");
    m.set("kumiko.lang", "fr");
    expect(loadLang(kv)).toBe("system");
  });
});

describe("翻譯", () => {
  it("中文原樣回傳，英文查表", () => {
    expect(tr("擷取")).toBe("擷取");
    setLocale("en");
    expect(getLocale()).toBe("en");
    expect(tr("擷取")).toBe("Fetch");
  });
  it("代入變數", () => {
    expect(tr("{v} 分鐘前", { v: 3 })).toBe("3 分鐘前");
    setLocale("en");
    expect(tr("{v} 分鐘前", { v: 3 })).toBe("3 min ago");
  });
  it("英文單複數用 | 分開，n 是 1 用前面那個", () => {
    setLocale("en");
    expect(tr("{n} 個檔案", { n: 1 })).toBe("1 file");
    expect(tr("{n} 個檔案", { n: 2 })).toBe("2 files");
    expect(tr("{n} 個檔案", { n: 0 })).toBe("0 files");
  });
  it("沒有 n 時看第一個數字變數", () => {
    setLocale("en");
    expect(tr("{v} 天前", { v: 1 })).toBe("1 day ago");
    expect(tr("{v} 天前", { v: 3 })).toBe("3 days ago");
  });
  it("@@ 後面是區分情境用的，中文不顯示", () => {
    expect(tr("暫存@@stage")).toBe("暫存");
    setLocale("en");
    expect(tr("暫存@@stage")).toBe("Stage");
  });
  it("表裡沒有的字退回中文", () => {
    setLocale("en");
    expect(tr("表裡沒有這句")).toBe("表裡沒有這句");
  });
  it("verbatim 原樣回傳，用在不能翻的字（寫進 git 的訊息、語言自己的名稱、和後端比對的字）", () => {
    setLocale("en");
    expect(verbatim("繁體中文")).toBe("繁體中文");
  });
  it("trk 只是標記，原樣回傳", () => {
    setLocale("en");
    expect(trk("擷取")).toBe("擷取");
  });
  it("trn 可以代入元素，照翻譯後的語序排", () => {
    const b = createElement("b", null, "main");
    const el = trn("把 {s} 合併進 {t}", { s: "dev", t: b }) as ReactElement<{ children: unknown[] }>;
    expect(el.props.children).toEqual(["把 ", "dev", " 合併進 ", b, ""]);
    setLocale("en");
    const en = trn("把 {s} 合併進 {t}", { s: "dev", t: b }) as ReactElement<{ children: unknown[] }>;
    expect(en.props.children).toEqual(["Merge ", "dev", " into ", b, ""]);
  });
  it("trParts 拆成片段：變數換成片段、**粗體** 交給 bold", () => {
    const b = (s: string) => ({ b: s });
    expect(trParts("{t} 沒有自己的新提交，會直接**往前移**到 {s} 的位置（快轉），不產生合併提交。", { t: { b: "main" }, s: "dev" }, b))
      .toEqual([{ b: "main" }, " 沒有自己的新提交，會直接", { b: "往前移" }, "到 ", "dev", " 的位置（快轉），不產生合併提交。"]);
    setLocale("en");
    expect(trParts("{t} 沒有自己的新提交，會直接**往前移**到 {s} 的位置（快轉），不產生合併提交。", { t: { b: "main" }, s: "dev" }, b))
      .toEqual([{ b: "main" }, " has no new commits of its own, so it simply ", { b: "moves forward" }, " to ", "dev", " (fast-forward) without a merge commit."]);
    setLocale("zh");
    expect(trParts("其中 **{n} 筆已經推送**", { n: 2 }, b)).toEqual(["其中 ", { b: "2 筆已經推送" }]);
  });
  it("日期格式跟著語言", () => {
    expect(dateLocale()).toBe("zh-TW");
    setLocale("en");
    expect(dateLocale()).toBe("en-US");
  });
});
