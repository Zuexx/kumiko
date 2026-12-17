import { join } from "node:path";
import type { Ctx } from "../harness.ts";
import { Repo, ROOT } from "../repo.ts";
import { expect } from "../expect.ts";
import { bare, choose, fakedCalls, gitlabRepo, glInfo, prSummary as pr } from "../fakes.ts";

const alice = { login: "Alice Chen", avatar: "" };
const bob = { login: "Bob Lin", avatar: "" };
const AT = "2026-12-16T10:00:00Z";
const head = "b".repeat(40);

const withoutRepo = (args: Record<string, unknown> | undefined) => Object.fromEntries(Object.entries(args ?? {}).filter(([k]) => k !== "repo"));
const last = async (s: Ctx["s"], cmd: string) => withoutRepo((await fakedCalls(s, cmd)).at(-1));

const patch = "@@ -1,3 +1,3 @@\n line one\n-line two\n+line TWO\n line three";
const files = [{ path: "app.txt", status: "modified", additions: 1, deletions: 1, patch }];
const thread = {
  id: "6a9c1750b37d513a43987b574953fceb50b03ce7", status: "active", resolvable: true, system: false, path: "app.txt", side: "new", start: 2, end: 2,
  comments: [{ id: 3, author: bob, body: "要大寫嗎？", at: AT }],
};
const detail = {
  body: "改第二行", createdAt: AT, comments: [], reviews: [], commits: [{ oid: "a".repeat(40), headline: "改第二行", author: alice }],
  checks: [{ name: "lint", state: "bad", startedAt: AT, completedAt: AT, url: null, runId: 2 }], threads: [thread],
};

const mr = (status: string, extra: Record<string, unknown> = {}, info: Record<string, unknown> = {}) =>
  pr(1, "改問候", { author: bob, head: "feature/greet", checks: ["ok"], mergeState: status, gitlab: glInfo({ detailedMergeStatus: status, headSha: head, ...info }), ...extra });

export default async ({ s, shot, open, prefs, fake, log }: Ctx) => {
  const r = Repo.basic("gitlab-pr-write");
  r.git("remote", "add", "origin", bare(join(ROOT, "gitlab-pr-write-origin.git")));
  r.git("push", "-q", "origin", "main", "feature");
  r.git("fetch", "-q", "origin");
  for (const cmd of ["pr_comment", "pr_review", "pr_unapprove", "pr_line_comment", "pr_thread_reply", "pr_thread_status", "pr_merge", "pr_disable_auto", "pr_update_branch", "pr_rerun_failed", "pr_ready", "fetch", "delete_remote_branch"]) {
    await fake(cmd, null);
  }
  await fake("forge_repo", gitlabRepo("web"));
  await fake("pr_list", [mr("discussions_not_resolved")]);
  await fake("pr_detail", detail);
  await fake("pr_files", files);
  await open(r.dir);
  await prefs({ "kumiko.prView": "B" });

  await s.click(".prs .pr-it", "改問候");
  await s.wait(".pd .cb", "改第二行");
  await s.type(".review textarea", "整體看起來不錯");
  await s.click(".review .btn:not(:disabled)", "留言");
  await s.wait(".toast", "已留言");
  expect(await last(s, "pr_comment"), { number: 1, body: "整體看起來不錯" }, "一般留言");
  log("一般留言");

  await s.click(".pd .pr-conv-th .lc-reply");
  await s.type(".pd .pr-conv-th .lc-compose textarea", "好，改成大寫");
  await s.click(".pd .pr-conv-th .lc-acts .btn.pri:not(:disabled)", "回覆");
  await s.wait(".toast", "已回覆");
  expect(await last(s, "pr_thread_reply"), { number: 1, thread: thread.id, body: "好，改成大寫" }, "回覆討論串");
  await s.click(".pd .pr-conv-th .lc-st", "進行中");
  await s.wait(".toast", "已標為已解決");
  expect(await last(s, "pr_thread_status"), { number: 1, thread: thread.id, resolved: true }, "解決討論串");
  log("回覆討論串、標為已解決（用 GitLab 的討論串 id）");

  await s.click(".pd .ptabs span", "檔案");
  await s.click(".pd .li", "app.txt");
  await s.wait(".pd .diffview");
  await s.exec(`[...document.querySelectorAll(".pd .dl.pk")].find((d) => d.textContent.includes("line TWO")).querySelector(".lc-plus").click();`);
  await s.wait(".pd .lc-th b", "新留言");
  await s.type(".pd .lc-compose textarea", "這裡要加測試");
  await shot("GitLab 逐行留言");
  await s.click(".pd .lc-acts .btn.pri:not(:disabled)", "留言");
  await s.wait(".toast", "已留言");
  expect(await last(s, "pr_line_comment"), { number: 1, path: "app.txt", side: "new", start: 2, end: 2, body: "這裡要加測試" }, "逐行留言");
  await s.exec(`[...document.querySelectorAll(".pd .dl.pk")].find((d) => d.textContent.includes("line two")).querySelector(".lc-plus").click();`);
  await s.wait(".pd .lc-th", "舊版");
  await s.type(".pd .lc-compose textarea", "為什麼刪");
  await s.click(".pd .lc-acts .btn.pri:not(:disabled)", "留言");
  await s.wait(".toast", "已留言");
  expect(await last(s, "pr_line_comment"), { number: 1, path: "app.txt", side: "old", start: 2, end: 2, body: "為什麼刪" }, "刪除行的留言");
  log("逐行留言：新增行、刪除行");

  await s.click(".review .btn.pri:not(:disabled)", "核准");
  await s.wait(".toast", "已核准");
  expect(await last(s, "pr_review"), { number: 1, kind: "approve", body: "", expectHead: head }, "核准帶看到的 head");
  await fake("pr_list", [mr("discussions_not_resolved", {}, { myApproved: true, approvedBy: [alice] })]);
  await s.click("button.tb:not(:disabled)", "擷取");
  await s.wait(".review .btn.voted", "已核准");
  await shot("GitLab 已核准，可以取消");
  await s.click(".review .btn:not(:disabled)", "取消核准");
  await s.wait(".toast", "已取消核准");
  expect((await fakedCalls(s, "pr_unapprove")).length, 1, "取消核准");
  log("核准、已核准時可以取消核准");

  await s.click(".pd .ptabs span", "檢查");
  await s.click(".pd .btn:not(:disabled)", "重新執行失敗的檢查");
  await s.wait(".toast", "已重新執行失敗的檢查");
  expect(await last(s, "pr_rerun_failed"), { runIds: [2] }, "重跑失敗的 job");
  log("重跑失敗的 job");

  await fake("pr_list", [mr("need_rebase")]);
  await s.click("button.tb:not(:disabled)", "擷取");
  await s.click(".mergebox .btn:not(:disabled)", "更新分支");
  await s.wait(".toast", "已請 GitLab 把 feature/greet rebase 到 main");
  expect((await fakedCalls(s, "pr_update_branch")).length, 1, "rebase");
  log("需要 rebase：更新分支");

  await fake("pr_list", [mr("ci_still_running", { checks: ["run"] })]);
  await s.click("button.tb:not(:disabled)", "擷取");
  await s.click(".mergebox .btn:not(:disabled)", "pipeline 成功後合併");
  await s.wait(".toast", "!1 會在 pipeline 成功後自動合併");
  expect(await last(s, "pr_merge"), { number: 1, way: "merge", auto: true, expectHead: head }, "auto-merge 帶 head");
  await fake("pr_list", [mr("ci_still_running", { checks: ["run"], autoMerge: true })]);
  await s.click("button.tb:not(:disabled)", "擷取");
  await s.wait(".mergebox .sum b", "pipeline 成功後會自動合併");
  await shot("GitLab 自動合併中");
  await s.click(".mergebox .btn:not(:disabled)", "取消自動合併");
  await s.wait(".toast", "已取消自動合併");
  expect((await fakedCalls(s, "pr_disable_auto")).length, 1, "取消自動合併");
  log("pipeline 還在跑：pipeline 成功後合併、取消自動合併");

  await fake("pr_list", [mr("mergeable")]);
  await s.click("button.tb:not(:disabled)", "擷取");
  await s.wait(".mergebox .sum b", "可以合併");
  await s.click(".mergebox .btn-split .btn.ok:not(:disabled)", "合併提交");
  await s.wait(".toast", "已合併 !1");
  expect(await last(s, "pr_merge"), { number: 1, way: "merge", auto: false, expectHead: head }, "合併帶 head");
  await s.wait(".toast", "已合併 !1");
  expect(await s.find(".modal h3", "要刪除遠端分支"), null, "MR 勾了刪除來源分支，GitLab 會刪，不再問");
  log("合併：帶 head sha；MR 勾了刪除來源分支就不問要不要刪遠端分支");

  await fake("pr_list", [mr("mergeable", {}, { forceRemoveSourceBranch: false })]);
  await s.click("button.tb:not(:disabled)", "擷取");
  await s.wait(".mergebox .sum b", "可以合併");
  await s.click(".mergebox .btn-split .btn.ok:not(:disabled)", "合併提交");
  await s.wait(".modal h3", "要刪除遠端分支 feature/greet 嗎？");
  await s.click(".modal .btn", "取消");
  log("MR 沒勾刪除來源分支：照舊問");

  await fake("pr_list", []);
  await fake("pr_create", 7);
  await fake("pr_search_people", [{ id: "3", name: "Bob Lin", email: "@bob" }]);
  await fake("pr_template", "## 內容\n");
  await s.click("button.tb:not(:disabled)", "擷取");
  await s.click(".prs .prs-plus");
  await s.wait(".pd-title", "開新 PR");
  await choose(s, ".pd .flow select:first-child", "feature");
  await s.type(".pc-rvw input", "bo");
  await s.wait(".pc-hits .pc-hit b", "Bob Lin");
  await s.click(".pc-hits .pc-hit", "Bob Lin");
  await s.wait(".pc-chips .pc-chip", "Bob Lin");
  await s.click(".pd label.opt input[type=checkbox]");
  await shot("GitLab 開新 MR");
  await s.click(".pd .btn.pri:not(:disabled)", "建立");
  await s.wait(".toast", "已建立 !7");
  const created = await last(s, "pr_create");
  expect({ head: created.head, draft: created.draft, reviewers: created.reviewers }, { head: "feature", draft: true, reviewers: ["3"] }, "建立 MR：草稿、審查者用 GitLab 使用者 id");
  log("開新 MR：搜尋審查者（GitLab 專案成員）、存成草稿");
};
