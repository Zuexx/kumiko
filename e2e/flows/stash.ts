// 暫存區管理：看內容 → 套用但保留 → 刪除（確認窗）→ 復原放回原位 → 取出 → 衝突時先不取出／解決衝突；最後看 B、C 版面
import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default async ({ s, shot, open, prefs, log }: Ctx) => {
  const r = Repo.basic("stash");
  r.write("README.md", "# 練習\n\n說明（暫存裡的版本）\n");
  r.git("stash", "push", "-q", "-m", "改說明");
  r.write("src/app.ts", "export const a = 2;\n");
  r.write("draft.txt", "草稿\n");
  r.git("stash", "push", "-q", "-u", "-m", "新功能草稿");
  const list = () => r.git("stash", "list", "--format=%gs").split("\n").filter(Boolean);
  const clean = () => { r.git("checkout", "-q", "--", "."); r.git("clean", "-qfd"); };
  expect(list(), ["On main: 新功能草稿", "On main: 改說明"], "初始暫存");
  await open(r.dir);

  // 看內容（A：右側詳情）
  await s.click(".side .it.stash", "新功能草稿");
  await s.wait(".stash-head", "新功能草稿");
  await s.wait(".detail", "draft.txt");
  log("右側列出追蹤檔 src/app.ts 和未追蹤的 draft.txt");
  await shot("A 看內容");

  // 套用但保留
  await s.click(".stash-head button.btn", "套用但保留");
  await s.wait(".toast", "暫存保留著");
  expect(list().length, 2, "套用後暫存數");
  expect([r.git("diff", "--name-only"), r.git("ls-files", "-o", "--exclude-standard")], ["src/app.ts", "draft.txt"], "套用後工作目錄");
  await shot("套用但保留");
  clean();

  // 右鍵 → 刪除…（確認窗）
  await s.rightClick(".side .it.stash", "改說明");
  await s.wait(".menu");
  await shot("右鍵選單");
  await s.click(".menu *", "刪除…");
  await s.wait(".modal", "刪除暫存「改說明」？");
  await shot("刪除確認窗");
  await s.click(".modal button.btn.danger", "刪除");
  await s.gone(".side .it.stash", "改說明");
  expect(list(), ["On main: 新功能草稿"], "刪除後");

  // 復原：放回原本的位置（第二筆）
  await s.click("button.tb", "復原");
  await s.wait(".side .it.stash", "改說明");
  expect(list(), ["On main: 新功能草稿", "On main: 改說明"], "復原後順序");
  log("復原後「改說明」回到 stash@{1}");
  await shot("復原刪除");

  // 取出
  await s.click(".side .it.stash", "新功能草稿");
  await s.click(".stash-head button.btn.pri", "取出");
  await s.wait(".toast", "已取出");
  await s.gone(".side .it.stash", "新功能草稿");
  expect(list(), ["On main: 改說明"], "取出後");
  clean();

  // 衝突：先提交一個改到同一行的版本
  r.commit("改同一行", { "README.md": "# 練習\n\n說明（提交裡的版本）\n" });
  await s.wait(".rows .msg", "改同一行");
  await s.click(".side .it.stash", "改說明");
  await s.click(".stash-head button.btn.pri", "取出");
  await s.wait(".modal", "取出時有衝突");
  await shot("衝突的選擇");
  await s.click(".modal button.btn", "先不取出");
  await s.wait(".toast", "已還原成取出前的樣子");
  expect(r.git("status", "--porcelain"), "", "先不取出後工作目錄");
  expect(list(), ["On main: 改說明"], "先不取出後暫存還在");
  log("先不取出：工作目錄還原，暫存還在");

  await s.click(".stash-head button.btn.pri", "取出");
  await s.click(".modal button.btn.pri", "解決衝突");
  await sleep(800);
  await shot("解決衝突");
  r.git("checkout", "-q", "--theirs", "README.md");
  r.git("add", "README.md");
  await s.wait(".modal", "衝突都解決了", 15000);
  await shot("問要不要刪暫存");
  await s.click(".modal button.btn.pri", "刪除");
  await s.wait(".toast", "已刪除暫存");
  expect(list(), [], "衝突解決並刪除後");
  r.git("reset", "-q", "--hard");

  // B：圖上節點、C：側欄展開
  r.write("src/app.ts", "export const a = 3;\n");
  r.git("stash", "push", "-q", "-m", "B 版示範");
  await prefs({ "kumiko.stashView": "B" });
  await s.wait(".rows .row.stash", "B 版示範");
  await s.click(".rows .row.stash");
  await s.wait(".stash-head", "B 版示範");
  await shot("B 圖上節點");
  await s.rightClick(".rows .row.stash");
  await s.wait(".menu", "套用但保留");
  await shot("B 右鍵選單");
  await s.keys("Escape");

  await prefs({ "kumiko.stashView": "C" });
  await s.click(".side .it.stash", "B 版示範");
  await s.wait(".stash-inline", "app.ts");
  await shot("C 側欄展開");

  await s.click("button.tb", "設定");
  await s.wait(".page", "暫存");
  await s.exec(`[...document.querySelectorAll(".page *")].find((e) => !e.children.length && e.textContent === "暫存區的版面")?.scrollIntoView({ block: "start" });`);
  await shot("設定頁");
};
