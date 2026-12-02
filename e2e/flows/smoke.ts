// 啟動、歡迎頁、開啟儲存庫看到提交圖
import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";

export default async ({ s, shot, open, reset, log }: Ctx) => {
  await reset();
  await s.wait(".brand", "Kumiko");
  await shot("歡迎頁");

  const r = Repo.basic("smoke");
  await open(r.dir);
  await s.wait(".rows .msg", "main 再一筆");
  await s.wait(".rows .msg", "feature 二");
  log("提交圖顯示 main 與 feature");
  await shot("提交圖");
};
