import { describe, expect, it } from "vitest";
import type { ForgeResult } from "../ipc/types";
import { dropsForge, needsRecheck } from "./usePullRequests";

describe("dropsForge", () => {
  it("帳號失效、登出的錯誤要丟掉快取的服務資訊", () => {
    for (const c of ["ADO_AUTH", "GH_AUTH_EXPIRED", "GH_MISSING", "GH_TOKEN_UNAVAILABLE:zuexx"]) expect(dropsForge(c)).toBe(true);
    for (const c of ["GH_NET", "GH_NO_ACCESS", "GH_STALE", "其他"]) expect(dropsForge(c)).toBe(false);
  });
});

describe("needsRecheck", () => {
  it("沒帳號或失效的狀態從設定頁回來要重查", () => {
    for (const kind of ["ghNoAccount", "adoNoAccount"]) expect(needsRecheck({ kind } as ForgeResult)).toBe(true);
    expect(needsRecheck({ kind: "ghAuth", login: "a" })).toBe(true);
    expect(needsRecheck({ kind: "adoAuth", org: "o" } as ForgeResult)).toBe(true);
  });
  it("其他狀態不重查", () => {
    expect(needsRecheck(null)).toBe(false);
    expect(needsRecheck({ kind: "notGithub" })).toBe(false);
    expect(needsRecheck({ kind: "missing" })).toBe(false);
  });
});
