import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

const showAbout = (s: Ctx["s"]) =>
  s.exec(`return window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "show-about", payload: null });`);

export default async ({ s, shot, open, mode, log, skip }: Ctx) => {
  if (mode === "app") skip("用替身送 show-about 事件，真 app 請用 Mac 選單「關於」");
  const r = Repo.basic("about");
  await open(r.dir);

  await showAbout(s);
  await s.wait(".about .about-name", "Kumiko");
  await s.wait(".about .about-ver", "0.");
  log("Mac 選單「關於」的事件打開關於視窗，版本讀得到");
  await shot("關於");

  await s.click(".about .about-acts button", "複製版本資訊");
  await s.wait(".about .about-acts button", "已複製");
  expect((await s.exec<string>(`return navigator.clipboard.readText();`)).startsWith("Kumiko "), true, "剪貼簿是版本資訊");
  await s.wait(".about .about-acts button", "複製版本資訊", 4000);
  log("複製版本資訊：按鈕變「已複製」，過一下變回來");

  await s.click(".about .about-acts button", "GitHub 頁面");
  expect(await s.exec<string[]>(`return window.__e2eOpened;`), ["https://github.com/Zuexx/kumiko"], "外部連結");

  await s.keys("Escape");
  await s.gone(".about");
  log("Esc 關掉關於視窗");

  await showAbout(s);
  await s.wait(".about");
  await s.exec(`document.querySelector(".overlay:has(.about)").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));`);
  await s.gone(".about");
  log("點外面關掉");
};
