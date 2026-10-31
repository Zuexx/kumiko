// 檔案右鍵的純邏輯：版面設定、忽略規則、完整路徑。

import { tr } from "./i18n";

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export type FileMenuView = "A" | "B" | "C";
export const FILE_MENU_VIEWS: { id: FileMenuView; label: string }[] = [
  { id: "A", label: tr("子選單") },
  { id: "B", label: tr("對話框") },
  { id: "C", label: tr("小卡片") },
];

export function loadFileMenuView(s: KV | undefined = ls()): FileMenuView {
  try {
    const v = s?.getItem("kumiko.fileMenuView");
    if (v === "A" || v === "B" || v === "C") return v;
  } catch { /* 無法存取時用預設 */ }
  return "B";
}
export function saveFileMenuView(v: FileMenuView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.fileMenuView", v); } catch { /* 忽略 */ }
}

/** .gitignore 裡有特殊意義的字元前面加反斜線 */
export function escapeIgnore(s: string): string {
  return escapeGlob(s).replace(/^[#!]/, "\\$&");
}
/** 規則中間的一段：只跳脫萬用字元與結尾空白（# 和 ! 只在規則開頭才特別） */
const escapeGlob = (s: string) => s.replace(/[\\*?[\]]/g, "\\$&").replace(/ $/, "\\ ");

export interface IgnoreRule { pattern: string; label: string }

/** 右鍵一個檔案時可選的忽略規則：只有這個檔、同副檔名、整個資料夾（有才列） */
export function ignoreRules(path: string): IgnoreRule[] {
  const slash = path.lastIndexOf("/");
  const name = path.slice(slash + 1);
  const dir = slash > 0 ? path.slice(0, slash) : "";
  const out: IgnoreRule[] = [{ pattern: "/" + path.split("/").map(escapeGlob).join("/"), label: tr("只有這個檔案") }];
  const ext = /^[^.].*\.([^.]+)$/.exec(name)?.[1];
  if (ext) out.push({ pattern: "*." + escapeGlob(ext), label: tr("所有 .{ext} 檔", { ext }) });
  if (dir) out.push({ pattern: "/" + dir.split("/").map(escapeGlob).join("/") + "/", label: tr("整個 {dir} 資料夾", { dir }) });
  return out;
}

/** 儲存庫根目錄＋相對路徑；Windows 路徑一律用反斜線 */
export function fullPath(root: string, path: string): string {
  const win = /^[A-Za-z]:/.test(root) || root.includes("\\");
  const sep = win ? "\\" : "/";
  const base = (win ? root.replace(/\//g, "\\") : root).replace(/[\\/]+$/, "");
  return base + sep + (win ? path.replace(/\//g, "\\") : path);
}
