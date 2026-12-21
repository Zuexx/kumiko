import type { Account, PrSummary } from "./ipc/types";
import type { MergeState } from "./pr";
import { tr } from "./i18n";

export const GITLAB_COM = "https://gitlab.com";

export function normalizeGitlabHost(input: string): string | null {
  const m = /^(https?):\/\/([^/?#]*)([^?#]*)/i.exec(input.trim());
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  const auth = (m[2].split("@").pop() ?? "").toLowerCase().replace(scheme === "https" ? /:443$/ : /$^/, "");
  const [name, port, extra] = auth.split(":");
  if (extra !== undefined || !name || !/^[a-z0-9.-]+$/.test(name)) return null;
  if (port !== undefined && !/^\d+$/.test(port)) return null;
  const local = name === "localhost" || name === "127.0.0.1";
  if (scheme !== "https" && !local) return null;
  const segs = m[3].replace(/\/+$/, "").split("/").slice(1);
  const kept = segs.slice(0, segs.includes("-") ? segs.indexOf("-") : segs.length);
  if (!kept.every((s) => /^[A-Za-z0-9._~-]+$/.test(s) && s !== "." && s !== "..")) return null;
  return [`${scheme}://${auth}`, ...kept].join("/");
}

export function hostLabel(host: string): string {
  return host.replace(/^https?:\/\//, "");
}

export function tokenPageUrl(host: string): string {
  return `${host}/-/user_settings/personal_access_tokens?name=Kumiko&scopes=api`;
}

export function parseAliases(text: string): string[] {
  return [...new Set(text.split(/[\s,\uFF0C\u3001]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))];
}

export function gitlabAccounts(accounts: Account[]): Account[] {
  return accounts.filter((a) => a.service === "gitlab");
}

export function adoAccounts(accounts: Account[]): Account[] {
  return accounts.filter((a) => a.service === "ado");
}

export function alreadyConnected(accounts: Account[], input: string): boolean {
  const h = normalizeGitlabHost(input);
  return h !== null && gitlabAccounts(accounts).some((a) => a.org === h);
}

export function glReviewLabel(pr: PrSummary, viewer: string): { cls: "ok" | "ask" | "wait"; text: string } | null {
  if (pr.isDraft || !pr.gitlab) return null;
  if (pr.gitlab.approvedBy.length > 0) return { cls: "ok", text: tr("已核准") };
  if (pr.requested.includes(viewer)) return { cls: "ask", text: tr("等你審查") };
  return { cls: "wait", text: tr("等待審查") };
}

const CHECKING = new Set(["checking", "unchecked", "preparing", "approvals_syncing"]);

export function glMergeState(pr: PrSummary): MergeState {
  const status = pr.gitlab?.detailedMergeStatus ?? "";
  const no = (title: string, actions: MergeState["actions"] = []): MergeState => ({ ok: false, title, actions });
  if (pr.isDraft || status === "draft_status") return no(tr("這是草稿，標成可審查後才能合併"), ["ready"]);
  if (pr.autoMerge) return no(tr("pipeline 成功後會自動合併"), ["disableAuto"]);
  if (pr.gitlab?.hasConflicts || status === "conflict") return no(tr("和 {base} 有衝突，請在瀏覽器解決", { base: pr.base }), ["browser"]);
  if (CHECKING.has(status)) return no(tr("GitLab 正在檢查能不能合併"));
  switch (status) {
    case "mergeable": return { ok: true, title: tr("可以合併"), actions: ["merge"] };
    case "ci_still_running": return no(tr("等 pipeline 跑完"), ["auto"]);
    case "ci_must_pass": return pr.checks.includes("bad") ? no(tr("pipeline 失敗，要成功才能合併")) : no(tr("pipeline 要成功才能合併"), ["auto"]);
    case "not_approved": return no(tr("需要核准才能合併"));
    case "discussions_not_resolved": return no(tr("討論要全部解決才能合併"));
    case "need_rebase": return no(tr("落後 {base}，要先更新分支", { base: pr.base }), ["update"]);
    case "not_open": return no(tr("這個 MR 已經不是開啟狀態"));
    case "blocked_status": return no(tr("被其他 MR 擋住"), ["browser"]);
    case "requested_changes": return no(tr("有審查者要求修改"));
    default: return no(tr("GitLab 說還不能合併（{v}）", { v: status || "?" }), ["browser"]);
  }
}

export function glDeletesSourceBranch(pr: Partial<Pick<PrSummary, "gitlab">>): boolean {
  return pr.gitlab?.forceRemoveSourceBranch === true;
}
