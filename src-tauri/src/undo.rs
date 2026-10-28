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
    DeleteRemote,
    Discard,
    StashPush,
    StashPop,
    Revert,
}

impl Kind {
    fn name(self) -> String {
        serde_json::to_value(self).unwrap().as_str().unwrap().to_string()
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

/// 每個範圍涵蓋「before 之後、到 after 為止」的紀錄
pub fn covered(raws: &[Raw], ranges: &[(Option<Mark>, Option<Mark>)]) -> Vec<bool> {
    let mut out = vec![false; raws.len()];
    for (before, after) in ranges {
        let Some(after) = after else { continue };
        let Some(a) = raws.iter().position(|r| same(r, after)) else { continue };
        let b = match before {
            Some(m) => match raws.iter().position(|r| same(r, m)) {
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
        if !covered[i..=j].iter().all(|c| *c) {
            out.push(ExtStep {
                id: format!("r{}-{}", r.new, r.time),
                kind,
                old: raws[j].old.clone(),
                new: r.new.clone(),
                time: r.time,
                branch: branch.clone(),
                msg: r.msg.clone(),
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
    read_reflog(repo).into_iter().next().map(|r| Mark { new: r.new, time: r.time, msg: r.msg })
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
    if let Some(b) = cur_on.as_ref().filter(|b| branches.contains(b)) {
        if let Some((_, w)) = moved(b) {
            if want_on.as_ref() != Some(b) || cur.head == target {
                out.push(Action::Reset { soft, sha: w });
                done.push(b.clone());
            }
        }
    }
    // 3. 切換；分離 HEAD 之間的移動用 reset
    if head && cur.head != target {
        match (&cur.head, &target) {
            (Head::Detached(_), Head::Detached(w)) => out.push(Action::Reset { soft, sha: w.clone() }),
            _ => out.push(Action::Switch(target.clone())),
        }
    }
    // 4. 切過去的分支要移動
    if let Some(b) = want_on.as_ref().filter(|b| branches.contains(b) && !done.contains(b)) {
        if let Some((_, w)) = moved(b) {
            out.push(Action::Reset { soft, sha: w });
            done.push(b.clone());
        }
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
    std::fs::create_dir_all(p.parent().unwrap()).map_err(|e| e.to_string())?;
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
    let index = git(repo, &["write-tree"]).map_err(|_| "有衝突中的檔案，無法建立備份".to_string())?.trim().to_string();
    Ok(Wip { work, index })
}

pub fn objects_exist(repo: &str, w: &Wip) -> bool {
    [&w.work, &w.index].iter().all(|t| git(repo, &["cat-file", "-e", &format!("{t}^{{tree}}")]).is_ok())
}

/// 把工作目錄與暫存區放回快照的樣子
pub fn restore(repo: &str, want: &Wip) -> Result<(), String> {
    if !objects_exist(repo, want) {
        return Err("備份已過期（超過兩週被 git 清掉），無法放回".into());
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
    let before = capture_with(repo, wip);
    let m0 = top(repo);
    let out = f()?;
    if !keep(&out) {
        return Ok(out);
    }
    if let Ok(before) = before {
        if let Ok(after) = capture_with(repo, wip) {
            let mut j = load(repo);
            j.seq += 1;
            // 做了新操作：可重做的步驟作廢
            let redo = std::mem::take(&mut j.redo);
            j.consumed.extend(redo);
            j.entries.push(Entry { id: j.seq, time: now(), kind, detail, before, after, marks: (m0, top(repo)) });
            trim(&mut j);
            let _ = save(repo, &j);
        }
    }
    Ok(out)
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
    Entry(Entry),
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
    // 復原後又出現 Kumiko 外的新紀錄：重做作廢
    if !j.redo.is_empty() {
        if let (Some(r0), Some(m)) = (raws.first(), j.redo_mark.as_ref()) {
            if !same(r0, m) && !cov[0] {
                let redo = std::mem::take(&mut j.redo);
                j.consumed.extend(redo);
                save(repo, &j)?;
            }
        }
    }
    // 排序依 reflog 的先後（比秒數精確）：Kumiko 外的步驟用它在 reflog 的位置，
    // Kumiko 的步驟放在「執行前最上面那筆」之上；同位置的依日誌順序
    let pos_of = |m: &Option<Mark>| m.as_ref().and_then(|m| raws.iter().position(|r| same(r, m))).unwrap_or(raws.len());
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
        all.push((2 * pos_of(&e.marks.0) as u64, u64::MAX - e.id, Item { step, src: Source::Entry(e.clone()) }));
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
        let i = raws.iter().position(|r| r.new == x.new && r.time == x.time && r.msg == x.msg).unwrap_or(raws.len());
        all.push((2 * i as u64 + 1, 0, Item { step, src: Source::Ext(x) }));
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
fn check_move(repo: &str, src: &Source, from: &State, want: &State) -> Result<Option<String>, String> {
    if let Some(op) = crate::commands::operation_name(repo)? {
        return Ok(Some(format!("正在{op}，請先完成或中止")));
    }
    let cur = capture(repo)?;
    let (b, h) = touched(from, want);
    if !matches(&cur, from, &b, h) {
        return Ok(Some("這之後狀態又變了，無法安全復原".into()));
    }
    match kind_of(src) {
        Some(Kind::StashPush) if cur.stash != from.stash => return Ok(Some("暫存區最上面那筆已經不是當時的，無法安全復原".into())),
        Some(Kind::StashPop) if cur.stash != from.stash => return Ok(Some("暫存區已經變了，無法安全復原".into())),
        _ => {}
    }
    if let (Some(fw), Some(ww)) = (&from.wip, &want.wip) {
        if !objects_exist(repo, ww) { return Ok(Some("備份已過期（超過兩週被 git 清掉），無法放回".into())); }
        if &snapshot(repo)? != fw { return Ok(Some("這之後檔案狀態又變了，無法安全復原".into())); }
    }
    Ok(None)
}

/// 實際走一步：分支／HEAD 用 plan，工作目錄用快照，暫存區另外處理
fn apply(repo: &str, src: &Source, from: &State, want: &State, soft: bool) -> Result<(), String> {
    let cur = capture(repo)?;
    match (kind_of(src), src) {
        (Some(Kind::DeleteRemote), Source::Entry(e)) => {
            let (remote, branch) = (e.detail.remote.clone().unwrap_or_default(), e.detail.branch.clone().unwrap_or_default());
            if want == &e.before {
                let sha = e.detail.sha.clone().ok_or("沒有記到原本的位置，無法推回去")?;
                git(repo, &["push", &remote, &format!("{sha}:refs/heads/{branch}")])?;
            } else {
                git(repo, &["push", &remote, "--delete", &branch])?;
            }
            return Ok(());
        }
        (Some(Kind::StashPush), Source::Entry(e)) => {
            if want == &e.before { git(repo, &["stash", "pop", "-q"])?; }
            else {
                let mut args = vec!["stash", "push", "--include-untracked"];
                let m = e.detail.subject.clone().unwrap_or_default();
                if !m.is_empty() { args.extend(["-m", m.as_str()]); }
                git(repo, &args)?;
            }
            return Ok(());
        }
        (Some(Kind::StashPop), Source::Entry(e)) => {
            if want == &e.before {
                let sha = e.before.stash.clone().ok_or("沒有記到暫存的內容")?;
                restore(repo, want.wip.as_ref().unwrap())?;
                git(repo, &["stash", "store", "-m", "Kumiko：復原取出", &sha])?;
            } else {
                git(repo, &["stash", "pop", "-q"])?;
            }
            return Ok(());
        }
        _ => {}
    }
    let (b, h) = touched(from, want);
    exec(repo, &plan(&cur, want, &b, h, soft))?;
    if let Some(w) = &want.wip { restore(repo, w)?; }
    Ok(())
}

fn next_done(list: &[Item]) -> Option<&Item> { list.iter().find(|i| !i.step.undone) }

fn pushed(repo: &str, src: &Source) -> bool {
    // 這一步新產生了提交，而且已經在上游裡
    let new_commit = match src {
        Source::Entry(e) => matches!(e.kind, Kind::Commit | Kind::Amend | Kind::Merge | Kind::Revert),
        Source::Ext(x) => matches!(x.kind, Ext::Commit { .. } | Ext::Amend { .. } | Ext::Merge { .. } | Ext::CherryPick { .. } | Ext::Revert { .. }),
    };
    if !new_commit { return false; }
    let Some((_, after, _, _)) = states(src) else { return false };
    let (sha, branch) = match &after.head {
        Head::Branch(b) => (after.branches.get(b).cloned().or_else(|| capture(repo).ok().and_then(|s| s.branches.get(b).cloned())), b.clone()),
        Head::Detached(_) => return false,
    };
    let Some(sha) = sha else { return false };
    git(repo, &["merge-base", "--is-ancestor", &sha, &format!("{branch}@{{upstream}}")]).is_ok()
}

fn can_revert(src: &Source) -> bool {
    match src {
        Source::Entry(e) => matches!(e.kind, Kind::Commit | Kind::Merge | Kind::Revert),
        Source::Ext(x) => matches!(x.kind, Ext::Commit { .. } | Ext::Merge { .. } | Ext::CherryPick { .. } | Ext::Revert { .. }),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoCheck { pub blocked: Option<String>, pub pushed: bool, pub can_revert: bool, pub step: Option<Step> }

pub fn check(repo: &str) -> Result<UndoCheck, String> {
    let (list, _) = items(repo)?;
    let Some(it) = next_done(&list) else { return Ok(UndoCheck { blocked: Some("沒有可以復原的步驟".into()), pushed: false, can_revert: false, step: None }) };
    let Some((before, after, _, _)) = states(&it.src) else {
        return Ok(UndoCheck { blocked: Some("這是儲存庫的第一筆提交，無法復原".into()), pushed: false, can_revert: false, step: Some(it.step.clone()) });
    };
    let blocked = check_move(repo, &it.src, &after, &before)?;
    Ok(UndoCheck { blocked, pushed: pushed(repo, &it.src), can_revert: can_revert(&it.src), step: Some(it.step.clone()) })
}

/// 執行 f 並把它產生的 reflog 記成「復原自己做的」
fn covering(repo: &str, j: &mut Journal, f: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    let m0 = top(repo);
    let r = f();
    let m1 = top(repo);
    if m0 != m1 { j.covers.push((m0, m1.clone())); }
    j.redo_mark = m1;
    r
}

pub fn undo_one(repo: &str, way: &str) -> Result<Step, String> {
    let c = check(repo)?;
    if let Some(b) = c.blocked { return Err(b); }
    let (list, mut j) = items(repo)?;
    let it = next_done(&list).cloned().ok_or("沒有可以復原的步驟")?;
    if way == "revert" {
        let (_, after, _, _) = states(&it.src).ok_or("無法反轉")?;
        let sha = match &after.head { Head::Branch(b) => after.branches.get(b).cloned(), Head::Detached(s) => Some(s.clone()) }.ok_or("找不到要反轉的提交")?;
        let merge = git(repo, &["rev-list", "--parents", "-n", "1", &sha])?.split_whitespace().count() > 2;
        let subject = git(repo, &["log", "-1", "--format=%s", &sha])?.trim().to_string();
        track(repo, Kind::Revert, Detail { branch: crate::commands::current_branch_name(repo), subject: Some(subject), sha: Some(sha.clone()), ..Default::default() }, false, || {
            let mut args = vec!["revert", "--no-edit"];
            if merge { args.extend(["-m", "1"]); }
            args.push(&sha);
            git(repo, &args).map(|_| ())
        })?;
        let mut s = history(repo)?.into_iter().next().ok_or("反轉後找不到紀錄")?;
        s.undone = false;
        return Ok(s);
    }
    let (before, after, soft, _) = states(&it.src).ok_or("無法復原")?;
    covering(repo, &mut j, || apply(repo, &it.src, &after, &before, soft))?;
    j.redo.push(it.step.id.clone());
    save(repo, &j)?;
    Ok(it.step)
}

pub fn redo_one(repo: &str) -> Result<Step, String> {
    let (list, mut j) = items(repo)?;
    let id = j.redo.last().cloned().ok_or("沒有可以重做的步驟")?;
    let it = list.iter().find(|i| i.step.id == id).cloned().ok_or("沒有可以重做的步驟")?;
    let (before, after, soft, _) = states(&it.src).ok_or("無法重做")?;
    if let Some(b) = check_move(repo, &it.src, &before, &after)? { return Err(b); }
    covering(repo, &mut j, || apply(repo, &it.src, &before, &after, soft))?;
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
pub async fn undo(repo: String, way: String) -> Result<Step, String> {
    crate::commands::blocking(move || undo_one(&repo, &way)).await
}

#[tauri::command]
pub async fn redo(repo: String) -> Result<Step, String> {
    crate::commands::blocking(move || redo_one(&repo)).await
}

#[cfg(test)]
#[path = "undo_tests.rs"]
mod tests;
