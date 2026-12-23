use crate::ado::{org_url, parse_connection};
use crate::ado_http::{call, Http, Reqwest};
use crate::commands::blocking;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::Manager;

const SERVICE: &str = "dev.zuexx.kumiko";
const FILE: &str = "accounts.json";

str_enum!(AccountService { Ado = "ado", Gitlab = "gitlab" });

#[derive(Serialize, Deserialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub service: AccountService,
    pub org: String,
    pub id: String,
    pub name: String,
    pub email: String,
    pub expires: Option<String>,
    #[serde(default)]
    pub missing: bool,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub aliases: Vec<String>,
    #[serde(default)]
    pub invalid: bool,
}

pub(crate) trait Secrets: Send + Sync {
    fn get(&self, key: &str) -> Result<Option<String>, String>;
    fn set(&self, key: &str, v: &str) -> Result<(), String>;
    fn delete(&self, key: &str) -> Result<(), String>;
}

pub(crate) struct Keyring;

impl Keyring {
    fn entry(key: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, key).map_err(|_| "KEYRING".to_string())
    }
}

impl Secrets for Keyring {
    fn get(&self, key: &str) -> Result<Option<String>, String> {
        match Self::entry(key)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err("KEYRING".into()),
        }
    }
    fn set(&self, key: &str, v: &str) -> Result<(), String> {
        Self::entry(key)?.set_password(v).map_err(|_| "KEYRING".to_string())
    }
    fn delete(&self, key: &str) -> Result<(), String> {
        match Self::entry(key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("KEYRING".into()),
        }
    }
}

pub fn normalize_org(input: &str) -> Option<String> {
    let s = input.trim();
    let s = ["https://", "http://"].iter().find_map(|p| s.get(..p.len()).filter(|h| h.eq_ignore_ascii_case(p)).map(|_| &s[p.len()..])).unwrap_or(s);
    let mut segs = s.split('/').filter(|x| !x.is_empty());
    let first = segs.next()?;
    let host = first.rsplit_once('@').map_or(first, |(_, h)| h).to_ascii_lowercase();
    let org = if host == "dev.azure.com" {
        segs.next()?.to_ascii_lowercase()
    } else if let Some(o) = host.strip_suffix(".visualstudio.com") {
        o.to_string()
    } else {
        first.to_ascii_lowercase()
    };
    let ok = !org.is_empty() && org.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.');
    ok.then_some(org)
}

fn same_ado_org_even_if_stored_unnormalized(a: &Account, org: &str) -> bool {
    a.service == AccountService::Ado && normalize_org(&a.org).is_some_and(|o| o == org)
}

pub(crate) fn secret_key(service: AccountService, org: &str) -> String {
    format!("{}:{}", service.as_str(), org.to_ascii_lowercase())
}

fn ado_key(org: &str) -> String {
    secret_key(AccountService::Ado, org)
}

fn read_file(dir: &Path) -> Result<Vec<Account>, String> {
    match std::fs::read_to_string(dir.join(FILE)) {
        Ok(t) => serde_json::from_str(&t).map_err(|_| tr!("accounts.json 格式不正確", "accounts.json is malformed").to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e.to_string()),
    }
}

fn write_file(dir: &Path, list: &[Account]) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let clean: Vec<Account> = list.iter().cloned().map(|a| Account { missing: false, ..a }).collect();
    let text = serde_json::to_string_pretty(&clean).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(FILE), text).map_err(|e| e.to_string())
}

pub fn list(dir: &Path, s: &dyn Secrets) -> Result<Vec<Account>, String> {
    let mut accounts = read_file(dir)?;
    for a in &mut accounts {
        a.missing = !matches!(s.get(&secret_key(a.service, &a.org)), Ok(Some(_)));
    }
    Ok(accounts)
}

pub fn connect(
    dir: &Path,
    s: &dyn Secrets,
    http: &dyn Http,
    org: &str,
    token: &str,
    expires: Option<String>,
) -> Result<Account, String> {
    let org = normalize_org(org).ok_or(tr!("組織名稱不正確，請填 dev.azure.com/ 後面那一段", "Invalid organization; use the part after dev.azure.com/"))?;
    let data = call(http, "GET", &org_url(&org, "connectionData?api-version=7.1-preview.1"), None)?;
    let (id, name, email) = parse_connection(&data).ok_or(tr!("無法讀取帳號資料", "Can't read account details"))?;
    let mut accounts = read_file(dir)?;
    s.set(&ado_key(&org), token)?;
    let account = Account { service: AccountService::Ado, org: org.clone(), id, name, email, expires, missing: false, username: String::new(), aliases: vec![], invalid: false };
    for old in accounts.iter().filter(|a| a.org != org && same_ado_org_even_if_stored_unnormalized(a, &org)) {
        let _ = s.delete(&ado_key(&old.org));
    }
    accounts.retain(|a| !same_ado_org_even_if_stored_unnormalized(a, &org));
    accounts.push(account.clone());
    write_file(dir, &accounts)?;
    Ok(account)
}

pub fn remove_service(dir: &Path, s: &dyn Secrets, service: AccountService, org: &str) -> Result<(), String> {
    match service {
        AccountService::Ado => remove(dir, s, org),
        AccountService::Gitlab => gitlab_remove(dir, s, org),
    }
}

pub fn remove(dir: &Path, s: &dyn Secrets, org: &str) -> Result<(), String> {
    let raw = org.trim().to_ascii_lowercase();
    let norm = normalize_org(org);
    let hit = |a: &Account| a.service == AccountService::Ado && (a.org == raw || norm.as_deref().is_some_and(|n| same_ado_org_even_if_stored_unnormalized(a, n)));
    let mut accounts = read_file(dir)?;
    s.delete(&ado_key(&raw))?;
    for a in accounts.iter().filter(|a| hit(a)) {
        s.delete(&ado_key(&a.org))?;
    }
    accounts.retain(|a| !hit(a));
    write_file(dir, &accounts)
}

pub fn token_for(dir: &Path, s: &dyn Secrets, org: &str) -> Result<String, String> {
    let Some(account) = account_for(dir, org) else {
        return Err("ADO_NO_ACCOUNT".into());
    };
    match s.get(&ado_key(&account.org)) {
        Ok(Some(t)) => Ok(t),
        _ => Err("ADO_NO_ACCOUNT".into()),
    }
}

pub fn account_for(dir: &Path, org: &str) -> Option<Account> {
    let org = normalize_org(org)?;
    read_file(dir).ok()?.into_iter().find(|a| same_ado_org_even_if_stored_unnormalized(a, &org))
}

pub(crate) fn data_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn accounts_list<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<Vec<Account>, String> {
    let dir = data_dir(&app)?;
    blocking(move || list(&dir, &Keyring)).await
}

#[tauri::command]
#[specta::specta]
pub async fn account_connect<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    org: String,
    token: String,
    expires: Option<String>,
) -> Result<Account, String> {
    let dir = data_dir(&app)?;
    blocking(move || connect(&dir, &Keyring, &Reqwest::new(token.clone()), &org, &token, expires)).await
}

#[tauri::command]
#[specta::specta]
pub async fn account_remove<R: tauri::Runtime>(app: tauri::AppHandle<R>, service: AccountService, org: String) -> Result<(), String> {
    let dir = data_dir(&app)?;
    blocking(move || remove_service(&dir, &Keyring, service, &org)).await
}

#[tauri::command]
#[specta::specta]
pub async fn gitlab_connect<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    host: String,
    token: String,
    aliases: Vec<String>,
    replace: bool,
) -> Result<Account, String> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let http = crate::gitlab_http::Reqwest::new(token.clone());
        gitlab_connect_with(&dir, &Keyring, &http, &host, &token, &aliases, replace)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn gitlab_set_aliases<R: tauri::Runtime>(app: tauri::AppHandle<R>, host: String, aliases: Vec<String>) -> Result<Account, String> {
    let dir = data_dir(&app)?;
    blocking(move || gitlab_set_aliases_with(&dir, &host, &aliases)).await
}

pub fn normalize_gitlab_host(input: &str) -> Option<String> {
    let origin = crate::gitlab::origin_of(input)?;
    let name = crate::gitlab::host_name(&origin);
    let local = matches!(name.as_str(), "localhost" | "127.0.0.1");
    let https = origin.starts_with("https://");
    let auth = crate::gitlab::authority(&origin);
    let port_ok = auth.rsplit_once(':').is_none_or(|(_, p)| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()));
    let name_ok = !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.');
    if !((https || local) && port_ok && name_ok) {
        return None;
    }
    let segs: Vec<&str> = crate::gitlab::url_path(input).trim_end_matches('/').split('/').skip(1).take_while(|s| *s != "-").collect();
    let seg_ok = |s: &&str| !s.is_empty() && *s != "." && *s != ".." && s.chars().all(|c| c.is_ascii_alphanumeric() || "._~-".contains(c));
    segs.iter().all(seg_ok).then(|| segs.iter().fold(origin, |acc, s| format!("{acc}/{s}")))
}

fn gitlab_candidates(host: &str) -> Vec<String> {
    let origin = crate::gitlab::origin_of(host).unwrap_or_else(|| host.to_string());
    let mut out = vec![origin];
    for s in crate::gitlab::url_path(host).split('/').skip(1).filter(|s| !s.is_empty()) {
        let next = format!("{}/{s}", out[out.len() - 1]);
        out.push(next);
    }
    out.reverse();
    out
}

fn find_gitlab(http: &dyn crate::gitlab_http::GlHttp, host: &str) -> Result<(String, serde_json::Value), String> {
    use crate::gitlab_http::{get, GL_NOT_FOUND, GL_NOT_GITLAB};
    for base in gitlab_candidates(host) {
        match get(http, &format!("{}/user", crate::gitlab::api_base(&base))) {
            Ok(user) if !str_of(&user, "username").is_empty() => return Ok((base, user)),
            Ok(_) => continue,
            Err(e) if e == GL_NOT_FOUND || e == GL_NOT_GITLAB => continue,
            Err(e) => return Err(e),
        }
    }
    Err(GL_NOT_GITLAB.into())
}

pub fn normalize_aliases(host: &str, aliases: &[String]) -> Result<Vec<String>, String> {
    let own = crate::gitlab::host_name(host);
    let mut out: Vec<String> = Vec::new();
    for a in aliases {
        let a = a.trim().to_ascii_lowercase();
        let a = a.rsplit_once('@').map_or(a.as_str(), |(_, h)| h).to_string();
        if a.is_empty() || a == own || out.contains(&a) {
            continue;
        }
        if !a.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.' || c == '_') {
            return Err(trf!("「{}」不是主機名稱", "\"{}\" isn't a host name", a));
        }
        out.push(a);
    }
    Ok(out)
}

fn gitlab_key(host: &str) -> String {
    secret_key(AccountService::Gitlab, host)
}

fn is_gitlab_host(a: &Account, host: &str) -> bool {
    a.service == AccountService::Gitlab && a.org.eq_ignore_ascii_case(host)
}

fn gitlab_host_or_err(host: &str) -> Result<String, String> {
    normalize_gitlab_host(host).ok_or_else(|| tr!("主機網址要用 https:// 開頭，例如 https://gitlab.example.com", "The host URL must start with https://, e.g. https://gitlab.example.com").to_string())
}

fn str_of(v: &serde_json::Value, k: &str) -> String {
    match &v[k] {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}

pub fn gitlab_connect_with(
    dir: &Path,
    s: &dyn Secrets,
    http: &dyn crate::gitlab_http::GlHttp,
    host: &str,
    token: &str,
    aliases: &[String],
    replace: bool,
) -> Result<Account, String> {
    use crate::gitlab_http::{get, GL_SCOPE};
    let input = gitlab_host_or_err(host)?;
    let aliases = normalize_aliases(&input, aliases)?;
    let mut accounts = read_file(dir)?;
    let already = |accounts: &[Account], h: &str| !replace && accounts.iter().any(|a| is_gitlab_host(a, h));
    if already(&accounts, &input) {
        return Err("GL_ALREADY".into());
    }
    let (host, user) = find_gitlab(http, &input)?;
    if already(&accounts, &host) {
        return Err("GL_ALREADY".into());
    }
    let username = str_of(&user, "username");
    let api = crate::gitlab::api_base(&host);
    let pat = get(http, &format!("{api}/personal_access_tokens/self"))?;
    let has_api = pat["scopes"].as_array().is_some_and(|a| a.iter().any(|x| x.as_str() == Some("api")));
    if !has_api {
        return Err(GL_SCOPE.into());
    }
    let email = [str_of(&user, "email"), str_of(&user, "public_email"), str_of(&user, "commit_email")].into_iter().find(|e| !e.is_empty()).unwrap_or_default();
    let account = Account {
        service: AccountService::Gitlab,
        org: host.clone(),
        id: str_of(&user, "id"),
        name: str_of(&user, "name"),
        email,
        expires: pat["expires_at"].as_str().map(String::from),
        missing: false,
        username,
        aliases,
        invalid: false,
    };
    s.set(&gitlab_key(&host), token)?;
    accounts.retain(|a| !is_gitlab_host(a, &host));
    accounts.push(account.clone());
    write_file(dir, &accounts)?;
    Ok(account)
}

pub fn gitlab_set_aliases_with(dir: &Path, host: &str, aliases: &[String]) -> Result<Account, String> {
    let host = gitlab_host_or_err(host)?;
    let aliases = normalize_aliases(&host, aliases)?;
    let mut accounts = read_file(dir)?;
    let a = accounts.iter_mut().find(|a| is_gitlab_host(a, &host)).ok_or(crate::gitlab_http::GL_NO_ACCOUNT)?;
    a.aliases = aliases;
    let out = a.clone();
    write_file(dir, &accounts)?;
    Ok(out)
}

pub fn gitlab_remove(dir: &Path, s: &dyn Secrets, host: &str) -> Result<(), String> {
    let host = normalize_gitlab_host(host).unwrap_or_else(|| host.trim().to_ascii_lowercase());
    let mut accounts = read_file(dir)?;
    s.delete(&gitlab_key(&host))?;
    accounts.retain(|a| !is_gitlab_host(a, &host));
    write_file(dir, &accounts)
}

pub fn gitlab_hosts(dir: &Path) -> Vec<crate::gitlab::GlHost> {
    read_file(dir)
        .unwrap_or_default()
        .into_iter()
        .filter(|a| a.service == AccountService::Gitlab)
        .map(|a| {
            let mut names = vec![crate::gitlab::host_name(&a.org)];
            names.extend(a.aliases);
            crate::gitlab::GlHost { base: a.org, names }
        })
        .collect()
}

pub fn gitlab_account(dir: &Path, s: &dyn Secrets, host: &str) -> Result<(Account, String), String> {
    let no = || crate::gitlab_http::GL_NO_ACCOUNT.to_string();
    let a = read_file(dir).map_err(|_| no())?.into_iter().find(|a| is_gitlab_host(a, host)).ok_or_else(no)?;
    match s.get(&gitlab_key(&a.org)) {
        Ok(Some(t)) => Ok((a, t)),
        _ => Err(no()),
    }
}

fn lock_whole_read_modify_write() -> std::sync::MutexGuard<'static, ()> {
    static L: std::sync::Mutex<()> = std::sync::Mutex::new(());
    L.lock().unwrap_or_else(|e| e.into_inner())
}

fn set_gitlab_invalid(dir: &Path, host: &str, invalid: bool) {
    let _g = lock_whole_read_modify_write();
    let Ok(mut accounts) = read_file(dir) else { return };
    if let Some(a) = accounts.iter_mut().find(|a| is_gitlab_host(a, host))
        && a.invalid != invalid {
        a.invalid = invalid;
        let _ = write_file(dir, &accounts);
    }
}

struct MarksGitlabAccount {
    dir: PathBuf,
    host: String,
    known_invalid: std::sync::atomic::AtomicBool,
    inner: Box<dyn crate::gitlab_http::GlHttp>,
}

impl MarksGitlabAccount {
    fn token_rejected(&self, url: &str) -> bool {
        let user = format!("{}/user", crate::gitlab::api_base(&self.host));
        url == user || self.inner.send("GET", &user, None).is_ok_and(|r| r.status == 401)
    }

    fn observe(&self, url: &str, status: Option<u16>) {
        use std::sync::atomic::Ordering;
        let invalid = match status {
            Some(401) => self.token_rejected(url),
            Some(200..=299) => false,
            _ => return,
        };
        if self.known_invalid.swap(invalid, Ordering::SeqCst) != invalid {
            set_gitlab_invalid(&self.dir, &self.host, invalid);
        }
    }
}

impl crate::gitlab_http::GlHttp for MarksGitlabAccount {
    fn send(&self, method: &str, url: &str, body: Option<&serde_json::Value>) -> Result<crate::gitlab_http::GlRes, String> {
        let r = self.inner.send(method, url, body);
        self.observe(url, r.as_ref().ok().map(|r| r.status));
        r
    }

    fn image(&self, url: &str) -> Result<(String, Vec<u8>), String> {
        let r = self.inner.image(url);
        match &r {
            Ok(_) => self.observe(url, Some(200)),
            Err(e) if e == crate::gitlab_http::GL_AUTH => self.observe(url, Some(401)),
            Err(_) => {}
        }
        r
    }
}

pub fn gitlab_http(
    dir: &Path,
    s: &dyn Secrets,
    host: &str,
    mk: &dyn Fn(String) -> Box<dyn crate::gitlab_http::GlHttp>,
) -> Result<(Account, Box<dyn crate::gitlab_http::GlHttp>), String> {
    let (a, token) = gitlab_account(dir, s, host)?;
    let http = MarksGitlabAccount {
        dir: dir.to_path_buf(),
        host: a.org.clone(),
        known_invalid: std::sync::atomic::AtomicBool::new(a.invalid),
        inner: mk(token),
    };
    Ok((a, Box::new(http)))
}
