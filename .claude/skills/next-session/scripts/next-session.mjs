#!/usr/bin/env node
// 開一個新的 Claude Code session 接手 HANDOFF.md，然後關掉目前這個。
// 用法：node next-session.mjs --model <opus|sonnet> [--no-close] [--dry-run]
// 審查模式：node next-session.mjs --model opus --audit <審查交接檔>（開新分頁當審查者，目前的實作 session 照常關掉；審查者寫完報告再交棒給新的實作 session）
import { spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const model = opt("--model");
if (!["opus", "sonnet"].includes(model)) {
  console.error("要指定 --model opus（規劃）或 --model sonnet（實作）");
  process.exit(2);
}
const dryRun = flag("--dry-run");
const auditFile = opt("--audit");
if (flag("--audit") && !auditFile) {
  console.error("--audit 後面要接審查交接檔的路徑");
  process.exit(2);
}
const close = !flag("--no-close");
const cwd = process.cwd();
const prompt = auditFile
  ? `你是獨立的審查者，沒看過實作過程。讀 ${auditFile}，照裡面的指示審查。只回報、不修改程式與測試（只能寫報告檔）。報告寫完後，照 .claude/skills/next-session/SKILL.md 寫 HANDOFF.md 並用 --model opus 交棒給新的實作 session，不要自己修。`
  : "讀 HANDOFF.md 最上面的「下一個 session」段落，照著做。";
const env = process.env;
const isWin = process.platform === "win32";

const sq = (s) => `'${s.replace(/'/g, isWin ? "''" : `'\\''`)}'`;
// cswitch 依 CSWITCH_ACCOUNT 決定帳號；新分頁是新的 shell 不會繼承，沒帶就會回到 main
const account = /^[\w.-]+$/.test(env.CSWITCH_ACCOUNT ?? "") ? env.CSWITCH_ACCOUNT : null;
const setAccount = !account ? "" : isWin ? `$env:CSWITCH_ACCOUNT=${sq(account)}; ` : `export CSWITCH_ACCOUNT=${sq(account)} && `;
const claudeCmd = `${setAccount}claude --model ${model} ${sq(prompt)}`;
const posixCmd = `cd ${sq(cwd)} && ${claudeCmd}`;

function detect() {
  if (env.HERDR_ENV === "1" && env.HERDR_PANE_ID) return "herdr";
  if (env.ORCA_TERMINAL_HANDLE) return "orca";
  if (env.TERM_PROGRAM === "iTerm.app" || env.ITERM_SESSION_ID) return "iterm2";
  if (env.WT_SESSION) return "windows-terminal";
  return "unknown";
}

function run(cmd, cmdArgs) {
  if (dryRun) {
    console.log("[dry-run]", cmd, cmdArgs.map((a) => JSON.stringify(a)).join(" "));
    return "";
  }
  const r = spawnSync(cmd, cmdArgs, { encoding: "utf8", shell: false });
  if (r.status !== 0) {
    throw new Error(`${cmd} 失敗（${r.status}）：${(r.stderr || r.stdout || "").trim()}`);
  }
  return r.stdout;
}

const asStr = (s) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

const launchers = {
  iterm2() {
    run("osascript", [
      "-e", 'tell application "iTerm2"',
      "-e", "tell current window",
      "-e", "set t to (create tab with default profile)",
      "-e", `tell current session of t to write text ${asStr(posixCmd)}`,
      "-e", "end tell",
      "-e", "end tell",
    ]);
  },
  "windows-terminal"() {
    const shell = spawnSync("where", ["pwsh"]).status === 0 ? "pwsh" : "powershell";
    run("wt.exe", ["-w", "0", "new-tab", "--startingDirectory", cwd, shell, "-NoExit", "-Command", claudeCmd]);
  },
  herdr() {
    const ws = env.HERDR_WORKSPACE_ID ? ["--workspace", env.HERDR_WORKSPACE_ID] : [];
    const out = run("herdr", ["tab", "create", ...ws, "--cwd", cwd, "--label", `claude ${model}`, "--focus"]);
    const pane = dryRun ? "<new-pane>" : rootPane(out);
    if (!pane) throw new Error(`herdr 沒回傳新分頁的 pane：${out}`);
    run("herdr", ["pane", "run", pane, claudeCmd]);
  },
  orca() {
    run("orca", ["terminal", "create", "--worktree", "current", "--title", `claude ${model}`, "--command", isWin ? claudeCmd : posixCmd, "--focus", "--json"]);
  },
};

// herdr 的 tab create 回 `.result.root_pane`（含 pane_id）
function rootPane(text) {
  try {
    const root = JSON.parse(text)?.result?.root_pane;
    return typeof root === "string" ? root : root?.pane_id;
  } catch {
    return undefined;
  }
}

// 關閉目前 session：先結束 claude（存好對話），再關掉分頁／窗格。用獨立的背景程序，讓這次回覆先印完。
function scheduleClose(kind) {
  const pid = env.CLAUDE_PID;
  if (!pid) {
    console.log("找不到 CLAUDE_PID，目前的 session 請手動關閉。");
    return;
  }
  const steps = [];
  if (isWin) {
    steps.push(`Start-Sleep 4; $c = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; Stop-Process -Id ${pid} -ErrorAction SilentlyContinue`);
    if (kind === "windows-terminal") steps.push(`Start-Sleep 1; if ($c) { Stop-Process -Id $c.ParentProcessId -ErrorAction SilentlyContinue }`);
  } else {
    steps.push(`sleep 4; kill -TERM ${pid} 2>/dev/null; sleep 2`);
    if (kind === "iterm2" && env.ITERM_SESSION_ID) {
      const id = env.ITERM_SESSION_ID.split(":").pop();
      steps.push(`osascript -e 'tell application "iTerm2" to repeat with w in windows' -e 'repeat with t in tabs of w' -e 'repeat with s in sessions of t' -e 'if id of s is "${id}" then close s' -e 'end repeat' -e 'end repeat' -e 'end repeat'`);
    }
  }
  if (kind === "herdr") steps.push(`herdr pane close ${env.HERDR_PANE_ID}`);
  if (kind === "orca") steps.push(`orca terminal close --terminal ${env.ORCA_TERMINAL_HANDLE} --tab`);

  const script = steps.join(isWin ? "; " : "; ");
  if (dryRun) {
    console.log("[dry-run] 關閉：", script);
    return;
  }
  const log = join(tmpdir(), "next-session-close.log");
  writeFileSync(log, `${new Date().toISOString()} ${kind}\n${script}\n`);
  const child = isWin
    ? spawn("powershell", ["-NoProfile", "-Command", script], { detached: true, stdio: "ignore", windowsHide: true })
    : spawn("sh", ["-c", script], { detached: true, stdio: "ignore" });
  child.unref();
}

const kind = detect();
if (kind === "unknown") {
  console.log("認不出目前的終端機，請自己開新分頁執行：");
  console.log(isWin ? `cd ${sq(cwd)}; ${claudeCmd}` : posixCmd);
  process.exit(3);
}

try {
  launchers[kind]();
} catch (e) {
  console.error(`開新 session 失敗（${kind}）：${e.message}`);
  console.error("目前的 session 不會關閉。可以自己開新分頁執行：");
  console.error(isWin ? `cd ${sq(cwd)}; ${claudeCmd}` : posixCmd);
  process.exit(1);
}
console.log(`已在 ${kind} 開新 session（${model}）。`);
if (close) {
  scheduleClose(kind);
  console.log("約 4 秒後關閉目前的 session。");
}
