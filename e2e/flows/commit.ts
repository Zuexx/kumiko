// 改檔 → 看到進行中的變更 → 全部暫存 → 打摘要 → 提交，最後用 git 確認
import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.basic("commit");
  r.write("README.md", "# 練習\n\n說明\n\n新的一行\n");
  r.write("notes.txt", "新檔案\n");
  await open(r.dir);

  await s.click(".rows .row.wip");
  await s.wait(".commitbox");
  await shot("進行中的變更");

  await s.click("button.btn", "全部暫存");
  await s.wait(".commitbox button.btn.pri", "提交到 main");
  log("全部暫存後按鈕變成「提交到 main」");
  expect(r.git("diff", "--cached", "--name-only").split("\n").sort(), ["README.md", "notes.txt"], "暫存區");
  await shot("全部暫存");

  await s.type(".commitbox input[placeholder^='摘要']", "e2e 提交");
  await s.click(".commitbox button.btn.pri");
  await s.wait(".rows .msg", "e2e 提交");
  expect(r.git("log", "-1", "--format=%s"), "e2e 提交", "最新提交摘要");
  expect(r.git("status", "--porcelain"), "", "工作目錄");
  log("提交成功，工作目錄乾淨");
  await shot("提交後");
};
