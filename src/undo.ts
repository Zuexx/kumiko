// 復原／重做的純邏輯：步驟的說明文字、退回範圍、歷史清單位置設定。

import type { UndoStep } from "./ipc/api";
import { stashLabel } from "./stash";
import { tr, trParts } from "./i18n";

const stashText = (m: string | null | undefined) => (m ? stashLabel(m).text : "");

export type UndoView = "A" | "B" | "C";
export const UNDO_VIEWS: { id: UndoView; label: string }[] = [
  { id: "A", label: tr("工具列下拉") },
  { id: "B", label: tr("側欄區塊") },
  { id: "C", label: tr("右側面板") },
];

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadUndoView(s: KV | undefined = ls()): UndoView {
  try {
    const v = s?.getItem("kumiko.undoView");
    if (v === "A" || v === "B" || v === "C") return v;
  } catch { /* 無法存取時用預設 */ }
  return "A";
}

export function saveUndoView(v: UndoView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.undoView", v); } catch { /* 忽略 */ }
}

/** 文字與程式字型片段 */
export type Title = (string | { code: string })[];

export function stepTitle(s: UndoStep): Title {
  const d = s.detail;
  const c = (x: string | null | undefined): { code: string } => ({ code: x ?? "" });
  switch (s.kind) {
    case "commit": return [tr("提交「{v}」", { v: d.subject ?? "" })];
    case "amend": return [tr("修改上一筆「{v}」", { v: d.subject ?? "" })];
    case "merge": return d.source ? trParts("合併 {s} 到 {t}", { s: c(d.source), t: c(d.branch) }) : d.branch ? trParts("完成合併 {t}", { t: c(d.branch) }) : [tr("完成合併")];
    case "pull": return trParts("拉取 {b}", { b: c(d.branch) });
    case "checkout": return trParts("切換到 {b}", { b: c(d.to) });
    case "createBranch": return trParts("建立分支 {b}", { b: c(d.branch) });
    case "deleteBranch": return trParts("刪除分支 {b}", { b: c(d.branch) });
    case "deleteBranches": return [tr("刪除 {n} 個分支", { n: d.files.length })];
    case "deleteRemote": return trParts("刪除遠端分支 {b}", { b: c(`${d.remote}/${d.branch}`) });
    case "renameBranch": return trParts("把分支 {from} 改名成 {to}", { from: c(d.from), to: c(d.to) });
    case "discard": return d.files.length === 1 ? trParts("捨棄 {f} 的變更", { f: c(d.files[0]) }) : [tr("捨棄 {n} 個檔案的變更", { n: d.files.length })];
    case "stashPush": return [tr("存入暫存區")];
    case "stashPop": return [tr("取出暫存「{v}」", { v: stashText(d.subject) })];
    case "stashApply": return [tr("套用暫存「{v}」", { v: stashText(d.subject) })];
    case "stashDrop": return [tr("刪除暫存「{v}」", { v: stashText(d.subject) })];
    case "stashRename": return [tr("暫存改名為「{v}」", { v: stashText(d.to) })];
    case "stashBranch": return trParts("從暫存建立分支 {b}", { b: c(d.branch) });
    case "ignore": return trParts("忽略 {p}", { p: c(d.subject) });
    case "revert": return [tr("反轉提交「{v}」", { v: d.subject ?? "" })];
    case "reset": return trParts("重設 {b} 到 {to}", { b: c(d.branch ?? "HEAD"), to: c(d.to) });
    case "cherryPick": return [tr("揀選「{v}」", { v: d.subject ?? "" })];
    case "rebase": return trParts("重定基底 {b}", { b: c(d.branch ?? "HEAD") });
    case "organize": return [tr("整理提交（{v}）", { v: d.subject ?? "" })];
    case "initial": return [tr("第一筆提交")];
    default: return [s.message ?? tr("其他操作")];
  }
}

export function stepPlain(s: UndoStep): string {
  return stepTitle(s).map((p) => (typeof p === "string" ? p : p.code)).join("");
}

export function stepEffect(s: UndoStep, undone: boolean): string {
  if (undone) return tr("已復原，可重做");
  const d = s.detail;
  const r = (t: string) => tr("復原後：{t}", { t });
  switch (s.kind) {
    case "commit": case "amend": return r(tr("分支退回上一筆，變更留在已暫存區"));
    case "merge": return r(tr("{v} 退回合併前", { v: d.branch ?? tr("分支") }));
    case "pull": return r(tr("{v} 退回拉取前", { v: d.branch ?? tr("分支") }));
    case "checkout": return r(tr("切回 {v}", { v: d.from ?? tr("原本的位置") }));
    case "createBranch": return r(tr("刪掉這個分支"));
    case "deleteBranch": return r(tr("在原位置重建"));
    case "deleteBranches": return r(tr("在原位置重建這 {n} 個分支", { n: d.files.length }));
    case "deleteRemote": return r(tr("把分支推回遠端"));
    case "renameBranch": return r(tr("改回 {from}", { from: d.from }) + (d.remote ? tr("（{remote} 上的名稱不會改回來）", { remote: d.remote }) : ""));
    case "discard": return r(tr("從備份把檔案放回來"));
    case "stashPush": return r(tr("把變更取回工作目錄"));
    case "stashPop": return r(tr("變更收回暫存區"));
    case "stashApply": return r(tr("工作目錄回到套用前"));
    case "stashDrop": return r(tr("放回暫存區原本的位置"));
    case "stashRename": return r(tr("改回「{v}」", { v: stashText(d.from) }));
    case "stashBranch": return tr("無法自動復原");
    case "ignore": return r(d.files.length ? tr("從 .gitignore 拿掉這條規則，{length} 個檔案恢復追蹤", { length: d.files.length }) : tr("從 .gitignore 拿掉這條規則"));
    case "revert": return r(tr("拿掉反轉提交"));
    case "reset": case "cherryPick": case "rebase": return r(tr("{v} 退回之前的位置", { v: d.branch ?? tr("分支") }));
    case "organize": return r(tr("{v} 回到整理前", { v: d.branch ?? tr("分支") }));
    case "initial": return tr("第一筆提交無法復原");
    default: return r(tr("退回之前的位置"));
  }
}

/** Kumiko 外步驟的來源說明（例如「終端機 · git reset」） */
export function stepSource(s: UndoStep): string | null {
  if (!s.external) return null;
  const verb = s.message?.split(/[:\s(]/)[0] ?? "";
  return verb ? tr("終端機 · git {verb}", { verb }) : tr("終端機");
}

/** 點第 i 步「退回到這一步之前」時會依序退回的步驟（從最新的未復原步驟到第 i 步） */
export function backRange(steps: UndoStep[], i: number): UndoStep[] {
  const first = steps.findIndex((x) => !x.undone);
  if (first < 0 || i < first) return [];
  return steps.slice(first, i + 1);
}

/** 焦點在可輸入文字的地方時，⌘Z 留給文字復原 */
export function isTypingTarget(el: Element | null): boolean {
  if (!el) return false;
  const e = el as HTMLElement & { type?: string };
  if (e.isContentEditable) return true;
  if (e.tagName === "TEXTAREA") return true;
  if (e.tagName === "INPUT") return !["checkbox", "radio", "button", "submit", "range", "color"].includes(e.type ?? "text");
  return false;
}

/** 已推送那一步選完做法後，還要繼續退幾步：新增反轉提交後就停，否則下一步會是剛做的反轉 */
export function afterPick(way: "local" | "revert", rest: number): number {
  return way === "revert" ? 0 : rest;
}

/** 復原或重做「刪除遠端分支」會動到 GitHub，先確認 */
export function remoteConfirm(s: UndoStep, redo: boolean): { title: string; text: string; ok: string } | null {
  if (s.kind !== "deleteRemote") return null;
  const name = `${s.detail.remote}/${s.detail.branch}`;
  return redo
    ? { title: tr("要再刪除遠端分支 {name} 嗎？", { name }), text: tr("重做會再把它從遠端刪掉，其他人也會看不到。"), ok: tr("刪除遠端分支") }
    : { title: tr("要把 {name} 推回遠端嗎？", { name }), text: tr("復原刪除遠端分支會把它推回遠端，其他人也會再看到。"), ok: tr("推回遠端") };
}
