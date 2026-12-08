use crate::commands::blocking;
use crate::git::git;
use crate::undo::{track, Detail, Kind};
use serde::Serialize;
use std::path::{Path, PathBuf};

pub(crate) fn full_path(repo: &str, path: &str) -> Result<PathBuf, String> {
    if path.split(['/', '\\']).any(|p| p == "..") {
        return Err(tr!("路徑不合法", "Invalid path").into());
    }
    let p = Path::new(repo).join(path);
    if !p.exists() {
        return Err(trf!("找不到 {path}，可能已經刪除或改名", "{path} not found; it may have been deleted or renamed"));
    }
    Ok(p)
}

#[tauri::command]
#[specta::specta]
pub async fn open_file(repo: String, path: String) -> Result<(), String> {
    blocking(move || {
        let p = full_path(&repo, &path)?;
        tauri_plugin_opener::open_path(p, None::<&str>).map_err(|e| trf!("無法開啟：{e}", "Can't open: {e}"))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn reveal_file(repo: String, path: String) -> Result<(), String> {
    blocking(move || {
        let p = full_path(&repo, &path)?;
        tauri_plugin_opener::reveal_item_in_dir(p).map_err(|e| trf!("無法在檔案總管中顯示：{e}", "Can't show in file manager: {e}"))
    })
    .await
}

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IgnoreHit {
    pub matched: Vec<String>,
    pub tracked: Vec<String>,
}

fn ls(repo: &str, pattern: &str, cached: bool) -> Result<Vec<String>, String> {
    let ex = format!("--exclude={pattern}");
    let which = if cached { "--cached" } else { "--others" };
    let out = git(repo, &["ls-files", "-z", which, "--ignored", &ex])?;
    Ok(out.split('\0').filter(|s| !s.is_empty()).map(String::from).collect())
}

pub(crate) fn preview(repo: &str, patterns: &[String]) -> Result<Vec<IgnoreHit>, String> {
    patterns
        .iter()
        .map(|p| {
            let tracked = ls(repo, p, true)?;
            let mut matched = ls(repo, p, false)?;
            matched.extend(tracked.iter().cloned());
            matched.sort();
            matched.dedup();
            Ok(IgnoreHit { matched, tracked })
        })
        .collect()
}

fn gitignore(repo: &str) -> PathBuf { Path::new(repo).join(".gitignore") }

pub(crate) fn read_gitignore(repo: &str) -> Option<String> { std::fs::read_to_string(gitignore(repo)).ok() }

pub(crate) fn write_gitignore(repo: &str, text: Option<&str>) -> Result<(), String> {
    match text {
        Some(t) => std::fs::write(gitignore(repo), t).map_err(|e| e.to_string()),
        None => match std::fs::remove_file(gitignore(repo)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        },
    }
}

fn appended(old: Option<&str>, pattern: &str) -> String {
    let old = old.unwrap_or("");
    let nl = if old.contains("\r\n") { "\r\n" } else { "\n" };
    let sep = if old.is_empty() || old.ends_with('\n') { "" } else { nl };
    format!("{old}{sep}{pattern}{nl}")
}

pub(crate) fn untrack(repo: &str, files: &[String]) -> Result<(), String> {
    if files.is_empty() { return Ok(()); }
    let mut args = vec!["rm", "--cached", "-q", "--ignore-unmatch", "--"];
    args.extend(files.iter().map(|s| s.as_str()));
    git(repo, &args).map(|_| ())
}

pub(crate) fn retrack(repo: &str, files: &[String]) -> Result<(), String> {
    if files.is_empty() { return Ok(()); }
    let mut args = vec!["reset", "-q", "--"];
    args.extend(files.iter().map(|s| s.as_str()));
    git(repo, &args).map(|_| ())
}

#[tauri::command]
#[specta::specta]
pub async fn ignore_preview(repo: String, patterns: Vec<String>) -> Result<Vec<IgnoreHit>, String> {
    blocking(move || preview(&repo, &patterns)).await
}

#[tauri::command]
#[specta::specta]
pub async fn ignore_add(repo: String, pattern: String, untrack: bool) -> Result<(), String> {
    blocking(move || {
        let pattern = pattern.trim().to_string();
        if pattern.is_empty() { return Err(tr!("規則不能空白", "The rule can't be empty").into()); }
        let old = read_gitignore(&repo);
        if old.as_deref().unwrap_or("").lines().any(|l| l.trim_end() == pattern) {
            return Err(trf!("{pattern} 已經在忽略清單裡", "{pattern} is already in the ignore list"));
        }
        let files = if untrack { ls(&repo, &pattern, true)? } else { vec![] };
        let new = appended(old.as_deref(), &pattern);
        let detail = Detail { subject: Some(pattern), from: old, to: Some(new.clone()), files: files.clone(), ..Default::default() };
        track(&repo, Kind::Ignore, detail, false, || {
            write_gitignore(&repo, Some(&new))?;
            crate::files::untrack(&repo, &files)
        })
    })
    .await
}

#[cfg(test)]
#[path = "files_tests.rs"]
mod tests;
