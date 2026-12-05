import { describe, expect, it } from "vitest";
import { chip, firstParents, init, move, moveTo, reset, reword, squash, summary, toGroups, toggleDrop, undo, unsquash, type OrgCommit } from "./organize";

const C = (sha: string, body = ""): OrgCommit => ({ sha, subject: `加 ${sha}`, body, files: [`${sha}.txt`], moreFiles: 0 });
const commits = [C("d"), C("c"), C("b", "b 的內文"), C("a")];
const keys = (s: ReturnType<typeof init>) => s.items.map((i) => i.ids.join("+"));

describe("organize", () => {
  it("init：新的在前，什麼都沒改", () => {
    const s = init(commits);
    expect(keys(s)).toEqual(["d", "c", "b", "a"]);
    expect(summary(s).changed).toBe(false);
    expect(s.items.map((i) => chip(s, i))).toEqual(["keep", "keep", "keep", "keep"]);
    expect(toGroups(s)).toEqual([
      { shas: ["a"], message: null, drop: false },
      { shas: ["b"], message: null, drop: false },
      { shas: ["c"], message: null, drop: false },
      { shas: ["d"], message: null, drop: false },
    ]);
  });

  it("合併相鄰：放在最早那筆的位置，訊息用最早那筆", () => {
    const s = squash(init(commits), ["c", "b"]);
    expect(keys(s)).toEqual(["d", "b+c", "a"]);
    expect(s.items[1].msg).toBe("加 b");
    expect(s.items[1].files).toEqual(["b.txt", "c.txt"]);
    expect(chip(s, s.items[1])).toBe("squash");
    expect(summary(s)).toMatchObject({ before: 4, after: 3, groups: 1, rewords: 0, drops: 0, moved: false, risky: false, changed: true });
    expect(toGroups(s)[1]).toEqual({ shas: ["b", "c"], message: null, drop: false });
  });

  it("合併不相鄰：放在最早那筆的位置，順序變了算有風險", () => {
    const s = squash(init(commits), ["d", "b"]);
    expect(keys(s)).toEqual(["c", "b+d", "a"]);
    expect(summary(s)).toMatchObject({ groups: 1, moved: false, risky: true });
    expect(toGroups(s).map((g) => g.shas)).toEqual([["a"], ["b", "d"], ["c"]]);
  });

  it("少於兩筆不合併", () => {
    const s0 = init(commits);
    expect(squash(s0, ["c"])).toBe(s0);
  });

  it("拆回原本的：依原本順序放回同一個位置", () => {
    const s = unsquash(squash(init(commits), ["d", "b"]), "b");
    expect(keys(s)).toEqual(["c", "d", "b", "a"]);
    expect(summary(s).moved).toBe(true);
  });

  it("上下移與拖曳", () => {
    let s = move(init(commits), "a", -1);
    expect(keys(s)).toEqual(["d", "c", "a", "b"]);
    expect(chip(s, s.items[2])).toBe("move");
    expect(summary(s)).toMatchObject({ moved: true, risky: true });
    expect(move(s, "d", -1)).toBe(s);
    s = moveTo(s, "d", 3);
    expect(keys(s)).toEqual(["c", "a", "b", "d"]);
  });

  it("丟掉與取消丟掉", () => {
    let s = toggleDrop(init(commits), ["c", "b"]);
    expect(s.items.filter((i) => i.drop).length).toBe(2);
    expect(summary(s)).toMatchObject({ after: 2, drops: 2, risky: true });
    expect(chip(s, s.items[1])).toBe("drop");
    expect(toGroups(s)[1]).toEqual({ shas: ["b"], message: null, drop: true });
  });

  it("選到的一部分已丟掉就全部丟掉，全部已丟掉才全部取消", () => {
    let s = toggleDrop(init(commits), ["c", "b"]);
    s = toggleDrop(s, ["c", "a"]);
    expect(s.items.filter((i) => i.drop).length).toBe(3);
    s = toggleDrop(s, ["c", "b", "a"]);
    expect(s.items.filter((i) => i.drop).length).toBe(0);
  });

  it("改訊息只改第一行，內文保留", () => {
    const s = reword(init(commits), "b", "新的 b\n第二行不要");
    expect(s.items[2].msg).toBe("新的 b");
    expect(chip(s, s.items[2])).toBe("reword");
    expect(summary(s)).toMatchObject({ rewords: 1, changed: true, risky: false });
    expect(toGroups(s)[1].message).toBe("新的 b\n\nb 的內文");
    expect(toGroups(reword(init(commits), "a", "新的 a"))[0].message).toBe("新的 a");
  });

  it("改成空白或沒變的訊息不算改", () => {
    const s0 = init(commits);
    expect(reword(s0, "a", "  ")).toBe(s0);
    expect(reword(s0, "a", "加 a")).toBe(s0);
  });

  it("合併後改訊息：用合併那筆的內文", () => {
    const s = reword(squash(init(commits), ["c", "b"]), "b", "b 和 c");
    expect(toGroups(s)[1]).toEqual({ shas: ["b", "c"], message: "b 和 c\n\nb 的內文", drop: false });
    expect(summary(s)).toMatchObject({ groups: 1, rewords: 0 });
  });

  it("視窗內復原與全部還原", () => {
    let s = squash(init(commits), ["c", "b"]);
    s = toggleDrop(s, ["a"]);
    s = undo(s);
    expect(keys(s)).toEqual(["d", "b+c", "a"]);
    expect(s.items[2].drop).toBe(false);
    s = undo(s);
    expect(keys(s)).toEqual(["d", "c", "b", "a"]);
    expect(undo(s)).toBe(s);
    s = reset(squash(s, ["d", "a"]));
    expect(keys(s)).toEqual(["d", "c", "b", "a"]);
    expect(keys(undo(s))).toEqual(["c", "b", "a+d"]);
  });

  it("範圍內的提交：沿第一個父提交走 n 步", () => {
    const parent: Record<string, string> = { d: "c", c: "b", b: "a" };
    expect([...firstParents("d", 3, (h) => parent[h])]).toEqual(["d", "c", "b"]);
    expect([...firstParents("d", 9, (h) => parent[h])]).toEqual(["d", "c", "b", "a"]);
    expect(firstParents(null, 3, (h) => parent[h]).size).toBe(0);
  });
});
