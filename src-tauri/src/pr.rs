//! PR 整合的後端指令：讀取走 gh api graphql，寫入走 gh pr …。

use crate::commands::blocking;
use crate::gh::{Gh, GH_AUTH, GH_MISSING};
use crate::git::git;
use crate::github::*;
use serde::Serialize;

/// 優先用 origin，沒有就用第一個遠端
pub(crate) fn remote_name(repo: &str) -> Option<String> {
    let remotes = git(repo, &["remote"]).ok()?;
    remotes.lines().find(|r| *r == "origin").or_else(|| remotes.lines().next()).map(String::from)
}

pub(crate) fn origin_url(repo: &str) -> Option<String> {
    let name = remote_name(repo)?;
    git(repo, &["remote", "get-url", &name]).ok().map(|s| s.trim().to_string())
}

pub(crate) fn repo_id(repo: &str) -> Result<RepoId, String> {
    origin_url(repo).as_deref().and_then(parse_remote).ok_or_else(|| "這個儲存庫的遠端不是 GitHub".to_string())
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GhRepoResult {
    Ok { repo: GhRepo },
    NotGithub,
    Missing,
    Auth { host: String },
}

pub(crate) fn gh_repo_with(gh: &Gh, repo: &str) -> Result<GhRepoResult, String> {
    let Some(id) = origin_url(repo).as_deref().and_then(parse_remote) else {
        return Ok(GhRepoResult::NotGithub);
    };
    match gh.run(repo, &graphql_args(&id, REPO_Q, None), None) {
        Ok(out) => Ok(GhRepoResult::Ok { repo: parse_repo(&id, &data(&out)?) }),
        Err(e) if e == GH_MISSING => Ok(GhRepoResult::Missing),
        Err(e) if e == GH_AUTH => Ok(GhRepoResult::Auth { host: id.host }),
        Err(e) => Err(e),
    }
}

#[tauri::command]
pub async fn gh_repo(repo: String) -> Result<GhRepoResult, String> {
    blocking(move || gh_repo_with(&Gh::find(), &repo)).await
}

pub(crate) fn pr_list_with(gh: &Gh, repo: &str) -> Result<Vec<PrSummary>, String> {
    let id = repo_id(repo)?;
    let out = gh.run(repo, &graphql_args(&id, &list_query(), None), None)?;
    Ok(parse_list(&data(&out)?))
}

#[tauri::command]
pub async fn pr_list(repo: String) -> Result<Vec<PrSummary>, String> {
    blocking(move || pr_list_with(&Gh::find(), &repo)).await
}

pub(crate) fn pr_detail_with(gh: &Gh, repo: &str, number: u64) -> Result<PrDetail, String> {
    let id = repo_id(repo)?;
    let out = gh.run(repo, &graphql_args(&id, &detail_query(), Some(number)), None)?;
    Ok(parse_detail(&data(&out)?))
}

#[tauri::command]
pub async fn pr_detail(repo: String, number: u64) -> Result<PrDetail, String> {
    blocking(move || pr_detail_with(&Gh::find(), &repo, number)).await
}

pub(crate) fn pr_files_with(gh: &Gh, repo: &str, number: u64) -> Result<Vec<PrFile>, String> {
    let id = repo_id(repo)?;
    parse_files(&gh.run(repo, &files_args(&id, number), None)?)
}

#[tauri::command]
pub async fn pr_files(repo: String, number: u64) -> Result<Vec<PrFile>, String> {
    blocking(move || pr_files_with(&Gh::find(), &repo, number)).await
}

/// GitHub 認得的位置：.github/、根目錄、docs/，檔名不分大小寫
pub(crate) fn find_template(root: &std::path::Path) -> Option<String> {
    for dir in [".github", "", "docs"] {
        let Ok(rd) = std::fs::read_dir(root.join(dir)) else { continue };
        for e in rd.flatten() {
            if e.file_name().to_string_lossy().eq_ignore_ascii_case("pull_request_template.md") && e.path().is_file() {
                return std::fs::read_to_string(e.path()).ok();
            }
        }
    }
    None
}

#[tauri::command]
pub async fn pr_template(repo: String) -> Result<Option<String>, String> {
    blocking(move || Ok(find_template(std::path::Path::new(&repo)))).await
}

#[derive(Serialize, Debug)]
pub struct LocalCommit {
    pub hash: String,
    pub subject: String,
}

/// head 有、base 沒有的提交（新的在前）。base 優先用遠端的同名分支，因為 PR 是合進遠端。
pub(crate) fn commits_local(repo: &str, base: &str, head: &str) -> Result<Vec<LocalCommit>, String> {
    let remote_base = remote_name(repo).map(|r| format!("{r}/{base}"));
    let base_ref = match remote_base {
        Some(rb) if git(repo, &["rev-parse", "--verify", "-q", &format!("refs/remotes/{rb}")]).is_ok() => rb,
        _ => base.to_string(),
    };
    let out = git(repo, &["log", "--format=%H%x00%s", &format!("{base_ref}..{head}")])?;
    Ok(out
        .lines()
        .filter_map(|l| l.split_once('\0'))
        .map(|(h, s)| LocalCommit { hash: h.into(), subject: s.into() })
        .collect())
}

#[tauri::command]
pub async fn pr_commits_local(repo: String, base: String, head: String) -> Result<Vec<LocalCommit>, String> {
    blocking(move || commits_local(&repo, &base, &head)).await
}

#[cfg(test)]
#[path = "pr_tests.rs"]
mod tests;
