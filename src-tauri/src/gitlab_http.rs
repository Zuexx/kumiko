use serde_json::Value;
use std::time::Duration;

pub const GL_AUTH: &str = "GL_AUTH";
pub const GL_FORBIDDEN: &str = "GL_FORBIDDEN";
pub const GL_NOT_FOUND: &str = "GL_NOT_FOUND";
pub const GL_UNREACHABLE: &str = "GL_UNREACHABLE";
pub const GL_NET: &str = "GL_NET";
pub const GL_NOT_GITLAB: &str = "GL_NOT_GITLAB";
pub const GL_SCOPE: &str = "GL_SCOPE";
pub const GL_NO_ACCOUNT: &str = "GL_NO_ACCOUNT";

#[derive(Debug, Clone, PartialEq)]
pub struct GlRes {
    pub status: u16,
    pub body: String,
    pub next: Option<String>,
}

pub trait GlHttp: Send + Sync {
    fn send(&self, method: &str, url: &str, body: Option<&Value>) -> Result<GlRes, String>;
    fn image(&self, url: &str) -> Result<(String, Vec<u8>), String>;
}

pub const AVATAR_MAX: usize = 1024 * 1024;

pub struct Reqwest {
    token: String,
}

impl Reqwest {
    pub fn new(token: String) -> Self {
        Self { token }
    }
}

pub(crate) fn same_origin(a: &reqwest::Url, b: &reqwest::Url) -> bool {
    a.scheme() == b.scheme() && a.host_str() == b.host_str() && a.port_or_known_default() == b.port_or_known_default()
}

fn stay_on_the_same_origin_because_private_token_is_not_stripped() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|a| {
        let first = a.previous().first().cloned();
        if a.previous().len() > 10 || first.is_none_or(|f| !same_origin(&f, a.url())) { a.stop() } else { a.follow() }
    })
}

pub(crate) fn transport_error(e: &reqwest::Error) -> String {
    if e.is_connect() || e.is_timeout() { GL_UNREACHABLE } else { GL_NET }.to_string()
}

impl Reqwest {
    fn client() -> Result<reqwest::blocking::Client, String> {
        reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(20))
            .connect_timeout(Duration::from_secs(8))
            .redirect(stay_on_the_same_origin_because_private_token_is_not_stripped())
            .build()
            .map_err(|_| GL_NET.to_string())
    }
}

impl GlHttp for Reqwest {
    fn image(&self, url: &str) -> Result<(String, Vec<u8>), String> {
        let res = Self::client()?.get(url).header("PRIVATE-TOKEN", &self.token).header("User-Agent", "Kumiko").send().map_err(|e| transport_error(&e))?;
        match res.status().as_u16() {
            401 => return Err(GL_AUTH.into()),
            200..=299 => {}
            _ => return Err(GL_NOT_FOUND.into()),
        }
        let ct = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        let mut data = Vec::new();
        std::io::Read::read_to_end(&mut std::io::Read::take(res, AVATAR_MAX as u64 + 1), &mut data).map_err(|_| GL_NET.to_string())?;
        Ok((ct, data))
    }

    fn send(&self, method: &str, url: &str, body: Option<&Value>) -> Result<GlRes, String> {
        let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| GL_NET.to_string())?;
        let client = Self::client()?;
        let mut req = client.request(m, url).header("PRIVATE-TOKEN", &self.token).header("User-Agent", "Kumiko");
        if let Some(b) = body {
            req = req.json(b);
        }
        let res = req.send().map_err(|e| transport_error(&e))?;
        let status = res.status().as_u16();
        let header = |k: &str| res.headers().get(k).and_then(|v| v.to_str().ok()).map(String::from);
        let next = next_page(url, header("link").as_deref(), header("x-next-page").as_deref());
        let body = res.text().map_err(|e| transport_error(&e))?;
        Ok(GlRes { status, body, next })
    }
}

pub fn next_page(url: &str, link: Option<&str>, x_next_page: Option<&str>) -> Option<String> {
    if let Some(n) = link.and_then(crate::github_http::parse_next) {
        return Some(n);
    }
    let page = x_next_page.map(str::trim).filter(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))?;
    let (base, query) = url.split_once('?').unwrap_or((url, ""));
    let mut parts: Vec<String> = query.split('&').filter(|q| !q.is_empty() && !q.starts_with("page=")).map(String::from).collect();
    parts.push(format!("page={page}"));
    Some(format!("{base}?{}", parts.join("&")))
}

fn server_message(body: &str) -> Option<String> {
    let v: Value = serde_json::from_str(body).ok()?;
    let m = v.get("message").or_else(|| v.get("error"))?;
    Some(m.as_str().map_or_else(|| m.to_string(), String::from))
}

pub fn call(http: &dyn GlHttp, method: &str, url: &str, body: Option<&Value>) -> Result<(Value, Option<String>), String> {
    check(http.send(method, url, body)?)
}

pub fn check(res: GlRes) -> Result<(Value, Option<String>), String> {
    match res.status {
        401 => return Err(GL_AUTH.into()),
        403 => return Err(GL_FORBIDDEN.into()),
        404 => return Err(GL_NOT_FOUND.into()),
        300..=399 => return Err(GL_NOT_GITLAB.into()),
        _ => {}
    }
    if (200..300).contains(&res.status) {
        if res.body.trim().is_empty() {
            return Ok((Value::Null, res.next));
        }
        return serde_json::from_str(&res.body).map(|v| (v, res.next)).map_err(|_| GL_NOT_GITLAB.to_string());
    }
    Err(server_message(&res.body).unwrap_or_else(|| trf!("GitLab 回應 {}", "GitLab responded {}", res.status)))
}

pub fn get(http: &dyn GlHttp, url: &str) -> Result<Value, String> {
    call(http, "GET", url, None).map(|(v, _)| v)
}

const MAX_PAGES_IN_CASE_THE_SERVER_KEEPS_SENDING_NEXT: usize = 100;

pub fn get_all(http: &dyn GlHttp, url: &str) -> Result<Vec<Value>, String> {
    let mut next = Some(url.to_string());
    let mut out = vec![];
    for _ in 0..MAX_PAGES_IN_CASE_THE_SERVER_KEEPS_SENDING_NEXT {
        let Some(u) = next.take() else { break };
        let (v, n) = call(http, "GET", &u, None)?;
        let Value::Array(items) = v else { return Err(GL_NOT_GITLAB.into()) };
        out.extend(items);
        next = n.filter(|n| crate::gitlab::origin_of(n) == crate::gitlab::origin_of(url));
    }
    Ok(out)
}

#[cfg(test)]
#[path = "gitlab_http_tests.rs"]
pub(crate) mod tests;
