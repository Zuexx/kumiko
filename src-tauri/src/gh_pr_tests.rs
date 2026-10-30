// gh_pr（GitHub PR 走 API）測試：用依序回應並記錄請求的假 GhHttp。

use crate::gh_pr::*;
use crate::github::{data, parse_detail, parse_list, parse_repo, RepoId};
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
