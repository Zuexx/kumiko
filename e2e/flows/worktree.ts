// 工作樹：用指令面板新增（現有分支）→ 資料夾建在 .worktrees/ → git 認得 → 側欄列出、分支旁標 ⌂
import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { existsSync } from "node:fs";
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
};
