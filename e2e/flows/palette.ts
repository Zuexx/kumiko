// 指令面板（C：搜尋框展開）與快捷鍵：Ctrl+P 展開、> 動作、@ 切換分支、找提交、最近用過、Ctrl+/ 快捷鍵一覽、Ctrl+B
import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.basic("palette");
  r.write("notes.md", "草稿\n");

  await open(r.dir);
  await s.wait(".msg", "main 再一筆");
  await s.wait(".search .key-hint");

  await s.keys("Control", "p");
  await s.wait(".search.open .palette .pal-hint", "直接打字＝搜尋提交");
  await s.wait(".pal-grp", "動作");
  log("Ctrl+P：搜尋框展開，列出動作與前綴說明");
  await shot("展開");

  // > 只找動作：建立分支
  await s.type(".search input", ">建立");
  await s.wait(".pal-opt.on", "建立分支");
  await shot("動作");
  await s.keys("Enter");
  await s.wait(".modal h3", "建立分支");
  await s.type(".modal input", "from-palette");
  await s.keys("Enter");
  await s.wait(".pill", "from-palette");
  expect(r.git("rev-parse", "--abbrev-ref", "HEAD"), "from-palette", "建立並切換到新分支");
  log("> 建立分支：Enter 開對話框，建立並切換");

  // @ 切換分支
  await s.keys("Control", "p");
  await s.type(".search input", "@feat");
  await s.wait(".pal-opt.on", "feature");
  await shot("分支");
  await s.keys("Enter");
  await s.gone(".palette");
  for (let i = 0; i < 50 && r.git("rev-parse", "--abbrev-ref", "HEAD") !== "feature"; i++) await new Promise((ok) => setTimeout(ok, 100));
  expect(r.git("rev-parse", "--abbrev-ref", "HEAD"), "feature", "@ 切換分支");
  log("@feat Enter：切換到 feature");

  // 直接打字：提交、檔案一起列，Enter 跳到提交
  await s.keys("Control", "p");
  await s.type(".search input", "加入");
  await s.wait(".pal-grp", "提交");
  await s.wait(".pal-opt.on", "加入 app");
  await s.keys("Enter");
  await s.gone(".palette");
  await s.wait(".detail", "加入 app");
  log("打「加入」Enter：跳到那筆提交");

  // 選提交後搜尋字會留著；Ctrl+P 全選再打字取代（WebDriver 的 clear 不會觸發 React 的 onChange）
  await s.keys("Control", "p");
  await s.keys(..."notes");
  await s.wait(".pal-grp", "檔案");
  await s.wait(".pal-opt", "notes.md");
  await shot("檔案");
  await s.keys("Escape");
  await s.gone(".palette");

  // 最近用過
  await s.keys("Control", "p");
  await s.keys("Backspace");
  await s.wait(".pal-grp", "最近用過");
  await s.wait(".pal-opt", "feature");
  log("沒打字時最近用過排最前面");
  await shot("最近用過");
  await s.keys("Escape");

  // 快捷鍵一覽、Ctrl+B
  await s.click(".graph-wrap, .scroller");
  await s.keys("Control", "/");
  await s.wait(".modal.sheet h3", "快捷鍵");
  await s.wait(".sheet .k", "推送");
  await shot("快捷鍵一覽");
  await s.keys("Escape");
  await s.gone(".modal.sheet");
  await s.keys("Control", "b");
  await s.wait(".modal h3", "建立分支");
  await s.keys("Escape");
  log("Ctrl+/ 開快捷鍵一覽；Ctrl+B 開建立分支");
};
