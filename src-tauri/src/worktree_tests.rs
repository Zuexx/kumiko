use super::*;
use crate::commands::tests::{branches, init_repo, run, sh, write, Tmp};
use crate::commands::{delete_branches, BranchDeletion};

fn same(a: &str, b: &str) -> bool {
    let c = |p: &str| std::fs::canonicalize(p).map(|x| x.to_string_lossy().to_string()).unwrap_or_else(|_| p.to_string());
    c(a) == c(b)
}

fn add(r: &str, path: &str, mode: &str, branch: &str, start: Option<&str>) -> Result<(), String> {
    run(worktree_add(r.into(), WorktreeAdd { path: path.into(), mode: mode.into(), branch: branch.into(), start: start.map(String::from) }))
}

#[test]
fn list_main_only() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let l = run(worktree_list(r.clone())).unwrap();
    assert_eq!(l.len(), 1);
    assert!(l[0].is_main && same(&l[0].path, &r));
    assert_eq!((l[0].branch.as_deref(), l[0].dirty, l[0].prunable), (Some("main"), 0, false));
}

#[test]
fn list_linked_dirty_and_detached_with_main_first_from_any_worktree() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let (a, b) = (t.path("wa"), t.path("wb"));
    add(&r, &a, "new", "feat", None).unwrap();
    sh(&r, &["worktree", "add", "-q", "--detach", &b]);
    write(&a, "x.txt", "新\n");
    write(&a, "README.md", "改\n");
    let l = run(worktree_list(r.clone())).unwrap();
    assert_eq!(l.len(), 3);
    let wa = l.iter().find(|w| same(&w.path, &a)).unwrap();
    assert_eq!((wa.branch.as_deref(), wa.dirty, wa.is_main), (Some("feat"), 2, false));
    let wb = l.iter().find(|w| same(&w.path, &b)).unwrap();
    assert_eq!((wb.branch.clone(), wb.head.len()), (None, 7));
    let l2 = run(worktree_list(a.clone())).unwrap();
    assert!(l2[0].is_main && same(&l2[0].path, &r));
}

#[test]
fn missing_folder_is_prunable_and_plain_remove_clears_it() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let a = t.path("wa");
    add(&r, &a, "new", "feat", None).unwrap();
    std::fs::remove_dir_all(&a).unwrap();
    let l = run(worktree_list(r.clone())).unwrap();
    let w = l.iter().find(|w| !w.is_main).unwrap();
    assert!(w.prunable);
    assert_eq!(w.dirty, 0);
    run(worktree_remove(r.clone(), w.path.clone(), false)).unwrap();
    assert_eq!(run(worktree_list(r.clone())).unwrap().len(), 1);
}

#[test]
fn add_existing_and_new_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["branch", "old"]);
    add(&r, &t.path("w1"), "existing", "old", None).unwrap();
    assert_eq!(sh(&t.path("w1"), &["branch", "--show-current"]).trim(), "old");
    sh(&r, &["commit", "-q", "--allow-empty", "-m", "二"]);
    let first = sh(&r, &["rev-parse", "HEAD~1"]);
    add(&r, &t.path("w2"), "new", "fresh", Some("HEAD~1")).unwrap();
    assert_eq!(sh(&t.path("w2"), &["rev-parse", "HEAD"]), first);
    assert!(branches(&r).contains(&"fresh".to_string()));
}

#[test]
fn add_from_remote_creates_tracking_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = t.path("remote.git");
    sh(&t.path(""), &["init", "-q", "--bare", &remote]);
    sh(&r, &["remote", "add", "origin", &remote]);
    sh(&r, &["branch", "topic"]);
    sh(&r, &["push", "-q", "origin", "topic"]);
    sh(&r, &["branch", "-D", "topic"]);
    sh(&r, &["fetch", "-q", "origin"]);
    add(&r, &t.path("w"), "remote", "topic", Some("origin/topic")).unwrap();
    assert_eq!(sh(&t.path("w"), &["branch", "--show-current"]).trim(), "topic");
    assert_eq!(sh(&r, &["config", "branch.topic.remote"]).trim(), "origin");
}

#[test]
fn add_in_dot_worktrees_is_excluded_once() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    add(&r, &format!("{r}/.worktrees/a"), "new", "a", None).unwrap();
    add(&r, &format!("{r}/.worktrees/b"), "new", "b", None).unwrap();
    assert_eq!(sh(&r, &["status", "--porcelain"]).trim(), "");
    let ex = std::fs::read_to_string(format!("{r}/.git/info/exclude")).unwrap();
    assert_eq!(ex.lines().filter(|l| *l == "/.worktrees/").count(), 1);
}

#[test]
fn add_into_non_empty_folder_fails_and_leaves_no_new_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    std::fs::create_dir_all(t.path("w")).unwrap();
    write(&t.path("w"), "f.txt", "x");
    assert!(add(&r, &t.path("w"), "new", "x", None).is_err());
    assert!(!branches(&r).contains(&"x".to_string()), "失敗後不該留下分支");
}

#[test]
fn add_new_branch_adds_no_external_undo_step_to_main_repo() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let external = |repo: &str| -> Vec<String> { crate::undo::history(repo).unwrap().into_iter().filter(|s| s.external).map(|s| s.kind).collect() };
    let before = external(&r);
    add(&r, &t.path("w"), "new", "feat", None).unwrap();
    assert_eq!(external(&r), before);
}

#[test]
fn add_new_with_existing_name_fails_and_keeps_that_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["branch", "mine"]);
    let sha = sh(&r, &["rev-parse", "mine"]);
    assert!(add(&r, &t.path("w"), "new", "mine", None).is_err());
    assert_eq!(sh(&r, &["rev-parse", "mine"]), sha);
}

#[test]
fn remove_clean_keeps_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let a = t.path("wa");
    add(&r, &a, "new", "feat", None).unwrap();
    run(worktree_remove(r.clone(), a.clone(), false)).unwrap();
    assert!(!std::path::Path::new(&a).exists());
    assert!(branches(&r).contains(&"feat".to_string()));
}

#[test]
fn remove_dirty_needs_force() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let a = t.path("wa");
    add(&r, &a, "new", "feat", None).unwrap();
    write(&a, "x.txt", "新\n");
    assert!(run(worktree_remove(r.clone(), a.clone(), false)).is_err());
    assert!(std::path::Path::new(&a).exists());
    run(worktree_remove(r.clone(), a.clone(), true)).unwrap();
    assert!(!std::path::Path::new(&a).exists());
}

#[test]
fn changes_lists_files_and_operation() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let a = t.path("wa");
    add(&r, &a, "new", "feat", None).unwrap();
    for i in 0..12 {
        write(&a, &format!("f{i}.txt"), "x");
    }
    let c = run(worktree_changes(a.clone())).unwrap();
    assert_eq!((c.count, c.files.len(), c.operation.clone()), (12, 8, None));
    sh(&a, &["config", "user.name", "t"]);
    sh(&a, &["config", "user.email", "t@e.com"]);
    write(&a, "README.md", "feat\n");
    sh(&a, &["add", "-A"]);
    sh(&a, &["commit", "-q", "-m", "feat 改"]);
    write(&r, "README.md", "main\n");
    sh(&r, &["commit", "-q", "-am", "main 改"]);
    let _ = crate::git::run(&a, &["merge", "main"], None);
    assert_eq!(run(worktree_changes(a)).unwrap().operation.as_deref(), Some("merge"));
}

#[test]
fn branch_used_by_worktree_cannot_be_deleted() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    add(&r, &t.path("wa"), "new", "feat", None).unwrap();
    let out = run(delete_branches(r.clone(), vec![BranchDeletion { name: "feat".into(), force: true }])).unwrap();
    assert!(out[0].error.as_ref().unwrap().contains("worktree"));
    assert!(branches(&r).contains(&"feat".to_string()));
}

#[test]
fn linked_worktree_has_own_undo_journal() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let a = t.path("wa");
    add(&r, &a, "new", "feat", None).unwrap();
    let main_dir = crate::undo::git_dir(&r).unwrap();
    let wt_dir = crate::undo::git_dir(&a).unwrap();
    assert_ne!(main_dir, wt_dir);
}

#[test]
fn open_repo_names_linked_worktree_with_main_name() {
    let t = Tmp::new();
    let r = init_repo(&t.path("proj"));
    let a = format!("{r}/.worktrees/feat-x");
    add(&r, &a, "new", "feat/x", None).unwrap();
    assert_eq!(run(crate::commands::open_repo(r.clone())).unwrap().name, "proj");
    let info = run(crate::commands::open_repo(a.clone())).unwrap();
    assert_eq!(info.name, "proj · feat-x");
    assert!(same(&info.root, &a));
}

#[test]
fn dir_state_reports_missing_empty_occupied() {
    let t = Tmp::new();
    let d = t.path("d");
    assert_eq!(run(dir_state(d.clone())).unwrap(), DirState::Missing);
    std::fs::create_dir_all(&d).unwrap();
    assert_eq!(run(dir_state(d.clone())).unwrap(), DirState::Empty);
    write(&d, "f.txt", "x");
    assert_eq!(run(dir_state(d.clone())).unwrap(), DirState::Occupied);
    assert_eq!(run(dir_state(format!("{d}/f.txt"))).unwrap(), DirState::Occupied);
}

fn undo1(r: &str) -> Result<crate::undo::Step, String> { run(crate::undo::undo(r.into(), crate::undo::UndoWay::Local, None)) }
fn redo1(r: &str) -> Result<crate::undo::Step, String> { run(crate::undo::redo(r.into(), None)) }

#[test]
fn undo_create_branch_is_blocked_while_another_worktree_uses_it() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    run(crate::commands::create_branch(r.clone(), "feat".into(), None, false)).unwrap();
    add(&r, &t.path("wa"), "existing", "feat", None).unwrap();
    let c = run(crate::undo::undo_check(r.clone())).unwrap();
    assert!(c.blocked.as_deref().unwrap_or("").contains("feat"), "{:?}", c.blocked);
    assert!(undo1(&r).is_err());
    assert!(branches(&r).contains(&"feat".to_string()));
}

#[test]
fn redo_delete_branches_is_blocked_while_another_worktree_uses_it() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["branch", "feat"]);
    run(delete_branches(r.clone(), vec![BranchDeletion { name: "feat".into(), force: false }])).unwrap();
    undo1(&r).unwrap();
    add(&r, &t.path("wa"), "existing", "feat", None).unwrap();
    let e = redo1(&r).unwrap_err();
    assert!(e.contains("feat"), "{e}");
    assert!(branches(&r).contains(&"feat".to_string()));
}

#[test]
fn undo_still_works_when_the_branch_is_checked_out_here() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    run(crate::commands::create_branch(r.clone(), "x".into(), None, true)).unwrap();
    undo1(&r).unwrap();
    assert!(!branches(&r).contains(&"x".to_string()));
}

#[test]
fn open_repo_names_submodule_and_separate_git_dir_by_folder() {
    let t = Tmp::new();
    let lib = init_repo(&t.path("libsrc"));
    let sup = init_repo(&t.path("super"));
    sh(&sup, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", &lib, "modules/lib"]);
    let sub = format!("{sup}/modules/lib");
    assert_eq!(run(crate::commands::open_repo(sub)).unwrap().name, "lib");
    std::fs::create_dir_all(t.path("store")).unwrap();
    let work = t.path("store/work");
    std::fs::create_dir_all(&work).unwrap();
    sh(&work, &["init", "-q", "-b", "main", "--separate-git-dir", &t.path("store/dotgit")]);
    assert_eq!(run(crate::commands::open_repo(work)).unwrap().name, "work");
}

#[test]
fn delete_branches_detail_lists_only_deleted() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["branch", "a"]);
    let items = ["a", "main", "nope"].into_iter().map(|n| BranchDeletion { name: n.into(), force: false }).collect::<Vec<_>>();
    let out = run(delete_branches(r.clone(), items)).unwrap();
    assert_eq!(out.iter().filter(|o| o.error.is_none()).count(), 1);
    let h = run(crate::undo::undo_history(r.clone())).unwrap();
    assert_eq!(h[0].detail.files, vec!["a".to_string()]);
}
