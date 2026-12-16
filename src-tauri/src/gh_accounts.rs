use crate::accounts::{self, Keyring, Secrets};
use crate::commands::blocking;
use crate::gh::{Gh, GH_MISSING};
use crate::git_auth::{Cred, CredSource};
use crate::github_http::{self as http, GhHttp};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const FILE: &str = "github-accounts.json";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GhAccount {
    pub login: String,
    pub avatar: String,
    pub source: AccountSource,
    #[serde(default)]
    pub invalid: bool,
    #[serde(default, skip_deserializing)]
    pub gh_gone: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum AccountSource {
    Kumiko,
    Gh,
}

#[derive(Serialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GhState {
    pub active: Option<String>,
    pub accounts: Vec<GhAccount>,
    pub gh_logins: Vec<String>,
}

#[derive(Default, Deserialize)]
struct Store {
    active: Option<String>,
    #[serde(default)]
    accounts: Vec<GhAccount>,
}

pub trait GhCli: Send + Sync {
    fn logins(&self) -> Result<Vec<String>, String>;
    fn token(&self, login: &str) -> Result<Option<String>, String>;
}

pub struct RealGhCli;

impl GhCli for RealGhCli {
    fn logins(&self) -> Result<Vec<String>, String> {
        let gh = Gh::find();
        let args = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        match gh.run(".", &args(&["auth", "status", "--json", "hosts"]), None) {
            Ok(out) => Ok(parse_status_json(&out)),
            Err(e) if e == GH_MISSING => Ok(vec![]),
            Err(_) => match gh.run_ignoring_exit_code(&args(&["auth", "status"])) {
                Ok(out) => Ok(parse_status_text(&out)),
                Err(e) if e == GH_MISSING => Ok(vec![]),
                Err(e) => Err(e),
            },
        }
    }

    fn token(&self, login: &str) -> Result<Option<String>, String> {
        let args: Vec<String> = ["auth", "token", "--hostname", "github.com", "--user", login]
            .iter()
            .map(|s| s.to_string())
            .collect();
        Ok(Gh::find().run(".", &args, None).ok().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()))
    }
}

pub fn parse_status_json(s: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(s) else { return vec![] };
    v.pointer("/hosts/github.com")
        .and_then(|h| h.as_array())
        .map(|a| a.iter().filter_map(|x| x.get("login")?.as_str().map(String::from)).collect())
        .unwrap_or_default()
}

pub fn parse_status_text(s: &str) -> Vec<String> {
    let mut out = vec![];
    for line in s.lines() {
        if let Some((_, rest)) = line.split_once("Logged in to github.com account ")
            && let Some(l) = rest.split_whitespace().next() {
            out.push(l.to_string());
        }
    }
    out
}

fn secret_key(login: &str) -> String {
    format!("gh:{}", login.to_ascii_lowercase())
}

fn read_store(dir: &Path) -> Result<Store, String> {
    match std::fs::read_to_string(dir.join(FILE)) {
        Ok(t) => serde_json::from_str(&t).map_err(|_| tr!("github-accounts.json 格式不正確", "github-accounts.json is malformed").to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Store::default()),
        Err(e) => Err(e.to_string()),
    }
}

fn lock_whole_read_modify_write() -> std::sync::MutexGuard<'static, ()> {
    static L: Mutex<()> = Mutex::new(());
    L.lock().unwrap_or_else(|e| e.into_inner())
}

fn write_store_atomically(dir: &Path, st: &Store) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let accounts: Vec<_> = st
        .accounts
        .iter()
        .map(|a| serde_json::json!({ "login": a.login, "avatar": a.avatar, "source": a.source, "invalid": a.invalid }))
        .collect();
    let text = serde_json::to_string_pretty(&serde_json::json!({ "active": st.active, "accounts": accounts }))
        .map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{FILE}.tmp"));
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(FILE)).map_err(|e| e.to_string())
}

fn same(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

pub fn state(dir: &Path, s: &dyn Secrets, cli: &dyn GhCli) -> Result<GhState, String> {
    let st = read_store(dir)?;
    let mut accounts = st.accounts;
    for a in &mut accounts {
        if a.source == AccountSource::Gh {
            a.gh_gone = !matches!(cli.token(&a.login), Ok(Some(_)));
        } else if !matches!(s.get(&secret_key(&a.login)), Ok(Some(_))) {
            a.invalid = true;
        }
    }
    let gh_logins = cli
        .logins()
        .unwrap_or_default()
        .into_iter()
        .filter(|l| !accounts.iter().any(|a| same(&a.login, l)))
        .collect();
    Ok(GhState { active: st.active, accounts, gh_logins })
}

pub fn add_token(dir: &Path, s: &dyn Secrets, h: &dyn GhHttp, token: &str, source: AccountSource) -> Result<GhAccount, String> {
    let user = http::me(h, token)?;
    let _g = lock_whole_read_modify_write();
    let mut st = read_store(dir)?;
    let existing = st.accounts.iter().position(|a| same(&a.login, &user.login));
    if source == AccountSource::Gh
        && let Some(i) = existing
        && st.accounts[i].source == AccountSource::Kumiko {
        return Ok(st.accounts[i].clone());
    }
    if source == AccountSource::Kumiko {
        s.set(&secret_key(&user.login), token)?;
    }
    let account = GhAccount {
        login: user.login.clone(),
        avatar: user.avatar,
        source,
        invalid: false,
        gh_gone: false,
    };
    match existing {
        Some(i) => st.accounts[i] = account.clone(),
        None => st.accounts.push(account.clone()),
    }
    if st.active.is_none() {
        st.active = Some(user.login);
    }
    write_store_atomically(dir, &st)?;
    Ok(account)
}

pub fn adopt(dir: &Path, s: &dyn Secrets, h: &dyn GhHttp, cli: &dyn GhCli, login: &str) -> Result<GhAccount, String> {
    let token = cli.token(login)?.ok_or_else(|| unavailable(login))?;
    add_token(dir, s, h, &token, AccountSource::Gh)
}

pub fn use_account(dir: &Path, login: &str) -> Result<(), String> {
    let _g = lock_whole_read_modify_write();
    let mut st = read_store(dir)?;
    let a = st.accounts.iter().find(|a| same(&a.login, login)).ok_or(tr!("找不到這個帳號", "Account not found"))?;
    st.active = Some(a.login.clone());
    write_store_atomically(dir, &st)
}

pub fn remove(dir: &Path, s: &dyn Secrets, login: &str) -> Result<(), String> {
    let _g = lock_whole_read_modify_write();
    let mut st = read_store(dir)?;
    if let Some(a) = st.accounts.iter().find(|a| same(&a.login, login))
        && a.source == AccountSource::Kumiko {
        s.delete(&secret_key(&a.login))?;
    }
    st.accounts.retain(|a| !same(&a.login, login));
    if st.active.as_deref().is_some_and(|x| same(x, login)) {
        st.active = st.accounts.first().map(|a| a.login.clone());
    }
    write_store_atomically(dir, &st)
}

fn unavailable(login: &str) -> String {
    format!("GH_TOKEN_UNAVAILABLE:{login}")
}

pub fn active_cred(dir: &Path, s: &dyn Secrets, cli: &dyn GhCli) -> Result<Option<Cred>, String> {
    let Ok(st) = read_store(dir) else { return Ok(None) };
    let Some(active) = st.active else { return Ok(None) };
    let Some(a) = st.accounts.iter().find(|a| same(&a.login, &active)) else { return Ok(None) };
    let token = if a.source == AccountSource::Gh {
        cli.token(&a.login).ok().flatten().ok_or_else(|| unavailable(&a.login))?
    } else {
        s.get(&secret_key(&a.login))?.ok_or("GH_AUTH_EXPIRED")?
    };
    Ok(Some(Cred { user: a.login.clone(), token }))
}

pub fn active_login(dir: &Path) -> Option<String> {
    let st = read_store(dir).ok()?;
    let active = st.active?;
    st.accounts.iter().find(|a| same(&a.login, &active)).map(|a| a.login.clone())
}

fn set_invalid(dir: &Path, login: &str, invalid: bool) {
    let _g = lock_whole_read_modify_write();
    let Ok(mut st) = read_store(dir) else { return };
    if let Some(a) = st.accounts.iter_mut().find(|a| same(&a.login, login))
        && a.invalid != invalid {
        a.invalid = invalid;
        let _ = write_store_atomically(dir, &st);
    }
}

pub fn mark_invalid(dir: &Path, login: &str) {
    set_invalid(dir, login, true);
}

pub fn mark_valid(dir: &Path, login: &str) {
    set_invalid(dir, login, false);
}

pub(crate) struct Creds<'a> {
    pub dir: &'a Path,
    pub s: &'a dyn Secrets,
    pub cli: &'a dyn GhCli,
}

impl CredSource for Creds<'_> {
    fn github(&self) -> Option<Result<Cred, String>> {
        active_cred(self.dir, self.s, self.cli).transpose()
    }
    fn ado(&self, org: &str) -> Option<Cred> {
        accounts::token_for(self.dir, self.s, org).ok().map(|token| Cred { user: org.to_string(), token })
    }
    fn gitlab_hosts(&self) -> Vec<crate::gitlab::GlHost> {
        accounts::gitlab_hosts(self.dir)
    }
    fn gitlab(&self, host: &str) -> Option<Cred> {
        accounts::gitlab_account(self.dir, self.s, host).ok().map(|(a, token)| Cred { user: a.username, token })
    }
}

pub struct AppCreds {
    pub dir: PathBuf,
}

impl CredSource for AppCreds {
    fn github(&self) -> Option<Result<Cred, String>> {
        Creds { dir: &self.dir, s: &Keyring, cli: &RealGhCli }.github()
    }
    fn ado(&self, org: &str) -> Option<Cred> {
        Creds { dir: &self.dir, s: &Keyring, cli: &RealGhCli }.ado(org)
    }
    fn gitlab_hosts(&self) -> Vec<crate::gitlab::GlHost> {
        accounts::gitlab_hosts(&self.dir)
    }
    fn gitlab(&self, host: &str) -> Option<Cred> {
        Creds { dir: &self.dir, s: &Keyring, cli: &RealGhCli }.gitlab(host)
    }
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LoginCode {
    pub flow: String,
    pub user_code: String,
    pub verification_uri: String,
    #[specta(type = specta_typescript::Number)]
    pub expires_in: u64,
}

type Flows = Mutex<HashMap<String, (http::DeviceCode, Arc<AtomicBool>)>>;

fn flows() -> &'static Flows {
    static F: OnceLock<Flows> = OnceLock::new();
    F.get_or_init(Default::default)
}

#[tauri::command]
#[specta::specta]
pub async fn gh_accounts<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<GhState, String> {
    let dir = accounts::data_dir(&app)?;
    blocking(move || state(&dir, &Keyring, &RealGhCli)).await
}

#[tauri::command]
#[specta::specta]
pub async fn gh_login_start() -> Result<LoginCode, String> {
    blocking(|| {
        let code = http::device_start(&http::Reqwest)?;
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let flow = format!("{nanos:x}");
        let out = LoginCode {
            flow: flow.clone(),
            user_code: code.user_code.clone(),
            verification_uri: code.verification_uri.clone(),
            expires_in: code.expires_in,
        };
        flows().lock().map_err(|_| tr!("內部錯誤", "Internal error"))?.insert(flow, (code, Arc::new(AtomicBool::new(false))));
        Ok(out)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn gh_login_wait<R: tauri::Runtime>(app: tauri::AppHandle<R>, flow: String) -> Result<GhAccount, String> {
    let dir = accounts::data_dir(&app)?;
    blocking(move || {
        let (code, cancel) = flows()
            .lock()
            .map_err(|_| tr!("內部錯誤", "Internal error"))?
            .get(&flow)
            .cloned()
            .ok_or(tr!("登入流程已結束", "The sign-in flow has ended"))?;
        let started = Instant::now();
        let sleep = |secs: u64| {
            let end = Instant::now() + Duration::from_secs(secs);
            while Instant::now() < end && !cancel.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(200));
            }
        };
        let result = http::wait_token(
            &http::Reqwest,
            &code,
            &sleep,
            &|| cancel.load(Ordering::SeqCst),
            &|| started.elapsed().as_secs(),
        );
        if let Ok(mut f) = flows().lock() {
            f.remove(&flow);
        }
        add_token(&dir, &Keyring, &http::Reqwest, &result?, AccountSource::Kumiko)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub fn gh_login_cancel(flow: String) {
    if let Ok(mut f) = flows().lock()
        && let Some((_, c)) = f.remove(&flow) {
        c.store(true, Ordering::SeqCst);
    }
}

#[tauri::command]
#[specta::specta]
pub async fn gh_adopt<R: tauri::Runtime>(app: tauri::AppHandle<R>, login: String) -> Result<GhAccount, String> {
    let dir = accounts::data_dir(&app)?;
    blocking(move || adopt(&dir, &Keyring, &http::Reqwest, &RealGhCli, &login)).await
}

#[tauri::command]
#[specta::specta]
pub async fn gh_account_use<R: tauri::Runtime>(app: tauri::AppHandle<R>, login: String) -> Result<(), String> {
    let dir = accounts::data_dir(&app)?;
    blocking(move || use_account(&dir, &login)).await
}

#[tauri::command]
#[specta::specta]
pub async fn gh_account_remove<R: tauri::Runtime>(app: tauri::AppHandle<R>, login: String) -> Result<(), String> {
    let dir = accounts::data_dir(&app)?;
    blocking(move || remove(&dir, &Keyring, &login)).await
}
