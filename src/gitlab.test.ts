import { describe, expect, it } from "vitest";
import type { Account, GlPrInfo, PrSummary } from "./ipc/types";
import { filesRefresh } from "./pr";
import { adoAccounts, alreadyConnected, gitlabAccounts, glDeletesSourceBranch, glMergeState, glReviewLabel, hostLabel, normalizeGitlabHost, parseAliases, tokenPageUrl } from "./gitlab";

const acct = (service: Account["service"], org: string): Account => ({ service, org, id: "", name: "", email: "", expires: null, missing: false, username: "", aliases: [], invalid: false });

describe("GitLab 主機網址", () => {
  it("只收 https，保留路徑、去掉查詢與結尾斜線，主機小寫", () => {
    expect(normalizeGitlabHost("https://GitLab.Acme.com/")).toBe("https://gitlab.acme.com");
    expect(normalizeGitlabHost(" https://gitlab.acme.com/group/x?y ")).toBe("https://gitlab.acme.com/group/x");
    expect(normalizeGitlabHost("https://gitlab.acme.com:8443")).toBe("https://gitlab.acme.com:8443");
    expect(normalizeGitlabHost("https://gitlab.acme.com:443")).toBe("https://gitlab.acme.com");
    expect(normalizeGitlabHost("https://me@gitlab.acme.com")).toBe("https://gitlab.acme.com");
  });
  it("http 只有 localhost／127.0.0.1 可以", () => {
    expect(normalizeGitlabHost("http://localhost:8929")).toBe("http://localhost:8929");
    expect(normalizeGitlabHost("http://127.0.0.1:8929/")).toBe("http://127.0.0.1:8929");
    expect(normalizeGitlabHost("http://gitlab.acme.com")).toBeNull();
  });
  it("裝在子路徑：保留路徑，貼 GitLab 頁面網址就截到 /-/ 前", () => {
    expect(normalizeGitlabHost("https://devops.example.test/gitlab/")).toBe("https://devops.example.test/gitlab");
    expect(normalizeGitlabHost("https://devops.example.test/gitlab/-/user_settings/personal_access_tokens?state=active")).toBe("https://devops.example.test/gitlab");
    expect(normalizeGitlabHost("https://gitlab.acme.com/-/profile")).toBe("https://gitlab.acme.com");
    expect(normalizeGitlabHost("https://devops.example.test/gitlab#x")).toBe("https://devops.example.test/gitlab");
    for (const bad of ["https://h.test/a b", "https://h.test/../x", "https://h.test/a//b", "https://h.test/a/./b", "https://h.test/%2e%2e"]) expect(normalizeGitlabHost(bad)).toBeNull();
    expect(tokenPageUrl("https://devops.example.test/gitlab")).toBe("https://devops.example.test/gitlab/-/user_settings/personal_access_tokens?name=Kumiko&scopes=api");
    expect(hostLabel("https://devops.example.test/gitlab")).toBe("devops.example.test/gitlab");
  });
  it("格式不對就是 null", () => {
    for (const bad of ["gitlab.acme.com", "", "https://", "https://a b", "https://h:x", "ftp://h"]) expect(normalizeGitlabHost(bad)).toBeNull();
  });
  it("顯示用的主機名稱與權杖頁", () => {
    expect(hostLabel("https://gitlab.acme.com")).toBe("gitlab.acme.com");
    expect(hostLabel("http://localhost:8929")).toBe("localhost:8929");
    expect(tokenPageUrl("https://gitlab.acme.com")).toBe("https://gitlab.acme.com/-/user_settings/personal_access_tokens?name=Kumiko&scopes=api");
  });
});

describe("其他主機名稱", () => {
  it("逗號、空白、換行都能分隔，去重、小寫", () => {
    expect(parseAliases(" Gitlab-Work, ssh.gitlab.acme.com\ngitlab-work ，x")).toEqual(["gitlab-work", "ssh.gitlab.acme.com", "x"]);
    expect(parseAliases("  ")).toEqual([]);
  });
});

describe("帳號依服務分開", () => {
  const all = [acct("ado", "contoso"), acct("gitlab", "https://gitlab.acme.com")];
  it("ADO 卡片只看 ADO，GitLab 卡片只看 GitLab", () => {
    expect(adoAccounts(all).map((a) => a.org)).toEqual(["contoso"]);
    expect(gitlabAccounts(all).map((a) => a.org)).toEqual(["https://gitlab.acme.com"]);
  });
  it("同一台主機已經連過", () => {
    expect(alreadyConnected(all, "https://GITLAB.acme.com/")).toBe(true);
    expect(alreadyConnected(all, "https://gitlab.com")).toBe(false);
    expect(alreadyConnected(all, "contoso")).toBe(false);
  });
});

const person = (login: string) => ({ login, avatar: "" });
const mr = (o: Partial<PrSummary> = {}, gl: Partial<GlPrInfo> = {}): PrSummary => ({
  number: 1, title: "t", url: "u", isDraft: false, updatedAt: "", author: person("Alice"), head: "feature/greet", base: "main",
  crossRepo: false, reviewDecision: null, requested: [], mergeable: "MERGEABLE", mergeState: "", autoMerge: false,
  viewerIsAuthor: false, checks: [],
  gitlab: { detailedMergeStatus: "mergeable", approvedBy: [], myApproved: false, hasConflicts: false, headSha: "abc", diffRefs: null, forceRemoveSourceBranch: false, ...gl },
  ...o,
});

describe("glReviewLabel", () => {
  it("草稿沒有標籤", () => {
    expect(glReviewLabel(mr({ isDraft: true }), "bob")).toBeNull();
  });
  it("有人核准 → 已核准", () => {
    expect(glReviewLabel(mr({ requested: ["bob"] }, { approvedBy: [person("Carol")] }), "bob")).toEqual({ cls: "ok", text: "已核准" });
  });
  it("你是審查者且還沒核准 → 等你審查，否則等待審查", () => {
    expect(glReviewLabel(mr({ requested: ["bob"] }), "bob")).toEqual({ cls: "ask", text: "等你審查" });
    expect(glReviewLabel(mr({ requested: ["carol"] }), "bob")).toEqual({ cls: "wait", text: "等待審查" });
  });
});

describe("glMergeState", () => {
  const st = (o: Partial<PrSummary> = {}, gl: Partial<GlPrInfo> = {}) => glMergeState(mr(o, gl));
  it("可以合併才能按合併", () => {
    expect(st()).toEqual({ ok: true, title: "可以合併", actions: ["merge"] });
  });
  it("草稿 → 標成可審查", () => {
    expect(st({}, { detailedMergeStatus: "draft_status" })).toMatchObject({ ok: false, actions: ["ready"] });
    expect(st({ isDraft: true })).toMatchObject({ ok: false, actions: ["ready"] });
  });
  it("設了自動合併 → 可以取消", () => {
    expect(st({ autoMerge: true }, { detailedMergeStatus: "ci_still_running" })).toEqual({ ok: false, title: "pipeline 成功後會自動合併", actions: ["disableAuto"] });
  });
  it("衝突 → 在瀏覽器開啟", () => {
    expect(st({}, { detailedMergeStatus: "conflict" })).toEqual({ ok: false, title: "和 main 有衝突，請在瀏覽器解決", actions: ["browser"] });
    expect(st({}, { hasConflicts: true, detailedMergeStatus: "discussions_not_resolved" })).toMatchObject({ actions: ["browser"] });
  });
  it("pipeline 還在跑或必須成功 → pipeline 成功後合併；失敗了就不給", () => {
    expect(st({}, { detailedMergeStatus: "ci_still_running" })).toMatchObject({ ok: false, actions: ["auto"] });
    expect(st({ checks: ["run"] }, { detailedMergeStatus: "ci_must_pass" })).toMatchObject({ ok: false, actions: ["auto"] });
    expect(st({ checks: ["bad"] }, { detailedMergeStatus: "ci_must_pass" })).toEqual({ ok: false, title: "pipeline 失敗，要成功才能合併", actions: [] });
  });
  it("需要 rebase → 更新分支", () => {
    expect(st({}, { detailedMergeStatus: "need_rebase" })).toEqual({ ok: false, title: "落後 main，要先更新分支", actions: ["update"] });
  });
  it("各種擋住的原因都有白話", () => {
    expect(st({}, { detailedMergeStatus: "not_approved" }).title).toBe("需要核准才能合併");
    expect(st({}, { detailedMergeStatus: "discussions_not_resolved" }).title).toBe("討論要全部解決才能合併");
    for (const s of ["checking", "unchecked", "preparing", "approvals_syncing"]) expect(st({}, { detailedMergeStatus: s })).toEqual({ ok: false, title: "GitLab 正在檢查能不能合併", actions: [] });
  });
  it("不認得的值照原樣顯示並給在瀏覽器開啟", () => {
    expect(st({}, { detailedMergeStatus: "security_policy_violations" })).toEqual({ ok: false, title: "GitLab 說還不能合併（security_policy_violations）", actions: ["browser"] });
  });
});

describe("MR 檔案什麼時候重讀", () => {
  const refs = { baseSha: "b", startSha: "s", headSha: "abc" };
  it("GitLab 還在算差異時，算好之後要重讀（提交沒變也一樣）", () => {
    expect(filesRefresh(mr({}, { diffRefs: null }), 0)).not.toBe(filesRefresh(mr({}, { diffRefs: refs }), 0));
  });
  it("同一組差異、只是清單重新整理，不重讀", () => {
    expect(filesRefresh(mr({ updatedAt: "1" }, { diffRefs: refs }), 0)).toBe(filesRefresh(mr({ updatedAt: "2" }, { diffRefs: refs }), 1));
  });
});

describe("合併後要不要問刪來源分支", () => {
  const info = (force: boolean) => ({ forceRemoveSourceBranch: force }) as GlPrInfo;
  it("MR 勾了刪除來源分支就不問，GitLab 會刪", () => {
    expect(glDeletesSourceBranch({ gitlab: info(true) })).toBe(true);
    expect(glDeletesSourceBranch({ gitlab: info(false) })).toBe(false);
    expect(glDeletesSourceBranch({})).toBe(false);
  });
});
