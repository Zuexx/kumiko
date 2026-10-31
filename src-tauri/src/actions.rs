// 提交右鍵選單的操作：預覽、揀選、反轉、重設，以及推送被拒時的強制推送。

use crate::commands::{blocking, current_branch_name, operation_name, operation_of, tracked_dirty};
use crate::git::git;
use crate::undo::{track, track_if, untracked, Detail, Kind};
use serde::Serialize;

/// 前端靠這段訊息找出操作前自動存入的暫存。
pub const ACTION_STASH_MSG: &str = "Kumiko：操作前自動存入"; // i18n-ok 寫進 git 的暫存訊息，前端靠它認出來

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
    /// 未追蹤、但目標提交裡有同名檔案的檔案：完全丟棄時會被蓋掉
    pub replaced_files: Vec<String>,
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
        .map_err(|_| trf!("找不到提交 {sha}", "Commit {sha} not found"))
}

fn subject_of(repo: &str, sha: &str) -> Result<String, String> {
    Ok(git(repo, &["log", "-1", "--format=%s", sha])?.trim().to_string())
}

pub(crate) fn is_merge(repo: &str, sha: &str) -> Result<bool, String> {
    Ok(git(repo, &["rev-list", "--parents", "-n", "1", sha])?.split_whitespace().count() > 2)
}

fn lines(repo: &str, range: &str) -> Result<Vec<CommitLine>, String> {
    // 沒推送的提交一次查出來，不要每筆各問一次 git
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

/// 未追蹤的檔案裡，sha 也有同名檔案的（reset --hard 會直接用提交裡的版本蓋掉）
fn replaced_files(repo: &str, sha: &str) -> Result<Vec<String>, String> {
    let untracked = git(repo, &["ls-files", "--others", "--exclude-standard"])?;
    if untracked.trim().is_empty() {
        return Ok(Vec::new());
    }
    let tree: std::collections::HashSet<String> = git(repo, &["ls-tree", "-r", "--name-only", sha])?.lines().map(String::from).collect();
    Ok(untracked.lines().filter(|f| tree.contains(*f)).map(String::from).collect())
}

/// 有進行中的操作就擋下
pub(crate) fn no_operation(repo: &str) -> Result<(), String> {
    match operation_name(repo)? {
        Some(op) => Err(trf!("先完成或中止進行中的{op}", "Finish or abort the {op} in progress first")),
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
            replaced_files: replaced_files(&repo, &sha)?,
            leave: lines(&repo, &format!("{sha}..{head}"))?,
            join: lines(&repo, &format!("{head}..{sha}"))?,
        })
    })
    .await
}

/// 反轉一個提交的 git 參數；合併提交以第一個父提交為主線。復原上一步的「新增反轉提交」也用這個。
pub(crate) fn revert_args(repo: &str, sha: &str) -> Result<Vec<String>, String> {
    let mut a: Vec<String> = vec!["revert".into(), "--no-edit".into()];
    if is_merge(repo, sha)? {
        a.extend(["-m".into(), "1".into()]);
    }
    a.push(sha.into());
    Ok(a)
}

/// 揀選或反轉 sha 到目前分支。需要時先存入暫存區；衝突就停下（不取出），
/// 結果是空的（目前分支已經有／已經沒有這些改動）就中止並回報 empty。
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

/// 把 sha 複製一份到目前分支（git cherry-pick）
#[tauri::command]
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

/// 新增一個提交抵消 sha 的改動（git revert）
#[tauri::command]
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

/// 把目前分支移到 sha。hard 連未提交的變更一起丟掉（未追蹤檔不動）；
/// 否則只能往回退，提交的內容留在已暫存區，原本的未提交變更先存入暫存區、完成後取出。
#[tauri::command]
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

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RemoteLine {
    pub sha: String,
    pub subject: String,
    pub author: String,
    /// 提交時間（Unix 秒）
    pub when: i64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Rejection {
    pub branch: String,
    /// 例如 origin/main
    pub upstream: String,
    /// 遠端有、本機沒有的提交（強制推送會蓋掉）
    pub remote_only: Vec<RemoteLine>,
    /// 擷取後看到的上游提交；強制推送時只在遠端還是它才蓋掉
    pub lease: String,
}

/// 目前分支的（分支、遠端、遠端上的分支名）；沒有上游就 None
fn upstream_of(repo: &str) -> Option<(String, String, String)> {
    let branch = current_branch_name(repo)?;
    let remote = git(repo, &["config", &format!("branch.{branch}.remote")]).ok()?.trim().to_string();
    let merge = git(repo, &["config", &format!("branch.{branch}.merge")]).ok()?.trim().to_string();
    let name = merge.strip_prefix("refs/heads/").unwrap_or(&merge).to_string();
    Some((branch, remote, name))
}

/// 推送被拒時：擷取上游，列出遠端有、本機沒有的提交。沒有上游或遠端沒有新提交就 None。
#[tauri::command]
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

/// 用本機版本蓋掉遠端，但只在遠端還是 lease 時才蓋（--force-with-lease）。不在復原範圍內。
#[tauri::command]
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
