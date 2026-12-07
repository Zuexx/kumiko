import { spawn, execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { sleep } from "./driver.ts";
import { finish, flowNames, runFlows } from "./harness.ts";
import { ROOT } from "./repo.ts";
import { e2eTauriConfig } from "./tauri-config.ts";
import { Session } from "./wd.ts";

const HERE = import.meta.dirname;
const PROJECT = resolve(HERE, "..");
const TARGET = join(PROJECT, "src-tauri", "target", "e2e");
const APP = join(TARGET, "debug", process.platform === "win32" ? "kumiko.exe" : "kumiko");
const DRIVER = join(HERE, ".bin", process.platform === "win32" ? "msedgedriver.exe" : "msedgedriver");
const OUT = join(HERE, "out");
const PORT = 4444;
const CONFIG = join(TARGET, "tauri.e2e.conf.json");

const args = process.argv.slice(2);
const only = args.filter((a) => !a.startsWith("--"));

if (!args.includes("--no-build")) {
  const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
  mkdirSync(TARGET, { recursive: true });
  writeFileSync(CONFIG, JSON.stringify(e2eTauriConfig(
    readJson(join(PROJECT, "src-tauri", "tauri.conf.json")),
    readJson(join(HERE, "tauri.e2e.conf.json")),
  )));
  console.log("編譯測試版 Kumiko…");
  execSync(`pnpm tauri build --debug --no-bundle --config "${CONFIG}"`, {
    cwd: PROJECT, stdio: "inherit",
    env: { ...process.env, CARGO_TARGET_DIR: TARGET },
  });
}
if (!existsSync(APP)) throw new Error(`找不到 ${APP}，先拿掉 --no-build 編一次`);
if (!existsSync(DRIVER)) throw new Error(`找不到 ${DRIVER}（Edge WebDriver，版本要和 WebView2 一樣）`);

const tauriDriver = join(homedir(), ".cargo", "bin", process.platform === "win32" ? "tauri-driver.exe" : "tauri-driver");
const driver = spawn(tauriDriver, ["--port", String(PORT), "--native-driver", DRIVER], { stdio: "inherit" });
process.on("exit", () => driver.kill());
await sleep(1000);

mkdirSync(ROOT, { recursive: true });
const results = await runFlows({
  mode: "app",
  out: OUT,
  names: flowNames(only),
  start: () => Session.start(`http://127.0.0.1:${PORT}`, APP),
});
driver.kill();
finish(results, OUT);
