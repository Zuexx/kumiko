import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

const has = (r: Repo, b: string) => r.git("branch", "--list", b).trim() !== "";

export default async ({ s, shot, open, log, untilGit }: Ctx) => {
  const r = Repo.basic("multi-delete");
  r.git("branch", "old-a");
  r.git("branch", "old-b");
  await open(r.dir);
  await s.wait(".rows .msg", "main 再一筆");

  await s.keys("Control", "p");
  await s.type(".search input", ">整理分支");
  await s.keys("Enter");
  await s.wait(".modal h3", "整理分支");
  await s.wait(".bd-row .nm", "old-a");
  expect(!!(await s.find(".bd-row .nm", "feature")), false, "預設只列已合併的，feature 沒合併不在裡面");
  await shot("整理分支視窗");

  await s.click(".bd-row.head input");
  await s.click(".modal .btn.danger");
  await s.wait(".modal h3", "刪除 2 個分支");
  await shot("刪除確認");
  await s.click(".modal .btn.danger");
  await s.gone(".modal");
  await s.gone(".side .it[data-branch='old-a']");
  await s.gone(".side .it[data-branch='old-b']");
  expect(has(r, "old-a") || has(r, "old-b"), false, "兩個分支都刪了");
  expect(has(r, "feature"), true, "feature 還在");
  log("整理分支：勾選已合併的兩個，確認後刪除，沒合併的 feature 還在");

  await s.wait("button.tb:not(:disabled)", "復原");
  await s.keys("Control", "z");
  await untilGit(() => has(r, "old-a") && has(r, "old-b"), { css: ".side .it[data-branch='old-b']" }, "一次復原就把兩個分支都放回來");
  await s.wait(".side .it[data-branch='old-a']");
  expect(has(r, "old-a") && has(r, "old-b"), true, "一次復原就把兩個分支都放回來");
  log("復原：一步把兩個分支都重建");
  await shot("復原後");
};
