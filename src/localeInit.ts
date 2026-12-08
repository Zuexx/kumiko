import { loadLang, resolveLocale, setLocale } from "./i18n";
import { commands } from "./ipc/bindings";

const locale = resolveLocale(loadLang(), globalThis.navigator?.language);
setLocale(locale);
document.documentElement.lang = locale === "en" ? "en" : "zh-Hant";
commands.setLocale(locale).catch(() => {});
