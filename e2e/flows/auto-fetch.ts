import type { Ctx } from "../harness.ts";
import { Repo, ROOT } from "../repo.ts";
import { expect } from "../expect.ts";
import { sleep } from "../driver.ts";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export default async ({ s, shot, open, prefs, log }: Ctx) => {
  const r = Repo.basic("auto-fetch");
  const bare = join(ROOT, "auto-fetch-remote.git");
  rmSync(bare, { recursive: true, force: true });
  mkdirSync(bare, { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  r.git("remote", "add", "origin", bare);
  r.git("push", "-q", "-u", "origin", "main");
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

  const withRemote = (name: string) => {
    const repo = Repo.basic(name);
    const origin = join(ROOT, `${name}-remote.git`);
    rmSync(origin, { recursive: true, force: true });
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
    repo.git("remote", "add", "origin", origin);
    repo.git("push", "-q", "-u", "origin", "main");
    const peer = new Repo(join(ROOT, `${name}-peer`));
    rmSync(peer.dir, { recursive: true, force: true });
    execFileSync("git", ["clone", "-q", origin, peer.dir]);
    peer.git("config", "user.name", "同事");
    peer.git("config", "user.email", "x@kumiko.invalid");
    const push = (msg: string) => { peer.commit(msg); peer.git("push", "-q"); };
    push("同事一");
    return { repo, push, behind: () => repo.git("rev-list", "--count", "main..origin/main") };
  };
  const until = async (probe: () => boolean, ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end && !probe();) await sleep(200);
  };
  const front = withRemote("auto-fetch-front");
  const back = withRemote("auto-fetch-back");
  await open(front.repo.dir, back.repo.dir);
  await s.keys("Control", "2");
  await s.wait(".page:not(.hidden) .rtabs .rt.on .nm", "auto-fetch-back");
  await s.keys("Control", "1");
  await s.wait(".page:not(.hidden) .rtabs .rt.on .nm", "auto-fetch-front");
  await until(() => front.behind() === "1", 10000);
  await sleep(3000);
  expect(front.behind(), "1", "目前分頁開啟後自動擷取");
  expect(back.behind(), "0", "背景分頁（已經開過）不自動擷取");
  await s.keys("Control", "2");
  await s.wait(".page:not(.hidden) .rtabs .rt.on .nm", "auto-fetch-back");
  await until(() => back.behind() === "1", 8000);
  expect(back.behind(), "1", "切到分頁時馬上擷取，不等 30 秒那一輪");
  log("背景分頁不擷取，切過去時馬上擷取");

  await prefs({ "kumiko.fetchInterval": "0" });
  back.push("同事二");
  await sleep(4000);
  expect(back.behind(), "1", "自動擷取關閉時不擷取");
  await s.click("button.tb", "設定");
  await s.click(".fetch-seg button", "5 分鐘");
  await s.keys("Escape");
  await s.gone(".settings");
  await until(() => back.behind() === "2", 8000);
  expect(back.behind(), "2", "打開自動擷取後馬上擷取");
  log("設定裡打開自動擷取：回到儲存庫馬上擷取");
};
