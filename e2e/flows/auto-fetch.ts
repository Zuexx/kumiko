// 定時自動擷取：開啟後幾秒內自動擷取，看到遠端新提交（拉取按鈕標數字、擷取下方顯示「剛剛」）；連不上時顯示原因；設定頁的間隔
import type { Ctx } from "../harness.ts";
import { Repo, ROOT } from "../repo.ts";
import { expect } from "../expect.ts";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.basic("auto-fetch");
  const bare = join(ROOT, "auto-fetch-remote.git");
  rmSync(bare, { recursive: true, force: true });
  mkdirSync(bare, { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  r.git("remote", "add", "origin", bare);
  r.git("push", "-q", "-u", "origin", "main");
  // 別人推了兩筆
  const other = new Repo(join(ROOT, "auto-fetch-other"));
  rmSync(other.dir, { recursive: true, force: true });
  execFileSync("git", ["clone", "-q", bare, other.dir]);
  other.git("config", "user.name", "同事");
  other.git("config", "user.email", "x@kumiko.invalid");
  other.commit("同事一");
  other.commit("同事二");
  other.git("push", "-q");

  await open(r.dir);
  await s.wait("button.tb .sub", "擷取中…", 8000).catch(() => {});
  await s.wait("button.tb .sub", "剛剛", 15000);
  await s.wait("button.tb .badge", "2");
  expect(r.git("rev-list", "--count", "main..origin/main"), "2", "自動擷取後落後");
  expect(r.git("log", "-1", "--format=%s"), "main 再一筆", "本機分支沒動");
  log("開啟後自動擷取：拉取按鈕標 2，擷取下方「剛剛」");
  await shot("自動擷取後");

  // 連不上：換成不存在的位址，手動擷取看提示
  r.git("remote", "set-url", "origin", "https://127.0.0.1:9/nope.git");
  await s.click("button.tb", "擷取");
  await s.wait("button.tb .sub.warn", "連不上", 20000);
  await s.wait("button.tb .badge.warn", "!");
  log("連不上時擷取下方顯示「連不上」並帶驚嘆號");
  await shot("連不上");

  await s.click("button.tb", "設定");
  await s.wait(".fetch-seg button.on", "10 分鐘");
  await s.exec(`[...document.querySelectorAll(".page h3")].find((e) => e.textContent === "自動擷取")?.scrollIntoView({ block: "center" });`);
  await shot("設定頁");
};
