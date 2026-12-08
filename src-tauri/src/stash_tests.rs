use super::*;
use crate::commands::tests::{commit_file, init_repo, run, sh, write, Tmp};
use crate::undo::{redo, undo};
use std::path::Path;

fn stash_a_then_b_then_c(r: &str) -> Vec<String> {
    for m in ["a", "b", "c"] {
        write(r, "README.md", &format!("{m}\n"));
        sh(r, &["stash", "push", "-q", "-m", m]);
    }
    shas(r)
}

fn shas(r: &str) -> Vec<String> {
    entries_newest_first(r).unwrap().into_iter().map(|e| e.sha).collect()
}

fn subjects(r: &str) -> Vec<String> {
    entries_newest_first(r).unwrap().into_iter().map(|e| e.reflog_subject).collect()
}

fn read(r: &str, f: &str) -> String {
    std::fs::read_to_string(Path::new(r).join(f)).unwrap_or_default().replace("\r\n", "\n")
}

fn undo1(r: &str) -> Result<crate::undo::Step, String> { run(undo(r.into(), crate::undo::UndoWay::Local, None)) }
fn redo1(r: &str) -> Result<crate::undo::Step, String> { run(redo(r.into(), None)) }

#[test]
fn files_lists_tracked_and_untracked() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "changed\n");
    write(&r, "new.txt", "new\n");
    sh(&r, &["stash", "push", "-q", "--include-untracked", "-m", "x"]);
    let sha = shas(&r)[0].clone();
    let f = run(stash_files(r.clone(), sha.clone())).unwrap();
    assert_eq!(f.tracked.iter().map(|c| (c.status, c.path.as_str())).collect::<Vec<_>>(), vec![('M', "README.md")]);
    assert_eq!(f.untracked, vec!["new.txt".to_string()]);
    let u = f.untracked_hash.expect("有未追蹤檔就有第三個父提交");
    assert_eq!(u, sh(&r, &["rev-parse", &format!("{sha}^3")]).trim());
    assert_eq!(f.base, sh(&r, &["rev-parse", "HEAD"]).trim());
}

#[test]
fn files_without_untracked() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "changed\n");
    sh(&r, &["stash", "push", "-q"]);
    let f = run(stash_files(r.clone(), shas(&r)[0].clone())).unwrap();
    assert!(f.untracked.is_empty());
    assert_eq!(f.untracked_hash, None);
}

#[test]
fn rewrite_keeps_order() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let before = stash_a_then_b_then_c(&r);
    let mut list = entries_newest_first(&r).unwrap();
    list[1].reflog_subject = "On main: 改過".into();
    rewrite_from_first_difference(&r, &list).unwrap();
    assert_eq!(shas(&r), before);
    assert_eq!(subjects(&r), vec!["On main: c", "On main: 改過", "On main: a"]);
}

#[test]
fn rewrite_leaves_entries_below_the_first_change_untouched() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    stash_a_then_b_then_c(&r);
    let reflog_times = || sh(&r, &["log", "-g", "--date=unix", "--format=%gd", "refs/stash"]);
    let before = reflog_times();
    std::thread::sleep(std::time::Duration::from_millis(1100));
    let mut list = entries_newest_first(&r).unwrap();
    list[0].reflog_subject = "On main: 改過".into();
    rewrite_from_first_difference(&r, &list).unwrap();
    let after = reflog_times();
    assert_ne!(before.lines().next(), after.lines().next());
    assert_eq!(before.lines().skip(1).collect::<Vec<_>>(), after.lines().skip(1).collect::<Vec<_>>());
}

#[test]
fn apply_keeps_entry_pop_removes_it() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_a_then_b_then_c(&r);
    let o = run(stash_apply(r.clone(), s[1].clone(), true)).unwrap();
    assert!(!o.conflict);
    assert_eq!(read(&r, "README.md"), "b\n");
    assert_eq!(shas(&r), s);
    sh(&r, &["checkout", "--", "."]);
    run(stash_apply(r.clone(), s[1].clone(), false)).unwrap();
    assert_eq!(read(&r, "README.md"), "b\n");
    assert_eq!(shas(&r), vec![s[0].clone(), s[2].clone()]);
}

#[test]
fn apply_restores_untracked() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "new.txt", "new\n");
    sh(&r, &["stash", "push", "-q", "--include-untracked"]);
    run(stash_apply(r.clone(), shas(&r)[0].clone(), true)).unwrap();
    assert_eq!(read(&r, "new.txt"), "new\n");
}

#[test]
fn apply_unknown_sha_errors() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    stash_a_then_b_then_c(&r);
    let e = run(stash_apply(r.clone(), "0".repeat(40), true)).unwrap_err();
    assert!(e.contains("找不到"), "{e}");
}

fn stash_then_commit_same_line(r: &str) -> String {
    write(r, "README.md", "stash\n");
    sh(r, &["stash", "push", "-q", "-m", "會衝突"]);
    commit_file(r, "README.md", "head\n", "改同一行");
    shas(r)[0].clone()
}

#[test]
fn pop_conflict_keeps_entry_and_reports() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_then_commit_same_line(&r);
    let o = run(stash_apply(r.clone(), s.clone(), false)).unwrap();
    assert!(o.conflict);
    assert!(o.backup.is_some());
    assert_eq!(shas(&r), vec![s], "衝突時 git 不會刪掉暫存");
    assert!(read(&r, "README.md").contains("<<<<<<<"));
}

#[test]
fn abandon_after_conflict_restores_worktree() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_then_commit_same_line(&r);
    write(&r, "other.txt", "我自己的\n");
    let o = run(stash_apply(r.clone(), s.clone(), false)).unwrap();
    run(stash_abandon(r.clone(), o.backup.unwrap())).unwrap();
    assert_eq!(read(&r, "README.md"), "head\n");
    assert_eq!(read(&r, "other.txt"), "我自己的\n");
    assert_eq!(sh(&r, &["diff", "--name-only", "--diff-filter=U"]), "");
    assert_eq!(shas(&r), vec![s]);
}

#[test]
fn apply_undo_and_redo() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_a_then_b_then_c(&r);
    run(stash_apply(r.clone(), s[2].clone(), true)).unwrap();
    assert_eq!(read(&r, "README.md"), "a\n");
    undo1(&r).unwrap();
    assert_eq!(read(&r, "README.md"), "hello\n");
    redo1(&r).unwrap();
    assert_eq!(read(&r, "README.md"), "a\n");
    assert_eq!(shas(&r), s);
}

#[test]
fn pop_undo_puts_entry_back_in_place() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_a_then_b_then_c(&r);
    run(stash_apply(r.clone(), s[1].clone(), false)).unwrap();
    undo1(&r).unwrap();
    assert_eq!(shas(&r), s, "放回原本的位置，不是最上面");
    assert_eq!(read(&r, "README.md"), "hello\n");
    redo1(&r).unwrap();
    assert_eq!(shas(&r), vec![s[0].clone(), s[2].clone()]);
}

#[test]
fn drop_removes_and_undo_restores_position() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_a_then_b_then_c(&r);
    run(stash_drop(r.clone(), s[1].clone())).unwrap();
    assert_eq!(shas(&r), vec![s[0].clone(), s[2].clone()]);
    undo1(&r).unwrap();
    assert_eq!(shas(&r), s);
    assert_eq!(subjects(&r)[1], "On main: b");
    redo1(&r).unwrap();
    assert_eq!(shas(&r), vec![s[0].clone(), s[2].clone()]);
}

#[test]
fn drop_last_entry_then_undo() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "x\n");
    sh(&r, &["stash", "push", "-q"]);
    let s = shas(&r);
    run(stash_drop(r.clone(), s[0].clone())).unwrap();
    assert!(shas(&r).is_empty());
    undo1(&r).unwrap();
    assert_eq!(shas(&r), s);
}

#[test]
fn rename_keeps_branch_prefix_and_position() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_a_then_b_then_c(&r);
    run(stash_rename(r.clone(), s[1].clone(), "登入頁".into())).unwrap();
    assert_eq!(shas(&r), s);
    assert_eq!(subjects(&r)[1], "On main: 登入頁");
    undo1(&r).unwrap();
    assert_eq!(subjects(&r)[1], "On main: b");
    redo1(&r).unwrap();
    assert_eq!(subjects(&r)[1], "On main: 登入頁");
}

#[test]
fn rename_wip_entry_gets_on_prefix() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "x\n");
    sh(&r, &["stash", "push", "-q"]);
    assert!(subjects(&r)[0].starts_with("WIP on main: "));
    run(stash_rename(r.clone(), shas(&r)[0].clone(), "有名字了".into())).unwrap();
    assert_eq!(subjects(&r)[0], "On main: 有名字了");
}

#[test]
fn rename_empty_errors() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_a_then_b_then_c(&r);
    assert!(run(stash_rename(r.clone(), s[0].clone(), "  ".into())).is_err());
}

#[test]
fn branch_from_stash() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let base = sh(&r, &["rev-parse", "HEAD"]).trim().to_string();
    let s = stash_then_commit_same_line(&r);
    run(stash_branch(r.clone(), s.clone(), "試做".into())).unwrap();
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "試做");
    assert_eq!(sh(&r, &["rev-parse", "HEAD"]).trim(), base, "分支從存入時的提交開始");
    assert_eq!(read(&r, "README.md"), "stash\n");
    assert!(shas(&r).is_empty(), "成功後暫存就刪掉");
}

#[test]
fn branch_name_taken_errors_without_changes() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_a_then_b_then_c(&r);
    sh(&r, &["branch", "taken"]);
    assert!(run(stash_branch(r.clone(), s[0].clone(), "taken".into())).is_err());
    assert_eq!(shas(&r), s);
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "main");
}

#[test]
fn branch_from_stash_cannot_be_undone_automatically() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_a_then_b_then_c(&r);
    run(stash_branch(r.clone(), s[0].clone(), "試做".into())).unwrap();
    let e = undo1(&r).unwrap_err();
    assert!(e.contains("無法自動復原"), "{e}");
}

fn drop_externally(r: &str, sha: &str) {
    let i = index_of(r, sha).unwrap().unwrap();
    sh(r, &["stash", "drop", "-q", &format!("stash@{{{i}}}")]);
}

#[test]
fn undo_pop_is_blocked_once_the_stash_list_changed() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_a_then_b_then_c(&r);
    run(stash_apply(r.clone(), s[1].clone(), false)).unwrap();
    drop_externally(&r, &s[0]);
    assert!(undo1(&r).unwrap_err().contains("暫存區已經變了"));
}

#[test]
fn redo_pop_is_blocked_once_that_entry_is_gone() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_a_then_b_then_c(&r);
    run(stash_apply(r.clone(), s[1].clone(), false)).unwrap();
    undo1(&r).unwrap();
    drop_externally(&r, &s[1]);
    assert!(redo1(&r).unwrap_err().contains("暫存區已經變了"));
}

#[test]
fn undo_apply_is_blocked_once_the_entry_is_gone() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_a_then_b_then_c(&r);
    run(stash_apply(r.clone(), s[1].clone(), true)).unwrap();
    drop_externally(&r, &s[1]);
    assert!(undo1(&r).unwrap_err().contains("暫存區已經變了"));
}

#[test]
fn undo_drop_is_blocked_once_the_entry_is_back() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let s = stash_a_then_b_then_c(&r);
    run(stash_drop(r.clone(), s[1].clone())).unwrap();
    sh(&r, &["stash", "store", "-q", "-m", "又放回來", &s[1]]);
    assert!(undo1(&r).unwrap_err().contains("暫存區已經變了"));
}
