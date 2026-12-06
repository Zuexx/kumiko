import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { sleep } from "../driver.ts";
import { adoRepo, fakedCalls, ghRepo, reject, stillThere } from "../fakes.ts";

const AT = "2026-12-01T00:00:00Z";
const me = { login: "octo", avatar: "" };

const pr = (number: number, title: string, extra: Record<string, unknown> = {}) => ({
  number, title, url: `https://example.invalid/pr/${number}`, isDraft: false, updatedAt: AT, author: me,
  head: `feat-${number}`, base: "main", crossRepo: false, reviewDecision: null, requested: [],
  mergeable: "MERGEABLE", mergeState: "CLEAN", autoMerge: false, viewerIsAuthor: false, checks: ["ok"], ...extra,
});

const detail = (body: string, threads: unknown[] = []) => ({
  body, createdAt: AT, comments: [{ author: me, body: "第一則留言", at: AT, path: null, line: null }], reviews: [],
  commits: [{ oid: "a".repeat(40), headline: "改了 a", author: me }],
  checks: [{ name: "build", state: "ok", startedAt: AT, completedAt: AT, url: null, runId: null }], threads,
});

const patch = (n: number) => `@@ -1,${n} +1,${n} @@\n` + Array.from({ length: n }, (_, i) => (i === 89 ? `-old ${i + 1}\n+new ${i + 1}` : ` line ${i + 1}`)).join("\n");
const files = [
  { path: "src/a.ts", status: "modified", additions: 1, deletions: 1, patch: patch(160) },
  { path: "src/b.ts", status: "modified", additions: 1, deletions: 1, patch: patch(40) },
];

const tabOn = async (s: Ctx["s"]) => (await s.text(".pd .ptabs span.on"))?.replace(/\d+$/, "");

export default async ({ s, shot, open, prefs, fake, log }: Ctx) => {
  const r = Repo.basic("pr-detail");
  await fake("forge_repo", ghRepo("pr-detail"));
  await fake("pr_list", [pr(1, "第一個 PR"), pr(2, "第二個 PR")]);
  await fake("pr_detail", detail("PR 說明"));
  await fake("pr_files", files);
  await fake("pr_comment", null);
  await open(r.dir);

  await s.click(".prs .pr-it", "第一個 PR");
  await s.wait(".pd .cb", "PR 說明");
  await s.wait(".pd .cb", "第一則留言");
  expect((await fakedCalls(s, "pr_files")).length, 0, "還沒切到檔案分頁不讀檔案");
  await s.click(".pd .ptabs span", "提交");
  await s.wait(".pd .li", "改了 a");
  await s.click(".pd .ptabs span", "檢查");
  await s.wait(".pd .li", "build");
  await s.click(".pd .ptabs span", "檔案");
  await s.wait(".pd .li", "src/a.ts");
  expect((await fakedCalls(s, "pr_files")).length, 1, "切到檔案分頁才讀檔案");
  await s.click(".pd .li", "src/a.ts");
  await s.wait(".pd .diffview");
  await shot("PR 檔案差異");
  log("PR 詳細：對話、提交、檢查、檔案分頁；檔案分頁才讀檔案");

  await s.type(".pd .review textarea", "還沒送出");
  await s.click(".prs .pr-it", "第二個 PR");
  await s.wait(".pd-title", "第二個 PR");
  expect(await tabOn(s), "對話", "換 PR 回到對話分頁");
  expect(await s.exec<string>(`return document.querySelector(".pd .review textarea").value;`), "", "換 PR 清掉沒送出的留言");
  log("換 PR：回到對話分頁、清掉沒送出的留言");

  const before = (await fakedCalls(s, "pr_detail")).length;
  await s.type(".pd .review textarea", "看起來不錯");
  await s.click(".pd .review .btn:not(:disabled)", "留言");
  await s.wait(".toast", "已留言");
  await s.wait(".pd .cb", "PR 說明");
  expect(await s.exec<string>(`return document.querySelector(".pd .review textarea").value;`), "", "送出後清空");
  expect((await fakedCalls(s, "pr_comment")).at(-1)?.body, "看起來不錯", "送出的留言");
  expect((await fakedCalls(s, "pr_detail")).length > before, true, "留言後重新讀 PR");
  log("留言：送出、清空、重新讀 PR");

  await fake("pr_detail", reject("PR_DETAIL_BOOM"));
  await s.click(".prs .pr-it", "第一個 PR");
  await s.wait(".pd .empty", "PR_DETAIL_BOOM");
  await shot("讀取失敗");
  log("讀不到 PR：顯示原因");

  await fake("pr_detail", detail("PR 說明"));
  await prefs({ "kumiko.prView": "B" });
  await s.click(".prs .pr-it", "第一個 PR");
  await s.wait(".prframe-b .pd .cb", "PR 說明");
  await s.click(".prframe-b .pd-rail textarea");
  await s.keys("Escape");
  await sleep(300);
  await stillThere(s, ".prframe-b", "輸入框裡按 Esc 不關 PR");
  await s.click(".prframe-b .pd .ptabs span", "檔案");
  await s.click(".prframe-b .pd .li", "src/a.ts");
  await s.wait(".prframe-b .diffview");
  await s.exec(`document.activeElement?.blur();`);
  await s.keys("Escape");
  await s.gone(".prframe-b .diffview");
  await stillThere(s, ".prframe-b", "開著差異時 Esc 先關差異");
  await s.keys("Escape");
  await s.gone(".prframe-b");
  log("B 版面：輸入框裡按 Esc 不關；開著檔案差異時 Esc 先關差異，再按才關 PR");

  await prefs({ "kumiko.prView": "C" });
  await s.click(".prs .pr-it", "第一個 PR");
  await s.wait(".prframe-c .pd .cb", "PR 說明");
  await shot("C 版面");
  await s.keys("Escape");
  await s.gone(".prframe-c");
  await s.click(".prs .pr-it", "第一個 PR");
  await s.wait(".prframe-c");
  await s.exec(`const b = document.querySelector(".pr-backdrop"); const r = b.getBoundingClientRect();
    b.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: r.left + 2, clientY: r.top + 2 }));`);
  await s.gone(".prframe-c");
  await prefs({ "kumiko.prView": "A" });
  await s.click(".prs .pr-it", "第一個 PR");
  await s.wait(".prframe-a .pd .cb", "PR 說明");
  await s.keys("Escape");
  await sleep(300);
  await stillThere(s, ".prframe-a", "A 版面 Esc 不關 PR");
  log("C 版面：Esc、點外面關；A 版面 Esc 不關");

  const thread = { id: 7, status: "active", system: false, path: "src/a.ts", side: "new", start: 90, end: 90, comments: [{ id: 1, author: me, body: "這行要改", at: AT }] };
  const ado = { votes: [], myVote: 0, policies: [], mergeWays: ["merge"], conflicts: false, sourceCommit: "abc" };
  await fake("forge_repo", adoRepo("pr-detail"));
  await fake("pr_list", [pr(5, "ADO PR", { ado })]);
  await fake("pr_detail", detail("ADO 說明", [thread]));
  await prefs({ "kumiko.prView": "A" });
  await s.click(".prs .pr-it", "ADO PR");
  await s.wait(".pd .ptabs span", "檔案2");
  expect((await fakedCalls(s, "pr_files")).length, 1, "Azure DevOps 一開就讀檔案（對話要標出改過的行）");
  await s.click(".pd .pr-jump", "src/a.ts");
  await s.wait(".pd [data-th='7']");
  await sleep(500);
  const seen = await s.exec<boolean>(`const el = document.querySelector(".pd [data-th='7']").getBoundingClientRect();
    return el.top >= 0 && el.bottom <= window.innerHeight;`);
  expect(seen, true, "跳到留言串所在的行");
  expect(await tabOn(s), "檔案", "跳到檔案分頁");
  await shot("跳到留言串");
  log("Azure DevOps：一開就讀檔案；點對話裡的檔案路徑跳到檔案分頁並捲到那串留言");

  await s.exec(`document.querySelectorAll(".pd .dl.pk .lc-plus")[0].click();`);
  await s.wait(".pd .lc-th b", "新留言");
  await s.click(".pd .ptabs span", "對話");
  await s.click(".pd .ptabs span", "檔案");
  await s.click(".pd .li", "src/a.ts");
  await s.wait(".pd .diffview");
  await sleep(300);
  expect(await s.exec<boolean>(`return [...document.querySelectorAll(".pd .lc-th b")].some((b) => b.textContent === "新留言");`), false, "換檔案後收起正在寫的行留言");
  log("行留言：開了新留言框，換檔案後收起");
};
