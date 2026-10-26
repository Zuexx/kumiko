import { describe, expect, it } from "vitest";
import { parseDiff } from "./diff";

const HEAD = "diff --git a/f b/f\nindex 1..2 100644\n--- a/f\n+++ b/f\n";

describe("parseDiff", () => {
  it("略過檔頭，從 hunk 開始並給新舊行號", () => {
    const l = parseDiff(HEAD + "@@ -10,3 +10,3 @@ fn main\n ctx\n-old\n+new\n tail\n");
    expect(l).toEqual([
      { kind: "hunk", text: "@@ -10,3 +10,3 @@ fn main" },
      { kind: "ctx", text: "ctx", o: 10, n: 10 },
      { kind: "del", text: "old", o: 11 },
      { kind: "add", text: "new", n: 11 },
      { kind: "ctx", text: "tail", o: 12, n: 12 },
    ]);
  });

  it("檔頭的 --- 與 +++ 不會被當成刪除／新增", () => {
    const l = parseDiff(HEAD + "@@ -1 +1 @@\n-a\n+b\n");
    expect(l.filter((x) => x.kind === "del")).toHaveLength(1);
    expect(l.filter((x) => x.kind === "add")).toHaveLength(1);
  });

  it("沒有行數的 hunk 標頭（@@ -1 +1 @@）也認得", () => {
    expect(parseDiff("@@ -5 +7 @@\n x\n")[1]).toEqual({ kind: "ctx", text: "x", o: 5, n: 7 });
  });

  it("多個 hunk 各自重新起算行號", () => {
    const l = parseDiff("@@ -1,1 +1,1 @@\n a\n@@ -50,1 +60,1 @@\n b\n");
    expect(l.filter((x) => x.kind === "ctx").map((x) => [x.o, x.n])).toEqual([[1, 1], [50, 60]]);
  });

  it("「No newline at end of file」是註記，不佔行號", () => {
    const l = parseDiff("@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n");
    expect(l[2]).toEqual({ kind: "note", text: "No newline at end of file" });
    expect(l[3]).toEqual({ kind: "add", text: "b", n: 1 });
  });

  it("內容中的空白行算情境行，結尾 split 出來的空字串不算", () => {
    const l = parseDiff("@@ -1,3 +1,3 @@\n a\n\n b\n");
    expect(l.map((x) => x.kind)).toEqual(["hunk", "ctx", "ctx", "ctx"]);
    expect(l[2]).toEqual({ kind: "ctx", text: "", o: 2, n: 2 });
  });

  it("下一個檔案的檔頭不會混進上一個 hunk", () => {
    const l = parseDiff("@@ -1 +1 @@\n-a\n+b\ndiff --git a/g b/g\n--- a/g\n+++ b/g\n@@ -1 +1 @@\n-c\n+d\n");
    expect(l.filter((x) => x.kind !== "hunk").map((x) => x.text)).toEqual(["a", "b", "c", "d"]);
  });

  it("合成的未追蹤檔差異", () => {
    const l = parseDiff("--- /dev/null\n+++ b/新.txt\n@@ -0,0 +1,2 @@\n+一\n+二\n");
    expect(l.slice(1)).toEqual([{ kind: "add", text: "一", n: 1 }, { kind: "add", text: "二", n: 2 }]);
  });

  it("空字串沒有任何行", () => {
    expect(parseDiff("")).toEqual([]);
  });
});
