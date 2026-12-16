use crate::commands::blocking;
use crate::git_auth;
use serde::{Deserialize, Serialize};
use tauri_specta::Event;
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Receiving,
    Resolving,
}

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

pub struct Prepared {
    pub created: bool,
    pub parents: Vec<PathBuf>,
}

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

pub const CLONE_UNREACHABLE_GITLAB: &str = "CLONE_UNREACHABLE_GITLAB";

pub fn with_gitlab_hint(url: &str, hosts: &[crate::gitlab::GlHost], err: String) -> String {
    let connected = crate::gitlab::parse_gitlab_remote(url, hosts).is_some_and(|id| hosts.iter().any(|h| h.base == id.host));
    if err == "CLONE_NET" && connected { CLONE_UNREACHABLE_GITLAB.into() } else { err }
}

pub fn check_https(url: &str) -> Result<(), String> {
    let local_test_gitlab = crate::gitlab::origin_of(url)
        .is_some_and(|o| o.starts_with("http://") && matches!(crate::gitlab::host_name(&o).as_str(), "localhost" | "127.0.0.1"));
    if url.starts_with("https://") || local_test_gitlab {
        Ok(())
    } else {
        Err(tr!("CLONE_FAILED:只接受 https 網址", "CLONE_FAILED:Only https URLs are accepted").into())
    }
}

fn cleanup(dest: &Path, prep: &Prepared) {
    if prep.created {
        let _ = std::fs::remove_dir_all(dest);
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

#[tauri::command]
#[specta::specta]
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
                let _ = crate::events::CloneProgress { job: job.clone(), phase, percent }.emit(&app);
            },
            &|| flag.load(Ordering::SeqCst),
        );
        jobs().lock().unwrap_or_else(PoisonError::into_inner).remove(&job);
        let hosts = git_auth::source().map(|s| s.gitlab_hosts()).unwrap_or_default();
        r.map(|_| dest).map_err(|e| with_gitlab_hint(&url, &hosts, e))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub fn clone_cancel(job: String) {
    if let Some(f) = jobs().lock().unwrap_or_else(PoisonError::into_inner).get(&job) {
        f.store(true, Ordering::SeqCst);
    }
}
