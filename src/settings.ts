// 設定頁的純邏輯：分類、預設值、版面選項的縮圖、捲動時亮起哪個分類。
import type { ThemeId } from "./themes";
import type { SyntaxScheme } from "./syntaxScheme";
import { CONFLICT_VIEWS, type ConflictView } from "./conflict";
import { MERGE_VIEWS, type MergeView } from "./merge";
import { PR_VIEWS, type PrView } from "./pr";
import { UNDO_VIEWS, type UndoView } from "./undo";
import { TAB_VIEWS, type TabView } from "./tabs";
import { REF_EDIT_VIEWS, type RefEditView } from "./refEdit";
import { NEW_REPO_VIEWS, type NewRepoView } from "./newRepo";
import { STASH_VIEWS, type StashView } from "./stash";
import { FILE_MENU_VIEWS, type FileMenuView } from "./fileMenu";
import { ORGANIZE_VIEWS, type OrganizeView } from "./organize";
import type { FetchInterval } from "./autoFetch";
import { BLAME_VIEWS, DIFF_LAYOUTS, HISTORY_VIEWS, type BlameView, type DiffLayout, type HistoryView } from "./history";
import { tr } from "./i18n";

export interface Settings {
  theme: ThemeId;
  /** 程式碼的語法上色方案 */
  syntax: SyntaxScheme;
  tabView: TabView;
  undoView: UndoView;
  prView: PrView;
  conflictView: ConflictView;
  mergeView: MergeView;
  refEditView: RefEditView;
  historyView: HistoryView;
  blameView: BlameView;
  diffLayout: DiffLayout;
  newRepoView: NewRepoView;
  stashView: StashView;
  fileMenuView: FileMenuView;
  organizeView: OrganizeView;
  /** 自動擷取間隔（分鐘），0＝關閉 */
  fetchInterval: FetchInterval;
  /** 下載位置；空字串＝預設（家目錄/Documents/GitHub） */
  cloneRoot: string;
  /** 下載時依擁有者分資料夾 */
  cloneByOwner: boolean;
}
export type SettingKey = keyof Settings;
export type LayoutKey = Exclude<SettingKey, "theme" | "syntax" | "cloneRoot" | "cloneByOwner" | "fetchInterval">;

export const SETTING_DEFAULTS: Settings = {
  theme: "B", syntax: "A", tabView: "C", undoView: "A", prView: "A", conflictView: "C", mergeView: "A", refEditView: "A",
  historyView: "A", blameView: "A", diffLayout: "auto", newRepoView: "A", stashView: "A", fileMenuView: "B", organizeView: "A", fetchInterval: 10,
  cloneRoot: "", cloneByOwner: true,
};

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadCloneRoot(s: KV | undefined = ls()): string {
  try { return s?.getItem("kumiko.cloneRoot") ?? ""; } catch { return ""; }
}
export function saveCloneRoot(v: string, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.cloneRoot", v); } catch { /* 忽略 */ }
}
export function loadCloneByOwner(s: KV | undefined = ls()): boolean {
  try { return s?.getItem("kumiko.cloneByOwner") !== "false"; } catch { return true; }
}
export function saveCloneByOwner(v: boolean, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.cloneByOwner", String(v)); } catch { /* 忽略 */ }
}

export type SectionId = "look" | "layout" | "confirm" | "sync" | "acct" | "about";
export const SECTIONS: { id: SectionId; label: string; lead: string; keys: SettingKey[]; later?: boolean }[] = [
  { id: "look", label: tr("外觀"), lead: tr("整個介面的配色與程式碼的語法上色。"), keys: ["theme", "syntax"] },
  { id: "layout", label: tr("版面"), lead: tr("各個面板出現的位置。"), keys: ["tabView", "undoView", "prView", "historyView", "blameView", "diffLayout", "newRepoView", "stashView", "fileMenuView", "organizeView"] },
  { id: "confirm", label: tr("編輯與確認"), lead: tr("衝突編輯器與操作前確認窗的樣式。"), keys: ["conflictView", "mergeView", "refEditView"] },
  { id: "sync", label: tr("同步"), lead: tr("和遠端保持同步的方式。"), keys: ["fetchInterval"] },
  { id: "acct", label: tr("帳號"), lead: tr("連接 Git 服務後，就能在 Kumiko 裡開啟遠端儲存庫、看 PR。"), keys: ["cloneRoot", "cloneByOwner"] },
  { id: "about", label: tr("關於"), lead: tr("版本與回報問題時要附上的資訊。"), keys: [] },
];

/** 縮圖裡的一塊：b＝底（工具列、側欄），h＝這個選項強調的位置，s＝背景變暗；座標是百分比 */
export type Rect = ["b" | "h" | "s", number, number, number, number];
const TB: Rect = ["b", 0, 0, 100, 12], SIDE: Rect = ["b", 0, 12, 22, 88], DIM: Rect = ["s", 0, 0, 100, 100];

interface LayoutSetting { title: string; hint: string; opts: { id: string; label: string; rects: Rect[] }[] }
const withThumbs = (views: { id: string; label: string }[], thumbs: Record<string, Rect[]>) =>
  views.map((v) => ({ ...v, rects: thumbs[v.id] }));

export const LAYOUT_SETTINGS: Record<LayoutKey, LayoutSetting> = {
  tabView: {
    title: tr("儲存庫分頁的位置"), hint: tr("同時開好幾個儲存庫時，分頁要放哪裡。"),
    opts: withThumbs(TAB_VIEWS, {
      A: [["b", 0, 10, 100, 10], ["b", 0, 20, 22, 80], ["h", 2, 1.5, 18, 7], ["h", 22, 1.5, 18, 7], ["h", 42, 1.5, 14, 7]],
      B: [TB, SIDE, ["h", 3, 3, 26, 6]],
      C: [TB, SIDE, ["h", 2, 15, 18, 5], ["h", 2, 22, 18, 5], ["h", 2, 29, 18, 5]],
    }),
  },
  undoView: {
    title: tr("操作歷史的位置"), hint: tr("工具列「復原」旁的歷史清單會出現在哪裡。"),
    opts: withThumbs(UNDO_VIEWS, {
      A: [TB, SIDE, ["h", 30, 13, 30, 46]],
      B: [TB, SIDE, ["h", 2, 58, 18, 38]],
      C: [TB, SIDE, ["h", 72, 12, 28, 88]],
    }),
  },
  prView: {
    title: tr("PR 詳情的位置"), hint: tr("點開一個 PR 時，詳情要怎麼顯示。"),
    opts: withThumbs(PR_VIEWS, {
      A: [TB, SIDE, ["h", 64, 12, 36, 88]],
      B: [TB, SIDE, ["h", 22, 12, 78, 88]],
      C: [TB, SIDE, DIM, ["h", 12, 16, 76, 76]],
    }),
  },
  conflictView: {
    title: tr("衝突編輯器預設版面"), hint: tr("打開衝突檔案時先用哪一種；編輯器裡隨時可以再換。"),
    opts: withThumbs(CONFLICT_VIEWS, {
      C: [TB, ["h", 2, 16, 30, 80], ["h", 35, 16, 30, 80], ["h", 68, 16, 30, 80]],
      A: [TB, ["h", 2, 16, 47, 38], ["h", 51, 16, 47, 38], ["h", 2, 58, 96, 38]],
      B: [TB, ["h", 20, 16, 60, 24], ["h", 20, 44, 60, 24], ["h", 20, 72, 60, 24]],
    }),
  },
  mergeView: {
    title: tr("合併與提交操作的確認方式"), hint: tr("拖放合併、揀選、反轉、重設前的確認窗長怎樣；危險操作一律用紅色警告窗。"),
    opts: withThumbs(MERGE_VIEWS, {
      A: [TB, SIDE, DIM, ["h", 28, 26, 44, 50]],
      B: [TB, SIDE, ["b", 24, 20, 74, 6], ["h", 24, 28, 74, 26], ["b", 24, 56, 74, 6]],
      C: [TB, SIDE, ["h", 70, 12, 30, 88]],
    }),
  },
  historyView: {
    title: tr("檔案歷史的版面"), hint: tr("在檔案上按右鍵「檔案歷史」，或差異上方切到「檔案歷史」時的樣子。"),
    opts: withThumbs(HISTORY_VIEWS, {
      A: [TB, SIDE, ["h", 22, 12, 20, 88], ["b", 43, 12, 35, 88]],
      B: [TB, SIDE, ["h", 24, 16, 46, 5], ["h", 24, 28, 46, 5], ["h", 24, 40, 46, 5], ["b", 78, 12, 22, 88]],
      C: [TB, SIDE, ["b", 22, 12, 56, 88], ["h", 78, 12, 22, 88]],
    }),
  },
  blameView: {
    title: tr("逐行追溯的樣式"), hint: tr("每一行是誰、什麼時候改的要怎麼標。"),
    opts: withThumbs(BLAME_VIEWS, {
      A: [TB, SIDE, ["h", 22, 12, 22, 88], ["b", 46, 16, 40, 4], ["b", 46, 24, 32, 4], ["b", 46, 32, 44, 4]],
      B: [TB, SIDE, ["h", 22, 12, 2.5, 88], ["b", 28, 16, 40, 4], ["b", 28, 24, 32, 4], ["h", 30, 30, 26, 18]],
      C: [TB, SIDE, ["b", 24, 16, 40, 4], ["b", 24, 24, 32, 4], ["h", 58, 24, 30, 4], ["b", 24, 32, 44, 4]],
    }),
  },
  diffLayout: {
    title: tr("差異的版面"), hint: tr("自動：差異區夠寬時並排，否則單欄。差異上方也能隨時切換。"),
    opts: withThumbs(DIFF_LAYOUTS, {
      auto: [TB, SIDE, ["h", 24, 16, 36, 80], ["h", 62, 16, 36, 80], ["s", 62, 16, 36, 80]],
      split: [TB, SIDE, ["h", 24, 16, 36, 80], ["h", 62, 16, 36, 80]],
      unified: [TB, SIDE, ["h", 24, 16, 74, 80]],
    }),
  },
  newRepoView: {
    title: tr("建立新儲存庫的版面"), hint: tr("歡迎頁按「建立新儲存庫」時，表單要怎麼出現。"),
    opts: withThumbs(NEW_REPO_VIEWS, {
      A: [TB, DIM, ["h", 30, 20, 40, 64]],
      B: [TB, ["h", 6, 24, 40, 70], ["b", 52, 24, 42, 70], ["s", 52, 24, 42, 70]],
      C: [TB, DIM, ["h", 30, 26, 12, 3], ["h", 44, 26, 12, 3], ["b", 58, 26, 12, 3], ["h", 30, 32, 40, 44]],
    }),
  },
  stashView: {
    title: tr("暫存區的版面"), hint: tr("點側欄的暫存時，內容與「取出／套用但保留／刪除」出現在哪裡。"),
    opts: withThumbs(STASH_VIEWS, {
      A: [TB, SIDE, ["h", 78, 12, 22, 88]],
      B: [TB, SIDE, ["h", 30, 24, 10, 5], ["b", 42, 24, 30, 5], ["h", 78, 12, 22, 88]],
      C: [TB, ["h", 2, 30, 18, 40], ["b", 78, 12, 22, 88]],
    }),
  },
  fileMenuView: {
    title: tr("加入忽略清單的方式"), hint: tr("在檔案上按右鍵「加入忽略清單」時，用子選單直接挑、對話框看符合的檔案，還是檔案旁的小卡片。"),
    opts: withThumbs(FILE_MENU_VIEWS, {
      A: [TB, SIDE, ["b", 56, 30, 20, 30], ["h", 34, 40, 20, 18]],
      B: [TB, SIDE, DIM, ["h", 30, 26, 40, 50]],
      C: [TB, SIDE, ["b", 78, 12, 22, 88], ["h", 62, 34, 34, 22]],
    }),
  },
  organizeView: {
    title: tr("整理提交的版面"), hint: tr("按工具列「整理提交」時，清單要出現在哪裡。"),
    opts: withThumbs(ORGANIZE_VIEWS, {
      A: [TB, SIDE, DIM, ["h", 22, 18, 56, 66]],
      B: [TB, SIDE, ["h", 24, 14, 74, 40], ["b", 24, 58, 74, 38]],
      C: [TB, SIDE, ["b", 22, 12, 46, 88], ["h", 68, 12, 32, 88]],
    }),
  },
  refEditView: {
    title: tr("標籤與分支的編輯方式"), hint: tr("建立標籤、改名、設定上游時用對話框還是就地編輯；刪除一律用確認窗。"),
    opts: withThumbs(REF_EDIT_VIEWS, {
      A: [TB, SIDE, DIM, ["h", 30, 28, 40, 44]],
      B: [TB, SIDE, ["h", 2, 30, 18, 5], ["h", 30, 40, 14, 5], ["b", 30, 47, 30, 14]],
    }),
  },
};

/** 捲動位置 scrollTop 時要亮起的分類：標題已捲到頂端（留 40px 寬容）的最後一個；捲到底就是最後一個 */
export function currentSection<T extends string>(tops: { id: T; top: number }[], scrollTop: number, atEnd = false): T {
  if (atEnd) return tops[tops.length - 1].id;
  let on = tops[0].id;
  for (const t of tops) if (t.top <= scrollTop + 40) on = t.id;
  return on;
}
