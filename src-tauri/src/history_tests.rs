use super::*;
use crate::commands::tests::{commit_file, head, init_repo, run, sh, write, Tmp};

#[test]
fn parse_log_reads_plain_rename_and_binary_records() {
    let out = "\x1eaaa\0\n1\t2\tnew name.txt\0\x1ebbb\0\n0\t0\t\0old.txt\0new name.txt\0\x1eccc\0\n-\t-\told.txt\0";
    let e = parse_log(out);
    assert_eq!(e.len(), 3);
    assert_eq!((e[0].hash.as_str(), e[0].path.as_str(), e[0].orig_path.as_deref(), e[0].adds, e[0].dels), ("aaa", "new name.txt", None, Some(1), Some(2)));
    assert_eq!((e[1].path.as_str(), e[1].orig_path.as_deref(), e[1].adds), ("new name.txt", Some("old.txt"), Some(0)));
    assert_eq!((e[2].path.as_str(), e[2].adds, e[2].dels), ("old.txt", None, None));
}

#[test]
fn parse_log_keeps_commit_without_numstat() {
    let e = parse_log("\x1eaaa\0\n\x1ebbb\0\n3\t0\tx.txt\0");
    assert_eq!(e.len(), 2);
    assert_eq!((e[0].hash.as_str(), e[0].path.as_str(), e[0].adds), ("aaa", "", None));
}

fn hist(r: &str, path: &str, rev: Option<String>, limit: u32) -> FileHistory {
    run(file_history(r.into(), path.into(), rev, limit)).unwrap()
}

#[test]
fn file_history_follows_renames_newest_first() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "old.txt", "a\nb\nc\nd\ne\n", "建立");
    commit_file(&r, "other.txt", "x\n", "無關");
    commit_file(&r, "old.txt", "a\nb\nc\nd\ne\nf\n", "加一行");
    sh(&r, &["mv", "old.txt", "新 名.txt"]);
    sh(&r, &["commit", "-q", "-m", "改名"]);
    commit_file(&r, "新 名.txt", "A\nb\nc\nd\ne\nf\n", "改第一行");

    let h = hist(&r, "新 名.txt", None, 100);
    let subj: Vec<&str> = h.entries.iter().map(|e| e.commit.subject.as_str()).collect();
    assert_eq!(subj, ["改第一行", "改名", "加一行", "建立"]);
    assert!(!h.more);
    assert_eq!(h.entries[0].path, "新 名.txt");
    assert_eq!((h.entries[0].adds, h.entries[0].dels), (Some(1), Some(1)));
    assert_eq!(h.entries[1].orig_path.as_deref(), Some("old.txt"));
    assert_eq!(h.entries[1].path, "新 名.txt");
    assert_eq!(h.entries[2].path, "old.txt");
    assert_eq!(h.entries[3].adds, Some(5));
    assert!(!h.entries[0].commit.avatar.is_empty());
}

#[test]
fn file_history_starts_at_rev_and_respects_limit() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "x.txt", "1\n", "一");
    let one = head(&r);
    commit_file(&r, "x.txt", "2\n", "二");
    commit_file(&r, "x.txt", "3\n", "三");

    let h = hist(&r, "x.txt", Some(one), 100);
    assert_eq!(h.entries.len(), 1);
    assert_eq!(h.entries[0].commit.subject, "一");

    let h = hist(&r, "x.txt", None, 2);
    assert_eq!(h.entries.len(), 2);
    assert!(h.more);
}

#[test]
fn file_history_binary_has_no_counts() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    std::fs::write(std::path::Path::new(&r).join("b.bin"), [0u8, 1, 2]).unwrap();
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "二進位"]);
    let h = hist(&r, "b.bin", None, 10);
    assert_eq!(h.entries.len(), 1);
    assert_eq!((h.entries[0].adds, h.entries[0].dels), (None, None));
}

#[test]
fn file_history_in_repo_without_commits_is_empty() {
    let t = Tmp::new();
    let r = t.path("r");
    std::fs::create_dir_all(&r).unwrap();
    sh(&r, &["init", "-q", "-b", "main"]);
    write(&r, "x.txt", "1\n");
    let h = hist(&r, "x.txt", None, 10);
    assert!(h.entries.is_empty() && !h.more);
}

#[test]
fn file_history_unknown_path_is_empty() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert!(hist(&r, "nope.txt", None, 10).entries.is_empty());
}

const Z: &str = "0000000000000000000000000000000000000000";

#[test]
fn parse_blame_groups_lines_and_reads_previous() {
    let a = "a".repeat(40);
    let b = "b".repeat(40);
    let out = format!(
        "{a} 1 1 2\nauthor 小林\nauthor-mail <k@e.com>\nauthor-time 100\nsummary 初版\nfilename x.txt\n\tline one\n\
         {a} 2 2\n\tline two\n\
         {b} 3 3 1\nauthor Mira\nauthor-mail <m@e.com>\nauthor-time 200\nsummary 第二版\nprevious {a} old.txt\nfilename x.txt\n\tline three\n\
         {Z} 4 4 1\nauthor Not Committed Yet\nauthor-mail <not.committed.yet>\nauthor-time 300\nsummary Version of x.txt from x.txt\nfilename x.txt\n\t\n"
    );
    let bl = parse_blame(&out);
    let texts: Vec<&str> = bl.lines.iter().map(|l| l.text.as_str()).collect();
    assert_eq!(texts, ["line one", "line two", "line three", ""]);
    let cs: Vec<usize> = bl.lines.iter().map(|l| l.commit_index).collect();
    assert_eq!(cs, [0, 0, 1, 2]);
    assert_eq!(bl.commits.len(), 3);
    assert_eq!((bl.commits[0].author.as_str(), bl.commits[0].email.as_str(), bl.commits[0].time), ("小林", "k@e.com", 100));
    assert_eq!(bl.commits[0].prev_hash, None);
    assert_eq!(bl.commits[1].prev_hash.as_deref(), Some(a.as_str()));
    assert_eq!(bl.commits[1].prev_path.as_deref(), Some("old.txt"));
    assert!(bl.commits[2].uncommitted);
    assert!(!bl.commits[0].uncommitted);
}

#[test]
fn blame_attributes_lines_and_marks_uncommitted() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "x.txt", "a\nb\n", "初版");
    let first = head(&r);
    commit_file(&r, "x.txt", "a\nB\n", "改第二行");
    write(&r, "x.txt", "a\nB\nc\n");

    let bl = run(blame(r.clone(), "x.txt".into(), None)).unwrap();
    assert_eq!(bl.lines.len(), 3);
    let subj = |i: usize| bl.commits[bl.lines[i].commit_index].summary.clone();
    assert_eq!(subj(0), "初版");
    assert_eq!(subj(1), "改第二行");
    assert!(bl.commits[bl.lines[2].commit_index].uncommitted);
    let second = &bl.commits[bl.lines[1].commit_index];
    assert_eq!(second.prev_hash.as_deref(), Some(first.as_str()));
    assert_eq!(second.prev_path.as_deref(), Some("x.txt"));
}

#[test]
fn blame_at_rev_reads_that_version_of_the_file() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "x.txt", "a\nb\n", "初版");
    let first = head(&r);
    commit_file(&r, "x.txt", "a\nB\n", "改第二行");
    let old = run(blame(r.clone(), "x.txt".into(), Some(first))).unwrap();
    let texts: Vec<&str> = old.lines.iter().map(|l| l.text.as_str()).collect();
    assert_eq!(texts, ["a", "b"]);
}

#[test]
fn blame_rejects_binary() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    std::fs::write(std::path::Path::new(&r).join("b.bin"), [0u8, 1, 2]).unwrap();
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "二進位"]);
    assert_eq!(run(blame(r.clone(), "b.bin".into(), None)).err().unwrap(), "BLAME_BINARY");
    assert_eq!(run(blame(r.clone(), "b.bin".into(), Some(head(&r)))).err().unwrap(), "BLAME_BINARY");
}

#[test]
fn blame_file_missing_from_head_is_all_uncommitted_whether_untracked_or_staged() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "new.txt", "x\ny\n");
    write(&r, "staged.txt", "s\n");
    sh(&r, &["add", "staged.txt"]);
    for (path, lines) in [("new.txt", 2), ("staged.txt", 1)] {
        let bl = run(blame(r.clone(), path.into(), None)).unwrap();
        assert_eq!(bl.lines.len(), lines, "{path}");
        assert!(bl.lines.iter().all(|l| bl.commits[l.commit_index].uncommitted), "{path}");
    }
}

#[test]
fn commit_info_returns_full_commit() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "x.txt", "1\n", "標題\n\n內文");
    let c = run(commit_info(r.clone(), head(&r))).unwrap();
    assert_eq!((c.subject.as_str(), c.body.as_str()), ("標題", "內文"));
    assert_eq!(c.parents.len(), 1);
}
