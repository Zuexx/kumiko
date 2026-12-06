import { join } from "node:path";
import type { Ctx } from "../harness.ts";
import { Repo, ROOT } from "../repo.ts";
import { expect } from "../expect.ts";
import { sleep } from "../driver.ts";
import { bare, ghUsers } from "../fakes.ts";

export default async ({ s, shot, open, fake, log }: Ctx) => {
  const r = Repo.basic("account-chip");
  const remote = bare(join(ROOT, "account-chip-remote.git"));
  await fake("gh_accounts", ghUsers("octo", ["octo", "bob"]));
  await fake("forge_repo", { kind: "ghAuth", login: "octo" });
  await fake("origin_is_github", false);
  await open(r.dir);
  await s.wait(".rows .msg", "main 再一筆");
  await sleep(1000);
  expect(await s.find(".acct-chip"), null, "origin 不是 GitHub：沒有帳號標籤");

  await fake("origin_is_github", true);
  r.git("remote", "add", "origin", remote);
  r.git("push", "-q", "-u", "origin", "main");
  await s.wait(".acct-chip .login", "octo");
  log("加了 GitHub 的 origin：工具列出現帳號標籤");
  await shot("帳號標籤");

  await fake("origin_is_github", false);
  r.git("remote", "remove", "origin");
  await s.gone(".acct-chip");
  log("拿掉 origin：帳號標籤消失");

  r.git("remote", "add", "origin", remote);
  r.git("push", "-q", "-u", "origin", "main");
  await s.wait(".side h4", "遠端 · origin");
  await sleep(1500);
  expect(await s.find(".acct-chip"), null, "origin 是 SSH、權杖失效：沒有帳號標籤");
  await fake("origin_is_github", true);
  await s.keys("F5");
  await s.wait(".toast", "已擷取所有遠端");
  await s.wait(".acct-chip .login", "octo");
  log("origin 改成 HTTPS（遠端名稱和 forge 結果都不變）：擷取後帳號標籤出現");
};
