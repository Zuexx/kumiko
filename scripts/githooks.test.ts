import { execFileSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { tempDirs } from "../e2e/temp-dirs.ts";

const tempDir = tempDirs(afterAll);

const HOOK = resolve(__dirname, "../.githooks/pre-commit");

function runHookWithFakePnpm(env: Record<string, string>) {
  const bin = tempDir("githooks-bin-");
  writeFileSync(join(bin, "pnpm"), '#!/bin/sh\nenv | grep "^GIT_" || true\n');
  chmodSync(join(bin, "pnpm"), 0o755);
  return execFileSync("sh", [HOOK], {
    cwd: resolve(__dirname, ".."),
    encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH ?? ""}`, ...env },
  });
}

describe("pre-commit", () => {
  it("不把 git 給 hook 的 repo 變數傳給 pnpm check，測試裡的 git 才不會打到這個 repo", () => {
    const out = runHookWithFakePnpm({ GIT_DIR: "/somewhere/.git", GIT_INDEX_FILE: "/somewhere/.git/index", GIT_WORK_TREE: "/somewhere" });
    expect(out).not.toMatch(/^GIT_(DIR|INDEX_FILE|WORK_TREE)=/m);
  });
});
