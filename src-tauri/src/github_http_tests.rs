// GitHub HTTP 層與 device flow 輪詢測試（用假的 GhHttp）。

use crate::github_http::*;
use std::cell::RefCell;
use std::sync::Mutex;

const USER: &str = include_str!("../tests/fixtures/gh_user.json");

/// 依網址子字串依序回傳預設回應，並記錄請求
struct FakeGh {
    rules: Mutex<Vec<(String, Result<Res, String>)>>,
    log: Mutex<Vec<(String, Vec<(String, String)>)>>,
}

impl FakeGh {
    fn new(rules: Vec<(&str, Result<Res, String>)>) -> Self {
        Self {
            rules: Mutex::new(rules.into_iter().map(|(k, v)| (k.to_string(), v)).collect()),
            log: Mutex::new(vec![]),
        }
    }
    fn reply(&self, url: &str, form: Vec<(String, String)>) -> Result<Res, String> {
        self.log.lock().unwrap().push((url.to_string(), form));
        let mut rules = self.rules.lock().unwrap();
        let i = rules.iter().position(|(k, _)| url.contains(k.as_str())).expect("no rule");
        // 同一網址有多筆時依序用掉，最後一筆重複使用
        let same = rules.iter().filter(|(k, _)| url.contains(k.as_str())).count();
        if same > 1 { rules.remove(i).1 } else { rules[i].1.clone() }
    }
}

impl GhHttp for FakeGh {
    fn get(&self, url: &str, _token: &str) -> Result<Res, String> {
        self.reply(url, vec![])
    }
    fn post_form(&self, url: &str, form: &[(&str, &str)]) -> Result<Res, String> {
        self.reply(url, form.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect())
    }
}

fn ok(body: &str) -> Result<Res, String> {
    Ok(Res { status: 200, body: body.into(), next: None })
}

fn code(interval: u64, expires_in: u64) -> DeviceCode {
    DeviceCode {
        device_code: "dc".into(),
        user_code: "ABCD-1234".into(),
        verification_uri: "https://github.com/login/device".into(),
        expires_in,
        interval,
    }
}

const PENDING: &str = r#"{"error":"authorization_pending"}"#;
const SLOW: &str = r#"{"error":"slow_down","interval":10}"#;
const TOKEN: &str = r#"{"access_token":"gho_x","token_type":"bearer","scope":"repo"}"#;

/// 跑 wait_token，回傳 (結果, sleep 收到的秒數)
fn run(
    http: &FakeGh,
    c: &DeviceCode,
    now: &dyn Fn() -> u64,
    cancelled: &dyn Fn() -> bool,
) -> (Result<String, String>, Vec<u64>) {
    let slept = RefCell::new(vec![]);
    let r = wait_token(http, c, &|s| slept.borrow_mut().push(s), cancelled, now);
    (r, slept.into_inner())
}

#[test]
fn parse_next_link() {
    let l = r#"<https://api.github.com/user/repos?page=2>; rel="next", <https://api.github.com/user/repos?page=5>; rel="last""#;
    assert_eq!(parse_next(l).as_deref(), Some("https://api.github.com/user/repos?page=2"));
    assert_eq!(parse_next(r#"<https://api.github.com/user/repos?page=5>; rel="last""#), None);
}

#[test]
fn get_json_maps_401() {
    let http = FakeGh::new(vec![("/user", Ok(Res { status: 401, body: r#"{"message":"Bad credentials"}"#.into(), next: None }))]);
    assert_eq!(get_json(&http, "https://api.github.com/user", "tk").unwrap_err(), "GH_AUTH_EXPIRED");
    let http = FakeGh::new(vec![("/user", Err("GH_NET".into()))]);
    assert_eq!(get_json(&http, "https://api.github.com/user", "tk").unwrap_err(), "GH_NET");
}

#[test]
fn get_json_other_errors() {
    let http = FakeGh::new(vec![("/x", Ok(Res { status: 403, body: r#"{"message":"rate limit"}"#.into(), next: None }))]);
    assert_eq!(get_json(&http, "https://api.github.com/x", "tk").unwrap_err(), "rate limit");
    let http = FakeGh::new(vec![("/x", Ok(Res { status: 502, body: "<html>".into(), next: None }))]);
    assert_eq!(get_json(&http, "https://api.github.com/x", "tk").unwrap_err(), "GitHub 回應 502");
}

#[test]
fn get_json_returns_next() {
    let http = FakeGh::new(vec![("/r", Ok(Res { status: 200, body: "[1]".into(), next: Some("n".into()) }))]);
    let (v, next) = get_json(&http, "https://api.github.com/r", "tk").unwrap();
    assert_eq!(v, serde_json::json!([1]));
    assert_eq!(next.as_deref(), Some("n"));
}

#[test]
fn me_parses_user() {
    let http = FakeGh::new(vec![("api.github.com/user", ok(USER))]);
    let u = me(&http, "tk").unwrap();
    assert_eq!(u.login, "zuexx");
    assert_eq!(u.avatar, "https://avatars.githubusercontent.com/u/1234567?v=4");
}

#[test]
fn device_start_sends_scope() {
    let body = r#"{"device_code":"dc","user_code":"ABCD-1234","verification_uri":"https://github.com/login/device","expires_in":900,"interval":5}"#;
    let http = FakeGh::new(vec![("login/device/code", ok(body))]);
    let c = device_start(&http).unwrap();
    assert_eq!((c.device_code.as_str(), c.user_code.as_str(), c.expires_in, c.interval), ("dc", "ABCD-1234", 900, 5));
    let log = http.log.lock().unwrap();
    assert!(log[0].1.contains(&("client_id".to_string(), CLIENT_ID.to_string())));
    assert!(log[0].1.contains(&("scope".to_string(), "repo read:org workflow".to_string())));
}

#[test]
fn device_code_hides_device_code_from_frontend() {
    let v = serde_json::to_value(code(5, 900)).unwrap();
    assert!(v.get("deviceCode").is_none() && v.get("device_code").is_none());
    assert_eq!(v["userCode"], "ABCD-1234");
    assert_eq!(v["expiresIn"], 900);
}

#[test]
fn poll_sends_grant_type() {
    let http = FakeGh::new(vec![("access_token", ok(TOKEN))]);
    assert!(matches!(poll_once(&http, "dc").unwrap(), Poll::Token(t) if t == "gho_x"));
    let log = http.log.lock().unwrap();
    assert!(log[0].1.contains(&("grant_type".to_string(), "urn:ietf:params:oauth:grant-type:device_code".to_string())));
    assert!(log[0].1.contains(&("device_code".to_string(), "dc".to_string())));
}

#[test]
fn wait_pending_then_token() {
    let http = FakeGh::new(vec![("access_token", ok(PENDING)), ("access_token", ok(PENDING)), ("access_token", ok(TOKEN))]);
    let (r, slept) = run(&http, &code(5, 900), &|| 0, &|| false);
    assert_eq!(r.unwrap(), "gho_x");
    assert_eq!(slept, vec![5, 5, 5]);
}

#[test]
fn wait_slow_down_lengthens() {
    let http = FakeGh::new(vec![("access_token", ok(SLOW)), ("access_token", ok(TOKEN))]);
    let (r, slept) = run(&http, &code(5, 900), &|| 0, &|| false);
    assert_eq!(r.unwrap(), "gho_x");
    assert_eq!(slept, vec![5, 10]);
}

#[test]
fn wait_expired() {
    let http = FakeGh::new(vec![("access_token", ok(r#"{"error":"expired_token"}"#))]);
    assert_eq!(run(&http, &code(5, 900), &|| 0, &|| false).0.unwrap_err(), "GH_DEVICE_EXPIRED");
    // 時間已超過 expires_in：不再輪詢
    let http = FakeGh::new(vec![("access_token", ok(TOKEN))]);
    let (r, _) = run(&http, &code(5, 900), &|| 901, &|| false);
    assert_eq!(r.unwrap_err(), "GH_DEVICE_EXPIRED");
    assert!(http.log.lock().unwrap().is_empty());
}

#[test]
fn wait_denied() {
    let http = FakeGh::new(vec![("access_token", ok(r#"{"error":"access_denied"}"#))]);
    assert_eq!(run(&http, &code(5, 900), &|| 0, &|| false).0.unwrap_err(), "GH_DEVICE_DENIED");
}

#[test]
fn wait_cancelled() {
    let http = FakeGh::new(vec![("access_token", ok(TOKEN))]);
    let (r, _) = run(&http, &code(5, 900), &|| 0, &|| true);
    assert_eq!(r.unwrap_err(), "CANCELLED");
    assert!(http.log.lock().unwrap().is_empty());
}

#[test]
fn net_error_has_no_raw_text() {
    let http = FakeGh::new(vec![("access_token", Err("GH_NET".into()))]);
    assert_eq!(poll_once(&http, "dc").unwrap_err(), "GH_NET");
}

#[test]
fn wait_tolerates_transient_failures() {
    let e502 = || Ok(Res { status: 502, body: "<html>".into(), next: None });
    let http = FakeGh::new(vec![
        ("access_token", Err("GH_NET".into())),
        ("access_token", e502()),
        ("access_token", Err("GH_NET".into())),
        ("access_token", ok(PENDING)),
        ("access_token", Err("GH_NET".into())),
        ("access_token", ok(TOKEN)),
    ]);
    let (r, slept) = run(&http, &code(5, 900), &|| 0, &|| false);
    assert_eq!(r.unwrap(), "gho_x");
    assert_eq!(slept, vec![5; 6]);
}

#[test]
fn wait_fails_after_four_transient_in_a_row() {
    let http = FakeGh::new(vec![("access_token", Err("GH_NET".into()))]);
    let (r, slept) = run(&http, &code(5, 900), &|| 0, &|| false);
    assert_eq!(r.unwrap_err(), "GH_NET");
    assert_eq!(slept.len(), 4);
}
