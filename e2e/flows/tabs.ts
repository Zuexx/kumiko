import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { fakedCalls } from "../fakes.ts";

const T = ".page:not(.hidden) .rtabs";

const names = (s: Ctx["s"]) =>
  s.exec<string[]>(`return [...document.querySelectorAll("${T} .rt[data-tab] .nm")].map((e) => e.textContent);`);
const activeName = (s: Ctx["s"]) => s.text(`${T} .rt.on .nm`);

const lastTitle = async (s: Ctx["s"]) => {
  const calls = await fakedCalls(s, "plugin:window|set_title");
  return calls.at(-1)?.value;
};

export default async ({ s, mode, shot, open, prefs, log, fake }: Ctx) => {
  const a = Repo.basic("tabs-alpha");
  const b = Repo.basic("tabs-beta");
  const c = Repo.basic("tabs-gamma");
  const browser = mode === "browser";
  if (browser) await fake("plugin:window|set_title", null);
  await open(a.dir, b.dir, c.dir);
  if (browser) expect(await lastTitle(s), "tabs-alpha — Kumiko", "視窗標題是目前分頁");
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

  await s.click(`${T} .rt`, "tabs-beta");
  await s.wait(`${T} .rt.on`, "tabs-beta");
  await s.click(`${T} .rt`, "tabs-alpha");
  await s.wait(`${T} .rt.on`, "tabs-alpha");
  await prefs({});
  expect(await names(s), ["tabs-beta", "tabs-alpha"], "重新載入後分頁和順序都在");
  expect(await activeName(s), "tabs-alpha", "重新載入後回到原本的目前分頁");
  log("重新載入記住分頁和目前分頁");

  await s.keys("Control", "t");
  await s.wait(".page:not(.hidden) .welcome");
  expect(await names(s), ["tabs-beta", "tabs-alpha", "新分頁"], "Ctrl+T 開新分頁");
  if (browser) expect(await lastTitle(s), "Kumiko", "空白分頁的視窗標題");
  await s.keys("Control", "w");
  await s.gone(`${T} .rt`, "新分頁");
  expect(await names(s), ["tabs-beta", "tabs-alpha"], "Ctrl+W 關掉新分頁");
  expect(await activeName(s), "tabs-alpha", "關掉後回到旁邊的分頁");
  if (browser) expect(await lastTitle(s), "tabs-alpha — Kumiko", "關掉空白分頁後的視窗標題");
  log("Ctrl+T 開新分頁、Ctrl+W 關掉");

  await s.exec(`const mac = navigator.platform.startsWith("Mac");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", metaKey: mac, ctrlKey: !mac, bubbles: true }));`);
  await s.wait(".settings");
  await s.keys("Control", "1");
  await s.gone(".settings");
  await s.wait(`${T} .rt.on`, "tabs-beta");
  await s.wait(".page:not(.hidden) .rows .row");
  if (browser) expect(await lastTitle(s), "tabs-beta — Kumiko", "切換分頁後的視窗標題");
  await s.click(`${T} .rt`, "tabs-alpha");
  await s.wait(`${T} .rt.on`, "tabs-alpha");
  log("設定頁開著時切換分頁，設定頁關掉");

  await prefs({ "kumiko.tabView": "A" });
  await s.wait(".rtabs-a .rt.on", "tabs-alpha");
  await shot("A 頂部分頁");
  await prefs({ "kumiko.tabView": "B" });
  await s.wait(".page:not(.hidden) .rtabs-b .rt.on", "tabs-alpha");
  await shot("B 工具列分頁");
};
