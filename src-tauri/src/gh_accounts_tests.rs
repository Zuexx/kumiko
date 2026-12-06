use crate::accounts_tests::{tmp, MemSecrets};
use crate::gh_accounts::*;
use crate::git_auth::CredSource;
use crate::github_http::{GhHttp, Res};
use std::sync::Mutex;

const USER: &str = include_str!("../tests/fixtures/gh_user.json");
const STATUS_JSON: &str = include_str!("../tests/fixtures/gh_auth_status.json");
const STATUS_TXT: &str = include_str!("../tests/fixtures/gh_auth_status.txt");

struct FakeGh {
    status: u16,
    body: String,
}

impl FakeGh {
    fn ok() -> Self {
        Self { status: 200, body: USER.into() }
    }
    fn as_login(login: &str) -> Self {
        let body = USER.replacen("\"zuexx\"", &format!("\"{login}\""), 1);
        Self { status: 200, body }
    }
}

impl GhHttp for FakeGh {
    fn get(&self, _url: &str, _token: &str) -> Result<Res, String> {
        Ok(Res { status: self.status, body: self.body.clone(), next: None })
    }
    fn post_form(&self, _url: &str, _form: &[(&str, &str)]) -> Result<Res, String> {
        Err("GH_NET".into())
    }
}

#[derive(Default)]
pub(crate) struct FakeCli {
    pub(crate) logins: Vec<String>,
    pub(crate) tokens: Vec<(String, String)>,
    pub(crate) asked: Mutex<Vec<String>>,
}

impl GhCli for FakeCli {
    fn logins(&self) -> Result<Vec<String>, String> {
        Ok(self.logins.clone())
    }
    fn token(&self, login: &str) -> Result<Option<String>, String> {
        self.asked.lock().unwrap().push(login.into());
        Ok(self.tokens.iter().find(|(l, _)| l == login).map(|(_, t)| t.clone()))
    }
}

fn secrets_has(s: &MemSecrets, k: &str) -> bool {
    s.map.lock().unwrap().contains_key(k)
}

#[test]
fn parse_gh_status() {
    assert_eq!(parse_status_json(STATUS_JSON), vec!["zuexx", "work-bot"]);
    assert_eq!(parse_status_text(STATUS_TXT), vec!["zuexx", "work-bot"]);
    assert!(parse_status_json("not json").is_empty());
}

#[test]
fn add_first_becomes_active() {
    let dir = tmp("gh-first");
    let s = MemSecrets::default();
    let cli = FakeCli::default();
    let a = add_token(&dir, &s, &FakeGh::ok(), "tok-1", AccountSource::Kumiko).unwrap();
    assert_eq!(a.login, "zuexx");
    let st = state(&dir, &s, &cli).unwrap();
    assert_eq!(st.active.as_deref(), Some("zuexx"));
    assert_eq!(s.map.lock().unwrap().get("gh:zuexx").map(String::as_str), Some("tok-1"));
    let file = std::fs::read_to_string(dir.join("github-accounts.json")).unwrap();
    assert!(!file.contains("tok-1"));
    assert!(file.contains("\"source\""));
}

#[test]
fn kumiko_replaces_gh_source() {
    let dir = tmp("gh-replace");
    let s = MemSecrets::default();
    let cli = FakeCli::default();
    add_token(&dir, &s, &FakeGh::ok(), "gh-tok", AccountSource::Gh).unwrap();
    assert!(!secrets_has(&s, "gh:zuexx"));
    add_token(&dir, &s, &FakeGh::ok(), "k-tok", AccountSource::Kumiko).unwrap();
    let st = state(&dir, &s, &cli).unwrap();
    assert_eq!(st.accounts.len(), 1);
    assert_eq!(st.accounts[0].source, AccountSource::Kumiko);
    assert!(secrets_has(&s, "gh:zuexx"));
}

#[test]
fn gh_does_not_replace_kumiko() {
    let dir = tmp("gh-keep");
    let s = MemSecrets::default();
    let cli = FakeCli::default();
    add_token(&dir, &s, &FakeGh::ok(), "k-tok", AccountSource::Kumiko).unwrap();
    let a = add_token(&dir, &s, &FakeGh::ok(), "gh-tok", AccountSource::Gh).unwrap();
    assert_eq!(a.source, AccountSource::Kumiko);
    let st = state(&dir, &s, &cli).unwrap();
    assert_eq!(st.accounts.len(), 1);
    assert_eq!(st.accounts[0].source, AccountSource::Kumiko);
    assert_eq!(s.map.lock().unwrap().get("gh:zuexx").map(String::as_str), Some("k-tok"));
}

#[test]
fn remove_active_falls_back_and_removing_a_gh_account_never_asks_gh() {
    let dir = tmp("gh-remove");
    let s = MemSecrets::default();
    let cli = FakeCli { tokens: vec![("work-bot".into(), "w".into())], ..Default::default() };
    add_token(&dir, &s, &FakeGh::ok(), "k-tok", AccountSource::Kumiko).unwrap();
    add_token(&dir, &s, &FakeGh::as_login("work-bot"), "w", AccountSource::Gh).unwrap();
    remove(&dir, &s, "zuexx").unwrap();
    assert!(!secrets_has(&s, "gh:zuexx"));
    assert_eq!(state(&dir, &s, &cli).unwrap().active.as_deref(), Some("work-bot"));
    let asked_before = cli.asked.lock().unwrap().len();
    remove(&dir, &s, "work-bot").unwrap();
    let st = state(&dir, &s, &cli).unwrap();
    assert_eq!(st.active, None);
    assert!(st.accounts.is_empty());
    assert_eq!(cli.asked.lock().unwrap().len(), asked_before);
}

#[test]
fn gh_gone_and_source_are_saved_as_the_frontend_expects() {
    let dir = tmp("gh-file");
    let s = MemSecrets::default();
    add_token(&dir, &s, &FakeGh::ok(), "gh-tok", AccountSource::Gh).unwrap();
    assert!(state(&dir, &s, &FakeCli::default()).unwrap().accounts[0].gh_gone);
    mark_invalid(&dir, "zuexx");
    let file = std::fs::read_to_string(dir.join("github-accounts.json")).unwrap();
    assert!(!file.contains("ghGone") && !file.contains("gh_gone"), "{file}");
    assert!(file.contains(r#""source": "gh""#), "{file}");
    let json = serde_json::to_string(&[AccountSource::Kumiko, AccountSource::Gh]).unwrap();
    assert_eq!(json, r#"["kumiko","gh"]"#);
}

#[test]
fn gh_gone_flag() {
    let dir = tmp("gh-gone");
    let s = MemSecrets::default();
    let cli = FakeCli::default();
    add_token(&dir, &s, &FakeGh::ok(), "gh-tok", AccountSource::Gh).unwrap();
    let st = state(&dir, &s, &cli).unwrap();
    assert!(st.accounts[0].gh_gone);
    assert_eq!(active_cred(&dir, &s, &cli).err().as_deref(), Some("GH_TOKEN_UNAVAILABLE:zuexx"));
}

#[test]
fn add_invalid_token() {
    let dir = tmp("gh-invalid");
    let s = MemSecrets::default();
    let bad = FakeGh { status: 401, body: "{}".into() };
    assert_eq!(add_token(&dir, &s, &bad, "x", AccountSource::Kumiko).unwrap_err(), "GH_AUTH_EXPIRED");
    assert!(s.map.lock().unwrap().is_empty());
    assert!(!dir.join("github-accounts.json").exists());
}

#[test]
fn mark_invalid_and_relogin_clears() {
    let dir = tmp("gh-mark");
    let s = MemSecrets::default();
    let cli = FakeCli::default();
    add_token(&dir, &s, &FakeGh::ok(), "t", AccountSource::Kumiko).unwrap();
    mark_invalid(&dir, "zuexx");
    assert!(state(&dir, &s, &cli).unwrap().accounts[0].invalid);
    add_token(&dir, &s, &FakeGh::ok(), "t2", AccountSource::Kumiko).unwrap();
    assert!(!state(&dir, &s, &cli).unwrap().accounts[0].invalid);
}

#[test]
fn adopt_uses_cli_token() {
    let dir = tmp("gh-adopt");
    let s = MemSecrets::default();
    let cli = FakeCli {
        logins: vec!["zuexx".into(), "work-bot".into()],
        tokens: vec![("zuexx".into(), "cli-tok".into())],
        ..Default::default()
    };
    adopt(&dir, &s, &FakeGh::ok(), &cli, "zuexx").unwrap();
    let st = state(&dir, &s, &cli).unwrap();
    assert_eq!(st.accounts[0].source, AccountSource::Gh);
    assert_eq!(st.gh_logins, vec!["work-bot"]);
    assert!(s.map.lock().unwrap().is_empty());
    assert_eq!(active_cred(&dir, &s, &cli).unwrap().unwrap().token, "cli-tok");
}

#[test]
fn app_creds() {
    let dir = tmp("gh-creds");
    let s = MemSecrets::default();
    let cli = FakeCli::default();
    let creds = Creds { dir: &dir, s: &s, cli: &cli };
    assert!(creds.github().is_none());
    assert!(creds.ado("org").is_none());
    add_token(&dir, &s, &FakeGh::ok(), "k-tok", AccountSource::Kumiko).unwrap();
    let c = creds.github().unwrap().unwrap();
    assert_eq!((c.user.as_str(), c.token.as_str()), ("zuexx", "k-tok"));
    assert!(creds.ado("org").is_none());
}

#[test]
fn parse_status_text_reads_stderr_where_gh_reports_account_problems() {
    let out = crate::gh::stdout_and_stderr_since_gh_status_may_use_either("", STATUS_TXT);
    assert_eq!(parse_status_text(&out), vec!["zuexx", "work-bot"]);
    let out = crate::gh::stdout_and_stderr_since_gh_status_may_use_either("github.com\n", "  ✓ Logged in to github.com account zuexx (keyring)\n");
    assert_eq!(parse_status_text(&out), vec!["zuexx"]);
}

#[test]
fn kumiko_without_keyring_token_is_invalid() {
    let dir = tmp("gh-nokey");
    let s = MemSecrets::default();
    let cli = FakeCli::default();
    add_token(&dir, &s, &FakeGh::ok(), "t", AccountSource::Kumiko).unwrap();
    s.map.lock().unwrap().clear();
    assert!(state(&dir, &s, &cli).unwrap().accounts[0].invalid);
}

#[test]
fn account_without_token_is_unavailable_for_gh_and_expired_for_kumiko_not_no_account() {
    let dir = tmp("gh-notoken");
    let s = MemSecrets::default();
    let cli = FakeCli::default();
    assert!(active_cred(&dir, &s, &cli).unwrap().is_none());
    add_token(&dir, &s, &FakeGh::ok(), "gh-tok", AccountSource::Gh).unwrap();
    let creds = Creds { dir: &dir, s: &s, cli: &cli };
    assert_eq!(creds.github().unwrap().err().as_deref(), Some("GH_TOKEN_UNAVAILABLE:zuexx"));
    let dir = tmp("gh-notoken-k");
    add_token(&dir, &s, &FakeGh::ok(), "k-tok", AccountSource::Kumiko).unwrap();
    s.map.lock().unwrap().clear();
    let creds = Creds { dir: &dir, s: &s, cli: &cli };
    assert_eq!(creds.github().unwrap().err().as_deref(), Some("GH_AUTH_EXPIRED"));
}

#[test]
fn adopt_without_token_is_mapped_code() {
    let dir = tmp("gh-adopt-none");
    let s = MemSecrets::default();
    let cli = FakeCli::default();
    assert_eq!(adopt(&dir, &s, &FakeGh::ok(), &cli, "zuexx").unwrap_err(), "GH_TOKEN_UNAVAILABLE:zuexx");
}

#[test]
fn mark_valid_clears_invalid() {
    let dir = tmp("gh-valid");
    let s = MemSecrets::default();
    let cli = FakeCli { tokens: vec![("zuexx".into(), "t".into())], ..Default::default() };
    add_token(&dir, &s, &FakeGh::ok(), "t", AccountSource::Gh).unwrap();
    mark_invalid(&dir, "zuexx");
    assert!(state(&dir, &s, &cli).unwrap().accounts[0].invalid);
    mark_valid(&dir, "ZUEXX");
    assert!(!state(&dir, &s, &cli).unwrap().accounts[0].invalid);
}

#[test]
fn concurrent_writes_keep_all() {
    let dir = tmp("gh-race");
    let s = MemSecrets::default();
    std::thread::scope(|sc| {
        for i in 0..8 {
            let (dir, s) = (&dir, &s);
            sc.spawn(move || add_token(dir, s, &FakeGh::as_login(&format!("u{i}")), "t", AccountSource::Kumiko).unwrap());
        }
    });
    let st = state(&dir, &s, &FakeCli::default()).unwrap();
    assert_eq!(st.accounts.len(), 8);
    let names: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name()).collect();
    assert_eq!(names, vec![std::ffi::OsString::from("github-accounts.json")]);
}
