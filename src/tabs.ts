// 多儲存庫分頁的純邏輯：開啟、關閉、排序、切換、快捷鍵、存檔與讀回。

import { sameRoot } from "./recent";
import { tr } from "./i18n";

/** root 為 null 是空白分頁（顯示歡迎頁） */
export interface Tab { id: string; root: string | null }
export interface TabState { list: Tab[]; active: string }

export type TabView = "A" | "B" | "C";
export const TAB_VIEWS: { id: TabView; label: string }[] = [
  { id: "A", label: tr("頂端分頁列") },
  { id: "B", label: tr("工具列內切換") },
  { id: "C", label: tr("側欄儲存庫清單") },
];

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadTabView(s: KV | undefined = ls()): TabView {
  try {
    const v = s?.getItem("kumiko.tabView");
    if (v === "A" || v === "B" || v === "C") return v;
  } catch { /* 無法存取時用預設 */ }
  return "C";
}

export function saveTabView(v: TabView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.tabView", v); } catch { /* 忽略 */ }
}

export const blank = (id: string): TabState => ({ list: [{ id, root: null }], active: id });
export const activeTab = (s: TabState) => s.list.find((t) => t.id === s.active) ?? s.list[0];
export const tabName = (root: string) => root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || root;
export const isOpen = (s: TabState, root: string) => s.list.some((t) => t.root !== null && sameRoot(t.root, root));

export function newTab(s: TabState, id: string): TabState {
  return { list: [...s.list, { id, root: null }], active: id };
}

/** 已開著就切過去（從空白分頁開的就順便關掉它）；目前是空白分頁就用它；否則開在最後面的新分頁 */
export function openRoot(s: TabState, root: string, id: string): TabState {
  const cur = activeTab(s);
  const have = s.list.find((t) => t.root !== null && sameRoot(t.root, root));
  if (have) {
    const list = cur.root === null && cur.id !== have.id ? s.list.filter((t) => t.id !== cur.id) : s.list;
    return { list, active: have.id };
  }
  if (cur.root === null) return { list: s.list.map((t) => (t.id === cur.id ? { ...t, root } : t)), active: cur.id };
  return { list: [...s.list, { id, root }], active: id };
}

/** 關掉目前分頁後停在右邊那個，沒有就左邊；關掉最後一個時留一個空白分頁 */
export function closeTab(s: TabState, id: string, blankId: string): TabState {
  const i = s.list.findIndex((t) => t.id === id);
  if (i < 0) return s;
  const list = s.list.filter((t) => t.id !== id);
  if (!list.length) return blank(blankId);
  if (s.active !== id) return { list, active: s.active };
  return { list, active: (list[i] ?? list[i - 1]).id };
}

/** 關掉開著某個路徑的分頁（例如工作樹被移除）；沒開著就原樣回傳 */
export function closeByRoot(s: TabState, root: string, blankId: string): TabState {
  const t = s.list.find((x) => x.root !== null && sameRoot(x.root, root));
  return t ? closeTab(s, t.id, blankId) : s;
}

export function moveTab(s: TabState, id: string, to: number): TabState {
  const i = s.list.findIndex((t) => t.id === id);
  if (i < 0) return s;
  const list = [...s.list];
  const [t] = list.splice(i, 1);
  list.splice(Math.max(0, Math.min(list.length, to)), 0, t);
  return { ...s, list };
}

export const activate = (s: TabState, id: string): TabState => (s.list.some((t) => t.id === id) ? { ...s, active: id } : s);

/** 1～8 跳到第幾個，9 跳到最後一個 */
export function jumpTo(s: TabState, n: number): TabState {
  const t = n === 9 ? s.list[s.list.length - 1] : s.list[n - 1];
  return t ? { ...s, active: t.id } : s;
}

export function cycle(s: TabState, d: 1 | -1): TabState {
  const i = s.list.findIndex((t) => t.id === s.active);
  const n = s.list.length;
  return { ...s, active: s.list[(i + d + n) % n].id };
}

// ---------- 快捷鍵 ----------

export type KeyAct = { kind: "new" } | { kind: "close" } | { kind: "open" } | { kind: "jump"; n: number } | { kind: "cycle"; d: 1 | -1 };
type KeyLike = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;

export const isMac = (platform: string = globalThis.navigator?.platform ?? "") => /Mac/.test(platform);

/** Mac 用 ⌘、Windows 用 Ctrl；⌃Tab 兩邊都是 Ctrl */
export function keyAction(e: KeyLike, mac: boolean): KeyAct | null {
  if (e.key === "Tab" && e.ctrlKey && !e.metaKey && !e.altKey) return { kind: "cycle", d: e.shiftKey ? -1 : 1 };
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || e.shiftKey || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (k === "t") return { kind: "new" };
  if (k === "w") return { kind: "close" };
  if (k === "o") return { kind: "open" };
  if (/^[1-9]$/.test(k)) return { kind: "jump", n: Number(k) };
  return null;
}

// ---------- 存檔 ----------

const parse = (v: string | null | undefined): unknown => { try { return v == null ? null : JSON.parse(v); } catch { return null; } };

export function saveTabs(s: TabState, kv: KV | undefined = ls()) {
  try {
    kv?.setItem("kumiko.tabs", JSON.stringify(s.list.flatMap((t) => (t.root === null ? [] : [t.root]))));
    kv?.setItem("kumiko.activeTab", JSON.stringify(activeTab(s).root));
  } catch { /* 忽略 */ }
}

/** 沒有存檔或存檔壞掉時給一個空白分頁 */
export function loadTabs(newId: () => string, kv: KV | undefined = ls()): TabState {
  let raw: unknown = null, act: unknown = null;
  try { raw = parse(kv?.getItem("kumiko.tabs")); act = parse(kv?.getItem("kumiko.activeTab")); } catch { /* 無法存取 */ }
  const roots: string[] = [];
  if (Array.isArray(raw)) for (const r of raw) if (typeof r === "string" && r && !roots.some((x) => sameRoot(x, r))) roots.push(r);
  if (!roots.length) return blank(newId());
  const list = roots.map((root) => ({ id: newId(), root }));
  const hit = typeof act === "string" ? list.find((t) => sameRoot(t.root, act)) : undefined;
  return { list, active: (hit ?? list[0]).id };
}

// 藏起來的分頁設 inert：焦點、鍵盤、滑鼠都進不去（只靠 visibility 時焦點會留在裡面）
export const pageAttrs = (on: boolean) => ({ className: on ? "page" : "page hidden", inert: !on });
