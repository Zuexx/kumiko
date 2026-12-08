import { describe, expect, it } from "vitest";
import type { Ref } from "./ipc/types";
import {
  BAD_REF_NAME, cloudSlash, loadRefEditView, loadTagPush, refNameError, renamePlan, saveRefEditView, saveTagPush,
  suggestTags, upstreamChoices,
} from "./refEdit";

const ref = (o: Partial<Ref>): Ref =>
  ({ name: "x", kind: "local", remote: null, hash: "h", upstream: null, ahead: 0, behind: 0, gone: false, remoteHead: false, ...o });
const remote = (name: string, o: Partial<Ref> = {}) => ref({ name, kind: "remote", remote: name.split("/")[0], ...o });

describe("建議版號", () => {
  it("最新是預發布：預發布加一，另外建議正式版", () => {
    expect(suggestTags(["v0.1.0-beta.1", "v0.0.9"])).toEqual({ fill: "v0.1.0-beta.2", latest: "v0.1.0-beta.1", others: ["v0.1.0"] });
  });
  it("最新是正式版：修訂號加一，另外建議次版號與主版號", () => {
    expect(suggestTags(["v0.1.0-beta.2", "v0.1.0", "v0.0.3"])).toEqual({ fill: "v0.1.1", latest: "v0.1.0", others: ["v0.2.0", "v1.0.0"] });
  });
  it("依數字比大小，不依字串", () => {
    expect(suggestTags(["v0.9.0", "v0.10.0"]).latest).toBe("v0.10.0");
    expect(suggestTags(["v1.0.0-beta.9", "v1.0.0-beta.10"]).fill).toBe("v1.0.0-beta.11");
  });
  it("保留沒有 v 的寫法", () => {
    expect(suggestTags(["1.2.3"]).fill).toBe("1.2.4");
  });
  it("沒有版號標籤時預填 v0.1.0", () => {
    expect(suggestTags(["release", "old"])).toEqual({ fill: "v0.1.0", latest: null, others: [] });
    expect(suggestTags([])).toEqual({ fill: "v0.1.0", latest: null, others: [] });
  });
  it("預發布比同版號的正式版小、比前一版大", () => {
    expect(suggestTags(["v0.1.0", "v0.2.0-beta.1", "v0.1.1"]).latest).toBe("v0.2.0-beta.1");
    const s = suggestTags(["v1.0.0", "v2.0.0-rc.1"]);
    expect(s.fill).toBe("v2.0.0-rc.2");
    expect(s.others).toEqual(["v2.0.0"]);
    expect(suggestTags(["v1.0.0", "v1.0.0-beta.1", "v1.1.0-beta.1"]).others).toEqual(["v1.1.0"]);
    expect(suggestTags(["v0.1.0", "v1.0.0-beta.1"]).others).toEqual(["v1.0.0"]);
  });
  it("有沒有 v 都一起比，建議跟最新的寫法", () => {
    expect(suggestTags(["v1.0.0", "1.0.1"]).fill).toBe("1.0.2");
  });
});

describe("名稱檢查", () => {
  it("空白、格式、重複", () => {
    expect(refNameError("  ", [], "tag")).toBe("請輸入名稱");
    for (const bad of ["a b", "a..b", "a~1", "a^", "a:b", "a?", "a*", "a[", "a\\b", "/a", "a/", "a.lock", "a@{1}", "a//b", ".a", "@"]) {
      expect(refNameError(bad, [], "branch"), bad).toBe(BAD_REF_NAME);
    }
    expect(refNameError("v1", ["v1"], "tag")).toBe("已經有叫 v1 的標籤");
    expect(refNameError("feature/新功能", ["main"], "branch")).toBeNull();
  });
});

describe("上游清單", () => {
  const refs = [remote("origin/main"), remote("origin/feature/login"), remote("upstream/feature/login"), remote("origin/release/0.2")];
  it("同名排第一，其餘依名稱，標出目前的上游", () => {
    const b = ref({ name: "feature/login", upstream: "origin/main" });
    expect(upstreamChoices(b, refs, "")).toEqual([
      { name: "origin/feature/login", same: true, current: false },
      { name: "upstream/feature/login", same: true, current: false },
      { name: "origin/main", same: false, current: true },
      { name: "origin/release/0.2", same: false, current: false },
    ]);
  });
  it("搜尋不分大小寫", () => {
    expect(upstreamChoices(ref({ name: "x" }), refs, "RELEASE").map((c) => c.name)).toEqual(["origin/release/0.2"]);
  });
});

describe("改名要不要問遠端", () => {
  const feat = ref({ name: "feature/login", upstream: "origin/feature/login" });
  const refs = [feat, remote("origin/feature/login"), remote("origin/main", { remoteHead: true })];
  it("沒有上游不問", () => {
    expect(renamePlan(ref({ name: "a" }), refs, [])).toMatchObject({ ask: false, remote: null, untouched: null });
  });
  it("上游同名：問，預設遠端一起改", () => {
    expect(renamePlan(feat, refs, [])).toEqual({ ask: true, remote: "origin", disabled: null, closes: [], defaultRemote: true, untouched: null });
  });
  it("上游名稱不同：不問，說明遠端不受影響", () => {
    expect(renamePlan(ref({ name: "x", upstream: "origin/feature/login" }), refs, [])).toMatchObject({ ask: false, untouched: "origin/feature/login" });
  });
  it("上游已不存在：不問", () => {
    expect(renamePlan(ref({ name: "old", upstream: null, gone: true }), refs, [])).toMatchObject({ ask: false });
  });
  it("遠端的預設分支：停用遠端改名", () => {
    const main = ref({ name: "main", upstream: "origin/main" });
    expect(renamePlan(main, refs, [])).toMatchObject({ ask: true, disabled: "這是 origin 的預設分支，要先到網站上改預設分支", defaultRemote: false });
  });
  it("有開著的 PR：列出會關閉的 PR，預設只改本機", () => {
    const prs = [{ number: 12, head: "feature/login", crossRepo: false }, { number: 15, head: "feature/login", crossRepo: false },
      { number: 20, head: "other", crossRepo: false }, { number: 21, head: "feature/login", crossRepo: true }];
    expect(renamePlan(feat, refs, prs)).toMatchObject({ ask: true, disabled: null, closes: [12, 15], defaultRemote: false });
  });
});

describe("雲朵斜線", () => {
  const tags = new Set(["v1"]);
  it("標籤：確定不在遠端才顯示", () => {
    expect(cloudSlash(ref({ name: "v2", kind: "tag" }), ["origin"], tags)).toBe(true);
    expect(cloudSlash(ref({ name: "v1", kind: "tag" }), ["origin"], tags)).toBe(false);
    expect(cloudSlash(ref({ name: "v2", kind: "tag" }), ["origin"], null)).toBe(false);
  });
  it("本機分支：沒有上游、不是 gone 才顯示", () => {
    expect(cloudSlash(ref({ name: "a" }), ["origin"], tags)).toBe(true);
    expect(cloudSlash(ref({ name: "a", upstream: "origin/a" }), ["origin"], tags)).toBe(false);
    expect(cloudSlash(ref({ name: "a", gone: true }), ["origin"], tags)).toBe(false);
    expect(cloudSlash(remote("origin/a"), ["origin"], tags)).toBe(false);
  });
  it("沒有遠端時都不顯示", () => {
    expect(cloudSlash(ref({ name: "a" }), [], tags)).toBe(false);
    expect(cloudSlash(ref({ name: "v2", kind: "tag" }), [], new Set())).toBe(false);
  });
});

describe("設定", () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
  it("編輯方式預設 A", () => {
    const s = mem();
    expect(loadRefEditView(s)).toBe("A");
    saveRefEditView("B", s);
    expect(loadRefEditView(s)).toBe("B");
    s.setItem("kumiko.refEditView", "Z");
    expect(loadRefEditView(s)).toBe("A");
  });
  it("建立後推送預設勾", () => {
    const s = mem();
    expect(loadTagPush(s)).toBe(true);
    saveTagPush(false, s);
    expect(loadTagPush(s)).toBe(false);
  });
});
