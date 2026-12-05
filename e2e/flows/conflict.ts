import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

const until = async (probe: () => boolean) => {
  for (let i = 0; i < 100 && !probe(); i++) await new Promise((ok) => setTimeout(ok, 100));
};

const lines = (edit: Record<number, string>) =>
  Array.from({ length: 12 }, (_, i) => edit[i + 1] ?? `第 ${i + 1} 行`).join("\n") + "\n";

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.init("conflict");
  r.commit("基底", { "README.md": lines({}), "src/app.ts": "export const a = 1;\n" });
  r.git("switch", "-q", "-c", "feature");
  r.commit("feature 改", { "README.md": lines({ 2: "feature 的第 2 行", 11: "feature 的第 11 行" }), "src/app.ts": "export const a = 2;\n" });
  r.git("switch", "-q", "main");
  r.commit("main 改", { "README.md": lines({ 2: "main 的第 2 行", 11: "main 的第 11 行" }), "src/app.ts": "export const a = 3;\n" });
  await open(r.dir);

  await s.drag(".side .it[data-branch='feature']", ".side .it[data-branch='main']");
  await s.wait(".mconfirm");
  await s.keys("Control", "Enter");
  await s.wait(".conflictview .path", "README.md");
  await s.wait(".conflictview .ccount", "還有 2 處衝突");
  await s.wait(".conflictview [data-c='0'].cur");
  log("合併有衝突，自動打開第一個衝突檔案");
  await shot("衝突編輯器 C");

  await s.keys("Alt", "ArrowDown");
  await s.wait(".conflictview [data-c='1'].cur");
  await s.keys("Alt", "ArrowDown");
  await s.wait(".conflictview [data-c='0'].cur");
  await s.keys("Alt", "ArrowUp");
  await s.wait(".conflictview [data-c='1'].cur");
  log("Alt+↓／↑ 在兩處衝突之間循環");

  await s.click(".conflictview .seg span", "三窗格");
  await s.wait(".conflictview .ca");
  await s.click(".conflictview .ca-pane .ph button", "全部用這邊");
  await s.wait(".conflictview .ccount", "衝突都處理完了");
  await shot("三窗格全用目前的");

  await s.keys("Escape");
  await s.gone(".conflictview");
  log("Esc 關掉衝突編輯器");
  await s.click(".detail .tn", "app.ts");
  await s.wait(".conflictview .path", "src/app.ts");
  await s.wait(".conflictview .ccount", "還有 1 處衝突");
  log("換開 src/app.ts：重新載入、選擇清空");
  await shot("換檔案");

  await s.click(".detail .tn", "README.md");
  await s.wait(".conflictview .path", "README.md");
  await s.wait(".conflictview .ccount", "還有 2 處衝突");
  await s.keys("Alt", "ArrowDown");
  await s.wait(".conflictview [data-c='1'].cur");
  await s.click(".detail .tn", "app.ts");
  await s.wait(".conflictview .path", "src/app.ts");
  await s.wait(".conflictview [data-c='0'].cur");
  log("在 README 停在第 2 處時換檔案，app.ts 從第 1 處開始");
  await s.click(".detail .tn", "README.md");
  await s.wait(".conflictview .path", "README.md");
  await s.wait(".conflictview .ccount", "還有 2 處衝突");
  await s.click(".conflictview .seg span", "三窗格");
  await s.click(".conflictview .ca-pane .ph button", "全部用這邊");
  await s.wait(".conflictview .diffhead .btn.pri:not(:disabled)", "儲存並標記為已解決");
  await s.exec(`document.querySelector(".conflictview .diffhead .btn.pri").click();`);
  await s.wait(".conflictview .path", "src/app.ts");
  await until(() => !r.git("diff", "--name-only", "--diff-filter=U").includes("README.md"));
  expect(r.git("show", ":README.md"), lines({ 2: "main 的第 2 行", 11: "main 的第 11 行" }).trimEnd(), "README 用目前這邊");
  log("儲存後自動跳到下一個衝突檔案");

  await s.wait(".conflictview .diffhead .btn:not(:disabled)", "全用合併進來的");
  await s.exec(`[...document.querySelectorAll(".conflictview .diffhead .btn")].find((b) => b.textContent === "全用合併進來的").click();`);
  await s.gone(".conflictview");
  await until(() => r.git("diff", "--name-only", "--diff-filter=U") === "");
  expect(r.git("show", ":src/app.ts"), "export const a = 2;", "app.ts 用合併進來的");
  await s.click(".opbanner .btn.pri", "完成合併");
  await until(() => r.git("log", "-1", "--format=%P").split(" ").length === 2);
  expect(r.git("log", "-1", "--format=%P").split(" ").length, 2, "完成合併");
  await shot("完成合併");
};
