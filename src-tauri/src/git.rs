//! 呼叫 git 命令列。做法與 GitHub Desktop 相同：所有操作都交給使用者裝的 git，
//! 行為（hooks、憑證、設定）就與終端機一致。

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 找不到 git 執行檔（這台電腦沒裝 Git）
pub const GIT_MISSING: &str = "GIT_MISSING";

/// 從 Finder／Dock 啟動時 PATH 很短，另外找這些地方
#[cfg(not(windows))]
const GIT_DIRS: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];
#[cfg(windows)]
const GIT_DIRS: &[&str] = &[r"C:\Program Files\Git\cmd"];

/// 要執行的 git；找不到就回 "git"，交給系統去找（失敗時會變成 GIT_MISSING）
pub fn git_program() -> PathBuf {
    static P: OnceLock<PathBuf> = OnceLock::new();
    P.get_or_init(|| {
        crate::gh::locate_exe("git", std::env::var_os("PATH"), GIT_DIRS).unwrap_or_else(|| PathBuf::from("git"))
    })
    .clone()
}

/// 啟動 git 失敗時的錯誤文字：找不到執行檔是 GIT_MISSING
pub fn spawn_error_text(e: std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::NotFound {
        GIT_MISSING.into()
    } else {
        format!("無法執行 git：{e}")
    }
}

/// git 能不能用：找不到執行檔、或 macOS 沒裝命令列工具的佔位程式 → false；
/// 其他情況（就算結束碼不是 0）都算有裝。
pub fn check_with(program: &Path) -> bool {
    let mut cmd = Command::new(program);
    cmd.arg("--version").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    match cmd.output() {
        Err(e) => e.kind() != std::io::ErrorKind::NotFound,
        Ok(o) => o.status.success() || !String::from_utf8_lossy(&o.stderr).contains("active developer path"),
    }
}

pub struct Output {
    pub stdout: Vec<u8>,
    pub stderr: String,
    pub code: i32,
}

pub fn run(repo: &str, args: &[&str], stdin: Option<&[u8]>) -> Result<Output, String> {
    run_env(repo, args, stdin, &[])
}

pub fn run_env(repo: &str, args: &[&str], stdin: Option<&[u8]>, env: &[(&str, &str)]) -> Result<Output, String> {
    run_env_with(crate::git_auth::source(), repo, args, stdin, env)
}

pub(crate) fn run_env_with(
    src: Option<&dyn crate::git_auth::CredSource>,
    repo: &str,
    args: &[&str],
    stdin: Option<&[u8]>,
    env: &[(&str, &str)],
) -> Result<Output, String> {
    let auth = src
        .and_then(|s| crate::git_auth::net_urls(repo, args).map(|urls| crate::git_auth::env_for(&urls, s)))
        .unwrap_or_default();
    let mut cmd = Command::new(git_program());
    cmd.current_dir(repo)
        .args(["-c", "core.quotepath=false", "-c", "color.ui=false"])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LANGUAGE", "C")
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in &auth {
        cmd.env(k, v);
    }
    for (k, v) in env {
        cmd.env(k, v);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd.spawn().map_err(spawn_error_text)?;
    if let Some(input) = stdin {
        if let Some(mut pipe) = child.stdin.take() {
            pipe.write_all(input).map_err(|e| e.to_string())?;
        }
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    Ok(Output {
        stdout: out.stdout,
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        code: out.status.code().unwrap_or(-1),
    })
}

/// 執行 git，非零結束碼視為錯誤並回傳 stderr。
pub fn git(repo: &str, args: &[&str]) -> Result<String, String> {
    git_stdin(repo, args, None)
}

pub fn git_stdin(repo: &str, args: &[&str], stdin: Option<&[u8]>) -> Result<String, String> {
    let out = run(repo, args, stdin)?;
    if out.code != 0 {
        let msg = out.stderr.trim();
        return Err(if msg.is_empty() {
            format!("git {} 失敗（結束碼 {}）", args.first().unwrap_or(&""), out.code)
        } else {
            msg.to_string()
        });
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// 帶環境變數執行 git（例如用另一個索引檔），非零結束碼視為錯誤。
pub fn git_env(repo: &str, args: &[&str], env: &[(&str, &str)]) -> Result<String, String> {
    let out = run_env(repo, args, None, env)?;
    if out.code != 0 {
        return Err(out.stderr.trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}
