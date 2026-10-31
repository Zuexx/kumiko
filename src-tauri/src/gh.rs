//! 呼叫 GitHub CLI（gh）。登入、權杖、企業版主機都交給 gh，Kumiko 不碰權杖。

use std::ffi::OsString;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 找不到 gh 執行檔
pub const GH_MISSING: &str = "GH_MISSING";
/// gh 還沒登入
pub const GH_AUTH: &str = "GH_AUTH";

/// 從 Dock／Finder 啟動的 app 拿不到終端機的 PATH，Homebrew 的位置要自己補
const EXTRA_DIRS: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin"];

pub struct Gh {
    pub program: PathBuf,
}

/// 在 PATH 與額外目錄裡找 gh；找不到回傳 None。
pub fn locate(path_env: Option<OsString>, extra: &[&str]) -> Option<PathBuf> {
    locate_exe("gh", path_env, extra)
}

/// 在 PATH 與額外目錄裡找執行檔（Windows 自動加 .exe）；找不到回傳 None。
pub fn locate_exe(name: &str, path_env: Option<OsString>, extra: &[&str]) -> Option<PathBuf> {
    let exe = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    let mut dirs: Vec<PathBuf> = path_env.map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    dirs.extend(extra.iter().map(PathBuf::from));
    dirs.into_iter().map(|d| d.join(&exe)).find(|p| p.is_file())
}

/// 合併標準輸出與標準錯誤（gh 的狀態文字可能寫在 stderr）
pub fn combine_output(stdout: &str, stderr: &str) -> String {
    format!("{stdout}\n{stderr}")
}

impl Gh {
    /// 不看結束碼，回傳 stdout 與 stderr 合併的文字；找不到執行檔回 GH_MISSING
    pub fn run_combined(&self, args: &[String]) -> Result<String, String> {
        let mut cmd = Command::new(&self.program);
        cmd.args(args)
            .env("GH_PROMPT_DISABLED", "1")
            .env("GH_NO_UPDATE_NOTIFIER", "1")
            .env("NO_COLOR", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        let out = match cmd.output() {
            Ok(o) => o,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(GH_MISSING.into()),
            Err(e) => return Err(trf!("無法執行 gh：{e}", "Can't run gh: {e}")),
        };
        Ok(combine_output(&String::from_utf8_lossy(&out.stdout), &String::from_utf8_lossy(&out.stderr)))
    }

    pub fn find() -> Gh {
        Gh { program: locate(std::env::var_os("PATH"), EXTRA_DIRS).unwrap_or_else(|| PathBuf::from("gh")) }
    }

    /// 在 cwd 執行 gh。非零結束碼回傳 stderr；沒登入回傳 GH_AUTH，找不到執行檔回傳 GH_MISSING。
    pub fn run(&self, cwd: &str, args: &[String], stdin: Option<&str>) -> Result<String, String> {
        let mut cmd = Command::new(&self.program);
        cmd.current_dir(cwd)
            .args(args)
            .env("GH_PROMPT_DISABLED", "1")
            .env("GH_NO_UPDATE_NOTIFIER", "1")
            .env("NO_COLOR", "1")
            .env("GIT_TERMINAL_PROMPT", "0")
            .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(GH_MISSING.into()),
            Err(e) => return Err(trf!("無法執行 gh：{e}", "Can't run gh: {e}")),
        };
        if let Some(input) = stdin {
            if let Some(mut pipe) = child.stdin.take() {
                pipe.write_all(input.as_bytes()).map_err(|e| e.to_string())?;
            }
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if out.status.success() {
            return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
        }
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if err.contains("gh auth login") {
            return Err(GH_AUTH.into());
        }
        Err(if err.is_empty() {
            trf!("gh {} 失敗（結束碼 {}）", "gh {} failed (exit code {})", args.first().map(String::as_str).unwrap_or(""), out.status.code().unwrap_or(-1))
        } else {
            err
        })
    }
}
