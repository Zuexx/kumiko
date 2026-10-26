// commands 的整合測試：每個測試在暫存目錄建真的 git 儲存庫，透過 git CLI 驗證結果。

use super::*;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

static SEQ: AtomicU32 = AtomicU32::new(0);

/// 測試用暫存目錄，離開範圍時刪除。
struct Tmp(PathBuf);

impl Tmp {
    fn new() -> Self {
        let p = std::env::temp_dir().join(format!(
            "gitlane-test-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        Tmp(p)
    }
    fn path(&self, sub: &str) -> String {
        self.0.join(sub).to_string_lossy().replace('\\', "/")
    }
}

impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn sh(repo: &str, args: &[&str]) -> String {
    git(repo, args).unwrap_or_else(|e| panic!("git {args:?} 失敗：{e}"))
}

/// 建一個有一筆初始提交的 main 分支儲存庫。
fn init_repo(dir: &str) -> String {
    std::fs::create_dir_all(dir).unwrap();
    sh(dir, &["init", "-q", "-b", "main"]);
    sh(dir, &["config", "user.name", "測試"]);
    sh(dir, &["config", "user.email", "test@example.com"]);
    write(dir, "README.md", "hello\n");
    sh(dir, &["add", "-A"]);
    sh(dir, &["commit", "-q", "-m", "初始提交"]);
    dir.to_string()
}

fn write(repo: &str, file: &str, text: &str) {
    std::fs::write(Path::new(repo).join(file), text).unwrap();
}

fn branches(repo: &str) -> Vec<String> {
    sh(repo, &["branch", "--format=%(refname:short)"]).lines().map(String::from).collect()
}

fn run<F: std::future::Future>(f: F) -> F::Output {
    tauri::async_runtime::block_on(f)
}

// ---------- 刪除分支 ----------

#[test]
fn delete_branch_removes_merged_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["branch", "done"]);
    run(delete_branch(r.clone(), "done".into(), false)).unwrap();
    assert_eq!(branches(&r), vec!["main"]);
}

#[test]
fn delete_branch_refuses_unmerged_without_force() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "wip"]);
    sh(&r, &["commit", "-q", "--allow-empty", "-m", "未合併"]);
    sh(&r, &["checkout", "-q", "main"]);
    let err = run(delete_branch(r.clone(), "wip".into(), false)).unwrap_err();
    // 前端靠這段英文判斷要不要改問強制刪除
    assert!(err.contains("not fully merged"), "錯誤訊息：{err}");
    assert!(branches(&r).contains(&"wip".to_string()));
}

#[test]
fn delete_branch_force_removes_unmerged() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "wip"]);
    sh(&r, &["commit", "-q", "--allow-empty", "-m", "未合併"]);
    sh(&r, &["checkout", "-q", "main"]);
    run(delete_branch(r.clone(), "wip".into(), true)).unwrap();
    assert_eq!(branches(&r), vec!["main"]);
}

#[test]
fn delete_remote_branch_removes_it_on_remote() {
    let t = Tmp::new();
    let remote = t.path("remote.git");
    std::fs::create_dir_all(&remote).unwrap();
    sh(&remote, &["init", "-q", "--bare"]);
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", &remote]);
    sh(&r, &["push", "-q", "origin", "main", "main:feature/x"]);
    run(delete_remote_branch(r.clone(), "origin".into(), "feature/x".into())).unwrap();
    assert_eq!(branches(&remote), vec!["main"]);
}

// ---------- 既有功能 ----------

#[test]
fn create_branch_with_checkout_switches_to_it() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    run(create_branch(r.clone(), "feature/a".into(), None, true)).unwrap();
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "feature/a");
}

#[test]
fn status_reports_modified_and_untracked_files() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "changed\n");
    write(&r, "新檔案.txt", "x\n");
    let s = run(status(r.clone())).unwrap();
    let m = s.entries.iter().find(|e| e.path == "README.md").expect("README.md");
    assert_eq!((m.index, m.worktree, m.untracked), ('.', 'M', false));
    let u = s.entries.iter().find(|e| e.path == "新檔案.txt").expect("中文檔名要原樣回傳");
    assert!(u.untracked);
}

#[test]
fn stage_then_commit_records_message() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "a.txt", "a\n");
    run(stage(r.clone(), vec![])).unwrap();
    run(commit(r.clone(), "加入 a\n\n說明".into(), false)).unwrap();
    assert_eq!(sh(&r, &["log", "-1", "--format=%s"]).trim(), "加入 a");
    assert!(run(status(r.clone())).unwrap().entries.is_empty());
}

#[test]
fn stash_push_and_pop_round_trip() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "changed\n");
    run(stash_push(r.clone(), Some("試試".into()))).unwrap();
    assert!(run(status(r.clone())).unwrap().entries.is_empty());
    run(stash_pop(r.clone(), None)).unwrap();
    assert_eq!(run(status(r.clone())).unwrap().entries.len(), 1);
}

// ---------- 歡迎頁摘要 ----------

#[test]
fn repo_summary_reports_branch_changes_and_last_commit() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feature/歡迎"]);
    write(&r, "README.md", "changed\n");
    write(&r, "new.txt", "x\n");
    let s = run(repo_summary(r.clone())).unwrap();
    assert!(s.exists);
    assert_eq!(s.branch.as_deref(), Some("feature/歡迎"));
    assert_eq!(s.changes, 2);
    assert_eq!(s.last_subject.as_deref(), Some("初始提交"));
    assert!(s.last_time.unwrap() > 1_700_000_000);
}

#[test]
fn repo_summary_on_detached_head_has_no_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "--detach"]);
    let s = run(repo_summary(r.clone())).unwrap();
    assert!(s.exists);
    assert_eq!(s.branch, None);
    assert_eq!(s.changes, 0);
}

#[test]
fn repo_summary_on_empty_repo_has_no_commit() {
    let t = Tmp::new();
    let r = t.path("empty");
    std::fs::create_dir_all(&r).unwrap();
    sh(&r, &["init", "-q", "-b", "main"]);
    let s = run(repo_summary(r.clone())).unwrap();
    assert!(s.exists);
    assert_eq!(s.branch.as_deref(), Some("main"));
    assert_eq!(s.last_subject, None);
}

#[test]
fn repo_summary_on_missing_folder_is_not_an_error() {
    let t = Tmp::new();
    let s = run(repo_summary(t.path("不存在"))).unwrap();
    assert!(!s.exists);
}

#[test]
fn repo_summary_counts_a_staged_rename_once() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["mv", "README.md", "讀我.md"]);
    let s = run(repo_summary(r.clone())).unwrap();
    assert_eq!(s.changes, 1);
}

#[test]
fn repo_summary_accepts_a_subfolder_of_the_repo() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    std::fs::create_dir_all(format!("{r}/src")).unwrap();
    let s = run(repo_summary(format!("{r}/src"))).unwrap();
    assert!(s.exists);
    assert_eq!(s.branch.as_deref(), Some("main"));
}
