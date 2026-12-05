import type { Ctx } from "../harness.ts";
import { Repo, ROOT } from "../repo.ts";
import { expect } from "../expect.ts";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const until = async (probe: () => boolean) => {
  for (let i = 0; i < 100 && !probe(); i++) await new Promise((ok) => setTimeout(ok, 100));
};

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.basic("push-rejected");
  const bare = join(ROOT, "push-rejected-remote.git");
  rmSync(bare, { recursive: true, force: true });
  mkdirSync(bare, { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  r.git("remote", "add", "origin", bare);
  r.git("push", "-q", "-u", "origin", "main");
  const other = new Repo(join(ROOT, "push-rejected-other"));
  rmSync(other.dir, { recursive: true, force: true });
  execFileSync("git", ["clone", "-q", bare, other.dir]);
  other.git("config", "user.name", "同事");
  other.git("config", "user.email", "x@kumiko.invalid");
  other.commit("同事的提交");
  other.git("push", "-q");
  r.commit("我的提交");
  const remoteHead = () => execFileSync("git", ["rev-parse", "main"], { cwd: bare, encoding: "utf8" }).trim();
  const before = remoteHead();
  await open(r.dir);

  await s.click("button.tb", "推送");
  await s.wait(".aconfirm.danger", "推送被拒絕");
  await s.wait(".aconfirm .alist", "同事的提交");
  expect(await s.exec<boolean>(`return [...document.querySelectorAll(".aconfirm .macts button")].find((b) => b.textContent === "強制推送").disabled;`), true, "沒勾確認不能強制推送");
  await shot("A 推送被拒");
  await s.keys("Escape");
  await s.gone(".aconfirm");
  expect(remoteHead(), before, "Esc 取消後遠端沒變");
  log("推送被拒：列出遠端多的提交，Esc 取消");

  await s.click("button.tb", "推送");
  await s.wait(".aconfirm.danger", "推送被拒絕");
  expect(await s.exec<boolean>(`return document.querySelector(".aconfirm .aack input").checked;`), false, "重新打開時確認沒勾");
  await s.click(".aconfirm .aack input");
  await s.click(".aconfirm .macts button.red", "強制推送");
  await s.gone(".aconfirm");
  await until(() => remoteHead() === r.git("rev-parse", "main"));
  expect(remoteHead(), r.git("rev-parse", "main"), "強制推送後遠端和本機一樣");
  log("勾確認後強制推送，遠端變成本機的");
  await shot("強制推送後");
};
