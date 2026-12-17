import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { sleep } from "../driver.ts";
import { AT, fakedCalls, gitlabRepo, glInfo, prSummary as pr, reject } from "../fakes.ts";

const alice = { login: "Alice Chen", avatar: "" };
const bob = { login: "Bob Lin", avatar: "" };
const at = (min: number) => `2026-12-16T10:${String(min).padStart(2, "0")}:00Z`;
const note = (id: number, author: typeof alice, body: string, min: number) => ({ id, author, body, at: at(min) });
const thread = (id: string, o: Record<string, unknown>) => ({ id, status: "active", resolvable: true, system: false, path: null, side: null, start: null, end: null, comments: [], ...o });

const patch = `@@ -1,10 +1,10 @@\n` + Array.from({ length: 10 }, (_, i) => (i === 5 ? `-line six\n+line SIX changed` : i === 7 ? `-line eight\n+line 8` : ` line ${i + 1}`)).join("\n");
const files = [
  { path: "app.txt", status: "modified", additions: 2, deletions: 2, patch },
  { path: "hello.txt", status: "added", additions: 2, deletions: 0, patch: "@@ -0,0 +1,2 @@\n+hello\n+more" },
];

const threads = [
  thread("sys1", { system: true, resolvable: false, comments: [note(1, alice, "requested review from @bob", 1)] }),
  thread("gen", { resolvable: false, comments: [note(2, alice, "一般留言：請幫忙看", 2)] }),
  thread("d-new", { path: "app.txt", side: "new", start: 6, end: 6, comments: [note(3, bob, "新增的這行要大寫嗎？", 3), note(4, alice, "不用，維持原樣", 4)] }),
  thread("d-old", { path: "app.txt", side: "old", start: 8, end: 8, comments: [note(5, bob, "刪掉的這行是故意的？", 5)] }),
  thread("d-multi", { path: "hello.txt", side: "new", start: 1, end: 2, comments: [note(6, bob, "多行留言", 6)] }),
  thread("done", { status: "resolved", comments: [note(7, bob, "這串已經解決", 7)] }),
  thread("sys2", { system: true, resolvable: false, comments: [note(8, bob, "approved this merge request", 8)] }),
];

const detail = {
  body: "## 內容\n- 改第二行\n- 加 hello.txt", createdAt: AT, comments: [], reviews: [],
  commits: [{ oid: "a".repeat(40), headline: "改問候", author: alice }, { oid: "c".repeat(40), headline: "再改一點", author: alice }],
  checks: [
    { name: "test", state: "ok", startedAt: at(10), completedAt: at(11), url: "https://gitlab.acme.com/acme/platform/web/-/jobs/1", runId: 1 },
    { name: "lint", state: "bad", startedAt: at(10), completedAt: at(12), url: "https://gitlab.acme.com/acme/platform/web/-/jobs/2", runId: 2 },
  ],
  threads,
};

const mrs = [
  pr(3, "會衝突", { author: alice, head: "feature/conflict", checks: ["bad"], mergeable: "CONFLICTING", mergeState: "conflict", gitlab: glInfo({ detailedMergeStatus: "conflict", hasConflicts: true }) }),
  pr(2, "還在做", { author: alice, head: "feature/draft", isDraft: true, checks: ["bad"], mergeState: "draft_status", gitlab: glInfo({ detailedMergeStatus: "draft_status" }) }),
  pr(1, "改問候", { author: alice, head: "feature/greet", checks: ["bad"], mergeState: "discussions_not_resolved", gitlab: glInfo({ detailedMergeStatus: "discussions_not_resolved", approvedBy: [bob], myApproved: true }) }),
];

const tabOn = async (s: Ctx["s"]) => (await s.text(".pd .ptabs span.on"))?.replace(/\d+$/, "");

export default async ({ s, shot, open, prefs, fake, log }: Ctx) => {
  const r = Repo.basic("gitlab-pr");
  await fake("forge_repo", gitlabRepo("web"));
  await fake("pr_list", mrs);
  await fake("pr_detail", detail);
  await fake("pr_files", files);
  await open(r.dir);
  await prefs({ "kumiko.prView": "B" });

  await s.wait(".prs h4 .pr-prov", "GitLab");
  await s.wait(".prs .pr-it .num", "!1");
  expect(await s.exec<string[]>(`return [...document.querySelectorAll(".prs .pr-it .num")].map((e) => e.textContent);`), ["!3", "!2", "!1"], "編號用 !");
  const row = (n: string, css: string) => s.exec<string | null>(`const it = [...document.querySelectorAll(".prs .pr-it")].find((e) => e.querySelector(".num").textContent === arguments[0]);
    return it?.querySelector(arguments[1])?.textContent ?? null;`, n, css);
  expect(await row("!1", ".rv"), "已核准", "有人核准");
  expect(await row("!2", ".draft"), "草稿", "草稿");
  expect(await row("!1", ".ck"), "✕ 0/1", "pipeline 失敗");
  await shot("GitLab MR 清單");
  log("清單：標 GitLab、編號 !N、核准／草稿、pipeline 狀態");

  await s.click(".prs .pr-it", "改問候");
  await s.wait(".pd .cb", "加 hello.txt");
  await s.wait(".pd .pd-meta .pr-prov", "GitLab");
  await s.wait(".pd .pd-title .num", "!1");
  await s.wait(".pd .ev", "requested review from @bob");
  await s.wait(".pd .pr-conv-th", "新增的這行要大寫嗎？");
  await s.wait(".pd .pr-conv-th", "一般留言：請幫忙看");
  expect(await s.exec<number>(`return [...document.querySelectorAll(".pd .pr-conv-th")].filter((t) => t.textContent.includes("一般留言") && t.querySelector(".lc-st")).length;`), 0, "不能解決的留言沒有解決按鈕");
  await s.wait(".pd .pr-conv-th .lc-st.ok", "已解決");
  await s.wait(".mergebox .sum b", "討論要全部解決才能合併");
  expect(await s.exec<boolean>(`return document.querySelector(".mergebox .btn-split .btn").disabled;`), true, "還不能合併");
  await s.wait(".review .btn.voted", "已核准");
  expect((await fakedCalls(s, "pr_files")).length, 1, "GitLab 一開就在本機算差異");
  await shot("GitLab MR 對話");
  log("詳情：說明、系統事件、一般留言、逐行討論串、已解決；合併區照 detailed_merge_status 白話；已核准");

  await s.click(".pd .pr-jump", "hello.txt");
  await s.wait(".pd [data-th='d-multi']");
  expect(await tabOn(s), "檔案", "跳到檔案分頁");
  await s.click(".pd .li", "app.txt");
  await s.wait(".pd [data-th='d-new']", "新增的這行要大寫嗎？");
  await s.wait(".pd [data-th='d-old']", "刪掉的這行是故意的？");
  await sleep(300);
  await shot("GitLab 差異中的討論串");
  log("檔案分頁：討論串插在差異裡（新增行、刪除行、多行）");

  await s.click(".pd .ptabs span", "提交");
  await s.wait(".pd .li", "再改一點");
  await s.click(".pd .ptabs span", "檢查");
  await s.wait(".pd .li .nm", "lint");
  await s.wait(".pd .btn", "重新執行失敗的檢查");
  await shot("GitLab pipeline");
  log("提交、檢查（pipeline 的 job、失敗的可以重跑）");

  await s.click(".prs .pr-it", "會衝突");
  await s.wait(".mergebox .sum b", "和 main 有衝突，請在瀏覽器解決");
  await s.wait(".mergebox .btn", "在瀏覽器開啟 ↗");
  await s.click(".prs .pr-it", "還在做");
  await s.wait(".mergebox .btn", "標成可審查");
  log("衝突給「在瀏覽器開啟」，草稿給「標成可審查」");

  await fake("pr_list", reject("GL_UNREACHABLE"));
  await fake("forge_repo", { kind: "gitlabUnreachable", host: "https://gitlab.acme.com" });
  await s.click("button.tb:not(:disabled)", "擷取");
  await s.wait(".prs .prs-hint", "連不上 gitlab.acme.com（VPN 有開嗎？）");
  expect(await s.find(".toast.err"), null, "連不上不跳錯誤");
  expect(await s.find(".prs .prs-warn"), null, "連不上不標驚嘆號");
  await shot("GitLab 連不上");
  log("清單連不上：一行提示＋重試，不跳錯誤");

  await fake("forge_repo", gitlabRepo("web"));
  await fake("pr_list", mrs);
  await s.click(".prs .prs-hint .btn", "重試");
  await s.wait(".prs .pr-it", "改問候");
  log("按重試：連上後清單回來");

  const other = Repo.basic("gitlab-ssh-alias");
  await fake("forge_repo", { kind: "gitlabUnmatchedHost", host: "ssh.gitlab.acme.com" });
  await open(other.dir);
  await s.wait(".prs .prs-hint", "SSH 遠端的主機 ssh.gitlab.acme.com 沒有對上任何 GitLab 帳號。如果這是 GitLab，在帳號的「其他主機名稱」填上 ssh.gitlab.acme.com");
  await s.wait(".prs .prs-hint .btn", "到設定填寫");
  expect(await s.find(".prs h4 .pr-prov"), null, "還不確定是 GitLab，不標服務");
  await shot("GitLab SSH 主機名稱沒對上");
  log("SSH 遠端主機沒對上帳號：提示到帳號填其他主機名稱");
};
