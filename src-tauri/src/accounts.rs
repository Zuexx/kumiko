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
    let account = Account { service: AccountService::Ado, org: org.clone(), id, name, email, expires, missing: false };
    for old in accounts.iter().filter(|a| a.org != org && same_ado_org_even_if_stored_unnormalized(a, &org)) {
        let _ = s.delete(&ado_key(&old.org));
    }
    accounts.retain(|a| !same_ado_org_even_if_stored_unnormalized(a, &org));
    accounts.push(account.clone());
    write_file(dir, &accounts)?;
    Ok(account)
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
pub async fn account_remove<R: tauri::Runtime>(app: tauri::AppHandle<R>, org: String) -> Result<(), String> {
    let dir = data_dir(&app)?;
    blocking(move || remove(&dir, &Keyring, &org)).await
}
