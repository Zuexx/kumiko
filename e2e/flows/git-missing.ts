import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";

export default async ({ s, shot, open, fake, log }: Ctx) => {
  const r = Repo.basic("git-missing");
  await fake("git_check", false);
  await open(r.dir);
  await s.wait(".gitmissing", "重新檢查");
  log("找不到 git 時顯示提示（用 fake 讓 git_check 回 false；真的拿掉 git 列進驗收）");
  await shot("找不到 git");

  await fake("git_check", true);
  await s.click(".gitmissing .btn", "重新檢查");
  await s.gone(".gitmissing");
  log("裝好後按重新檢查，提示消失");
};
