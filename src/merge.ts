// 拖放合併的純邏輯：能不能放下、確認窗的說明文字、確認方式設定。

import type { MergePreview, Refs } from "./ipc/api";
import { tr, trParts } from "./i18n";

const B = (s: string) => ({ b: s });

export type MergeView = "A" | "B" | "C";
export const MERGE_VIEWS: { id: MergeView; label: string }[] = [
  { id: "A", label: tr("中央對話框") },
  { id: "B", label: tr("就地展開") },
  { id: "C", label: tr("側邊面板") },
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
    return { lead: trParts("{t} 已經包含 {s} 的所有提交，不需要合併。", { t: B(t), s }), steps: [], note: false, ok: null, stash: false, afterLabel: "" };
  }
  const ff = p.kind === "ff" && !noff;
  const lead: Rich = ff
    ? trParts("{t} 沒有自己的新提交，會直接**往前移**到 {s} 的位置（快轉），不產生合併提交。", { t: B(t), s }, B)
    : p.kind === "ff"
      ? trParts("{t} 會多一筆**合併提交**，把 {s} 的 {n} 筆提交帶進來，歷史上看得出這裡曾經是一條分支。", { t: B(t), s, n: p.sourceOnly }, B)
      : trParts("{t} 會多一筆**合併提交**，把 {s} 的 {n} 筆提交帶進來。{s} 本身不會變。", { t: B(t), s, n: p.sourceOnly }, B);
  const steps: Rich[] = [];
  if (p.needSwitch) steps.push(head ? trParts("先切換到 {t}（目前在 {head}）", { t: B(t), head }) : trParts("先切換到 {t}（目前不在任何分支上）", { t: B(t) }));
  steps.push([ff ? tr("把 {t} 往前移到 {s}", { t, s }) : tr("把 {s} 合併進 {t}", { s, t })]);
  const verb = ff ? tr("快轉") : tr("合併");
  const stash = p.needSwitch && p.dirty;
  return {
    lead, steps, note: !ff, stash,
    ok: stash ? tr("存入暫存區並{verb}", { verb }) : p.needSwitch ? tr("切換並{verb}", { verb }) : verb,
    afterLabel: ff ? tr("快轉後") : tr("合併後"),
  };
}

/** 會產生合併提交（不是快轉、也不是已包含）時才需要訊息 */
export function makesCommit(p: MergePreview, noff: boolean): boolean {
  return p.kind === "merge" || (p.kind === "ff" && noff);
}

/** 和 git 預設的合併訊息一樣（git 對 main／master 不加 into），預填給使用者改 */
export function defaultMergeMsg(source: string, target: string, remote: boolean): string {
  const into = target === "main" || target === "master" ? "" : ` into ${target}`;
  return `Merge ${remote ? "remote-tracking branch" : "branch"} '${source}'${into}`;
}

/** 送給後端的訊息：沒改或清空就回 null，讓 git 用自己的預設 */
export function mergeMessageArg(msg: string, def: string): string | null {
  const m = msg.trim();
  return !m || m === def ? null : m;
}
