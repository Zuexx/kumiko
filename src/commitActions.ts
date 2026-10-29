// 提交右鍵選單的純邏輯：哪些選項停用（附原因）、確認窗的說明文字、推送被拒的判斷。

import { AUTO_STASH_MSG, type ActionPreview, type CommitLine, type Stash } from "./api";
import type { Rich } from "./merge";

/** 後端 ACTION_STASH_MSG：揀選、反轉、退回前自動存入的暫存訊息 */
export const ACTION_STASH_MSG = "Kumiko：操作前自動存入";

export type ActionKind = "pick" | "revert" | "reset";
export type ResetMode = "soft" | "hard";

/** 分離 HEAD 時沒有分支名 */
const target = (p: ActionPreview) => p.branch ?? "目前的 HEAD";

export function menuState(p: ActionPreview) {
  const t = target(p);
  const busy = p.operation ? `先完成或中止進行中的${p.operation}` : null;
  return {
    pick: busy ?? (p.inHead ? `已經在 ${t} 上了` : p.isMerge ? "合併提交不能複製" : null),
    revert: busy ?? (p.inHead ? null : p.branch ? `不在目前分支 ${p.branch} 上` : "不在目前的 HEAD 上"),
    reset: busy ?? (!p.branch ? "目前不在分支上" : p.isHead ? `${p.branch} 已經在這裡了` : null),
    resetLabel: `把 ${p.branch ?? "目前分支"} ${p.inHead ? "退回" : "移"}到這裡…`,
    resetDanger: !p.inHead,
  };
}

export interface ActionCopy {
  title: Rich;
  lead: Rich;
  steps: Rich[];
  /** 步驟後的提示（衝突時會怎樣） */
  note: string | null;
  /** 用紅色警告確認窗 */
  danger: boolean;
  /** 要勾選才能按的文字；null 表示不用勾 */
  confirm: string | null;
  /** 會離開目前分支的提交，最多列 5 筆 */
  leave: { shown: CommitLine[]; more: number };
  /** 會加入目前分支的提交 */
  join: CommitLine[];
  /** 離開的提交裡已經推送的筆數 */
  warnPushed: number;
  /** 綠色的安心說明 */
  safe: string;
  ok: string;
  /** 能選「保留檔案」（只有往回退時） */
  canSoft: boolean;
}

const STASH_STEP: Rich = ["你有未提交的變更，會先", { b: "自動存入暫存區" }, "，完成後問你要不要取出"];
const UNDO_SAFE = "按 ⌘Z 可以復原。";

export function actionCopy(kind: ActionKind, p: ActionPreview, sha: string, mode: ResetMode, dirty: boolean): ActionCopy {
  const t = target(p);
  const name = { b: `${sha.slice(0, 7)}「${p.subject}」` };
  const base = { danger: false, confirm: null, leave: { shown: [], more: 0 }, join: [], warnPushed: 0, safe: UNDO_SAFE, canSoft: false };
  const stash = dirty ? [STASH_STEP] : [];
  if (kind === "pick") {
    return {
      ...base,
      title: ["複製 ", name, " 到 ", { b: t }],
      lead: [{ b: t }, " 會多一個新提交，內容和 ", name, " 一樣。原本那個提交不受影響。"],
      steps: [...stash, ["把 ", name, ` 的改動套用到 ${t}`], ["用同樣的訊息建立新提交"]],
      note: `如果 ${t} 也改過同一段，會打開衝突編輯器讓你選要留哪邊`,
      ok: "複製",
    };
  }
  if (kind === "revert") {
    return {
      ...base,
      title: ["抵消 ", name],
      lead: p.isMerge
        ? [{ b: t }, " 會多一個新提交，把", { b: "這次合併帶進來的變更全部改回去" }, "。歷史不會被改寫，已經推送也可以放心用。"]
        : [{ b: t }, " 會多一個新提交，把 ", name, " 改的內容", { b: "改回去" }, "。歷史不會被改寫，已經推送也可以放心用。"],
      steps: [...stash, ["算出 ", name, " 的相反改動"], [`建立新提交「Revert "${p.subject}"」`]],
      note: "如果之後的提交又改過同一段，會打開衝突編輯器",
      ok: "新增抵消提交",
    };
  }
  const back = p.inHead;
  const soft = back && mode === "soft";
  const verb = back ? "退回" : "移動";
  const lead: Rich = soft
    ? [{ b: t }, " 退回到 ", name, `。下面這些提交會從 ${t} 拿掉，但它們`, { b: "改過的內容都留在已暫存區" }, "，不會丟東西；想要的話可以重新提交。"]
    : back
      ? [{ b: t }, " 退回到 ", name, "。下面這些提交，連同改過的內容，", { b: "都會被丟掉" }, "。"]
      : [{ b: t }, " 會改成指到 ", name, `。${t} 原本獨有的提交會`, { b: "被丟掉" }, "。"];
  return {
    ...base,
    title: [`把 `, { b: t }, back ? " 退回到 " : " 移到 ", name],
    lead,
    steps: soft
      ? [...stash, [`把 ${t} 退回到 `, name], ["拿掉的提交改過的內容放進已暫存區"]]
      : [[`把 ${t} ${verb}到 `, name], ["丟掉下面紅字列出的提交和未提交的變更"]],
    note: null,
    danger: !soft,
    confirm: soft ? null : "我了解上面紅字列出的會被丟掉",
    leave: { shown: p.leave.slice(0, 5), more: Math.max(0, p.leave.length - 5) },
    join: p.join,
    warnPushed: p.leave.filter((c) => c.pushed).length,
    safe: soft
      ? `${dirty ? "你原本未提交的變更會先存入暫存區，完成後再問要不要取出。" : "不會丟掉任何東西。"}${UNDO_SAFE}`
      : `按錯了可以用「復原上一步」（⌘Z）救回來，大約兩週內有效。${p.replacedFiles.length
        ? "下面列的未追蹤檔案會被提交裡的同名檔案蓋掉，其他未追蹤的檔案不受影響。"
        : "未追蹤的新檔案不會被動到。"}`,
    ok: soft ? "退回" : `丟掉並${verb}`,
    canSoft: back,
  };
}

/** 推送被拒是因為遠端有本機沒有的提交（不是權限、網路之類） */
export function isPushRejected(msg: string): boolean {
  return msg.includes("rejected") && (msg.includes("non-fast-forward") || msg.includes("fetch first"));
}

/** Kumiko 自動存入的暫存（拖放合併或提交操作） */
export function autoStashOf(stashes: Stash[]): Stash | null {
  return stashes.find((s) => s.message.includes(AUTO_STASH_MSG) || s.message.includes(ACTION_STASH_MSG)) ?? null;
}
