//! GitHub 相關的純函式：判斷遠端網址、GraphQL 查詢與回應解析、gh 寫入指令的參數。

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, PartialEq)]
pub struct RepoId {
    pub host: String,
    pub owner: String,
    pub name: String,
}

impl RepoId {
    /// gh -R 用的 HOST/OWNER/REPO
    pub fn slug(&self) -> String {
        format!("{}/{}/{}", self.host, self.owner, self.name)
    }
}

/// 從遠端網址取出 GitHub 儲存庫；不是 GitHub（主機名稱不含 github）回傳 None。
pub fn parse_remote(url: &str) -> Option<RepoId> {
    let u = url.trim();
    let scheme = ["https://", "http://", "ssh://", "git://"].iter().find_map(|p| u.strip_prefix(p));
    let (host, path) = if let Some(rest) = scheme {
        let (hostpart, path) = rest.split_once('/')?;
        let host = hostpart.rsplit_once('@').map_or(hostpart, |(_, h)| h);
        (host.split(':').next()?, path)
    } else {
        // scp 形式：git@github.com:owner/repo.git
        let (hostpart, path) = u.split_once(':')?;
        (hostpart.rsplit_once('@').map_or(hostpart, |(_, h)| h), path)
    };
    let host = host.to_ascii_lowercase();
    if !host.contains("github") {
        return None;
    }
    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let mut it = path.split('/');
    let (owner, name) = (it.next()?, it.next()?);
    if owner.is_empty() || name.is_empty() || it.next().is_some() {
        return None;
    }
    Some(RepoId { host, owner: owner.into(), name: name.into() })
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Person {
    pub login: String,
    pub avatar: String,
}

pub fn s(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or("").to_string()
}

/// 帳號被刪掉時 GitHub 回傳 null，顯示成 ghost
pub fn person(v: &Value) -> Person {
    if v.is_null() {
        return Person { login: "ghost".into(), avatar: String::new() };
    }
    Person { login: s(v, "login"), avatar: s(v, "avatarUrl") }
}

pub fn nodes(v: &Value) -> &[Value] {
    v["nodes"].as_array().map(|a| a.as_slice()).unwrap_or(&[])
}

/// 解析 gh api graphql 的輸出，有錯誤時回傳第一個錯誤訊息。
pub fn data(raw: &str) -> Result<Value, String> {
    let v: Value = serde_json::from_str(raw).map_err(|e| format!("看不懂 GitHub 的回應：{e}"))?;
    if let Some(msg) = v["errors"][0]["message"].as_str() {
        return Err(msg.to_string());
    }
    Ok(v["data"].clone())
}

pub fn graphql_args(id: &RepoId, query: &str, number: Option<u64>) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "api".into(), "graphql".into(), "--hostname".into(), id.host.clone(),
        "-f".into(), format!("query={query}"),
        "-f".into(), format!("owner={}", id.owner),
        "-f".into(), format!("name={}", id.name),
    ];
    if let Some(n) = number {
        a.push("-F".into());
        a.push(format!("number={n}"));
    }
    a
}

pub const REPO_Q: &str = "query($owner:String!,$name:String!){viewer{login} repository(owner:$owner,name:$name){defaultBranchRef{name} mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed autoMergeAllowed}}";

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GhRepo {
    pub host: String,
    pub owner: String,
    pub name: String,
    pub default_branch: String,
    /// 儲存庫允許的合併方式：merge／squash／rebase
    pub merge_ways: Vec<String>,
    pub auto_merge: bool,
    /// 目前登入的帳號
    pub viewer: String,
}

pub fn parse_repo(id: &RepoId, d: &Value) -> GhRepo {
    let r = &d["repository"];
    let mut ways = vec![];
    for (k, w) in [("mergeCommitAllowed", "merge"), ("squashMergeAllowed", "squash"), ("rebaseMergeAllowed", "rebase")] {
        if r[k].as_bool().unwrap_or(false) {
            ways.push(w.to_string());
        }
    }
    GhRepo {
        host: id.host.clone(),
        owner: id.owner.clone(),
        name: id.name.clone(),
        default_branch: r["defaultBranchRef"]["name"].as_str().unwrap_or("main").to_string(),
        merge_ways: ways,
        auto_merge: r["autoMergeAllowed"].as_bool().unwrap_or(false),
        viewer: s(&d["viewer"], "login"),
    }
}
