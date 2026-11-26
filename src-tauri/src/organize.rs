//! 整理提交（互動式 rebase，介面不提 rebase）：列出可整理的範圍、照前端排好的清單套用、
//! 衝突後的繼續／放棄。做法是 `git rebase -i`，待辦清單與訊息由 Kumiko 先準備好：
//! `GIT_SEQUENCE_EDITOR` 換掉待辦，`GIT_EDITOR` 跑 `<gitdir>/kumiko/organize/editor.sh`，
//! 它讀 `rebase-merge/done` 最後一行的提交編號，有 `msgs/<編號>` 就換上那則訊息。
use crate::commands::{blocking, operation_name, tree_changes};
use crate::git::{git, run_env};
use crate::undo::{self, Detail, Kind, Mark, State};
use git2::{Oid, Repository};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// 一次最多列幾筆
const MAX: usize = 100;
/// 鎖住區最多列幾筆
const LOCKED: usize = 3;
/// 跟前端 `src/refs.ts` 的 BASE_NAMES 同一份名單
const BASE_NAMES: [&str; 5] = ["main", "master", "development", "develop", "trunk"];

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OrgCommit {
    pub sha: String,
    pub subject: String,
    pub body: String,
    /// 前 3 個改到的檔案
    pub files: Vec<String>,
    pub more_files: u32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Locked {
    pub sha: String,
    pub subject: String,
    /// pushed：已在遠端；base：在主幹上；merge：合併提交或更早
    pub reason: &'static str,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct OrgRange {
    pub branch: String,
    /// 打開時的 HEAD，套用時比對
    pub head: String,
    /// 最舊那筆的父提交；None＝到根提交
    pub base: Option<String>,
    /// 圖解底部的字
    pub base_label: String,
    /// 新的在前
    pub commits: Vec<OrgCommit>,
    /// 超過上限、這次不能整理的筆數
    pub older: u32,
    pub locked: Vec<Locked>,
    /// 其他本機分支也包含其中幾筆
    pub shared: Vec<(String, u32)>,
    /// 不能打開的原因
    pub blocked: Option<String>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    /// 由舊到新；第一筆是合併後留下的那筆
    pub shas: Vec<String>,
    /// 完整的新訊息；None＝不改
    pub message: Option<String>,
    pub drop: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OrgResult {
    pub before: u32,
    pub after: u32,
    /// 整理後變空、被丟掉的提交
    pub emptied: u32,
    /// 停在衝突
    pub stopped: bool,
    /// 未提交的改動放回去時衝突，留在暫存清單
    pub stash_kept: bool,
}

/// 停在衝突時留下的標記，繼續時靠它認出是整理提交
#[derive(Serialize, Deserialize, Clone, Debug)]
struct Pending {
    orig_head: String,
    branch: String,
    base: Option<String>,
    before_count: u32,
    /// 預計留下幾筆（算變空丟掉的筆數用）
    want: u32,
    before: State,
    m0: Option<Mark>,
    /// 開始前暫存清單最上面那筆；結束時多了一筆＝自動收起的改動放不回去、留在清單裡
    #[serde(default)]
    stash_top: Option<String>,
}

fn e2s(e: git2::Error) -> String {
    e.message().to_string()
}

fn dir(repo: &str) -> Result<PathBuf, String> {
    Ok(PathBuf::from(undo::git_dir(repo)?).join("kumiko").join("organize"))
}

fn first_line(msg: &str) -> String {
    msg.lines().next().unwrap_or("").to_string()
}

fn body_of(msg: &str) -> String {
    msg.split_once('\n').map(|(_, b)| b.trim_start_matches(['\n', '\r']).trim_end().to_string()).unwrap_or_default()
}

/// 不算進「未推送」的提交：所有遠端分支，加上目前分支以外的主幹與主幹的上游
fn hide(r: &Repository, walk: &mut git2::Revwalk, branch: &str) -> Result<(), String> {
    walk.hide_glob("refs/remotes/*").map_err(e2s)?;
    for n in BASE_NAMES.iter().filter(|n| **n != branch) {
        if let Ok(b) = r.find_branch(n, git2::BranchType::Local) {
            if let Some(o) = b.get().target() {
                walk.hide(o).map_err(e2s)?;
            }
            if let Some(o) = b.upstream().ok().and_then(|u| u.get().target()) {
                walk.hide(o).map_err(e2s)?;
            }
        }
    }
    Ok(())
}

/// 從 HEAD 沿第一個父提交往回走，回傳 (可整理的提交，新的在前；停在的合併提交)。
/// 只要 limit 筆時（工具列的筆數）走到就停。
fn walk(r: &Repository, head: Oid, branch: &str, limit: Option<usize>) -> Result<(Vec<Oid>, Option<Oid>), String> {
    let mut w = r.revwalk().map_err(e2s)?;
    w.simplify_first_parent().map_err(e2s)?;
    w.push(head).map_err(e2s)?;
    hide(r, &mut w, branch)?;
    let mut out = vec![];
    for id in w {
        let id = id.map_err(e2s)?;
        if r.find_commit(id).map_err(e2s)?.parent_count() > 1 {
            return Ok((out, Some(id)));
        }
        out.push(id);
        if limit.is_some_and(|l| out.len() >= l) {
            break;
        }
    }
    Ok((out, None))
}

fn blocked_reason(repo: &str, r: &Repository) -> Result<Option<String>, String> {
    let Ok(h) = r.head() else {
        return Ok(Some(tr!("還沒有任何提交", "There are no commits yet").into()));
    };
    if !h.is_branch() {
        return Ok(Some(tr!("目前不在分支上，不能整理提交", "Not on a branch, so commits can't be cleaned up").into()));
    }
    if let Some(op) = operation_name(repo)? {
        return Ok(Some(trf!("正在{op}，請先完成或中止", "A {op} is in progress; finish or abort it first")));
    }
    Ok(None)
}

fn nothing() -> String {
    tr!("沒有可以整理的提交（都已推送或在主幹上）", "No commits to clean up (all are pushed or on the main branch)").into()
}

/// 工具列按鈕的筆數（最多 100）
pub fn count(repo: &str) -> Result<u32, String> {
    let r = Repository::open(repo).map_err(e2s)?;
    if blocked_reason(repo, &r)?.is_some() {
        return Ok(0);
    }
    let h = r.head().map_err(e2s)?;
    let head = h.target().ok_or_else(nothing)?;
    Ok(walk(&r, head, h.shorthand().unwrap_or(""), Some(MAX))?.0.len() as u32)
}

pub fn range_of(repo: &str) -> Result<OrgRange, String> {
    let r = Repository::open(repo).map_err(e2s)?;
    if let Some(b) = blocked_reason(repo, &r)? {
        return Ok(OrgRange { blocked: Some(b), ..Default::default() });
    }
    let h = r.head().map_err(e2s)?;
    let branch = h.shorthand().unwrap_or("").to_string();
    let head = h.target().ok_or_else(nothing)?;
    let (mut ids, merge) = walk(&r, head, &branch, None)?;
    let older = ids.len().saturating_sub(MAX) as u32;
    ids.truncate(MAX);
    let mut o = OrgRange { branch: branch.clone(), head: head.to_string(), older, ..Default::default() };
    let Some(&oldest) = ids.last() else {
        o.blocked = Some(nothing());
        return Ok(o);
    };
    let base = r.find_commit(oldest).map_err(e2s)?.parent_id(0).ok();
    o.base = base.map(|b| b.to_string());

    for id in &ids {
        let c = r.find_commit(*id).map_err(e2s)?;
        let msg = c.message().unwrap_or("");
        let tree = c.tree().map_err(e2s)?;
        let ptree = c.parent(0).ok().and_then(|p| p.tree().ok());
        let files: Vec<String> = tree_changes(&r, ptree.as_ref(), &tree)?.into_iter().map(|f| f.path).collect();
        o.commits.push(OrgCommit {
            sha: id.to_string(),
            subject: first_line(msg),
            body: body_of(msg),
            more_files: files.len().saturating_sub(3) as u32,
            files: files.into_iter().take(3).collect(),
        });
    }

    // 鎖住區：停在合併提交就從它開始，否則從範圍起點開始
    if older == 0 {
        let start = merge.or(base);
        let reason = match (merge, base) {
            (Some(_), _) => "merge",
            (None, Some(b)) if pushed(repo, &b.to_string()) => "pushed",
            _ => "base",
        };
        let mut cur = start;
        while let Some(id) = cur {
            if o.locked.len() >= LOCKED {
                break;
            }
            let c = r.find_commit(id).map_err(e2s)?;
            o.locked.push(Locked { sha: id.to_string(), subject: first_line(c.message().unwrap_or("")), reason });
            cur = c.parent_id(0).ok();
        }
    }

    o.base_label = match base {
        None => tr!("最早的提交", "the first commit").into(),
        Some(b) => label_for(&r, b, &branch).unwrap_or_else(|| b.to_string()[..7].to_string()),
    };

    // 其他本機分支也包含其中幾筆：分岔點在範圍裡的位置
    for b in r.branches(Some(git2::BranchType::Local)).map_err(e2s)? {
        let (b, _) = b.map_err(e2s)?;
        let (Ok(Some(name)), Some(tip)) = (b.name(), b.get().target()) else { continue };
        if name == branch {
            continue;
        }
        let Ok(mb) = r.merge_base(tip, head) else { continue };
        if let Some(i) = ids.iter().position(|x| *x == mb) {
            o.shared.push((name.to_string(), (ids.len() - i) as u32));
        }
    }
    Ok(o)
}

fn pushed(repo: &str, sha: &str) -> bool {
    git(repo, &["for-each-ref", "--count=1", "--format=x", "--contains", sha, "refs/remotes"]).is_ok_and(|s| !s.trim().is_empty())
}

/// 範圍起點的名字：上游、主幹（本機或 origin/）剛好指在那裡就用它的名字
fn label_for(r: &Repository, base: Oid, branch: &str) -> Option<String> {
    let mut names = vec![];
    if let Ok(b) = r.find_branch(branch, git2::BranchType::Local) {
        if let Ok(Some(u)) = b.upstream().map(|u| u.name().ok().flatten().map(String::from)) {
            names.push(u);
        }
    }
    for n in BASE_NAMES {
        names.push(n.to_string());
        names.push(format!("origin/{n}"));
    }
    names.into_iter().find(|n| r.revparse_single(n).ok().and_then(|o| o.peel_to_commit().ok()).is_some_and(|c| c.id() == base))
}

// ---------- 套用 ----------

fn stale() -> String {
    tr!("分支在你整理時變動了，請重新打開", "The branch changed while you were cleaning up; please open it again").into()
}

/// 包在單引號裡給 sh 用
fn quote(p: &Path) -> String {
    format!("'{}'", p.to_string_lossy().replace('\\', "/").replace('\'', r"'\''"))
}

fn env_for(d: &Path) -> Vec<(String, String)> {
    vec![
        ("GIT_SEQUENCE_EDITOR".into(), format!("sh {}", quote(&d.join("sequence.sh")))),
        ("GIT_EDITOR".into(), format!("sh {}", quote(&d.join("editor.sh")))),
    ]
}

/// git 預設把 `#` 開頭的行當註解刪掉，議題編號、Markdown 標題會不見。
/// 換成訊息裡不會出現的控制字元：git 自己的註解（衝突清單等）照樣用它寫、照樣被刪。
const COMMENT: &str = "core.commentChar=\u{1}";

fn run_rebase(repo: &str, d: &Path, args: &[&str]) -> Result<crate::git::Output, String> {
    let env = env_for(d);
    let env: Vec<(&str, &str)> = env.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    let args: Vec<&str> = ["-c", COMMENT].into_iter().chain(args.iter().copied()).collect();
    run_env(repo, &args, None, &env)
}

/// 由舊到新的待辦清單；msgs 是要換上的訊息（提交編號 → 訊息）
pub fn todo_of(groups: &[Group]) -> (String, Vec<(String, String)>) {
    let mut lines = vec![];
    let mut msgs = vec![];
    for g in groups {
        if g.drop {
            lines.extend(g.shas.iter().map(|s| format!("drop {s}")));
            continue;
        }
        let first = &g.shas[0];
        match &g.message {
            Some(m) => {
                lines.push(format!("reword {first}"));
                msgs.push((first.clone(), m.clone()));
            }
            None => lines.push(format!("pick {first}")),
        }
        lines.extend(g.shas[1..].iter().map(|s| format!("fixup {s}")));
    }
    (lines.join("\n") + "\n", msgs)
}

/// 換掉待辦，並在 rebase-merge 裡留一個記號：終端機放棄後 git 會連同資料夾刪掉，
/// 之後別人開始的 rebase 就不會被當成整理提交
fn sequence_script(d: &Path) -> String {
    format!("#!/bin/sh\ncat {} > \"$1\" && : > \"$(dirname \"$1\")/{MARK}\"\n", quote(&d.join("todo")))
}

const MARK: &str = "kumiko-organize";

fn editor_script(d: &Path, gitdir: &Path) -> String {
    format!(
        "#!/bin/sh\n# Kumiko organize: use the prepared message if there is one\nd={}\nid=$(tail -n 1 {}/done | cut -d ' ' -f 2)\nif [ -n \"$id\" ] && [ -f \"$d/msgs/$id\" ]; then cat \"$d/msgs/$id\" > \"$1\"; fi\n",
        quote(d),
        quote(&gitdir.join("rebase-merge")),
    )
}

/// 範圍內現在有幾筆（從 base 到 HEAD）
fn count_since(repo: &str, base: &Option<String>) -> u32 {
    let spec = match base {
        Some(b) => format!("{b}..HEAD"),
        None => "HEAD".into(),
    };
    git(repo, &["rev-list", "--count", &spec]).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0)
}

/// rebase 結束：記一筆「整理提交」、刪掉標記
fn finish(repo: &str, p: &Pending) -> OrgResult {
    let stash_kept = stash_top(repo) != p.stash_top;
    let after = count_since(repo, &p.base);
    let detail = Detail { branch: Some(p.branch.clone()), subject: Some(format!("{} → {after}", p.before_count)), ..Default::default() };
    undo::record_from(repo, Kind::Organize, detail, p.before.clone(), p.m0.clone());
    clear(repo);
    OrgResult { before: p.before_count, after, emptied: p.want.saturating_sub(after), stopped: false, stash_kept }
}

/// 不讀 git 的話（各版本措辭不同），直接看暫存清單
fn stash_top(repo: &str) -> Option<String> {
    git(repo, &["rev-parse", "-q", "--verify", "refs/stash"]).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn rebasing(repo: &str) -> bool {
    crate::commands::operation_of(repo).ok().flatten() == Some("rebase")
}

/// git 的話：hook 和錯誤在 stderr，git 拒絕繼續時在 stdout。去掉進度「Rebasing (1/3)」、
/// 「Could not apply」和教人下指令的提示（Kumiko 會自己處理，提示不適用）
fn reason(out: &crate::git::Output) -> String {
    const HINTS: [&str; 5] = ["hint:", "Could not apply", "You can amend", "git commit --amend", "Once you are satisfied"];
    let pick = |text: &str| {
        let paras: Vec<String> = text
            .split("\n\n")
            .map(|para| {
                let lines: Vec<&str> = para
                    .lines()
                    .map(|l| l.rsplit('\r').next().unwrap_or(l).trim())
                    .filter(|l| !l.is_empty() && !l.contains("git rebase --continue") && !HINTS.iter().any(|h| l.starts_with(h)))
                    .collect();
                lines.join("\n")
            })
            .filter(|p| !p.is_empty())
            .collect();
        paras.join("\n\n")
    };
    let err = pick(&out.stderr);
    if err.is_empty() { pick(&String::from_utf8_lossy(&out.stdout)) } else { err }
}

/// 已追蹤、但沒加入的改動（不含衝突檔）。`rebase --abort` 會把它們洗掉，所以有這些就不能放棄。
pub fn unstaged(repo: &str) -> Vec<String> {
    let names = |args: &[&str]| -> Vec<String> {
        git(repo, args).map(|s| s.split('\0').filter(|f| !f.is_empty()).map(String::from).collect()).unwrap_or_default()
    };
    let conflicts = names(&["diff", "--name-only", "--diff-filter=U", "-z"]);
    names(&["diff", "--name-only", "-z"]).into_iter().filter(|f| !conflicts.contains(f)).collect()
}

/// rebase 停下來了。有衝突檔案就等 user 解決；有沒加入的改動（git 拒絕繼續）就停在原處請 user 處理；
/// 其他原因（例如 hook 擋下新訊息）繼續下去新訊息會默默不見，所以放棄整理、回到原樣，把 git 的話給 user。
fn on_stop(repo: &str, p: &Pending, out: &crate::git::Output, m: Option<Mark>, continuing: bool) -> Result<OrgResult, String> {
    let conflicted = git(repo, &["ls-files", "-u"]).map_or(true, |s| !s.trim().is_empty());
    let dirty = if conflicted { vec![] } else { unstaged(repo) };
    let give_up = !conflicted && dirty.is_empty();
    if give_up {
        let _ = git(repo, &["rebase", "--abort"]);
        clear(repo);
    }
    undo::cover(repo, m);
    if conflicted {
        if continuing && out.code != 0 {
            return Err(reason(out));
        }
        return Ok(OrgResult { before: p.before_count, after: 0, emptied: 0, stopped: true, stash_kept: false });
    }
    if !dirty.is_empty() {
        let files = dirty.join("\n");
        return Err(trf!("還有改動沒加入，git 不能繼續：\n{files}\n要放進這筆就加入，不要就還原，再按繼續。",
            "Some changes aren't staged, so git can't continue:\n{files}\nStage them to include them, or discard them, then continue."
        ));
    }
    let why = reason(out);
    Err(if continuing {
        trf!("整理沒有套用，分支維持原樣，解好的衝突也一併放棄。git 停下來的原因：\n{why}",
            "Nothing was changed, and the conflicts you resolved were discarded. Git stopped because:\n{why}"
        )
    } else {
        trf!("整理沒有套用，分支維持原樣。git 停下來的原因：\n{why}", "Nothing was changed. Git stopped because:\n{why}")
    })
}

pub fn apply(repo: &str, head: &str, base: Option<&str>, groups: &[Group]) -> Result<OrgResult, String> {
    let o = range_of(repo)?;
    if let Some(b) = o.blocked {
        return Err(b);
    }
    if o.head != head || o.base.as_deref() != base {
        return Err(stale());
    }
    // 邊界把關：清單要剛好是範圍裡的每一筆各一次，否則少的那筆會被 git 默默丟掉
    let mut want: Vec<&str> = o.commits.iter().map(|c| c.sha.as_str()).collect();
    let mut got: Vec<&str> = groups.iter().flat_map(|g| g.shas.iter().map(String::as_str)).collect();
    want.sort();
    got.sort();
    if want != got || groups.iter().any(|g| g.shas.is_empty()) {
        return Err(stale());
    }

    let gitdir = PathBuf::from(undo::git_dir(repo)?);
    let d = dir(repo)?;
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join("msgs")).map_err(|e| e.to_string())?;
    let (todo, msgs) = todo_of(groups);
    let w = |p: PathBuf, s: &str| std::fs::write(p, s).map_err(|e| e.to_string());
    w(d.join("todo"), &todo)?;
    for (sha, m) in &msgs {
        w(d.join("msgs").join(sha), &format!("{}\n", m.trim_end()))?;
    }
    w(d.join("editor.sh"), &editor_script(&d, &gitdir))?;
    w(d.join("sequence.sh"), &sequence_script(&d))?;
    let p = Pending {
        orig_head: head.to_string(),
        branch: o.branch.clone(),
        base: o.base.clone(),
        before_count: o.commits.len() as u32,
        want: groups.iter().filter(|g| !g.drop).count() as u32,
        before: undo::capture(repo)?,
        m0: undo::top(repo),
        stash_top: stash_top(repo),
    };
    w(d.join("state.json"), &serde_json::to_string(&p).map_err(|e| e.to_string())?)?;

    let mut args = vec![
        "-c", "rebase.updateRefs=false",
        "-c", "rebase.autoSquash=false",
        "-c", "rebase.missingCommitsCheck=ignore",
        "-c", "rebase.abbreviateCommands=false",
        "rebase", "-i", "--autostash", "--empty=drop",
    ];
    args.push(base.unwrap_or("--root"));
    let out = run_rebase(repo, &d, &args)?;
    if rebasing(repo) {
        return on_stop(repo, &p, &out, p.m0.clone(), false);
    }
    if out.code != 0 {
        clear(repo);
        undo::cover(repo, p.m0.clone());
        return Err(out.stderr.trim().to_string());
    }
    Ok(finish(repo, &p))
}

// ---------- 衝突後 ----------

fn load(repo: &str) -> Option<Pending> {
    let text = std::fs::read_to_string(dir(repo).ok()?.join("state.json")).ok()?;
    serde_json::from_str(&text).ok()
}

/// 進行中的 rebase 是 Kumiko 開始的整理提交才回傳標記。
/// 對不上時不刪：剛開始套用、記號還沒寫下時狀態輪詢也會走到這裡，刪了整理就壞了。
/// 留下的舊標記無害（記號在 rebase-merge 裡，git 結束時會一起刪），下次套用前會清掉。
fn pending(repo: &str) -> Option<Pending> {
    let p = load(repo)?;
    let rm = PathBuf::from(undo::git_dir(repo).ok()?).join("rebase-merge");
    let orig = std::fs::read_to_string(rm.join("orig-head")).ok();
    (rm.join(MARK).exists() && orig.as_deref().map(str::trim) == Some(p.orig_head.as_str())).then_some(p)
}

pub fn clear(repo: &str) {
    if let Ok(d) = dir(repo) {
        let _ = std::fs::remove_dir_all(d);
    }
}

/// 整理提交中：(第幾筆, 共幾筆)
pub fn progress(repo: &str) -> Option<(u32, u32)> {
    pending(repo)?;
    let g = PathBuf::from(undo::git_dir(repo).ok()?).join("rebase-merge");
    let n = |f: &str| std::fs::read_to_string(g.join(f)).ok().and_then(|s| s.trim().parse().ok());
    Some((n("msgnum")?, n("end")?))
}

/// 衝突解決後繼續。不是整理提交就回 None，讓呼叫的人照原本流程。
pub fn continue_rebase(repo: &str) -> Option<Result<OrgResult, String>> {
    let p = pending(repo)?;
    let d = dir(repo).ok()?;
    let m = undo::top(repo);
    Some((|| {
        let out = run_rebase(repo, &d, &["rebase", "--continue"])?;
        if rebasing(repo) {
            return on_stop(repo, &p, &out, m, true);
        }
        if out.code != 0 {
            clear(repo);
            undo::cover(repo, m);
            return Err(out.stderr.trim().to_string());
        }
        Ok(finish(repo, &p))
    })())
}

// ---------- 指令 ----------

#[tauri::command]
pub async fn organize_range(repo: String) -> Result<OrgRange, String> {
    blocking(move || range_of(&repo)).await
}

#[tauri::command]
pub async fn organize_count(repo: String) -> Result<u32, String> {
    blocking(move || count(&repo)).await
}

#[tauri::command]
pub async fn organize_commits(repo: String, head: String, base: Option<String>, groups: Vec<Group>) -> Result<OrgResult, String> {
    blocking(move || apply(&repo, &head, base.as_deref(), &groups)).await
}

#[cfg(test)]
#[path = "organize_tests.rs"]
mod tests;
