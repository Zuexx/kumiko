// 介面語言的選項：工具列的 🌐 選單和設定頁共用。換了語言要重新載入（模組常數在載入時就翻好了）。
import { getLocale, resolveLocale, saveLang, tr, type Lang, type Locale } from "./i18n";

export const LANG_ORDER: Lang[] = ["system", "zh", "en"];

const NAME: Record<Locale, string> = { zh: "繁體中文", en: "English" }; // i18n-ok 語言名稱一律用它自己的文字

export function langLabel(l: Lang, sys: string | undefined): string {
  return l === "system" ? tr("跟系統（目前是 {cur}）", { cur: NAME[resolveLocale("system", sys)] }) : NAME[l];
}

export function localeShort(): string {
  return getLocale() === "en" ? "EN" : "中文"; // i18n-ok 語言名稱
}

export function needsReload(v: Lang, sys: string | undefined, cur: Locale): boolean {
  return resolveLocale(v, sys) !== cur;
}

export const sysLang = () => globalThis.navigator?.language;

/** 存起來；實際語言變了就重新載入 */
export function switchLang(v: Lang) {
  saveLang(v);
  if (needsReload(v, sysLang(), getLocale())) location.reload();
}
