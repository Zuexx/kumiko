//! Azure DevOps 帳號：清單存 app 資料目錄的 accounts.json（不含權杖），權杖存系統鑰匙圈。

use crate::ado::{org_url, parse_connection};
use crate::ado_http::{call, Http, Reqwest};
use crate::commands::blocking;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::Manager;

const SERVICE: &str = "dev.zuexx.kumiko";
const FILE: &str = "accounts.json";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// 目前只有 "ado"
    pub service: String,
    pub org: String,
    pub id: String,
    pub name: String,
    pub email: String,
    /// 權杖到期日 YYYY-MM-DD
    pub expires: Option<String>,
    /// 鑰匙圈沒有權杖；只給前端看，不寫回檔案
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

/// 使用者填的組織轉成組織名稱：接受 `org`、`org/`、`dev.azure.com/org/...`、
/// `https://user@dev.azure.com/org/...`、`org.visualstudio.com`；小寫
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

/// 比對用：舊版可能存成 `org/` 之類，一律轉過再比
fn same_org(stored: &str, org: &str) -> bool {
    normalize_org(stored).is_some_and(|o| o == org)
}

fn secret_key(org: &str) -> String {
    format!("ado:{}", org.to_ascii_lowercase())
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

/// 讀帳號清單；鑰匙圈沒有權杖（或讀取被拒）的帳號標 `missing`
pub fn list(dir: &Path, s: &dyn Secrets) -> Result<Vec<Account>, String> {
    let mut accounts = read_file(dir)?;
    for a in &mut accounts {
        a.missing = !matches!(s.get(&secret_key(&a.org)), Ok(Some(_)));
    }
    Ok(accounts)
}

/// 先用權杖呼叫 connectionData 驗證，成功才存權杖與帳號；同組織覆蓋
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
    s.set(&secret_key(&org), token)?;
    let account = Account { service: "ado".into(), org: org.clone(), id, name, email, expires, missing: false };
    // 同組織的舊帳號（包括舊版存成 `org/` 的）換掉，舊權杖也清掉
    for old in accounts.iter().filter(|a| a.org != org && same_org(&a.org, &org)) {
        let _ = s.delete(&secret_key(&old.org));
    }
    accounts.retain(|a| !same_org(&a.org, &org));
    accounts.push(account.clone());
    write_file(dir, &accounts)?;
    Ok(account)
}

pub fn remove(dir: &Path, s: &dyn Secrets, org: &str) -> Result<(), String> {
    let raw = org.trim().to_ascii_lowercase();
    let norm = normalize_org(org);
    let hit = |a: &Account| a.org == raw || norm.as_deref().is_some_and(|n| same_org(&a.org, n));
    let mut accounts = read_file(dir)?;
    s.delete(&secret_key(&raw))?;
    for a in accounts.iter().filter(|a| hit(a)) {
        s.delete(&secret_key(&a.org))?;
    }
    accounts.retain(|a| !hit(a));
    write_file(dir, &accounts)
}

/// 取出組織的權杖；沒帳號或沒權杖都是 `ADO_NO_ACCOUNT`
pub fn token_for(dir: &Path, s: &dyn Secrets, org: &str) -> Result<String, String> {
    // 權杖用帳號實際存的名稱當鑰匙（舊版可能是 `org/`）
    let Some(account) = account_for(dir, org) else {
        return Err("ADO_NO_ACCOUNT".into());
    };
    match s.get(&secret_key(&account.org)) {
        Ok(Some(t)) => Ok(t),
        _ => Err("ADO_NO_ACCOUNT".into()),
    }
}

pub fn account_for(dir: &Path, org: &str) -> Option<Account> {
    let org = normalize_org(org)?;
    read_file(dir).ok()?.into_iter().find(|a| same_org(&a.org, &org))
}

pub(crate) fn data_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn accounts_list<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<Vec<Account>, String> {
    let dir = data_dir(&app)?;
    blocking(move || list(&dir, &Keyring)).await
}

#[tauri::command]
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
pub async fn account_remove<R: tauri::Runtime>(app: tauri::AppHandle<R>, org: String) -> Result<(), String> {
    let dir = data_dir(&app)?;
    blocking(move || remove(&dir, &Keyring, &org)).await
}
