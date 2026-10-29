/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseDiff } from "./diff";
import { buildPatch, changeIndices, rangeIndices } from "./patch";

const DIFF = `diff --git a/f.txt b/f.txt
index 1111111..2222222 100644
--- a/f.txt
+++ b/f.txt
@@ -1,4 +1,4 @@
 a
-b
+B
 c
 d
@@ -10,3 +10,4 @@ x
 j
+new1
+new2
-k
 l
`;

/** 以行文字挑選要的變更行 */
const pick = (text: string, ...want: string[]) => {
  const lines = parseDiff(text);
  return new Set(lines.map((l, i) => (l.kind !== "ctx" && l.kind !== "hunk" && want.includes((l.kind === "add" ? "+" : "-") + l.text) ? i : -1)).filter((i) => i >= 0));
};

describe("buildPatch", () => {
  it("沒選任何變更行時回傳 null", () => {
    expect(buildPatch(DIFF, new Set(), false)).toBeNull();
  });

  it("只選一個區塊時，另一個區塊整個不出現", () => {
    const p = buildPatch(DIFF, pick(DIFF, "-b", "+B"), false)!;
    expect(p).toBe(`diff --git a/f.txt b/f.txt
index 1111111..2222222 100644
--- a/f.txt
+++ b/f.txt
@@ -1,4 +1,4 @@
 a
-b
+B
 c
 d
`);
  });

  it("正向：沒選的刪除行變情境行、沒選的新增行拿掉，並重算行數", () => {
    const p = buildPatch(DIFF, pick(DIFF, "+new1"), false)!;
    expect(p.split("\n").slice(4).join("\n")).toBe(`@@ -10,3 +10,4 @@ x
 j
+new1
 k
 l
`);
  });

  it("反向（取消暫存／捨棄）：沒選的新增行變情境行、沒選的刪除行拿掉", () => {
    const p = buildPatch(DIFF, pick(DIFF, "-k"), true)!;
    expect(p.split("\n").slice(4).join("\n")).toBe(`@@ -10,5 +10,4 @@ x
 j
 new1
 new2
-k
 l
`);
  });

  it("後面區塊的起始行號會依前面區塊的增減調整", () => {
    const p = buildPatch(DIFF, pick(DIFF, "+B", "+new1"), false)!;
    // 第一區塊只加不刪：+1 行，所以第二區塊新檔起點從 10 變 11
    expect(p).toContain("@@ -1,4 +1,5 @@");
    expect(p).toContain("@@ -10,3 +11,4 @@ x");
  });

  it("結尾沒有換行的註記跟著它的那一行走", () => {
    const d = "--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+c\n\\ No newline at end of file\n";
    expect(buildPatch(d, pick(d, "-b", "+c"), false)).toBe(d);
    // 只刪不加：新增行連同它的註記一起拿掉
    expect(buildPatch(d, pick(d, "-b"), false)).toBe("--- a/f\n+++ b/f\n@@ -1,2 +1,1 @@\n a\n-b\n\\ No newline at end of file\n");
  });
});

describe("changeIndices", () => {
  it("列出某區塊（或全部）的變更行索引", () => {
    const lines = parseDiff(DIFF);
    const first = changeIndices(lines, 0);
    expect(first.map((i) => lines[i].text)).toEqual(["b", "B"]);
    expect(changeIndices(lines).map((i) => lines[i].text)).toEqual(["b", "B", "new1", "new2", "k"]);
  });
});

describe("rangeIndices", () => {
  const lines = parseDiff(DIFF);
  const text = (ix: number[]) => ix.map((i) => lines[i].text);

  it("兩端之間的變更行（不分先後），略過情境行與區塊標頭", () => {
    const b = lines.findIndex((l) => l.text === "b");
    const n2 = lines.findIndex((l) => l.text === "new2");
    expect(text(rangeIndices(lines, b, n2))).toEqual(["b", "B", "new1", "new2"]);
    expect(text(rangeIndices(lines, n2, b))).toEqual(["b", "B", "new1", "new2"]);
  });

  it("同一行就是自己", () => {
    const k = lines.findIndex((l) => l.text === "k");
    expect(rangeIndices(lines, k, k)).toEqual([k]);
  });

  it("可自訂要保留哪些行（例如連情境行也要）", () => {
    const b = lines.findIndex((l) => l.text === "b");
    const n2 = lines.findIndex((l) => l.text === "new2");
    const ix = rangeIndices(lines, b, n2, (l) => l.kind !== "hunk");
    expect(ix.length).toBeGreaterThanOrEqual(4);
    expect(ix.every((i) => lines[i].kind !== "hunk")).toBe(true);
    const ctx = lines.findIndex((l) => l.kind === "ctx");
    expect(rangeIndices(lines, ctx, ctx, () => true)).toEqual([ctx]);
    expect(rangeIndices(lines, ctx, ctx)).toEqual([]);
  });
});

// ---------- 用真的 git 驗證產生的 patch 套得上去 ----------

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

function repo(content: string) {
  const d = mkdtempSync(join(tmpdir(), "kumiko-patch-"));
  dirs.push(d);
  const git = (...a: string[]) => execFileSync("git", ["-c", "core.autocrlf=false", ...a], { cwd: d, encoding: "utf8" });
  git("init", "-q");
  git("config", "user.name", "t"); git("config", "user.email", "t@t");
  writeFileSync(join(d, "f.txt"), content);
  git("add", "-A"); git("commit", "-q", "-m", "init");
  const apply = (patch: string, cached: boolean, reverse: boolean) =>
    execFileSync("git", ["-c", "core.autocrlf=false", "apply", ...(cached ? ["--cached"] : []), ...(reverse ? ["-R"] : []), "--recount", "--whitespace=nowarn", "-"], { cwd: d, input: patch });
  return { d, git, apply, read: () => readFileSync(join(d, "f.txt"), "utf8"), index: () => git("show", ":f.txt") };
}

const BASE = "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n";

describe("buildPatch 搭配 git apply", () => {
  it("暫存部分行：索引只有選到的變更，工作目錄不動", () => {
    const r = repo(BASE);
    const changed = BASE.replace("2\n", "two\n").replace("11\n", "eleven\n");
    writeFileSync(join(r.d, "f.txt"), changed);
    const d = r.git("diff", "--", "f.txt");
    r.apply(buildPatch(d, pick(d, "-11", "+eleven"), false)!, true, false);
    expect(r.index()).toBe(BASE.replace("11\n", "eleven\n"));
    expect(r.read()).toBe(changed);
  });

  it("暫存一半的新增行", () => {
    const r = repo(BASE);
    writeFileSync(join(r.d, "f.txt"), BASE.replace("5\n", "5\na\nb\n"));
    const d = r.git("diff", "--", "f.txt");
    r.apply(buildPatch(d, pick(d, "+b"), false)!, true, false);
    expect(r.index()).toBe(BASE.replace("5\n", "5\nb\n"));
  });

  it("取消暫存部分行：從已暫存的差異反向套到索引", () => {
    const r = repo(BASE);
    const changed = BASE.replace("2\n", "two\n").replace("11\n", "eleven\n");
    writeFileSync(join(r.d, "f.txt"), changed);
    r.git("add", "f.txt");
    const d = r.git("diff", "--cached", "--", "f.txt");
    r.apply(buildPatch(d, pick(d, "-2", "+two"), true)!, true, true);
    expect(r.index()).toBe(BASE.replace("11\n", "eleven\n"));
    expect(r.read()).toBe(changed);
  });

  it("捨棄部分行：反向套到工作目錄", () => {
    const r = repo(BASE);
    writeFileSync(join(r.d, "f.txt"), BASE.replace("3\n", "").replace("9\n", "9\nnine-and-a-half\n"));
    const d = r.git("diff", "--", "f.txt");
    r.apply(buildPatch(d, pick(d, "+nine-and-a-half"), true)!, false, true);
    expect(r.read()).toBe(BASE.replace("3\n", ""));
  });

  it("新檔案（git add -N 之後）只暫存部分行", () => {
    const r = repo(BASE);
    writeFileSync(join(r.d, "n.txt"), "a\nb\nc");
    r.git("add", "-N", "n.txt");
    // 後端合成的未追蹤檔差異格式
    const d = "diff --git a/n.txt b/n.txt\nnew file mode 100644\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,3 @@\n+a\n+b\n+c\n\\ No newline at end of file\n";
    r.apply(buildPatch(d, pick(d, "+a", "+c"), false)!, true, false);
    expect(r.git("show", ":n.txt")).toBe("a\nc");
  });

  it("兩個區塊各選一部分，行號位移也套得上", () => {
    const r = repo(BASE);
    writeFileSync(join(r.d, "f.txt"), BASE.replace("1\n", "0\n1\n1.5\n").replace("12\n", "12\n13\n14\n"));
    const d = r.git("diff", "-U1", "--", "f.txt");
    r.apply(buildPatch(d, pick(d, "+0", "+14"), false)!, true, false);
    expect(r.index()).toBe(BASE.replace("1\n", "0\n1\n").replace("12\n", "12\n14\n"));
  });
});
