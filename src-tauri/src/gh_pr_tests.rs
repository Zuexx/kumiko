// gh_pr（GitHub PR 走 API）測試：用依序回應並記錄請求的假 GhHttp。

use crate::gh_pr::*;
use crate::github::{data, parse_detail, parse_list, parse_repo, RepoId};
use crate::commands::tests::{init_repo, sh, with_remote, Tmp};
use crate::github_http::{GhHttp, Res};
use serde_json::Value;
use std::sync::Mutex;

const REPO: &str = include_str!("../tests/fixtures/repo.json");
const LIST: &str = include_str!("../tests/fixtures/list.json");
const DETAIL: &str = include_str!("../tests/fixtures/detail.json");

/// 一筆請求紀錄
#[derive(Debug, Clone)]
pub struct Call {
    pub method: String,
    pub url: String,
    pub body: Option<Value>,
}

/// 依序回傳預設回應並記錄每個請求（Task 3 的寫入測試也用它）
pub struct Seq {
    replies: Mutex<Vec<Result<Res, String>>>,
    pub calls: Mutex<Vec<Call>>,
}

impl Seq {
    pub fn new(replies: Vec<Result<Res, String>>) -> Self {
        Self { replies: Mutex::new(replies), calls: Mutex::new(vec![]) }
    }
    pub fn call(&self, i: usize) -> Call {
        self.calls.lock().unwrap()[i].clone()
    }
    pub fn count(&self) -> usize {
        self.calls.lock().unwrap().len()
    }
}

impl GhHttp for Seq {
    fn get(&self, _url: &str, _token: &str) -> Result<Res, String> {
        Err("GH_NET".into())
    }
    fn post_form(&self, _url: &str, _form: &[(&str, &str)]) -> Result<Res, String> {
        Err("GH_NET".into())
    }
    fn send(&self, method: &str, url: &str, _token: &str, body: Option<&Value>) -> Result<Res, String> {
        self.calls.lock().unwrap().push(Call { method: method.into(), url: url.into(), body: body.cloned() });
        let mut r = self.replies.lock().unwrap();
        assert!(!r.is_empty(), "no scripted reply left for {method} {url}");
        r.remove(0)
    }
}

pub fn res(status: u16, body: &str, next: Option<&str>) -> Result<Res, String> {
    Ok(Res { status, body: body.into(), next: next.map(String::from) })
}

fn id() -> RepoId {
    RepoId { host: "github.com".into(), owner: "Zuexx".into(), name: "kumiko".into() }
}

#[test]
fn repo_list_detail_match_gh_parsers() {
    let http = Seq::new(vec![res(200, REPO, None), res(200, LIST, None), res(200, DETAIL, None)]);
    let repo = repo_with(&http, "t", &id()).unwrap();
    assert_eq!(format!("{repo:?}"), format!("{:?}", parse_repo(&id(), &data(REPO).unwrap())));
    let list = list_with(&http, "t", &id()).unwrap();
    assert_eq!(format!("{list:?}"), format!("{:?}", parse_list(&data(LIST).unwrap())));
    let d = detail_with(&http, "t", &id(), 7).unwrap();
    assert_eq!(format!("{d:?}"), format!("{:?}", parse_detail(&data(DETAIL).unwrap())));

    let c = http.call(0);
    assert_eq!((c.method.as_str(), c.url.as_str()), ("POST", "https://api.github.com/graphql"));
    let vars = &c.body.unwrap()["variables"];
    assert_eq!((vars["owner"].as_str(), vars["name"].as_str()), (Some("Zuexx"), Some("kumiko")));
    assert!(vars.get("number").is_none());
    assert_eq!(http.call(2).body.unwrap()["variables"]["number"], 7);
}

fn page(path: &str) -> String {
    format!(r#"[{{"filename":"{path}","status":"modified","additions":1,"deletions":2,"patch":"@@"}}]"#)
}

#[test]
fn files_follow_pages() {
    let next = "https://api.github.com/repositories/1/pulls/7/files?per_page=100&page=2";
    let http = Seq::new(vec![res(200, &page("a.rs"), Some(next)), res(200, &page("b.rs"), None)]);
    let files = files_with(&http, "t", &id(), 7).unwrap();
    assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["a.rs", "b.rs"]);
    assert_eq!(http.count(), 2);
    let first = http.call(0);
    assert_eq!(first.method, "GET");
    assert_eq!(first.url, "https://api.github.com/repos/Zuexx/kumiko/pulls/7/files?per_page=100");
    assert_eq!(http.call(1).url, next);
}

#[test]
fn list_forbidden() {
    let body = r#"{"data":null,"errors":[{"type":"FORBIDDEN","message":"nope"}]}"#;
    let http = Seq::new(vec![res(200, body, None)]);
    assert_eq!(list_with(&http, "t", &id()).unwrap_err(), "GH_NO_ACCESS");
}

#[test]
fn files_401() {
    let http = Seq::new(vec![res(401, r#"{"message":"Bad credentials"}"#, None)]);
    assert_eq!(files_with(&http, "t", &id(), 7).unwrap_err(), "GH_AUTH_EXPIRED");
}

#[test]
fn files_refuse_foreign_next_url() {
    for bad in [
        "https://evil.example/files?page=2",
        "https://api.github.com.evil.example/files?page=2",
        "https://api.github.com@evil.example/files?page=2",
    ] {
        let http = Seq::new(vec![res(200, &page("a.rs"), Some(bad))]);
        let e = files_with(&http, "t", &id(), 7).unwrap_err();
        assert_eq!(e, "GitHub 回傳的分頁網址不正確", "{bad}");
        assert_eq!(http.count(), 1, "{bad}");
    }
}

#[test]
fn files_non_array_body_is_error() {
    let http = Seq::new(vec![res(200, r#"{"message":"oops"}"#, None)]);
    assert!(files_with(&http, "t", &id(), 7).is_err());
}

const SHA: &str = "0123456789abcdef0123456789abcdef01234567";
const U: &str = "https://api.github.com/repos/Zuexx/kumiko";

#[test]
fn writes_send_expected_requests() {
    let ok = || res(200, "{}", None);
    let http = Seq::new(vec![
        res(201, r#"{"number":12}"#, None), // create
        ok(),                               // merge
        ok(),                               // review
        res(201, "{}", None),               // comment
        ok(),                               // update-branch
        res(201, "", None),                 // rerun 3
        res(201, "", None),                 // rerun 5
    ]);
    assert_eq!(create_with(&http, "t", &id(), "feat", "main", "標題", "內文", true).unwrap(), 12);
    merge_with(&http, "t", &id(), 7, "squash", false, Some(SHA)).unwrap();
    review_with(&http, "t", &id(), 7, "request-changes", "請改").unwrap();
    comment_with(&http, "t", &id(), 7, "好").unwrap();
    update_branch_with(&http, "t", &id(), 7).unwrap();
    rerun_with(&http, "t", &id(), &[5, 3, 5]).unwrap();

    let c = http.call(0);
    assert_eq!((c.method.as_str(), c.url.as_str()), ("POST", format!("{U}/pulls").as_str()));
    assert_eq!(
        c.body.unwrap(),
        serde_json::json!({"head":"feat","base":"main","title":"標題","body":"內文","draft":true})
    );
    let c = http.call(1);
    assert_eq!((c.method.as_str(), c.url.as_str()), ("PUT", format!("{U}/pulls/7/merge").as_str()));
    assert_eq!(c.body.unwrap(), serde_json::json!({"merge_method":"squash","sha":SHA}));
    let c = http.call(2);
    assert_eq!((c.method.as_str(), c.url.as_str()), ("POST", format!("{U}/pulls/7/reviews").as_str()));
    assert_eq!(c.body.unwrap(), serde_json::json!({"event":"REQUEST_CHANGES","body":"請改"}));
    let c = http.call(3);
    assert_eq!((c.method.as_str(), c.url.as_str()), ("POST", format!("{U}/issues/7/comments").as_str()));
    assert_eq!(c.body.unwrap(), serde_json::json!({"body":"好"}));
    let c = http.call(4);
    assert_eq!((c.method.as_str(), c.url.as_str()), ("PUT", format!("{U}/pulls/7/update-branch").as_str()));
    assert_eq!(http.call(5).url, format!("{U}/actions/runs/3/rerun-failed-jobs"));
    assert_eq!(http.call(6).url, format!("{U}/actions/runs/5/rerun-failed-jobs"));
    assert_eq!(http.call(6).method, "POST");
    assert_eq!(http.count(), 7);
}

#[test]
fn merge_without_expected_head_has_no_sha() {
    let http = Seq::new(vec![res(200, "{}", None)]);
    merge_with(&http, "t", &id(), 7, "merge", false, None).unwrap();
    assert_eq!(http.call(0).body.unwrap(), serde_json::json!({"merge_method":"merge"}));
}

#[test]
fn graphql_writes_use_node_id() {
    let node = r#"{"data":{"repository":{"pullRequest":{"id":"PR_x"}}}}"#;
    let ok = r#"{"data":{}}"#;
    let http = Seq::new(vec![
        res(200, node, None), res(200, ok, None), // auto merge
        res(200, node, None), res(200, ok, None), // disable
        res(200, node, None), res(200, ok, None), // ready
    ]);
    merge_with(&http, "t", &id(), 7, "squash", true, None).unwrap();
    disable_auto_with(&http, "t", &id(), 7).unwrap();
    ready_with(&http, "t", &id(), 7).unwrap();
    let q = http.call(0).body.unwrap();
    assert_eq!(q["variables"]["number"], 7);
    let m = http.call(1).body.unwrap();
    assert!(m["query"].as_str().unwrap().contains("enablePullRequestAutoMerge"));
    assert_eq!(m["variables"]["id"], "PR_x");
    assert_eq!(m["variables"]["method"], "SQUASH");
    assert!(http.call(3).body.unwrap()["query"].as_str().unwrap().contains("disablePullRequestAutoMerge"));
    assert_eq!(http.call(3).body.unwrap()["variables"]["id"], "PR_x");
    assert!(http.call(5).body.unwrap()["query"].as_str().unwrap().contains("markPullRequestReadyForReview"));
    assert_eq!(http.call(5).body.unwrap()["variables"]["id"], "PR_x");
}

#[test]
fn merge_stale_head_is_gh_stale() {
    let http = Seq::new(vec![res(409, r#"{"message":"Head branch was modified"}"#, None)]);
    assert_eq!(merge_with(&http, "t", &id(), 7, "merge", false, Some(SHA)).unwrap_err(), "GH_STALE");
}

#[test]
fn bad_way_and_kind_rejected() {
    let http = Seq::new(vec![]);
    assert_eq!(merge_with(&http, "t", &id(), 7, "x", false, None).unwrap_err(), "不認得的合併方式：x");
    assert_eq!(merge_with(&http, "t", &id(), 7, "x", true, None).unwrap_err(), "不認得的合併方式：x");
    assert_eq!(review_with(&http, "t", &id(), 7, "y", "").unwrap_err(), "不認得的審查類型：y");
    assert_eq!(http.count(), 0);
}

fn pull_json(head_ref: &str, sha: &str, head_repo: Option<&str>) -> String {
    let head_repo = head_repo.map_or("null".to_string(), |r| format!(r#"{{"full_name":"{r}"}}"#));
    format!(
        r#"{{"head":{{"ref":"{head_ref}","sha":"{sha}","repo":{head_repo}}},"base":{{"repo":{{"full_name":"Zuexx/kumiko"}}}}}}"#
    )
}

/// 本機 a（main）、裸遠端 origin（有 main、feat、refs/pull/9/head）。回 (a, c1, c2)：遠端 feat = c2，c1 是它的父提交。
fn fixture(t: &Tmp) -> (String, String, String) {
    use crate::commands::tests::commit_file;
    let a = init_repo(&t.path("a"));
    with_remote(t, &a);
    sh(&a, &["checkout", "-q", "-b", "feat"]);
    commit_file(&a, "f.txt", "1\n", "c1");
    let c1 = sh(&a, &["rev-parse", "HEAD"]).trim().to_string();
    commit_file(&a, "f.txt", "2\n", "c2");
    let c2 = sh(&a, &["rev-parse", "HEAD"]).trim().to_string();
    sh(&a, &["push", "-q", "origin", "feat"]);
    sh(&a, &["push", "-q", "origin", "HEAD:refs/pull/9/head"]);
    sh(&a, &["checkout", "-q", "main"]);
    sh(&a, &["branch", "-q", "-D", "feat"]);
    (a, c1, c2)
}

fn head_branch(a: &str) -> String {
    sh(a, &["rev-parse", "--abbrev-ref", "HEAD"]).trim().to_string()
}

fn pull_reply(head_ref: &str, sha: &str, head_repo: Option<&str>) -> Seq {
    Seq::new(vec![res(200, &pull_json(head_ref, sha, head_repo), None)])
}

#[test]
fn checkout_same_repo_creates_tracking_branch() {
    let t = Tmp::new();
    let (a, _, c2) = fixture(&t);
    let http = pull_reply("feat", &c2, Some("Zuexx/kumiko"));
    checkout_with(&http, "t", &a, "origin", &id(), 9).unwrap();
    assert_eq!(http.call(0).url, format!("{U}/pulls/9"));
    assert_eq!(head_branch(&a), "feat");
    assert_eq!(sh(&a, &["rev-parse", "HEAD"]).trim(), c2);
    assert_eq!(sh(&a, &["rev-parse", "--abbrev-ref", "feat@{upstream}"]).trim(), "origin/feat");
}

#[test]
fn checkout_same_repo_fast_forwards() {
    let t = Tmp::new();
    let (a, c1, c2) = fixture(&t);
    sh(&a, &["branch", "-q", "feat", &c1]);
    let http = pull_reply("feat", &c2, Some("Zuexx/kumiko"));
    checkout_with(&http, "t", &a, "origin", &id(), 9).unwrap();
    assert_eq!(head_branch(&a), "feat");
    assert_eq!(sh(&a, &["rev-parse", "HEAD"]).trim(), c2);
}

#[test]
fn checkout_diverged_does_not_switch() {
    use crate::commands::tests::commit_file;
    let t = Tmp::new();
    let (a, c1, c2) = fixture(&t);
    sh(&a, &["checkout", "-q", "-b", "feat", &c1]);
    commit_file(&a, "mine.txt", "x\n", "mine");
    let mine = sh(&a, &["rev-parse", "HEAD"]).trim().to_string();
    sh(&a, &["checkout", "-q", "main"]);
    let http = pull_reply("feat", &c2, Some("Zuexx/kumiko"));
    let e = checkout_with(&http, "t", &a, "origin", &id(), 9).unwrap_err();
    assert!(e.contains("沒有切換"), "{e}");
    assert_eq!(e, "本機的 feat 有自己的提交，和 PR 不同步，沒有切換");
    assert_eq!(head_branch(&a), "main");
    assert_eq!(sh(&a, &["rev-parse", "feat"]).trim(), mine);
}

#[test]
fn checkout_already_contains_switches_without_moving() {
    use crate::commands::tests::commit_file;
    let t = Tmp::new();
    let (a, _, c2) = fixture(&t);
    sh(&a, &["checkout", "-q", "-b", "feat", &c2]);
    commit_file(&a, "ahead.txt", "x\n", "ahead");
    let ahead = sh(&a, &["rev-parse", "HEAD"]).trim().to_string();
    sh(&a, &["checkout", "-q", "main"]);
    let http = pull_reply("feat", &c2, Some("Zuexx/kumiko"));
    checkout_with(&http, "t", &a, "origin", &id(), 9).unwrap();
    assert_eq!(head_branch(&a), "feat");
    assert_eq!(sh(&a, &["rev-parse", "HEAD"]).trim(), ahead);
}

#[test]
fn checkout_fork_uses_pull_ref() {
    let t = Tmp::new();
    let (a, _, c2) = fixture(&t);
    let http = pull_reply("feat", &c2, Some("someone/kumiko"));
    checkout_with(&http, "t", &a, "origin", &id(), 9).unwrap();
    assert_eq!(head_branch(&a), "pr-9");
    assert_eq!(sh(&a, &["rev-parse", "HEAD"]).trim(), c2);
    assert!(crate::git::git(&a, &["rev-parse", "--abbrev-ref", "pr-9@{upstream}"]).is_err());
}

#[test]
fn checkout_deleted_fork_is_treated_as_fork() {
    let t = Tmp::new();
    let (a, _, c2) = fixture(&t);
    let http = pull_reply("feat", &c2, None);
    checkout_with(&http, "t", &a, "origin", &id(), 9).unwrap();
    assert_eq!(head_branch(&a), "pr-9");
}

#[test]
fn checkout_rejects_bad_ref() {
    let t = Tmp::new();
    let (a, _, c2) = fixture(&t);
    for bad in ["-x", "a..b", ""] {
        let http = pull_reply(bad, &c2, Some("Zuexx/kumiko"));
        assert_eq!(checkout_with(&http, "t", &a, "origin", &id(), 9).unwrap_err(), "GitHub 回傳的分支名稱不正確");
    }
    let http = pull_reply("feat", "nothex", Some("Zuexx/kumiko"));
    assert_eq!(checkout_with(&http, "t", &a, "origin", &id(), 9).unwrap_err(), "GitHub 回傳的分支名稱不正確");
    assert_eq!(head_branch(&a), "main");
}
