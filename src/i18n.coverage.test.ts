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

describe("後端翻譯", () => {
  const RS = files("src-tauri/src", /\.rs$/).filter((f) => !/_tests\.rs$/.test(f));
  it("沒有包起來的中文", () => {
    const bad: string[] = [];
    for (const f of RS) {
      const raw = readFileSync(f, "utf8");
      const src = stripComments(raw)
        .replace(/#\[cfg\(test\)\][\s\S]*$/, "")
        .replace(/trf?!\(\s*"(?:\\.|[^"\\])*"/g, "tr!(")
        .replace(/verbatim!\(\s*"(?:\\.|[^"\\])*"\s*\)/g, "verbatim!()");
      src.split("\n").forEach((line, i) => {
        if (CJK.test(line)) bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`);
      });
    }
    expect(bad).toEqual([]);
  });
});
