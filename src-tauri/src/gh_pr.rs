//! GitHub PR 讀取（走 REST／GraphQL API，帶 Kumiko 帳號的權杖）。

use crate::github::{
    detail_query, list_query, parse_detail, parse_file, parse_list, parse_repo, GhRepo, PrDetail, PrFile,
    PrSummary, RepoId, REPO_Q,
};
use crate::github_http::{call_json, graphql, GhHttp, API};
use serde_json::{json, Value};

fn vars(id: &RepoId) -> Value {
    json!({ "owner": id.owner, "name": id.name })
}

pub fn repo_with(http: &dyn GhHttp, token: &str, id: &RepoId) -> Result<GhRepo, String> {
    Ok(parse_repo(id, &graphql(http, token, REPO_Q, vars(id))?))
}

pub fn list_with(http: &dyn GhHttp, token: &str, id: &RepoId) -> Result<Vec<PrSummary>, String> {
    Ok(parse_list(&graphql(http, token, &list_query(), vars(id))?))
}

pub fn detail_with(http: &dyn GhHttp, token: &str, id: &RepoId, number: u64) -> Result<PrDetail, String> {
    let mut v = vars(id);
    v["number"] = json!(number);
    Ok(parse_detail(&graphql(http, token, &detail_query(), v)?))
}

/// 照 `Link` 標頭取完所有頁
pub fn files_with(http: &dyn GhHttp, token: &str, id: &RepoId, number: u64) -> Result<Vec<PrFile>, String> {
    let mut url = Some(format!("{API}/repos/{}/{}/pulls/{number}/files?per_page=100", id.owner, id.name));
    let mut files = vec![];
    while let Some(u) = url {
        let (page, next) = call_json(http, "GET", &u, token, None)?;
        files.extend(page.as_array().map(Vec::as_slice).unwrap_or(&[]).iter().map(parse_file));
        url = next;
    }
    Ok(files)
}
