use super::*;
use crate::commands::tests::{clone_of, init_repo, sh, with_remote, write, Tmp};
use crate::gitlab_http::tests::FakeGl;
use serde_json::json;

const PROJECT: &str = include_str!("../tests/fixtures/gitlab/project.json");
const MR: &str = include_str!("../tests/fixtures/gitlab/mr.json");
const MR_DRAFT: &str = include_str!("../tests/fixtures/gitlab/mr-draft.json");
const MEMBERS: &str = include_str!("../tests/fixtures/gitlab/members-search.json");
const HEAD: &str = "a7ceec60cccffe394ea9a7349fd74774d495d52a";
const API: &str = "https://gitlab.acme.com/api/v4/projects/acme%2Fplatform%2Fweb";

fn web() -> GlId {
    GlId { host: "https://gitlab.acme.com".into(), path: "acme/platform/web".into() }
}

fn calls(http: &FakeGl) -> Vec<(String, String, Option<Value>)> {
    http.calls.lock().unwrap().clone()
}

fn writes(http: &FakeGl) -> Vec<(String, String, Option<Value>)> {
    calls(http).into_iter().filter(|(m, _, _)| m != "GET").collect()
}

fn one(method: &str, rest: &str, body: Option<Value>) -> Vec<(String, String, Option<Value>)> {
    vec![(method.into(), format!("{API}{rest}"), body)]
}

#[test]
fn comment_posts_a_note() {
    let http = FakeGl::new(&[("/merge_requests/1/notes", 201, "{}")]);
    comment_with(&http, &web(), 1, "請看一下").unwrap();
    assert_eq!(calls(&http), one("POST", "/merge_requests/1/notes", Some(json!({ "body": "請看一下" }))));
}

#[test]
fn reply_and_resolve_use_the_discussion_id() {
    let id = "6a9c1750b37d513a43987b574953fceb50b03ce7";
    let http = FakeGl::new(&[("/notes", 201, "{}"), (&format!("/discussions/{id}"), 200, "{}")]);
    thread_reply_with(&http, &web(), 1, id, "好").unwrap();
    thread_status_with(&http, &web(), 1, id, true).unwrap();
    thread_status_with(&http, &web(), 1, id, false).unwrap();
    let got = calls(&http);
    assert_eq!(got[0], one("POST", &format!("/merge_requests/1/discussions/{id}/notes"), Some(json!({ "body": "好" })))[0]);
    assert_eq!((got[1].0.as_str(), got[1].1.as_str()), ("PUT", format!("{API}/merge_requests/1/discussions/{id}?resolved=true").as_str()));
    assert_eq!(got[2].1, format!("{API}/merge_requests/1/discussions/{id}?resolved=false"));
}

#[test]
fn discussion_ids_that_are_not_hex_are_refused_before_any_request() {
    let http = FakeGl::new(&[]);
    for bad in ["", "../../users", "abc?x=1", "12 34"] {
        assert!(thread_reply_with(&http, &web(), 1, bad, "x").is_err(), "{bad}");
        assert!(thread_status_with(&http, &web(), 1, bad, true).is_err(), "{bad}");
    }
    assert!(calls(&http).is_empty());
}

const CAN_APPROVE: &str = r#"{"user_has_approved":false,"user_can_approve":true}"#;
const APPROVED: &str = r#"{"user_has_approved":true,"user_can_approve":true}"#;
const SEEN: &str = "0123456789abcdef0123456789abcdef01234567";

#[test]
fn approve_pins_the_head_the_user_saw_and_posts_the_text_as_a_note() {
    let http = FakeGl::new(&[("/merge_requests/1", 200, MR), ("/approvals", 200, CAN_APPROVE), ("/approve", 201, "{}"), ("/notes", 201, "{}")]);
    review_with(&http, &web(), 1, ReviewKind::Approve, "", Some(SEEN)).unwrap();
    assert_eq!(writes(&http), one("POST", "/merge_requests/1/approve", Some(json!({ "sha": SEEN }))));

    let http = FakeGl::new(&[("/approvals", 200, CAN_APPROVE), ("/approve", 201, "{}"), ("/notes", 201, "{}")]);
    review_with(&http, &web(), 1, ReviewKind::Approve, " 看起來不錯 ", Some(SEEN)).unwrap();
    let w = writes(&http);
    assert_eq!(w.len(), 2);
    assert_eq!(w[1], one("POST", "/merge_requests/1/notes", Some(json!({ "body": "看起來不錯" })))[0]);
}

#[test]
fn approve_after_new_commits_is_refused_with_a_refresh_hint() {
    let http = FakeGl::new(&[("/approvals", 200, CAN_APPROVE), ("/approve", 409, r#"{"message":"SHA does not match HEAD of source branch"}"#)]);
    assert_eq!(review_with(&http, &web(), 1, ReviewKind::Approve, "x", Some(SEEN)).unwrap_err(), head_moved());
    assert_eq!(writes(&http).len(), 1, "no note after a refused approval");
}

#[test]
fn approve_without_a_seen_head_writes_nothing() {
    for seen in [None, Some(""), Some("--all")] {
        let http = FakeGl::new(&[("/merge_requests/1", 200, MR), ("/approvals", 200, CAN_APPROVE), ("/approve", 201, "{}")]);
        assert!(review_with(&http, &web(), 1, ReviewKind::Approve, "", seen).is_err(), "{seen:?}");
        assert!(writes(&http).is_empty(), "{seen:?}");
    }
}

#[test]
fn approving_again_is_not_a_token_error() {
    let http = FakeGl::new(&[("/approvals", 200, APPROVED), ("/approve", 401, r#"{"message":"401 Unauthorized"}"#), ("/notes", 201, "{}")]);
    review_with(&http, &web(), 1, ReviewKind::Approve, "補一句", Some(SEEN)).unwrap();
    assert_eq!(writes(&http), one("POST", "/merge_requests/1/notes", Some(json!({ "body": "補一句" }))));
}

#[test]
fn approving_when_gitlab_does_not_allow_it_says_so() {
    let http = FakeGl::new(&[("/merge_requests/1", 200, MR), ("/approvals", 200, r#"{"user_has_approved":false,"user_can_approve":false}"#), ("/approve", 401, r#"{"message":"401 Unauthorized"}"#)]);
    let err = review_with(&http, &web(), 1, ReviewKind::Approve, "", Some(SEEN)).unwrap_err();
    assert_ne!(err, crate::gitlab_http::GL_AUTH);
    assert!(writes(&http).is_empty());
}

#[test]
fn comment_review_is_a_note_and_request_changes_is_not_supported() {
    let http = FakeGl::new(&[("/notes", 201, "{}")]);
    review_with(&http, &web(), 1, ReviewKind::Comment, "嗯", None).unwrap();
    assert_eq!(writes(&http).len(), 1);
    let http = FakeGl::new(&[]);
    assert!(review_with(&http, &web(), 1, ReviewKind::RequestChanges, "改", None).is_err());
    assert!(calls(&http).is_empty());
}

#[test]
fn unapprove_posts_unapprove() {
    let http = FakeGl::new(&[("/approvals", 200, APPROVED), ("/unapprove", 201, "{}")]);
    unapprove_with(&http, &web(), 1).unwrap();
    assert_eq!(writes(&http), one("POST", "/merge_requests/1/unapprove", None));
}

#[test]
fn unapprove_when_not_approved_is_done_without_a_404() {
    let http = FakeGl::new(&[("/approvals", 200, CAN_APPROVE), ("/unapprove", 404, r#"{"message":"404 Not Found"}"#)]);
    unapprove_with(&http, &web(), 1).unwrap();
    assert!(writes(&http).is_empty());
}

#[test]
fn merge_sends_squash_sha_and_the_mrs_remove_source_branch() {
    let http = FakeGl::new(&[("/merge_requests/1", 200, MR), ("/merge", 200, "{}")]);
    merge_with(&http, &web(), 1, "squash", false, Some(HEAD)).unwrap();
    assert_eq!(writes(&http), one("PUT", "/merge_requests/1/merge", Some(json!({ "squash": true, "sha": HEAD, "should_remove_source_branch": true }))));

    let mut mr: Value = serde_json::from_str(MR).unwrap();
    mr["force_remove_source_branch"] = json!(false);
    let text = mr.to_string();
    let http = FakeGl::new(&[("/merge_requests/1", 200, &text), ("/merge", 200, "{}")]);
    merge_with(&http, &web(), 1, "merge", true, None).unwrap();
    assert_eq!(writes(&http), one("PUT", "/merge_requests/1/merge", Some(json!({ "squash": false, "should_remove_source_branch": false, "auto_merge": true }))));
}

#[test]
fn merge_refuses_a_bad_sha_and_explains_a_moved_head() {
    let http = FakeGl::new(&[("/merge_requests/1", 200, MR), ("/merge", 409, r#"{"message":"SHA does not match HEAD of source branch: x"}"#)]);
    assert!(merge_with(&http, &web(), 1, "merge", false, Some("--force")).is_err());
    assert!(writes(&http).is_empty());
    let e = merge_with(&http, &web(), 1, "merge", false, Some(HEAD)).unwrap_err();
    assert!(!e.contains("SHA does not match"), "{e}");
}

#[test]
fn disable_auto_cancels_merge_when_pipeline_succeeds() {
    let http = FakeGl::new(&[("/cancel_merge_when_pipeline_succeeds", 201, "{}")]);
    disable_auto_with(&http, &web(), 1).unwrap();
    assert_eq!(calls(&http), one("POST", "/merge_requests/1/cancel_merge_when_pipeline_succeeds", None));
}

#[test]
fn draft_prefixes_are_stripped_like_gitlab() {
    assert_eq!(strip_draft("Draft: 還在做"), "還在做");
    assert_eq!(strip_draft("[Draft] x"), "x");
    assert_eq!(strip_draft("(draft) x"), "x");
    assert_eq!(strip_draft("draft: Draft: x"), "x");
    assert_eq!(strip_draft("Drafting the plan"), "Drafting the plan");
}

#[test]
fn ready_updates_the_title_without_the_draft_prefix() {
    let http = FakeGl::new(&[("/merge_requests/2", 200, MR_DRAFT)]);
    ready_with(&http, &web(), 2).unwrap();
    assert_eq!(writes(&http), one("PUT", "/merge_requests/2", Some(json!({ "title": "還在做" }))));
}

#[test]
fn rebase_puts_rebase() {
    let http = FakeGl::new(&[("/rebase", 202, r#"{"rebase_in_progress":true}"#)]);
    rebase_with(&http, &web(), 1).unwrap();
    assert_eq!(calls(&http), one("PUT", "/merge_requests/1/rebase", None));
}

#[test]
fn rerun_retries_each_failed_job_once() {
    let http = FakeGl::new(&[("/retry", 201, "{}")]);
    rerun_with(&http, &web(), &[2, 2, 5]).unwrap();
    let urls: Vec<String> = calls(&http).into_iter().map(|(m, u, _)| format!("{m} {u}")).collect();
    assert_eq!(urls, [format!("POST {API}/jobs/2/retry"), format!("POST {API}/jobs/5/retry")]);
}

#[test]
fn create_follows_the_project_default_for_removing_the_source_branch() {
    let http = FakeGl::new(&[("/merge_requests", 201, r#"{"iid":9}"#), ("/projects/acme%2Fplatform%2Fweb", 200, PROJECT)]);
    let n = create_with(&http, &web(), "feature/x", "main", "加功能", "說明", true, &["7".into()]).unwrap();
    assert_eq!(n, 9);
    let body = json!({
        "source_branch": "feature/x", "target_branch": "main", "title": "Draft: 加功能", "description": "說明",
        "reviewer_ids": [7], "remove_source_branch": true,
    });
    assert_eq!(writes(&http), one("POST", "/merge_requests", Some(body)));
}

#[test]
fn create_refuses_reviewer_ids_that_are_not_numbers() {
    let http = FakeGl::new(&[("/projects/acme%2Fplatform%2Fweb", 200, PROJECT)]);
    assert!(create_with(&http, &web(), "a", "main", "t", "", false, &["bob".into()]).is_err());
    assert!(writes(&http).is_empty());
}

#[test]
fn search_people_lists_active_project_members() {
    let http = FakeGl::new(&[("/members/all", 200, MEMBERS)]);
    let hits = search_people_with(&http, &web(), " bo ").unwrap();
    let got: Vec<(&str, &str, &str)> = hits.iter().map(|h| (h.id.as_str(), h.name.as_str(), h.email.as_str())).collect();
    assert_eq!(got, [("3", "Bob Lin", "@bob")]);
    assert_eq!(calls(&http)[0].1, format!("{API}/members/all?query=bo&per_page=20"));
    let blocked = r#"[{"id":4,"username":"bot","name":"","state":"blocked"},{"id":5,"username":"bea","name":"","state":"active"}]"#;
    let hits = search_people_with(&FakeGl::new(&[("/members/all", 200, blocked)]), &web(), "b").unwrap();
    assert_eq!(hits.iter().map(|h| h.name.as_str()).collect::<Vec<_>>(), ["bea"]);
    let http = FakeGl::new(&[]);
    assert!(search_people_with(&http, &web(), "  ").unwrap().is_empty());
    assert!(calls(&http).is_empty());
}

const PATCH: &str = "@@ -1,4 +1,4 @@\n one\n-two\n+TWO\n three\n four\n@@ -8,2 +8,3 @@\n eight\n nine\n+ten\n";

fn refs() -> GlDiffRefs {
    GlDiffRefs { base_sha: "b".repeat(40), start_sha: "s".repeat(40), head_sha: "h".repeat(40) }
}

fn code(path: &str, old: u32, new: u32) -> String {
    format!("{}_{old}_{new}", sha1_hex(path))
}

#[test]
fn line_code_is_sha1_of_the_path() {
    assert_eq!(sha1_hex("abc"), "a9993e364706816aba3e25717850c26c9cd0d89d");
}

#[test]
fn position_for_added_removed_and_context_lines() {
    let r = refs();
    let base = json!({ "position_type": "text", "base_sha": r.base_sha, "start_sha": r.start_sha, "head_sha": r.head_sha, "old_path": "old.txt", "new_path": "app.txt" });
    let with = |extra: Value| {
        let mut b = base.clone();
        for (k, v) in extra.as_object().unwrap() {
            b[k] = v.clone();
        }
        b
    };
    assert_eq!(line_position(PATCH, "old.txt", "app.txt", &r, "new", 2, 2).unwrap(), with(json!({ "new_line": 2 })));
    assert_eq!(line_position(PATCH, "old.txt", "app.txt", &r, "old", 2, 2).unwrap(), with(json!({ "old_line": 2 })));
    assert_eq!(line_position(PATCH, "old.txt", "app.txt", &r, "new", 3, 3).unwrap(), with(json!({ "old_line": 3, "new_line": 3 })));
    assert!(line_position(PATCH, "old.txt", "app.txt", &r, "new", 6, 6).is_err(), "line not in the diff");
    assert!(line_position(PATCH, "old.txt", "app.txt", &r, "old", 9, 9).is_err(), "context lines are addressed on the new side");
    assert!(line_position(PATCH, "old.txt", "app.txt", &r, "new", 3, 2).is_err());
    assert!(line_position(PATCH, "old.txt", "app.txt", &r, "left", 1, 1).is_err());
}

#[test]
fn blank_context_lines_without_a_leading_space_still_count() {
    let r = refs();
    let suppressed = "@@ -1,4 +1,4 @@\n a\n\n b\n-c\n+C\n";
    let p = line_position(suppressed, "f", "f", &r, "new", 4, 4).unwrap();
    assert_eq!((p["old_line"].clone(), p["new_line"].clone()), (Value::Null, json!(4)));
    let p = line_position(suppressed, "f", "f", &r, "old", 4, 4).unwrap();
    assert_eq!((p["old_line"].clone(), p["new_line"].clone()), (json!(4), Value::Null));
    let p = line_position(suppressed, "f", "f", &r, "new", 2, 2).unwrap();
    assert_eq!((p["old_line"].clone(), p["new_line"].clone()), (json!(2), json!(2)));
}

#[test]
fn position_for_a_range_has_line_codes_for_both_ends() {
    let r = refs();
    let p = line_position(PATCH, "app.txt", "app.txt", &r, "new", 1, 3).unwrap();
    assert_eq!((p["old_line"].clone(), p["new_line"].clone()), (json!(3), json!(3)));
    assert_eq!(p["line_range"]["start"], json!({ "line_code": code("app.txt", 1, 1), "type": null, "old_line": 1, "new_line": 1 }));
    assert_eq!(p["line_range"]["end"], json!({ "line_code": code("app.txt", 3, 3), "type": null, "old_line": 3, "new_line": 3 }));
    let p = line_position(PATCH, "app.txt", "app.txt", &r, "new", 9, 10).unwrap();
    assert_eq!(p["new_line"], json!(10));
    assert!(p["old_line"].is_null());
    assert_eq!(p["line_range"]["end"], json!({ "line_code": code("app.txt", 10, 10), "type": "new", "old_line": null, "new_line": 10 }));
    assert_eq!(p["line_range"]["start"]["type"], json!(null));
    assert!(line_position(PATCH, "app.txt", "app.txt", &r, "new", 4, 9).is_err(), "a range cannot cross hunks");
}

#[test]
fn line_codes_put_the_old_line_first_when_old_and_new_differ() {
    let shifted = "@@ -5,2 +7,3 @@\n five\n+added\n six\n";
    let p = line_position(shifted, "a.txt", "a.txt", &refs(), "new", 7, 8).unwrap();
    assert_eq!(p["line_range"]["start"]["line_code"], json!(code("a.txt", 5, 7)));
    assert_eq!(p["line_range"]["end"]["line_code"], json!(code("a.txt", 6, 8)));
    assert_eq!((p["old_line"].clone(), p["new_line"].clone()), (json!(null), json!(8)));
}

fn repo_with_mr(t: &Tmp) -> (String, String, String) {
    let a = init_repo(&t.path("a"));
    write(&a, "app.txt", "one\ntwo\nthree\n");
    sh(&a, &["add", "-A"]);
    sh(&a, &["commit", "-q", "-m", "base"]);
    let remote = with_remote(t, &a);
    let base = sh(&a, &["rev-parse", "HEAD"]).trim().to_string();
    let b = clone_of(t, &remote, "b");
    sh(&a, &["checkout", "-q", "-b", "feature/greet"]);
    sh(&a, &["mv", "app.txt", "main.txt"]);
    write(&a, "main.txt", "one\nTWO\nthree\n");
    sh(&a, &["commit", "-qam", "greet"]);
    let head = sh(&a, &["rev-parse", "HEAD"]).trim().to_string();
    sh(&a, &["push", "-q", "origin", "feature/greet", "HEAD:refs/merge-requests/4/head"]);
    (b, base, head)
}

fn mr_with_refs(base: &str, head: &str) -> String {
    json!({ "iid": 4, "sha": head, "diff_refs": { "base_sha": base, "start_sha": base, "head_sha": head } }).to_string()
}

#[test]
fn line_comment_on_a_renamed_file_uses_the_old_path_and_local_diff() {
    let t = Tmp::new();
    let (b, base, head) = repo_with_mr(&t);
    let mr = mr_with_refs(&base, &head);
    let http = FakeGl::new(&[("/merge_requests/4", 200, &mr), ("/discussions", 201, "{}")]);
    line_comment_with(&http, &b, "origin", &web(), 4, "main.txt", "old", 2, 2, "為什麼刪", Duration::ZERO).unwrap();
    let w = writes(&http);
    assert_eq!(w.len(), 1);
    assert_eq!(w[0].1, format!("{API}/merge_requests/4/discussions"));
    let body = w[0].2.clone().unwrap();
    assert_eq!(body["body"], "為什麼刪");
    let p = &body["position"];
    assert_eq!((p["old_path"].as_str(), p["new_path"].as_str(), p["old_line"].as_u64()), (Some("app.txt"), Some("main.txt"), Some(2)));
    assert_eq!(p["head_sha"].as_str(), Some(head.as_str()));
}

#[test]
fn line_comment_waits_for_diff_refs_then_gives_up_in_plain_words() {
    let http = FakeGl::new(&[("/merge_requests/4", 200, r#"{"iid":4,"diff_refs":{"base_sha":null,"start_sha":null,"head_sha":null}}"#)]);
    let e = line_comment_with(&http, "/nowhere", "origin", &web(), 4, "a", "new", 1, 1, "x", Duration::ZERO).unwrap_err();
    assert_eq!(calls(&http).len(), DIFF_REFS_TRIES);
    assert_ne!(e, crate::gitlab_pr::GL_DIFF_PENDING);
    assert!(writes(&http).is_empty());
}

#[test]
fn checkout_creates_a_tracking_branch_for_the_source_branch() {
    let t = Tmp::new();
    let (b, _, head) = repo_with_mr(&t);
    let mr = json!({ "iid": 4, "source_branch": "feature/greet", "project_id": 6, "source_project_id": 6, "sha": head }).to_string();
    let http = FakeGl::new(&[("/merge_requests/4", 200, &mr)]);
    checkout_with(&http, &b, "origin", &web(), 4).unwrap();
    assert_eq!(sh(&b, &["rev-parse", "--abbrev-ref", "HEAD"]).trim(), "feature/greet");
    assert_eq!(sh(&b, &["rev-parse", "HEAD"]).trim(), head);
    assert_eq!(sh(&b, &["rev-parse", "--abbrev-ref", "feature/greet@{u}"]).trim(), "origin/feature/greet");
}

#[test]
fn checkout_refuses_fork_mrs_and_odd_branch_names() {
    let t = Tmp::new();
    let (b, _, _) = repo_with_mr(&t);
    let fork = json!({ "iid": 4, "source_branch": "feature/greet", "project_id": 6, "source_project_id": 99 }).to_string();
    assert!(checkout_with(&FakeGl::new(&[("/merge_requests/4", 200, &fork)]), &b, "origin", &web(), 4).is_err());
    let odd = json!({ "iid": 4, "source_branch": "--upload-pack=x", "project_id": 6, "source_project_id": 6 }).to_string();
    assert!(checkout_with(&FakeGl::new(&[("/merge_requests/4", 200, &odd)]), &b, "origin", &web(), 4).is_err());
    assert_eq!(sh(&b, &["rev-parse", "--abbrev-ref", "HEAD"]).trim(), "main");
}
