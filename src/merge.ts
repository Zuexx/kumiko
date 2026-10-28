// 拖放合併的純邏輯：能不能放下、確認窗的說明文字、確認方式設定。

import type { MergePreview, Refs } from "./api";

export type MergeView = "A" | "B" | "C";
export const MERGE_VIEWS: { id: MergeView; label: string }[] = [
  { id: "A", label: "中央對話框" },
  { id: "B", label: "就地展開" },
  { id: "C", label: "側邊面板" },
];

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadMergeView(s: KV | undefined = ls()): MergeView {
  try {
    const v = s?.getItem("kumiko.mergeView");
    if (v === "A" || v === "B" || v === "C") return v;
  } catch { /* 無法存取時用預設 */ }
  return "A";
}

export function saveMergeView(v: MergeView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.mergeView", v); } catch { /* 忽略 */ }
}

/** 只能放到別的本機分支上 */
export function canDrop(source: string, target: string | null, refs: Refs): boolean {
  return !!target && target !== source && refs.refs.some((r) => r.kind === "local" && r.name === target);
}

/** 帶粗體片段的文字 */
export type Rich = (string | { b: string })[];

export interface MergeCopy {
  lead: Rich;
  steps: Rich[];
  /** 附「兩邊改到同一段會開衝突編輯器」 */
  note: boolean;
  /** 執行按鈕文字；null 表示不需要執行（只顯示「知道了」） */
  ok: string | null;
  /** 要先存入暫存區 */
  stash: boolean;
  afterLabel: string;
}

export function mergeCopy(p: MergePreview, s: string, t: string, head: string | null, noff: boolean): MergeCopy {
  if (p.kind === "included") {
    return { lead: [{ b: t }, ` 已經包含 ${s} 的所有提交，不需要合併。`], steps: [], note: false, ok: null, stash: false, afterLabel: "" };
  }
  const ff = p.kind === "ff" && !noff;
  const lead: Rich = ff
    ? [{ b: t }, " 沒有自己的新提交，會直接", { b: "往前移" }, `到 ${s} 的位置（快轉），不產生合併提交。`]
    : p.kind === "ff"
      ? [{ b: t }, " 會多一筆", { b: "合併提交" }, `，把 ${s} 的 ${p.sourceOnly} 筆提交帶進來，歷史上看得出這裡曾經是一條分支。`]
      : [{ b: t }, " 會多一筆", { b: "合併提交" }, `，把 ${s} 的 ${p.sourceOnly} 筆提交帶進來。${s} 本身不會變。`];
  const steps: Rich[] = [];
  if (p.needSwitch) steps.push(["先切換到 ", { b: t }, head ? `（目前在 ${head}）` : "（目前不在任何分支上）"]);
  steps.push([ff ? `把 ${t} 往前移到 ${s}` : `把 ${s} 合併進 ${t}`]);
  const verb = ff ? "快轉" : "合併";
  const stash = p.needSwitch && p.dirty;
  return {
    lead, steps, note: !ff, stash,
    ok: stash ? `存入暫存區並${verb}` : p.needSwitch ? `切換並${verb}` : verb,
    afterLabel: ff ? "快轉後" : "合併後",
  };
}
