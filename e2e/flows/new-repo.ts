import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import type { Ctx } from "../harness.ts";
import { Repo, ROOT } from "../repo.ts";
import { expect } from "../expect.ts";
import { poll } from "../driver.ts";
import { bare, choose, fakedCalls, ghUsers, switchGhAccount, welcome } from "../fakes.ts";

const DLG = ".nr[role=dialog]";

export default async ({ s, shot, fake, log }: Ctx) => {
  const parent = join(ROOT, "newrepo-parent");
  rmSync(parent, { recursive: true, force: true });
  mkdirSync(parent, { recursive: true });
  Repo.init("newrepo-parent/exists").commit("已經有", { "a.txt": "a\n" });
  const remote = bare(join(ROOT, "newrepo-remote.git"));

  await fake("gh_accounts", ghUsers("octo", ["octo", "bob"]));
  await fake("accounts_list", []);
  await fake("remote_repos", { repos: [], errors: [], login: "octo" });
  await fake("gh_new_repo_owners", { login: "octo", owners: ["octo", "acme"] });
  await fake("gh_repo_name_free", false);
  await welcome(s, { "kumiko.cloneRoot": parent });

  await s.click(".welcome .btn", "建立新儲存庫…");
  await s.wait(`${DLG} h3`, "建立新儲存庫");
  await s.wait(`${DLG} select option`, "acme（組織）");
  expect(await s.exec<boolean>(`return document.querySelectorAll(arguments[0]).length > 1;`, `${DLG} .row2 select option`), true, "忽略清單範本讀出來");
  log("打開對話框：讀忽略清單範本和 GitHub 擁有者");

  await s.type(`${DLG} input[placeholder="my-project"]`, "proj");
  await s.wait(`${DLG} .nr-plan li`);
  await s.wait(`${DLG} .sub.err`, "GitHub 上已經有這個名稱的儲存庫了");
  expect((await fakedCalls(s, "gh_repo_name_free")).at(-1), { owner: "octo", name: "proj" }, "檢查 GitHub 名稱");
  await shot("名稱已被使用");
  await fake("gh_repo_name_free", true);
  await s.click(`${DLG} .sub.err .lnk`, "proj-2");
  await s.wait(`${DLG} .sub`, "可以用");
  await choose(s, `${DLG} .nr-sub select`, "acme");
  await s.wait(`${DLG} .sub`, "檢查中…");
  await s.wait(`${DLG} .sub`, "可以用");
  expect((await fakedCalls(s, "gh_repo_name_free")).at(-1), { owner: "acme", name: "proj-2" }, "換擁有者重新檢查");
  log("GitHub 名稱：被用走顯示建議，點建議後可以用；換擁有者重新檢查");

  await switchGhAccount(s, fake, "bob", ["octo", "bob"], ["bob"]);
  await s.wait(`${DLG} .msg`, "用 bob 建立");
  await poll(async () => (await fakedCalls(s, "gh_repo_name_free")).at(-1)?.owner === "bob", 4000, () => "選了組織之後切換帳號，名稱檢查應該改用新帳號");
  expect(await s.exec<string>(`return document.querySelector(arguments[0]).value;`, `${DLG} .nr-sub select`), "bob", "擁有者換成新帳號");
  log("選了組織之後切換帳號：擁有者和名稱檢查都換成新帳號");

  await s.type(`${DLG} input[placeholder="my-project"]`, "exists");
  await s.wait(`${DLG} .sub.err`, "這個資料夾已經是 git 儲存庫");
  await shot("資料夾已是儲存庫");
  log("放在已經是儲存庫的資料夾：顯示錯誤和「開啟它」");

  await s.keys("Escape");
  await s.gone(DLG);
  await s.click(".welcome .btn", "建立新儲存庫…");
  expect(await s.exec<string>(`return document.querySelector(arguments[0]).value;`, `${DLG} input[placeholder="my-project"]`), "", "重開時欄位清空");
  log("Esc 關掉；重開時欄位清空");

  await fake("gh_create_repo", remote);
  await s.type(`${DLG} input[placeholder="my-project"]`, "proj");
  await s.wait(`${DLG} .sub`, "和本機名稱一樣");
  await s.wait(`${DLG} .btn.pri:not(:disabled)`, "建立並推送");
  await s.click(`${DLG} .btn.pri`, "建立並推送");
  await s.wait(`${DLG} .nr-err`, "git 還不知道你是誰");
  await s.wait(`${DLG} h3`, "沒有建立");
  await shot("建立失敗");
  log("bridge 的暫存家目錄沒有 git 身分：建立失敗，列出卡在哪一步");

  const made = Repo.init("newrepo-parent/proj");
  made.commit("第一筆提交", { "README.md": "# proj\n" });
  await fake("new_repo_init", { path: made.dir, committed: true });
  await s.click(`${DLG} .btn.pri`, "再試一次");
  await s.wait(".rows .row", "第一筆提交");
  expect(execFileSync("git", ["-C", remote, "log", "--format=%s", "main"], { encoding: "utf8" }).trim(), "第一筆提交", "推送到遠端");
  expect((await fakedCalls(s, "gh_create_repo")).at(-1), { owner: "bob", name: "proj", isPrivate: true, description: "" }, "在 GitHub 建立的參數");
  await shot("建立並開啟");
  log("建立並推送：本機建立、GitHub 建立（假資料）、推到遠端，開啟新的儲存庫");

  await welcome(s, { "kumiko.cloneRoot": parent, "kumiko.newRepoView": "B" });
  await s.click(".welcome .btn", "建立新儲存庫…");
  await s.wait(".nr-inline h3, .nr-inline .fld");
  await s.keys("Escape");
  await s.gone(".nr-inline");
  log("B 版面：就地展開，Esc 收起");
};
