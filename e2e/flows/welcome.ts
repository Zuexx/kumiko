import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { sleep } from "../driver.ts";

const NAMES = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta"];

export default async ({ s, shot, log }: Ctx) => {
  const repos = NAMES.map((n, i) => {
    const r = Repo.init(`welcome-${n}`);
    r.commit(`${n} 的提交`, { "a.txt": `${i}\n` });
    if (n === "beta") r.write("a.txt", "dirty\n");
    return { root: r.dir, name: n, openedAt: Date.now() - i * 60000 };
  });
  await s.exec(`localStorage.clear();
    localStorage.setItem("kumiko.lang", "zh");
    localStorage.setItem("kumiko.recent", JSON.stringify(arguments[0]));
    localStorage.setItem("kumiko.tabs", "[]");
    location.reload();`, repos);
  await sleep(500);
  await s.wait(".welcome .recent .r");

  await s.wait(".recent .r .l2", "zeta 的提交");
  await s.wait(".recent .r .rc", "1 個變更");
  await s.wait(".recent .r .rb", "main");
  log("最近開啟：每個儲存庫各自讀出分支、變更數、最後一筆提交");

  const cur = () => s.text(".recent .r.cur b");
  await s.hover(".recent .r", "alpha");
  await s.wait(".recent .r.cur b", "alpha");
  await s.exec("document.querySelector('.welcome .acts .btn.pri').focus();");
  await s.keys("ArrowDown");
  await s.keys("ArrowDown");
  expect(await cur(), "gamma", "方向鍵往下兩格");
  for (let i = 0; i < 3; i++) await s.keys("ArrowDown");
  await sleep(300);
  expect(await cur(), "zeta", "滑鼠停在列表上、方向鍵讓列表捲動：滑鼠沒動就不搶走選取");
  await s.type(".rfilter input", "eta");
  await s.gone(".recent .r", "alpha");
  expect(await s.exec<number>("return document.querySelectorAll('.recent .r').length;"), 2, "篩選 eta：beta、zeta（也比對路徑，所以不能用 Windows 暫存路徑 AppData 裡有的字）");
  await s.wait(".recent .r.cur b", "beta");
  await s.exec("document.querySelector('.welcome .acts .btn.pri').focus();");
  await s.keys("ArrowDown");
  expect(await cur(), "zeta", "篩選後方向鍵");
  await s.type(".rfilter input", "");
  await s.wait(".recent .r", "alpha");
  await s.wait(".recent .r.cur b", "alpha");
  await shot("歡迎頁篩選");
  log("篩選：改字後游標回到第一個，方向鍵在篩選結果裡移動");

  await s.click(".welcome-settings .tb", "設定");
  await s.wait(".settings-nav a.on", "外觀");
  await s.keys("Escape");
  await s.gone(".settings");
  await s.wait(".welcome");
  log("設定頁：Esc 回到歡迎頁");

  await s.click(".rmsg .btn", "到設定");
  await s.wait(".settings-body");
  await sleep(300);
  const acct = await s.exec<{ top: number; head: number }>(`const b = document.querySelector('.settings-body');
    const h = [...b.querySelectorAll('.settings-sec > h2')].find((x) => x.textContent === '帳號');
    return { top: b.scrollTop, head: h.getBoundingClientRect().top - b.getBoundingClientRect().top };`);
  if (acct.top <= 0 || acct.head < 0 || acct.head > 300) throw new Error(`開設定到帳號應該捲到帳號段落，實際 ${JSON.stringify(acct)}`);
  await shot("設定頁帳號段落");
  await s.click(".settings-back");
  await s.gone(".settings");
  await s.click(".welcome-settings .tb", "設定");
  await s.wait(".settings-nav a.on", "外觀");
  expect(await s.exec<number>("return document.querySelector('.settings-body').scrollTop;"), 0, "從設定鈕開：在最上面");
  await s.click(".settings-back");
  await s.gone(".settings");
  log("設定頁：從「到設定」開時捲到帳號段落，一般開啟在最上面");

  await s.click(".recent .r", "gamma");
  await s.wait(".rows .row", "gamma 的提交");
  log("點最近開啟的儲存庫會打開它");
};
