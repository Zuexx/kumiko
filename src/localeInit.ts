// 介面語言要在其他模組載入前決定（有些模組在載入時就把字翻好放在常數裡），所以 main.tsx 第一個 import 它。
// 只依賴 i18n 和 invoke，不能 import 會在載入時呼叫 tr() 的模組。
import { invoke } from "@tauri-apps/api/core";
import { loadLang, resolveLocale, setLocale } from "./i18n";

const locale = resolveLocale(loadLang(), globalThis.navigator?.language);
setLocale(locale);
document.documentElement.lang = locale === "en" ? "en" : "zh-Hant";
// 後端的錯誤訊息也跟著換；不在 Tauri 裡（單元測試、瀏覽器預覽）時忽略
invoke("set_locale", { locale }).catch(() => {});
