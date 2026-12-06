use crate::github_http::*;
use std::cell::RefCell;
use std::sync::Mutex;

const USER: &str = include_str!("../tests/fixtures/gh_user.json");

type Rule = (String, Result<Res, String>);
type Logged = (String, Vec<(String, String)>);

struct FakeGh {
    rules: Mutex<Vec<Rule>>,
    log: Mutex<Vec<Logged>>,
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
        let more_replies_queued_for_url = rules.iter().filter(|(k, _)| url.contains(k.as_str())).count() > 1;
        if more_replies_queued_for_url { rules.remove(i).1 } else { rules[i].1.clone() }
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

fn wait_token_and_seconds_slept(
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
    let (r, slept) = wait_token_and_seconds_slept(&http, &code(5, 900), &|| 0, &|| false);
    assert_eq!(r.unwrap(), "gho_x");
    assert_eq!(slept, vec![5, 5, 5]);
}

#[test]
fn wait_slow_down_lengthens() {
    let http = FakeGh::new(vec![("access_token", ok(SLOW)), ("access_token", ok(TOKEN))]);
    let (r, slept) = wait_token_and_seconds_slept(&http, &code(5, 900), &|| 0, &|| false);
    assert_eq!(r.unwrap(), "gho_x");
    assert_eq!(slept, vec![5, 10]);
}

#[test]
fn wait_expired_by_github_or_past_expires_in_without_polling() {
    let http = FakeGh::new(vec![("access_token", ok(r#"{"error":"expired_token"}"#))]);
    assert_eq!(wait_token_and_seconds_slept(&http, &code(5, 900), &|| 0, &|| false).0.unwrap_err(), "GH_DEVICE_EXPIRED");
    let http = FakeGh::new(vec![("access_token", ok(TOKEN))]);
    let (r, _) = wait_token_and_seconds_slept(&http, &code(5, 900), &|| 901, &|| false);
    assert_eq!(r.unwrap_err(), "GH_DEVICE_EXPIRED");
    assert!(http.log.lock().unwrap().is_empty());
}

#[test]
fn wait_denied() {
    let http = FakeGh::new(vec![("access_token", ok(r#"{"error":"access_denied"}"#))]);
    assert_eq!(wait_token_and_seconds_slept(&http, &code(5, 900), &|| 0, &|| false).0.unwrap_err(), "GH_DEVICE_DENIED");
}

#[test]
fn wait_cancelled() {
    let http = FakeGh::new(vec![("access_token", ok(TOKEN))]);
    let (r, _) = wait_token_and_seconds_slept(&http, &code(5, 900), &|| 0, &|| true);
    assert_eq!(r.unwrap_err(), "CANCELLED");
    assert!(http.log.lock().unwrap().is_empty());
}

#[test]
fn network_errors_never_echo_the_url_or_token() {
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let url = format!("http://{closed}/x?secret=URL-SECRET");
    assert_eq!(Reqwest.get(&url, "TOKEN-SECRET"), Err("GH_NET".into()));
    assert_eq!(Reqwest.send("GET", &url, "TOKEN-SECRET", None), Err("GH_NET".into()));
    assert_eq!(Reqwest.post_form(&url, &[("k", "TOKEN-SECRET")]), Err("GH_NET".into()));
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
    let (r, slept) = wait_token_and_seconds_slept(&http, &code(5, 900), &|| 0, &|| false);
    assert_eq!(r.unwrap(), "gho_x");
    assert_eq!(slept, vec![5; 6]);
}

#[test]
fn wait_fails_after_four_transient_in_a_row() {
    let http = FakeGh::new(vec![("access_token", Err("GH_NET".into()))]);
    let (r, slept) = wait_token_and_seconds_slept(&http, &code(5, 900), &|| 0, &|| false);
    assert_eq!(r.unwrap_err(), "GH_NET");
    assert_eq!(slept.len(), 4);
}

use serde_json::{json, Value};

type Call = (String, String, Option<Value>);

struct SameReplyRecordingSends {
    calls: Mutex<Vec<Call>>,
    res: Result<Res, String>,
}

impl SameReplyRecordingSends {
    fn new(status: u16, body: &str) -> Self {
        Self { calls: Mutex::new(vec![]), res: Ok(Res { status, body: body.into(), next: None }) }
    }
}

impl GhHttp for SameReplyRecordingSends {
    fn get(&self, _: &str, _: &str) -> Result<Res, String> {
        Err("GH_NET".into())
    }
    fn post_form(&self, _: &str, _: &[(&str, &str)]) -> Result<Res, String> {
        Err("GH_NET".into())
    }
    fn send(&self, method: &str, url: &str, _token: &str, body: Option<&Value>) -> Result<Res, String> {
        self.calls.lock().unwrap().push((method.into(), url.into(), body.cloned()));
        self.res.clone()
    }
}

fn call(status: u16, body: &str) -> Result<(Value, Option<String>), String> {
    call_json(&SameReplyRecordingSends::new(status, body), "GET", "https://api.github.com/x", "t", None)
}

#[test]
fn call_json_maps_status() {
    assert_eq!(call(401, "").unwrap_err(), "GH_AUTH_EXPIRED");
    assert_eq!(call(403, "").unwrap_err(), "GH_NO_ACCESS");
    assert_eq!(call(404, "").unwrap_err(), "GH_NO_ACCESS");
    assert_eq!(call(403, r#"{"message":"Resource not accessible"}"#).unwrap_err(), "GH_NO_ACCESS");
    assert_eq!(call(409, "").unwrap_err(), "GH_STALE");
    assert_eq!(call(422, r#"{"message":"Validation Failed"}"#).unwrap_err(), "Validation Failed");
    assert_eq!(call(204, "").unwrap(), (Value::Null, None));
    assert_eq!(call(200, r#"{"a":1}"#).unwrap().0, json!({"a":1}));
}

#[test]
fn call_json_passes_method_url_body() {
    let rec = SameReplyRecordingSends::new(200, "{}");
    let b = json!({"k": "v"});
    call_json(&rec, "PUT", "https://api.github.com/y", "t", Some(&b)).unwrap();
    assert_eq!(
        rec.calls.lock().unwrap()[0],
        ("PUT".to_string(), "https://api.github.com/y".to_string(), Some(b))
    );
}

#[test]
fn call_json_net_error_passes_through() {
    let rec = SameReplyRecordingSends { calls: Mutex::new(vec![]), res: Err("GH_NET".into()) };
    assert_eq!(call_json(&rec, "GET", "u", "t", None).unwrap_err(), "GH_NET");
}

#[test]
fn graphql_sends_query_and_vars() {
    let rec = SameReplyRecordingSends::new(200, r#"{"data":{"x":1}}"#);
    let v = graphql(&rec, "t", "q", json!({"a":1})).unwrap();
    assert_eq!(v, json!({"x":1}));
    assert_eq!(
        rec.calls.lock().unwrap()[0],
        (
            "POST".to_string(),
            "https://api.github.com/graphql".to_string(),
            Some(json!({"query":"q","variables":{"a":1}}))
        )
    );
}

#[test]
fn graphql_forbidden_is_no_access() {
    for t in ["FORBIDDEN", "NOT_FOUND"] {
        let body = json!({"errors":[{"type":t,"message":"nope"}]}).to_string();
        let rec = SameReplyRecordingSends::new(200, &body);
        assert_eq!(graphql(&rec, "t", "q", json!({})).unwrap_err(), "GH_NO_ACCESS");
    }
    let rec = SameReplyRecordingSends::new(200, r#"{"errors":[{"message":"boom"}]}"#);
    assert_eq!(graphql(&rec, "t", "q", json!({})).unwrap_err(), "boom");
}

#[test]
fn graphql_401_is_expired() {
    let rec = SameReplyRecordingSends::new(401, r#"{"message":"Bad credentials"}"#);
    assert_eq!(graphql(&rec, "t", "q", json!({})).unwrap_err(), "GH_AUTH_EXPIRED");
}

#[test]
fn call_json_403_rate_limit_keeps_github_message() {
    let m = "API rate limit exceeded for user ID 1.";
    assert_eq!(call(403, &json!({ "message": m }).to_string()).unwrap_err(), m);
    let m2 = "You have exceeded a secondary Rate Limit.";
    assert_eq!(call(403, &json!({ "message": m2 }).to_string()).unwrap_err(), m2);
}
