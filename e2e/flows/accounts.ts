import type { Ctx } from "../harness.ts";
import { expect } from "../expect.ts";
import { poll } from "../driver.ts";
import { adoAccount, fakedCalls, ghUser, HOLD, reject } from "../fakes.ts";

const CODE = { flow: "flow-1", userCode: "ABCD-1234", verificationUri: "https://github.com/login/device", expiresIn: 900 };

const openAccounts = async (s: Ctx["s"]) => {
  await s.click(".welcome-settings .tb", "設定");
  await s.click(".settings-nav a", "帳號");
  let last = -1;
  await poll(async () => {
    const top = await s.exec<number>(`return document.querySelector(".settings-body").scrollTop;`);
    const settled = top > 0 && top === last;
    last = top;
    return settled;
  }, 5000, () => "設定頁應該捲到帳號段落並停住");
  await s.wait(".accts .svc-hd b", "GitHub");
};

export default async ({ s, shot, reset, fake, log }: Ctx) => {
  await fake("gh_accounts", ghUser("octo", ["octo"]));
  await fake("accounts_list", [adoAccount("contoso", "Ann")]);
  await reset();
  await openAccounts(s);
  await s.wait(".accts .acct .mono", "octo");
  await s.wait(".accts .acct .mono", "contoso");
  await shot("帳號");
  log("帳號段落：GitHub 帳號和 Azure DevOps 組織都讀出來");

  await s.click(".accts .svc .btn", "＋ 再連一個組織");
  await s.type(".accts .form .pre input", "fabrikam");
  await s.type(".accts .form input[type=password]", "secret");
  await s.click(".accts .form .btn.pri", "連接");
  await s.wait(".accts .form .msg.bad");
  log("連接失敗（瀏覽器模式不執行 account_connect）：表單留著、顯示錯誤");
  await fake("account_connect", adoAccount("fabrikam", "Bob"));
  await fake("accounts_list", [adoAccount("contoso", "Ann"), adoAccount("fabrikam", "Bob")]);
  await s.click(".accts .form .btn.pri", "連接");
  await s.gone(".accts .form .pre");
  await s.wait(".accts .acct .mono", "fabrikam");
  expect((await fakedCalls(s, "account_connect")).at(-1), { org: "fabrikam", token: "secret", expires: null }, "連接的參數");
  log("連接成功：表單關掉、清單重新讀取");

  await fake("gh_login_start", CODE);
  await fake("gh_login_wait", HOLD);
  await fake("gh_login_cancel", null);
  await s.click(".accts .svc .btn", "＋ 再加一個帳號");
  await s.click(".accts .acct.add .btn.pri", "Kumiko 登入");
  await s.wait(".accts .code-row .code", "ABCD-1234");
  expect(await s.exec<string[]>(`return window.__e2eOpened;`), [CODE.verificationUri], "打開裝置登入頁");
  await s.click(".accts .code-row .btn", "複製");
  await s.wait(".accts .code-row .btn", "已複製");
  expect(await s.exec<string>(`return navigator.clipboard.readText();`), "ABCD-1234", "剪貼簿是代碼");
  await shot("登入代碼");
  await poll(async () => (await s.text(".accts .code-row .btn")) === "複製", 4000, () => "「已複製」過一下應該變回「複製」");
  log("GitHub 登入：顯示代碼、打開瀏覽器；複製後按鈕變「已複製」再變回來");

  await s.click(".settings-back");
  await s.gone(".settings");
  expect(await fakedCalls(s, "gh_login_cancel"), [{ flow: "flow-1" }], "離開設定時取消等待中的登入");
  log("登入等待中離開設定頁：取消這次登入");

  await fake("gh_login_wait", reject("GH_DEVICE_EXPIRED"));
  await openAccounts(s);
  await s.click(".accts .svc .btn", "＋ 再加一個帳號");
  await s.click(".accts .acct.add .btn.pri", "Kumiko 登入");
  await s.wait(".accts .form .msg.bad", "代碼過期了");
  await s.click(".accts .form .btn", "取消");
  await s.gone(".accts .form .msg.bad");
  await s.click(".settings-back");
  await s.gone(".settings");
  expect(await fakedCalls(s, "gh_login_cancel"), [{ flow: "flow-1" }], "代碼過期後不用再取消");
  log("代碼過期：顯示過期，取消後離開設定不再呼叫取消");
};
