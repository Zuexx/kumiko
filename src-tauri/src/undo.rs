//! 復原／重做：Kumiko 自己的操作記在日誌（.git/kumiko/undo.json），
//! 再和 HEAD 的移動紀錄（reflog）合成時間軸，Kumiko 外的操作也能退。

use crate::git::{git, git_env};
use git2::Repository;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;

pub const LIMIT: usize = 50;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Head {
    Branch(String),
    Detached(String),
}

/// 工作目錄快照：work 含未追蹤檔（不含忽略檔），index 是暫存區
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Wip {
    pub work: String,
    pub index: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct State {
    pub head: Head,
    /// 本機分支名稱 → 提交編號
    pub branches: BTreeMap<String, String>,
    #[serde(default)]
    pub stash: Option<String>,
    #[serde(default)]
    pub wip: Option<Wip>,
}

/// reflog 的一筆，用來標出某個操作涵蓋的範圍
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Mark {
    pub new: String,
    pub time: i64,
    pub msg: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Entry {
    pub id: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Journal {
    pub seq: u64,
    pub entries: Vec<Entry>,
    /// 復原／重做自己產生的 reflog 範圍（before, after）
    pub covers: Vec<(Option<Mark>, Option<Mark>)>,
    /// 可重做的步驟編號，最後一個最先重做
    pub redo: Vec<String>,
    /// 復原後又做了新操作，就不再顯示的步驟
    pub consumed: Vec<String>,
    /// 最後一次復原／重做後 reflog 最上面那筆；之後出現別的就清掉重做
    pub redo_mark: Option<Mark>,
}

pub fn git_dir(repo: &str) -> Result<String, String> {
    Ok(git(repo, &["rev-parse", "--absolute-git-dir"])?.trim().to_string())
}

fn journal_path(repo: &str) -> Result<PathBuf, String> {
    Ok(PathBuf::from(git_dir(repo)?).join("kumiko").join("undo.json"))
}

pub fn load(repo: &str) -> Journal {
    journal_path(repo)
        .ok()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

pub fn save(repo: &str, j: &Journal) -> Result<(), String> {
    let p = journal_path(repo)?;
    std::fs::create_dir_all(p.parent().unwrap()).map_err(|e| e.to_string())?;
    let b = serde_json::to_vec(j).map_err(|e| e.to_string())?;
    std::fs::write(p, b).map_err(|e| e.to_string())
}

pub fn capture(repo: &str) -> Result<State, String> {
    let r = Repository::open(repo).map_err(|e| e.message().to_string())?;
    let head = match r.head() {
        Ok(h) if h.is_branch() => Head::Branch(h.shorthand().unwrap_or("").to_string()),
        Ok(h) => Head::Detached(h.target().map(|o| o.to_string()).unwrap_or_default()),
        Err(_) => Head::Branch(String::new()),
    };
    let mut branches = BTreeMap::new();
    for b in r.branches(Some(git2::BranchType::Local)).map_err(|e| e.message().to_string())? {
        let (b, _) = b.map_err(|e| e.message().to_string())?;
        if let (Ok(Some(n)), Some(o)) = (b.name(), b.get().target()) {
            branches.insert(n.to_string(), o.to_string());
        }
    }
    let stash = r.refname_to_id("refs/stash").ok().map(|o| o.to_string());
    Ok(State { head, branches, stash, wip: None })
}

#[cfg(test)]
#[path = "undo_tests.rs"]
mod tests;
