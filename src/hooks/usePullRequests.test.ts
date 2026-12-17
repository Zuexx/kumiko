import { describe, expect, it } from "vitest";
import type { ForgeResult } from "../ipc/types";
import { dropsForge, needsRecheck, nextPollDelay, unreachableAfter } from "./usePullRequests";

describe("dropsForge", () => {
  it("帳號失效、登出的錯誤要丟掉快取的服務資訊", () => {
    for (const c of ["ADO_AUTH", "GL_AUTH", "GL_UNREACHABLE", "GH_AUTH_EXPIRED", "GH_MISSING", "GH_TOKEN_UNAVAILABLE:zuexx"]) expect(dropsForge(c)).toBe(true);
    for (const c of ["GH_NET", "GH_NO_ACCESS", "GH_STALE", "GL_NET", "GL_FORBIDDEN", "其他"]) expect(dropsForge(c)).toBe(false);
  });
});

describe("needsRecheck", () => {
  it("沒帳號或失效的狀態從設定頁回來要重查", () => {
    for (const kind of ["ghNoAccount", "adoNoAccount"]) expect(needsRecheck({ kind } as ForgeResult)).toBe(true);
    expect(needsRecheck({ kind: "ghAuth", login: "a" })).toBe(true);
    expect(needsRecheck({ kind: "adoAuth", org: "o" } as ForgeResult)).toBe(true);
    expect(needsRecheck({ kind: "gitlabNoAccount", host: "https://gitlab.com" })).toBe(true);
    expect(needsRecheck({ kind: "gitlabAuth", host: "https://gitlab.acme.com" })).toBe(true);
    expect(needsRecheck({ kind: "gitlabUnmatchedHost", host: "h" }), "填了其他主機名稱切回來就重查").toBe(true);
  });
  it("其他狀態不重查", () => {
    expect(needsRecheck(null)).toBe(false);
    expect(needsRecheck({ kind: "notGithub" })).toBe(false);
    expect(needsRecheck({ kind: "missing" })).toBe(false);
    expect(needsRecheck({ kind: "gitlabUnreachable", host: "h" }), "連不上照退避間隔，不因切回分頁就重試").toBe(false);
  });
});

describe("nextPollDelay", () => {
  it("連不上時間隔加倍：60 秒起、上限 10 分鐘；成功（0 次失敗）回到 60 秒", () => {
    expect([0, 1, 2, 3, 4, 5, 20].map((n) => nextPollDelay(n) / 1000)).toEqual([60, 120, 240, 480, 600, 600, 600]);
  });
});

describe("unreachableAfter", () => {
  const gitlab = { kind: "gitlab", repo: { host: "https://gitlab.acme.com" } } as unknown as ForgeResult;
  it("GitLab 的清單連不上 → 改顯示連不上（帶主機）", () => {
    expect(unreachableAfter(gitlab, "GL_UNREACHABLE")).toEqual({ kind: "gitlabUnreachable", host: "https://gitlab.acme.com" });
  });
  it("其他錯誤或不是 GitLab 不變", () => {
    expect(unreachableAfter(gitlab, "GL_NET")).toBeNull();
    expect(unreachableAfter({ kind: "notGithub" }, "GL_UNREACHABLE")).toBeNull();
    expect(unreachableAfter(null, "GL_UNREACHABLE")).toBeNull();
  });
});
