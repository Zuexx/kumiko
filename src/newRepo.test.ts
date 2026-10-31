import { describe, expect, it } from "vitest";
import { baseName, ghName, joinPath, loadNewRepoView, localNameError, newRepoErr, planLines, remoteUrlError, saveNewRepoView, suggestName, type PlanInput } from "./newRepo";

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("建立新儲存庫：設定", () => {
  it("預設 A，存過的讀得回來，壞值回預設", () => {
    const s = mem();
    expect(loadNewRepoView(s)).toBe("A");
    saveNewRepoView("C", s);
    expect(loadNewRepoView(s)).toBe("C");
    s.setItem("kumiko.newRepoView", "Z");
    expect(loadNewRepoView(s)).toBe("A");
  });
});

describe("名稱", () => {
  it("本機名稱：空的、不合法字元、Windows 保留名稱、結尾點或空白", () => {
    expect(localNameError("")).toBe("請輸入名稱");
    expect(localNameError("  ")).toBe("請輸入名稱");
    expect(localNameError("a/b")).toMatch(/不能有/);
    expect(localNameError("a:b")).toMatch(/不能有/);
    expect(localNameError("con")).toMatch(/保留/);
    expect(localNameError("LPT1.txt")).toMatch(/保留/);
    expect(localNameError("abc.")).toMatch(/結尾/);
    expect(localNameError("..")).toMatch(/結尾/);
    expect(localNameError("我的筆記")).toBeNull();
    expect(localNameError("my-notes")).toBeNull();
  });

  it("GitHub 名稱：不合法字元換成 -，連續的併成一個，頭尾的 - 拿掉", () => {
    expect(ghName("my-notes")).toBe("my-notes");
    expect(ghName("My Notes!")).toBe("My-Notes");
    expect(ghName("a  b__c.d")).toBe("a-b__c.d");
    expect(ghName("我的筆記")).toBe("");
    expect(ghName("筆記 v2")).toBe("v2");
  });

  it("建議名稱：加 -2，已經有數字就加一", () => {
    expect(suggestName("x")).toBe("x-2");
    expect(suggestName("x-2")).toBe("x-3");
    expect(suggestName("x-9")).toBe("x-10");
  });

  it("組路徑：去掉上層結尾的分隔符號", () => {
    expect(joinPath("D:\\Code\\", "a", true)).toBe("D:\\Code\\a");
    expect(joinPath("/home/me", "a", false)).toBe("/home/me/a");
    expect(joinPath("/", "a", false)).toBe("/a");
  });
});

describe("白話說明", () => {
  const base: PlanInput = {
    path: "D:\\Code\\my-notes", branch: "main", gitignore: "Node", readme: true,
    dir: { exists: false, isRepo: false, files: 0 }, commitExisting: true, github: null,
  };

  it("新資料夾：建立、README 和忽略清單做成第一筆提交、開啟", () => {
    expect(planLines(base)).toEqual([
      "建立資料夾 D:\\Code\\my-notes，在裡面建立 git 儲存庫，主要分支 main",
      "加入 README.md、Node 的忽略清單，做成第一筆提交",
      "開啟這個儲存庫",
    ]);
  });

  it("什麼都不加時沒有提交", () => {
    const l = planLines({ ...base, gitignore: null, readme: false });
    expect(l[1]).toBe("先不提交，儲存庫是空的");
  });

  it("已有檔案：做成第一筆提交，或留在變更裡", () => {
    const dir = { exists: true, isRepo: false, files: 12 };
    expect(planLines({ ...base, dir })[0]).toBe("在 D:\\Code\\my-notes 建立 git 儲存庫，主要分支 main（原本的檔案不會動）");
    expect(planLines({ ...base, dir })[1]).toBe("加入 Node 的忽略清單，把現有 12 個檔案做成第一筆提交");
    expect(planLines({ ...base, dir, commitExisting: false, gitignore: null })[1]).toBe("先不提交，現有 12 個檔案留在「變更」裡");
  });

  it("空的已存在資料夾當成新資料夾，但不說建立資料夾", () => {
    expect(planLines({ ...base, dir: { exists: true, isRepo: false, files: 0 } })[0]).toBe("在 D:\\Code\\my-notes 建立 git 儲存庫，主要分支 main");
  });

  it("GitHub：有提交才推送", () => {
    const github = { owner: "Zuexx", name: "my-notes", private: true };
    expect(planLines({ ...base, github })[2]).toBe("在 GitHub 建立私有儲存庫 Zuexx/my-notes，設成 origin，推送 main");
    expect(planLines({ ...base, github: { ...github, private: false }, readme: false, gitignore: null })[2])
      .toBe("在 GitHub 建立公開儲存庫 Zuexx/my-notes，設成 origin（還沒有提交，先不推送）");
  });
});

describe("錯誤訊息", () => {
  it("已知的碼翻成白話，其他照原文", () => {
    expect(newRepoErr("NEW_REPO_IS_REPO")).toMatch(/已經是 git 儲存庫/);
    expect(newRepoErr("NEW_REPO_NO_IDENTITY")).toMatch(/user\.name/);
    expect(newRepoErr("NEW_REPO_TAKEN")).toMatch(/已經有/);
    expect(newRepoErr("NEW_REPO_NET")).toMatch(/連不上/);
    expect(newRepoErr("NEW_REPO_PUSH:rejected")).toBe("推送失敗：rejected");
    expect(newRepoErr("NEW_REPO_FAILED:disk full")).toBe("建立失敗：disk full");
    expect(newRepoErr("GH_AUTH_EXPIRED")).toMatch(/重新登入/);
    expect(newRepoErr("別的")).toBe("別的");
  });
});

describe("推送時沒有遠端", () => {
  it("baseName 取資料夾名稱", () => {
    expect(baseName("D:\\Labs\\kumiko")).toBe("kumiko");
    expect(baseName("/home/me/proj/")).toBe("proj");
  });
  it("remoteUrlError 接受常見遠端網址", () => {
    for (const u of ["https://github.com/a/b.git", "ssh://git@host/a/b", "git@github.com:a/b.git", "D:\\repos\\b.git", "/srv/git/b.git", "file:///srv/b"]) {
      expect(remoteUrlError(u)).toBeNull();
    }
  });
  it("remoteUrlError 擋空白、空字串、亂打", () => {
    expect(remoteUrlError("")).not.toBeNull();
    expect(remoteUrlError("https://github.com/a b")).not.toBeNull();
    expect(remoteUrlError("my-repo")).not.toBeNull();
  });
});
