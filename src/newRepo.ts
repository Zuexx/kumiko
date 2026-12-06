import { adoErrText } from "./accounts";
import { tr, verbatim } from "./i18n";

export type NewRepoView = "A" | "B" | "C";
export const NEW_REPO_VIEWS: { id: NewRepoView; label: string }[] = [
  { id: "A", label: tr("對話框") },
  { id: "B", label: tr("就地展開") },
  { id: "C", label: tr("分步驟") },
];

export const GENERAL_TEMPLATE = verbatim("通用");
export const COUNT_FILES_UP_TO = 10_000;
export const templateLabel = (t: string) => (t === GENERAL_TEMPLATE ? tr("通用") : t);

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadNewRepoView(s: KV | undefined = ls()): NewRepoView {
  try {
    const v = s?.getItem("kumiko.newRepoView");
    if (v === "A" || v === "B" || v === "C") return v;
  } catch {}
  return "A";
}
export function saveNewRepoView(v: NewRepoView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.newRepoView", v); } catch {}
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function localNameError(name: string): string | null {
  const n = name.trim();
  if (!n) return tr("請輸入名稱");
  if (/[<>:"/\\|?*\x00-\x1f]/.test(n)) return tr("名稱不能有 < > : \" / \\ | ? * 這些字元");
  if (RESERVED.test(n)) return tr("{n} 是 Windows 的保留名稱", { n });
  if (/[. ]$/.test(n)) return tr("名稱結尾不能是點或空白");
  return null;
}

export function ghName(name: string): string {
  return name.trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
}

export function suggestName(name: string): string {
  const m = /^(.*)-(\d+)$/.exec(name);
  return m ? `${m[1]}-${Number(m[2]) + 1}` : `${name}-2`;
}

export function joinPath(parent: string, name: string, windows: boolean): string {
  const s = windows ? "\\" : "/";
  const p = parent.replace(/[\\/]+$/, "");
  return `${p}${s}${name}`;
}

export const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";

export function remoteUrlError(u: string): string | null {
  const s = u.trim();
  if (!s) return tr("請輸入遠端網址");
  if (/\s/.test(s)) return tr("網址不能有空白");
  if (/^(https?|ssh|git|file):\/\/\S+/i.test(s) || /^[\w.-]+@[\w.-]+:\S+/.test(s) || /^([A-Za-z]:)?[\\/]/.test(s)) return null;
  return tr("看起來不像遠端網址");
}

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

export function willCommit(p: Pick<PlanInput, "dir" | "readme" | "gitignore" | "commitExisting">): boolean {
  return p.dir.files > 0 ? p.commitExisting : p.readme || !!p.gitignore;
}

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
