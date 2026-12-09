use crate::accounts::{self, Keyring};
use crate::commands::blocking;
use crate::gh_accounts::{self, RealGhCli};
use crate::github_http::{self as http, Reqwest};
use serde::Serialize;
use serde_json::Value;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;
use tauri_specta::Event;
use tauri_plugin_updater::{Update, UpdaterExt};

const REPO: &str = "Zuexx/kumiko";
const MANIFEST: &str = "latest.json";
const GITHUB_API_RETURNS_ASSET_BYTES: &str = "application/octet-stream";

#[derive(Debug, PartialEq)]
pub struct Picked {
    pub version: String,
    pub manifest_api_url: String,
    pub assets: Value,
}

fn api_url(a: &Value) -> Option<&str> {
    a.get("url")?.as_str()
}

pub fn pick_release(list: &Value, current: &str) -> Option<Picked> {
    let current = semver::Version::parse(current).ok()?;
    list.as_array()?
        .iter()
        .filter(|r| !r["draft"].as_bool().unwrap_or(false))
        .filter_map(|r| {
            let tag = r["tag_name"].as_str()?;
            let v = semver::Version::parse(tag.strip_prefix('v').unwrap_or(tag)).ok()?;
            let manifest = r["assets"].as_array()?.iter().find(|a| a["name"] == MANIFEST)?;
            Some((v, api_url(manifest)?.to_string(), r["assets"].clone()))
        })
        .filter(|(v, ..)| *v > current)
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(v, manifest_api_url, assets)| Picked { version: v.to_string(), manifest_api_url, assets })
}

pub fn rewrite_urls(mut manifest: Value, assets: &Value) -> Value {
    let Some(platforms) = manifest.get_mut("platforms").and_then(Value::as_object_mut) else { return manifest };
    let assets = assets.as_array().map(Vec::as_slice).unwrap_or_default();
    for p in platforms.values_mut() {
        let Some(url) = p["url"].as_str() else { continue };
        let name = url.rsplit('/').next().unwrap_or_default();
        let name = percent_encoding::percent_decode_str(name).decode_utf8_lossy();
        if let Some(api) = assets.iter().find(|a| a["name"] == *name).and_then(api_url) {
            p["url"] = Value::String(api.to_string());
        }
    }
    manifest
}

#[derive(Serialize, Clone, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub version: String,
    pub notes: Option<String>,
}

pub fn install_tls_provider_that_restore_update_skips() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

fn pending() -> &'static Mutex<Option<Update>> {
    static P: Mutex<Option<Update>> = Mutex::new(None);
    &P
}

fn github_token_or_update_no_account<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<String, String> {
    let dir = accounts::data_dir(app)?;
    match gh_accounts::active_cred(&dir, &Keyring, &RealGhCli) {
        Ok(Some(c)) => Ok(c.token),
        _ => Err("UPDATE_NO_ACCOUNT".into()),
    }
}

fn fetch_manifest(url: &str, token: &str) -> Result<Value, String> {
    let res = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "GH_NET".to_string())?
        .get(url)
        .bearer_auth(token)
        .header("Accept", GITHUB_API_RETURNS_ASSET_BYTES)
        .header("User-Agent", "Kumiko")
        .send()
        .map_err(|_| "GH_NET".to_string())?;
    if !res.status().is_success() {
        return Err("GH_NO_ACCESS".into());
    }
    res.json().map_err(|_| tr!("伺服器回應格式不正確", "Unexpected server response").to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn update_check<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<Option<UpdateInfo>, String> {
    let current = app.package_info().version.to_string();
    let a = app.clone();
    let found = blocking(move || {
        let token = github_token_or_update_no_account(&a)?;
        let url = format!("{}/repos/{REPO}/releases?per_page=20", http::API);
        let (list, _) = http::call_json(&Reqwest, "GET", &url, &token, None)?;
        let Some(p) = pick_release(&list, &current) else { return Ok(None) };
        let manifest = rewrite_urls(fetch_manifest(&p.manifest_api_url, &token)?, &p.assets);
        Ok(Some((manifest, p.manifest_api_url, token)))
    })
    .await?;
    let Some((manifest, manifest_api_url, token)) = found else {
        *pending().lock().unwrap_or_else(PoisonError::into_inner) = None;
        return Ok(None);
    };
    let fail = |e: tauri_plugin_updater::Error| e.to_string();
    let endpoint_the_builder_requires_but_never_fetches = vec![manifest_api_url.parse().map_err(|_| "GH_NET".to_string())?];
    let updater = app
        .updater_builder()
        .endpoints(endpoint_the_builder_requires_but_never_fetches)
        .map_err(fail)?
        .header("Authorization", format!("Bearer {token}"))
        .map_err(fail)?
        .header("Accept", GITHUB_API_RETURNS_ASSET_BYTES)
        .map_err(fail)?
        .build()
        .map_err(fail)?;
    let update = updater.restore_update(manifest).map_err(fail)?;
    let info = update.as_ref().map(|u| UpdateInfo { current: u.current_version.clone(), version: u.version.clone(), notes: u.body.clone() });
    *pending().lock().unwrap_or_else(PoisonError::into_inner) = update;
    Ok(info)
}

#[tauri::command]
#[specta::specta]
pub async fn update_install<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    let update = pending().lock().unwrap_or_else(PoisonError::into_inner).clone().ok_or("UPDATE_NONE")?;
    install_tls_provider_that_restore_update_skips();
    let mut done = 0u64;
    let a = app.clone();
    update
        .download_and_install(
            move |n, total| {
                done += n as u64;
                let _ = crate::events::UpdateProgress { done, total }.emit(&a);
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    app.restart();
}
