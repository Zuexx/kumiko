import { describe, expect, it } from "vitest";
import type { GhRepo, PrDetail, PrSummary, Ref } from "./ipc/types";
import {
  checkoutToast, checkSummary, defaultTitle, duration, failedRunIds, forgeHint, loadMergeWay, loadPrView, MERGE_WAYS, mergeState, needsPush,
  prByBranch, reviewLabel, saveMergeWay, savePrView, timeline,
} from "./pr";

const kv = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

const repo: GhRepo = { host: "github.com", owner: "Zuexx", name: "kumiko", defaultBranch: "main", mergeWays: ["merge", "squash"], autoMerge: true, viewer: "Zuexx" };
const pr = (o: Partial<PrSummary> = {}): PrSummary => ({
  number: 42, title: "t", url: "u", isDraft: false, updatedAt: "2026-10-28T00:00:00Z", author: { login: "mei", avatar: "" },
  head: "feat/x", base: "main", crossRepo: false, reviewDecision: null, requested: [], mergeable: "MERGEABLE",
  mergeState: "CLEAN", autoMerge: false, viewerIsAuthor: false, checks: ["ok"], ...o,
});

describe("設定", () => {
  it("PR 版面預設 A，壞值也回 A", () => {
    expect(loadPrView(kv())).toBe("A");
    expect(loadPrView(kv({ "kumiko.prView": "Z" }))).toBe("A");
    const s = kv(); savePrView("C", s); expect(loadPrView(s)).toBe("C");
  });
  it("合併方式記住上次的，但儲存庫不允許就用第一個允許的", () => {
    const s = kv(); saveMergeWay("squash", s);
    expect(loadMergeWay(["merge", "squash"], s)).toBe("squash");
    expect(loadMergeWay(["rebase"], s)).toBe("rebase");
    expect(loadMergeWay([], kv())).toBe("merge");
  });
});

describe("checkSummary", () => {
  it("略過的不算，有失敗就是失敗，否則有執行中就是執行中", () => {
    expect(checkSummary(["ok", "skip", "ok"])).toEqual({ state: "ok", passed: 2, total: 2 });
    expect(checkSummary(["ok", "run", "bad"])).toEqual({ state: "bad", passed: 1, total: 3 });
    expect(checkSummary(["ok", "run"])).toEqual({ state: "run", passed: 1, total: 2 });
    expect(checkSummary([])).toEqual({ state: "none", passed: 0, total: 0 });
    expect(checkSummary(["skip"]).state).toBe("none");
  });
});

describe("reviewLabel", () => {
  it("核准、要求修改、等你審查、等待審查、草稿不顯示", () => {
    expect(reviewLabel(pr({ reviewDecision: "APPROVED" }), "Zuexx")).toEqual({ cls: "ok", text: "已核准" });
    expect(reviewLabel(pr({ reviewDecision: "CHANGES_REQUESTED" }), "Zuexx")).toEqual({ cls: "chg", text: "要求修改" });
    expect(reviewLabel(pr({ reviewDecision: "REVIEW_REQUIRED", requested: ["Zuexx"] }), "Zuexx")).toEqual({ cls: "ask", text: "等你審查" });
    expect(reviewLabel(pr({ reviewDecision: "REVIEW_REQUIRED" }), "Zuexx")).toEqual({ cls: "wait", text: "等待審查" });
    expect(reviewLabel(pr({ isDraft: true, reviewDecision: "APPROVED" }), "Zuexx")).toBeNull();
    expect(reviewLabel(pr(), "Zuexx")).toBeNull();
  });
});

describe("mergeState", () => {
  it("可以合併", () => {
    expect(mergeState(pr(), repo)).toEqual({ ok: true, title: "可以合併", actions: ["merge"] });
    expect(mergeState(pr({ mergeState: "UNSTABLE" }), repo).actions).toEqual(["merge"]);
  });
  it("草稿、自動合併中、衝突、落後", () => {
    expect(mergeState(pr({ isDraft: true, mergeState: "DRAFT" }), repo).actions).toEqual(["ready"]);
    expect(mergeState(pr({ autoMerge: true, mergeState: "BLOCKED" }), repo)).toMatchObject({ title: "檢查通過後會自動合併", actions: ["disableAuto"] });
    expect(mergeState(pr({ mergeable: "CONFLICTING", mergeState: "DIRTY" }), repo)).toMatchObject({ title: "和 main 有衝突，要先解決", actions: ["resolve"] });
    expect(mergeState(pr({ mergeState: "BEHIND" }), repo)).toMatchObject({ title: "落後 main，要先更新分支", actions: ["update"] });
  });
  it("被擋住時寫出原因，允許自動合併就提供", () => {
    expect(mergeState(pr({ mergeState: "BLOCKED", checks: ["bad"] }), repo)).toEqual({ ok: false, title: "有檢查失敗", actions: [] });
    expect(mergeState(pr({ mergeState: "BLOCKED", checks: ["run"] }), repo)).toEqual({ ok: false, title: "等檢查跑完", actions: ["auto"] });
    expect(mergeState(pr({ mergeState: "BLOCKED", reviewDecision: "REVIEW_REQUIRED" }), repo).title).toBe("需要審查核准");
    expect(mergeState(pr({ mergeState: "BLOCKED", reviewDecision: "CHANGES_REQUESTED" }), repo).title).toBe("有人要求修改");
    expect(mergeState(pr({ mergeState: "BLOCKED", checks: ["run"] }), { ...repo, autoMerge: false }).actions).toEqual([]);
  });
  it("GitHub 還沒算好", () => {
    expect(mergeState(pr({ mergeable: "UNKNOWN", mergeState: "UNKNOWN" }), repo)).toEqual({ ok: false, title: "GitHub 還在計算能不能合併", actions: [] });
  });
});

describe("prByBranch", () => {
  it("同儲存庫的 PR 依 head 分支對應，分叉的不算，同名取第一個（最新）", () => {
    const m = prByBranch([pr({ number: 2, head: "a" }), pr({ number: 1, head: "a" }), pr({ number: 3, head: "main", crossRepo: true })]);
    expect(m.get("a")?.number).toBe(2);
    expect(m.has("main")).toBe(false);
  });
});

describe("defaultTitle", () => {
  it("一個提交用它的訊息，否則用分支名稱", () => {
    expect(defaultTitle(["修正登入"], "fix/login")).toBe("修正登入");
    expect(defaultTitle(["a", "b"], "feat/pr-panel_v2")).toBe("pr panel v2");
    expect(defaultTitle([], "hotfix")).toBe("hotfix");
  });
});

describe("needsPush", () => {
  const ref = (o: Partial<Ref>): Ref => ({ name: "feat/x", kind: "local", remote: null, hash: "h", upstream: "origin/feat/x", ahead: 0, behind: 0, gone: false, remoteHead: false, ...o });
  it("沒有上游、上游不見、領先時要推送", () => {
    expect(needsPush(undefined)).toBe(true);
    expect(needsPush(ref({ upstream: null }))).toBe(true);
    expect(needsPush(ref({ gone: true }))).toBe(true);
    expect(needsPush(ref({ ahead: 2 }))).toBe(true);
    expect(needsPush(ref({}))).toBe(false);
  });
});

describe("timeline", () => {
  const p = { login: "mei", avatar: "" };
  const d: PrDetail = {
    body: "", createdAt: "2026-10-27T00:00:00Z", commits: [], checks: [], threads: [],
    comments: [{ author: p, body: "c", at: "2026-10-27T03:00:00Z", path: null, line: null }],
    reviews: [
      { author: p, state: "COMMENTED", body: "", at: "2026-10-27T02:00:00Z", comments: [{ author: p, body: "i", at: "2026-10-27T02:00:00Z", path: "a.ts", line: 3 }] },
      { author: p, state: "APPROVED", body: "", at: "2026-10-27T04:00:00Z", comments: [] },
    ],
  };
  it("依時間排序；沒有內文的「留下審查意見」只留行內留言", () => {
    expect(timeline(d).map((x) => x.kind)).toEqual(["inline", "comment", "review"]);
  });
  it("Azure DevOps 的討論串依第一則留言時間排入；system 串是事件", () => {
    const tc = (at: string) => ({ id: 1, author: p, body: "b", at });
    const th = (id: string, system: boolean, at: string) => ({ id, status: "active" as const, resolvable: !system, system, path: null, side: null, start: null, end: null, comments: [tc(at)] });
    const items = timeline({ ...d, threads: [th("1", false, "2026-10-27T02:30:00Z"), th("2", true, "2026-10-27T05:00:00Z")] });
    expect(items.map((x) => x.kind)).toEqual(["inline", "thread", "comment", "review", "event"]);
  });
});

describe("MERGE_WAYS 與 Azure DevOps 分流", () => {
  it("有 semilinear", () => {
    expect(MERGE_WAYS.map((w) => w.id)).toContain("semilinear");
  });
  it("pr.ado 存在時改走 ado 版", () => {
    const a = pr({ isDraft: true, ado: { votes: [], myVote: 0, policies: [], mergeWays: [], conflicts: false, sourceCommit: "" } });
    expect(mergeState(a, { autoMerge: false }).actions).toEqual(["ready"]);
    expect(reviewLabel(a, "me")).toBeNull();
    const b = pr({ ado: { votes: [{ person: { login: "x", avatar: "" }, id: "x", vote: -10, required: false }], myVote: 0, policies: [], mergeWays: [], conflicts: false, sourceCommit: "" } });
    expect(reviewLabel(b, "me")?.text).toBe("已拒絕");
  });
});

describe("duration 與 failedRunIds", () => {
  it("耗時", () => {
    expect(duration("2026-10-27T01:00:00Z", "2026-10-27T01:01:52Z")).toBe("1 分 52 秒");
    expect(duration("2026-10-27T01:00:00Z", "2026-10-27T01:00:58Z")).toBe("58 秒");
    expect(duration(null, "x")).toBe("");
  });
  it("失敗檢查的工作流程編號，去重複", () => {
    expect(failedRunIds([
      { name: "a", state: "bad", startedAt: null, completedAt: null, url: null, runId: 1 },
      { name: "b", state: "bad", startedAt: null, completedAt: null, url: null, runId: 1 },
      { name: "c", state: "ok", startedAt: null, completedAt: null, url: null, runId: 2 },
      { name: "d", state: "bad", startedAt: null, completedAt: null, url: null, runId: null },
    ])).toEqual([1]);
  });
});

describe("forgeHint", () => {
  it("沒帳號／失效／gh 狀態", () => {
    expect(forgeHint({ kind: "ghNoAccount" }, true)).toEqual({ text: "登入 GitHub 才能看 PR", settings: "到設定登入" });
    expect(forgeHint({ kind: "ghAuth", login: "Zuexx" }, true)).toEqual({ text: "GitHub 帳號 Zuexx 已失效，請重新登入", settings: "到設定" });
    expect(forgeHint({ kind: "auth", host: "github.com" }, true)?.settings).toBe("到設定登入");
    const ent = forgeHint({ kind: "auth", host: "ghe.corp.com" }, true)!;
    expect(ent.settings).toBeUndefined();
    expect(ent.text).not.toContain("Kumiko");
    expect(forgeHint({ kind: "missing" }, true)?.code).toEqual(["brew install gh", "gh auth login"]);
    expect(forgeHint({ kind: "missing" }, false)?.code?.[0]).toBe("winget install GitHub.cli");
    expect(forgeHint({ kind: "adoAuth", org: "contoso" }, true)).toEqual({ text: "權杖錯誤或已過期，請換一組新的（contoso）", settings: "到設定連接" });
  });
  it("GitLab：沒帳號、權杖失效到設定；連不上給重試", () => {
    expect(forgeHint({ kind: "gitlabNoAccount", host: "https://gitlab.com" }, true)).toEqual({ text: "還沒連接這台 GitLab 主機（gitlab.com）", settings: "到設定連接" });
    expect(forgeHint({ kind: "gitlabAuth", host: "https://gitlab.acme.com" }, true)).toEqual({ text: "GitLab 權杖錯誤或已過期，請換一組新的（gitlab.acme.com）", settings: "到設定換權杖" });
    expect(forgeHint({ kind: "gitlabUnreachable", host: "https://gitlab.acme.com" }, true)).toEqual({ text: "連不上 gitlab.acme.com（VPN 有開嗎？）", retry: "重試" });
    expect(forgeHint({ kind: "gitlabUnmatchedHost", host: "ssh.gitlab.acme.com" }, true)).toEqual({
      text: "SSH 遠端的主機 ssh.gitlab.acme.com 沒有對上任何 GitLab 帳號。如果這是 GitLab，在帳號的「其他主機名稱」填上 ssh.gitlab.acme.com",
      code: ["ssh.gitlab.acme.com"], settings: "到設定填寫",
    });
  });
  it("正常與非 GitHub 不提示", () => {
    expect(forgeHint({ kind: "notGithub" }, true)).toBeNull();
    expect(forgeHint({ kind: "ok", repo }, true)).toBeNull();
  });
});

describe("checkoutToast", () => {
  it("fork 的 PR 提醒不能推送", () => {
    expect(checkoutToast(pr({ number: 9, crossRepo: true }))).toContain("fork");
    expect(checkoutToast(pr({ number: 9, crossRepo: false }))).toBe("已取出 #9");
  });
});
