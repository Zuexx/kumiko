import { invoke } from "@tauri-apps/api/core";
import type { Locale } from "../i18n";

export const setBackendLocale = (locale: Locale) => invoke<void>("set_locale", { locale });
