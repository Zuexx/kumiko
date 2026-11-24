// 語法上色：副檔名判斷語言、整段交給 highlight.js 再切回每一行、跟字詞標示合併，以及「語法上色」設定。
// 上色只把文字切成帶分類的片段，不改字；任何一行串起來跟原文不同就整段不上色。
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import type { DiffLine } from "./diff";
import type { Seg } from "./wordDiff";

const LANGS = { bash, c, cpp, csharp, css, dockerfile, go, ini, java, javascript, json, kotlin, makefile, markdown, php, powershell, python, ruby, rust, scss, sql, swift, typescript, xml, yaml };
export type Lang = keyof typeof LANGS;
for (const [name, def] of Object.entries(LANGS)) hljs.registerLanguage(name, def);

/** 七類顏色，對應 CSS 的 t-kw…t-prop 與主題的 --syn-* 變數 */
export type Syn = "kw" | "str" | "num" | "fn" | "type" | "com" | "prop";
export interface Tok { t: string; c: Syn | null }
/** 一段要畫的字：c＝上色分類，ch＝字詞標示的改動字詞 */
export interface Piece { t: string; c: Syn | null; ch: boolean }

const MAX_LINE = 1000;
const MAX_LINES = 20000;

const EXT: Record<string, Lang> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  json: "json", jsonc: "json", json5: "json",
  css: "css", scss: "scss",
  html: "xml", htm: "xml", xml: "xml", svg: "xml", vue: "xml", svelte: "xml", xaml: "xml", csproj: "xml", plist: "xml",
  md: "markdown", markdown: "markdown",
  rs: "rust", py: "python", go: "go", java: "java", kt: "kotlin", kts: "kotlin",
  c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp",
  cs: "csharp", php: "php", rb: "ruby", swift: "swift",
  sh: "bash", bash: "bash", zsh: "bash", ps1: "powershell", psm1: "powershell", psd1: "powershell",
  sql: "sql", yml: "yaml", yaml: "yaml", toml: "ini", ini: "ini",
  dockerfile: "dockerfile", mk: "makefile",
};
const NAMES: Record<string, Lang> = {
  dockerfile: "dockerfile", makefile: "makefile", gnumakefile: "makefile", gemfile: "ruby", rakefile: "ruby",
};

/** 只看檔名與副檔名；認不得回 null（不上色） */
export function langOf(path: string): Lang | null {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (NAMES[name]) return NAMES[name];
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null; // 沒有副檔名，或 .gitignore 這種點開頭的
  return EXT[name.slice(dot + 1)] ?? null;
}

// highlight.js 的 class → 七類；"none" 表示這一層是一般文字（例如樣板字串裡的 ${…}），不再往外層找
const MAP: Record<string, Syn | "none"> = {
  keyword: "kw", literal: "kw", meta: "kw", "selector-tag": "kw", name: "kw", section: "kw", bullet: "kw", "template-tag": "kw",
  string: "str", regexp: "str", symbol: "str", char: "str", link: "str", code: "str",
  number: "num",
  type: "type", built_in: "type", class: "type", "selector-class": "type", "selector-id": "type", "selector-pseudo": "type",
  comment: "com", quote: "com", doctag: "com",
  property: "prop", attr: "prop", attribute: "prop", "template-variable": "prop", "selector-attr": "prop",
  subst: "none",
};
function synOf(cls: string): Syn | "none" | undefined {
  const [base, ...mods] = cls.split(" ");
  const b = base.replace(/^hljs-/, "");
  if (b === "title") return mods.includes("class_") ? "type" : "fn";
  if (b === "variable") return mods.includes("language_") ? "kw" : "prop";
  return MAP[b];
}

const SYN_CACHE = new Map<string, Syn | "none" | "inherit">();

const ENT: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'" };
const unescape = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#x27);/g, (e) => ENT[e]);

function push(line: Tok[], t: string, c: Syn | null) {
  if (!t) return;
  const last = line[line.length - 1];
  if (last && last.c === c) last.t += t;
  else line.push({ t, c });
}

/** 同步上色的上限：行數與總字數都不能超過，超過交給背景執行緒（JS 這類規則多的語言，30 萬字約 0.9 秒） */
const SYNC_LINES = 300;
const SYNC_CHARS = 20000;
export function syncOk(texts: { length: number }[]): boolean {
  if (texts.length > SYNC_LINES) return false;
  let n = 0;
  for (const t of texts) n += t.length;
  return n <= SYNC_CHARS;
}

/** 整段上色後切回每一行；超長的行不上色，並在那裡把上色切成前後兩段（換成空行會讓它結束的註解／字串變成沒結束，後面整片顏色錯）；行數超過上限或結果對不上原文時回 null */
export function highlightLines(src: string[], lang: Lang): Tok[][] | null {
  if (src.length > MAX_LINES) return null;
  const out: Tok[][] = [];
  let from = 0;
  for (let i = 0; i <= src.length; i++) {
    if (i < src.length && src[i].length <= MAX_LINE) continue;
    if (i > from) {
      const r = highlightRun(src.slice(from, i), lang);
      if (!r) return null;
      out.push(...r);
    }
    if (i < src.length) out.push([{ t: src[i], c: null }]);
    from = i + 1;
  }
  return out;
}

function highlightRun(src: string[], lang: Lang): Tok[][] | null {
  let html: string;
  try {
    html = hljs.highlight(src.join("\n"), { language: lang, ignoreIllegals: true }).value;
  } catch { return null; }
  const out: Tok[][] = [[]];
  // 堆疊直接放每一層生效的分類（自己沒有就沿用外層）
  const stack: (Syn | null)[] = [null];
  const re = /<span class="([^"]*)">|<\/span>|[^<]+/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[1] !== undefined) {
      let s = SYN_CACHE.get(m[1]);
      if (s === undefined) { s = synOf(m[1]) ?? "inherit"; SYN_CACHE.set(m[1], s); }
      stack.push(s === "inherit" ? stack[stack.length - 1] : s === "none" ? null : s);
    } else if (m[0] === "</span>") stack.pop();
    else {
      const c = stack[stack.length - 1];
      const text = m[0].includes("&") ? unescape(m[0]) : m[0];
      let from = 0;
      for (let nl = text.indexOf("\n"); nl >= 0; nl = text.indexOf("\n", from)) {
        push(out[out.length - 1], text.slice(from, nl), c);
        out.push([]);
        from = nl + 1;
      }
      push(out[out.length - 1], text.slice(from), c);
    }
  }
  if (out.length !== src.length) return null;
  for (let i = 0; i < src.length; i++) if (out[i].map((t) => t.t).join("") !== src[i]) return null;
  return out;
}

/** 並排左欄（舊版）的前後文行，舊版的上色存在負索引 -1-i；其他情況用 i */
export function tokAt(m: Map<number, Tok[]>, i: number, kind: DiffLine["kind"], side?: "a" | "b"): Tok[] | undefined {
  return side === "a" && kind === "ctx" && m.has(-1 - i) ? m.get(-1 - i) : m.get(i);
}

/** 差異每列的片段（索引同 lines）：每個區塊拆成舊版（前後文＋刪除）與新版（前後文＋新增）各自整段上色；前後文的舊版結果另存在 -1-i */
export function diffTokens(lines: DiffLine[], lang: Lang | null): Map<number, Tok[]> {
  const m = new Map<number, Tok[]>();
  if (!lang) return m;
  if (lines.filter((l) => l.kind !== "hunk" && l.kind !== "note").length > MAX_LINES) return m;
  const flush = (ix: number[], old: boolean) => {
    if (!ix.length) return;
    const r = highlightLines(ix.map((i) => lines[i].text), lang);
    if (r) ix.forEach((i, k) => m.set(old && lines[i].kind === "ctx" ? -1 - i : i, r[k]));
  };
  let oldIx: number[] = [], newIx: number[] = [];
  const end = () => {
    flush(oldIx, true); flush(newIx, false);
    oldIx = []; newIx = [];
  };
  lines.forEach((l, i) => {
    if (l.kind === "hunk") end();
    else if (l.kind === "del") oldIx.push(i);
    else if (l.kind === "add") newIx.push(i);
    else if (l.kind === "ctx") { oldIx.push(i); newIx.push(i); }
  });
  end();
  return m;
}

/** 上色片段＋字詞標示 → 要畫的片段；兩邊文字對不上（不該發生）就只照字詞標示 */
export function pieces(toks: Tok[], segs?: Seg[]): Piece[] {
  if (!segs) return toks.map((t) => ({ ...t, ch: false }));
  if (toks.map((t) => t.t).join("") !== segs.map((s) => s.t).join("")) return segs.map((s) => ({ t: s.t, c: null, ch: s.ch }));
  const out: Piece[] = [];
  let ti = 0, to = 0; // 目前 token 與 token 內的位移
  for (const s of segs) {
    let left = s.t.length;
    while (left > 0) {
      const tok = toks[ti];
      const n = Math.min(left, tok.t.length - to);
      out.push({ t: tok.t.slice(to, to + n), c: tok.c, ch: s.ch });
      left -= n; to += n;
      if (to === tok.t.length) { ti++; to = 0; }
    }
  }
  return out;
}
