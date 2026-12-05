import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.basic("worktree");
  await open(r.dir);
  await s.wait(".rows .msg", "main 再一筆");

  await s.keys("Control", "p");
  await s.type(".search input", ">新增工作樹");
  await s.keys("Enter");
  await s.wait(".modal h3", "新增工作樹");
  await shot("新增工作樹");
  await s.click(".modal .btn.pri");
  await s.wait(".side .it.wt", "feature");
  const dir = join(r.dir, ".worktrees", "feature");
  expect(existsSync(dir), true, "資料夾建在 .worktrees/feature");
  expect(r.git("worktree", "list").includes("feature"), true, "git 看得到這個工作樹");
  await s.wait(".side .it[data-branch='feature'] .wtm");
  log("新增工作樹：feature 的資料夾建好，側欄列出，分支旁標 ⌂");
  await shot("側欄");

  writeFileSync(join(dir, "draft.txt"), "草稿\n");
  await s.keys("Control", "1");
  await s.wait(".page:not(.hidden) .rows .msg", "main 再一筆");
  await s.rightClick(".page:not(.hidden) .side .it.wt", "feature");
  await s.click(".menu *", "移除工作樹…");
  await s.wait(".modal h3", "移除工作樹 feature？");
  await s.wait(".modal .wt-warn", "draft.txt");
  await s.wait(".modal .btn.danger", "丟掉變更並移除");
  await shot("移除確認有未提交變更");
  await s.keys("Escape");
  await s.gone(".modal");
  expect(existsSync(dir), true, "Esc 取消後資料夾還在");
  log("移除工作樹：列出未提交的 draft.txt，Esc 取消");

  await s.rightClick(".page:not(.hidden) .side .it.wt", "feature");
  await s.click(".menu *", "移除工作樹…");
  await s.click(".modal .btn.danger", "丟掉變更並移除");
  await s.gone(".page:not(.hidden) .side .it.wt", "feature");
  expect(existsSync(dir), false, "移除後資料夾不在");
  expect(r.git("worktree", "list").includes("feature"), false, "git 也不認得了");
  log("丟掉變更並移除：資料夾刪掉，分支留著");
  expect(r.git("branch", "--list", "feature"), "feature", "分支留著");
};
