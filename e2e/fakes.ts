import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { poll, type Driver } from "./driver.ts";

export const reject = (err: string) => ({ $reject: err });

export const HOLD = { $hold: true } as const;

export const fakedCalls = (s: Driver, cmd: string) =>
  s.exec<Record<string, unknown>[]>(`return window.__e2eFaked.filter((c) => c.cmd === arguments[0]).map((c) => c.args ?? {});`, cmd);

export const emit = (s: Driver, event: string, payload: unknown) =>
  s.exec(`return window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: arguments[0], payload: arguments[1] });`, event, payload);

export const ghRepo = (name: string) => ({
  kind: "ok", repo: { host: "github.com", owner: "kumiko", name, defaultBranch: "main", mergeWays: ["merge", "squash"], autoMerge: false, viewer: "me" },
});

export const ghUser = (login: string, ghLogins: string[] = []) => ({
  active: login, accounts: [{ login, avatar: "", source: "kumiko", invalid: false, ghGone: false }], ghLogins,
});

export const remoteRepo = (owner: string, name: string, cloneUrl: string, extra: Record<string, unknown> = {}) => ({
  service: "github", key: `gh:${owner}/${name}`, owner, name, project: null, group: "mine", private: false, description: null,
  language: null, pushedAt: "2026-12-01T00:00:00Z", cloneUrl, localPath: null, ...extra,
});

export const adoAccount = (org: string, name: string) => ({
  service: "ado", org, id: org, name, email: `${name.toLowerCase()}@${org}.invalid`, expires: null, missing: false, username: "", aliases: [], invalid: false,
});

export const gitlabAccount = (host: string, username: string, aliases: string[] = []) => ({
  service: "gitlab", org: host, id: "2", name: "Alice Chen", email: `${username}@example.invalid`, expires: "2027-10-12", missing: false, username, aliases, invalid: false,
});

export const welcome = async (s: Driver, prefs: Record<string, string> = {}) => {
  await s.exec(`localStorage.clear();
    localStorage.setItem("kumiko.lang", "zh");
    localStorage.setItem("kumiko.tabs", "[]");
    for (const [k, v] of Object.entries(arguments[0])) localStorage.setItem(k, v);
    location.reload();`, prefs);
  await new Promise((r) => setTimeout(r, 500));
  await s.wait(".welcome");
};

export const choose = (s: Driver, css: string, value: string) =>
  s.exec(`const el = document.querySelector(arguments[0]);
    el.value = arguments[1];
    el.dispatchEvent(new Event("change", { bubbles: true }));`, css, value);

export const bare = (dir: string) => {
  rmSync(dir, { recursive: true, force: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", dir]);
  return dir;
};

export const adoRepo = (name: string) => ({
  kind: "ado", repo: { org: "contoso", project: "Web", name, repoId: "r1", projectId: "p1", defaultBranch: "main", viewer: "me", viewerName: "Me", webUrl: "https://dev.azure.invalid/contoso/Web/_git/" + name, expires: null },
});

export const gitlabRepo = (name: string, host = "https://gitlab.acme.com") => ({
  kind: "gitlab", repo: { host, path: `acme/platform/${name}`, projectId: 6, defaultBranch: "main", viewer: "bob", viewerName: "Bob Lin", webUrl: `${host}/acme/platform/${name}`, expires: null, mergeWays: ["merge", "squash"], removeSourceBranchAfterMerge: true },
});

export const glInfo = (extra: Record<string, unknown> = {}) => ({
  detailedMergeStatus: "mergeable", approvedBy: [], myApproved: false, hasConflicts: false, headSha: "b".repeat(40), diffRefs: null, forceRemoveSourceBranch: true, ...extra,
});

export const stillThere = async (s: Driver, css: string, what: string, text?: string) => {
  if ((await s.find(css, text)) === null) throw new Error(`${what}：${css} 不見了`);
};

export const AT = "2026-12-01T00:00:00Z";
export const me = { login: "octo", avatar: "" };

export const prSummary = (number: number, title: string, extra: Record<string, unknown> = {}) => ({
  number, title, url: `https://example.invalid/pr/${number}`, isDraft: false, updatedAt: AT, author: me,
  head: `feat-${number}`, base: "main", crossRepo: false, reviewDecision: null, requested: [],
  mergeable: "MERGEABLE", mergeState: "CLEAN", autoMerge: false, viewerIsAuthor: false, checks: ["ok"], ...extra,
});

export const prDetailOf = (body: string, threads: unknown[] = []) => ({
  body, createdAt: AT, comments: [{ author: me, body: "第一則留言", at: AT, path: null, line: null }], reviews: [],
  commits: [{ oid: "a".repeat(40), headline: "改了 a", author: me }],
  checks: [{ name: "build", state: "ok", startedAt: AT, completedAt: AT, url: null, runId: null }], threads,
});

const ghAcct = (login: string) => ({ login, avatar: "", source: "kumiko", invalid: false, ghGone: false });

export const ghUsers = (active: string, logins: string[]) => ({ active, accounts: logins.map(ghAcct), ghLogins: [] });

export const switchGhAccount = async (s: Driver, fake: (cmd: string, value: unknown) => Promise<void>, to: string, logins: string[], owners: string[]) => {
  await fake("gh_account_use", null);
  await fake("gh_accounts", ghUsers(to, logins));
  await fake("gh_new_repo_owners", { login: to, owners });
  await s.exec(`const mac = navigator.platform.startsWith("Mac");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", metaKey: mac, ctrlKey: !mac, bubbles: true }));`);
  await s.wait(".settings");
  await s.click(".settings-nav a", "帳號");
  await s.click(".accts .acct .btn", "切換成這個");
  await s.wait(".accts .acct .tag.ok");
  await s.click(".settings-back");
  await s.gone(".settings");
};

export const openAccounts = async (s: Driver) => {
  await s.click(".welcome-settings .tb", "設定");
  await s.click(".settings-nav a", "帳號");
  let last = -1;
  await poll(async () => {
    const top = await s.exec<number>(`return document.querySelector(".settings-body").scrollTop;`);
    const settled = top > 0 && top === last;
    last = top;
    return settled;
  }, 5000, () => "設定頁應該捲到帳號段落並停住");
  await s.wait(".accts .svc-hd b", "GitHub");
};
