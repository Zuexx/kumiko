use crate::accounts::{gitlab_account, gitlab_connect_with, gitlab_hosts};
use crate::accounts_tests::{tmp, MemSecrets};
use crate::commands::tests::Tmp;
use crate::git_auth::{env_for, Cred, CredSource};
use crate::gitlab_http::{Reqwest, GL_AUTH, GL_UNREACHABLE};
use crate::pr::{forge, Forge};
use std::path::{Path, PathBuf};

const HOST: &str = "http://localhost:8929";

fn token(who: &str) -> String {
    let home = std::env::var("HOME").unwrap();
    let text = std::fs::read_to_string(PathBuf::from(home).join(".kumiko-gitlab/tokens.json")).expect("先跑 tests/fixtures/gitlab/up.sh");
    let v: serde_json::Value = serde_json::from_str(&text).unwrap();
    v[who].as_str().unwrap().to_string()
}

struct Accounts<'a> {
    dir: &'a Path,
    s: &'a MemSecrets,
}

impl CredSource for Accounts<'_> {
    fn github(&self) -> Option<Result<Cred, String>> {
        None
    }
    fn ado(&self, _org: &str) -> Option<Cred> {
        None
    }
    fn gitlab_hosts(&self) -> Vec<crate::gitlab::GlHost> {
        gitlab_hosts(self.dir)
    }
    fn gitlab(&self, host: &str) -> Option<Cred> {
        gitlab_account(self.dir, self.s, host).ok().map(|(a, token)| Cred { user: a.username, token })
    }
}

#[test]
#[ignore = "要本機 GitLab：tests/fixtures/gitlab/up.sh"]
fn local_gitlab_connect_list_clone_fetch_and_ssh_alias() {
    let alice = token("alice");
    let dir = tmp("gl-local");
    let s = MemSecrets::default();

    let bad = gitlab_connect_with(&dir, &s, &Reqwest::new("glpat-wrong".into()), HOST, "glpat-wrong", &[], false);
    assert_eq!(bad.unwrap_err(), GL_AUTH);
    let down = gitlab_connect_with(&dir, &s, &Reqwest::new(alice.clone()), "http://127.0.0.1:1", &alice, &[], false);
    assert_eq!(down.unwrap_err(), GL_UNREACHABLE);

    let a = gitlab_connect_with(&dir, &s, &Reqwest::new(alice.clone()), "http://localhost:8929/", &alice, &["gitlab-work".into()], false).unwrap();
    assert_eq!((a.org.as_str(), a.username.as_str()), (HOST, "alice"));
    assert!(a.expires.is_some(), "到期日要從 API 讀到");

    let mk = |h: &str| -> Result<Box<dyn crate::gitlab_http::GlHttp>, String> { Ok(Box::new(Reqwest::new(gitlab_account(&dir, &s, h)?.1))) };
    let (repos, errors) = crate::remote_repos::list_gitlab_hosts(&[HOST.into()], &mk);
    assert!(errors.is_empty(), "{errors:?}");
    let web = repos.iter().find(|r| r.key == "gitlab/localhost:8929/acme/platform/web").expect("要列出 acme/platform/web");
    assert_eq!(web.clone_url, "http://localhost:8929/acme/platform/web.git");

    let t = Tmp::new();
    let dest = t.path("web");
    let src = Accounts { dir: &dir, s: &s };
    let env = env_for(std::slice::from_ref(&web.clone_url), &src);
    assert!(!env.is_empty(), "GitLab 的 http 遠端要帶帳號");
    crate::clone::check_https(&web.clone_url).unwrap();
    crate::clone::clone_with(&web.clone_url, Path::new(&dest), &env, &|_, _| {}, &|| false).expect("用 alice 的權杖 clone");
    assert!(Path::new(&dest).join("README.md").exists());

    let without = crate::clone::clone_with(&web.clone_url, Path::new(&t.path("anon")), &[], &|_, _| {}, &|| false);
    assert!(without.is_err(), "沒帶權杖不能 clone 私有專案");

    let out = crate::git::run_env_with(Some(&src), &dest, &["fetch", "origin"], None, &[]).unwrap();
    assert_eq!(out.code, 0, "{}", out.stderr);

    let Forge::Gitlab(id) = forge(&dir, &dest) else { panic!("http 遠端應該認得是 GitLab") };
    assert_eq!((id.host.as_str(), id.path.as_str()), (HOST, "acme/platform/web"));
    for url in ["ssh://git@localhost:2224/acme/platform/web.git", "gitlab-work:acme/platform/web.git"] {
        crate::commands::tests::sh(&dest, &["remote", "set-url", "origin", url]);
        let Forge::Gitlab(id) = forge(&dir, &dest) else { panic!("{url} 應該認得是 GitLab") };
        assert_eq!((id.host.as_str(), id.path.as_str()), (HOST, "acme/platform/web"), "{url}");
    }
    let env = env_for(&["ssh://git@localhost:2224/acme/platform/web.git".into()], &src);
    assert!(env.is_empty(), "SSH 不帶權杖");
}

#[test]
#[ignore = "要本機 GitLab：tests/fixtures/gitlab/up.sh"]
fn local_gitlab_connect_with_a_project_url_walks_up_to_the_root() {
    let alice = token("alice");
    let project = format!("{HOST}/acme/platform/web");
    let wrong = gitlab_connect_with(&tmp("gl-local-walk-bad"), &MemSecrets::default(), &Reqwest::new("glpat-wrong".into()), &project, "glpat-wrong", &[], false);
    assert_eq!(wrong.unwrap_err(), GL_AUTH);
    let a = gitlab_connect_with(&tmp("gl-local-walk"), &MemSecrets::default(), &Reqwest::new(alice.clone()), &project, &alice, &[], false).unwrap();
    assert_eq!((a.org.as_str(), a.username.as_str()), (HOST, "alice"));
}

#[test]
#[ignore = "要本機 GitLab：tests/fixtures/gitlab/up.sh、capture.sh"]
fn local_gitlab_mr_list_detail_and_local_diff() {
    use crate::gitlab_pr::{detail_with, files_with, forge_with, list_with};
    let alice = token("alice");
    let dir = tmp("gl-local-mr");
    let s = MemSecrets::default();
    gitlab_connect_with(&dir, &s, &Reqwest::new(alice.clone()), HOST, &alice, &[], false).unwrap();

    let t = Tmp::new();
    let dest = t.path("web");
    let with_token = format!("http://alice:{alice}@localhost:8929/acme/platform/web.git");
    crate::clone::clone_with(&with_token, Path::new(&dest), &[], &|_, _| {}, &|| false).unwrap();
    let Forge::Gitlab(id) = forge(&dir, &dest) else { panic!("要認得是 GitLab") };

    let mk = |tok: String| -> Box<dyn crate::gitlab_http::GlHttp> { Box::new(Reqwest::new(tok)) };
    let crate::pr::ForgeResult::Gitlab { repo } = forge_with(&dir, &s, &mk, &id).unwrap() else { panic!("要連得上") };
    assert_eq!((repo.viewer.as_str(), repo.default_branch.as_str()), ("alice", "main"));
    assert_eq!(repo.merge_ways, [crate::github::MergeWay::Merge, crate::github::MergeWay::Squash]);

    let http = Reqwest::new(alice.clone());
    let list = list_with(&http, &id, "alice").unwrap();
    let mut nums: Vec<u64> = list.iter().map(|p| p.number).collect();
    nums.sort();
    assert_eq!(nums, [1, 2, 3]);
    let mr = |n: u64| list.iter().find(|p| p.number == n).unwrap();
    assert_eq!(mr(1).checks, [crate::github::CheckState::Bad], "!1 的 pipeline 失敗");
    assert_eq!(mr(1).gitlab.as_ref().unwrap().approved_by.len(), 1, "bob 核准了 !1");
    assert!(mr(2).is_draft);
    assert!(mr(3).gitlab.as_ref().unwrap().has_conflicts);

    let detail = detail_with(&http, &id, 1).unwrap();
    assert_eq!(detail.checks.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["test", "lint"]);
    assert!(detail.threads.iter().any(|t| t.path.as_deref() == Some("hello.txt") && t.start == Some(1) && t.end == Some(2)));

    let files = files_with(&http, &dest, "origin", &id, 1).unwrap();
    assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["app.txt", "hello.txt"]);
    crate::commands::tests::sh(&dest, &["update-ref", "-d", "refs/remotes/origin/feature/greet"]);
    crate::commands::tests::sh(&dest, &["reflog", "expire", "--expire=now", "--all"]);
    crate::commands::tests::sh(&dest, &["gc", "-q", "--prune=now"]);
    let again = files_with(&http, &dest, "origin", &id, 1).unwrap();
    assert_eq!(again.len(), 2, "來源提交不在本機時擷取 refs/merge-requests/1/head");
    assert_eq!(crate::commands::tests::sh(&dest, &["rev-parse", "refs/kumiko/mr/1"]).trim(), mr(1).gitlab.as_ref().unwrap().head_sha);

    if let Ok(out) = std::env::var("KUMIKO_GITLAB_LOCAL_OUT") {
        let out = PathBuf::from(out);
        std::fs::create_dir_all(&out).unwrap();
        let save = |name: &str, v: serde_json::Value| std::fs::write(out.join(name), v.to_string()).unwrap();
        save("forge.json", serde_json::json!({ "kind": "gitlab", "repo": repo }));
        save("list.json", serde_json::to_value(&list).unwrap());
        for n in [1, 2, 3] {
            save(&format!("detail-{n}.json"), serde_json::to_value(detail_with(&http, &id, n).unwrap()).unwrap());
            save(&format!("files-{n}.json"), serde_json::to_value(files_with(&http, &dest, "origin", &id, n).unwrap()).unwrap());
        }
    }
}

fn until<T>(what: &str, mut f: impl FnMut() -> Option<T>) -> T {
    for _ in 0..90 {
        if let Some(v) = f() {
            return v;
        }
        std::thread::sleep(std::time::Duration::from_secs(2));
    }
    panic!("等不到：{what}");
}

#[test]
#[ignore = "要本機 GitLab：tests/fixtures/gitlab/up.sh、capture.sh"]
fn local_gitlab_mr_write_flow() {
    use crate::github::ReviewKind;
    use crate::gitlab_http::get;
    use crate::gitlab_pr::{detail_with, files_with, list_with};
    use crate::gitlab_write::*;
    use crate::pr_thread::LineSide;
    use std::time::Duration;
    let sh = crate::commands::tests::sh;
    let (alice, bob) = (token("alice"), token("bob"));
    let dir = tmp("gl-local-write");
    let s = MemSecrets::default();
    gitlab_connect_with(&dir, &s, &Reqwest::new(alice.clone()), HOST, &alice, &[], false).unwrap();
    let out = std::env::var("KUMIKO_GITLAB_LOCAL_OUT").ok().map(PathBuf::from);
    let save = |name: &str, v: serde_json::Value| {
        if let Some(o) = &out {
            std::fs::create_dir_all(o).unwrap();
            std::fs::write(o.join(name), v.to_string()).unwrap();
        }
    };

    let t = Tmp::new();
    let dest = t.path("web");
    crate::clone::clone_with(&format!("http://alice:{alice}@localhost:8929/acme/platform/web.git"), Path::new(&dest), &[], &|_, _| {}, &|| false).unwrap();
    sh(&dest, &["config", "user.name", "Alice Chen"]);
    sh(&dest, &["config", "user.email", "alice@example.test"]);
    let Forge::Gitlab(id) = forge(&dir, &dest) else { panic!("要認得是 GitLab") };
    let pid = std::process::id();
    let (file, doc, doc_renamed) = (format!("w-{pid}.txt"), format!("doc-{pid}.md"), format!("doc-{pid}-renamed.md"));
    let write = |name: &str, text: &str| std::fs::write(Path::new(&dest).join(name), text).unwrap();
    write(&file, "line one\nline two\nline three\nline four\nline five\nline six\nline seven\nline eight\nline nine\nline ten\n");
    let doc_text: String = (1..=10).map(|i| format!("doc line {i}\n")).collect();
    write(&doc, &doc_text);
    sh(&dest, &["add", "-A"]);
    sh(&dest, &["commit", "-qm", "寫入流程的底"]);
    sh(&dest, &["push", "-q", "-o", "ci.skip", "origin", "HEAD:main"]);
    let branch = format!("feature/write-{pid}");
    sh(&dest, &["checkout", "-q", "-b", &branch]);
    write(&file, "line one\nline two\nline three\nline 3.5\nline four\nline five\nline six\nline seven\nline eight\nline ten\n");
    sh(&dest, &["mv", &doc, &doc_renamed]);
    write(&doc_renamed, &format!("{doc_text}改名後加的一行\n"));
    let renamed_line = 11;
    sh(&dest, &["commit", "-qam", "寫入流程"]);
    sh(&dest, &["push", "-q", "-u", "origin", &branch]);

    let (ha, hb) = (Reqwest::new(alice.clone()), Reqwest::new(bob.clone()));
    let bob_hit = search_people_with(&ha, &id, "bo").unwrap();
    assert_eq!(bob_hit.iter().map(|h| h.email.as_str()).collect::<Vec<_>>(), ["@bob"], "兩個字就找得到 bob");
    let iid = create_with(&ha, &id, &branch, "main", "Draft: 寫入流程", "從 Kumiko 開的 MR", true, &[bob_hit[0].id.clone()]).unwrap();
    let mr = |h: &Reqwest| get(h, &id.api(&format!("/merge_requests/{iid}"))).unwrap();
    let m = mr(&ha);
    assert_eq!((m["draft"].as_bool(), m["reviewers"][0]["username"].as_str()), (Some(true), Some("bob")));
    assert_eq!(m["force_remove_source_branch"].as_bool(), Some(true), "照專案預設合併後刪來源分支");
    ready_with(&ha, &id, iid).unwrap();
    assert_eq!((mr(&ha)["draft"].as_bool(), mr(&ha)["title"].as_str()), (Some(false), Some("寫入流程")));

    until("diff_refs", || mr(&ha)["diff_refs"]["start_sha"].as_str().map(|_| ()));
    comment_with(&ha, &id, iid, "一般留言：寫入流程").unwrap();
    let line = |path: &str, side: &str, start: u32, end: u32, body: &str| {
        line_comment_with(&hb, &dest, "origin", &id, iid, path, side, start, end, body, Duration::from_secs(1))
    };
    line(&file, "new", 4, 4, "新增的行").unwrap();
    line(&file, "old", 9, 9, "刪掉的行").unwrap();
    line(&file, "new", 3, 3, "前後文的行").unwrap();
    line(&file, "new", 2, 4, "多行（前後文到新增）").unwrap();
    line(&doc_renamed, "new", renamed_line, renamed_line, "改名的檔案").unwrap();

    let threads = detail_with(&ha, &id, iid).unwrap().threads;
    let at = |body: &str| threads.iter().find(|t| t.comments.first().is_some_and(|c| c.body == body)).unwrap_or_else(|| panic!("{body}"));
    let place = |t: &crate::pr_thread::PrThread| (t.path.clone().unwrap(), t.side.unwrap(), t.start.unwrap(), t.end.unwrap());
    assert_eq!(place(at("新增的行")), (file.clone(), LineSide::New, 4, 4));
    assert_eq!(place(at("刪掉的行")), (file.clone(), LineSide::Old, 9, 9));
    assert_eq!(place(at("前後文的行")), (file.clone(), LineSide::New, 3, 3));
    assert_eq!(place(at("多行（前後文到新增）")), (file.clone(), LineSide::New, 2, 4));
    assert_eq!(place(at("改名的檔案")).0, doc_renamed);
    let raw = crate::gitlab_http::get_all(&ha, &id.api(&format!("/merge_requests/{iid}/discussions?per_page=100"))).unwrap();
    let multi = raw.iter().find(|d| d["notes"][0]["body"] == "多行（前後文到新增）").unwrap();
    let range = &multi["notes"][0]["position"]["line_range"];
    let sha = sha1_hex(&file);
    assert_eq!((range["start"]["line_code"].as_str(), range["end"]["line_code"].as_str()), (Some(format!("{sha}_2_2").as_str()), Some(format!("{sha}_4_4").as_str())));
    let renamed = raw.iter().find(|d| d["notes"][0]["body"] == "改名的檔案").unwrap();
    assert_eq!(renamed["notes"][0]["position"]["old_path"], doc.as_str());

    let first = at("新增的行").id.clone();
    thread_reply_with(&ha, &id, iid, &first, "好").unwrap();
    save("detail-open.json", serde_json::to_value(detail_with(&ha, &id, iid).unwrap()).unwrap());
    save("files.json", serde_json::to_value(files_with(&ha, &dest, "origin", &id, iid).unwrap()).unwrap());
    for t in &threads {
        if t.resolvable {
            thread_status_with(&ha, &id, iid, &t.id, true).unwrap();
        }
    }
    thread_status_with(&ha, &id, iid, &first, false).unwrap();
    thread_status_with(&ha, &id, iid, &first, true).unwrap();
    assert!(detail_with(&ha, &id, iid).unwrap().threads.iter().filter(|t| t.resolvable).all(|t| t.status == crate::pr_thread::ThreadStatus::Resolved));

    let seen = mr(&hb)["sha"].as_str().unwrap().to_string();
    let stale = sh(&dest, &["rev-parse", "HEAD~1"]).trim().to_string();
    assert_ne!(stale, seen);
    assert_eq!(review_with(&hb, &id, iid, ReviewKind::Approve, "", Some(&stale)).unwrap_err(), head_moved(), "approving a head the user didn't see");
    review_with(&hb, &id, iid, ReviewKind::Approve, "看過了", Some(&seen)).unwrap();
    review_with(&hb, &id, iid, ReviewKind::Approve, "", Some(&seen)).expect("approving twice is not a token error");
    let mine = |h: &Reqwest, who: &str| list_with(h, &id, who).unwrap().into_iter().find(|p| p.number == iid).unwrap();
    assert!(mine(&hb, "bob").gitlab.unwrap().my_approved);
    save("list-approved.json", serde_json::to_value(list_with(&hb, &id, "bob").unwrap()).unwrap());
    unapprove_with(&hb, &id, iid).unwrap();
    assert!(!mine(&hb, "bob").gitlab.unwrap().my_approved);
    unapprove_with(&hb, &id, iid).expect("unapproving when not approved is not a 404");
    review_with(&hb, &id, iid, ReviewKind::Approve, "", Some(&seen)).unwrap();
    assert!(review_with(&hb, &id, iid, ReviewKind::RequestChanges, "x", None).is_err());

    let pipeline_done = || {
        let st = mr(&ha)["head_pipeline"]["status"].as_str().unwrap_or("").to_string();
        ["success", "failed", "canceled"].contains(&st.as_str()).then_some(st)
    };
    assert_eq!(until("pipeline", pipeline_done), "failed");
    let failed: Vec<u64> = detail_with(&ha, &id, iid).unwrap().checks.iter().filter(|c| c.state == crate::github::CheckState::Bad).filter_map(|c| c.run_id).collect();
    assert_eq!(failed.len(), 1, "lint 失敗");
    rerun_with(&ha, &id, &failed).unwrap();
    let rerun = detail_with(&ha, &id, iid).unwrap();
    assert!(rerun.checks.iter().any(|c| c.name == "lint" && c.run_id != Some(failed[0])), "重跑產生新的 job");

    let head = mr(&ha)["sha"].as_str().unwrap().to_string();
    if mr(&ha)["head_pipeline"]["status"].as_str() != Some("failed") {
        merge_with(&ha, &id, iid, "merge", true, Some(&head)).unwrap();
        assert_eq!(mr(&ha)["merge_when_pipeline_succeeds"].as_bool(), Some(true), "auto-merge 設好了");
        save("list-auto.json", serde_json::to_value(list_with(&ha, &id, "alice").unwrap()).unwrap());
        disable_auto_with(&ha, &id, iid).unwrap();
        assert_eq!(mr(&ha)["merge_when_pipeline_succeeds"].as_bool(), Some(false));
    }
    until("pipeline 重跑完", pipeline_done);

    rebase_with(&ha, &id, iid).unwrap();
    let rebased = until("rebase", || {
        let m = get(&ha, &id.api(&format!("/merge_requests/{iid}?include_rebase_in_progress=true"))).unwrap();
        (m["rebase_in_progress"].as_bool() == Some(false)).then_some(m)
    });
    assert!(rebased["merge_error"].is_null(), "{}", rebased["merge_error"]);

    let other = t.path("other");
    crate::clone::clone_with(&format!("http://alice:{alice}@localhost:8929/acme/platform/web.git"), Path::new(&other), &[], &|_, _| {}, &|| false).unwrap();
    checkout_with(&ha, &other, "origin", &id, iid).unwrap();
    assert_eq!(sh(&other, &["rev-parse", "--abbrev-ref", "HEAD"]).trim(), branch);
    assert_eq!(sh(&other, &["rev-parse", "HEAD"]).trim(), mr(&ha)["sha"].as_str().unwrap());

    let head = until("可以合併", || {
        let m = mr(&ha);
        (m["detailed_merge_status"] == "mergeable").then(|| m["sha"].as_str().unwrap().to_string())
    });
    assert!(merge_with(&ha, &id, iid, "squash", false, Some(&"0".repeat(40))).is_err(), "舊的 head 不能合併");
    merge_with(&ha, &id, iid, "squash", false, Some(&head)).unwrap();
    assert_eq!(mr(&ha)["state"], "merged");
    until("GitLab 照 MR 設定刪了來源分支", || {
        let gone = get(&ha, &id.api(&format!("/repository/branches/{}", crate::gitlab::enc(&branch))));
        (gone.err().as_deref() == Some(crate::gitlab_http::GL_NOT_FOUND)).then_some(())
    });
}
