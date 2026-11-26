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

// ---------- 儲存庫 ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub(crate) root: String,
    pub(crate) name: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: &'static str,
    pub arch: &'static str,
}

/// 作業系統與架構（關於視窗的「複製版本資訊」用）
#[tauri::command]
pub fn platform_info() -> PlatformInfo {
    PlatformInfo { os: std::env::consts::OS, arch: std::env::consts::ARCH }
}

/// 這台電腦能不能執行 git（沒裝 Git 時前端顯示提示）
#[tauri::command]
pub async fn git_check() -> bool {
    tauri::async_runtime::spawn_blocking(|| crate::git::check_with(&crate::git::git_program())).await.unwrap_or(true)
}

#[tauri::command]
pub async fn open_repo(path: String) -> Result<RepoInfo, String> {
    blocking(move || {
        let root = git(&path, &["rev-parse", "--show-toplevel"])
            .map_err(|_| tr!("這個資料夾不是 git 儲存庫", "This folder isn't a git repository").to_string())?
            .trim()
            .to_string();
        let folder = |p: &str| Path::new(p).file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| p.to_string());
        let mut name = folder(&root);
        // 連結的工作樹（git-dir 不等於 common-dir）：分頁名稱寫「儲存庫 · 資料夾」才分得出來
        // 子模組、--separate-git-dir 的兩者相同，維持只顯示資料夾名稱
        let abs = |flag: &str| git(&root, &["rev-parse", "--path-format=absolute", flag]).map(|s| s.trim().to_string());
        if let (Ok(gd), Ok(common)) = (abs("--git-dir"), abs("--git-common-dir")) {
            if !same_path(&gd, &common) {
                let main_root = git(&root, &["worktree", "list", "--porcelain"])
                    .ok()
                    .and_then(|t| t.lines().next().and_then(|l| l.strip_prefix("worktree ")).map(String::from));
                if let Some(main_root) = main_root.filter(|m| !same_path(m, &root)) {
                    name = format!("{} · {}", folder(&main_root), name);
                }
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

/// 歡迎頁上每個最近儲存庫的摘要。資料夾不見了不算錯誤，exists 為 false。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoSummary {
    exists: bool,
    /// 目前分支；分離 HEAD 時為 None
    branch: Option<String>,
    /// 未提交的檔案數（含未追蹤）
    changes: u32,
    last_subject: Option<String>,
    last_time: Option<i64>,
}

#[tauri::command]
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
            // 改名／複製的下一段是原路徑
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

// ---------- 提交記錄 ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub(crate) hash: String,
    pub(crate) parents: Vec<String>,
    pub(crate) author: String,
    pub(crate) email: String,
    pub(crate) avatar: String,
    pub(crate) time: i64,
    pub(crate) subject: String,
    pub(crate) body: String,
}

/// GitHub noreply 信箱可直接對應帳號頭像，其餘用 Gravatar（查不到時前端顯示縮寫）。
pub(crate) fn avatar_url(email: &str) -> String {
    let e = email.trim().to_lowercase();
    if let Some(local) = e.strip_suffix("@users.noreply.github.com") {
        if let Some((id, _)) = local.split_once('+') {
            if id.chars().all(|c| c.is_ascii_digit()) {
                return format!("https://avatars.githubusercontent.com/u/{id}?s=64");
            }
        }
        return format!("https://github.com/{}.png?size=64", local.trim_end_matches("[bot]"));
    }
    let digest = Md5::digest(e.as_bytes());
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    format!("https://www.gravatar.com/avatar/{hex}?s=64&d=404")
}

/// 把 git2 的提交轉成前端用的格式（提交圖、檔案歷史共用）。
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
pub async fn log(repo: String, limit: u32, hidden: Vec<String>) -> Result<Vec<Commit>, String> {
    blocking(move || {
        let r = Repository::open(&repo).map_err(e2s)?;
        let mut walk = all_commits(&r, &hidden)?;
        // 與 git log --date-order 相同：父提交一定排在子提交之後，其餘依時間
        walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME).map_err(e2s)?;
        let mut out = Vec::new();
        for oid in walk.take(limit as usize) {
            out.push(commit_of_git(&r.find_commit(oid.map_err(e2s)?).map_err(e2s)?));
        }
        Ok(out)
    })
    .await
}

/// 提交圖會列出的提交：所有分支、遠端分支、標籤和 HEAD。
/// hidden 是使用者在側欄藏起來的分支（完整名稱 refs/heads/x、refs/remotes/o/x）；HEAD 一律列出。
fn all_commits<'r>(r: &'r Repository, hidden: &[String]) -> Result<git2::Revwalk<'r>, String> {
    let mut walk = r.revwalk().map_err(e2s)?;
    for rf in r.references().map_err(e2s)? {
        let Ok(rf) = rf else { continue };
        let Ok(name) = rf.name() else { continue };
        if !["refs/heads/", "refs/remotes/", "refs/tags/"].iter().any(|p| name.starts_with(p)) {
            continue;
        }
        // origin/HEAD 指向藏起來的分支時也一起略過
        let target = rf.symbolic_target().ok().flatten().unwrap_or(name);
        if hidden.iter().any(|h| h == name || h == target) {
            continue;
        }
        if let Ok(c) = rf.peel_to_commit() {
            walk.push(c.id()).map_err(e2s)?;
        }
    }
    let _ = walk.push_head(); // 還沒有提交或分離 HEAD 都可能失敗
    Ok(walk)
}

/// 提交圖總共有幾筆（不排序，比 log 快）；算不出來回 None
#[tauri::command]
pub async fn commit_count(repo: String, hidden: Vec<String>) -> Result<Option<u32>, String> {
    blocking(move || {
        let r = Repository::open(&repo).map_err(e2s)?;
        let n = all_commits(&r, &hidden).ok().and_then(|w| w.map(|o| o.ok()).collect::<Option<Vec<_>>>()).map(|v| v.len() as u32);
        Ok(n)
    })
    .await
}

// ---------- 參照：分支、標籤、暫存 ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ref {
    name: String,
    /// local | remote | tag
    kind: String,
    /// 遠端名稱（kind = remote 時）
    remote: Option<String>,
    hash: String,
    upstream: Option<String>,
    ahead: u32,
    behind: u32,
    gone: bool,
    /// 遠端分支是不是該遠端的預設分支（refs/remotes/<遠端>/HEAD 指向它）
    remote_head: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stash {
    pub(crate) name: String,
    pub(crate) hash: String,
    pub(crate) message: String,
    pub(crate) time: i64,
    /// 存入時所在的提交
    pub(crate) base: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Refs {
    /// 目前分支；分離 HEAD 時為 None
    head_branch: Option<String>,
    head_hash: Option<String>,
    refs: Vec<Ref>,
    remotes: Vec<String>,
    stashes: Vec<Stash>,
}

#[tauri::command]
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
                list.push(Ref { name, kind: "remote".into(), remote, hash: target.to_string(), upstream: None, ahead: 0, behind: 0, gone: false, remote_head });
                continue;
            }
            let (mut upstream, mut ahead, mut behind, mut gone) = (None, 0, 0, false);
            match b.upstream() {
                Ok(u) => {
                    upstream = u.name().ok().flatten().map(String::from);
                    if let Some(ut) = u.get().target() {
                        if let Ok((a, bh)) = r.graph_ahead_behind(target, ut) {
                            ahead = a as u32;
                            behind = bh as u32;
                        }
                    }
                }
                // 有設定上游但遠端分支已不存在
                Err(_) => gone = b.get().name().map(|n| r.branch_upstream_name(n).is_ok()).unwrap_or(false),
            }
            list.push(Ref { name, kind: "local".into(), remote: None, hash: target.to_string(), upstream, ahead: ahead, behind, gone, remote_head: false });
        }
        for rf in r.references_glob("refs/tags/*").map_err(e2s)? {
            let rf = rf.map_err(e2s)?;
            let Some(name) = rf.shorthand().ok().map(String::from) else { continue };
            let Ok(c) = rf.peel_to_commit() else { continue }; // 指向非提交的標籤略過
            list.push(Ref { name, kind: "tag".into(), remote: None, hash: c.id().to_string(), upstream: None, ahead: 0, behind: 0, gone: false, remote_head: false });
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

// ---------- 工作目錄狀態 ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusEntry {
    path: String,
    orig_path: Option<String>,
    /// 暫存區狀態：M A D R C T，'.' 表示無變更
    index: char,
    /// 工作目錄狀態，'.' 表示無變更
    worktree: char,
    untracked: bool,
    conflicted: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    entries: Vec<StatusEntry>,
    ahead: u32,
    behind: u32,
    upstream: Option<String>,
    /// 進行中的合併／rebase／cherry-pick
    operation: Option<String>,
    /// 進行中的操作裡已解決、還能取消解決的檔案
    resolved: Vec<String>,
    /// 整理提交中：(第幾筆, 共幾筆)
    organize: Option<(u32, u32)>,
}

/// 進行中的 rebase／合併／cherry-pick／還原。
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

// ---------- 提交內容 ----------

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub(crate) status: char,
    pub(crate) path: String,
    pub(crate) orig_path: Option<String>,
}

/// 兩個樹之間的檔案變更（含改名偵測）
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

// ---------- 差異 ----------

#[derive(Serialize)]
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

/// mode：commit（需 hash）、staged、unstaged、untracked
#[tauri::command]
pub async fn diff(
    repo: String,
    mode: String,
    path: String,
    orig_path: Option<String>,
    hash: Option<String>,
    ignore_ws: Option<bool>,
) -> Result<Diff, String> {
    blocking(move || {
        // 忽略空白：只影響顯示，前端此時不允許逐行暫存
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
        let args: Vec<String> = match mode.as_str() {
            "untracked" => {
                let full = Path::new(&repo).join(&path);
                let bytes = std::fs::read(&full).map_err(|e| e.to_string())?;
                if bytes.contains(&0) {
                    return Ok(Diff { text: String::new(), binary: true, truncated: false });
                }
                let content = String::from_utf8_lossy(&bytes);
                let lines: Vec<&str> = content.lines().collect();
                // 和 git diff 一樣的完整檔頭，逐行暫存時組出的 patch 才能直接套用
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
            "staged" => with_paths(ws(vec!["diff".into(), "--cached".into(), "-M".into(), "--no-ext-diff".into()])),
            "unstaged" => with_paths(ws(vec!["diff".into(), "--no-ext-diff".into()])),
            "commit" => {
                let h = hash.ok_or(tr!("缺少提交編號", "Missing commit hash"))?;
                let parent = format!("{h}^1");
                if git(&repo, &["rev-parse", "--verify", "-q", &parent]).is_ok() {
                    with_paths(ws(vec!["diff".into(), "-M".into(), "--no-ext-diff".into(), parent, h]))
                } else {
                    with_paths(ws(vec!["show".into(), "--format=".into(), "--no-ext-diff".into(), h]))
                }
            }
            _ => return Err(trf!("未知的差異模式：{mode}", "Unknown diff mode: {mode}")),
        };
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        Ok(finish_diff(git(&repo, &refs)?))
    })
    .await
}

// ---------- 寫入操作 ----------

fn with_paths<'a>(base: &[&'a str], paths: &'a [String]) -> Vec<&'a str> {
    let mut a = base.to_vec();
    a.push("--");
    a.extend(paths.iter().map(String::as_str));
    a
}

#[tauri::command]
pub async fn stage(repo: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || {
        if paths.is_empty() {
            // 全部暫存時跳過還在衝突的檔案，免得連同衝突標記一起被標成已解決
            // （add -A 的排除條件管不到衝突中的檔案，只能列出其餘要暫存的檔案）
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
pub async fn unstage(repo: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || {
        let has_head = git(&repo, &["rev-parse", "--verify", "-q", "HEAD"]).is_ok();
        match (has_head, paths.is_empty()) {
            // 合併／rebase 中不帶路徑的 reset 會結束整個操作，改成只重設已暫存的檔案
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
            // 初始提交前沒有 HEAD，只能從索引移除
            (false, true) => git(&repo, &["rm", "--cached", "-r", "-q", "."])?,
            (false, false) => git(&repo, &with_paths(&["rm", "--cached", "-r", "-q"], &paths))?,
        };
        Ok(())
    })
    .await
}

/// 捨棄工作目錄的變更。tracked 還原成暫存區版本，untracked 直接刪除。
#[tauri::command]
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

/// 把未追蹤的檔案標成「打算加入」（git add -N），之後就能像一般修改一樣逐行暫存。
#[tauri::command]
pub async fn intent_to_add(repo: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || {
        git(&repo, &with_paths(&["add", "-N"], &paths))?;
        Ok(())
    })
    .await
}

/// 套用部分差異：cached 套到暫存區、否則套到工作目錄；reverse 為反向套用（取消暫存、捨棄）。
#[tauri::command]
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
        // 逐行捨棄：可以復原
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

/// 提交被擋下時錯誤訊息的開頭，前端靠它判斷要不要問使用者「仍要提交」。
pub fn markers_err() -> &'static str {
    tr!("暫存的檔案裡還有衝突標記", "Staged files still contain conflict markers")
}

#[tauri::command]
pub async fn commit(repo: String, message: String, amend: bool, allow_markers: bool) -> Result<(), String> {
    blocking(move || {
        if !allow_markers {
            // git diff --check 有問題時結束碼非零，所以直接看輸出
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

/// 從遠端分支建立同名的本機追蹤分支並切換過去。
#[tauri::command]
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

/// 刪除本機分支；force 為 true 時連未合併的也刪。
#[tauri::command]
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

#[derive(serde::Deserialize)]
pub struct BranchDeletion {
    pub name: String,
    pub force: bool,
}

#[derive(Serialize)]
pub struct BranchDeleteOutcome {
    pub name: String,
    pub error: Option<String>,
}

/// 一次刪除多個本機分支。一個失敗不影響其他的，回傳每個的結果；至少刪成一個才記成一步復原。
#[tauri::command]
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

/// 刪除遠端上的分支。
#[tauri::command]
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

// ---------- 標籤與分支 ----------

/// 推送與刪除遠端時用哪個遠端：分支有上游用上游的遠端，否則 origin，沒有就第一個。
pub(crate) fn pick_remote(repo: &str, branch: Option<&str>) -> Option<String> {
    let remotes: Vec<String> = git(repo, &["remote"]).ok()?.lines().map(String::from).collect();
    if let Some(b) = branch {
        if let Ok(r) = git(repo, &["config", "--get", &format!("branch.{b}.remote")]) {
            let r = r.trim();
            if remotes.iter().any(|x| x == r) {
                return Some(r.to_string());
            }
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

/// 檢查標籤或分支名稱（kind：tag | branch）；沒問題回 None，否則回白話說明。
#[tauri::command]
pub async fn check_ref_name(repo: String, kind: String, name: String) -> Result<Option<String>, String> {
    blocking(move || Ok(ref_name_error(&repo, &kind, &name))).await
}

/// 遠端上有哪些標籤；沒有遠端回空清單，連不上回 None（前端當作「不知道」）。
#[tauri::command]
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

/// 遠端那一步的結果：error 為 None 表示成功。
#[derive(Serialize, Debug, PartialEq, Eq)]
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

/// 建立標籤；message 有字就建附註標籤。push 時推到遠端，推送失敗不算整個失敗。
#[tauri::command]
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

/// 把一個標籤推到遠端，回傳遠端名稱。
#[tauri::command]
pub async fn push_tag(repo: String, name: String) -> Result<String, String> {
    blocking(move || {
        let remote = pick_remote(&repo, None).ok_or(tr!("這個儲存庫沒有設定遠端", "This repository has no remote"))?;
        git(&repo, &["push", &remote, &format!("refs/tags/{name}")])?;
        Ok(remote)
    })
    .await
}

/// 刪除本機標籤；remote 時也從遠端刪除，遠端失敗不算整個失敗。
#[tauri::command]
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

/// 改名結果：remote 有值表示試過改遠端；push_error／delete_error 分別是推送新名稱、刪除舊名稱失敗的原因。
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RenameResult {
    remote: Option<String>,
    push_error: Option<String>,
    delete_error: Option<String>,
}

/// 本機分支改名；remote 時推送新名稱、刪除遠端舊名稱並改追蹤新名稱（上游名稱必須和舊名相同）。
#[tauri::command]
pub async fn rename_branch(repo: String, old: String, new: String, remote: bool) -> Result<RenameResult, String> {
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
        if let Some(e) = ref_name_error(&repo, "branch", &new) {
            return Err(e);
        }
        let detail = Detail { from: Some(old.clone()), to: Some(new.clone()), remote: upstream_remote.clone(), ..Default::default() };
        track(&repo, Kind::RenameBranch, detail, false, || {
            git(&repo, &["branch", "-m", &old, &new])?;
            Ok(())
        })?;
        let mut res = RenameResult { remote: upstream_remote.clone(), push_error: None, delete_error: None };
        if let Some(rm) = upstream_remote {
            res.push_error = git(&repo, &["push", "-u", &rm, &format!("refs/heads/{new}:refs/heads/{new}")]).err();
            if res.push_error.is_none() {
                res.delete_error = git(&repo, &["push", &rm, "--delete", &format!("refs/heads/{old}")]).err();
            }
        }
        Ok(res)
    })
    .await
}

/// 設定上游（upstream 是遠端分支全名，例如 origin/main）；None 為不追蹤。
#[tauri::command]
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
pub async fn fetch(repo: String) -> Result<(), String> {
    blocking(move || {
        git(&repo, &["fetch", "--all", "--prune"])?;
        Ok(())
    })
    .await
}

/// 背景定時擷取：需要輸入帳密的遠端直接失敗，不跳登入視窗；不碰分支和工作目錄
#[tauri::command]
pub async fn auto_fetch(repo: String) -> Result<(), String> {
    blocking(move || {
        let quiet = [("GCM_INTERACTIVE", "never"), ("SSH_ASKPASS_REQUIRE", "never"), ("GIT_ASKPASS", "")];
        git_env(&repo, &["fetch", "--all", "--prune", "--quiet"], &quiet)?;
        Ok(())
    })
    .await
}

/// 能快轉就快轉，不能就合併（GitKraken 的預設行為）。
#[tauri::command]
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
pub async fn stash_pop(repo: String, name: Option<String>) -> Result<(), String> {
    blocking(move || {
        let mut args = vec!["stash", "pop"];
        if let Some(n) = name.as_deref() {
            args.push(n);
        }
        // 記下取出的是哪一筆，復原時才放回同一筆
        let sha = git(&repo, &["rev-parse", "--verify", "-q", name.as_deref().unwrap_or("stash@{0}")]).ok().map(|s| s.trim().to_string());
        track(&repo, Kind::StashPop, Detail { subject: name.clone(), sha, ..Default::default() }, true, || {
            git(&repo, &args)?;
            Ok(())
        })
    })
    .await
}

// ---------- 衝突 ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFile {
    /// 工作目錄裡含衝突標記的內容；二進位或檔案已不存在時為 None
    text: Option<String>,
    binary: bool,
    /// 目前這邊（ours）有沒有這個檔案；false 代表這邊刪掉了
    ours: bool,
    theirs: bool,
}

#[tauri::command]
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
                // 不是 UTF-8 就不在編輯器裡改，免得存回去時弄壞編碼
                Err(_) => (None, true),
            },
        };
        Ok(ConflictFile { text, binary, ours, theirs })
    })
    .await
}

/// 寫入解決後的內容並暫存，等於標記為已解決。
#[tauri::command]
pub async fn resolve_conflict(repo: String, path: String, content: String) -> Result<(), String> {
    blocking(move || {
        std::fs::write(Path::new(&repo).join(&path), content).map_err(|e| e.to_string())?;
        git(&repo, &["add", "--", &path])?;
        Ok(())
    })
    .await
}

/// 整個檔案採用其中一邊。side 為 "ours" 或 "theirs"；那邊刪掉了檔案就刪除。
#[tauri::command]
pub async fn resolve_side(repo: String, path: String, side: String) -> Result<(), String> {
    blocking(move || {
        let stage = match side.as_str() {
            "ours" => "2",
            "theirs" => "3",
            _ => return Err(trf!("不明的一邊：{side}", "Unknown side: {side}")),
        };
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

/// 目前還在衝突中的檔案。
fn unmerged(repo: &str) -> Result<Vec<String>, String> {
    let mut list: Vec<String> = git(repo, &["ls-files", "-u", "-z"])?
        .split('\0')
        .filter_map(|e| e.split_once('\t').map(|(_, p)| p.to_string()))
        .collect();
    list.dedup();
    Ok(list)
}

/// 索引裡記得解決前衝突狀態（resolve-undo）、而且目前不在衝突中的檔案。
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

/// 取消解決：把檔案恢復成解決前的衝突狀態，內容檔重新寫入衝突標記。
#[tauri::command]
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
                // 一邊刪除的衝突：把還存在的那一邊放回工作目錄
                (true, false) => git(&repo, &["checkout", "--ours", "--", p])?,
                (false, true) => git(&repo, &["checkout", "--theirs", "--", p])?,
                (false, false) => String::new(),
            };
        }
        Ok(())
    })
    .await
}

/// 中止進行中的合併／rebase／cherry-pick／還原。
#[tauri::command]
pub async fn abort_operation(repo: String) -> Result<(), String> {
    blocking(move || {
        let op = operation_of(&repo)?.ok_or(tr!("目前沒有進行中的合併或 rebase", "No merge or rebase in progress"))?;
        // rebase 的中止會重設整個工作區（合併、cherry-pick、revert 的中止會保留沒加入的改動）
        let lost = if op == "rebase" { crate::organize::unstaged(&repo) } else { vec![] };
        if !lost.is_empty() {
            let files = lost.join("\n");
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

/// 衝突解決後繼續：合併用預設訊息提交，其餘執行 --continue，都不開編輯器。
#[tauri::command]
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
            // 解決後和目前分支一模一樣：git 會停在「空的提交」要人下指令，這裡直接跳過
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

// ---------- 拖放合併 ----------

/// 前端靠這段訊息找出合併前自動存入的暫存。
pub const AUTO_STASH_MSG: &str = "Kumiko：拖放合併前自動存入"; // i18n-ok 寫進 git 的暫存訊息，前端靠它認出來

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MergePreview {
    /// merge：兩邊都有新提交；ff：目標可以直接往前移；included：目標已包含來源
    kind: &'static str,
    source_only: u32,
    target_only: u32,
    /// 目標不是目前分支，要先切換
    need_switch: bool,
    /// 已追蹤的檔案有未提交的變更（未追蹤檔不算）
    dirty: bool,
}

/// 分支名（本機或遠端）→ 提交。
fn commit_of(r: &Repository, name: &str) -> Result<Oid, String> {
    r.revparse_single(name)
        .and_then(|o| o.peel_to_commit())
        .map(|c| c.id())
        .map_err(|_| trf!("找不到分支 {name}", "Branch {name} not found"))
}

/// 進行中的操作的中文名稱（合併、重定基底…）；沒有就 None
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
pub async fn merge_preview(repo: String, source: String, target: String) -> Result<MergePreview, String> {
    blocking(move || {
        let r = Repository::open(&repo).map_err(e2s)?;
        r.find_branch(&target, BranchType::Local).map_err(|_| trf!("只能合併進本機分支，{target} 不是本機分支", "Can only merge into a local branch; {target} isn't one"))?;
        let (s, t) = (commit_of(&r, &source)?, commit_of(&r, &target)?);
        let (so, to) = r.graph_ahead_behind(s, t).map_err(e2s)?;
        let kind = if so == 0 { "included" } else if to == 0 { "ff" } else { "merge" };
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

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MergeOutcome {
    /// 停在合併中等使用者解決衝突
    conflict: bool,
    /// 合併前存入了暫存區
    stashed: bool,
    /// 合併成功但取出暫存時衝突，暫存還留著
    pop_failed: bool,
}

/// 把 source 合併進本機分支 target：需要時先存入暫存區、切換，合併成功再取出。
/// 衝突時停在合併中，暫存區不取出，留給使用者完成或中止合併後再處理。
#[tauri::command]
/// message 有字時用它當合併提交的訊息（衝突時留在 MERGE_MSG，完成合併時沿用）；空白或 None 用 git 預設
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
        // 合併沒開始就失敗：把暫存放回去再回報
        let bail = |e: String| -> Result<MergeOutcome, String> {
            if stashed {
                let _ = git(repo, &["stash", "pop"]);
            }
            Err(e)
        };
        if current_branch(repo).as_deref() != Some(target) {
            if let Err(e) = git(repo, &["switch", target]) {
                return bail(e);
            }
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
