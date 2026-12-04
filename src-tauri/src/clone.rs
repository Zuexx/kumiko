//! 下載（clone）遠端儲存庫：進度、停止、清理。

use crate::commands::blocking;
use crate::git_auth;
use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::Duration;
use tauri::Emitter;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Phase {
    Receiving,
    Resolving,
}

/// 解析 `Receiving objects:  45% (9/20)`、`Resolving deltas: 100% (3/3), done.`
pub fn parse_progress(line: &str) -> Option<(Phase, u8)> {
    let line = line.trim();
    let (phase, rest) = if let Some(r) = line.strip_prefix("Receiving objects:") {
        (Phase::Receiving, r)
    } else {
        let r = line.strip_prefix("Resolving deltas:")?;
        (Phase::Resolving, r)
    };
    let pct = rest.trim_start().split('%').next()?.trim().parse::<u8>().ok()?;
    Some((phase, pct.min(100)))
}

/// prepare_dest 的結果：目標是不是這次建的，以及這次建的上層資料夾（由深到淺）
pub struct Prepared {
    pub created: bool,
    pub parents: Vec<PathBuf>,
}

/// 不存在 → 建上層資料夾、created＝true；空資料夾 → false；其他 → CLONE_EXISTS
pub fn prepare_dest(dest: &Path) -> Result<Prepared, String> {
    if dest.exists() {
        let empty = dest.is_dir() && std::fs::read_dir(dest).map_err(|e| e.to_string())?.next().is_none();
        return if empty { Ok(Prepared { created: false, parents: vec![] }) } else { Err("CLONE_EXISTS".into()) };
    }
    let mut parents = vec![];
    if let Some(parent) = dest.parent().filter(|p| !p.as_os_str().is_empty()) {
        parents = parent.ancestors().take_while(|p| !p.as_os_str().is_empty() && !p.exists()).map(Path::to_path_buf).collect();
        std::fs::create_dir_all(parent).map_err(|e| format!("CLONE_FAILED:{e}"))?;
    }
    Ok(Prepared { created: true, parents })
}

/// 把 `scheme://user:pw@` 換成 `scheme://`
fn strip_userinfo(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find("://") {
        let (head, tail) = rest.split_at(i + 3);
        out.push_str(head);
        let end = tail.find(|c: char| c.is_whitespace() || c == '/' || c == '\'' || c == '"').unwrap_or(tail.len());
        let auth = &tail[..end];
        let host_start = auth.rfind('@').map_or(0, |p| p + 1);
        out.push_str(&tail[host_start..end]);
        rest = &tail[end..];
    }
    out.push_str(rest);
    out
}

pub fn classify_error(stderr: &str) -> String {
    let has = |ks: &[&str]| ks.iter().any(|k| stderr.contains(k));
    if has(&["Authentication failed", "could not read Username", "Repository not found", "returned error: 403"]) {
        "CLONE_AUTH".into()
    } else if has(&["Could not resolve host", "Failed to connect", "timed out"]) {
        "CLONE_NET".into()
    } else {
        let last = stderr.lines().rev().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
        format!("CLONE_FAILED:{}", strip_userinfo(last))
    }
}

pub fn check_https(url: &str) -> Result<(), String> {
    if url.starts_with("https://") {
        Ok(())
    } else {
        Err(tr!("CLONE_FAILED:只接受 https 網址", "CLONE_FAILED:Only https URLs are accepted").into())
    }
}

/// 失敗或停止後清理：這次建的就整個刪（連同這次建、還是空的上層），事先存在的空資料夾只清內容
fn cleanup(dest: &Path, prep: &Prepared) {
    if prep.created {
        let _ = std::fs::remove_dir_all(dest);
        // remove_dir 只刪空資料夾，期間被放了別的東西就留著
        for p in &prep.parents {
            if std::fs::remove_dir(p).is_err() {
                break;
            }
        }
        return;
    }
    if let Ok(rd) = std::fs::read_dir(dest) {
        for e in rd.flatten() {
            let p = e.path();
            let _ = if p.is_dir() && !p.is_symlink() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) };
        }
    }
}

pub fn clone_with(
    url: &str,
    dest: &Path,
    env: &[(String, String)],
    on_progress: &dyn Fn(Phase, u8),
    cancelled: &dyn Fn() -> bool,
) -> Result<(), String> {
    let prep = prepare_dest(dest)?;
    let cwd = dest.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let mut cmd = Command::new(crate::git::git_program());
    cmd.current_dir(cwd)
        .args(["clone", "--progress", "--", url])
        .arg(dest)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LANGUAGE", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    for (k, v) in env {
        cmd.env(k, v);
    }
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            cleanup(dest, &prep);
            return Err(match crate::git::spawn_error_text(e) {
                m if m == crate::git::GIT_MISSING => m,
                m => format!("CLONE_FAILED:{m}"),
            });
        }
    };

    // stderr 在另一條執行緒讀，依 \r、\n 切行送回來
    let mut pipe = child.stderr.take().expect("stderr piped");
    let (tx, rx) = mpsc::channel::<String>();
    let reader = std::thread::spawn(move || {
        let (mut buf, mut cur) = ([0u8; 4096], Vec::new());
        while let Ok(n) = pipe.read(&mut buf) {
            if n == 0 {
                break;
            }
            for &b in &buf[..n] {
                if b == b'\r' || b == b'\n' {
                    if !cur.is_empty() {
                        let _ = tx.send(String::from_utf8_lossy(&cur).into_owned());
                        cur.clear();
                    }
                } else {
                    cur.push(b);
                }
            }
        }
        if !cur.is_empty() {
            let _ = tx.send(String::from_utf8_lossy(&cur).into_owned());
        }
    });

    let mut tail: Vec<String> = Vec::new();
    let mut stop = false;
    let mut status = None;
    loop {
        if cancelled() {
            stop = true;
            let _ = child.kill();
            break;
        }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(line) => {
                if let Some((p, n)) = parse_progress(&line) {
                    on_progress(p, n);
                } else {
                    tail.push(line);
                    if tail.len() > 20 {
                        tail.remove(0);
                    }
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
    if !stop {
        status = child.wait().ok();
    } else {
        let _ = child.wait();
    }
    let _ = reader.join();
    // 讀完執行緒留下的最後幾行
    while let Ok(line) = rx.try_recv() {
        if parse_progress(&line).is_none() {
            tail.push(line);
        }
    }

    if stop {
        cleanup(dest, &prep);
        return Err("CANCELLED".into());
    }
    if status.is_some_and(|s| s.success()) {
        return Ok(());
    }
    cleanup(dest, &prep);
    Err(classify_error(&tail.join("\n")))
}

fn jobs() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    JOBS.get_or_init(Default::default)
}

#[derive(Serialize, Clone)]
struct ProgressEvent {
    job: String,
    phase: &'static str,
    percent: u8,
}

#[tauri::command]
pub async fn clone_repo<R: tauri::Runtime>(app: tauri::AppHandle<R>, job: String, url: String, dest: String) -> Result<String, String> {
    check_https(&url)?;
    let flag = Arc::new(AtomicBool::new(false));
    jobs().lock().unwrap_or_else(PoisonError::into_inner).insert(job.clone(), flag.clone());
    blocking(move || {
        let env = git_auth::source().map(|s| git_auth::env_for(std::slice::from_ref(&url), s)).unwrap_or_default();
        let r = clone_with(
            &url,
            Path::new(&dest),
            &env,
            &|phase, percent| {
                let phase = if phase == Phase::Receiving { "receiving" } else { "resolving" };
                let _ = app.emit(crate::events::CLONE_PROGRESS, ProgressEvent { job: job.clone(), phase, percent });
            },
            &|| flag.load(Ordering::SeqCst),
        );
        jobs().lock().unwrap_or_else(PoisonError::into_inner).remove(&job);
        r.map(|_| dest)
    })
    .await
}

#[tauri::command]
pub fn clone_cancel(job: String) {
    if let Some(f) = jobs().lock().unwrap_or_else(PoisonError::into_inner).get(&job) {
        f.store(true, Ordering::SeqCst);
    }
}
