import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const ROOT = join(tmpdir(), "kumiko-e2e");

export class Repo {
  readonly dir: string;
  constructor(dir: string) { this.dir = dir; }

  static init(name: string): Repo {
    const dir = join(ROOT, name);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const r = new Repo(dir);
    r.git("init", "-q", "-b", "main");
    r.git("config", "user.name", "Kumiko Test");
    r.git("config", "user.email", "test@kumiko.invalid");
    r.git("config", "commit.gpgsign", "false");
    r.git("config", "core.autocrlf", "false");
    return r;
  }

  git(...args: string[]): string {
    return execFileSync("git", args, { cwd: this.dir, encoding: "utf8" }).trim();
  }

  write(path: string, text: string) {
    const p = join(this.dir, path);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }

  commit(msg: string, files: Record<string, string> = { [`${msg.replace(/\W+/g, "-")}.txt`]: msg + "\n" }) {
    for (const [p, t] of Object.entries(files)) this.write(p, t);
    this.git("add", "-A");
    this.git("commit", "-q", "-m", msg);
  }

  static basic(name: string): Repo {
    const r = Repo.init(name);
    r.commit("第一筆", { "README.md": "# 練習\n" });
    r.commit("加入 app", { "src/app.ts": "export const a = 1;\n" });
    r.git("switch", "-q", "-c", "feature");
    r.commit("feature 一", { "src/feat.ts": "export const f = 1;\n" });
    r.commit("feature 二", { "src/feat.ts": "export const f = 2;\n" });
    r.git("switch", "-q", "main");
    r.commit("main 再一筆", { "README.md": "# 練習\n\n說明\n" });
    return r;
  }
}
