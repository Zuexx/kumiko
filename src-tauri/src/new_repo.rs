//! 建立新儲存庫：本機 git init（可加 README、忽略清單、第一筆提交），可順便在 GitHub 建立並推上去。

use crate::accounts::{self, Keyring};
use crate::commands::blocking;
use crate::gh_accounts::{active_cred, mark_invalid, mark_valid, RealGhCli};
use crate::git::{git, run, run_env};
use crate::git_auth::Cred;
use crate::github_http::{get_json, server_message, status_error, GhHttp, Reqwest, API};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub fn first_commit() -> &'static str { tr!("第一筆提交", "First commit") }

/// 忽略清單範本（名稱, 內容）；取自 github/gitignore 的常用部分
pub const TEMPLATES: &[(&str, &str)] = &[
    ("Node", "node_modules/\ndist/\nbuild/\n.env\n.env.*\nnpm-debug.log*\nyarn-error.log*\npnpm-debug.log*\n.DS_Store\nThumbs.db\n"),
    ("Python", "__pycache__/\n*.py[cod]\n.venv/\nvenv/\nenv/\n.env\ndist/\nbuild/\n*.egg-info/\n.pytest_cache/\n.mypy_cache/\n.ipynb_checkpoints/\n.DS_Store\nThumbs.db\n"),
    ("Rust", "target/\n**/*.rs.bk\n*.pdb\n.DS_Store\nThumbs.db\n"),
    ("Go", "*.exe\n*.exe~\n*.dll\n*.so\n*.dylib\n*.test\n*.out\nvendor/\n.DS_Store\nThumbs.db\n"),
    ("Java", "*.class\n*.jar\n*.war\ntarget/\nbuild/\n.gradle/\nout/\n.idea/\n*.iml\n.DS_Store\nThumbs.db\n"),
    ("VisualStudio", "bin/\nobj/\n.vs/\n*.user\n*.suo\n*.userprefs\n[Dd]ebug/\n[Rr]elease/\npackages/\nTestResults/\n.DS_Store\nThumbs.db\n"),
    ("Unity", "/[Ll]ibrary/\n/[Tt]emp/\n/[Oo]bj/\n/[Bb]uild/\n/[Bb]uilds/\n/[Ll]ogs/\n/[Uu]ser[Ss]ettings/\n/[Mm]emoryCaptures/\n*.csproj\n*.sln\n*.pidb\n*.userprefs\n.vs/\n.DS_Store\nThumbs.db\n"),
    ("Python+Node", "node_modules/\n__pycache__/\n*.py[cod]\n.venv/\nvenv/\n.env\ndist/\nbuild/\n.DS_Store\nThumbs.db\n"),
    ("通用", ".DS_Store\nThumbs.db\ndesktop.ini\n*.log\n*.tmp\n.env\n"), // i18n-ok 範本代號，前端顯示時才翻
];

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DirInfo {
    pub exists: bool,
    pub is_repo: bool,
    /// 檔案數（不含 .git），數到 10000 為止
    pub files: usize,
}

fn count_files(dir: &Path, n: &mut usize) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        if *n >= 10_000 {
            return;
        }
        let p = e.path();
        if p.is_dir() && !p.is_symlink() {
            count_files(&p, n);
        } else {
            *n += 1;
        }
    }
}

pub fn dir_info(p: &Path) -> DirInfo {
    if !p.exists() {
        return DirInfo { exists: false, is_repo: false, files: 0 };
    }
    let is_repo = p.join(".git").exists();
    let mut files = 0;
    if !is_repo {
        count_files(p, &mut files);
    }
    DirInfo { exists: true, is_repo, files }
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InitOpts {
    pub path: String,
    /// README 標題用
    pub name: String,
    pub branch: String,
    /// TEMPLATES 的名稱；None＝不加
    pub gitignore: Option<String>,
    /// 新資料夾才會加
    pub readme: bool,
    /// 資料夾原本有檔案時：要不要把它們做成第一筆提交
    pub commit_existing: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InitResult {
    pub path: String,
    pub committed: bool,
}

fn tmp_cwd() -> String {
    std::env::temp_dir().to_string_lossy().into_owned()
}

/// 失敗時把這次做的事收回：新建的資料夾整個刪（連同新建的上層），原有資料夾只刪 .git 與這次寫的檔案
struct Undo {
    dest: PathBuf,
    created: Vec<PathBuf>,
    written: Vec<PathBuf>,
    armed: bool,
}

impl Drop for Undo {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        if let Some(top) = self.created.last() {
            let _ = std::fs::remove_dir_all(top);
            return;
        }
        let _ = std::fs::remove_dir_all(self.dest.join(".git"));
        for f in &self.written {
            let _ = std::fs::remove_file(f);
        }
    }
}

/// `env` 只給測試指定提交者；正式呼叫傳空的
pub fn init_with(o: &InitOpts, env: &[(&str, &str)]) -> Result<InitResult, String> {
    let dest = PathBuf::from(&o.path);
    let info = dir_info(&dest);
    if info.is_repo {
        return Err("NEW_REPO_IS_REPO".into());
    }
    if info.exists && !dest.is_dir() {
        return Err("NEW_REPO_NOT_DIR".into());
    }
    let cwd = tmp_cwd();
    if git(&cwd, &["check-ref-format", "--branch", &o.branch]).is_err() {
        return Err("NEW_REPO_BAD_BRANCH".into());
    }
    let template = match &o.gitignore {
        None => None,
        Some(n) => Some(TEMPLATES.iter().find(|(k, _)| k == n).ok_or("NEW_REPO_BAD_TEMPLATE")?.1),
    };
    let had_files = info.files > 0;
    let readme = o.readme && !had_files;
    let commit = if had_files { o.commit_existing } else { readme || template.is_some() };
    if commit {
        for v in ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"] {
            let out = run_env(&cwd, &["var", v], None, env)?;
            if out.code != 0 {
                return Err("NEW_REPO_NO_IDENTITY".into());
            }
        }
    }

    let created: Vec<PathBuf> = dest.ancestors().take_while(|p| !p.as_os_str().is_empty() && !p.exists()).map(Path::to_path_buf).collect();
    let mut undo = Undo { dest: dest.clone(), created, written: vec![], armed: true };
    std::fs::create_dir_all(&dest).map_err(|e| format!("NEW_REPO_FAILED:{e}"))?;
    let repo = dest.to_string_lossy().into_owned();
    git(&repo, &["init", "-q"]).map_err(|e| format!("NEW_REPO_FAILED:{e}"))?;
    git(&repo, &["symbolic-ref", "HEAD", &format!("refs/heads/{}", o.branch)]).map_err(|e| format!("NEW_REPO_FAILED:{e}"))?;

    let mut put = |file: &str, text: &str| -> Result<(), String> {
        let f = dest.join(file);
        if f.exists() {
            return Ok(());
        }
        std::fs::write(&f, text).map_err(|e| format!("NEW_REPO_FAILED:{e}"))?;
        undo.written.push(f);
        Ok(())
    };
    if let Some(t) = template {
        put(".gitignore", t)?;
    }
    if readme {
        put("README.md", &format!("# {}\n", o.name.trim()))?;
    }
    if commit {
        git(&repo, &["add", "-A"]).map_err(|e| format!("NEW_REPO_FAILED:{e}"))?;
        let out = run_env(&repo, &["commit", "-q", "-m", first_commit()], None, env)?;
        if out.code != 0 {
            return Err(format!("NEW_REPO_FAILED:{}", out.stderr.trim()));
        }
    }
    undo.armed = false;
    Ok(InitResult { path: repo, committed: commit })
}

/// 設 origin（已有就改網址），有提交就推送並設上游
pub fn publish(repo: &str, url: &str, branch: &str) -> Result<(), String> {
    if git(repo, &["remote", "get-url", "origin"]).is_ok() {
        git(repo, &["remote", "set-url", "origin", url])?;
    } else {
        git(repo, &["remote", "add", "origin", url])?;
    }
    if git(repo, &["rev-parse", "-q", "--verify", "HEAD"]).is_err() {
        return Ok(());
    }
    let out = run(repo, &["push", "-u", "origin", branch], None)?;
    if out.code != 0 {
        let e = out.stderr.trim();
        let net = ["Could not resolve host", "Failed to connect", "timed out"].iter().any(|k| e.contains(k));
        return Err(if net { "NEW_REPO_NET".into() } else { format!("NEW_REPO_PUSH:{e}") });
    }
    Ok(())
}

// ---------- GitHub ----------

/// 可以建立儲存庫的擁有者：自己在前，再來是組織；組織查不到就只有自己
pub fn owners(http: &dyn GhHttp, token: &str, me: &str) -> Vec<String> {
    let mut out = vec![me.to_string()];
    if let Ok((v, _)) = get_json(http, &format!("{API}/user/orgs?per_page=100"), token) {
        out.extend(v.as_array().into_iter().flatten().filter_map(|o| o["login"].as_str()).map(String::from));
    }
    out
}

pub fn name_free(http: &dyn GhHttp, token: &str, owner: &str, name: &str) -> Result<bool, String> {
    let res = http.get(&format!("{API}/repos/{owner}/{name}"), token)?;
    match res.status {
        404 => Ok(true),
        200..=299 => Ok(false),
        _ => Err(status_error(&res).unwrap_or_else(|| trf!("GitHub 回應 {}", "GitHub responded {}", res.status))),
    }
}

/// 建立空的儲存庫，回 https 網址
pub fn create(http: &dyn GhHttp, token: &str, me: &str, owner: &str, name: &str, private: bool, desc: &str) -> Result<String, String> {
    let url = if owner.eq_ignore_ascii_case(me) { format!("{API}/user/repos") } else { format!("{API}/orgs/{owner}/repos") };
    let mut body = json!({ "name": name, "private": private, "auto_init": false });
    if !desc.trim().is_empty() {
        body["description"] = json!(desc.trim());
    }
    let res = http.send("POST", &url, token, Some(&body))?;
    if res.status == 422 && res.body.contains("already exists") {
        return Err("NEW_REPO_TAKEN".into());
    }
    if res.status == 422 {
        return Err(server_message(&res.body).unwrap_or_else(|| tr!("GitHub 不接受這個名稱", "GitHub doesn't accept this name").into()));
    }
    if let Some(e) = status_error(&res) {
        return Err(e);
    }
    let v: Value = serde_json::from_str(&res.body).map_err(|_| tr!("伺服器回應格式不正確", "Unexpected server response").to_string())?;
    v["clone_url"].as_str().map(String::from).ok_or_else(|| tr!("伺服器回應格式不正確", "Unexpected server response").into())
}

// ---------- 指令 ----------

/// 用使用中的 GitHub 帳號執行；401 標成已失效，成功就清掉
fn with_gh<T>(dir: &Path, f: impl FnOnce(&Cred) -> Result<T, String>) -> Result<T, String> {
    let cred = active_cred(dir, &Keyring, &RealGhCli)?.ok_or("GH_NO_ACCOUNT")?;
    let r = f(&cred);
    match &r {
        Err(e) if e == "GH_AUTH_EXPIRED" => mark_invalid(dir, &cred.user),
        Ok(_) => mark_valid(dir, &cred.user),
        _ => {}
    }
    r
}

#[tauri::command]
pub async fn new_repo_dir(path: String) -> Result<DirInfo, String> {
    blocking(move || Ok(dir_info(Path::new(&path)))).await
}

#[tauri::command]
pub fn gitignore_templates() -> Vec<String> {
    TEMPLATES.iter().map(|(n, _)| n.to_string()).collect()
}

#[tauri::command]
pub async fn new_repo_init(opts: InitOpts) -> Result<InitResult, String> {
    blocking(move || init_with(&opts, &[])).await
}

#[tauri::command]
pub async fn new_repo_publish(repo: String, url: String, branch: String) -> Result<(), String> {
    blocking(move || publish(&repo, &url, &branch)).await
}

#[derive(Serialize)]
pub struct Owners {
    pub login: String,
    pub owners: Vec<String>,
}

#[tauri::command]
pub async fn gh_new_repo_owners<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<Owners, String> {
    let dir = accounts::data_dir(&app)?;
    blocking(move || {
        let cred = active_cred(&dir, &Keyring, &RealGhCli)?.ok_or("GH_NO_ACCOUNT")?;
        Ok(Owners { owners: owners(&Reqwest, &cred.token, &cred.user), login: cred.user })
    })
    .await
}

#[tauri::command]
pub async fn gh_repo_name_free<R: tauri::Runtime>(app: tauri::AppHandle<R>, owner: String, name: String) -> Result<bool, String> {
    let dir = accounts::data_dir(&app)?;
    blocking(move || with_gh(&dir, |c| name_free(&Reqwest, &c.token, &owner, &name))).await
}

#[tauri::command]
pub async fn gh_create_repo<R: tauri::Runtime>(app: tauri::AppHandle<R>, owner: String, name: String, private: bool, description: String) -> Result<String, String> {
    let dir = accounts::data_dir(&app)?;
    blocking(move || with_gh(&dir, |c| create(&Reqwest, &c.token, &c.user, &owner, &name, private, &description))).await
}

#[cfg(test)]
#[path = "new_repo_tests.rs"]
mod tests;
