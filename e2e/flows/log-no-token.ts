import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../harness.ts";
import { ROOT } from "../repo.ts";
import { expect } from "../expect.ts";
import { ghUser, openAccounts, remoteRepo, welcome } from "../fakes.ts";

const readLogs = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir).filter((f) => f.endsWith(".log")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n")
    : "";

export default async ({ s, home, fake, reset, log, skip, untilGit }: Ctx) => {
  if (home === null) return skip("只有瀏覽器模式能讀 bridge 的 log");
  const logs = join(home, "logs");
  const id = `${Date.now()}${Math.random().toString(36).slice(2)}`;
  const token = `ghp_FAKE${id}`;

  await fake("gh_accounts", ghUser("octo"));
  await fake("accounts_list", []);
  await reset();
  await openAccounts(s);
  await s.click(".accts .svc .btn.pri", "連接");
  await s.type(".accts .form .pre input", "fabrikam");
  await s.type(".accts .form input[type=password]", token);
  await s.click(".accts .form .btn.pri", "連接");
  await s.wait(".accts .form .msg.bad");
  log("Azure DevOps PAT：表單送出到 account_connect（瀏覽器模式不執行，鑰匙圈只在真 app）");

  const cloneRoot = join(ROOT, "log-no-token-dest");
  rmSync(cloneRoot, { recursive: true, force: true });
  await fake("remote_repos", { repos: [remoteRepo("octo", "gamma", `https://x-access-token:${token}@127.0.0.1:9/octo/gamma.git`)], errors: [], login: "octo" });
  await welcome(s, { "kumiko.cloneRoot": cloneRoot });
  await s.click(".remote .r", "gamma");
  await s.click(".clone-dlg .btn.pri", "下載並開啟");
  await s.wait(".clone-dlg .msg.err");
  log("網址帶權杖的 clone_repo：真的跑進 Rust，連不上而失敗");

  const done = `log-no-token-done-${id}`;
  await s.exec(`Promise.reject(new Error(arguments[0]));`, done);
  await untilGit(() => readLogs(logs).includes(done), { css: ".welcome" }, "流程最後丟的 Promise 拒絕要寫進 bridge 的 log，之前的都寫完了");
  const text = readLogs(logs);
  expect(text.includes(token), false, `bridge 的 log 不能有權杖，找到的那幾行：\n${text.split("\n").filter((l) => l.includes(token)).join("\n")}`);
  log("bridge 的 log 裡沒有假權杖");
};
