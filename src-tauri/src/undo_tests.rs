use super::*;
use crate::commands::tests::{commit_file, head, init_repo, run, sh, write, Tmp};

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
    let j = Journal { seq: 7, ..Default::default() };
    save(&r, &j).unwrap();
    assert_eq!(load(&r).seq, 7);
    assert!(std::path::Path::new(&git_dir(&r).unwrap()).join("kumiko/undo.json").exists());
}

fn raw(old: &str, new: &str, time: i64, msg: &str) -> Raw {
    Raw { old: old.into(), new: new.into(), time, msg: msg.into() }
}

#[test]
fn parse_reflog_messages() {
    assert_eq!(parse("commit: 修正標題"), Ext::Commit { subject: "修正標題".into() });
    assert_eq!(parse("commit (amend): 修正"), Ext::Amend { subject: "修正".into() });
    assert_eq!(parse("commit (initial): 初始"), Ext::Initial);
    assert_eq!(parse("commit (merge): Merge branch 'x'"), Ext::Merge { source: None });
    assert_eq!(parse("checkout: moving from main to feat/a"), Ext::Checkout { from: "main".into(), to: "feat/a".into() });
    assert_eq!(parse("reset: moving to HEAD~1"), Ext::Reset { to: "HEAD~1".into() });
    assert_eq!(parse("merge feat/a: Fast-forward"), Ext::Merge { source: Some("feat/a".into()) });
    assert_eq!(parse("pull --no-rebase --no-edit: Fast-forward"), Ext::Pull);
    assert_eq!(parse("cherry-pick: 加按鈕"), Ext::CherryPick { subject: "加按鈕".into() });
    assert_eq!(parse("revert: Revert \"加按鈕\""), Ext::Revert { subject: "Revert \"加按鈕\"".into() });
    assert_eq!(parse("rebase (finish): returning to refs/heads/x"), Ext::Rebase);
    assert_eq!(parse("rebase -i (pick): x"), Ext::Rebase);
    assert_eq!(parse("pull --rebase (start): checkout abc"), Ext::Rebase);
    assert_eq!(parse("branch: whatever"), Ext::Other { msg: "branch: whatever".into() });
}

fn four_raws() -> Vec<Raw> {
    vec![raw("c", "d", 4, "commit: d"), raw("b", "c", 3, "reset: moving to c"), raw("a", "b", 2, "commit: b"), raw("0", "a", 1, "commit: a")]
}

fn mark(r: &Raw) -> Option<Mark> {
    Some(Mark { new: r.new.clone(), time: r.time, msg: r.msg.clone(), len: 0 })
}

#[test]
fn covered_range_is_after_the_before_mark_up_to_the_after_mark() {
    let raws = four_raws();
    assert_eq!(covered(&raws, &[(mark(&raws[2]), mark(&raws[1]))]), vec![false, true, false, false]);
}

#[test]
fn covered_range_without_before_mark_reaches_the_oldest_record() {
    let raws = four_raws();
    assert_eq!(covered(&raws, &[(None, mark(&raws[2]))]), vec![false, false, true, true]);
}

#[test]
fn covered_range_with_equal_marks_is_empty() {
    let raws = four_raws();
    assert_eq!(covered(&raws, &[(mark(&raws[0]), mark(&raws[0]))]), vec![false; 4]);
}

#[test]
fn locate_tells_identical_records_in_the_same_second_apart_by_reflog_length() {
    let raws = vec![raw("m", "x", 5, "checkout: moving from main to x"), raw("x", "m", 5, "checkout: moving from x to main"), raw("m", "x", 5, "checkout: moving from main to x"), raw("0", "m", 1, "commit: m")];
    let older = Mark { new: "x".into(), time: 5, msg: "checkout: moving from main to x".into(), len: 2 };
    assert_eq!(locate(&raws, &older), Some(2));
}

#[test]
fn locate_falls_back_to_newest_match_when_reflog_length_no_longer_fits() {
    let raws = four_raws();
    let pruned = Mark { len: 9, ..mark(&raws[2]).unwrap() };
    assert_eq!(locate(&raws, &pruned), Some(2));
    let shifted = Mark { len: 3, ..mark(&raws[0]).unwrap() };
    assert_eq!(locate(&raws, &shifted), Some(0));
}

#[test]
fn external_steps_group_rebase_and_track_branch() {
    let raws = vec![
        raw("r2", "r3", 9, "rebase (finish): returning to refs/heads/feat"),
        raw("r1", "r2", 9, "rebase (pick): b"),
        raw("f0", "r1", 9, "rebase (start): checkout main"),
        raw("m0", "f0", 8, "checkout: moving from main to feat"),
        raw("m-", "m0", 7, "commit: m"),
    ];
    let steps = external_steps(&raws, &[false; 5], &Head::Branch("feat".into()));
    assert_eq!(steps.len(), 3);
    assert_eq!(steps[0].kind, Ext::Rebase);
    assert_eq!((steps[0].old.as_str(), steps[0].new.as_str()), ("f0", "r3"));
    assert_eq!(steps[0].branch.as_deref(), Some("feat"));
    assert_eq!(steps[1].kind, Ext::Checkout { from: "main".into(), to: "feat".into() });
    assert_eq!(steps[2].branch.as_deref(), Some("main"));
}

#[test]
fn external_steps_keep_back_to_back_rebases_apart() {
    let raws = vec![
        raw("s2", "e2", 9, "rebase (finish): returning to refs/heads/feat"),
        raw("e1", "s2", 9, "rebase (start): checkout main"),
        raw("s1", "e1", 8, "rebase (finish): returning to refs/heads/feat"),
        raw("f0", "s1", 8, "rebase (start): checkout main"),
    ];
    let steps = external_steps(&raws, &[false; 4], &Head::Branch("feat".into()));
    let spans: Vec<(&str, &str)> = steps.iter().map(|s| (s.old.as_str(), s.new.as_str())).collect();
    assert_eq!(spans, [("e1", "e2"), ("f0", "e1")]);
}

#[test]
fn external_steps_before_checkout_from_a_sha_are_on_detached_head() {
    let sha = "a".repeat(40);
    let raws = vec![raw(&sha, "m0", 3, &format!("checkout: moving from {sha} to main")), raw("0", &sha, 2, "commit: detached work")];
    let steps = external_steps(&raws, &[false; 2], &Head::Branch("main".into()));
    assert_eq!(steps[0].branch.as_deref(), Some("main"));
    assert_eq!(steps[1].branch, None);
}

#[test]
fn external_steps_skip_covered() {
    let raws = vec![raw("a", "b", 2, "commit: b"), raw("0", "a", 1, "commit: a")];
    let steps = external_steps(&raws, &[true, false], &Head::Branch("main".into()));
    assert_eq!(steps.len(), 1);
    assert_eq!(steps[0].new, "a");
}

fn st(head: Head, br: &[(&str, &str)]) -> State {
    State { head, branches: br.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect(), stash: None, wip: None }
}
fn on(b: &str) -> Head {
    Head::Branch(b.into())
}

#[test]
fn plan_commit_undo_is_soft_reset() {
    let after = st(on("main"), &[("main", "c2")]);
    let before = st(on("main"), &[("main", "c1")]);
    let (b, h) = touched(&before, &after);
    assert_eq!((b.clone(), h), (vec!["main".to_string()], false));
    assert_eq!(plan(&after, &before, &b, h, true), vec![Action::Reset { soft: true, sha: "c1".into() }]);
}

#[test]
fn plan_drag_merge_undo_resets_then_switches_back() {
    let before = st(on("feat"), &[("main", "m1"), ("feat", "f1")]);
    let after = st(on("main"), &[("main", "m2"), ("feat", "f1")]);
    let (b, h) = touched(&before, &after);
    assert_eq!(plan(&after, &before, &b, h, false), vec![
        Action::Reset { soft: false, sha: "m1".into() },
        Action::Switch(on("feat")),
    ]);
}

#[test]
fn plan_drag_merge_redo_switches_then_moves() {
    let before = st(on("feat"), &[("main", "m1"), ("feat", "f1")]);
    let after = st(on("main"), &[("main", "m2"), ("feat", "f1")]);
    let (b, h) = touched(&before, &after);
    assert_eq!(plan(&before, &after, &b, h, false), vec![
        Action::Switch(on("main")),
        Action::Reset { soft: false, sha: "m2".into() },
    ]);
}

#[test]
fn plan_checkout_b_undo_switches_then_deletes() {
    let before = st(on("main"), &[("main", "m1")]);
    let after = st(on("x"), &[("main", "m1"), ("x", "m1")]);
    let (b, h) = touched(&before, &after);
    assert_eq!(plan(&after, &before, &b, h, false), vec![
        Action::Switch(on("main")),
        Action::Delete { branch: "x".into(), sha: "m1".into() },
    ]);
    assert_eq!(plan(&before, &after, &b, h, false), vec![
        Action::Create { branch: "x".into(), sha: "m1".into() },
        Action::Switch(on("x")),
    ]);
}

#[test]
fn plan_between_detached_heads_resets_instead_of_switching() {
    let before = st(Head::Detached("d1".into()), &[("main", "m1")]);
    let after = st(Head::Detached("d2".into()), &[("main", "m1")]);
    let (b, h) = touched(&before, &after);
    assert_eq!(plan(&after, &before, &b, h, false), vec![Action::Reset { soft: false, sha: "d1".into() }]);
}

#[test]
fn plan_other_branch_uses_update_ref() {
    let before = st(on("main"), &[("main", "m1"), ("old", "o1")]);
    let after = st(on("main"), &[("main", "m1")]);
    let (b, h) = touched(&before, &after);
    assert_eq!(plan(&after, &before, &b, h, false), vec![Action::Create { branch: "old".into(), sha: "o1".into() }]);
    let before = st(on("main"), &[("main", "m1"), ("o", "o1")]);
    let after = st(on("main"), &[("main", "m1"), ("o", "o2")]);
    let (b, h) = touched(&before, &after);
    assert_eq!(plan(&after, &before, &b, h, false), vec![Action::Update { branch: "o".into(), sha: "o1".into(), expected: "o2".into() }]);
}

#[test]
fn matches_only_checks_touched() {
    let want = st(on("main"), &[("main", "c2"), ("other", "x")]);
    let cur = st(on("main"), &[("main", "c2"), ("other", "y"), ("new", "z")]);
    assert!(matches(&cur, &want, &["main".into()], false));
    assert!(!matches(&cur, &want, &["other".into()], false));
    assert!(!matches(&st(on("feat"), &[("main", "c2")]), &want, &[], true));
}

#[test]
fn exec_runs_actions_in_real_repo() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let c1 = head(&r);
    commit_file(&r, "a.txt", "a\n", "第二筆");
    exec(&r, &[Action::Reset { soft: true, sha: c1.clone() }]).unwrap();
    assert_eq!(head(&r), c1);
    assert!(sh(&r, &["diff", "--cached", "--name-only"]).contains("a.txt"));
    exec(&r, &[Action::Create { branch: "x".into(), sha: c1.clone() }, Action::Switch(Head::Branch("x".into()))]).unwrap();
    assert_eq!(capture(&r).unwrap().head, Head::Branch("x".into()));
    exec(&r, &[Action::Switch(Head::Branch("main".into())), Action::Delete { branch: "x".into(), sha: c1 }]).unwrap();
    assert!(!capture(&r).unwrap().branches.contains_key("x"));
}

#[test]
fn snapshot_is_stable_and_sees_untracked() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let a = snapshot(&r).unwrap();
    assert_eq!(a, snapshot(&r).unwrap());
    write(&r, "new.txt", "新檔\n");
    let b = snapshot(&r).unwrap();
    assert_ne!(a.work, b.work);
    assert_eq!(a.index, b.index);
}

#[test]
fn snapshot_leaves_the_real_index_untouched() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "new.txt", "新檔\n");
    write(&r, "README.md", "改過\n");
    snapshot(&r).unwrap();
    assert_eq!(sh(&r, &["status", "--porcelain"]), " M README.md\n?? new.txt\n");
}

#[test]
fn snapshot_skips_ignored_files_and_restore_leaves_them_alone() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, ".gitignore", "*.log\n", "忽略 log");
    write(&r, "a.log", "一\n");
    let before = snapshot(&r).unwrap();
    write(&r, "a.log", "二\n");
    assert_eq!(snapshot(&r).unwrap(), before);
    write(&r, "b.log", "新\n");
    restore(&r, &before).unwrap();
    assert_eq!(std::fs::read_to_string(format!("{r}/a.log")).unwrap(), "二\n");
    assert!(std::path::Path::new(&format!("{r}/b.log")).exists());
}

#[test]
fn restore_brings_back_untracked() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "new.txt", "新檔\n");
    let before = snapshot(&r).unwrap();
    std::fs::remove_file(format!("{r}/new.txt")).unwrap();
    restore(&r, &before).unwrap();
    assert_eq!(std::fs::read_to_string(format!("{r}/new.txt")).unwrap(), "新檔\n");
    assert_eq!(snapshot(&r).unwrap(), before);
}

#[test]
fn restore_tracked_change_and_index() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "改過\n");
    write(&r, "staged.txt", "已暫存\n");
    sh(&r, &["add", "staged.txt"]);
    let before = snapshot(&r).unwrap();
    sh(&r, &["checkout", "--", "README.md"]);
    write(&r, "extra.txt", "之後才有\n");
    restore(&r, &before).unwrap();
    assert_eq!(std::fs::read_to_string(format!("{r}/README.md")).unwrap(), "改過\n");
    assert!(!std::path::Path::new(&format!("{r}/extra.txt")).exists());
    assert!(sh(&r, &["diff", "--cached", "--name-only"]).contains("staged.txt"));
    assert_eq!(snapshot(&r).unwrap(), before);
}

use crate::commands;

fn kinds(r: &str) -> Vec<(String, bool)> {
    history(r).unwrap().into_iter().map(|s| (s.kind, s.external)).collect()
}

#[test]
fn kumiko_ops_appear_as_internal_steps() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "a.txt", "a\n");
    run(commands::stage(r.clone(), vec![])).unwrap();
    run(commands::commit(r.clone(), "加 a".into(), false, false)).unwrap();
    run(commands::create_branch(r.clone(), "x".into(), None, true)).unwrap();
    run(commands::checkout(r.clone(), "main".into())).unwrap();
    run(commands::delete_branch(r.clone(), "x".into(), false)).unwrap();
    write(&r, "a.txt", "改\n");
    run(commands::discard(r.clone(), vec!["a.txt".into()], vec![])).unwrap();
    let k = kinds(&r);
    assert_eq!(&k[..5], &[
        ("discard".into(), false),
        ("deleteBranch".into(), false),
        ("checkout".into(), false),
        ("createBranch".into(), false),
        ("commit".into(), false),
    ]);
    assert_eq!(k[5], ("initial".into(), true));
    assert_eq!(k.len(), 6);
}

#[test]
fn terminal_ops_appear_as_external() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "a.txt", "a\n", "終端機提交");
    sh(&r, &["reset", "-q", "--hard", "HEAD~1"]);
    let s = history(&r).unwrap();
    assert_eq!((s[0].kind.as_str(), s[0].external), ("reset", true));
    assert_eq!((s[1].kind.as_str(), s[1].external), ("commit", true));
    assert_eq!(s[0].message.as_deref(), Some("reset: moving to HEAD~1"));
}

#[test]
fn kumiko_steps_carry_no_raw_reflog_message() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    run(commands::create_branch(r.clone(), "x".into(), None, false)).unwrap();
    let s = history(&r).unwrap();
    assert_eq!((s[0].kind.as_str(), s[0].message.as_deref()), ("createBranch", None));
}

#[test]
fn failed_op_is_not_recorded() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert!(run(commands::checkout(r.clone(), "沒有這個".into())).is_err());
    assert!(load(&r).entries.is_empty());
}

#[test]
fn merge_conflict_is_not_recorded() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    commit_file(&r, "README.md", "feat\n", "feat");
    sh(&r, &["checkout", "-q", "main"]);
    commit_file(&r, "README.md", "main\n", "main");
    let o = run(commands::merge(r.clone(), "feat".into(), "main".into(), false, false, None)).unwrap();
    assert!(format!("{o:?}").contains("conflict: true"));
    assert!(load(&r).entries.is_empty());
}

#[test]
fn delete_branches_step_lists_only_the_branches_that_were_deleted() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["branch", "a"]);
    sh(&r, &["checkout", "-q", "-b", "wip"]);
    sh(&r, &["commit", "-q", "--allow-empty", "-m", "未合併"]);
    sh(&r, &["checkout", "-q", "main"]);
    let items = vec![
        commands::BranchDeletion { name: "a".into(), force: false },
        commands::BranchDeletion { name: "wip".into(), force: false },
    ];
    run(commands::delete_branches(r.clone(), items)).unwrap();
    assert_eq!(history(&r).unwrap()[0].detail.files, vec!["a"]);
}

#[test]
fn track_returns_the_result_even_when_the_journal_cannot_be_saved() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    std::fs::write(format!("{}/kumiko", git_dir(&r).unwrap()), "擋住資料夾").unwrap();
    let out = track(&r, Kind::CreateBranch, Detail::default(), false, || {
        git(&r, &["branch", "x"])?;
        Ok(7)
    });
    assert_eq!(out, Ok(7));
    assert!(capture(&r).unwrap().branches.contains_key("x"));
}

#[test]
fn concurrent_tracks_each_keep_their_entry() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    std::thread::scope(|s| {
        for i in 0..8 {
            let r = r.as_str();
            s.spawn(move || {
                let detail = Detail { subject: Some(format!("{i}")), ..Default::default() };
                track(r, Kind::Ignore, detail, false, || Ok(())).unwrap();
            });
        }
    });
    assert_eq!(load(&r).entries.len(), 8);
}

#[test]
fn history_keeps_latest_50() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    for i in 0..55 {
        write(&r, "a.txt", &format!("{i}\n"));
        run(commands::stage(r.clone(), vec![])).unwrap();
        run(commands::commit(r.clone(), format!("第 {i} 筆"), false, false)).unwrap();
    }
    let s = history(&r).unwrap();
    assert_eq!(s.len(), LIMIT);
    assert_eq!(s[0].detail.subject.as_deref(), Some("第 54 筆"));
    assert!(load(&r).entries.len() <= LIMIT);
}

use crate::commands::tests::with_remote;

fn undo1(r: &str) -> Result<Step, String> { run(undo(r.into(), crate::undo::UndoWay::Local, None)) }
fn redo1(r: &str) -> Result<Step, String> { run(redo(r.into(), None)) }

#[test]
fn undo_redo_commit() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let c1 = head(&r);
    write(&r, "a.txt", "a\n");
    run(commands::stage(r.clone(), vec![])).unwrap();
    run(commands::commit(r.clone(), "加 a".into(), false, false)).unwrap();
    let c2 = head(&r);
    assert_eq!(undo1(&r).unwrap().kind, "commit");
    assert_eq!(head(&r), c1);
    assert!(sh(&r, &["diff", "--cached", "--name-only"]).contains("a.txt"));
    assert!(history(&r).unwrap()[0].undone);
    redo1(&r).unwrap();
    assert_eq!(head(&r), c2);
    assert!(!history(&r).unwrap()[0].undone);
}

#[test]
fn undo_redo_drag_merge_with_switch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    commit_file(&r, "f.txt", "f\n", "功能");
    let m1 = sh(&r, &["rev-parse", "main"]);
    run(commands::merge(r.clone(), "feat".into(), "main".into(), true, false, None)).unwrap();
    undo1(&r).unwrap();
    assert_eq!(sh(&r, &["rev-parse", "main"]), m1);
    assert_eq!(capture(&r).unwrap().head, Head::Branch("feat".into()));
    redo1(&r).unwrap();
    assert_ne!(sh(&r, &["rev-parse", "main"]), m1);
    assert_eq!(capture(&r).unwrap().head, Head::Branch("main".into()));
}

#[test]
fn undo_create_and_delete_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    run(commands::create_branch(r.clone(), "x".into(), None, true)).unwrap();
    undo1(&r).unwrap();
    let s = capture(&r).unwrap();
    assert_eq!(s.head, Head::Branch("main".into()));
    assert!(!s.branches.contains_key("x"));
    sh(&r, &["branch", "gone"]);
    run(commands::delete_branch(r.clone(), "gone".into(), false)).unwrap();
    undo1(&r).unwrap();
    assert!(capture(&r).unwrap().branches.contains_key("gone"));
}

#[test]
fn undo_delete_branches_is_one_step_and_restores_all() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["branch", "a"]);
    sh(&r, &["checkout", "-q", "-b", "wip"]);
    sh(&r, &["commit", "-q", "--allow-empty", "-m", "未合併"]);
    sh(&r, &["checkout", "-q", "main"]);
    let wip = sh(&r, &["rev-parse", "wip"]);
    let items = vec![
        commands::BranchDeletion { name: "a".into(), force: false },
        commands::BranchDeletion { name: "wip".into(), force: true },
    ];
    run(commands::delete_branches(r.clone(), items)).unwrap();
    let steps = history(&r).unwrap();
    assert_eq!(steps.iter().filter(|s| s.kind == "deleteBranches").count(), 1);
    assert_eq!(steps.iter().find(|s| s.kind == "deleteBranches").unwrap().detail.files, vec!["a", "wip"]);
    undo1(&r).unwrap();
    let s = capture(&r).unwrap();
    assert!(s.branches.contains_key("a"));
    assert_eq!(s.branches["wip"], wip.trim());
    redo1(&r).unwrap();
    assert!(!capture(&r).unwrap().branches.contains_key("a"));
}

#[test]
fn delete_branches_all_failed_records_nothing() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let before = history(&r).unwrap().len();
    run(commands::delete_branches(r.clone(), vec![commands::BranchDeletion { name: "main".into(), force: true }])).unwrap();
    assert_eq!(history(&r).unwrap().len(), before);
}

#[test]
fn undo_discard_restores_files() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "改過\n");
    write(&r, "new.txt", "新檔\n");
    run(commands::discard(r.clone(), vec!["README.md".into()], vec!["new.txt".into()])).unwrap();
    undo1(&r).unwrap();
    assert_eq!(std::fs::read_to_string(format!("{r}/README.md")).unwrap(), "改過\n");
    assert_eq!(std::fs::read_to_string(format!("{r}/new.txt")).unwrap(), "新檔\n");
    redo1(&r).unwrap();
    assert_eq!(std::fs::read_to_string(format!("{r}/README.md")).unwrap(), "hello\n");
    assert!(!std::path::Path::new(&format!("{r}/new.txt")).exists());
}

#[test]
fn undo_discard_blocked_after_further_edits() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "改過\n");
    run(commands::discard(r.clone(), vec!["README.md".into()], vec![])).unwrap();
    write(&r, "README.md", "又改了\n");
    let c = run(undo_check(r.clone())).unwrap();
    assert!(c.blocked.unwrap().contains("狀態又變了"));
    assert!(undo1(&r).is_err());
    assert_eq!(std::fs::read_to_string(format!("{r}/README.md")).unwrap(), "又改了\n");
}

#[test]
fn undo_stash_push_and_pop() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "改過\n");
    run(commands::stash_push(r.clone(), None)).unwrap();
    undo1(&r).unwrap();
    assert_eq!(std::fs::read_to_string(format!("{r}/README.md")).unwrap(), "改過\n");
    assert!(capture(&r).unwrap().stash.is_none());
    run(commands::stash_push(r.clone(), None)).unwrap();
    run(commands::stash_pop(r.clone(), None)).unwrap();
    undo1(&r).unwrap();
    assert_eq!(std::fs::read_to_string(format!("{r}/README.md")).unwrap(), "hello\n");
    assert!(capture(&r).unwrap().stash.is_some());
}

#[test]
fn undo_external_commit_reset_checkout() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let c1 = head(&r);
    commit_file(&r, "a.txt", "a\n", "終端機提交");
    let c2 = head(&r);
    sh(&r, &["reset", "-q", "--hard", "HEAD~1"]);
    sh(&r, &["checkout", "-q", "-b", "x"]);
    undo1(&r).unwrap();
    assert_eq!(capture(&r).unwrap().head, Head::Branch("main".into()));
    undo1(&r).unwrap();
    assert_eq!(head(&r), c2);
    undo1(&r).unwrap();
    assert_eq!(head(&r), c1);
}

#[test]
fn undo_external_rebase_as_one_step() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    commit_file(&r, "f1.txt", "1\n", "f1");
    commit_file(&r, "f2.txt", "2\n", "f2");
    let before = head(&r);
    sh(&r, &["checkout", "-q", "main"]);
    commit_file(&r, "m.txt", "m\n", "m");
    sh(&r, &["checkout", "-q", "feat"]);
    sh(&r, &["rebase", "-q", "main"]);
    assert_eq!(history(&r).unwrap()[0].kind, "rebase");
    undo1(&r).unwrap();
    assert_eq!(head(&r), before);
    assert_eq!(capture(&r).unwrap().head, Head::Branch("feat".into()));
}

#[test]
fn undo_targets_newest_even_if_external() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "a.txt", "a\n");
    run(commands::stage(r.clone(), vec![])).unwrap();
    run(commands::commit(r.clone(), "Kumiko 提交".into(), false, false)).unwrap();
    let k = head(&r);
    commit_file(&r, "b.txt", "b\n", "終端機提交");
    let s = undo1(&r).unwrap();
    assert!(s.external);
    assert_eq!(head(&r), k);
}

#[test]
fn undo_does_not_create_external_steps() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    run(commands::create_branch(r.clone(), "x".into(), None, true)).unwrap();
    write(&r, "a.txt", "a\n");
    run(commands::stage(r.clone(), vec![])).unwrap();
    run(commands::commit(r.clone(), "a".into(), false, false)).unwrap();
    undo1(&r).unwrap();
    undo1(&r).unwrap();
    redo1(&r).unwrap();
    let ext: Vec<_> = history(&r).unwrap().into_iter().filter(|s| s.external).map(|s| s.kind).collect();
    assert_eq!(ext, vec!["initial"]);
}

#[test]
fn new_op_clears_redo_and_hides_the_undone_step() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    run(commands::create_branch(r.clone(), "x".into(), None, false)).unwrap();
    let undone = undo1(&r).unwrap().id;
    run(commands::create_branch(r.clone(), "y".into(), None, false)).unwrap();
    assert!(redo1(&r).is_err());
    let h = history(&r).unwrap();
    assert!(h.iter().all(|s| !s.undone));
    assert!(h.iter().all(|s| s.id != undone));
}

#[test]
fn terminal_op_after_undo_clears_redo() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    run(commands::create_branch(r.clone(), "x".into(), None, false)).unwrap();
    undo1(&r).unwrap();
    commit_file(&r, "b.txt", "b\n", "終端機");
    assert!(redo1(&r).is_err());
}

#[test]
fn undone_steps_come_first_with_the_latest_undone_last() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    for b in ["x", "y", "z"] {
        run(commands::create_branch(r.clone(), b.into(), None, false)).unwrap();
    }
    undo1(&r).unwrap();
    undo1(&r).unwrap();
    let h: Vec<(String, bool)> = history(&r).unwrap().into_iter().take(3).map(|s| (s.detail.branch.unwrap_or_default(), s.undone)).collect();
    assert_eq!(h, [("z".into(), true), ("y".into(), true), ("x".into(), false)]);
}

#[test]
fn undo_blocked_during_merge() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    commit_file(&r, "README.md", "feat\n", "feat");
    sh(&r, &["checkout", "-q", "main"]);
    commit_file(&r, "README.md", "main\n", "main");
    let _ = crate::git::run(&r, &["merge", "feat"], None);
    let c = run(undo_check(r.clone())).unwrap();
    assert!(c.blocked.unwrap().contains("合併"));
}

#[test]
fn undo_merge_blocked_by_overlapping_change() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    commit_file(&r, "README.md", "feat\n", "feat");
    sh(&r, &["checkout", "-q", "main"]);
    run(commands::merge(r.clone(), "feat".into(), "main".into(), false, false, None)).unwrap();
    write(&r, "README.md", "合併後又改\n");
    let before = head(&r);
    assert!(undo1(&r).is_err());
    assert_eq!(head(&r), before);
    assert_eq!(std::fs::read_to_string(format!("{r}/README.md")).unwrap(), "合併後又改\n");
}

#[test]
fn pushed_commit_detected_and_revertable() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    with_remote(&t, &r);
    write(&r, "a.txt", "a\n");
    run(commands::stage(r.clone(), vec![])).unwrap();
    run(commands::commit(r.clone(), "加 a".into(), false, false)).unwrap();
    assert!(!run(undo_check(r.clone())).unwrap().pushed);
    sh(&r, &["push", "-q"]);
    let c = run(undo_check(r.clone())).unwrap();
    assert!(c.pushed && c.can_revert);
    let c2 = head(&r);
    run(undo(r.clone(), crate::undo::UndoWay::Revert, None)).unwrap();
    assert_ne!(head(&r), c2);
    assert!(!std::path::Path::new(&format!("{r}/a.txt")).exists());
    let h = history(&r).unwrap();
    assert_eq!(h[0].kind, "revert");
    assert!(!h[1].undone);
}

#[test]
fn undo_initial_commit_is_blocked() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert!(run(undo_check(r.clone())).unwrap().blocked.is_some());
}

fn read(r: &str, f: &str) -> String { std::fs::read_to_string(format!("{r}/{f}")).unwrap() }

#[test]
fn undo_pop_of_older_stash_restores_that_stash() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "older\n");
    run(commands::stash_push(r.clone(), Some("older".into()))).unwrap();
    write(&r, "README.md", "newer\n");
    run(commands::stash_push(r.clone(), Some("newer".into()))).unwrap();
    run(commands::stash_pop(r.clone(), Some("stash@{1}".into()))).unwrap();
    assert_eq!(read(&r, "README.md"), "older\n");
    undo1(&r).unwrap();
    assert_eq!(read(&r, "README.md"), "hello\n");
    let list = sh(&r, &["stash", "list", "--format=%gs"]);
    assert_eq!(list.lines().collect::<Vec<_>>(), ["On main: older", "On main: newer"]);
    assert!(sh(&r, &["stash", "show", "-p", "stash@{0}"]).contains("+older"));
    redo1(&r).unwrap();
    assert_eq!(read(&r, "README.md"), "older\n");
    let list = sh(&r, &["stash", "list", "--format=%s"]);
    assert_eq!(list.lines().count(), 1, "{list}");
    assert!(list.contains("newer"));
}

#[test]
fn undo_pop_recorded_without_sha_puts_back_the_stash_that_was_on_top() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "older\n");
    run(commands::stash_push(r.clone(), Some("older".into()))).unwrap();
    write(&r, "README.md", "newer\n");
    run(commands::stash_push(r.clone(), Some("newer".into()))).unwrap();
    run(commands::stash_pop(r.clone(), None)).unwrap();
    let mut j = load(&r);
    j.entries.last_mut().unwrap().detail.sha = None;
    save(&r, &j).unwrap();
    undo1(&r).unwrap();
    assert_eq!(read(&r, "README.md"), "hello\n");
    let list = sh(&r, &["stash", "list", "--format=%gs"]);
    assert_eq!(list.lines().collect::<Vec<_>>(), ["On main: newer", "On main: older"]);
}

#[test]
fn noop_resets_are_not_steps_and_keep_redo() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "a.txt", "a\n");
    run(commands::stage(r.clone(), vec![])).unwrap();
    run(commands::unstage(r.clone(), vec![])).unwrap();
    assert!(history(&r).unwrap().iter().all(|s| s.kind != "reset"));
    run(commands::create_branch(r.clone(), "x".into(), None, false)).unwrap();
    undo1(&r).unwrap();
    sh(&r, &["reset", "-q"]);
    redo1(&r).unwrap();
    assert!(capture(&r).unwrap().branches.contains_key("x"));
}

#[test]
fn history_does_not_write_journal() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    run(commands::create_branch(r.clone(), "x".into(), None, false)).unwrap();
    undo1(&r).unwrap();
    commit_file(&r, "b.txt", "b\n", "終端機");
    assert!(history(&r).unwrap().iter().all(|s| !s.undone));
    assert_eq!(load(&r).redo.len(), 1);
}

#[test]
fn rapid_checkouts_keep_order_and_undo() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    run(commands::create_branch(r.clone(), "x".into(), None, true)).unwrap();
    for b in ["main", "x", "main", "x", "main"] {
        run(commands::checkout(r.clone(), b.into())).unwrap();
    }
    let ids: Vec<String> = history(&r).unwrap().into_iter().filter(|s| !s.external).map(|s| s.id).collect();
    assert_eq!(ids, vec!["k6", "k5", "k4", "k3", "k2", "k1"]);
    for want in ["x", "main", "x", "main", "x"] {
        undo1(&r).unwrap();
        assert_eq!(capture(&r).unwrap().head, Head::Branch(want.into()));
    }
    redo1(&r).unwrap();
    redo1(&r).unwrap();
    assert_eq!(capture(&r).unwrap().head, Head::Branch("x".into()));
}

#[test]
fn ff_merge_of_upstream_is_not_pushed() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    with_remote(&t, &r);
    commit_file(&r, "b.txt", "b\n", "已推送");
    sh(&r, &["push", "-q"]);
    sh(&r, &["reset", "-q", "--hard", "HEAD~1"]);
    run(commands::merge(r.clone(), "origin/main".into(), "main".into(), false, false, None)).unwrap();
    let c = run(undo_check(r.clone())).unwrap();
    assert_eq!(c.step.unwrap().kind, "merge");
    assert!(!c.pushed && !c.can_revert);
}

#[test]
fn redo_commit_blocked_if_index_changed() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "a.txt", "a\n");
    write(&r, "b.txt", "b\n");
    run(commands::stage(r.clone(), vec![])).unwrap();
    run(commands::commit(r.clone(), "加 a b".into(), false, false)).unwrap();
    undo1(&r).unwrap();
    let h = head(&r);
    sh(&r, &["reset", "-q", "--", "a.txt"]);
    assert!(redo1(&r).is_err());
    assert_eq!(head(&r), h);
}

#[test]
fn stale_expected_step_is_rejected() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    run(commands::create_branch(r.clone(), "x".into(), None, false)).unwrap();
    run(commands::create_branch(r.clone(), "y".into(), None, false)).unwrap();
    let id = run(undo_check(r.clone())).unwrap().step.unwrap().id;
    run(undo(r.clone(), crate::undo::UndoWay::Local, Some(id.clone()))).unwrap();
    assert!(run(undo(r.clone(), crate::undo::UndoWay::Local, Some(id.clone()))).is_err());
    assert!(capture(&r).unwrap().branches.contains_key("x"));
    assert!(run(redo(r.clone(), Some("k1".into()))).is_err());
    assert!(!capture(&r).unwrap().branches.contains_key("y"));
    run(redo(r.clone(), Some(id))).unwrap();
}

#[test]
fn merge_conflict_switch_and_abort_are_not_external() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    commit_file(&r, "README.md", "feat\n", "feat");
    sh(&r, &["checkout", "-q", "main"]);
    commit_file(&r, "README.md", "main\n", "main");
    sh(&r, &["checkout", "-q", "feat"]);
    let top = history(&r).unwrap()[0].id.clone();
    let o = run(commands::merge(r.clone(), "feat".into(), "main".into(), false, false, None)).unwrap();
    assert!(format!("{o:?}").contains("conflict: true"));
    assert_eq!(history(&r).unwrap()[0].id, top);
    run(commands::abort_operation(r.clone())).unwrap();
    assert_eq!(history(&r).unwrap()[0].id, top);
}

#[test]
fn undo_rename_restores_upstream() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let _ = crate::commands::tests::with_remote(&t, &r);
    run(commands::rename_branch(r.clone(), "main".into(), "trunk".into(), false)).unwrap();
    undo1(&r).unwrap();
    let s = capture(&r).unwrap();
    assert_eq!(s.head, Head::Branch("main".into()));
    assert!(!s.branches.contains_key("trunk"));
    assert_eq!(sh(&r, &["rev-parse", "--abbrev-ref", "main@{u}"]).trim(), "origin/main", "上游設定跟著回來");
}

#[test]
fn redo_rename() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["branch", "side"]);
    run(commands::rename_branch(r.clone(), "side".into(), "side2".into(), false)).unwrap();
    undo1(&r).unwrap();
    assert!(capture(&r).unwrap().branches.contains_key("side"));
    redo1(&r).unwrap();
    let s = capture(&r).unwrap();
    assert!(s.branches.contains_key("side2"));
    assert!(!s.branches.contains_key("side"));
}

fn entry_of(kind: Kind, detail: Detail, state: &State) -> Source {
    Source::Entry(Box::new(Entry { id: 1, time: 0, kind, detail, before: state.clone(), after: state.clone(), marks: (None, None) }))
}

#[test]
fn english_messages_for_unundoable_stash_branch_and_unrecorded_remote_say_back() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let now = capture(&r).unwrap();
    crate::i18n::in_english_on_this_thread(|| {
        let stash_branch = entry_of(Kind::StashBranch, Detail::default(), &now);
        let blocked = check_move(&r, &stash_branch, &now, &now, Direction::Undo).unwrap().unwrap();
        assert!(blocked.contains("switch back to the original branch"), "{blocked}");

        let no_sha = Detail { remote: Some("origin".into()), branch: Some("x".into()), ..Detail::default() };
        let delete_remote = entry_of(Kind::DeleteRemote, no_sha, &now);
        let failed = apply(&r, &delete_remote, &now, &now, false, Direction::Undo).unwrap_err();
        assert!(failed.ends_with("can't be pushed back"), "{failed}");
    });
}
