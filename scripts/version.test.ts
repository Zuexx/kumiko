import { describe, it, expect } from "vitest";
import { nextVersion, checkClean } from "./version";
describe("nextVersion", () => {
  it("預設把 beta 加一", () => {
    expect(nextVersion("0.1.0-beta.0")).toBe("0.1.0-beta.1");
    expect(nextVersion("0.1.0-beta.9")).toBe("0.1.0-beta.10");
  });
  it("patch／minor／major 會進位並從 beta.1 開始", () => {
    expect(nextVersion("0.1.0-beta.4", "patch")).toBe("0.1.1-beta.1");
    expect(nextVersion("0.1.3-beta.4", "minor")).toBe("0.2.0-beta.1");
    expect(nextVersion("0.2.3-beta.4", "major")).toBe("1.0.0-beta.1");
  });
  it("可直接指定版號，但必須是 X.Y.Z-beta.N", () => {
    expect(nextVersion("0.1.0-beta.4", "0.3.0-beta.1")).toBe("0.3.0-beta.1");
    expect(() => nextVersion("0.1.0-beta.4", "0.3.0")).toThrow(/beta/);
  });
  it("目前版號不是 beta 或格式壞掉就報錯", () => {
    expect(() => nextVersion("0.1.0")).toThrow(/beta/);
    expect(() => nextVersion("abc")).toThrow();
  });
});
describe("checkClean", () => {
  const ok = { branch: "main", dirty: false, behind: 0, ahead: 0 };
  it("乾淨的 main 可以出版", () => expect(checkClean(ok)).toBeNull());
  it("不在 main、有未提交變更、落後或領先 origin 都要停", () => {
    expect(checkClean({ ...ok, branch: "feat/x" })).toMatch(/main/);
    expect(checkClean({ ...ok, dirty: true })).toMatch(/未提交/);
    expect(checkClean({ ...ok, behind: 2 })).toMatch(/拉取/);
    expect(checkClean({ ...ok, ahead: 1 })).toMatch(/推送/);
  });
});
