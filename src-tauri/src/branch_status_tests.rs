// 分支狀態（整理分支、刪除確認窗用）：在暫存目錄建真的儲存庫。

use super::*;
use crate::commands::tests::{init_repo, run, sh, Tmp};

fn commit_on(r: &str, branch: &str, n: usize) {
    sh(r, &["checkout", "-q", "-b", branch]);
    for i in 0..n {
        sh(r, &["commit", "-q", "--allow-empty", "-m", &format!("{branch}-{i}")]);
    }
    sh(r, &["checkout", "-q", "main"]);
}

fn find<'a>(l: &'a [BranchStatus], name: &str) -> &'a BranchStatus {
    l.iter().find(|b| b.name == name).unwrap_or_else(|| panic!("找不到 {name}"))
}

#[test]
fn merged_and_unmerged_without_upstream() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["branch", "done"]);
    commit_on(&r, "wip", 2);
    let l = run(branch_status(r.clone())).unwrap();
    let done = find(&l, "done");
    assert_eq!((done.merged, done.unique, done.kind.as_str()), (true, 0, "local"));
    let wip = find(&l, "wip");
    assert_eq!((wip.merged, wip.unique), (false, 2));
    assert_eq!(wip.time, sh(&r, &["log", "-1", "--format=%ct", "wip"]).trim().parse::<i64>().unwrap());
}

#[test]
fn with_upstream_merged_means_merged_into_upstream() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&t.path(""), &["init", "-q", "--bare", &t.path("remote.git")]);
    sh(&r, &["remote", "add", "origin", &t.path("remote.git")]);
    commit_on(&r, "topic", 1);
    sh(&r, &["push", "-q", "-u", "origin", "topic"]);
    // 沒進 main，但已經推到上游 → 跟 git branch -d 一樣算已合併
    let l = run(branch_status(r.clone())).unwrap();
    assert!(find(&l, "topic").merged);
    sh(&r, &["checkout", "-q", "topic"]);
    sh(&r, &["commit", "-q", "--allow-empty", "-m", "只在本機"]);
    sh(&r, &["checkout", "-q", "main"]);
    let t2 = find(&run(branch_status(r.clone())).unwrap(), "topic").clone();
    assert_eq!((t2.merged, t2.unique), (false, 1));
}

#[test]
fn remote_branch_merged_into_head() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&t.path(""), &["init", "-q", "--bare", &t.path("remote.git")]);
    sh(&r, &["remote", "add", "origin", &t.path("remote.git")]);
    sh(&r, &["push", "-q", "origin", "main"]);
    sh(&r, &["branch", "side"]);
    sh(&r, &["push", "-q", "origin", "side"]);
    commit_on(&r, "ahead", 1);
    sh(&r, &["push", "-q", "origin", "ahead"]);
    sh(&r, &["fetch", "-q", "origin"]);
    let l = run(branch_status(r.clone())).unwrap();
    assert_eq!((find(&l, "origin/side").merged, find(&l, "origin/side").kind.as_str()), (true, "remote"));
    assert_eq!((find(&l, "origin/ahead").merged, find(&l, "origin/ahead").unique), (false, 1));
    assert!(l.iter().all(|b| b.name != "origin/HEAD"));
}
