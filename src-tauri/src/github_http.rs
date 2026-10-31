//! GitHub 的 HTTP 層：`GhHttp` 介面（測試可替換）、狀態對應與 device flow 輪詢。

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

pub const CLIENT_ID: &str = "Ov23li173heSl5vuodER";
pub const SCOPE: &str = "repo read:org workflow";
pub const API: &str = "https://api.github.com";
const DEVICE_CODE_URL: &str = "https://github.com/login/device/code";
const TOKEN_URL: &str = "https://github.com/login/oauth/access_token";

#[derive(Debug, Clone, PartialEq)]
pub struct Res {
    pub status: u16,
    pub body: String,
    /// `Link` 標頭裡 `rel="next"` 的網址
    pub next: Option<String>,
}

pub trait GhHttp: Send + Sync {
    /// 連線失敗回 `GH_NET`
    fn get(&self, url: &str, token: &str) -> Result<Res, String>;
    fn post_form(&self, url: &str, form: &[(&str, &str)]) -> Result<Res, String>;
    /// 帶權杖的 JSON 請求（GET／POST／PUT／DELETE）；有 body 時以 JSON 送出
    fn send(&self, _method: &str, _url: &str, _token: &str, _body: Option<&Value>) -> Result<Res, String> {
        Err("GH_NET".into())
    }
}

pub struct Reqwest;

impl Reqwest {
    fn client() -> Result<reqwest::blocking::Client, String> {
        reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|_| "GH_NET".to_string())
    }
}

fn finish(res: reqwest::blocking::Response) -> Result<Res, String> {
    let status = res.status().as_u16();
    let next = res
        .headers()
        .get("link")
        .and_then(|v| v.to_str().ok())
        .and_then(parse_next);
    // 錯誤不帶原始訊息，避免網址或標頭外洩
    let body = res.text().map_err(|_| "GH_NET".to_string())?;
    Ok(Res { status, body, next })
}

impl GhHttp for Reqwest {
    fn get(&self, url: &str, token: &str) -> Result<Res, String> {
        let res = Self::client()?
            .get(url)
            .bearer_auth(token)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "Kumiko")
            .send()
            .map_err(|_| "GH_NET".to_string())?;
        finish(res)
    }

    fn send(&self, method: &str, url: &str, token: &str, body: Option<&Value>) -> Result<Res, String> {
        let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| "GH_NET".to_string())?;
        let mut req = Self::client()?
            .request(method, url)
            .bearer_auth(token)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "Kumiko");
        if let Some(b) = body {
            req = req.json(b);
        }
        finish(req.send().map_err(|_| "GH_NET".to_string())?)
    }

    fn post_form(&self, url: &str, form: &[(&str, &str)]) -> Result<Res, String> {
        let res = Self::client()?
            .post(url)
            .header("Accept", "application/json")
            .header("User-Agent", "Kumiko")
            .form(form)
            .send()
            .map_err(|_| "GH_NET".to_string())?;
        finish(res)
    }
}

/// 取 `Link` 標頭裡 `rel="next"` 的網址
pub fn parse_next(link: &str) -> Option<String> {
    link.split(',').find_map(|part| {
        let (url, params) = part.split_once(';')?;
        if !params.contains(r#"rel="next""#) {
            return None;
        }
        let url = url.trim().strip_prefix('<')?.strip_suffix('>')?;
        Some(url.to_string())
    })
}

pub(crate) fn server_message(body: &str) -> Option<String> {
    serde_json::from_str::<Value>(body)
        .ok()?
        .get("message")?
        .as_str()
        .map(String::from)
}

/// GET 並把狀態對應成固定錯誤碼；成功回 (JSON, 下一頁網址)
pub fn get_json(http: &dyn GhHttp, url: &str, token: &str) -> Result<(Value, Option<String>), String> {
    let res = http.get(url, token)?;
    if res.status == 401 {
        return Err("GH_AUTH_EXPIRED".into());
    }
    if !(200..300).contains(&res.status) {
        return Err(server_message(&res.body).unwrap_or_else(|| trf!("GitHub 回應 {}", "GitHub responded {}", res.status)));
    }
    let v = serde_json::from_str(&res.body).map_err(|_| tr!("伺服器回應格式不正確", "Unexpected server response").to_string())?;
    Ok((v, res.next))
}

/// 把非 2xx 狀態對應成固定錯誤碼；2xx 回 None
pub(crate) fn status_error(res: &Res) -> Option<String> {
    match res.status {
        200..=299 => None,
        401 => Some("GH_AUTH_EXPIRED".into()),
        // 403 也可能是次數上限：照 GitHub 的說法顯示，不要誤導成沒權限
        403 if server_message(&res.body).is_some_and(|m| m.to_lowercase().contains("rate limit")) => server_message(&res.body),
        403 | 404 => Some("GH_NO_ACCESS".into()),
        409 => Some("GH_STALE".into()),
        s => Some(server_message(&res.body).unwrap_or_else(|| trf!("GitHub 回應 {s}", "GitHub responded {s}"))),
    }
}

/// 帶權杖的 JSON 請求並對應狀態；成功回 (JSON, 下一頁網址)，空回應（204）為 `Null`
pub fn call_json(
    http: &dyn GhHttp,
    method: &str,
    url: &str,
    token: &str,
    body: Option<&Value>,
) -> Result<(Value, Option<String>), String> {
    let res = http.send(method, url, token, body)?;
    if let Some(e) = status_error(&res) {
        return Err(e);
    }
    if res.body.trim().is_empty() {
        return Ok((Value::Null, res.next));
    }
    let v = serde_json::from_str(&res.body).map_err(|_| tr!("伺服器回應格式不正確", "Unexpected server response").to_string())?;
    Ok((v, res.next))
}

/// GraphQL 查詢；回 `data`。權限不足（FORBIDDEN／NOT_FOUND）回 `GH_NO_ACCESS`
pub fn graphql(http: &dyn GhHttp, token: &str, query: &str, vars: Value) -> Result<Value, String> {
    let body = serde_json::json!({ "query": query, "variables": vars });
    let res = http.send("POST", &format!("{API}/graphql"), token, Some(&body))?;
    if let Some(e) = status_error(&res) {
        return Err(e);
    }
    if let Ok(v) = serde_json::from_str::<Value>(&res.body) {
        if matches!(v["errors"][0]["type"].as_str(), Some("FORBIDDEN" | "NOT_FOUND")) {
            return Err("GH_NO_ACCESS".into());
        }
    }
    crate::github::data(&res.body)
}

#[derive(Debug, Clone, PartialEq)]
pub struct User {
    pub login: String,
    pub avatar: String,
}

pub fn me(http: &dyn GhHttp, token: &str) -> Result<User, String> {
    let (v, _) = get_json(http, &format!("{API}/user"), token)?;
    let login = v.get("login").and_then(Value::as_str).ok_or(tr!("伺服器回應格式不正確", "Unexpected server response"))?;
    let avatar = v.get("avatar_url").and_then(Value::as_str).unwrap_or("");
    Ok(User { login: login.into(), avatar: avatar.into() })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCode {
    /// 不送前端
    #[serde(skip_serializing, alias = "device_code")]
    pub device_code: String,
    #[serde(alias = "user_code")]
    pub user_code: String,
    #[serde(alias = "verification_uri")]
    pub verification_uri: String,
    #[serde(alias = "expires_in")]
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Poll {
    Pending,
    SlowDown,
    Token(String),
    Expired,
    Denied,
}

fn post_json(http: &dyn GhHttp, url: &str, form: &[(&str, &str)]) -> Result<Value, String> {
    let res = http.post_form(url, form)?;
    serde_json::from_str(&res.body)
        .map_err(|_| trf!("GitHub 回應 {}", "GitHub responded {}", res.status))
}

pub fn device_start(http: &dyn GhHttp) -> Result<DeviceCode, String> {
    let v = post_json(http, DEVICE_CODE_URL, &[("client_id", CLIENT_ID), ("scope", SCOPE)])?;
    serde_json::from_value(v.clone())
        .map_err(|_| v.get("error_description").and_then(Value::as_str).unwrap_or(tr!("伺服器回應格式不正確", "Unexpected server response")).to_string())
}

pub fn poll_once(http: &dyn GhHttp, device_code: &str) -> Result<Poll, String> {
    let v = post_json(
        http,
        TOKEN_URL,
        &[
            ("client_id", CLIENT_ID),
            ("device_code", device_code),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ],
    )?;
    if let Some(t) = v.get("access_token").and_then(Value::as_str) {
        return Ok(Poll::Token(t.to_string()));
    }
    match v.get("error").and_then(Value::as_str) {
        Some("authorization_pending") => Ok(Poll::Pending),
        Some("slow_down") => Ok(Poll::SlowDown),
        Some("expired_token") => Ok(Poll::Expired),
        Some("access_denied") => Ok(Poll::Denied),
        _ => Err(tr!("伺服器回應格式不正確", "Unexpected server response").into()),
    }
}

/// 連不上或伺服器 5xx：可能只是一時的
fn transient(e: &str) -> bool {
    e == "GH_NET" || ["GitHub 回應 5", "GitHub responded 5"].iter().any(|p| e.strip_prefix(p).is_some_and(|r| r.len() == 2)) // i18n-ok 兩種語言的訊息都認
}

/// 連續幾次一時的失敗之內仍繼續輪詢
const MAX_TRANSIENT: u32 = 3;

/// 輪詢到取得權杖為止。`now` 回傳開始等待後經過的秒數
pub fn wait_token(
    http: &dyn GhHttp,
    code: &DeviceCode,
    sleep: &dyn Fn(u64),
    cancelled: &dyn Fn() -> bool,
    now: &dyn Fn() -> u64,
) -> Result<String, String> {
    let mut interval = code.interval;
    let mut failures = 0;
    loop {
        if cancelled() {
            return Err("CANCELLED".into());
        }
        if now() >= code.expires_in {
            return Err("GH_DEVICE_EXPIRED".into());
        }
        sleep(interval);
        if cancelled() {
            return Err("CANCELLED".into());
        }
        let poll = match poll_once(http, &code.device_code) {
            Err(e) if transient(&e) && failures < MAX_TRANSIENT => {
                failures += 1;
                continue;
            }
            r => r?,
        };
        failures = 0;
        match poll {
            Poll::Token(t) => return Ok(t),
            Poll::Pending => {}
            Poll::SlowDown => interval += 5,
            Poll::Expired => return Err("GH_DEVICE_EXPIRED".into()),
            Poll::Denied => return Err("GH_DEVICE_DENIED".into()),
        }
    }
}
