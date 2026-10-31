//! Azure DevOps 的 HTTP 層：`Http` 介面（測試可替換）與回應狀態對應。

use serde_json::Value;
use std::time::Duration;

const AVATAR_MAX: usize = crate::ado_pr::AVATAR_MAX;
pub const API_VERSION: &str = "7.1";

pub trait Http: Send + Sync {
    /// 回傳 (狀態碼, 內容)；連線失敗回 `ADO_NET`
    fn send(&self, method: &str, url: &str, body: Option<&Value>) -> Result<(u16, String), String>;
    /// 下載二進位（頭像用），回傳 (content-type, 內容)
    fn bytes(&self, url: &str) -> Result<(String, Vec<u8>), String>;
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
        // 錯誤訊息不帶原始錯誤，避免網址或標頭外洩
        let res = req.send().map_err(|_| "ADO_NET".to_string())?;
        let status = res.status().as_u16();
        let text = res.text().map_err(|_| "ADO_NET".to_string())?;
        Ok((status, text))
    }

    fn bytes(&self, url: &str) -> Result<(String, Vec<u8>), String> {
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
        // 登入頁等非圖片內容視為權杖失效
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

/// 呼叫 API 並把狀態對應成固定錯誤代碼；成功回 JSON（204 回 Null）
pub fn call(http: &dyn Http, method: &str, url: &str, body: Option<&Value>) -> Result<Value, String> {
    let (status, text) = http.send(method, &with_api_version(url), body)?;
    // 壞掉或過期的權杖常回 203 + HTML 登入頁，而不是 401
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
    // TF401192：來源分支在送出期間又有新提交
    if status == 409
        || (!ok && text.contains("TF401192"))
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
