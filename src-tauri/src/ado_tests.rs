// Azure DevOps 網址判斷與 API 網址組裝的純函式測試。

use crate::ado::{org_url, parse_ado_remote, web_pr_url, AdoId};

fn shop(org: &str) -> AdoId {
    AdoId { org: org.into(), project: "Shop Web".into(), repo: "web".into() }
}

#[test]
fn ado_remote_formats() {
    let want = shop("contoso");
    for url in [
        "https://dev.azure.com/contoso/Shop%20Web/_git/web",
        "https://contoso@dev.azure.com/contoso/Shop%20Web/_git/web",
        "git@ssh.dev.azure.com:v3/contoso/Shop%20Web/web",
        "https://contoso.visualstudio.com/Shop%20Web/_git/web",
        "https://contoso.visualstudio.com/DefaultCollection/Shop%20Web/_git/web",
        "https://Contoso@dev.azure.com/Contoso/Shop%20Web/_git/web.git/",
    ] {
        assert_eq!(parse_ado_remote(url), Some(want.clone()), "{url}");
    }
}

#[test]
fn ado_remote_rejects_other_hosts_and_short_paths() {
    assert_eq!(parse_ado_remote("git@github.com:o/r.git"), None);
    assert_eq!(parse_ado_remote("https://dev.azure.com/contoso"), None);
    assert_eq!(parse_ado_remote("https://dev.azure.com/contoso/Shop/_git/web/extra"), None);
}

#[test]
fn ado_api_encodes() {
    let id = AdoId { org: "contoso".into(), project: "商店 Web".into(), repo: "web".into() };
    let api = id.api("pullrequests");
    assert!(api.contains("%E5%95%86%E5%BA%97%20Web"), "{api}");
    assert_eq!(
        api,
        "https://dev.azure.com/contoso/%E5%95%86%E5%BA%97%20Web/_apis/git/repositories/web/pullrequests"
    );
}

#[test]
fn ado_org_and_web_urls() {
    assert_eq!(org_url("contoso", "projects"), "https://dev.azure.com/contoso/_apis/projects");
    assert_eq!(
        web_pr_url(&shop("contoso"), 7),
        "https://dev.azure.com/contoso/Shop%20Web/_git/web/pullrequest/7"
    );
}

// ---------- 讀取（用 tests/fixtures/ado 的真實回應與假的 Http） ----------

use crate::accounts;
use crate::accounts_tests::{tmp, FakeHttp, MemSecrets};
use crate::ado_http::Http;
use crate::ado_pr;
use crate::commands::tests::{init_repo, sh, Tmp};
use crate::gh::Gh;
use crate::gh_accounts_tests::FakeCli;
use crate::github_http::{GhHttp, Res};
use crate::pr::{forge, forge_repo_with, Forge, ForgeResult};
use serde_json::Value;

const CONNECTION: &str = include_str!("../tests/fixtures/ado/connection.json");
const PR_LIST: &str = include_str!("../tests/fixtures/ado/pr-list.json");
const PR_ONE: &str = include_str!("../tests/fixtures/ado/pr.json");
const THREADS: &str = include_str!("../tests/fixtures/ado/threads.json");
const POLICIES: &str = include_str!("../tests/fixtures/ado/policies.json");
const POLICIES_BUILD: &str = include_str!("../tests/fixtures/ado/policies-build.json");

/// ADO 路徑不會碰 GitHub API
struct NoHttp;

impl GhHttp for NoHttp {
    fn get(&self, _: &str, _: &str) -> Result<Res, String> {
        unreachable!()
    }
    fn post_form(&self, _: &str, _: &[(&str, &str)]) -> Result<Res, String> {
        unreachable!()
    }
}

fn kumiko() -> AdoId {
    AdoId { org: "contoso".into(), project: "kumiko".into(), repo: "kumiko".into() }
}

fn json(t: &str) -> Value {
    serde_json::from_str(t).unwrap()
}

/// 已連接 contoso 的資料夾（帳號 id 取自 connection.json）
fn dir_with_account(name: &str) -> (std::path::PathBuf, MemSecrets) {
    let dir = tmp(name);
    let s = MemSecrets::default();
    let http = FakeHttp::new(&[("connectionData", 200, CONNECTION)]);
    accounts::connect(&dir, &s, &http, "contoso", "SECRET-PAT", None).unwrap();
    (dir, s)
}

#[test]
fn parse_list_fixture() {
    let (dir, _) = dir_with_account("list");
    let http = FakeHttp::new(&[("policy/evaluations", 200, POLICIES), ("pullrequests", 200, PR_LIST)]);
    let list = ado_pr::list_with(&http, &dir, &kumiko()).unwrap();
    assert_eq!(list.len(), 2);
    assert!(list[0].is_draft);
    let demo = list.iter().find(|p| p.title == "示範 PR").unwrap();
    assert_eq!((demo.head.as_str(), demo.base.as_str()), ("feature/demo", "main"));
    assert!(demo.author.avatar.starts_with("ado:"));
    assert_eq!(demo.ado.as_ref().unwrap().my_vote, 10);
    assert!(demo.viewer_is_author);
    assert_eq!(demo.url, "https://dev.azure.com/contoso/kumiko/_git/kumiko/pullrequest/1");
    assert!(demo.requested.is_empty());
    // 每個 PR 一次原則請求
    assert_eq!(http.seen.lock().unwrap().iter().filter(|u| u.contains("policy/evaluations")).count(), 2);
}

#[test]
fn parse_threads_fixture() {
    let th = ado_pr::parse_threads(&json(THREADS));
    let by = |id: u64| th.iter().find(|t| t.id == id).unwrap();
    assert!(by(5).system && by(6).system);
    assert!(!by(1).system);
    assert_eq!(by(4).status, "resolved");
    assert_eq!(by(4).comments.len(), 2);
    assert_eq!(by(2).status, "active");
    let new = by(2);
    assert_eq!((new.side.as_deref(), new.start, new.end), (Some("new"), Some(3), Some(3)));
    assert_eq!(new.path.as_deref(), Some("src/app.js"));
    assert_eq!(by(3).side.as_deref(), Some("old"));
    assert_eq!(by(1).path, None);
    assert_eq!(by(1).side, None);
}

#[test]
fn parse_threads_uses_tracked_position() {
    // 帶 $iteration 時 threadContext 是追蹤後的位置，trackingCriteria 是原本的
    let v = serde_json::json!({ "value": [{
        "id": 9, "status": "active",
        "threadContext": { "filePath": "/src/app.js", "rightFileStart": { "line": 8, "offset": 1 }, "rightFileEnd": { "line": 9, "offset": 1 } },
        "pullRequestThreadContext": { "trackingCriteria": {
            "origFilePath": "/src/app.js", "origRightFileStart": { "line": 3, "offset": 1 }, "origRightFileEnd": { "line": 4, "offset": 1 } } },
        "comments": [{ "id": 1, "content": "x", "author": {} }],
    }]});
    let t = &ado_pr::parse_threads(&v)[0];
    assert_eq!((t.side.as_deref(), t.start, t.end), (Some("new"), Some(8), Some(9)));
}

#[test]
fn fork_pr_is_cross_repo() {
    let mut pr = json(PR_ONE);
    assert!(!ado_pr::parse_summary(&pr, &Value::Null, &kumiko(), "").cross_repo);
    pr["forkSource"] = serde_json::json!({ "name": "refs/heads/main", "repository": { "id": "fork-repo" } });
    assert!(ado_pr::parse_summary(&pr, &Value::Null, &kumiko(), "").cross_repo);
}

#[test]
fn parse_policies_build() {
    let p = ado_pr::parse_policies(&json(POLICIES_BUILD), &kumiko());
    assert_eq!(p.len(), 4);
    let build = &p[1];
    assert_eq!((build.kind.as_str(), build.state.as_str(), build.blocking), ("build", "run", true));
    assert!(build.url.as_deref().unwrap().ends_with("/kumiko/_build/results?buildId=42"));
    assert_eq!((p[0].kind.as_str(), p[0].state.as_str()), ("reviewers", "ok"));
    assert_eq!((p[2].state.as_str(), p[2].blocking), ("bad", false));
    assert_eq!(ado_pr::merge_ways(&json(POLICIES_BUILD)), ["squash", "merge"]);
    assert_eq!(ado_pr::merge_ways(&json(POLICIES)), ["merge", "squash", "rebase", "semilinear"]);
}

#[test]
fn detail_maps_policies_to_checks_and_threads() {
    let http = FakeHttp::new(&[
        ("policy/evaluations", 200, POLICIES_BUILD),
        ("/threads", 200, THREADS),
        ("/commits", 200, r#"{"value":[{"commitId":"abc","comment":"標題\n內文","author":{"name":"小華"}}]}"#),
        ("/iterations", 200, r#"{"value":[{"id":1},{"id":3},{"id":2}]}"#),
        ("pullrequests/1", 200, PR_ONE),
    ]);
    let d = ado_pr::detail_with(&http, &kumiko(), 1).unwrap();
    // 留言串的位置以最新一輪（對合併基點）為準
    let seen = http.seen.lock().unwrap().clone();
    let th = seen.iter().find(|u| u.contains("/threads")).unwrap();
    assert!(th.contains("/pullrequests/1/threads?$iteration=3&$baseIteration=0&"), "{th}");
    assert!(d.comments.is_empty() && d.reviews.is_empty());
    assert_eq!(d.threads.len(), 7);
    assert_eq!(d.checks.len(), 4);
    assert_eq!(d.checks[1].state, "run");
    assert_eq!(d.checks[1].run_id, None);
    assert_eq!((d.commits[0].oid.as_str(), d.commits[0].headline.as_str()), ("abc", "標題"));
    assert_eq!(d.body, "這是測試用的 PR。");
}

fn repo_with_origin(t: &Tmp, url: &str) -> String {
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", url]);
    r
}

#[test]
fn forge_repo_no_account() {
    let t = Tmp::new();
    let r = repo_with_origin(&t, "https://dev.azure.com/contoso/kumiko/_git/kumiko");
    let gh = Gh { program: t.path("no-such-gh").into() };
    let mk = |_t: String| -> Box<dyn Http> { Box::new(FakeHttp::new(&[("connectionData", 203, "<html>")])) };
    let empty = tmp("noacc");
    let res = forge_repo_with(&gh, &r, &empty, &MemSecrets::default(), &mk, &FakeCli::default(), &NoHttp).unwrap();
    assert!(matches!(res, ForgeResult::AdoNoAccount { org } if org == "contoso"));

    // 帳號存在、權杖壞掉 → AdoAuth
    let (dir, s) = dir_with_account("auth");
    let res = forge_repo_with(&gh, &r, &dir, &s, &mk, &FakeCli::default(), &NoHttp).unwrap();
    assert!(matches!(res, ForgeResult::AdoAuth { org } if org == "contoso"));
}

#[test]
fn forge_repo_reads_ado_repo() {
    let t = Tmp::new();
    let r = repo_with_origin(&t, "https://dev.azure.com/contoso/kumiko/_git/kumiko");
    let gh = Gh { program: t.path("no-such-gh").into() };
    let (dir, s) = dir_with_account("ok");
    let repo = r#"{"id":"rid","defaultBranch":"refs/heads/main","project":{"id":"pid"}}"#;
    let mk = move |_t: String| -> Box<dyn Http> {
        Box::new(FakeHttp::new(&[("connectionData", 200, CONNECTION), ("repositories/kumiko", 200, repo)]))
    };
    match forge_repo_with(&gh, &r, &dir, &s, &mk, &FakeCli::default(), &NoHttp).unwrap() {
        ForgeResult::Ado { repo } => {
            assert_eq!((repo.repo_id.as_str(), repo.project_id.as_str(), repo.default_branch.as_str()), ("rid", "pid", "main"));
            assert_eq!(repo.viewer, "5be93d23-acf3-67a8-8e23-e02194145725");
            assert_eq!(repo.viewer_name, "陳小華");
            assert_eq!(repo.web_url, "https://dev.azure.com/contoso/kumiko/_git/kumiko");
        }
        _ => panic!("應該是 Ado"),
    }
}

#[test]
fn ado_project_with_space() {
    let t = Tmp::new();
    let r = repo_with_origin(&t, "https://dev.azure.com/contoso/Shop%20Web/_git/web");
    let Forge::Ado(id) = forge(&r) else { panic!("應該是 Ado") };
    let (dir, _) = dir_with_account("space");
    let http = FakeHttp::new(&[("pullrequests", 200, r#"{"value":[]}"#)]);
    ado_pr::list_with(&http, &dir, &id).unwrap();
    let urls = http.seen.lock().unwrap();
    assert!(urls[0].contains("/contoso/Shop%20Web/_apis/git/repositories/web/pullrequests"), "{}", urls[0]);
}

#[test]
fn avatar_org_only_for_azure_hosts() {
    use crate::ado::avatar_org;
    assert_eq!(avatar_org("ado:https://dev.azure.com/Contoso/_apis/x").as_deref(), Some("contoso"));
    assert_eq!(avatar_org("https://contoso.visualstudio.com/_apis/x").as_deref(), Some("contoso"));
    assert_eq!(avatar_org("https://evil.com/contoso/x"), None);
    assert_eq!(avatar_org("https://dev.azure.com.evil.com/contoso/x"), None);
    assert_eq!(avatar_org("http://dev.azure.com/contoso/x"), None);
    for bad in [
        "https://evil.com#.visualstudio.com/x",
        "https://evil.com?.visualstudio.com/x",
        "https://evil.com\\.visualstudio.com/x",
        "http://contoso.visualstudio.com/x",
        "https://a.b.visualstudio.com/x",
    ] {
        assert_eq!(avatar_org(bad), None, "{bad}");
        assert!(crate::ado::avatar_url(bad).is_none(), "{bad}");
    }
}

#[test]
fn avatar_becomes_data_url() {
    struct Img;
    impl Http for Img {
        fn send(&self, _: &str, _: &str, _: Option<&Value>) -> Result<(u16, String), String> {
            Err("ADO_NET".into())
        }
        fn bytes(&self, url: &str) -> Result<(String, Vec<u8>), String> {
            assert!(url.starts_with("https://"), "{url}");
            Ok(("image/png".into(), vec![1, 2, 3]))
        }
    }
    assert_eq!(ado_pr::avatar_with(&Img, "ado:https://dev.azure.com/c/x").unwrap(), "data:image/png;base64,AQID");
}

#[test]
fn policy_errors_other_than_scope_and_not_found_propagate() {
    let (dir, _) = dir_with_account("polerr");
    for (status, want) in [(500, Err("壞了".to_string())), (403, Ok(())), (404, Ok(())), (203, Err("ADO_AUTH".to_string()))] {
        let http = FakeHttp::new(&[
            ("policy/evaluations", status, r#"{"message":"壞了"}"#),
            ("pullrequests", 200, PR_LIST),
        ]);
        let got = ado_pr::list_with(&http, &dir, &kumiko()).map(|_| ());
        assert_eq!(got, want, "{status}");
    }
}

#[test]
fn avatar_rejects_non_image_oversize_and_foreign_hosts() {
    struct Fixed(&'static str, usize);
    impl Http for Fixed {
        fn send(&self, _: &str, _: &str, _: Option<&Value>) -> Result<(u16, String), String> {
            Err("ADO_NET".into())
        }
        fn bytes(&self, _: &str) -> Result<(String, Vec<u8>), String> {
            Ok((self.0.into(), vec![0; self.1]))
        }
    }
    let u = "ado:https://dev.azure.com/c/x";
    assert_eq!(ado_pr::avatar_with(&Fixed("text/html", 3), u), Err("ADO_AUTH".into()));
    assert!(ado_pr::avatar_with(&Fixed("image/png", ado_pr::AVATAR_MAX + 1), u).is_err());
    assert!(ado_pr::avatar_with(&Fixed("image/png", 3), "https://evil.com#.visualstudio.com/x").is_err());
    assert!(ado_pr::avatar_with(&Fixed("image/png", 3), u).is_ok());
}

#[test]
fn system_thread_follows_thread_type_or_first_comment() {
    let v = json(r#"{"value":[
      {"id":1,"comments":[{"id":1,"commentType":"text"},{"id":2,"commentType":"system"}]},
      {"id":2,"comments":[{"id":1,"commentType":"system"},{"id":2,"commentType":"text"}]},
      {"id":3,"commentType":"system","comments":[{"id":1,"commentType":"text"}]}]}"#);
    let th = ado_pr::parse_threads(&v);
    assert_eq!(th.iter().map(|t| t.system).collect::<Vec<_>>(), [false, true, true]);
}

/// 裸遠端＋副本 A（推了 feature/demo）＋從沒擷取過的副本 B；回 (B, source_sha, target_sha)
fn files_fixture(t: &Tmp) -> (String, String, String) {
    use crate::commands::tests::{clone_of, with_remote, write};
    let a = init_repo(&t.path("a"));
    write(&a, "b.txt", "one\ntwo\n");
    write(&a, "c.txt", "gone\n");
    write(&a, "d.txt", "moved line 1\nmoved line 2\nmoved line 3\nmoved line 4\n");
    sh(&a, &["add", "-A"]);
    sh(&a, &["commit", "-q", "-m", "base"]);
    let remote = with_remote(t, &a);
    let target = sh(&a, &["rev-parse", "HEAD"]).trim().to_string();
    let b = clone_of(t, &remote, "b");
    sh(&a, &["checkout", "-q", "-b", "feature/demo"]);
    write(&a, "a.txt", "new\n");
    write(&a, "b.txt", "one\ntwo\nthree\n");
    sh(&a, &["rm", "-q", "c.txt"]);
    sh(&a, &["mv", "d.txt", "e.txt"]);
    sh(&a, &["add", "-A"]);
    sh(&a, &["commit", "-q", "-m", "feature"]);
    let source = sh(&a, &["rev-parse", "HEAD"]).trim().to_string();
    sh(&a, &["push", "-q", "origin", "feature/demo"]);
    // main 之後又有新提交：不應影響結果
    sh(&a, &["checkout", "-q", "main"]);
    write(&a, "later.txt", "x\n");
    sh(&a, &["add", "-A"]);
    sh(&a, &["commit", "-q", "-m", "later"]);
    sh(&a, &["push", "-q", "origin", "main"]);
    (b, source, target)
}

#[test]
fn ado_local_files() {
    let t = Tmp::new();
    let (b, source, target) = files_fixture(&t);
    let files = ado_pr::local_files(&b, "origin", 7, "refs/heads/feature/demo", "refs/heads/main", &source, &target).unwrap();
    let got: Vec<(&str, &str, u64, u64)> = files.iter().map(|f| (f.path.as_str(), f.status.as_str(), f.additions, f.deletions)).collect();
    assert_eq!(
        got,
        [("a.txt", "added", 1, 0), ("b.txt", "modified", 1, 0), ("c.txt", "removed", 0, 1), ("e.txt", "renamed", 0, 0)]
    );
    assert!(files[1].patch.as_deref().unwrap().starts_with("@@"));
    assert!(files[1].patch.as_deref().unwrap().contains("+three"));
    assert!(files[3].patch.is_none());
}

#[test]
fn ado_local_files_stale() {
    let t = Tmp::new();
    let (b, _, target) = files_fixture(&t);
    let missing = "0123456789abcdef0123456789abcdef01234567";
    let r = ado_pr::local_files(&b, "origin", 7, "refs/heads/feature/demo", "refs/heads/main", missing, &target);
    assert_eq!(r.unwrap_err(), "ADO_SOURCE_GONE");
}

#[test]
fn ado_local_files_rejects_bad_refs_and_shas() {
    let t = Tmp::new();
    let (b, source, target) = files_fixture(&t);
    let go = |s: &str, tg: &str, ss: &str, ts: &str| ado_pr::local_files(&b, "origin", 7, s, tg, ss, ts);
    assert!(go("--upload-pack=x", "refs/heads/main", &source, &target).is_err());
    assert!(go("refs/heads/feature/demo", "-x", &source, &target).is_err());
    assert!(go("refs/x:refs/heads/main", "refs/heads/main", &source, &target).is_err());
    assert!(go("heads/feature/demo", "refs/heads/main", &source, &target).is_err());
    assert_eq!(go("refs/heads/feature/demo", "refs/heads/main", "--all", &target).unwrap_err(), "ADO_SOURCE_GONE");
    assert_eq!(go("refs/heads/feature/demo", "refs/heads/main", &source, "HEAD").unwrap_err(), "ADO_SOURCE_GONE");
}

#[test]
fn ado_files_with_reads_pr_fields() {
    let t = Tmp::new();
    let (b, source, target) = files_fixture(&t);
    let pr = format!(
        r#"{{"sourceRefName":"refs/heads/feature/demo","targetRefName":"refs/heads/main","lastMergeSourceCommit":{{"commitId":"{source}"}},"lastMergeTargetCommit":{{"commitId":"{target}"}}}}"#
    );
    let http = FakeHttp::new(&[("pullrequests/7", 200, &pr)]);
    let id = AdoId { org: "c".into(), project: "p".into(), repo: "r".into() };
    let files = ado_pr::files_with(&http, &b, "origin", &id, 7).unwrap();
    assert_eq!(files.len(), 4);
}

#[test]
fn ado_local_files_deleted_source_branch_is_stale() {
    let t = Tmp::new();
    let (b, source, target) = files_fixture(&t);
    sh(&t.path("a"), &["push", "-q", "origin", "--delete", "feature/demo"]);
    let r = ado_pr::local_files(&b, "origin", 7, "refs/heads/feature/demo", "refs/heads/main", &source, &target);
    assert_eq!(r.unwrap_err(), "ADO_SOURCE_GONE");
}

// ---------- 寫入 ----------

const ITERATIONS: &str = include_str!("../tests/fixtures/ado/iterations.json");
const CHANGES: &str = include_str!("../tests/fixtures/ado/changes.json");
const IDENTITIES: &str = include_str!("../tests/fixtures/ado/identities.json");

/// 最後一次請求的 (方法, 網址, body)
fn last_call(http: &FakeHttp) -> (String, String, Value) {
    let (m, u, b) = http.calls.lock().unwrap().last().cloned().unwrap();
    (m, u, b.unwrap_or(Value::Null))
}

#[test]
fn vote_request() {
    let (dir, _) = dir_with_account("vote");
    let viewer = accounts::account_for(&dir, "contoso").unwrap().id;
    let http = FakeHttp::new(&[("reviewers", 200, "{}")]);
    ado_pr::vote_with(&http, &dir, &kumiko(), 7, -5).unwrap();
    let (m, u, b) = last_call(&http);
    assert_eq!(m, "PUT");
    assert!(u.contains(&format!("/pullRequests/7/reviewers/{viewer}")), "{u}");
    assert_eq!(b, serde_json::json!({"vote": -5}));
    assert!(ado_pr::vote_with(&http, &dir, &kumiko(), 7, 3).is_err());
}

#[test]
fn merge_request_and_stale() {
    let pr = r#"{"lastMergeSourceCommit":{"commitId":"abc123"}}"#;
    let http = FakeHttp::new(&[("GET pullrequests/7", 200, pr), ("PATCH pullrequests/7", 200, "{}")]);
    ado_pr::merge_with(&http, &kumiko(), 7, "semilinear", false, Some("abc123")).unwrap();
    let (m, _, b) = last_call(&http);
    assert_eq!(m, "PATCH");
    assert_eq!(b["status"], "completed");
    assert_eq!(b["completionOptions"]["mergeStrategy"], "rebaseMerge");
    assert_eq!(b["completionOptions"]["deleteSourceBranch"], false);
    assert_eq!(b["lastMergeSourceCommit"]["commitId"], "abc123");

    // 前端看到的提交跟現在不同：不送出
    let http = FakeHttp::new(&[("GET pullrequests/7", 200, pr), ("PATCH pullrequests/7", 200, "{}")]);
    assert_eq!(ado_pr::merge_with(&http, &kumiko(), 7, "merge", false, Some("old")).unwrap_err(), "ADO_STALE");
    assert!(http.calls.lock().unwrap().iter().all(|(m, _, _)| m == "GET"));

    // 伺服器說來源提交已變
    for status in [400, 409, 500] {
        let body = r#"{"message":"TF401192: The source branch has changed"}"#;
        let http = FakeHttp::new(&[("GET pullrequests/7", 200, pr), ("PATCH pullrequests/7", status, body)]);
        assert_eq!(ado_pr::merge_with(&http, &kumiko(), 7, "squash", false, None).unwrap_err(), "ADO_STALE", "{status}");
    }
}

#[test]
fn merge_ways_and_auto() {
    let pr = r#"{"lastMergeSourceCommit":{"commitId":"abc123"}}"#;
    for (way, want) in [("merge", "noFastForward"), ("squash", "squash"), ("rebase", "rebase")] {
        let http = FakeHttp::new(&[("GET pullrequests/7", 200, pr), ("PATCH pullrequests/7", 200, "{}")]);
        ado_pr::merge_with(&http, &kumiko(), 7, way, false, None).unwrap();
        assert_eq!(last_call(&http).2["completionOptions"]["mergeStrategy"], want);
    }
    let http = FakeHttp::new(&[]);
    assert_eq!(ado_pr::merge_with(&http, &kumiko(), 7, "merge", true, None).unwrap_err(), "Azure DevOps 的自動完成還不支援");
    assert!(http.calls.lock().unwrap().is_empty());
    assert!(ado_pr::merge_with(&http, &kumiko(), 7, "bogus", false, None).is_err());
}

#[test]
fn line_comment_new_and_old() {
    let http = FakeHttp::new(&[
        ("GET pullrequests/7/iterations/1/changes", 200, CHANGES),
        ("GET pullrequests/7/iterations", 200, ITERATIONS),
        ("POST pullrequests/7/threads", 200, "{}"),
    ]);
    ado_pr::line_comment_with(&http, &kumiko(), 7, "src/app.js", "new", 13, 15, "留言").unwrap();
    let (m, u, b) = last_call(&http);
    assert_eq!(m, "POST");
    assert!(u.contains("/pullrequests/7/threads"), "{u}");
    let ctx = &b["threadContext"];
    assert_eq!(ctx["filePath"], "/src/app.js");
    assert_eq!(ctx["rightFileStart"]["line"], 13);
    assert_eq!(ctx["rightFileEnd"]["line"], 15);
    assert_eq!(ctx["rightFileStart"]["offset"], 1);
    assert!(ctx.get("leftFileStart").is_none());
    assert_eq!(b["pullRequestThreadContext"]["changeTrackingId"], 2);
    assert_eq!(b["pullRequestThreadContext"]["iterationContext"]["firstComparingIteration"], 1);
    assert_eq!(b["pullRequestThreadContext"]["iterationContext"]["secondComparingIteration"], 1);
    assert_eq!(b["comments"][0]["content"], "留言");
    assert_eq!(b["status"], "active");

    ado_pr::line_comment_with(&http, &kumiko(), 7, "src/app.js", "old", 3, 4, "舊").unwrap();
    let ctx = &last_call(&http).2["threadContext"];
    assert_eq!(ctx["leftFileStart"]["line"], 3);
    assert_eq!(ctx["leftFileEnd"]["line"], 4);
    assert!(ctx.get("rightFileStart").is_none());

    // 不在變更裡的檔案、錯誤的位置
    assert!(ado_pr::line_comment_with(&http, &kumiko(), 7, "nope.js", "new", 1, 1, "x").is_err());
    assert!(ado_pr::line_comment_with(&http, &kumiko(), 7, "src/app.js", "both", 1, 1, "x").is_err());
    assert!(ado_pr::line_comment_with(&http, &kumiko(), 7, "src/app.js", "new", 5, 2, "x").is_err());
}

#[test]
fn comment_thread_status_and_reply() {
    let http = FakeHttp::new(&[("pullrequests/7", 200, "{}")]);
    ado_pr::comment_with(&http, &kumiko(), 7, "嗨").unwrap();
    let (m, u, b) = last_call(&http);
    assert_eq!(m, "POST");
    assert!(u.contains("/pullrequests/7/threads?"), "{u}");
    assert_eq!(b["comments"][0]["parentCommentId"], 0);
    assert_eq!(b["comments"][0]["commentType"], 1);
    assert_eq!(b["status"], "active");

    ado_pr::thread_reply_with(&http, &kumiko(), 7, 9, "回覆").unwrap();
    let (m, u, b) = last_call(&http);
    assert_eq!(m, "POST");
    assert!(u.contains("/threads/9/comments"), "{u}");
    assert_eq!(b, serde_json::json!({"content":"回覆","parentCommentId":1,"commentType":1}));

    ado_pr::thread_status_with(&http, &kumiko(), 7, 9, true).unwrap();
    let (m, u, b) = last_call(&http);
    assert_eq!((m.as_str(), b["status"].as_str()), ("PATCH", Some("fixed")));
    assert!(u.contains("/threads/9?"), "{u}");
    ado_pr::thread_status_with(&http, &kumiko(), 7, 9, false).unwrap();
    assert_eq!(last_call(&http).2["status"], "active");

    ado_pr::ready_with(&http, &kumiko(), 7).unwrap();
    assert_eq!(last_call(&http).2, serde_json::json!({"isDraft": false}));
}

#[test]
fn create_with_reviewers() {
    let http = FakeHttp::new(&[("pullrequests", 201, r#"{"pullRequestId":42}"#)]);
    let n = ado_pr::create_with(&http, &kumiko(), "feature/demo", "main", "標題", "內容", true, &["a".into(), "b".into()]).unwrap();
    assert_eq!(n, 42);
    let (m, _, b) = last_call(&http);
    assert_eq!(m, "POST");
    assert_eq!(b["reviewers"], serde_json::json!([{"id":"a"},{"id":"b"}]));
    assert_eq!(b["sourceRefName"], "refs/heads/feature/demo");
    assert_eq!(b["targetRefName"], "refs/heads/main");
    assert_eq!((b["title"].as_str(), b["description"].as_str(), b["isDraft"].as_bool()), (Some("標題"), Some("內容"), Some(true)));
}

#[test]
fn search_people_users_only() {
    let mut v = json(IDENTITIES);
    let mut group = v["value"][0].clone();
    group["id"] = "group-1".into();
    group["providerDisplayName"] = "[contoso]\\Team".into();
    group["properties"]["SchemaClassName"]["$value"] = "Group".into();
    v["value"].as_array_mut().unwrap().push(group);
    let http = FakeHttp::new(&[("identities", 200, &v.to_string())]);
    let hits = ado_pr::search_people_with(&http, &kumiko(), "陳 &x=1").unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].id, "5be93d23-acf3-67a8-8e23-e02194145725");
    assert_eq!(hits[0].email, "hua.chen@contoso.com");
    let (_, u, _) = last_call(&http);
    assert!(u.starts_with("https://vssps.dev.azure.com/contoso/_apis/identities?"), "{u}");
    assert!(u.contains("filterValue=%E9%99%B3%20%26x%3D1&"), "{u}");
    // 空白查詢不送出請求
    let n = http.calls.lock().unwrap().len();
    assert!(ado_pr::search_people_with(&http, &kumiko(), "  ").unwrap().is_empty());
    assert_eq!(http.calls.lock().unwrap().len(), n);
}

/// 權杖沒勾 Identity 時 vssps 回 401：改從這個儲存庫的 PR 裡出現過的人找，不說權杖過期
#[test]
fn search_people_falls_back_to_pr_people() {
    let mut v = json(PR_LIST);
    let mut group = v["value"][0]["createdBy"].clone();
    group["id"] = "group-1".into();
    group["displayName"] = "[contoso]\\陳組".into();
    group["isContainer"] = true.into();
    v["value"][0]["reviewers"] = serde_json::json!([group]);
    let http = FakeHttp::new(&[("identities", 401, ""), ("pullrequests?", 200, &v.to_string())]);
    let hits = ado_pr::search_people_with(&http, &kumiko(), "陳").unwrap();
    assert_eq!(hits.len(), 1, "去重、排除群組");
    assert_eq!(hits[0].id, "5be93d23-acf3-67a8-8e23-e02194145725");
    assert_eq!(hits[0].email, "hua.chen@contoso.com");
    let (_, u, _) = last_call(&http);
    assert!(u.contains("searchCriteria.status=all"), "{u}");
    // 用 email 也找得到，不分大小寫
    assert_eq!(ado_pr::search_people_with(&http, &kumiko(), "HUA.chen").unwrap().len(), 1);
    // 都找不到：說缺 Identity 權限
    assert_eq!(ado_pr::search_people_with(&http, &kumiko(), "zzz").unwrap_err(), "ADO_IDENTITY_SCOPE");
    // 203 登入頁、403 也一樣
    let http = FakeHttp::new(&[("identities", 403, ""), ("pullrequests?", 200, PR_LIST)]);
    assert_eq!(ado_pr::search_people_with(&http, &kumiko(), "陳").unwrap().len(), 1);
}

#[test]
fn template_azuredevops_first() {
    let t = Tmp::new();
    let root = t.path("tpl");
    std::fs::create_dir_all(format!("{root}/.azuredevops")).unwrap();
    std::fs::create_dir_all(format!("{root}/.github")).unwrap();
    std::fs::write(format!("{root}/.azuredevops/PULL_REQUEST_TEMPLATE.md"), "ADO 範本").unwrap();
    std::fs::write(format!("{root}/.github/pull_request_template.md"), "GH 範本").unwrap();
    assert_eq!(ado_pr::find_template(std::path::Path::new(&root)).as_deref(), Some("ADO 範本"));
    std::fs::remove_dir_all(format!("{root}/.azuredevops")).unwrap();
    assert_eq!(ado_pr::find_template(std::path::Path::new(&root)).as_deref(), Some("GH 範本"));
}

#[test]
fn checkout_fetches_source_and_tracks() {
    let t = Tmp::new();
    let (b, _, _) = files_fixture(&t);
    let pr = r#"{"sourceRefName":"refs/heads/feature/demo"}"#;
    let http = FakeHttp::new(&[("pullrequests/7", 200, pr)]);
    let id = AdoId { org: "c".into(), project: "p".into(), repo: "r".into() };
    ado_pr::checkout_with(&http, &b, "origin", &id, 7).unwrap();
    assert_eq!(crate::git::git(&b, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap().trim(), "feature/demo");
    // 壞的分支名稱不會碰 git
    let bad = FakeHttp::new(&[("pullrequests/7", 200, r#"{"sourceRefName":"refs/heads/--upload-pack=x y"}"#)]);
    assert!(ado_pr::checkout_with(&bad, &b, "origin", &id, 7).is_err());
    let bad = FakeHttp::new(&[("pullrequests/7", 200, r#"{"sourceRefName":"refs/heads/-x"}"#)]);
    assert!(ado_pr::checkout_with(&bad, &b, "origin", &id, 7).is_err());
}

#[test]
fn checkout_existing_branch_fast_forwards() {
    use crate::commands::tests::write;
    let t = Tmp::new();
    let (b, _, _) = files_fixture(&t);
    let a = t.path("a");
    let pr = r#"{"sourceRefName":"refs/heads/feature/demo"}"#;
    let http = FakeHttp::new(&[("pullrequests/7", 200, pr)]);
    let id = AdoId { org: "c".into(), project: "p".into(), repo: "r".into() };
    let head = |r: &str| crate::git::git(r, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
    let commit_push = |name: &str| {
        sh(&a, &["checkout", "-q", "feature/demo"]);
        write(&a, name, "x\n");
        sh(&a, &["add", "-A"]);
        sh(&a, &["commit", "-q", "-m", name]);
        sh(&a, &["push", "-q", "origin", "feature/demo"]);
        head(&a)
    };
    ado_pr::checkout_with(&http, &b, "origin", &id, 7).unwrap();
    sh(&b, &["checkout", "-q", "main"]);

    // 作者推了新提交：再取出一次要快轉到最新
    let newer = commit_push("fix1.txt");
    ado_pr::checkout_with(&http, &b, "origin", &id, 7).unwrap();
    assert_eq!(head(&b), newer);

    // 本機領先（自己還沒推的提交）：照樣成功，不動本機提交
    write(&b, "mine.txt", "m\n");
    sh(&b, &["add", "-A"]);
    sh(&b, &["commit", "-q", "-m", "mine"]);
    let mine = head(&b);
    ado_pr::checkout_with(&http, &b, "origin", &id, 7).unwrap();
    assert_eq!(head(&b), mine);

    // 兩邊分岔：說清楚沒有更新
    commit_push("fix2.txt");
    let err = ado_pr::checkout_with(&http, &b, "origin", &id, 7).unwrap_err();
    assert!(err.contains("本機分支有自己的提交"), "{err}");
    assert_eq!(head(&b), mine);
}

#[test]
fn checkout_refuses_fork_pr() {
    let t = Tmp::new();
    let (b, _, _) = files_fixture(&t);
    let pr = r#"{"sourceRefName":"refs/heads/main","forkSource":{"name":"refs/heads/main","repository":{"id":"fork"}}}"#;
    let http = FakeHttp::new(&[("pullrequests/7", 200, pr)]);
    let id = AdoId { org: "c".into(), project: "p".into(), repo: "r".into() };
    let before = crate::git::git(&b, &["rev-parse", "HEAD"]).unwrap();
    let err = ado_pr::checkout_with(&http, &b, "origin", &id, 7).unwrap_err();
    assert!(err.contains("分叉"), "{err}");
    assert_eq!(crate::git::git(&b, &["rev-parse", "HEAD"]).unwrap(), before);
}
