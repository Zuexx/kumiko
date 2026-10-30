// 出版腳本用的純函式：算下一個版號、檢查能不能出版。

export type RepoState = { branch: string; dirty: boolean; behind: number; ahead: number };

const BETA = /^(\d+)\.(\d+)\.(\d+)-beta\.(\d+)$/;

function parse(v: string): number[] {
  const m = BETA.exec(v.trim());
  if (!m) throw new Error(`版號「${v}」不是 X.Y.Z-beta.N 的格式（目前一律是 beta）`);
  return m.slice(1).map(Number);
}

/** bump 省略＝beta 加一；patch／minor／major 進位後從 beta.1 開始；也可直接給 X.Y.Z-beta.N。 */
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

/** null＝可以出版；否則回中文原因。 */
export function checkClean(s: RepoState): string | null {
  if (s.branch !== "main") return `目前在「${s.branch}」，出版只能在 main 上做。`;
  if (s.dirty) return "工作目錄有未提交的變更，請先提交或收起來。";
  if (s.behind > 0) return `main 落後 origin ${s.behind} 個提交，請先拉取。`;
  if (s.ahead > 0) return `main 有 ${s.ahead} 個提交還沒推送，請先推送。`;
  return null;
}
