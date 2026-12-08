use crate::git::{git, git_env, git_stdin, run};
use crate::undo::{track, track_if, track_with, Detail, Kind};
use git2::{BranchType, Delta, DiffFindOptions, Oid, Repository, Sort};
use md5::{Digest, Md5};
use serde::Serialize;
use std::path::Path;

pub(crate) fn e2s(e: git2::Error) -> String {
    e.message().to_string()
}

pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub(crate) root: String,
    pub(crate) name: String,
}

#[derive(serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: &'static str,
    pub arch: &'static str,
}

#[tauri::command]
#[specta::specta]
pub fn platform_info() -> PlatformInfo {
    PlatformInfo { os: std::env::consts::OS, arch: std::env::consts::ARCH }
}

#[tauri::command]
#[specta::specta]
pub async fn git_check() -> bool {
    tauri::async_runtime::spawn_blocking(|| crate::git::check_with(&crate::git::git_program())).await.unwrap_or(true)
}

#[tauri::command]
#[specta::specta]
pub async fn open_repo(path: String) -> Result<RepoInfo, String> {
    blocking(move || {
        let root = git(&path, &["rev-parse", "--show-toplevel"])
            .map_err(|_| tr!("這個資料夾不是 git 儲存庫", "This folder isn't a git repository").to_string())?
            .trim()
            .to_string();
        let folder = |p: &str| Path::new(p).file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| p.to_string());
        let mut name = folder(&root);
        let abs = |flag: &str| git(&root, &["rev-parse", "--path-format=absolute", flag]).map(|s| s.trim().to_string());
        if let (Ok(gd), Ok(common)) = (abs("--git-dir"), abs("--git-common-dir"))
            && !same_path(&gd, &common) {
            let main_root = git(&root, &["worktree", "list", "--porcelain"])
                .ok()
                .and_then(|t| t.lines().next().and_then(|l| l.strip_prefix("worktree ")).map(String::from));
            if let Some(main_root) = main_root.filter(|m| !same_path(m, &root)) {
                name = format!("{} · {}", folder(&main_root), name);
            }
        }
        Ok(RepoInfo { root, name })
    })
    .await
}

fn same_path(a: &str, b: &str) -> bool {
    let c = |p: &str| std::fs::canonicalize(p).unwrap_or_else(|_| p.into());
    c(a) == c(b)
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoSummary {
    exists: bool,
    branch: Option<String>,
    changes: u32,
    last_subject: Option<String>,
    #[specta(type = Option<specta_typescript::Number>)]
    last_time: Option<i64>,
}

#[tauri::command]
#[specta::specta]
pub async fn repo_summary(root: String) -> Result<RepoSummary, String> {
    blocking(move || {
        let Ok(r) = Repository::discover(&root) else {
            return Ok(RepoSummary { exists: false, branch: None, changes: 0, last_subject: None, last_time: None });
        };
        let head = r.find_reference("HEAD").map_err(e2s)?;
        let branch = head
            .symbolic_target()
            .ok()
            .flatten()
            .and_then(|t| t.strip_prefix("refs/heads/"))
            .map(String::from);
        let last = r.head().ok().and_then(|h| h.peel_to_commit().ok());
        let out = git(&root, &["status", "--porcelain", "-z", "--untracked-files=all"])?;
        let mut items = out.split('\0').filter(|t| !t.is_empty());
        let mut changes = 0;
        while let Some(e) = items.next() {
            changes += 1;
            if e.starts_with('R') || e.starts_with('C') {
                items.next();
            }
        }
        Ok(RepoSummary {
            exists: true,
            branch,
            changes,
            last_subject: last.as_ref().and_then(|c| c.summary().ok().flatten().map(String::from)),
            last_time: last.as_ref().map(|c| c.time().seconds()),
        })
    })
    .await
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub(crate) hash: String,
    pub(crate) parents: Vec<String>,
    pub(crate) author: String,
    pub(crate) email: String,
    pub(crate) avatar: String,
    #[specta(type = specta_typescript::Number)]
    pub(crate) time: i64,
    pub(crate) subject: String,
    pub(crate) body: String,
}

pub(crate) fn avatar_url(email: &str) -> String {
    let e = email.trim().to_lowercase();
    if let Some(local) = e.strip_suffix("@users.noreply.github.com") {
        if let Some((id, _)) = local.split_once('+')
            && id.chars().all(|c| c.is_ascii_digit()) {
            return format!("https://avatars.githubusercontent.com/u/{id}?s=64");
        }
        return format!("https://github.com/{}.png?size=64", local.trim_end_matches("[bot]"));
    }
    let digest = Md5::digest(e.as_bytes());
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    format!("https://www.gravatar.com/avatar/{hex}?s=64&d=404")
}

pub(crate) fn commit_of_git(c: &git2::Commit) -> Commit {
    let author = c.author();
    let email = author.email().unwrap_or("").to_string();
    let msg = String::from_utf8_lossy(c.message_bytes()).into_owned();
    let (subject, body) = match msg.split_once('\n') {
        Some((s, b)) => (s.trim_end().to_string(), b.trim().to_string()),
        None => (msg.trim_end().to_string(), String::new()),
    };
    Commit {
        hash: c.id().to_string(),
        parents: c.parent_ids().map(|p| p.to_string()).collect(),
        author: String::from_utf8_lossy(author.name_bytes()).into_owned(),
        avatar: avatar_url(&email),
        email,
        time: author.when().seconds(),
        subject,
        body,
    }
}

#[tauri::command]
#[specta::specta]
pub async fn log(repo: String, limit: u32, hidden: Vec<String>) -> Result<Vec<Commit>, String> {
    blocking(move || {
        let r = Repository::open(&repo).map_err(e2s)?;
        let mut walk = all_commits(&r, &hidden)?;
        walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME).map_err(e2s)?;
        let mut out = Vec::new();
        for oid in walk.take(limit as usize) {
            out.push(commit_of_git(&r.find_commit(oid.map_err(e2s)?).map_err(e2s)?));
        }
        Ok(out)
    })
    .await
}

fn all_commits<'r>(r: &'r Repository, hidden: &[String]) -> Result<git2::Revwalk<'r>, String> {
    let mut walk = r.revwalk().map_err(e2s)?;
    for rf in r.references().map_err(e2s)? {
        let Ok(rf) = rf else { continue };
        let Ok(name) = rf.name() else { continue };
        if !["refs/heads/", "refs/remotes/", "refs/tags/"].iter().any(|p| name.starts_with(p)) {
            continue;
        }
        let target = rf.symbolic_target().ok().flatten().unwrap_or(name);
        if hidden.iter().any(|h| h == name || h == target) {
            continue;
        }
        if let Ok(c) = rf.peel_to_commit() {
            walk.push(c.id()).map_err(e2s)?;
        }
    }
    let _ = walk.push_head();
    Ok(walk)
}

#[tauri::command]
#[specta::specta]
pub async fn commit_count(repo: String, hidden: Vec<String>) -> Result<Option<u32>, String> {
    blocking(move || {
        let r = Repository::open(&repo).map_err(e2s)?;
        let n = all_commits(&r, &hidden).ok().and_then(|w| w.map(|o| o.ok()).collect::<Option<Vec<_>>>()).map(|v| v.len() as u32);
        Ok(n)
    })
    .await
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Ref {
    name: String,
    kind: RefKind,
    remote: Option<String>,
    hash: String,
    upstream: Option<String>,
    ahead: u32,
    behind: u32,
    gone: bool,
    remote_head: bool,
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Stash {
    pub(crate) name: String,
    pub(crate) hash: String,
    pub(crate) message: String,
    #[specta(type = specta_typescript::Number)]
    pub(crate) time: i64,
    pub(crate) base: Option<String>,
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Refs {
    head_branch: Option<String>,
    head_hash: Option<String>,
    refs: Vec<Ref>,
    remotes: Vec<String>,
    stashes: Vec<Stash>,
}

#[tauri::command]
#[specta::specta]
pub async fn refs(repo: String) -> Result<Refs, String> {
    blocking(move || {
        let mut r = Repository::open(&repo).map_err(e2s)?;
        let remotes: Vec<String> = r.remotes().map_err(e2s)?.iter().flatten().flatten().map(String::from).collect();
        let mut list = vec![];
        for b in r.branches(None).map_err(e2s)? {
            let (b, bt) = b.map_err(e2s)?;
            let Some(name) = b.name().ok().flatten().map(String::from) else { continue };
            let Some(target) = b.get().peel_to_commit().ok().map(|c| c.id()) else { continue };
            if bt == BranchType::Remote {
                if name.ends_with("/HEAD") {
                    continue;
                }
                let remote = remotes.iter().filter(|x| name.starts_with(&format!("{x}/"))).max_by_key(|x| x.len()).cloned();
                let remote_head = remote.as_ref().is_some_and(|rm| {
                    r.find_reference(&format!("refs/remotes/{rm}/HEAD"))
                        .ok()
                        .and_then(|h| h.symbolic_target().ok().flatten().map(String::from))
                        .is_some_and(|t| t == format!("refs/remotes/{name}"))
                });
                list.push(Ref { name, kind: RefKind::Remote, remote, hash: target.to_string(), upstream: None, ahead: 0, behind: 0, gone: false, remote_head });
                continue;
            }
            let (mut upstream, mut ahead, mut behind, mut gone) = (None, 0, 0, false);
            match b.upstream() {
                Ok(u) => {
                    upstream = u.name().ok().flatten().map(String::from);
                    if let Some(ut) = u.get().target()
                        && let Ok((a, bh)) = r.graph_ahead_behind(target, ut) {
                        ahead = a as u32;
                        behind = bh as u32;
                    }
                }
                Err(_) => gone = b.get().name().map(|n| r.branch_upstream_name(n).is_ok()).unwrap_or(false),
            }
            list.push(Ref { name, kind: RefKind::Local, remote: None, hash: target.to_string(), upstream, ahead, behind, gone, remote_head: false });
        }
        for rf in r.references_glob("refs/tags/*").map_err(e2s)? {
            let rf = rf.map_err(e2s)?;
            let Some(name) = rf.shorthand().ok().map(String::from) else { continue };
            let Ok(c) = rf.peel_to_commit() else { continue };
            list.push(Ref { name, kind: RefKind::Tag, remote: None, hash: c.id().to_string(), upstream: None, ahead: 0, behind: 0, gone: false, remote_head: false });
        }
        let head = r.find_reference("HEAD").ok();
        let head_branch = head
            .as_ref()
            .and_then(|h| h.symbolic_target().ok().flatten().map(String::from))
            .and_then(|t| t.strip_prefix("refs/heads/").map(String::from));
        drop(head);
        let head_hash = r.head().ok().and_then(|h| h.target()).map(|o| o.to_string());
        let mut raw = vec![];
        let _ = r.stash_foreach(|i, msg, oid| {
            raw.push((i, msg.to_string(), *oid));
            true
        });
        let stashes = raw
            .into_iter()
            .map(|(i, message, oid)| Stash {
                name: format!("stash@{{{i}}}"),
                hash: oid.to_string(),
                time: r.find_commit(oid).map(|c| c.time().seconds()).unwrap_or(0),
                base: r.find_commit(oid).ok().and_then(|c| c.parent_id(0).ok()).map(|o| o.to_string()),
                message,
            })
            .collect();
        Ok(Refs { head_branch, head_hash, refs: list, remotes, stashes })
    })
    .await
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StatusEntry {
    path: String,
    orig_path: Option<String>,
    index: char,
    worktree: char,
    untracked: bool,
    conflicted: bool,
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    entries: Vec<StatusEntry>,
    ahead: u32,
    behind: u32,
    upstream: Option<String>,
    operation: Option<String>,
    resolved: Vec<String>,
    organize: Option<(u32, u32)>,
}

pub(crate) fn operation_of(repo: &str) -> Result<Option<&'static str>, String> {
    let gitdir = git(repo, &["rev-parse", "--absolute-git-dir"])?.trim().to_string();
    let g = Path::new(&gitdir);
    Ok(if g.join("rebase-merge").exists() || g.join("rebase-apply").exists() {
        Some("rebase")
    } else if g.join("MERGE_HEAD").exists() {
        Some("merge")
    } else if g.join("CHERRY_PICK_HEAD").exists() {
        Some("cherry-pick")
    } else if g.join("REVERT_HEAD").exists() {
        Some("revert")
    } else {
        None
    })
}

#[tauri::command]
#[specta::specta]
pub async fn status(repo: String) -> Result<Status, String> {
    blocking(move || {
        let out = git(
            &repo,
            &["status", "--untracked-files=all", "--branch", "--porcelain=2", "-z"],
        )?;
        let mut entries = vec![];
        let (mut ahead, mut behind, mut upstream) = (0, 0, None);
        let mut recs = out.split('\0');
        while let Some(rec) = recs.next() {
            if rec.is_empty() {
                continue;
            }
            let xy = |s: &str| {
                let mut c = s.chars();
                (c.next().unwrap_or('.'), c.next().unwrap_or('.'))
            };
            match rec.as_bytes()[0] {
                b'#' => {
                    if let Some(u) = rec.strip_prefix("# branch.upstream ") {
                        upstream = Some(u.to_string());
                    } else if let Some(ab) = rec.strip_prefix("# branch.ab ") {
                        for p in ab.split_whitespace() {
                            if let Some(v) = p.strip_prefix('+') {
                                ahead = v.parse().unwrap_or(0);
                            } else if let Some(v) = p.strip_prefix('-') {
                                behind = v.parse().unwrap_or(0);
                            }
                        }
                    }
                }
                b'1' => {
                    let f: Vec<&str> = rec.splitn(9, ' ').collect();
                    let (i, w) = xy(f[1]);
                    entries.push(StatusEntry { path: f[8].into(), orig_path: None, index: i, worktree: w, untracked: false, conflicted: false });
                }
                b'2' => {
                    let f: Vec<&str> = rec.splitn(10, ' ').collect();
                    let (i, w) = xy(f[1]);
                    let orig = recs.next().map(String::from);
                    entries.push(StatusEntry { path: f[9].into(), orig_path: orig, index: i, worktree: w, untracked: false, conflicted: false });
                }
                b'u' => {
                    let f: Vec<&str> = rec.splitn(11, ' ').collect();
                    let (i, w) = xy(f[1]);
                    entries.push(StatusEntry { path: f[10].into(), orig_path: None, index: i, worktree: w, untracked: false, conflicted: true });
                }
                b'?' => entries.push(StatusEntry { path: rec[2..].into(), orig_path: None, index: '.', worktree: '?', untracked: true, conflicted: false }),
                _ => {}
            }
        }
        let operation = operation_of(&repo)?.map(String::from);
        let resolved = if operation.is_some() { resolve_undo(&repo)? } else { vec![] };
        let organize = if operation.as_deref() == Some("rebase") { crate::organize::progress(&repo) } else { None };
        Ok(Status { entries, ahead, behind, upstream, operation, resolved, organize })
    })
    .await
}

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub(crate) status: char,
    pub(crate) path: String,
    pub(crate) orig_path: Option<String>,
}

pub(crate) fn tree_changes(r: &Repository, old: Option<&git2::Tree>, new: &git2::Tree) -> Result<Vec<FileChange>, String> {
    let mut diff = r.diff_tree_to_tree(old, Some(new), None).map_err(e2s)?;
    diff.find_similar(Some(DiffFindOptions::new().renames(true))).map_err(e2s)?;
    let path_of = |f: git2::DiffFile| f.path().map(|p| p.to_string_lossy().replace('\\', "/"));
    Ok(diff
        .deltas()
        .filter_map(|d| {
            let status = match d.status() {
                Delta::Added => 'A',
                Delta::Deleted => 'D',
                Delta::Renamed => 'R',
                Delta::Copied => 'C',
                Delta::Typechange => 'T',
                _ => 'M',
            };
            let path = path_of(d.new_file()).or_else(|| path_of(d.old_file()))?;
            let orig_path = matches!(status, 'R' | 'C').then(|| path_of(d.old_file())).flatten();
            Some(FileChange { status, path, orig_path })
        })
        .collect())
}

#[tauri::command]
#[specta::specta]
pub async fn commit_files(repo: String, hash: String) -> Result<Vec<FileChange>, String> {
    blocking(move || {
        let r = Repository::open(&repo).map_err(e2s)?;
        let c = r.find_commit(Oid::from_str(&hash).map_err(e2s)?).map_err(e2s)?;
        let tree = c.tree().map_err(e2s)?;
        let parent_tree = c.parent(0).ok().map(|p| p.tree()).transpose().map_err(e2s)?;
        tree_changes(&r, parent_tree.as_ref(), &tree)
    })
    .await
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Diff {
    text: String,
    binary: bool,
    truncated: bool,
}

const DIFF_LIMIT: usize = 2 * 1024 * 1024;

fn finish_diff(mut text: String) -> Diff {
    let binary = text.lines().any(|l| l.starts_with("Binary files ") || l == "GIT binary patch");
    let truncated = text.len() > DIFF_LIMIT;
    if truncated {
        let mut cut = DIFF_LIMIT;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
    }
    Diff { text, binary, truncated }
}

#[tauri::command]
#[specta::specta]
pub async fn diff(
    repo: String,
    mode: DiffMode,
    path: String,
    orig_path: Option<String>,
    hash: Option<String>,
    ignore_ws: Option<bool>,
) -> Result<Diff, String> {
    blocking(move || {
        let ws = |mut a: Vec<String>| {
            if ignore_ws.unwrap_or(false) {
                a.insert(1, "-w".into());
            }
            a
        };
        let mut paths = vec![path.clone()];
        if let Some(o) = orig_path {
            paths.push(o);
        }
        let with_paths = |mut a: Vec<String>| {
            a.push("--".into());
            a.extend(paths.iter().cloned());
            a
        };
        let args: Vec<String> = match mode {
            DiffMode::Untracked => {
                let full = Path::new(&repo).join(&path);
                let bytes = std::fs::read(&full).map_err(|e| e.to_string())?;
                if bytes.contains(&0) {
                    return Ok(Diff { text: String::new(), binary: true, truncated: false });
                }
                let content = String::from_utf8_lossy(&bytes);
                let lines: Vec<&str> = content.lines().collect();
                let mut text = format!(
                    "diff --git a/{path} b/{path}\nnew file mode 100644\n--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{} @@\n",
                    lines.len()
                );
                for l in &lines {
                    text.push('+');
                    text.push_str(l);
                    text.push('\n');
                }
                if !content.is_empty() && !content.ends_with('\n') {
                    text.push_str("\\ No newline at end of file\n");
                }
                return Ok(finish_diff(text));
            }
            DiffMode::Staged => with_paths(ws(vec!["diff".into(), "--cached".into(), "-M".into(), "--no-ext-diff".into()])),
            DiffMode::Unstaged => with_paths(ws(vec!["diff".into(), "--no-ext-diff".into()])),
            DiffMode::Commit => {
                let h = hash.ok_or(tr!("缺少提交編號", "Missing commit hash"))?;
                let parent = format!("{h}^1");
                if git(&repo, &["rev-parse", "--verify", "-q", &parent]).is_ok() {
                    with_paths(ws(vec!["diff".into(), "-M".into(), "--no-ext-diff".into(), parent, h]))
                } else {
                    with_paths(ws(vec!["show".into(), "--format=".into(), "--no-ext-diff".into(), h]))
                }
            }
        };
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        Ok(finish_diff(git(&repo, &refs)?))
    })
    .await
}

fn with_paths<'a>(base: &[&'a str], paths: &'a [String]) -> Vec<&'a str> {
    let mut a = base.to_vec();
    a.push("--");
    a.extend(paths.iter().map(String::as_str));
    a
}

#[tauri::command]
#[specta::specta]
pub async fn stage(repo: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || {
        if paths.is_empty() {
            let conflicted = unmerged(&repo)?;
            if conflicted.is_empty() {
                git(&repo, &["add", "-A"])?;
            } else {
                let list: Vec<String> = git(&repo, &["ls-files", "-m", "-o", "-d", "--exclude-standard", "-z"])?
                    .split('\0')
                    .filter(|p| !p.is_empty() && !conflicted.iter().any(|c| c == p))
                    .map(String::from)
                    .collect();
                if !list.is_empty() {
                    let spec = list.join("\0");
                    git_stdin(&repo, &["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], Some(spec.as_bytes()))?;
                }
            }
        } else {
            git(&repo, &with_paths(&["add", "-A"], &paths))?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn unstage(repo: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || {
        let has_head = git(&repo, &["rev-parse", "--verify", "-q", "HEAD"]).is_ok();
        match (has_head, paths.is_empty()) {
            (true, true) if operation_of(&repo)?.is_some() => {
                let conflicted = unmerged(&repo)?;
                let staged: Vec<String> = git(&repo, &["diff", "--cached", "--name-only", "--no-renames", "-z"])?
                    .split('\0')
                    .filter(|p| !p.is_empty() && !conflicted.iter().any(|c| c == p))
                    .map(String::from)
                    .collect();
                if staged.is_empty() {
                    return Ok(());
                }
                git(&repo, &with_paths(&["reset", "-q", "HEAD"], &staged))?
            }
            (true, true) => git(&repo, &["reset", "-q"])?,
            (true, false) => git(&repo, &with_paths(&["reset", "-q", "HEAD"], &paths))?,
            (false, true) => git(&repo, &["rm", "--cached", "-r", "-q", "."])?,
            (false, false) => git(&repo, &with_paths(&["rm", "--cached", "-r", "-q"], &paths))?,
        };
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn discard(repo: String, tracked: Vec<String>, untracked: Vec<String>) -> Result<(), String> {
    blocking(move || {
        let files = tracked.iter().chain(&untracked).cloned().collect();
        track(&repo, Kind::Discard, Detail { files, ..Default::default() }, true, || {
            if !tracked.is_empty() {
                git(&repo, &with_paths(&["checkout"], &tracked))?;
            }
            if !untracked.is_empty() {
                git(&repo, &with_paths(&["clean", "-f", "-q"], &untracked))?;
            }
            Ok(())
        })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn intent_to_add(repo: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || {
        git(&repo, &with_paths(&["add", "-N"], &paths))?;
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn apply_patch(repo: String, patch: String, cached: bool, reverse: bool) -> Result<(), String> {
    blocking(move || {
        let mut args = vec!["apply", "--recount", "--whitespace=nowarn"];
        if cached {
            args.push("--cached");
        }
        if reverse {
            args.push("-R");
        }
        args.push("-");
        let apply = || git_stdin(&repo, &args, Some(patch.as_bytes())).map(|_| ());
        if cached || !reverse {
            return apply();
        }
        let files = patch
            .lines()
            .filter_map(|l| l.strip_prefix("diff --git a/"))
            .filter_map(|l| l.split(" b/").next())
            .map(String::from)
            .collect();
        track(&repo, Kind::Discard, Detail { files, ..Default::default() }, true, apply)
    })
    .await
}

pub fn markers_err() -> &'static str {
    tr!("暫存的檔案裡還有衝突標記", "Staged files still contain conflict markers")
}

#[tauri::command]
#[specta::specta]
pub async fn commit(repo: String, message: String, amend: bool, allow_markers: bool) -> Result<(), String> {
    blocking(move || {
        if !allow_markers {
            let out = crate::git::run(&repo, &["diff", "--cached", "--check"], None)?;
            let mut files: Vec<String> = String::from_utf8_lossy(&out.stdout)
                .lines()
                .filter(|l| l.ends_with("leftover conflict marker"))
                .filter_map(|l| l.rsplitn(3, ':').nth(2).map(String::from))
                .collect();
            files.dedup();
            if !files.is_empty() {
                return Err(trf!("{}：{}", "{}: {}", markers_err(), files.join(tr!("、", ", "))));
            }
        }
        let kind = if amend {
            Kind::Amend
        } else if operation_of(&repo)? == Some("merge") {
            Kind::Merge
        } else {
            Kind::Commit
        };
        let detail = Detail {
            branch: current_branch(&repo),
            subject: Some(message.lines().next().unwrap_or("").to_string()),
            ..Default::default()
        };
        track(&repo, kind, detail, false, || {
            let mut args = vec!["commit", "-F", "-"];
            if amend {
                args.push("--amend");
            }
            git_stdin(&repo, &args, Some(message.as_bytes()))?;
            Ok(())
        })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn checkout(repo: String, branch: String) -> Result<(), String> {
    blocking(move || {
        let detail = Detail { from: current_branch(&repo), to: Some(branch.clone()), ..Default::default() };
        track(&repo, Kind::Checkout, detail, false, || {
            git(&repo, &["checkout", &branch])?;
            Ok(())
        })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn checkout_remote(repo: String, remote_branch: String) -> Result<(), String> {
    blocking(move || {
        let short = remote_branch.split_once('/').map_or(remote_branch.as_str(), |(_, b)| b).to_string();
        let detail = Detail {
            from: current_branch(&repo),
            to: Some(short),
            source: Some(remote_branch.clone()),
            ..Default::default()
        };
        track(&repo, Kind::Checkout, detail, false, || {
            git(&repo, &["checkout", "--track", &remote_branch])?;
            Ok(())
        })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn create_branch(repo: String, name: String, start: Option<String>, checkout: bool) -> Result<(), String> {
    blocking(move || {
        let mut args = if checkout { vec!["checkout", "-b", &name] } else { vec!["branch", &name] };
        if let Some(s) = start.as_deref() {
            args.push(s);
        }
        let detail = Detail { branch: Some(name.clone()), sha: start.clone(), ..Default::default() };
        track(&repo, Kind::CreateBranch, detail, false, || {
            git(&repo, &args)?;
            Ok(())
        })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_branch(repo: String, name: String, force: bool) -> Result<(), String> {
    blocking(move || {
        let flag = if force { "-D" } else { "-d" };
        track(&repo, Kind::DeleteBranch, Detail { branch: Some(name.clone()), ..Default::default() }, false, || {
            git(&repo, &["branch", flag, &name])?;
            Ok(())
        })
    })
    .await
}

#[derive(serde::Deserialize, specta::Type)]
pub struct BranchDeletion {
    pub name: String,
    pub force: bool,
}

#[derive(Serialize, specta::Type)]
pub struct BranchDeleteOutcome {
    pub name: String,
    pub error: Option<String>,
}

#[tauri::command]
#[specta::specta]
pub async fn delete_branches(repo: String, items: Vec<BranchDeletion>) -> Result<Vec<BranchDeleteOutcome>, String> {
    blocking(move || {
        track_with(
            &repo,
            Kind::DeleteBranches,
            false,
            || {
                Ok(items
                    .iter()
                    .map(|i| {
                        let flag = if i.force { "-D" } else { "-d" };
                        BranchDeleteOutcome { name: i.name.clone(), error: git(&repo, &["branch", flag, &i.name]).err() }
                    })
                    .collect::<Vec<_>>())
            },
            |out| out.iter().any(|o| o.error.is_none()),
            |out| Detail { files: out.iter().filter(|o| o.error.is_none()).map(|o| o.name.clone()).collect(), ..Default::default() },
        )
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_remote_branch(repo: String, remote: String, branch: String) -> Result<(), String> {
    blocking(move || {
        let sha = git(&repo, &["rev-parse", &format!("refs/remotes/{remote}/{branch}")]).ok().map(|s| s.trim().to_string());
        let detail = Detail { remote: Some(remote.clone()), branch: Some(branch.clone()), sha, ..Default::default() };
        track(&repo, Kind::DeleteRemote, detail, false, || {
            git(&repo, &["push", &remote, "--delete", &branch])?;
            Ok(())
        })
    })
    .await
}

pub(crate) fn pick_remote(repo: &str, branch: Option<&str>) -> Option<String> {
    let remotes: Vec<String> = git(repo, &["remote"]).ok()?.lines().map(String::from).collect();
    if let Some(b) = branch
        && let Ok(r) = git(repo, &["config", "--get", &format!("branch.{b}.remote")]) {
        let r = r.trim();
        if remotes.iter().any(|x| x == r) {
            return Some(r.to_string());
        }
    }
    remotes.iter().find(|r| *r == "origin").or(remotes.first()).cloned()
}

pub(crate) fn bad_ref_name() -> &'static str {
    tr!("名稱不能有空格、~ ^ : ? * [ \\ 或 ..", "Names can't contain spaces, ~ ^ : ? * [ \\ or ..")
}

fn ref_name_error(repo: &str, kind: &str, name: &str) -> Option<String> {
    if name.trim().is_empty() {
        return Some(tr!("請輸入名稱", "Enter a name").into());
    }
    let (full, tag, ok) = if kind == "tag" {
        let full = format!("refs/tags/{name}");
        let ok = git(repo, &["check-ref-format", &full]).is_ok();
        (full, true, ok)
    } else {
        let ok = git(repo, &["check-ref-format", "--branch", name]).is_ok();
        (format!("refs/heads/{name}"), false, ok)
    };
    if !ok {
        return Some(bad_ref_name().into());
    }
    if git(repo, &["show-ref", "--verify", "--quiet", &full]).is_ok() {
        return Some(if tag {
            trf!("已經有叫 {name} 的標籤", "A tag named {name} already exists")
        } else {
            trf!("已經有叫 {name} 的分支", "A branch named {name} already exists")
        });
    }
    None
}

#[tauri::command]
#[specta::specta]
pub async fn check_ref_name(repo: String, kind: RefNameKind, name: String) -> Result<Option<String>, String> {
    blocking(move || Ok(ref_name_error(&repo, kind.as_str(), &name))).await
}

#[tauri::command]
#[specta::specta]
pub async fn remote_tags(repo: String) -> Result<Option<Vec<String>>, String> {
    blocking(move || {
        let Some(remote) = pick_remote(&repo, None) else { return Ok(Some(vec![])) };
        let Ok(out) = git(&repo, &["ls-remote", "--tags", &remote]) else { return Ok(None) };
        let mut names: Vec<String> = out
            .lines()
            .filter_map(|l| l.split('\t').nth(1))
            .filter_map(|r| r.strip_prefix("refs/tags/"))
            .map(|n| n.trim_end_matches("^{}").to_string())
            .collect();
        names.sort();
        names.dedup();
        Ok(Some(names))
    })
    .await
}

#[derive(Serialize, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStep {
    remote: String,
    error: Option<String>,
}

fn remote_step(repo: &str, remote: String, args: &[&str]) -> RemoteStep {
    let mut full = vec!["push", remote.as_str()];
    full.extend_from_slice(args);
    let error = git(repo, &full).err();
    RemoteStep { remote, error }
}

#[tauri::command]
#[specta::specta]
pub async fn create_tag(
    repo: String,
    name: String,
    target: String,
    message: Option<String>,
    push: bool,
) -> Result<Option<RemoteStep>, String> {
    blocking(move || {
        if let Some(e) = ref_name_error(&repo, "tag", &name) {
            return Err(e);
        }
        match message.as_deref().map(str::trim).filter(|m| !m.is_empty()) {
            Some(m) => git_stdin(&repo, &["tag", "-a", &name, "-F", "-", &target], Some(m.as_bytes()))?,
            None => git(&repo, &["tag", &name, &target])?,
        };
        if !push {
            return Ok(None);
        }
        let full = format!("refs/tags/{name}");
        Ok(pick_remote(&repo, None).map(|rm| remote_step(&repo, rm, &[&full])))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn push_tag(repo: String, name: String) -> Result<String, String> {
    blocking(move || {
        let remote = pick_remote(&repo, None).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
        git(&repo, &["push", &remote, &format!("refs/tags/{name}")])?;
        Ok(remote)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_tag(repo: String, name: String, remote: bool) -> Result<Option<RemoteStep>, String> {
    blocking(move || {
        git(&repo, &["tag", "-d", &name])?;
        if !remote {
            return Ok(None);
        }
        let full = format!("refs/tags/{name}");
        Ok(pick_remote(&repo, None).map(|rm| remote_step(&repo, rm, &["--delete", &full])))
    })
    .await
}

#[derive(Serialize, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RenameResult {
    remote: Option<String>,
    push_error: Option<String>,
    delete_error: Option<String>,
}

#[tauri::command]
#[specta::specta]
pub async fn rename_branch(repo: String, old: String, new_name: String, remote: bool) -> Result<RenameResult, String> {
    blocking(move || {
        let upstream_remote = if remote {
            let cfg = |k: &str| git(&repo, &["config", "--get", &format!("branch.{old}.{k}")]).ok().map(|s| s.trim().to_string());
            match (cfg("remote"), cfg("merge")) {
                (Some(rm), Some(m)) if m == format!("refs/heads/{old}") && rm != "." => Some(rm),
                _ => return Err(tr!("上游名稱和分支不同，只能改本機", "The upstream name differs from the branch, so only the local branch can be renamed").into()),
            }
        } else {
            None
        };
        if let Some(e) = ref_name_error(&repo, "branch", &new_name) {
            return Err(e);
        }
        let detail = Detail { from: Some(old.clone()), to: Some(new_name.clone()), remote: upstream_remote.clone(), ..Default::default() };
        track(&repo, Kind::RenameBranch, detail, false, || {
            git(&repo, &["branch", "-m", &old, &new_name])?;
            Ok(())
        })?;
        let mut res = RenameResult { remote: upstream_remote.clone(), push_error: None, delete_error: None };
        if let Some(rm) = upstream_remote {
            res.push_error = git(&repo, &["push", "-u", &rm, &format!("refs/heads/{new_name}:refs/heads/{new_name}")]).err();
            if res.push_error.is_none() {
                res.delete_error = git(&repo, &["push", &rm, "--delete", &format!("refs/heads/{old}")]).err();
            }
        }
        Ok(res)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn set_upstream(repo: String, branch: String, upstream: Option<String>) -> Result<(), String> {
    blocking(move || {
        match upstream {
            Some(u) => git(&repo, &["branch", &format!("--set-upstream-to={u}"), &branch])?,
            None => git(&repo, &["branch", "--unset-upstream", &branch])?,
        };
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn fetch(repo: String) -> Result<(), String> {
    blocking(move || {
        git(&repo, &["fetch", "--all", "--prune"])?;
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn auto_fetch(repo: String) -> Result<(), String> {
    blocking(move || {
        let never_prompt_for_credentials = [("GCM_INTERACTIVE", "never"), ("SSH_ASKPASS_REQUIRE", "never"), ("GIT_ASKPASS", "")];
        git_env(&repo, &["fetch", "--all", "--prune", "--quiet"], &never_prompt_for_credentials)?;
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn pull(repo: String) -> Result<(), String> {
    blocking(move || {
        track(&repo, Kind::Pull, Detail { branch: current_branch(&repo), ..Default::default() }, false, || {
            git(&repo, &["pull", "--no-rebase", "--no-edit"])?;
            Ok(())
        })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn push(repo: String) -> Result<String, String> {
    blocking(move || {
        let branch = git(&repo, &["symbolic-ref", "-q", "--short", "HEAD"])
            .map_err(|_| tr!("目前不在任何分支上，無法推送", "Not on a branch, so can't push").to_string())?
            .trim()
            .to_string();
        let has_upstream = git(&repo, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).is_ok();
        let out = if has_upstream {
            run(&repo, &["push"], None)?
        } else {
            let remote = pick_remote(&repo, None).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
            run(&repo, &["push", "-u", &remote, &branch], None)?
        };
        if out.code != 0 {
            return Err(out.stderr.trim().to_string());
        }
        Ok(out.stderr.trim().to_string())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn stash_push(repo: String, message: Option<String>) -> Result<(), String> {
    blocking(move || {
        let mut args = vec!["stash", "push", "--include-untracked"];
        if let Some(m) = message.as_deref().filter(|m| !m.is_empty()) {
            args.extend(["-m", m]);
        }
        track(&repo, Kind::StashPush, Detail { subject: message.clone(), ..Default::default() }, false, || {
            git(&repo, &args)?;
            Ok(())
        })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn stash_pop(repo: String, name: Option<String>) -> Result<(), String> {
    blocking(move || {
        let mut args = vec!["stash", "pop"];
        if let Some(n) = name.as_deref() {
            args.push(n);
        }
        let sha = git(&repo, &["rev-parse", "--verify", "-q", name.as_deref().unwrap_or("stash@{0}")]).ok().map(|s| s.trim().to_string());
        track(&repo, Kind::StashPop, Detail { subject: name.clone(), sha, ..Default::default() }, true, || {
            git(&repo, &args)?;
            Ok(())
        })
    })
    .await
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFile {
    text: Option<String>,
    binary: bool,
    ours: bool,
    theirs: bool,
}

#[tauri::command]
#[specta::specta]
pub async fn conflict_file(repo: String, path: String) -> Result<ConflictFile, String> {
    blocking(move || {
        let stages = git(&repo, &["ls-files", "-u", "-z", "--", &path])?;
        let has = |n: &str| stages.split('\0').any(|e| e.split_whitespace().nth(2) == Some(n));
        let (ours, theirs) = (has("2"), has("3"));
        let (text, binary) = match std::fs::read(Path::new(&repo).join(&path)) {
            Err(_) => (None, false),
            Ok(b) if b.contains(&0) => (None, true),
            Ok(b) => match String::from_utf8(b) {
                Ok(s) => (Some(s), false),
                Err(_) => (None, true),
            },
        };
        Ok(ConflictFile { text, binary, ours, theirs })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn resolve_conflict(repo: String, path: String, content: String) -> Result<(), String> {
    blocking(move || {
        std::fs::write(Path::new(&repo).join(&path), content).map_err(|e| e.to_string())?;
        git(&repo, &["add", "--", &path])?;
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn resolve_side(repo: String, path: String, side: ConflictSide) -> Result<(), String> {
    blocking(move || {
        let stage = match side {
            ConflictSide::Ours => "2",
            ConflictSide::Theirs => "3",
        };
        let side = side.as_str();
        let stages = git(&repo, &["ls-files", "-u", "-z", "--", &path])?;
        if stages.split('\0').any(|e| e.split_whitespace().nth(2) == Some(stage)) {
            git(&repo, &["checkout", &format!("--{side}"), "--", &path])?;
            git(&repo, &["add", "--", &path])?;
        } else {
            git(&repo, &["rm", "-q", "--", &path])?;
        }
        Ok(())
    })
    .await
}

fn unmerged(repo: &str) -> Result<Vec<String>, String> {
    let mut list: Vec<String> = git(repo, &["ls-files", "-u", "-z"])?
        .split('\0')
        .filter_map(|e| e.split_once('\t').map(|(_, p)| p.to_string()))
        .collect();
    list.dedup();
    Ok(list)
}

fn resolve_undo(repo: &str) -> Result<Vec<String>, String> {
    let paths = |out: String| -> Vec<String> {
        out.split('\0').filter_map(|e| e.split_once('\t').map(|(_, p)| p.to_string())).collect()
    };
    let unmerged = paths(git(repo, &["ls-files", "-u", "-z"])?);
    let mut list = paths(git(repo, &["ls-files", "--resolve-undo", "-z"])?);
    list.dedup();
    list.retain(|p| !unmerged.contains(p));
    Ok(list)
}

#[tauri::command]
#[specta::specta]
pub async fn unresolve(repo: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || {
        let known = resolve_undo(&repo)?;
        if let Some(p) = paths.iter().find(|p| !known.contains(p)) {
            return Err(trf!("{p} 沒有可以還原的衝突", "{p} has no conflict to restore"));
        }
        for p in &paths {
            git(&repo, &["update-index", "--unresolve", "--", p])?;
            let stages = git(&repo, &["ls-files", "-u", "-z", "--", p])?;
            let has = |n: &str| stages.split('\0').any(|e| e.split_whitespace().nth(2) == Some(n));
            match (has("2"), has("3")) {
                (true, true) => git(&repo, &["checkout", "-m", "--", p])?,
                (true, false) => git(&repo, &["checkout", "--ours", "--", p])?,
                (false, true) => git(&repo, &["checkout", "--theirs", "--", p])?,
                (false, false) => String::new(),
            };
        }
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn abort_operation(repo: String) -> Result<(), String> {
    blocking(move || {
        let op = operation_of(&repo)?.ok_or(tr!("目前沒有進行中的合併或 rebase", "No merge or rebase in progress"))?;
        let unstaged_lost_by_rebase_abort = if op == "rebase" { crate::organize::unstaged(&repo) } else { vec![] };
        if !unstaged_lost_by_rebase_abort.is_empty() {
            let files = unstaged_lost_by_rebase_abort.join("\n");
            return Err(trf!("還有改動沒加入，放棄會讓它們不見：\n{files}\n要留下就先加入，不要就先還原，再放棄。",
                "Some changes aren't staged and would be lost:\n{files}\nStage them to keep them, or discard them, then abort."
            ));
        }
        crate::undo::untracked(&repo, || git(&repo, &[op, "--abort"]))?;
        if op == "rebase" {
            crate::organize::clear(&repo);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn continue_operation(repo: String) -> Result<(), String> {
    blocking(move || {
        let op = operation_of(&repo)?.ok_or(tr!("目前沒有進行中的合併或 rebase", "No merge or rebase in progress"))?;
        if op == "merge" {
            let subject = std::fs::read_to_string(std::path::Path::new(&crate::undo::git_dir(&repo)?).join("MERGE_MSG"))
                .ok()
                .and_then(|m| m.lines().next().map(String::from));
            let detail = Detail { branch: current_branch(&repo), subject, ..Default::default() };
            track(&repo, Kind::Merge, detail, false, || git(&repo, &["commit", "--no-edit"]))?;
        } else if op == "cherry-pick" || op == "revert" {
            if git(&repo, &["diff", "--cached", "--quiet", "HEAD"]).is_ok() && git(&repo, &["ls-files", "-u"])?.trim().is_empty() {
                git(&repo, &[op, "--skip"])?;
                return Err(tr!("解決後的結果和目前分支一樣，沒有新增提交", "The resolved result is the same as the current branch; no commit was added").into());
            }
            let kind = if op == "revert" { Kind::Revert } else { Kind::CherryPick };
            let subject = std::fs::read_to_string(std::path::Path::new(&crate::undo::git_dir(&repo)?).join("MERGE_MSG"))
                .ok()
                .and_then(|m| m.lines().next().map(String::from));
            let detail = Detail { branch: current_branch(&repo), subject, ..Default::default() };
            track(&repo, kind, detail, false, || git(&repo, &["-c", "core.editor=true", op, "--continue"]))?;
        } else if let Some(r) = (op == "rebase").then(|| crate::organize::continue_rebase(&repo)).flatten() {
            r?;
        } else {
            git(&repo, &["-c", "core.editor=true", op, "--continue"])?;
        }
        Ok(())
    })
    .await
}

pub const AUTO_STASH_MSG: &str = verbatim!("Kumiko：拖放合併前自動存入");

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MergePreview {
    kind: MergeKind,
    source_only: u32,
    target_only: u32,
    need_switch: bool,
    dirty: bool,
}

#[derive(Serialize, serde::Deserialize, Debug, Clone, Copy, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DiffMode {
    Commit,
    Staged,
    Unstaged,
    Untracked,
}

str_enum!(RefNameKind { Branch = "branch", Tag = "tag" });

str_enum!(ConflictSide { Ours = "ours", Theirs = "theirs" });

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RefKind {
    Local,
    Remote,
    Tag,
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum MergeKind {
    Merge,
    Ff,
    Included,
}

fn commit_of(r: &Repository, name: &str) -> Result<Oid, String> {
    r.revparse_single(name)
        .and_then(|o| o.peel_to_commit())
        .map(|c| c.id())
        .map_err(|_| trf!("找不到分支 {name}", "Branch {name} not found"))
}

pub(crate) fn operation_name(repo: &str) -> Result<Option<&'static str>, String> {
    Ok(operation_of(repo)?.map(|op| match op {
        "merge" => tr!("合併", "merge"),
        "rebase" => tr!("重定基底", "rebase"),
        "cherry-pick" => tr!("揀選", "cherry-pick"),
        "revert" => tr!("反轉", "revert"),
        _ => tr!("進行其他操作", "other operation"),
    }))
}

pub(crate) fn current_branch_name(repo: &str) -> Option<String> {
    current_branch(repo)
}

fn current_branch(repo: &str) -> Option<String> {
    git(repo, &["symbolic-ref", "-q", "--short", "HEAD"]).ok().map(|s| s.trim().to_string())
}

pub(crate) fn tracked_dirty(repo: &str) -> Result<bool, String> {
    Ok(!git(repo, &["status", "--porcelain", "--untracked-files=no"])?.trim().is_empty())
}

#[tauri::command]
#[specta::specta]
pub async fn merge_preview(repo: String, source: String, target: String) -> Result<MergePreview, String> {
    blocking(move || {
        let r = Repository::open(&repo).map_err(e2s)?;
        r.find_branch(&target, BranchType::Local).map_err(|_| trf!("只能合併進本機分支，{target} 不是本機分支", "Can only merge into a local branch; {target} isn't one"))?;
        let (s, t) = (commit_of(&r, &source)?, commit_of(&r, &target)?);
        let (so, to) = r.graph_ahead_behind(s, t).map_err(e2s)?;
        let kind = if so == 0 { MergeKind::Included } else if to == 0 { MergeKind::Ff } else { MergeKind::Merge };
        Ok(MergePreview {
            kind,
            source_only: so as u32,
            target_only: to as u32,
            need_switch: current_branch(&repo).as_deref() != Some(target.as_str()),
            dirty: tracked_dirty(&repo)?,
        })
    })
    .await
}

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MergeOutcome {
    conflict: bool,
    stashed: bool,
    pop_failed: bool,
}

#[tauri::command]
#[specta::specta]
pub async fn merge(repo: String, source: String, target: String, no_ff: bool, stash: bool, message: Option<String>) -> Result<MergeOutcome, String> {
    blocking(move || {
        let detail = Detail { source: Some(source.clone()), branch: Some(target.clone()), ..Default::default() };
        track_if(&repo, Kind::Merge, detail, false, || merge_now(&repo, &source, &target, no_ff, stash, message.as_deref()), |o| !o.conflict)
    })
    .await
}

fn merge_now(repo: &str, source: &str, target: &str, no_ff: bool, stash: bool, message: Option<&str>) -> Result<MergeOutcome, String> {
    {
        let stashed = stash && tracked_dirty(repo)?;
        if stashed {
            git(repo, &["stash", "push", "-m", AUTO_STASH_MSG])?;
        }
        let bail = |e: String| -> Result<MergeOutcome, String> {
            if stashed {
                let _ = git(repo, &["stash", "pop"]);
            }
            Err(e)
        };
        if current_branch(repo).as_deref() != Some(target)
            && let Err(e) = git(repo, &["switch", target]) {
            return bail(e);
        }
        let mut args = vec!["merge", "--no-edit"];
        let message = message.map(str::trim).filter(|m| !m.is_empty());
        if let Some(m) = message {
            args.extend(["-m", m]);
        }
        if no_ff {
            args.push("--no-ff");
        }
        args.push(source);
        let out = run(repo, &args, None)?;
        if out.code != 0 {
            if operation_of(repo)? == Some("merge") {
                return Ok(MergeOutcome { conflict: true, stashed, pop_failed: false });
            }
            let msg = out.stderr.trim();
            return bail(if msg.is_empty() { String::from_utf8_lossy(&out.stdout).trim().to_string() } else { msg.to_string() });
        }
        let pop_failed = stashed && git(repo, &["stash", "pop"]).is_err();
        Ok(MergeOutcome { conflict: false, stashed, pop_failed })
    }
}

#[cfg(test)]
#[path = "commands_tests.rs"]
pub(crate) mod tests;
