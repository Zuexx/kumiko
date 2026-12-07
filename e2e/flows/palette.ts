import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

export default async ({ s, shot, open, log, untilGit }: Ctx) => {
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

  await s.keys("Control", "p");
  await s.type(".search input", "@feat");
  await s.wait(".pal-opt.on", "feature");
  await shot("分支");
  await s.keys("Enter");
  await s.gone(".palette");
  await untilGit(() => r.git("rev-parse", "--abbrev-ref", "HEAD") === "feature", { css: ".side .it.head[data-branch='feature']" }, "@ 切換分支");
  expect(r.git("rev-parse", "--abbrev-ref", "HEAD"), "feature", "@ 切換分支");
  log("@feat Enter：切換到 feature");

  await s.keys("Control", "p");
  await s.type(".search input", "加入");
  await s.wait(".pal-grp", "提交");
  await s.wait(".pal-opt.on", "加入 app");
  await s.keys("Enter");
  await s.gone(".palette");
  await s.wait(".detail", "加入 app");
  log("打「加入」Enter：跳到那筆提交");

  await s.keys("Control", "p");
  await s.keys(..."notes");
  await s.wait(".pal-grp", "檔案");
  await s.wait(".pal-opt", "notes.md");
  await shot("檔案");
  await s.keys("Escape");
  await s.gone(".palette");

  await s.keys("Control", "p");
  await s.keys("Backspace");
  await s.wait(".pal-grp", "最近用過");
  await s.wait(".pal-opt", "feature");
  log("沒打字時最近用過排最前面");
  await shot("最近用過");

  const selIndex = () => s.exec<number>(`return [...document.querySelectorAll(".palette .pal-opt")].findIndex((e) => e.classList.contains("on"));`);
  const selVisible = () => s.exec<{ scrolls: boolean; inside: boolean }>(`const list = document.querySelector(".palette .pal-list");
    const box = list.getBoundingClientRect(), on = document.querySelector(".palette .pal-opt.on").getBoundingClientRect();
    return { scrolls: list.scrollHeight > list.clientHeight, inside: on.top >= box.top - 1 && on.bottom <= box.bottom + 1 };`);
  await s.keys("ArrowUp");
  expect(await selIndex(), await s.exec<number>(`return document.querySelectorAll(".palette .pal-opt").length - 1;`), "往上繞到最後一項");
  expect(await selVisible(), { scrolls: true, inside: true }, "選到的項目捲進可見範圍");
  log("方向鍵選到清單外的項目：自動捲過去");

  await s.type(".search input", ">");
  await s.wait(".pal-grp", "動作");
  expect(await selIndex(), 0, "改搜尋字後選第一項");
  await s.keys("ArrowDown");
  await s.keys("ArrowDown");
  expect(await selIndex(), 2, "往下兩項");
  await s.type(".search input", ">提交");
  await s.wait(".pal-opt.on", "提交…");
  expect(await selIndex(), 0, "再改搜尋字又回到第一項");
  log("改搜尋字：選取回到第一項");

  await s.keys("Enter");
  await s.gone(".palette");
  await s.wait(".commitbox input:focus");
  log("> 提交：切到進行中的變更並把游標放進摘要");
  await shot("提交游標");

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
