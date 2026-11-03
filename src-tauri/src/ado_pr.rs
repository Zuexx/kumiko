//! Azure DevOps 的 PR 讀取：清單、詳情、討論串、原則評估與頭像。

use crate::accounts::account_for;
use crate::ado::{web_pr_url, AdoId};
use crate::ado_http::{call, Http};
use crate::git::git;
use crate::github::{s, Person, PrCheck, PrCommit, PrDetail, PrFile, PrSummary};
use base64::Engine;
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use serde::Serialize;
use serde_json::Value;
use std::path::Path;

const REVIEWERS_TYPE: &str = "fa4e907d-c16b-4a4c-9dfa-4906e5d171dd";
const BUILD_TYPE: &str = "0609b952-1397-4640-95ec-e00a01b2c241";
const MERGE_STRATEGY_TYPE: &str = "fa4e907d-c16b-4a4c-9dfa-4916e5d171ab";
const LIST_LIMIT: usize = 50;

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct AdoVote {
    pub person: Person,
    pub id: String,
    pub vote: i32,
    pub required: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct AdoPolicy {
    pub name: String,
    /// reviewers／build／other
    pub kind: String,
    /// ok／run／bad／na
    pub state: String,
    pub blocking: bool,
    pub url: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AdoPrInfo {
    pub votes: Vec<AdoVote>,
    pub my_vote: i32,
    pub policies: Vec<AdoPolicy>,
    pub merge_ways: Vec<String>,
    pub conflicts: bool,
    pub source_commit: String,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct ThreadComment {
    pub id: u64,
    pub author: Person,
    pub body: String,
    pub at: String,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct PrThread {
    pub id: u64,
    /// active／resolved
    pub status: String,
    pub system: bool,
    pub path: Option<String>,
    /// new／old
    pub side: Option<String>,
    pub start: Option<u32>,
    pub end: Option<u32>,
    pub comments: Vec<ThreadComment>,
}

pub fn ado_person(v: &Value) -> Person {
    Person { login: s(v, "displayName"), avatar: format!("ado:{}", s(v, "imageUrl")) }
}

/// 來自分叉儲存庫的 PR（來源分支不在 origin）
fn is_fork(pr: &Value) -> bool {
    !pr["forkSource"].is_null()
}

fn strip_ref(r: &str) -> String {
    r.strip_prefix("refs/heads/").unwrap_or(r).to_string()
}

/// 原則評估轉成 AdoPolicy；`org`／`project` 用來組建置結果網址
pub fn parse_policies(v: &Value, id: &AdoId) -> Vec<AdoPolicy> {
    v["value"]
        .as_array()
        .map(|a| a.as_slice())
        .unwrap_or(&[])
        .iter()
        .map(|e| {
            let ty = &e["configuration"]["type"];
            let kind = match ty["id"].as_str() {
                Some(REVIEWERS_TYPE) => "reviewers",
                Some(BUILD_TYPE) => "build",
                _ => "other",
            };
            let state = match e["status"].as_str() {
                Some("approved") => "ok",
                Some("running") | Some("queued") => "run",
                Some("rejected") | Some("broken") => "bad",
                _ => "na",
            };
            let url = e["context"]["buildId"].as_u64().map(|b| {
                format!(
                    "https://dev.azure.com/{}/{}/_build/results?buildId={b}",
                    id.org,
                    id.project_seg()
                )
            });
            AdoPolicy {
                name: s(ty, "displayName"),
                kind: kind.into(),
                state: state.into(),
                blocking: e["configuration"]["isBlocking"].as_bool().unwrap_or(false),
                url,
            }
        })
        .collect()
}

/// 「Require a merge strategy」設定換成 Kumiko 的合併方式名稱；沒有這條原則時四種全給
pub fn merge_ways(v: &Value) -> Vec<String> {
    let all = ["merge", "squash", "rebase", "semilinear"];
    let Some(settings) = v["value"].as_array().and_then(|a| {
        a.iter()
            .find(|e| e["configuration"]["type"]["id"].as_str() == Some(MERGE_STRATEGY_TYPE))
            .map(|e| &e["configuration"]["settings"])
    }) else {
        return all.map(String::from).to_vec();
    };
    [("allowSquash", "squash"), ("allowNoFastForward", "merge"), ("allowRebase", "rebase"), ("allowRebaseMerge", "semilinear")]
        .iter()
        .filter(|(k, _)| settings[*k].as_bool().unwrap_or(false))
        .map(|(_, w)| w.to_string())
        .collect()
}

fn build_state(policies: &[AdoPolicy]) -> Vec<String> {
    policies.iter().filter(|p| p.kind == "build" && p.state != "na").map(|p| p.state.clone()).collect()
}

pub fn parse_summary(pr: &Value, policies: &Value, id: &AdoId, viewer: &str) -> PrSummary {
    let number = pr["pullRequestId"].as_u64().unwrap_or(0);
    let reviewers = pr["reviewers"].as_array().map(|a| a.as_slice()).unwrap_or(&[]);
    let votes: Vec<AdoVote> = reviewers
        .iter()
        .map(|r| AdoVote {
            person: ado_person(r),
            id: s(r, "id"),
            vote: r["vote"].as_i64().unwrap_or(0) as i32,
            required: r["isRequired"].as_bool().unwrap_or(false),
        })
        .collect();
    let pol = parse_policies(policies, id);
    let conflicts = pr["mergeStatus"].as_str() == Some("conflicts");
    let updated = ["lastUpdatedDate", "creationDate"].iter().map(|k| s(pr, k)).find(|x| !x.is_empty()).unwrap_or_default();
    PrSummary {
        number,
        title: s(pr, "title"),
        url: web_pr_url(id, number),
        is_draft: pr["isDraft"].as_bool().unwrap_or(false),
        updated_at: updated,
        author: ado_person(&pr["createdBy"]),
        head: strip_ref(&s(pr, "sourceRefName")),
        base: strip_ref(&s(pr, "targetRefName")),
        cross_repo: is_fork(pr),
        review_decision: None,
        requested: votes.iter().filter(|v| v.vote == 0).map(|v| v.id.clone()).collect(),
        mergeable: if conflicts { "CONFLICTING" } else { "MERGEABLE" }.into(),
        merge_state: String::new(),
        auto_merge: false,
        viewer_is_author: !viewer.is_empty() && s(&pr["createdBy"], "id") == viewer,
        checks: build_state(&pol),
        ado: Some(AdoPrInfo {
            my_vote: votes.iter().find(|v| v.id == viewer).map_or(0, |v| v.vote),
            votes,
            policies: pol,
            merge_ways: merge_ways(policies),
            conflicts,
            source_commit: s(&pr["lastMergeSourceCommit"], "commitId"),
        }),
    }
}

pub fn parse_list(list: &Value, policies: &[Value], id: &AdoId, viewer: &str) -> Vec<PrSummary> {
    list["value"]
        .as_array()
        .map(|a| a.as_slice())
        .unwrap_or(&[])
        .iter()
        .zip(policies.iter().chain(std::iter::repeat(&Value::Null)))
        .map(|(pr, pol)| parse_summary(pr, pol, id, viewer))
        .collect()
}

pub fn parse_threads(v: &Value) -> Vec<PrThread> {
    v["value"]
        .as_array()
        .map(|a| a.as_slice())
        .unwrap_or(&[])
        .iter()
        .filter(|t| !t["isDeleted"].as_bool().unwrap_or(false))
        .map(|t| {
            let raw: Vec<&Value> =
                t["comments"].as_array().map(|a| a.iter().filter(|c| !c["isDeleted"].as_bool().unwrap_or(false)).collect()).unwrap_or_default();
            let is_system = |c: &Value| c["commentType"].as_str() == Some("system");
            let system = is_system(t) || raw.first().is_some_and(|c| is_system(c));
            let status = match t["status"].as_str() {
                Some("fixed") | Some("closed") | Some("wontFix") | Some("byDesign") => "resolved",
                _ => "active",
            };
            let ctx = &t["threadContext"];
            let (side, start, end) = if !ctx["rightFileStart"].is_null() {
                ("new", &ctx["rightFileStart"], &ctx["rightFileEnd"])
            } else {
                ("old", &ctx["leftFileStart"], &ctx["leftFileEnd"])
            };
            let line = |p: &Value| p["line"].as_u64().map(|n| n as u32);
            let located = line(start).is_some();
            PrThread {
                id: t["id"].as_u64().unwrap_or(0),
                status: status.into(),
                system,
                path: ctx["filePath"].as_str().map(|p| p.strip_prefix('/').unwrap_or(p).to_string()),
                side: located.then(|| side.to_string()),
                start: line(start),
                end: line(end).or_else(|| line(start)),
                comments: raw
                    .iter()
                    .map(|c| ThreadComment {
                        id: c["id"].as_u64().unwrap_or(0),
                        author: ado_person(&c["author"]),
                        body: s(c, "content"),
                        at: s(c, "publishedDate"),
                    })
                    .collect(),
            }
        })
        .collect()
}

fn policy_checks(pol: &[AdoPolicy]) -> Vec<PrCheck> {
    pol.iter()
        .map(|p| PrCheck {
            name: p.name.clone(),
            state: if p.state == "na" { "skip".into() } else { p.state.clone() },
            started_at: None,
            completed_at: None,
            url: p.url.clone(),
            run_id: None,
        })
        .collect()
}

fn parse_commits(v: &Value) -> Vec<PrCommit> {
    v["value"]
        .as_array()
        .map(|a| a.as_slice())
        .unwrap_or(&[])
        .iter()
        .map(|c| PrCommit {
            oid: s(c, "commitId"),
            headline: s(c, "comment").lines().next().unwrap_or("").to_string(),
            author: Person { login: s(&c["author"], "name"), avatar: String::new() },
        })
        .collect()
}

pub fn parse_detail(pr: &Value, threads: &Value, policies: &Value, commits: &Value, id: &AdoId) -> PrDetail {
    PrDetail {
        body: s(pr, "description"),
        created_at: s(pr, "creationDate"),
        comments: vec![],
        reviews: vec![],
        commits: parse_commits(commits),
        checks: policy_checks(&parse_policies(policies, id)),
        threads: parse_threads(threads),
    }
}

fn policies_url(id: &AdoId, project_id: &str, number: u64) -> String {
    format!(
        "https://dev.azure.com/{}/{}/_apis/policy/evaluations?artifactId=vstfs:///CodeReview/CodeReviewId/{project_id}/{number}&api-version=7.1-preview.1",
        id.org,
        id.project_seg()
    )
}

/// 沒有權限或沒設定原則（ADO_SCOPE／ADO_NOT_FOUND）視為沒有原則；其他錯誤照傳
fn policies_or_empty(http: &dyn Http, url: &str) -> Result<Value, String> {
    match call(http, "GET", url, None) {
        Err(e) if e == "ADO_SCOPE" || e == "ADO_NOT_FOUND" => Ok(Value::Null),
        other => other,
    }
}

fn viewer_of(dir: &Path, id: &AdoId) -> String {
    account_for(dir, &id.org).map(|a| a.id).unwrap_or_default()
}

pub fn list_with(http: &dyn Http, dir: &Path, id: &AdoId) -> Result<Vec<PrSummary>, String> {
    let list = call(http, "GET", &id.api(&format!("pullrequests?searchCriteria.status=active&$top={LIST_LIMIT}")), None)?;
    let prs = list["value"].as_array().map(|a| a.as_slice()).unwrap_or(&[]);
    let mut pols = vec![];
    for pr in prs.iter().take(LIST_LIMIT) {
        let url = policies_url(id, &s(&pr["repository"]["project"], "id"), pr["pullRequestId"].as_u64().unwrap_or(0));
        pols.push(policies_or_empty(http, &url)?);
    }
    Ok(parse_list(&list, &pols, id, &viewer_of(dir, id)))
}

/// PR 最新一輪的編號；沒有任何一輪回 None
fn latest_iteration(http: &dyn Http, id: &AdoId, number: u64) -> Result<Option<u64>, String> {
    let iters = call(http, "GET", &id.api(&format!("pullrequests/{number}/iterations")), None)?;
    Ok(iters["value"].as_array().map(|a| a.as_slice()).unwrap_or(&[]).iter().filter_map(|i| i["id"].as_u64()).max())
}

pub fn detail_with(http: &dyn Http, id: &AdoId, number: u64) -> Result<PrDetail, String> {
    let pr = call(http, "GET", &id.api(&format!("pullrequests/{number}")), None)?;
    // 位置追蹤到最新一輪、對合併基點（第 0 輪），和本機算的差異一致
    let threads_path = match latest_iteration(http, id, number)? {
        Some(it) => format!("pullrequests/{number}/threads?$iteration={it}&$baseIteration=0"),
        None => format!("pullrequests/{number}/threads"),
    };
    let threads = call(http, "GET", &id.api(&threads_path), None)?;
    let pol = policies_or_empty(http, &policies_url(id, &s(&pr["repository"]["project"], "id"), number))?;
    let commits = call(http, "GET", &id.api(&format!("pullrequests/{number}/commits")), None)?;
    Ok(parse_detail(&pr, &threads, &pol, &commits, id))
}

/// 頭像大小上限
pub const AVATAR_MAX: usize = 1024 * 1024;

/// 下載頭像並轉成 data URL；網址不是 Azure DevOps 就拒絕。
/// 回應不是圖片（常是 203 登入頁）視為權杖失效。
pub fn avatar_with(http: &dyn Http, url: &str) -> Result<String, String> {
    let u = crate::ado::avatar_url(url).ok_or(tr!("不是 Azure DevOps 的網址", "Not an Azure DevOps URL"))?;
    let (ct, data) = http.bytes(u.as_str())?;
    let ct = ct.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    if !ct.starts_with("image/") {
        return Err("ADO_AUTH".into());
    }
    if data.len() > AVATAR_MAX {
        return Err(tr!("頭像檔案太大", "Avatar file is too large").into());
    }
    Ok(format!("data:{ct};base64,{}", base64::engine::general_purpose::STANDARD.encode(data)))
}

pub(crate) fn valid_ref(r: &str) -> bool {
    r.starts_with("refs/") && !r.contains("..") && !r.contains([' ', ':', '\\', '*', '?', '[', '^', '~']) && !r.chars().any(|c| c.is_control())
}

pub(crate) fn valid_sha(x: &str) -> bool {
    x.len() == 40 && x.bytes().all(|b| b.is_ascii_hexdigit())
}

fn has_commit(repo: &str, sha: &str) -> bool {
    git(repo, &["cat-file", "-e", &format!("{sha}^{{commit}}")]).is_ok()
}

/// `--raw -z` 與 `--numstat -z` 的結果合成檔案清單（兩者順序相同）
fn parse_changes(raw: &str, numstat: &str, patches: &[Option<String>]) -> Vec<PrFile> {
    let mut entries: Vec<(String, String)> = vec![]; // (status, path)
    let mut it = raw.split('\0').filter(|t| !t.is_empty());
    while let Some(head) = it.next() {
        let code = head.rsplit(' ').next().unwrap_or("");
        let renamed = code.starts_with('R') || code.starts_with('C');
        let first = it.next().unwrap_or("");
        let path = if renamed { it.next().unwrap_or(first) } else { first };
        let status = match code.chars().next() {
            Some('A') => "added",
            Some('D') => "removed",
            Some('R') => "renamed",
            Some('C') => "copied",
            _ => "modified",
        };
        entries.push((status.into(), path.into()));
    }
    let mut counts: Vec<(u64, u64)> = vec![];
    let mut it = numstat.split('\0').filter(|t| !t.is_empty());
    while let Some(tok) = it.next() {
        let mut f = tok.splitn(3, '\t');
        let add = f.next().unwrap_or("-").parse().unwrap_or(0);
        let del = f.next().unwrap_or("-").parse().unwrap_or(0);
        if f.next().is_some_and(str::is_empty) {
            it.next();
            it.next();
        }
        counts.push((add, del));
    }
    entries
        .into_iter()
        .enumerate()
        .map(|(i, (status, path))| {
            let (additions, deletions) = counts.get(i).copied().unwrap_or((0, 0));
            PrFile { path, status, additions, deletions, patch: patches.get(i).cloned().flatten() }
        })
        .collect()
}

/// 依 `diff --git` 切開，每個檔案只留 `@@` 起的內容（與 GitHub 的 patch 一樣）；沒有 hunk（二進位、純改名）為 None
fn split_patches(diff: &str) -> Vec<Option<String>> {
    let mut out: Vec<Option<String>> = vec![];
    let mut cur: Option<Vec<&str>> = None;
    let flush = |c: Option<Vec<&str>>, out: &mut Vec<Option<String>>| {
        if let Some(lines) = c {
            let hunk: Vec<&str> = lines.into_iter().skip_while(|l| !l.starts_with("@@")).collect();
            out.push((!hunk.is_empty()).then(|| hunk.join("\n") + "\n"));
        }
    };
    for line in diff.lines() {
        if line.starts_with("diff --git ") {
            flush(cur.take(), &mut out);
            cur = Some(vec![]);
        } else if let Some(c) = cur.as_mut() {
            c.push(line);
        }
    }
    flush(cur, &mut out);
    out
}

/// 在本機用 git 算 PR 的檔案差異（ADO 沒有適合的 API）。
/// 提交不在本機（來源分支已被更新或刪除）回 `ADO_SOURCE_GONE`。
pub(crate) fn local_files(
    repo: &str,
    remote: &str,
    number: u64,
    source: &str,
    target: &str,
    source_sha: &str,
    target_sha: &str,
) -> Result<Vec<PrFile>, String> {
    if !valid_ref(source) || !valid_ref(target) {
        return Err(tr!("Azure DevOps 回傳的分支名稱不正確", "Azure DevOps returned an invalid branch name").into());
    }
    if !valid_sha(source_sha) || !valid_sha(target_sha) {
        return Err("ADO_SOURCE_GONE".into());
    }
    git(repo, &["fetch", "--quiet", "--no-tags", remote, "--", target])?;
    // 來源分支可能已被刪除：失敗就當作提交不在本機，交給後面的檢查判斷
    let _ = git(repo, &["fetch", "--quiet", "--no-tags", remote, "--", source]);
    if !has_commit(repo, source_sha) || !has_commit(repo, target_sha) {
        // 盡力而為：PR 的合併預覽參考也許還留著來源提交
        let spec = format!("+refs/pull/{number}/merge:refs/kumiko/pr/{number}");
        let _ = git(repo, &["fetch", "--quiet", "--no-tags", remote, "--", &spec]);
        if !has_commit(repo, source_sha) || !has_commit(repo, target_sha) {
            return Err("ADO_SOURCE_GONE".into());
        }
    }
    let base = git(repo, &["merge-base", target_sha, source_sha])?.trim().to_string();
    let diff = |fmt: &[&str]| {
        let mut a = vec!["diff", "--no-color", "--no-ext-diff", "-M"];
        a.extend_from_slice(fmt);
        a.extend_from_slice(&[base.as_str(), source_sha]);
        git(repo, &a)
    };
    let raw = diff(&["--raw", "-z"])?;
    let numstat = diff(&["--numstat", "-z"])?;
    let patches = split_patches(&diff(&[])?);
    Ok(parse_changes(&raw, &numstat, &patches))
}

pub fn files_with(http: &dyn Http, repo: &str, remote: &str, id: &AdoId, number: u64) -> Result<Vec<PrFile>, String> {
    let pr = call(http, "GET", &id.api(&format!("pullrequests/{number}")), None)?;
    local_files(
        repo,
        remote,
        number,
        &s(&pr, "sourceRefName"),
        &s(&pr, "targetRefName"),
        &s(&pr["lastMergeSourceCommit"], "commitId"),
        &s(&pr["lastMergeTargetCommit"], "commitId"),
    )
}

// ---------- 寫入 ----------

pub fn unsupported() -> &'static str { tr!("Azure DevOps 不支援這個操作", "Azure DevOps doesn't support this action") }
pub fn no_auto() -> &'static str { tr!("Azure DevOps 的自動完成還不支援", "Azure DevOps auto-complete isn't supported yet") }

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct PersonHit {
    pub id: String,
    pub name: String,
    pub email: String,
}

fn comment_body(body: &str, parent: u64) -> Value {
    serde_json::json!({ "parentCommentId": parent, "content": body, "commentType": 1 })
}

pub fn comment_with(http: &dyn Http, id: &AdoId, number: u64, body: &str) -> Result<(), String> {
    let data = serde_json::json!({ "comments": [comment_body(body, 0)], "status": "active" });
    call(http, "POST", &id.api(&format!("pullrequests/{number}/threads")), Some(&data)).map(|_| ())
}

pub fn thread_reply_with(http: &dyn Http, id: &AdoId, number: u64, thread: u64, body: &str) -> Result<(), String> {
    let data = comment_body(body, 1);
    call(http, "POST", &id.api(&format!("pullrequests/{number}/threads/{thread}/comments")), Some(&data)).map(|_| ())
}

pub fn thread_status_with(http: &dyn Http, id: &AdoId, number: u64, thread: u64, resolved: bool) -> Result<(), String> {
    let data = serde_json::json!({ "status": if resolved { "fixed" } else { "active" } });
    call(http, "PATCH", &id.api(&format!("pullrequests/{number}/threads/{thread}")), Some(&data)).map(|_| ())
}

pub fn vote_with(http: &dyn Http, dir: &Path, id: &AdoId, number: u64, vote: i32) -> Result<(), String> {
    if ![-10, -5, 0, 5, 10].contains(&vote) {
        return Err(tr!("投票的值不正確", "Invalid vote value").into());
    }
    let viewer = viewer_of(dir, id);
    if viewer.is_empty() {
        return Err("ADO_NO_ACCOUNT".into());
    }
    let url = id.api(&format!("pullRequests/{number}/reviewers/{viewer}"));
    call(http, "PUT", &url, Some(&serde_json::json!({ "vote": vote }))).map(|_| ())
}

pub fn ready_with(http: &dyn Http, id: &AdoId, number: u64) -> Result<(), String> {
    call(http, "PATCH", &id.api(&format!("pullrequests/{number}")), Some(&serde_json::json!({ "isDraft": false }))).map(|_| ())
}

fn merge_strategy(way: &str) -> Option<&'static str> {
    match way {
        "merge" => Some("noFastForward"),
        "squash" => Some("squash"),
        "rebase" => Some("rebase"),
        "semilinear" => Some("rebaseMerge"),
        _ => None,
    }
}

/// 合併。提交編號從剛取的 PR 拿；前端帶來的 `expect_head` 與之不同就回 `ADO_STALE`，不送出合併。
pub fn merge_with(http: &dyn Http, id: &AdoId, number: u64, way: &str, auto: bool, expect_head: Option<&str>) -> Result<(), String> {
    if auto {
        return Err(no_auto().into());
    }
    let strategy = merge_strategy(way).ok_or(tr!("不支援這種合併方式", "This merge method isn't supported"))?;
    let url = id.api(&format!("pullrequests/{number}"));
    let pr = call(http, "GET", &url, None)?;
    let head = s(&pr["lastMergeSourceCommit"], "commitId");
    if head.is_empty() || expect_head.is_some_and(|e| e != head) {
        return Err("ADO_STALE".into());
    }
    let data = serde_json::json!({
        "status": "completed",
        "lastMergeSourceCommit": { "commitId": head },
        "completionOptions": { "mergeStrategy": strategy, "deleteSourceBranch": false },
    });
    call(http, "PATCH", &url, Some(&data)).map(|_| ())
}

#[allow(clippy::too_many_arguments)]
pub fn create_with(
    http: &dyn Http,
    id: &AdoId,
    head: &str,
    base: &str,
    title: &str,
    body: &str,
    draft: bool,
    reviewers: &[String],
) -> Result<u64, String> {
    let data = serde_json::json!({
        "sourceRefName": format!("refs/heads/{head}"),
        "targetRefName": format!("refs/heads/{base}"),
        "title": title,
        "description": body,
        "isDraft": draft,
        "reviewers": reviewers.iter().map(|r| serde_json::json!({ "id": r })).collect::<Vec<_>>(),
    });
    let res = call(http, "POST", &id.api("pullrequests"), Some(&data))?;
    res["pullRequestId"].as_u64().ok_or_else(|| tr!("建立了 PR，但看不懂伺服器的回應", "The PR was created, but the server response couldn't be read").to_string())
}

/// 逐行留言：找出最新一輪與該檔案的 changeTrackingId，再開一個帶位置的討論串
#[allow(clippy::too_many_arguments)]
pub fn line_comment_with(
    http: &dyn Http,
    id: &AdoId,
    number: u64,
    path: &str,
    side: &str,
    start: u32,
    end: u32,
    body: &str,
) -> Result<(), String> {
    let prefix = match side {
        "new" => "right",
        "old" => "left",
        _ => return Err(tr!("留言的位置不正確", "Invalid comment position").into()),
    };
    if start == 0 || end < start {
        return Err(tr!("留言的行號不正確", "Invalid comment line number").into());
    }
    let latest = latest_iteration(http, id, number)?.ok_or(tr!("找不到這個 PR 的版本", "Can't find this PR's iteration"))?;
    let changes = call(http, "GET", &id.api(&format!("pullrequests/{number}/iterations/{latest}/changes")), None)?;
    let full = format!("/{}", path.trim_start_matches('/'));
    let tracking = changes["changeEntries"]
        .as_array()
        .map(|a| a.as_slice())
        .unwrap_or(&[])
        .iter()
        .find(|c| {
            let item = c["item"]["path"].as_str();
            let orig = c["originalPath"].as_str();
            // 舊側的行屬於原本的路徑
            if prefix == "left" { orig.or(item) == Some(full.as_str()) } else { item == Some(full.as_str()) }
        })
        .and_then(|c| c["changeTrackingId"].as_u64())
        .ok_or(tr!("這個檔案不在最新一輪的變更裡", "This file isn't in the latest iteration"))?;
    let pos = |line: u32| serde_json::json!({ "line": line, "offset": 1 });
    let mut ctx = serde_json::json!({ "filePath": full });
    ctx[format!("{prefix}FileStart")] = pos(start);
    ctx[format!("{prefix}FileEnd")] = pos(end);
    let data = serde_json::json!({
        "comments": [comment_body(body, 0)],
        "status": "active",
        "threadContext": ctx,
        "pullRequestThreadContext": {
            "changeTrackingId": tracking,
            "iterationContext": { "firstComparingIteration": 1, "secondComparingIteration": latest },
        },
    });
    call(http, "POST", &id.api(&format!("pullrequests/{number}/threads")), Some(&data)).map(|_| ())
}

/// 搜尋人員（只留使用者，排除群組）
pub fn search_people_with(http: &dyn Http, id: &AdoId, query: &str) -> Result<Vec<PersonHit>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(vec![]);
    }
    let q = utf8_percent_encode(q, NON_ALPHANUMERIC);
    let url = format!(
        "https://vssps.dev.azure.com/{}/_apis/identities?searchFilter=General&filterValue={q}&queryMembership=None&api-version=7.1-preview.1",
        id.org
    );
    let res = match call(http, "GET", &url, None) {
        // 權杖沒勾 Identity：vssps 回 401／203／403，但權杖本身可用（開 PR 沒問題）
        Err(e) if e == "ADO_AUTH" || e == "ADO_SCOPE" => return people_from_prs(http, id, query.trim()),
        r => r?,
    };
    let prop = |e: &Value, k: &str| e["properties"][k]["$value"].as_str().unwrap_or("").to_string();
    Ok(res["value"]
        .as_array()
        .map(|a| a.as_slice())
        .unwrap_or(&[])
        .iter()
        .filter(|e| prop(e, "SchemaClassName") == "User")
        .map(|e| {
            let mail = prop(e, "Mail");
            PersonHit {
                id: s(e, "id"),
                name: s(e, "providerDisplayName"),
                email: if mail.is_empty() { prop(e, "Account") } else { mail },
            }
        })
        .collect())
}

/// 從這個儲存庫最近的 PR（作者與審查者）找人，只需要 Code 權限；都找不到時回 ADO_IDENTITY_SCOPE
fn people_from_prs(http: &dyn Http, id: &AdoId, query: &str) -> Result<Vec<PersonHit>, String> {
    let list = call(http, "GET", &id.api("pullrequests?searchCriteria.status=all&$top=200"), None)?;
    let q = query.to_lowercase();
    let mut hits: Vec<PersonHit> = vec![];
    for pr in list["value"].as_array().map(|a| a.as_slice()).unwrap_or(&[]) {
        let people = std::iter::once(&pr["createdBy"]).chain(pr["reviewers"].as_array().into_iter().flatten());
        for p in people {
            let (pid, name, email) = (s(p, "id"), s(p, "displayName"), s(p, "uniqueName"));
            if pid.is_empty() || p["isContainer"].as_bool() == Some(true) || hits.iter().any(|h| h.id == pid) {
                continue;
            }
            if name.to_lowercase().contains(&q) || email.to_lowercase().contains(&q) {
                hits.push(PersonHit { id: pid, name, email });
            }
        }
    }
    if hits.is_empty() {
        return Err("ADO_IDENTITY_SCOPE".into());
    }
    Ok(hits)
}

/// 取出 PR 的來源分支並切換過去（沒有本機分支就建立追蹤分支，有就快轉到 PR 最新的提交）。
/// 分叉來的 PR 不取出：origin 上同名的分支不是 PR 的程式。
pub fn checkout_with(http: &dyn Http, repo: &str, remote: &str, id: &AdoId, number: u64) -> Result<(), String> {
    let pr = call(http, "GET", &id.api(&format!("pullrequests/{number}")), None)?;
    if is_fork(&pr) {
        return Err(tr!("這個 PR 來自分叉的儲存庫，還不能在本機取出，請在瀏覽器查看", "This PR comes from a fork and can't be checked out locally yet; view it in the browser").into());
    }
    let source = s(&pr, "sourceRefName");
    let branch = source.strip_prefix("refs/heads/").unwrap_or("");
    if !valid_ref(&source) || branch.is_empty() || branch.starts_with('-') {
        return Err(tr!("Azure DevOps 回傳的分支名稱不正確", "Azure DevOps returned an invalid branch name").into());
    }
    let tracking = format!("refs/remotes/{remote}/{branch}");
    git(repo, &["fetch", "--quiet", "--no-tags", remote, "--", &format!("+{source}:{tracking}")])?;
    if git(repo, &["rev-parse", "--verify", "-q", &format!("refs/heads/{branch}")]).is_ok() {
        git(repo, &["checkout", "--quiet", branch, "--"])?;
        let ancestor = |a: &str, b: &str| git(repo, &["merge-base", "--is-ancestor", a, b]).is_ok();
        // 本機已包含 PR 最新的提交（或領先）就不動
        if !ancestor(&tracking, "HEAD") {
            if !ancestor("HEAD", &tracking) {
                return Err(trf!("已切到 {branch}，但本機分支有自己的提交，沒有更新到 PR 最新的提交", "Switched to {branch}, but the local branch has its own commits, so it wasn't updated to the PR's latest commit"));
            }
            git(repo, &["merge", "--ff-only", "--quiet", &tracking])?;
        }
    } else {
        git(repo, &["checkout", "--quiet", "-b", branch, "--track", &format!("{remote}/{branch}")])?;
    }
    Ok(())
}

/// ADO 專用的範本位置優先，其餘照 GitHub 的順序
pub fn find_template(root: &Path) -> Option<String> {
    if let Ok(rd) = std::fs::read_dir(root.join(".azuredevops")) {
        for e in rd.flatten() {
            if e.file_name().to_string_lossy().eq_ignore_ascii_case("pull_request_template.md") && e.path().is_file() {
                if let Ok(t) = std::fs::read_to_string(e.path()) {
                    return Some(t);
                }
            }
        }
    }
    crate::pr::find_template(root)
}
