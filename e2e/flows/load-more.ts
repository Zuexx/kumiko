// 提交超過 5000 筆：欄位標題顯示已載入／總筆數，捲到底自動載入下一批，搜尋時可以搜尋全部歷史，全部載完最底下標出最早的提交
import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { execFileSync } from "node:child_process";

const TOTAL = 12345;
const msg = (i: number) => `提交 ${String(i).padStart(5, "0")}`;

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.init("load-more");
  // 用 fast-import 一次建一萬多筆，比逐筆 commit 快很多
  const t0 = 1_700_000_000;
  let stream = "";
  for (let i = 1; i <= TOTAL; i++) {
    const m = Buffer.byteLength(msg(i));
    stream += `commit refs/heads/main\ncommitter Kumiko Test <test@kumiko.invalid> ${t0 + i * 60} +0800\ndata ${m}\n${msg(i)}\n`;
    stream += `M 644 inline n.txt\ndata ${String(i).length + 1}\n${i}\n\n`;
  }
  execFileSync("git", ["fast-import", "--quiet"], { cwd: r.dir, input: stream });
  r.git("reset", "-q", "--hard", "main");
  expect(r.git("rev-list", "--count", "main"), String(TOTAL), "練習倉庫筆數");

  await open(r.dir);
  await s.wait(".colhead .load-count", "已載入 5,000 / 12,345 筆", 20000);
  await s.wait(".colhead .load-count a", "全部載入");
  log("開啟時只載入 5000 筆，標題顯示總數");
  await shot("開啟");

  // 捲到底：自動載下一批
  await s.exec(`const el = document.querySelector(".scroller"); el.scrollTop = el.scrollHeight;`);
  await s.wait(".colhead .load-count", "已載入 10,000 / 12,345 筆", 20000);
  log("捲到底自動多載 5000 筆");
  await shot("捲到底載入更多");

  // 搜尋最早的提交：還沒載入，提示搜尋全部歷史
  await s.type(".search input", msg(3));
  await s.wait(".load-hint", "已載入的 10,000 筆裡找到 0 筆");
  await shot("搜尋只找已載入的");
  await s.click(".load-hint button", "搜尋全部歷史");
  await s.wait(".colhead .load-count", "共 12,345 筆", 20000);
  await s.wait(".search .count", "1 筆");
  await s.gone(".load-hint");
  log("搜尋全部歷史：全部載入後找到最早的提交");
  await shot("搜尋全部歷史");

  await s.exec(`const el = document.querySelector(".scroller"); el.scrollTop = el.scrollHeight;`);
  await s.wait(".load-tail", "這是最早的提交 · 共 12,345 筆");
  log("全部載完，最底下標出最早的提交");
  await shot("最早的提交");
};
