use super::*;
use crate::commands::tests::{commit_file, init_repo, run, sh, Tmp};
use crate::undo::{redo, undo};
use std::path::Path;

fn read(r: &str, f: &str) -> String {
    std::fs::read_to_string(Path::new(r).join(f)).unwrap_or_default()
}

fn write(r: &str, f: &str, text: &str) {
    let p = Path::new(r).join(f);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, text).unwrap();
}

fn exists(r: &str, f: &str) -> bool { Path::new(r).join(f).exists() }

fn tracked(r: &str) -> Vec<String> {
    let mut v: Vec<String> = sh(r, &["ls-files"]).lines().map(String::from).collect();
    v.sort();
    v
}

fn add(r: &str, pattern: &str, untrack: bool) -> Result<(), String> { run(ignore_add(r.into(), pattern.into(), untrack)) }
fn undo1(r: &str) -> Result<crate::undo::Step, String> { run(undo(r.into(), crate::undo::UndoWay::Local, None)) }
fn redo1(r: &str) -> Result<crate::undo::Step, String> { run(redo(r.into(), None)) }

fn repo_with_untracked_and_tracked_logs(t: &Tmp) -> String {
    let r = init_repo(&t.path("r"));
    commit_file(&r, "build.log", "b\n", "加 build.log");
    write(&r, "logs/debug.log", "d\n");
    write(&r, "logs/old/a.log", "a\n");
    write(&r, "logs/keep.txt", "k\n");
    r
}

#[test]
fn preview_lists_untracked_and_tracked_matches() {
    let t = Tmp::new();
    let r = repo_with_untracked_and_tracked_logs(&t);
    let hits = preview(&r, &["/logs/debug.log".into(), "*.log".into(), "/logs/".into()]).unwrap();
    assert_eq!(hits[0].matched, vec!["logs/debug.log"]);
    assert!(hits[0].tracked.is_empty());
    assert_eq!(hits[1].matched, vec!["build.log", "logs/debug.log", "logs/old/a.log"]);
    assert_eq!(hits[1].tracked, vec!["build.log"]);
    assert_eq!(hits[2].matched, vec!["logs/debug.log", "logs/keep.txt", "logs/old/a.log"]);
}

#[test]
fn add_appends_line_and_hides_files() {
    let t = Tmp::new();
    let r = repo_with_untracked_and_tracked_logs(&t);
    write(&r, ".gitignore", "node_modules/");
    add(&r, "/logs/", false).unwrap();
    assert_eq!(read(&r, ".gitignore"), "node_modules/\n/logs/\n");
    assert!(!sh(&r, &["status", "--porcelain"]).contains("logs/"));
    assert!(exists(&r, "logs/debug.log"));
}

#[test]
fn add_keeps_crlf_line_endings() {
    let t = Tmp::new();
    let r = repo_with_untracked_and_tracked_logs(&t);
    write(&r, ".gitignore", "a\r\nb\r\n");
    add(&r, "*.log", false).unwrap();
    assert_eq!(read(&r, ".gitignore"), "a\r\nb\r\n*.log\r\n");
}

#[test]
fn add_rejects_duplicate() {
    let t = Tmp::new();
    let r = repo_with_untracked_and_tracked_logs(&t);
    write(&r, ".gitignore", "*.log\n");
    assert!(add(&r, "*.log", false).unwrap_err().contains("已經"));
}

#[test]
fn add_can_untrack_matching_files_but_keeps_them_on_disk() {
    let t = Tmp::new();
    let r = repo_with_untracked_and_tracked_logs(&t);
    add(&r, "*.log", true).unwrap();
    assert!(!tracked(&r).contains(&"build.log".to_string()));
    assert!(exists(&r, "build.log"));
}

#[test]
fn undo_and_redo_restore_gitignore_and_tracking_and_keep_files() {
    let t = Tmp::new();
    let r = repo_with_untracked_and_tracked_logs(&t);
    add(&r, "*.log", true).unwrap();
    let step = undo1(&r).unwrap();
    assert_eq!(step.kind, "ignore");
    assert!(!exists(&r, ".gitignore"));
    assert!(tracked(&r).contains(&"build.log".to_string()));
    assert!(exists(&r, "logs/debug.log") && exists(&r, "build.log"));

    redo1(&r).unwrap();
    assert_eq!(read(&r, ".gitignore"), "*.log\n");
    assert!(!tracked(&r).contains(&"build.log".to_string()));
    assert!(exists(&r, "logs/debug.log") && exists(&r, "build.log"));
}

#[test]
fn undo_blocked_when_gitignore_changed_afterwards() {
    let t = Tmp::new();
    let r = repo_with_untracked_and_tracked_logs(&t);
    add(&r, "*.log", false).unwrap();
    write(&r, ".gitignore", "*.log\nother\n");
    assert!(undo1(&r).unwrap_err().contains(".gitignore"));
}

#[test]
fn open_missing_file_says_so() {
    let t = Tmp::new();
    let r = repo_with_untracked_and_tracked_logs(&t);
    assert!(full_path(&r, "nope.txt").unwrap_err().contains("找不到"));
    assert!(full_path(&r, "../x").is_err());
    assert!(full_path(&r, "logs/debug.log").is_ok());
}
