import { execSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";
import { FAKES_KEY, finish, flowNames, runFlows } from "./harness.ts";
import { PwDriver } from "./pw.ts";
import { ROOT } from "./repo.ts";

const HERE = import.meta.dirname;
const PROJECT = resolve(HERE, "..");
const MANIFEST = join(PROJECT, "src-tauri", "Cargo.toml");
const BRIDGE = join(PROJECT, "src-tauri", "target", "debug", process.platform === "win32" ? "bridge.exe" : "bridge");
const DIST = join(PROJECT, "dist");
const OUT = join(HERE, "out-browser");

const args = process.argv.slice(2);
const only = args.filter((a) => !a.startsWith("--"));

if (!args.includes("--no-build")) {
  console.log("編譯前端與 bridge…");
  execSync("pnpm exec vite build --logLevel warn", { cwd: PROJECT, stdio: "inherit" });
  execSync(`cargo build --manifest-path "${MANIFEST}" --features bridge --bin bridge`, { cwd: PROJECT, stdio: "inherit" });
}

interface Hello { port: number; token: string }

function startBridge(home: string): Promise<{ child: ChildProcess; hello: Hello }> {
  const child = spawn(BRIDGE, ["--dist", DIST, "--home", home], { stdio: ["pipe", "pipe", "inherit"] });
  return new Promise((ok, fail) => {
    child.once("error", fail);
    child.once("exit", (code) => fail(new Error(`bridge 啟動失敗（exit ${code}）`)));
    if (!child.stdout) return fail(new Error("bridge 沒有 stdout"));
    createInterface({ input: child.stdout }).once("line", (line) => ok({ child, hello: JSON.parse(line) as Hello }));
  });
}

const home = mkdtempSync(join(tmpdir(), "kumiko-bridge-home-"));
let bridge: ChildProcess | undefined;
process.on("exit", () => {
  bridge?.kill();
  rmSync(home, { recursive: true, force: true });
});
process.on("SIGINT", () => process.exit(130));
process.on("SIGTERM", () => process.exit(143));

const { child, hello } = await startBridge(home);
bridge = child;
const browser = await chromium.launch({ executablePath: process.env.KUMIKO_CHROMIUM || undefined });

mkdirSync(ROOT, { recursive: true });
const url = `http://127.0.0.1:${hello.port}/`;
const results = await runFlows({
  mode: "browser",
  out: OUT,
  names: flowNames(only),
  start: () => PwDriver.start(browser, url, { token: hello.token, fakesKey: FAKES_KEY, sep, delimiter }),
});
await browser.close();
finish(results, OUT);
