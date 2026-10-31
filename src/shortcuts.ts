// 儲存庫畫面的快捷鍵（分頁相關的在 tabs.ts 的 keyAction，復原在 RepoView）。Mac 上 Ctrl 換成 ⌘。

export type ShortcutId = "palette" | "shortcuts" | "settings" | "fetch" | "pull" | "push" | "branch" | "stash" | "search";

export const SHORTCUTS: Record<ShortcutId, string> = {
  palette: "Ctrl+P",
  shortcuts: "Ctrl+/",
  settings: "Ctrl+,",
  fetch: "F5",
  pull: "Ctrl+Shift+L",
  push: "Ctrl+Shift+P",
  branch: "Ctrl+B",
  stash: "Ctrl+Shift+S",
  search: "Ctrl+F",
};

type KeyLike = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;

function matches(spec: string, e: KeyLike, mac: boolean): boolean {
  const parts = spec.split("+");
  const key = parts[parts.length - 1];
  const ctrl = parts.includes("Ctrl"), shift = parts.includes("Shift");
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  const none = !e.metaKey && !e.ctrlKey;
  if (e.altKey || e.shiftKey !== shift || (ctrl ? !mod : !none)) return false;
  return e.key.toLowerCase() === key.toLowerCase();
}

export function matchShortcut(e: KeyLike, mac: boolean): ShortcutId | null {
  for (const [id, spec] of Object.entries(SHORTCUTS) as [ShortcutId, string][]) if (matches(spec, e, mac)) return id;
  return null;
}

/** 拆成一個個要畫成按鍵的字；Mac 照系統習慣 ⇧⌘P */
export function keyParts(spec: string, mac: boolean): string[] {
  const parts = spec.split("+");
  if (!mac) return parts;
  const key = parts[parts.length - 1];
  return [...(parts.includes("Shift") ? ["⇧"] : []), ...(parts.includes("Ctrl") ? ["⌘"] : []), key];
}
