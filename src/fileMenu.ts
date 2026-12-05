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
  } catch {}
  return "B";
}
export function saveFileMenuView(v: FileMenuView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.fileMenuView", v); } catch {}
}

export function escapeIgnore(s: string): string {
  return escapeGlob(s).replace(/^[#!]/, "\\$&");
}
const escapeGlob = (s: string) => s.replace(/[\\*?[\]]/g, "\\$&").replace(/ $/, "\\ ");

export interface IgnoreRule { pattern: string; label: string }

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

export function fullPath(root: string, path: string): string {
  const win = /^[A-Za-z]:/.test(root) || root.includes("\\");
  const sep = win ? "\\" : "/";
  const base = (win ? root.replace(/\//g, "\\") : root).replace(/[\\/]+$/, "");
  return base + sep + (win ? path.replace(/\//g, "\\") : path);
}
