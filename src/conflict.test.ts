import { describe, expect, it } from "vitest";
import { buildText, emptyPick, isResolved, loadConflictView, modeOf, parseConflicts, pickMode, resultOf, saveConflictView, sideDoc, toggleLine, type ConflictSeg } from "./conflict";

const MERGE = [
  "a",
  "<<<<<<< HEAD",
  "ours 1",
  "ours 2",
  "=======",
  "theirs 1",
  ">>>>>>> feat/x",
  "b",
  "<<<<<<< HEAD",
  "=======",
  "only theirs",
  ">>>>>>> feat/x",
  "",
].join("\n");

const conf = (segs: ReturnType<typeof parseConflicts>["segs"], n: number) => segs.filter((s): s is ConflictSeg => s.kind === "conf")[n];

describe("parseConflicts", () => {
  it("切出共同段落與衝突段落，並取得兩邊的標籤", () => {
    const p = parseConflicts(MERGE);
    expect(p.segs.map((s) => s.kind)).toEqual(["ctx", "conf", "ctx", "conf"]);
    expect(p.segs[0]).toEqual({ kind: "ctx", lines: ["a"] });
    expect(conf(p.segs, 0)).toMatchObject({ ours: ["ours 1", "ours 2"], theirs: ["theirs 1"], base: null });
    expect(conf(p.segs, 1)).toMatchObject({ ours: [], theirs: ["only theirs"] });
    expect(p.oursLabel).toBe("HEAD");
    expect(p.theirsLabel).toBe("feat/x");
    expect(p.conflicts).toBe(2);
  });

  it("diff3 格式的共同祖先段落另外存起來，不混進兩邊", () => {
    const p = parseConflicts("<<<<<<< HEAD\no\n||||||| base\nb\n=======\nt\n>>>>>>> x\n");
    expect(conf(p.segs, 0)).toMatchObject({ ours: ["o"], base: ["b"], theirs: ["t"] });
  });

  it("保留 CRLF 換行與檔尾有沒有換行", () => {
    const p = parseConflicts("a\r\n<<<<<<< HEAD\r\no\r\n=======\r\nt\r\n>>>>>>> x\r\nz");
    expect(p.eol).toBe("\r\n");
    expect(p.finalEol).toBe(false);
    expect(conf(p.segs, 0).ours).toEqual(["o"]);
    expect(buildText(p, [{ ...emptyPick(), o: [0] }])).toBe("a\r\no\r\nz");
  });

  it("沒結束的衝突標記當成一般內容", () => {
    const p = parseConflicts("a\n<<<<<<< HEAD\nb\n");
    expect(p.conflicts).toBe(0);
    expect(buildText(p, [])).toBe("a\n<<<<<<< HEAD\nb\n");
  });

  it("取消解決後 git 重寫的標記只有 ours／theirs，不當成分支名稱", () => {
    const p = parseConflicts("<<<<<<< ours\no\n=======\nt\n>>>>>>> theirs\n");
    expect([p.oursLabel, p.theirsLabel]).toEqual([null, null]);
  });

  it("沒有衝突標記時 conflicts 為 0", () => {
    expect(parseConflicts("x\ny\n").conflicts).toBe(0);
  });
});

describe("選擇與結果", () => {
  const p = parseConflicts(MERGE);
  const c = conf(p.segs, 0);

  it("沒選任何一行就是未解決", () => {
    expect(isResolved(emptyPick())).toBe(false);
    expect(resultOf(c, emptyPick())).toBeNull();
  });

  it("整塊選擇：四種模式", () => {
    expect(resultOf(c, pickMode(c, "o"))!.map((l) => l.text)).toEqual(["ours 1", "ours 2"]);
    expect(resultOf(c, pickMode(c, "t"))!.map((l) => l.text)).toEqual(["theirs 1"]);
    expect(resultOf(c, pickMode(c, "ot"))!.map((l) => l.text)).toEqual(["ours 1", "ours 2", "theirs 1"]);
    expect(resultOf(c, pickMode(c, "to"))!.map((l) => [l.text, l.from])).toEqual([["theirs 1", "t"], ["ours 1", "o"], ["ours 2", "o"]]);
  });

  it("modeOf 反推整塊模式，部分選取是 mix", () => {
    expect(modeOf(c, pickMode(c, "to"))).toBe("to");
    expect(modeOf(c, emptyPick())).toBe("");
    expect(modeOf(c, toggleLine(emptyPick(), "o", 1))).toBe("mix");
  });

  it("逐行勾選依原本的行序，第一個勾的那邊排前面", () => {
    let k = toggleLine(emptyPick(), "t", 0);
    k = toggleLine(k, "o", 1);
    expect(resultOf(c, k)!.map((l) => l.text)).toEqual(["theirs 1", "ours 2"]);
    k = toggleLine(k, "o", 1);
    expect(k.o).toEqual([]);
  });

  it("兩邊都清空後重新勾選，順序跟著重設", () => {
    let k = toggleLine(emptyPick(), "t", 0);
    k = toggleLine(k, "t", 0);
    k = toggleLine(k, "o", 0);
    k = toggleLine(k, "t", 0);
    expect(k.first).toBe("o");
  });

  it("手動編輯的內容優先於勾選，空白內容也算已解決", () => {
    const k = { ...pickMode(c, "o"), edit: ["custom"] };
    expect(resultOf(c, k)!.map((l) => [l.text, l.from])).toEqual([["custom", "e"]]);
    expect(isResolved({ ...emptyPick(), edit: [] })).toBe(true);
    expect(resultOf(c, { ...emptyPick(), edit: [] })).toEqual([]);
  });

  it("buildText：全部解決才組出檔案內容", () => {
    const c2 = conf(p.segs, 1);
    expect(buildText(p, [pickMode(c, "o"), emptyPick()])).toBeNull();
    expect(buildText(p, [pickMode(c, "t"), pickMode(c2, "t")])).toBe("a\ntheirs 1\nb\nonly theirs\n");
  });
  it("buildText：選了沒有內容的那一邊等於刪掉這塊", () => {
    const c2 = conf(p.segs, 1);
    expect(buildText(p, [pickMode(c, "o"), pickMode(c2, "o")])).toBe("a\nours 1\nours 2\nb\n");
  });
});

describe("預設版面設定", () => {
  it("沒設定過預設 C，存了就讀回來，亂值退回 C", () => {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadConflictView(s)).toBe("C");
    saveConflictView("A", s);
    expect(loadConflictView(s)).toBe("A");
    m.set("kumiko.conflictView", "Z");
    expect(loadConflictView(s)).toBe("C");
    expect(loadConflictView(undefined)).toBe("C");
  });
});

describe("上色用的整份文件", () => {
  it("每段的起始位置對得回原本的行", () => {
    const p = parseConflicts(MERGE);
    const o = sideDoc(p, (c) => c.ours);
    expect(o.lines).toEqual(["a", "ours 1", "ours 2", "b"]);
    const t = sideDoc(p, (c) => c.theirs);
    expect(t.lines).toEqual(["a", "theirs 1", "b", "only theirs"]);
    p.segs.forEach((s, si) => {
      const own = s.kind === "ctx" ? s.lines : s.theirs;
      own.forEach((l, k) => expect(t.lines[t.start[si] + k]).toBe(l));
    });
  });
  it("結果文件只放已解決的衝突，第幾處衝突照順序給", () => {
    const p = parseConflicts(MERGE);
    const seen: number[] = [];
    const r = sideDoc(p, (_c, n) => { seen.push(n); return n === 0 ? ["x"] : []; });
    expect(seen).toEqual([0, 1]);
    expect(r.lines).toEqual(["a", "x", "b"]);
    expect(r.start).toEqual([0, 1, 2, 3]);
  });
});
