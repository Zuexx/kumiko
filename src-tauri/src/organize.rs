use crate::commands::{blocking, operation_name, tree_changes};
use crate::git::{git, run_env};
use crate::undo::{self, Detail, Kind, Mark, State};
use git2::{Oid, Repository};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const MAX_LISTED: usize = 100;
const LOCKED_SHOWN: usize = 3;
const FILES_SHOWN: usize = 3;
const BASE_NAMES: [&str; 5] = ["main", "master", "development", "develop", "trunk"];

#[derive(Serialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OrgCommit {
    pub sha: String,
    pub subject: String,
    pub body: String,
    pub files: Vec<String>,
    pub more_files: u32,
}

#[derive(Serialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Locked {
    pub sha: String,
    pub subject: String,
    pub reason: LockReason,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum LockReason {
    Pushed,
    Base,
    Merge,
}

#[derive(Serialize, Clone, Debug, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OrgRange {
    pub branch: String,
    pub head: String,
    pub base: Option<String>,
    pub base_label: String,
    pub commits: Vec<OrgCommit>,
    pub older: u32,
    pub locked: Vec<Locked>,
    pub shared: Vec<(String, u32)>,
    pub blocked: Option<String>,
}

#[derive(Deserialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub shas: Vec<String>,
    pub message: Option<String>,
    pub drop: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OrgResult {
    pub before: u32,
    pub after: u32,
    pub emptied: u32,
    pub stopped: bool,
    pub stash_kept: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Pending {
    orig_head: String,
    branch: String,
    base: Option<String>,
    before_count: u32,
    want: u32,
    before: State,
    m0: Option<Mark>,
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

fn hide_pushed_and_base_commits(r: &Repository, walk: &mut git2::Revwalk, branch: &str) -> Result<(), String> {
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

struct FirstParentWalk {
    organizable_newest_first: Vec<Oid>,
    stopped_at_merge: Option<Oid>,
}

fn walk_first_parents(r: &Repository, head: Oid, branch: &str, stop_after: Option<usize>) -> Result<FirstParentWalk, String> {
    let mut w = r.revwalk().map_err(e2s)?;
    w.simplify_first_parent().map_err(e2s)?;
    w.push(head).map_err(e2s)?;
    hide_pushed_and_base_commits(r, &mut w, branch)?;
    let mut out = vec![];
    for id in w {
        let id = id.map_err(e2s)?;
        if r.find_commit(id).map_err(e2s)?.parent_count() > 1 {
            return Ok(FirstParentWalk { organizable_newest_first: out, stopped_at_merge: Some(id) });
        }
        out.push(id);
        if stop_after.is_some_and(|l| out.len() >= l) {
            break;
        }
    }
    Ok(FirstParentWalk { organizable_newest_first: out, stopped_at_merge: None })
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

pub fn count(repo: &str) -> Result<u32, String> {
    let r = Repository::open(repo).map_err(e2s)?;
    if blocked_reason(repo, &r)?.is_some() {
        return Ok(0);
    }
    let h = r.head().map_err(e2s)?;
    let head = h.target().ok_or_else(nothing)?;
    Ok(walk_first_parents(&r, head, h.shorthand().unwrap_or(""), Some(MAX_LISTED))?.organizable_newest_first.len() as u32)
}

pub fn range_of(repo: &str) -> Result<OrgRange, String> {
    let r = Repository::open(repo).map_err(e2s)?;
    if let Some(b) = blocked_reason(repo, &r)? {
        return Ok(OrgRange { blocked: Some(b), ..Default::default() });
    }
    let h = r.head().map_err(e2s)?;
    let branch = h.shorthand().unwrap_or("").to_string();
    let head = h.target().ok_or_else(nothing)?;
    let FirstParentWalk { organizable_newest_first: mut ids, stopped_at_merge: merge } = walk_first_parents(&r, head, &branch, None)?;
    let older = ids.len().saturating_sub(MAX_LISTED) as u32;
    ids.truncate(MAX_LISTED);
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
            more_files: files.len().saturating_sub(FILES_SHOWN) as u32,
            files: files.into_iter().take(FILES_SHOWN).collect(),
        });
    }

    if older == 0 {
        let start = merge.or(base);
        let reason = match (merge, base) {
            (Some(_), _) => LockReason::Merge,
            (None, Some(b)) if pushed(repo, &b.to_string()) => LockReason::Pushed,
            _ => LockReason::Base,
        };
        let mut cur = start;
        while let Some(id) = cur {
            if o.locked.len() >= LOCKED_SHOWN {
                break;
            }
            let c = r.find_commit(id).map_err(e2s)?;
            o.locked.push(Locked { sha: id.to_string(), subject: first_line(c.message().unwrap_or("")), reason });
            cur = c.parent_id(0).ok();
        }
    }

    o.base_label = match base {
        None => tr!("最早的提交", "the first commit").into(),
        Some(b) => upstream_or_base_branch_pointing_at(&r, b, &branch).unwrap_or_else(|| b.to_string()[..7].to_string()),
    };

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

fn upstream_or_base_branch_pointing_at(r: &Repository, base: Oid, branch: &str) -> Option<String> {
    let mut names = vec![];
    if let Ok(b) = r.find_branch(branch, git2::BranchType::Local)
        && let Ok(Some(u)) = b.upstream().map(|u| u.name().ok().flatten().map(String::from)) {
        names.push(u);
    }
    for n in BASE_NAMES {
        names.push(n.to_string());
        names.push(format!("origin/{n}"));
    }
    names.into_iter().find(|n| r.revparse_single(n).ok().and_then(|o| o.peel_to_commit().ok()).is_some_and(|c| c.id() == base))
}

fn stale() -> String {
    tr!("分支在你整理時變動了，請重新打開", "The branch changed while you were cleaning up; please open it again").into()
}

fn sh_single_quoted(p: &Path) -> String {
    format!("'{}'", p.to_string_lossy().replace('\\', "/").replace('\'', r"'\''"))
}

fn env_for(d: &Path) -> Vec<(String, String)> {
    vec![
        ("GIT_SEQUENCE_EDITOR".into(), format!("sh {}", sh_single_quoted(&d.join("sequence.sh")))),
        ("GIT_EDITOR".into(), format!("sh {}", sh_single_quoted(&d.join("editor.sh")))),
    ]
}

const COMMENT_CHAR_NEVER_IN_MESSAGES: &str = "core.commentChar=\u{1}";

fn groups_cover_range_exactly(range: &[OrgCommit], groups: &[Group]) -> bool {
    let mut want: Vec<&str> = range.iter().map(|c| c.sha.as_str()).collect();
    let mut got: Vec<&str> = groups.iter().flat_map(|g| g.shas.iter().map(String::as_str)).collect();
    want.sort();
    got.sort();
    want == got && groups.iter().all(|g| !g.shas.is_empty())
}

fn run_rebase(repo: &str, d: &Path, args: &[&str]) -> Result<crate::git::Output, String> {
    let env = env_for(d);
    let env: Vec<(&str, &str)> = env.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    let args: Vec<&str> = ["-c", COMMENT_CHAR_NEVER_IN_MESSAGES].into_iter().chain(args.iter().copied()).collect();
    run_env(repo, &args, None, &env)
}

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

fn sequence_script(d: &Path) -> String {
    format!("#!/bin/sh\ncat {} > \"$1\" && : > \"$(dirname \"$1\")/{MARK}\"\n", sh_single_quoted(&d.join("todo")))
}

const MARK: &str = "kumiko-organize";

fn editor_script(d: &Path, gitdir: &Path) -> String {
    format!(
        "#!/bin/sh\n# Kumiko organize: use the prepared message if there is one\nd={}\nid=$(tail -n 1 {}/done | cut -d ' ' -f 2)\nif [ -n \"$id\" ] && [ -f \"$d/msgs/$id\" ]; then cat \"$d/msgs/$id\" > \"$1\"; fi\n",
        sh_single_quoted(d),
        sh_single_quoted(&gitdir.join("rebase-merge")),
    )
}

fn count_since(repo: &str, base: &Option<String>) -> u32 {
    let spec = match base {
        Some(b) => format!("{b}..HEAD"),
        None => "HEAD".into(),
    };
    git(repo, &["rev-list", "--count", &spec]).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0)
}

fn finish(repo: &str, p: &Pending) -> OrgResult {
    let stash_kept = stash_top(repo) != p.stash_top;
    let after = count_since(repo, &p.base);
    let detail = Detail { branch: Some(p.branch.clone()), subject: Some(format!("{} → {after}", p.before_count)), ..Default::default() };
    undo::record_from(repo, Kind::Organize, detail, p.before.clone(), p.m0.clone());
    clear(repo);
    OrgResult { before: p.before_count, after, emptied: p.want.saturating_sub(after), stopped: false, stash_kept }
}

fn stash_top(repo: &str) -> Option<String> {
    git(repo, &["rev-parse", "-q", "--verify", "refs/stash"]).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn rebasing(repo: &str) -> bool {
    crate::commands::operation_of(repo).ok().flatten() == Some("rebase")
}

fn git_reason_without_progress_or_hints(out: &crate::git::Output) -> String {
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

pub fn unstaged(repo: &str) -> Vec<String> {
    let names = |args: &[&str]| -> Vec<String> {
        git(repo, args).map(|s| s.split('\0').filter(|f| !f.is_empty()).map(String::from).collect()).unwrap_or_default()
    };
    let conflicts = names(&["diff", "--name-only", "--diff-filter=U", "-z"]);
    names(&["diff", "--name-only", "-z"]).into_iter().filter(|f| !conflicts.contains(f)).collect()
}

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
            return Err(git_reason_without_progress_or_hints(out));
        }
        return Ok(OrgResult { before: p.before_count, after: 0, emptied: 0, stopped: true, stash_kept: false });
    }
    if !dirty.is_empty() {
        let files = dirty.join("\n");
        return Err(trf!("還有改動沒加入，git 不能繼續：\n{files}\n要放進這筆就加入，不要就還原，再按繼續。",
            "Some changes aren't staged, so git can't continue:\n{files}\nStage them to include them, or discard them, then continue."
        ));
    }
    let why = git_reason_without_progress_or_hints(out);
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
    if !groups_cover_range_exactly(&o.commits, groups) {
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

fn load(repo: &str) -> Option<Pending> {
    let text = std::fs::read_to_string(dir(repo).ok()?.join("state.json")).ok()?;
    serde_json::from_str(&text).ok()
}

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

pub fn progress(repo: &str) -> Option<(u32, u32)> {
    pending(repo)?;
    let g = PathBuf::from(undo::git_dir(repo).ok()?).join("rebase-merge");
    let n = |f: &str| std::fs::read_to_string(g.join(f)).ok().and_then(|s| s.trim().parse().ok());
    Some((n("msgnum")?, n("end")?))
}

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

#[tauri::command]
#[specta::specta]
pub async fn organize_range(repo: String) -> Result<OrgRange, String> {
    blocking(move || range_of(&repo)).await
}

#[tauri::command]
#[specta::specta]
pub async fn organize_count(repo: String) -> Result<u32, String> {
    blocking(move || count(&repo)).await
}

#[tauri::command]
#[specta::specta]
pub async fn organize_commits(repo: String, head: String, base: Option<String>, groups: Vec<Group>) -> Result<OrgResult, String> {
    blocking(move || apply(&repo, &head, base.as_deref(), &groups)).await
}

#[cfg(test)]
#[path = "organize_tests.rs"]
mod tests;
