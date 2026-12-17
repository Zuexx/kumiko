import { adoErrText } from "./accounts";
import type { CheckState, ForgeResult, MergeWay, PrCheck, PrComment, PrDetail, PrReview, PrSummary, PrThread, Ref } from "./ipc/types";
import { adoMergeState, adoReviewLabel } from "./ado";
import { glMergeState, glReviewLabel, hostLabel } from "./gitlab";
import { relTime } from "./themes";
import { tr } from "./i18n";
import { prNum, prProvider } from "./prCaps";

export type PrView = "A" | "B" | "C";
export const PR_VIEWS: { id: PrView; label: string }[] = [
  { id: "A", label: tr("右側面板") },
  { id: "B", label: tr("主區域整頁") },
  { id: "C", label: tr("大型浮動視窗") },
];

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadPrView(s: KV | undefined = ls()): PrView {
  try {
    const v = s?.getItem("kumiko.prView");
    if (v === "A" || v === "B" || v === "C") return v;
  } catch {}
  return "A";
}

export function savePrView(v: PrView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.prView", v); } catch {}
}

export const MERGE_WAYS: { id: MergeWay; label: string; hint: string }[] = [
  { id: "merge", label: tr("合併提交"), hint: tr("保留全部提交，另外加一個合併點") },
  { id: "squash", label: tr("壓縮成一個提交"), hint: tr("把 PR 的提交合成一個再接上去") },
  { id: "rebase", label: tr("重定基底後合併"), hint: tr("把提交逐一接到目標分支後面，不留合併點") },
  { id: "semilinear", label: tr("半線性合併"), hint: tr("先重定基底，再加一個合併點") },
];

export function loadMergeWay(allowed: MergeWay[], s: KV | undefined = ls()): MergeWay {
  try {
    const v = s?.getItem("kumiko.prMergeWay") as MergeWay | null;
    if (v && allowed.includes(v)) return v;
  } catch {}
  return allowed[0] ?? "merge";
}

export function saveMergeWay(v: MergeWay, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.prMergeWay", v); } catch {}
}

export const CK_ICON: Record<CheckState | "none", string> = { ok: "✓", bad: "✕", run: "●", skip: "–", none: "" };

export interface CheckSummary { state: CheckState | "none"; passed: number; total: number }

export function checkSummary(checks: CheckState[]): CheckSummary {
  const counted = checks.filter((c) => c !== "skip");
  const passed = counted.filter((c) => c === "ok").length;
  const state = counted.length === 0 ? "none" : counted.includes("bad") ? "bad" : counted.includes("run") ? "run" : "ok";
  return { state, passed, total: counted.length };
}

export function reviewLabel(pr: PrSummary, viewer: string): { cls: "ok" | "chg" | "ask" | "wait"; text: string } | null {
  if (prProvider(pr) === "ado") return adoReviewLabel(pr, viewer);
  if (prProvider(pr) === "gitlab") return glReviewLabel(pr, viewer);
  if (pr.isDraft) return null;
  if (pr.reviewDecision === "APPROVED") return { cls: "ok", text: tr("已核准") };
  if (pr.reviewDecision === "CHANGES_REQUESTED") return { cls: "chg", text: tr("要求修改") };
  if (pr.requested.includes(viewer)) return { cls: "ask", text: tr("等你審查") };
  if (pr.reviewDecision === "REVIEW_REQUIRED") return { cls: "wait", text: tr("等待審查") };
  return null;
}

export const filesRefresh = (pr: PrSummary, ver: number): string =>
  pr.ado ? pr.ado.sourceCommit
  : pr.gitlab ? `${pr.gitlab.headSha}\n${pr.gitlab.diffRefs?.headSha ?? ""}`
  : `${pr.updatedAt}\n${ver}`;

export type PrAction = "merge" | "auto" | "disableAuto" | "ready" | "update" | "resolve" | "browser";
export interface MergeState { ok: boolean; title: string; actions: PrAction[] }

export function mergeState(pr: PrSummary, repo: { autoMerge: boolean }): MergeState {
  if (prProvider(pr) === "ado") return adoMergeState(pr);
  if (prProvider(pr) === "gitlab") return glMergeState(pr);
  const auto: PrAction[] = repo.autoMerge ? ["auto"] : [];
  if (pr.isDraft) return { ok: false, title: tr("這是草稿，標成可審查後才能合併"), actions: ["ready"] };
  if (pr.autoMerge) return { ok: false, title: tr("檢查通過後會自動合併"), actions: ["disableAuto"] };
  if (pr.mergeable === "CONFLICTING" || pr.mergeState === "DIRTY") return { ok: false, title: tr("和 {base} 有衝突，要先解決", { base: pr.base }), actions: ["resolve"] };
  switch (pr.mergeState) {
    case "CLEAN":
    case "HAS_HOOKS":
      return { ok: true, title: tr("可以合併"), actions: ["merge"] };
    case "UNSTABLE":
      return { ok: true, title: tr("有檢查沒通過，但規則允許合併"), actions: ["merge"] };
    case "BEHIND":
      return { ok: false, title: tr("落後 {base}，要先更新分支", { base: pr.base }), actions: ["update"] };
    case "BLOCKED": {
      const c = checkSummary(pr.checks).state;
      const title = c === "bad" ? tr("有檢查失敗")
        : c === "run" ? tr("等檢查跑完")
        : pr.reviewDecision === "CHANGES_REQUESTED" ? tr("有人要求修改")
        : pr.reviewDecision === "REVIEW_REQUIRED" ? tr("需要審查核准")
        : tr("被保護規則擋住");
      return { ok: false, title, actions: c === "bad" ? [] : auto };
    }
    default:
      return { ok: false, title: tr("GitHub 還在計算能不能合併"), actions: [] };
  }
}

export function prByBranch(prs: PrSummary[]): Map<string, PrSummary> {
  const m = new Map<string, PrSummary>();
  for (const p of prs) if (!p.crossRepo && !m.has(p.head)) m.set(p.head, p);
  return m;
}

export function defaultTitle(subjects: string[], branch: string): string {
  if (subjects.length === 1) return subjects[0];
  const tail = branch.slice(branch.lastIndexOf("/") + 1);
  return tail.replace(/[-_]+/g, " ").trim() || branch;
}

export function needsPush(ref: Ref | undefined): boolean {
  return !ref || !ref.upstream || ref.gone || ref.ahead > 0;
}

export type TimelineItem =
  | { kind: "comment"; at: string; c: PrComment }
  | { kind: "review"; at: string; r: PrReview }
  | { kind: "inline"; at: string; c: PrComment }
  | { kind: "thread"; at: string; t: PrThread }
  | { kind: "event"; at: string; t: PrThread };

export function timeline(d: PrDetail): TimelineItem[] {
  const items: TimelineItem[] = d.comments.map((c) => ({ kind: "comment", at: c.at, c }));
  for (const r of d.reviews) {
    if (r.body.trim() || r.state !== "COMMENTED") items.push({ kind: "review", at: r.at, r });
    for (const c of r.comments) items.push({ kind: "inline", at: c.at, c });
  }
  for (const t of d.threads ?? []) {
    items.push({ kind: t.system ? "event" : "thread", at: t.comments[0]?.at ?? "", t });
  }
  return items.sort((a, b) => a.at.localeCompare(b.at));
}

export function reviewText(state: string): string {
  return state === "APPROVED" ? tr("核准了這個 PR")
    : state === "CHANGES_REQUESTED" ? tr("要求修改")
    : state === "DISMISSED" ? tr("的審查已被撤銷")
    : tr("留下審查意見");
}

export const isoRel = (iso: string) => (iso ? relTime(Date.parse(iso) / 1000) : "");

export function duration(a: string | null, b: string | null): string {
  if (!a || !b) return "";
  const s = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000));
  return s >= 60 ? tr("{m} 分 {s} 秒", { m: Math.floor(s / 60), s: s % 60 }) : tr("{s} 秒", { s });
}

export function failedRunIds(checks: PrCheck[]): number[] {
  return [...new Set(checks.filter((c) => c.state === "bad" && c.runId !== null).map((c) => c.runId!))];
}

export interface ForgeHint { text: string; code?: string[]; settings?: string; retry?: string }

export function forgeHint(f: ForgeResult, mac: boolean): ForgeHint | null {
  switch (f.kind) {
    case "ghNoAccount": return { text: tr("登入 GitHub 才能看 PR"), settings: tr("到設定登入") };
    case "ghAuth": return { text: tr("GitHub 帳號 {login} 已失效，請重新登入", { login: f.login }), settings: tr("到設定") };
    case "missing": {
      const code = [mac ? "brew install gh" : "winget install GitHub.cli", "gh auth login"];
      return { text: tr("需要 GitHub CLI：先執行 {v}，再執行 {v2}", { v: code[0], v2: code[1] }), code };
    }
    case "auth":
      return f.host === "github.com"
        ? { text: tr("gh 還沒登入 {host}：在終端機執行 gh auth login，或在 Kumiko 登入 GitHub", { host: f.host }), code: ["gh auth login"], settings: tr("到設定登入") }
        : { text: tr("gh 還沒登入 {host}：在終端機執行 gh auth login", { host: f.host }), code: ["gh auth login"] };
    case "adoNoAccount":
    case "adoAuth":
      return { text: tr("{v}（{org}）", { v: adoErrText(f.kind === "adoNoAccount" ? "ADO_NO_ACCOUNT" : "ADO_AUTH"), org: f.org }), settings: tr("到設定連接") };
    case "gitlabNoAccount":
      return { text: tr("{v}（{org}）", { v: adoErrText("GL_NO_ACCOUNT"), org: hostLabel(f.host) }), settings: tr("到設定連接") };
    case "gitlabAuth":
      return { text: tr("{v}（{org}）", { v: adoErrText("GL_AUTH"), org: hostLabel(f.host) }), settings: tr("到設定換權杖") };
    case "gitlabUnreachable":
      return { text: tr("連不上 {host}（VPN 有開嗎？）", { host: hostLabel(f.host) }), retry: tr("重試") };
    case "gitlabUnmatchedHost":
      return {
        text: tr("SSH 遠端的主機 {host} 沒有對上任何 GitLab 帳號。如果這是 GitLab，在帳號的「其他主機名稱」填上 {host}", { host: f.host }),
        code: [f.host], settings: tr("到設定填寫"),
      };
    default: return null;
  }
}

export function checkoutToast(p: PrSummary): string {
  const provider = prProvider(p);
  const n = prNum(p.number, provider);
  return provider === "github" && p.crossRepo ? tr("已取出 {name}（這是 fork 的 PR，推送要推到對方的儲存庫，Kumiko 目前不支援）", { name: n }) : tr("已取出 {name}", { name: n });
}
