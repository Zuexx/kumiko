//! PR 整合的後端指令：ADO 走 REST；github.com 有 Kumiko 帳號走 GitHub API，否則走 gh。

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
    origin_url(repo).as_deref().and_then(parse_remote).ok_or_else(|| tr!("這個儲存庫的遠端不是 GitHub", "This repository's remote isn't GitHub").to_string())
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
            let me = parse_connection(&conn).ok_or(tr!("無法讀取帳號資料", "Can't read account details"))?;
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
pub async fn forge_repo<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String) -> Result<ForgeResult, String> {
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
pub async fn pr_list<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String) -> Result<Vec<PrSummary>, String> {
    let r = repo.clone();
    routed(
        app,
        repo,
        |dir, id, http| ado_pr::list_with(http, dir, id),
        |http, token, id| gh_pr::list_with(http, token, id),
        move || pr_list_with(&Gh::find(), &r),
    )
    .await
}

pub(crate) fn pr_detail_with(gh: &Gh, repo: &str, number: u64) -> Result<PrDetail, String> {
    let id = repo_id(repo)?;
    let out = gh.run(repo, &graphql_args(&id, &detail_query(), Some(number)), None)?;
    Ok(parse_detail(&data(&out)?))
}

#[tauri::command]
pub async fn pr_detail<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: u64) -> Result<PrDetail, String> {
    let r = repo.clone();
    routed(
        app,
        repo,
        move |_, id, http| ado_pr::detail_with(http, id, number),
        move |http, token, id| gh_pr::detail_with(http, token, id, number),
        move || pr_detail_with(&Gh::find(), &r, number),
    )
    .await
}

/// 下載頭像轉成 data URL；依網址裡的組織取權杖
#[tauri::command]
pub async fn ado_avatar<R: tauri::Runtime>(app: tauri::AppHandle<R>, url: String) -> Result<String, String> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let org = avatar_org(&url).ok_or(tr!("不是 Azure DevOps 的網址", "Not an Azure DevOps URL"))?;
        ado_pr::avatar_with(&ado_http(&dir, &org)?, &url)
    })
    .await
}

pub(crate) fn pr_files_with(gh: &Gh, repo: &str, number: u64) -> Result<Vec<PrFile>, String> {
    let id = repo_id(repo)?;
    parse_files(&gh.run(repo, &files_args(&id, number), None)?)
}

#[tauri::command]
pub async fn pr_files<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: u64) -> Result<Vec<PrFile>, String> {
    let (r1, r2) = (repo.clone(), repo.clone());
    routed(
        app,
        repo,
        move |_, id, http| {
            let remote = remote_name(&r1).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
            ado_pr::files_with(http, &r1, &remote, id, number)
        },
        move |http, token, id| gh_pr::files_with(http, token, id, number),
        move || pr_files_with(&Gh::find(), &r2, number),
    )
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
        let remote = remote_name(repo).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
        git(repo, &["push", "-u", &remote, head])?;
    }
    let out = gh.run(repo, &create_args(&id, head, base, title, draft), Some(body))?;
    pr_number_from_url(&out).ok_or_else(|| trf!("建立了 PR，但看不懂 gh 的回應：{}", "The PR was created, but gh's response couldn't be read: {}", out.trim()))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pr_create<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    repo: String,
    head: String,
    base: String,
    title: String,
    body: String,
    draft: bool,
    push: bool,
    reviewers: Option<Vec<String>>,
) -> Result<u64, String> {
    let (r1, r2, r3) = (repo.clone(), repo.clone(), repo.clone());
    let (h1, h2, h3) = (head.clone(), head.clone(), head);
    let (b1, b2, b3) = (base.clone(), base.clone(), base);
    let (t1, t2, t3) = (title.clone(), title.clone(), title);
    let (d1, d2, d3) = (body.clone(), body.clone(), body);
    routed(
        app,
        r1,
        move |_, id, http| {
            if push {
                push_head(&r2, &h1)?;
            }
            ado_pr::create_with(http, id, &h1, &b1, &t1, &d1, draft, &reviewers.unwrap_or_default())
        },
        move |http, token, id| {
            if push {
                push_head(&r3, &h2)?;
            }
            gh_pr::create_with(http, token, id, &h2, &b2, &t2, &d2, draft)
        },
        move || pr_create_with(&Gh::find(), &repo, &h3, &b3, &t3, &d3, draft, push),
    )
    .await
}

/// `git push -u <remote> -- <head>`；head 以 `-` 開頭會被當成選項，先擋
fn push_head(repo: &str, head: &str) -> Result<(), String> {
    let remote = remote_name(repo).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
    if head.starts_with('-') {
        return Err(tr!("分支名稱不正確", "Invalid branch name").into());
    }
    git(repo, &["push", "-u", &remote, "--", head]).map(|_| ())
}

/// 依儲存庫選路線：ADO 走 `ado`；github.com 且有使用中的 Kumiko 帳號走 `api`（帶權杖）；
/// 其他走 `gh`。帳號權杖拿不到時回錯誤，兩支都不呼叫。
#[allow(clippy::too_many_arguments)]
pub(crate) fn route<T>(
    dir: &Path,
    s: &dyn Secrets,
    cli: &dyn GhCli,
    http: &dyn GhHttp,
    repo: &str,
    ado: impl FnOnce(&AdoId) -> Result<T, String>,
    api: impl FnOnce(&dyn GhHttp, &str, &RepoId) -> Result<T, String>,
    gh: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    if let Forge::Ado(id) = forge(repo) {
        return ado(&id);
    }
    match gh_route(dir, s, cli, repo)? {
        GhRoute::Api { token, login, id } => api_call(dir, &login, api(http, &token, &id)),
        GhRoute::Cli => gh(),
    }
}

/// `route` 的指令版：帶入鑰匙圈、gh 與真的 HTTP；ADO 那支拿組織權杖建好的連線
async fn routed<T: Send + 'static, R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    repo: String,
    ado: impl FnOnce(&Path, &AdoId, &Reqwest) -> Result<T, String> + Send + 'static,
    api: impl FnOnce(&dyn GhHttp, &str, &RepoId) -> Result<T, String> + Send + 'static,
    gh: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let dir = data_dir(&app)?;
    blocking(move || {
        route(
            &dir,
            &Keyring,
            &RealGhCli,
            &github_http::Reqwest,
            &repo,
            |id| ado(&dir, id, &ado_http(&dir, &id.org)?),
            api,
            gh,
        )
    })
    .await
}

/// 只有 ADO 才有的指令（投票、討論串、逐行留言、找人）
async fn ado_only<T: Send + 'static, R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    repo: String,
    ado: impl FnOnce(&Path, &AdoId, &Reqwest) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let dir = data_dir(&app)?;
    blocking(move || match forge(&repo) {
        Forge::Ado(id) => ado(&dir, &id, &ado_http(&dir, &id.org)?),
        _ => Err(tr!("這個儲存庫不是 Azure DevOps", "This repository isn't on Azure DevOps").into()),
    })
    .await
}

fn unsupported<T>(_: &Path, _: &AdoId, _: &Reqwest) -> Result<T, String> {
    Err(ado_pr::unsupported().into())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pr_merge<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: u64, way: String, auto: bool, expect_head: Option<String>) -> Result<(), String> {
    let (w1, w2) = (way.clone(), way.clone());
    let e1 = expect_head.clone();
    let r = repo.clone();
    routed(
        app,
        repo,
        move |_, id, http| ado_pr::merge_with(http, id, number, &way, auto, expect_head.as_deref()),
        move |http, token, id| gh_pr::merge_with(http, token, id, number, &w1, auto, e1.as_deref()),
        move || gh_run(r, |id| merge_args(id, number, &w2, auto), None),
    )
    .await
}

#[tauri::command]
pub async fn pr_disable_auto<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: u64) -> Result<(), String> {
    let r = repo.clone();
    routed(
        app,
        repo,
        unsupported,
        move |http, token, id| gh_pr::disable_auto_with(http, token, id, number),
        move || gh_run(r, |id| Ok(disable_auto_args(id, number)), None),
    )
    .await
}

#[tauri::command]
pub async fn pr_review<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: u64, kind: String, body: String) -> Result<(), String> {
    let (k, b) = (kind.clone(), body.clone());
    let r = repo.clone();
    routed(
        app,
        repo,
        unsupported,
        move |http, token, id| gh_pr::review_with(http, token, id, number, &k, &b),
        move || gh_run(r, |id| review_args(id, number, &kind), Some(body)),
    )
    .await
}

#[tauri::command]
pub async fn pr_comment<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: u64, body: String) -> Result<(), String> {
    let (b1, b2) = (body.clone(), body.clone());
    let r = repo.clone();
    routed(
        app,
        repo,
        move |_, id, http| ado_pr::comment_with(http, id, number, &b1),
        move |http, token, id| gh_pr::comment_with(http, token, id, number, &b2),
        move || gh_run(r, |id| Ok(comment_args(id, number)), Some(body)),
    )
    .await
}

#[tauri::command]
pub async fn pr_ready<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: u64) -> Result<(), String> {
    let r = repo.clone();
    routed(
        app,
        repo,
        move |_, id, http| ado_pr::ready_with(http, id, number),
        move |http, token, id| gh_pr::ready_with(http, token, id, number),
        move || gh_run(r, |id| Ok(ready_args(id, number)), None),
    )
    .await
}

#[tauri::command]
pub async fn pr_update_branch<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: u64) -> Result<(), String> {
    let r = repo.clone();
    routed(
        app,
        repo,
        unsupported,
        move |http, token, id| gh_pr::update_branch_with(http, token, id, number),
        move || gh_run(r, |id| Ok(update_branch_args(id, number)), None),
    )
    .await
}

#[tauri::command]
pub async fn pr_checkout<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: u64) -> Result<(), String> {
    let (r1, r2, r3) = (repo.clone(), repo.clone(), repo.clone());
    routed(
        app,
        repo,
        move |_, id, http| {
            let remote = remote_name(&r1).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
            ado_pr::checkout_with(http, &r1, &remote, id, number)
        },
        move |http, token, id| {
            let remote = remote_name(&r2).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
            gh_pr::checkout_with(http, token, &r2, &remote, id, number)
        },
        move || gh_run(r3, |id| Ok(checkout_args(id, number)), None),
    )
    .await
}

#[tauri::command]
pub async fn pr_vote<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: u64, vote: i32) -> Result<(), String> {
    ado_only(app, repo, move |dir, id, http| ado_pr::vote_with(http, dir, id, number, vote)).await
}

#[tauri::command]
pub async fn pr_thread_reply<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: u64, thread: u64, body: String) -> Result<(), String> {
    ado_only(app, repo, move |_, id, http| ado_pr::thread_reply_with(http, id, number, thread, &body)).await
}

#[tauri::command]
pub async fn pr_thread_status<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: u64, thread: u64, resolved: bool) -> Result<(), String> {
    ado_only(app, repo, move |_, id, http| ado_pr::thread_status_with(http, id, number, thread, resolved)).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pr_line_comment<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    repo: String,
    number: u64,
    path: String,
    side: String,
    start: u32,
    end: u32,
    body: String,
) -> Result<(), String> {
    ado_only(app, repo, move |_, id, http| ado_pr::line_comment_with(http, id, number, &path, &side, start, end, &body)).await
}

#[tauri::command]
pub async fn pr_search_people<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, query: String) -> Result<Vec<ado_pr::PersonHit>, String> {
    ado_only(app, repo, move |_, id, http| ado_pr::search_people_with(http, id, &query)).await
}

/// 執行一個只需要儲存庫與參數的 gh 寫入指令
fn gh_run(repo: String, args: impl FnOnce(&RepoId) -> Result<Vec<String>, String>, stdin: Option<String>) -> Result<(), String> {
    let id = repo_id(&repo)?;
    Gh::find().run(&repo, &args(&id)?, stdin.as_deref()).map(|_| ())
}

/// 同一個工作流程執行裡的多項檢查只重跑一次
#[tauri::command]
pub async fn pr_rerun_failed<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, run_ids: Vec<u64>) -> Result<(), String> {
    let ids = run_ids.clone();
    let r = repo.clone();
    routed(
        app,
        repo,
        unsupported,
        move |http, token, id| gh_pr::rerun_with(http, token, id, &ids),
        move || {
            let id = repo_id(&r)?;
            let gh = Gh::find();
            let mut ids = run_ids;
            ids.sort_unstable();
            ids.dedup();
            for run in ids {
                gh.run(&r, &rerun_args(&id, run), None)?;
            }
            Ok(())
        },
    )
    .await
}

#[cfg(test)]
#[path = "pr_tests.rs"]
mod tests;
