// 查歷史：檔案歷史（跟著改名往回找）、逐行追溯、單一提交的完整資訊。

use crate::commands::{avatar_url, blocking, commit_of_git, e2s, Commit};
use crate::git::git;
use git2::{Oid, Repository};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;

// ---------- 檔案歷史 ----------

/// `git log -z --numstat` 的一筆，還沒補上提交內容。
#[derive(Debug)]
pub(crate) struct LogEntry {
    pub hash: String,
    /// 這個提交裡的檔名（沒有 numstat 時是空字串）
    pub path: String,
    pub orig_path: Option<String>,
    /// 二進位檔為 None
    pub adds: Option<u32>,
    pub dels: Option<u32>,
}

/// 解析 `git log --format=%x1e%H --numstat -z`：每筆以 0x1e 開頭，
/// 雜湊後接 NUL 與換行，再來是「增\t刪\t路徑NUL」或改名時「增\t刪\tNUL舊NUL新NUL」。
pub(crate) fn parse_log(out: &str) -> Vec<LogEntry> {
    out.split('\x1e')
        .filter(|rec| !rec.is_empty())
        .filter_map(|rec| {
            let (hash, rest) = rec.split_once('\0')?;
            let rest = rest.trim_start_matches('\n');
            let mut e = LogEntry { hash: hash.trim().to_string(), path: String::new(), orig_path: None, adds: None, dels: None };
            let mut parts = rest.splitn(3, '\t');
            if let (Some(a), Some(d), Some(tail)) = (parts.next(), parts.next(), parts.next()) {
                e.adds = a.parse().ok();
                e.dels = d.parse().ok();
                if let Some(ren) = tail.strip_prefix('\0') {
                    let mut f = ren.split('\0');
                    e.orig_path = f.next().map(String::from);
                    e.path = f.next().unwrap_or("").to_string();
                } else {
                    e.path = tail.split('\0').next().unwrap_or("").to_string();
                }
            }
            Some(e)
        })
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub commit: Commit,
    pub path: String,
    pub orig_path: Option<String>,
    pub adds: Option<u32>,
    pub dels: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHistory {
    pub entries: Vec<HistoryEntry>,
    /// 超過上限，還有更舊的
    pub more: bool,
}

/// 改過 path 的提交，新到舊；rev 為 None 時從 HEAD 找。
#[tauri::command]
pub async fn file_history(repo: String, path: String, rev: Option<String>, limit: u32) -> Result<FileHistory, String> {
    blocking(move || {
        let start = rev.unwrap_or_else(|| "HEAD".into());
        if git(&repo, &["rev-parse", "--verify", "-q", &format!("{start}^{{commit}}")]).is_err() {
            return Ok(FileHistory { entries: vec![], more: false }); // 還沒有任何提交
        }
        let max = format!("--max-count={}", limit + 1);
        let out = git(&repo, &["log", "--follow", "-M", "--format=%x1e%H", "--numstat", "-z", &max, &start, "--", &path])?;
        let mut list = parse_log(&out);
        let more = list.len() > limit as usize;
        list.truncate(limit as usize);
        let r = Repository::open(&repo).map_err(e2s)?;
        let entries = list
            .into_iter()
            .map(|e| {
                let c = r.find_commit(Oid::from_str(&e.hash).map_err(e2s)?).map_err(e2s)?;
                let p = if e.path.is_empty() { path.clone() } else { e.path };
                Ok(HistoryEntry { commit: commit_of_git(&c), path: p, orig_path: e.orig_path, adds: e.adds, dels: e.dels })
            })
            .collect::<Result<Vec<_>, String>>()?;
        Ok(FileHistory { entries, more })
    })
    .await
}

#[tauri::command]
pub async fn commit_info(repo: String, hash: String) -> Result<Commit, String> {
    blocking(move || {
        let r = Repository::open(&repo).map_err(e2s)?;
        let c = r.find_commit(Oid::from_str(&hash).map_err(e2s)?).map_err(e2s)?;
        Ok(commit_of_git(&c))
    })
    .await
}

// ---------- 逐行追溯 ----------

const NULL_SHA: &str = "0000000000000000000000000000000000000000";
const BLAME_MAX_LINES: usize = 20_000;

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BlameCommit {
    pub hash: String,
    pub author: String,
    pub email: String,
    pub avatar: String,
    pub time: i64,
    pub summary: String,
    /// 這個提交之前的版本（往回追溯用）；根提交沒有
    pub prev_hash: Option<String>,
    pub prev_path: Option<String>,
    /// 還沒提交的行
    pub uncommitted: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    pub text: String,
    /// commits 的索引
    pub c: usize,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Blame {
    pub lines: Vec<BlameLine>,
    pub commits: Vec<BlameCommit>,
}

fn blank_commit(hash: &str) -> BlameCommit {
    BlameCommit {
        hash: hash.to_string(),
        author: String::new(),
        email: String::new(),
        avatar: String::new(),
        time: 0,
        summary: String::new(),
        prev_hash: None,
        prev_path: None,
        uncommitted: hash == NULL_SHA,
    }
}

/// 解析 `git blame --porcelain`：每行先有「雜湊 原行 新行 [行數]」，
/// 這個提交第一次出現時接著作者等資訊，最後是 tab 開頭的內容。
pub(crate) fn parse_blame(out: &str) -> Blame {
    let mut lines = Vec::new();
    let mut commits: Vec<BlameCommit> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut cur: Option<usize> = None;
    for l in out.split('\n') {
        if let Some(text) = l.strip_prefix('\t') {
            if let Some(c) = cur {
                lines.push(BlameLine { text: text.trim_end_matches('\r').to_string(), c });
            }
            continue;
        }
        let (key, val) = l.split_once(' ').unwrap_or((l, ""));
        let is_header = key.len() == 40 && key.bytes().all(|b| b.is_ascii_hexdigit());
        if is_header {
            let n = commits.len();
            let i = *index.entry(key.to_string()).or_insert(n);
            if i == n {
                commits.push(blank_commit(key));
            }
            cur = Some(i);
            continue;
        }
        let Some(c) = cur.map(|i| &mut commits[i]) else { continue };
        match key {
            "author" => c.author = val.to_string(),
            "author-mail" => c.email = val.trim_start_matches('<').trim_end_matches('>').to_string(),
            "author-time" => c.time = val.parse().unwrap_or(0),
            "summary" => c.summary = val.to_string(),
            "previous" => {
                if let Some((h, p)) = val.split_once(' ') {
                    c.prev_hash = Some(h.to_string());
                    c.prev_path = Some(p.to_string());
                }
            }
            _ => {}
        }
    }
    for c in &mut commits {
        if !c.uncommitted {
            c.avatar = avatar_url(&c.email);
        }
    }
    Blame { lines, commits }
}

fn looks_binary(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(8000)].contains(&0)
}

/// 每一行最後是哪個提交改的；rev 為 None 時看工作目錄（含未提交的行）。
#[tauri::command]
pub async fn blame(repo: String, path: String, rev: Option<String>) -> Result<Blame, String> {
    blocking(move || {
        let bytes = match &rev {
            Some(r) => {
                let git_repo = Repository::open(&repo).map_err(e2s)?;
                let obj = git_repo.revparse_single(&format!("{r}:{path}")).map_err(e2s)?;
                let blob = obj.peel_to_blob().map_err(e2s)?;
                blob.content().to_vec()
            }
            None => std::fs::read(Path::new(&repo).join(&path)).map_err(|e| e.to_string())?,
        };
        if looks_binary(&bytes) {
            return Err("BLAME_BINARY".into());
        }
        let text = String::from_utf8_lossy(&bytes);
        if text.lines().count() > BLAME_MAX_LINES {
            return Err("BLAME_TOO_BIG".into());
        }
        // HEAD 裡沒有這個檔案（新檔、剛暫存）時 git blame 會失敗：整份都算尚未提交
        let tracked = rev.is_some() || git(&repo, &["cat-file", "-e", &format!("HEAD:{path}")]).is_ok();
        if !tracked {
            let mut c = blank_commit(NULL_SHA);
            c.author = "Not Committed Yet".into();
            let lines = text.lines().map(|t| BlameLine { text: t.trim_end_matches('\r').to_string(), c: 0 }).collect();
            return Ok(Blame { lines, commits: vec![c] });
        }
        let mut args = vec!["blame", "--porcelain"];
        if let Some(r) = &rev {
            args.push(r);
        }
        args.extend(["--", &path]);
        Ok(parse_blame(&git(&repo, &args)?))
    })
    .await
}

#[cfg(test)]
#[path = "history_tests.rs"]
mod tests;
