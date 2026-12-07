import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Driver } from "./driver.ts";
import { FAKES_KEY, runFlows, summary, type Flow, type Mode } from "./harness.ts";

class StubDriver implements Driver {
  scripts: { script: string; args: unknown[] }[] = [];
  ended = false;
  async find() { return {}; }
  async wait() { return {}; }
  async gone() {}
  async click() {}
  async type() {}
  async keys() {}
  async hover() {}
  async drag() {}
  async rightClick() {}
  async exec<T>(script: string, ...args: unknown[]): Promise<T> {
    this.scripts.push({ script, args });
    return undefined as T;
  }
  async text() { return null; }
  async screenshot() { return Buffer.from("png"); }
  async end() { this.ended = true; }
}

const dirs: string[] = [];
const outDir = () => {
  const d = mkdtempSync(join(tmpdir(), "kumiko-harness-"));
  dirs.push(d);
  return d;
};
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

async function run(mode: Mode, flows: Record<string, Flow>, driver: () => StubDriver = () => new StubDriver()) {
  const drivers: StubDriver[] = [];
  const out = outDir();
  const results = await runFlows({
    mode,
    out,
    names: Object.keys(flows),
    start: async () => { const d = driver(); drivers.push(d); return d; },
    load: async (name) => flows[name],
    settle: 0,
    untilGitMs: 300,
  });
  return { results, drivers, out };
}

describe("runFlows", () => {
  it("adds the app's visible toasts to a failure, so a failed step shows what the app said", async () => {
    const out = outDir();
    const results = await runFlows({
      mode: "app",
      out,
      names: ["undo"],
      start: async () => {
        const d = new StubDriver();
        d.exec = async <T,>(script: string) => (script.includes(".toast") ? ["無法安全復原"] : undefined) as T;
        return d;
      },
      load: async () => async () => { throw new Error("復原退回：期望 a，實際 b"); },
      settle: 0,
    });
    expect(results[0].detail).toBe("復原退回：期望 a，實際 b（畫面上的提示：無法安全復原）");
  });

  it("adds an open menu and lost window focus to a failure, so a vanished menu can be told apart from one that never opened", async () => {
    const failWith = async (state: { menu: string | null; focus: boolean }) => {
      const results = await runFlows({
        mode: "app",
        out: outDir(),
        names: ["actions"],
        start: async () => {
          const d = new StubDriver();
          d.exec = async <T,>(script: string) => (script.includes("hasFocus") ? state : undefined) as T;
          return d;
        },
        load: async () => async () => { throw new Error("等不到可以按的 .menu *"); },
        settle: 0,
      });
      return results[0].detail;
    };
    expect(await failWith({ menu: null, focus: true })).toBe("等不到可以按的 .menu *");
    expect(await failWith({ menu: null, focus: false })).toBe("等不到可以按的 .menu *（視窗沒有焦點）");
    expect(await failWith({ menu: "複製提交編號", focus: true })).toBe("等不到可以按的 .menu *（開著的選單：複製提交編號）");
  });

  it("passes, fails and skips each flow on its own driver", async () => {
    const { results, drivers } = await run("browser", {
      good: async () => {},
      bad: async () => { throw new Error("等不到 .rows"); },
      native: async ({ skip }) => skip("需要原生檔案對話框"),
    });
    expect(results.map((r) => [r.name, r.status, r.detail])).toEqual([
      ["good", "ok", undefined],
      ["bad", "fail", "等不到 .rows"],
      ["native", "skip", "需要原生檔案對話框"],
    ]);
    expect(drivers).toHaveLength(3);
    expect(drivers.every((d) => d.ended)).toBe(true);
  });

  it("numbers screenshots per flow and writes the log", async () => {
    const { results, out } = await run("browser", {
      shots: async ({ shot, log }) => { await shot("歡迎頁"); log("看到歡迎頁"); await shot("提交圖"); },
    });
    expect(results[0].shots).toBe(2);
    expect(readdirSync(join(out, "shots")).sort()).toEqual(["01-歡迎頁.png", "02-提交圖.png", "log.txt"]);
    expect(readFileSync(join(out, "shots", "log.txt"), "utf8")).toBe("看到歡迎頁");
  });

  it("saves a failure screenshot when a flow throws", async () => {
    const { out } = await run("browser", { broken: async () => { throw new Error("x"); } });
    expect(readdirSync(join(out, "broken"))).toContain("01-失敗.png");
  });

  it("fake() stores canned results for the browser shim", async () => {
    const { results, drivers } = await run("browser", {
      faked: async ({ fake }) => { await fake("pr_list", [{ number: 1 }]); },
    });
    expect(results[0].status).toBe("ok");
    const call = drivers[0].scripts.find((c) => c.script.includes("sessionStorage"));
    expect(call?.args).toEqual([FAKES_KEY, "pr_list", [{ number: 1 }]]);
  });

  it("fake() skips the flow in the real app", async () => {
    const { results } = await run("app", { faked: async ({ fake }) => { await fake("pr_list", []); throw new Error("unreachable"); } });
    expect(results[0]).toMatchObject({ status: "skip", detail: "需要假資料，只在瀏覽器模式跑" });
  });

  it("untilGit fails with the git reason when git never changes, keeping the cause", async () => {
    let error: unknown;
    const { results } = await run("browser", {
      stuck: async ({ untilGit }) => {
        await untilGit(() => false, { css: ".row", text: "v9" }, "標籤 v9").catch((e: unknown) => { error = e; throw e; });
      },
    });
    expect(results[0].detail).toBe("等不到 git：標籤 v9（原因：git 在 300ms 內沒變）");
    expect((error as Error).cause).toBeInstanceOf(Error);
  });

  it("untilGit reports a probe that throws as a git error right away, not as waiting too long", async () => {
    let probes = 0;
    const { results } = await run("browser", {
      broken: async ({ untilGit }) => {
        await untilGit(() => { probes++; throw new Error("fatal: ambiguous argument 'v9^{commit}'"); }, { css: ".row", text: "v9" }, "標籤 v9");
      },
    });
    expect(results[0].detail).toBe("檢查 git 時出錯：標籤 v9（原因：fatal: ambiguous argument 'v9^{commit}'）");
    expect(probes).toBe(1);
  });

  it("untilGit fails with the screen it waited for when git changed but the screen did not", async () => {
    let error: unknown;
    const screenError = new Error("等不到 .row「v9」");
    const { results } = await run(
      "browser",
      {
        stale: async ({ untilGit }) => {
          await untilGit(() => true, { css: ".row", text: "v9" }, "標籤 v9").catch((e: unknown) => { error = e; throw e; });
        },
      },
      () => Object.assign(new StubDriver(), { wait: async (css: string) => { if (css === ".row") throw screenError; return {}; } }),
    );
    expect(results[0].detail).toBe("git 已經變了，畫面等不到 .row「v9」：標籤 v9（原因：等不到 .row「v9」）");
    expect((error as Error).cause).toBe(screenError);
  });

  it("untilGit waits for the screen after git changes, with the css and text it was given", async () => {
    const steps: string[] = [];
    let probes = 0;
    let painted!: () => void;
    const screen = new Promise<void>((ok) => { painted = ok; });
    const { results } = await run(
      "browser",
      {
        late: async ({ untilGit }) => {
          const done = untilGit(() => ++probes >= 2, { css: ".row", text: "v9" }, "標籤 v9").then(() => steps.push("done"));
          await new Promise((ok) => setTimeout(ok, 400));
          steps.push("painted");
          painted();
          await done;
        },
      },
      () => Object.assign(new StubDriver(), {
        wait: async (css: string, text?: string) => {
          if (css !== ".row") return {};
          steps.push(`wait ${css} ${text}`);
          await screen;
          return {};
        },
      }),
    );
    expect(results[0].status).toBe("ok");
    expect(probes).toBe(2);
    expect(steps).toEqual(["wait .row v9", "painted", "done"]);
  });

  it("summary lists every flow and only fails on failures", () => {
    const text = summary([
      { name: "a", status: "ok", shots: 2 },
      { name: "b", status: "skip", detail: "原生選單", shots: 0 },
    ]);
    expect(text.lines).toEqual(["✓ a（截圖 2 張）", "– b（截圖 0 張）：跳過：原生選單"]);
    expect(text.ok).toBe(true);
    expect(summary([{ name: "c", status: "fail", detail: "boom", shots: 1 }]).ok).toBe(false);
  });
});
