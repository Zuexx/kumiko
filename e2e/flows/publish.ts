import { execFileSync } from "node:child_process";
import { join } from "node:path";
import type { Ctx } from "../harness.ts";
import { Repo, ROOT } from "../repo.ts";
import { expect } from "../expect.ts";
import { poll } from "../driver.ts";
import { bare, choose, fakedCalls, ghUsers, reject, switchGhAccount } from "../fakes.ts";

const DLG = ".nr[role=dialog]";

export default async ({ s, shot, open, fake, log }: Ctx) => {
  const r = Repo.basic("publish-me");
  const remote = bare(join(ROOT, "publish-remote.git"));
  await fake("gh_accounts", ghUsers("octo", ["octo", "bob"]));
  await fake("gh_new_repo_owners", { login: "octo", owners: ["octo", "acme"] });
  await fake("gh_repo_name_free", true);
  await open(r.dir);

  await s.click("button.tb", "推送");
  await s.wait(`${DLG} h3`, "這個儲存庫還沒有遠端");
  await s.wait(`${DLG} select option`, "acme（組織）");
  await s.wait(`${DLG} .sub`, "和本機名稱一樣");
  expect((await fakedCalls(s, "gh_repo_name_free")).at(-1), { owner: "octo", name: "publish-me" }, "用本機名稱檢查");
  await shot("推送設定");
  log("沒有遠端時按推送：打開設定 origin 的對話框，讀擁有者、檢查名稱");

  await fake("gh_repo_name_free", false);
  await choose(s, `${DLG} select`, "acme");
  await s.wait(`${DLG} .sub.err`, "GitHub 上已經有這個名稱的儲存庫了");
  expect((await fakedCalls(s, "gh_repo_name_free")).at(-1), { owner: "acme", name: "publish-me" }, "換擁有者重新檢查");
  log("換擁有者重新檢查名稱");

  await switchGhAccount(s, fake, "bob", ["octo", "bob"], ["bob"]);
  await s.wait(`${DLG} .msg`, "用 bob 建立");
  await poll(async () => (await fakedCalls(s, "gh_repo_name_free")).at(-1)?.owner === "bob", 4000, () => "選了組織之後切換帳號，名稱檢查應該改用新帳號");
  expect(await s.exec<string>(`return document.querySelector(arguments[0]).value;`, `${DLG} select`), "bob", "擁有者換成新帳號");
  log("選了組織之後切換帳號：擁有者和名稱檢查都換成新帳號");

  await s.keys("Escape");
  await s.gone(DLG);
  log("Esc 關掉");

  await fake("gh_repo_name_free", true);
  await fake("gh_create_repo", reject("NEW_REPO_TAKEN"));
  await s.click("button.tb", "推送");
  await s.wait(`${DLG} .btn.pri:not(:disabled)`, "建立並推送");
  await s.click(`${DLG} .btn.pri`, "建立並推送");
  await s.wait(`${DLG} h3`, "沒有推送");
  await s.click(`${DLG} .btn`, "回去修改");
  await s.wait(`${DLG} h3`, "這個儲存庫還沒有遠端");
  log("在 GitHub 建立失敗：列出原因，可以回去修改");

  await fake("gh_create_repo", remote);
  await s.click(`${DLG} .btn.pri`, "建立並推送");
  await s.gone(DLG);
  await s.wait(".toast", "已推送到 origin/main");
  expect(execFileSync("git", ["-C", remote, "log", "-1", "--format=%s", "main"], { encoding: "utf8" }).trim(), "main 再一筆", "推送到遠端");
  expect(r.git("remote", "get-url", "origin"), remote, "設好 origin");
  expect((await fakedCalls(s, "gh_create_repo")).at(-1)?.owner, "bob", "用目前帳號建立");
  await shot("推送完成");
  log("建立並推送：設好 origin、推上 main");
};
