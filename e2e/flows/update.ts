import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { sleep } from "../driver.ts";
import { HOLD, emit, fakedCalls, stillThere } from "../fakes.ts";

const INFO = { current: "0.9.0", version: "9.9.9", notes: "- 修正 A\n- 新增 B" };

export default async ({ s, shot, open, fake, log }: Ctx) => {
  const r = Repo.basic("update");
  await fake("update_check", null);
  await open(r.dir);
  await sleep(6000);
  expect((await fakedCalls(s, "update_check")).length, 1, "開啟約 5 秒後自動檢查一次");
  expect(await s.exec<boolean>(`return !!document.querySelector(".update-pill");`), false, "已是最新版不顯示新版按鈕");
  log("開啟約 5 秒後自動檢查一次；已是最新版時不顯示新版按鈕");

  await emit(s, "show-about", null);
  await s.click(".about .about-update .btn", "檢查更新");
  await s.wait(".about .about-update .dsub", "已經是最新版");
  await fake("update_check", INFO);
  await s.click(".about .about-update .btn", "檢查更新");
  await s.wait(".about .about-update .update-new", "有新版 9.9.9");
  await shot("關於視窗手動檢查");
  await s.keys("Escape");
  await s.gone(".about");
  log("關於視窗手動檢查：先是最新版，再檢查出新版");

  await s.click(".update-pill", "新版 9.9.9");
  await s.wait(".update-dlg .mtitle", "有新版 Kumiko");
  await s.wait(".update-dlg .update-notes li", "新增 B");
  await shot("更新對話框");
  await s.keys("Escape");
  await s.gone(".update-dlg");
  await s.wait(".update-pill", "新版 9.9.9");
  log("新版按鈕打開更新對話框，Esc 關掉");

  await s.click(".update-pill");
  await s.click(".update-dlg .btn.pri", "更新並重新開啟");
  await s.wait(".update-dlg .update-err");
  await s.wait(".update-dlg .btn.pri", "重試");
  await shot("安裝失敗");
  log("安裝失敗（瀏覽器模式不執行 update_install）：顯示錯誤，按鈕變重試");

  await fake("update_install", HOLD);
  await s.click(".update-dlg .btn.pri", "重試");
  await s.wait(".update-dlg .mtitle", "正在更新到 9.9.9");
  await emit(s, "update-progress", { done: 512 * 1024, total: 1024 * 1024 });
  await s.wait(".update-dlg .update-bar i[style*='50%']");
  await s.keys("Escape");
  await sleep(300);
  await stillThere(s, ".update-dlg .mtitle", "下載中按 Esc 不關", "正在更新到 9.9.9");
  await shot("下載中");
  log("下載進度跟著 update-progress 事件更新；下載中按 Esc 不關");
};
