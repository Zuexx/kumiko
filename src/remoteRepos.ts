import type { Account, GhAccount, GhState, RemoteRepo } from "./ipc/types";
import { adoErrText, errWithAccount, GH_TOKEN_UNAVAILABLE } from "./accounts";
import { tr } from "./i18n";

export type Service = "github" | "ado" | "gitlab";
export interface RepoGroup { id: string; title: string; repos: RemoteRepo[] }

const byName = (a: string, b: string) => a.toLowerCase().localeCompare(b.toLowerCase());

export function groupRepos(repos: RemoteRepo[]): RepoGroup[] {
  const map = new Map<string, RepoGroup>();
  for (const r of repos) {
    const id = r.group === "mine" ? "mine" : `${r.group}:${r.owner.toLowerCase()}`;
    let g = map.get(id);
    if (!g) {
      const title = r.group === "mine" ? tr("我的") : r.group === "org" ? tr("組織 · {owner}", { owner: r.owner }) : r.group === "collab" ? tr("協作 · {owner}", { owner: r.owner }) : r.owner;
      g = { id, title, repos: [] };
      map.set(id, g);
    }
    g.repos.push(r);
  }
  const all = [...map.values()];
  const kind = (k: RemoteRepo["group"]) => all.filter((g) => g.repos[0].group === k);
  const sorted = (k: RemoteRepo["group"]) => kind(k).sort((a, b) => byName(a.repos[0].owner, b.repos[0].owner));
  return [...kind("mine"), ...sorted("org"), ...sorted("collab"), ...kind("ado"), ...kind("gitlab")];
}

export function filterRepos(repos: RemoteRepo[], q: string): RemoteRepo[] {
  const t = q.trim().toLowerCase();
  if (!t) return repos;
  return repos.filter((r) => [r.name, r.owner, r.project ?? "", r.description ?? ""].some((s) => s.toLowerCase().includes(t)));
}

const trimSep = (p: string) => p.replace(/[\\/]+$/, "");

export function defaultCloneRoot(home: string, windows: boolean): string {
  const s = windows ? "\\" : "/";
  return [trimSep(home), "Documents", "GitHub"].join(s);
}

export function cloneTarget(root: string, repo: RemoteRepo, byOwner: boolean, windows: boolean): string {
  const mid = !byOwner ? [] : repo.service === "ado" ? [repo.owner, repo.project ?? ""].filter(Boolean)
    : repo.service === "gitlab" ? (repo.project ?? "").split("/").filter(Boolean) : [repo.owner];
  return [trimSep(root), ...mid, repo.name].join(windows ? "\\" : "/");
}

export function cloneTitle(repo: RemoteRepo): string {
  return `${repo.service === "gitlab" ? repo.project ?? repo.owner : repo.owner}/${repo.name}`;
}

export function chipAccount(gh: GhState | null): GhAccount | null {
  if (!gh || gh.accounts.length < 2) return null;
  return gh.accounts.find((a) => a.login === gh.active) ?? null;
}

export function connectedServices(gh: GhState | null, accounts: Account[]): Service[] {
  const out: Service[] = [];
  if (gh && gh.accounts.length > 0) out.push("github");
  if (accounts.some((a) => a.service === "ado")) out.push("ado");
  if (accounts.some((a) => a.service === "gitlab")) out.push("gitlab");
  return out;
}

export function pickService(saved: string | null, services: Service[]): Service | null {
  return services.find((s) => s === saved) ?? services[0] ?? null;
}

const TO_SETTINGS = new Set(["GH_AUTH_EXPIRED", "GH_NO_ACCOUNT", "ADO_AUTH", "ADO_SCOPE", "ADO_NO_ACCOUNT", "GL_AUTH", "GL_SCOPE", "GL_NO_ACCOUNT"]);

export function listErrText(code: string, login: string | null): { text: string; settings: boolean } {
  const text = code === "ADO_AUTH" ? tr("Azure DevOps 權杖失效，請換一組新的") : login ? errWithAccount(code, login) : adoErrText(code);
  return { text, settings: TO_SETTINGS.has(code) || code.startsWith(GH_TOKEN_UNAVAILABLE) };
}

export function netToast(kind: "push" | "force" | "pull", target: string, login: string | null): string {
  if (kind === "pull") return login ? tr("已用 {login} 拉取 {target}", { login, target }) : tr("已拉取");
  if (kind === "push") return login ? tr("已用 {login} 推送到 {target}", { login, target }) : tr("已推送");
  return login ? tr("已用 {login} 強制推送到 {target}", { login, target }) : tr("已強制推送到 {target}", { target });
}
