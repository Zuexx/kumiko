use super::*;
use crate::commands::tests::{init_repo, run, sh, write, Tmp};
use std::path::Path;

fn commit(r: &str, file: &str, text: &str, msg: &str) -> String {
    write(r, file, text);
    sh(r, &["add", "-A"]);
    sh(r, &["commit", "-q", "-m", msg]);
    sh(r, &["rev-parse", "HEAD"]).trim().to_string()
}

fn subjects(r: &str, range: &str) -> Vec<String> {
    sh(r, &["log", "--format=%s", range]).lines().map(String::from).collect()
}

fn range(r: &str) -> OrgRange {
    run(organize_range(r.into())).unwrap()
}

fn shas(o: &OrgRange) -> Vec<String> {
    o.commits.iter().map(|c| c.sha.clone()).collect()
}

fn feat3(t: &Tmp) -> (String, Vec<String>) {
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    let a = commit(&r, "a.txt", "a\n", "加 a");
    let b = commit(&r, "b.txt", "b\n", "加 b");
    let c = commit(&r, "c.txt", "c\n", "加 c");
    (r, vec![a, b, c])
}

#[test]
fn range_with_remote_lists_only_unpushed() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    let remote = t.path("remote.git");
    std::fs::create_dir_all(&remote).unwrap();
    sh(&remote, &["init", "-q", "--bare"]);
    sh(&r, &["remote", "add", "origin", &remote]);
    sh(&r, &["push", "-q", "-u", "origin", &format!("{}:refs/heads/feat", s[0])]);
    sh(&r, &["fetch", "-q", "origin"]);
    sh(&r, &["branch", "-q", "-u", "origin/feat"]);
    let o = range(&r);
    assert_eq!(shas(&o), vec![s[2].clone(), s[1].clone()]);
    assert_eq!(o.base.as_deref(), Some(s[0].as_str()));
    assert_eq!(o.branch, "feat");
    assert_eq!(o.head, s[2]);
    assert_eq!(o.locked.first().map(|l| (l.sha.as_str(), l.reason)), Some((s[0].as_str(), LockReason::Pushed)));
    assert!(o.locked.len() <= 3);
    assert_eq!(o.blocked, None);
    assert_eq!(o.base_label, "origin/feat");
    assert_eq!(run(organize_count(r.clone())).unwrap(), 2);
}

#[test]
fn range_without_remote_skips_main_commits() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    let main = sh(&r, &["rev-parse", "main"]).trim().to_string();
    let o = range(&r);
    assert_eq!(shas(&o), vec![s[2].clone(), s[1].clone(), s[0].clone()]);
    assert_eq!(o.base.as_deref(), Some(main.as_str()));
    assert_eq!(o.base_label, "main");
    assert_eq!(o.locked.first().map(|l| l.reason), Some(LockReason::Base));
    assert_eq!(o.commits[0].subject, "加 c");
    assert_eq!(o.commits[0].files, vec!["c.txt".to_string()]);
}

#[test]
fn range_on_main_without_remote_lists_main_itself_down_to_the_root() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let a = commit(&r, "a.txt", "a\n", "加 a");
    let o = range(&r);
    assert_eq!(o.commits.len(), 2);
    assert_eq!(o.commits[0].sha, a);
    assert_eq!(o.base, None);
    assert_eq!(o.base_label, "最早的提交");
}

#[test]
fn range_stops_at_merge_commit() {
    let t = Tmp::new();
    let (r, _) = feat3(&t);
    sh(&r, &["checkout", "-q", "-b", "side", "main"]);
    commit(&r, "s.txt", "s\n", "旁支");
    sh(&r, &["checkout", "-q", "feat"]);
    sh(&r, &["merge", "-q", "--no-ff", "-m", "合併 side", "side"]);
    let m = sh(&r, &["rev-parse", "HEAD"]).trim().to_string();
    let d = commit(&r, "d.txt", "d\n", "加 d");
    let e = commit(&r, "e.txt", "e\n", "加 e");
    let o = range(&r);
    assert_eq!(shas(&o), vec![e, d]);
    assert_eq!(o.base.as_deref(), Some(m.as_str()));
    assert_eq!(o.locked[0].sha, m);
    assert_eq!(o.locked[0].reason, LockReason::Merge);
    assert!(o.locked.len() <= 3);
}

#[test]
fn range_caps_at_100_and_shows_no_locked_commits_when_older_ones_remain() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    for i in 0..105 {
        sh(&r, &["commit", "-q", "--allow-empty", "-m", &format!("c{i}")]);
    }
    let o = range(&r);
    assert_eq!(o.commits.len(), 100);
    assert_eq!(o.older, 5);
    assert_eq!(o.commits[0].subject, "c104");
    assert_eq!(o.commits[99].subject, "c5");
    let parent_of_100th = sh(&r, &["rev-parse", &format!("{}^", o.commits[99].sha)]).trim().to_string();
    assert_eq!(o.base.as_deref(), Some(parent_of_100th.as_str()));
    assert!(o.locked.is_empty());
    assert_eq!(run(organize_count(r.clone())).unwrap(), 100);
}

#[test]
fn range_reports_other_branches_sharing_commits() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    sh(&r, &["branch", "other", &s[0]]);
    sh(&r, &["branch", "two", &s[1]]);
    let o = range(&r);
    let mut shared = o.shared.clone();
    shared.sort();
    assert_eq!(shared, vec![("other".to_string(), 1), ("two".to_string(), 2)]);
}

#[test]
fn range_blocked_when_detached_or_busy() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    sh(&r, &["checkout", "-q", &s[1]]);
    let o = range(&r);
    assert!(o.blocked.is_some());
    assert!(o.commits.is_empty());
    assert_eq!(run(organize_count(r.clone())).unwrap(), 0);

    sh(&r, &["checkout", "-q", "feat"]);
    sh(&r, &["checkout", "-q", "-b", "x", "main"]);
    commit(&r, "c.txt", "不同\n", "衝突");
    sh(&r, &["checkout", "-q", "feat"]);
    assert!(git(&r, &["merge", "x"]).is_err());
    assert!(range(&r).blocked.is_some());
}

#[test]
fn range_blocked_when_nothing_to_organize() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    let o = range(&r);
    assert!(o.commits.is_empty());
    assert!(o.blocked.is_some());
}

fn g(shas: &[&String], message: Option<&str>) -> Group {
    Group { shas: shas.iter().map(|s| s.to_string()).collect(), message: message.map(String::from), drop: false }
}

fn dropped(shas: &[&String]) -> Group {
    Group { drop: true, ..g(shas, None) }
}

fn apply_now(r: &str, groups: Vec<Group>) -> Result<OrgResult, String> {
    let o = range(r);
    run(organize_commits(r.into(), o.head, o.base, groups))
}

fn read(r: &str, f: &str) -> Option<String> {
    std::fs::read_to_string(Path::new(r).join(f)).ok()
}

fn timeline_kind_and_external(r: &str) -> Vec<(String, bool)> {
    undo::history(r).unwrap().into_iter().map(|x| (x.kind, x.external)).collect()
}

fn organize_state_left(r: &str) -> bool {
    dir(r).unwrap().exists()
}

fn kinds(r: &str) -> Vec<Kind> {
    undo::load(r).entries.iter().map(|e| e.kind).collect()
}

#[test]
fn squash_adjacent_keeps_first_message_and_both_changes() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    let out = apply_now(&r, vec![g(&[&s[0], &s[1]], None), g(&[&s[2]], None)]).unwrap();
    assert_eq!(out, OrgResult { before: 3, after: 2, emptied: 0, stopped: false, stash_kept: false });
    assert_eq!(subjects(&r, "main..feat"), vec!["加 c", "加 a"]);
    assert_eq!(read(&r, "b.txt").as_deref(), Some("b\n"));
    assert_eq!(sh(&r, &["show", "--format=", "--name-only", "HEAD~1"]).split_whitespace().collect::<Vec<_>>(), vec!["a.txt", "b.txt"]);
    assert_eq!(kinds(&r).last(), Some(&Kind::Organize));
    assert_eq!(undo::load(&r).entries.last().unwrap().detail.subject.as_deref(), Some("3 → 2"));
    assert!(!organize_state_left(&r));
}

#[test]
fn squash_non_adjacent_with_new_message() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    apply_now(&r, vec![g(&[&s[0], &s[2]], Some("a 和 c\n\n內文")), g(&[&s[1]], None)]).unwrap();
    assert_eq!(subjects(&r, "main..feat"), vec!["加 b", "a 和 c"]);
    assert_eq!(sh(&r, &["log", "-1", "--format=%B", "HEAD~1"]).trim_end(), "a 和 c\n\n內文");
    assert_eq!(read(&r, "c.txt").as_deref(), Some("c\n"));
}

#[test]
fn reword_old_commit_keeps_body() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    write(&r, "a.txt", "a\n");
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "舊的 a\n\n原本的內文"]);
    let a = sh(&r, &["rev-parse", "HEAD"]).trim().to_string();
    let b = commit(&r, "b.txt", "b\n", "加 b");
    let body = range(&r).commits[1].body.clone();
    assert_eq!(body, "原本的內文");
    apply_now(&r, vec![g(&[&a], Some(&format!("新的 a\n\n{body}"))), g(&[&b], None)]).unwrap();
    assert_eq!(sh(&r, &["log", "-1", "--format=%B", "HEAD~1"]).trim_end(), "新的 a\n\n原本的內文");
    assert_eq!(subjects(&r, "main..feat"), vec!["加 b", "新的 a"]);
}

#[test]
fn reorder_and_drop() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    apply_now(&r, vec![g(&[&s[2]], None), dropped(&[&s[1]]), g(&[&s[0]], None)]).unwrap();
    assert_eq!(subjects(&r, "main..feat"), vec!["加 a", "加 c"]);
    assert_eq!(read(&r, "b.txt"), None);
}

#[test]
fn commit_that_becomes_empty_is_dropped() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    let a = commit(&r, "x.txt", "1\n", "x=1");
    let b = commit(&r, "x.txt", "2\n", "x=2");
    let c_back_to_1 = commit(&r, "x.txt", "1\n", "x 改回 1");
    let out = apply_now(&r, vec![g(&[&a], None), g(&[&c_back_to_1], None), g(&[&b], None)]).unwrap();
    assert_eq!((out.after, out.emptied), (2, 1));
    assert_eq!(subjects(&r, "main..feat"), vec!["x=2", "x=1"]);
}

#[test]
fn uncommitted_changes_survive() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    write(&r, "README.md", "改了還沒提交\n");
    write(&r, "new.txt", "新檔\n");
    apply_now(&r, vec![g(&[&s[0], &s[1], &s[2]], None)]).unwrap();
    assert_eq!(subjects(&r, "main..feat"), vec!["加 a"]);
    assert_eq!(read(&r, "README.md").as_deref(), Some("改了還沒提交\n"));
    assert_eq!(read(&r, "new.txt").as_deref(), Some("新檔\n"));
    assert!(sh(&r, &["stash", "list"]).trim().is_empty());
}

#[test]
fn refuses_when_head_changed_since_opening() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    let o = range(&r);
    commit(&r, "d.txt", "d\n", "加 d");
    let err = run(organize_commits(r.clone(), o.head.clone(), o.base.clone(), vec![g(&[&s[0], &s[1], &s[2]], None)])).unwrap_err();
    assert!(err.contains("變動") || err.contains("changed"), "{err}");
}

#[test]
fn refuses_list_missing_a_commit_instead_of_letting_git_drop_it() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    commit(&r, "d.txt", "d\n", "加 d");
    let o = range(&r);
    let err = run(organize_commits(r.clone(), o.head, o.base, vec![g(&[&s[0], &s[1], &s[2]], None)])).unwrap_err();
    assert!(!err.is_empty());
    assert_eq!(subjects(&r, "main..feat").len(), 4);
}

#[test]
fn user_config_does_not_change_the_result_or_move_other_branches() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    sh(&r, &["config", "core.editor", "false"]);
    sh(&r, &["config", "sequence.editor", "false"]);
    sh(&r, &["config", "rebase.updateRefs", "true"]);
    sh(&r, &["config", "rebase.autoSquash", "true"]);
    sh(&r, &["config", "rebase.abbreviateCommands", "true"]);
    sh(&r, &["config", "pull.rebase", "true"]);
    sh(&r, &["branch", "other", &s[1]]);
    apply_now(&r, vec![g(&[&s[0]], Some("新的 a")), g(&[&s[1], &s[2]], None)]).unwrap();
    assert_eq!(subjects(&r, "main..feat"), vec!["加 b", "新的 a"]);
    assert_eq!(sh(&r, &["rev-parse", "other"]).trim(), s[1]);
}

#[cfg(unix)]
#[test]
fn works_with_commit_signing() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    let gpg = t.path("fake-gpg.sh");
    std::fs::write(&gpg, "#!/bin/sh\ncat >/dev/null\necho >&2\necho '[GNUPG:] SIG_CREATED ' >&2\necho '-----BEGIN PGP SIGNATURE-----'\necho 'fake'\necho '-----END PGP SIGNATURE-----'\n").unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&gpg, std::fs::Permissions::from_mode(0o755)).unwrap();
    sh(&r, &["config", "commit.gpgsign", "true"]);
    sh(&r, &["config", "gpg.program", &gpg]);
    apply_now(&r, vec![g(&[&s[0]], Some("簽過的 a")), g(&[&s[1], &s[2]], None)]).unwrap();
    assert_eq!(subjects(&r, "main..feat"), vec!["加 b", "簽過的 a"]);
}

fn feat_where_dropping_a_makes_c_conflict(t: &Tmp) -> (String, Vec<String>) {
    let r = init_repo(&t.path("r"));
    commit(&r, "x.txt", "0\n", "x=0");
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    let a = commit(&r, "x.txt", "1\n", "x=1");
    let b = commit(&r, "y.txt", "y\n", "加 y");
    let c = commit(&r, "x.txt", "2\n", "x=2");
    (r, vec![a, b, c])
}

fn stop_at_conflict(r: &str, s: &[String]) -> OrgResult {
    apply_now(r, vec![dropped(&[&s[0]]), g(&[&s[1]], None), g(&[&s[2]], Some("新的 c"))]).unwrap()
}

#[test]
fn conflict_then_continue_records_one_organize_step_and_no_external_ones() {
    let t = Tmp::new();
    let (r, s) = feat_where_dropping_a_makes_c_conflict(&t);
    let pre = timeline_kind_and_external(&r);
    let out = stop_at_conflict(&r, &s);
    assert!(out.stopped);
    let st = run(crate::commands::status(r.clone())).unwrap();
    let v = serde_json::to_value(&st).unwrap();
    assert_eq!(v["operation"], "rebase");
    assert_eq!(v["organize"], serde_json::json!([3, 3]));
    write(&r, "x.txt", "2\n");
    sh(&r, &["add", "x.txt"]);
    run(crate::commands::continue_operation(r.clone())).unwrap();
    assert_eq!(subjects(&r, "main..feat"), vec!["新的 c", "加 y"]);
    assert_eq!(kinds(&r).last(), Some(&Kind::Organize));
    assert_eq!(undo::load(&r).entries.last().unwrap().detail.subject.as_deref(), Some("3 → 2"));
    assert!(!organize_state_left(&r));
    let h = timeline_kind_and_external(&r);
    assert_eq!(h[0], ("organize".to_string(), false));
    assert_eq!(h[1..], pre[..]);
}

#[test]
fn abort_restores_everything() {
    let t = Tmp::new();
    let (r, s) = feat_where_dropping_a_makes_c_conflict(&t);
    write(&r, "README.md", "還沒提交\n");
    let head = sh(&r, &["rev-parse", "HEAD"]);
    let pre = timeline_kind_and_external(&r);
    assert!(stop_at_conflict(&r, &s).stopped);
    run(crate::commands::abort_operation(r.clone())).unwrap();
    assert_eq!(sh(&r, &["rev-parse", "HEAD"]), head);
    assert_eq!(sh(&r, &["symbolic-ref", "--short", "HEAD"]).trim(), "feat");
    assert_eq!(read(&r, "README.md").as_deref(), Some("還沒提交\n"));
    assert!(sh(&r, &["stash", "list"]).trim().is_empty());
    assert!(!organize_state_left(&r));
    assert_ne!(kinds(&r).last(), Some(&Kind::Organize));
    assert_eq!(timeline_kind_and_external(&r), pre);
}

#[test]
fn autostash_conflict_keeps_changes_in_stash_list() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    let a = commit(&r, "README.md", "a\n", "改 README");
    let b = commit(&r, "b.txt", "b\n", "加 b");
    write(&r, "README.md", "a\n本機改的\n");
    let out = apply_now(&r, vec![dropped(&[&a]), g(&[&b], None)]).unwrap();
    assert!(out.stash_kept);
    assert_eq!(sh(&r, &["stash", "list"]).lines().count(), 1);
    assert!(sh(&r, &["stash", "show", "-p", "stash@{0}"]).contains("本機改的"));
}

#[test]
fn undo_and_redo_organize() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    write(&r, "README.md", "還沒提交\n");
    apply_now(&r, vec![g(&[&s[0], &s[1], &s[2]], Some("全部"))]).unwrap();
    let after = sh(&r, &["rev-parse", "HEAD"]);
    run(undo::undo(r.clone(), crate::undo::UndoWay::Local, None)).unwrap();
    assert_eq!(sh(&r, &["rev-parse", "HEAD"]).trim(), s[2]);
    assert_eq!(read(&r, "README.md").as_deref(), Some("還沒提交\n"));
    run(undo::redo(r.clone(), None)).unwrap();
    assert_eq!(sh(&r, &["rev-parse", "HEAD"]), after);
    assert_eq!(read(&r, "README.md").as_deref(), Some("還沒提交\n"));
}

#[test]
fn stale_marker_does_not_hijack_a_terminal_rebase_after_terminal_abort() {
    let t = Tmp::new();
    let (r, s) = feat_where_dropping_a_makes_c_conflict(&t);
    assert!(stop_at_conflict(&r, &s).stopped);
    sh(&r, &["rebase", "--abort"]);
    sh(&r, &["checkout", "-q", "-b", "m2", "main"]);
    commit(&r, "x.txt", "9\n", "x=9");
    sh(&r, &["checkout", "-q", "feat"]);
    assert!(git(&r, &["rebase", "m2"]).is_err());
    let v = serde_json::to_value(run(crate::commands::status(r.clone())).unwrap()).unwrap();
    assert_eq!(v["organize"], serde_json::Value::Null);
    sh(&r, &["rebase", "--abort"]);
    assert_ne!(kinds(&r).last(), Some(&Kind::Organize));
}

#[test]
fn status_polling_during_apply_does_not_break_it() {
    use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
    use std::sync::Arc;
    for _ in 0..8 {
        let t = Tmp::new();
        let (r, s) = feat3(&t);
        let stop = Arc::new(AtomicBool::new(false));
        let (r2, stop2) = (r.clone(), stop.clone());
        let h = std::thread::spawn(move || {
            while !stop2.load(Relaxed) {
                if rebasing(&r2) {
                    let _ = progress(&r2);
                }
            }
        });
        let res = apply_now(&r, vec![g(&[&s[0]], Some("新的 a")), g(&[&s[1]], None), g(&[&s[2]], Some("新的 c"))]);
        stop.store(true, Relaxed);
        h.join().unwrap();
        assert_eq!(res.map(|o| o.stopped), Ok(false));
        assert_eq!(subjects(&r, "main..feat"), vec!["新的 c", "加 b", "新的 a"]);
        assert_eq!(kinds(&r).last(), Some(&Kind::Organize));
    }
}

#[test]
fn hash_lines_in_message_are_kept() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    write(&r, "a.txt", "a\n");
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "加 a"]);
    let a = sh(&r, &["rev-parse", "HEAD"]).trim().to_string();
    let b = commit(&r, "b.txt", "b\n", "加 b");
    let msg = "#42 修正登入\n\n# 背景\n說明文字\n#123 相關議題";
    let out = apply_now(&r, vec![g(&[&a], Some(msg)), g(&[&b], None)]).unwrap();
    assert!(!out.stopped);
    assert_eq!(sh(&r, &["log", "-1", "--format=%B", "HEAD~1"]).trim_end(), msg);
}

#[test]
fn hash_lines_survive_conflict_and_continue_without_gits_own_comments() {
    let t = Tmp::new();
    let (r, s) = feat_where_dropping_a_makes_c_conflict(&t);
    let out = apply_now(&r, vec![dropped(&[&s[0]]), g(&[&s[1]], None), g(&[&s[2]], Some("#7 新的 c"))]).unwrap();
    assert!(out.stopped);
    write(&r, "x.txt", "2\n");
    sh(&r, &["add", "x.txt"]);
    run(crate::commands::continue_operation(r.clone())).unwrap();
    assert_eq!(sh(&r, &["log", "-1", "--format=%B", "HEAD"]).trim_end(), "#7 新的 c");
    assert_eq!(sh(&r, &["log", "-1", "--format=%B", "HEAD~1"]).trim_end(), "加 y");
}

#[test]
fn rejected_message_is_not_a_conflict_restores_branch_and_reports_why() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    write(&r, "README.md", "還沒提交\n");
    let hook = Path::new(&r).join(".git/hooks/commit-msg");
    std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
    std::fs::write(&hook, "#!/bin/sh\ngrep -q '^JIRA-' \"$1\" || { echo 'need JIRA-' >&2; exit 1; }\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let pre = timeline_kind_and_external(&r);
    let err = apply_now(&r, vec![g(&[&s[0]], Some("沒有前綴")), g(&[&s[1]], None), g(&[&s[2]], None)]).unwrap_err();
    assert!(err.contains("need JIRA-"), "{err}");
    assert!(!err.contains("--continue") && !err.contains("Rebasing ("), "{err}");
    assert!(!rebasing(&r));
    assert_eq!(sh(&r, &["rev-parse", "HEAD"]).trim(), s[2]);
    assert_eq!(sh(&r, &["symbolic-ref", "--short", "HEAD"]).trim(), "feat");
    assert_eq!(read(&r, "README.md").as_deref(), Some("還沒提交\n"));
    assert!(sh(&r, &["stash", "list"]).trim().is_empty());
    assert_eq!(timeline_kind_and_external(&r), pre);
    apply_now(&r, vec![g(&[&s[0]], Some("JIRA-1 有前綴")), g(&[&s[1]], None), g(&[&s[2]], None)]).unwrap();
    assert_eq!(subjects(&r, "main..feat"), vec!["加 c", "加 b", "JIRA-1 有前綴"]);
}

#[test]
fn todo_lines() {
    let (a, b, c) = ("a".to_string(), "b".to_string(), "c".to_string());
    let (todo, msgs) = todo_of(&[g(&[&a, &c], Some("合")), dropped(&[&b])]);
    assert_eq!(todo, "reword a\nfixup c\ndrop b\n");
    assert_eq!(msgs, vec![("a".to_string(), "合".to_string())]);
}

fn hook(r: &str, body: &str) {
    let h = Path::new(r).join(".git/hooks/commit-msg");
    std::fs::create_dir_all(h.parent().unwrap()).unwrap();
    std::fs::write(&h, body).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&h, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

#[test]
fn continue_refused_for_unstaged_edit_keeps_it() {
    let t = Tmp::new();
    let (r, s) = feat_where_dropping_a_makes_c_conflict(&t);
    assert!(stop_at_conflict(&r, &s).stopped);
    write(&r, "x.txt", "2\n");
    sh(&r, &["add", "x.txt"]);
    write(&r, "y.txt", "我另外改的\n");
    write(&r, "README.md", "也改了\n");
    let err = run(crate::commands::continue_operation(r.clone())).unwrap_err();
    assert!(err.contains("y.txt") && err.contains("README.md"), "{err}");
    assert!(!err.contains("維持原樣"), "{err}");
    assert!(rebasing(&r));
    assert_eq!(read(&r, "y.txt").as_deref(), Some("我另外改的\n"));
    assert_eq!(read(&r, "README.md").as_deref(), Some("也改了\n"));
    assert_eq!(read(&r, "x.txt").as_deref(), Some("2\n"));
    assert!(pending(&r).is_some());
    sh(&r, &["add", "y.txt", "README.md"]);
    run(crate::commands::continue_operation(r.clone())).unwrap();
    assert_eq!(subjects(&r, "main..feat"), vec!["新的 c", "加 y"]);
    assert_eq!(kinds(&r).last(), Some(&Kind::Organize));
}

#[test]
fn continue_with_unresolved_conflict_says_why_from_gits_stdout() {
    let t = Tmp::new();
    let (r, s) = feat_where_dropping_a_makes_c_conflict(&t);
    assert!(stop_at_conflict(&r, &s).stopped);
    let err = run(crate::commands::continue_operation(r.clone())).unwrap_err();
    assert!(err.contains("git add"), "{err:?}");
    assert!(rebasing(&r));
}

#[test]
fn rejected_after_continue_says_resolution_is_discarded() {
    let t = Tmp::new();
    let (r, s) = feat_where_dropping_a_makes_c_conflict(&t);
    let out = apply_now(&r, vec![dropped(&[&s[0]]), g(&[&s[2]], None), g(&[&s[1]], Some("沒有前綴"))]).unwrap();
    assert!(out.stopped);
    write(&r, "x.txt", "我解好的\n");
    sh(&r, &["add", "x.txt"]);
    hook(&r, "#!/bin/sh\ngrep -q '^JIRA-' \"$1\" || { echo 'need JIRA-' >&2; exit 1; }\n");
    let err = run(crate::commands::continue_operation(r.clone())).unwrap_err();
    assert!(err.contains("need JIRA-"), "{err}");
    assert!(err.contains("衝突"), "{err}");
    assert!(!err.contains("Could not apply") && !err.contains("Rebasing ("), "{err}");
    assert!(!rebasing(&r));
    assert_eq!(sh(&r, &["rev-parse", "HEAD"]).trim(), s[2]);
}

#[test]
fn hook_reason_keeps_every_paragraph() {
    let t = Tmp::new();
    let (r, s) = feat3(&t);
    hook(&r, "#!/bin/sh\necho 'commit-msg check failed' >&2\necho >&2\necho 'Messages must start with JIRA-123' >&2\nexit 1\n");
    let err = apply_now(&r, vec![g(&[&s[0]], Some("沒有前綴")), g(&[&s[1]], None), g(&[&s[2]], None)]).unwrap_err();
    assert!(err.contains("commit-msg check failed") && err.contains("Messages must start with JIRA-123"), "{err}");
    assert!(!err.contains("--continue") && !err.contains("--amend") && !err.contains("Could not apply"), "{err}");
}

#[test]
fn abort_refused_while_unstaged_edits_exist() {
    let t = Tmp::new();
    let (r, s) = feat_where_dropping_a_makes_c_conflict(&t);
    assert!(stop_at_conflict(&r, &s).stopped);
    write(&r, "y.txt", "我另外改的\n");
    let err = run(crate::commands::abort_operation(r.clone())).unwrap_err();
    assert!(err.contains("y.txt"), "{err}");
    assert!(rebasing(&r));
    assert!(pending(&r).is_some());
    assert_eq!(read(&r, "y.txt").as_deref(), Some("我另外改的\n"));
    sh(&r, &["checkout", "--", "y.txt"]);
    run(crate::commands::abort_operation(r.clone())).unwrap();
    assert!(!rebasing(&r));
}

#[test]
fn range_lists_first_three_files_and_counts_the_rest() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    for f in ["1.txt", "2.txt", "3.txt", "4.txt", "5.txt"] {
        write(&r, f, "x\n");
    }
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "五個檔"]);
    let c = &range(&r).commits[0];
    assert_eq!(c.files, ["1.txt", "2.txt", "3.txt"]);
    assert_eq!(c.more_files, 2);
}

#[test]
fn groups_must_cover_range_exactly_once_with_no_empty_group() {
    let commit_with = |sha: &str| OrgCommit { sha: sha.into(), subject: String::new(), body: String::new(), files: vec![], more_files: 0 };
    let range = [commit_with("a"), commit_with("b")];
    let (a, b) = ("a".to_string(), "b".to_string());
    assert!(groups_cover_range_exactly(&range, &[g(&[&b], None), g(&[&a], None)]));
    assert!(!groups_cover_range_exactly(&range, &[g(&[&a], None)]));
    assert!(!groups_cover_range_exactly(&range, &[g(&[&a, &a], None), g(&[&b], None)]));
    assert!(!groups_cover_range_exactly(&range, &[g(&[&a, &b], None), g(&[], None)]));
}

#[test]
fn sh_single_quoted_escapes_single_quotes_and_uses_forward_slashes() {
    assert_eq!(sh_single_quoted(Path::new("/tmp/it's")), r"'/tmp/it'\''s'");
    assert_eq!(sh_single_quoted(Path::new(r"C:\a b")), "'C:/a b'");
}

#[test]
fn lock_reasons_serialize_to_the_strings_the_frontend_matches() {
    let json = serde_json::to_string(&[LockReason::Pushed, LockReason::Base, LockReason::Merge]).unwrap();
    assert_eq!(json, r#"["pushed","base","merge"]"#);
}
