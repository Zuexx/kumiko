//! GitHub PR 讀取（走 REST／GraphQL API，帶 Kumiko 帳號的權杖）。

use crate::github::{
    detail_query, list_query, parse_detail, parse_file, parse_list, parse_repo, GhRepo, PrDetail, PrFile,
    PrSummary, RepoId, REPO_Q,
};
use crate::ado_pr::{valid_ref, valid_sha};
use crate::git::git;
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

/// 照 `Link` 標頭取完所有頁；只跟著 GitHub API 的網址，權杖不會送到別的主機
pub fn files_with(http: &dyn GhHttp, token: &str, id: &RepoId, number: u64) -> Result<Vec<PrFile>, String> {
    let mut url = Some(format!("{API}/repos/{}/{}/pulls/{number}/files?per_page=100", id.owner, id.name));
    let mut files = vec![];
    while let Some(u) = url {
        if !u.starts_with(&format!("{API}/")) {
            return Err(tr!("GitHub 回傳的分頁網址不正確", "GitHub returned an invalid page URL").into());
        }
        let (page, next) = call_json(http, "GET", &u, token, None)?;
        let items = page.as_array().ok_or(tr!("GitHub 回傳的檔案清單格式不正確", "GitHub returned a malformed file list"))?;
        files.extend(items.iter().map(parse_file));
        url = next;
    }
    Ok(files)
}

fn repo_url(id: &RepoId, path: &str) -> String {
    format!("{API}/repos/{}/{}/{path}", id.owner, id.name)
}

#[allow(clippy::too_many_arguments)]
pub fn create_with(
    http: &dyn GhHttp,
    token: &str,
    id: &RepoId,
    head: &str,
    base: &str,
    title: &str,
    body: &str,
    draft: bool,
) -> Result<u64, String> {
    let payload = json!({ "head": head, "base": base, "title": title, "body": body, "draft": draft });
    let (v, _) = call_json(http, "POST", &repo_url(id, "pulls"), token, Some(&payload))?;
    v["number"].as_u64().ok_or_else(|| tr!("GitHub 回傳的資料格式不正確", "GitHub returned malformed data").to_string())
}

const PR_ID_Q: &str = "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){id}}}";
const AUTO_ON_Q: &str = "mutation($id:ID!,$method:PullRequestMergeMethod!){enablePullRequestAutoMerge(input:{pullRequestId:$id,mergeMethod:$method}){clientMutationId}}";
const AUTO_OFF_Q: &str = "mutation($id:ID!){disablePullRequestAutoMerge(input:{pullRequestId:$id}){clientMutationId}}";
const READY_Q: &str = "mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){clientMutationId}}";

/// GraphQL 的 mutation 要 PR 的 node id
fn pr_node_id(http: &dyn GhHttp, token: &str, id: &RepoId, n: u64) -> Result<String, String> {
    let mut v = vars(id);
    v["number"] = json!(n);
    let d = graphql(http, token, PR_ID_Q, v)?;
    d["repository"]["pullRequest"]["id"]
        .as_str()
        .map(String::from)
        .ok_or_else(|| tr!("找不到這個 PR", "PR not found").to_string())
}

fn mutate(http: &dyn GhHttp, token: &str, id: &RepoId, n: u64, query: &str, extra: Value) -> Result<(), String> {
    let mut v = json!({ "id": pr_node_id(http, token, id, n)? });
    if let (Some(o), Some(e)) = (v.as_object_mut(), extra.as_object()) {
        o.extend(e.clone());
    }
    graphql(http, token, query, v).map(|_| ())
}

pub fn merge_with(
    http: &dyn GhHttp,
    token: &str,
    id: &RepoId,
    n: u64,
    way: &str,
    auto: bool,
    expect_head: Option<&str>,
) -> Result<(), String> {
    if !matches!(way, "merge" | "squash" | "rebase") {
        return Err(trf!("不認得的合併方式：{way}", "Unknown merge method: {way}"));
    }
    if auto {
        return mutate(http, token, id, n, AUTO_ON_Q, json!({ "method": way.to_uppercase() }));
    }
    let mut payload = json!({ "merge_method": way });
    if let Some(sha) = expect_head {
        payload["sha"] = json!(sha);
    }
    call_json(http, "PUT", &repo_url(id, &format!("pulls/{n}/merge")), token, Some(&payload)).map(|_| ())
}

pub fn disable_auto_with(http: &dyn GhHttp, token: &str, id: &RepoId, n: u64) -> Result<(), String> {
    mutate(http, token, id, n, AUTO_OFF_Q, json!({}))
}

pub fn review_with(http: &dyn GhHttp, token: &str, id: &RepoId, n: u64, kind: &str, body: &str) -> Result<(), String> {
    let event = match kind {
        "approve" => "APPROVE",
        "request-changes" => "REQUEST_CHANGES",
        "comment" => "COMMENT",
        _ => return Err(trf!("不認得的審查類型：{kind}", "Unknown review type: {kind}")),
    };
    let payload = json!({ "event": event, "body": body });
    call_json(http, "POST", &repo_url(id, &format!("pulls/{n}/reviews")), token, Some(&payload)).map(|_| ())
}

pub fn comment_with(http: &dyn GhHttp, token: &str, id: &RepoId, n: u64, body: &str) -> Result<(), String> {
    let payload = json!({ "body": body });
    call_json(http, "POST", &repo_url(id, &format!("issues/{n}/comments")), token, Some(&payload)).map(|_| ())
}

pub fn ready_with(http: &dyn GhHttp, token: &str, id: &RepoId, n: u64) -> Result<(), String> {
    mutate(http, token, id, n, READY_Q, json!({}))
}

pub fn update_branch_with(http: &dyn GhHttp, token: &str, id: &RepoId, n: u64) -> Result<(), String> {
    call_json(http, "PUT", &repo_url(id, &format!("pulls/{n}/update-branch")), token, None).map(|_| ())
}

pub fn rerun_with(http: &dyn GhHttp, token: &str, id: &RepoId, run_ids: &[u64]) -> Result<(), String> {
    let mut ids = run_ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    for run in ids {
        call_json(http, "POST", &repo_url(id, &format!("actions/runs/{run}/rerun-failed-jobs")), token, None)?;
    }
    Ok(())
}

/// 取出 PR 的分支並切換過去。同儲存庫：用同名分支（沒有就建追蹤分支）；
/// 分叉來的（或分叉已刪）：用 `pr-{n}`，內容取自 `refs/pull/{n}/head`，不設上游。
/// 先判斷本機分支能不能安全切換，分岔就不動 HEAD。
pub fn checkout_with(
    http: &dyn GhHttp,
    token: &str,
    repo: &str,
    remote: &str,
    id: &RepoId,
    n: u64,
) -> Result<(), String> {
    let (pr, _) = call_json(http, "GET", &repo_url(id, &format!("pulls/{n}")), token, None)?;
    let head_ref = pr["head"]["ref"].as_str().unwrap_or("");
    let sha = pr["head"]["sha"].as_str().unwrap_or("");
    if head_ref.is_empty()
        || head_ref.starts_with('-')
        || !valid_ref(&format!("refs/heads/{head_ref}"))
        || !valid_sha(sha)
    {
        return Err(tr!("GitHub 回傳的分支名稱不正確", "GitHub returned an invalid branch name").into());
    }
    let same_repo = match (pr["head"]["repo"]["full_name"].as_str(), pr["base"]["repo"]["full_name"].as_str()) {
        (Some(h), Some(b)) => h.eq_ignore_ascii_case(b),
        _ => false,
    };
    let (branch, source, tracking) = if same_repo {
        (head_ref.to_string(), format!("refs/heads/{head_ref}"), format!("refs/remotes/{remote}/{head_ref}"))
    } else {
        (format!("pr-{n}"), format!("refs/pull/{n}/head"), format!("refs/remotes/{remote}/pr/{n}"))
    };
    git(repo, &["fetch", "--quiet", "--no-tags", remote, "--", &format!("+{source}:{tracking}")])?;
    if git(repo, &["rev-parse", "--verify", "-q", &format!("refs/heads/{branch}")]).is_ok() {
        let local = format!("refs/heads/{branch}");
        let ancestor = |a: &str, b: &str| git(repo, &["merge-base", "--is-ancestor", a, b]).is_ok();
        let contains = ancestor(&tracking, &local);
        if !contains && !ancestor(&local, &tracking) {
            return Err(trf!("本機的 {branch} 有自己的提交，和 PR 不同步，沒有切換", "Local {branch} has its own commits and is out of sync with the PR, so it wasn't switched"));
        }
        git(repo, &["checkout", "--quiet", &branch, "--"])?;
        if !contains {
            git(repo, &["merge", "--ff-only", "--quiet", &tracking])?;
        }
    } else if same_repo {
        git(repo, &["checkout", "--quiet", "-b", &branch, "--track", &tracking])?;
    } else {
        let start = format!("{remote}/pr/{n}");
        git(repo, &["checkout", "--quiet", "--no-track", "-b", &branch, &start])?;
    }
    Ok(())
}
