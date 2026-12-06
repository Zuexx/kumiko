use std::ffi::OsString;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub const GH_MISSING: &str = "GH_MISSING";
pub const GH_AUTH: &str = "GH_AUTH";

const HOMEBREW_DIRS_MISSING_FROM_GUI_APP_PATH: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin"];

pub struct Gh {
    pub program: PathBuf,
}

pub fn locate(path_env: Option<OsString>, extra: &[&str]) -> Option<PathBuf> {
    locate_exe("gh", path_env, extra)
}

pub fn locate_exe(name: &str, path_env: Option<OsString>, extra: &[&str]) -> Option<PathBuf> {
    let exe = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    let mut dirs: Vec<PathBuf> = path_env.map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    dirs.extend(extra.iter().map(PathBuf::from));
    dirs.into_iter().map(|d| d.join(&exe)).find(|p| p.is_file())
}

pub fn stdout_and_stderr_since_gh_status_may_use_either(stdout: &str, stderr: &str) -> String {
    format!("{stdout}\n{stderr}")
}

impl Gh {
    pub fn run_ignoring_exit_code(&self, args: &[String]) -> Result<String, String> {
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
        Ok(stdout_and_stderr_since_gh_status_may_use_either(&String::from_utf8_lossy(&out.stdout), &String::from_utf8_lossy(&out.stderr)))
    }

    pub fn find() -> Gh {
        Gh { program: locate(std::env::var_os("PATH"), HOMEBREW_DIRS_MISSING_FROM_GUI_APP_PATH).unwrap_or_else(|| PathBuf::from("gh")) }
    }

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
        if let Some(input) = stdin
            && let Some(mut pipe) = child.stdin.take() {
            pipe.write_all(input.as_bytes()).map_err(|e| e.to_string())?;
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
