import { describe, expect, it } from "vitest";
import { fitLabel } from "./components/MergeDiagram";

describe("fitLabel", () => {
  it("短名稱不動", () => {
    expect(fitLabel("main")).toBe("main");
  });
  it("長分支名稱截成開頭加…，不超過寬度", () => {
    const s = fitLabel("chore/replace-openspec-with-pstack");
    expect(s.endsWith("…")).toBe(true);
    expect(s.startsWith("chore/replace")).toBe(true);
    expect(s.length).toBeLessThan(22);
  });
  it("全形字算比較寬", () => {
    expect(fitLabel("功能".repeat(20)).length).toBeLessThan(13);
  });
});
