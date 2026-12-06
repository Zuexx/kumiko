import { join } from "node:path";
import type { Ctx } from "../harness.ts";
import { Repo, ROOT } from "../repo.ts";
import { expect } from "../expect.ts";
import { sleep } from "../driver.ts";
import { adoRepo, bare, choose, fakedCalls, ghRepo, prDetailOf, prSummary, reject, stillThere } from "../fakes.ts";

const withoutRepo = (args: Record<string, unknown> | undefined) => Object.fromEntries(Object.entries(args ?? {}).filter(([k]) => k !== "repo"));

const value = (s: Ctx["s"], css: string) => s.exec<string>(`return document.querySelector(arguments[0]).value;`, css);

export default async ({ s, shot, open, prefs, fake, log }: Ctx) => {
  const r = Repo.basic("pr-create");
  r.commit("PR 範本", { ".github/pull_request_template.md": "## 改了什麼\n" });
  r.git("switch", "-q", "-c", "solo");
  r.commit("solo 一", { "solo.txt": "1\n" });
  r.git("switch", "-q", "main");
  r.git("remote", "add", "origin", bare(join(ROOT, "pr-create-origin.git")));
  r.git("push", "-q", "origin", "main");
  r.git("fetch", "-q", "origin");

  await fake("forge_repo", ghRepo("pr-create"));
  await fake("pr_list", []);
  await fake("pr_create", 42);
  await open(r.dir);

  await s.click(".prs .prs-plus");
  await s.wait(".pd-title", "開新 PR");
  await s.wait(".pd .acts .sub", "來源和目標是同一個分支");
  await s.wait(".pd textarea", "");
  await sleep(300);
  expect(await value(s, ".pd textarea"), "## 改了什麼\n", "說明預填 PR 範本");
  log("開新 PR：說明預填範本；來源是目前分支 main，提示和目標相同");

  await choose(s, ".pd .flow select:first-child", "feature");
  await s.wait(".pd .card.list .li", "feature 二");
  await s.wait(".pd .lbl", "會包含的提交（2）");
  expect(await value(s, ".pd input[type=text]"), "feature", "多個提交用分支名稱當標題");
  await s.wait(".pd .note", "建立時會先推送");
  await choose(s, ".pd .flow select:first-child", "solo");
  await s.wait(".pd .lbl", "會包含的提交（1）");
  expect(await value(s, ".pd input[type=text]"), "solo 一", "只有一個提交用它的摘要當標題");
  await shot("選來源分支");
  log("換來源分支：重新算包含的提交，標題跟著換");

  await s.type(".pd input[type=text]", "我的標題");
  await choose(s, ".pd .flow select:first-child", "feature");
  await s.wait(".pd .lbl", "會包含的提交（2）");
  expect(await value(s, ".pd input[type=text]"), "我的標題", "改過標題後換分支不覆蓋");
  log("自己改過標題，換分支不覆蓋");

  await s.click(".pd .btn.pri:not(:disabled)", "推送並建立 PR");
  await s.wait(".toast", "已建立 #42");
  expect(withoutRepo((await fakedCalls(s, "pr_create")).at(-1)), {
    head: "feature", base: "main", title: "我的標題", body: "## 改了什麼\n", draft: false, push: true, reviewers: [],
  }, "建立 PR 的參數");
  log("建立：送出的參數正確，提示已建立");

  await fake("pr_list", [prSummary(42, "我的標題")]);
  await fake("pr_detail", prDetailOf("新 PR 的說明"));
  await s.click("button.tb:not(:disabled)", "擷取");
  await s.wait(".pd .cb", "新 PR 的說明");
  log("剛建立的 PR 還沒出現在清單時不關掉，出現後顯示詳細頁");

  await fake("forge_repo", adoRepo("pr-create"));
  await fake("pr_search_people", [{ id: "u1", name: "Ann Lee", email: "ann@contoso.invalid" }]);
  await prefs({});
  await s.click(".prs .prs-plus");
  await s.wait(".pd-title", "開新 PR");
  await s.type(".pc-rvw input", "a");
  await s.type(".pc-rvw input", "ann");
  await s.wait(".pc-hits .pc-hit", "搜尋中…");
  await s.wait(".pc-hits .pc-hit b", "Ann Lee");
  expect((await fakedCalls(s, "pr_search_people")).map(withoutRepo), [{ query: "ann" }], "打字停 300ms 才搜尋，只搜最後的字");
  await shot("搜尋審查者");
  await s.click(".pc-hits .pc-hit", "Ann Lee");
  await s.wait(".pc-chips .pc-chip", "Ann Lee");
  expect(await value(s, ".pc-rvw input"), "", "選了之後清掉搜尋");
  log("Azure DevOps 審查者：停下來才搜尋、選了變成標籤");

  await fake("pr_search_people", []);
  await s.type(".pc-rvw input", "zz");
  await s.wait(".pc-hits .pc-hit", "找不到符合的人");
  await s.click(".pc-rvw input");
  await s.keys("Escape");
  await s.gone(".pc-hits");
  await stillThere(s, ".pd-title", "搜尋框的 Esc 不關掉開新 PR", "開新 PR");
  await fake("pr_search_people", reject("ADO_AUTH"));
  await s.type(".pc-rvw input", "err");
  await s.wait(".pc-hits .pc-hit.sub", "權杖");
  log("找不到人、搜尋失敗都顯示；搜尋框按 Esc 只清掉搜尋");
};
