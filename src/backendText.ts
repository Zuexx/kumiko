import { verbatim } from "./i18n";

export const isMarkersErr = (s: string) => s.startsWith(verbatim("暫存的檔案裡還有衝突標記")) || s.startsWith("Staged files still contain conflict markers");
export const AUTO_STASH_MSG = verbatim("Kumiko：拖放合併前自動存入");

export const errText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));
