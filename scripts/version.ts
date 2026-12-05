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

export function pushArgs(tag: string): string[] {
  return ["push", "--atomic", "origin", "main", tag];
}

export function recoveryHint(stage: "files" | "commit" | "tag", tag: string): string {
  switch (stage) {
    case "files":
      return "版號檔案已改、還沒提交。要還原：git checkout -- .";
    case "commit":
      return "版本提交已建立、還沒打 tag。要退回：git reset --hard HEAD~1";
    case "tag":
      return `提交與 tag 都在本機、還沒推送上去。修好網路或登入後重推：git push --atomic origin main ${tag}\n要放棄這一版：git tag -d ${tag} && git reset --hard HEAD~1`;
  }
}
