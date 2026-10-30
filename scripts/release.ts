// 出新版：node scripts/release.ts [beta|patch|minor|major|X.Y.Z-beta.N]
// 檢查 → 跑測試 → 改版號 → 提交、打 tag → 推送（推 tag 會觸發雲端打包）。
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { checkClean, commandFor, nextVersion, pushArgs, recoveryHint, type RepoState } from "./version.ts";

function out(cmd: string, args: string[]): string {
  return execFileSync(cmd, args, { encoding: "utf8" }).trim();
}

function run(cmd: string, args: string[]) {
  const { file, shell } = commandFor(cmd, process.platform);
  execFileSync(file, args, { stdio: "inherit", shell });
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
if (out("git", ["tag", "--list", tag]) !== "") stop(`tag ${tag} 已經存在，請指定別的版號。`);

console.log(`準備出版 ${tag}，先跑測試…`);
try {
  run("pnpm", ["test"]);
  run("pnpm", ["test:rust"]);
} catch {
  stop("測試沒有全過，沒有改任何檔案。");
}

let stage: "files" | "commit" | "tag" | null = null;
try {
  pkg.version = version;
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  stage = "files";
  const cargoPath = "src-tauri/Cargo.toml";
  const cargo = readFileSync(cargoPath, "utf8");
  // 只改 [package] 段落裡的第一個 version。
  const updated = cargo.replace(/(\[package\][^[]*?\nversion\s*=\s*)"[^"]*"/, `$1"${version}"`);
  if (updated === cargo) throw new Error("在 Cargo.toml 找不到 [package] 的 version。");
  writeFileSync(cargoPath, updated);
  run("cargo", ["update", "-p", "kumiko", "--offline", "--manifest-path", cargoPath]);

  run("git", ["commit", "-am", `版本 ${version}`]);
  stage = "commit";
  run("git", ["tag", tag]);
  stage = "tag";
  run("git", pushArgs(tag));
} catch (e) {
  const hint = stage ? `\n${recoveryHint(stage, tag)}` : "";
  stop(`${(e as Error).message.split("\n")[0]}${hint}`);
}
console.log(`已推送 ${tag}，雲端打包中：https://github.com/Zuexx/kumiko/actions`);
