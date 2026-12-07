import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, poll, sleep, type Driver } from "./driver.ts";

export type Mode = "app" | "browser";

export interface Screen {
  css: string;
  text?: string;
}

export interface Ctx {
  s: Driver;
  mode: Mode;
  shot(name: string): Promise<void>;
  open(...dirs: string[]): Promise<void>;
  prefs(kv: Record<string, string>): Promise<void>;
  reset(): Promise<void>;
  log(msg: string): void;
  skip(reason: string): never;
  fake(cmd: string, value: unknown): Promise<void>;
  untilGit(probe: () => boolean, ui: Screen, why: string): Promise<void>;
}

export type Flow = (c: Ctx) => Promise<void>;

export type Status = "ok" | "fail" | "skip";

export interface Outcome {
  name: string;
  status: Status;
  detail?: string;
  shots: number;
}

export const FAKES_KEY = "kumiko.e2e.fakes";

export const FLOW_DIR = join(import.meta.dirname, "flows");

class Skipped extends Error {}

class ProbeFailed {
  readonly cause: unknown;
  constructor(cause: unknown) { this.cause = cause; }
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function withCauses(e: unknown): string {
  let text = messageOf(e);
  for (let c = e instanceof Error ? e.cause : undefined; c !== undefined; c = c instanceof Error ? c.cause : undefined) {
    text += `（原因：${messageOf(c)}）`;
  }
  return text;
}

export function flowNames(only: string[]): string[] {
  return readdirSync(FLOW_DIR)
    .filter((f) => f.endsWith(".ts"))
    .map((f) => f.slice(0, -3))
    .filter((n) => only.length === 0 || only.includes(n));
}

const loadFlow = async (name: string): Promise<Flow> =>
  ((await import(pathToFileURL(join(FLOW_DIR, `${name}.ts`)).href)) as { default: Flow }).default;

export interface RunOptions {
  mode: Mode;
  out: string;
  names: string[];
  start: () => Promise<Driver>;
  load?: (name: string) => Promise<Flow>;
  settle?: number;
  untilGitMs?: number;
}

export async function runFlows({ mode, out, names, start, load = loadFlow, settle = 250, untilGitMs = 10_000 }: RunOptions): Promise<Outcome[]> {
  const results: Outcome[] = [];
  for (const name of names) {
    const dir = join(out, name);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    let n = 0;
    const lines: string[] = [];
    const s = await start();
    const shot = async (label: string) => {
      await sleep(settle);
      writeFileSync(join(dir, `${String(++n).padStart(2, "0")}-${label}.png`), await s.screenshot());
    };
    const reload = async (until: string) => {
      await sleep(settle * 2);
      await s.wait(until);
    };
    const ctx: Ctx = {
      s,
      mode,
      shot,
      reset: async () => {
        await s.exec(`localStorage.clear(); localStorage.setItem("kumiko.lang", "zh"); location.reload();`);
        await reload("body");
      },
      open: async (...dirs: string[]) => {
        await s.exec(`localStorage.clear();
          localStorage.setItem("kumiko.lang", "zh");
          localStorage.setItem("kumiko.tabs", JSON.stringify(arguments[0]));
          localStorage.setItem("kumiko.activeTab", JSON.stringify(arguments[0][0]));
          location.reload();`, dirs);
        await reload(".rows");
      },
      prefs: async (kv: Record<string, string>) => {
        await s.exec(`for (const [k, v] of Object.entries(arguments[0])) localStorage.setItem(k, v);
          location.reload();`, kv);
        await reload(".rows");
      },
      log: (m) => { lines.push(m); console.log(`  ${m}`); },
      skip: (reason) => { throw new Skipped(reason); },
      fake: async (cmd, value) => {
        if (mode === "app") ctx.skip("需要假資料，只在瀏覽器模式跑");
        await s.exec(`const [key, cmd, value] = arguments;
          const all = JSON.parse(sessionStorage.getItem(key) ?? "{}");
          all[cmd] = value;
          sessionStorage.setItem(key, JSON.stringify(all));`, FAKES_KEY, cmd, value);
      },
      untilGit: async (probe, ui, why) => {
        try {
          await poll(async () => {
            try { return probe(); } catch (cause) { throw new ProbeFailed(cause); }
          }, untilGitMs, () => `git 在 ${untilGitMs}ms 內沒變`);
        } catch (e) {
          if (e instanceof ProbeFailed) throw new Error(`檢查 git 時出錯：${why}`, { cause: e.cause });
          throw new Error(`等不到 git：${why}`, { cause: e });
        }
        try {
          await s.wait(ui.css, ui.text);
        } catch (cause) {
          throw new Error(`git 已經變了，畫面等不到 ${describe(ui.css, ui.text)}：${why}`, { cause });
        }
      },
    };
    console.log(`▶ ${name}`);
    try {
      await s.wait("#root > *");
      await (await load(name))(ctx);
      results.push({ name, status: "ok", shots: n });
    } catch (e) {
      if (e instanceof Skipped) {
        results.push({ name, status: "skip", detail: e.message, shots: n });
        console.log(`  – 跳過：${e.message}`);
      } else {
        const toasts = await s.exec<string[] | undefined>(`return [...document.querySelectorAll(".toast")].map((t) => t.textContent);`).catch(() => undefined);
        const said = toasts?.length ? `（畫面上的提示：${toasts.join("；")}）` : "";
        const ui = await s.exec<{ menu: string | null; focus: boolean } | undefined>(
          `const m = document.querySelector(".menu"); return { menu: m ? m.textContent : null, focus: document.hasFocus() };`,
        ).catch(() => undefined);
        const menu = ui?.menu ? `（開著的選單：${ui.menu}）` : "";
        const focus = ui && !ui.focus ? "（視窗沒有焦點）" : "";
        const err = withCauses(e) + said + menu + focus;
        await shot("失敗").catch(() => {});
        results.push({ name, status: "fail", detail: err, shots: n });
        console.log(`  ✗ ${err}`);
      }
    } finally {
      writeFileSync(join(dir, "log.txt"), lines.join("\n"));
      await s.end();
    }
  }
  return results;
}

const MARK: Record<Status, string> = { ok: "✓", fail: "✗", skip: "–" };

export function summary(results: Outcome[]): { lines: string[]; ok: boolean } {
  return {
    lines: results.map((r) => {
      const detail = r.detail === undefined ? "" : `：${r.status === "skip" ? "跳過：" : ""}${r.detail}`;
      return `${MARK[r.status]} ${r.name}（截圖 ${r.shots} 張）${detail}`;
    }),
    ok: results.every((r) => r.status !== "fail"),
  };
}

export function finish(results: Outcome[], out: string): never {
  const { lines, ok } = summary(results);
  console.log("");
  for (const l of lines) console.log(l);
  console.log(`截圖在 ${out}`);
  process.exit(ok ? 0 : 1);
}
