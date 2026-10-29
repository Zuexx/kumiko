// actions 的整合測試：在暫存目錄建真的 git 儲存庫。

use super::*;
use crate::commands::tests::{commit_file, head, init_repo, run, sh, with_remote, write, Tmp};

/// main：初始提交 → a → b → c；feature 從 a 分出，有一筆 f（加 f.txt）。目前在 main。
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

// ---------- 預覽 ----------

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
fn preview_marks_pushed_and_dirty() {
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
fn preview_reports_operation_and_detached() {
    let t = Tmp::new();
    let (r, a, _) = sample(&t);
    assert_eq!(preview(&r, &a).branch.as_deref(), Some("main"));
    sh(&r, &["checkout", "-q", "--detach", "HEAD"]);
    assert_eq!(preview(&r, &a).branch, None);
    sh(&r, &["checkout", "-q", "main"]);
    // feature 也改 x.txt，合併時衝突
    sh(&r, &["checkout", "-q", "feature"]);
    commit_file(&r, "x.txt", "feature\n", "fx");
    sh(&r, &["checkout", "-q", "main"]);
    assert!(git(&r, &["merge", "feature"]).is_err());
    assert_eq!(preview(&r, &a).operation.as_deref(), Some("合併"));
}

// ---------- 重設 ----------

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
    sh(&r, &["checkout", "-q", "feature"]);
    commit_file(&r, "x.txt", "feature\n", "fx");
    sh(&r, &["checkout", "-q", "main"]);
    assert!(git(&r, &["merge", "feature"]).is_err());
    assert!(reset(&r, &a, true).unwrap_err().contains("先完成或中止進行中的合併"));
}
