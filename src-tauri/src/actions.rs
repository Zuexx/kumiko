use crate::commands::{blocking, current_branch_name, operation_name, operation_of, tracked_dirty};
use crate::git::git;
use crate::undo::{track, track_if, untracked, Detail, Kind};
use serde::Serialize;

pub const ACTION_STASH_MSG: &str = verbatim!("Kumiko：操作前自動存入");

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitLine {
    pub sha: String,
    pub subject: String,
    pub pushed: bool,
}

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ActionPreview {
    pub branch: Option<String>,
    pub operation: Option<String>,
    pub is_head: bool,
    pub in_head: bool,
    pub is_merge: bool,
    pub subject: String,
    pub dirty_files: Vec<String>,
    pub replaced_files: Vec<String>,
    pub leave: Vec<CommitLine>,
    pub join: Vec<CommitLine>,
}

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ActionOutcome {
    pub conflict: bool,
    pub stashed: bool,
    pub pop_failed: bool,
}

pub(crate) fn is_ancestor(repo: &str, a: &str, b: &str) -> bool {
    git(repo, &["merge-base", "--is-ancestor", a, b]).is_ok()
}

pub(crate) fn full_sha(repo: &str, sha: &str) -> Result<String, String> {
    git(repo, &["rev-parse", "--verify", "-q", &format!("{sha}^{{commit}}")])
        .map(|s| s.trim().to_string())
        .map_err(|_| trf!("找不到提交 {sha}", "Commit {sha} not found"))
}

fn subject_of(repo: &str, sha: &str) -> Result<String, String> {
    Ok(git(repo, &["log", "-1", "--format=%s", sha])?.trim().to_string())
}

pub(crate) fn is_merge(repo: &str, sha: &str) -> Result<bool, String> {
    Ok(git(repo, &["rev-list", "--parents", "-n", "1", sha])?.split_whitespace().count() > 2)
}

fn lines(repo: &str, range: &str) -> Result<Vec<CommitLine>, String> {
    let unpushed: Option<std::collections::HashSet<String>> = git(repo, &["rev-parse", "--verify", "-q", "@{upstream}"])
        .ok()
        .map(|_| git(repo, &["rev-list", range, "--not", "@{upstream}"]))
        .transpose()?
        .map(|s| s.lines().map(String::from).collect());
    Ok(git(repo, &["log", "--format=%H%x1f%s", range])?
        .lines()
        .filter_map(|l| l.split_once('\x1f'))
        .map(|(sha, subject)| CommitLine {
            pushed: unpushed.as_ref().is_some_and(|u| !u.contains(sha)),
            sha: sha.to_string(),
            subject: subject.to_string(),
        })
        .collect())
}

fn replaced_files(repo: &str, sha: &str) -> Result<Vec<String>, String> {
    let untracked = git(repo, &["ls-files", "--others", "--exclude-standard"])?;
    if untracked.trim().is_empty() {
        return Ok(Vec::new());
    }
    let tree: std::collections::HashSet<String> = git(repo, &["ls-tree", "-r", "--name-only", sha])?.lines().map(String::from).collect();
    Ok(untracked.lines().filter(|f| tree.contains(*f)).map(String::from).collect())
}

pub(crate) fn no_operation(repo: &str) -> Result<(), String> {
    match operation_name(repo)? {
        Some(op) => Err(trf!("先完成或中止進行中的{op}", "Finish or abort the {op} in progress first")),
        None => Ok(()),
    }
}

#[tauri::command]
#[specta::specta]
pub async fn action_preview(repo: String, sha: String) -> Result<ActionPreview, String> {
    blocking(move || {
        let sha = full_sha(&repo, &sha)?;
        let head = git(&repo, &["rev-parse", "HEAD"])?.trim().to_string();
        Ok(ActionPreview {
            branch: current_branch_name(&repo),
            operation: operation_name(&repo)?.map(String::from),
            is_head: sha == head,
            in_head: is_ancestor(&repo, &sha, &head),
            is_merge: is_merge(&repo, &sha)?,
            subject: subject_of(&repo, &sha)?,
            dirty_files: git(&repo, &["diff", "--name-only", "HEAD"])?.lines().map(String::from).collect(),
            replaced_files: replaced_files(&repo, &sha)?,
            leave: lines(&repo, &format!("{sha}..{head}"))?,
            join: lines(&repo, &format!("{head}..{sha}"))?,
        })
    })
    .await
}

pub(crate) fn revert_args(repo: &str, sha: &str) -> Result<Vec<String>, String> {
    let mut a: Vec<String> = vec!["revert".into(), "--no-edit".into()];
    if is_merge(repo, sha)? {
        a.extend(["-m".into(), "1".into()]);
    }
    a.push(sha.into());
    Ok(a)
}

fn apply_commit(repo: &str, sha: &str, stash: bool, kind: Kind, args: Vec<String>, op: &str, empty: &str) -> Result<ActionOutcome, String> {
    let detail = Detail {
        branch: current_branch_name(repo),
        subject: Some(subject_of(repo, sha)?),
        sha: Some(sha.to_string()),
        ..Default::default()
    };
    track_if(repo, kind, detail, false, || {
        let stashed = stash && tracked_dirty(repo)?;
        if stashed {
            git(repo, &["stash", "push", "-m", ACTION_STASH_MSG])?;
        }
        let bail = |e: String| -> Result<ActionOutcome, String> {
            if stashed {
                let _ = git(repo, &["stash", "pop"]);
            }
            Err(e)
        };
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        let out = crate::git::run(repo, &args, None)?;
        if out.code != 0 {
            if operation_of(repo)? == Some(op) {
                if !git(repo, &["diff", "--name-only", "--diff-filter=U"])?.trim().is_empty() {
                    return Ok(ActionOutcome { conflict: true, stashed, pop_failed: false });
                }
                let _ = git(repo, &[op, "--abort"]);
                return bail(empty.into());
            }
            let msg = out.stderr.trim();
            return bail(if msg.is_empty() { String::from_utf8_lossy(&out.stdout).trim().to_string() } else { msg.to_string() });
        }
        let pop_failed = stashed && git(repo, &["stash", "pop"]).is_err();
        Ok(ActionOutcome { conflict: false, stashed, pop_failed })
    }, |o| !o.conflict)
}

#[tauri::command]
#[specta::specta]
pub async fn cherry_pick(repo: String, sha: String, stash: bool) -> Result<ActionOutcome, String> {
    blocking(move || {
        no_operation(&repo)?;
        let sha = full_sha(&repo, &sha)?;
        if is_merge(&repo, &sha)? {
            return Err(tr!("合併提交不能複製", "Merge commits can't be cherry-picked").into());
        }
        if is_ancestor(&repo, &sha, "HEAD") {
            return Err(tr!("這個提交已經在目前分支上", "This commit is already on the current branch").into());
        }
        let args = vec!["cherry-pick".into(), sha.clone()];
        apply_commit(&repo, &sha, stash, Kind::CherryPick, args, "cherry-pick", tr!("目前分支已經有這個提交的改動，不需要再複製", "The current branch already has this commit's changes; no need to cherry-pick"))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn revert_commit(repo: String, sha: String, stash: bool) -> Result<ActionOutcome, String> {
    blocking(move || {
        no_operation(&repo)?;
        let sha = full_sha(&repo, &sha)?;
        if !is_ancestor(&repo, &sha, "HEAD") {
            return Err(tr!("這個提交不在目前分支上，沒有東西可以抵消", "This commit isn't on the current branch, so there's nothing to revert").into());
        }
        let args = revert_args(&repo, &sha)?;
        apply_commit(&repo, &sha, stash, Kind::Revert, args, "revert", tr!("這個提交的改動已經不在目前分支上，不需要抵消", "This commit's changes are no longer on the current branch; no need to revert"))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn reset_to(repo: String, sha: String, hard: bool) -> Result<ActionOutcome, String> {
    blocking(move || {
        no_operation(&repo)?;
        let branch = current_branch_name(&repo).ok_or(tr!("目前不在分支上，無法退回", "Not on a branch, so can't reset"))?;
        let sha = full_sha(&repo, &sha)?;
        let head = git(&repo, &["rev-parse", "HEAD"])?.trim().to_string();
        if !hard && !is_ancestor(&repo, &sha, &head) {
            return Err(tr!("「保留檔案」只能往回退到目前分支上的提交", "“Keep files” only works when resetting back to a commit on the current branch").into());
        }
        let detail = Detail {
            branch: Some(branch),
            from: Some(head[..7].to_string()),
            to: Some(sha[..7].to_string()),
            subject: Some(subject_of(&repo, &sha)?),
            ..Default::default()
        };
        track(&repo, Kind::Reset, detail, true, || {
            if hard {
                git(&repo, &["reset", "--hard", &sha])?;
                return Ok(ActionOutcome { conflict: false, stashed: false, pop_failed: false });
            }
            let stashed = tracked_dirty(&repo)?;
            if stashed {
                git(&repo, &["stash", "push", "-m", ACTION_STASH_MSG])?;
            }
            if let Err(e) = git(&repo, &["reset", "--soft", &sha]) {
                if stashed {
                    let _ = git(&repo, &["stash", "pop"]);
                }
                return Err(e);
            }
            let pop_failed = stashed && git(&repo, &["stash", "pop"]).is_err();
            Ok(ActionOutcome { conflict: false, stashed, pop_failed })
        })
    })
    .await
}

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteLine {
    pub sha: String,
    pub subject: String,
    pub author: String,
    #[specta(type = specta_typescript::Number)]
    pub when: i64,
}

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Rejection {
    pub branch: String,
    pub upstream: String,
    pub remote_only: Vec<RemoteLine>,
    pub lease: String,
}

fn upstream_of(repo: &str) -> Option<(String, String, String)> {
    let branch = current_branch_name(repo)?;
    let remote = git(repo, &["config", &format!("branch.{branch}.remote")]).ok()?.trim().to_string();
    let merge = git(repo, &["config", &format!("branch.{branch}.merge")]).ok()?.trim().to_string();
    let name = merge.strip_prefix("refs/heads/").unwrap_or(&merge).to_string();
    Some((branch, remote, name))
}

#[tauri::command]
#[specta::specta]
pub async fn push_rejection(repo: String) -> Result<Option<Rejection>, String> {
    blocking(move || {
        let Some((branch, remote, name)) = upstream_of(&repo) else { return Ok(None) };
        untracked(&repo, || git(&repo, &["fetch", "-q", &remote, &name]))?;
        let upstream = git(&repo, &["rev-parse", "--abbrev-ref", "@{u}"])?.trim().to_string();
        let lease = git(&repo, &["rev-parse", "@{u}"])?.trim().to_string();
        let remote_only: Vec<RemoteLine> = git(&repo, &["log", "--format=%H%x1f%s%x1f%an%x1f%ct", "HEAD..@{u}"])?
            .lines()
            .filter_map(|l| {
                let mut p = l.split('\x1f');
                Some(RemoteLine {
                    sha: p.next()?.to_string(),
                    subject: p.next()?.to_string(),
                    author: p.next()?.to_string(),
                    when: p.next()?.parse().ok()?,
                })
            })
            .collect();
        if remote_only.is_empty() {
            return Ok(None);
        }
        Ok(Some(Rejection { branch, upstream, remote_only, lease }))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn force_push(repo: String, lease: String) -> Result<(), String> {
    blocking(move || {
        let (_, remote, name) = upstream_of(&repo).ok_or(tr!("這個分支沒有上游，不需要強制推送", "This branch has no upstream; no force push needed"))?;
        let out = untracked(&repo, || {
            crate::git::run(&repo, &["push", &format!("--force-with-lease={name}:{lease}"), &remote, &format!("HEAD:{name}")], None)
        })?;
        if out.code != 0 {
            let msg = out.stderr.trim();
            if msg.contains("stale info") {
                return Err(tr!("遠端在你確認之後又有新提交，請重新推送一次", "The remote got new commits after you confirmed; please push again").into());
            }
            return Err(msg.to_string());
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
#[path = "actions_tests.rs"]
mod tests;
