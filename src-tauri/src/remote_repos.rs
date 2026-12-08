use crate::accounts::{self, Keyring, Secrets};
use crate::ado::{org_url, parse_ado_remote};
use crate::ado_http::{call, Http, Reqwest as AdoReqwest};
use crate::commands::blocking;
use crate::gh_accounts::{active_cred, mark_invalid, mark_valid, GhCli, RealGhCli};
use crate::github::parse_remote;
use crate::github_http::{get_json, GhHttp, Reqwest};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Serialize, Debug, Clone, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRepo {
    pub service: RemoteService,
    pub key: String,
    pub owner: String,
    pub name: String,
    pub project: Option<String>,
    pub group: RepoGroup,
    pub private: bool,
    pub description: Option<String>,
    pub language: Option<String>,
    pub pushed_at: Option<String>,
    pub clone_url: String,
    pub local_path: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RemoteService {
    Github,
    Ado,
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RepoGroup {
    Mine,
    Org,
    Collab,
    Ado,
}

#[derive(Serialize, Debug, Clone, PartialEq, specta::Type)]
pub struct OrgError {
    pub org: String,
    pub code: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteList {
    pub repos: Vec<RemoteRepo>,
    pub errors: Vec<OrgError>,
    pub login: Option<String>,
}

pub fn remote_key(url: &str) -> Option<String> {
    if let Some(a) = parse_ado_remote(url) {
        return Some(format!("ado/{}/{}/{}", a.org, a.project, a.repo).to_lowercase());
    }
    let id = parse_remote(url)?;
    if id.host != "github.com" {
        return None;
    }
    Some(format!("github.com/{}/{}", id.owner, id.name).to_lowercase())
}

fn opt(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(String::from)
}

pub fn parse_gh_repos(v: &Value, me: &str) -> Vec<RemoteRepo> {
    let Some(items) = v.as_array() else { return vec![] };
    items
        .iter()
        .filter_map(|r| {
            let name = opt(r, "name")?;
            let owner = r.get("owner")?;
            let login = opt(owner, "login")?;
            let group = if login.eq_ignore_ascii_case(me) {
                RepoGroup::Mine
            } else if owner.get("type").and_then(Value::as_str) == Some("Organization") {
                RepoGroup::Org
            } else {
                RepoGroup::Collab
            };
            let clone_url = opt(r, "clone_url")?;
            Some(RemoteRepo {
                service: RemoteService::Github,
                key: format!("github.com/{login}/{name}").to_lowercase(),
                owner: login,
                name,
                project: None,
                group,
                private: r.get("private").and_then(Value::as_bool).unwrap_or(false),
                description: opt(r, "description"),
                language: opt(r, "language"),
                pushed_at: opt(r, "pushed_at"),
                clone_url,
                local_path: None,
            })
        })
        .collect()
}

const MAX_PAGES_IN_CASE_THE_SERVER_KEEPS_SENDING_NEXT: usize = 100;

pub fn list_github(http: &dyn GhHttp, token: &str, me: &str) -> Result<Vec<RemoteRepo>, String> {
    let mut url = Some(
        "https://api.github.com/user/repos?affiliation=owner,collaborator,organization_member&sort=pushed&per_page=100"
            .to_string(),
    );
    let mut out = vec![];
    for _ in 0..MAX_PAGES_IN_CASE_THE_SERVER_KEEPS_SENDING_NEXT {
        let Some(u) = url.take() else { break };
        let (v, next) = get_json(http, &u, token)?;
        out.extend(parse_gh_repos(&v, me));
        url = next;
    }
    Ok(out)
}

pub fn parse_ado_repos(v: &Value, org: &str) -> Vec<RemoteRepo> {
    let Some(items) = v.get("value").and_then(Value::as_array) else { return vec![] };
    items
        .iter()
        .filter(|r| !r.get("isDisabled").and_then(Value::as_bool).unwrap_or(false))
        .filter_map(|r| {
            let name = opt(r, "name")?;
            let project = r.get("project").and_then(|p| opt(p, "name"))?;
            let clone_url = opt(r, "remoteUrl")?;
            let key = remote_key(&clone_url)
                .unwrap_or_else(|| format!("ado/{org}/{project}/{name}").to_lowercase());
            Some(RemoteRepo {
                service: RemoteService::Ado,
                key,
                owner: org.to_string(),
                name,
                project: Some(project),
                group: RepoGroup::Ado,
                private: true,
                description: None,
                language: None,
                pushed_at: None,
                clone_url,
                local_path: None,
            })
        })
        .collect()
}

pub type MakeHttpForToken<'a> = dyn Fn(&str) -> Result<Box<dyn Http>, String> + 'a;

pub fn list_ado_orgs(
    orgs: &[String],
    mk: &MakeHttpForToken<'_>,
) -> (Vec<RemoteRepo>, Vec<OrgError>) {
    let (mut repos, mut errors) = (vec![], vec![]);
    for org in orgs {
        let r = mk(org).and_then(|http| call(http.as_ref(), "GET", &org_url(org, "git/repositories"), None));
        match r {
            Ok(v) => repos.extend(parse_ado_repos(&v, org)),
            Err(code) => errors.push(OrgError { org: org.clone(), code }),
        }
    }
    (repos, errors)
}

fn collect_repos(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "node_modules" || !e.path().is_dir() {
            continue;
        }
        let p = e.path();
        if p.join(".git").exists() {
            out.push(p);
        } else if depth < 3 {
            collect_repos(&p, depth + 1, out);
        }
    }
}

pub fn find_local(candidates: &[String], clone_root: &Path) -> HashMap<String, String> {
    let mut dirs: Vec<PathBuf> = candidates.iter().map(PathBuf::from).collect();
    collect_repos(clone_root, 1, &mut dirs);
    let mut map = HashMap::new();
    for d in dirs {
        let Ok(repo) = git2::Repository::open(&d) else { continue };
        let Ok(names) = repo.remotes() else { continue };
        for n in names.iter().flatten().flatten() {
            let Ok(r) = repo.find_remote(n) else { continue };
            if let Some(k) = r.url().ok().and_then(remote_key) {
                map.entry(k).or_insert_with(|| d.to_string_lossy().to_string());
            }
        }
    }
    map
}

fn default_root() -> PathBuf {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).unwrap_or_default();
    PathBuf::from(home).join("Documents").join("GitHub")
}

pub(crate) fn list_github_active(
    dir: &Path,
    s: &dyn Secrets,
    cli: &dyn GhCli,
    http: &dyn GhHttp,
) -> Result<(Vec<RemoteRepo>, String), String> {
    let cred = active_cred(dir, s, cli)?.ok_or("GH_NO_ACCOUNT")?;
    match list_github(http, &cred.token, &cred.user) {
        Err(e) => {
            if e == "GH_AUTH_EXPIRED" {
                mark_invalid(dir, &cred.user);
            }
            Err(e)
        }
        Ok(r) => {
            mark_valid(dir, &cred.user);
            Ok((r, cred.user))
        }
    }
}

#[tauri::command]
#[specta::specta]
pub async fn remote_repos<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    service: RemoteService,
    candidates: Vec<String>,
    clone_root: String,
) -> Result<RemoteList, String> {
    let dir = accounts::data_dir(&app)?;
    blocking(move || {
        let (mut repos, errors, login) = if service == RemoteService::Github {
            let (repos, login) = list_github_active(&dir, &Keyring, &RealGhCli, &Reqwest)?;
            (repos, vec![], Some(login))
        } else {
            let orgs: Vec<String> = accounts::list(&dir, &Keyring)?.into_iter().map(|a| a.org).collect();
            let mk = |org: &str| -> Result<Box<dyn Http>, String> {
                let t = accounts::token_for(&dir, &Keyring, org)?;
                Ok(Box::new(AdoReqwest::new(t)))
            };
            let (r, e) = list_ado_orgs(&orgs, &mk);
            (r, e, None)
        };
        let root = if clone_root.trim().is_empty() { default_root() } else { PathBuf::from(&clone_root) };
        let local = find_local(&candidates, &root);
        for r in &mut repos {
            r.local_path = local.get(&r.key).cloned();
        }
        Ok(RemoteList { repos, errors, login })
    })
    .await
}
