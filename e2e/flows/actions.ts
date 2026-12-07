import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

const ROW = ".rows .row";
const OK = ".aconfirm .macts button:last-child";
const MAIN_ROW = `${ROW}:has(.pill[data-branch="main"])`;

const until = async (probe: () => boolean) => {
  for (let i = 0; i < 100 && !probe(); i++) await new Promise((ok) => setTimeout(ok, 100));
};

export default async ({ s, shot, open, prefs, log }: Ctx) => {
  const r = Repo.basic("actions");
  const subjects = () => r.git("log", "--format=%s", "main").split("\n");
  await open(r.dir);

  await s.rightClick(ROW, "feature 一");
  await s.click(".menu *", "複製這個提交到 main");
  await s.wait(".aconfirm.a", "feature 一");
  await shot("A 複製確認窗");
  await s.keys("Escape");
  await s.gone(".aconfirm");
  expect(subjects()[0], "main 再一筆", "Esc 關掉後沒有複製");
  log("複製確認窗：Esc 取消");

  await s.rightClick(ROW, "feature 一");
  await s.click(".menu *", "複製這個提交到 main");
  await s.wait(".aconfirm.a");
  await s.keys("Enter");
  await s.gone(".aconfirm");
  await until(() => subjects()[0] === "feature 一");
  await s.wait(MAIN_ROW, "feature 一");
  expect(subjects()[0], "feature 一", "Enter 確定後複製到 main");
  log("複製確認窗：Enter 確定，main 多一筆 feature 一");
  await s.click("button.tb", "復原");
  await until(() => subjects()[0] === "main 再一筆");
  await s.wait(MAIN_ROW, "main 再一筆");
  expect(subjects()[0], "main 再一筆", "復原複製");

  await s.rightClick(ROW, "加入 app");
  await s.click(".menu *", "新增一個提交來抵消它");
  await s.wait(".aconfirm.a", "加入 app");
  await shot("A 抵消確認窗");
  await s.click(OK, "新增抵消提交");
  await s.gone(".aconfirm");
  await until(() => subjects()[0].startsWith("Revert"));
  await s.wait(MAIN_ROW, "Revert");
  expect(subjects()[0], `Revert "加入 app"`, "抵消提交");
  await s.click("button.tb", "復原");
  await until(() => subjects()[0] === "main 再一筆");
  await s.wait(MAIN_ROW, "main 再一筆");
  expect(subjects()[0], "main 再一筆", "復原抵消");
  log("抵消：按鈕確定後多一筆 Revert，復原拿掉");

  await s.rightClick(ROW, "第一筆");
  await s.click(".menu *", "把 main 退回到這裡…");
  await s.wait(".aconfirm.a .amode button.on", "保留檔案");
  await s.click(".aconfirm .amode button", "完全丟棄");
  await s.wait(".aconfirm .aack");
  expect(await s.exec<boolean>(`return document.querySelector(arguments[0]).disabled;`, OK), true, "沒勾確認前不能按");
  await s.click(".aconfirm .aack input");
  expect(await s.exec<boolean>(`return document.querySelector(arguments[0]).disabled;`, OK), false, "勾了確認可以按");
  await shot("A 完全丟棄已勾確認");
  await s.click(".aconfirm .amode button", "保留檔案");
  await s.gone(".aconfirm .aack");
  await s.click(".aconfirm .amode button", "完全丟棄");
  await s.wait(".aconfirm .aack");
  expect(await s.exec<boolean>(`return document.querySelector(".aconfirm .aack input").checked;`), false, "換模式後確認勾選重設");
  expect(await s.exec<boolean>(`return document.querySelector(arguments[0]).disabled;`, OK), true, "換模式後又不能按");
  log("退回：切到完全丟棄要勾確認；切走再切回來，勾選重設");
  await s.keys("Enter");
  expect(!!(await s.find(".aconfirm")), true, "要勾確認的窗 Enter 不送出");
  await s.keys("Escape");
  await s.gone(".aconfirm");
  expect(subjects()[0], "main 再一筆", "Esc 取消退回");

  await s.rightClick(ROW, "第一筆");
  await s.click(".menu *", "把 main 退回到這裡…");
  await s.wait(".aconfirm.a");
  await s.click(OK, "退回");
  await s.gone(".aconfirm");
  await until(() => subjects()[0] === "第一筆");
  await s.wait(MAIN_ROW, "第一筆");
  expect(subjects(), ["第一筆"], "保留檔案退回");
  expect(r.git("status", "--porcelain").split("\n").sort(), ["M  README.md", "A  src/app.ts"].sort(), "退回後內容在已暫存區");
  await s.click("button.tb", "復原");
  await until(() => subjects()[0] === "main 再一筆");
  await s.wait(MAIN_ROW, "main 再一筆");
  expect(subjects()[0], "main 再一筆", "復原退回");
  log("保留檔案退回：提交拿掉、內容留在已暫存區，復原回來");

  await prefs({ "kumiko.mergeView": "B" });
  await s.rightClick(ROW, "feature 一");
  await s.click(".menu *", "複製這個提交到 main");
  await s.wait(".aconfirm.b");
  await shot("B 就地");
  await s.click(".side .it[data-branch='main']");
  await s.gone(".aconfirm");
  log("B：點視窗外面關掉");

  await prefs({ "kumiko.mergeView": "C" });
  await s.rightClick(ROW, "feature 一");
  await s.click(".menu *", "複製這個提交到 main");
  await s.wait(".aconfirm.c", "會發生什麼");
  await shot("C 側邊");
  await s.click(".aconfirm .macts button", "取消");
  await s.gone(".aconfirm");
  expect(subjects()[0], "main 再一筆", "B、C 都沒有執行");
};
