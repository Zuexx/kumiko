import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { sleep } from "../driver.ts";
import { expect } from "../expect.ts";

export default async ({ s, open, prefs, log }: Ctx) => {
  const r = Repo.basic("esc-layers");
  r.write("src/app.ts", "export const a = 2;\n");
  r.write("logs/debug.log", "d\n");
  await open(r.dir);
  const shown = async () => ({ diff: !!(await s.find(".diffview")), menu: !!(await s.find(".menu")) });
  for (const [round, settle] of [0, 0, 1500, 1500, 0, 1500].entries()) {
    await s.click(".rows .row.wip");
    await s.click(".detail .tn", "app.ts");
    await s.wait(".diffview");
    await s.rightClick(".detail .tn", "debug.log");
    await s.wait(".menu");
    if (settle) await sleep(settle);
    await s.keys("Escape");
    await sleep(300);
    expect(await shown(), { diff: true, menu: false }, `第 ${round + 1} 次：選單開在差異上，第一次 Esc 只關選單`);
    await s.keys("Escape");
    await sleep(300);
    expect(await shown(), { diff: false, menu: false }, `第 ${round + 1} 次：第二次 Esc 才關差異`);
  }
  log("選單開在差異上：Esc 一次只關最上層，重複 6 次結果相同");

  await prefs({ "kumiko.fileMenuView": "C" });
  const card = async () => ({ diff: !!(await s.find(".diffview")), card: !!(await s.find(".ig-card")) });
  for (const [round, settle] of [0, 1500, 0, 1500].entries()) {
    await s.click(".rows .row.wip");
    await s.click(".detail .tn", "app.ts");
    await s.wait(".diffview");
    await s.rightClick(".detail .tn", "debug.log");
    await s.click(".menu .mi", "加入忽略清單…");
    await s.wait(".ig-card .hit", "符合");
    if (settle) await sleep(settle);
    await s.keys("Escape");
    await sleep(300);
    expect(await card(), { diff: true, card: false }, `第 ${round + 1} 次：忽略小卡開在差異上，第一次 Esc 只關小卡`);
    await s.keys("Escape");
    await sleep(300);
    expect(await card(), { diff: false, card: false }, `第 ${round + 1} 次：第二次 Esc 才關差異`);
  }
  log("忽略小卡（檔案選單 C）開在差異上：同樣一次只關最上層");
};
