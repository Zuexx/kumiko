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
    /// 記下時 reflog 的筆數；同一秒內一模一樣的紀錄靠它分辨
    #[serde(default)]
    pub len: usize,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Commit,
    Amend,
    Merge,
    Pull,
    Checkout,
    CreateBranch,
    DeleteBranch,
    /// 一次刪除多個本機分支（名單放在 Detail.files）
    DeleteBranches,
    DeleteRemote,
    Discard,
    StashPush,
    StashPop,
    StashApply,
    StashDrop,
    StashRename,
    StashBranch,
    Revert,
    CherryPick,
    Reset,
    RenameBranch,
    Ignore,
    /// 整理提交（Detail.subject 放「6 → 4」）
    Organize,
}

impl Kind {
    fn name(self) -> String {
        serde_json::to_value(self)
            .ok()
            .and_then(|v| v.as_str().map(str::to_string))
            .expect("Kind has only unit variants, which serde serializes as strings")
    }
    /// 復原時分支用 reset --soft（變更留在已暫存區）
    pub fn soft(self) -> bool {
        matches!(self, Kind::Commit | Kind::Amend)
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Detail {
    pub branch: Option<String>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub subject: Option<String>,
    pub source: Option<String>,
    pub remote: Option<String>,
    pub sha: Option<String>,
    pub files: Vec<String>,
    /// 暫存在清單裡的位置（復原時放回同一個位置）
    pub index: Option<usize>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Entry {
    pub id: u64,
    pub time: i64,
    pub kind: Kind,
    pub detail: Detail,
    pub before: State,
    pub after: State,
    pub marks: (Option<Mark>, Option<Mark>),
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

fn kumiko_dir(repo: &str) -> Result<PathBuf, String> {
    Ok(PathBuf::from(git_dir(repo)?).join("kumiko"))
}

fn journal_path(repo: &str) -> Result<PathBuf, String> {
    Ok(kumiko_dir(repo)?.join("undo.json"))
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
    std::fs::create_dir_all(kumiko_dir(repo)?).map_err(|e| e.to_string())?;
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

// ---------- reflog ----------

/// reflog 的一筆（最新在前）
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Raw {
    pub old: String,
    pub new: String,
    pub time: i64,
    pub msg: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum Ext {
    Commit { subject: String },
    Amend { subject: String },
    Initial,
    Checkout { from: String, to: String },
    Reset { to: String },
    Merge { source: Option<String> },
    Pull,
    CherryPick { subject: String },
    Revert { subject: String },
    Rebase,
    Other { msg: String },
}

pub fn parse(msg: &str) -> Ext {
    let rest = |p: &str| msg.strip_prefix(p).map(|s| s.trim().to_string());
    // 「pull --rebase (start)」這類是重定基底；「pull --no-rebase:」是一般拉取
    let verb = msg.split(':').next().unwrap_or("");
    if msg.starts_with("rebase") || (verb.starts_with("pull") && verb.contains('(')) {
        return Ext::Rebase;
    }
    if rest("commit (initial):").is_some() {
        return Ext::Initial;
    }
    if let Some(s) = rest("commit (amend):") {
        return Ext::Amend { subject: s };
    }
    if rest("commit (merge):").is_some() {
        return Ext::Merge { source: None };
    }
    if let Some(s) = rest("commit:") {
        return Ext::Commit { subject: s };
    }
    if let Some((f, t)) = rest("checkout: moving from ").as_deref().and_then(|s| s.split_once(" to ")) {
        return Ext::Checkout { from: f.into(), to: t.into() };
    }
    if let Some(s) = rest("reset: moving to") {
        return Ext::Reset { to: s };
    }
    if msg.starts_with("pull") {
        return Ext::Pull;
    }
    if let Some(s) = rest("merge ") {
        let src = s.split_once(':').map(|(a, _)| a.trim().to_string());
        return Ext::Merge { source: src };
    }
    if let Some(s) = rest("cherry-pick:") {
        return Ext::CherryPick { subject: s };
    }
    if let Some(s) = rest("revert:") {
        return Ext::Revert { subject: s };
    }
    Ext::Other { msg: msg.to_string() }
}

fn same(r: &Raw, m: &Mark) -> bool {
    r.new == m.new && r.time == m.time && r.msg == m.msg
}

/// m 在 reflog 的位置：先用筆數算，對不上（例如舊紀錄被清掉）再從新到舊找
fn locate(raws: &[Raw], m: &Mark) -> Option<usize> {
    if m.len > 0 && m.len <= raws.len() {
        let i = raws.len() - m.len;
        if same(&raws[i], m) {
            return Some(i);
        }
    }
    raws.iter().position(|r| same(r, m))
}

/// 沒有移動任何東西的紀錄（例如「取消全部暫存」的 reset: moving to HEAD）
fn noop(r: &Raw) -> bool {
    r.old == r.new && !matches!(parse(&r.msg), Ext::Checkout { from, to } if from != to)
}

/// 每個範圍涵蓋「before 之後、到 after 為止」的紀錄
pub fn covered(raws: &[Raw], ranges: &[(Option<Mark>, Option<Mark>)]) -> Vec<bool> {
    let mut out = vec![false; raws.len()];
    for (before, after) in ranges {
        let Some(after) = after else { continue };
        let Some(a) = locate(raws, after) else { continue };
        let b = match before {
            Some(m) => match locate(raws, m) {
                Some(i) => i,
                None => continue,
            },
            None => raws.len(),
        };
        for c in out.iter_mut().take(b).skip(a) {
            *c = true;
        }
    }
    out
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExtStep {
    pub id: String,
    pub kind: Ext,
    pub old: String,
    pub new: String,
    pub time: i64,
    /// 當時所在的分支；分離 HEAD 為 None
    pub branch: Option<String>,
    pub msg: String,
    /// 在 reflog 的位置（最新那筆）
    pub pos: usize,
}

fn is_sha(s: &str) -> bool {
    s.len() == 40 && s.chars().all(|c| c.is_ascii_hexdigit())
}

/// 沒被涵蓋的 reflog 整理成步驟。head 是目前的 HEAD，用來往回推每一筆當時在哪個分支
pub fn external_steps(raws: &[Raw], covered: &[bool], head: &Head) -> Vec<ExtStep> {
    let mut branch = match head {
        Head::Branch(b) => Some(b.clone()),
        Head::Detached(_) => None,
    };
    let mut out = Vec::new();
    let mut i = 0;
    while i < raws.len() {
        let r = &raws[i];
        let kind = parse(&r.msg);
        // 同一次 rebase 的連續紀錄合成一步：往舊的方向吃到 (start) 為止
        let mut j = i;
        if kind == Ext::Rebase {
            while j + 1 < raws.len() && parse(&raws[j + 1].msg) == Ext::Rebase && !raws[j].msg.contains("(start)") {
                j += 1;
            }
        }
        if !covered[i..=j].iter().all(|c| *c) && !(i == j && noop(r)) {
            out.push(ExtStep {
                id: format!("r{}-{}", r.new, r.time),
                kind,
                old: raws[j].old.clone(),
                new: r.new.clone(),
                time: r.time,
                branch: branch.clone(),
                msg: r.msg.clone(),
                pos: i,
            });
        }
        // 往前推：切換之前在 from 分支（from 是提交編號代表分離 HEAD）
        for r in &raws[i..=j] {
            if let Ext::Checkout { from, .. } = parse(&r.msg) {
                branch = if is_sha(&from) { None } else { Some(from) };
            }
        }
        i = j + 1;
    }
    out
}

pub fn read_reflog(repo: &str) -> Vec<Raw> {
    let Ok(r) = Repository::open(repo) else { return vec![] };
    let Ok(log) = r.reflog("HEAD") else { return vec![] };
    log.iter()
        .map(|e| Raw {
            old: e.id_old().to_string(),
            new: e.id_new().to_string(),
            time: e.committer().when().seconds(),
            msg: String::from_utf8_lossy(e.message_bytes().unwrap_or(b"")).into_owned(),
        })
        .collect()
}

pub fn top(repo: &str) -> Option<Mark> {
    let raws = read_reflog(repo);
    let len = raws.len();
    raws.into_iter().next().map(|r| Mark { new: r.new, time: r.time, msg: r.msg, len })
}

// ---------- 由狀態算動作 ----------

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Action {
    Create { branch: String, sha: String },
    /// 移動目前所在的分支（或分離 HEAD）
    Reset { soft: bool, sha: String },
    Switch(Head),
    /// 移動不在 HEAD 上的分支；old 是預期的現值
    Update { branch: String, sha: String, old: String },
    Delete { branch: String, sha: String },
}

/// 兩個狀態之間變動的分支，以及 HEAD 有沒有變
pub fn touched(before: &State, after: &State) -> (Vec<String>, bool) {
    let mut names: Vec<String> = before.branches.keys().chain(after.branches.keys()).cloned().collect();
    names.sort();
    names.dedup();
    names.retain(|n| before.branches.get(n) != after.branches.get(n));
    (names, before.head != after.head)
}

pub fn matches(cur: &State, want: &State, branches: &[String], head: bool) -> bool {
    branches.iter().all(|b| cur.branches.get(b) == want.branches.get(b)) && (!head || cur.head == want.head)
}

/// 從 cur 走到 want（只動 branches 與 head 標出的部分）
pub fn plan(cur: &State, want: &State, branches: &[String], head: bool, soft: bool) -> Vec<Action> {
    let mut out = Vec::new();
    let target = if head { want.head.clone() } else { cur.head.clone() };
    let cur_on = match &cur.head {
        Head::Branch(b) => Some(b.clone()),
        _ => None,
    };
    let want_on = match &target {
        Head::Branch(b) => Some(b.clone()),
        _ => None,
    };
    let moved = |b: &String| match (cur.branches.get(b), want.branches.get(b)) {
        (Some(a), Some(w)) if a != w => Some((a.clone(), w.clone())),
        _ => None,
    };
    // 1. 要建立的分支
    for b in branches {
        if let (None, Some(sha)) = (cur.branches.get(b), want.branches.get(b)) {
            out.push(Action::Create { branch: b.clone(), sha: sha.clone() });
        }
    }
    // 2. 目前所在的分支要移動：在切走之前（或不切時）reset
    let mut done: Vec<String> = Vec::new();
    if let Some(b) = cur_on.as_ref().filter(|b| branches.contains(b))
        && let Some((_, w)) = moved(b)
        && (want_on.as_ref() != Some(b) || cur.head == target) {
        out.push(Action::Reset { soft, sha: w });
        done.push(b.clone());
    }
    // 3. 切換；分離 HEAD 之間的移動用 reset
    if head && cur.head != target {
        match (&cur.head, &target) {
            (Head::Detached(_), Head::Detached(w)) => out.push(Action::Reset { soft, sha: w.clone() }),
            _ => out.push(Action::Switch(target.clone())),
        }
    }
    // 4. 切過去的分支要移動
    if let Some(b) = want_on.as_ref().filter(|b| branches.contains(b) && !done.contains(b))
        && let Some((_, w)) = moved(b) {
        out.push(Action::Reset { soft, sha: w });
        done.push(b.clone());
    }
    // 5. 其他分支
    for b in branches {
        if done.contains(b) {
            continue;
        }
        if let Some((a, w)) = moved(b) {
            out.push(Action::Update { branch: b.clone(), sha: w, old: a });
        }
    }
    // 6. 要刪掉的分支（已經切走了）
    for b in branches {
        if let (Some(sha), None) = (cur.branches.get(b), want.branches.get(b)) {
            out.push(Action::Delete { branch: b.clone(), sha: sha.clone() });
        }
    }
    out
}

pub fn exec(repo: &str, actions: &[Action]) -> Result<(), String> {
    for a in actions {
        match a {
            Action::Create { branch, sha } => git(repo, &["branch", branch, sha])?,
            Action::Reset { soft: true, sha } => git(repo, &["reset", "-q", "--soft", sha])?,
            Action::Reset { soft: false, sha } => git(repo, &["reset", "-q", "--keep", sha])?,
            Action::Switch(Head::Branch(b)) => git(repo, &["switch", "-q", b])?,
            Action::Switch(Head::Detached(sha)) => git(repo, &["switch", "-q", "--detach", sha])?,
            Action::Update { branch, sha, old } => git(repo, &["update-ref", &format!("refs/heads/{branch}"), sha, old])?,
            Action::Delete { branch, sha } => git(repo, &["update-ref", "-d", &format!("refs/heads/{branch}"), sha])?,
        };
    }
    Ok(())
}

// ---------- 工作目錄快照 ----------

/// 暫存用的索引檔（複製自真正的暫存區），避免動到使用者的暫存區
fn scratch_index(repo: &str) -> Result<String, String> {
    let dir = PathBuf::from(git_dir(repo)?);
    let p = dir.join("kumiko").join("snap.index");
    std::fs::create_dir_all(dir.join("kumiko")).map_err(|e| e.to_string())?;
    let real = dir.join("index");
    if real.exists() {
        std::fs::copy(&real, &p).map_err(|e| e.to_string())?;
    } else {
        let _ = std::fs::remove_file(&p);
    }
    Ok(p.to_string_lossy().into_owned())
}

pub fn snapshot(repo: &str) -> Result<Wip, String> {
    let idx = scratch_index(repo)?;
    let env = [("GIT_INDEX_FILE", idx.as_str())];
    git_env(repo, &["add", "-A"], &env)?;
    let work = git_env(repo, &["write-tree"], &env)?.trim().to_string();
    let index = git(repo, &["write-tree"]).map_err(|_| tr!("有衝突中的檔案，無法建立備份", "Some files are in conflict, so a backup can't be made").to_string())?.trim().to_string();
    Ok(Wip { work, index })
}

pub fn objects_exist(repo: &str, w: &Wip) -> bool {
    [&w.work, &w.index].iter().all(|t| git(repo, &["cat-file", "-e", &format!("{t}^{{tree}}")]).is_ok())
}

/// 把工作目錄與暫存區放回快照的樣子
pub fn restore(repo: &str, want: &Wip) -> Result<(), String> {
    if !objects_exist(repo, want) {
        return Err(tr!("備份已過期（超過兩週被 git 清掉），無法放回", "The backup has expired (git cleans it up after two weeks) and can't be restored").into());
    }
    let cur = snapshot(repo)?;
    let names = |filter: &str| -> Result<Vec<String>, String> {
        let out = git(repo, &["diff-tree", "-r", "-z", "--no-renames", "--name-only", &format!("--diff-filter={filter}"), &cur.work, &want.work])?;
        Ok(out.split('\0').filter(|s| !s.is_empty()).map(String::from).collect())
    };
    // diff-tree 現在 快照：D＝現在有、快照沒有 → 刪掉；AMT＝從快照寫回
    for p in names("D")? {
        let _ = std::fs::remove_file(std::path::Path::new(repo).join(&p));
    }
    let write = names("AMT")?;
    if !write.is_empty() {
        let idx = scratch_index(repo)?;
        let env = [("GIT_INDEX_FILE", idx.as_str())];
        git_env(repo, &["read-tree", &want.work], &env)?;
        let mut args = vec!["checkout-index", "-f", "--"];
        args.extend(write.iter().map(|s| s.as_str()));
        git_env(repo, &args, &env)?;
    }
    git(repo, &["read-tree", &want.index])?;
    Ok(())
}

// ---------- 記錄與時間軸 ----------

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn capture_with(repo: &str, wip: bool) -> Result<State, String> {
    let mut s = capture(repo)?;
    if wip {
        s.wip = Some(snapshot(repo)?);
    }
    Ok(s)
}

/// 讀改寫日誌時要拿的鎖，避免兩個操作互相蓋掉
static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn lock() -> std::sync::MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/// 執行 f，成功就記一筆。記錄失敗不影響操作本身
pub fn track<T>(repo: &str, kind: Kind, detail: Detail, wip: bool, f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    track_if(repo, kind, detail, wip, f, |_| true)
}

/// 同 track，但 keep 回傳 false 時不記（例如合併停在衝突）
pub fn track_if<T>(
    repo: &str,
    kind: Kind,
    detail: Detail,
    wip: bool,
    f: impl FnOnce() -> Result<T, String>,
    keep: impl Fn(&T) -> bool,
) -> Result<T, String> {
    track_with(repo, kind, wip, f, keep, move |_| detail)
}

/// 同 track_if，但紀錄的 detail 由結果算出（例如只記刪成功的分支）
pub fn track_with<T>(
    repo: &str,
    kind: Kind,
    wip: bool,
    f: impl FnOnce() -> Result<T, String>,
    keep: impl Fn(&T) -> bool,
    detail: impl FnOnce(&T) -> Detail,
) -> Result<T, String> {
    let before = capture_with(repo, wip);
    let m0 = top(repo);
    let out = f()?;
    let _g = lock();
    if !keep(&out) {
        // 沒記成一步（例如停在衝突），但它動到的 reflog 仍是 Kumiko 做的
        let mut j = load(repo);
        cover_since(repo, &mut j, m0);
        let _ = save(repo, &j);
        return Ok(out);
    }
    if let Ok(before) = before
        && let Ok(after) = capture_with(repo, wip) {
        let mut j = load(repo);
        record(repo, &mut j, kind, detail(&out), before, after, m0);
        let _ = save(repo, &j);
    }
    Ok(out)
}

fn record(repo: &str, j: &mut Journal, kind: Kind, detail: Detail, before: State, after: State, m0: Option<Mark>) {
    j.seq += 1;
    // 做了新操作：可重做的步驟作廢
    let redo = std::mem::take(&mut j.redo);
    j.consumed.extend(redo);
    j.entries.push(Entry { id: j.seq, time: now(), kind, detail, before, after, marks: (m0, top(repo)) });
    trim(j);
}

/// 操作分兩段完成（例如停在衝突、之後才繼續完成）時記一筆；before、m0 是開始前存下的
pub fn record_from(repo: &str, kind: Kind, detail: Detail, before: State, m0: Option<Mark>) {
    let _g = lock();
    if let Ok(after) = capture_with(repo, before.wip.is_some()) {
        let mut j = load(repo);
        record(repo, &mut j, kind, detail, before, after, m0);
        let _ = save(repo, &j);
    }
}

/// 從 m0 到現在的 reflog 是 Kumiko 做的，但不記成步驟
pub fn cover(repo: &str, m0: Option<Mark>) {
    let _g = lock();
    let mut j = load(repo);
    cover_since(repo, &mut j, m0);
    let _ = save(repo, &j);
}

fn cover_since(repo: &str, j: &mut Journal, m0: Option<Mark>) {
    let m1 = top(repo);
    if m0 != m1 {
        j.covers.push((m0, m1));
    }
}

/// 執行 f，不記成步驟，但它產生的 reflog 不算 Kumiko 外（例如中止合併）
pub fn untracked<T>(repo: &str, f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let m0 = top(repo);
    let out = f();
    let _g = lock();
    let mut j = load(repo);
    cover_since(repo, &mut j, m0);
    let _ = save(repo, &j);
    out
}

fn trim(j: &mut Journal) {
    let n = j.entries.len();
    if n > LIMIT {
        j.entries.drain(..n - LIMIT);
    }
    let n = j.covers.len();
    if n > 4 * LIMIT {
        j.covers.drain(..n - 4 * LIMIT);
    }
    let n = j.consumed.len();
    if n > 4 * LIMIT {
        j.consumed.drain(..n - 4 * LIMIT);
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub id: String,
    pub kind: String,
    pub time: i64,
    pub external: bool,
    pub undone: bool,
    pub detail: Detail,
    /// Kumiko 外步驟的原始 git 紀錄（例如 "reset: moving to HEAD~1"）
    pub message: Option<String>,
}

fn ext_kind(e: &Ext) -> &'static str {
    match e {
        Ext::Commit { .. } => "commit",
        Ext::Amend { .. } => "amend",
        Ext::Initial => "initial",
        Ext::Checkout { .. } => "checkout",
        Ext::Reset { .. } => "reset",
        Ext::Merge { .. } => "merge",
        Ext::Pull => "pull",
        Ext::CherryPick { .. } => "cherryPick",
        Ext::Revert { .. } => "revert",
        Ext::Rebase => "rebase",
        Ext::Other { .. } => "other",
    }
}

/// 內部用：一個步驟加上退回需要的資料
#[derive(Clone, Debug)]
pub enum Source {
    Entry(Box<Entry>),
    Ext(ExtStep),
}

#[derive(Clone, Debug)]
pub struct Item {
    pub step: Step,
    pub src: Source,
}

fn ext_detail(e: &ExtStep) -> Detail {
    let mut d = Detail { branch: e.branch.clone(), sha: Some(e.new.clone()), ..Default::default() };
    match &e.kind {
        Ext::Commit { subject } | Ext::Amend { subject } | Ext::CherryPick { subject } | Ext::Revert { subject } => {
            d.subject = Some(subject.clone())
        }
        Ext::Checkout { from, to } => {
            d.from = Some(from.clone());
            d.to = Some(to.clone());
        }
        Ext::Reset { to } => d.to = Some(to.clone()),
        Ext::Merge { source } => d.source = source.clone(),
        _ => {}
    }
    d
}

/// 時間軸：已復原的在前（最近復原的在最下面），其餘依時間由新到舊；最多 LIMIT 步
pub fn items(repo: &str) -> Result<(Vec<Item>, Journal), String> {
    let mut j = load(repo);
    let raws = read_reflog(repo);
    let mut ranges: Vec<_> = j.entries.iter().map(|e| e.marks.clone()).collect();
    ranges.extend(j.covers.iter().cloned());
    let cov = covered(&raws, &ranges);
    let head = capture(repo)?.head;
    // 復原後又出現 Kumiko 外的新紀錄：重做作廢（只改記憶體裡的；下次復原／重做存檔時才寫回）
    if !j.redo.is_empty()
        && let Some(m) = j.redo_mark.as_ref() {
        let end = locate(&raws, m).unwrap_or(1.min(raws.len()));
        if (0..end).any(|i| !cov[i] && !noop(&raws[i])) {
            let redo = std::mem::take(&mut j.redo);
            j.consumed.extend(redo);
        }
    }
    // 排序依 reflog 的先後（比秒數精確）：Kumiko 外的步驟用它在 reflog 的位置，
    // Kumiko 的步驟放在「執行前最上面那筆」之上；同位置的依日誌順序
    let pos_of = |m: &Option<Mark>| m.as_ref().and_then(|m| locate(&raws, m)).unwrap_or(raws.len());
    let mut all: Vec<(u64, u64, Item)> = Vec::new();
    for e in &j.entries {
        let step = Step {
            id: format!("k{}", e.id),
            kind: e.kind.name(),
            time: e.time,
            external: false,
            undone: false,
            detail: e.detail.clone(),
            message: None,
        };
        all.push((2 * pos_of(&e.marks.0) as u64, u64::MAX - e.id, Item { step, src: Source::Entry(Box::new(e.clone())) }));
    }
    for x in external_steps(&raws, &cov, &head) {
        let step = Step {
            id: x.id.clone(),
            kind: ext_kind(&x.kind).into(),
            time: x.time,
            external: true,
            undone: false,
            detail: ext_detail(&x),
            message: Some(x.msg.clone()),
        };
        all.push((2 * x.pos as u64 + 1, 0, Item { step, src: Source::Ext(x) }));
    }
    all.retain(|(_, _, it)| !j.consumed.contains(&it.step.id));
    all.sort_by_key(|a| (a.0, a.1));
    let mut undone: Vec<Item> = Vec::new();
    for id in j.redo.iter().rev() {
        if let Some(pos) = all.iter().position(|(_, _, it)| &it.step.id == id) {
            let (_, _, mut it) = all.remove(pos);
            it.step.undone = true;
            undone.insert(0, it);
        }
    }
    // undone 依 redo 順序：redo 最後一個（最近復原的）放最下面，貼著「目前狀態」
    let mut out: Vec<Item> = undone;
    out.extend(all.into_iter().map(|(_, _, it)| it));
    out.truncate(LIMIT);
    Ok((out, j))
}

pub fn history(repo: &str) -> Result<Vec<Step>, String> {
    Ok(items(repo)?.0.into_iter().map(|i| i.step).collect())
}

#[tauri::command]
pub async fn undo_history(repo: String) -> Result<Vec<Step>, String> {
    crate::commands::blocking(move || history(&repo)).await
}

// ---------- 復原與重做 ----------

/// 某一步「之前」與「之後」的狀態（Kumiko 外的步驟從 reflog 推）
fn states(src: &Source) -> Option<(State, State, bool, bool)> {
    // 回傳 (before, after, soft, wip)
    match src {
        Source::Entry(e) => Some((e.before.clone(), e.after.clone(), e.kind.soft(), e.after.wip.is_some())),
        Source::Ext(x) => {
            let soft = matches!(x.kind, Ext::Commit { .. } | Ext::Amend { .. });
            match &x.kind {
                Ext::Initial => None,
                Ext::Checkout { from, to } => {
                    let h = |n: &str, sha: &str| if is_sha(n) { Head::Detached(sha.to_string()) } else { Head::Branch(n.to_string()) };
                    let mk = |head| State { head, branches: BTreeMap::new(), stash: None, wip: None };
                    Some((mk(h(from, &x.old)), mk(h(to, &x.new)), false, false))
                }
                _ => {
                    let (b, a) = match &x.branch {
                        Some(b) => {
                            let mk = |sha: &str| State { head: Head::Branch(b.clone()), branches: [(b.clone(), sha.to_string())].into(), stash: None, wip: None };
                            (mk(&x.old), mk(&x.new))
                        }
                        None => {
                            let mk = |sha: &str| State { head: Head::Detached(sha.to_string()), branches: BTreeMap::new(), stash: None, wip: None };
                            (mk(&x.old), mk(&x.new))
                        }
                    };
                    Some((b, a, soft, false))
                }
            }
        }
    }
}

fn kind_of(src: &Source) -> Option<Kind> {
    match src { Source::Entry(e) => Some(e.kind), Source::Ext(_) => None }
}

/// 從 cur 走到 want 前，確認 cur 和 from 一致；回傳擋下的原因
/// back＝復原（從 after 走回 before）；暫存區的操作前後狀態可能一模一樣，只能靠它分辨方向
fn check_move(repo: &str, src: &Source, from: &State, want: &State, back: bool) -> Result<Option<String>, String> {
    if let Some(op) = crate::commands::operation_name(repo)? {
        return Ok(Some(trf!("正在{op}，請先完成或中止", "A {op} is in progress; finish or abort it first")));
    }
    let cur = capture(repo)?;
    let (b, h) = touched(from, want);
    if !matches(&cur, from, &b, h) {
        return Ok(Some(tr!("這之後狀態又變了，無法安全復原", "Things changed since then, so it can't be undone safely").into()));
    }
    // update-ref -d 不檢查工作樹；要刪的分支若被其他工作樹佔用，先擋下來
    let doomed: Vec<&String> = b.iter().filter(|n| from.branches.contains_key(*n) && !want.branches.contains_key(*n)).collect();
    if !doomed.is_empty() {
        let used = crate::worktree::branches_used_elsewhere(repo)?;
        if let Some(n) = doomed.into_iter().find(|n| used.contains(n)) {
            return Ok(Some(trf!("分支 {n} 正被其他工作樹使用，無法刪除", "Branch {n} is in use by another worktree, so it can't be deleted")));
        }
    }
    match src {
        Source::Entry(e) if e.kind == Kind::StashPush && cur.stash != from.stash => {
            return Ok(Some(tr!("暫存區最上面那筆已經不是當時的，無法安全復原", "The top stash isn't the one from then, so it can't be undone safely").into()))
        }
        Source::Entry(e) if e.kind == Kind::StashPop => {
            // 重做要再取出同一筆；復原則要暫存區沒被動過
            let ok = match (&e.detail.sha, !back) {
                (Some(sha), true) => stash_index(repo, sha)?.is_some(),
                _ => cur.stash == from.stash,
            };
            if !ok { return Ok(Some(tr!("暫存區已經變了，無法安全復原", "The stash list has changed, so it can't be undone safely").into())); }
        }
        Source::Entry(e) if matches!(e.kind, Kind::StashApply | Kind::StashDrop | Kind::StashRename) => {
            let sha = e.detail.sha.as_deref().unwrap_or_default();
            let there = crate::stash::index_of(repo, sha)?.is_some();
            // 刪除的復原要那筆還不在清單裡；其餘都要那筆還在
            let ok = if e.kind == Kind::StashDrop && back { !there } else { there };
            if !ok { return Ok(Some(tr!("暫存區已經變了，無法安全復原", "The stash list has changed, so it can't be undone safely").into())); }
        }
        Source::Entry(e) if e.kind == Kind::Ignore => {
            let want_now = if back { &e.detail.to } else { &e.detail.from };
            if &crate::files::read_gitignore(repo) != want_now {
                return Ok(Some(tr!("之後 .gitignore 又改過，無法安全復原", ".gitignore changed since then, so it can't be undone safely").into()));
            }
        }
        Source::Entry(e) if e.kind == Kind::StashBranch => {
            return Ok(Some(tr!("從暫存建立分支無法自動復原；可以切回原本的分支，再刪掉新分支", "Creating a branch from a stash can't be undone automatically; switch back to the original branch and delete the new one").into()))
        }
        _ => {}
    }
    if let (Some(fw), Some(ww)) = (&from.wip, &want.wip) {
        if !objects_exist(repo, ww) { return Ok(Some(tr!("備份已過期（超過兩週被 git 清掉），無法放回", "The backup has expired (git cleans it up after two weeks) and can't be restored").into())); }
        if &snapshot(repo)? != fw { return Ok(Some(tr!("這之後檔案狀態又變了，無法安全復原", "Files changed since then, so it can't be undone safely").into())); }
    }
    Ok(None)
}

/// 實際走一步：分支／HEAD 用 plan，工作目錄用快照，暫存區另外處理
fn apply(repo: &str, src: &Source, from: &State, want: &State, soft: bool, back: bool) -> Result<(), String> {
    let cur = capture(repo)?;
    match (kind_of(src), src) {
        (Some(Kind::DeleteRemote), Source::Entry(e)) => {
            let (remote, branch) = (e.detail.remote.clone().unwrap_or_default(), e.detail.branch.clone().unwrap_or_default());
            if back {
                let sha = e.detail.sha.clone().ok_or(tr!("沒有記到原本的位置，無法推回去", "The original position wasn't recorded, so it can't be pushed back"))?;
                git(repo, &["push", &remote, &format!("{sha}:refs/heads/{branch}")])?;
            } else {
                git(repo, &["push", &remote, "--delete", &branch])?;
            }
            return Ok(());
        }
        // 用 branch -m 改回去，上游設定才會跟著搬
        (Some(Kind::RenameBranch), Source::Entry(e)) => {
            let (old, new) = (e.detail.from.clone().unwrap_or_default(), e.detail.to.clone().unwrap_or_default());
            if back { git(repo, &["branch", "-m", &new, &old])?; } else { git(repo, &["branch", "-m", &old, &new])?; }
            return Ok(());
        }
        (Some(Kind::StashPush), Source::Entry(e)) => {
            if back { git(repo, &["stash", "pop", "-q"])?; }
            else {
                let mut args = vec!["stash", "push", "--include-untracked"];
                let m = e.detail.subject.clone().unwrap_or_default();
                if !m.is_empty() { args.extend(["-m", m.as_str()]); }
                git(repo, &args)?;
            }
            return Ok(());
        }
        (Some(Kind::StashPop), Source::Entry(e)) => {
            // detail.sha 是取出的那一筆（可能不是最上面那筆）；舊紀錄沒有就用最上面那筆
            if back {
                let sha = e.detail.sha.clone().or_else(|| e.before.stash.clone()).ok_or(tr!("沒有記到暫存的內容", "The stash contents weren't recorded"))?;
                restore(repo, want.wip.as_ref().ok_or(tr!("沒有記到工作區的內容", "The working tree contents weren't recorded"))?)?;
                // 新紀錄記著原本的訊息與位置；舊紀錄沒有就用提交訊息、放最上面
                let msg = e.detail.subject.clone().filter(|_| e.detail.index.is_some())
                    .or_else(|| git(repo, &["log", "-1", "--format=%s", &sha]).ok().map(|m| m.trim().to_string()))
                    .filter(|m| !m.is_empty())
                    .unwrap_or_else(|| tr!("Kumiko：復原取出", "Kumiko: undo pop").to_string());
                crate::stash::insert_at(repo, e.detail.index.unwrap_or(0), &sha, &msg)?;
            } else {
                let name = match &e.detail.sha {
                    Some(sha) => format!("stash@{{{}}}", stash_index(repo, sha)?.ok_or(tr!("暫存區裡找不到那一筆", "That stash wasn't found"))?),
                    None => "stash@{0}".into(),
                };
                git(repo, &["stash", "pop", "-q", &name])?;
            }
            return Ok(());
        }
        (Some(Kind::StashApply), Source::Entry(e)) => {
            if back {
                restore(repo, want.wip.as_ref().ok_or(tr!("沒有記到套用前的檔案", "The files from before applying weren't recorded"))?)?;
            } else {
                let sha = e.detail.sha.clone().ok_or(tr!("沒有記到暫存的內容", "The stash contents weren't recorded"))?;
                let i = crate::stash::index_of(repo, &sha)?.ok_or(tr!("暫存區裡找不到那一筆", "That stash wasn't found"))?;
                git(repo, &["stash", "apply", "-q", &format!("stash@{{{i}}}")])?;
            }
            return Ok(());
        }
        (Some(Kind::StashDrop), Source::Entry(e)) => {
            let sha = e.detail.sha.clone().ok_or(tr!("沒有記到暫存的內容", "The stash contents weren't recorded"))?;
            if back {
                crate::stash::insert_at(repo, e.detail.index.unwrap_or(0), &sha, e.detail.subject.as_deref().unwrap_or(tr!("Kumiko：復原刪除", "Kumiko: undo delete")))?;
            } else {
                crate::stash::drop_sha(repo, &sha)?;
            }
            return Ok(());
        }
        // 只動 .gitignore 和追蹤狀態；不用工作目錄快照（快照看不到被忽略的檔，重做時會誤刪）
        (Some(Kind::Ignore), Source::Entry(e)) => {
            let text = if back { &e.detail.from } else { &e.detail.to };
            crate::files::write_gitignore(repo, text.as_deref())?;
            if back { crate::files::retrack(repo, &e.detail.files)?; } else { crate::files::untrack(repo, &e.detail.files)?; }
            return Ok(());
        }
        (Some(Kind::StashRename), Source::Entry(e)) => {
            let sha = e.detail.sha.clone().ok_or(tr!("沒有記到暫存的內容", "The stash contents weren't recorded"))?;
            let subject = if back { &e.detail.from } else { &e.detail.to };
            crate::stash::set_subject(repo, &sha, subject.as_deref().unwrap_or_default())?;
            return Ok(());
        }
        _ => {}
    }
    let (b, h) = touched(from, want);
    exec(repo, &plan(&cur, want, &b, h, soft))?;
    if let Some(w) = &want.wip { restore(repo, w)?; }
    Ok(())
}

/// 暫存區裡某一筆的位置
fn stash_index(repo: &str, sha: &str) -> Result<Option<usize>, String> {
    if capture(repo)?.stash.is_none() { return Ok(None); }
    Ok(git(repo, &["stash", "list", "--format=%H"])?.lines().position(|l| l.trim() == sha))
}

fn next_done(list: &[Item]) -> Option<&Item> { list.iter().find(|i| !i.step.undone) }

fn pushed(repo: &str, src: &Source) -> bool {
    // 這一步新產生了提交，而且已經在上游裡
    let new_commit = match src {
        Source::Entry(e) => matches!(e.kind, Kind::Commit | Kind::Amend | Kind::Merge | Kind::Revert | Kind::CherryPick | Kind::Organize),
        Source::Ext(x) => matches!(x.kind, Ext::Commit { .. } | Ext::Amend { .. } | Ext::Merge { .. } | Ext::CherryPick { .. } | Ext::Revert { .. }),
    };
    if !new_commit || (is_merge(src) && !real_merge(repo, src)) { return false; }
    let Some((_, after, _, _)) = states(src) else { return false };
    let (sha, branch) = match &after.head {
        Head::Branch(b) => (after.branches.get(b).cloned().or_else(|| capture(repo).ok().and_then(|s| s.branches.get(b).cloned())), b.clone()),
        Head::Detached(_) => return false,
    };
    let Some(sha) = sha else { return false };
    git(repo, &["merge-base", "--is-ancestor", &sha, &format!("{branch}@{{upstream}}")]).is_ok()
}

fn can_revert(repo: &str, src: &Source) -> bool {
    let ok = match src {
        Source::Entry(e) => matches!(e.kind, Kind::Commit | Kind::Merge | Kind::Revert | Kind::CherryPick),
        Source::Ext(x) => matches!(x.kind, Ext::Commit { .. } | Ext::Merge { .. } | Ext::CherryPick { .. } | Ext::Revert { .. }),
    };
    ok && (!is_merge(src) || real_merge(repo, src))
}

fn is_merge(src: &Source) -> bool {
    match src {
        Source::Entry(e) => e.kind == Kind::Merge,
        Source::Ext(x) => matches!(x.kind, Ext::Merge { .. }),
    }
}

/// 分支這一步的前後位置
fn tips(src: &Source) -> Option<(String, String)> {
    let (before, after, _, _) = states(src)?;
    let tip = |s: &State| match &s.head {
        Head::Branch(b) => s.branches.get(b).cloned(),
        Head::Detached(sha) => Some(sha.clone()),
    };
    Some((tip(&before)?, tip(&after)?))
}

/// 真的產生了合併提交（不是快轉）：新提交有兩個以上的父提交，第一個是合併前的位置
fn real_merge(repo: &str, src: &Source) -> bool {
    let Some((old, new)) = tips(src) else { return false };
    let Ok(line) = git(repo, &["rev-list", "--parents", "-n", "1", &new]) else { return false };
    let parents: Vec<&str> = line.split_whitespace().skip(1).collect();
    parents.len() > 1 && parents[0] == old
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoCheck { pub blocked: Option<String>, pub pushed: bool, pub can_revert: bool, pub step: Option<Step> }

pub fn check(repo: &str) -> Result<UndoCheck, String> {
    let (list, _) = items(repo)?;
    let Some(it) = next_done(&list) else { return Ok(UndoCheck { blocked: Some(tr!("沒有可以復原的步驟", "Nothing to undo").into()), pushed: false, can_revert: false, step: None }) };
    let Some((before, after, _, _)) = states(&it.src) else {
        return Ok(UndoCheck { blocked: Some(tr!("這是儲存庫的第一筆提交，無法復原", "This is the repository's first commit and can't be undone").into()), pushed: false, can_revert: false, step: Some(it.step.clone()) });
    };
    let blocked = check_move(repo, &it.src, &after, &before, true)?;
    Ok(UndoCheck { blocked, pushed: pushed(repo, &it.src), can_revert: can_revert(repo, &it.src), step: Some(it.step.clone()) })
}

/// 執行 f 並把它產生的 reflog 記成「復原自己做的」
fn covering(repo: &str, j: &mut Journal, f: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    let m0 = top(repo);
    let r = f();
    cover_since(repo, j, m0);
    j.redo_mark = top(repo);
    r
}

fn stale() -> &'static str { tr!("清單已經變了，請再試一次", "The list has changed; please try again") }

/// expect 是前端以為的下一步；對不上就不做（例如連按兩次、或中間又有新操作）
pub fn undo_one(repo: &str, way: &str, expect: Option<&str>) -> Result<Step, String> {
    let _g = lock();
    let c = check(repo)?;
    if let Some(b) = c.blocked { return Err(b); }
    let (list, mut j) = items(repo)?;
    let it = next_done(&list).cloned().ok_or(tr!("沒有可以復原的步驟", "Nothing to undo"))?;
    if expect.is_some_and(|id| id != it.step.id) { return Err(stale().into()); }
    if way == "revert" {
        let (_, after, _, _) = states(&it.src).ok_or(tr!("無法反轉", "Can't revert"))?;
        let sha = match &after.head { Head::Branch(b) => after.branches.get(b).cloned(), Head::Detached(s) => Some(s.clone()) }.ok_or(tr!("找不到要反轉的提交", "Can't find the commit to revert"))?;
        let subject = git(repo, &["log", "-1", "--format=%s", &sha])?.trim().to_string();
        let detail = Detail { branch: crate::commands::current_branch_name(repo), subject: Some(subject), sha: Some(sha.clone()), ..Default::default() };
        let before = capture(repo)?;
        let m0 = top(repo);
        let args = crate::actions::revert_args(repo, &sha)?;
        git(repo, &args.iter().map(String::as_str).collect::<Vec<_>>())?;
        record(repo, &mut j, Kind::Revert, detail, before, capture(repo)?, m0);
        save(repo, &j)?;
        let mut s = items(repo)?.0.into_iter().next().map(|i| i.step).ok_or(tr!("反轉後找不到紀錄", "Can't find the record after reverting"))?;
        s.undone = false;
        return Ok(s);
    }
    let (before, after, soft, _) = states(&it.src).ok_or(tr!("無法復原", "Can't undo"))?;
    covering(repo, &mut j, || apply(repo, &it.src, &after, &before, soft, true))?;
    j.redo.push(it.step.id.clone());
    save(repo, &j)?;
    Ok(it.step)
}

pub fn redo_one(repo: &str, expect: Option<&str>) -> Result<Step, String> {
    let _g = lock();
    let (list, mut j) = items(repo)?;
    let id = j.redo.last().cloned().ok_or(tr!("沒有可以重做的步驟", "Nothing to redo"))?;
    if expect.is_some_and(|e| e != id) { return Err(stale().into()); }
    let it = list.iter().find(|i| i.step.id == id).cloned().ok_or(tr!("沒有可以重做的步驟", "Nothing to redo"))?;
    let (before, after, soft, _) = states(&it.src).ok_or(tr!("無法重做", "Can't redo"))?;
    if let Some(b) = check_move(repo, &it.src, &before, &after, false)? { return Err(b); }
    // 重做提交用 reset --soft：暫存區必須還是那筆提交的內容，否則下次提交會悄悄帶進差異
    if soft {
        let (_, tip) = tips(&it.src).ok_or(tr!("無法重做", "Can't redo"))?;
        let index = git(repo, &["write-tree"]).map_err(|_| tr!("有衝突中的檔案，無法重做", "Some files are in conflict, so it can't be redone").to_string())?;
        if index.trim() != git(repo, &["rev-parse", &format!("{tip}^{{tree}}")])?.trim() {
            return Err(tr!("暫存區之後又變了，無法安全重做", "The stash list changed since then, so it can't be redone safely").into());
        }
    }
    covering(repo, &mut j, || apply(repo, &it.src, &before, &after, soft, false))?;
    j.redo.pop();
    save(repo, &j)?;
    let mut s = it.step;
    s.undone = false;
    Ok(s)
}

#[tauri::command]
pub async fn undo_check(repo: String) -> Result<UndoCheck, String> {
    crate::commands::blocking(move || check(&repo)).await
}

#[tauri::command]
pub async fn undo(repo: String, way: String, expect: Option<String>) -> Result<Step, String> {
    crate::commands::blocking(move || undo_one(&repo, &way, expect.as_deref())).await
}

#[tauri::command]
pub async fn redo(repo: String, expect: Option<String>) -> Result<Step, String> {
    crate::commands::blocking(move || redo_one(&repo, expect.as_deref())).await
}

#[cfg(test)]
#[path = "undo_tests.rs"]
mod tests;
