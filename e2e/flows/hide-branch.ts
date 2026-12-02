// 側欄眼睛：藏起分支 → 提交圖不畫它獨有的提交 → 重新載入還記得 → 再按一次顯示；整組的眼睛不藏目前分支
import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

export default async ({ s, shot, open, prefs, log }: Ctx) => {
  const r = Repo.basic("hide-branch");
  await open(r.dir);
  await s.wait(".rows .msg", "feature 二");
  await shot("開啟");

  const row = ".side .it[data-branch='feature']";
  await s.hover(row);
  await shot("滑過出現眼睛");
  await s.click(row + " .eye");
  await s.gone(".rows .msg", "feature 二");
  await s.wait(row + ".hid .eye.off");
  expect(!!(await s.find(".rows .msg", "main 再一筆")), true, "main 的提交還在");
  log("藏起 feature：它的兩筆提交不見了");
  await shot("藏起 feature");

  await prefs({});
  await s.wait(".rows .msg", "main 再一筆");
  await s.wait(row + ".hid");
  expect(!!(await s.find(".rows .msg", "feature 二")), false, "重新載入後還是藏著");
  log("重新載入後還記得");

  await s.click(row + " .eye");
  await s.wait(".rows .msg", "feature 二");
  expect(!!(await s.find(row + ".hid")), false, "顯示回來");
  log("再按一次顯示回來");

  await s.hover(".side h4", "本機");
  await s.click(".side h4 .eye");
  await s.gone(".rows .msg", "feature 二");
  await s.wait(".rows .msg", "main 再一筆");
  expect(!!(await s.find(".side .it[data-branch='main'] .eye")), false, "目前分支沒有眼睛");
  log("整組藏起：目前分支照常顯示");
  await shot("整組藏起");
  await s.click(".side h4 .eye");
  await s.wait(".rows .msg", "feature 二");
};
