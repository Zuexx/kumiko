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

#[cfg(test)]
#[path = "pr_tests.rs"]
mod tests;
