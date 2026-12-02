// 檔案右鍵：選單內容、加入忽略清單（B 對話框／A 子選單／C 小卡片）、停止追蹤、復原；已刪除的檔案開啟變灰
import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

export default async ({ s, shot, open, prefs, log }: Ctx) => {
  const r = Repo.basic("file-menu");
  r.commit("加 build.log", { "build.log": "b\n" });
  r.write("build.log", "b2\n");
  r.write("logs/debug.log", "d\n");
  r.write("logs/old/a.log", "a\n");
  const ignore = () => { const p = join(r.dir, ".gitignore"); return existsSync(p) ? readFileSync(p, "utf8") : null; };
  const tracked = () => r.git("ls-files").split("\n");
  const row = ".detail .tn";
  await open(r.dir);
  await s.click(".rows .row.wip");
  await s.wait(row, "debug.log");

  // B：對話框（預設）
  await s.rightClick(row, "debug.log");
  await s.wait(".menu", "用預設程式開啟");
  await shot("右鍵選單");
  await s.click(".menu .mi", "加入忽略清單…");
  await s.wait(".ignore-dlg .ig-opt small", "目前符合");
  await s.click(".ig-opt", "*.log");
  await s.wait(".ig-chk", "build.log");
  await shot("B 對話框");
  await s.click(".ignore-dlg button.btn.pri", "加入");
  await s.wait(".toast", "已把 *.log 加入 .gitignore");
  expect(ignore(), "*.log\n", "B 加入後的 .gitignore");
  expect(tracked().includes("build.log"), false, "build.log 停止追蹤");
  expect(existsSync(join(r.dir, "build.log")), true, "build.log 還在磁碟上");
  await s.gone(row, "debug.log");
  await shot("B 加入後");

  await s.click(".toast button", "復原");
  await s.wait(row, "debug.log");
  expect(ignore(), null, "復原後沒有 .gitignore");
  expect(tracked().includes("build.log"), true, "復原後 build.log 恢復追蹤");
  log("B：*.log 加入並停止追蹤 build.log；復原後都回來");

  // A：子選單
  await prefs({ "kumiko.fileMenuView": "A" });
  await s.click(".rows .row.wip");
  await s.rightClick(row, "debug.log");
  await s.click(".menu .mi.has-sub", "加入忽略清單");
  await s.wait(".menu.sub", "/logs/");
  await shot("A 子選單");
  await s.click(".menu.sub .mi", "*.log");
  await s.wait(".modal", "符合已追蹤的檔案");
  await shot("A 問要不要停止追蹤");
  await s.click(".modal button.btn", "只加規則");
  await s.wait(".toast", "已把 *.log 加入 .gitignore");
  expect(ignore(), "*.log\n", "A 加入後的 .gitignore");
  expect(tracked().includes("build.log"), true, "只加規則時 build.log 仍追蹤");
  log("A：只加規則，build.log 仍在版本控制裡");
  r.git("checkout", "-q", "--", ".");
  r.git("clean", "-qfX");

  // C：小卡片
  r.write(".gitignore", "");
  r.write("logs/debug.log", "d\n");
  await prefs({ "kumiko.fileMenuView": "C" });
  await s.click(".rows .row.wip");
  await s.rightClick(row, "debug.log");
  await s.click(".menu .mi", "加入忽略清單…");
  await s.click(".ig-card .pill:nth-child(3)", "/logs/");
  await s.wait(".ig-card .hit", "符合 2 個");
  await shot("C 小卡片");
  await s.click(".ig-card button.btn.pri", "加入");
  await s.wait(".toast", "已把 /logs/ 加入 .gitignore");
  expect(ignore(), "/logs/\n", "C 加入後的 .gitignore");

  // 已刪除的檔案：開啟變灰
  rmSync(join(r.dir, "src/app.ts"));
  await s.wait(".detail .tn .st-D");
  await s.rightClick(".detail .tn", "app.ts");
  await s.wait(".menu .mi.off", "檔案已刪除");
  await shot("已刪除的檔案");
};
