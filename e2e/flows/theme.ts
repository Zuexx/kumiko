import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

const theme = (s: Ctx["s"]) => s.exec<string>("return document.documentElement.dataset.theme;");

export default async ({ s, shot, open, prefs, log }: Ctx) => {
  const r = Repo.basic("theme");
  await open(r.dir);
  expect(await theme(s), "B", "預設主題是 B");

  await s.exec(`const mac = navigator.platform.startsWith("Mac");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", metaKey: mac, ctrlKey: !mac, bubbles: true }));`);
  await s.wait(".settings");
  await s.click(".settings-opt", "晨光淺色");
  await s.wait(".settings-opt.on", "晨光淺色");
  expect(await theme(s), "C", "選「晨光淺色」立即套用");
  expect(await s.exec("return localStorage.getItem('kumiko.theme');"), "C", "存成 C");
  await shot("晨光淺色");
  await s.click(".settings-back");
  await s.gone(".settings");

  await prefs({});
  expect(await theme(s), "C", "重新載入後還是 C");
  log("換主題：立即套用、記住、重新載入後還在");
};
