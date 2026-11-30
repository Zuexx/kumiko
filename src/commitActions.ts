// 提交右鍵選單的純邏輯：哪些選項停用（附原因）、確認窗的說明文字、推送被拒的判斷。

import { AUTO_STASH_MSG, type ActionPreview, type CommitLine, type Stash } from "./ipc/api";
import type { Rich } from "./merge";
import { tr, trParts } from "./i18n";

/** 後端 ACTION_STASH_MSG：揀選、反轉、退回前自動存入的暫存訊息 */
export const ACTION_STASH_MSG = "Kumiko：操作前自動存入"; // i18n-ok 寫進 git 的暫存訊息，不能翻

export type ActionKind = "pick" | "revert" | "reset";
export type ResetMode = "soft" | "hard";

/** 分離 HEAD 時沒有分支名 */
const target = (p: ActionPreview) => p.branch ?? tr("目前的 HEAD");

export function menuState(p: ActionPreview) {
  const t = target(p);
  const busy = p.operation ? tr("先完成或中止進行中的{operation}", { operation: p.operation }) : null;
  return {
    pick: busy ?? (p.inHead ? tr("已經在 {t} 上了", { t }) : p.isMerge ? tr("合併提交不能複製") : null),
    revert: busy ?? (p.inHead ? null : p.branch ? tr("不在目前分支 {branch} 上", { branch: p.branch }) : tr("不在目前的 HEAD 上")),
    reset: busy ?? (!p.branch ? tr("目前不在分支上") : p.isHead ? tr("{branch} 已經在這裡了", { branch: p.branch }) : null),
    resetLabel: p.inHead ? tr("把 {branch} 退回到這裡…", { branch: p.branch ?? tr("目前分支") }) : tr("把 {branch} 移到這裡…", { branch: p.branch ?? tr("目前分支") }),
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

const B = (s: string) => ({ b: s });
const STASH_STEP: Rich = trParts("你有未提交的變更，會先**自動存入暫存區**，完成後問你要不要取出", {}, B);
const UNDO_SAFE = tr("按 ⌘Z 可以復原。");

export function actionCopy(kind: ActionKind, p: ActionPreview, sha: string, mode: ResetMode, dirty: boolean): ActionCopy {
  const t = target(p);
  const name = B(tr("{hash}「{subject}」", { hash: sha.slice(0, 7), subject: p.subject }));
  const bt = B(t);
  const base = { danger: false, confirm: null, leave: { shown: [], more: 0 }, join: [], warnPushed: 0, safe: UNDO_SAFE, canSoft: false };
  const stash = dirty ? [STASH_STEP] : [];
  if (kind === "pick") {
    return {
      ...base,
      title: trParts("複製 {name} 到 {t}", { name, t: bt }),
      lead: trParts("{t} 會多一個新提交，內容和 {name} 一樣。原本那個提交不受影響。", { t: bt, name }),
      steps: [...stash, trParts("把 {name} 的改動套用到 {t}", { name, t }), [tr("用同樣的訊息建立新提交")]],
      note: tr("如果 {t} 也改過同一段，會打開衝突編輯器讓你選要留哪邊", { t }),
      ok: tr("複製@@pick"),
    };
  }
  if (kind === "revert") {
    return {
      ...base,
      title: trParts("抵消 {name}", { name }),
      lead: p.isMerge
        ? trParts("{t} 會多一個新提交，把**這次合併帶進來的變更全部改回去**。歷史不會被改寫，已經推送也可以放心用。", { t: bt }, B)
        : trParts("{t} 會多一個新提交，把 {name} 改的內容**改回去**。歷史不會被改寫，已經推送也可以放心用。", { t: bt, name }, B),
      steps: [...stash, trParts("算出 {name} 的相反改動", { name }), [tr("建立新提交「Revert \"{subject}\"」", { subject: p.subject })]],
      note: tr("如果之後的提交又改過同一段，會打開衝突編輯器"),
      ok: tr("新增抵消提交"),
    };
  }
  const back = p.inHead;
  const soft = back && mode === "soft";
  const lead: Rich = soft
    ? trParts("{t} 退回到 {name}。下面這些提交會從 {t2} 拿掉，但它們**改過的內容都留在已暫存區**，不會丟東西；想要的話可以重新提交。", { t: bt, name, t2: t }, B)
    : back
      ? trParts("{t} 退回到 {name}。下面這些提交，連同改過的內容，**都會被丟掉**。", { t: bt, name }, B)
      : trParts("{t} 會改成指到 {name}。{t2} 原本獨有的提交會**被丟掉**。", { t: bt, name, t2: t }, B);
  const moveTo = (tt: string | { b: string }) => back ? trParts("把 {t} 退回到 {name}", { t: tt, name }) : trParts("把 {t} 移到 {name}", { t: tt, name });
  return {
    ...base,
    title: moveTo(bt),
    lead,
    steps: soft
      ? [...stash, moveTo(t), [tr("拿掉的提交改過的內容放進已暫存區")]]
      : [moveTo(t), [tr("丟掉下面紅字列出的提交和未提交的變更")]],
    note: null,
    danger: !soft,
    confirm: soft ? null : tr("我了解上面紅字列出的會被丟掉"),
    leave: { shown: p.leave.slice(0, 5), more: Math.max(0, p.leave.length - 5) },
    join: p.join,
    warnPushed: p.leave.filter((c) => c.pushed).length,
    safe: soft
      ? (dirty ? tr("你原本未提交的變更會先存入暫存區，完成後再問要不要取出。") : tr("不會丟掉任何東西。")) + UNDO_SAFE
      : tr("按錯了可以用「復原上一步」（⌘Z）救回來，大約兩週內有效。") + (p.replacedFiles.length
        ? tr("下面列的未追蹤檔案會被提交裡的同名檔案蓋掉，其他未追蹤的檔案不受影響。")
        : tr("未追蹤的新檔案不會被動到。")),
    ok: soft ? tr("退回") : back ? tr("丟掉並退回") : tr("丟掉並移動"),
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
