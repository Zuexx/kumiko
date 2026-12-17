use crate::accounts::{account_for, data_dir, gitlab_hosts, token_for, Keyring, Secrets};
use crate::gitlab::{parse_gitlab_remote, GlId};
use crate::gitlab_http::{GlHttp, Reqwest as GlReqwest};
use crate::gitlab_pr::{self, GlRepo, MakeGlHttpForToken};
use crate::gitlab_write;
use crate::ado::{avatar_org, org_url, parse_ado_remote, parse_connection, web_repo_url, AdoId};
use crate::ado_http::{call, Http, Reqwest};
use crate::ado_pr;
use crate::commands::blocking;
use crate::gh::{Gh, GH_AUTH, GH_MISSING};
use crate::gh_accounts::{active_cred, active_login, mark_invalid, mark_valid, GhCli, RealGhCli};
use crate::gh_pr;
use crate::ipc::JsNumber;
use crate::github_http::{self, GhHttp};
use crate::git::git;
use crate::github::*;
use serde::Serialize;
use std::path::Path;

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
    Github,
    Ado(AdoId),
    Gitlab(GlId),
    None,
}

pub(crate) fn forge(dir: &Path, repo: &str) -> Forge {
    let Some(url) = origin_url(repo) else { return Forge::None };
    if let Some(id) = parse_ado_remote(&url) {
        return Forge::Ado(id);
    }
    if let Some(id) = parse_gitlab_remote(&url, &gitlab_hosts(dir)) {
        return Forge::Gitlab(id);
    }
    parse_remote(&url).map_or(Forge::None, |_| Forge::Github)
}

pub(crate) fn gitlab_unsupported(id: &GlId) -> String {
    trf!("GitLab（{}）還不支援這個操作", "GitLab ({}) doesn't support this action yet", crate::gitlab::authority(&id.host))
}

pub(crate) fn is_https_github(url: &str) -> bool {
    crate::git_auth::is_https_github(url)
}

#[tauri::command]
#[specta::specta]
pub async fn origin_is_github(repo: String) -> Result<bool, String> {
    blocking(move || Ok(origin_url(&repo).is_some_and(|u| is_https_github(&u)))).await
}

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AdoRepo {
    pub org: String,
    pub project: String,
    pub name: String,
    pub repo_id: String,
    pub project_id: String,
    pub default_branch: String,
    pub viewer: String,
    pub viewer_name: String,
    pub web_url: String,
    pub expires: Option<String>,
}

#[derive(Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ForgeResult {
    Ok { repo: GhRepo },
    NotGithub,
    Missing,
    Auth { host: String },
    Ado { repo: AdoRepo },
    AdoNoAccount { org: String },
    AdoAuth { org: String },
    GhNoAccount,
    GhAuth { login: String },
    Gitlab { repo: GlRepo },
    GitlabNoAccount { host: String },
    GitlabAuth { host: String },
    GitlabUnreachable { host: String },
    GitlabUnmatchedHost { host: String },
}

pub(crate) enum GhRoute {
    Api { token: String, login: String, id: RepoId },
    Cli,
}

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

pub(crate) fn api_call_marking_account_validity<T>(dir: &Path, login: &str, r: Result<T, String>) -> Result<T, String> {
    match &r {
        Err(e) if e == "GH_AUTH_EXPIRED" => mark_invalid(dir, login),
        Ok(_) => mark_valid(dir, login),
        _ => {}
    }
    r
}

pub(crate) type MakeHttpForToken<'a> = &'a dyn Fn(String) -> Box<dyn Http>;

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

pub(crate) fn ado_repo_with(dir: &Path, secrets: &dyn Secrets, mk: MakeHttpForToken, id: &AdoId) -> Result<ForgeResult, String> {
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

#[allow(clippy::too_many_arguments)]
pub(crate) fn forge_repo_with(
    gh: &Gh,
    repo: &str,
    dir: &Path,
    secrets: &dyn Secrets,
    mk: MakeHttpForToken,
    mk_gl: MakeGlHttpForToken,
    cli: &dyn GhCli,
    ghttp: &dyn GhHttp,
) -> Result<ForgeResult, String> {
    match forge(dir, repo) {
        Forge::Ado(id) => return ado_repo_with(dir, secrets, mk, &id),
        Forge::Gitlab(id) => return gitlab_pr::forge_with(dir, secrets, mk_gl, &id),
        Forge::None => {
            if let Some(host) = origin_url(repo).and_then(|u| crate::gitlab::unmatched_ssh_host(&u, &gitlab_hosts(dir))) {
                return Ok(ForgeResult::GitlabUnmatchedHost { host });
            }
        }
        Forge::Github => {}
    }
    let auth = || ForgeResult::GhAuth { login: active_login(dir).unwrap_or_default() };
    match gh_route(dir, secrets, cli, repo) {
        Err(_) => Ok(auth()),
        Ok(GhRoute::Api { token, login, id }) => match api_call_marking_account_validity(dir, &login, gh_pr::repo_with(ghttp, &token, &id)) {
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

fn real_gl_http(t: String) -> Box<dyn GlHttp> {
    Box::new(GlReqwest::new(t))
}

#[tauri::command]
#[specta::specta]
pub async fn forge_repo<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String) -> Result<ForgeResult, String> {
    let dir = data_dir(&app)?;
    blocking(move || forge_repo_with(&Gh::find(), &repo, &dir, &Keyring, &real_http, &real_gl_http, &RealGhCli, &github_http::Reqwest)).await
}

fn ado_http(dir: &Path, org: &str) -> Result<Reqwest, String> {
    token_for(dir, &Keyring, org).map(Reqwest::new)
}

pub(crate) fn pr_list_with(gh: &Gh, repo: &str) -> Result<Vec<PrSummary>, String> {
    let id = repo_id(repo)?;
    let out = gh.run(repo, &graphql_args(&id, &list_query(), None), None)?;
    Ok(parse_list(&data(&out)?))
}

#[tauri::command]
#[specta::specta]
pub async fn pr_list<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String) -> Result<Vec<PrSummary>, String> {
    let r = repo.clone();
    routed(
        app,
        repo,
        ForgeCalls::new()
            .ado(|dir, id, http| ado_pr::list_with(http, dir, id))
            .gitlab(|viewer, id, http| gitlab_pr::list_with(http, id, viewer))
            .api(|http, token, id| gh_pr::list_with(http, token, id))
            .gh(move || pr_list_with(&Gh::find(), &r)),
    )
    .await
}

pub(crate) fn pr_detail_with(gh: &Gh, repo: &str, number: u64) -> Result<PrDetail, String> {
    let id = repo_id(repo)?;
    let out = gh.run(repo, &graphql_args(&id, &detail_query(), Some(number)), None)?;
    Ok(parse_detail(&data(&out)?))
}

#[tauri::command]
#[specta::specta]
pub async fn pr_detail<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: JsNumber) -> Result<PrDetail, String> {
    let number = number.0;
    let r = repo.clone();
    routed(
        app,
        repo,
        ForgeCalls::new()
            .ado(move |_, id, http| ado_pr::detail_with(http, id, number))
            .gitlab(move |_, id, http| gitlab_pr::detail_with(http, id, number))
            .api(move |http, token, id| gh_pr::detail_with(http, token, id, number))
            .gh(move || pr_detail_with(&Gh::find(), &r, number)),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn ado_avatar<R: tauri::Runtime>(app: tauri::AppHandle<R>, url: String) -> Result<String, String> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let org = avatar_org(&url).ok_or(tr!("不是 Azure DevOps 的網址", "Not an Azure DevOps URL"))?;
        ado_pr::avatar_with(&ado_http(&dir, &org)?, &url)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn gitlab_avatar<R: tauri::Runtime>(app: tauri::AppHandle<R>, url: String) -> Result<String, String> {
    let dir = data_dir(&app)?;
    blocking(move || gitlab_pr::avatar_for(&dir, &Keyring, &real_gl_http, &url)).await
}

pub(crate) fn pr_files_with(gh: &Gh, repo: &str, number: u64) -> Result<Vec<PrFile>, String> {
    let id = repo_id(repo)?;
    parse_files_one_json_per_line(&gh.run(repo, &files_args(&id, number), None)?)
}

#[tauri::command]
#[specta::specta]
pub async fn pr_files<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: JsNumber) -> Result<Vec<PrFile>, String> {
    let number = number.0;
    let (r1, r2, r3) = (repo.clone(), repo.clone(), repo.clone());
    routed(
        app,
        repo,
        ForgeCalls::new()
            .ado(move |_, id, http| {
                let remote = remote_name(&r1).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
                ado_pr::files_with(http, &r1, &remote, id, number)
            })
            .gitlab(move |_, id, http| {
                let remote = remote_name(&r3).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
                gitlab_pr::files_with(http, &r3, &remote, id, number)
            })
            .api(move |http, token, id| gh_pr::files_with(http, token, id, number))
            .gh(move || pr_files_with(&Gh::find(), &r2, number)),
    )
    .await
}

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
#[specta::specta]
pub async fn pr_template<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String) -> Result<Option<String>, String> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let root = std::path::Path::new(&repo);
        Ok(match forge(&dir, &repo) {
            Forge::Ado(_) => ado_pr::find_template(root),
            Forge::Gitlab(_) => gitlab_pr::find_template(root),
            Forge::Github | Forge::None => find_template(root),
        })
    })
    .await
}

#[derive(Serialize, Debug, specta::Type)]
pub struct LocalCommit {
    pub hash: String,
    pub subject: String,
}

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
#[specta::specta]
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
    pr_number_from_last_url_line(&out).ok_or_else(|| trf!("建立了 PR，但看不懂 gh 的回應：{}", "The PR was created, but gh's response couldn't be read: {}", out.trim()))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
#[specta::specta]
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
) -> Result<JsNumber, String> {
    let (r1, r2, r3, r4) = (repo.clone(), repo.clone(), repo.clone(), repo.clone());
    let (h1, h2, h3, h4) = (head.clone(), head.clone(), head.clone(), head);
    let (b1, b2, b3, b4) = (base.clone(), base.clone(), base.clone(), base);
    let (t1, t2, t3, t4) = (title.clone(), title.clone(), title.clone(), title);
    let (d1, d2, d3, d4) = (body.clone(), body.clone(), body.clone(), body);
    let rv = reviewers.clone();
    routed(
        app,
        r1,
        ForgeCalls::new()
            .ado(move |_, id, http| {
                if push {
                    push_head(&r2, &h1)?;
                }
                ado_pr::create_with(http, id, &h1, &b1, &t1, &d1, draft, &reviewers.unwrap_or_default())
            })
            .gitlab(move |_, id, http| {
                if push {
                    push_head(&r4, &h4)?;
                }
                gitlab_write::create_with(http, id, &h4, &b4, &t4, &d4, draft, &rv.unwrap_or_default())
            })
            .api(move |http, token, id| {
                if push {
                    push_head(&r3, &h2)?;
                }
                gh_pr::create_with(http, token, id, &h2, &b2, &t2, &d2, draft)
            })
            .gh(move || pr_create_with(&Gh::find(), &repo, &h3, &b3, &t3, &d3, draft, push)),
    )
    .await
    .map(JsNumber)
}

fn push_head(repo: &str, head: &str) -> Result<(), String> {
    let remote = remote_name(repo).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
    if head.starts_with('-') {
        return Err(tr!("分支名稱不正確", "Invalid branch name").into());
    }
    git(repo, &["push", "-u", &remote, "--", head]).map(|_| ())
}

type AdoCall<'a, T> = Box<dyn FnOnce(&Path, &AdoId, &dyn Http) -> Result<T, String> + Send + 'a>;
type GitlabCall<'a, T> = Box<dyn FnOnce(&str, &GlId, &dyn GlHttp) -> Result<T, String> + Send + 'a>;
type ApiCall<'a, T> = Box<dyn FnOnce(&dyn GhHttp, &str, &RepoId) -> Result<T, String> + Send + 'a>;
type GhCall<'a, T> = Box<dyn FnOnce() -> Result<T, String> + Send + 'a>;

pub(crate) struct ForgeCalls<'a, T> {
    ado: Option<AdoCall<'a, T>>,
    gitlab: Option<GitlabCall<'a, T>>,
    api: Option<ApiCall<'a, T>>,
    gh: Option<GhCall<'a, T>>,
}

impl<'a, T> ForgeCalls<'a, T> {
    pub(crate) fn new() -> Self {
        Self { ado: None, gitlab: None, api: None, gh: None }
    }
    pub(crate) fn ado(mut self, f: impl FnOnce(&Path, &AdoId, &dyn Http) -> Result<T, String> + Send + 'a) -> Self {
        self.ado = Some(Box::new(f));
        self
    }
    pub(crate) fn gitlab(mut self, f: impl FnOnce(&str, &GlId, &dyn GlHttp) -> Result<T, String> + Send + 'a) -> Self {
        self.gitlab = Some(Box::new(f));
        self
    }
    pub(crate) fn api(mut self, f: impl FnOnce(&dyn GhHttp, &str, &RepoId) -> Result<T, String> + Send + 'a) -> Self {
        self.api = Some(Box::new(f));
        self
    }
    pub(crate) fn gh(mut self, f: impl FnOnce() -> Result<T, String> + Send + 'a) -> Self {
        self.gh = Some(Box::new(f));
        self
    }
}

pub(crate) fn not_ado() -> &'static str {
    tr!("這個儲存庫不是 Azure DevOps", "This repository isn't on Azure DevOps")
}

pub(crate) type MakeAdoHttp<'a> = &'a dyn Fn(&str) -> Result<Box<dyn Http>, String>;
pub(crate) type MakeGitlabHttp<'a> = &'a dyn Fn(&str) -> Result<(String, Box<dyn GlHttp>), String>;

#[allow(clippy::too_many_arguments)]
pub(crate) fn route<T>(
    dir: &Path,
    s: &dyn Secrets,
    cli: &dyn GhCli,
    http: &dyn GhHttp,
    ado_http: MakeAdoHttp,
    gl_http: MakeGitlabHttp,
    repo: &str,
    calls: ForgeCalls<'_, T>,
) -> Result<T, String> {
    match forge(dir, repo) {
        Forge::Ado(id) => {
            let ado = calls.ado.ok_or_else(|| ado_pr::unsupported().to_string())?;
            return ado(dir, &id, &*ado_http(&id.org)?);
        }
        Forge::Gitlab(id) => {
            let gitlab = calls.gitlab.ok_or_else(|| gitlab_unsupported(&id))?;
            let (viewer, http) = gl_http(&id.host)?;
            return gitlab(&viewer, &id, &*http);
        }
        Forge::Github | Forge::None => {}
    }
    if calls.api.is_none() && calls.gh.is_none() {
        return Err(not_ado().into());
    }
    match gh_route(dir, s, cli, repo)? {
        GhRoute::Api { token, login, id } => {
            let api = calls.api.ok_or_else(|| not_ado().to_string())?;
            api_call_marking_account_validity(dir, &login, api(http, &token, &id))
        }
        GhRoute::Cli => calls.gh.ok_or_else(|| not_ado().to_string())?(),
    }
}

async fn routed<T: Send + 'static, R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, calls: ForgeCalls<'static, T>) -> Result<T, String> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let ado = |org: &str| ado_http(&dir, org).map(|h| Box::new(h) as Box<dyn Http>);
        let gl = |host: &str| {
            crate::accounts::gitlab_http(&dir, &Keyring, host, &real_gl_http).map(|(a, http)| (a.username, http))
        };
        route(&dir, &Keyring, &RealGhCli, &github_http::Reqwest, &ado, &gl, &repo, calls)
    })
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
#[specta::specta]
pub async fn pr_merge<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: JsNumber, way: MergeWay, auto: bool, expect_head: Option<String>) -> Result<(), String> {
    let number = number.0;
    let way = way.as_str();
    let (w1, w2) = (way, way);
    let (e1, e2) = (expect_head.clone(), expect_head.clone());
    let r = repo.clone();
    routed(
        app,
        repo,
        ForgeCalls::new()
            .gitlab(move |_, id, http| gitlab_write::merge_with(http, id, number, way, auto, e2.as_deref()))
            .ado(move |_, id, http| ado_pr::merge_with(http, id, number, way, auto, expect_head.as_deref()))
            .api(move |http, token, id| gh_pr::merge_with(http, token, id, number, w1, auto, e1.as_deref()))
            .gh(move || gh_run(r, |id| merge_args(id, number, w2, auto), None)),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn pr_disable_auto<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: JsNumber) -> Result<(), String> {
    let number = number.0;
    let r = repo.clone();
    routed(
        app,
        repo,
        ForgeCalls::new()
            .gitlab(move |_, id, http| gitlab_write::disable_auto_with(http, id, number))
            .api(move |http, token, id| gh_pr::disable_auto_with(http, token, id, number))
            .gh(move || gh_run(r, |id| Ok(disable_auto_args(id, number)), None)),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn pr_review<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    repo: String,
    number: JsNumber,
    kind: ReviewKind,
    body: String,
    expect_head: Option<String>,
) -> Result<(), String> {
    let number = number.0;
    let gl_kind = kind;
    let gl_body = body.clone();
    let kind = kind.as_str();
    let (k, b) = (kind, body.clone());
    let r = repo.clone();
    routed(
        app,
        repo,
        ForgeCalls::new()
            .gitlab(move |_, id, http| gitlab_write::review_with(http, id, number, gl_kind, &gl_body, expect_head.as_deref()))
            .api(move |http, token, id| gh_pr::review_with(http, token, id, number, k, &b))
            .gh(move || gh_run(r, |id| review_args(id, number, kind), Some(body))),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn pr_comment<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: JsNumber, body: String) -> Result<(), String> {
    let number = number.0;
    let (b1, b2, b3) = (body.clone(), body.clone(), body.clone());
    let r = repo.clone();
    routed(
        app,
        repo,
        ForgeCalls::new()
            .ado(move |_, id, http| ado_pr::comment_with(http, id, number, &b1))
            .gitlab(move |_, id, http| gitlab_write::comment_with(http, id, number, &b3))
            .api(move |http, token, id| gh_pr::comment_with(http, token, id, number, &b2))
            .gh(move || gh_run(r, |id| Ok(comment_args(id, number)), Some(body))),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn pr_ready<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: JsNumber) -> Result<(), String> {
    let number = number.0;
    let r = repo.clone();
    routed(
        app,
        repo,
        ForgeCalls::new()
            .ado(move |_, id, http| ado_pr::ready_with(http, id, number))
            .gitlab(move |_, id, http| gitlab_write::ready_with(http, id, number))
            .api(move |http, token, id| gh_pr::ready_with(http, token, id, number))
            .gh(move || gh_run(r, |id| Ok(ready_args(id, number)), None)),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn pr_update_branch<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: JsNumber) -> Result<(), String> {
    let number = number.0;
    let r = repo.clone();
    routed(
        app,
        repo,
        ForgeCalls::new()
            .gitlab(move |_, id, http| gitlab_write::rebase_with(http, id, number))
            .api(move |http, token, id| gh_pr::update_branch_with(http, token, id, number))
            .gh(move || gh_run(r, |id| Ok(update_branch_args(id, number)), None)),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn pr_checkout<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: JsNumber) -> Result<(), String> {
    let number = number.0;
    let (r1, r2, r3, r4) = (repo.clone(), repo.clone(), repo.clone(), repo.clone());
    routed(
        app,
        repo,
        ForgeCalls::new()
            .ado(move |_, id, http| {
                let remote = remote_name(&r1).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
                ado_pr::checkout_with(http, &r1, &remote, id, number)
            })
            .gitlab(move |_, id, http| {
                let remote = remote_name(&r4).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
                gitlab_write::checkout_with(http, &r4, &remote, id, number)
            })
            .api(move |http, token, id| {
                let remote = remote_name(&r2).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
                gh_pr::checkout_with(http, token, &r2, &remote, id, number)
            })
            .gh(move || gh_run(r3, |id| Ok(checkout_args(id, number)), None)),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn pr_vote<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: JsNumber, vote: i32) -> Result<(), String> {
    let number = number.0;
    routed(app, repo, ForgeCalls::new().ado(move |dir, id, http| ado_pr::vote_with(http, dir, id, number, vote))).await
}

#[tauri::command]
#[specta::specta]
pub async fn pr_thread_reply<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: JsNumber, thread: String, body: String) -> Result<(), String> {
    let number = number.0;
    let (t2, b2) = (thread.clone(), body.clone());
    routed(
        app,
        repo,
        ForgeCalls::new()
            .ado(move |_, id, http| ado_pr::thread_reply_with(http, id, number, &thread, &body))
            .gitlab(move |_, id, http| gitlab_write::thread_reply_with(http, id, number, &t2, &b2)),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn pr_thread_status<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: JsNumber, thread: String, resolved: bool) -> Result<(), String> {
    let number = number.0;
    let t2 = thread.clone();
    routed(
        app,
        repo,
        ForgeCalls::new()
            .ado(move |_, id, http| ado_pr::thread_status_with(http, id, number, &thread, resolved))
            .gitlab(move |_, id, http| gitlab_write::thread_status_with(http, id, number, &t2, resolved)),
    )
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
#[specta::specta]
pub async fn pr_line_comment<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    repo: String,
    number: JsNumber,
    path: String,
    side: crate::pr_thread::LineSide,
    start: u32,
    end: u32,
    body: String,
) -> Result<(), String> {
    let number = number.0;
    let side = side.as_str();
    let (p2, b2, r2) = (path.clone(), body.clone(), repo.clone());
    routed(
        app,
        repo,
        ForgeCalls::new()
            .ado(move |_, id, http| ado_pr::line_comment_with(http, id, number, &path, side, start, end, &body))
            .gitlab(move |_, id, http| {
                let remote = remote_name(&r2).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
                gitlab_write::line_comment_with(http, &r2, &remote, id, number, &p2, side, start, end, &b2, gitlab_write::DIFF_REFS_PAUSE)
            }),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn pr_search_people<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, query: String) -> Result<Vec<ado_pr::PersonHit>, String> {
    let q2 = query.clone();
    routed(
        app,
        repo,
        ForgeCalls::new()
            .ado(move |_, id, http| ado_pr::search_people_with(http, id, &query))
            .gitlab(move |_, id, http| gitlab_write::search_people_with(http, id, &q2)),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn pr_unapprove<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, number: JsNumber) -> Result<(), String> {
    let number = number.0;
    routed(app, repo, ForgeCalls::new().gitlab(move |_, id, http| gitlab_write::unapprove_with(http, id, number))).await
}

fn gh_run(repo: String, args: impl FnOnce(&RepoId) -> Result<Vec<String>, String>, stdin: Option<String>) -> Result<(), String> {
    let id = repo_id(&repo)?;
    Gh::find().run(&repo, &args(&id)?, stdin.as_deref()).map(|_| ())
}

#[tauri::command]
#[specta::specta]
pub async fn pr_rerun_failed<R: tauri::Runtime>(app: tauri::AppHandle<R>, repo: String, run_ids: Vec<JsNumber>) -> Result<(), String> {
    let run_ids: Vec<u64> = run_ids.into_iter().map(|n| n.0).collect();
    let (ids, gl_ids) = (run_ids.clone(), run_ids.clone());
    let r = repo.clone();
    routed(
        app,
        repo,
        ForgeCalls::new()
            .gitlab(move |_, id, http| gitlab_write::rerun_with(http, id, &gl_ids))
            .api(move |http, token, id| gh_pr::rerun_with(http, token, id, &ids))
            .gh(move || {
            let id = repo_id(&r)?;
            let gh = Gh::find();
            for run in gh_pr::each_run_once(&run_ids) {
                gh.run(&r, &rerun_args(&id, run), None)?;
            }
            Ok(())
        }),
    )
    .await
}

#[cfg(test)]
#[path = "pr_tests.rs"]
mod tests;
