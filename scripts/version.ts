export type RepoState = { branch: string; dirty: boolean; behind: number; ahead: number };

const BETA = /^(\d+)\.(\d+)\.(\d+)-beta\.(\d+)$/;

function parse(v: string): number[] {
  const m = BETA.exec(v.trim());
  if (!m) throw new Error(`版號「${v}」不是 X.Y.Z-beta.N 的格式（目前一律是 beta）`);
  return m.slice(1).map(Number);
}

export function nextVersion(current: string, bump: string = "beta"): string {
  const [x, y, z, n] = parse(current);
  switch (bump) {
    case "beta": return `${x}.${y}.${z}-beta.${n + 1}`;
    case "patch": return `${x}.${y}.${z + 1}-beta.1`;
    case "minor": return `${x}.${y + 1}.0-beta.1`;
    case "major": return `${x + 1}.0.0-beta.1`;
    default:
      parse(bump);
      return bump.trim();
  }
}

export function checkClean(s: RepoState): string | null {
  if (s.branch !== "main") return `目前在「${s.branch}」，出版只能在 main 上做。`;
  if (s.dirty) return "工作目錄有未提交的變更，請先提交或收起來。";
  if (s.behind > 0) return `main 落後 origin ${s.behind} 個提交，請先拉取。`;
  if (s.ahead > 0) return `main 有 ${s.ahead} 個提交還沒推送，請先推送。`;
  return null;
}

export function commandFor(cmd: string, platform: string): { file: string; shell: boolean } {
  if (platform === "win32" && cmd === "pnpm") return { file: "pnpm.cmd", shell: true };
  return { file: cmd, shell: false };
}

export type Stage = "branch" | "commit" | "pushed" | "pr" | "merged" | "tag";

export function releaseBranch(tag: string): string {
  return `release/${tag}`;
}

export function releaseCommands(tag: string) {
  const branch = releaseBranch(tag);
  return {
    branch: ["switch", "-c", branch],
    pushBranch: ["push", "-u", "origin", branch],
    createPr: ["pr", "create", "--base", "main", "--head", branch, "--title", `版本 ${tag.slice(1)}`, "--body", `出版 ${tag}：CI 過了就合併，合併後在 main 打 tag ${tag}，推 tag 觸發打包。`],
    watchChecks: ["pr", "checks", branch, "--watch", "--fail-fast"],
    merge: (head: string) => ["pr", "merge", branch, "--merge", "--delete-branch", "--match-head-commit", head],
    tag: (commit: string) => ["tag", tag, commit],
    pushTag: ["push", "origin", tag],
  };
}

function tagMergedMain(tag: string): string {
  return `git switch main && git fetch origin main && git merge --ff-only origin/main && git tag ${tag} && git push origin ${tag}`;
}

export function recoveryHint(stage: Stage, tag: string): string {
  const branch = releaseBranch(tag);
  const dropLocal = `git switch main && git branch -D ${branch}`;
  switch (stage) {
    case "branch":
      return `已開分支 ${branch}，版號檔案可能改了、還沒提交。要還原：git checkout -- . && ${dropLocal}`;
    case "commit":
      return `版本提交在本機分支 ${branch}、還沒推上去。修好網路或登入後重推：git push -u origin ${branch}\n要放棄這一版：${dropLocal}`;
    case "pushed":
      return `分支 ${branch} 已推上去、PR 還沒開。重開 PR：gh pr create --base main --head ${branch} --fill\n要放棄這一版：git push origin --delete ${branch} && ${dropLocal}`;
    case "pr":
      return `PR 已開，但 CI 沒過或合不進去。看檢查：gh pr checks ${branch}\n修好、合併後補 tag：${tagMergedMain(tag)}\n要放棄這一版：gh pr close ${branch} --delete-branch && ${dropLocal}`;
    case "merged":
      return `版本提交已合併進 main、還沒打 tag。補 tag：${tagMergedMain(tag)}`;
    case "tag":
      return `tag ${tag} 在本機、還沒推上去。修好網路或登入後重推：git push origin ${tag}`;
  }
}
