// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";

describe("renderMarkdown", () => {
  it("排版清單、程式碼、連結", () => {
    const h = renderMarkdown("- 一\n- 二\n\n`code` [連結](https://example.com)");
    expect(h).toContain("<li>一</li>");
    expect(h).toContain("<code>code</code>");
    expect(h).toContain('href="https://example.com"');
  });
  it("濾掉危險的 HTML", () => {
    const h = renderMarkdown('<script>alert(1)</script><img src=x onerror="alert(1)"><a href="javascript:alert(1)">x</a>');
    expect(h).not.toContain("<script");
    expect(h).not.toContain("onerror");
    expect(h).not.toContain("javascript:");
  });
  it("單一換行也換行（GitHub 留言的習慣）", () => {
    expect(renderMarkdown("第一行\n第二行")).toContain("<br>");
  });
  it("空字串回空字串", () => {
    expect(renderMarkdown("")).toBe("");
  });
});
