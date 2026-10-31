// 復原／重做的純邏輯：步驟的說明文字、退回範圍、歷史清單位置設定。

import type { UndoStep } from "./api";
import { stashLabel } from "./stash";

const stashText = (m: string | null | undefined) => (m ? stashLabel(m).text : "");

export type UndoView = "A" | "B" | "C";
export const UNDO_VIEWS: { id: UndoView; label: string }[] = [
  { id: "A", label: "工具列下拉" },
  { id: "B", label: "側欄區塊" },
  { id: "C", label: "右側面板" },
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
    case "commit": return [`提交「${d.subject ?? ""}」`];
    case "amend": return [`修改上一筆「${d.subject ?? ""}」`];
    case "merge": return d.source ? ["合併 ", c(d.source), " 到 ", c(d.branch)] : ["完成合併", ...(d.branch ? [" ", c(d.branch)] : [])];
    case "pull": return ["拉取 ", c(d.branch)];
    case "checkout": return ["切換到 ", c(d.to)];
    case "createBranch": return ["建立分支 ", c(d.branch)];
    case "deleteBranch": return ["刪除分支 ", c(d.branch)];
    case "deleteRemote": return ["刪除遠端分支 ", c(`${d.remote}/${d.branch}`)];
    case "renameBranch": return ["把分支 ", c(d.from), " 改名成 ", c(d.to)];
    case "discard": return d.files.length === 1 ? ["捨棄 ", c(d.files[0]), " 的變更"] : [`捨棄 ${d.files.length} 個檔案的變更`];
    case "stashPush": return ["存入暫存區"];
    case "stashPop": return [`取出暫存「${stashText(d.subject)}」`];
    case "stashApply": return [`套用暫存「${stashText(d.subject)}」`];
    case "stashDrop": return [`刪除暫存「${stashText(d.subject)}」`];
    case "stashRename": return [`暫存改名為「${stashText(d.to)}」`];
    case "stashBranch": return ["從暫存建立分支 ", c(d.branch)];
    case "ignore": return ["忽略 ", c(d.subject)];
    case "revert": return [`反轉提交「${d.subject ?? ""}」`];
    case "reset": return ["重設 ", c(d.branch ?? "HEAD"), " 到 ", c(d.to)];
    case "cherryPick": return [`揀選「${d.subject ?? ""}」`];
    case "rebase": return ["重定基底 ", c(d.branch ?? "HEAD")];
    case "initial": return ["第一筆提交"];
    default: return [s.message ?? "其他操作"];
  }
}

export function stepPlain(s: UndoStep): string {
  return stepTitle(s).map((p) => (typeof p === "string" ? p : p.code)).join("");
}

export function stepEffect(s: UndoStep, undone: boolean): string {
  if (undone) return "已復原，可重做";
  const d = s.detail;
  const r = (t: string) => `復原後：${t}`;
  switch (s.kind) {
    case "commit": case "amend": return r("分支退回上一筆，變更留在已暫存區");
    case "merge": return r(`${d.branch ?? "分支"} 退回合併前`);
    case "pull": return r(`${d.branch ?? "分支"} 退回拉取前`);
    case "checkout": return r(`切回 ${d.from ?? "原本的位置"}`);
    case "createBranch": return r("刪掉這個分支");
    case "deleteBranch": return r("在原位置重建");
    case "deleteRemote": return r("把分支推回遠端");
    case "renameBranch": return r(`改回 ${d.from ?? ""}${d.remote ? `（${d.remote} 上的名稱不會改回來）` : ""}`);
    case "discard": return r("從備份把檔案放回來");
    case "stashPush": return r("把變更取回工作目錄");
    case "stashPop": return r("變更收回暫存區");
    case "stashApply": return r("工作目錄回到套用前");
    case "stashDrop": return r("放回暫存區原本的位置");
    case "stashRename": return r(`改回「${stashText(d.from)}」`);
    case "stashBranch": return "無法自動復原";
    case "ignore": return r(d.files.length ? `從 .gitignore 拿掉這條規則，${d.files.length} 個檔案恢復追蹤` : "從 .gitignore 拿掉這條規則");
    case "revert": return r("拿掉反轉提交");
    case "reset": case "cherryPick": case "rebase": return r(`${d.branch ?? "分支"} 退回之前的位置`);
    case "initial": return "第一筆提交無法復原";
    default: return r("退回之前的位置");
  }
}

/** Kumiko 外步驟的來源說明（例如「終端機 · git reset」） */
export function stepSource(s: UndoStep): string | null {
  if (!s.external) return null;
  const verb = s.message?.split(/[:\s(]/)[0] ?? "";
  return verb ? `終端機 · git ${verb}` : "終端機";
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
    ? { title: `要再刪除遠端分支 ${name} 嗎？`, text: "重做會再把它從遠端刪掉，其他人也會看不到。", ok: "刪除遠端分支" }
    : { title: `要把 ${name} 推回遠端嗎？`, text: "復原刪除遠端分支會把它推回遠端，其他人也會再看到。", ok: "推回遠端" };
}
