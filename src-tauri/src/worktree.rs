//! 工作樹（git worktree）：列出、新增、移除。
use crate::commands::{blocking, operation_of};
use crate::git::git;
use crate::undo::untracked;
use serde::{Deserialize, Serialize};
use std::path::Path;

const EXCLUDE_LINE: &str = "/.worktrees/";

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    pub branch: Option<String>,
    pub head: String,
    pub is_main: bool,
    pub prunable: bool,
    pub dirty: u32,
}

#[derive(Deserialize)]
pub struct WorktreeAdd {
    pub path: String,
    pub mode: String,
    pub branch: String,
    pub start: Option<String>,
}

#[derive(Serialize)]
pub struct WorktreeChanges {
    pub count: u32,
    pub files: Vec<String>,
    pub operation: Option<String>,
}

/// `git worktree list --porcelain` 的一筆（第一筆是主工作樹）
fn parse(text: &str) -> Vec<Worktree> {
    let mut out: Vec<Worktree> = Vec::new();
    for block in text.split("\n\n") {
        let mut w = Worktree { path: String::new(), branch: None, head: String::new(), is_main: false, prunable: false, dirty: 0 };
        for line in block.lines() {
            if let Some(p) = line.strip_prefix("worktree ") {
                w.path = p.to_string();
            } else if let Some(h) = line.strip_prefix("HEAD ") {
                w.head = h.chars().take(7).collect();
            } else if let Some(b) = line.strip_prefix("branch ") {
                w.branch = Some(b.strip_prefix("refs/heads/").unwrap_or(b).to_string());
            } else if line == "prunable" || line.starts_with("prunable ") {
                w.prunable = true;
            }
        }
        if !w.path.is_empty() {
            out.push(w);
        }
    }
    if let Some(first) = out.first_mut() {
        first.is_main = true;
    }
    out
}

/// 其他工作樹（不含 repo 自己這一個）正在使用的分支
pub fn branches_used_elsewhere(repo: &str) -> Result<Vec<String>, String> {
    let me = git(repo, &["rev-parse", "--show-toplevel"])?.trim().to_string();
    let canon = |p: &str| std::fs::canonicalize(p).unwrap_or_else(|_| p.into());
    let me = canon(&me);
    Ok(parse(&git(repo, &["worktree", "list", "--porcelain"])?)
        .into_iter()
        .filter(|w| canon(&w.path) != me)
        .filter_map(|w| w.branch)
        .collect())
}

#[tauri::command]
pub async fn worktree_list(repo: String) -> Result<Vec<Worktree>, String> {
    blocking(move || {
        let mut list = parse(&git(&repo, &["worktree", "list", "--porcelain"])?);
        for w in list.iter_mut().filter(|w| !w.prunable) {
            w.dirty = git(&w.path, &["status", "--porcelain"]).map(|s| s.lines().count() as u32).unwrap_or(0);
        }
        Ok(list)
    })
    .await
}

/// 讓 `.worktrees/` 不出現在主儲存庫的未暫存變更（寫在 .git/info/exclude，不動會被提交的 .gitignore）
fn ensure_excluded(repo: &str) -> Result<(), String> {
    let common = git(repo, &["rev-parse", "--path-format=absolute", "--git-common-dir"])?;
    let file = Path::new(common.trim()).join("info").join("exclude");
    let text = std::fs::read_to_string(&file).unwrap_or_default();
    if text.lines().any(|l| l.trim() == EXCLUDE_LINE) {
        return Ok(());
    }
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let sep = if text.is_empty() || text.ends_with('\n') { "" } else { "\n" };
    std::fs::write(&file, format!("{text}{sep}{EXCLUDE_LINE}\n")).map_err(|e| e.to_string())
}

/// 新增工作樹。mode：existing（用現有本機分支）、new（開新分支，從 start）、remote（用遠端分支 start 建同名追蹤分支）。
#[tauri::command]
pub async fn worktree_add(repo: String, a: WorktreeAdd) -> Result<(), String> {
    blocking(move || {
        ensure_excluded(&repo)?;
        let (p, b) = (a.path.as_str(), a.branch.as_str());
        let start = a.start.as_deref().unwrap_or("HEAD");
        let args: Vec<&str> = match a.mode.as_str() {
            "existing" => vec!["worktree", "add", p, b],
            "new" => vec!["worktree", "add", "-b", b, p, start],
            "remote" => vec!["worktree", "add", "--track", "-b", b, p, start],
            m => return Err(trf!("不認得的模式：{m}", "Unknown mode: {m}")),
        };
        let existed = git(&repo, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{b}")]).is_ok();
        let created = a.mode != "existing" && !existed;
        // 新分支的 reflog 是 Kumiko 做的，不要被當成外部操作
        let out = untracked(&repo, || git(&repo, &args));
        // git 在資料夾有問題時會失敗，卻可能已經建好分支；重試要能收斂到同一結果
        if out.is_err() && created {
            let _ = git(&repo, &["branch", "-D", b]);
        }
        out.map(|_| ())
    })
    .await
}

/// 移除工作樹（資料夾會被刪掉，分支留著）。force：有未提交的變更也移除。
#[tauri::command]
pub async fn worktree_remove(repo: String, path: String, force: bool) -> Result<(), String> {
    blocking(move || {
        let mut args = vec!["worktree", "remove"];
        if force {
            args.push("--force");
        }
        args.push(&path);
        git(&repo, &args).map(|_| ())
    })
    .await
}

/// 移除前的警告用：變更的檔案（最多前 8 個）、總數、合併／rebase 等進行中的操作
#[tauri::command]
pub async fn worktree_changes(path: String) -> Result<WorktreeChanges, String> {
    blocking(move || {
        let text = git(&path, &["status", "--porcelain"])?;
        let all: Vec<&str> = text.lines().collect();
        Ok(WorktreeChanges {
            count: all.len() as u32,
            files: all.iter().take(8).map(|l| l.get(3..).unwrap_or(l).to_string()).collect(),
            operation: operation_of(&path)?.map(String::from),
        })
    })
    .await
}

/// 新增工作樹前檢查目標資料夾：missing（不存在，可用）、empty（空資料夾，可用）、occupied（有東西或是檔案，不能用）
#[tauri::command]
pub async fn dir_state(path: String) -> Result<String, String> {
    blocking(move || {
        let p = Path::new(&path);
        Ok(if !p.exists() {
            "missing"
        } else if p.is_dir() && p.read_dir().map_err(|e| e.to_string())?.next().is_none() {
            "empty"
        } else {
            "occupied"
        }
        .to_string())
    })
    .await
}

#[cfg(test)]
#[path = "worktree_tests.rs"]
mod tests;
