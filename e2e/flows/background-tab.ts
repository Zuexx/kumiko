import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { sleep } from "../driver.ts";

const T = ".page:not(.hidden) .rtabs";

export default async ({ s, shot, open, log }: Ctx) => {
  const a = Repo.basic("bg-alpha");
  const b = Repo.basic("bg-beta");
  await open(a.dir, b.dir);
  await s.wait(`${T} .rt.on .nm`, "bg-alpha");
  await s.wait(`${T} .rt.on .br`, "main");
  expect(await s.find(`${T} .rt.on .wip`), null, "乾淨時分頁沒有未提交標記");

  a.write("draft.txt", "草稿\n");
  await s.wait(`${T} .rt.on .wip`);
  a.git("switch", "-q", "feature");
  await s.wait(`${T} .rt.on .br`, "feature");
  log("分頁跟著儲存庫更新：未提交的標記、目前分支");
  await shot("分頁顯示分支和未提交");

  await s.rightClick(".page:not(.hidden) .rows .row", "feature 一");
  await s.wait(".page:not(.hidden) .menu", "複製提交編號");
  await s.keys("Control", "2");
  await s.wait(`${T} .rt.on .nm`, "bg-beta");
  a.commit("背景時的提交");
  await sleep(5000);
  expect(await s.find(".page.hidden .rows .msg", "背景時的提交"), null, "背景分頁不輪詢");
  await s.keys("Control", "1");
  await s.wait(`${T} .rt.on .nm`, "bg-alpha");
  await s.wait(".page:not(.hidden) .rows .msg", "背景時的提交", 2500);
  log("切回分頁立刻讀一次，不等下一輪輪詢");
  expect(await s.find(".page:not(.hidden) .menu"), null, "切走時右鍵選單關掉");
  log("切走分頁時右鍵選單關掉");
  await shot("切回分頁");
};
