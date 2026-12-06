import { join } from "node:path";
import type { Ctx } from "../harness.ts";
import { Repo, ROOT } from "../repo.ts";
import { expect } from "../expect.ts";
import { adoAccount, fakedCalls, ghUser, reject, remoteRepo, welcome } from "../fakes.ts";

export default async ({ s, shot, fake, log }: Ctx) => {
  const local = Repo.basic("remote-beta");
  const cloneRoot = join(ROOT, "remote-clones");
  const gh = { repos: [
    remoteRepo("octo", "alpha", "https://example.invalid/alpha.git", { description: "第一個", language: "TypeScript", private: true }),
    remoteRepo("octo", "beta", "https://example.invalid/beta.git", { localPath: local.dir }),
  ], errors: [], login: "octo" };
  const ado = { repos: [
    remoteRepo("contoso", "web", "https://example.invalid/web.git", { service: "ado", key: "ado:contoso/web", group: "ado", project: "Web" }),
  ], errors: [{ org: "fabrikam", code: "ADO_AUTH" }], login: null };

  await fake("gh_accounts", ghUser("octo"));
  await fake("accounts_list", []);
  await fake("remote_repos", gh);
  await welcome(s, { "kumiko.cloneRoot": cloneRoot });
  await s.wait(".remote .r b", "alpha");
  await s.wait(".remote .rhead h4", "GitHub");
  const first = (await fakedCalls(s, "remote_repos")).at(-1);
  expect([first?.service, first?.cloneRoot], ["github", cloneRoot], "用 GitHub 和下載位置讀清單");
  await shot("GitHub 清單");
  log("只連 GitHub：標題是 GitHub，讀出清單（已在電腦上的標出來）");

  await fake("accounts_list", [adoAccount("contoso", "Ann")]);
  await fake("remote_repos", ado);
  await s.click(".welcome-settings .tb", "設定");
  await s.click(".settings-back");
  await s.gone(".settings");
  await s.wait(".remote .rseg button", "Azure DevOps");
  log("關掉設定後重新讀帳號：多連了 Azure DevOps 就出現切換");

  await s.click(".remote .rseg button", "Azure DevOps");
  await s.wait(".remote .r b", "web");
  await s.wait(".remote .rerr", "Azure DevOps 權杖失效");
  expect((await fakedCalls(s, "remote_repos")).at(-1)?.service, "ado", "切到 Azure DevOps 用 ado 讀");
  expect(await s.exec<string>(`return localStorage.getItem("kumiko.remoteService");`), "ado", "記住選的服務");
  await shot("Azure DevOps 清單");
  log("切到 Azure DevOps：讀 ado 清單，讀不到的組織列出原因");

  await fake("remote_repos", reject("NETWORK_DOWN"));
  await s.click(".remote .rseg button", "GitHub");
  await s.wait(".remote .rmsg", "NETWORK_DOWN");
  await shot("讀取失敗");
  await fake("remote_repos", gh);
  await s.click(".remote .rmsg .btn", "重試");
  await s.wait(".remote .r b", "alpha");
  log("讀取失敗顯示原因，按重試重新讀");

  await s.type(".remote .rfilter input", "alp");
  await s.gone(".remote .r b", "beta");
  await s.wait(".remote .r b", "alpha");
  await s.type(".remote .rfilter input", "zzz");
  await s.wait(".remote .empty", "沒有符合的儲存庫");
  await s.type(".remote .rfilter input", "");
  await s.wait(".remote .r b", "beta");
  log("篩選");

  await s.click(".remote .r", "beta");
  await s.wait(".rows .row", "main 再一筆");
  log("已在電腦上的儲存庫直接開啟");
};
