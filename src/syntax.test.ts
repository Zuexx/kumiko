import { describe, expect, it } from "vitest";
import { diffTokens, highlightLines, langOf, pieces, syncOk, tokAt, type Tok } from "./syntax";
import { loadSyntax, saveSyntax, SYNTAX_SCHEMES } from "./syntaxScheme";
import { parseDiff } from "./diff";

const join = (l: Tok[]) => l.map((t) => t.t).join("");
const cls = (l: Tok[], word: string) => l.find((t) => t.t.includes(word))?.c;

describe("語言判斷", () => {
  it("看副檔名", () => {
    expect(langOf("src/App.tsx")).toBe("typescript");
    expect(langOf("a/b.mjs")).toBe("javascript");
    expect(langOf("src-tauri/src/lib.rs")).toBe("rust");
    expect(langOf("x.YAML")).toBe("yaml");
    expect(langOf("Cargo.toml")).toBe("ini");
    expect(langOf("App.vue")).toBe("xml");
  });
  it("看檔名", () => {
    expect(langOf("docker/Dockerfile")).toBe("dockerfile");
    expect(langOf("Makefile")).toBe("makefile");
  });
  it("認不得的不上色", () => {
    expect(langOf("Cargo.lock")).toBeNull();
    expect(langOf(".gitignore")).toBeNull();
    expect(langOf("README")).toBeNull();
    expect(langOf("a.unknownext")).toBeNull();
  });
});

describe("整段上色再切行", () => {
  it("每行串起來等於原文，關鍵字、字串、數字有分類", () => {
    const src = ['const a = "x<&>\'";', "  return foo(1);"];
    const out = highlightLines(src, "typescript")!;
    expect(out.map(join)).toEqual(src);
    expect(cls(out[0], "const")).toBe("kw");
    expect(cls(out[0], "x<&>")).toBe("str");
    expect(cls(out[1], "foo")).toBe("fn");
    expect(cls(out[1], "1")).toBe("num");
  });
  it("多行註解的第二行仍是註解", () => {
    const src = ["/** 開頭", " * 第二行 */", "let x = 1;"];
    const out = highlightLines(src, "typescript")!;
    expect(out.map(join)).toEqual(src);
    expect(out[1].every((t) => t.c === "com")).toBe(true);
    expect(cls(out[2], "let")).toBe("kw");
  });
  it("跨行字串的第二行仍是字串", () => {
    const src = ["const s = `a", "b ${x} c`;"];
    const out = highlightLines(src, "typescript")!;
    expect(out.map(join)).toEqual(src);
    expect(cls(out[1], "b ")).toBe("str");
    // 樣板字串裡的 ${} 是程式碼，不算字串
    expect(cls(out[1], "x")).not.toBe("str");
  });
  it("類別名稱算型別", () => {
    const out = highlightLines(["class Foo extends Bar {}"], "typescript")!;
    expect(cls(out[0], "Foo")).toBe("type");
  });
  it("空行與 HTML 標籤都保留原文", () => {
    const src = ['<div class="a">', "", "</div>"];
    expect(highlightLines(src, "xml")!.map(join)).toEqual(src);
  });
  it("超過 1000 字元的那一行不上色，其他行照樣上色", () => {
    const long = `const x = "${"a".repeat(1200)}";`;
    const out = highlightLines(["let a = 1;", long], "typescript")!;
    expect(out[1]).toEqual([{ t: long, c: null }]);
    expect(cls(out[0], "let")).toBe("kw");
  });
  it("超過 20000 行整個不上色", () => {
    expect(highlightLines(Array(20001).fill("let a = 1;"), "typescript")).toBeNull();
  });
});

describe("差異上色", () => {
  it("刪除行用舊版、新增行用新版，各自接續多行註解", () => {
    const text = [
      "@@ -1,3 +1,3 @@",
      " /*",
      "-old */ let a = 1;",
      "+still comment",
      "+*/ let b = 2;",
    ].join("\n");
    const lines = parseDiff(text);
    const m = diffTokens(lines, "typescript");
    expect(m.has(0)).toBe(false); // 區塊標頭不上色
    for (const [k, toks] of m) expect(join(toks)).toBe(lines[k < 0 ? -1 - k : k].text);
    expect(cls(m.get(2)!, "let")).toBe("kw"); // 舊版：註解在 */ 結束
    expect(m.get(3)!.every((t) => t.c === "com")).toBe(true); // 新版：還在註解裡
    expect(cls(m.get(4)!, "let")).toBe("kw");
  });
  it("沒有語言就是空的", () => {
    expect(diffTokens(parseDiff("@@ -1 +1 @@\n-a\n+b"), null).size).toBe(0);
  });
});

describe("審查修正", () => {
  it("F1 超長行結束註解／字串，後面的行不會整片錯色", () => {
    const a = highlightLines(["/* doc", "x".repeat(1100) + " */", "const a = 1;"], "typescript")!;
    expect(cls(a[2], "const")).toBe("kw");
    const b = highlightLines(["const s = `", "y".repeat(1100) + "`;", "const a = 1;"], "typescript")!;
    expect(cls(b[2], "const")).toBe("kw");
    expect(join(a[1])).toBe("x".repeat(1100) + " */");
  });
  it("F2 同步門檻看總字數", () => {
    expect(syncOk(Array(300).fill("a = 1;"))).toBe(true);
    expect(syncOk(Array(301).fill("a"))).toBe(false);
    expect(syncOk(Array(150).fill("x".repeat(990)))).toBe(false);
  });
  it("F3 並排左欄的前後文用舊版上色", () => {
    const d = parseDiff(["@@ -1,3 +1,2 @@", "-/*", " int a = 1;", " */"].join("\n"));
    const m = diffTokens(d, "c");
    expect(tokAt(m, 2, "ctx", "a")!.every((t) => t.c === "com")).toBe(true); // 舊版：還在註解裡
    expect(tokAt(m, 2, "ctx", "b")!.some((t) => t.c !== "com")).toBe(true); // 新版：程式碼
    expect(tokAt(m, 1, "del", "a")).toBe(m.get(1));
  });
});

describe("跟字詞標示合併", () => {
  it("沒有字詞標示就照上色", () => {
    expect(pieces([{ t: "let", c: "kw" }, { t: " a", c: null }])).toEqual([
      { t: "let", c: "kw", ch: false }, { t: " a", c: null, ch: false },
    ]);
  });
  it("token 跨過字詞邊界時切開，文字串起來等於原文", () => {
    const toks: Tok[] = [{ t: "const ", c: null }, { t: '"hello world"', c: "str" }, { t: ";", c: null }];
    const segs = [{ t: 'const "hello ', ch: false }, { t: "there", ch: true }, { t: ' world";', ch: false }];
    // segs 和 toks 必須是同一行文字；這裡故意讓兩邊不同，確認不一致時退回只看字詞
    expect(pieces(toks, segs).map((p) => p.t).join("")).toBe(segs.map((s) => s.t).join(""));
    const toks2: Tok[] = [{ t: "const ", c: "kw" }, { t: '"hello world"', c: "str" }, { t: ";", c: null }];
    const segs2 = [{ t: 'const "hel', ch: false }, { t: "lo wo", ch: true }, { t: 'rld";', ch: false }];
    expect(pieces(toks2, segs2)).toEqual([
      { t: "const ", c: "kw", ch: false },
      { t: '"hel', c: "str", ch: false },
      { t: "lo wo", c: "str", ch: true },
      { t: 'rld"', c: "str", ch: false },
      { t: ";", c: null, ch: false },
    ]);
  });
});

describe("設定", () => {
  const mem = (v: string | null) => {
    const m: Record<string, string> = {};
    return { m, getItem: (k: string) => m[k] ?? v, setItem: (k: string, x: string) => { m[k] = x; } };
  };
  it("預設 A，不認得的值回到 A，存過的讀得回來", () => {
    expect(SYNTAX_SCHEMES.map((s) => s.id)).toEqual(["A", "B", "C", "off"]);
    expect(loadSyntax(mem(null))).toBe("A");
    expect(loadSyntax(mem("Z"))).toBe("A");
    const s = mem(null);
    saveSyntax("off", s);
    expect(s.m["kumiko.syntax"]).toBe("off");
    expect(loadSyntax(s)).toBe("off");
  });
});
