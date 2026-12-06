import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { sleep } from "../driver.ts";
import { expect } from "../expect.ts";
import { ghRepo, prDetailOf, prSummary } from "../fakes.ts";

export default async ({ s, open, prefs, fake, log, mode }: Ctx) => {
  const r = Repo.basic("esc-layers");
  r.git("switch", "-q", "feature");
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

  await prefs({ "kumiko.fileMenuView": "B" });
  const dlg = async () => ({ diff: !!(await s.find(".diffview")), dlg: !!(await s.find(".ignore-dlg")) });
  for (const [round, settle] of [0, 1500, 0, 1500].entries()) {
    await s.click(".rows .row.wip");
    await s.click(".detail .tn", "app.ts");
    await s.wait(".diffview");
    await s.rightClick(".detail .tn", "debug.log");
    await s.click(".menu .mi", "加入忽略清單…");
    await s.wait(".ignore-dlg small", "符合");
    if (settle) await sleep(settle);
    await s.keys("Escape");
    await sleep(300);
    expect(await dlg(), { diff: true, dlg: false }, `第 ${round + 1} 次：忽略對話框開在差異上，第一次 Esc 只關對話框`);
    await s.keys("Escape");
    await sleep(300);
    expect(await dlg(), { diff: false, dlg: false }, `第 ${round + 1} 次：第二次 Esc 才關差異`);
  }
  log("忽略對話框（檔案選單 B）開在差異上：同樣一次只關最上層");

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

  const org = async () => ({ file: !!(await s.find(".diffview, .fh, .blame")), org: !!(await s.find(".org-inplace, .org-dialog")) });
  for (const view of ["B", "A"]) {
    await prefs({ "kumiko.organizeView": view });
    for (const [round, [tab, settle]] of ([[null, 0], [null, 1500], ["逐行追溯", 0], ["檔案歷史", 1500]] as const).entries()) {
      await s.click(".rows .row.wip");
      await s.click(".detail .tn", "app.ts");
      await s.wait(".diffview");
      if (tab) await s.click(".ftabs button", tab);
      await s.click("button.tb", "整理提交");
      await s.wait(view === "B" ? ".org-inplace" : ".org-dialog");
      if (settle) await sleep(settle);
      const what = `第 ${round + 1} 次（整理 ${view}、${tab ?? "差異"}）`;
      await s.keys("Escape");
      await sleep(400);
      expect(await org(), { file: view === "A", org: view === "B" }, `${what}：第一次 Esc 只關最上層`);
      await s.keys("Escape");
      await sleep(400);
      expect(await org(), { file: false, org: false }, `${what}：第二次 Esc 才關下面那層`);
    }
  }
  log("整理提交和差異、逐行追溯、檔案歷史疊在一起：B 先關檔案，A 先關整理對話框");

  if (mode === "app") return;
  await fake("forge_repo", ghRepo("esc-layers"));
  await fake("pr_list", [prSummary(1, "疊層 PR")]);
  await fake("pr_detail", prDetailOf("PR 說明"));
  await prefs({ "kumiko.prView": "B" });
  const pr = async () => ({ frame: !!(await s.find(".prframe-b")), menu: !!(await s.find(".menu")) });
  for (const [round, settle] of [0, 1500, 0].entries()) {
    await s.click(".prs .pr-it", "疊層 PR");
    await s.wait(".prframe-b .pd .cb", "PR 說明");
    await s.click(".prframe-b .btn-split button[title='合併方式']");
    await s.wait(".menu");
    if (settle) await sleep(settle);
    await s.keys("Escape");
    await sleep(300);
    expect(await pr(), { frame: true, menu: false }, `第 ${round + 1} 次：合併方式選單開在 PR（B）上，第一次 Esc 只關選單`);
    await s.keys("Escape");
    await sleep(300);
    expect(await pr(), { frame: false, menu: false }, `第 ${round + 1} 次：第二次 Esc 才關 PR`);
  }
  log("PR（B 版面）上開合併方式選單：第一次 Esc 只關選單，第二次才關 PR（真 app 跳過這段：要假資料）");
};
