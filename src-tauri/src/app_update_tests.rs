use crate::app_update::*;
use serde_json::json;

fn asset(id: u64, name: &str) -> serde_json::Value {
    json!({
        "id": id,
        "name": name,
        "url": format!("https://api.github.com/repos/Zuexx/kumiko/releases/assets/{id}"),
        "browser_download_url": format!("https://github.com/Zuexx/kumiko/releases/download/x/{name}"),
    })
}

fn release(tag: &str, draft: bool, assets: Vec<serde_json::Value>) -> serde_json::Value {
    json!({ "tag_name": tag, "draft": draft, "prerelease": true, "assets": assets })
}

#[test]
fn picks_newest_release_above_current_including_prerelease() {
    let list = json!([
        release("v0.1.0-beta.7", false, vec![asset(1, "latest.json")]),
        release("v0.1.0-beta.9", false, vec![asset(3, "latest.json")]),
        release("v0.1.0-beta.8", false, vec![asset(2, "latest.json")]),
    ]);
    let r = pick_release(&list, "0.1.0-beta.7").unwrap();
    assert_eq!(r.version, "0.1.0-beta.9");
    assert_eq!(r.manifest_api_url, "https://api.github.com/repos/Zuexx/kumiko/releases/assets/3");
}

#[test]
fn compares_beta_numbers_as_numbers() {
    let list = json!([
        release("v0.1.0-beta.9", false, vec![asset(1, "latest.json")]),
        release("v0.1.0-beta.10", false, vec![asset(2, "latest.json")]),
    ]);
    assert_eq!(pick_release(&list, "0.1.0-beta.8").unwrap().version, "0.1.0-beta.10");
}

#[test]
fn no_update_when_current_is_newest() {
    let list = json!([release("v0.1.0-beta.7", false, vec![asset(1, "latest.json")])]);
    assert!(pick_release(&list, "0.1.0-beta.7").is_none());
    assert!(pick_release(&list, "0.1.0").is_none());
}

#[test]
fn skips_drafts_bad_tags_and_releases_without_manifest() {
    let list = json!([
        release("v0.2.0", true, vec![asset(1, "latest.json")]),
        release("nightly", false, vec![asset(2, "latest.json")]),
        release("v0.1.5", false, vec![asset(3, "Kumiko.dmg")]),
        release("v0.1.1", false, vec![asset(4, "latest.json")]),
    ]);
    assert_eq!(pick_release(&list, "0.1.0").unwrap().version, "0.1.1");
}

#[test]
fn rewrites_platform_urls_to_api_asset_urls_and_keeps_unmatched_ones() {
    let assets = json!([
        asset(10, "Kumiko_universal.app.tar.gz"),
        asset(11, "Kumiko_0.1.0-beta.8_x64-setup.exe"),
    ]);
    let manifest = json!({
        "version": "0.1.0-beta.8",
        "platforms": {
            "darwin-aarch64": { "signature": "s1", "url": "https://github.com/Zuexx/kumiko/releases/download/v0.1.0-beta.8/Kumiko_universal.app.tar.gz" },
            "windows-x86_64": { "signature": "s2", "url": "https://github.com/Zuexx/kumiko/releases/download/v0.1.0-beta.8/Kumiko_0.1.0-beta.8_x64-setup.exe" },
            "linux-x86_64": { "signature": "s3", "url": "https://github.com/Zuexx/kumiko/releases/download/v0.1.0-beta.8/missing.AppImage" }
        }
    });
    let out = rewrite_urls(manifest, &assets);
    assert_eq!(out["platforms"]["darwin-aarch64"]["url"], "https://api.github.com/repos/Zuexx/kumiko/releases/assets/10");
    assert_eq!(out["platforms"]["windows-x86_64"]["url"], "https://api.github.com/repos/Zuexx/kumiko/releases/assets/11");
    assert_eq!(out["platforms"]["darwin-aarch64"]["signature"], "s1");
    assert_eq!(out["platforms"]["linux-x86_64"]["url"], "https://github.com/Zuexx/kumiko/releases/download/v0.1.0-beta.8/missing.AppImage");
}

#[test]
fn rewrite_decodes_encoded_names() {
    let assets = json!([asset(12, "Kumiko 1.app.tar.gz")]);
    let manifest = json!({ "version": "1.0.0", "platforms": {
        "darwin-x86_64": { "signature": "s", "url": "https://github.com/a/b/releases/download/v1/Kumiko%201.app.tar.gz" }
    }});
    let out = rewrite_urls(manifest, &assets);
    assert_eq!(out["platforms"]["darwin-x86_64"]["url"], "https://api.github.com/repos/Zuexx/kumiko/releases/assets/12");
}

#[test]
fn update_download_has_a_tls_provider_even_though_we_skip_the_updaters_check() {
    install_tls_provider_that_restore_update_skips();
    assert!(rustls::crypto::CryptoProvider::get_default().is_some());
}
