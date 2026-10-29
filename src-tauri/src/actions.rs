// 提交右鍵選單的操作：預覽、揀選、反轉、重設，以及推送被拒時的強制推送。

use crate::commands::{blocking, current_branch_name, operation_name, tracked_dirty};
use crate::git::git;
use crate::undo::{track, Detail, Kind};
use serde::Serialize;

/// 前端靠這段訊息找出操作前自動存入的暫存。
pub const ACTION_STASH_MSG: &str = "Kumiko：操作前自動存入";

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CommitLine {
    pub sha: String,
    pub subject: String,
    /// 已經在上游裡
    pub pushed: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ActionPreview {
    /// 目前分支；分離 HEAD 時沒有
    pub branch: Option<String>,
    /// 進行中的操作（合併、重定基底…）
    pub operation: Option<String>,
    pub is_head: bool,
    /// 提交是 HEAD 的祖先（或就是 HEAD）
    pub in_head: bool,
    pub is_merge: bool,
    pub subject: String,
    /// 已追蹤且有未提交變更的檔案
    pub dirty_files: Vec<String>,
    /// 退回後會離開目前分支的提交（由新到舊）
    pub leave: Vec<CommitLine>,
    /// 退回後會加入目前分支的提交（由新到舊）
    pub join: Vec<CommitLine>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ActionOutcome {
    /// 停在衝突等使用者解決
    pub conflict: bool,
    /// 操作前存入了暫存區
    pub stashed: bool,
    /// 操作成功但取出暫存時衝突，暫存還留著
    pub pop_failed: bool,
}

pub(crate) fn is_ancestor(repo: &str, a: &str, b: &str) -> bool {
    git(repo, &["merge-base", "--is-ancestor", a, b]).is_ok()
}

pub(crate) fn full_sha(repo: &str, sha: &str) -> Result<String, String> {
    git(repo, &["rev-parse", "--verify", "-q", &format!("{sha}^{{commit}}")])
        .map(|s| s.trim().to_string())
        .map_err(|_| format!("找不到提交 {sha}"))
}

fn subject_of(repo: &str, sha: &str) -> Result<String, String> {
    Ok(git(repo, &["log", "-1", "--format=%s", sha])?.trim().to_string())
}

pub(crate) fn is_merge(repo: &str, sha: &str) -> Result<bool, String> {
    Ok(git(repo, &["rev-list", "--parents", "-n", "1", sha])?.split_whitespace().count() > 2)
}

fn lines(repo: &str, range: &str) -> Result<Vec<CommitLine>, String> {
    let up = git(repo, &["rev-parse", "--verify", "-q", "@{upstream}"]).ok().map(|s| s.trim().to_string());
    Ok(git(repo, &["log", "--format=%H%x1f%s", range])?
        .lines()
        .filter_map(|l| l.split_once('\x1f'))
        .map(|(sha, subject)| CommitLine {
            pushed: up.as_deref().is_some_and(|u| is_ancestor(repo, sha, u)),
            sha: sha.to_string(),
            subject: subject.to_string(),
        })
        .collect())
}

/// 有進行中的操作就擋下
pub(crate) fn no_operation(repo: &str) -> Result<(), String> {
    match operation_name(repo)? {
        Some(op) => Err(format!("先完成或中止進行中的{op}")),
        None => Ok(()),
    }
}

#[tauri::command]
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
            leave: lines(&repo, &format!("{sha}..{head}"))?,
            join: lines(&repo, &format!("{head}..{sha}"))?,
        })
    })
    .await
}

/// 把目前分支移到 sha。hard 連未提交的變更一起丟掉（未追蹤檔不動）；
/// 否則只能往回退，提交的內容留在已暫存區，原本的未提交變更先存入暫存區、完成後取出。
#[tauri::command]
pub async fn reset_to(repo: String, sha: String, hard: bool) -> Result<ActionOutcome, String> {
    blocking(move || {
        no_operation(&repo)?;
        let branch = current_branch_name(&repo).ok_or("目前不在分支上，無法退回")?;
        let sha = full_sha(&repo, &sha)?;
        let head = git(&repo, &["rev-parse", "HEAD"])?.trim().to_string();
        if !hard && !is_ancestor(&repo, &sha, &head) {
            return Err("「保留檔案」只能往回退到目前分支上的提交".into());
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

#[cfg(test)]
#[path = "actions_tests.rs"]
mod tests;
