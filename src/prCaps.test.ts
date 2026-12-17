import { describe, expect, it } from "vitest";
import type { ForgeResult, PrSummary } from "./ipc/types";
import { caps, connectedProvider, forgeProvider, prNum, prProvider } from "./prCaps";

const gh = { ado: null } as unknown as PrSummary;
const gitlab = { gitlab: { detailedMergeStatus: "mergeable" } } as unknown as PrSummary;
const ado = { ado: { votes: [], myVote: 0, policies: [], mergeWays: [], conflicts: false, sourceCommit: "" } } as unknown as PrSummary;

describe("prProvider", () => {
  it("有 Azure DevOps 資料的 PR 是 ado，其他是 github", () => {
    expect(prProvider(ado)).toBe("ado");
    expect(prProvider(gh)).toBe("github");
    expect(prProvider(gitlab)).toBe("gitlab");
    expect(prProvider({} as PrSummary)).toBe("github");
  });
});

describe("forgeProvider", () => {
  const f = (kind: string, extra = {}) => ({ kind, ...extra }) as unknown as ForgeResult;
  it("Azure DevOps 的每種狀態都是 ado", () => {
    for (const k of ["ado", "adoNoAccount", "adoAuth"]) expect(forgeProvider(f(k))).toBe("ado");
  });
  it("GitHub 的每種狀態都是 github", () => {
    for (const k of ["ok", "missing", "auth", "ghNoAccount", "ghAuth"]) expect(forgeProvider(f(k))).toBe("github");
  });
  it("GitLab 的每種狀態都是 gitlab", () => {
    for (const k of ["gitlab", "gitlabNoAccount", "gitlabAuth", "gitlabUnreachable"]) expect(forgeProvider(f(k))).toBe("gitlab");
    expect(forgeProvider(f("gitlabUnmatchedHost")), "還不確定是不是 GitLab，不標服務").toBeNull();
  });
  it("不認得的遠端沒有 provider", () => {
    expect(forgeProvider(f("notGithub"))).toBeNull();
  });
});

describe("connectedProvider", () => {
  it("連上的 forge 一定有 provider", () => {
    expect(connectedProvider({ kind: "ado" })).toBe("ado");
    expect(connectedProvider({ kind: "ok" })).toBe("github");
    expect(connectedProvider({ kind: "gitlab" })).toBe("gitlab");
  });
});

describe("caps", () => {
  it("GitHub 跟以前一樣：# 編號、審查不投票、檔案差異從 API 拿、沒有逐行留言、不搜尋審查者", () => {
    expect(caps.github).toEqual({ name: "GitHub", prefix: "#", lineComments: false, votes: false, localDiff: false, reviewerSearch: false });
  });
  it("Azure DevOps 跟以前一樣：! 編號、投票、逐行留言、本機算差異、搜尋審查者", () => {
    expect(caps.ado).toEqual({ name: "Azure DevOps", prefix: "!", lineComments: true, votes: true, localDiff: true, reviewerSearch: true });
  });
});

describe("caps.gitlab", () => {
  it("GitLab：! 編號、核准不是投票、逐行留言、本機算差異、搜尋審查者", () => {
    expect(caps.gitlab).toEqual({ name: "GitLab", prefix: "!", lineComments: true, votes: false, localDiff: true, reviewerSearch: true });
  });
});

describe("prNum", () => {
  it("GitHub 用 #，Azure DevOps 用 !", () => {
    expect(prNum(42, "github")).toBe("#42");
    expect(prNum(482, "ado")).toBe("!482");
    expect(prNum(3, "gitlab")).toBe("!3");
  });
});
