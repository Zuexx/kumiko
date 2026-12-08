import { spawn, execSync } from "node:child_process";
import { join } from "node:path";
import { homedir } from "node:os";
import { sleep } from "./driver.ts";
import { Session } from "./wd.ts";

const HERE = import.meta.dirname;
const APP = join(HERE, "..", "src-tauri", "target", "e2e", "debug", "kumiko.exe");
const DRIVER = join(HERE, ".bin", "msedgedriver.exe");
const PORT = 4444;
const N = Number(process.argv[2] ?? 150);

const count = (image: string) => {
  try {
    return execSync(`tasklist /FI "IMAGENAME eq ${image}" /NH`, { encoding: "utf8" }).split("\n").filter((l) => l.includes(image)).length;
  } catch { return -1; }
};

const driver = spawn(join(homedir(), ".cargo", "bin", "tauri-driver.exe"), ["--port", String(PORT), "--native-driver", DRIVER], { stdio: "inherit" });
process.on("exit", () => driver.kill());
await sleep(1000);
let lagMax = 0;
let lagAt = Date.now();
setInterval(() => { const d = Date.now() - lagAt - 100; if (d > lagMax) lagMax = d; lagAt = Date.now(); }, 100).unref();

interface Probe { ms: number; at: number; v?: { href: string; ready: string; kids: number; now: number; vis: string; focus: boolean }; err?: string }
const slow: string[] = [];
const totals: number[] = [];
for (let i = 0; i < N; i++) {
  const before = { app: count("kumiko.exe"), wv: count("msedgewebview2.exe") };
  const t0 = Date.now();
  const s = await Session.start(`http://127.0.0.1:${PORT}`, APP);
  const started = Date.now() - t0;
  const probes: Probe[] = [];
  const t1 = Date.now();
  let ok = false;
  while (Date.now() - t1 < 60_000) {
    const p0 = Date.now();
    try {
      const v = await s.exec<Probe["v"]>(`return { href: location.href, ready: document.readyState, kids: document.getElementById("root")?.childElementCount ?? -1, now: Math.round(performance.now()), vis: document.visibilityState, focus: document.hasFocus() };`);
      probes.push({ ms: Date.now() - p0, at: p0 - t1, v });
      if (v && v.kids > 0) { ok = true; break; }
    } catch (e) {
      probes.push({ ms: Date.now() - p0, at: p0 - t1, err: String(e) });
    }
    await sleep(150);
  }
  const total = Date.now() - t1;
  totals.push(total);
  const lag = lagMax; lagMax = 0;
  const line = `${new Date().toISOString().slice(11, 23)} lag=${lag}ms #${i} start=${started}ms root=${total}ms probes=${probes.length} ok=${ok} before(app=${before.app},wv=${before.wv})`;
  console.log(line);
  if (!ok || total > 3000 || probes.some((p) => p.err)) {
    const detail = probes.map((p) => `  +${p.at}ms took ${p.ms}ms ${p.err ?? JSON.stringify(p.v)}`).join("\n");
    slow.push(`${line}\n${detail}`);
    console.log(detail);
  }
  if (i % 3 === 0) {
    await s.exec(`localStorage.setItem("kumiko.lang", "zh"); location.reload();`).catch(() => {});
    await sleep(500);
  }
  await s.end();
}
driver.kill();
totals.sort((a, b) => a - b);
const q = (f: number) => totals[Math.min(totals.length - 1, Math.floor(f * totals.length))];
console.log(`\nN=${N} root ms: p50=${q(0.5)} p90=${q(0.9)} p99=${q(0.99)} max=${totals.at(-1)}`);
console.log(`slow/err: ${slow.length}`);
for (const s of slow) console.log(s);
