import { describe, expect, it } from "vitest";
import type { Status, StatusEntry } from "./ipc/types";
import { lostOnAbort, wipFiles } from "./wip";

const e = (path: string, index: string, worktree: string, extra: Partial<StatusEntry> = {}): StatusEntry =>
  ({ path, origPath: null, index, worktree, untracked: false, conflicted: false, ...extra });
const st = (...entries: StatusEntry[]): Status => ({ entries, ahead: 0, behind: 0, upstream: null, operation: null, resolved: [], organize: null });

describe("wipFiles", () => {
  it("同一個檔案暫存一部分又改了工作目錄時，兩邊都出現", () => {
    const w = wipFiles(st(e("a.ts", "M", "M")));
    expect(w.staged.map((x) => [x.key, x.status])).toEqual([["s:a.ts", "M"]]);
    expect(w.unstaged.map((x) => [x.key, x.status])).toEqual([["u:a.ts", "M"]]);
  });

  it("未追蹤的檔案顯示為 A 並標記 untracked", () => {
    const w = wipFiles(st(e("new.ts", ".", "?", { untracked: true })));
    expect(w.unstaged).toEqual([{ key: "u:new.ts", path: "new.ts", status: "A", kind: "unstaged", untracked: true }]);
    expect(w.staged).toEqual([]);
  });

  it("暫存的改名帶原路徑", () => {
    const w = wipFiles(st(e("new.ts", "R", ".", { origPath: "old.ts" })));
    expect(w.staged[0]).toMatchObject({ path: "new.ts", origPath: "old.ts", status: "R", kind: "staged" });
    expect(w.unstaged).toEqual([]);
  });

  it("衝突檔只放在衝突區，不重複出現在暫存或未暫存", () => {
    const w = wipFiles(st(e("c.ts", "U", "U", { conflicted: true }), e("ok.ts", ".", "D")));
    expect(w.conflicts).toEqual([{ key: "c:c.ts", path: "c.ts", status: "U", kind: "conflict", untracked: false }]);
    expect(w.staged).toEqual([]);
    expect(w.unstaged.map((x) => [x.path, x.status])).toEqual([["ok.ts", "D"]]);
  });

  it("合併中已解決的檔案在已暫存區標記 resolved，可以取消解決", () => {
    const w = wipFiles({ ...st(e("a.ts", "M", "."), e("b.ts", "M", "."), e("gone.ts", "D", ".")), operation: "merge", resolved: ["a.ts", "gone.ts"] });
    expect(w.staged.map((x) => [x.path, !!x.resolved])).toEqual([["a.ts", true], ["b.ts", false], ["gone.ts", true]]);
  });

  it("解決後又取消暫存的檔案，在未暫存區也標記 resolved", () => {
    const w = wipFiles({ ...st(e("a.ts", ".", "M"), e("b.ts", ".", "M"), e("gone.ts", ".", "D")), operation: "merge", resolved: ["a.ts", "gone.ts"] });
    expect(w.unstaged.map((x) => [x.path, !!x.resolved])).toEqual([["a.ts", true], ["b.ts", false], ["gone.ts", true]]);
  });
});

describe("lostOnAbort", () => {
  const rebase = (...entries: StatusEntry[]): Status => ({ ...st(...entries), operation: "rebase" });
  it("rebase 中止會洗掉沒加入的已追蹤改動：列出來", () => {
    expect(lostOnAbort(rebase(e("y.txt", ".", "M"), e("z.txt", "M", "M"), e("x.txt", "M", "."), e("n.txt", ".", "?", { untracked: true }), e("c.txt", "U", "U", { conflicted: true })))).toEqual(["y.txt", "z.txt"]);
  });
  it("合併、cherry-pick、revert 中止會保留這些改動：不列", () => {
    for (const operation of ["merge", "cherry-pick", "revert"]) expect(lostOnAbort({ ...st(e("y.txt", ".", "M")), operation })).toEqual([]);
  });
});
