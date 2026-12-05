import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

const T = ".page:not(.hidden) .rtabs";

const names = (s: Ctx["s"]) =>
  s.exec<string[]>(`return [...document.querySelectorAll("${T} .rt[data-tab] .nm")].map((e) => e.textContent);`);
const activeName = (s: Ctx["s"]) => s.text(`${T} .rt.on .nm`);

export default async ({ s, shot, open, prefs, log }: Ctx) => {
  const a = Repo.basic("tabs-alpha");
  const b = Repo.basic("tabs-beta");
  const c = Repo.basic("tabs-gamma");
  await open(a.dir, b.dir, c.dir);
  expect(await names(s), ["tabs-alpha", "tabs-beta", "tabs-gamma"], "開三個分頁");
  expect(await activeName(s), "tabs-alpha", "第一個是目前分頁");

  await s.click(`${T} .rt`, "tabs-beta");
  await s.wait(`${T} .rt.on`, "tabs-beta");
  await s.keys("Control", "3");
  await s.wait(`${T} .rt.on`, "tabs-gamma");
  await s.wait(".page:not(.hidden) .rows .row");
  log("點分頁、Ctrl+3 切換");
  await shot("C 側欄分頁");

  await s.drag(`${T} .rt[data-tab]:nth-child(3)`, `${T} .rt[data-tab]:nth-child(1)`);
  await s.gone("body.tab-dragging");
  expect(await names(s), ["tabs-gamma", "tabs-alpha", "tabs-beta"], "拖曳後順序");
  await s.click(`${T} .rt`, "tabs-alpha");
  await s.wait(`${T} .rt.on`, "tabs-alpha");
  await s.drag(`${T} .rt[data-tab]:nth-child(3)`, `${T} .rt[data-tab]:nth-child(1)`);
  await s.gone("body.tab-dragging");
  expect(await names(s), ["tabs-beta", "tabs-gamma", "tabs-alpha"], "第二次拖曳後順序");
  expect(await activeName(s), "tabs-alpha", "放開後的 click 不會切到拖曳的分頁");
  await s.drag(`${T} .rt[data-tab]:nth-child(1)`, `${T} .rt[data-tab]:nth-child(1)`);
  await s.gone("body.tab-dragging");
  expect(await activeName(s), "tabs-alpha", "拖了又放回原處，放開的 click 不會切到它");
  await s.click(`${T} .rt`, "tabs-gamma");
  await s.wait(`${T} .rt.on`, "tabs-gamma");
  log("拖曳調整順序；放開不會順便切換，之後點擊照常切換");
  await shot("拖曳後");

  await s.click(`${T} .rt[data-tab]:nth-child(2) .x`);
  await s.gone(`${T} .rt`, "tabs-gamma");
  expect(await names(s), ["tabs-beta", "tabs-alpha"], "關掉分頁");
  log("按 × 關掉目前分頁");

  await prefs({ "kumiko.tabView": "A" });
  await s.wait(".rtabs-a .rt.on", "tabs-alpha");
  await shot("A 頂部分頁");
  await prefs({ "kumiko.tabView": "B" });
  await s.wait(".page:not(.hidden) .rtabs-b .rt.on", "tabs-alpha");
  await shot("B 工具列分頁");
};
