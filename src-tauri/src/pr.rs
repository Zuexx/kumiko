//! PR 整合的後端指令：讀取走 gh api graphql，寫入走 gh pr …。

use crate::accounts::{account_for, data_dir, token_for, Keyring, Secrets};
use crate::ado::{avatar_org, org_url, parse_ado_remote, parse_connection, web_repo_url, AdoId};
use crate::ado_http::{call, Http, Reqwest};
use crate::ado_pr;
use crate::commands::blocking;
use crate::gh::{Gh, GH_AUTH, GH_MISSING};
use crate::gh_accounts::{active_cred, active_login, mark_invalid, mark_valid, GhCli, RealGhCli};
use crate::gh_pr;
use crate::github_http::{self, GhHttp};
use crate::git::git;
use crate::github::*;
use serde::Serialize;
use std::path::Path;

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

pub enum Forge {
    // RepoId 目前只用來區分平台，後續 task 會讀
    #[allow(dead_code)]
    Github(RepoId),
    Ado(AdoId),
    None,
}

/// 依 origin 判斷是哪個平台
pub(crate) fn forge(repo: &str) -> Forge {
    let Some(url) = origin_url(repo) else { return Forge::None };
    if let Some(id) = parse_ado_remote(&url) {
        return Forge::Ado(id);
    }
    parse_remote(&url).map_or(Forge::None, Forge::Github)
}

/// origin 是 https://github.com（主機名稱完全相符）；Kumiko 的 GitHub 帳號只用在這種遠端
pub(crate) fn is_https_github(url: &str) -> bool {
    crate::git_auth::is_https_github(url)
}

#[tauri::command]
pub async fn origin_is_github(repo: String) -> Result<bool, String> {
    blocking(move || Ok(origin_url(&repo).is_some_and(|u| is_https_github(&u)))).await
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AdoRepo {
    pub org: String,
    pub project: String,
    pub name: String,
    pub repo_id: String,
    pub project_id: String,
    pub default_branch: String,
    /// 自己的 id
    pub viewer: String,
    pub viewer_name: String,
    pub web_url: String,
    pub expires: Option<String>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ForgeResult {
    Ok { repo: GhRepo },
    NotGithub,
    Missing,
    Auth { host: String },
    Ado { repo: AdoRepo },
    AdoNoAccount { org: String },
    AdoAuth { org: String },
    /// github.com 的儲存庫，沒有 Kumiko 帳號也沒有 gh
    GhNoAccount,
    /// 有 GitHub 帳號但權杖不能用（登入失效或取不到）
    GhAuth { login: String },
}

/// PR 呼叫走哪條路：github.com 且有使用中的帳號就走 API，否則用 gh
pub(crate) enum GhRoute {
    Api { token: String, login: String, id: RepoId },
    Cli,
}

/// 每次呼叫重新判斷，不快取，切換或登出帳號後下一次就會生效。
/// 有帳號但拿不到權杖時回錯誤（`GH_AUTH_EXPIRED`／`GH_TOKEN_UNAVAILABLE:<login>`），不退回 gh。
pub(crate) fn gh_route(dir: &Path, s: &dyn Secrets, cli: &dyn GhCli, repo: &str) -> Result<GhRoute, String> {
    let Some(id) = origin_url(repo).as_deref().and_then(parse_remote) else { return Ok(GhRoute::Cli) };
    if id.host != "github.com" {
        return Ok(GhRoute::Cli);
    }
    Ok(match active_cred(dir, s, cli)? {
        Some(c) => GhRoute::Api { token: c.token, login: c.user, id },
        None => GhRoute::Cli,
    })
}

/// 包住一次 API 呼叫：權杖失效就標記帳號，成功就清掉失效標記
// Task 5 會讓其他 PR 指令使用
#[allow(dead_code)]
pub(crate) fn api_call<T>(dir: &Path, login: &str, r: Result<T, String>) -> Result<T, String> {
    match &r {
        Err(e) if e == "GH_AUTH_EXPIRED" => mark_invalid(dir, login),
        Ok(_) => mark_valid(dir, login),
        _ => {}
    }
    r
}

/// 建立某個權杖用的 HTTP 連線；測試換成假的
pub(crate) type MakeHttp<'a> = &'a dyn Fn(String) -> Box<dyn Http>;

pub(crate) fn gh_repo_with(gh: &Gh, repo: &str) -> Result<ForgeResult, String> {
    let Some(id) = origin_url(repo).as_deref().and_then(parse_remote) else {
        return Ok(ForgeResult::NotGithub);
    };
    match gh.run(repo, &graphql_args(&id, REPO_Q, None), None) {
        Ok(out) => Ok(ForgeResult::Ok { repo: parse_repo(&id, &data(&out)?) }),
        Err(e) if e == GH_MISSING => Ok(ForgeResult::Missing),
        Err(e) if e == GH_AUTH => Ok(ForgeResult::Auth { host: id.host }),
        Err(e) => Err(e),
    }
}

pub(crate) fn ado_repo_with(dir: &Path, secrets: &dyn Secrets, mk: MakeHttp, id: &AdoId) -> Result<ForgeResult, String> {
    let no_account = || ForgeResult::AdoNoAccount { org: id.org.clone() };
    let Some(account) = account_for(dir, &id.org) else { return Ok(no_account()) };
    let Ok(token) = token_for(dir, secrets, &id.org) else { return Ok(no_account()) };
    let http = mk(token);
    let fetched = call(&*http, "GET", &org_url(&id.org, "connectionData?api-version=7.1-preview.1"), None)
        .and_then(|conn| {
            let me = parse_connection(&conn).ok_or("無法讀取帳號資料")?;
            Ok((me, call(&*http, "GET", &id.api(""), None)?))
        });
    let ((viewer, viewer_name, _), r) = match fetched {
        Ok(x) => x,
        Err(e) if e == "ADO_AUTH" => return Ok(ForgeResult::AdoAuth { org: id.org.clone() }),
        Err(e) => return Err(e),
    };
    let branch = r["defaultBranch"].as_str().unwrap_or("refs/heads/main");
    Ok(ForgeResult::Ado {
        repo: AdoRepo {
            org: id.org.clone(),
            project: id.project.clone(),
            name: id.repo.clone(),
            repo_id: s(&r, "id"),
            project_id: s(&r["project"], "id"),
            default_branch: branch.strip_prefix("refs/heads/").unwrap_or(branch).to_string(),
            viewer,
            viewer_name,
            web_url: web_repo_url(id),
            expires: account.expires,
        },
    })
}

pub(crate) fn forge_repo_with(
    gh: &Gh,
    repo: &str,
    dir: &Path,
    secrets: &dyn Secrets,
    mk: MakeHttp,
    cli: &dyn GhCli,
    ghttp: &dyn GhHttp,
) -> Result<ForgeResult, String> {
    if let Forge::Ado(id) = forge(repo) {
        return ado_repo_with(dir, secrets, mk, &id);
    }
    let auth = || ForgeResult::GhAuth { login: active_login(dir).unwrap_or_default() };
    match gh_route(dir, secrets, cli, repo) {
        Err(_) => Ok(auth()),
        Ok(GhRoute::Api { token, login, id }) => match api_call(dir, &login, gh_pr::repo_with(ghttp, &token, &id)) {
            Ok(repo) => Ok(ForgeResult::Ok { repo }),
            Err(e) if e == "GH_AUTH_EXPIRED" => Ok(ForgeResult::GhAuth { login }),
            Err(e) => Err(e),
        },
        Ok(GhRoute::Cli) => match gh_repo_with(gh, repo)? {
            ForgeResult::Missing if origin_url(repo).as_deref().and_then(parse_remote).is_some_and(|id| id.host == "github.com") => {
                Ok(ForgeResult::GhNoAccount)
            }
            r => Ok(r),
        },
    }
}

fn real_http(t: String) -> Box<dyn Http> {
    Box::new(Reqwest::new(t))
}

#[tauri::command]
pub async fn forge_repo(app: tauri::AppHandle, repo: String) -> Result<ForgeResult, String> {
    let dir = data_dir(&app)?;
    blocking(move || forge_repo_with(&Gh::find(), &repo, &dir, &Keyring, &real_http, &RealGhCli, &github_http::Reqwest)).await
}

/// 用組織的權杖建立 HTTP；沒帳號回 ADO_NO_ACCOUNT
fn ado_http(dir: &Path, org: &str) -> Result<Reqwest, String> {
    token_for(dir, &Keyring, org).map(Reqwest::new)
}

pub(crate) fn pr_list_with(gh: &Gh, repo: &str) -> Result<Vec<PrSummary>, String> {
    let id = repo_id(repo)?;
    let out = gh.run(repo, &graphql_args(&id, &list_query(), None), None)?;
    Ok(parse_list(&data(&out)?))
}

#[tauri::command]
pub async fn pr_list(app: tauri::AppHandle, repo: String) -> Result<Vec<PrSummary>, String> {
    let dir = data_dir(&app)?;
    blocking(move || match forge(&repo) {
        Forge::Ado(id) => ado_pr::list_with(&ado_http(&dir, &id.org)?, &dir, &id),
        _ => pr_list_with(&Gh::find(), &repo),
    })
    .await
}

pub(crate) fn pr_detail_with(gh: &Gh, repo: &str, number: u64) -> Result<PrDetail, String> {
    let id = repo_id(repo)?;
    let out = gh.run(repo, &graphql_args(&id, &detail_query(), Some(number)), None)?;
    Ok(parse_detail(&data(&out)?))
}

#[tauri::command]
pub async fn pr_detail(app: tauri::AppHandle, repo: String, number: u64) -> Result<PrDetail, String> {
    let dir = data_dir(&app)?;
    blocking(move || match forge(&repo) {
        Forge::Ado(id) => ado_pr::detail_with(&ado_http(&dir, &id.org)?, &id, number),
        _ => pr_detail_with(&Gh::find(), &repo, number),
    })
    .await
}

/// 下載頭像轉成 data URL；依網址裡的組織取權杖
#[tauri::command]
pub async fn ado_avatar(app: tauri::AppHandle, url: String) -> Result<String, String> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let org = avatar_org(&url).ok_or("不是 Azure DevOps 的網址")?;
        ado_pr::avatar_with(&ado_http(&dir, &org)?, &url)
    })
    .await
}

pub(crate) fn pr_files_with(gh: &Gh, repo: &str, number: u64) -> Result<Vec<PrFile>, String> {
    let id = repo_id(repo)?;
    parse_files(&gh.run(repo, &files_args(&id, number), None)?)
}

#[tauri::command]
pub async fn pr_files(app: tauri::AppHandle, repo: String, number: u64) -> Result<Vec<PrFile>, String> {
    let dir = data_dir(&app)?;
    blocking(move || match forge(&repo) {
        Forge::Ado(id) => {
            let remote = remote_name(&repo).ok_or("這個儲存庫沒有設定遠端")?;
            ado_pr::files_with(&ado_http(&dir, &id.org)?, &repo, &remote, &id, number)
        }
        _ => pr_files_with(&Gh::find(), &repo, number),
    })
    .await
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
    blocking(move || {
        let root = std::path::Path::new(&repo);
        Ok(if matches!(forge(&repo), Forge::Ado(_)) { ado_pr::find_template(root) } else { find_template(root) })
    })
    .await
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
pub async fn pr_create(
    app: tauri::AppHandle,
    repo: String,
    head: String,
    base: String,
    title: String,
    body: String,
    draft: bool,
    push: bool,
    reviewers: Option<Vec<String>>,
) -> Result<u64, String> {
    let dir = data_dir(&app)?;
    blocking(move || match forge(&repo) {
        Forge::Ado(id) => {
            if push {
                let remote = remote_name(&repo).ok_or("這個儲存庫沒有設定遠端")?;
                if head.starts_with('-') {
                    return Err("分支名稱不正確".into());
                }
                git(&repo, &["push", "-u", &remote, "--", &head])?;
            }
            ado_pr::create_with(&ado_http(&dir, &id.org)?, &id, &head, &base, &title, &body, draft, &reviewers.unwrap_or_default())
        }
        _ => pr_create_with(&Gh::find(), &repo, &head, &base, &title, &body, draft, push),
    })
    .await
}

/// 在 ADO 儲存庫上執行寫入；其他平台走 `other`
async fn ado_write<T: Send + 'static>(
    app: tauri::AppHandle,
    repo: String,
    ado: impl FnOnce(&Path, &AdoId, &Reqwest) -> Result<T, String> + Send + 'static,
    other: impl FnOnce(String) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let dir = data_dir(&app)?;
    blocking(move || match forge(&repo) {
        Forge::Ado(id) => ado(&dir, &id, &ado_http(&dir, &id.org)?),
        _ => other(repo),
    })
    .await
}

fn not_ado<T>(_: String) -> Result<T, String> {
    Err("這個儲存庫不是 Azure DevOps".into())
}

fn unsupported<T>(_: &Path, _: &AdoId, _: &Reqwest) -> Result<T, String> {
    Err(ado_pr::UNSUPPORTED.into())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pr_merge(app: tauri::AppHandle, repo: String, number: u64, way: String, auto: bool, expect_head: Option<String>) -> Result<(), String> {
    let w = way.clone();
    ado_write(
        app,
        repo,
        move |_, id, http| ado_pr::merge_with(http, id, number, &way, auto, expect_head.as_deref()),
        move |repo| gh_run(repo, |id| merge_args(id, number, &w, auto), None),
    )
    .await
}

#[tauri::command]
pub async fn pr_disable_auto(app: tauri::AppHandle, repo: String, number: u64) -> Result<(), String> {
    ado_write(app, repo, unsupported, move |repo| gh_run(repo, |id| Ok(disable_auto_args(id, number)), None)).await
}

#[tauri::command]
pub async fn pr_review(app: tauri::AppHandle, repo: String, number: u64, kind: String, body: String) -> Result<(), String> {
    ado_write(app, repo, unsupported, move |repo| gh_run(repo, |id| review_args(id, number, &kind), Some(body))).await
}

#[tauri::command]
pub async fn pr_comment(app: tauri::AppHandle, repo: String, number: u64, body: String) -> Result<(), String> {
    let b = body.clone();
    ado_write(
        app,
        repo,
        move |_, id, http| ado_pr::comment_with(http, id, number, &b),
        move |repo| gh_run(repo, |id| Ok(comment_args(id, number)), Some(body)),
    )
    .await
}

#[tauri::command]
pub async fn pr_ready(app: tauri::AppHandle, repo: String, number: u64) -> Result<(), String> {
    ado_write(
        app,
        repo,
        move |_, id, http| ado_pr::ready_with(http, id, number),
        move |repo| gh_run(repo, |id| Ok(ready_args(id, number)), None),
    )
    .await
}

#[tauri::command]
pub async fn pr_update_branch(app: tauri::AppHandle, repo: String, number: u64) -> Result<(), String> {
    ado_write(app, repo, unsupported, move |repo| gh_run(repo, |id| Ok(update_branch_args(id, number)), None)).await
}

#[tauri::command]
pub async fn pr_checkout(app: tauri::AppHandle, repo: String, number: u64) -> Result<(), String> {
    let r = repo.clone();
    ado_write(
        app,
        repo,
        move |_, id, http| {
            let remote = remote_name(&r).ok_or("這個儲存庫沒有設定遠端")?;
            ado_pr::checkout_with(http, &r, &remote, id, number)
        },
        move |repo| gh_run(repo, |id| Ok(checkout_args(id, number)), None),
    )
    .await
}

#[tauri::command]
pub async fn pr_vote(app: tauri::AppHandle, repo: String, number: u64, vote: i32) -> Result<(), String> {
    ado_write(app, repo, move |dir, id, http| ado_pr::vote_with(http, dir, id, number, vote), not_ado).await
}

#[tauri::command]
pub async fn pr_thread_reply(app: tauri::AppHandle, repo: String, number: u64, thread: u64, body: String) -> Result<(), String> {
    ado_write(app, repo, move |_, id, http| ado_pr::thread_reply_with(http, id, number, thread, &body), not_ado).await
}

#[tauri::command]
pub async fn pr_thread_status(app: tauri::AppHandle, repo: String, number: u64, thread: u64, resolved: bool) -> Result<(), String> {
    ado_write(app, repo, move |_, id, http| ado_pr::thread_status_with(http, id, number, thread, resolved), not_ado).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pr_line_comment(
    app: tauri::AppHandle,
    repo: String,
    number: u64,
    path: String,
    side: String,
    start: u32,
    end: u32,
    body: String,
) -> Result<(), String> {
    ado_write(app, repo, move |_, id, http| ado_pr::line_comment_with(http, id, number, &path, &side, start, end, &body), not_ado).await
}

#[tauri::command]
pub async fn pr_search_people(app: tauri::AppHandle, repo: String, query: String) -> Result<Vec<ado_pr::PersonHit>, String> {
    ado_write(app, repo, move |_, id, http| ado_pr::search_people_with(http, id, &query), not_ado).await
}

/// 執行一個只需要儲存庫與參數的 gh 寫入指令
fn gh_run(repo: String, args: impl FnOnce(&RepoId) -> Result<Vec<String>, String>, stdin: Option<String>) -> Result<(), String> {
    let id = repo_id(&repo)?;
    Gh::find().run(&repo, &args(&id)?, stdin.as_deref()).map(|_| ())
}

/// 同一個工作流程執行裡的多項檢查只重跑一次
#[tauri::command]
pub async fn pr_rerun_failed(repo: String, run_ids: Vec<u64>) -> Result<(), String> {
    blocking(move || {
        if matches!(forge(&repo), Forge::Ado(_)) {
            return Err(ado_pr::UNSUPPORTED.to_string());
        }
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
