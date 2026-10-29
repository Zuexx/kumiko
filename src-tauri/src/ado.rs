//! Azure DevOps 相關的純函式：判斷遠端網址、組 API 與網頁網址。

use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};

/// 路徑段要編碼的字元：除了 `-._~` 以外的非英數都編碼
const SEGMENT: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'.').remove(b'_').remove(b'~');

#[derive(Debug, Clone, PartialEq)]
pub struct AdoId {
    pub org: String,
    pub project: String,
    pub repo: String,
}

impl AdoId {
    /// 編碼後的專案名稱（放進網址路徑用）
    pub fn project_seg(&self) -> String {
        enc(&self.project)
    }

    /// 專案 REST API 網址；path 不含 api-version
    pub fn api(&self, path: &str) -> String {
        format!(
            "https://dev.azure.com/{}/{}/_apis/git/repositories/{}/{}",
            self.org,
            enc(&self.project),
            enc(&self.repo),
            path
        )
    }
}

/// 組織層級的 API 網址（例如專案清單）
pub fn org_url(org: &str, path: &str) -> String {
    format!("https://dev.azure.com/{org}/_apis/{path}")
}

/// 網頁上的 PR 網址
pub fn web_pr_url(id: &AdoId, number: u64) -> String {
    format!(
        "https://dev.azure.com/{}/{}/_git/{}/pullrequest/{}",
        id.org,
        enc(&id.project),
        enc(&id.repo),
        number
    )
}

fn enc(s: &str) -> String {
    utf8_percent_encode(s, SEGMENT).to_string()
}

/// 解碼一個路徑段；空字串視為不合法
fn dec(s: &str) -> Option<String> {
    let v = percent_decode_str(s).decode_utf8().ok()?.into_owned();
    (!v.is_empty()).then_some(v)
}

/// 從遠端網址取出 Azure DevOps 儲存庫；不是 Azure DevOps 回傳 None。
/// 支援 dev.azure.com（https／scp）、ssh.dev.azure.com、舊式 <org>.visualstudio.com。
pub fn parse_ado_remote(url: &str) -> Option<AdoId> {
    let u = url.trim();
    let scheme = ["https://", "http://", "ssh://", "git://"].iter().find_map(|p| u.strip_prefix(p));
    let (host, path) = if let Some(rest) = scheme {
        let (hostpart, path) = rest.split_once('/')?;
        let host = hostpart.rsplit_once('@').map_or(hostpart, |(_, h)| h);
        (host.split(':').next()?.to_ascii_lowercase(), path)
    } else {
        // scp 形式：git@ssh.dev.azure.com:v3/org/project/repo
        let (hostpart, path) = u.split_once(':')?;
        (hostpart.rsplit_once('@').map_or(hostpart, |(_, h)| h).to_ascii_lowercase(), path)
    };
    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let segs: Vec<&str> = path.split('/').collect();

    let (org, project, repo) = if host == "ssh.dev.azure.com" {
        match segs.as_slice() {
            ["v3", o, p, r] => (*o, *p, *r),
            _ => return None,
        }
    } else if host == "dev.azure.com" {
        match segs.as_slice() {
            [o, p, "_git", r] => (*o, *p, *r),
            _ => return None,
        }
    } else if let Some(org) = host.strip_suffix(".visualstudio.com") {
        let rest = match segs.as_slice() {
            ["DefaultCollection", rest @ ..] => rest,
            all => all,
        };
        match rest {
            [p, "_git", r] => (org, *p, *r),
            _ => return None,
        }
    } else {
        return None;
    };
    Some(AdoId {
        org: dec(org)?.to_ascii_lowercase(),
        project: dec(project)?,
        repo: dec(repo)?,
    })
}

/// 從 connectionData 取出 (使用者 id, 顯示名稱, email)
pub fn parse_connection(v: &serde_json::Value) -> Option<(String, String, String)> {
    let u = v.get("authenticatedUser")?;
    let id = u.get("id")?.as_str()?.to_string();
    let name = u.get("providerDisplayName").and_then(|x| x.as_str()).unwrap_or_default().to_string();
    let email = u
        .pointer("/properties/Account/$value")
        .and_then(|x| x.as_str())
        .unwrap_or_default()
        .to_string();
    Some((id, name, email))
}

/// 網頁上的儲存庫網址
pub fn web_repo_url(id: &AdoId) -> String {
    format!("https://dev.azure.com/{}/{}/_git/{}", id.org, enc(&id.project), enc(&id.repo))
}

/// 頭像網址：解析後只認 https 的 dev.azure.com／<org>.visualstudio.com（避免把權杖送到別處）。
/// 開頭可帶 `ado:`。
pub fn avatar_url(url: &str) -> Option<reqwest::Url> {
    let raw = url.trim();
    let u = reqwest::Url::parse(raw.strip_prefix("ado:").unwrap_or(raw)).ok()?;
    let host = u.host_str()?;
    let ok = u.scheme() == "https"
        && u.username().is_empty()
        && u.password().is_none()
        && (host == "dev.azure.com" || host.strip_suffix(".visualstudio.com").is_some_and(|o| !o.is_empty() && !o.contains('.')));
    ok.then_some(u)
}

/// 頭像網址所屬的組織
pub fn avatar_org(url: &str) -> Option<String> {
    let u = avatar_url(url)?;
    let host = u.host_str()?;
    let org = if host == "dev.azure.com" {
        u.path_segments()?.next()?.to_string()
    } else {
        host.strip_suffix(".visualstudio.com")?.to_string()
    };
    (!org.is_empty()).then(|| org.to_ascii_lowercase())
}
