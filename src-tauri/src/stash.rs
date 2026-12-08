use crate::commands::{blocking, tree_changes, FileChange};
use crate::git::git;
use crate::undo::{self, track, track_if, Detail, Kind, Wip};
use git2::{ObjectType, Oid, Repository, TreeWalkMode, TreeWalkResult};
use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct StashEntry {
    pub sha: String,
    pub reflog_subject: String,
}

pub(crate) fn entries_newest_first(repo: &str) -> Result<Vec<StashEntry>, String> {
    Ok(git(repo, &["stash", "list", "--format=%H%x00%gs"])?
        .lines()
        .filter_map(|l| l.split_once('\0').map(|(h, s)| StashEntry { sha: h.trim().to_string(), reflog_subject: s.to_string() }))
        .collect())
}

pub(crate) fn index_of(repo: &str, sha: &str) -> Result<Option<usize>, String> {
    Ok(entries_newest_first(repo)?.iter().position(|e| e.sha == sha))
}

fn locate(repo: &str, sha: &str) -> Result<(usize, String), String> {
    let list = entries_newest_first(repo)?;
    list.iter()
        .position(|e| e.sha == sha)
        .map(|i| (i, list[i].reflog_subject.clone()))
        .ok_or_else(|| tr!("暫存區裡找不到這一筆，可能已經被取出或刪除", "This stash wasn't found; it may have been popped or deleted").into())
}

pub(crate) fn rewrite_from_first_difference(repo: &str, want: &[StashEntry]) -> Result<(), String> {
    let old = entries_newest_first(repo)?;
    let mut same_at_bottom = 0;
    while same_at_bottom < old.len() && same_at_bottom < want.len() && old[old.len() - 1 - same_at_bottom] == want[want.len() - 1 - same_at_bottom] {
        same_at_bottom += 1;
    }
    for _ in 0..old.len() - same_at_bottom {
        git(repo, &["stash", "drop", "-q", "stash@{0}"])?;
    }
    for e in want[..want.len() - same_at_bottom].iter().rev() {
        git(repo, &["stash", "store", "-q", "-m", &e.reflog_subject, &e.sha])?;
    }
    Ok(())
}

pub(crate) fn insert_at(repo: &str, i: usize, sha: &str, subject: &str) -> Result<(), String> {
    let mut list = entries_newest_first(repo)?;
    list.insert(i.min(list.len()), StashEntry { sha: sha.to_string(), reflog_subject: subject.to_string() });
    rewrite_from_first_difference(repo, &list)
}

pub(crate) fn drop_sha(repo: &str, sha: &str) -> Result<(), String> {
    let (i, _) = locate(repo, sha)?;
    git(repo, &["stash", "drop", "-q", &format!("stash@{{{i}}}")])?;
    Ok(())
}

pub(crate) fn set_subject(repo: &str, sha: &str, subject: &str) -> Result<(), String> {
    let mut list = entries_newest_first(repo)?;
    let i = list.iter().position(|e| e.sha == sha).ok_or(tr!("暫存區裡找不到這一筆", "This stash wasn't found"))?;
    list[i].reflog_subject = subject.to_string();
    rewrite_from_first_difference(repo, &list)
}

fn keep_branch_prefix(old: &str, msg: &str) -> String {
    let rest = old.strip_prefix("WIP on ").or_else(|| old.strip_prefix("On "));
    match rest.and_then(|r| r.split_once(": ")) {
        Some((branch, _)) => format!("On {branch}: {msg}"),
        None => msg.to_string(),
    }
}

fn clear_conflicts_by_reading_index(repo: &str, index_tree: &str) -> Result<(), String> {
    git(repo, &["read-tree", index_tree])?;
    Ok(())
}

fn has_unmerged(repo: &str) -> Result<bool, String> {
    Ok(!git(repo, &["ls-files", "-u"])?.trim().is_empty())
}

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StashFiles {
    pub base: String,
    pub tracked: Vec<FileChange>,
    pub untracked: Vec<String>,
    pub untracked_hash: Option<String>,
}

#[tauri::command]
#[specta::specta]
pub async fn stash_files(repo: String, sha: String) -> Result<StashFiles, String> {
    blocking(move || {
        let r = Repository::open(&repo).map_err(|e| e.to_string())?;
        let c = r.find_commit(Oid::from_str(&sha).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let base = c.parent(0).map_err(|e| e.to_string())?;
        let tracked = tree_changes(&r, Some(&base.tree().map_err(|e| e.to_string())?), &c.tree().map_err(|e| e.to_string())?)?;
        let (untracked, untracked_hash) = match c.parent(2) {
            Ok(u) => {
                let mut paths = vec![];
                u.tree().map_err(|e| e.to_string())?.walk(TreeWalkMode::PreOrder, |dir, e| {
                    if e.kind() == Some(ObjectType::Blob) {
                        paths.push(format!("{dir}{}", e.name().unwrap_or("")));
                    }
                    TreeWalkResult::Ok
                }).map_err(|e| e.to_string())?;
                (paths, Some(u.id().to_string()))
            }
            Err(_) => (vec![], None),
        };
        Ok(StashFiles { base: base.id().to_string(), tracked, untracked, untracked_hash })
    })
    .await
}

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StashOutcome {
    pub conflict: bool,
    pub backup: Option<Wip>,
}

#[tauri::command]
#[specta::specta]
pub async fn stash_apply(repo: String, sha: String, keep: bool) -> Result<StashOutcome, String> {
    blocking(move || {
        let (i, subject) = locate(&repo, &sha)?;
        let backup = undo::snapshot(&repo)?;
        let kind = if keep { Kind::StashApply } else { Kind::StashPop };
        let detail = Detail { sha: Some(sha.clone()), subject: Some(subject), index: Some(i), ..Default::default() };
        track_if(&repo, kind, detail, true, || {
            let name = format!("stash@{{{i}}}");
            match git(&repo, &["stash", "apply", &name]) {
                Ok(_) => {
                    if !keep { git(&repo, &["stash", "drop", "-q", &name])?; }
                    Ok(StashOutcome { conflict: false, backup: None })
                }
                Err(e) if has_unmerged(&repo)? => {
                    let _ = e;
                    Ok(StashOutcome { conflict: true, backup: Some(backup.clone()) })
                }
                Err(e) => Err(e),
            }
        }, |o| !o.conflict)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn stash_abandon(repo: String, backup: Wip) -> Result<(), String> {
    blocking(move || {
        clear_conflicts_by_reading_index(&repo, &backup.index)?;
        undo::restore(&repo, &backup)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn stash_drop(repo: String, sha: String) -> Result<(), String> {
    blocking(move || {
        let (i, subject) = locate(&repo, &sha)?;
        let detail = Detail { sha: Some(sha.clone()), subject: Some(subject), index: Some(i), ..Default::default() };
        track(&repo, Kind::StashDrop, detail, false, || drop_sha(&repo, &sha))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn stash_rename(repo: String, sha: String, message: String) -> Result<(), String> {
    blocking(move || {
        let msg = message.trim();
        if msg.is_empty() { return Err(tr!("訊息不能空白", "The message can't be empty").into()); }
        let (_, old) = locate(&repo, &sha)?;
        let new = keep_branch_prefix(&old, msg);
        let detail = Detail { sha: Some(sha.clone()), from: Some(old), to: Some(new.clone()), ..Default::default() };
        track(&repo, Kind::StashRename, detail, false, || set_subject(&repo, &sha, &new))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn stash_branch(repo: String, sha: String, branch: String) -> Result<(), String> {
    blocking(move || {
        let (i, subject) = locate(&repo, &sha)?;
        let detail = Detail { branch: Some(branch.clone()), sha: Some(sha.clone()), subject: Some(subject), index: Some(i), ..Default::default() };
        track(&repo, Kind::StashBranch, detail, false, || {
            git(&repo, &["stash", "branch", &branch, &format!("stash@{{{i}}}")])?;
            Ok(())
        })
    })
    .await
}

#[cfg(test)]
#[path = "stash_tests.rs"]
mod tests;
