import { describe, expect, it } from "vitest";
import { listRows, treeRows, type FileItem } from "./filetree";

const f = (path: string, status = "M"): FileItem => ({ key: path, path, status });
const show = (rows: ReturnType<typeof treeRows>) =>
  rows.map((r) => "  ".repeat(r.depth) + (r.kind === "dir" ? `${r.label}/${r.closed ? " (收)" : ""}` : r.item.path.split("/").pop()));

describe("treeRows", () => {
  it("資料夾在前、檔案在後，各自依名稱排序", () => {
    expect(show(treeRows([f("z.txt"), f("b/x.ts"), f("a.txt"), f("a/y.ts")], new Set()))).toEqual([
      "a/", "  y.ts", "b/", "  x.ts", "a.txt", "z.txt",
    ]);
  });

  it("只有單一子資料夾的路徑合併成一列", () => {
    expect(show(treeRows([f("app/src/ui/Button.tsx"), f("app/src/ui/Menu.tsx")], new Set()))).toEqual([
      "app/src/ui/", "  Button.tsx", "  Menu.tsx",
    ]);
  });

  it("中間層有檔案時不合併", () => {
    expect(show(treeRows([f("app/main.ts"), f("app/src/x.ts")], new Set()))).toEqual([
      "app/", "  src/", "    x.ts", "  main.ts",
    ]);
  });

  it("合併後的 key 是完整路徑，收合用它判斷", () => {
    const rows = treeRows([f("app/src/ui/Button.tsx"), f("lib/x.ts")], new Set(["app/src/ui"]));
    expect(show(rows)).toEqual(["app/src/ui/ (收)", "lib/", "  x.ts"]);
    expect(rows[0]).toMatchObject({ kind: "dir", key: "app/src/ui" });
  });

  it("巢狀資料夾的 key 帶上層路徑，不會和別處同名資料夾衝突", () => {
    const rows = treeRows([f("a/x/1.ts"), f("a/2.ts"), f("b/x/3.ts"), f("b/4.ts")], new Set(["a/x"]));
    expect(show(rows)).toEqual(["a/", "  x/ (收)", "  2.ts", "b/", "  x/", "    3.ts", "  4.ts"]);
  });
});

describe("listRows", () => {
  it("平鋪列表依完整路徑排序", () => {
    expect(listRows([f("b/a.ts"), f("a/z.ts"), f("c.ts")]).map((x) => x.path)).toEqual(["a/z.ts", "b/a.ts", "c.ts"]);
  });

  it("不改動傳入的陣列", () => {
    const items = [f("b"), f("a")];
    listRows(items);
    expect(items.map((x) => x.path)).toEqual(["b", "a"]);
  });
});
