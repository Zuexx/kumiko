use crate::accounts::{self, Secrets};
use crate::ado_http::{call, Http, Reqwest};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Clone)]
pub(crate) struct SentRequest {
    pub(crate) method: String,
    pub(crate) url: String,
    pub(crate) body: Option<Value>,
}

pub(crate) struct FakeHttp {
    replies: Vec<(String, u16, String)>,
    pub(crate) seen: Mutex<Vec<String>>,
    pub(crate) calls: Mutex<Vec<SentRequest>>,
}

impl FakeHttp {
    pub(crate) fn new(replies: &[(&str, u16, &str)]) -> Self {
        Self {
            replies: replies.iter().map(|(k, s, b)| (k.to_string(), *s, b.to_string())).collect(),
            seen: Mutex::new(vec![]),
            calls: Mutex::new(vec![]),
        }
    }
    fn last_url(&self) -> String {
        self.seen.lock().unwrap().last().cloned().unwrap_or_default()
    }
}

impl Http for FakeHttp {
    fn send(&self, method: &str, url: &str, body: Option<&Value>) -> Result<(u16, String), String> {
        self.seen.lock().unwrap().push(url.to_string());
        self.calls.lock().unwrap().push(SentRequest { method: method.into(), url: url.into(), body: body.cloned() });
        self.replies
            .iter()
            .find(|(k, _, _)| reply_key_matches(k, method, url))
            .map(|(_, s, b)| (*s, b.clone()))
            .ok_or_else(|| "ADO_NET".to_string())
    }
    fn image_with_content_type(&self, _url: &str) -> Result<(String, Vec<u8>), String> {
        Err("ADO_NET".into())
    }
}

fn reply_key_matches(key: &str, method: &str, url: &str) -> bool {
    match key.split_once(' ') {
        Some((m, rest)) if m.chars().all(|c| c.is_ascii_uppercase()) => m == method && url.contains(rest),
        _ => url.contains(key),
    }
}

#[test]
fn fake_reply_key_may_start_with_a_method_otherwise_any_method_matches() {
    assert!(reply_key_matches("PATCH pullrequests/7", "PATCH", "https://h/pullrequests/7"));
    assert!(!reply_key_matches("PATCH pullrequests/7", "GET", "https://h/pullrequests/7"));
    assert!(reply_key_matches("pullrequests/7", "GET", "https://h/pullrequests/7"));
}

#[derive(Default)]
pub(crate) struct MemSecrets {
    pub(crate) map: Mutex<HashMap<String, String>>,
    fail_set: bool,
}

impl Secrets for MemSecrets {
    fn get(&self, key: &str) -> Result<Option<String>, String> {
        Ok(self.map.lock().unwrap().get(key).cloned())
    }
    fn set(&self, key: &str, v: &str) -> Result<(), String> {
        if self.fail_set {
            return Err("KEYRING".into());
        }
        self.map.lock().unwrap().insert(key.into(), v.into());
        Ok(())
    }
    fn delete(&self, key: &str) -> Result<(), String> {
        self.map.lock().unwrap().remove(key);
        Ok(())
    }
}

pub(crate) fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("kumiko-acc-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

pub(crate) const CONN: &str = r#"{"authenticatedUser":{"id":"u-1","providerDisplayName":"小明","properties":{"Account":{"$value":"ming@contoso.com"}}}}"#;

fn ok_http() -> FakeHttp {
    FakeHttp::new(&[("connectionData", 200, CONN)])
}

pub(crate) fn serve_once(response: &'static str) -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || {
        if let Ok((mut stream, _)) = listener.accept() {
            let mut buf = [0u8; 4096];
            let _ = std::io::Read::read(&mut stream, &mut buf);
            let _ = std::io::Write::write_all(&mut stream, response.as_bytes());
        }
    });
    format!("http://{addr}/avatar")
}

#[test]
fn network_errors_never_echo_the_url_or_token() {
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let url = format!("http://{closed}/x?secret=URL-SECRET");
    let http = Reqwest::new("TOKEN-SECRET".into());
    assert_eq!(http.send("GET", &url, None), Err("ADO_NET".into()));
    assert_eq!(http.image_with_content_type(&url), Err("ADO_NET".into()));
}

#[test]
fn avatar_that_is_not_an_image_means_the_token_is_bad() {
    let url = serve_once("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 6\r\nConnection: close\r\n\r\n<html>");
    assert_eq!(Reqwest::new("t".into()).image_with_content_type(&url), Err("ADO_AUTH".into()));
    let url = serve_once("HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: 3\r\nConnection: close\r\n\r\nPNG");
    assert_eq!(Reqwest::new("t".into()).image_with_content_type(&url), Ok(("image/png".into(), b"PNG".to_vec())));
}

#[test]
fn call_maps_status_codes() {
    let cases: [(u16, &str, &str); 7] = [
        (203, "<html>login</html>", "ADO_AUTH"),
        (203, "", "ADO_AUTH"),
        (401, "", "ADO_AUTH"),
        (403, "{}", "ADO_SCOPE"),
        (404, "{}", "ADO_NOT_FOUND"),
        (400, r#"{"message":"TF401192: stale"}"#, "ADO_STALE"),
        (500, r#"{"message":"壞了"}"#, "壞了"),
    ];
    for (status, body, want) in cases {
        let http = FakeHttp::new(&[("x", status, body)]);
        assert_eq!(call(&http, "GET", "https://h/x", None), Err(want.to_string()), "{status}");
    }
}

#[test]
fn call_html_with_200_is_auth_and_never_parse_error() {
    let http = FakeHttp::new(&[("x", 200, "<!DOCTYPE html><html></html>")]);
    assert_eq!(call(&http, "GET", "https://h/x", None), Err("ADO_AUTH".into()));
}

#[test]
fn call_conflict_is_stale_and_204_is_null() {
    let http = FakeHttp::new(&[("/a?", 409, "{}"), ("/b?", 204, "")]);
    assert_eq!(call(&http, "PATCH", "https://h/a", None), Err("ADO_STALE".into()));
    assert_eq!(call(&http, "PATCH", "https://h/b", None), Ok(Value::Null));
}

#[test]
fn call_ok_returns_json_and_network_error_passes_through() {
    let http = FakeHttp::new(&[("x", 200, r#"{"a":1}"#)]);
    assert_eq!(call(&http, "GET", "https://h/x", None), Ok(json!({"a":1})));
    assert_eq!(call(&http, "GET", "https://h/none", None), Err("ADO_NET".into()));
}

#[test]
fn call_adds_api_version() {
    let http = FakeHttp::new(&[("x", 200, "{}")]);
    call(&http, "GET", "https://h/x", None).unwrap();
    assert!(http.last_url().ends_with("?api-version=7.1"), "{}", http.last_url());
    call(&http, "GET", "https://h/x?a=1", None).unwrap();
    assert!(http.last_url().ends_with("?a=1&api-version=7.1"), "{}", http.last_url());
    call(&http, "GET", "https://h/x?api-version=7.1-preview.1", None).unwrap();
    assert_eq!(http.last_url(), "https://h/x?api-version=7.1-preview.1");
}

#[test]
fn connect_saves_after_validation() {
    let dir = tmp("save");
    let s = MemSecrets::default();
    let acc = accounts::connect(&dir, &s, &ok_http(), "Contoso", "SECRET-PAT", Some("2027-01-01".into())).unwrap();
    assert_eq!(acc.org, "contoso");
    assert_eq!(acc.id, "u-1");
    assert_eq!(acc.email, "ming@contoso.com");
    let list = accounts::list(&dir, &s).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].org, "contoso");
    assert!(!list[0].missing);
    assert_eq!(list[0].expires.as_deref(), Some("2027-01-01"));
    assert_eq!(s.get("ado:contoso").unwrap().as_deref(), Some("SECRET-PAT"));
    let file = std::fs::read_to_string(dir.join("accounts.json")).unwrap();
    assert!(!file.contains("SECRET-PAT"));
    assert_eq!(accounts::token_for(&dir, &s, "contoso").unwrap(), "SECRET-PAT");
    assert!(accounts::account_for(&dir, "CONTOSO").is_some());
}

#[test]
fn connect_failure_saves_nothing() {
    let dir = tmp("fail");
    let s = MemSecrets::default();
    let http = FakeHttp::new(&[("connectionData", 203, "<html>")]);
    assert_eq!(accounts::connect(&dir, &s, &http, "contoso", "t", None).unwrap_err(), "ADO_AUTH");
    assert!(accounts::list(&dir, &s).unwrap().is_empty());
    assert!(s.map.lock().unwrap().is_empty());
}

#[test]
fn connect_same_org_replaces() {
    let dir = tmp("replace");
    let s = MemSecrets::default();
    accounts::connect(&dir, &s, &ok_http(), "contoso", "first", None).unwrap();
    accounts::connect(&dir, &s, &ok_http(), "contoso", "second", None).unwrap();
    assert_eq!(accounts::list(&dir, &s).unwrap().len(), 1);
    assert_eq!(accounts::token_for(&dir, &s, "contoso").unwrap(), "second");
}

#[test]
fn missing_secret_marks_account() {
    let dir = tmp("missing");
    let s = MemSecrets::default();
    accounts::connect(&dir, &s, &ok_http(), "contoso", "t", None).unwrap();
    s.delete("ado:contoso").unwrap();
    assert!(accounts::list(&dir, &s).unwrap()[0].missing);
    assert_eq!(accounts::token_for(&dir, &s, "contoso").unwrap_err(), "ADO_NO_ACCOUNT");
    assert_eq!(accounts::token_for(&dir, &s, "nobody").unwrap_err(), "ADO_NO_ACCOUNT");
}

#[test]
fn keyring_error_is_reported() {
    let dir = tmp("keyring");
    let s = MemSecrets { fail_set: true, ..Default::default() };
    assert_eq!(accounts::connect(&dir, &s, &ok_http(), "contoso", "t", None).unwrap_err(), "KEYRING");
    assert!(!dir.join("accounts.json").exists());
}

#[test]
fn remove_deletes_both() {
    let dir = tmp("remove");
    let s = MemSecrets::default();
    accounts::connect(&dir, &s, &ok_http(), "contoso", "t", None).unwrap();
    accounts::remove(&dir, &s, "Contoso").unwrap();
    assert!(accounts::list(&dir, &s).unwrap().is_empty());
    assert!(s.map.lock().unwrap().is_empty());
}

#[test]
fn normalize_org_accepts_urls_and_slashes() {
    for input in [
        "admin-eric",
        " Admin-Eric/ ",
        "dev.azure.com/admin-eric",
        "https://dev.azure.com/Admin-Eric/",
        "https://admin-eric@dev.azure.com/admin-eric/radix/_git/radix",
        "admin-eric.visualstudio.com",
        "https://admin-eric.visualstudio.com/DefaultCollection",
        "admin-eric/radix",
    ] {
        assert_eq!(accounts::normalize_org(input).as_deref(), Some("admin-eric"), "{input}");
    }
    assert_eq!(accounts::normalize_org(""), None);
    assert_eq!(accounts::normalize_org("https://dev.azure.com/"), None);
    assert_eq!(accounts::normalize_org("my org"), None);
}

#[test]
fn connect_with_trailing_slash_saves_bare_org() {
    let dir = tmp("slash");
    let s = MemSecrets::default();
    let http = ok_http();
    let acc = accounts::connect(&dir, &s, &http, "admin-eric/", "t", None).unwrap();
    assert_eq!(acc.org, "admin-eric");
    assert!(http.last_url().starts_with("https://dev.azure.com/admin-eric/_apis/"), "{}", http.last_url());
    assert_eq!(accounts::token_for(&dir, &s, "admin-eric").unwrap(), "t");
}

#[test]
fn account_stored_with_trailing_slash_by_old_versions_works_reconnects_clean_and_removes() {
    let dir = tmp("legacy");
    let s = MemSecrets::default();
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("accounts.json"), r#"[{"service":"ado","org":"admin-eric/","id":"u","name":"n","email":"e","expires":null}]"#).unwrap();
    s.set("ado:admin-eric/", "old").unwrap();
    assert_eq!(accounts::token_for(&dir, &s, "admin-eric").unwrap(), "old");
    assert!(accounts::account_for(&dir, "Admin-Eric").is_some());
    accounts::connect(&dir, &s, &ok_http(), "admin-eric/", "new", None).unwrap();
    let list = accounts::list(&dir, &s).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].org, "admin-eric");
    assert_eq!(s.get("ado:admin-eric/").unwrap(), None);
    assert_eq!(accounts::token_for(&dir, &s, "admin-eric").unwrap(), "new");
    accounts::remove(&dir, &s, "admin-eric/").unwrap();
    assert!(accounts::list(&dir, &s).unwrap().is_empty());
    assert!(s.map.lock().unwrap().is_empty());
}

#[test]
fn account_service_json_values_stay_fixed() {
    use accounts::AccountService;
    assert_eq!(serde_json::to_string(&[AccountService::Ado, AccountService::Gitlab]).unwrap(), r#"["ado","gitlab"]"#);
    let back: Vec<AccountService> = serde_json::from_str(r#"["ado","gitlab"]"#).unwrap();
    assert_eq!(back, vec![AccountService::Ado, AccountService::Gitlab]);
}

#[test]
fn account_file_written_by_old_versions_still_reads_as_ado() {
    let dir = tmp("old-file");
    let s = MemSecrets::default();
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("accounts.json"), r#"[{"service":"ado","org":"contoso","id":"u","name":"n","email":"e","expires":null}]"#).unwrap();
    s.set("ado:contoso", "t").unwrap();
    let list = accounts::list(&dir, &s).unwrap();
    assert_eq!(list[0].service, accounts::AccountService::Ado);
    assert!(!list[0].missing);
    accounts::connect(&dir, &s, &ok_http(), "contoso", "t2", None).unwrap();
    let file = std::fs::read_to_string(dir.join("accounts.json")).unwrap();
    assert!(file.contains(r#""service": "ado""#), "{file}");
}

#[test]
fn keyring_key_comes_from_service_and_org() {
    use accounts::AccountService;
    assert_eq!(accounts::secret_key(AccountService::Ado, "Contoso"), "ado:contoso");
    assert_eq!(accounts::secret_key(AccountService::Gitlab, "https://gitlab.acme.com"), "gitlab:https://gitlab.acme.com");
}

#[test]
fn ado_lookups_ignore_gitlab_accounts_on_a_similar_name() {
    let dir = tmp("mixed");
    let s = MemSecrets::default();
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("accounts.json"), r#"[{"service":"gitlab","org":"https://gitlab.acme.com","id":"7","name":"n","email":"e","expires":null}]"#).unwrap();
    s.set("gitlab:https://gitlab.acme.com", "glpat").unwrap();
    assert!(accounts::account_for(&dir, "gitlab.acme.com").is_none());
    assert_eq!(accounts::token_for(&dir, &s, "gitlab.acme.com").unwrap_err(), "ADO_NO_ACCOUNT");
    assert!(!accounts::list(&dir, &s).unwrap()[0].missing);
    accounts::connect(&dir, &s, &ok_http(), "gitlab.acme.com", "ado-pat", None).unwrap();
    accounts::remove(&dir, &s, "gitlab.acme.com").unwrap();
    let list = accounts::list(&dir, &s).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].service, accounts::AccountService::Gitlab);
    assert_eq!(s.get("gitlab:https://gitlab.acme.com").unwrap().as_deref(), Some("glpat"));
}
