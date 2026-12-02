// 介面語言（C：工具列 🌐 切換）：切成英文後重新載入，工具列、設定頁、後端錯誤都是英文；從設定頁切回中文
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../harness.ts";
import { Repo, ROOT } from "../repo.ts";
import { expect } from "../expect.ts";
import { sleep } from "../driver.ts";

/** 直接叫後端，回傳錯誤訊息（成功就回空字串） */
async function backendErr(s: Ctx["s"], cmd: string, args: unknown): Promise<string> {
  await s.exec(`window.__e2e = undefined;
    window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(() => { window.__e2e = ""; }, (e) => { window.__e2e = String(e); });`, cmd, args);
  for (let i = 0; i < 50; i++) {
    const v = await s.exec<string | null>("return window.__e2e ?? null;");
    if (v !== null) return v;
    await sleep(100);
  }
  throw new Error(`${cmd} 一直沒回應`);
}

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.basic("locale");
  const plain = join(ROOT, "locale-not-repo");
  mkdirSync(plain, { recursive: true });

  await open(r.dir);
  await s.wait(".toolbar .tb", "拉取");
  await s.wait(".tb-lang", "中文");
  expect(await backendErr(s, "open_repo", { path: plain }), "這個資料夾不是 git 儲存庫", "中文時後端錯誤是中文");

  await s.click(".tb-lang");
  await s.wait(".menu .lbl", "介面語言");
  await s.wait(".menu .mi", "跟系統（目前是");
  await s.wait(".menu .mi.on", "繁體中文");
  await shot("語言選單");
  await s.click(".menu .mi", "English");
  await sleep(800);
  await s.wait(".rows");
  await s.wait(".toolbar .tb", "Pull");
  await s.wait(".toolbar .tb", "Push");
  await s.wait(".tb-lang", "EN");
  await s.wait(".msg", "加入 app");
  expect(await s.exec("return document.documentElement.lang;"), "en", "html lang 跟著換");
  log("🌐 選 English：重新載入，工具列變英文，開著的儲存庫不變；提交訊息不翻");
  await shot("英文工具列");

  expect(await backendErr(s, "open_repo", { path: plain }), "This folder isn't a git repository", "英文時後端錯誤是英文");
  log("後端錯誤訊息也是英文");

  await s.click(".toolbar .tb", "Settings");
  await s.wait(".settings-set h3", "Language");
  await s.wait(".lang-seg button.on", "English");
  await s.wait(".lang-seg button", "System (currently");
  await s.wait(".settings-nav a", "Appearance");
  await shot("英文設定頁");
  await s.click(".lang-seg button", "繁體中文");
  await sleep(800);
  await s.wait(".toolbar .tb", "拉取");
  expect(await s.exec("return localStorage.getItem('kumiko.lang');"), "zh", "存成中文");
  expect(await backendErr(s, "open_repo", { path: plain }), "這個資料夾不是 git 儲存庫", "切回中文後後端也回中文");
  log("設定頁選繁體中文：切回中文");
  await shot("切回中文");
};
