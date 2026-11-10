//! 每個分支的合併狀態與最後提交時間（整理分支視窗、刪除確認窗用）
use crate::commands::{blocking, e2s};
use git2::{BranchType, Oid, Repository};
use serde::Serialize;

#[derive(Serialize, Clone, Debug)]
pub struct BranchStatus {
    /// 跟 Refs 裡的名稱一樣（遠端分支含遠端名稱，例如 origin/topic）
    pub name: String,
    pub kind: String,
    /// 本機分支照 `git branch -d` 的規則：有上游就看有沒有進上游，沒有就看有沒有進目前分支；遠端分支看有沒有進目前分支
    pub merged: bool,
    /// 比對對象沒有的提交數
    pub unique: u32,
    pub time: i64,
}

fn count_unique(r: &Repository, tip: Oid, base: Option<Oid>) -> Result<u32, git2::Error> {
    let mut w = r.revwalk()?;
    w.push(tip)?;
    if let Some(b) = base {
        w.hide(b)?;
    }
    Ok(w.count() as u32)
}

#[tauri::command]
pub async fn branch_status(repo: String) -> Result<Vec<BranchStatus>, String> {
    blocking(move || {
        let r = Repository::open(&repo).map_err(e2s)?;
        let head = r.head().ok().and_then(|h| h.peel_to_commit().ok()).map(|c| c.id());
        let mut out = Vec::new();
        for b in r.branches(None).map_err(e2s)? {
            let (b, bt) = b.map_err(e2s)?;
            let Some(name) = b.name().ok().flatten().map(String::from) else { continue };
            if bt == BranchType::Remote && name.ends_with("/HEAD") {
                continue;
            }
            let Ok(c) = b.get().peel_to_commit() else { continue };
            let base = if bt == BranchType::Local {
                b.upstream().ok().and_then(|u| u.get().peel_to_commit().ok().map(|c| c.id())).or(head)
            } else {
                head
            };
            let merged = base.is_some_and(|x| x == c.id() || r.graph_descendant_of(x, c.id()).unwrap_or(false));
            let unique = if merged { 0 } else { count_unique(&r, c.id(), base).map_err(e2s)? };
            out.push(BranchStatus { name, kind: if bt == BranchType::Local { "local" } else { "remote" }.into(), merged, unique, time: c.time().seconds() });
        }
        Ok(out)
    })
    .await
}

#[cfg(test)]
#[path = "branch_status_tests.rs"]
mod tests;
