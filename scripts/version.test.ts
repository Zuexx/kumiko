import { describe, it, expect } from "vitest";
import { nextVersion, checkClean } from "./version";
describe("nextVersion", () => {
  it("預設把 beta 加一", () => {
    expect(nextVersion("0.1.0-beta.0")).toBe("0.1.0-beta.1");
    expect(nextVersion("0.1.0-beta.9")).toBe("0.1.0-beta.10");
  });
  it("patch／minor／major 會進位並從 beta.1 開始", () => {
    expect(nextVersion("0.1.0-beta.4", "patch")).toBe("0.1.1-beta.1");
    expect(nextVersion("0.1.3-beta.4", "minor")).toBe("0.2.0-beta.1");
    expect(nextVersion("0.2.3-beta.4", "major")).toBe("1.0.0-beta.1");
  });
  it("可直接指定版號，但必須是 X.Y.Z-beta.N", () => {
    expect(nextVersion("0.1.0-beta.4", "0.3.0-beta.1")).toBe("0.3.0-beta.1");
    expect(() => nextVersion("0.1.0-beta.4", "0.3.0")).toThrow(/beta/);
  });
  it("目前版號不是 beta 或格式壞掉就報錯", () => {
    expect(() => nextVersion("0.1.0")).toThrow(/beta/);
    expect(() => nextVersion("abc")).toThrow();
  });
});
describe("checkClean", () => {
  const ok = { branch: "main", dirty: false, behind: 0, ahead: 0 };
  it("乾淨的 main 可以出版", () => expect(checkClean(ok)).toBeNull());
  it("不在 main、有未提交變更、落後或領先 origin 都要停", () => {
    expect(checkClean({ ...ok, branch: "feat/x" })).toMatch(/main/);
    expect(checkClean({ ...ok, dirty: true })).toMatch(/未提交/);
    expect(checkClean({ ...ok, behind: 2 })).toMatch(/拉取/);
    expect(checkClean({ ...ok, ahead: 1 })).toMatch(/推送/);
  });
});

import { commandFor, releaseBranch, releaseCommands, recoveryHint, type Stage } from "./version";
describe("commandFor", () => {
  it("Windows 只有 pnpm 走 shell（pnpm.cmd），git／cargo 不走，避免參數被空白拆開", () => {
    expect(commandFor("pnpm", "win32")).toEqual({ file: "pnpm.cmd", shell: true });
    expect(commandFor("git", "win32")).toEqual({ file: "git", shell: false });
    expect(commandFor("cargo", "win32")).toEqual({ file: "cargo", shell: false });
  });
  it("Mac 一律不走 shell", () => {
    expect(commandFor("pnpm", "darwin")).toEqual({ file: "pnpm", shell: false });
  });
});
describe("releaseCommands", () => {
  const c = releaseCommands("v0.1.0-beta.12");
  it("版號提交放在 release/<tag> 分支", () => {
    expect(releaseBranch("v0.1.0-beta.12")).toBe("release/v0.1.0-beta.12");
    expect(c.branch).toEqual(["switch", "-c", "release/v0.1.0-beta.12"]);
    expect(c.pushBranch).toEqual(["push", "-u", "origin", "release/v0.1.0-beta.12"]);
  });
  it("main 有分支保護：沒有任何一步直接推 main", () => {
    for (const args of [c.pushBranch, c.pushTag]) {
      expect(args).not.toContain("main");
    }
  });
  it("開 PR 到 main，等 CI 全過、失敗就停", () => {
    expect(c.createPr).toEqual(expect.arrayContaining(["pr", "create", "--base", "main", "--head", "release/v0.1.0-beta.12"]));
    expect(c.watchChecks).toEqual(["pr", "checks", "release/v0.1.0-beta.12", "--watch", "--fail-fast"]);
  });
  it("只合併測過的那個提交", () => {
    expect(c.merge("abc123")).toEqual(["pr", "merge", "release/v0.1.0-beta.12", "--merge", "--delete-branch", "--match-head-commit", "abc123"]);
  });
  it("tag 打在合併後的提交上，只推 tag", () => {
    expect(c.tag("def456")).toEqual(["tag", "v0.1.0-beta.12", "def456"]);
    expect(c.pushTag).toEqual(["push", "origin", "v0.1.0-beta.12"]);
  });
});
describe("recoveryHint", () => {
  const tag = "v1.0.0-beta.1";
  const branch = "release/v1.0.0-beta.1";
  it("開了分支、還沒提交：還原檔案、回 main、刪分支", () => {
    const h = recoveryHint("branch", tag);
    expect(h).toContain("git checkout -- .");
    expect(h).toContain(`git branch -D ${branch}`);
  });
  it("已提交、分支還沒推上去：給重推的指令，也給放棄的指令", () => {
    const h = recoveryHint("commit", tag);
    expect(h).toContain(`git push -u origin ${branch}`);
    expect(h).toContain(`git branch -D ${branch}`);
  });
  it("分支已推、PR 還沒開：給開 PR 的指令，放棄要刪遠端分支", () => {
    const h = recoveryHint("pushed", tag);
    expect(h).toContain("gh pr create");
    expect(h).toContain(`git push origin --delete ${branch}`);
  });
  it("PR 開了但 CI 沒過或合不進去：看檢查、合併後怎麼補 tag，放棄要關 PR", () => {
    const h = recoveryHint("pr", tag);
    expect(h).toContain(`gh pr checks ${branch}`);
    expect(h).toContain(`git push origin ${tag}`);
    expect(h).toContain(`gh pr close ${branch} --delete-branch`);
  });
  it("已合併、還沒打 tag：在合併後的 main 打 tag 再推", () => {
    const h = recoveryHint("merged", tag);
    expect(h).toContain("git merge --ff-only origin/main");
    expect(h).toContain(`git tag ${tag}`);
    expect(h).toContain(`git push origin ${tag}`);
  });
  it("tag 打了但推送失敗：給重推的指令", () => {
    expect(recoveryHint("tag", tag)).toContain(`git push origin ${tag}`);
  });
  it("任何一步的提示都不叫人直接推 main", () => {
    const stages: Stage[] = ["branch", "commit", "pushed", "pr", "merged", "tag"];
    for (const s of stages) {
      const pushes = recoveryHint(s, tag)
        .split(/\n|&&|：/)
        .map((cmd) => cmd.trim().split(/\s+/))
        .filter((words) => words[0] === "git" && words[1] === "push");
      for (const words of pushes) expect(words).not.toContain("main");
    }
  });
});
