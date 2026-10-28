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

#[allow(clippy::too_many_arguments)]
pub(crate) fn pr_create_with(gh: &Gh, repo: &str, head: &str, base: &str, title: &str, body: &str, draft: bool, push: bool) -> Result<u64, String> {
    let id = repo_id(repo)?;
    if push {
        let remote = remote_name(repo).ok_or("這個儲存庫沒有設定遠端")?;
        git(repo, &["push", "-u", &remote, head])?;
    }
    let out = gh.run(repo, &create_args(&id, head, base, title, draft), Some(body))?;
    pr_number_from_url(&out).ok_or_else(|| format!("建立了 PR，但看不懂 gh 的回應：{}", out.trim()))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pr_create(repo: String, head: String, base: String, title: String, body: String, draft: bool, push: bool) -> Result<u64, String> {
    blocking(move || pr_create_with(&Gh::find(), &repo, &head, &base, &title, &body, draft, push)).await
}

/// 執行一個只需要儲存庫與參數的 gh 寫入指令
async fn gh_write(repo: String, args: impl FnOnce(&RepoId) -> Result<Vec<String>, String> + Send + 'static, stdin: Option<String>) -> Result<(), String> {
    blocking(move || {
        let id = repo_id(&repo)?;
        Gh::find().run(&repo, &args(&id)?, stdin.as_deref()).map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn pr_merge(repo: String, number: u64, way: String, auto: bool) -> Result<(), String> {
    gh_write(repo, move |id| merge_args(id, number, &way, auto), None).await
}

#[tauri::command]
pub async fn pr_disable_auto(repo: String, number: u64) -> Result<(), String> {
    gh_write(repo, move |id| Ok(disable_auto_args(id, number)), None).await
}

#[tauri::command]
pub async fn pr_review(repo: String, number: u64, kind: String, body: String) -> Result<(), String> {
    gh_write(repo, move |id| review_args(id, number, &kind), Some(body)).await
}

#[tauri::command]
pub async fn pr_comment(repo: String, number: u64, body: String) -> Result<(), String> {
    gh_write(repo, move |id| Ok(comment_args(id, number)), Some(body)).await
}

#[tauri::command]
pub async fn pr_ready(repo: String, number: u64) -> Result<(), String> {
    gh_write(repo, move |id| Ok(ready_args(id, number)), None).await
}

#[tauri::command]
pub async fn pr_update_branch(repo: String, number: u64) -> Result<(), String> {
    gh_write(repo, move |id| Ok(update_branch_args(id, number)), None).await
}

#[tauri::command]
pub async fn pr_checkout(repo: String, number: u64) -> Result<(), String> {
    gh_write(repo, move |id| Ok(checkout_args(id, number)), None).await
}

/// 同一個工作流程執行裡的多項檢查只重跑一次
#[tauri::command]
pub async fn pr_rerun_failed(repo: String, run_ids: Vec<u64>) -> Result<(), String> {
    blocking(move || {
        let id = repo_id(&repo)?;
        let gh = Gh::find();
        let mut ids = run_ids;
        ids.sort_unstable();
        ids.dedup();
        for r in ids {
            gh.run(&repo, &rerun_args(&id, r), None)?;
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
#[path = "pr_tests.rs"]
mod tests;
