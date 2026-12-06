import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { sleep } from "../driver.ts";

const BIG_LINES = 26000;

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.init("diff");
  r.commit("基礎", { "src/app.ts": "export const a = 1;\nexport const b = 2;\n", "notes.md": "一\n二\n", "ws.txt": "x\n  y\n" });
  r.commit("只改空白", { "ws.txt": "x\n    y\n" });
  r.commit("大檔", { "big.txt": Array.from({ length: BIG_LINES }, (_, i) => `${String(i).padStart(6, "0")} ${"內容".repeat(20)}`).join("\n") + "\n" });
  r.write("src/app.ts", "export const a = 10;\nexport const b = 2;\nexport const c = 3;\nexport const d = 4;\nexport const e = 5;\n");
  r.write("notes.md", "一\n二\n三\n");
  await open(r.dir);

  const row = (k: number) => `.diffbody > :nth-child(${k})`;
  const gut = (k: number) => `${row(k)} > .ln:nth-child(2)`;
  const selected = () => s.text(".selbar span");
  const shiftDown = (k: number) => s.exec(`document.querySelector(arguments[0]).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, shiftKey: true }));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));`, gut(k));
  const openWip = async (name: string, line: string) => {
    await s.click(".rows .row.wip");
    await s.click(".detail .tn", name);
    await s.wait(".diffview .dl.add", line);
  };

  await openWip("app.ts", "export const c = 3;");
  await s.wait(".dl.add .wa", "10");
  await s.wait(".dl.del .wd", "1");
  await s.click(".dtgl", "字詞標示");
  await s.gone(".dl.add .wa");
  await s.click(".dtgl", "字詞標示");
  await s.wait(".dl.add .wa", "10");
  log("行內差異：只標出改到的字，可以關掉再打開");

  await s.click(".detail .tn", "notes.md");
  await s.wait(".diffview .dl.add", "三");
  await s.gone(".diffview .dl.add", "export const c");
  await s.click(".detail .tn", "app.ts");
  await s.wait(".diffview .dl.add", "export const c = 3;");
  log("切換檔案：差異跟著換");

  await s.click(gut(5));
  await s.wait(".selbar");
  expect(await selected(), "已選 1 行", "點行號選一行");
  await s.keys("Escape");
  await s.gone(".selbar");
  expect(!!(await s.find(".diffview")), true, "第一次 Esc 只取消選取");
  await s.keys("Escape");
  await s.gone(".diffview");
  log("Esc：先取消選取，再關差異");

  await openWip("app.ts", "export const c = 3;");
  await s.drag(gut(5), gut(7));
  await s.wait(".selbar");
  expect(await selected(), "已選 3 行", "拖曳選三行");
  await s.hover(gut(3));
  await sleep(200);
  expect(await selected(), "已選 3 行", "放開滑鼠後移到別行不會再選");
  await s.click(".selbar .btn", "取消選取");
  await s.gone(".selbar");
  await s.click(gut(3));
  await shiftDown(7);
  expect(await selected(), "已選 4 行", "Shift 點選範圍（略過沒改的行）");
  await shot("Shift 選範圍");
  await s.click(".selbar .btn", "取消選取");
  await s.gone(".selbar");

  await s.drag(gut(5), gut(6));
  await s.wait(".selbar");
  expect(await selected(), "已選 2 行", "拖曳選兩行");
  await s.click(".selbar .btn.pri", "暫存所選行");
  await s.gone(".diffview .dl.add", "export const c = 3;");
  await s.wait(".diffview .dl.add", "export const e = 5;");
  expect(await s.find(".selbar"), null, "暫存後選取清掉");
  expect(r.git("diff", "--cached", "--", "src/app.ts").split("\n").filter((l) => /^[+-][^+-]/.test(l)), ["+export const c = 3;", "+export const d = 4;"], "只暫存選到的兩行");
  log("選行：拖曳、放開後不再延伸、Shift 範圍、暫存後重新載入並清掉選取");

  await s.click(".dseg button", "並排");
  await s.wait(".diffbody.split .sr");
  await shot("並排");
  await s.click(".dseg button", "單欄");
  await s.gone(".diffbody.split");
  expect(await s.exec("return localStorage.getItem('kumiko.diffLayout');"), "unified", "版面記住");
  log("並排／單欄切換");
  await s.keys("Escape");
  await s.gone(".diffview");

  const layoutSet = `[...document.querySelectorAll(".settings-set")].find((e) => e.querySelector("h3")?.textContent === "差異的版面")`;
  const layoutSetting = () => s.exec<string | null>(`return ${layoutSet}?.querySelector(".settings-opt.on .lb")?.textContent ?? null;`);
  const pickLayout = (label: string) => s.exec(`[...${layoutSet}.querySelectorAll(".settings-opt")].find((b) => b.querySelector(".lb").textContent === arguments[0]).click();`, label);
  await s.exec(`const mac = navigator.platform.startsWith("Mac");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", metaKey: mac, ctrlKey: !mac, bubbles: true }));`);
  await s.wait(".settings");
  expect(await layoutSetting(), "單欄", "差異上切的版面，設定頁跟著顯示");
  await pickLayout("並排");
  expect(await layoutSetting(), "並排", "設定頁選並排");
  expect(await s.exec("return localStorage.getItem('kumiko.diffLayout');"), "split", "設定頁改版面也記住");
  await pickLayout("單欄");
  expect(await layoutSetting(), "單欄", "設定頁選回單欄");
  await s.click(".settings-back");
  await s.gone(".settings");
  log("差異和設定頁的版面同步");

  await s.click(".rows .row", "只改空白");
  await s.click(".detail .tn", "ws.txt");
  await s.wait(".diffview .dl.add", "y");
  await s.click(".dtgl", "忽略空白");
  await s.wait(".diffnote", "只有空白的變更");
  await shot("忽略空白");
  await s.click(".dtgl", "忽略空白");
  await s.wait(".diffview .dl.add", "y");
  log("提交差異：忽略空白開關");
  await s.keys("Escape");
  await s.gone(".diffview");

  await s.click(".rows .row", "大檔");
  await s.click(".detail .tn", "big.txt");
  await s.wait(".diffnote", "差異過大", 60000);
  const shownLines = await s.exec<number>("return document.querySelectorAll('.diffbody .dl.add').length;");
  if (shownLines <= 0 || shownLines >= BIG_LINES) throw new Error(`大檔只該顯示前 2MB，實際 ${shownLines} 行`);
  await shot("大檔");
  log(`大檔：只顯示前 2MB（${shownLines}／${BIG_LINES} 行）`);
};
