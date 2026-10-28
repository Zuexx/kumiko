// undo 的整合測試：在暫存目錄建真的儲存庫。

use super::*;
use crate::commands::tests::{init_repo, sh, Tmp};

#[test]
fn capture_reads_head_and_branches() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["branch", "side"]);
    let s = capture(&r).unwrap();
    assert_eq!(s.head, Head::Branch("main".into()));
    assert_eq!(s.branches.len(), 2);
    assert_eq!(s.branches["side"], s.branches["main"]);
    sh(&r, &["checkout", "-q", "--detach"]);
    assert!(matches!(capture(&r).unwrap().head, Head::Detached(_)));
}

#[test]
fn journal_round_trips_in_git_dir() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert!(load(&r).entries.is_empty());
    let mut j = Journal::default();
    j.seq = 7;
    save(&r, &j).unwrap();
    assert_eq!(load(&r).seq, 7);
    assert!(std::path::Path::new(&git_dir(&r).unwrap()).join("kumiko/undo.json").exists());
}
