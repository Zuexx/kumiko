import { getLocale, resolveLocale, saveLang, tr, verbatim, type Lang, type Locale } from "./i18n";

export const LANG_ORDER: Lang[] = ["system", "zh", "en"];

const NAME: Record<Locale, string> = { zh: verbatim("繁體中文"), en: "English" };

export function langLabel(l: Lang, sys: string | undefined): string {
  return l === "system" ? tr("跟系統（目前是 {cur}）", { cur: NAME[resolveLocale("system", sys)] }) : NAME[l];
}

export function localeShort(): string {
  return getLocale() === "en" ? "EN" : verbatim("中文");
}

export function needsReload(v: Lang, sys: string | undefined, cur: Locale): boolean {
  return resolveLocale(v, sys) !== cur;
}

export const sysLang = () => globalThis.navigator?.language;

export function switchLang(v: Lang) {
  saveLang(v);
  if (needsReload(v, sysLang(), getLocale())) location.reload();
}
