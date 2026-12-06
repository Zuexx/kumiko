import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EN } from "./locales/en";

const CJK = /[\u3400-\u9fff\uff00-\uffef\u3000-\u303f]/;

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? files(p, ext) : ext.test(e.name) ? [p] : [];
  });
}

const stripComments = (s: string) => s
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
  .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const FRONT = files("src", /\.tsx?$/).filter((f) => !/\.test\.tsx?$/.test(f) && !/locales[\\/]/.test(f) && !/[\\/]i18n\.ts$/.test(f));
const LIT = /\btr(?:k|n|Parts)?\(\s*"((?:\\.|[^"\\])*)"/g;
const VERBATIM = /\bverbatim\(\s*"(?:\\.|[^"\\])*"\s*\)/g;

function keysIn(src: string): string[] {
  return [...src.matchAll(LIT)].map((m) => JSON.parse(`"${m[1]}"`) as string);
}

describe("前端翻譯", () => {
  const used = new Map<string, string>();
  for (const f of FRONT) for (const k of keysIn(readFileSync(f, "utf8"))) used.set(k, f);

  it("沒有包起來的中文", () => {
    const bad: string[] = [];
    for (const f of FRONT) {
      const raw = readFileSync(f, "utf8"), orig = raw.split("\n");
      stripComments(raw).split("\n").forEach((line, i) => {
        if (CJK.test(line.replace(LIT, "").replace(VERBATIM, ""))) bad.push(`${f}:${i + 1}: ${orig[i].trim().slice(0, 100)}`);
      });
    }
    expect(bad).toEqual([]);
  });
  it("每一句都有英文", () => {
    expect([...used.keys()].filter((k) => !(k in EN)).map((k) => `${used.get(k)}: ${k}`)).toEqual([]);
  });
  it("英文表沒有用不到的", () => {
    expect(Object.keys(EN).filter((k) => !used.has(k))).toEqual([]);
  });
  it("每個鍵都有中文（不是只有變數和標點的碎片）", () => {
    expect([...used.keys()].filter((k) => !CJK.test(k))).toEqual([]);
  });
  it("變數名稱一致", () => {
    const vars = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join(",");
    const bad = Object.entries(EN).flatMap(([zh, en]) =>
      en.split("|").filter((e) => vars(e) !== vars(zh)).map((e) => `${zh} → ${e}`));
    expect(bad).toEqual([]);
  });
});

const blankKeepingLines = (s: string) => s.replace(/[^\n]/g, " ");

function stripCfgTestItems(src: string): string {
  const out: string[] = [];
  let at = 0;
  for (let start = src.indexOf("#[cfg(test)]"); start !== -1; start = src.indexOf("#[cfg(test)]", at)) {
    let depth = 0, end = start + "#[cfg(test)]".length;
    for (; end < src.length; end++) {
      const c = src[end];
      if (c === "{" || c === "[" || c === "(") depth++;
      else if (c === "}" || c === "]" || c === ")") {
        depth--;
        if (depth === 0 && c === "}") break;
      } else if (c === ";" && depth === 0) break;
    }
    out.push(src.slice(at, start), blankKeepingLines(src.slice(start, end + 1)));
    at = end + 1;
  }
  out.push(src.slice(at));
  return out.join("");
}

describe("stripCfgTestItems", () => {
  it("只剝掉 #[cfg(test)] 後面那一個項目，後面的正式程式碼照樣檢查", () => {
    const src = "#[cfg(test)]\nmod a_tests;\nfn b() { \"留下\" }\n#[cfg(test)]\nmod t {\n  fn x() { \"剝掉\" }\n}\nfn c() {}\n";
    const out = stripCfgTestItems(src);
    expect(out).toContain("留下");
    expect(out).not.toContain("剝掉");
    expect(out).not.toContain("a_tests");
    expect(out).toContain("fn c()");
    expect(out.split("\n")).toHaveLength(src.split("\n").length);
  });
});

describe("後端翻譯", () => {
  const RS = files("src-tauri/src", /\.rs$/).filter((f) => !/_tests\.rs$/.test(f));
  it("沒有包起來的中文", () => {
    const bad: string[] = [];
    for (const f of RS) {
      const raw = readFileSync(f, "utf8");
      const src = stripCfgTestItems(stripComments(raw))
        .replace(/trf?!\(\s*"(?:\\.|[^"\\])*"/g, "tr!(")
        .replace(/verbatim!\(\s*"(?:\\.|[^"\\])*"\s*\)/g, "verbatim!()");
      src.split("\n").forEach((line, i) => {
        if (CJK.test(line)) bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`);
      });
    }
    expect(bad).toEqual([]);
  });
});
