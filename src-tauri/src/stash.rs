//! 暫存區管理：看內容、取出／套用但保留、刪除、改訊息、從暫存建立分支。
//! 前端用提交編號指定哪一筆（stash@{n} 會隨增刪變動），這裡再換成目前的位置。

use crate::commands::{blocking, tree_changes, FileChange};
use crate::git::git;
use crate::undo::{self, track, track_if, Detail, Kind, Wip};
use git2::{ObjectType, Oid, Repository, TreeWalkMode, TreeWalkResult};
use serde::Serialize;

/// 暫存區由新到舊：(提交編號, 訊息)；訊息是 reflog 的主旨，例如 "On main: 登入頁"
pub(crate) fn entries(repo: &str) -> Result<Vec<(String, String)>, String> {
    Ok(git(repo, &["stash", "list", "--format=%H%x00%gs"])?
        .lines()
        .filter_map(|l| l.split_once('\0').map(|(h, s)| (h.trim().to_string(), s.to_string())))
        .collect())
}

pub(crate) fn index_of(repo: &str, sha: &str) -> Result<Option<usize>, String> {
    Ok(entries(repo)?.iter().position(|e| e.0 == sha))
}

fn locate(repo: &str, sha: &str) -> Result<(usize, String), String> {
    let list = entries(repo)?;
    list.iter()
        .position(|e| e.0 == sha)
        .map(|i| (i, list[i].1.clone()))
        .ok_or_else(|| tr!("暫存區裡找不到這一筆，可能已經被取出或刪除", "This stash wasn't found; it may have been popped or deleted").into())
}

/// 把暫存區改成 want，其餘位置不動：只拿掉兩邊開始不同的那幾筆，再依序放回
pub(crate) fn rewrite(repo: &str, want: &[(String, String)]) -> Result<(), String> {
    let old = entries(repo)?;
    let mut same = 0;
    while same < old.len() && same < want.len() && old[old.len() - 1 - same] == want[want.len() - 1 - same] {
        same += 1;
    }
    for _ in 0..old.len() - same {
        git(repo, &["stash", "drop", "-q", "stash@{0}"])?;
    }
    for (sha, subject) in want[..want.len() - same].iter().rev() {
        git(repo, &["stash", "store", "-q", "-m", subject, sha])?;
    }
    Ok(())
}

/// 把一筆放回第 i 個位置（復原刪除或取出時用）
pub(crate) fn insert_at(repo: &str, i: usize, sha: &str, subject: &str) -> Result<(), String> {
    let mut list = entries(repo)?;
    list.insert(i.min(list.len()), (sha.to_string(), subject.to_string()));
    rewrite(repo, &list)
}

pub(crate) fn drop_sha(repo: &str, sha: &str) -> Result<(), String> {
    let (i, _) = locate(repo, sha)?;
    git(repo, &["stash", "drop", "-q", &format!("stash@{{{i}}}")])?;
    Ok(())
}

pub(crate) fn set_subject(repo: &str, sha: &str, subject: &str) -> Result<(), String> {
    let mut list = entries(repo)?;
    let i = list.iter().position(|e| e.0 == sha).ok_or(tr!("暫存區裡找不到這一筆", "This stash wasn't found"))?;
    list[i].1 = subject.to_string();
    rewrite(repo, &list)
}

/// 新訊息沿用原本的分支前綴（"On main: " 或 "WIP on main: " 都改成 "On main: "）
fn with_prefix(old: &str, msg: &str) -> String {
    let rest = old.strip_prefix("WIP on ").or_else(|| old.strip_prefix("On "));
    match rest.and_then(|r| r.split_once(": ")) {
        Some((branch, _)) => format!("On {branch}: {msg}"),
        None => msg.to_string(),
    }
}

fn has_unmerged(repo: &str) -> Result<bool, String> {
    Ok(!git(repo, &["ls-files", "-u"])?.trim().is_empty())
}

// ---------- 看內容 ----------

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StashFiles {
    /// 存入時所在的提交
    pub base: String,
    /// 已追蹤檔案的變更（相對 base）
    pub tracked: Vec<FileChange>,
    /// 一起存入的未追蹤檔
    pub untracked: Vec<String>,
    /// 未追蹤檔所在的提交（第三個父提交），看差異時用它
    pub untracked_hash: Option<String>,
}

#[tauri::command]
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

// ---------- 取出／套用 ----------

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StashOutcome {
    pub conflict: bool,
    /// 衝突時：套用前的工作目錄快照，「先不取出」時交回來還原
    pub backup: Option<Wip>,
}

/// keep＝套用但保留；否則取出（成功才從暫存區移除，衝突時 git 會留著）
#[tauri::command]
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

/// 取出有衝突、使用者選「先不取出」：工作目錄與暫存區回到取出前
#[tauri::command]
pub async fn stash_abandon(repo: String, backup: Wip) -> Result<(), String> {
    blocking(move || {
        // 先清掉衝突狀態，快照才建得起來
        git(&repo, &["read-tree", &backup.index])?;
        undo::restore(&repo, &backup)
    })
    .await
}

// ---------- 刪除、改訊息、建分支 ----------

#[tauri::command]
pub async fn stash_drop(repo: String, sha: String) -> Result<(), String> {
    blocking(move || {
        let (i, subject) = locate(&repo, &sha)?;
        let detail = Detail { sha: Some(sha.clone()), subject: Some(subject), index: Some(i), ..Default::default() };
        track(&repo, Kind::StashDrop, detail, false, || drop_sha(&repo, &sha))
    })
    .await
}

#[tauri::command]
pub async fn stash_rename(repo: String, sha: String, message: String) -> Result<(), String> {
    blocking(move || {
        let msg = message.trim();
        if msg.is_empty() { return Err(tr!("訊息不能空白", "The message can't be empty").into()); }
        let (_, old) = locate(&repo, &sha)?;
        let new = with_prefix(&old, msg);
        let detail = Detail { sha: Some(sha.clone()), from: Some(old), to: Some(new.clone()), ..Default::default() };
        track(&repo, Kind::StashRename, detail, false, || set_subject(&repo, &sha, &new))
    })
    .await
}

/// 從存入時的提交建立分支、切過去並套用；成功後 git 會刪掉這筆暫存
#[tauri::command]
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
