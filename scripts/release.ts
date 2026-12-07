import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { checkClean, commandFor, nextVersion, recoveryHint, releaseBranch, releaseCommands, type RepoState, type Stage } from "./version.ts";

function out(cmd: string, args: string[]): string {
  return execFileSync(cmd, args, { encoding: "utf8" }).trim();
}

function run(cmd: string, args: string[]) {
  const { file, shell } = commandFor(cmd, process.platform);
  execFileSync(file, args, { stdio: "inherit", shell });
}

function sleep(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function waitForChecks(pr: string) {
  for (let i = 0; i < 60; i++) {
    const count = out("gh", ["pr", "view", pr, "--json", "statusCheckRollup", "--jq", ".statusCheckRollup | length"]);
    if (Number(count) > 0) return;
    sleep(5000);
  }
  throw new Error("等了 5 分鐘，PR 還是沒有任何 CI 檢查。");
}

function stop(msg: string): never {
  console.error(`停止出版：${msg}`);
  process.exit(1);
}

function repoState(): RepoState {
  run("git", ["fetch", "origin", "main"]);
  const branch = out("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  const dirty = out("git", ["status", "--porcelain"]) !== "";
  const [behind, ahead] = out("git", ["rev-list", "--left-right", "--count", "origin/main...HEAD"])
    .split(/\s+/)
    .map(Number);
  return { branch, dirty, behind, ahead };
}

const reason = repoState();
const why = checkClean(reason);
if (why) stop(why);

const pkgPath = "package.json";
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
let version: string;
try {
  version = nextVersion(pkg.version, process.argv[2]);
} catch (e) {
  stop((e as Error).message);
}
const tag = `v${version}`;
if (out("git", ["tag", "--list", tag]) !== "" || out("git", ["ls-remote", "--tags", "origin", `refs/tags/${tag}`]) !== "") {
  stop(`tag ${tag} 已經存在，請指定別的版號。`);
}
const branch = releaseBranch(tag);
if (out("git", ["ls-remote", "--heads", "origin", branch]) !== "") stop(`遠端已經有分支 ${branch}，先處理掉它。`);
const cmd = releaseCommands(tag);

console.log(`準備出版 ${tag}，先跑測試…`);
try {
  run("pnpm", ["test"]);
  run("pnpm", ["test:rust"]);
} catch {
  stop("測試沒有全過，沒有改任何檔案。");
}

let stage: Stage | null = null;
try {
  run("git", cmd.branch);
  stage = "branch";
  pkg.version = version;
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  const cargoPath = "src-tauri/Cargo.toml";
  const cargo = readFileSync(cargoPath, "utf8");
  const updated = cargo.replace(/(\[package\][^[]*?\nversion\s*=\s*)"[^"]*"/, `$1"${version}"`);
  if (updated === cargo) throw new Error("在 Cargo.toml 找不到 [package] 的 version。");
  writeFileSync(cargoPath, updated);
  run("cargo", ["update", "-p", "kumiko", "--offline", "--manifest-path", cargoPath]);

  run("git", ["commit", "-am", `版本 ${version}`]);
  stage = "commit";
  const head = out("git", ["rev-parse", "HEAD"]);
  run("git", cmd.pushBranch);
  stage = "pushed";
  const pr = out("gh", cmd.createPr).split("\n").pop() ?? "";
  console.log(pr);
  stage = "pr";
  console.log("等 CI 跑完（e2e 約 15 分鐘）…");
  waitForChecks(pr);
  run("gh", cmd.watchChecks);
  run("gh", cmd.merge(head));
  stage = "merged";
  const merged = out("gh", ["pr", "view", pr, "--json", "mergeCommit", "--jq", ".mergeCommit.oid"]);
  run("git", ["fetch", "origin", "main"]);
  run("git", ["switch", "main"]);
  run("git", ["merge", "--ff-only", "origin/main"]);
  run("git", cmd.tag(merged));
  stage = "tag";
  run("git", cmd.pushTag);
} catch (e) {
  const hint = stage ? `\n${recoveryHint(stage, tag)}` : "";
  stop(`${(e as Error).message.split("\n")[0]}${hint}`);
}
console.log(`已推送 ${tag}，雲端打包中：https://github.com/Zuexx/kumiko/actions`);
