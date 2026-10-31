//! 呼叫 git 命令列。做法與 GitHub Desktop 相同：所有操作都交給使用者裝的 git，
//! 行為（hooks、憑證、設定）就與終端機一致。

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 找不到 git 執行檔（這台電腦沒裝 Git）
pub const GIT_MISSING: &str = "GIT_MISSING";

/// 從 Finder／Dock 啟動時 PATH 很短，另外找這些地方
const GIT_DIRS: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];

/// Windows 上 Git 常見的安裝位置；沒有管理員權限時裝在 %LOCALAPPDATA%\Programs\Git
pub fn windows_git_dirs(local_app_data: Option<String>) -> Vec<String> {
    let mut d = vec![r"C:\Program Files\Git\cmd".to_string()];
    if let Some(l) = local_app_data {
        d.push(format!(r"{l}\Programs\Git\cmd"));
    }
    d
}

fn git_dirs() -> Vec<String> {
    if cfg!(windows) {
        windows_git_dirs(std::env::var("LOCALAPPDATA").ok())
    } else {
        GIT_DIRS.iter().map(|s| s.to_string()).collect()
    }
}

/// 要執行的 git；找不到就回 "git"，交給系統去找（失敗時會變成 GIT_MISSING）
pub fn git_program() -> PathBuf {
    static P: Mutex<Option<PathBuf>> = Mutex::new(None);
    program_from(&P, || {
        let dirs = git_dirs();
        let extra: Vec<&str> = dirs.iter().map(String::as_str).collect();
        crate::gh::locate_exe("git", std::env::var_os("PATH"), &extra)
    })
}

/// 找到過就沿用；還沒找到就每次重找（裝好 Git 後按「重新檢查」不必重開 Kumiko）
pub fn program_from(cache: &Mutex<Option<PathBuf>>, find: impl FnOnce() -> Option<PathBuf>) -> PathBuf {
    let mut c = cache.lock().unwrap_or_else(|e| e.into_inner());
    if c.is_none() {
        *c = find();
    }
    c.clone().unwrap_or_else(|| PathBuf::from("git"))
}

/// 啟動 git 失敗時的錯誤文字：找不到執行檔是 GIT_MISSING
pub fn spawn_error_text(e: std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::NotFound {
        GIT_MISSING.into()
    } else {
        trf!("無法執行 git：{e}", "Can't run git: {e}")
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
        Ok(o) => o.status.success() || !is_mac_shim_error(&String::from_utf8_lossy(&o.stderr)),
    }
}

/// macOS 沒裝命令列工具時 /usr/bin/git 佔位程式的訊息：
/// 從沒裝過是「xcode-select: note: No developer tools were found」，裝過又被移除是「xcrun: error: invalid active developer path」
fn is_mac_shim_error(stderr: &str) -> bool {
    let s = stderr.to_lowercase();
    s.contains("active developer path") || s.contains("no developer tools") || s.contains("xcode-select")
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
            trf!("git {} 失敗（結束碼 {}）", "git {} failed (exit code {})", args.first().unwrap_or(&""), out.code)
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
