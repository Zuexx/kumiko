import { describe, expect, it } from "vitest";
import type { AdoPolicy, AdoVote, PrSummary } from "./ipc/api";
import { adoMergeState, adoReviewLabel, VOTES } from "./ado";

const person = (login: string) => ({ login, avatar: "" });
const vote = (login: string, v: number): AdoVote => ({ person: person(login), id: login, vote: v, required: false });
const pol = (o: Partial<AdoPolicy>): AdoPolicy => ({ name: "x", kind: "other", state: "ok", blocking: true, url: null, ...o });
const pr = (o: Partial<PrSummary> = {}, ado: Partial<NonNullable<PrSummary["ado"]>> = {}): PrSummary => ({
  number: 7, title: "t", url: "u", isDraft: false, updatedAt: "", author: person("mei"), head: "feat/x", base: "main",
  crossRepo: false, reviewDecision: null, requested: [], mergeable: "UNKNOWN", mergeState: "UNKNOWN", autoMerge: false,
  viewerIsAuthor: false, checks: [],
  ado: { votes: [], myVote: 0, policies: [], mergeWays: ["merge"], conflicts: false, sourceCommit: "abc", ...ado },
  ...o,
});

// 對應 policies-build.json：最少審查者（核准）、建置（執行中）、留言要求（非必要、未通過）、合併策略（核准）
const buildPolicies: AdoPolicy[] = [
  pol({ name: "Minimum number of reviewers", kind: "reviewers", state: "ok" }),
  pol({ name: "Build", kind: "build", state: "run" }),
  pol({ name: "Comment requirements", kind: "other", state: "bad", blocking: false }),
  pol({ name: "Require a merge strategy", kind: "other", state: "ok" }),
];

describe("adoReviewLabel", () => {
  it("草稿沒有標籤", () => {
    expect(adoReviewLabel(pr({ isDraft: true }), "me")).toBeNull();
  });
  it("−10 已拒絕、−5 等作者修改", () => {
    expect(adoReviewLabel(pr({}, { votes: [vote("a", 10), vote("b", VOTES.reject)] }), "me")).toEqual({ cls: "chg", text: "已拒絕" });
    expect(adoReviewLabel(pr({}, { votes: [vote("a", VOTES.wait)] }), "me")).toEqual({ cls: "chg", text: "等作者修改" });
  });
  it("自己被要求審查 → 等你審查", () => {
    expect(adoReviewLabel(pr({ requested: ["me"] }), "me")).toEqual({ cls: "ask", text: "等你審查" });
  });
  it("有人 ≥5 → 已核准，否則等待審查", () => {
    expect(adoReviewLabel(pr({}, { votes: [vote("a", VOTES.suggest)] }), "me")).toEqual({ cls: "ok", text: "已核准" });
    expect(adoReviewLabel(pr({}, { votes: [vote("a", 0)] }), "me")).toEqual({ cls: "wait", text: "等待審查" });
  });
});

describe("adoMergeState", () => {
  it("建置執行中 → 不可合併，列出每條原則，留言要求是選用", () => {
    const s = adoMergeState(pr({}, { policies: buildPolicies, votes: [vote("a", 10)] }));
    expect(s).toMatchObject({ ok: false, title: "等建置跑完", actions: [] });
    expect(s.items).toEqual([
      { text: "核准 1", state: "ok", optional: false, url: null },
      { text: "建置 執行中", state: "run", optional: false, url: null },
      { text: "Comment requirements", state: "bad", optional: true, url: null },
      { text: "Require a merge strategy", state: "ok", optional: false, url: null },
    ]);
  });
  it("建置帶著記錄網址", () => {
    const url = "https://dev.azure.com/contoso/kumiko/_build/results?buildId=42";
    const s = adoMergeState(pr({}, { policies: [pol({ kind: "build", state: "bad", url })] }));
    expect(s.items[0].url).toBe(url);
  });
  it("原則名稱有數字時顯示需求數；na 不列", () => {
    const s = adoMergeState(pr({}, {
      policies: [pol({ name: "Minimum 2 reviewers", kind: "reviewers" }), pol({ name: "無關", state: "na" })],
      votes: [vote("a", 10)],
    }));
    expect(s.items).toEqual([{ text: "核准 1／2", state: "ok", optional: false, url: null }]);
  });
  it("必要條件沒通過", () => {
    const s = adoMergeState(pr({}, { policies: [pol({ state: "bad" }), pol({ kind: "build", state: "run" })] }));
    expect(s.title).toBe("有必要條件沒通過");
  });
  it("全部通過但有人投 −5：可合併並提醒", () => {
    const s = adoMergeState(pr({}, { policies: [pol({})], votes: [vote("小明", VOTES.wait), vote("阿華", VOTES.reject)] }));
    expect(s).toMatchObject({ ok: true, title: "可以合併", actions: ["merge"] });
    expect(s.warn).toContain("投了等作者修改");
    expect(s.warn).toBe("小明、阿華 投了等作者修改");
  });
  it("全部通過沒人反對：沒有提醒", () => {
    expect(adoMergeState(pr({}, { policies: [pol({})] })).warn).toBeNull();
  });
  it("草稿與衝突", () => {
    expect(adoMergeState(pr({ isDraft: true }))).toMatchObject({ ok: false, title: "這是草稿，標成可審查後才能合併", actions: ["ready"] });
    expect(adoMergeState(pr({}, { conflicts: true }))).toMatchObject({ ok: false, title: "和 main 有衝突，請在瀏覽器或本機解決", actions: [] });
  });
});
