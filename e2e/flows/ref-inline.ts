import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

const ROW = ".rows .row";

export default async ({ s, shot, open, prefs, log, untilGit }: Ctx) => {
  const r = Repo.basic("ref-inline");
  await open(r.dir);
  await prefs({ "kumiko.refEditView": "B" });

  await s.rightClick(ROW, "加入 app");
  await s.click(".menu *", "在這裡加標籤…");
  await s.wait(".re-newtag input");
  await s.wait(".re-pop.below", "建立");
  const placed = await s.exec<{ pop: number; anchor: number }>(`return {
    pop: document.querySelector(".re-pop").getBoundingClientRect().top,
    anchor: document.querySelector("[data-inline-edit]").getBoundingClientRect().bottom };`);
  expect(placed.pop > placed.anchor, true, "小卡片在標籤輸入框下面");
  await shot("B 就地加標籤");
  await s.keys("Escape");
  await s.gone(".re-pop");
  await s.gone(".re-newtag");
  log("就地加標籤：小卡片貼在輸入框下面，Esc 取消");

  await s.rightClick(ROW, "加入 app");
  await s.click(".menu *", "在這裡加標籤…");
  await s.wait(".re-pop");
  await s.click(".side .it[data-branch='feature']");
  await s.gone(".re-pop");
  log("點外面取消");

  await s.rightClick(ROW, "加入 app");
  await s.click(".menu *", "在這裡加標籤…");
  await s.wait(".re-newtag input");
  await s.exec(`const i = document.querySelector(".re-newtag input"); i.select();`);
  await s.keys("v", "9");
  await s.keys("Enter");
  await s.gone(".re-pop");
  await untilGit(() => r.git("tag").split("\n").includes("v9"), { css: ".rows .row:has(.pill[title='v9'])", text: "加入 app" }, "標籤加在「加入 app」");
  expect(r.git("rev-parse", "v9^{commit}"), r.git("rev-parse", "main~1"), "標籤加在「加入 app」");
  log("打名稱按 Enter 建立標籤");
  await shot("建立標籤後");
};
