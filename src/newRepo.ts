// 建立新儲存庫的純邏輯：版面設定、名稱檢查、GitHub 名稱、白話說明、錯誤訊息。
import { adoErrText } from "./accounts";
import { tr } from "./i18n";

export type NewRepoView = "A" | "B" | "C";
export const NEW_REPO_VIEWS: { id: NewRepoView; label: string }[] = [
  { id: "A", label: tr("對話框") },
  { id: "B", label: tr("就地展開") },
  { id: "C", label: tr("分步驟") },
];

/** 後端忽略清單範本的代號；「通用」是中文代號，顯示時才翻 */
export const templateLabel = (t: string) => (t === "通用" ? tr("通用") : t); // i18n-ok 範本代號

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadNewRepoView(s: KV | undefined = ls()): NewRepoView {
  try {
    const v = s?.getItem("kumiko.newRepoView");
    if (v === "A" || v === "B" || v === "C") return v;
  } catch { /* 無法存取時用預設 */ }
  return "A";
}
export function saveNewRepoView(v: NewRepoView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.newRepoView", v); } catch { /* 忽略 */ }
}

// ---------- 名稱 ----------

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** 資料夾名稱（兩個平台都能用） */
export function localNameError(name: string): string | null {
  const n = name.trim();
  if (!n) return tr("請輸入名稱");
  if (/[<>:"/\\|?*\x00-\x1f]/.test(n)) return tr("名稱不能有 < > : \" / \\ | ? * 這些字元");
  if (RESERVED.test(n)) return tr("{n} 是 Windows 的保留名稱", { n });
  if (/[. ]$/.test(n)) return tr("名稱結尾不能是點或空白");
  return null;
}

/** GitHub 會把英數、. _ - 以外的字元換成 -；先照做讓使用者看到實際名稱 */
export function ghName(name: string): string {
  return name.trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
}

/** 名稱被用掉時的建議：x → x-2，x-2 → x-3 */
export function suggestName(name: string): string {
  const m = /^(.*)-(\d+)$/.exec(name);
  return m ? `${m[1]}-${Number(m[2]) + 1}` : `${name}-2`;
}

export function joinPath(parent: string, name: string, windows: boolean): string {
  const s = windows ? "\\" : "/";
  const p = parent.replace(/[\\/]+$/, "");
  return `${p}${s}${name}`;
}

/** 路徑最後一段（儲存庫資料夾名稱） */
export const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";

/** 看起來像 git 遠端網址：https://、ssh://、git@host:path、或本機路徑 */
export function remoteUrlError(u: string): string | null {
  const s = u.trim();
  if (!s) return tr("請輸入遠端網址");
  if (/\s/.test(s)) return tr("網址不能有空白");
  if (/^(https?|ssh|git|file):\/\/\S+/i.test(s) || /^[\w.-]+@[\w.-]+:\S+/.test(s) || /^([A-Za-z]:)?[\\/]/.test(s)) return null;
  return tr("看起來不像遠端網址");
}

// ---------- 白話說明 ----------

export interface DirInfo { exists: boolean; isRepo: boolean; files: number }
export interface PlanInput {
  path: string;
  branch: string;
  gitignore: string | null;
  readme: boolean;
  dir: DirInfo;
  commitExisting: boolean;
  github: { owner: string; name: string; private: boolean } | null;
}

/** 和後端 init_with 的規則一致：有檔案時看 commitExisting，否則有 README 或忽略清單才提交 */
export function willCommit(p: Pick<PlanInput, "dir" | "readme" | "gitignore" | "commitExisting">): boolean {
  return p.dir.files > 0 ? p.commitExisting : p.readme || !!p.gitignore;
}

/** 按下建立後會做的事 */
export function planLines(p: PlanInput): string[] {
  const has = p.dir.files > 0;
  const out = [
    !p.dir.exists
      ? tr("建立資料夾 {path}，在裡面建立 git 儲存庫，主要分支 {branch}", { path: p.path, branch: p.branch })
      : tr("在 {path} 建立 git 儲存庫，主要分支 {branch}{v}", { path: p.path, branch: p.branch, v: has ? tr("（原本的檔案不會動）") : "" }),
  ];
  const commit = willCommit(p);
  const ignore = p.gitignore ? tr("{gitignore} 的忽略清單", { gitignore: templateLabel(p.gitignore) }) : "";
  if (has) {
    out.push(commit
      ? (ignore ? tr("加入 {ignore}，把現有 {n} 個檔案做成第一筆提交", { ignore, n: p.dir.files }) : tr("把現有 {n} 個檔案做成第一筆提交", { n: p.dir.files }))
      : (ignore ? tr("加入 {ignore}，先不提交，現有 {n} 個檔案留在「變更」裡", { ignore, n: p.dir.files }) : tr("先不提交，現有 {n} 個檔案留在「變更」裡", { n: p.dir.files })));
  } else {
    const adds = [p.readme ? "README.md" : "", ignore].filter(Boolean).join(tr("、"));
    out.push(adds ? tr("加入 {adds}，做成第一筆提交", { adds }) : tr("先不提交，儲存庫是空的"));
  }
  if (p.github) {
    const g = p.github;
    const push = commit ? tr("，推送 {branch}", { branch: p.branch }) : tr("（還沒有提交，先不推送）");
    out.push(g.private
      ? tr("在 GitHub 建立私有儲存庫 {owner}/{name}，設成 origin{push}", { owner: g.owner, name: g.name, push })
      : tr("在 GitHub 建立公開儲存庫 {owner}/{name}，設成 origin{push}", { owner: g.owner, name: g.name, push }));
  }
  out.push(tr("開啟這個儲存庫"));
  return out;
}

// ---------- 錯誤 ----------

const ERR: Record<string, string> = {
  NEW_REPO_IS_REPO: tr("這個資料夾已經是 git 儲存庫，直接開啟就好"),
  NEW_REPO_NOT_DIR: tr("這個位置是檔案，不是資料夾"),
  NEW_REPO_BAD_BRANCH: tr("分支名稱不合法"),
  NEW_REPO_BAD_TEMPLATE: tr("沒有這個忽略清單範本"),
  NEW_REPO_NO_IDENTITY: tr("git 還不知道你是誰，沒辦法提交。請先在終端機設定 git config --global user.name 和 user.email"),
  NEW_REPO_TAKEN: tr("GitHub 上已經有這個名稱的儲存庫了"),
  NEW_REPO_NET: tr("推送失敗：連不上 GitHub"),
};

export function newRepoErr(code: string): string {
  if (ERR[code]) return ERR[code];
  if (code.startsWith("NEW_REPO_PUSH:")) return tr("推送失敗：{v}", { v: code.slice(14) });
  if (code.startsWith("NEW_REPO_FAILED:")) return tr("建立失敗：{v}", { v: code.slice(16) });
  if (code === "GH_AUTH_EXPIRED") return tr("GitHub 帳號已失效，請到設定 → 帳號重新登入");
  return adoErrText(code);
}
