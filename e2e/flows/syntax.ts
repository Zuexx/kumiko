// 語法上色：差異裡的程式碼依副檔名上色；設定頁切 A／B／C／關閉；上色後逐行暫存照樣只暫存選到的行
import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { sleep } from "../driver.ts";

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.basic("syntax");
  // src/app.ts 原本只有第一行，後面四行是新增的
  r.write("src/app.ts", 'export const a = 1;\n// 說明\nexport function hi(name: string) {\n  return "hi " + name;\n}\n');
  await open(r.dir);
  const openDiff = async () => {
    await s.click(".rows .row.wip");
    await s.click(".detail .tn", "app.ts");
  };

  await openDiff();
  await s.wait(".dl.add .t-kw", "export");
  await s.wait(".dl.add .t-str", '"hi "');
  await s.wait(".dl.add .t-com", "// 說明");
  expect(await s.exec("return document.documentElement.dataset.syntax;"), "A", "預設方案是 A 柔和");
  log("差異裡 TypeScript 有上色（關鍵字、字串、註解）");
  await shot("上色 A 柔和");

  const kwColor = () => s.exec<string>("return getComputedStyle(document.querySelector('.dl.add .t-kw')).color;");
  const textColor = () => s.exec<string>("return getComputedStyle(document.querySelector('.dl.add .t-kw').parentElement).color;");
  const colorA = await kwColor();

  await s.click(".toolbar .tb", "設定");
  await s.wait(".settings-set h3", "語法上色");
  await s.wait(".syn-thumb .t-kw", "export");
  await shot("設定頁語法上色");
  for (const [label, id] of [["鮮明", "B"], ["極簡", "C"], ["關閉", "off"]] as const) {
    await s.click(".settings-opt", label);
    await sleep(200);
    expect(await s.exec("return document.documentElement.dataset.syntax;"), id, `選「${label}」`);
    expect(await s.exec("return localStorage.getItem('kumiko.syntax');"), id, `存成 ${id}`);
  }
  await s.click(".settings-back");
  await s.gone(".settings-set");
  if (!(await s.find(".dl.add .t-kw", "export"))) await openDiff();
  await s.wait(".dl.add .t-kw", "export");
  expect(await kwColor(), await textColor(), "關閉時關鍵字是內文色");
  await shot("上色關閉");

  await s.exec("document.documentElement.dataset.syntax = 'B';");
  const colorB = await kwColor();
  if (colorB === colorA) throw new Error(`A 跟 B 的關鍵字顏色一樣：${colorA}`);
  await shot("上色 B 鮮明");
  await s.exec("document.documentElement.dataset.syntax = 'C';");
  expect(await s.exec<string>("return getComputedStyle(document.querySelector('.dl.add .t-kw')).fontWeight;"), "700", "C 的關鍵字加粗");
  await shot("上色 C 極簡");
  log("A／B／C／關閉 四種方案都切得過去，只換顏色不重算");

  // 上色後逐行暫存：只選第一個新增行（註解那行）
  await s.click(".dl.add .ln", "2");
  await s.click(".btn.pri", "暫存所選行");
  await s.wait(".dl.add .t-fn", "hi");
  expect(r.git("diff", "--cached", "--", "src/app.ts").split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")), ["+// 說明"], "只暫存註解那行");
  log("上色後逐行暫存只暫存選到的那一行");
  await shot("逐行暫存後");
  await s.exec("localStorage.setItem('kumiko.syntax', 'A');"); // 不影響後面的流程
};
