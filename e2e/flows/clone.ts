import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../harness.ts";
import { Repo, ROOT } from "../repo.ts";
import { expect } from "../expect.ts";
import { sleep } from "../driver.ts";
import { emit, fakedCalls, ghUser, HOLD, remoteRepo, welcome } from "../fakes.ts";

export default async ({ s, shot, fake, log }: Ctx) => {
  const src = Repo.basic("clone-src");
  const cloneRoot = join(ROOT, "clone-dest");
  rmSync(cloneRoot, { recursive: true, force: true });
  const dest = join(cloneRoot, "octo", "gamma");
  mkdirSync(join(cloneRoot, "octo"), { recursive: true });

  await fake("gh_accounts", ghUser("octo"));
  await fake("accounts_list", []);
  await fake("remote_repos", { repos: [remoteRepo("octo", "gamma", src.dir)], errors: [], login: "octo" });
  await welcome(s, { "kumiko.cloneRoot": cloneRoot });

  await s.click(".remote .r", "gamma");
  await s.wait(".clone-dlg .path .in", "gamma");
  expect(await s.exec<string>(`return document.querySelector(".clone-dlg .path .in").title;`), dest, "預設放在下載位置/擁有者/名稱");
  await shot("下載對話框");
  await s.keys("Escape");
  await s.gone(".clone-dlg");
  log("點遠端儲存庫打開下載對話框，Esc 關掉");

  await fake("clone_repo", HOLD);
  await fake("clone_cancel", null);
  await s.click(".remote .r", "gamma");
  await s.click(".clone-dlg .btn.pri", "下載並開啟");
  await s.wait(".clone-dlg .sub", "正在下載…");
  const job = String((await fakedCalls(s, "clone_repo"))[0].job);
  await emit(s, "clone-progress", { job, phase: "receiving", percent: 50 });
  await s.wait(".clone-dlg .pct", "43%");
  await emit(s, "clone-progress", { job: "other", phase: "resolving", percent: 100 });
  await sleep(200);
  expect(await s.text(".clone-dlg .pct"), "43%", "別的下載的進度不算");
  await emit(s, "clone-progress", { job, phase: "resolving", percent: 40 });
  await s.wait(".clone-dlg .pct", "91%");
  await shot("下載中");
  log("下載進度只看這次的 job：接收 50% → 43%，解析 40% → 91%");

  await s.keys("Escape");
  await s.gone(".clone-dlg");
  expect(await fakedCalls(s, "clone_cancel"), [{ job }], "下載中關掉對話框會取消下載");
  log("下載中按 Esc：關掉並取消這次下載");

  await fake("clone_repo", undefined);
  await s.click(".remote .r", "gamma");
  await s.click(".clone-dlg .btn.pri", "下載並開啟");
  await s.wait(".clone-dlg .msg.err", "只接受 https 網址");
  await s.wait(".clone-dlg .btn.pri:not(:disabled)", "下載並開啟");
  await shot("下載失敗");
  log("後端拒絕（本機路徑不是 https）：顯示原因，可以再按一次");

  execFileSync("git", ["clone", "-q", src.dir, dest]);
  await fake("clone_repo", dest);
  await s.click(".clone-dlg .btn.pri", "下載並開啟");
  await s.wait(".rows .row", "main 再一筆");
  await s.wait(".toast", "已下載並開啟 gamma");
  expect((await fakedCalls(s, "clone_repo")).at(-1)?.dest, dest, "下載到預設位置");
  log("下載完成：開啟下載的儲存庫並提示");
};
