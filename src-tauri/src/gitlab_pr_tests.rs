use super::*;
use crate::accounts_tests::{tmp, MemSecrets};
use crate::commands::tests::{clone_of, init_repo, sh, with_remote, write, Tmp};
use crate::gitlab_http::tests::FakeGl;
use crate::gitlab_http::GL_FORBIDDEN;

const PROJECT: &str = include_str!("../tests/fixtures/gitlab/project.json");
const MR: &str = include_str!("../tests/fixtures/gitlab/mr.json");
const MR_DRAFT: &str = include_str!("../tests/fixtures/gitlab/mr-draft.json");
const MR_CONFLICT: &str = include_str!("../tests/fixtures/gitlab/mr-conflict.json");
const MR_LIST: &str = include_str!("../tests/fixtures/gitlab/mr-list.json");
const APPROVALS: &str = include_str!("../tests/fixtures/gitlab/approvals.json");
const DISCUSSIONS: &str = include_str!("../tests/fixtures/gitlab/discussions.json");
const COMMITS: &str = include_str!("../tests/fixtures/gitlab/commits.json");
const JOBS: &str = include_str!("../tests/fixtures/gitlab/jobs.json");
const HOST: &str = "https://gitlab.acme.com";

fn web() -> GlId {
    GlId { host: HOST.into(), path: "acme/platform/web".into() }
}

fn json(text: &str) -> Value {
    serde_json::from_str(text).unwrap()
}

fn dir_with_alice(name: &str) -> (std::path::PathBuf, MemSecrets) {
    let dir = tmp(name);
    std::fs::write(
        dir.join("accounts.json"),
        format!(r#"[{{"service":"gitlab","org":"{HOST}","id":"2","name":"Alice Chen","email":"","expires":"2027-10-12","username":"alice","aliases":[]}}]"#),
    )
    .unwrap();
    let s = MemSecrets::default();
    s.map.lock().unwrap().insert(format!("gitlab:{HOST}"), "glpat-alice".into());
    (dir, s)
}

#[test]
fn merge_ways_follow_merge_method_and_squash_option() {
    let ways = |m: &str, sq: &str| merge_ways(&serde_json::json!({ "merge_method": m, "squash_option": sq }));
    assert_eq!(ways("merge", "default_off"), [MergeWay::Merge, MergeWay::Squash]);
    assert_eq!(ways("merge", "default_on"), [MergeWay::Squash, MergeWay::Merge]);
    assert_eq!(ways("rebase_merge", "never"), [MergeWay::Semilinear]);
    assert_eq!(ways("ff", "never"), [MergeWay::Rebase]);
    assert_eq!(ways("ff", "always"), [MergeWay::Squash]);
}

#[test]
fn repo_from_project_fixture() {
    let r = parse_repo(&json(PROJECT), &web(), "alice", "Alice Chen", Some("2027-10-12".into()));
    assert_eq!(r.project_id, json(PROJECT)["id"].as_u64().unwrap());
    assert_eq!(r.default_branch, "main");
    assert_eq!(r.web_url, "http://localhost:8929/acme/platform/web");
    assert_eq!(r.merge_ways, [MergeWay::Merge, MergeWay::Squash]);
    assert!(r.remove_source_branch_after_merge);
    assert_eq!((r.viewer.as_str(), r.viewer_name.as_str(), r.expires.as_deref()), ("alice", "Alice Chen", Some("2027-10-12")));
}

#[test]
fn forge_without_account_auth_and_unreachable() {
    let mk_ok = |t: String| -> Box<dyn GlHttp> {
        assert_eq!(t, "glpat-alice");
        Box::new(FakeGl::new(&[("/projects/acme%2Fplatform%2Fweb", 200, PROJECT)]))
    };
    let (dir, s) = dir_with_alice("gl-forge");
    let kind = |r: ForgeResult| serde_json::to_value(r).unwrap();
    match forge_with(&dir, &s, &mk_ok, &web()).unwrap() {
        ForgeResult::Gitlab { repo } => assert_eq!((repo.viewer.as_str(), repo.host.as_str()), ("alice", HOST)),
        _ => panic!("expected gitlab"),
    }
    let no_account = serde_json::json!({ "kind": "gitlabNoAccount", "host": HOST });
    assert_eq!(kind(forge_with(&tmp("gl-forge-none"), &s, &mk_ok, &web()).unwrap()), no_account);
    assert_eq!(kind(forge_with(&dir, &MemSecrets::default(), &mk_ok, &web()).unwrap()), no_account);
    let mk_401 = |_: String| -> Box<dyn GlHttp> { Box::new(FakeGl::new(&[("/projects/acme%2Fplatform%2Fweb", 401, "{}")])) };
    assert_eq!(kind(forge_with(&dir, &s, &mk_401, &web()).unwrap()), serde_json::json!({ "kind": "gitlabAuth", "host": HOST }));
    let mk_down = |_: String| -> Box<dyn GlHttp> { Box::new(FakeGl::new(&[])) };
    assert_eq!(kind(forge_with(&dir, &s, &mk_down, &web()).unwrap()), serde_json::json!({ "kind": "gitlabUnreachable", "host": HOST }));
    let mk_403 = |_: String| -> Box<dyn GlHttp> { Box::new(FakeGl::new(&[("/projects/acme%2Fplatform%2Fweb", 403, "{}")])) };
    assert!(matches!(forge_with(&dir, &s, &mk_403, &web()), Err(e) if e == GL_FORBIDDEN));
}

#[test]
fn summary_from_mr_and_approvals() {
    let p = parse_summary(&json(MR), &json(APPROVALS), "alice");
    let gl = p.gitlab.clone().unwrap();
    assert_eq!((p.number, p.title.as_str(), p.head.as_str(), p.base.as_str()), (1, "改問候", "feature/greet", "main"));
    assert_eq!(p.url, "http://localhost:8929/acme/platform/web/-/merge_requests/1");
    assert_eq!(p.author.login, "Alice Chen");
    assert!(p.author.avatar.starts_with("https://www.gravatar.com/"));
    assert!(p.viewer_is_author && !p.is_draft && !p.cross_repo && !p.auto_merge);
    assert!(p.requested.is_empty(), "bob already approved");
    assert_eq!(p.checks, [CheckState::Bad]);
    assert_eq!(p.merge_state, "discussions_not_resolved");
    assert_eq!(gl.detailed_merge_status, "discussions_not_resolved");
    assert_eq!(gl.approved_by.iter().map(|x| x.login.as_str()).collect::<Vec<_>>(), ["Bob Lin"]);
    assert!(!gl.my_approved);
    assert!(gl.force_remove_source_branch && !gl.has_conflicts);
    assert_eq!(gl.head_sha, json(MR)["sha"].as_str().unwrap());
    assert_eq!(gl.diff_refs.unwrap().head_sha, gl.head_sha);
    assert!(p.ado.is_none());

    let bob = parse_summary(&json(MR), &json(APPROVALS), "bob");
    assert!(bob.gitlab.unwrap().my_approved && !bob.viewer_is_author);
    let not_yet = parse_summary(&json(MR), &Value::Null, "bob");
    assert_eq!(not_yet.requested, ["bob"]);
    assert!(!not_yet.gitlab.unwrap().my_approved);
}

#[test]
fn draft_conflict_and_missing_diff_refs() {
    assert!(parse_summary(&json(MR_DRAFT), &Value::Null, "alice").is_draft);
    let c = parse_summary(&json(MR_CONFLICT), &Value::Null, "alice");
    assert_eq!((c.mergeable.as_str(), c.merge_state.as_str()), ("CONFLICTING", "conflict"));
    assert!(c.gitlab.unwrap().has_conflicts);
    let mut pending = json(MR);
    pending["diff_refs"] = serde_json::json!({ "base_sha": null, "start_sha": null, "head_sha": null });
    assert_eq!(parse_summary(&pending, &Value::Null, "alice").gitlab.unwrap().diff_refs, None);
}

#[test]
fn fork_mr_is_cross_repo() {
    let mut mr = json(MR);
    mr["source_project_id"] = serde_json::json!(99);
    assert!(parse_summary(&mr, &Value::Null, "alice").cross_repo);
}

#[test]
fn list_reads_each_mr_and_its_approvals_in_list_order() {
    let http = FakeGl::new(&[
        ("/merge_requests", 200, MR_LIST),
        ("/merge_requests/1", 200, MR),
        ("/merge_requests/2", 200, MR_DRAFT),
        ("/merge_requests/3", 200, MR_CONFLICT),
        ("/merge_requests/1/approvals", 200, APPROVALS),
        ("/merge_requests/2/approvals", 403, "{}"),
        ("/merge_requests/3/approvals", 200, r#"{"approved_by":[]}"#),
    ]);
    let prs = list_with(&http, &web(), "alice").unwrap();
    assert_eq!(prs.iter().map(|p| p.number).collect::<Vec<_>>(), [3, 2, 1]);
    assert!(prs[1].is_draft);
    assert_eq!(prs[2].gitlab.as_ref().unwrap().approved_by.len(), 1);
    let urls = http.urls();
    assert!(urls[0].starts_with(&format!("{HOST}/api/v4/projects/acme%2Fplatform%2Fweb/merge_requests?state=opened")), "{}", urls[0]);
    assert_eq!(urls.len(), 7);
}

#[test]
fn list_stops_on_auth_or_unreachable() {
    let http = FakeGl::new(&[
        ("/merge_requests", 200, MR_LIST),
        ("/merge_requests/1", 401, "{}"),
        ("/merge_requests/2", 200, MR_DRAFT),
        ("/merge_requests/3", 200, MR_CONFLICT),
        ("/approvals", 200, "{}"),
    ]);
    assert_eq!(list_with(&http, &web(), "alice").unwrap_err(), GL_AUTH);
    assert_eq!(list_with(&FakeGl::new(&[]), &web(), "alice").unwrap_err(), GL_UNREACHABLE);
}

#[test]
fn threads_from_discussions() {
    let ts = parse_threads(json(DISCUSSIONS).as_array().unwrap());
    let by_body = |b: &str| ts.iter().find(|t| t.comments[0].body == b).unwrap_or_else(|| panic!("{b}"));

    let sys = by_body("requested review from @bob");
    assert!(sys.system && !sys.resolvable && sys.path.is_none());

    let general = by_body("一般留言：請幫忙看");
    assert!(!general.system && !general.resolvable && general.path.is_none());
    assert_eq!(general.status, ThreadStatus::Active);

    let added = by_body("新增的這行要大寫嗎？");
    assert_eq!((added.path.as_deref(), added.side, added.start, added.end), (Some("app.txt"), Some(LineSide::New), Some(6), Some(6)));
    assert_eq!(added.comments.len(), 2);
    assert_eq!(added.comments[1].author.login, "Alice Chen");
    assert!(added.resolvable);
    assert_eq!(added.status, ThreadStatus::Active);
    assert_eq!(added.id.len(), 40);

    let removed = by_body("刪掉的這行是故意的？");
    assert_eq!((removed.side, removed.start, removed.end), (Some(LineSide::Old), Some(8), Some(8)));

    let context = by_body("前後文的行也能留言");
    assert_eq!((context.side, context.end), (Some(LineSide::New), Some(7)));

    let multi = by_body("多行留言");
    assert_eq!((multi.path.as_deref(), multi.side, multi.start, multi.end), (Some("hello.txt"), Some(LineSide::New), Some(1), Some(2)));

    let done = by_body("這串會被標成已解決");
    assert_eq!(done.status, ThreadStatus::Resolved);
    assert!(done.resolvable && done.path.is_none());

    assert!(by_body("approved this merge request").system);
    assert_eq!(ts.len(), 8);
}

#[test]
fn thread_status_counts_only_resolvable_notes() {
    let d = serde_json::json!([{ "id": "x", "notes": [
        { "id": 1, "body": "a", "resolvable": true, "resolved": true },
        { "id": 2, "body": "b", "resolvable": false },
    ]}, { "id": "y", "notes": [] }]);
    let ts = parse_threads(d.as_array().unwrap());
    assert_eq!(ts.len(), 1);
    assert_eq!(ts[0].status, ThreadStatus::Resolved);
}

#[test]
fn renamed_file_threads_use_the_new_path_on_both_sides_like_the_file_list() {
    let pos = |old_line: Value, new_line: Value| serde_json::json!({ "id": "r", "notes": [{ "id": 1, "body": "x", "position": {
        "position_type": "text", "old_path": "old.txt", "new_path": "new.txt", "old_line": old_line, "new_line": new_line,
    }}]});
    let ts = parse_threads(&[pos(Value::from(3), Value::Null), pos(Value::Null, Value::from(4))]);
    assert_eq!((ts[0].path.as_deref(), ts[0].side), (Some("new.txt"), Some(LineSide::Old)));
    assert_eq!((ts[1].path.as_deref(), ts[1].side), (Some("new.txt"), Some(LineSide::New)));
}

#[test]
fn jobs_become_checks_with_retryable_ids() {
    let cs = parse_jobs(json(JOBS).as_array().unwrap());
    let got: Vec<(&str, CheckState, Option<u64>)> = cs.iter().map(|c| (c.name.as_str(), c.state, c.run_id)).collect();
    let id_of = |n: &str| json(JOBS).as_array().unwrap().iter().find(|j| j["name"] == n).unwrap()["id"].as_u64();
    assert_eq!(got, [("test", CheckState::Ok, id_of("test")), ("lint", CheckState::Bad, id_of("lint"))]);
    assert!(cs[1].url.as_deref().unwrap().contains("/-/jobs/"));
    assert!(cs[1].started_at.is_some() && cs[1].completed_at.is_some());
    let allowed = parse_jobs(&[serde_json::json!({ "id": 5, "name": "x", "status": "failed", "allow_failure": true })]);
    assert_eq!(allowed[0].state, CheckState::Skip);
}

#[test]
fn detail_reads_discussions_commits_and_pipeline_jobs() {
    let mr = json(MR);
    let pipe = &mr["head_pipeline"];
    let jobs_path = format!("/projects/{}/pipelines/{}/jobs", pipe["project_id"], pipe["id"]);
    let http = FakeGl::new(&[
        ("/merge_requests/1", 200, MR),
        ("/merge_requests/1/discussions", 200, DISCUSSIONS),
        ("/merge_requests/1/commits", 200, COMMITS),
        (&jobs_path, 200, JOBS),
    ]);
    let d = detail_with(&http, &web(), 1).unwrap();
    assert!(d.body.contains("加 hello.txt"));
    assert_eq!(d.commits.iter().map(|c| c.headline.as_str()).collect::<Vec<_>>(), ["再改一點", "改問候"]);
    assert_eq!(d.commits[0].author.login, "Alice Chen");
    assert_eq!(d.checks.len(), 2);
    assert_eq!(d.threads.len(), 8);
    assert!(http.urls().iter().any(|u| u.starts_with(&format!("{HOST}/api/v4{jobs_path}?per_page=100"))));
}

#[test]
fn detail_without_pipeline_has_no_checks() {
    let mut mr = json(MR_DRAFT);
    mr["head_pipeline"] = Value::Null;
    let text = mr.to_string();
    let http = FakeGl::new(&[("/merge_requests/2", 200, &text), ("/discussions", 200, "[]"), ("/commits", 200, "[]")]);
    assert!(detail_with(&http, &web(), 2).unwrap().checks.is_empty());
    assert!(!http.urls().iter().any(|u| u.contains("/pipelines/")));
}

fn remote_with_mr_head(t: &Tmp) -> (String, String, String) {
    let a = init_repo(&t.path("a"));
    write(&a, "app.txt", "one\ntwo\n");
    sh(&a, &["add", "-A"]);
    sh(&a, &["commit", "-q", "-m", "base"]);
    let remote = with_remote(t, &a);
    let base = sh(&a, &["rev-parse", "HEAD"]).trim().to_string();
    let b = clone_of(t, &remote, "b");
    sh(&a, &["checkout", "-q", "-b", "feature/greet"]);
    write(&a, "app.txt", "one\nTWO\n");
    write(&a, "hello.txt", "hello\n");
    sh(&a, &["add", "-A"]);
    sh(&a, &["commit", "-q", "-m", "greet"]);
    let head = sh(&a, &["rev-parse", "HEAD"]).trim().to_string();
    sh(&a, &["push", "-q", "origin", "HEAD:refs/merge-requests/4/head"]);
    (b, base, head)
}

fn refs(base: &str, head: &str) -> GlDiffRefs {
    GlDiffRefs { base_sha: base.into(), start_sha: base.into(), head_sha: head.into() }
}

#[test]
fn local_files_fetch_the_mr_head_ref_even_without_the_source_branch() {
    let t = Tmp::new();
    let (b, base, head) = remote_with_mr_head(&t);
    let files = local_files(&b, "origin", 4, &refs(&base, &head)).unwrap();
    let got: Vec<(&str, &str, u64, u64)> = files.iter().map(|f| (f.path.as_str(), f.status.as_str(), f.additions, f.deletions)).collect();
    assert_eq!(got, [("app.txt", "modified", 1, 1), ("hello.txt", "added", 1, 0)]);
    assert!(files[0].patch.as_deref().unwrap().contains("+TWO"));
    assert_eq!(sh(&b, &["rev-parse", "refs/kumiko/mr/4"]).trim(), head);
    assert!(sh(&b, &["branch", "-a"]).lines().all(|l| !l.contains("feature/greet")), "no branch is created");
}

#[test]
fn local_files_errors() {
    let t = Tmp::new();
    let (b, base, head) = remote_with_mr_head(&t);
    assert!(local_files(&b, "origin", 5, &refs(&base, &head)).is_err(), "MR ref that does not exist");
    assert_eq!(local_files(&b, "origin", 4, &refs(&base, "--all")).unwrap_err(), GL_DIFF_PENDING);
    assert_eq!(local_files(&b, "origin", 4, &refs("", &head)).unwrap_err(), GL_DIFF_PENDING);
    let gone = "0123456789abcdef0123456789abcdef01234567";
    assert_eq!(local_files(&b, "origin", 4, &refs(&base, gone)).unwrap_err(), GL_SOURCE_GONE);
}

#[test]
fn files_with_waits_for_diff_refs() {
    let mut mr = json(MR);
    mr["diff_refs"] = Value::Null;
    let text = mr.to_string();
    let http = FakeGl::new(&[("/merge_requests/1", 200, &text)]);
    assert_eq!(files_with(&http, "/nowhere", "origin", &web(), 1).unwrap_err(), GL_DIFF_PENDING);
}

#[test]
fn avatars_on_self_hosted_uploads_go_through_the_backend() {
    let p = |url: &str| gl_person(&serde_json::json!({ "name": "A", "username": "a", "avatar_url": url })).avatar;
    assert_eq!(p("https://gitlab.acme.com/uploads/-/system/user/avatar/2/avatar.png"), "gl:https://gitlab.acme.com/uploads/-/system/user/avatar/2/avatar.png");
    assert_eq!(p("https://gitlab.com/uploads/-/system/user/avatar/2/avatar.png"), "https://gitlab.com/uploads/-/system/user/avatar/2/avatar.png");
    assert_eq!(p("https://www.gravatar.com/avatar/x?s=80&d=identicon"), "https://www.gravatar.com/avatar/x?s=80&d=identicon");
    assert_eq!(gl_person(&serde_json::json!({ "username": "a" })).login, "a");
}

#[test]
fn avatar_token_only_goes_to_the_same_origin_as_the_account() {
    let hosts = vec![HOST.to_string(), "http://localhost:8929".to_string()];
    let host = |u: &str| avatar_host(u, &hosts).cloned();
    assert_eq!(host("gl:https://gitlab.acme.com/uploads/-/system/user/avatar/2/a.png").as_deref(), Some(HOST));
    assert_eq!(host("gl:http://localhost:8929/uploads/-/system/user/avatar/2/a.png").as_deref(), Some("http://localhost:8929"));
    assert_eq!(host("gl:http://gitlab.acme.com/uploads/-/system/user/avatar/2/a.png"), None);
    assert_eq!(host("gl:https://gitlab.acme.com:8443/uploads/a.png"), None);
    assert_eq!(host("gl:https://gitlab.acme.com.evil.test/uploads/a.png"), None);
    assert_eq!(host("gl:https://evil.test/x?https://gitlab.acme.com/uploads/a.png"), None);
    assert_eq!(host("gl:https://gitlab.acme.com/api/v4/user"), None);
}

#[test]
fn avatar_data_url_and_rejections() {
    let url = "gl:https://gitlab.acme.com/uploads/-/system/user/avatar/2/a.png";
    let mut http = FakeGl::new(&[]);
    http.images.push((url[3..].into(), "image/png; charset=binary".into(), vec![1, 2, 3]));
    assert_eq!(avatar_with(&http, url).unwrap(), "data:image/png;base64,AQID");
    let mut html = FakeGl::new(&[]);
    html.images.push((url[3..].into(), "text/html".into(), b"<html>".to_vec()));
    assert_eq!(avatar_with(&html, url).unwrap_err(), GL_AUTH);
    let mut big = FakeGl::new(&[]);
    big.images.push((url[3..].into(), "image/png".into(), vec![0; AVATAR_MAX + 1]));
    assert!(avatar_with(&big, url).is_err());
}

#[test]
fn avatar_for_uses_the_matching_account_token() {
    let (dir, s) = dir_with_alice("gl-avatar");
    let mk = |t: String| -> Box<dyn GlHttp> {
        assert_eq!(t, "glpat-alice");
        let mut h = FakeGl::new(&[]);
        h.images.push(("https://gitlab.acme.com/uploads/-/system/user/avatar/2/a.png".into(), "image/png".into(), vec![1]));
        Box::new(h)
    };
    assert_eq!(avatar_for(&dir, &s, &mk, "gl:https://gitlab.acme.com/uploads/-/system/user/avatar/2/a.png").unwrap(), "data:image/png;base64,AQ==");
    let never = |_: String| -> Box<dyn GlHttp> { panic!("token must not be used") };
    assert!(avatar_for(&dir, &s, &never, "gl:https://other.test/uploads/a.png").is_err());
    assert_eq!(avatar_for(&dir, &MemSecrets::default(), &never, "gl:https://gitlab.acme.com/uploads/a.png").unwrap_err(), GL_NO_ACCOUNT);
}

#[test]
fn template_prefers_gitlab_default_then_falls_back() {
    let t = Tmp::new();
    let root = std::path::PathBuf::from(t.path("tpl"));
    std::fs::create_dir_all(root.join(".gitlab/merge_request_templates")).unwrap();
    std::fs::write(root.join("pull_request_template.md"), "github").unwrap();
    assert_eq!(find_template(&root).as_deref(), Some("github"));
    std::fs::write(root.join(".gitlab/merge_request_templates/Bug.md"), "bug").unwrap();
    assert_eq!(find_template(&root).as_deref(), Some("github"));
    std::fs::write(root.join(".gitlab/merge_request_templates/DEFAULT.md"), "gitlab").unwrap();
    assert_eq!(find_template(&root).as_deref(), Some("gitlab"));
}

#[test]
fn system_note_markdown_becomes_plain_text() {
    let cases = [
        ("marked this merge request as **ready**", "marked this merge request as ready"),
        ("changed title from **{-Draft: fix-}** to **{+fix+}**", "changed title from Draft: fix to fix"),
        ("changed target branch from `main` to `release/1.2`", "changed target branch from main to release/1.2"),
        (
            "added 1 commit\n\n<ul><li>abc1234 - Tidy up &amp; fix</li></ul>\n\n[Compare with previous version](https://g/acme/web/-/merge_requests/1/diffs?diff_id=2)",
            "added 1 commit abc1234 - Tidy up & fix Compare with previous version",
        ),
        ("requested review from @bob", "requested review from @bob"),
        ("a * b and 2 < 3 and [x]", "a * b and 2 < 3 and [x]"),
    ];
    for (body, want) in cases {
        assert_eq!(system_text(body), want, "{body}");
    }
    let d = serde_json::json!([
        { "id": "s", "notes": [{ "id": 1, "system": true, "body": "marked this merge request as **draft**" }] },
        { "id": "u", "notes": [{ "id": 2, "system": false, "body": "keep **bold** for the Markdown view" }] },
    ]);
    let ts = parse_threads(d.as_array().unwrap());
    assert_eq!(ts[0].comments[0].body, "marked this merge request as draft");
    assert_eq!(ts[1].comments[0].body, "keep **bold** for the Markdown view");
}

#[test]
fn list_skips_an_mr_that_fails_alone_but_not_when_all_fail() {
    let http = FakeGl::new(&[
        ("/merge_requests", 200, MR_LIST),
        ("/merge_requests/1", 200, MR),
        ("/merge_requests/2", 404, "{}"),
        ("/merge_requests/3", 500, r#"{"message":"500 Internal Server Error"}"#),
        ("/approvals", 200, "{}"),
    ]);
    let prs = list_with(&http, &web(), "alice").unwrap();
    assert_eq!(prs.iter().map(|p| p.number).collect::<Vec<_>>(), [1]);

    let none = FakeGl::new(&[
        ("/merge_requests", 200, MR_LIST),
        ("/merge_requests/1", 404, "{}"),
        ("/merge_requests/2", 404, "{}"),
        ("/merge_requests/3", 404, "{}"),
    ]);
    assert_eq!(list_with(&none, &web(), "alice").unwrap_err(), crate::gitlab_http::GL_NOT_FOUND);

    let empty = FakeGl::new(&[("/merge_requests", 200, "[]")]);
    assert!(list_with(&empty, &web(), "alice").unwrap().is_empty());
}

#[test]
fn avatar_token_goes_only_under_the_subpath_of_the_account() {
    let hosts = vec!["https://devops.example.test/gitlab".to_string()];
    let host = |u: &str| avatar_host(u, &hosts).cloned();
    assert_eq!(host("gl:https://devops.example.test/gitlab/uploads/-/system/user/avatar/2/a.png").as_deref(), Some("https://devops.example.test/gitlab"));
    assert_eq!(host("gl:https://devops.example.test/plan/uploads/a.png"), None);
    assert_eq!(host("gl:https://devops.example.test/gitlabx/uploads/a.png"), None);
}
