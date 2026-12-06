use serde_json::Value;
use std::time::Duration;

const AVATAR_MAX: usize = crate::ado_pr::AVATAR_MAX;
pub const API_VERSION: &str = "7.1";
const SOURCE_BRANCH_MOVED_WHILE_SUBMITTING: &str = "TF401192";

pub trait Http: Send + Sync {
    fn send(&self, method: &str, url: &str, body: Option<&Value>) -> Result<(u16, String), String>;
    fn image_with_content_type(&self, url: &str) -> Result<(String, Vec<u8>), String>;
}

pub struct Reqwest {
    token: String,
}

impl Reqwest {
    pub fn new(token: String) -> Self {
        Self { token }
    }

    fn client() -> Result<reqwest::blocking::Client, String> {
        reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|_| "ADO_NET".to_string())
    }
}

impl Http for Reqwest {
    fn send(&self, method: &str, url: &str, body: Option<&Value>) -> Result<(u16, String), String> {
        let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
        let mut req = Self::client()?.request(m, url).basic_auth("", Some(&self.token));
        if let Some(b) = body {
            req = req.header("Content-Type", "application/json").body(b.to_string());
        }
        let res = req.send().map_err(|_| "ADO_NET".to_string())?;
        let status = res.status().as_u16();
        let text = res.text().map_err(|_| "ADO_NET".to_string())?;
        Ok((status, text))
    }

    fn image_with_content_type(&self, url: &str) -> Result<(String, Vec<u8>), String> {
        let res = Self::client()?
            .get(url)
            .basic_auth("", Some(&self.token))
            .send()
            .map_err(|_| "ADO_NET".to_string())?;
        let status = res.status().as_u16();
        if status == 203 || status == 401 {
            return Err("ADO_AUTH".into());
        }
        if !res.status().is_success() {
            return Err("ADO_NOT_FOUND".into());
        }
        let ct = res
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        if !ct.to_ascii_lowercase().starts_with("image/") {
            return Err("ADO_AUTH".into());
        }
        let mut data = Vec::new();
        std::io::Read::read_to_end(&mut std::io::Read::take(res, AVATAR_MAX as u64 + 1), &mut data)
            .map_err(|_| "ADO_NET".to_string())?;
        if data.len() > AVATAR_MAX {
            return Err(tr!("頭像檔案太大", "Avatar file is too large").into());
        }
        Ok((ct, data))
    }
}

fn with_api_version(url: &str) -> String {
    if url.contains("api-version=") {
        url.to_string()
    } else if url.contains('?') {
        format!("{url}&api-version={API_VERSION}")
    } else {
        format!("{url}?api-version={API_VERSION}")
    }
}

fn server_message(body: &str) -> Option<String> {
    serde_json::from_str::<Value>(body)
        .ok()?
        .get("message")?
        .as_str()
        .map(String::from)
}

pub fn call(http: &dyn Http, method: &str, url: &str, body: Option<&Value>) -> Result<Value, String> {
    let (status, text) = http.send(method, &with_api_version(url), body)?;
    if status == 203 || status == 401 || text.trim_start().starts_with('<') {
        return Err("ADO_AUTH".into());
    }
    match status {
        403 => return Err("ADO_SCOPE".into()),
        404 => return Err("ADO_NOT_FOUND".into()),
        _ => {}
    }
    let msg = server_message(&text);
    let ok = (200..300).contains(&status);
    if status == 409
        || (!ok && text.contains(SOURCE_BRANCH_MOVED_WHILE_SUBMITTING))
        || (status == 400 && msg.as_deref().is_some_and(|m| m.contains("lastMergeSourceCommit")))
    {
        return Err("ADO_STALE".into());
    }
    if ok {
        if text.trim().is_empty() {
            return Ok(Value::Null);
        }
        return serde_json::from_str(&text).map_err(|_| tr!("伺服器回應格式不正確", "Unexpected server response").to_string());
    }
    Err(msg.unwrap_or_else(|| trf!("伺服器回應 {status}", "Server responded {status}")))
}
