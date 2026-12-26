use super::*;
use crate::commands::tests::{clone_of, commit_file, head, init_repo, run, sh, with_remote, write, Tmp};
use crate::git::spawns;

fn sample(t: &Tmp) -> (String, String, String) {
    let r = init_repo(&t.path("r"));
    commit_file(&r, "x.txt", "a\n", "a");
    let a = head(&r);
    sh(&r, &["checkout", "-q", "-b", "feature"]);
    commit_file(&r, "f.txt", "f\n", "f");
    let f = head(&r);
    sh(&r, &["checkout", "-q", "main"]);
    commit_file(&r, "x.txt", "b\n", "b");
    commit_file(&r, "x.txt", "c\n", "c");
    (r, a, f)
}

fn subjects(l: &[CommitLine]) -> Vec<&str> {
    l.iter().map(|c| c.subject.as_str()).collect()
}

fn preview(r: &str, sha: &str) -> ActionPreview {
    run(action_preview(r.into(), sha.into())).unwrap()
}

fn read(r: &str, f: &str) -> String {
    std::fs::read_to_string(std::path::Path::new(r).join(f)).unwrap()
}

fn stash_count(r: &str) -> usize {
    sh(r, &["stash", "list"]).lines().count()
}

#[test]
fn preview_lists_leave_and_join() {
    let t = Tmp::new();
    let (r, a, f) = sample(&t);
    let p = preview(&r, &a);
    assert!(p.in_head && !p.is_head && !p.is_merge);
    assert_eq!(p.subject, "a");
    assert_eq!(subjects(&p.leave), ["c", "b"]);
    assert!(p.join.is_empty());
    let p = preview(&r, &f);
    assert!(!p.in_head);
    assert_eq!(subjects(&p.leave), ["c", "b"]);
    assert_eq!(subjects(&p.join), ["f"]);
    assert!(preview(&r, &head(&r)).is_head);
}

#[test]
fn preview_marks_pushed_and_lists_only_tracked_dirty_files() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "x.txt", "a\n", "a");
    let a = head(&r);
    commit_file(&r, "x.txt", "b\n", "b");
    with_remote(&t, &r);
    commit_file(&r, "x.txt", "c\n", "c");
    let p = preview(&r, &a);
    assert_eq!(p.leave.iter().map(|c| c.pushed).collect::<Vec<_>>(), [false, true]);
    write(&r, "x.txt", "改了\n");
    write(&r, "new.txt", "新檔\n");
    assert_eq!(preview(&r, &a).dirty_files, ["x.txt"]);
}

#[test]
fn preview_counts_head_itself_as_in_head() {
    let t = Tmp::new();
    let (r, _, _) = sample(&t);
    let p = preview(&r, &head(&r));
    assert!(p.is_head && p.in_head);
}

#[test]
fn preview_runs_as_many_git_commands_for_many_commits_as_for_few() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "x.txt", "a\n", "a");
    let a = head(&r);
    with_remote(&t, &r);
    let git_commands_after_adding = |commits: usize, total: usize| {
        for i in 0..commits {
            sh(&r, &["commit", "-q", "--allow-empty", "-m", &format!("c{i}")]);
        }
        sh(&r, &["push", "-q"]);
        let before = spawns::count(&r);
        let p = preview(&r, &a);
        let commands = spawns::count(&r) - before;
        assert_eq!(p.leave.len(), total);
        assert!(p.leave.iter().all(|c| c.pushed));
        commands
    };
    let few = git_commands_after_adding(2, 2);
    let many = git_commands_after_adding(38, 40);
    assert!(few > 0);
    assert_eq!(many, few, "提交變多，預覽就多跑 git");
}

#[test]
fn preview_lists_untracked_files_a_hard_reset_would_replace() {
    let t = Tmp::new();
    let (r, _a, f) = sample(&t);
    write(&r, "f.txt", "我自己的\n");
    write(&r, "other.txt", "不相干\n");
    assert_eq!(preview(&r, &f).replaced_files, ["f.txt"]);
    assert!(preview(&r, &head(&r)).replaced_files.is_empty());
}

#[test]
fn preview_reports_operation_and_detached() {
    let t = Tmp::new();
    let (r, a, _) = sample(&t);
    assert_eq!(preview(&r, &a).branch.as_deref(), Some("main"));
    sh(&r, &["checkout", "-q", "--detach", "HEAD"]);
    assert_eq!(preview(&r, &a).branch, None);
    sh(&r, &["checkout", "-q", "main"]);
    add_feature_commit_conflicting_with_main(&r);
    assert!(git(&r, &["merge", "feature"]).is_err());
    assert_eq!(preview(&r, &a).operation.as_deref(), Some("合併"));
}

fn reset(r: &str, sha: &str, hard: bool) -> Result<ActionOutcome, String> {
    run(reset_to(r.into(), sha.into(), hard))
}

#[test]
fn reset_soft_keeps_changes_staged() {
    let t = Tmp::new();
    let (r, a, _) = sample(&t);
    let o = reset(&r, &a, false).unwrap();
    assert!(!o.stashed);
    assert_eq!(head(&r), a);
    assert_eq!(sh(&r, &["diff", "--cached", "--name-only"]).trim(), "x.txt");
    assert_eq!(read(&r, "x.txt"), "c\n");
}

#[test]
fn reset_soft_stashes_and_restores_existing_changes() {
    let t = Tmp::new();
    let (r, a, _) = sample(&t);
    write(&r, "README.md", "改了\n");
    let o = reset(&r, &a, false).unwrap();
    assert!(o.stashed && !o.pop_failed);
    assert_eq!(head(&r), a);
    assert_eq!(read(&r, "README.md"), "改了\n");
    assert_eq!(stash_count(&r), 0);
}

#[test]
fn reset_hard_discards_but_keeps_untracked() {
    let t = Tmp::new();
    let (r, a, _) = sample(&t);
    write(&r, "README.md", "改了\n");
    write(&r, "new.txt", "新檔\n");
    reset(&r, &a, true).unwrap();
    assert_eq!(head(&r), a);
    assert_eq!(read(&r, "README.md"), "hello\n");
    assert_eq!(read(&r, "x.txt"), "a\n");
    assert_eq!(read(&r, "new.txt"), "新檔\n");
}

#[test]
fn reset_hard_moves_sideways() {
    let t = Tmp::new();
    let (r, _, f) = sample(&t);
    reset(&r, &f, true).unwrap();
    assert_eq!(head(&r), f);
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "main");
}

#[test]
fn reset_hard_is_undoable_with_changes() {
    let t = Tmp::new();
    let (r, a, _) = sample(&t);
    let c = head(&r);
    write(&r, "README.md", "改了\n");
    reset(&r, &a, true).unwrap();
    crate::undo::undo_one(&r, "local", None).unwrap();
    assert_eq!(head(&r), c);
    assert_eq!(read(&r, "README.md"), "改了\n");
}

#[test]
fn reset_soft_refuses_non_ancestor() {
    let t = Tmp::new();
    let (r, _, f) = sample(&t);
    assert!(reset(&r, &f, false).unwrap_err().contains("只能往回退"));
}

#[test]
fn reset_refuses_during_operation_and_detached() {
    let t = Tmp::new();
    let (r, a, _) = sample(&t);
    sh(&r, &["checkout", "-q", "--detach", "HEAD"]);
    assert!(reset(&r, &a, true).unwrap_err().contains("目前不在分支上"));
    sh(&r, &["checkout", "-q", "main"]);
    add_feature_commit_conflicting_with_main(&r);
    assert!(git(&r, &["merge", "feature"]).is_err());
    assert!(reset(&r, &a, true).unwrap_err().contains("先完成或中止進行中的合併"));
}

fn pick(r: &str, sha: &str, stash: bool) -> Result<ActionOutcome, String> {
    run(cherry_pick(r.into(), sha.into(), stash))
}

fn revert(r: &str, sha: &str) -> Result<ActionOutcome, String> {
    run(revert_commit(r.into(), sha.into(), false))
}

fn exists(r: &str, f: &str) -> bool {
    std::path::Path::new(r).join(f).exists()
}

fn add_feature_commit_conflicting_with_main(r: &str) -> String {
    sh(r, &["checkout", "-q", "feature"]);
    commit_file(r, "x.txt", "feature\n", "fx");
    let fx = head(r);
    sh(r, &["checkout", "-q", "main"]);
    fx
}

#[test]
fn cherry_pick_copies_commit() {
    let t = Tmp::new();
    let (r, _, f) = sample(&t);
    let c = head(&r);
    let o = pick(&r, &f, false).unwrap();
    assert!(!o.conflict && !o.stashed);
    assert_eq!(sh(&r, &["rev-parse", "HEAD~1"]).trim(), c);
    assert_eq!(sh(&r, &["log", "-1", "--format=%s"]).trim(), "f");
    assert!(exists(&r, "f.txt"));
    assert_eq!(sh(&r, &["rev-parse", "feature"]).trim(), f);
}

#[test]
fn cherry_pick_already_applied_is_cleaned_up() {
    let t = Tmp::new();
    let (r, _, f) = sample(&t);
    commit_file(&r, "f.txt", "f\n", "一樣的改動");
    let c = head(&r);
    assert!(pick(&r, &f, false).unwrap_err().contains("已經有這個提交的改動"));
    assert_eq!(crate::commands::operation_of(&r).unwrap(), None);
    assert_eq!(head(&r), c);
}

#[test]
fn cherry_pick_conflict_stops_and_keeps_stash() {
    let t = Tmp::new();
    let (r, _, _) = sample(&t);
    let fx = add_feature_commit_conflicting_with_main(&r);
    write(&r, "README.md", "改了\n");
    let o = pick(&r, &fx, true).unwrap();
    assert!(o.conflict && o.stashed);
    assert_eq!(crate::commands::operation_of(&r).unwrap(), Some("cherry-pick"));
    assert!(sh(&r, &["stash", "list"]).contains(ACTION_STASH_MSG));
}

#[test]
fn cherry_pick_reports_pop_failed_and_keeps_stash_when_restoring_changes_conflicts() {
    let t = Tmp::new();
    let (r, _, _) = sample(&t);
    sh(&r, &["checkout", "-q", "feature"]);
    commit_file(&r, "README.md", "feature 版\n", "改 README");
    let readme_commit = head(&r);
    sh(&r, &["checkout", "-q", "main"]);
    write(&r, "README.md", "我還沒提交的\n");
    let o = pick(&r, &readme_commit, true).unwrap();
    assert!(!o.conflict && o.stashed && o.pop_failed);
    assert_eq!(sh(&r, &["log", "-1", "--format=%s"]).trim(), "改 README");
    assert!(sh(&r, &["stash", "list"]).contains(ACTION_STASH_MSG));
}

#[test]
fn cherry_pick_refuses_merge_commit_and_ancestor() {
    let t = Tmp::new();
    let (r, a, _) = sample(&t);
    sh(&r, &["checkout", "-q", "-b", "other", &a]);
    sh(&r, &["merge", "-q", "--no-ff", "--no-edit", "feature"]);
    let m = head(&r);
    sh(&r, &["checkout", "-q", "main"]);
    assert!(pick(&r, &m, false).unwrap_err().contains("合併提交不能複製"));
    assert!(pick(&r, &a, false).unwrap_err().contains("已經在"));
}

#[test]
fn revert_commit_undoes_changes() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "x.txt", "a\n", "a");
    commit_file(&r, "y.txt", "b\n", "b");
    let b = head(&r);
    commit_file(&r, "x.txt", "c\n", "c");
    revert(&r, &b).unwrap();
    assert_eq!(sh(&r, &["log", "-1", "--format=%s"]).trim(), "Revert \"b\"");
    assert!(!exists(&r, "y.txt"));
}

#[test]
fn revert_merge_commit_uses_mainline() {
    let t = Tmp::new();
    let (r, _, _) = sample(&t);
    sh(&r, &["merge", "-q", "--no-ff", "--no-edit", "feature"]);
    let m = head(&r);
    revert(&r, &m).unwrap();
    assert!(!exists(&r, "f.txt"));
    assert_eq!(read(&r, "x.txt"), "c\n");
}

#[test]
fn revert_refuses_non_ancestor() {
    let t = Tmp::new();
    let (r, _, f) = sample(&t);
    assert!(revert(&r, &f).unwrap_err().contains("不在目前分支上"));
}

#[test]
fn continue_records_cherry_pick_and_revert() {
    let t = Tmp::new();
    let (r, _, _) = sample(&t);
    let fx = add_feature_commit_conflicting_with_main(&r);
    assert!(pick(&r, &fx, false).unwrap().conflict);
    write(&r, "x.txt", "解決\n");
    sh(&r, &["add", "x.txt"]);
    run(crate::commands::continue_operation(r.clone())).unwrap();
    assert_eq!(crate::undo::history(&r).unwrap()[0].kind, "cherryPick");
    let b_whose_line_later_commits_changed = sh(&r, &["rev-parse", "HEAD~2"]).trim().to_string();
    assert!(revert(&r, &b_whose_line_later_commits_changed).unwrap().conflict);
    write(&r, "x.txt", "再解決\n");
    sh(&r, &["add", "x.txt"]);
    run(crate::commands::continue_operation(r.clone())).unwrap();
    assert_eq!(crate::undo::history(&r).unwrap()[0].kind, "revert");
}

#[test]
fn continue_with_empty_result_skips_instead_of_getting_stuck() {
    let t = Tmp::new();
    let (r, _, _) = sample(&t);
    let fx = add_feature_commit_conflicting_with_main(&r);
    let before = head(&r);
    assert!(pick(&r, &fx, false).unwrap().conflict);
    let mains_version = "c\n";
    write(&r, "x.txt", mains_version);
    sh(&r, &["add", "x.txt"]);
    let e = run(crate::commands::continue_operation(r.clone())).unwrap_err();
    assert!(e.contains("沒有新增提交"), "{e}");
    assert_eq!(operation_of(&r).unwrap(), None);
    assert_eq!(head(&r), before);
}

#[test]
fn cherry_pick_is_undoable() {
    let t = Tmp::new();
    let (r, _, f) = sample(&t);
    let c = head(&r);
    pick(&r, &f, false).unwrap();
    crate::undo::undo_one(&r, "local", None).unwrap();
    assert_eq!(head(&r), c);
    assert!(!exists(&r, "f.txt"));
}

struct Diverged {
    pushed_x: String,
    stale_clone_with_y: String,
    remote: String,
}

fn diverged(t: &Tmp) -> Diverged {
    let pushed_x = init_repo(&t.path("r"));
    commit_file(&pushed_x, "x.txt", "a\n", "a");
    let remote = with_remote(t, &pushed_x);
    let stale_clone_with_y = clone_of(t, &remote, "b");
    commit_file(&pushed_x, "x.txt", "x\n", "x");
    sh(&pushed_x, &["push", "-q"]);
    commit_file(&stale_clone_with_y, "y.txt", "y\n", "y");
    Diverged { pushed_x, stale_clone_with_y, remote }
}

fn remote_main(remote: &str) -> String {
    sh(remote, &["rev-parse", "main"]).trim().to_string()
}

#[test]
fn rejection_lists_remote_only_commits() {
    let t = Tmp::new();
    let Diverged { stale_clone_with_y: b, remote, .. } = diverged(&t);
    let rj = run(push_rejection(b.clone())).unwrap().unwrap();
    assert_eq!(rj.branch, "main");
    assert_eq!(rj.upstream, "origin/main");
    assert_eq!(rj.remote_only.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), ["x"]);
    assert_eq!(rj.lease, remote_main(&remote));
}

#[test]
fn rejection_commit_time_is_unix_seconds() {
    let t = Tmp::new();
    let Diverged { stale_clone_with_y: b, remote, .. } = diverged(&t);
    let rj = run(push_rejection(b.clone())).unwrap().unwrap();
    let committed_at: i64 = sh(&remote, &["log", "-1", "--format=%ct", "main"]).trim().parse().unwrap();
    assert_eq!(rj.remote_only[0].when, committed_at);
}

#[test]
fn rejection_none_without_upstream_or_when_ahead() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "x.txt", "a\n", "a");
    assert!(run(push_rejection(r.clone())).unwrap().is_none());
    with_remote(&t, &r);
    commit_file(&r, "x.txt", "b\n", "b");
    assert!(run(push_rejection(r.clone())).unwrap().is_none());
}

#[test]
fn force_push_replaces_remote() {
    let t = Tmp::new();
    let Diverged { stale_clone_with_y: b, remote, .. } = diverged(&t);
    let rj = run(push_rejection(b.clone())).unwrap().unwrap();
    run(force_push(b.clone(), rj.lease)).unwrap();
    assert_eq!(remote_main(&remote), head(&b));
}

#[test]
fn force_push_is_not_an_undo_step() {
    let t = Tmp::new();
    let Diverged { stale_clone_with_y: b, .. } = diverged(&t);
    let rj = run(push_rejection(b.clone())).unwrap().unwrap();
    let ids = |r: &str| crate::undo::history(r).unwrap().into_iter().map(|s| s.id).collect::<Vec<_>>();
    let before = ids(&b);
    run(force_push(b.clone(), rj.lease)).unwrap();
    assert_eq!(ids(&b), before);
}

#[test]
fn force_push_fails_when_remote_moved_after_confirmation_even_if_fetched_since() {
    let t = Tmp::new();
    let Diverged { pushed_x: r, stale_clone_with_y: b, remote } = diverged(&t);
    let rj = run(push_rejection(b.clone())).unwrap().unwrap();
    commit_file(&r, "x.txt", "z\n", "z");
    sh(&r, &["push", "-q"]);
    let z = head(&r);
    sh(&b, &["fetch", "-q"]);
    assert!(run(force_push(b.clone(), rj.lease)).unwrap_err().contains("請重新推送一次"));
    assert_eq!(remote_main(&remote), z);
}
