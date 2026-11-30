// Azure DevOps 專屬的純邏輯：投票、審查標籤、能不能合併（原則與建置）。

import type { AdoPolicy, PrSummary } from "./ipc/api";
import type { MergeState } from "./pr";
import { tr } from "./i18n";

/** Azure DevOps 的投票值 */
export const VOTES = { approve: 10, suggest: 5, none: 0, wait: -5, reject: -10 } as const;

export function adoReviewLabel(pr: PrSummary, viewer: string): { cls: "ok" | "chg" | "ask" | "wait"; text: string } | null {
  if (pr.isDraft || !pr.ado) return null;
  const votes = pr.ado.votes.map((v) => v.vote);
  if (votes.includes(VOTES.reject)) return { cls: "chg", text: tr("已拒絕") };
  if (votes.includes(VOTES.wait)) return { cls: "chg", text: tr("等作者修改") };
  if (pr.requested.includes(viewer)) return { cls: "ask", text: tr("等你審查") };
  if (votes.some((v) => v >= VOTES.suggest)) return { cls: "ok", text: tr("已核准") };
  return { cls: "wait", text: tr("等待審查") };
}

export interface MergeItem { text: string; state: "ok" | "run" | "bad"; optional: boolean; url: string | null }
export type AdoMergeState = MergeState & { warn: string | null; items: MergeItem[] };

const BUILD_TEXT = { ok: tr("建置 通過"), run: tr("建置 執行中"), bad: tr("建置 失敗") } as const;

function itemOf(p: AdoPolicy, approvals: number): MergeItem {
  const state = p.state === "na" ? "ok" : p.state;
  let text = p.name;
  if (p.kind === "build") text = BUILD_TEXT[state];
  else if (p.kind === "reviewers") {
    const need = /\d+/.exec(p.name)?.[0];
    text = need ? tr("核准 {approvals}／{need}", { approvals, need }) : tr("核准 {approvals}", { approvals });
  }
  return { text, state, optional: !p.blocking, url: p.url };
}

/** 合併區的白話狀態與可用動作；以 Azure DevOps 的原則評估結果為準 */
export function adoMergeState(pr: PrSummary): AdoMergeState {
  const info = pr.ado;
  const approvals = info ? info.votes.filter((v) => v.vote >= VOTES.suggest).length : 0;
  const policies = (info?.policies ?? []).filter((p) => p.state !== "na");
  const items = policies.map((p) => itemOf(p, approvals));
  const base = { warn: null, items };
  if (pr.isDraft) return { ...base, ok: false, title: tr("這是草稿，標成可審查後才能合併"), actions: ["ready"] };
  if (info?.conflicts) return { ...base, ok: false, title: tr("和 {base} 有衝突，請在瀏覽器或本機解決", { base: pr.base }), actions: [] };
  const blocking = policies.filter((p) => p.blocking);
  if (blocking.some((p) => p.state === "bad")) return { ...base, ok: false, title: tr("有必要條件沒通過"), actions: [] };
  if (blocking.some((p) => p.state === "run")) return { ...base, ok: false, title: tr("等建置跑完"), actions: [] };
  const waiting = (info?.votes ?? []).filter((v) => v.vote === VOTES.wait || v.vote === VOTES.reject).map((v) => v.person.login);
  return { ...base, warn: waiting.length ? tr("{v} 投了等作者修改", { v: waiting.join(tr("、")) }) : null, ok: true, title: tr("可以合併"), actions: ["merge"] };
}
