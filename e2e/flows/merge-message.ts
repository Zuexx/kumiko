// 拖放合併時改合併提交的訊息：預填 git 預設 → 改字 → 合併 → 用 git 確認；快轉時不顯示訊息框
import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.basic("merge-message");
  r.git("branch", "old", "HEAD~1");
  await open(r.dir);
  await s.wait(".rows .msg", "feature 二");

  // 快轉：沒有合併提交，不用訊息
  await s.drag(".side .it[data-branch='main']", ".side .it[data-branch='old']");
  await s.wait(".mconfirm");
  expect(!!(await s.find(".mconfirm .mmsg")), false, "快轉不顯示訊息框");
  await s.click(".mconfirm label.mopt");
  await s.wait(".mconfirm .mmsg textarea");
  log("勾「仍產生一筆合併提交」後出現訊息框");
  await s.click(".mconfirm .btn", "取消");
  await s.gone(".mconfirm");

  await s.drag(".side .it[data-branch='feature']", ".side .it[data-branch='main']");
  await s.wait(".mconfirm .mmsg textarea");
  const pre = await s.exec<string>(`return document.querySelector(".mconfirm .mmsg textarea").value;`);
  expect(pre, "Merge branch 'feature'", "預填 git 預設訊息");
  await shot("預填訊息");
  await s.type(".mconfirm .mmsg textarea", "合併 feature：加入新功能");
  await s.wait(".mconfirm .mmsg a", "還原成預設");
  await shot("改過訊息");
  await s.click(".mconfirm .btn.pri");
  await s.wait(".rows .msg", "合併 feature：加入新功能");
  expect(r.git("log", "-1", "--format=%s"), "合併 feature：加入新功能", "合併提交訊息");
  expect(r.git("log", "-1", "--format=%P").split(" ").length, 2, "是合併提交");
  log("合併提交用了改過的訊息");
  await shot("合併後");
};
