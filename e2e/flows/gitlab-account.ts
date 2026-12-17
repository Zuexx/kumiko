import type { Ctx } from "../harness.ts";
import { expect } from "../expect.ts";
import { adoAccount, fakedCalls, ghUser, gitlabAccount, openAccounts, reject } from "../fakes.ts";

const CARD = "[data-testid=gitlab-card]";
const HOST = `${CARD} .form .fld input:not([type=password])`;

export default async ({ s, shot, reset, fake, log }: Ctx) => {
  await fake("gh_accounts", ghUser("octo"));
  await fake("accounts_list", [adoAccount("contoso", "Ann")]);
  await reset();
  await openAccounts(s);
  await s.wait(`${CARD} .svc-hd b`, "GitLab");
  await s.wait(`${CARD} .tag.off`, "未連接");
  expect(await s.exec<number>(`return [...document.querySelectorAll(".accts .svc-hd b")].filter((b) => b.textContent === "Bitbucket").length;`), 0, "沒有 Bitbucket 卡片");
  expect(await s.exec<number>(`return document.querySelectorAll("${CARD} .acct").length;`), 0, "Azure DevOps 的組織不會出現在 GitLab 卡片");
  log("GitLab 卡片：未連接；Azure DevOps 組織只在自己的卡片，Bitbucket 卡片拿掉了");

  await s.click(`${CARD} .btn.pri`, "連接");
  expect(await s.exec<string>(`return document.querySelector(arguments[0]).value;`, HOST), "https://gitlab.com", "主機網址預設 gitlab.com");
  await s.type(HOST, "http://gitlab.acme.com");
  await s.type(`${CARD} .form input[type=password]`, "glpat-secret");
  await s.wait(`${CARD} .form .msg.bad`, "主機網址要用 https:// 開頭，例如 https://gitlab.example.com");
  expect(await s.exec<boolean>(`return document.querySelector("${CARD} .form .btn.pri").disabled;`), true, "http 主機不能按連接");
  log("主機網址不是 https：直接說明，連接按鈕不能按");

  await s.type(HOST, "https://GitLab.Acme.com/");
  await s.click(`${CARD} .form summary`, "進階");
  await s.type(`${CARD} .form details input`, "gitlab-work, ssh.gitlab.acme.com");
  await shot("GitLab 連接表單");

  for (const [code, text] of [
    ["GL_AUTH", "GitLab 權杖錯誤或已過期，請換一組新的"],
    ["GL_SCOPE", "權杖沒有勾 api 權限（只勾 read_api 不能留言和合併），請產生一組勾了 api 的權杖"],
    ["GL_UNREACHABLE", "連不上 GitLab 主機（VPN 有開嗎？）"],
    ["GL_NOT_GITLAB", "這個網址看起來不是 GitLab，請確認主機網址"],
  ]) {
    await fake("gitlab_connect", reject(code));
    await s.click(`${CARD} .form .btn.pri`, "連接");
    await s.wait(`${CARD} .form .msg.bad`, text);
  }
  await shot("GitLab 連不上");
  log("連接失敗：權杖錯、沒勾 api、連不上（提 VPN）、不是 GitLab，都用白話留在表單上");

  const acme = gitlabAccount("https://gitlab.acme.com", "alice", ["gitlab-work", "ssh.gitlab.acme.com"]);
  await fake("gitlab_connect", acme);
  await fake("accounts_list", [adoAccount("contoso", "Ann"), acme]);
  await s.click(`${CARD} .form .btn.pri`, "連接");
  await s.gone(`${CARD} .form`);
  await s.wait(`${CARD} .acct .mono`, "gitlab.acme.com");
  await s.wait(`${CARD} .acct .tag.ok`, "已連接");
  await s.wait(`${CARD} .acct .sub`, "2027/10/12 到期");
  expect((await fakedCalls(s, "gitlab_connect")).at(-1),
    { host: "https://gitlab.acme.com", token: "glpat-secret", aliases: ["gitlab-work", "ssh.gitlab.acme.com"], replace: false }, "連接的參數");
  await shot("GitLab 已連接");
  log("連接成功：主機正規化成 https://gitlab.acme.com，其他主機名稱一起送出，到期日從帳號讀");

  await s.click(`${CARD} .svc-hd .btn`, "＋ 再連一台主機");
  await s.type(HOST, "https://gitlab.acme.com");
  await s.type(`${CARD} .form input[type=password]`, "another");
  await s.wait(`${CARD} .form .msg.bad`, "這台主機已經連接，要換帳號請按換權杖");
  expect(await s.exec<boolean>(`return document.querySelector("${CARD} .form .btn.pri").disabled;`), true, "同一台主機不能再連");
  await s.click(`${CARD} .form .btn`, "取消");
  log("同一台主機再連一次：提示改按換權杖");

  await fake("gitlab_connect", gitlabAccount("https://gitlab.acme.com", "bob"));
  await fake("accounts_list", [adoAccount("contoso", "Ann"), gitlabAccount("https://gitlab.acme.com", "bob")]);
  await s.click(`${CARD} .acct .btn`, "換權杖");
  expect(await s.exec<boolean>(`return document.querySelector(arguments[0]).disabled;`, HOST), true, "換權杖時主機鎖住");
  await s.type(`${CARD} .form input[type=password]`, "glpat-bob");
  await s.click(`${CARD} .form .btn.pri`, "連接");
  await s.wait(`${CARD} .acct .sub`, "bob · ");
  expect((await fakedCalls(s, "gitlab_connect")).at(-1),
    { host: "https://gitlab.acme.com", token: "glpat-bob", aliases: ["gitlab-work", "ssh.gitlab.acme.com"], replace: true }, "換權杖帶 replace");
  log("換權杖：主機鎖住，換成別的使用者也可以");

  await fake("account_remove", null);
  await fake("accounts_list", [adoAccount("contoso", "Ann")]);
  await s.click(`${CARD} .acct .btn.danger`, "移除");
  await s.wait(".modal h3", "移除 GitLab 主機 gitlab.acme.com？");
  await s.click(".modal .btn.danger", "移除");
  await s.wait(`${CARD} .tag.off`, "未連接");
  expect((await fakedCalls(s, "account_remove")).at(-1), { service: "gitlab", org: "https://gitlab.acme.com" }, "移除帶服務");
  await s.wait(".accts .acct .mono", "contoso");
  log("移除：確認後才刪，只刪 GitLab 這台，Azure DevOps 組織還在");

  await fake("accounts_list", [{ ...gitlabAccount("https://gitlab.acme.com", "alice"), invalid: true }]);
  await reset();
  await openAccounts(s);
  await s.wait(`${CARD} .acct .tag.bad`, "已失效");
  await s.wait(`${CARD} .acct .sub`, "GitLab 不接受這個權杖，請換權杖");
  await shot("GitLab 權杖已失效");
  log("權杖被 GitLab 拒絕（401）：帳號標成已失效，提示換權杖");
};
