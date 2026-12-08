use super::*;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

static SEQ: AtomicU32 = AtomicU32::new(0);

pub(crate) struct Tmp(pub(crate) PathBuf);

fn isolate_git_config() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        let empty = std::env::temp_dir().join(format!("kumiko-test-{}-gitconfig", std::process::id()));
        std::fs::write(&empty, "").unwrap();
        // SAFETY: 會呼叫 git 的測試都先經過 Tmp::new，Once 讓其他執行緒在這裡等，設定期間沒有人讀環境變數
        unsafe {
            std::env::set_var("GIT_CONFIG_GLOBAL", &empty);
            std::env::set_var("GIT_CONFIG_NOSYSTEM", "1");
        }
    });
}

impl Tmp {
    pub(crate) fn new() -> Self {
        isolate_git_config();
        let p = std::env::temp_dir().join(format!(
            "kumiko-test-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        Tmp(p)
    }
    pub(crate) fn path(&self, sub: &str) -> String {
        self.0.join(sub).to_string_lossy().replace('\\', "/")
    }
}

impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub(crate) fn sh(repo: &str, args: &[&str]) -> String {
    git(repo, args).unwrap_or_else(|e| panic!("git {args:?} 失敗：{e}"))
}

pub(crate) fn init_repo(dir: &str) -> String {
    std::fs::create_dir_all(dir).unwrap();
    sh(dir, &["init", "-q", "-b", "main"]);
    sh(dir, &["config", "user.name", "測試"]);
    sh(dir, &["config", "user.email", "test@example.com"]);
    write(dir, "README.md", "hello\n");
    sh(dir, &["add", "-A"]);
    sh(dir, &["commit", "-q", "-m", "初始提交"]);
    dir.to_string()
}

pub(crate) fn write(repo: &str, file: &str, text: &str) {
    std::fs::write(Path::new(repo).join(file), text).unwrap();
}

pub(crate) fn branches(repo: &str) -> Vec<String> {
    sh(repo, &["branch", "--format=%(refname:short)"]).lines().map(String::from).collect()
}

pub(crate) fn run<F: std::future::Future>(f: F) -> F::Output {
    tauri::async_runtime::block_on(f)
}

#[test]
fn delete_branch_removes_merged_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["branch", "done"]);
    run(delete_branch(r.clone(), "done".into(), false)).unwrap();
    assert_eq!(branches(&r), vec!["main"]);
}

#[test]
fn delete_branch_refuses_unmerged_with_the_not_fully_merged_text_the_frontend_matches() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "wip"]);
    sh(&r, &["commit", "-q", "--allow-empty", "-m", "未合併"]);
    sh(&r, &["checkout", "-q", "main"]);
    let err = run(delete_branch(r.clone(), "wip".into(), false)).unwrap_err();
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

fn mk_branch(r: &str, name: &str, unmerged: bool) {
    if unmerged {
        sh(r, &["checkout", "-q", "-b", name]);
        sh(r, &["commit", "-q", "--allow-empty", "-m", "未合併"]);
        sh(r, &["checkout", "-q", "main"]);
    } else {
        sh(r, &["branch", name]);
    }
}

fn item(name: &str, force: bool) -> BranchDeletion {
    BranchDeletion { name: name.into(), force }
}

#[test]
fn delete_branches_mixed_reports_each_in_order_and_keeps_going() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    mk_branch(&r, "a", false);
    mk_branch(&r, "wip", true);
    mk_branch(&r, "b", false);
    let out = run(delete_branches(r.clone(), vec![item("a", false), item("wip", false), item("b", false)])).unwrap();
    assert_eq!(out.iter().map(|o| (o.name.as_str(), o.error.is_none())).collect::<Vec<_>>(), vec![("a", true), ("wip", false), ("b", true)]);
    assert!(out[1].error.as_ref().unwrap().contains("not fully merged"));
    assert_eq!(branches(&r), vec!["main", "wip"]);
}

#[test]
fn delete_branches_force_removes_unmerged() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    mk_branch(&r, "wip", true);
    let out = run(delete_branches(r.clone(), vec![item("wip", true)])).unwrap();
    assert!(out[0].error.is_none());
    assert_eq!(branches(&r), vec!["main"]);
}

#[test]
fn delete_branches_current_branch_fails_alone() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    mk_branch(&r, "a", false);
    let out = run(delete_branches(r.clone(), vec![item("main", true), item("a", false)])).unwrap();
    assert!(out[0].error.is_some());
    assert!(out[1].error.is_none());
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
    run(commit(r.clone(), "加入 a\n\n說明".into(), false, false)).unwrap();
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
pub(crate) fn commit_file(repo: &str, file: &str, text: &str, msg: &str) {
    write(repo, file, text);
    sh(repo, &["add", "-A"]);
    sh(repo, &["commit", "-q", "-m", msg]);
}

pub(crate) fn head(repo: &str) -> String {
    sh(repo, &["rev-parse", "HEAD"]).trim().to_string()
}

pub(crate) fn with_remote(t: &Tmp, r: &str) -> String {
    let remote = t.path("remote.git");
    std::fs::create_dir_all(&remote).unwrap();
    sh(&remote, &["init", "-q", "--bare", "-b", "main"]);
    sh(r, &["remote", "add", "origin", &remote]);
    sh(r, &["push", "-q", "-u", "origin", "main"]);
    remote
}

pub(crate) fn clone_of(t: &Tmp, remote: &str, dir: &str) -> String {
    let d = t.path(dir);
    sh(&t.path(""), &["clone", "-q", remote, &d]);
    sh(&d, &["config", "user.name", "別人"]);
    sh(&d, &["config", "user.email", "other@example.com"]);
    d
}

fn same_place_ignoring_symlinks_case_and_slashes(a: &str, b: &str) -> bool {
    let norm = |p: &str| {
        let real = std::fs::canonicalize(p)
            .map(|c| c.to_string_lossy().into_owned())
            .unwrap_or_else(|_| p.to_string());
        real.trim_start_matches(r"\\?\").replace('\\', "/").to_lowercase()
    };
    norm(a) == norm(b)
}

#[test]
fn open_repo_resolves_toplevel_from_subfolder() {
    let t = Tmp::new();
    let r = init_repo(&t.path("我的專案"));
    std::fs::create_dir_all(format!("{r}/a/b")).unwrap();
    let info = run(open_repo(format!("{r}/a/b"))).unwrap();
    assert_eq!(info.name, "我的專案");
    assert!(same_place_ignoring_symlinks_case_and_slashes(&info.root, &r), "{} vs {r}", info.root);
}

#[test]
fn open_repo_rejects_plain_folder() {
    let t = Tmp::new();
    let d = t.path("plain");
    std::fs::create_dir_all(&d).unwrap();
    let temp_dir_is_outside_any_repo = git(&d, &["rev-parse", "--show-toplevel"]).is_err();
    if temp_dir_is_outside_any_repo {
        assert_eq!(run(open_repo(d)).err().unwrap(), "這個資料夾不是 git 儲存庫");
    }
}

#[test]
fn log_lists_all_branches_children_before_parents() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let base = head(&r);
    sh(&r, &["checkout", "-q", "-b", "side"]);
    commit_file(&r, "s.txt", "s", "側枝");
    let side = head(&r);
    sh(&r, &["checkout", "-q", "main"]);
    commit_file(&r, "m.txt", "m", "主線\n\n內文第一行\n內文第二行\n");
    let l = run(log(r.clone(), 100, vec![])).unwrap();
    assert_eq!(l.len(), 3, "沒切過去的分支也要列出");
    let pos = |h: &str| l.iter().position(|c| c.hash == h).unwrap();
    assert!(pos(&side) < pos(&base));
    let main = l.iter().find(|c| c.subject == "主線").unwrap();
    assert!(pos(&main.hash) < pos(&base));
    assert_eq!(main.body, "內文第一行\n內文第二行");
    assert_eq!(main.parents, vec![base.clone()]);
    assert_eq!(main.author, "測試");
    assert_eq!(main.email, "test@example.com");
}

#[test]
fn log_includes_tags_on_dangling_commits() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "tmp"]);
    commit_file(&r, "x.txt", "x", "只剩標籤指著");
    sh(&r, &["tag", "keep"]);
    sh(&r, &["checkout", "-q", "main"]);
    sh(&r, &["branch", "-D", "tmp"]);
    assert!(run(log(r.clone(), 100, vec![])).unwrap().iter().any(|c| c.subject == "只剩標籤指著"));
}

#[test]
fn log_respects_limit() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    for i in 0..5 {
        commit_file(&r, "f.txt", &i.to_string(), &format!("c{i}"));
    }
    let l = run(log(r.clone(), 3, vec![])).unwrap();
    assert_eq!(l.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), vec!["c4", "c3", "c2"]);
}

#[test]
fn log_with_bigger_limit_keeps_the_same_order_for_loaded_rows() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "side"]);
    for i in 0..4 {
        commit_file(&r, "s.txt", &i.to_string(), &format!("s{i}"));
    }
    sh(&r, &["checkout", "-q", "main"]);
    for i in 0..4 {
        commit_file(&r, "m.txt", &i.to_string(), &format!("m{i}"));
    }
    let few: Vec<_> = run(log(r.clone(), 4, vec![])).unwrap().into_iter().map(|c| c.hash).collect();
    let all: Vec<_> = run(log(r.clone(), 100, vec![])).unwrap().into_iter().map(|c| c.hash).collect();
    assert_eq!(all[..4], few[..], "往下載入更多時，已載入的列不能變動");
}

#[test]
fn commit_count_matches_everything_log_can_show() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "side"]);
    commit_file(&r, "s.txt", "s", "側枝");
    sh(&r, &["checkout", "-q", "-b", "tmp"]);
    commit_file(&r, "x.txt", "x", "只剩標籤指著");
    sh(&r, &["tag", "keep"]);
    sh(&r, &["checkout", "-q", "main"]);
    sh(&r, &["branch", "-D", "tmp"]);
    sh(&r, &["checkout", "-q", "--detach"]);
    commit_file(&r, "d.txt", "d", "分離 HEAD");
    let n = run(log(r.clone(), 1000, vec![])).unwrap().len() as u32;
    assert_eq!(n, 4, "初始、側枝、只剩標籤、分離 HEAD");
    assert_eq!(run(commit_count(r.clone(), vec![])).unwrap(), Some(n));
}

#[test]
fn log_skips_hidden_branches_but_keeps_shared_commits() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    with_remote(&t, &r);
    sh(&r, &["checkout", "-q", "-b", "side"]);
    commit_file(&r, "s.txt", "s", "側枝");
    sh(&r, &["push", "-q", "origin", "side"]);
    sh(&r, &["checkout", "-q", "main"]);
    commit_file(&r, "m.txt", "m", "主線");
    let subjects = |hidden: Vec<String>| -> Vec<String> {
        run(log(r.clone(), 100, hidden)).unwrap().into_iter().map(|c| c.subject).collect()
    };
    assert!(subjects(vec!["refs/heads/side".into()]).contains(&"側枝".to_string()), "遠端的 side 還看得到");
    let hide = vec!["refs/heads/side".to_string(), "refs/remotes/origin/side".to_string()];
    let s = subjects(hide.clone());
    assert!(!s.contains(&"側枝".to_string()), "本機和遠端都藏起來就不列");
    assert!(s.contains(&"主線".to_string()) && s.len() == 2, "共同的祖先照常列出");
    assert_eq!(run(commit_count(r.clone(), hide)).unwrap(), Some(2), "總數也不算藏起來的");
}

#[test]
fn log_cannot_hide_the_current_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "m.txt", "m", "主線");
    let l = run(log(r.clone(), 100, vec!["refs/heads/main".into()])).unwrap();
    assert_eq!(l.len(), 2, "HEAD 指著的提交一定列出");
}

#[test]
fn commit_count_on_empty_repo_is_zero() {
    let t = Tmp::new();
    let r = t.path("empty");
    std::fs::create_dir_all(&r).unwrap();
    sh(&r, &["init", "-q"]);
    assert_eq!(run(commit_count(r.clone(), vec![])).unwrap(), Some(0));
}

#[test]
fn log_on_empty_repo_is_empty() {
    let t = Tmp::new();
    let r = t.path("empty");
    std::fs::create_dir_all(&r).unwrap();
    sh(&r, &["init", "-q"]);
    assert!(run(log(r.clone(), 10, vec![])).unwrap().is_empty());
}

#[test]
fn avatar_url_handles_github_noreply_and_gravatar_ignoring_case_and_spaces() {
    assert_eq!(avatar_url("123+someone@users.noreply.github.com"), "https://avatars.githubusercontent.com/u/123?s=64");
    assert_eq!(avatar_url("someone@users.noreply.github.com"), "https://github.com/someone.png?size=64");
    assert_eq!(avatar_url("dependabot[bot]@users.noreply.github.com"), "https://github.com/dependabot.png?size=64");
    let md5_of_test_at_example_com = "55502f40dc8b7c769880b10874abc9d0";
    assert_eq!(avatar_url(" Test@Example.com "), format!("https://www.gravatar.com/avatar/{md5_of_test_at_example_com}?s=64&d=404"));
}

#[test]
fn refs_reports_upstream_ahead_behind_tags_and_head() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = with_remote(&t, &r);
    let other = clone_of(&t, &remote, "other");
    commit_file(&other, "o.txt", "o", "別人的提交");
    sh(&other, &["push", "-q"]);
    commit_file(&r, "l.txt", "l", "我的提交");
    sh(&r, &["fetch", "-q"]);
    sh(&r, &["tag", "v1.0", "HEAD~1"]);
    sh(&r, &["tag", "-a", "v1.1", "-m", "附註標籤"]);

    let x = run(refs(r.clone())).unwrap();
    assert_eq!(x.head_branch.as_deref(), Some("main"));
    assert_eq!(x.head_hash.as_deref(), Some(head(&r).as_str()));
    assert_eq!(x.remotes, vec!["origin"]);
    let main = x.refs.iter().find(|f| f.kind == RefKind::Local && f.name == "main").unwrap();
    assert_eq!(main.upstream.as_deref(), Some("origin/main"));
    assert_eq!((main.ahead, main.behind, main.gone), (1, 1, false));
    let rm: Vec<_> = x.refs.iter().filter(|f| f.kind == RefKind::Remote).collect();
    assert_eq!(rm.len(), 1, "origin/HEAD 要略過");
    assert_eq!((rm[0].name.as_str(), rm[0].remote.as_deref()), ("origin/main", Some("origin")));
    let v11 = x.refs.iter().find(|f| f.kind == RefKind::Tag && f.name == "v1.1").unwrap();
    assert_eq!(v11.hash, head(&r), "附註標籤要解到提交");
    let v10 = x.refs.iter().find(|f| f.kind == RefKind::Tag && f.name == "v1.0").unwrap();
    assert_eq!(v10.hash, sh(&r, &["rev-parse", "HEAD~1"]).trim());
}

#[test]
fn refs_marks_branch_whose_upstream_is_gone() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    with_remote(&t, &r);
    sh(&r, &["checkout", "-q", "-b", "topic"]);
    sh(&r, &["push", "-q", "-u", "origin", "topic"]);
    sh(&r, &["push", "-q", "origin", "--delete", "topic"]);
    sh(&r, &["fetch", "-q", "--prune"]);
    let x = run(refs(r.clone())).unwrap();
    let topic = x.refs.iter().find(|f| f.name == "topic").unwrap();
    assert!(topic.gone);
    assert_eq!(topic.upstream, None);
    let main = x.refs.iter().find(|f| f.name == "main").unwrap();
    assert!(!main.gone);
}

#[test]
fn refs_without_upstream_is_not_gone() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let x = run(refs(r.clone())).unwrap();
    let main = &x.refs[0];
    assert_eq!((main.upstream.as_deref(), main.gone), (None, false));
}

#[test]
fn refs_lists_stashes_newest_first() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "1");
    sh(&r, &["stash", "push", "-q", "-m", "第一個"]);
    write(&r, "README.md", "2");
    sh(&r, &["stash", "push", "-q", "-m", "第二個"]);
    let x = run(refs(r.clone())).unwrap();
    assert_eq!(x.stashes.len(), 2);
    assert_eq!(x.stashes[0].name, "stash@{0}");
    assert!(x.stashes[0].message.contains("第二個"));
    assert_eq!(x.stashes[1].name, "stash@{1}");
    assert_eq!(x.stashes[0].base.as_deref(), Some(sh(&r, &["rev-parse", "HEAD"]).trim()));
}

#[test]
fn refs_on_detached_head_has_hash_but_no_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "--detach"]);
    let x = run(refs(r.clone())).unwrap();
    assert_eq!(x.head_branch, None);
    assert_eq!(x.head_hash.as_deref(), Some(head(&r).as_str()));
}

#[test]
fn status_reports_staged_rename_with_original_path_and_dot_for_the_unchanged_side() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["mv", "README.md", "讀我.md"]);
    let s = run(status(r.clone())).unwrap();
    assert_eq!(s.entries.len(), 1);
    let e = &s.entries[0];
    assert_eq!((e.path.as_str(), e.orig_path.as_deref(), e.index, e.worktree), ("讀我.md", Some("README.md"), 'R', '.'));
}

#[test]
fn status_handles_paths_with_spaces() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "a b.txt", "1", "有空白");
    write(&r, "a b.txt", "2");
    let s = run(status(r.clone())).unwrap();
    assert_eq!(s.entries[0].path, "a b.txt");
}

#[test]
fn status_reports_merge_conflict_and_operation() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "other"]);
    commit_file(&r, "README.md", "other\n", "另一邊");
    sh(&r, &["checkout", "-q", "main"]);
    commit_file(&r, "README.md", "main\n", "這一邊");
    assert!(git(&r, &["merge", "other"]).is_err());
    let s = run(status(r.clone())).unwrap();
    assert_eq!(s.operation.as_deref(), Some("merge"));
    let e = s.entries.iter().find(|e| e.path == "README.md").unwrap();
    assert!(e.conflicted);
}

#[test]
fn status_reports_ahead_behind_against_upstream() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    with_remote(&t, &r);
    commit_file(&r, "a.txt", "a", "a");
    commit_file(&r, "b.txt", "b", "b");
    let s = run(status(r.clone())).unwrap();
    assert_eq!((s.upstream.as_deref(), s.ahead, s.behind, s.operation), (Some("origin/main"), 2, 0, None));
}

#[test]
fn commit_files_lists_added_modified_deleted_renamed() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "gone.txt", "bye\n", "準備");
    commit_file(&r, "keep.txt", "內容長一點才認得出是改名\n第二行\n第三行\n", "準備改名");
    write(&r, "README.md", "changed\n");
    write(&r, "new.txt", "new\n");
    std::fs::remove_file(format!("{r}/gone.txt")).unwrap();
    std::fs::create_dir_all(format!("{r}/dir")).unwrap();
    sh(&r, &["mv", "keep.txt", "dir/kept.txt"]);
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "混合"]);
    let mut f = run(commit_files(r.clone(), head(&r))).unwrap();
    f.sort_by(|a, b| a.path.cmp(&b.path));
    let got: Vec<(char, &str, Option<&str>)> = f.iter().map(|x| (x.status, x.path.as_str(), x.orig_path.as_deref())).collect();
    assert_eq!(got, vec![
        ('M', "README.md", None),
        ('R', "dir/kept.txt", Some("keep.txt")),
        ('D', "gone.txt", None),
        ('A', "new.txt", None),
    ]);
}

#[test]
fn commit_files_of_root_commit_are_all_added() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let f = run(commit_files(r.clone(), head(&r))).unwrap();
    assert_eq!(f.len(), 1);
    assert_eq!((f[0].status, f[0].path.as_str()), ('A', "README.md"));
}

#[test]
fn diff_unstaged_and_staged_show_their_own_changes() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "staged\n");
    sh(&r, &["add", "README.md"]);
    write(&r, "README.md", "worktree\n");
    let st = run(diff(r.clone(), "staged".into(), "README.md".into(), None, None, None)).unwrap();
    assert!(st.text.contains("+staged") && st.text.contains("-hello"), "{}", st.text);
    let un = run(diff(r.clone(), "unstaged".into(), "README.md".into(), None, None, None)).unwrap();
    assert!(un.text.contains("-staged") && un.text.contains("+worktree"), "{}", un.text);
}

#[test]
fn diff_staged_rename_includes_both_paths() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["mv", "README.md", "讀我.md"]);
    let d = run(diff(r.clone(), "staged".into(), "讀我.md".into(), Some("README.md".into()), None, None)).unwrap();
    assert!(d.text.contains("rename from README.md"), "{}", d.text);
}

#[test]
fn diff_untracked_is_synthesized_as_all_added_with_the_full_header_partial_staging_needs() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "新.txt", "一\n二\n");
    let d = run(diff(r.clone(), "untracked".into(), "新.txt".into(), None, None, None)).unwrap();
    assert_eq!(d.text, "diff --git a/新.txt b/新.txt\nnew file mode 100644\n--- /dev/null\n+++ b/新.txt\n@@ -0,0 +1,2 @@\n+一\n+二\n");
    assert!(!d.binary);
}

#[test]
fn diff_untracked_marks_missing_final_newline() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "n.txt", "a\nb");
    let d = run(diff(r.clone(), "untracked".into(), "n.txt".into(), None, None, None)).unwrap();
    assert!(d.text.ends_with("+a\n+b\n\\ No newline at end of file\n"), "{}", d.text);
}

#[test]
fn intent_to_add_then_partial_patch_stages_some_lines_of_new_file() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "new.txt", "a\nb\nc\n");
    run(intent_to_add(r.clone(), vec!["new.txt".into()])).unwrap();
    let patch_selecting_only_b_from_the_untracked_diff = "diff --git a/new.txt b/new.txt\nnew file mode 100644\n--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1,1 @@\n+b\n";
    run(apply_patch(r.clone(), patch_selecting_only_b_from_the_untracked_diff.into(), true, false)).unwrap();
    assert_eq!(sh(&r, &["show", ":new.txt"]), "b\n");
    let s = run(status(r.clone())).unwrap();
    let e = s.entries.iter().find(|e| e.path == "new.txt").unwrap();
    assert_eq!((e.index, e.worktree, e.untracked), ('A', 'M', false));
}

#[test]
fn intent_to_add_shows_file_as_unstaged_addition() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "new.txt", "a\n");
    run(intent_to_add(r.clone(), vec!["new.txt".into()])).unwrap();
    let e = run(status(r.clone())).unwrap().entries.into_iter().find(|e| e.path == "new.txt").unwrap();
    assert_eq!((e.index, e.worktree, e.untracked), ('.', 'A', false));
    let d = run(diff(r.clone(), "unstaged".into(), "new.txt".into(), None, None, None)).unwrap();
    assert!(d.text.contains("+a"), "{}", d.text);
}

#[test]
fn diff_untracked_binary_is_flagged() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    std::fs::write(format!("{r}/b.bin"), [0u8, 1, 2, 3]).unwrap();
    let d = run(diff(r.clone(), "untracked".into(), "b.bin".into(), None, None, None)).unwrap();
    assert!(d.binary);
    assert!(d.text.is_empty());
}

#[test]
fn diff_commit_compares_with_first_parent_and_handles_root() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let root = head(&r);
    commit_file(&r, "README.md", "second\n", "第二");
    let d = run(diff(r.clone(), "commit".into(), "README.md".into(), None, Some(head(&r)), None)).unwrap();
    assert!(d.text.contains("-hello") && d.text.contains("+second"), "{}", d.text);
    let d0 = run(diff(r.clone(), "commit".into(), "README.md".into(), None, Some(root), None)).unwrap();
    assert!(d0.text.contains("+hello"), "{}", d0.text);
}

#[test]
fn diff_committed_binary_is_flagged() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    std::fs::write(format!("{r}/b.bin"), [0u8, 1, 2, 3]).unwrap();
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "二進位"]);
    let d = run(diff(r.clone(), "commit".into(), "b.bin".into(), None, Some(head(&r)), None)).unwrap();
    assert!(d.binary);
}

#[test]
fn diff_rejects_unknown_mode_and_missing_hash() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert!(run(diff(r.clone(), "nope".into(), "README.md".into(), None, None, None)).err().unwrap().contains("nope"));
    assert_eq!(run(diff(r.clone(), "commit".into(), "README.md".into(), None, None, None)).err().unwrap(), "缺少提交編號");
}

#[test]
fn finish_diff_truncates_on_char_boundary() {
    let three_bytes_each_over_the_limit = "中".repeat(DIFF_LIMIT / 3 + 10);
    let d = finish_diff(three_bytes_each_over_the_limit);
    assert!(d.truncated);
    assert!(d.text.len() <= DIFF_LIMIT);
    assert!(d.text.chars().all(|c| c == '中'));
    let small = finish_diff("+a\n".into());
    assert!(!small.truncated && !small.binary);
}

#[test]
fn stage_selected_paths_only() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "a.txt", "a\n");
    write(&r, "b.txt", "b\n");
    run(stage(r.clone(), vec!["a.txt".into()])).unwrap();
    let s = run(status(r.clone())).unwrap();
    assert_eq!(s.entries.iter().find(|e| e.path == "a.txt").unwrap().index, 'A');
    assert!(s.entries.iter().find(|e| e.path == "b.txt").unwrap().untracked);
}

#[test]
fn unstage_selected_paths_keeps_worktree_changes() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "x\n");
    write(&r, "a.txt", "a\n");
    run(stage(r.clone(), vec![])).unwrap();
    run(unstage(r.clone(), vec!["README.md".into()])).unwrap();
    let s = run(status(r.clone())).unwrap();
    let readme = s.entries.iter().find(|e| e.path == "README.md").unwrap();
    assert_eq!((readme.index, readme.worktree), ('.', 'M'));
    assert_eq!(s.entries.iter().find(|e| e.path == "a.txt").unwrap().index, 'A');
    run(unstage(r.clone(), vec![])).unwrap();
    assert!(run(status(r.clone())).unwrap().entries.iter().all(|e| e.index == '.'));
}

#[test]
fn unstage_works_before_first_commit() {
    let t = Tmp::new();
    let r = t.path("fresh");
    std::fs::create_dir_all(&r).unwrap();
    sh(&r, &["init", "-q"]);
    write(&r, "a.txt", "a\n");
    write(&r, "b.txt", "b\n");
    run(stage(r.clone(), vec![])).unwrap();
    run(unstage(r.clone(), vec!["a.txt".into()])).unwrap();
    let s = run(status(r.clone())).unwrap();
    assert!(s.entries.iter().find(|e| e.path == "a.txt").unwrap().untracked);
    assert!(!s.entries.iter().find(|e| e.path == "b.txt").unwrap().untracked);
    run(unstage(r.clone(), vec![])).unwrap();
    assert!(run(status(r.clone())).unwrap().entries.iter().all(|e| e.untracked));
}

#[test]
fn discard_restores_tracked_and_deletes_untracked() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "changed\n");
    write(&r, "junk.txt", "x\n");
    write(&r, "keep.txt", "x\n");
    run(discard(r.clone(), vec!["README.md".into()], vec!["junk.txt".into()])).unwrap();
    assert_eq!(std::fs::read_to_string(format!("{r}/README.md")).unwrap().replace("\r\n", "\n"), "hello\n");
    assert!(!Path::new(&format!("{r}/junk.txt")).exists());
    let s = run(status(r.clone())).unwrap();
    assert_eq!(s.entries.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(), vec!["keep.txt"], "沒選的不能動");
}

#[test]
fn commit_amend_replaces_last_commit() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "a.txt", "a", "打錯字");
    run(commit(r.clone(), "改好的訊息".into(), true, false)).unwrap();
    assert_eq!(sh(&r, &["rev-list", "--count", "HEAD"]).trim(), "2");
    assert_eq!(sh(&r, &["log", "-1", "--format=%s"]).trim(), "改好的訊息");
}

#[test]
fn commit_with_nothing_staged_fails() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert!(run(commit(r.clone(), "空的".into(), false, false)).is_err());
}

#[test]
fn checkout_switches_branch_and_detaches_on_hash() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let first = head(&r);
    sh(&r, &["branch", "other"]);
    run(checkout(r.clone(), "other".into())).unwrap();
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "other");
    commit_file(&r, "x.txt", "x", "x");
    run(checkout(r.clone(), first.clone())).unwrap();
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "");
    assert_eq!(head(&r), first);
}

#[test]
fn checkout_remote_creates_tracking_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = with_remote(&t, &r);
    let other = clone_of(&t, &remote, "other");
    sh(&other, &["checkout", "-q", "-b", "feature/遠端"]);
    commit_file(&other, "f.txt", "f", "遠端功能");
    sh(&other, &["push", "-q", "-u", "origin", "feature/遠端"]);
    sh(&r, &["fetch", "-q"]);
    run(checkout_remote(r.clone(), "origin/feature/遠端".into())).unwrap();
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "feature/遠端");
    assert_eq!(sh(&r, &["rev-parse", "--abbrev-ref", "@{u}"]).trim(), "origin/feature/遠端");
}

#[test]
fn create_branch_without_checkout_at_start_point() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let first = head(&r);
    commit_file(&r, "x.txt", "x", "x");
    run(create_branch(r.clone(), "old".into(), Some(first.clone()), false)).unwrap();
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "main");
    assert_eq!(sh(&r, &["rev-parse", "old"]).trim(), first);
}

#[test]
fn fetch_prunes_deleted_remote_branches() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = with_remote(&t, &r);
    sh(&r, &["push", "-q", "origin", "main:temp"]);
    sh(&r, &["fetch", "-q"]);
    assert!(sh(&r, &["branch", "-r"]).contains("origin/temp"));
    sh(&remote, &["branch", "-D", "temp"]);
    run(fetch(r.clone())).unwrap();
    assert!(!sh(&r, &["branch", "-r"]).contains("origin/temp"));
}

#[test]
fn auto_fetch_brings_new_remote_commits_without_touching_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = with_remote(&t, &r);
    let other = clone_of(&t, &remote, "other");
    commit_file(&other, "o1.txt", "o", "別人一");
    sh(&other, &["push", "-q"]);
    let before = head(&r);
    run(auto_fetch(r.clone())).unwrap();
    assert_eq!(head(&r), before);
    assert_eq!(sh(&r, &["rev-list", "--count", "main..origin/main"]).trim(), "1");
}

#[test]
fn auto_fetch_reports_unreachable_remote() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", &t.path("nope.git")]);
    assert!(run(auto_fetch(r.clone())).is_err());
}

#[test]
fn pull_fast_forwards_and_merges_when_diverged_even_with_pull_rebase_set() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = with_remote(&t, &r);
    let other = clone_of(&t, &remote, "other");
    commit_file(&other, "o1.txt", "o", "別人一");
    sh(&other, &["push", "-q"]);
    run(pull(r.clone())).unwrap();
    assert_eq!(head(&r), head(&other), "可以快轉就快轉");

    commit_file(&other, "o2.txt", "o", "別人二");
    sh(&other, &["push", "-q"]);
    commit_file(&r, "mine.txt", "m", "我的");
    sh(&r, &["config", "pull.rebase", "true"]);
    run(pull(r.clone())).unwrap();
    assert_eq!(sh(&r, &["log", "-1", "--format=%P"]).split_whitespace().count(), 2, "分岔時產生合併提交");
}

#[test]
fn push_sets_upstream_on_first_push() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = with_remote(&t, &r);
    sh(&r, &["checkout", "-q", "-b", "new-branch"]);
    commit_file(&r, "n.txt", "n", "新分支");
    run(push(r.clone())).unwrap();
    assert_eq!(sh(&r, &["rev-parse", "--abbrev-ref", "@{u}"]).trim(), "origin/new-branch");
    assert_eq!(sh(&remote, &["rev-parse", "new-branch"]).trim(), head(&r));
    commit_file(&r, "n2.txt", "n", "再一筆");
    run(push(r.clone())).unwrap();
    assert_eq!(sh(&remote, &["rev-parse", "new-branch"]).trim(), head(&r));
}

#[test]
fn push_reports_missing_remote_and_detached_head() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert_eq!(run(push(r.clone())).err().unwrap(), "這個儲存庫沒有設定遠端");
    sh(&r, &["checkout", "-q", "--detach"]);
    assert_eq!(run(push(r.clone())).err().unwrap(), "目前不在任何分支上，無法推送");
}

#[test]
fn push_rejected_returns_git_error() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = with_remote(&t, &r);
    let other = clone_of(&t, &remote, "other");
    commit_file(&other, "o.txt", "o", "別人先推");
    sh(&other, &["push", "-q"]);
    commit_file(&r, "m.txt", "m", "我的");
    let err = run(push(r.clone())).err().unwrap();
    assert!(err.contains("rejected"), "{err}");
}

#[test]
fn stash_push_includes_untracked_and_pop_by_name() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "first.txt", "1");
    run(stash_push(r.clone(), Some("第一個".into()))).unwrap();
    write(&r, "second.txt", "2");
    run(stash_push(r.clone(), None)).unwrap();
    assert!(run(status(r.clone())).unwrap().entries.is_empty(), "未追蹤的檔案也要收進去");
    run(stash_pop(r.clone(), Some("stash@{1}".into()))).unwrap();
    let s = run(status(r.clone())).unwrap();
    assert_eq!(s.entries.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(), vec!["first.txt"]);
    let left = run(refs(r.clone())).unwrap().stashes;
    assert_eq!(left.len(), 1);
    assert!(!left[0].message.contains("第一個"));
}

const PART_PATCH: &str = "--- a/README.md\n+++ b/README.md\n@@ -1,1 +1,2 @@\n hello\n+one\n";

#[test]
fn apply_patch_to_index_stages_only_the_patch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "hello\none\ntwo\n");
    run(apply_patch(r.clone(), PART_PATCH.into(), true, false)).unwrap();
    assert_eq!(sh(&r, &["show", ":README.md"]).replace("\r\n", "\n"), "hello\none\n");
    assert_eq!(std::fs::read_to_string(format!("{r}/README.md")).unwrap(), "hello\none\ntwo\n");
}

#[test]
fn apply_patch_reverse_on_index_unstages() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "hello\none\n");
    sh(&r, &["add", "README.md"]);
    run(apply_patch(r.clone(), PART_PATCH.into(), true, true)).unwrap();
    assert_eq!(sh(&r, &["show", ":README.md"]).replace("\r\n", "\n"), "hello\n");
}

#[test]
fn apply_patch_reverse_on_worktree_discards() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "hello\none\n");
    run(apply_patch(r.clone(), PART_PATCH.into(), false, true)).unwrap();
    assert_eq!(std::fs::read_to_string(format!("{r}/README.md")).unwrap().replace("\r\n", "\n"), "hello\n");
}

#[test]
fn apply_patch_tolerates_wrong_hunk_counts_and_reports_conflicts() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "hello\none\n");
    run(apply_patch(r.clone(), PART_PATCH.replace("-1,1 +1,2", "-1,9 +1,9"), true, false)).unwrap();
    assert!(run(apply_patch(r.clone(), PART_PATCH.replace(" hello", " nope"), true, false)).is_err());
}

fn stopped_at_merge_conflict_on_f_txt(dir: &str) -> String {
    let r = init_repo(dir);
    write(&r, "f.txt", "a\nbase\nz\n");
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "base"]);
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    write(&r, "f.txt", "a\ntheirs\nz\n");
    sh(&r, &["commit", "-q", "-am", "feat"]);
    sh(&r, &["checkout", "-q", "main"]);
    write(&r, "f.txt", "a\nours\nz\n");
    sh(&r, &["commit", "-q", "-am", "main"]);
    assert!(git(&r, &["merge", "feat"]).is_err());
    r
}

fn read(repo: &str, file: &str) -> String {
    std::fs::read_to_string(Path::new(repo).join(file)).unwrap()
}

fn conflicted(repo: &str) -> Vec<String> {
    sh(repo, &["diff", "--name-only", "--diff-filter=U"]).lines().map(String::from).collect()
}

#[test]
fn conflict_file_returns_marked_text_and_sides() {
    let t = Tmp::new();
    let r = stopped_at_merge_conflict_on_f_txt(&t.path("r"));
    let c = run(conflict_file(r.clone(), "f.txt".into())).unwrap();
    let text = c.text.unwrap();
    assert!(text.contains("<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> feat\n"), "{text}");
    assert!(c.ours && c.theirs && !c.binary);
}

#[test]
fn conflict_file_reports_deleted_side_and_taking_it_removes_the_file() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "f.txt", "a\n");
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "base"]);
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    sh(&r, &["rm", "-q", "f.txt"]);
    sh(&r, &["commit", "-q", "-m", "刪掉"]);
    sh(&r, &["checkout", "-q", "main"]);
    write(&r, "f.txt", "b\n");
    sh(&r, &["commit", "-q", "-am", "改"]);
    assert!(git(&r, &["merge", "feat"]).is_err());
    let c = run(conflict_file(r.clone(), "f.txt".into())).unwrap();
    assert!(c.ours && !c.theirs);
    run(resolve_side(r.clone(), "f.txt".into(), "theirs".into())).unwrap();
    assert!(conflicted(&r).is_empty());
    assert!(!Path::new(&r).join("f.txt").exists());
}

#[test]
fn resolve_conflict_writes_content_and_marks_resolved() {
    let t = Tmp::new();
    let r = stopped_at_merge_conflict_on_f_txt(&t.path("r"));
    run(resolve_conflict(r.clone(), "f.txt".into(), "a\nours\ntheirs\nz\n".into())).unwrap();
    assert_eq!(read(&r, "f.txt"), "a\nours\ntheirs\nz\n");
    assert!(conflicted(&r).is_empty());
    assert_eq!(sh(&r, &["diff", "--cached", "--name-only"]).trim(), "f.txt");
}

#[test]
fn resolve_side_takes_whole_file_from_one_side() {
    let t = Tmp::new();
    let r = stopped_at_merge_conflict_on_f_txt(&t.path("r"));
    run(resolve_side(r.clone(), "f.txt".into(), "theirs".into())).unwrap();
    assert_eq!(read(&r, "f.txt"), "a\ntheirs\nz\n");
    assert!(conflicted(&r).is_empty());
    assert!(run(resolve_side(r.clone(), "f.txt".into(), "x".into())).is_err());
}

#[test]
fn abort_operation_aborts_merge() {
    let t = Tmp::new();
    let r = stopped_at_merge_conflict_on_f_txt(&t.path("r"));
    run(abort_operation(r.clone())).unwrap();
    assert_eq!(read(&r, "f.txt"), "a\nours\nz\n");
    assert!(git(&r, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).is_err());
    assert!(run(abort_operation(r.clone())).is_err(), "沒有進行中的操作要回報錯誤");
}

#[test]
fn continue_operation_finishes_merge_with_default_message() {
    let t = Tmp::new();
    let r = stopped_at_merge_conflict_on_f_txt(&t.path("r"));
    run(resolve_side(r.clone(), "f.txt".into(), "ours".into())).unwrap();
    run(continue_operation(r.clone())).unwrap();
    assert_eq!(sh(&r, &["rev-list", "--parents", "-n1", "HEAD"]).split_whitespace().count(), 3);
    assert!(sh(&r, &["log", "-1", "--format=%s"]).contains("feat"));
}

#[test]
fn continue_operation_continues_rebase_without_editor() {
    let t = Tmp::new();
    let r = stopped_at_merge_conflict_on_f_txt(&t.path("r"));
    sh(&r, &["merge", "--abort"]);
    sh(&r, &["checkout", "-q", "feat"]);
    assert!(git(&r, &["rebase", "main"]).is_err());
    run(resolve_conflict(r.clone(), "f.txt".into(), "a\nboth\nz\n".into())).unwrap();
    run(continue_operation(r.clone())).unwrap();
    let gitdir = sh(&r, &["rev-parse", "--absolute-git-dir"]);
    assert!(!Path::new(gitdir.trim()).join("rebase-merge").exists());
    assert_eq!(sh(&r, &["log", "-1", "--format=%s"]).trim(), "feat");
    assert_eq!(read(&r, "f.txt"), "a\nboth\nz\n");
}

#[test]
fn status_lists_resolved_files_during_merge() {
    let t = Tmp::new();
    let r = stopped_at_merge_conflict_on_f_txt(&t.path("r"));
    assert!(run(status(r.clone())).unwrap().resolved.is_empty());
    run(resolve_side(r.clone(), "f.txt".into(), "ours".into())).unwrap();
    assert_eq!(run(status(r.clone())).unwrap().resolved, vec!["f.txt"]);
}

#[test]
fn unresolve_restores_conflict_markers() {
    let t = Tmp::new();
    let r = stopped_at_merge_conflict_on_f_txt(&t.path("r"));
    run(resolve_conflict(r.clone(), "f.txt".into(), "壞掉的內容\n".into())).unwrap();
    run(unresolve(r.clone(), vec!["f.txt".into()])).unwrap();
    assert_eq!(conflicted(&r), vec!["f.txt"]);
    let text = read(&r, "f.txt");
    assert!(text.contains("ours\n=======\ntheirs\n"), "{text}");
    assert!(run(status(r.clone())).unwrap().resolved.is_empty());
}

#[test]
fn unresolve_restores_delete_conflict_and_file() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "f.txt", "a\n");
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "base"]);
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    sh(&r, &["rm", "-q", "f.txt"]);
    sh(&r, &["commit", "-q", "-m", "刪掉"]);
    sh(&r, &["checkout", "-q", "main"]);
    write(&r, "f.txt", "b\n");
    sh(&r, &["commit", "-q", "-am", "改"]);
    assert!(git(&r, &["merge", "feat"]).is_err());
    run(resolve_side(r.clone(), "f.txt".into(), "theirs".into())).unwrap();
    run(unresolve(r.clone(), vec!["f.txt".into()])).unwrap();
    assert_eq!(conflicted(&r), vec!["f.txt"]);
    assert_eq!(read(&r, "f.txt"), "b\n");
}

#[test]
fn unresolve_rejects_file_without_conflict_history() {
    let t = Tmp::new();
    let r = stopped_at_merge_conflict_on_f_txt(&t.path("r"));
    write(&r, "README.md", "changed\n");
    sh(&r, &["add", "README.md"]);
    assert!(run(unresolve(r.clone(), vec!["README.md".into()])).is_err());
}

fn merging(repo: &str) -> bool {
    git(repo, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).is_ok()
}

#[test]
fn unstage_all_during_merge_keeps_merge_in_progress() {
    let t = Tmp::new();
    let r = stopped_at_merge_conflict_on_f_txt(&t.path("r"));
    run(resolve_conflict(r.clone(), "f.txt".into(), "a\nboth\nz\n".into())).unwrap();
    run(unstage(r.clone(), vec![])).unwrap();
    assert!(merging(&r), "全部取消暫存不能結束合併");
    assert_eq!(sh(&r, &["diff", "--cached", "--name-only"]).trim(), "");
    assert_eq!(read(&r, "f.txt"), "a\nboth\nz\n");
}

#[test]
fn stage_all_during_merge_skips_conflicted_files() {
    let t = Tmp::new();
    let r = stopped_at_merge_conflict_on_f_txt(&t.path("r"));
    write(&r, "x.txt", "新檔\n");
    run(stage(r.clone(), vec![])).unwrap();
    assert_eq!(conflicted(&r), vec!["f.txt"], "衝突檔不能被全部暫存順便標成已解決");
    assert!(sh(&r, &["diff", "--cached", "--name-only"]).contains("x.txt"));
}

#[test]
fn commit_refuses_conflict_markers_unless_allowed() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "f.txt", "a\n<<<<<<< HEAD\nb\n=======\nc\n>>>>>>> feat\n");
    sh(&r, &["add", "-A"]);
    let e = run(commit(r.clone(), "有標記".into(), false, false)).unwrap_err();
    assert!(e.starts_with(markers_err()) && e.contains("f.txt"), "{e}");
    run(commit(r.clone(), "有標記".into(), false, true)).unwrap();
    assert_eq!(sh(&r, &["log", "-1", "--format=%s"]).trim(), "有標記");
}

#[test]
fn unresolve_works_after_unstaging_resolved_file() {
    let t = Tmp::new();
    let r = stopped_at_merge_conflict_on_f_txt(&t.path("r"));
    run(resolve_conflict(r.clone(), "f.txt".into(), "選錯了\n".into())).unwrap();
    run(unstage(r.clone(), vec![])).unwrap();
    assert_eq!(run(status(r.clone())).unwrap().resolved, vec!["f.txt"], "取消暫存後仍可取消解決");
    run(unresolve(r.clone(), vec!["f.txt".into()])).unwrap();
    assert_eq!(conflicted(&r), vec!["f.txt"]);
    assert!(read(&r, "f.txt").contains("ours\n=======\ntheirs\n"));
}

fn main_and_feat_diverged_with_old_behind_main(dir: &str) -> String {
    let r = init_repo(dir);
    sh(&r, &["branch", "old"]);
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    write(&r, "feat.txt", "feat\n");
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "feat"]);
    sh(&r, &["checkout", "-q", "main"]);
    write(&r, "main.txt", "main\n");
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "main"]);
    r
}

fn preview(r: &str, s: &str, t: &str) -> MergePreview {
    run(merge_preview(r.into(), s.into(), t.into())).unwrap()
}

#[test]
fn merge_preview_reports_kinds() {
    let t = Tmp::new();
    let r = main_and_feat_diverged_with_old_behind_main(&t.path("r"));
    let p = preview(&r, "feat", "main");
    assert_eq!((p.kind, p.source_only, p.target_only, p.need_switch, p.dirty), (MergeKind::Merge, 1, 1, false, false));
    let p = preview(&r, "main", "feat");
    assert_eq!((p.kind, p.need_switch), (MergeKind::Merge, true));
    let p = preview(&r, "main", "old");
    assert_eq!((p.kind, p.source_only, p.target_only), (MergeKind::Ff, 1, 0));
    let p = preview(&r, "old", "main");
    assert_eq!((p.kind, p.source_only), (MergeKind::Included, 0));
}

#[test]
fn merge_preview_dirty_counts_tracked_changes_only() {
    let t = Tmp::new();
    let r = main_and_feat_diverged_with_old_behind_main(&t.path("r"));
    write(&r, "新檔.txt", "x\n");
    assert!(!preview(&r, "feat", "main").dirty, "未追蹤檔不算");
    write(&r, "README.md", "changed\n");
    assert!(preview(&r, "feat", "main").dirty);
}

#[test]
fn merge_preview_accepts_remote_source() {
    let t = Tmp::new();
    let r = main_and_feat_diverged_with_old_behind_main(&t.path("r"));
    let feat = sh(&r, &["rev-parse", "feat"]);
    sh(&r, &["update-ref", "refs/remotes/origin/feat", feat.trim()]);
    let p = preview(&r, "origin/feat", "main");
    assert_eq!((p.kind, p.source_only), (MergeKind::Merge, 1));
}

#[test]
fn merge_preview_rejects_non_local_target_and_missing_source() {
    let t = Tmp::new();
    let r = main_and_feat_diverged_with_old_behind_main(&t.path("r"));
    let feat = sh(&r, &["rev-parse", "feat"]);
    sh(&r, &["update-ref", "refs/remotes/origin/feat", feat.trim()]);
    assert!(run(merge_preview(r.clone(), "main".into(), "origin/feat".into())).is_err());
    assert!(run(merge_preview(r.clone(), "沒這個".into(), "main".into())).is_err());
}

fn parents(r: &str) -> usize {
    sh(r, &["rev-list", "--parents", "-n", "1", "HEAD"]).split_whitespace().count() - 1
}

fn stash_count(r: &str) -> usize {
    sh(r, &["stash", "list"]).lines().count()
}

fn do_merge(r: &str, s: &str, t: &str, no_ff: bool, stash: bool) -> Result<MergeOutcome, String> {
    run(merge(r.into(), s.into(), t.into(), no_ff, stash, None))
}

#[test]
fn merge_creates_merge_commit() {
    let t = Tmp::new();
    let r = main_and_feat_diverged_with_old_behind_main(&t.path("r"));
    let o = do_merge(&r, "feat", "main", false, false).unwrap();
    assert_eq!((o.conflict, o.stashed, o.pop_failed), (false, false, false));
    assert_eq!(parents(&r), 2);
    assert!(Path::new(&r).join("feat.txt").exists());
}

#[test]
fn merge_uses_custom_message() {
    let t = Tmp::new();
    let r = main_and_feat_diverged_with_old_behind_main(&t.path("r"));
    run(merge(r.clone(), "feat".into(), "main".into(), false, false, Some("合併 feat：新功能

內文".into()))).unwrap();
    assert_eq!(parents(&r), 2);
    assert_eq!(sh(&r, &["log", "-1", "--format=%B"]).trim(), "合併 feat：新功能

內文");
}

#[test]
fn merge_blank_message_keeps_git_default() {
    let t = Tmp::new();
    let r = main_and_feat_diverged_with_old_behind_main(&t.path("r"));
    run(merge(r.clone(), "feat".into(), "main".into(), false, false, Some("  
".into()))).unwrap();
    assert_eq!(sh(&r, &["log", "-1", "--format=%s"]).trim(), "Merge branch 'feat'");
}

#[test]
fn merge_conflict_keeps_custom_message_for_finishing() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "f.txt", "a
base
z
");
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "base"]);
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    write(&r, "f.txt", "a
theirs
z
");
    sh(&r, &["commit", "-q", "-am", "feat"]);
    sh(&r, &["checkout", "-q", "main"]);
    write(&r, "f.txt", "a
ours
z
");
    sh(&r, &["commit", "-q", "-am", "main"]);
    let o = run(merge(r.clone(), "feat".into(), "main".into(), false, false, Some("自訂合併訊息".into()))).unwrap();
    assert!(o.conflict);
    let msg = std::fs::read_to_string(Path::new(&r).join(".git/MERGE_MSG")).unwrap();
    assert!(msg.starts_with("自訂合併訊息"), "{msg}");
}

#[test]
fn merge_switches_then_fast_forwards() {
    let t = Tmp::new();
    let r = main_and_feat_diverged_with_old_behind_main(&t.path("r"));
    do_merge(&r, "main", "old", false, false).unwrap();
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "old");
    assert_eq!(sh(&r, &["rev-parse", "old"]), sh(&r, &["rev-parse", "main"]));
    assert_eq!(parents(&r), 1);
}

#[test]
fn merge_no_ff_creates_merge_commit_even_when_fast_forward_possible() {
    let t = Tmp::new();
    let r = main_and_feat_diverged_with_old_behind_main(&t.path("r"));
    do_merge(&r, "main", "old", true, false).unwrap();
    assert_eq!(parents(&r), 2);
}

#[test]
fn merge_stashes_switches_and_restores_changes() {
    let t = Tmp::new();
    let r = main_and_feat_diverged_with_old_behind_main(&t.path("r"));
    write(&r, "README.md", "改了\n");
    let o = do_merge(&r, "main", "feat", false, true).unwrap();
    assert_eq!((o.stashed, o.pop_failed, o.conflict), (true, false, false));
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "feat");
    assert_eq!(read(&r, "README.md"), "改了\n");
    assert_eq!(stash_count(&r), 0);
}

#[test]
fn merge_conflict_stops_in_merge_and_keeps_stash() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "f.txt", "a\nbase\nz\n");
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "base"]);
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    write(&r, "f.txt", "a\ntheirs\nz\n");
    sh(&r, &["commit", "-q", "-am", "feat"]);
    sh(&r, &["checkout", "-q", "main"]);
    write(&r, "f.txt", "a\nours\nz\n");
    sh(&r, &["commit", "-q", "-am", "main"]);
    write(&r, "README.md", "改了\n");
    let o = do_merge(&r, "feat", "main", false, true).unwrap();
    assert_eq!((o.conflict, o.stashed), (true, true));
    assert!(merging(&r));
    assert_eq!(stash_count(&r), 1);
    assert!(sh(&r, &["stash", "list"]).contains(AUTO_STASH_MSG));
    assert_eq!(read(&r, "README.md"), "hello\n");
}

#[test]
fn merge_refused_before_start_restores_stash() {
    let t = Tmp::new();
    let r = main_and_feat_diverged_with_old_behind_main(&t.path("r"));
    let untracked_file_that_feat_adds = "feat.txt";
    write(&r, untracked_file_that_feat_adds, "本機版本\n");
    write(&r, "README.md", "改了\n");
    let err = do_merge(&r, "feat", "main", false, true).unwrap_err();
    assert!(!err.is_empty());
    assert!(!merging(&r));
    assert_eq!(read(&r, "README.md"), "改了\n");
    assert_eq!(stash_count(&r), 0);
}

#[test]
fn merge_switch_failure_restores_stash() {
    let t = Tmp::new();
    let r = main_and_feat_diverged_with_old_behind_main(&t.path("r"));
    let untracked_file_that_switching_to_feat_overwrites = "feat.txt";
    write(&r, untracked_file_that_switching_to_feat_overwrites, "本機版本\n");
    write(&r, "README.md", "改了\n");
    assert!(do_merge(&r, "main", "feat", false, true).is_err());
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "main");
    assert_eq!(read(&r, "README.md"), "改了\n");
    assert_eq!(stash_count(&r), 0);
}

fn tags(repo: &str) -> Vec<String> {
    sh(repo, &["tag", "--list"]).lines().map(String::from).collect()
}

fn make_remote_reject_all_deletes(remote: &str) {
    let hook = Path::new(remote).join("hooks").join("pre-receive");
    std::fs::write(&hook, "#!/bin/sh\nwhile read o n r; do\n  case $n in 0000000000000000000000000000000000000000) echo 不准刪除 >&2; exit 1;; esac\ndone\nexit 0\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

#[test]
fn pick_remote_prefers_upstream_then_origin() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert_eq!(pick_remote(&r, Some("main")), None, "沒有遠端");
    let _ = with_remote(&t, &r);
    let other = t.path("other.git");
    std::fs::create_dir_all(&other).unwrap();
    sh(&other, &["init", "-q", "--bare", "-b", "main"]);
    sh(&r, &["remote", "add", "aaa", &other]);
    sh(&r, &["checkout", "-q", "-b", "side"]);
    sh(&r, &["push", "-q", "-u", "aaa", "side"]);
    assert_eq!(pick_remote(&r, Some("side")).as_deref(), Some("aaa"), "有上游用上游的遠端");
    assert_eq!(pick_remote(&r, Some("main")).as_deref(), Some("origin"));
    assert_eq!(pick_remote(&r, None).as_deref(), Some("origin"), "沒指定分支用 origin");
    sh(&r, &["remote", "rename", "origin", "zzz"]);
    sh(&r, &["branch", "plain"]);
    assert_eq!(pick_remote(&r, Some("plain")).as_deref(), Some("aaa"), "沒有 origin 用第一個");
}

#[test]
fn check_ref_name_cases() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["tag", "v1"]);
    let chk = |k: &str, n: &str| run(check_ref_name(r.clone(), k.into(), n.into())).unwrap();
    assert_eq!(chk("tag", "  ").as_deref(), Some("請輸入名稱"));
    assert_eq!(chk("tag", "a b").as_deref(), Some(bad_ref_name()));
    assert_eq!(chk("branch", "a..b").as_deref(), Some(bad_ref_name()));
    assert_eq!(chk("tag", "v1").as_deref(), Some("已經有叫 v1 的標籤"));
    assert_eq!(chk("branch", "main").as_deref(), Some("已經有叫 main 的分支"));
    assert_eq!(chk("tag", "v0.1.0-beta.2"), None);
    assert_eq!(chk("branch", "feature/新功能"), None);
}

#[test]
fn remote_tags_lists_pushed() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert_eq!(run(remote_tags(r.clone())).unwrap(), Some(vec![]), "沒有遠端");
    let _ = with_remote(&t, &r);
    sh(&r, &["tag", "-a", "v1", "-m", "附註"]);
    sh(&r, &["tag", "v2"]);
    sh(&r, &["tag", "local-only"]);
    sh(&r, &["push", "-q", "origin", "v1", "v2"]);
    let mut got = run(remote_tags(r.clone())).unwrap().unwrap();
    got.sort();
    assert_eq!(got, vec!["v1", "v2"]);
}

#[test]
fn remote_tags_none_when_unreachable() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", &t.path("nope.git")]);
    assert_eq!(run(remote_tags(r.clone())).unwrap(), None);
}

#[test]
fn create_lightweight_tag_also_when_message_is_blank() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let h = head(&r);
    assert_eq!(run(create_tag(r.clone(), "v1".into(), h.clone(), None, false)).unwrap(), None);
    assert_eq!(sh(&r, &["cat-file", "-t", "v1"]).trim(), "commit");
    assert_eq!(sh(&r, &["rev-parse", "v1^{commit}"]).trim(), h);
    run(create_tag(r.clone(), "v2".into(), h, Some("  ".into()), false)).unwrap();
    assert_eq!(sh(&r, &["cat-file", "-t", "v2"]).trim(), "commit", "空白說明也是輕量標籤");
}

#[test]
fn create_annotated_tag_with_message() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "a.txt", "a", "第二筆");
    let first = sh(&r, &["rev-parse", "HEAD~1"]).trim().to_string();
    run(create_tag(r.clone(), "v1".into(), first.clone(), Some("修正登入問題".into()), false)).unwrap();
    assert_eq!(sh(&r, &["cat-file", "-t", "v1"]).trim(), "tag");
    assert_eq!(sh(&r, &["rev-parse", "v1^{commit}"]).trim(), first);
    assert!(sh(&r, &["tag", "-l", "-n1", "v1"]).contains("修正登入問題"));
}

#[test]
fn create_tag_and_push() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = with_remote(&t, &r);
    let step = run(create_tag(r.clone(), "v1".into(), head(&r), None, true)).unwrap().unwrap();
    assert_eq!(step.remote, "origin");
    assert_eq!(step.error, None);
    assert_eq!(tags(&remote), vec!["v1"]);
}

#[test]
fn create_tag_push_fails_keeps_local() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", &t.path("nope.git")]);
    let step = run(create_tag(r.clone(), "v1".into(), head(&r), None, true)).unwrap().unwrap();
    assert!(step.error.is_some());
    assert_eq!(tags(&r), vec!["v1"]);
}

#[test]
fn create_tag_rejects_bad_name() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["tag", "v1"]);
    assert_eq!(run(create_tag(r.clone(), "v1".into(), head(&r), None, false)).err().unwrap(), "已經有叫 v1 的標籤");
    assert!(run(create_tag(r.clone(), "a b".into(), head(&r), None, false)).is_err());
}

#[test]
fn push_tag_pushes_only_that_tag() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = with_remote(&t, &r);
    sh(&r, &["tag", "v1"]);
    sh(&r, &["tag", "v2"]);
    let same_named_branch = "v1";
    sh(&r, &["branch", same_named_branch]);
    assert_eq!(run(push_tag(r.clone(), "v1".into())).unwrap(), "origin");
    assert_eq!(tags(&remote), vec!["v1"]);
    assert!(!sh(&remote, &["branch", "--list", "v1"]).contains("v1"));
}

#[test]
fn delete_tag_local_only_keeps_remote() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = with_remote(&t, &r);
    sh(&r, &["tag", "v1"]);
    sh(&r, &["push", "-q", "origin", "v1"]);
    assert_eq!(run(delete_tag(r.clone(), "v1".into(), false)).unwrap(), None);
    assert!(tags(&r).is_empty());
    assert_eq!(tags(&remote), vec!["v1"]);
}

#[test]
fn delete_tag_with_remote() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = with_remote(&t, &r);
    sh(&r, &["tag", "v1"]);
    sh(&r, &["push", "-q", "origin", "v1"]);
    let step = run(delete_tag(r.clone(), "v1".into(), true)).unwrap().unwrap();
    assert_eq!(step.error, None);
    assert!(tags(&r).is_empty());
    assert!(tags(&remote).is_empty());
}

#[test]
fn delete_tag_remote_fails_reports() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = with_remote(&t, &r);
    sh(&r, &["tag", "v1"]);
    sh(&r, &["push", "-q", "origin", "v1"]);
    make_remote_reject_all_deletes(&remote);
    let step = run(delete_tag(r.clone(), "v1".into(), true)).unwrap().unwrap();
    assert!(step.error.is_some());
    assert!(tags(&r).is_empty(), "本機已刪除");
}

fn upstream_of(repo: &str, b: &str) -> String {
    git(repo, &["rev-parse", "--abbrev-ref", &format!("{b}@{{u}}")]).map(|s| s.trim().to_string()).unwrap_or_default()
}

fn pushed_feat(t: &Tmp) -> (String, String) {
    let r = init_repo(&t.path("r"));
    let remote = with_remote(t, &r);
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    commit_file(&r, "f.txt", "f", "功能");
    sh(&r, &["push", "-q", "-u", "origin", "feat"]);
    sh(&r, &["checkout", "-q", "main"]);
    (r, remote)
}

fn remote_branches(remote: &str) -> Vec<String> {
    sh(remote, &["branch", "--format=%(refname:short)"]).lines().map(String::from).collect()
}

#[test]
fn rename_local_only_keeps_upstream() {
    let t = Tmp::new();
    let (r, remote) = pushed_feat(&t);
    let res = run(rename_branch(r.clone(), "feat".into(), "feat2".into(), false)).unwrap();
    assert_eq!(res.remote, None);
    assert!(branches(&r).contains(&"feat2".to_string()));
    assert!(!branches(&r).contains(&"feat".to_string()));
    assert_eq!(upstream_of(&r, "feat2"), "origin/feat");
    assert!(remote_branches(&remote).contains(&"feat".to_string()));
}

#[test]
fn rename_current_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    run(rename_branch(r.clone(), "main".into(), "trunk".into(), false)).unwrap();
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "trunk");
}

#[test]
fn rename_with_remote() {
    let t = Tmp::new();
    let (r, remote) = pushed_feat(&t);
    let res = run(rename_branch(r.clone(), "feat".into(), "feat2".into(), true)).unwrap();
    assert_eq!(res.remote.as_deref(), Some("origin"));
    assert_eq!((res.push_error, res.delete_error), (None, None));
    let on_remote = remote_branches(&remote);
    assert!(on_remote.contains(&"feat2".to_string()));
    assert!(!on_remote.contains(&"feat".to_string()));
    assert_eq!(upstream_of(&r, "feat2"), "origin/feat2");
}

#[test]
fn rename_remote_delete_fails_reports_step() {
    let t = Tmp::new();
    let (r, remote) = pushed_feat(&t);
    make_remote_reject_all_deletes(&remote);
    let res = run(rename_branch(r.clone(), "feat".into(), "feat2".into(), true)).unwrap();
    assert_eq!(res.push_error, None, "新名稱已推送");
    assert!(res.delete_error.is_some());
    assert!(branches(&r).contains(&"feat2".to_string()), "本機已改名");
}

#[test]
fn rename_push_fails_reports_step() {
    let t = Tmp::new();
    let (r, _remote) = pushed_feat(&t);
    sh(&r, &["remote", "set-url", "origin", &t.path("nope.git")]);
    let res = run(rename_branch(r.clone(), "feat".into(), "feat2".into(), true)).unwrap();
    assert!(res.push_error.is_some());
    assert_eq!(res.delete_error, None);
    assert!(branches(&r).contains(&"feat2".to_string()));
}

#[test]
fn rename_refuses_remote_when_upstream_differs() {
    let t = Tmp::new();
    let (r, _remote) = pushed_feat(&t);
    sh(&r, &["branch", "other"]);
    sh(&r, &["branch", "--set-upstream-to=origin/feat", "other"]);
    assert_eq!(run(rename_branch(r.clone(), "other".into(), "o2".into(), true)).err().unwrap(), "上游名稱和分支不同，只能改本機");
    assert!(branches(&r).contains(&"other".to_string()), "什麼都沒動");
    assert_eq!(run(rename_branch(r.clone(), "main".into(), "feat".into(), false)).err().unwrap(), "已經有叫 feat 的分支");
}

#[test]
fn set_and_unset_upstream() {
    let t = Tmp::new();
    let (r, _remote) = pushed_feat(&t);
    sh(&r, &["branch", "x"]);
    run(set_upstream(r.clone(), "x".into(), Some("origin/feat".into()))).unwrap();
    assert_eq!(upstream_of(&r, "x"), "origin/feat");
    run(set_upstream(r.clone(), "x".into(), None)).unwrap();
    assert_eq!(upstream_of(&r, "x"), "");
}

#[test]
fn refs_marks_remote_head() {
    let t = Tmp::new();
    let (r, _remote) = pushed_feat(&t);
    sh(&r, &["remote", "set-head", "origin", "main"]);
    let refs = run(refs(r.clone())).unwrap();
    let rh = |n: &str| refs.refs.iter().find(|x| x.kind == RefKind::Remote && x.name == n).unwrap().remote_head;
    assert!(rh("origin/main"));
    assert!(!rh("origin/feat"));
}

#[test]
fn diff_ignore_ws_hides_indent_only_changes() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "x.txt", "a\n  b\nc\n", "初版");
    commit_file(&r, "x.txt", "a\n    b\nC\n", "改縮排與內容");
    let full = run(diff(r.clone(), "commit".into(), "x.txt".into(), None, Some(head(&r)), None)).unwrap();
    assert!(full.text.contains("+    b"));
    let ws = run(diff(r.clone(), "commit".into(), "x.txt".into(), None, Some(head(&r)), Some(true))).unwrap();
    assert!(!ws.text.contains("+    b"));
    assert!(ws.text.contains("+C"));
    write(&r, "x.txt", "a\n\tb\nC\n");
    let un = run(diff(r.clone(), "unstaged".into(), "x.txt".into(), None, None, Some(true))).unwrap();
    assert!(un.text.is_empty());
}

#[test]
fn open_repo_with_separate_git_dir_shows_only_the_folder_name() {
    let t = Tmp::new();
    let proj = t.path("proj");
    sh(&t.path(""), &["init", "-q", "-b", "main", "--separate-git-dir", &t.path("elsewhere.git"), &proj]);
    assert_eq!(run(open_repo(proj)).unwrap().name, "proj");
}

#[test]
fn log_skips_origin_head_when_it_points_at_a_hidden_branch() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    with_remote(&t, &r);
    sh(&r, &["checkout", "-q", "-b", "side"]);
    commit_file(&r, "s.txt", "s", "側枝");
    sh(&r, &["push", "-q", "origin", "side"]);
    sh(&r, &["checkout", "-q", "main"]);
    sh(&r, &["branch", "-q", "-D", "side"]);
    sh(&r, &["remote", "set-head", "origin", "side"]);
    let l = run(log(r.clone(), 100, vec!["refs/remotes/origin/side".into()])).unwrap();
    assert!(l.iter().all(|c| c.subject != "側枝"));
}

#[test]
fn refs_skips_tags_that_point_at_non_commits() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let tree = sh(&r, &["rev-parse", "HEAD^{tree}"]).trim().to_string();
    sh(&r, &["tag", "tree-tag", &tree]);
    sh(&r, &["tag", "v1"]);
    let tags: Vec<String> = run(refs(r.clone())).unwrap().refs.into_iter().filter(|f| f.kind == RefKind::Tag).map(|f| f.name).collect();
    assert_eq!(tags, ["v1"]);
}

#[test]
fn partial_discard_is_undoable() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "README.md", "hello\none\n");
    run(apply_patch(r.clone(), PART_PATCH.into(), false, true)).unwrap();
    assert_eq!(read(&r, "README.md").replace("\r\n", "\n"), "hello\n");
    crate::undo::undo_one(&r, "local", None).unwrap();
    assert_eq!(read(&r, "README.md").replace("\r\n", "\n"), "hello\none\n");
}

#[test]
fn conflict_file_treats_non_utf8_text_as_binary() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let latin1 = |side: &str| [b"caf\xe9 ".as_slice(), side.as_bytes(), b"\n"].concat();
    std::fs::write(Path::new(&r).join("f.txt"), latin1("base")).unwrap();
    sh(&r, &["add", "f.txt"]);
    sh(&r, &["commit", "-q", "-m", "base"]);
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    std::fs::write(Path::new(&r).join("f.txt"), latin1("theirs")).unwrap();
    sh(&r, &["commit", "-q", "-am", "feat"]);
    sh(&r, &["checkout", "-q", "main"]);
    std::fs::write(Path::new(&r).join("f.txt"), latin1("ours")).unwrap();
    sh(&r, &["commit", "-q", "-am", "main"]);
    assert!(git(&r, &["merge", "feat"]).is_err());
    let c = run(conflict_file(r.clone(), "f.txt".into())).unwrap();
    assert_eq!((c.text, c.binary), (None, true));
}

#[test]
fn merge_reports_pop_failed_and_keeps_stash_when_restoring_changes_conflicts() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    commit_file(&r, "README.md", "feat 版\n", "改 README");
    sh(&r, &["checkout", "-q", "main"]);
    commit_file(&r, "main.txt", "main\n", "main");
    write(&r, "README.md", "我還沒提交的\n");
    let o = do_merge(&r, "feat", "main", false, true).unwrap();
    assert_eq!((o.conflict, o.stashed, o.pop_failed), (false, true, true));
    assert!(sh(&r, &["stash", "list"]).contains(AUTO_STASH_MSG));
}

#[test]
fn delete_branches_records_no_undo_step_when_none_were_deleted() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    commit_file(&r, "x.txt", "x", "x");
    let ids = || crate::undo::history(&r).unwrap().into_iter().map(|s| s.id).collect::<Vec<_>>();
    let before = ids();
    let out = run(delete_branches(r.clone(), vec![item("main", true), item("nope", false)])).unwrap();
    assert!(out.iter().all(|o| o.error.is_some()));
    assert_eq!(ids(), before);
}

#[test]
fn merge_kinds_serialize_to_the_strings_the_frontend_matches() {
    let json = serde_json::to_string(&[MergeKind::Merge, MergeKind::Ff, MergeKind::Included]).unwrap();
    assert_eq!(json, r#"["merge","ff","included"]"#);
}
