import { Fragment, createElement, type ReactNode } from "react";
import { EN } from "./locales/en";

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export type Locale = "zh" | "en";
export type Lang = "system" | Locale;

let cur: Locale = "zh";

export function setLocale(l: Locale) { cur = l; }
export function getLocale(): Locale { return cur; }

export function resolveLocale(lang: Lang, sys: string | undefined): Locale {
  if (lang !== "system") return lang;
  return sys?.toLowerCase().startsWith("zh") ? "zh" : "en";
}

function count(vars: Record<string, unknown> | undefined): unknown {
  if (!vars) return undefined;
  return "n" in vars ? vars.n : Object.values(vars).find((v) => typeof v === "number");
}

function pattern(zh: string, n: unknown): string {
  const plain = zh.split("@@")[0];
  const s = cur === "en" ? EN[zh] ?? plain : plain;
  if (cur !== "en" || !s.includes("|")) return s;
  const [one, many] = s.split("|");
  return n === 1 ? one : many;
}

export function tr(zh: string, vars?: Record<string, string | number | null | undefined>): string {
  const s = pattern(zh, count(vars));
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k] ?? "") : m)) : s;
}

export function trn(zh: string, vars: Record<string, ReactNode>): ReactNode {
  const parts = pattern(zh, count(vars)).split(/\{(\w+)\}/);
  return createElement(Fragment, null, ...parts.map((p, i) => (i % 2 ? (p in vars ? vars[p] : `{${p}}`) : p)));
}

export function trParts<P>(zh: string, vars: Record<string, P | string | number | null | undefined> = {}, bold?: (s: string) => P): (string | P)[] {
  return pattern(zh, count(vars)).split(/(\{\w+\}|\*\*.+?\*\*)/).flatMap((p): (string | P)[] => {
    const v = /^\{(\w+)\}$/.exec(p);
    if (v && v[1] in vars) { const x = vars[v[1]]; return [typeof x === "number" ? String(x) : x ?? ""]; }
    if (bold && /^\*\*.+\*\*$/.test(p)) return [bold(p.slice(2, -2).replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k] ?? "") : m)))];
    return [p];
  }).filter((p) => p !== "");
}

export function trk(zh: string): string { return zh; }

export function verbatim(text: string): string { return text; }

export function dateLocale(): string { return cur === "en" ? "en-US" : "zh-TW"; }

const KEY = "kumiko.lang";
export function loadLang(s: KV | undefined = ls()): Lang {
  try {
    const v = s?.getItem(KEY);
    return v === "zh" || v === "en" ? v : "system";
  } catch { return "system"; }
}
export function saveLang(v: Lang, s: KV | undefined = ls()) {
  try { s?.setItem(KEY, v); } catch {}
}
