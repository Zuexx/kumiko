import { renameSync, rmSync } from "node:fs";
import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.basic("missing-repo");
  const away = r.dir + "-away";
  rmSync(away, { recursive: true, force: true });
  await open(r.dir);
  await s.wait(".rows .msg", "main 再一筆");

  renameSync(r.dir, away);
  await s.exec("setTimeout(() => location.reload(), 0);");
  await s.wait(".missing-repo h3", "找不到這個儲存庫");
  await s.wait(".missing-repo .path", r.dir);
  log("儲存庫搬走後重新開啟：顯示找不到");
  await shot("找不到儲存庫");

  renameSync(away, r.dir);
  await s.click(".missing-repo .btn.pri", "重試");
  await s.gone(".missing-repo");
  await s.wait(".rows .msg", "main 再一筆");
  log("搬回來按重試：重新讀取");
  await shot("重試後");
};
