//! GitHub 相關的純函式：判斷遠端網址、GraphQL 查詢與回應解析、gh 寫入指令的參數。

use crate::ado_pr::{AdoPrInfo, PrThread};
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
    let v: Value = serde_json::from_str(raw).map_err(|e| trf!("看不懂 GitHub 的回應：{e}", "Can't read GitHub's response: {e}"))?;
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

const ROLLUP: &str = "statusCheckRollup{contexts(first:100){nodes{__typename ... on CheckRun{name status conclusion startedAt completedAt detailsUrl checkSuite{workflowRun{databaseId}}} ... on StatusContext{context state targetUrl createdAt}}}}";

pub fn list_query() -> String {
    format!("query($owner:String!,$name:String!){{repository(owner:$owner,name:$name){{pullRequests(states:OPEN,first:50,orderBy:{{field:UPDATED_AT,direction:DESC}}){{nodes{{number title url isDraft updatedAt author{{login avatarUrl}} headRefName baseRefName isCrossRepository reviewDecision mergeable mergeStateStatus autoMergeRequest{{enabledAt}} viewerDidAuthor reviewRequests(first:20){{nodes{{requestedReviewer{{... on User{{login}}}}}}}} commits(last:1){{nodes{{commit{{{ROLLUP}}}}}}}}}}}}}}}")
}

/// 一項檢查的結果：ok 通過、bad 失敗、run 執行中或等待、skip 略過（不算進總數）
pub fn check_state(n: &Value) -> &'static str {
    if n["__typename"].as_str() == Some("StatusContext") {
        return match n["state"].as_str() {
            Some("SUCCESS") => "ok",
            Some("PENDING") | Some("EXPECTED") => "run",
            _ => "bad",
        };
    }
    if n["status"].as_str() != Some("COMPLETED") {
        return "run";
    }
    match n["conclusion"].as_str() {
        Some("SUCCESS") => "ok",
        Some("NEUTRAL") | Some("SKIPPED") => "skip",
        _ => "bad",
    }
}

/// PR 最後一個提交的檢查清單；沒有檢查時是空的
pub fn rollup<'a>(pr: &'a Value, field: &str) -> &'a [Value] {
    nodes(&pr[field]["nodes"][0]["commit"]["statusCheckRollup"]["contexts"])
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PrSummary {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub is_draft: bool,
    pub updated_at: String,
    pub author: Person,
    pub head: String,
    pub base: String,
    /// 來自分叉：head 分支不在這個儲存庫
    pub cross_repo: bool,
    /// APPROVED／CHANGES_REQUESTED／REVIEW_REQUIRED
    pub review_decision: Option<String>,
    /// 被要求審查的帳號
    pub requested: Vec<String>,
    /// MERGEABLE／CONFLICTING／UNKNOWN
    pub mergeable: String,
    /// GitHub 的 mergeStateStatus：CLEAN／BLOCKED／BEHIND／DIRTY／UNSTABLE／HAS_HOOKS／DRAFT／UNKNOWN
    pub merge_state: String,
    pub auto_merge: bool,
    pub viewer_is_author: bool,
    pub checks: Vec<String>,
    /// Azure DevOps 專屬資料；GitHub 為 None（序列化時省略）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ado: Option<AdoPrInfo>,
}

pub fn parse_list(d: &Value) -> Vec<PrSummary> {
    nodes(&d["repository"]["pullRequests"])
        .iter()
        .map(|p| PrSummary {
            number: p["number"].as_u64().unwrap_or(0),
            title: s(p, "title"),
            url: s(p, "url"),
            is_draft: p["isDraft"].as_bool().unwrap_or(false),
            updated_at: s(p, "updatedAt"),
            author: person(&p["author"]),
            head: s(p, "headRefName"),
            base: s(p, "baseRefName"),
            cross_repo: p["isCrossRepository"].as_bool().unwrap_or(false),
            review_decision: p["reviewDecision"].as_str().map(String::from),
            requested: nodes(&p["reviewRequests"])
                .iter()
                .filter_map(|n| n["requestedReviewer"]["login"].as_str().map(String::from))
                .collect(),
            mergeable: s(p, "mergeable"),
            merge_state: s(p, "mergeStateStatus"),
            auto_merge: !p["autoMergeRequest"].is_null(),
            viewer_is_author: p["viewerDidAuthor"].as_bool().unwrap_or(false),
            checks: rollup(p, "commits").iter().map(|n| check_state(n).to_string()).collect(),
            ado: None,
        })
        .collect()
}

pub fn detail_query() -> String {
    let who = "author{login avatarUrl}";
    format!("query($owner:String!,$name:String!,$number:Int!){{repository(owner:$owner,name:$name){{pullRequest(number:$number){{body createdAt comments(first:100){{nodes{{{who} body createdAt}}}} reviews(first:100){{nodes{{{who} state body submittedAt comments(first:100){{nodes{{{who} body createdAt path line originalLine}}}}}}}} commits(first:250){{nodes{{commit{{oid messageHeadline author{{name user{{login avatarUrl}}}}}}}}}} lastCommit:commits(last:1){{nodes{{commit{{{ROLLUP}}}}}}}}}}}}}")
}

#[derive(Serialize, Debug)]
pub struct PrComment {
    pub author: Person,
    pub body: String,
    pub at: String,
    /// 行內留言的檔案與行號；一般留言為 None
    pub path: Option<String>,
    pub line: Option<u64>,
}

#[derive(Serialize, Debug)]
pub struct PrReview {
    pub author: Person,
    /// APPROVED／CHANGES_REQUESTED／COMMENTED／DISMISSED
    pub state: String,
    pub body: String,
    pub at: String,
    pub comments: Vec<PrComment>,
}

#[derive(Serialize, Debug)]
pub struct PrCommit {
    pub oid: String,
    pub headline: String,
    pub author: Person,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PrCheck {
    pub name: String,
    pub state: String,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub url: Option<String>,
    /// GitHub Actions 的工作流程執行編號，重跑失敗的檢查用
    pub run_id: Option<u64>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PrDetail {
    pub body: String,
    pub created_at: String,
    pub comments: Vec<PrComment>,
    pub reviews: Vec<PrReview>,
    pub commits: Vec<PrCommit>,
    pub checks: Vec<PrCheck>,
    /// Azure DevOps 的討論串；GitHub 為空
    pub threads: Vec<PrThread>,
}

fn comment(c: &Value) -> PrComment {
    PrComment {
        author: person(&c["author"]),
        body: s(c, "body"),
        at: s(c, "createdAt"),
        path: c["path"].as_str().map(String::from),
        line: c["line"].as_u64().or_else(|| c["originalLine"].as_u64()),
    }
}

fn opt(v: &Value, k: &str) -> Option<String> {
    v[k].as_str().map(String::from)
}

pub fn parse_detail(d: &Value) -> PrDetail {
    let p = &d["repository"]["pullRequest"];
    PrDetail {
        body: s(p, "body"),
        created_at: s(p, "createdAt"),
        comments: nodes(&p["comments"]).iter().map(comment).collect(),
        reviews: nodes(&p["reviews"])
            .iter()
            .filter(|r| r["state"].as_str() != Some("PENDING"))
            .map(|r| PrReview {
                author: person(&r["author"]),
                state: s(r, "state"),
                body: s(r, "body"),
                at: s(r, "submittedAt"),
                comments: nodes(&r["comments"]).iter().map(comment).collect(),
            })
            .collect(),
        commits: nodes(&p["commits"])
            .iter()
            .map(|n| {
                let c = &n["commit"];
                let u = &c["author"]["user"];
                PrCommit {
                    oid: s(c, "oid"),
                    headline: s(c, "messageHeadline"),
                    author: if u.is_null() { Person { login: s(&c["author"], "name"), avatar: String::new() } } else { person(u) },
                }
            })
            .collect(),
        checks: rollup(p, "lastCommit")
            .iter()
            .map(|n| {
                let status = n["__typename"].as_str() == Some("StatusContext");
                PrCheck {
                    name: if status { s(n, "context") } else { s(n, "name") },
                    state: check_state(n).to_string(),
                    started_at: if status { opt(n, "createdAt") } else { opt(n, "startedAt") },
                    completed_at: if status { None } else { opt(n, "completedAt") },
                    url: if status { opt(n, "targetUrl") } else { opt(n, "detailsUrl") },
                    run_id: n["checkSuite"]["workflowRun"]["databaseId"].as_u64(),
                }
            })
            .collect(),
        threads: vec![],
    }
}

#[derive(Serialize, Debug)]
pub struct PrFile {
    pub path: String,
    /// added／modified／removed／renamed …
    pub status: String,
    pub additions: u64,
    pub deletions: u64,
    /// 大檔或二進位檔 GitHub 不給 patch
    pub patch: Option<String>,
}

pub fn files_args(id: &RepoId, number: u64) -> Vec<String> {
    vec![
        "api".into(), "--hostname".into(), id.host.clone(), "--paginate".into(), "--jq".into(), ".[]".into(),
        format!("repos/{}/{}/pulls/{number}/files?per_page=100", id.owner, id.name),
    ]
}

pub fn parse_file(v: &Value) -> PrFile {
    PrFile {
        path: s(v, "filename"),
        status: s(v, "status"),
        additions: v["additions"].as_u64().unwrap_or(0),
        deletions: v["deletions"].as_u64().unwrap_or(0),
        patch: v["patch"].as_str().map(String::from),
    }
}

/// --jq '.[]' 讓每個檔案一行 JSON，分頁也不用合併陣列
pub fn parse_files(raw: &str) -> Result<Vec<PrFile>, String> {
    raw.lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| {
            let v: Value = serde_json::from_str(l).map_err(|e| trf!("看不懂 GitHub 的回應：{e}", "Can't read GitHub's response: {e}"))?;
            Ok(parse_file(&v))
        })
        .collect()
}

fn pr_cmd(sub: &str, id: &RepoId, n: u64) -> Vec<String> {
    vec!["pr".into(), sub.into(), n.to_string(), "-R".into(), id.slug()]
}

pub fn create_args(id: &RepoId, head: &str, base: &str, title: &str, draft: bool) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "pr".into(), "create".into(), "-R".into(), id.slug(),
        "--head".into(), head.into(), "--base".into(), base.into(),
        "--title".into(), title.into(), "--body-file".into(), "-".into(),
    ];
    if draft {
        a.push("--draft".into());
    }
    a
}

/// 故意不支援 --delete-branch：它會刪本機分支並切換，動到使用者的工作目錄
pub fn merge_args(id: &RepoId, n: u64, way: &str, auto: bool) -> Result<Vec<String>, String> {
    let flag = match way {
        "merge" => "--merge",
        "squash" => "--squash",
        "rebase" => "--rebase",
        _ => return Err(trf!("不認得的合併方式：{way}", "Unknown merge method: {way}")),
    };
    let mut a = pr_cmd("merge", id, n);
    a.push(flag.into());
    if auto {
        a.push("--auto".into());
    }
    Ok(a)
}

pub fn disable_auto_args(id: &RepoId, n: u64) -> Vec<String> {
    let mut a = pr_cmd("merge", id, n);
    a.push("--disable-auto".into());
    a
}

pub fn review_args(id: &RepoId, n: u64, kind: &str) -> Result<Vec<String>, String> {
    let flag = match kind {
        "approve" => "--approve",
        "request-changes" => "--request-changes",
        "comment" => "--comment",
        _ => return Err(trf!("不認得的審查類型：{kind}", "Unknown review type: {kind}")),
    };
    let mut a = pr_cmd("review", id, n);
    a.extend([flag.into(), "--body-file".into(), "-".into()]);
    Ok(a)
}

pub fn comment_args(id: &RepoId, n: u64) -> Vec<String> {
    let mut a = pr_cmd("comment", id, n);
    a.extend(["--body-file".into(), "-".into()]);
    a
}

pub fn ready_args(id: &RepoId, n: u64) -> Vec<String> {
    pr_cmd("ready", id, n)
}

pub fn update_branch_args(id: &RepoId, n: u64) -> Vec<String> {
    pr_cmd("update-branch", id, n)
}

pub fn checkout_args(id: &RepoId, n: u64) -> Vec<String> {
    pr_cmd("checkout", id, n)
}

pub fn rerun_args(id: &RepoId, run_id: u64) -> Vec<String> {
    vec!["run".into(), "rerun".into(), run_id.to_string(), "-R".into(), id.slug(), "--failed".into()]
}

/// gh pr create 最後一行印出新 PR 的網址
pub fn pr_number_from_url(out: &str) -> Option<u64> {
    out.lines().rev().find_map(|l| l.trim().rsplit_once("/pull/").and_then(|(_, n)| n.parse().ok()))
}
