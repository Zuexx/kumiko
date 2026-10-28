// undo 的整合測試：在暫存目錄建真的儲存庫。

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
    let mut j = Journal::default();
    j.seq = 7;
    save(&r, &j).unwrap();
    assert_eq!(load(&r).seq, 7);
    assert!(std::path::Path::new(&git_dir(&r).unwrap()).join("kumiko/undo.json").exists());
}

// ---------- reflog 解析與時間軸 ----------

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

#[test]
fn covered_marks_ranges_between_marks() {
    let raws = vec![raw("c", "d", 4, "commit: d"), raw("b", "c", 3, "reset: moving to c"), raw("a", "b", 2, "commit: b"), raw("0", "a", 1, "commit: a")];
    let m = |r: &Raw| Some(Mark { new: r.new.clone(), time: r.time, msg: r.msg.clone() });
    // 一個操作：之前最上面是 b，之後最上面是 c → 只涵蓋 c 那筆
    let cov = covered(&raws, &[(m(&raws[2]), m(&raws[1]))]);
    assert_eq!(cov, vec![false, true, false, false]);
    // 之前沒有 reflog（新儲存庫）→ 涵蓋到底
    let cov = covered(&raws, &[(None, m(&raws[2]))]);
    assert_eq!(cov, vec![false, false, true, true]);
    // 前後相同 → 沒涵蓋
    assert_eq!(covered(&raws, &[(m(&raws[0]), m(&raws[0]))]), vec![false; 4]);
}

#[test]
fn external_steps_group_rebase_and_track_branch() {
    // 最新在前：rebase 三筆 → 一步；之前從 main 切到 feat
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
fn external_steps_skip_covered() {
    let raws = vec![raw("a", "b", 2, "commit: b"), raw("0", "a", 1, "commit: a")];
    let steps = external_steps(&raws, &[true, false], &Head::Branch("main".into()));
    assert_eq!(steps.len(), 1);
    assert_eq!(steps[0].new, "a");
}

// ---------- 由狀態算動作 ----------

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
    // 從 feat 拖到 main：切到 main 並把 main 從 m1 移到 m2
    let before = st(on("feat"), &[("main", "m1"), ("feat", "f1")]);
    let after = st(on("main"), &[("main", "m2"), ("feat", "f1")]);
    let (b, h) = touched(&before, &after);
    assert_eq!(plan(&after, &before, &b, h, false), vec![
        Action::Reset { soft: false, sha: "m1".into() },
        Action::Switch(on("feat")),
    ]);
    // 重做：先切過去再移動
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
fn plan_other_branch_uses_update_ref() {
    let before = st(on("main"), &[("main", "m1"), ("old", "o1")]);
    let after = st(on("main"), &[("main", "m1")]);
    let (b, h) = touched(&before, &after);
    assert_eq!(plan(&after, &before, &b, h, false), vec![Action::Create { branch: "old".into(), sha: "o1".into() }]);
    let before = st(on("main"), &[("main", "m1"), ("o", "o1")]);
    let after = st(on("main"), &[("main", "m1"), ("o", "o2")]);
    let (b, h) = touched(&before, &after);
    assert_eq!(plan(&after, &before, &b, h, false), vec![Action::Update { branch: "o".into(), sha: "o1".into(), old: "o2".into() }]);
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

// ---------- 工作目錄快照 ----------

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
    // 快照不能動到真正的暫存區
    assert!(sh(&r, &["status", "--porcelain"]).contains("?? new.txt"));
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

// ---------- 記錄 Kumiko 操作、時間軸 ----------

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
    // 初始提交在 Kumiko 外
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
    let o = run(commands::merge(r.clone(), "feat".into(), "main".into(), false, false)).unwrap();
    assert!(format!("{o:?}").contains("conflict: true"));
    assert!(load(&r).entries.is_empty());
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
