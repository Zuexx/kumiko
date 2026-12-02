// 整理提交：工具列打開 → 勾兩筆合併 → 套用 → 復原回到原樣；最後看 B、C 版面
import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

export default async ({ s, shot, open, prefs, log }: Ctx) => {
  const r = Repo.basic("organize");
  r.git("switch", "-q", "feature");
  r.commit("feature 三", { "src/feat.ts": "export const f = 3;\n" });
  const subjects = () => r.git("log", "--format=%s", "main..feature").split("\n");
  expect(subjects(), ["feature 三", "feature 二", "feature 一"], "整理前");
  await open(r.dir);

  // A：對話框
  await s.click("button.tb", "整理提交");
  await s.wait(".org-dialog", "整理 feature 的提交");
  await s.wait(".org-summary", "還沒有任何改變");
  await shot("A 打開");
  await s.click(".org-list .ci", "feature 二");
  await s.click(".org-list .ci:nth-child(3) input[type=checkbox]");
  await s.wait(".org-tools button", "合併成一筆（2）");
  await s.click(".org-tools button", "合併成一筆（2）");
  await s.wait(".org-summary", "3 筆 → 2 筆");
  await s.wait(".org-list .chip.sq", "2 筆合一");
  log("勾兩筆合併：摘要寫 3 筆 → 2 筆，列上標「2 筆合一」");
  await shot("A 合併後");
  await s.click(".org-actions .btn.pri", "套用整理");
  await s.wait(".toast", "已整理：3 筆 → 2 筆");
  expect(subjects(), ["feature 三", "feature 一"], "套用後");
  expect(r.git("show", "feature:src/feat.ts"), "export const f = 3;", "套用後內容不變");

  // 一步復原
  await s.click("button.tb", "復原");
  await s.wait(".toast");
  expect(subjects(), ["feature 三", "feature 二", "feature 一"], "復原後");
  log("按一次復原就回到整理前的三筆");
  await shot("復原後");

  // B：提交圖上方
  await prefs({ "kumiko.organizeView": "B" });
  await s.click("button.tb", "整理提交");
  await s.wait(".org-inplace .org-banner", "整理提交中");
  await shot("B 提交圖上方");
  await s.click(".org-banner .btn", "取消");
  await s.gone(".org-inplace");

  // C：右欄
  await prefs({ "kumiko.organizeView": "C" });
  await s.click("button.tb", "整理提交");
  await s.wait(".detail .org", "整理 feature 的提交");
  await shot("C 右欄");
  await s.click(".org-actions .btn", "取消");
  await s.gone(".detail .org");
};
