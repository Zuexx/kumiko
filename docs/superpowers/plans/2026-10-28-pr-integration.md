# PR 整合（GitHub）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Kumiko 裡看 PR 清單、看 PR 內容與檢查、開新 PR、審查、合併，全部透過使用者已登入的 `gh`。

**Architecture:** 後端新增 `gh.rs`（呼叫 gh 執行檔）、`github.rs`（純函式：網址判斷、GraphQL 查詢與解析、寫入指令參數）、`pr.rs`（Tauri 指令）。前端新增 `pr.ts`（純邏輯）、`markdown.ts`、`usePullRequests.ts`（每個分頁一份 PR 狀態），以及 `PrList`／`PrDetail`／`PrCreate`／`PrFrame`／`Avatar` 元件；`RepoView` 只負責把它們放到 A／B／C 三種位置。

**Tech Stack:** Tauri 2、Rust（serde_json）、React 19 + TypeScript、vitest；新增前端套件 `marked`、`dompurify`，測試用 `jsdom`。

**Spec:** `docs/superpowers/specs/2026-10-28-pr-integration-design.md`

## Global Constraints

- 回覆與介面文字一律繁體中文，術語盡量中文（例：拉取要求、檢查、審查、草稿、合併提交）。
- 工作目錄：worktree `~/Documents/labs/ai-projects/kumiko-pr`，分支 `feat/pr-integration`；不要切 user 工作目錄（`kumiko`）的分支。完成後 `--no-ff` 合回 main。
- TDD：先寫會失敗的測試。後端 `pnpm test:rust`，前端 `pnpm test`。
- 權限：只借用 `gh` 的登入，不做程式內登入、不讀寫權杖。
- 所有 gh 呼叫都帶 `-R HOST/OWNER/REPO`（`gh api` 用 `--hostname`），工作目錄設為儲存庫根目錄。
- 長文字（PR 說明、留言、審查意見）一律經 stdin 傳給 gh（`--body-file -`），不放在參數裡。
- 呼叫 gh 要比照 git：Windows 加 `CREATE_NO_WINDOW`；環境變數 `GH_PROMPT_DISABLED=1`、`GH_NO_UPDATE_NOTIFIER=1`、`NO_COLOR=1`。
- 合併後刪分支只刪遠端分支（沿用現有 `delete_remote_branch`），絕不用 `gh pr merge --delete-branch`。
- 設定鍵：`kumiko.prView`（A／B／C，預設 A）、`kumiko.prMergeWay`（merge／squash／rebase）。
- PR 清單只列開啟中的，上限 50；定時更新只在目前分頁、距上次至少 60 秒。
- 新增視窗層級的監聽時必須看 `active`（藏起來的分頁不能反應）。
- Mac WebView 的 `user-select` 要加 `-webkit-` 前綴。
- 每個 commit 訊息結尾加：`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- 終端機找不到 cargo 時先 `export PATH="$HOME/.cargo/bin:$PATH"`。

## Review Focus

1. **從 Dock／Finder 啟動時 PATH 沒有 Homebrew** → 仍要找得到 `/opt/homebrew/bin/gh` 或 `/usr/local/bin/gh`，不能顯示「需要安裝 gh」。（Task 1：`locate_falls_back_to_extra_dirs`）
2. **來自分叉（fork）的 PR** → head 分支不在這個儲存庫：提交圖不標記、合併後不問要不要刪遠端分支，但可以取出。（Task 2 fixture 的 `isCrossRepository`、Task 6 `prByBranch skips cross-repo`、Task 10 的刪除判斷）
3. **作者帳號已刪除（author 為 null）、沒有任何檢查（statusCheckRollup 為 null）** → 顯示「ghost」與不顯示檢查，不能當掉。（Task 2、Task 3 fixture）
4. **大檔或二進位檔，GitHub 不給 patch** → 顯示「檔案太大或是二進位檔，請在 GitHub 看」，不是空白差異。（Task 4 `parse_files_keeps_missing_patch`、Task 9 檔案分頁）
5. **origin 網址各種寫法**（scp 形式 ssh、`ssh://`、沒有 `.git`、企業版主機、GitLab、本機路徑）→ GitHub 的都認得，其他整區藏起來。（Task 1 `parse_remote_*`）

---

## 檔案地圖

| 檔案 | 責任 |
|---|---|
| `src-tauri/src/gh.rs`（新） | 找 gh 執行檔、執行 gh、把「沒裝」「沒登入」轉成固定錯誤代碼 |
| `src-tauri/src/github.rs`（新） | 純函式：`parse_remote`、GraphQL 查詢字串、回應解析、寫入指令參數 |
| `src-tauri/src/pr.rs`（新） | Tauri 指令：`gh_repo`、`pr_list`、`pr_detail`、`pr_files`、`pr_template`、`pr_commits_local`、`pr_create`、`pr_merge`、`pr_disable_auto`、`pr_review`、`pr_comment`、`pr_ready`、`pr_update_branch`、`pr_rerun_failed`、`pr_checkout` |
| `src-tauri/src/pr_tests.rs`（新） | 上面三個檔案的測試（假的 gh 腳本、fixture JSON、暫存目錄真儲存庫） |
| `src-tauri/tests/fixtures/*.json`（新） | gh 回應範例 |
| `src-tauri/src/lib.rs` | 註冊模組與指令 |
| `src-tauri/src/commands.rs` | `blocking` 改 `pub(crate)`；測試模組改 `pub(crate)` |
| `src-tauri/src/commands_tests.rs` | 測試輔助函式改 `pub(crate)` 給 `pr_tests` 用 |
| `src/api.ts` | PR 型別與呼叫 |
| `src/pr.ts`、`src/pr.test.ts`（新） | 純邏輯 |
| `src/markdown.ts`、`src/markdown.test.ts`（新） | Markdown 轉安全 HTML |
| `src/usePullRequests.ts`（新） | 每個分頁的 gh 狀態、PR 清單、更新時機 |
| `src/components/Avatar.tsx`（新） | 頭像，載入失敗退回縮寫 |
| `src/components/PrList.tsx`（新） | 側欄「拉取要求」區與 PR 列 |
| `src/components/PrDetail.tsx`（新） | PR 詳情四分頁、合併區、審查區 |
| `src/components/PrCreate.tsx`（新） | 開新 PR 表單 |
| `src/components/PrFrame.tsx`（新） | 依 A／B／C 決定外框 |
| `src/styles/pr.css`（新） | 樣式 |
| `src/components/Sidebar.tsx` | 加 `extra` 插槽 |
| `src/components/CommitGraph.tsx` | 分支標籤旁的 PR 標記 |
| `src/RepoView.tsx` | 接上 PR 狀態、三種位置、取出／在本機解決／合併後刪分支 |
| `src/App.tsx` | `prView` 設定與「設定」選單 |
| `src/main.tsx` | 匯入 `pr.css` |

---

### Task 1: gh 執行器、遠端網址判斷、`gh_repo` 指令

**Files:**
- Create: `src-tauri/src/gh.rs`
- Create: `src-tauri/src/github.rs`
- Create: `src-tauri/src/pr.rs`
- Create: `src-tauri/src/pr_tests.rs`
- Create: `src-tauri/tests/fixtures/repo.json`
- Modify: `src-tauri/src/lib.rs`（加 `mod gh; mod github; mod pr;` 與註冊 `pr::gh_repo`）
- Modify: `src-tauri/src/commands.rs:12`（`async fn blocking` → `pub(crate) async fn blocking`）、`src-tauri/src/commands.rs:1000-1002`（`mod tests;` → `pub(crate) mod tests;`）
- Modify: `src-tauri/src/commands_tests.rs`（`struct Tmp`、`Tmp::new`、`Tmp::path`、`sh`、`init_repo`、`write`、`commit_file`、`run` 加 `pub(crate)`）

**Interfaces:**
- Produces:
  - `gh::Gh { pub program: PathBuf }`、`Gh::find() -> Gh`、`Gh::run(&self, cwd: &str, args: &[String], stdin: Option<&str>) -> Result<String, String>`
  - `gh::locate(path_env: Option<OsString>, extra: &[&str]) -> Option<PathBuf>`、常數 `gh::GH_MISSING = "GH_MISSING"`、`gh::GH_AUTH = "GH_AUTH"`
  - `github::RepoId { host, owner, name }`、`RepoId::slug() -> String`、`github::parse_remote(url: &str) -> Option<RepoId>`
  - `github::Person { login, avatar }`、`github::person(v: &Value) -> Person`、`github::s(v, key) -> String`、`github::nodes(v) -> &[Value]`
  - `github::data(raw: &str) -> Result<Value, String>`、`github::graphql_args(id, query, number: Option<u64>) -> Vec<String>`、`github::REPO_Q`、`github::GhRepo`、`github::parse_repo(id, data) -> GhRepo`
  - `pr::origin_url(repo) -> Option<String>`、`pr::remote_name(repo) -> Option<String>`、`pr::repo_id(repo) -> Result<RepoId, String>`
  - `pr::GhRepoResult`（JSON：`{kind:"ok",repo}`／`{kind:"notGithub"}`／`{kind:"missing"}`／`{kind:"auth",host}`）、`pr::gh_repo_with(gh, repo)`、指令 `gh_repo(repo)`
  - 測試輔助 `pr_tests::fake_gh(t, stdout, code, stderr) -> Gh`、`pr_tests::gh_args(t) -> Vec<String>`、`pr_tests::gh_stdin(t) -> String`

- [ ] **Step 1: 把測試輔助函式開放給新測試檔**

`src-tauri/src/commands.rs` 結尾改成：

```rust
#[cfg(test)]
#[path = "commands_tests.rs"]
pub(crate) mod tests;
```

`src-tauri/src/commands.rs` 的 `blocking` 改成 `pub(crate) async fn blocking<T: Send + 'static>(`。

`src-tauri/src/commands_tests.rs` 這些項目前面加 `pub(crate)`：`struct Tmp(PathBuf)` → `pub(crate) struct Tmp(pub(crate) PathBuf);`、`fn new()`、`fn path(`、`fn sh(`、`fn init_repo(`、`fn write(`、`fn commit_file(`、`fn run<F`。

Run: `pnpm test:rust`
Expected: 88 項全過（只改可見性）。

- [ ] **Step 2: 寫失敗的測試**

`src-tauri/src/pr.rs` 先放骨架讓測試能編譯：

```rust
//! PR 整合的後端指令：讀取走 gh api graphql，寫入走 gh pr …。

#[cfg(test)]
#[path = "pr_tests.rs"]
mod tests;
```

`src-tauri/src/lib.rs` 開頭改成：

```rust
mod commands;
mod gh;
mod git;
mod github;
mod pr;
```

`src-tauri/src/gh.rs` 與 `src-tauri/src/github.rs` 先建空檔（各一行模組註解）。

`src-tauri/tests/fixtures/repo.json`：

```json
{"data":{"viewer":{"login":"Zuexx"},"repository":{"defaultBranchRef":{"name":"main"},"mergeCommitAllowed":true,"squashMergeAllowed":true,"rebaseMergeAllowed":false,"autoMergeAllowed":true}}}
```

`src-tauri/src/pr_tests.rs`：

```rust
// PR 整合的測試：純函式直接測；要呼叫 gh 的用假的 gh 腳本，記下參數與 stdin，不連 GitHub。

use super::*;
use crate::commands::tests::{commit_file, init_repo, sh, Tmp};
use crate::gh::{locate, Gh, GH_AUTH, GH_MISSING};
use crate::github::*;

/// 假的 gh：把參數一行一個寫進 args.txt、stdin 寫進 stdin.txt，印出 stdout／stderr 後以 code 結束。
#[cfg(unix)]
pub(crate) fn fake_gh(t: &Tmp, stdout: &str, code: i32, stderr: &str) -> Gh {
    use std::os::unix::fs::PermissionsExt;
    let dir = t.path("fakegh");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(format!("{dir}/out.txt"), stdout).unwrap();
    std::fs::write(format!("{dir}/err.txt"), stderr).unwrap();
    let script = format!(
        "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{dir}/args.txt'\ncat > '{dir}/stdin.txt'\ncat '{dir}/out.txt'\ncat '{dir}/err.txt' >&2\nexit {code}\n"
    );
    let p = format!("{dir}/gh");
    std::fs::write(&p, script).unwrap();
    std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
    Gh { program: p.into() }
}

#[cfg(unix)]
pub(crate) fn gh_args(t: &Tmp) -> Vec<String> {
    std::fs::read_to_string(t.path("fakegh/args.txt")).unwrap().lines().map(String::from).collect()
}

#[cfg(unix)]
pub(crate) fn gh_stdin(t: &Tmp) -> String {
    std::fs::read_to_string(t.path("fakegh/stdin.txt")).unwrap_or_default()
}

fn id() -> RepoId {
    RepoId { host: "github.com".into(), owner: "Zuexx".into(), name: "kumiko".into() }
}

// ---------- 遠端網址 ----------

#[test]
fn parse_remote_https_and_ssh_forms() {
    for url in [
        "https://github.com/Zuexx/kumiko.git",
        "https://github.com/Zuexx/kumiko",
        "https://github.com/Zuexx/kumiko/",
        "https://user@github.com/Zuexx/kumiko.git",
        "git@github.com:Zuexx/kumiko.git",
        "ssh://git@github.com/Zuexx/kumiko.git",
        "ssh://git@github.com:22/Zuexx/kumiko",
    ] {
        assert_eq!(parse_remote(url), Some(id()), "{url}");
    }
}

#[test]
fn parse_remote_enterprise_host() {
    let r = parse_remote("git@github.mycorp.com:team/app.git").unwrap();
    assert_eq!((r.host.as_str(), r.owner.as_str(), r.name.as_str()), ("github.mycorp.com", "team", "app"));
    assert_eq!(r.slug(), "github.mycorp.com/team/app");
}

#[test]
fn parse_remote_rejects_non_github() {
    for url in [
        "https://gitlab.com/a/b.git",
        "git@bitbucket.org:a/b.git",
        "/tmp/remote.git",
        "C:\\repos\\remote.git",
        "https://github.com/onlyowner",
        "https://github.com/a/b/c",
    ] {
        assert_eq!(parse_remote(url), None, "{url}");
    }
}

// ---------- 找 gh 與執行 ----------

#[test]
fn locate_finds_gh_on_path() {
    let t = Tmp::new();
    let dir = t.path("bin");
    std::fs::create_dir_all(&dir).unwrap();
    let exe = if cfg!(windows) { "gh.exe" } else { "gh" };
    std::fs::write(format!("{dir}/{exe}"), "").unwrap();
    assert_eq!(locate(Some(dir.clone().into()), &[]), Some(std::path::Path::new(&dir).join(exe)));
}

#[test]
fn locate_falls_back_to_extra_dirs() {
    let t = Tmp::new();
    let dir = t.path("brew");
    std::fs::create_dir_all(&dir).unwrap();
    let exe = if cfg!(windows) { "gh.exe" } else { "gh" };
    std::fs::write(format!("{dir}/{exe}"), "").unwrap();
    // PATH 只有 /usr/bin 這類系統目錄（從 Dock 啟動時的情況）
    assert_eq!(locate(Some(t.path("empty").into()), &[dir.as_str()]), Some(std::path::Path::new(&dir).join(exe)));
    assert_eq!(locate(None, &[t.path("nothing").as_str()]), None);
}

#[test]
fn run_missing_program_is_gh_missing() {
    let t = Tmp::new();
    let gh = Gh { program: t.path("no-such-gh").into() };
    assert_eq!(gh.run(&t.path(""), &["--version".into()], None), Err(GH_MISSING.to_string()));
}

#[cfg(unix)]
#[test]
fn run_not_logged_in_is_gh_auth() {
    let t = Tmp::new();
    let gh = fake_gh(&t, "", 4, "To get started with GitHub CLI, please run:  gh auth login");
    assert_eq!(gh.run(&t.path(""), &["api".into()], None), Err(GH_AUTH.to_string()));
}

#[cfg(unix)]
#[test]
fn run_other_failure_returns_stderr_and_passes_stdin() {
    let t = Tmp::new();
    let gh = fake_gh(&t, "", 1, "GraphQL: Could not resolve to a PullRequest\n");
    assert_eq!(gh.run(&t.path(""), &["pr".into(), "view".into()], Some("內文")), Err("GraphQL: Could not resolve to a PullRequest".to_string()));
    assert_eq!(gh_stdin(&t), "內文");
}

// ---------- GraphQL ----------

#[test]
fn data_returns_graphql_error_message() {
    assert_eq!(data(r#"{"data":null,"errors":[{"message":"壞掉了"}]}"#).unwrap_err(), "壞掉了");
    assert!(data("不是 JSON").unwrap_err().starts_with("看不懂 GitHub 的回應"));
    assert_eq!(data(r#"{"data":{"x":1}}"#).unwrap()["x"], 1);
}

#[test]
fn graphql_args_pass_owner_name_and_number() {
    let a = graphql_args(&id(), "query{x}", Some(42));
    assert_eq!(a, ["api", "graphql", "--hostname", "github.com", "-f", "query=query{x}", "-f", "owner=Zuexx", "-f", "name=kumiko", "-F", "number=42"]);
    assert!(!graphql_args(&id(), "q", None).contains(&"-F".to_string()));
}

#[test]
fn parse_repo_reads_merge_ways_and_viewer() {
    let r = parse_repo(&id(), &data(include_str!("../tests/fixtures/repo.json")).unwrap());
    assert_eq!(r.default_branch, "main");
    assert_eq!(r.merge_ways, ["merge", "squash"]);
    assert!(r.auto_merge);
    assert_eq!(r.viewer, "Zuexx");
}

// ---------- gh_repo ----------

#[test]
fn gh_repo_without_github_origin_is_not_github() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let gh = Gh { program: t.path("no-such-gh").into() };
    assert!(matches!(gh_repo_with(&gh, &r), Ok(GhRepoResult::NotGithub)));
    sh(&r, &["remote", "add", "origin", "https://gitlab.com/a/b.git"]);
    assert!(matches!(gh_repo_with(&gh, &r), Ok(GhRepoResult::NotGithub)));
}

#[test]
fn gh_repo_without_gh_is_missing() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", "git@github.com:Zuexx/kumiko.git"]);
    let gh = Gh { program: t.path("no-such-gh").into() };
    assert!(matches!(gh_repo_with(&gh, &r), Ok(GhRepoResult::Missing)));
}

#[cfg(unix)]
#[test]
fn gh_repo_reads_repo_through_gh() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", "git@github.com:Zuexx/kumiko.git"]);
    let gh = fake_gh(&t, include_str!("../tests/fixtures/repo.json"), 0, "");
    match gh_repo_with(&gh, &r).unwrap() {
        GhRepoResult::Ok { repo } => assert_eq!((repo.owner.as_str(), repo.default_branch.as_str()), ("Zuexx", "main")),
        _ => panic!("應該是 Ok"),
    }
    assert!(gh_args(&t).contains(&"owner=Zuexx".to_string()));
    let gh = fake_gh(&t, "", 4, "gh auth login");
    assert!(matches!(gh_repo_with(&gh, &r), Ok(GhRepoResult::Auth { host }) if host == "github.com"));
}

#[test]
fn origin_url_prefers_origin_then_first_remote() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert_eq!(origin_url(&r), None);
    sh(&r, &["remote", "add", "upstream", "https://github.com/a/up.git"]);
    assert_eq!(origin_url(&r).as_deref(), Some("https://github.com/a/up.git"));
    sh(&r, &["remote", "add", "origin", "https://github.com/a/mine.git"]);
    assert_eq!(origin_url(&r).as_deref(), Some("https://github.com/a/mine.git"));
    assert_eq!(remote_name(&r).as_deref(), Some("origin"));
}
```

（`commit_file` 這裡還沒用到，後面的 Task 會用；若編譯器警告未使用，先保留。）

- [ ] **Step 3: 跑測試確認失敗**

Run: `pnpm test:rust pr::tests`
Expected: 編譯失敗（`parse_remote`、`Gh`、`locate` 等不存在）。

- [ ] **Step 4: 實作 `gh.rs`**

```rust
//! 呼叫 GitHub CLI（gh）。登入、權杖、企業版主機都交給 gh，Kumiko 不碰權杖。

use std::ffi::OsString;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 找不到 gh 執行檔
pub const GH_MISSING: &str = "GH_MISSING";
/// gh 還沒登入
pub const GH_AUTH: &str = "GH_AUTH";

/// 從 Dock／Finder 啟動的 app 拿不到終端機的 PATH，Homebrew 的位置要自己補
const EXTRA_DIRS: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin"];

pub struct Gh {
    pub program: PathBuf,
}

/// 在 PATH 與額外目錄裡找 gh；找不到回傳 None。
pub fn locate(path_env: Option<OsString>, extra: &[&str]) -> Option<PathBuf> {
    let exe = if cfg!(windows) { "gh.exe" } else { "gh" };
    let mut dirs: Vec<PathBuf> = path_env.map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    dirs.extend(extra.iter().map(PathBuf::from));
    dirs.into_iter().map(|d| d.join(exe)).find(|p| p.is_file())
}

impl Gh {
    pub fn find() -> Gh {
        Gh { program: locate(std::env::var_os("PATH"), EXTRA_DIRS).unwrap_or_else(|| PathBuf::from("gh")) }
    }

    /// 在 cwd 執行 gh。非零結束碼回傳 stderr；沒登入回傳 GH_AUTH，找不到執行檔回傳 GH_MISSING。
    pub fn run(&self, cwd: &str, args: &[String], stdin: Option<&str>) -> Result<String, String> {
        let mut cmd = Command::new(&self.program);
        cmd.current_dir(cwd)
            .args(args)
            .env("GH_PROMPT_DISABLED", "1")
            .env("GH_NO_UPDATE_NOTIFIER", "1")
            .env("NO_COLOR", "1")
            .env("GIT_TERMINAL_PROMPT", "0")
            .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(GH_MISSING.into()),
            Err(e) => return Err(format!("無法執行 gh：{e}")),
        };
        if let Some(input) = stdin {
            if let Some(mut pipe) = child.stdin.take() {
                pipe.write_all(input.as_bytes()).map_err(|e| e.to_string())?;
            }
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if out.status.success() {
            return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
        }
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if err.contains("gh auth login") {
            return Err(GH_AUTH.into());
        }
        Err(if err.is_empty() {
            format!("gh {} 失敗（結束碼 {}）", args.first().map(String::as_str).unwrap_or(""), out.status.code().unwrap_or(-1))
        } else {
            err
        })
    }
}
```

- [ ] **Step 5: 實作 `github.rs` 的網址、GraphQL 共用部分與儲存庫查詢**

```rust
//! GitHub 相關的純函式：判斷遠端網址、GraphQL 查詢與回應解析、gh 寫入指令的參數。

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, PartialEq)]
pub struct RepoId {
    pub host: String,
    pub owner: String,
    pub name: String,
}

impl RepoId {
    /// gh -R 用的 HOST/OWNER/REPO
    pub fn slug(&self) -> String {
        format!("{}/{}/{}", self.host, self.owner, self.name)
    }
}

/// 從遠端網址取出 GitHub 儲存庫；不是 GitHub（主機名稱不含 github）回傳 None。
pub fn parse_remote(url: &str) -> Option<RepoId> {
    let u = url.trim();
    let scheme = ["https://", "http://", "ssh://", "git://"].iter().find_map(|p| u.strip_prefix(p));
    let (host, path) = if let Some(rest) = scheme {
        let (hostpart, path) = rest.split_once('/')?;
        let host = hostpart.rsplit_once('@').map_or(hostpart, |(_, h)| h);
        (host.split(':').next()?, path)
    } else {
        // scp 形式：git@github.com:owner/repo.git
        let (hostpart, path) = u.split_once(':')?;
        (hostpart.rsplit_once('@').map_or(hostpart, |(_, h)| h), path)
    };
    let host = host.to_ascii_lowercase();
    if !host.contains("github") {
        return None;
    }
    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let mut it = path.split('/');
    let (owner, name) = (it.next()?, it.next()?);
    if owner.is_empty() || name.is_empty() || it.next().is_some() {
        return None;
    }
    Some(RepoId { host, owner: owner.into(), name: name.into() })
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Person {
    pub login: String,
    pub avatar: String,
}

pub fn s(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or("").to_string()
}

/// 帳號被刪掉時 GitHub 回傳 null，顯示成 ghost
pub fn person(v: &Value) -> Person {
    if v.is_null() {
        return Person { login: "ghost".into(), avatar: String::new() };
    }
    Person { login: s(v, "login"), avatar: s(v, "avatarUrl") }
}

pub fn nodes(v: &Value) -> &[Value] {
    v["nodes"].as_array().map(|a| a.as_slice()).unwrap_or(&[])
}

/// 解析 gh api graphql 的輸出，有錯誤時回傳第一個錯誤訊息。
pub fn data(raw: &str) -> Result<Value, String> {
    let v: Value = serde_json::from_str(raw).map_err(|e| format!("看不懂 GitHub 的回應：{e}"))?;
    if let Some(msg) = v["errors"][0]["message"].as_str() {
        return Err(msg.to_string());
    }
    Ok(v["data"].clone())
}

pub fn graphql_args(id: &RepoId, query: &str, number: Option<u64>) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "api".into(), "graphql".into(), "--hostname".into(), id.host.clone(),
        "-f".into(), format!("query={query}"),
        "-f".into(), format!("owner={}", id.owner),
        "-f".into(), format!("name={}", id.name),
    ];
    if let Some(n) = number {
        a.push("-F".into());
        a.push(format!("number={n}"));
    }
    a
}

pub const REPO_Q: &str = "query($owner:String!,$name:String!){viewer{login} repository(owner:$owner,name:$name){defaultBranchRef{name} mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed autoMergeAllowed}}";

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GhRepo {
    pub host: String,
    pub owner: String,
    pub name: String,
    pub default_branch: String,
    /// 儲存庫允許的合併方式：merge／squash／rebase
    pub merge_ways: Vec<String>,
    pub auto_merge: bool,
    /// 目前登入的帳號
    pub viewer: String,
}

pub fn parse_repo(id: &RepoId, d: &Value) -> GhRepo {
    let r = &d["repository"];
    let mut ways = vec![];
    for (k, w) in [("mergeCommitAllowed", "merge"), ("squashMergeAllowed", "squash"), ("rebaseMergeAllowed", "rebase")] {
        if r[k].as_bool().unwrap_or(false) {
            ways.push(w.to_string());
        }
    }
    GhRepo {
        host: id.host.clone(),
        owner: id.owner.clone(),
        name: id.name.clone(),
        default_branch: r["defaultBranchRef"]["name"].as_str().unwrap_or("main").to_string(),
        merge_ways: ways,
        auto_merge: r["autoMergeAllowed"].as_bool().unwrap_or(false),
        viewer: s(&d["viewer"], "login"),
    }
}
```

- [ ] **Step 6: 實作 `pr.rs` 的 `gh_repo`**

在 `pr.rs` 骨架的模組註解下方、測試模組上方加入：

```rust
use crate::commands::blocking;
use crate::gh::{Gh, GH_AUTH, GH_MISSING};
use crate::git::git;
use crate::github::*;
use serde::Serialize;

/// 優先用 origin，沒有就用第一個遠端
pub(crate) fn remote_name(repo: &str) -> Option<String> {
    let remotes = git(repo, &["remote"]).ok()?;
    remotes.lines().find(|r| *r == "origin").or_else(|| remotes.lines().next()).map(String::from)
}

pub(crate) fn origin_url(repo: &str) -> Option<String> {
    let name = remote_name(repo)?;
    git(repo, &["remote", "get-url", &name]).ok().map(|s| s.trim().to_string())
}

pub(crate) fn repo_id(repo: &str) -> Result<RepoId, String> {
    origin_url(repo).as_deref().and_then(parse_remote).ok_or_else(|| "這個儲存庫的遠端不是 GitHub".to_string())
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GhRepoResult {
    Ok { repo: GhRepo },
    NotGithub,
    Missing,
    Auth { host: String },
}

pub(crate) fn gh_repo_with(gh: &Gh, repo: &str) -> Result<GhRepoResult, String> {
    let Some(id) = origin_url(repo).as_deref().and_then(parse_remote) else {
        return Ok(GhRepoResult::NotGithub);
    };
    match gh.run(repo, &graphql_args(&id, REPO_Q, None), None) {
        Ok(out) => Ok(GhRepoResult::Ok { repo: parse_repo(&id, &data(&out)?) }),
        Err(e) if e == GH_MISSING => Ok(GhRepoResult::Missing),
        Err(e) if e == GH_AUTH => Ok(GhRepoResult::Auth { host: id.host }),
        Err(e) => Err(e),
    }
}

#[tauri::command]
pub async fn gh_repo(repo: String) -> Result<GhRepoResult, String> {
    blocking(move || gh_repo_with(&Gh::find(), &repo)).await
}
```

`src-tauri/src/lib.rs` 的 `generate_handler!` 最後加 `pr::gh_repo,`。

- [ ] **Step 7: 跑測試確認通過**

Run: `pnpm test:rust`
Expected: 全部通過（原 88 項＋新測試）。

- [ ] **Step 8: Commit**

```bash
git add src-tauri
git commit -m "PR 整合：gh 執行器、遠端網址判斷與 gh_repo

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: PR 清單（`pr_list`）

**Files:**
- Modify: `src-tauri/src/github.rs`（加 `LIST_Q`、`PrSummary`、`check_state`、`rollup`、`parse_list`）
- Modify: `src-tauri/src/pr.rs`（加 `pr_list_with`、指令 `pr_list`）
- Modify: `src-tauri/src/lib.rs`（註冊 `pr::pr_list`）
- Create: `src-tauri/tests/fixtures/list.json`
- Test: `src-tauri/src/pr_tests.rs`

**Interfaces:**
- Consumes: Task 1 的 `RepoId`、`Person`、`person`、`s`、`nodes`、`data`、`graphql_args`、`repo_id`、`Gh`、`fake_gh`、`gh_args`
- Produces:
  - `github::check_state(n: &Value) -> &'static str`（"ok"／"bad"／"run"／"skip"）
  - `github::rollup(pr: &Value, field: &str) -> &[Value]`（`pr[field].nodes[0].commit.statusCheckRollup.contexts.nodes`）
  - `github::PrSummary`（JSON 欄位：`number, title, url, isDraft, updatedAt, author, head, base, crossRepo, reviewDecision, requested, mergeable, mergeState, autoMerge, viewerIsAuthor, checks`）
  - `github::parse_list(d: &Value) -> Vec<PrSummary>`、`pr::pr_list_with(gh, repo)`、指令 `pr_list(repo) -> Vec<PrSummary>`

- [ ] **Step 1: 寫 fixture**

`src-tauri/tests/fixtures/list.json`（#42 同儲存庫、有各種檢查、等 Zuexx 審查；#37 來自分叉的草稿、作者已刪除、沒有檢查）：

```json
{"data":{"repository":{"pullRequests":{"nodes":[
{"number":42,"title":"多儲存庫分頁","url":"https://github.com/Zuexx/kumiko/pull/42","isDraft":false,"updatedAt":"2026-10-28T08:00:00Z",
 "author":{"login":"mei","avatarUrl":"https://avatars.githubusercontent.com/u/2?v=4"},
 "headRefName":"feat/repo-tabs","baseRefName":"main","isCrossRepository":false,
 "reviewDecision":"REVIEW_REQUIRED","mergeable":"MERGEABLE","mergeStateStatus":"BLOCKED","autoMergeRequest":null,"viewerDidAuthor":false,
 "reviewRequests":{"nodes":[{"requestedReviewer":{"login":"Zuexx"}},{"requestedReviewer":{}}]},
 "commits":{"nodes":[{"commit":{"statusCheckRollup":{"contexts":{"nodes":[
   {"__typename":"CheckRun","status":"COMPLETED","conclusion":"SUCCESS"},
   {"__typename":"CheckRun","status":"COMPLETED","conclusion":"FAILURE"},
   {"__typename":"CheckRun","status":"IN_PROGRESS","conclusion":null},
   {"__typename":"CheckRun","status":"COMPLETED","conclusion":"SKIPPED"},
   {"__typename":"StatusContext","state":"PENDING"},
   {"__typename":"StatusContext","state":"ERROR"}
 ]}}}}]}},
{"number":37,"title":"修正 Windows 路徑","url":"https://github.com/Zuexx/kumiko/pull/37","isDraft":true,"updatedAt":"2026-10-20T08:00:00Z",
 "author":null,"headRefName":"main","baseRefName":"main","isCrossRepository":true,
 "reviewDecision":null,"mergeable":"UNKNOWN","mergeStateStatus":"DRAFT","autoMergeRequest":{"enabledAt":"2026-10-21T00:00:00Z"},"viewerDidAuthor":false,
 "reviewRequests":{"nodes":[]},
 "commits":{"nodes":[{"commit":{"statusCheckRollup":null}}]}}
]}}}}
```

- [ ] **Step 2: 寫失敗的測試**（加到 `pr_tests.rs`）

```rust
// ---------- PR 清單 ----------

#[test]
fn check_state_maps_check_runs_and_statuses() {
    let v: serde_json::Value = serde_json::from_str(include_str!("../tests/fixtures/list.json")).unwrap();
    let ctx = rollup(&v["data"]["repository"]["pullRequests"]["nodes"][0], "commits");
    let got: Vec<&str> = ctx.iter().map(check_state).collect();
    assert_eq!(got, ["ok", "bad", "run", "skip", "run", "bad"]);
}

#[test]
fn parse_list_reads_summary_fields() {
    let prs = parse_list(&data(include_str!("../tests/fixtures/list.json")).unwrap());
    assert_eq!(prs.len(), 2);
    let a = &prs[0];
    assert_eq!((a.number, a.head.as_str(), a.base.as_str()), (42, "feat/repo-tabs", "main"));
    assert_eq!(a.author.login, "mei");
    assert_eq!(a.requested, ["Zuexx"]);
    assert_eq!(a.review_decision.as_deref(), Some("REVIEW_REQUIRED"));
    assert_eq!((a.mergeable.as_str(), a.merge_state.as_str()), ("MERGEABLE", "BLOCKED"));
    assert!(!a.cross_repo && !a.is_draft && !a.auto_merge && !a.viewer_is_author);
    assert_eq!(a.checks, ["ok", "bad", "run", "skip", "run", "bad"]);
}

#[test]
fn parse_list_handles_fork_ghost_and_no_checks() {
    let prs = parse_list(&data(include_str!("../tests/fixtures/list.json")).unwrap());
    let b = &prs[1];
    assert!(b.cross_repo && b.is_draft && b.auto_merge);
    assert_eq!(b.author.login, "ghost");
    assert_eq!(b.review_decision, None);
    assert!(b.checks.is_empty());
}

#[cfg(unix)]
#[test]
fn pr_list_queries_open_prs_of_origin() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", "https://github.com/Zuexx/kumiko.git"]);
    let gh = fake_gh(&t, include_str!("../tests/fixtures/list.json"), 0, "");
    assert_eq!(pr_list_with(&gh, &r).unwrap().len(), 2);
    let a = gh_args(&t);
    assert!(a.iter().any(|x| x.starts_with("query=") && x.contains("states:OPEN")));
    assert!(a.contains(&"name=kumiko".to_string()));
}
```

- [ ] **Step 3: 跑測試確認失敗**

Run: `pnpm test:rust pr::tests`
Expected: 編譯失敗（`rollup`、`parse_list`、`pr_list_with` 不存在）。

- [ ] **Step 4: 實作**（加到 `github.rs`）

```rust
const ROLLUP: &str = "statusCheckRollup{contexts(first:100){nodes{__typename ... on CheckRun{name status conclusion startedAt completedAt detailsUrl checkSuite{workflowRun{databaseId}}} ... on StatusContext{context state targetUrl createdAt}}}}";

pub fn list_query() -> String {
    format!("query($owner:String!,$name:String!){{repository(owner:$owner,name:$name){{pullRequests(states:OPEN,first:50,orderBy:{{field:UPDATED_AT,direction:DESC}}){{nodes{{number title url isDraft updatedAt author{{login avatarUrl}} headRefName baseRefName isCrossRepository reviewDecision mergeable mergeStateStatus autoMergeRequest{{enabledAt}} viewerDidAuthor reviewRequests(first:20){{nodes{{requestedReviewer{{... on User{{login}}}}}}}} commits(last:1){{nodes{{commit{{{ROLLUP}}}}}}}}}}}}}}}")
}

/// 一項檢查的結果：ok 通過、bad 失敗、run 執行中或等待、skip 略過（不算進總數）
pub fn check_state(n: &Value) -> &'static str {
    if n["__typename"].as_str() == Some("StatusContext") {
        return match n["state"].as_str() {
            Some("SUCCESS") => "ok",
            Some("PENDING") | Some("EXPECTED") => "run",
            _ => "bad",
        };
    }
    if n["status"].as_str() != Some("COMPLETED") {
        return "run";
    }
    match n["conclusion"].as_str() {
        Some("SUCCESS") => "ok",
        Some("NEUTRAL") | Some("SKIPPED") => "skip",
        _ => "bad",
    }
}

/// PR 最後一個提交的檢查清單；沒有檢查時是空的
pub fn rollup<'a>(pr: &'a Value, field: &str) -> &'a [Value] {
    nodes(&pr[field]["nodes"][0]["commit"]["statusCheckRollup"]["contexts"])
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PrSummary {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub is_draft: bool,
    pub updated_at: String,
    pub author: Person,
    pub head: String,
    pub base: String,
    /// 來自分叉：head 分支不在這個儲存庫
    pub cross_repo: bool,
    /// APPROVED／CHANGES_REQUESTED／REVIEW_REQUIRED
    pub review_decision: Option<String>,
    /// 被要求審查的帳號
    pub requested: Vec<String>,
    /// MERGEABLE／CONFLICTING／UNKNOWN
    pub mergeable: String,
    /// GitHub 的 mergeStateStatus：CLEAN／BLOCKED／BEHIND／DIRTY／UNSTABLE／HAS_HOOKS／DRAFT／UNKNOWN
    pub merge_state: String,
    pub auto_merge: bool,
    pub viewer_is_author: bool,
    pub checks: Vec<String>,
}

pub fn parse_list(d: &Value) -> Vec<PrSummary> {
    nodes(&d["repository"]["pullRequests"])
        .iter()
        .map(|p| PrSummary {
            number: p["number"].as_u64().unwrap_or(0),
            title: s(p, "title"),
            url: s(p, "url"),
            is_draft: p["isDraft"].as_bool().unwrap_or(false),
            updated_at: s(p, "updatedAt"),
            author: person(&p["author"]),
            head: s(p, "headRefName"),
            base: s(p, "baseRefName"),
            cross_repo: p["isCrossRepository"].as_bool().unwrap_or(false),
            review_decision: p["reviewDecision"].as_str().map(String::from),
            requested: nodes(&p["reviewRequests"])
                .iter()
                .filter_map(|n| n["requestedReviewer"]["login"].as_str().map(String::from))
                .collect(),
            mergeable: s(p, "mergeable"),
            merge_state: s(p, "mergeStateStatus"),
            auto_merge: !p["autoMergeRequest"].is_null(),
            viewer_is_author: p["viewerDidAuthor"].as_bool().unwrap_or(false),
            checks: rollup(p, "commits").iter().map(|n| check_state(n).to_string()).collect(),
        })
        .collect()
}
```

加到 `pr.rs`：

```rust
pub(crate) fn pr_list_with(gh: &Gh, repo: &str) -> Result<Vec<PrSummary>, String> {
    let id = repo_id(repo)?;
    let out = gh.run(repo, &graphql_args(&id, &list_query(), None), None)?;
    Ok(parse_list(&data(&out)?))
}

#[tauri::command]
pub async fn pr_list(repo: String) -> Result<Vec<PrSummary>, String> {
    blocking(move || pr_list_with(&Gh::find(), &repo)).await
}
```

`lib.rs` 註冊 `pr::pr_list,`。

- [ ] **Step 5: 跑測試確認通過**

Run: `pnpm test:rust`
Expected: 全過。

- [ ] **Step 6: Commit**

```bash
git add src-tauri
git commit -m "PR 整合：pr_list 讀取開啟中的 PR 與檢查狀態

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: PR 詳情（`pr_detail`）

**Files:**
- Modify: `src-tauri/src/github.rs`（加 `detail_query`、`PrComment`、`PrReview`、`PrCommit`、`PrCheck`、`PrDetail`、`parse_detail`）
- Modify: `src-tauri/src/pr.rs`（`pr_detail_with`、指令 `pr_detail`）、`src-tauri/src/lib.rs`
- Create: `src-tauri/tests/fixtures/detail.json`
- Test: `src-tauri/src/pr_tests.rs`

**Interfaces:**
- Consumes: Task 2 的 `ROLLUP`、`check_state`、`rollup`
- Produces:
  - `PrComment { author: Person, body, at, path: Option<String>, line: Option<u64> }`
  - `PrReview { author, state, body, at, comments: Vec<PrComment> }`（跳過 state 為 PENDING 的）
  - `PrCommit { oid, headline, author: Person }`
  - `PrCheck { name, state, started_at: Option<String>, completed_at: Option<String>, url: Option<String>, run_id: Option<u64> }`
  - `PrDetail { body, created_at, comments, reviews, commits, checks }`（JSON camelCase）
  - `parse_detail(d) -> PrDetail`、指令 `pr_detail(repo, number: u64) -> PrDetail`

- [ ] **Step 1: 寫 fixture**

`src-tauri/tests/fixtures/detail.json`：

```json
{"data":{"repository":{"pullRequest":{"body":"把畫面搬進 `RepoView`","createdAt":"2026-10-27T01:00:00Z",
"comments":{"nodes":[{"author":{"login":"mei","avatarUrl":"https://a/2"},"body":"看起來不錯","createdAt":"2026-10-27T03:00:00Z"}]},
"reviews":{"nodes":[
 {"author":{"login":"mei","avatarUrl":"https://a/2"},"state":"COMMENTED","body":"","submittedAt":"2026-10-27T02:00:00Z",
  "comments":{"nodes":[{"author":{"login":"mei","avatarUrl":"https://a/2"},"body":"這行要大小寫不分","createdAt":"2026-10-27T02:00:00Z","path":"src/tabs.ts","line":48,"originalLine":47}]}},
 {"author":null,"state":"APPROVED","body":"OK","submittedAt":"2026-10-27T04:00:00Z","comments":{"nodes":[]}},
 {"author":{"login":"Zuexx","avatarUrl":""},"state":"PENDING","body":"","submittedAt":null,"comments":{"nodes":[]}}
]},
"commits":{"nodes":[{"commit":{"oid":"9a529a4aaaa","messageHeadline":"分頁列三種版面","author":{"name":"Zuexx","user":{"login":"Zuexx","avatarUrl":"https://a/1"}}}},
                    {"commit":{"oid":"554102fbbbb","messageHeadline":"重開恢復","author":{"name":"某人","user":null}}}]},
"lastCommit":{"nodes":[{"commit":{"statusCheckRollup":{"contexts":{"nodes":[
 {"__typename":"CheckRun","name":"建置（macOS）","status":"COMPLETED","conclusion":"SUCCESS","startedAt":"2026-10-27T01:00:00Z","completedAt":"2026-10-27T01:01:52Z","detailsUrl":"https://github.com/x/runs/1","checkSuite":{"workflowRun":{"databaseId":111}}},
 {"__typename":"CheckRun","name":"測試","status":"COMPLETED","conclusion":"FAILURE","startedAt":"2026-10-27T01:00:00Z","completedAt":"2026-10-27T01:00:58Z","detailsUrl":"https://github.com/x/runs/2","checkSuite":{"workflowRun":{"databaseId":111}}},
 {"__typename":"StatusContext","context":"vercel","state":"PENDING","targetUrl":null,"createdAt":"2026-10-27T01:00:00Z"}
]}}}}]}
}}}}
```

- [ ] **Step 2: 寫失敗的測試**

```rust
// ---------- PR 詳情 ----------

#[test]
fn parse_detail_reads_comments_reviews_and_inline() {
    let d = parse_detail(&data(include_str!("../tests/fixtures/detail.json")).unwrap());
    assert_eq!(d.body, "把畫面搬進 `RepoView`");
    assert_eq!(d.comments.len(), 1);
    assert_eq!(d.comments[0].path, None);
    assert_eq!(d.reviews.len(), 2, "PENDING 的審查不算");
    let inline = &d.reviews[0].comments[0];
    assert_eq!((inline.path.as_deref(), inline.line), (Some("src/tabs.ts"), Some(48)));
    assert_eq!(d.reviews[1].author.login, "ghost");
    assert_eq!(d.reviews[1].state, "APPROVED");
}

#[test]
fn parse_detail_reads_commits_and_checks() {
    let d = parse_detail(&data(include_str!("../tests/fixtures/detail.json")).unwrap());
    assert_eq!(d.commits[0].author.login, "Zuexx");
    assert_eq!(d.commits[1].author.login, "某人", "沒有 GitHub 帳號時用提交者姓名");
    assert_eq!(d.checks.len(), 3);
    assert_eq!((d.checks[1].name.as_str(), d.checks[1].state.as_str(), d.checks[1].run_id), ("測試", "bad", Some(111)));
    assert_eq!((d.checks[2].name.as_str(), d.checks[2].state.as_str(), d.checks[2].run_id), ("vercel", "run", None));
    assert_eq!(d.checks[0].url.as_deref(), Some("https://github.com/x/runs/1"));
}

#[cfg(unix)]
#[test]
fn pr_detail_passes_number() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", "https://github.com/Zuexx/kumiko.git"]);
    let gh = fake_gh(&t, include_str!("../tests/fixtures/detail.json"), 0, "");
    assert_eq!(pr_detail_with(&gh, &r, 42).unwrap().commits.len(), 2);
    assert!(gh_args(&t).contains(&"number=42".to_string()));
}
```

- [ ] **Step 3: 跑測試確認失敗**

Run: `pnpm test:rust pr::tests`
Expected: 編譯失敗（`parse_detail`、`pr_detail_with` 不存在）。

- [ ] **Step 4: 實作**（`github.rs`）

```rust
pub fn detail_query() -> String {
    let who = "author{login avatarUrl}";
    format!("query($owner:String!,$name:String!,$number:Int!){{repository(owner:$owner,name:$name){{pullRequest(number:$number){{body createdAt comments(first:100){{nodes{{{who} body createdAt}}}} reviews(first:100){{nodes{{{who} state body submittedAt comments(first:100){{nodes{{{who} body createdAt path line originalLine}}}}}}}} commits(first:250){{nodes{{commit{{oid messageHeadline author{{name user{{login avatarUrl}}}}}}}}}} lastCommit:commits(last:1){{nodes{{commit{{{ROLLUP}}}}}}}}}}}}}}")
}

#[derive(Serialize, Debug)]
pub struct PrComment {
    pub author: Person,
    pub body: String,
    pub at: String,
    /// 行內留言的檔案與行號；一般留言為 None
    pub path: Option<String>,
    pub line: Option<u64>,
}

#[derive(Serialize, Debug)]
pub struct PrReview {
    pub author: Person,
    /// APPROVED／CHANGES_REQUESTED／COMMENTED／DISMISSED
    pub state: String,
    pub body: String,
    pub at: String,
    pub comments: Vec<PrComment>,
}

#[derive(Serialize, Debug)]
pub struct PrCommit {
    pub oid: String,
    pub headline: String,
    pub author: Person,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PrCheck {
    pub name: String,
    pub state: String,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub url: Option<String>,
    /// GitHub Actions 的工作流程執行編號，重跑失敗的檢查用
    pub run_id: Option<u64>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PrDetail {
    pub body: String,
    pub created_at: String,
    pub comments: Vec<PrComment>,
    pub reviews: Vec<PrReview>,
    pub commits: Vec<PrCommit>,
    pub checks: Vec<PrCheck>,
}

fn comment(c: &Value) -> PrComment {
    PrComment {
        author: person(&c["author"]),
        body: s(c, "body"),
        at: s(c, "createdAt"),
        path: c["path"].as_str().map(String::from),
        line: c["line"].as_u64().or_else(|| c["originalLine"].as_u64()),
    }
}

fn opt(v: &Value, k: &str) -> Option<String> {
    v[k].as_str().map(String::from)
}

pub fn parse_detail(d: &Value) -> PrDetail {
    let p = &d["repository"]["pullRequest"];
    PrDetail {
        body: s(p, "body"),
        created_at: s(p, "createdAt"),
        comments: nodes(&p["comments"]).iter().map(comment).collect(),
        reviews: nodes(&p["reviews"])
            .iter()
            .filter(|r| r["state"].as_str() != Some("PENDING"))
            .map(|r| PrReview {
                author: person(&r["author"]),
                state: s(r, "state"),
                body: s(r, "body"),
                at: s(r, "submittedAt"),
                comments: nodes(&r["comments"]).iter().map(comment).collect(),
            })
            .collect(),
        commits: nodes(&p["commits"])
            .iter()
            .map(|n| {
                let c = &n["commit"];
                let u = &c["author"]["user"];
                PrCommit {
                    oid: s(c, "oid"),
                    headline: s(c, "messageHeadline"),
                    author: if u.is_null() { Person { login: s(&c["author"], "name"), avatar: String::new() } } else { person(u) },
                }
            })
            .collect(),
        checks: rollup(p, "lastCommit")
            .iter()
            .map(|n| {
                let status = n["__typename"].as_str() == Some("StatusContext");
                PrCheck {
                    name: if status { s(n, "context") } else { s(n, "name") },
                    state: check_state(n).to_string(),
                    started_at: if status { opt(n, "createdAt") } else { opt(n, "startedAt") },
                    completed_at: if status { None } else { opt(n, "completedAt") },
                    url: if status { opt(n, "targetUrl") } else { opt(n, "detailsUrl") },
                    run_id: n["checkSuite"]["workflowRun"]["databaseId"].as_u64(),
                }
            })
            .collect(),
    }
}
```

`pr.rs`：

```rust
pub(crate) fn pr_detail_with(gh: &Gh, repo: &str, number: u64) -> Result<PrDetail, String> {
    let id = repo_id(repo)?;
    let out = gh.run(repo, &graphql_args(&id, &detail_query(), Some(number)), None)?;
    Ok(parse_detail(&data(&out)?))
}

#[tauri::command]
pub async fn pr_detail(repo: String, number: u64) -> Result<PrDetail, String> {
    blocking(move || pr_detail_with(&Gh::find(), &repo, number)).await
}
```

`lib.rs` 註冊 `pr::pr_detail,`。

- [ ] **Step 5: 跑測試確認通過**

Run: `pnpm test:rust`
Expected: 全過。

- [ ] **Step 6: Commit**

```bash
git add src-tauri
git commit -m "PR 整合：pr_detail 讀取留言、審查、提交與檢查

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: PR 檔案、說明範本、本機提交（`pr_files`、`pr_template`、`pr_commits_local`）

**Files:**
- Modify: `src-tauri/src/github.rs`（`PrFile`、`files_args`、`parse_files`）
- Modify: `src-tauri/src/pr.rs`（`pr_files_with`、`find_template`、`commits_local`、三個指令）、`src-tauri/src/lib.rs`
- Test: `src-tauri/src/pr_tests.rs`

**Interfaces:**
- Produces:
  - `PrFile { path, status, additions: u64, deletions: u64, patch: Option<String> }`
  - `files_args(id, number) -> Vec<String>`、`parse_files(ndjson: &str) -> Result<Vec<PrFile>, String>`
  - `LocalCommit { hash, subject }`
  - 指令 `pr_files(repo, number) -> Vec<PrFile>`、`pr_template(repo) -> Option<String>`、`pr_commits_local(repo, base, head) -> Vec<LocalCommit>`

- [ ] **Step 1: 寫失敗的測試**

```rust
// ---------- 檔案、範本、本機提交 ----------

#[test]
fn files_args_use_paginate_and_jq() {
    assert_eq!(files_args(&id(), 42), ["api", "--hostname", "github.com", "--paginate", "--jq", ".[]", "repos/Zuexx/kumiko/pulls/42/files?per_page=100"]);
}

#[test]
fn parse_files_keeps_missing_patch() {
    let raw = "{\"filename\":\"src/a.ts\",\"status\":\"modified\",\"additions\":3,\"deletions\":1,\"patch\":\"@@ -1 +1 @@\\n-a\\n+b\"}\n{\"filename\":\"logo.png\",\"status\":\"added\",\"additions\":0,\"deletions\":0}\n";
    let f = parse_files(raw).unwrap();
    assert_eq!(f.len(), 2);
    assert_eq!((f[0].path.as_str(), f[0].additions, f[0].deletions), ("src/a.ts", 3, 1));
    assert_eq!(f[0].patch.as_deref(), Some("@@ -1 +1 @@\n-a\n+b"));
    assert_eq!(f[1].patch, None);
    assert!(parse_files("").unwrap().is_empty());
}

#[test]
fn find_template_is_case_insensitive_and_ordered() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert_eq!(find_template(std::path::Path::new(&r)), None);
    std::fs::create_dir_all(format!("{r}/docs")).unwrap();
    std::fs::write(format!("{r}/docs/pull_request_template.md"), "docs 版").unwrap();
    assert_eq!(find_template(std::path::Path::new(&r)).as_deref(), Some("docs 版"));
    std::fs::create_dir_all(format!("{r}/.github")).unwrap();
    std::fs::write(format!("{r}/.github/PULL_REQUEST_TEMPLATE.md"), "## 改了什麼\n").unwrap();
    assert_eq!(find_template(std::path::Path::new(&r)).as_deref(), Some("## 改了什麼\n"));
}

#[test]
fn commits_local_lists_head_only_commits() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    commit_file(&r, "a.txt", "a\n", "第一筆");
    commit_file(&r, "b.txt", "b\n", "第二筆");
    let c = commits_local(&r, "main", "feat").unwrap();
    assert_eq!(c.iter().map(|x| x.subject.as_str()).collect::<Vec<_>>(), ["第二筆", "第一筆"]);
    assert_eq!(c[0].hash.len(), 40);
    assert!(commits_local(&r, "feat", "main").unwrap().is_empty());
}

#[test]
fn commits_local_prefers_remote_base() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = t.path("remote.git");
    std::fs::create_dir_all(&remote).unwrap();
    sh(&remote, &["init", "-q", "--bare", "-b", "main"]);
    sh(&r, &["remote", "add", "origin", &remote]);
    sh(&r, &["push", "-q", "-u", "origin", "main"]);
    // 本機 main 往前走但沒推送；PR 的 base 是遠端的 main
    commit_file(&r, "local.txt", "x\n", "本機 main 的新提交");
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    commit_file(&r, "f.txt", "f\n", "功能");
    let c = commits_local(&r, "main", "feat").unwrap();
    assert_eq!(c.len(), 2, "以 origin/main 為基準，本機 main 的新提交也會進 PR");
}
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `pnpm test:rust pr::tests`
Expected: 編譯失敗。

- [ ] **Step 3: 實作**

`github.rs`：

```rust
#[derive(Serialize, Debug)]
pub struct PrFile {
    pub path: String,
    /// added／modified／removed／renamed …
    pub status: String,
    pub additions: u64,
    pub deletions: u64,
    /// 大檔或二進位檔 GitHub 不給 patch
    pub patch: Option<String>,
}

pub fn files_args(id: &RepoId, number: u64) -> Vec<String> {
    vec![
        "api".into(), "--hostname".into(), id.host.clone(), "--paginate".into(), "--jq".into(), ".[]".into(),
        format!("repos/{}/{}/pulls/{number}/files?per_page=100", id.owner, id.name),
    ]
}

/// --jq '.[]' 讓每個檔案一行 JSON，分頁也不用合併陣列
pub fn parse_files(raw: &str) -> Result<Vec<PrFile>, String> {
    raw.lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| {
            let v: Value = serde_json::from_str(l).map_err(|e| format!("看不懂 GitHub 的回應：{e}"))?;
            Ok(PrFile {
                path: s(&v, "filename"),
                status: s(&v, "status"),
                additions: v["additions"].as_u64().unwrap_or(0),
                deletions: v["deletions"].as_u64().unwrap_or(0),
                patch: v["patch"].as_str().map(String::from),
            })
        })
        .collect()
}
```

`pr.rs`：

```rust
pub(crate) fn pr_files_with(gh: &Gh, repo: &str, number: u64) -> Result<Vec<PrFile>, String> {
    let id = repo_id(repo)?;
    parse_files(&gh.run(repo, &files_args(&id, number), None)?)
}

#[tauri::command]
pub async fn pr_files(repo: String, number: u64) -> Result<Vec<PrFile>, String> {
    blocking(move || pr_files_with(&Gh::find(), &repo, number)).await
}

/// GitHub 認得的位置：.github/、根目錄、docs/，檔名不分大小寫
pub(crate) fn find_template(root: &std::path::Path) -> Option<String> {
    for dir in [".github", "", "docs"] {
        let Ok(rd) = std::fs::read_dir(root.join(dir)) else { continue };
        for e in rd.flatten() {
            if e.file_name().to_string_lossy().eq_ignore_ascii_case("pull_request_template.md") && e.path().is_file() {
                return std::fs::read_to_string(e.path()).ok();
            }
        }
    }
    None
}

#[tauri::command]
pub async fn pr_template(repo: String) -> Result<Option<String>, String> {
    blocking(move || Ok(find_template(std::path::Path::new(&repo)))).await
}

#[derive(Serialize, Debug)]
pub struct LocalCommit {
    pub hash: String,
    pub subject: String,
}

/// head 有、base 沒有的提交（新的在前）。base 優先用遠端的同名分支，因為 PR 是合進遠端。
pub(crate) fn commits_local(repo: &str, base: &str, head: &str) -> Result<Vec<LocalCommit>, String> {
    let remote_base = remote_name(repo).map(|r| format!("{r}/{base}"));
    let base_ref = match remote_base {
        Some(rb) if git(repo, &["rev-parse", "--verify", "-q", &format!("refs/remotes/{rb}")]).is_ok() => rb,
        _ => base.to_string(),
    };
    let out = git(repo, &["log", "--format=%H%x00%s", &format!("{base_ref}..{head}")])?;
    Ok(out
        .lines()
        .filter_map(|l| l.split_once('\0'))
        .map(|(h, s)| LocalCommit { hash: h.into(), subject: s.into() })
        .collect())
}

#[tauri::command]
pub async fn pr_commits_local(repo: String, base: String, head: String) -> Result<Vec<LocalCommit>, String> {
    blocking(move || commits_local(&repo, &base, &head)).await
}
```

`lib.rs` 註冊 `pr::pr_files, pr::pr_template, pr::pr_commits_local,`。

- [ ] **Step 4: 跑測試確認通過**

Run: `pnpm test:rust`
Expected: 全過。

- [ ] **Step 5: Commit**

```bash
git add src-tauri
git commit -m "PR 整合：PR 檔案、說明範本與本機提交清單

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: 寫入指令（建立、合併、審查、留言、標成可審查、更新分支、重跑、取出）

**Files:**
- Modify: `src-tauri/src/github.rs`（參數產生函式、`pr_number_from_url`）
- Modify: `src-tauri/src/pr.rs`（指令）、`src-tauri/src/lib.rs`
- Test: `src-tauri/src/pr_tests.rs`

**Interfaces:**
- Produces（全部回傳 `Vec<String>`，`n` 是 PR 編號）：
  - `create_args(id, head, base, title, draft)`、`merge_args(id, n, way, auto) -> Result<Vec<String>, String>`、`disable_auto_args(id, n)`、`review_args(id, n, kind) -> Result<Vec<String>, String>`、`comment_args(id, n)`、`ready_args(id, n)`、`update_branch_args(id, n)`、`rerun_args(id, run_id)`、`checkout_args(id, n)`
  - `pr_number_from_url(out: &str) -> Option<u64>`
  - 指令：`pr_create(repo, head, base, title, body, draft, push) -> u64`、`pr_merge(repo, number, way, auto)`、`pr_disable_auto(repo, number)`、`pr_review(repo, number, kind, body)`、`pr_comment(repo, number, body)`、`pr_ready(repo, number)`、`pr_update_branch(repo, number)`、`pr_rerun_failed(repo, run_ids: Vec<u64>)`、`pr_checkout(repo, number)`

- [ ] **Step 1: 寫失敗的測試**

```rust
// ---------- 寫入 ----------

#[test]
fn merge_args_by_way_and_auto() {
    let base = ["pr", "merge", "42", "-R", "github.com/Zuexx/kumiko"];
    assert_eq!(merge_args(&id(), 42, "merge", false).unwrap(), [&base[..], &["--merge"]].concat());
    assert_eq!(merge_args(&id(), 42, "squash", true).unwrap(), [&base[..], &["--squash", "--auto"]].concat());
    assert_eq!(merge_args(&id(), 42, "rebase", false).unwrap(), [&base[..], &["--rebase"]].concat());
    assert!(merge_args(&id(), 42, "octopus", false).is_err());
    assert!(!merge_args(&id(), 42, "merge", false).unwrap().iter().any(|a| a.contains("delete")), "不能讓 gh 刪本機分支");
    assert_eq!(disable_auto_args(&id(), 42), [&base[..], &["--disable-auto"]].concat());
}

#[test]
fn review_args_by_kind_read_body_from_stdin() {
    let pre = ["pr", "review", "7", "-R", "github.com/Zuexx/kumiko"];
    for (k, flag) in [("approve", "--approve"), ("request-changes", "--request-changes"), ("comment", "--comment")] {
        assert_eq!(review_args(&id(), 7, k).unwrap(), [&pre[..], &[flag, "--body-file", "-"]].concat());
    }
    assert!(review_args(&id(), 7, "lgtm").is_err());
    assert_eq!(comment_args(&id(), 7), ["pr", "comment", "7", "-R", "github.com/Zuexx/kumiko", "--body-file", "-"]);
}

#[test]
fn other_write_args() {
    let r = "github.com/Zuexx/kumiko";
    assert_eq!(ready_args(&id(), 3), ["pr", "ready", "3", "-R", r]);
    assert_eq!(update_branch_args(&id(), 3), ["pr", "update-branch", "3", "-R", r]);
    assert_eq!(rerun_args(&id(), 111), ["run", "rerun", "111", "-R", r, "--failed"]);
    assert_eq!(checkout_args(&id(), 3), ["pr", "checkout", "3", "-R", r]);
    assert_eq!(create_args(&id(), "feat/x", "main", "標題", true),
        ["pr", "create", "-R", r, "--head", "feat/x", "--base", "main", "--title", "標題", "--body-file", "-", "--draft"]);
    assert!(!create_args(&id(), "feat/x", "main", "標題", false).contains(&"--draft".to_string()));
}

#[test]
fn pr_number_from_create_output() {
    assert_eq!(pr_number_from_url("https://github.com/Zuexx/kumiko/pull/43\n"), Some(43));
    assert_eq!(pr_number_from_url("Warning: 1 uncommitted change\nhttps://github.com/Zuexx/kumiko/pull/7"), Some(7));
    assert_eq!(pr_number_from_url("沒有網址"), None);
}

#[cfg(unix)]
#[test]
fn pr_create_pushes_first_and_sends_body_via_stdin() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let bare = t.path("remote.git");
    std::fs::create_dir_all(&bare).unwrap();
    sh(&bare, &["init", "-q", "--bare", "-b", "main"]);
    // 抓取網址是 GitHub（判斷儲存庫用），推送網址指向本機的 bare（測推送）
    sh(&r, &["remote", "add", "origin", "https://github.com/Zuexx/kumiko.git"]);
    sh(&r, &["remote", "set-url", "--push", "origin", &bare]);
    sh(&r, &["checkout", "-q", "-b", "feat/x"]);
    commit_file(&r, "x.txt", "x\n", "功能 x");
    let gh = fake_gh(&t, "https://github.com/Zuexx/kumiko/pull/43\n", 0, "");
    let body = "第一行\n- 第二行 \"引號\" $HOME";
    assert_eq!(pr_create_with(&gh, &r, "feat/x", "main", "功能 x", body, false, true).unwrap(), 43);
    assert!(sh(&bare, &["branch", "--list", "feat/x"]).contains("feat/x"), "應該先推送");
    assert_eq!(gh_stdin(&t), body);
    assert!(gh_args(&t).contains(&"--head".to_string()));
}
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `pnpm test:rust pr::tests`
Expected: 編譯失敗。

- [ ] **Step 3: 實作**

`github.rs`：

```rust
fn pr_cmd(sub: &str, id: &RepoId, n: u64) -> Vec<String> {
    vec!["pr".into(), sub.into(), n.to_string(), "-R".into(), id.slug()]
}

pub fn create_args(id: &RepoId, head: &str, base: &str, title: &str, draft: bool) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "pr".into(), "create".into(), "-R".into(), id.slug(),
        "--head".into(), head.into(), "--base".into(), base.into(),
        "--title".into(), title.into(), "--body-file".into(), "-".into(),
    ];
    if draft {
        a.push("--draft".into());
    }
    a
}

/// 故意不支援 --delete-branch：它會刪本機分支並切換，動到使用者的工作目錄
pub fn merge_args(id: &RepoId, n: u64, way: &str, auto: bool) -> Result<Vec<String>, String> {
    let flag = match way {
        "merge" => "--merge",
        "squash" => "--squash",
        "rebase" => "--rebase",
        _ => return Err(format!("不認得的合併方式：{way}")),
    };
    let mut a = pr_cmd("merge", id, n);
    a.push(flag.into());
    if auto {
        a.push("--auto".into());
    }
    Ok(a)
}

pub fn disable_auto_args(id: &RepoId, n: u64) -> Vec<String> {
    let mut a = pr_cmd("merge", id, n);
    a.push("--disable-auto".into());
    a
}

pub fn review_args(id: &RepoId, n: u64, kind: &str) -> Result<Vec<String>, String> {
    let flag = match kind {
        "approve" => "--approve",
        "request-changes" => "--request-changes",
        "comment" => "--comment",
        _ => return Err(format!("不認得的審查類型：{kind}")),
    };
    let mut a = pr_cmd("review", id, n);
    a.extend([flag.into(), "--body-file".into(), "-".into()]);
    Ok(a)
}

pub fn comment_args(id: &RepoId, n: u64) -> Vec<String> {
    let mut a = pr_cmd("comment", id, n);
    a.extend(["--body-file".into(), "-".into()]);
    a
}

pub fn ready_args(id: &RepoId, n: u64) -> Vec<String> {
    pr_cmd("ready", id, n)
}

pub fn update_branch_args(id: &RepoId, n: u64) -> Vec<String> {
    pr_cmd("update-branch", id, n)
}

pub fn checkout_args(id: &RepoId, n: u64) -> Vec<String> {
    pr_cmd("checkout", id, n)
}

pub fn rerun_args(id: &RepoId, run_id: u64) -> Vec<String> {
    vec!["run".into(), "rerun".into(), run_id.to_string(), "-R".into(), id.slug(), "--failed".into()]
}

/// gh pr create 最後一行印出新 PR 的網址
pub fn pr_number_from_url(out: &str) -> Option<u64> {
    out.lines().rev().find_map(|l| l.trim().rsplit_once("/pull/").and_then(|(_, n)| n.parse().ok()))
}
```

`pr.rs`：

```rust
#[allow(clippy::too_many_arguments)]
pub(crate) fn pr_create_with(gh: &Gh, repo: &str, head: &str, base: &str, title: &str, body: &str, draft: bool, push: bool) -> Result<u64, String> {
    let id = repo_id(repo)?;
    if push {
        let remote = remote_name(repo).ok_or("這個儲存庫沒有設定遠端")?;
        git(repo, &["push", "-u", &remote, head])?;
    }
    let out = gh.run(repo, &create_args(&id, head, base, title, draft), Some(body))?;
    pr_number_from_url(&out).ok_or_else(|| format!("建立了 PR，但看不懂 gh 的回應：{}", out.trim()))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pr_create(repo: String, head: String, base: String, title: String, body: String, draft: bool, push: bool) -> Result<u64, String> {
    blocking(move || pr_create_with(&Gh::find(), &repo, &head, &base, &title, &body, draft, push)).await
}

/// 執行一個只需要儲存庫與參數的 gh 寫入指令
async fn gh_write(repo: String, args: impl FnOnce(&RepoId) -> Result<Vec<String>, String> + Send + 'static, stdin: Option<String>) -> Result<(), String> {
    blocking(move || {
        let id = repo_id(&repo)?;
        Gh::find().run(&repo, &args(&id)?, stdin.as_deref()).map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn pr_merge(repo: String, number: u64, way: String, auto: bool) -> Result<(), String> {
    gh_write(repo, move |id| merge_args(id, number, &way, auto), None).await
}

#[tauri::command]
pub async fn pr_disable_auto(repo: String, number: u64) -> Result<(), String> {
    gh_write(repo, move |id| Ok(disable_auto_args(id, number)), None).await
}

#[tauri::command]
pub async fn pr_review(repo: String, number: u64, kind: String, body: String) -> Result<(), String> {
    gh_write(repo, move |id| review_args(id, number, &kind), Some(body)).await
}

#[tauri::command]
pub async fn pr_comment(repo: String, number: u64, body: String) -> Result<(), String> {
    gh_write(repo, move |id| Ok(comment_args(id, number)), Some(body)).await
}

#[tauri::command]
pub async fn pr_ready(repo: String, number: u64) -> Result<(), String> {
    gh_write(repo, move |id| Ok(ready_args(id, number)), None).await
}

#[tauri::command]
pub async fn pr_update_branch(repo: String, number: u64) -> Result<(), String> {
    gh_write(repo, move |id| Ok(update_branch_args(id, number)), None).await
}

#[tauri::command]
pub async fn pr_checkout(repo: String, number: u64) -> Result<(), String> {
    gh_write(repo, move |id| Ok(checkout_args(id, number)), None).await
}

/// 同一個工作流程執行裡的多項檢查只重跑一次
#[tauri::command]
pub async fn pr_rerun_failed(repo: String, run_ids: Vec<u64>) -> Result<(), String> {
    blocking(move || {
        let id = repo_id(&repo)?;
        let gh = Gh::find();
        let mut ids = run_ids;
        ids.sort_unstable();
        ids.dedup();
        for r in ids {
            gh.run(&repo, &rerun_args(&id, r), None)?;
        }
        Ok(())
    })
    .await
}
```

`lib.rs` 註冊：`pr::pr_create, pr::pr_merge, pr::pr_disable_auto, pr::pr_review, pr::pr_comment, pr::pr_ready, pr::pr_update_branch, pr::pr_checkout, pr::pr_rerun_failed,`。

- [ ] **Step 4: 跑測試確認通過**

Run: `pnpm test:rust`
Expected: 全過。另外跑 `cargo clippy --manifest-path src-tauri/Cargo.toml` 沒有新警告（若 clippy 沒裝就跳過並說明）。

- [ ] **Step 5: Commit**

```bash
git add src-tauri
git commit -m "PR 整合：建立、合併、審查、留言等寫入指令

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: 前端型別、呼叫與純邏輯（`api.ts`、`pr.ts`）

**Files:**
- Modify: `src/api.ts`
- Create: `src/pr.ts`
- Test: `src/pr.test.ts`

**Interfaces:**
- Consumes: 後端指令名稱與參數（Task 1–5）；Tauri 會把 Rust 的 `run_ids` 對應到 JS 的 `runIds`
- Produces（`src/api.ts`）：型別 `CheckState`、`MergeWay`、`Person`、`GhRepo`、`GhRepoResult`、`PrSummary`、`PrComment`、`PrReview`、`PrCommit`、`PrCheck`、`PrDetail`、`PrFile`、`LocalCommit`、`ReviewKind`；`api.ghRepo`、`prList`、`prDetail`、`prFiles`、`prTemplate`、`prCommitsLocal`、`prCreate`、`prMerge`、`prDisableAuto`、`prReview`、`prComment`、`prReady`、`prUpdateBranch`、`prRerunFailed`、`prCheckout`
- Produces（`src/pr.ts`）：`PrView`、`PR_VIEWS`、`loadPrView`、`savePrView`、`MERGE_WAYS`、`loadMergeWay`、`saveMergeWay`、`CK_ICON`、`CheckSummary`、`checkSummary`、`reviewLabel`、`PrAction`、`MergeState`、`mergeState`、`prByBranch`、`defaultTitle`、`needsPush`、`TimelineItem`、`timeline`、`reviewText`、`isoRel`、`duration`、`failedRunIds`

- [ ] **Step 1: 加型別與呼叫到 `src/api.ts`**

在 `export type DiffMode …` 之後加：

```ts
export type CheckState = "ok" | "bad" | "run" | "skip";
export type MergeWay = "merge" | "squash" | "rebase";
export type ReviewKind = "approve" | "request-changes" | "comment";
export interface Person { login: string; avatar: string }
export interface GhRepo { host: string; owner: string; name: string; defaultBranch: string; mergeWays: MergeWay[]; autoMerge: boolean; viewer: string }
export type GhRepoResult = { kind: "ok"; repo: GhRepo } | { kind: "notGithub" } | { kind: "missing" } | { kind: "auth"; host: string };
export interface PrSummary {
  number: number; title: string; url: string; isDraft: boolean; updatedAt: string; author: Person;
  head: string; base: string;
  /** 來自分叉：head 分支不在這個儲存庫 */
  crossRepo: boolean;
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  requested: string[];
  mergeable: string;
  /** GitHub 的 mergeStateStatus */
  mergeState: string;
  autoMerge: boolean; viewerIsAuthor: boolean; checks: CheckState[];
}
export interface PrComment { author: Person; body: string; at: string; path: string | null; line: number | null }
export interface PrReview { author: Person; state: string; body: string; at: string; comments: PrComment[] }
export interface PrCommit { oid: string; headline: string; author: Person }
export interface PrCheck { name: string; state: CheckState; startedAt: string | null; completedAt: string | null; url: string | null; runId: number | null }
export interface PrDetail { body: string; createdAt: string; comments: PrComment[]; reviews: PrReview[]; commits: PrCommit[]; checks: PrCheck[] }
export interface PrFile { path: string; status: string; additions: number; deletions: number; patch: string | null }
export interface LocalCommit { hash: string; subject: string }
```

在 `api` 物件最後（`merge:` 之後）加：

```ts
  ghRepo: (repo: string) => invoke<GhRepoResult>("gh_repo", { repo }),
  prList: (repo: string) => invoke<PrSummary[]>("pr_list", { repo }),
  prDetail: (repo: string, number: number) => invoke<PrDetail>("pr_detail", { repo, number }),
  prFiles: (repo: string, number: number) => invoke<PrFile[]>("pr_files", { repo, number }),
  prTemplate: (repo: string) => invoke<string | null>("pr_template", { repo }),
  prCommitsLocal: (repo: string, base: string, head: string) => invoke<LocalCommit[]>("pr_commits_local", { repo, base, head }),
  prCreate: (repo: string, head: string, base: string, title: string, body: string, draft: boolean, push: boolean) =>
    invoke<number>("pr_create", { repo, head, base, title, body, draft, push }),
  prMerge: (repo: string, number: number, way: MergeWay, auto: boolean) => invoke<void>("pr_merge", { repo, number, way, auto }),
  prDisableAuto: (repo: string, number: number) => invoke<void>("pr_disable_auto", { repo, number }),
  prReview: (repo: string, number: number, kind: ReviewKind, body: string) => invoke<void>("pr_review", { repo, number, kind, body }),
  prComment: (repo: string, number: number, body: string) => invoke<void>("pr_comment", { repo, number, body }),
  prReady: (repo: string, number: number) => invoke<void>("pr_ready", { repo, number }),
  prUpdateBranch: (repo: string, number: number) => invoke<void>("pr_update_branch", { repo, number }),
  prRerunFailed: (repo: string, runIds: number[]) => invoke<void>("pr_rerun_failed", { repo, runIds }),
  prCheckout: (repo: string, number: number) => invoke<void>("pr_checkout", { repo, number }),
```

- [ ] **Step 2: 寫失敗的測試 `src/pr.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import type { GhRepo, PrDetail, PrSummary, Ref } from "./api";
import {
  checkSummary, defaultTitle, duration, failedRunIds, loadMergeWay, loadPrView, mergeState, needsPush,
  prByBranch, reviewLabel, saveMergeWay, savePrView, timeline,
} from "./pr";

const kv = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

const repo: GhRepo = { host: "github.com", owner: "Zuexx", name: "kumiko", defaultBranch: "main", mergeWays: ["merge", "squash"], autoMerge: true, viewer: "Zuexx" };
const pr = (o: Partial<PrSummary> = {}): PrSummary => ({
  number: 42, title: "t", url: "u", isDraft: false, updatedAt: "2026-10-28T00:00:00Z", author: { login: "mei", avatar: "" },
  head: "feat/x", base: "main", crossRepo: false, reviewDecision: null, requested: [], mergeable: "MERGEABLE",
  mergeState: "CLEAN", autoMerge: false, viewerIsAuthor: false, checks: ["ok"], ...o,
});

describe("設定", () => {
  it("PR 版面預設 A，壞值也回 A", () => {
    expect(loadPrView(kv())).toBe("A");
    expect(loadPrView(kv({ "kumiko.prView": "Z" }))).toBe("A");
    const s = kv(); savePrView("C", s); expect(loadPrView(s)).toBe("C");
  });
  it("合併方式記住上次的，但儲存庫不允許就用第一個允許的", () => {
    const s = kv(); saveMergeWay("squash", s);
    expect(loadMergeWay(["merge", "squash"], s)).toBe("squash");
    expect(loadMergeWay(["rebase"], s)).toBe("rebase");
    expect(loadMergeWay([], kv())).toBe("merge");
  });
});

describe("checkSummary", () => {
  it("略過的不算，有失敗就是失敗，否則有執行中就是執行中", () => {
    expect(checkSummary(["ok", "skip", "ok"])).toEqual({ state: "ok", passed: 2, total: 2 });
    expect(checkSummary(["ok", "run", "bad"])).toEqual({ state: "bad", passed: 1, total: 3 });
    expect(checkSummary(["ok", "run"])).toEqual({ state: "run", passed: 1, total: 2 });
    expect(checkSummary([])).toEqual({ state: "none", passed: 0, total: 0 });
    expect(checkSummary(["skip"]).state).toBe("none");
  });
});

describe("reviewLabel", () => {
  it("核准、要求修改、等你審查、等待審查、草稿不顯示", () => {
    expect(reviewLabel(pr({ reviewDecision: "APPROVED" }), "Zuexx")).toEqual({ cls: "ok", text: "已核准" });
    expect(reviewLabel(pr({ reviewDecision: "CHANGES_REQUESTED" }), "Zuexx")).toEqual({ cls: "chg", text: "要求修改" });
    expect(reviewLabel(pr({ reviewDecision: "REVIEW_REQUIRED", requested: ["Zuexx"] }), "Zuexx")).toEqual({ cls: "ask", text: "等你審查" });
    expect(reviewLabel(pr({ reviewDecision: "REVIEW_REQUIRED" }), "Zuexx")).toEqual({ cls: "wait", text: "等待審查" });
    expect(reviewLabel(pr({ isDraft: true, reviewDecision: "APPROVED" }), "Zuexx")).toBeNull();
    expect(reviewLabel(pr(), "Zuexx")).toBeNull();
  });
});

describe("mergeState", () => {
  it("可以合併", () => {
    expect(mergeState(pr(), repo)).toEqual({ ok: true, title: "可以合併", actions: ["merge"] });
    expect(mergeState(pr({ mergeState: "UNSTABLE" }), repo).actions).toEqual(["merge"]);
  });
  it("草稿、自動合併中、衝突、落後", () => {
    expect(mergeState(pr({ isDraft: true, mergeState: "DRAFT" }), repo).actions).toEqual(["ready"]);
    expect(mergeState(pr({ autoMerge: true, mergeState: "BLOCKED" }), repo)).toMatchObject({ title: "檢查通過後會自動合併", actions: ["disableAuto"] });
    expect(mergeState(pr({ mergeable: "CONFLICTING", mergeState: "DIRTY" }), repo)).toMatchObject({ title: "和 main 有衝突，要先解決", actions: ["resolve"] });
    expect(mergeState(pr({ mergeState: "BEHIND" }), repo)).toMatchObject({ title: "落後 main，要先更新分支", actions: ["update"] });
  });
  it("被擋住時寫出原因，允許自動合併就提供", () => {
    expect(mergeState(pr({ mergeState: "BLOCKED", checks: ["bad"] }), repo)).toEqual({ ok: false, title: "有檢查失敗", actions: [] });
    expect(mergeState(pr({ mergeState: "BLOCKED", checks: ["run"] }), repo)).toEqual({ ok: false, title: "等檢查跑完", actions: ["auto"] });
    expect(mergeState(pr({ mergeState: "BLOCKED", reviewDecision: "REVIEW_REQUIRED" }), repo).title).toBe("需要審查核准");
    expect(mergeState(pr({ mergeState: "BLOCKED", reviewDecision: "CHANGES_REQUESTED" }), repo).title).toBe("有人要求修改");
    expect(mergeState(pr({ mergeState: "BLOCKED", checks: ["run"] }), { ...repo, autoMerge: false }).actions).toEqual([]);
  });
  it("GitHub 還沒算好", () => {
    expect(mergeState(pr({ mergeable: "UNKNOWN", mergeState: "UNKNOWN" }), repo)).toEqual({ ok: false, title: "GitHub 還在計算能不能合併", actions: [] });
  });
});

describe("prByBranch", () => {
  it("同儲存庫的 PR 依 head 分支對應，分叉的不算，同名取第一個（最新）", () => {
    const m = prByBranch([pr({ number: 2, head: "a" }), pr({ number: 1, head: "a" }), pr({ number: 3, head: "main", crossRepo: true })]);
    expect(m.get("a")?.number).toBe(2);
    expect(m.has("main")).toBe(false);
  });
});

describe("defaultTitle", () => {
  it("一個提交用它的訊息，否則用分支名稱", () => {
    expect(defaultTitle(["修正登入"], "fix/login")).toBe("修正登入");
    expect(defaultTitle(["a", "b"], "feat/pr-panel_v2")).toBe("pr panel v2");
    expect(defaultTitle([], "hotfix")).toBe("hotfix");
  });
});

describe("needsPush", () => {
  const ref = (o: Partial<Ref>): Ref => ({ name: "feat/x", kind: "local", remote: null, hash: "h", upstream: "origin/feat/x", ahead: 0, behind: 0, gone: false, ...o });
  it("沒有上游、上游不見、領先時要推送", () => {
    expect(needsPush(undefined)).toBe(true);
    expect(needsPush(ref({ upstream: null }))).toBe(true);
    expect(needsPush(ref({ gone: true }))).toBe(true);
    expect(needsPush(ref({ ahead: 2 }))).toBe(true);
    expect(needsPush(ref({}))).toBe(false);
  });
});

describe("timeline", () => {
  const p = { login: "mei", avatar: "" };
  const d: PrDetail = {
    body: "", createdAt: "2026-10-27T00:00:00Z", commits: [], checks: [],
    comments: [{ author: p, body: "c", at: "2026-10-27T03:00:00Z", path: null, line: null }],
    reviews: [
      { author: p, state: "COMMENTED", body: "", at: "2026-10-27T02:00:00Z", comments: [{ author: p, body: "i", at: "2026-10-27T02:00:00Z", path: "a.ts", line: 3 }] },
      { author: p, state: "APPROVED", body: "", at: "2026-10-27T04:00:00Z", comments: [] },
    ],
  };
  it("依時間排序；沒有內文的「留下審查意見」只留行內留言", () => {
    expect(timeline(d).map((x) => x.kind)).toEqual(["inline", "comment", "review"]);
  });
});

describe("duration 與 failedRunIds", () => {
  it("耗時", () => {
    expect(duration("2026-10-27T01:00:00Z", "2026-10-27T01:01:52Z")).toBe("1 分 52 秒");
    expect(duration("2026-10-27T01:00:00Z", "2026-10-27T01:00:58Z")).toBe("58 秒");
    expect(duration(null, "x")).toBe("");
  });
  it("失敗檢查的工作流程編號，去重複", () => {
    expect(failedRunIds([
      { name: "a", state: "bad", startedAt: null, completedAt: null, url: null, runId: 1 },
      { name: "b", state: "bad", startedAt: null, completedAt: null, url: null, runId: 1 },
      { name: "c", state: "ok", startedAt: null, completedAt: null, url: null, runId: 2 },
      { name: "d", state: "bad", startedAt: null, completedAt: null, url: null, runId: null },
    ])).toEqual([1]);
  });
});
```

- [ ] **Step 3: 跑測試確認失敗**

Run: `pnpm test src/pr.test.ts`
Expected: FAIL（找不到 `./pr`）。

- [ ] **Step 4: 實作 `src/pr.ts`**

```ts
// PR 整合的純邏輯：檢查與審查狀態的白話文字、能不能合併、分支對應、預設標題、版面設定。

import type { CheckState, GhRepo, MergeWay, PrCheck, PrComment, PrDetail, PrReview, PrSummary, Ref } from "./api";
import { relTime } from "./themes";

export type PrView = "A" | "B" | "C";
export const PR_VIEWS: { id: PrView; label: string }[] = [
  { id: "A", label: "右側面板" },
  { id: "B", label: "主區域整頁" },
  { id: "C", label: "大型浮動視窗" },
];

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadPrView(s: KV | undefined = ls()): PrView {
  try {
    const v = s?.getItem("kumiko.prView");
    if (v === "A" || v === "B" || v === "C") return v;
  } catch { /* 無法存取時用預設 */ }
  return "A";
}

export function savePrView(v: PrView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.prView", v); } catch { /* 忽略 */ }
}

export const MERGE_WAYS: { id: MergeWay; label: string; hint: string }[] = [
  { id: "merge", label: "合併提交", hint: "保留全部提交，另外加一個合併點" },
  { id: "squash", label: "壓縮成一個提交", hint: "把 PR 的提交合成一個再接上去" },
  { id: "rebase", label: "重定基底後合併", hint: "把提交逐一接到目標分支後面，不留合併點" },
];

/** 上次選的合併方式；儲存庫不允許時用第一個允許的 */
export function loadMergeWay(allowed: MergeWay[], s: KV | undefined = ls()): MergeWay {
  try {
    const v = s?.getItem("kumiko.prMergeWay") as MergeWay | null;
    if (v && allowed.includes(v)) return v;
  } catch { /* 無法存取時用預設 */ }
  return allowed[0] ?? "merge";
}

export function saveMergeWay(v: MergeWay, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.prMergeWay", v); } catch { /* 忽略 */ }
}

export const CK_ICON: Record<CheckState | "none", string> = { ok: "✓", bad: "✕", run: "●", skip: "–", none: "" };

export interface CheckSummary { state: CheckState | "none"; passed: number; total: number }

/** 略過的檢查不算進總數 */
export function checkSummary(checks: CheckState[]): CheckSummary {
  const counted = checks.filter((c) => c !== "skip");
  const passed = counted.filter((c) => c === "ok").length;
  const state = counted.length === 0 ? "none" : counted.includes("bad") ? "bad" : counted.includes("run") ? "run" : "ok";
  return { state, passed, total: counted.length };
}

export function reviewLabel(pr: PrSummary, viewer: string): { cls: "ok" | "chg" | "ask" | "wait"; text: string } | null {
  if (pr.isDraft) return null;
  if (pr.reviewDecision === "APPROVED") return { cls: "ok", text: "已核准" };
  if (pr.reviewDecision === "CHANGES_REQUESTED") return { cls: "chg", text: "要求修改" };
  if (pr.requested.includes(viewer)) return { cls: "ask", text: "等你審查" };
  if (pr.reviewDecision === "REVIEW_REQUIRED") return { cls: "wait", text: "等待審查" };
  return null;
}

export type PrAction = "merge" | "auto" | "disableAuto" | "ready" | "update" | "resolve";
export interface MergeState { ok: boolean; title: string; actions: PrAction[] }

/** 合併區的白話狀態與可用動作；以 GitHub 算好的 mergeStateStatus 為準 */
export function mergeState(pr: PrSummary, repo: GhRepo): MergeState {
  const auto: PrAction[] = repo.autoMerge ? ["auto"] : [];
  if (pr.isDraft) return { ok: false, title: "這是草稿，標成可審查後才能合併", actions: ["ready"] };
  if (pr.autoMerge) return { ok: false, title: "檢查通過後會自動合併", actions: ["disableAuto"] };
  if (pr.mergeable === "CONFLICTING" || pr.mergeState === "DIRTY") return { ok: false, title: `和 ${pr.base} 有衝突，要先解決`, actions: ["resolve"] };
  switch (pr.mergeState) {
    case "CLEAN":
    case "HAS_HOOKS":
      return { ok: true, title: "可以合併", actions: ["merge"] };
    case "UNSTABLE":
      return { ok: true, title: "有檢查沒通過，但規則允許合併", actions: ["merge"] };
    case "BEHIND":
      return { ok: false, title: `落後 ${pr.base}，要先更新分支`, actions: ["update"] };
    case "BLOCKED": {
      const c = checkSummary(pr.checks).state;
      const title = c === "bad" ? "有檢查失敗"
        : c === "run" ? "等檢查跑完"
        : pr.reviewDecision === "CHANGES_REQUESTED" ? "有人要求修改"
        : pr.reviewDecision === "REVIEW_REQUIRED" ? "需要審查核准"
        : "被保護規則擋住";
      return { ok: false, title, actions: c === "bad" ? [] : auto };
    }
    default:
      return { ok: false, title: "GitHub 還在計算能不能合併", actions: [] };
  }
}

/** 同儲存庫 PR 的 head 分支 → PR；清單已依更新時間排序，同名取第一個 */
export function prByBranch(prs: PrSummary[]): Map<string, PrSummary> {
  const m = new Map<string, PrSummary>();
  for (const p of prs) if (!p.crossRepo && !m.has(p.head)) m.set(p.head, p);
  return m;
}

export function defaultTitle(subjects: string[], branch: string): string {
  if (subjects.length === 1) return subjects[0];
  const tail = branch.slice(branch.lastIndexOf("/") + 1);
  return tail.replace(/[-_]+/g, " ").trim() || branch;
}

/** 本機分支還沒推送、上游不見了、或有沒推送的提交 */
export function needsPush(ref: Ref | undefined): boolean {
  return !ref || !ref.upstream || ref.gone || ref.ahead > 0;
}

export type TimelineItem =
  | { kind: "comment"; at: string; c: PrComment }
  | { kind: "review"; at: string; r: PrReview }
  | { kind: "inline"; at: string; c: PrComment };

/** 留言、審查、行內留言依時間排；沒有內文的「留下審查意見」只顯示它的行內留言 */
export function timeline(d: PrDetail): TimelineItem[] {
  const items: TimelineItem[] = d.comments.map((c) => ({ kind: "comment", at: c.at, c }));
  for (const r of d.reviews) {
    if (r.body.trim() || r.state !== "COMMENTED") items.push({ kind: "review", at: r.at, r });
    for (const c of r.comments) items.push({ kind: "inline", at: c.at, c });
  }
  return items.sort((a, b) => a.at.localeCompare(b.at));
}

export function reviewText(state: string): string {
  return state === "APPROVED" ? "核准了這個 PR"
    : state === "CHANGES_REQUESTED" ? "要求修改"
    : state === "DISMISSED" ? "的審查已被撤銷"
    : "留下審查意見";
}

export const isoRel = (iso: string) => (iso ? relTime(Date.parse(iso) / 1000) : "");

export function duration(a: string | null, b: string | null): string {
  if (!a || !b) return "";
  const s = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000));
  return s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`;
}

export function failedRunIds(checks: PrCheck[]): number[] {
  return [...new Set(checks.filter((c) => c.state === "bad" && c.runId !== null).map((c) => c.runId!))];
}
```

- [ ] **Step 5: 跑測試確認通過**

Run: `pnpm test`
Expected: 全過（原 140 項＋新測試）。再跑 `pnpm exec tsc --noEmit` 沒有型別錯誤。

- [ ] **Step 6: Commit**

```bash
git add src/api.ts src/pr.ts src/pr.test.ts
git commit -m "PR 整合：前端型別、呼叫與純邏輯

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Markdown、頭像、PR 狀態 hook

**Files:**
- Modify: `package.json`（`pnpm add marked dompurify`、`pnpm add -D jsdom`）
- Create: `src/markdown.ts`、`src/markdown.test.ts`
- Create: `src/components/Avatar.tsx`
- Create: `src/usePullRequests.ts`

**Interfaces:**
- Consumes: Task 6 的 `api.ghRepo`、`api.prList`、`GhRepoResult`、`PrSummary`、`Person`
- Produces:
  - `renderMarkdown(text: string): string`（安全 HTML）
  - `<Avatar p={Person} size?={number} />`
  - `usePullRequests(root: string | null, active: boolean): PullRequests`，`PullRequests = { gh: GhRepoResult | null; prs: PrSummary[]; error: string | null; refresh: (force?: boolean) => Promise<void> }`

- [ ] **Step 1: 安裝套件**

Run: `pnpm add marked dompurify && pnpm add -D jsdom`
Expected: `package.json` 多出三個套件（`dompurify` 3.x 自帶型別，不用 `@types/dompurify`）。

- [ ] **Step 2: 寫失敗的測試 `src/markdown.test.ts`**

```ts
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";

describe("renderMarkdown", () => {
  it("排版清單、程式碼、連結", () => {
    const h = renderMarkdown("- 一\n- 二\n\n`code` [連結](https://example.com)");
    expect(h).toContain("<li>一</li>");
    expect(h).toContain("<code>code</code>");
    expect(h).toContain('href="https://example.com"');
  });
  it("濾掉危險的 HTML", () => {
    const h = renderMarkdown('<script>alert(1)</script><img src=x onerror="alert(1)"><a href="javascript:alert(1)">x</a>');
    expect(h).not.toContain("<script");
    expect(h).not.toContain("onerror");
    expect(h).not.toContain("javascript:");
  });
  it("單一換行也換行（GitHub 留言的習慣）", () => {
    expect(renderMarkdown("第一行\n第二行")).toContain("<br>");
  });
  it("空字串回空字串", () => {
    expect(renderMarkdown("")).toBe("");
  });
});
```

- [ ] **Step 3: 跑測試確認失敗**

Run: `pnpm test src/markdown.test.ts`
Expected: FAIL（找不到 `./markdown`）。

- [ ] **Step 4: 實作 `src/markdown.ts`**

```ts
// PR 說明與留言的 Markdown：marked 轉 HTML，DOMPurify 濾掉腳本與事件屬性。

import DOMPurify from "dompurify";
import { marked } from "marked";

export function renderMarkdown(text: string): string {
  if (!text.trim()) return "";
  const html = marked.parse(text, { async: false, gfm: true, breaks: true }) as string;
  return DOMPurify.sanitize(html);
}
```

- [ ] **Step 5: 跑測試確認通過**

Run: `pnpm test src/markdown.test.ts`
Expected: PASS。

- [ ] **Step 6: 實作 `src/components/Avatar.tsx`**

```tsx
import { useState } from "react";
import type { Person } from "../api";
import { hue, initials } from "../themes";

const sized = (url: string, px: number) => url + (url.includes("?") ? "&" : "?") + "s=" + px;

/** GitHub 頭像；沒有網址或載入失敗時顯示姓名縮寫 */
export function Avatar({ p, size = 16 }: { p: Person; size?: number }) {
  const [bad, setBad] = useState(false);
  if (p.avatar && !bad) {
    return <img className="av" src={sized(p.avatar, size * 2)} width={size} height={size} alt="" title={p.login} onError={() => setBad(true)} />;
  }
  return (
    <span className="av" title={p.login}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.55), background: `hsl(${hue(p.login)} 45% 45%)` }}>
      {initials(p.login)}
    </span>
  );
}
```

- [ ] **Step 7: 實作 `src/usePullRequests.ts`**

```ts
// 每個分頁一份：這個儲存庫在 GitHub 上的資訊與開啟中的 PR 清單，以及什麼時候重新查。

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText, type GhRepoResult, type PrSummary } from "./api";

/** 自動更新的最短間隔，避免撞到 GitHub 的次數上限 */
const MIN_GAP = 60_000;

export interface PullRequests {
  gh: GhRepoResult | null;
  prs: PrSummary[];
  /** 最近一次查詢失敗的訊息；舊資料保留 */
  error: string | null;
  /** force 為 false 時，距上次查詢不到 60 秒就不查 */
  refresh: (force?: boolean) => Promise<void>;
}

export function usePullRequests(root: string | null, active: boolean): PullRequests {
  const [gh, setGh] = useState<GhRepoResult | null>(null);
  const [prs, setPrs] = useState<PrSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const ghRef = useRef<GhRepoResult | null>(null);
  const last = useRef(0);

  const refresh = useCallback(async (force = true) => {
    if (!root) return;
    if (!force && Date.now() - last.current < MIN_GAP) return;
    last.current = Date.now();
    try {
      let g = ghRef.current;
      // 沒裝 gh、沒登入的狀態也要重查，使用者可能剛裝好
      if (!g || g.kind !== "ok") {
        g = await api.ghRepo(root);
        ghRef.current = g;
        setGh(g);
      }
      if (g.kind !== "ok") { setPrs([]); setError(null); return; }
      setPrs(await api.prList(root));
      setError(null);
    } catch (e) {
      setError(errText(e));
    }
  }, [root]);

  useEffect(() => {
    ghRef.current = null; last.current = 0;
    setGh(null); setPrs([]); setError(null);
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!active) return;
    const tick = () => { if (document.visibilityState === "visible") refresh(false); };
    const t = setInterval(tick, 15_000);
    window.addEventListener("focus", tick);
    return () => { clearInterval(t); window.removeEventListener("focus", tick); };
  }, [active, refresh]);

  return { gh, prs, error, refresh };
}
```

- [ ] **Step 8: 型別檢查與全部測試**

Run: `pnpm exec tsc --noEmit && pnpm test`
Expected: 沒有型別錯誤、全過。

- [ ] **Step 9: Commit**

```bash
git add package.json pnpm-lock.yaml src/markdown.ts src/markdown.test.ts src/components/Avatar.tsx src/usePullRequests.ts
git commit -m "PR 整合：Markdown 排版、頭像與 PR 狀態 hook

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: 側欄「拉取要求」區與提交圖 PR 標記

**Files:**
- Create: `src/components/PrList.tsx`
- Create: `src/styles/pr.css`（這個 Task 先放側欄與標記的樣式，後面 Task 再加）
- Modify: `src/main.tsx`（`import "./styles/pr.css";` 加在 `tabs.css` 之後）
- Modify: `src/components/Sidebar.tsx`（加 `extra?: ReactNode`，畫在遠端之後、標籤之前）
- Modify: `src/components/CommitGraph.tsx`（props 加 `prOf?`、`onPr?`，在 `.refs` 裡畫標記）
- Modify: `src/RepoView.tsx`（建立 hook、`prOpen` 狀態、傳給 Sidebar 與 CommitGraph；`run` 改回傳成功與否並在相關動作後更新 PR）

**Interfaces:**
- Consumes: Task 6 的 `checkSummary`、`reviewLabel`、`CK_ICON`、`prByBranch`；Task 7 的 `Avatar`、`usePullRequests`
- Produces:
  - `<PrList state={PullRequests} selected={number | null} onOpen={(n) => void} onNew={() => void} />`
  - `<PrRows prs={PrSummary[]} viewer={string} selected={number | null} onOpen={(n) => void} />`（C 版浮動視窗左側也用）
  - `RepoView` 內：`type PrOpen = { kind: "detail"; number: number } | { kind: "create"; head: string | null } | null`、`const prs = usePullRequests(...)`、`const [prOpen, setPrOpen]`
  - `run(label, fn, ok?) => Promise<boolean>`（成功回傳 true）

- [ ] **Step 1: 實作 `src/components/PrList.tsx`**

```tsx
import { useState } from "react";
import type { PrSummary } from "../api";
import { checkSummary, CK_ICON, reviewLabel } from "../pr";
import type { PullRequests } from "../usePullRequests";
import { Avatar } from "./Avatar";

const MAC = navigator.userAgent.includes("Mac");

export function PrRows({ prs, viewer, selected, onOpen }: { prs: PrSummary[]; viewer: string; selected: number | null; onOpen: (n: number) => void }) {
  return (
    <>
      {prs.map((p) => {
        const c = checkSummary(p.checks);
        const rv = reviewLabel(p, viewer);
        return (
          <div key={p.number} className={`pr-it${selected === p.number ? " on" : ""}`} title={`${p.head} → ${p.base}`} onClick={() => onOpen(p.number)}>
            <div className="t"><span className="num">#{p.number}</span><span className="nm">{p.title}</span></div>
            <div className="m">
              {c.state !== "none" && <span className={`ck ${c.state}`}>{CK_ICON[c.state]} {c.state === "run" ? "執行中" : `${c.passed}/${c.total}`}</span>}
              {p.isDraft ? <span className="draft">草稿</span> : rv && <span className={`rv ${rv.cls}`}>{rv.text}</span>}
              <span className="who"><Avatar p={p.author} /></span>
            </div>
          </div>
        );
      })}
    </>
  );
}

/** 側欄的「拉取要求」區；origin 不是 GitHub 時整區不顯示 */
export function PrList({ state, selected, onOpen, onNew }: { state: PullRequests; selected: number | null; onOpen: (n: number) => void; onNew: () => void }) {
  const [closed, setClosed] = useState(false);
  const { gh, prs, error } = state;
  if (!gh || gh.kind === "notGithub") return null;
  return (
    <div className="prs">
      <h4 onClick={() => setClosed((c) => !c)}>
        <span>{closed ? "▸" : "▾"} 拉取要求</span>
        <span className="prs-r">
          {error && <span className="prs-warn" title={error}>!</span>}
          {gh.kind === "ok" && <>
            <span>{prs.length}</span>
            <span className="prs-plus" title="開新 PR" onClick={(e) => { e.stopPropagation(); onNew(); }}>＋</span>
          </>}
        </span>
      </h4>
      {!closed && (
        gh.kind === "missing" ? <div className="prs-hint">需要 GitHub CLI：先執行 <code>{MAC ? "brew install gh" : "winget install GitHub.cli"}</code>，再執行 <code>gh auth login</code></div>
        : gh.kind === "auth" ? <div className="prs-hint">gh 還沒登入 {gh.host}：在終端機執行 <code>gh auth login</code></div>
        : prs.length === 0 ? <div className="empty">沒有開啟中的 PR</div>
        : <PrRows prs={prs} viewer={gh.repo.viewer} selected={selected} onOpen={onOpen} />
      )}
    </div>
  );
}
```

- [ ] **Step 2: `Sidebar.tsx` 加插槽**

`interface Props` 加：

```ts
  /** 畫在遠端之後、標籤之前（拉取要求區） */
  extra?: ReactNode;
```

函式參數加 `extra`，在遠端的 `{[...byRemote.entries()].map(...)}` 之後、`{head("tags", ...)}` 之前加 `{extra}`。

- [ ] **Step 3: `CommitGraph.tsx` 加 PR 標記**

`import` 加：

```ts
import type { PrSummary } from "../api";
import { checkSummary, CK_ICON } from "../pr";
```

`interface Props` 加：

```ts
  /** 分支標籤對應的 PR（同儲存庫的 head 分支） */
  prOf?: (p: Pill) => PrSummary | undefined;
  onPr?: (n: number) => void;
```

把 `<div className="refs">…</div>` 那行換成：

```tsx
        <div className="refs">
          {rp?.length ? <PillView pills={rp} color={lc} T={T} onPill={props.onPill} /> : null}
          {(() => {
            const pr = rp && props.prOf ? rp.map(props.prOf).find(Boolean) : undefined;
            if (!pr) return null;
            const st = checkSummary(pr.checks).state;
            return (
              <span className={`prbadge ${st}`} title={`#${pr.number} ${pr.title}`}
                onMouseDown={(e) => e.stopPropagation()} onClick={() => props.onPr?.(pr.number)}>
                #{pr.number}{st !== "none" && <i>{CK_ICON[st]}</i>}
              </span>
            );
          })()}
        </div>
```

- [ ] **Step 4: `RepoView.tsx` 接上**

`import` 加：

```ts
import { prByBranch } from "./pr";
import { usePullRequests } from "./usePullRequests";
import { PrList } from "./components/PrList";
```

（`Pill` 已經從 `./components/CommitGraph` 匯入。）

在 `const sig = useRef("");` 之後加：

```ts
  const prs = usePullRequests(repo?.root ?? null, active);
  const [prOpen, setPrOpen] = useState<{ kind: "detail"; number: number } | { kind: "create"; head: string | null } | null>(null);
```

把 `run` 改成回傳是否成功，並在擷取／拉取／推送與 PR 操作後更新 PR：

```ts
  const run = useCallback(async (label: string, fn: () => Promise<unknown>, ok?: string): Promise<boolean> => {
    if (!repo) return false;
    setBusy(label);
    try {
      await fn();
      if (ok) toast(ok);
      return true;
    } catch (e) {
      toast(errText(e), true);
      return false;
    } finally {
      setBusy(null);
      refresh(repo.root).catch((e) => toast(errText(e), true));
      if (label === "fetch" || label === "pull" || label === "push" || label.startsWith("pr-")) prs.refresh();
    }
  }, [repo, refresh, toast, prs.refresh]); // eslint-disable-line react-hooks/exhaustive-deps
```

`selectRow` 裡加 `setPrOpen(null);`（點提交就回到提交詳情）。

在 `const matches = …` 之後加：

```ts
  const prMap = useMemo(() => prByBranch(prs.prs), [prs.prs]);
  const prOf = useCallback((p: Pill) =>
    (p.local ? prMap.get(p.local) : undefined) ?? (p.remote ? prMap.get(p.remote.slice(p.remote.indexOf("/") + 1)) : undefined), [prMap]);
  const openPr = useCallback((n: number) => setPrOpen({ kind: "detail", number: n }), []);
  // PR 在別處被合併或關閉後就從清單消失，詳情跟著關
  useEffect(() => {
    if (prOpen?.kind === "detail" && prs.gh?.kind === "ok" && !prs.prs.some((p) => p.number === prOpen.number)) setPrOpen(null);
  }, [prs.prs, prs.gh, prOpen]);
```

`<Sidebar …>` 加 prop：

```tsx
            extra={<PrList state={prs} selected={prOpen?.kind === "detail" ? prOpen.number : null} onOpen={openPr} onNew={() => setPrOpen({ kind: "create", head: null })} />}
```

`onBranchMenu` 的選單在「從這裡建立分支…」之後加（只對本機分支、且 gh 可用時）：

```tsx
              ...(r.kind === "local" && prs.gh?.kind === "ok" ? [{ label: "為這個分支開 PR…", onClick: () => setPrOpen({ kind: "create", head: r.name }) }] : []),
```

`<CommitGraph …>` 加 `prOf={prOf} onPr={openPr}`。

- [ ] **Step 5: 寫 `src/styles/pr.css`（側欄與標記部分）**

```css
/* ---------- PR：側欄 ---------- */
.prs .prs-r { display: flex; align-items: center; gap: 6px; }
.prs-plus { font-size: 14px; line-height: 1; padding: 0 4px; border-radius: 4px; color: var(--muted); }
.prs-plus:hover { background: var(--hover); color: var(--text); }
.prs-warn { color: var(--mod); font-weight: 700; }
.prs-hint { margin: 2px 14px 8px; font-size: 12px; line-height: 1.7; color: var(--muted); }
.prs-hint code, .pd code { font-family: var(--mono, ui-monospace, Menlo, monospace); font-size: 11.5px; background: var(--panel2); padding: 0 4px; border-radius: 3px; color: var(--text); }
.pr-it { display: flex; flex-direction: column; gap: 2px; padding: 5px 14px; cursor: pointer; }
.pr-it:hover { background: var(--hover); }
.pr-it.on { background: var(--sel); }
.pr-it .t { display: flex; gap: 6px; align-items: center; min-width: 0; }
.pr-it .nm { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pr-it .m { display: flex; gap: 6px; align-items: center; color: var(--muted); font-size: 11px; }
.pr-it .who { margin-left: auto; display: flex; }
.num { color: var(--muted); font-weight: 700; font-size: 11.5px; flex: none; }
.av { border-radius: 50%; display: inline-grid; place-items: center; font-weight: 700; color: #fff; flex: none; object-fit: cover; }
.ck { font-size: 11px; font-weight: 700; flex: none; }
.ck.ok { color: var(--add); } .ck.bad { color: var(--del); } .ck.run { color: var(--accent); } .ck.none { color: var(--muted); }
.rv { font-size: 10.5px; padding: 0 6px; border-radius: 4px; flex: none; }
.rv.ok { color: var(--add); background: color-mix(in srgb, var(--add) 14%, transparent); }
.rv.chg { color: var(--del); background: color-mix(in srgb, var(--del) 14%, transparent); }
.rv.ask { color: var(--mod); background: color-mix(in srgb, var(--mod) 14%, transparent); }
.rv.wait { color: var(--muted); background: var(--panel2); }
.draft { font-size: 10.5px; color: var(--muted); border: 1px solid var(--line); border-radius: 4px; padding: 0 5px; flex: none; }

/* ---------- PR：提交圖標記 ---------- */
.prbadge { display: inline-flex; align-items: center; gap: 3px; font-size: 10.5px; font-weight: 700; padding: 0 6px; margin-left: 4px; border-radius: 5px; border: 1px solid var(--line); background: var(--panel2); color: var(--text); cursor: pointer; white-space: nowrap; flex: none; }
.prbadge:hover { border-color: var(--accent); }
.prbadge i { font-style: normal; }
.prbadge.ok i { color: var(--add); } .prbadge.bad i { color: var(--del); } .prbadge.run i { color: var(--accent); }
```

先確認 `themes.css` 有沒有 `--add`、`--del`、`--mod`、`--panel2`、`--accent`、`--sel`、`--hover`（`grep -n "\-\-add\|\-\-panel2" src/styles/themes.css`）。沒有的變數改用最接近的既有變數，不要新增主題變數。

- [ ] **Step 6: 型別檢查與測試**

Run: `pnpm exec tsc --noEmit && pnpm test`
Expected: 沒有錯誤、全過。

- [ ] **Step 7: 實際跑起來看**

Run（另開一份，不佔 user 的 1420）：`pnpm tauri dev --config '{"build":{"devUrl":"http://localhost:1440","beforeDevCommand":"pnpm vite --port 1440 --strictPort"}}'`
在程式裡開 `~/Documents/labs/ai-projects/kumiko`，確認：側欄有「拉取要求」區（目前沒有開啟中的 PR 會顯示「沒有開啟中的 PR」），沒有錯誤提示。

- [ ] **Step 8: Commit**

```bash
git add src
git commit -m "PR 整合：側欄拉取要求區與提交圖 PR 標記

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: PR 詳情與三種位置（`PrDetail`、`PrFrame`、設定）

**Files:**
- Create: `src/components/PrDetail.tsx`
- Create: `src/components/PrFrame.tsx`
- Modify: `src/styles/pr.css`（加詳情、外框樣式）
- Modify: `src/App.tsx`（`prView` 狀態、設定選單、傳給 RepoView）
- Modify: `src/RepoView.tsx`（props 加 `prView`；依 A／B／C 放詳情）

**Interfaces:**
- Consumes: Task 6 的 `MERGE_WAYS`、`loadMergeWay`、`saveMergeWay`、`mergeState`、`checkSummary`、`CK_ICON`、`timeline`、`reviewText`、`isoRel`、`duration`、`failedRunIds`、`PR_VIEWS`、`loadPrView`、`savePrView`；Task 7 的 `renderMarkdown`、`Avatar`；Task 8 的 `PrRows`、`prs`、`prOpen`、`run`；現有 `DiffView`、`Menu`
- Produces:
  - `<PrDetail root repo pr layout active busy run onChanged onCheckout onResolve onMerged />`
    - `run: (label: string, fn: () => Promise<unknown>, ok?: string) => Promise<boolean>`
    - `onChanged: () => void`、`onCheckout: () => void`、`onResolve: () => void`、`onMerged: () => void`
  - `<PrFrame view active onClose list?>{children}</PrFrame>`
  - `RepoViewProps.prView: PrView`

- [ ] **Step 1: 實作 `src/components/PrFrame.tsx`**

```tsx
import { useEffect, useRef, type ReactNode } from "react";
import type { PrView } from "../pr";
import { IcClose } from "./icons";

/** 依版面放 PR 詳情或開新 PR 表單：A 右側面板、B 主區域整頁、C 大型浮動視窗 */
export function PrFrame({ view, active, onClose, list, children }: {
  view: PrView; active: boolean; onClose: () => void;
  /** C 版左側的 PR 清單；開新 PR 時不給 */
  list?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // B、C 按 Esc 關閉；正在打字或裡面開著差異檢視（它自己用 Esc 關）時不關
  useEffect(() => {
    if (!active || view === "A") return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if ((e.target as HTMLElement).closest?.("textarea, input, select")) return;
      if (ref.current?.querySelector(".diffview")) return;
      onClose();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [active, view, onClose]);

  const x = <button className="pr-x" title="關閉" onClick={onClose}><IcClose /></button>;
  if (view === "A") return <div className="prframe prframe-a" ref={ref}>{x}{children}</div>;
  if (view === "B") return (
    <div className="prframe prframe-b" ref={ref}>
      <div className="prframe-bar"><span className="crumb" onClick={onClose}>← 回提交圖</span></div>
      {children}
    </div>
  );
  return (
    <div className="pr-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`prframe prframe-c${list ? "" : " form-only"}`} ref={ref}>
        {list && <div className="prframe-list"><h4>拉取要求</h4>{list}</div>}
        <div className="prframe-main">{x}{children}</div>
      </div>
    </div>
  );
}
```

（若 `icons.tsx` 沒有 `IcClose` 以外的名稱差異：`DiffView.tsx` 已經從 `./icons` 匯入 `IcClose`，可以直接用。）

- [ ] **Step 2: 實作 `src/components/PrDetail.tsx`**

```tsx
import { useEffect, useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, errText, type GhRepo, type MergeWay, type PrDetail as Detail, type PrFile, type PrSummary, type ReviewKind } from "../api";
import { renderMarkdown } from "../markdown";
import {
  checkSummary, CK_ICON, duration, failedRunIds, isoRel, loadMergeWay, MERGE_WAYS, mergeState, reviewText,
  saveMergeWay, timeline, type PrAction, type PrView,
} from "../pr";
import { Avatar } from "./Avatar";
import { DiffView } from "./DiffView";
import { Menu } from "./ui";

type Tab = "conv" | "commits" | "checks" | "files";

interface Props {
  root: string;
  repo: GhRepo;
  pr: PrSummary;
  layout: PrView;
  active: boolean;
  busy: boolean;
  run: (label: string, fn: () => Promise<unknown>, ok?: string) => Promise<boolean>;
  /** PR 有變動，要重查清單 */
  onChanged: () => void;
  onCheckout: () => void;
  onResolve: () => void;
  /** 合併成功（問要不要刪遠端分支、擷取） */
  onMerged: () => void;
}

function Md({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  return (
    <div className="md" dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        if (a?.href) { e.preventDefault(); openUrl(a.href).catch(() => {}); }
      }} />
  );
}

export function PrDetail({ root, repo, pr, layout, active, busy, run, onChanged, onCheckout, onResolve, onMerged }: Props) {
  const n = pr.number;
  const [tab, setTab] = useState<Tab>("conv");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [files, setFiles] = useState<PrFile[] | null>(null);
  const [openFile, setOpenFile] = useState<PrFile | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ver, setVer] = useState(0);
  const [text, setText] = useState("");
  const [way, setWayState] = useState<MergeWay>(() => loadMergeWay(repo.mergeWays));
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const setWay = (w: MergeWay) => { setWayState(w); saveMergeWay(w); };

  // 換 PR 時回到對話分頁
  useEffect(() => { setTab("conv"); setDetail(null); setFiles(null); setOpenFile(null); setText(""); }, [n]);
  useEffect(() => {
    let live = true;
    setErr(null);
    api.prDetail(root, n).then((d) => live && setDetail(d)).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [root, n, pr.updatedAt, ver]);
  useEffect(() => {
    if (tab !== "files") return;
    let live = true;
    api.prFiles(root, n).then((f) => live && setFiles(f)).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [root, n, tab, pr.updatedAt, ver]);

  const act = async (label: string, fn: () => Promise<unknown>, ok?: string) => {
    const done = await run(label, fn, ok);
    setVer((v) => v + 1);
    onChanged();
    return done;
  };
  const onAction = (a: PrAction | "merge") => {
    if (a === "merge") return act("pr-merge", () => api.prMerge(root, n, way, false), `已合併 #${n}`).then((ok) => ok && onMerged());
    if (a === "auto") return act("pr-auto", () => api.prMerge(root, n, way, true), `#${n} 會在檢查通過後自動合併`);
    if (a === "disableAuto") return act("pr-auto", () => api.prDisableAuto(root, n), "已取消自動合併");
    if (a === "ready") return act("pr-ready", () => api.prReady(root, n), `#${n} 已標成可審查`);
    if (a === "update") return act("pr-update", () => api.prUpdateBranch(root, n), `已把 ${pr.base} 合進 ${pr.head}`);
    if (a === "resolve") return onResolve();
  };
  const send = (kind: ReviewKind | "plain") => {
    const body = text.trim();
    const fn = kind === "plain" ? () => api.prComment(root, n, body) : () => api.prReview(root, n, kind, body);
    const ok = kind === "approve" ? "已核准" : kind === "request-changes" ? "已要求修改" : "已留言";
    act("pr-review", fn, ok).then((done) => done && setText(""));
  };

  const st = mergeState(pr, repo);
  const cs = checkSummary(pr.checks);
  const ways = MERGE_WAYS.filter((w) => repo.mergeWays.includes(w.id));
  const mine = pr.viewerIsAuthor;
  const failed = detail ? failedRunIds(detail.checks) : [];

  const mergeBox = (
    <div className={`mergebox${layout === "B" ? " vertical" : ""}`}>
      <span className={`ck ${cs.state}`} style={{ fontSize: 16 }}>{CK_ICON[cs.state] || "○"}</span>
      <div className="sum"><b>{st.title}</b><small><span className="bref">{pr.head}</span> → <span className="bref">{pr.base}</span></small></div>
      <div className="sp">
        {st.actions.includes("ready") && <button className="btn sm" disabled={busy} onClick={() => onAction("ready")}>標成可審查</button>}
        {st.actions.includes("update") && <button className="btn sm" disabled={busy} onClick={() => onAction("update")}>更新分支</button>}
        {st.actions.includes("resolve") && <button className="btn sm" disabled={busy} onClick={() => onAction("resolve")}>在本機解決</button>}
        {st.actions.includes("disableAuto") && <button className="btn sm" disabled={busy} onClick={() => onAction("disableAuto")}>取消自動合併</button>}
        {st.actions.includes("auto") && <button className="btn sm" disabled={busy} onClick={() => onAction("auto")}>檢查通過後自動合併</button>}
        <span className="split">
          <button className="btn ok sm" disabled={busy || !st.actions.includes("merge")} onClick={() => onAction("merge")}>
            {MERGE_WAYS.find((w) => w.id === way)?.label}
          </button>
          <button className="btn ok sm" disabled={busy || ways.length < 2} title="合併方式"
            onClick={(e) => setMenu({ x: e.clientX - 240, y: e.clientY + 10 })}>▾</button>
        </span>
      </div>
      {menu && <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}
        items={ways.map((w) => ({ label: <span className="way">{w.label}<small>{w.hint}</small></span>, on: w.id === way, onClick: () => setWay(w.id) }))} />}
    </div>
  );

  const reviewBox = (
    <div className="review">
      <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false}
        placeholder={mine ? "留言…（自己的 PR 不能核准）" : "寫下留言或審查意見…"} />
      <div className="acts">
        <button className="btn sm ghost" onClick={() => openUrl(pr.url).catch(() => {})}>在 GitHub 開啟 ↗</button>
        <button className="btn sm ghost" disabled={busy} onClick={onCheckout}>在本機取出</button>
        <span style={{ flex: 1 }} />
        <button className="btn sm" disabled={busy || !text.trim()} onClick={() => send("plain")}>留言</button>
        {!mine && <>
          <button className="btn sm" disabled={busy || !text.trim()} onClick={() => send("request-changes")}>要求修改</button>
          <button className="btn sm pri" disabled={busy} onClick={() => send("approve")}>核准</button>
        </>}
      </div>
    </div>
  );

  const body = (() => {
    if (err && !detail) return <div className="empty">{err}</div>;
    if (!detail) return <div className="empty">載入中…</div>;
    if (tab === "conv") return <>
      <div className="card"><div className="ch"><Avatar p={pr.author} /><b>{pr.author.login}</b> 開啟於 {isoRel(detail.createdAt)}</div>
        <div className="cb">{detail.body.trim() ? <Md text={detail.body} /> : <span className="muted">沒有說明</span>}</div></div>
      {timeline(detail).map((it, i) =>
        it.kind === "comment" ? (
          <div key={i} className="card"><div className="ch"><Avatar p={it.c.author} /><b>{it.c.author.login}</b> 留言 · {isoRel(it.at)}</div><div className="cb"><Md text={it.c.body} /></div></div>
        ) : it.kind === "inline" ? (
          <div key={i} className="card"><div className="ch"><Avatar p={it.c.author} /><b>{it.c.author.login}</b> 在 <span className="bref">{it.c.path}</span>{it.c.line ? ` 第 ${it.c.line} 行` : ""}留言 · {isoRel(it.at)}</div><div className="cb"><Md text={it.c.body} /></div></div>
        ) : it.r.body.trim() ? (
          <div key={i} className={`card rv-${it.r.state}`}><div className="ch"><Avatar p={it.r.author} /><b>{it.r.author.login}</b> {reviewText(it.r.state)} · {isoRel(it.at)}</div><div className="cb"><Md text={it.r.body} /></div></div>
        ) : (
          <div key={i} className={`ev rv-${it.r.state}`}><Avatar p={it.r.author} /><b>{it.r.author.login}</b> {reviewText(it.r.state)} · {isoRel(it.at)}</div>
        ))}
    </>;
    if (tab === "commits") return (
      <div className="card list">{detail.commits.map((c) => (
        <div key={c.oid} className="li"><Avatar p={c.author} /><span className="grow">{c.headline}</span><span className="sha">{c.oid.slice(0, 7)}</span></div>
      ))}</div>
    );
    if (tab === "checks") return <>
      {detail.checks.length === 0 ? <div className="empty">這個 PR 沒有檢查</div> : (
        <div className="card list">{detail.checks.map((c, i) => (
          <div key={i} className="li">
            <span className={`ck ${c.state}`}>{CK_ICON[c.state]}</span>
            <div className="grow"><div className="nm">{c.name}</div>
              <div className="sub">{c.state === "bad" ? "失敗" : c.state === "run" ? "執行中…" : c.state === "skip" ? "略過" : "成功"}</div></div>
            <span className="sub">{duration(c.startedAt, c.completedAt)}</span>
            {c.url && <button className="btn sm ghost" onClick={() => openUrl(c.url!).catch(() => {})}>記錄 ↗</button>}
          </div>
        ))}</div>
      )}
      {failed.length > 0 && <div><button className="btn sm" disabled={busy}
        onClick={() => act("pr-rerun", () => api.prRerunFailed(root, failed), "已重新執行失敗的檢查")}>重新執行失敗的檢查</button></div>}
    </>;
    // 檔案
    if (openFile) return (
      <div className="pr-diff">
        {openFile.patch === null
          ? <div className="empty">檔案太大或是二進位檔，請在 GitHub 看。<button className="btn sm ghost" onClick={() => setOpenFile(null)}>返回</button></div>
          : <DiffView active={active} path={openFile.path} label={`#${n}`} onClose={() => setOpenFile(null)}
              load={() => Promise.resolve({ text: openFile.patch!, binary: false, truncated: false })} />}
      </div>
    );
    if (!files) return <div className="empty">載入中…</div>;
    return (
      <div className="card list">{files.map((f) => (
        <div key={f.path} className="li click" onClick={() => setOpenFile(f)}>
          <span className={`fst ${f.status}`}>●</span><span className="grow path">{f.path}</span>
          <span className="sha"><span className="add">+{f.additions}</span> <span className="del">−{f.deletions}</span></span>
        </div>
      ))}</div>
    );
  })();

  const tabs: [Tab, string, number | undefined][] = [
    ["conv", "對話", detail ? timeline(detail).length : undefined],
    ["commits", "提交", detail?.commits.length],
    ["checks", "檢查", detail?.checks.length],
    ["files", "檔案", files?.length],
  ];
  const main = (
    <div className="pd">
      <div className="pd-head">
        <div className="pd-title">{pr.title} <span className="num">#{n}</span></div>
        <div className="pd-meta">
          <span className={`state${pr.isDraft ? " draft" : ""}`}>{pr.isDraft ? "草稿" : "開啟中"}</span>
          <Avatar p={pr.author} /><span>{pr.author.login} 想把</span><span className="bref">{pr.head}</span><span>合併到</span><span className="bref">{pr.base}</span>
        </div>
        <div className="ptabs">{tabs.map(([k, label, c]) => (
          <span key={k} className={tab === k ? "on" : ""} onClick={() => { setTab(k); setOpenFile(null); }}>{label}{c !== undefined && <small>{c}</small>}</span>
        ))}</div>
      </div>
      <div className={`pd-body${tab === "files" && openFile ? " flush" : ""}`}>{body}</div>
      {layout !== "B" && <div className="pd-foot">{mergeBox}{reviewBox}</div>}
    </div>
  );
  if (layout !== "B") return main;
  return (
    <div className="pd-page">
      {main}
      <div className="pd-rail">
        {mergeBox}
        {reviewBox}
      </div>
    </div>
  );
}
```

- [ ] **Step 3: 加樣式到 `src/styles/pr.css`**

```css
/* ---------- PR：外框 ---------- */
.prframe { position: relative; display: flex; flex-direction: column; min-height: 0; background: var(--panel); }
.prframe-a { flex: 1; height: 100%; }
.prframe-b { position: absolute; inset: 0; z-index: 6; background: var(--bg); animation: pr-fade .15s; }
.prframe-bar { display: flex; align-items: center; height: 34px; padding: 0 14px; border-bottom: 1px solid var(--line); flex: none; }
.crumb { color: var(--muted); cursor: pointer; }
.crumb:hover { color: var(--text); }
.pr-backdrop { position: fixed; inset: 0; z-index: 60; background: #0009; display: grid; place-items: center; animation: pr-fade .15s; }
.prframe-c { width: min(980px, 92vw); height: min(720px, 86vh); display: grid; grid-template-columns: 250px 1fr; border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 12px 40px rgba(0,0,0,.45); overflow: hidden; animation: pr-pop .18s; }
.prframe-c.form-only { width: min(620px, 92vw); grid-template-columns: 1fr; }
.prframe-list { border-right: 1px solid var(--line); overflow: auto; padding: 10px 0; background: var(--bg); }
.prframe-list h4 { margin: 4px 14px 8px; font-size: 11px; letter-spacing: .06em; color: var(--muted); }
.prframe-main { position: relative; display: flex; flex-direction: column; min-height: 0; }
.pr-x { position: absolute; right: 10px; top: 10px; z-index: 2; width: 26px; height: 26px; border: 0; border-radius: 6px; background: none; color: var(--muted); display: grid; place-items: center; cursor: pointer; }
.pr-x:hover { background: var(--hover); color: var(--text); }
@keyframes pr-fade { from { opacity: 0; } }
@keyframes pr-pop { from { opacity: 0; transform: scale(.97); } }

/* ---------- PR：詳情 ---------- */
.pd { display: flex; flex-direction: column; min-height: 0; flex: 1; }
.pd-page { flex: 1; display: grid; grid-template-columns: minmax(0, 1fr) 320px; min-height: 0; }
.pd-page .pd { border-right: 1px solid var(--line); }
.pd-rail { padding: 16px; display: flex; flex-direction: column; gap: 18px; overflow: auto; background: var(--panel); }
.pd-head { padding: 16px 18px 0; display: flex; flex-direction: column; gap: 8px; flex: none; padding-right: 44px; }
.pd-title { font-size: 16px; font-weight: 700; line-height: 1.4; -webkit-user-select: text; user-select: text; }
.pd-title .num { font-size: 16px; }
.pd-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; color: var(--muted); font-size: 12px; }
.state { display: inline-flex; align-items: center; font-size: 11.5px; font-weight: 700; padding: 2px 9px; border-radius: 12px; background: color-mix(in srgb, var(--add) 30%, var(--panel)); color: var(--text); }
.state.draft { background: var(--panel2); color: var(--muted); border: 1px solid var(--line); }
.bref { font-family: var(--mono, ui-monospace, Menlo, monospace); font-size: 11.5px; padding: 1px 6px; border-radius: 4px; background: var(--panel2); color: var(--text); }
.ptabs { display: flex; gap: 2px; border-bottom: 1px solid var(--line); margin-top: 6px; }
.ptabs span { padding: 8px 12px; color: var(--muted); cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px; display: flex; gap: 6px; align-items: center; }
.ptabs span.on { color: var(--text); border-color: var(--accent); font-weight: 700; }
.ptabs small { background: var(--panel2); border-radius: 8px; padding: 0 6px; font-size: 10.5px; color: var(--muted); }
.pd-body { flex: 1; overflow: auto; padding: 14px 18px; display: flex; flex-direction: column; gap: 12px; min-height: 0; }
.pd-body.flush { padding: 0; }
.pd-foot { flex: none; border-top: 1px solid var(--line); padding: 12px 18px; display: flex; flex-direction: column; gap: 10px; }
.card { border: 1px solid var(--line); border-radius: 9px; background: var(--panel2); }
.card .ch { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--line); font-size: 12px; color: var(--muted); }
.card .ch b, .ev b { color: var(--text); }
.card .cb { padding: 10px 12px; line-height: 1.7; -webkit-user-select: text; user-select: text; }
.card.rv-APPROVED { border-color: color-mix(in srgb, var(--add) 50%, var(--line)); }
.card.rv-CHANGES_REQUESTED { border-color: color-mix(in srgb, var(--del) 50%, var(--line)); }
.ev { display: flex; align-items: center; gap: 8px; color: var(--muted); font-size: 12px; padding-left: 12px; }
.ev.rv-APPROVED { color: var(--add); } .ev.rv-CHANGES_REQUESTED { color: var(--del); }
.card.list .li { display: flex; align-items: center; gap: 10px; padding: 7px 12px; border-bottom: 1px solid var(--line); }
.card.list .li:last-child { border-bottom: 0; }
.card.list .li.click { cursor: pointer; }
.card.list .li.click:hover { background: var(--hover); }
.li .grow { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.li .nm { font-weight: 700; }
.li .sub, .muted { color: var(--muted); font-size: 12px; }
.li .sha { font-family: var(--mono, ui-monospace, Menlo, monospace); font-size: 11.5px; color: var(--muted); }
.li .path { font-family: var(--mono, ui-monospace, Menlo, monospace); font-size: 12px; }
.add { color: var(--add); } .del { color: var(--del); }
.fst { font-size: 10px; color: var(--mod); } .fst.added { color: var(--add); } .fst.removed { color: var(--del); }
.pr-diff { position: relative; flex: 1; min-height: 320px; }
.pr-diff .empty { padding: 24px; display: flex; gap: 8px; align-items: center; }
.md { overflow-wrap: anywhere; }
.md > :first-child { margin-top: 0; } .md > :last-child { margin-bottom: 0; }
.md pre { background: var(--bg); padding: 8px 10px; border-radius: 6px; overflow: auto; }
.md img { max-width: 100%; }
.md a { color: var(--accent); }
.md blockquote { margin: 0; padding-left: 10px; border-left: 3px solid var(--line); color: var(--muted); }

/* ---------- PR：合併與審查 ---------- */
.mergebox { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.mergebox .sum { display: flex; flex-direction: column; gap: 2px; line-height: 1.4; min-width: 0; }
.mergebox .sum small { color: var(--muted); }
.mergebox .sp { margin-left: auto; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.mergebox.vertical { flex-direction: column; align-items: stretch; }
.mergebox.vertical .sp { margin: 6px 0 0; }
.split { display: inline-flex; }
.split .btn:first-child { border-radius: 6px 0 0 6px; }
.split .btn:last-child { border-radius: 0 6px 6px 0; border-left: 1px solid rgba(0,0,0,.25); padding-left: 8px; padding-right: 8px; }
.btn.ok { background: color-mix(in srgb, var(--add) 45%, #1d2b16); border-color: color-mix(in srgb, var(--add) 55%, #1d2b16); color: #f2ffe9; font-weight: 700; }
.btn.sm { font-size: 11px; padding: 3px 9px; }
.btn.ghost { background: none; border-color: transparent; color: var(--muted); }
.btn.ghost:hover:not(:disabled) { color: var(--text); }
.way small { display: block; color: var(--muted); font-size: 11px; }
.review { display: flex; flex-direction: column; gap: 8px; }
.review textarea { width: 100%; min-height: 58px; resize: vertical; background: var(--bg); border: 1px solid var(--line); border-radius: 7px; padding: 8px 10px; outline: none; line-height: 1.6; color: var(--text); font: inherit; }
.review textarea:focus { border-color: var(--accent); }
.review .acts { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
```

先 `grep -n "^\.btn" src/styles/app.css` 看既有按鈕樣式；`.btn.sm`、`.btn.ghost` 若已存在就刪掉這裡的重複定義。

- [ ] **Step 4: `App.tsx` 加設定**

`import` 加 `import { loadPrView, PR_VIEWS, savePrView, type PrView } from "./pr";`。比照 `mergeView` 的寫法（`App.tsx:46` 附近）加：

```ts
  const [prView, setPrViewState] = useState<PrView>(loadPrView);
  const setPrView = (v: PrView) => { setPrViewState(v); savePrView(v); };
```

（先看 `setMergeView` 的實際寫法並照抄同樣模式。）

`settingsMenu` 最後加：

```ts
    { sep: true },
    { title: "PR 詳情的位置" },
    ...PR_VIEWS.map((v) => ({ label: v.label, on: v.id === prView, onClick: () => setPrView(v.id) })),
```

`<RepoView …>` 加 `prView={prView}`。

- [ ] **Step 5: `RepoView.tsx` 放詳情**

`RepoViewProps` 加 `prView: PrView;`（`import type { PrView } from "./pr";`），函式參數加 `prView`。`import` 加 `PrDetail`、`PrFrame`、`PrRows`。

在 `// ---------- 畫面 ----------` 之前加：

```tsx
  // ---------- PR ----------
  const ghRepo = prs.gh?.kind === "ok" ? prs.gh.repo : null;
  const openedPr = prOpen?.kind === "detail" ? prs.prs.find((p) => p.number === prOpen.number) : undefined;
  const closePr = useCallback(() => setPrOpen(null), []);
  const prCheckout = (p: PrSummary, then?: () => void) => {
    if (!repo) return;
    const go = () => run("pr-checkout", () => api.prCheckout(repo.root, p.number), `已取出 #${p.number}`).then((ok) => { if (ok) then?.(); });
    if (!wipCount) return go();
    setDialog({
      kind: "confirm", title: "有未提交的變更", ok: "存入暫存區後繼續",
      text: "取出 PR 會切換分支。先把目前的變更存入暫存區，之後可以從側欄的「暫存」取回。",
      onOk: () => run("stash", () => api.stashPush(repo.root, `Kumiko：取出 #${p.number} 前自動存入`)).then((ok) => { if (ok) go(); }),
    });
  };
  const prResolve = (p: PrSummary) => prCheckout(p, () => repo && run("merge", async () => {
    await api.fetch(repo.root);
    const r = await api.refs(repo.root);
    if (!r.headBranch) throw "取出後不在任何分支上";
    const remote = r.remotes.includes("origin") ? "origin" : r.remotes[0];
    const o = await api.merge(repo.root, `${remote}/${p.base}`, r.headBranch, false, false);
    if (o.conflict) {
      toast(`和 ${p.base} 有衝突。解決後按「完成合併」，再推送，PR 就會更新`);
      const s = await api.status(repo.root);
      const first = s.entries.find((e) => e.conflicted);
      setPrOpen(null);
      setSelected(WIP);
      if (first) openConflict(first.path);
    } else {
      toast(`已把 ${p.base} 合併進來，推送後 PR 就會更新`);
    }
  }));
  const prMerged = (p: PrSummary) => {
    if (!repo) return;
    const remote = refs?.remotes.includes("origin") ? "origin" : refs?.remotes[0];
    run("fetch", () => api.fetch(repo.root));
    if (p.crossRepo || !remote) return;
    setDialog({
      kind: "confirm", danger: true, ok: "刪除遠端分支",
      title: `要刪除遠端分支 ${p.head} 嗎？`, text: "PR 已經合併。只刪 GitHub 上的分支，本機分支不受影響。",
      onOk: () => run("delete", () => api.deleteRemoteBranch(repo.root, remote, p.head), `已刪除 ${remote}/${p.head}`),
    });
  };
  const prPane = ghRepo && openedPr ? (
    <PrDetail root={repo!.root} repo={ghRepo} pr={openedPr} layout={prView} active={active} busy={!!busy} run={run}
      onChanged={() => prs.refresh()} onCheckout={() => prCheckout(openedPr)} onResolve={() => prResolve(openedPr)}
      onMerged={() => prMerged(openedPr)} />
  ) : null;
  const prList = ghRepo ? <PrRows prs={prs.prs} viewer={ghRepo.viewer} selected={openedPr?.number ?? null} onOpen={openPr} /> : null;
```

（`PrSummary` 從 `./api` 匯入；`openConflict`、`setSelected`、`WIP` 都是既有的。開新 PR 表單在 Task 10 接上，這裡先只處理詳情。）

注意：`closePr` 用了 `useCallback`，hook 不能放在 `if (missing !== null) return` 之後。把整段 `// ---------- PR ----------` 放在 `metaRef` 那段之後、`if (missing !== null)` 之前。

放置：
- A：`.detail` 裡，把現有的 `{selected === WIP && status ? (…) : selCommit ? (…) : (…)}` 包成 `{prView === "A" && prPane ? <PrFrame view="A" active={active} onClose={closePr}>{prPane}</PrFrame> : (原本的三段)}`。
- B：`.center` 裡 `{merging && mergeView === "C" && …}` 之後加 `{prView === "B" && prPane && <PrFrame view="B" active={active} onClose={closePr}>{prPane}</PrFrame>}`。
- C：最外層 `{dragHint}` 之前加 `{prView === "C" && prPane && <PrFrame view="C" active={active} onClose={closePr} list={prList}>{prPane}</PrFrame>}`。

- [ ] **Step 6: 型別檢查與測試**

Run: `pnpm exec tsc --noEmit && pnpm test`
Expected: 沒有錯誤、全過。

- [ ] **Step 7: 實際跑起來看**

用 Task 8 Step 7 的指令另開一份。在 `Zuexx/kumiko` 開一個測試 PR（終端機：`git -C ~/Documents/labs/ai-projects/kumiko-pr push -u origin feat/pr-integration && gh pr create -R Zuexx/kumiko --draft --title "測試：PR 整合" --body "測試用，之後關閉"`）。在 Kumiko 按擷取或等 60 秒，確認：
- 側欄出現這個 PR，提交圖上 `feat/pr-integration` 旁有 `#編號` 標記；
- 點下去，A／B／C 三種位置都能打開、四個分頁都有內容、Esc（B、C）與 ✕ 能關；
- 「設定」→「PR 詳情的位置」能切換。

- [ ] **Step 8: Commit**

```bash
git add src
git commit -m "PR 整合：PR 詳情、合併與審查區、三種位置

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: 開新 PR 表單（`PrCreate`）

**Files:**
- Create: `src/components/PrCreate.tsx`
- Modify: `src/styles/pr.css`（表單樣式）
- Modify: `src/RepoView.tsx`（`prOpen.kind === "create"` 時放表單）

**Interfaces:**
- Consumes: Task 6 的 `defaultTitle`、`needsPush`、`prByBranch`、`api.prTemplate`、`api.prCommitsLocal`、`api.prCreate`；Task 8 的 `run`、`prOpen`；Task 9 的 `PrFrame`、`prPane` 放置方式
- Produces: `<PrCreate root repo refs initialHead existing busy run onCreated onCancel />`
  - `existing: (head: string) => PrSummary | undefined`
  - `onCreated: (n: number) => void`

- [ ] **Step 1: 實作 `src/components/PrCreate.tsx`**

```tsx
import { useEffect, useMemo, useState } from "react";
import { api, errText, type GhRepo, type LocalCommit, type PrSummary, type Refs } from "../api";
import { defaultTitle, needsPush } from "../pr";

interface Props {
  root: string;
  repo: GhRepo;
  refs: Refs;
  /** 預設的來源分支；null 用目前分支 */
  initialHead: string | null;
  existing: (head: string) => PrSummary | undefined;
  busy: boolean;
  run: (label: string, fn: () => Promise<unknown>, ok?: string) => Promise<boolean>;
  onCreated: (n: number) => void;
  onCancel: () => void;
}

export function PrCreate({ root, repo, refs, initialHead, existing, busy, run, onCreated, onCancel }: Props) {
  const locals = refs.refs.filter((r) => r.kind === "local").map((r) => r.name).sort();
  const remote = refs.remotes.includes("origin") ? "origin" : refs.remotes[0];
  const bases = useMemo(() => {
    const names = refs.refs.filter((r) => r.kind === "remote" && r.remote === remote).map((r) => r.name.slice(remote.length + 1)).filter((n) => n !== "HEAD");
    return [...new Set([repo.defaultBranch, ...names])].sort();
  }, [refs, remote, repo.defaultBranch]);

  const [head, setHead] = useState(initialHead ?? refs.headBranch ?? locals[0] ?? "");
  const [base, setBase] = useState(repo.defaultBranch);
  const [title, setTitle] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [body, setBody] = useState("");
  const [draft, setDraft] = useState(false);
  const [commits, setCommits] = useState<LocalCommit[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api.prTemplate(root).then((t) => { if (t) setBody((b) => b || t); }).catch(() => {});
  }, [root]);
  useEffect(() => {
    let live = true;
    setCommits(null); setErr(null);
    if (!head || !base) return;
    api.prCommitsLocal(root, base, head)
      .then((c) => { if (!live) return; setCommits(c); if (!titleTouched) setTitle(defaultTitle(c.map((x) => x.subject), head)); })
      .catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [root, head, base]); // eslint-disable-line react-hooks/exhaustive-deps

  const headRef = refs.refs.find((r) => r.kind === "local" && r.name === head);
  const push = needsPush(headRef);
  const dup = existing(head);
  const problem = !head ? "選一個來源分支"
    : head === base ? "來源和目標是同一個分支"
    : dup ? `這個分支已經有 #${dup.number}`
    : commits && commits.length === 0 ? `${head} 沒有 ${base} 以外的新提交`
    : !title.trim() ? "填寫標題" : null;

  const create = () => {
    let n = 0;
    run("pr-create", async () => { n = await api.prCreate(root, head, base, title.trim(), body, draft, push); }, undefined)
      .then((ok) => { if (ok && n) onCreated(n); });
  };

  return (
    <div className="pd">
      <div className="pd-head"><div className="pd-title">開新 PR</div></div>
      <div className="pd-body">
        <div className="form">
          <div className="flow">
            <select value={head} onChange={(e) => setHead(e.target.value)}>{locals.map((b) => <option key={b}>{b}</option>)}</select>
            <span className="arrow">→ 合併到 →</span>
            <select value={base} onChange={(e) => setBase(e.target.value)}>{bases.map((b) => <option key={b}>{b}</option>)}</select>
          </div>
          {push && head && <div className="note">分支還沒推送到 GitHub（或有新提交沒推送），建立時會先推送到 {remote}/{head}。</div>}
          <label><div className="lbl">標題</div>
            <input type="text" value={title} spellCheck={false} onChange={(e) => { setTitle(e.target.value); setTitleTouched(true); }} /></label>
          <label><div className="lbl">說明</div>
            <textarea value={body} spellCheck={false} onChange={(e) => setBody(e.target.value)} placeholder="說明這個 PR 改了什麼（可用 Markdown）" /></label>
          <label className="opt"><input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
            <span>建成草稿<small>還沒準備好讓人審查</small></span></label>
          <div>
            <div className="lbl">會包含的提交{commits ? `（${commits.length}）` : ""}</div>
            {err ? <div className="empty">{err}</div> : !commits ? <div className="empty">計算中…</div> : (
              <div className="card list">{commits.slice(0, 50).map((c) => (
                <div key={c.hash} className="li"><span className="grow">{c.subject}</span><span className="sha">{c.hash.slice(0, 7)}</span></div>
              ))}{commits.length > 50 && <div className="li sub">還有 {commits.length - 50} 個…</div>}</div>
            )}
          </div>
        </div>
      </div>
      <div className="pd-foot">
        <div className="review"><div className="acts">
          <button className="btn sm ghost" onClick={onCancel}>取消</button>
          <span style={{ flex: 1 }} />
          {problem && <span className="sub">{problem}</span>}
          <button className="btn sm pri" disabled={busy || !!problem} onClick={create}>{push ? "推送並建立 PR" : "建立 PR"}</button>
        </div></div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: 表單樣式（加到 `pr.css`）**

```css
/* ---------- PR：開新 PR ---------- */
.form { display: flex; flex-direction: column; gap: 12px; }
.form .lbl { font-size: 11px; letter-spacing: .06em; color: var(--muted); font-weight: 700; margin-bottom: 4px; }
.form input[type=text], .form textarea, .form select { width: 100%; background: var(--bg); border: 1px solid var(--line); border-radius: 7px; padding: 7px 10px; outline: none; line-height: 1.6; color: var(--text); font: inherit; }
.form input:focus, .form textarea:focus, .form select:focus { border-color: var(--accent); }
.form textarea { min-height: 120px; resize: vertical; }
.flow { display: flex; align-items: center; gap: 8px; background: var(--bg); border-radius: 8px; padding: 10px 12px; }
.flow select { width: auto; flex: 1; min-width: 0; font-family: var(--mono, ui-monospace, Menlo, monospace); font-size: 12px; background: var(--panel2); }
.flow .arrow { color: var(--muted); flex: none; }
.form .note { color: var(--mod); font-size: 12px; line-height: 1.6; }
.opt { display: flex; gap: 8px; align-items: flex-start; cursor: pointer; line-height: 1.5; }
.opt input { margin-top: 3px; accent-color: var(--accent); }
.opt small { display: block; color: var(--muted); }
.acts .sub { color: var(--muted); font-size: 12px; }
```

- [ ] **Step 3: 接到 `RepoView.tsx`**

`import { PrCreate } from "./components/PrCreate";`。把 Task 9 的 `prPane` 改成：

```tsx
  const prPane = !ghRepo || !repo ? null
    : prOpen?.kind === "create" && refs ? (
      <PrCreate root={repo.root} repo={ghRepo} refs={refs} initialHead={prOpen.head} existing={(h) => prMap.get(h)}
        busy={!!busy} run={run} onCancel={closePr}
        onCreated={(n) => { toast(`已建立 #${n}`); setPrOpen({ kind: "detail", number: n }); }} />
    ) : openedPr ? (
      <PrDetail root={repo.root} repo={ghRepo} pr={openedPr} layout={prView} active={active} busy={!!busy} run={run}
        onChanged={() => prs.refresh()} onCheckout={() => prCheckout(openedPr)} onResolve={() => prResolve(openedPr)}
        onMerged={() => prMerged(openedPr)} />
    ) : null;
```

C 版開新 PR 不顯示左側清單：`list={prOpen?.kind === "create" ? undefined : prList}`。

建立後 `run` 會因為 label 以 `pr-` 開頭而重查清單；新 PR 進清單前，Task 8 的「不在清單就關閉」effect 會把詳情關掉。改那個 effect：只有在清單更新「之後」仍找不到才關——加一個 `useRef` 記住剛建立的編號，清單第一次包含它之前不關：

```ts
  const justCreated = useRef<number | null>(null);
  useEffect(() => {
    if (prOpen?.kind !== "detail" || prs.gh?.kind !== "ok") return;
    const found = prs.prs.some((p) => p.number === prOpen.number);
    if (found) { if (justCreated.current === prOpen.number) justCreated.current = null; return; }
    if (justCreated.current !== prOpen.number) setPrOpen(null);
  }, [prs.prs, prs.gh, prOpen]);
```

`onCreated` 裡在 `setPrOpen` 之前加 `justCreated.current = n;`。

- [ ] **Step 4: 型別檢查與測試**

Run: `pnpm exec tsc --noEmit && pnpm test`
Expected: 沒有錯誤、全過。

- [ ] **Step 5: 實際跑起來看**

另開一份 Kumiko，在 `kumiko-pr` 建一個試驗分支 `git -C ~/Documents/labs/ai-projects/kumiko-pr switch -c test/pr-create && git -C ~/Documents/labs/ai-projects/kumiko-pr commit --allow-empty -m "測試開新 PR"`，從側欄「＋」開表單，確認：標題自動帶「測試開新 PR」、黃字提醒會先推送、按「推送並建立 PR」後開出新 PR 的詳情。測完在詳情按「在 GitHub 開啟」關閉這個 PR，並 `git -C ~/Documents/labs/ai-projects/kumiko-pr switch feat/pr-integration && git -C ~/Documents/labs/ai-projects/kumiko-pr branch -D test/pr-create && git -C ~/Documents/labs/ai-projects/kumiko-pr push origin --delete test/pr-create`。

- [ ] **Step 6: Commit**

```bash
git add src
git commit -m "PR 整合：開新 PR 表單

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: 收尾——文件、截圖確認、合併

**Files:**
- Modify: `PLAN.md`（目前進度、下一階段第 6 項打勾）
- Modify: `HANDOFF.md`（新增「PR 整合」一節、更新下一步與測試數）

- [ ] **Step 1: 全部測試**

Run: `pnpm test && pnpm test:rust && pnpm exec tsc --noEmit`
Expected: 全過，記下前端與後端的項數。

- [ ] **Step 2: 截圖給 user 確認觀感**

照 HANDOFF「截圖自查做法」：用 Task 9 Step 7 開的測試 PR，在另開的 Kumiko 依序切 A、B、C 與開新 PR 表單。我這邊無法截圖時，請 user 自己開來看（只請 user 做一件事：「設定 → PR 詳情的位置，三種各點一下測試 PR，看哪裡跑版」）。依回饋修正後再 commit。

- [ ] **Step 3: 更新 `PLAN.md`**

「目前進度」加一行：

```markdown
- 10/28 PR 整合：小樣 design/pr.html，三種位置全保留（A 右側面板預設、B 主區域整頁、C 大型浮動視窗），「設定」選單可改（`kumiko.prView`）；透過 gh 讀寫，含開新 PR、審查、合併（記住合併方式）、自動合併、更新分支、在本機解決衝突、取出 PR
```

「下一階段」第 6 項改成 `6. ~~PR 整合（GitHub）~~（10/28 完成）`。

- [ ] **Step 4: 更新 `HANDOFF.md`**

在「## 多儲存庫分頁」之前加：

```markdown
## PR 整合（10/28 完成）
- 透過 gh：後端 `src-tauri/src/gh.rs`（找執行檔，PATH 沒有時補 `/opt/homebrew/bin`、`/usr/local/bin`；「沒裝」「沒登入」轉成 `GH_MISSING`／`GH_AUTH`）、`github.rs`（純函式：`parse_remote`、GraphQL 查詢與解析、寫入參數）、`pr.rs`（指令）。測試 `pr_tests.rs` 用假的 gh 腳本記錄參數與 stdin，fixture 在 `src-tauri/tests/fixtures/`。
- 讀取：`gh api graphql`；檔案差異 `gh api …/pulls/N/files --paginate --jq '.[]'`。寫入：`gh pr create／merge／review／comment／ready／update-branch／checkout`、`gh run rerun --failed`。長文字一律 stdin（`--body-file -`）。
- 合併後刪分支只刪遠端（沿用 `delete_remote_branch`），不要用 `gh pr merge --delete-branch`（會刪本機分支並切換）。
- 前端：純邏輯 `src/pr.ts`（`mergeState` 以 GitHub 的 mergeStateStatus 為準）；`src/usePullRequests.ts` 每個分頁一份，定時更新至少隔 60 秒、只在目前分頁；元件 `PrList`、`PrDetail`、`PrCreate`、`PrFrame`、`Avatar`；Markdown `src/markdown.ts`（marked＋DOMPurify，連結用 opener 開瀏覽器）。
- 版面 A／B／C（`kumiko.prView`），合併方式記在 `kumiko.prMergeWay`。
- 「在本機解決」＝ `gh pr checkout` 後把 `origin/<base>` 合併進來，有衝突就進衝突編輯器，解決後要自己推送。
```

「## 下一步」改成指向待辦清單（例如 ★ 7 復原上一步、★ 9–11 提交右鍵選單），並更新「## 現況」的測試數。

- [ ] **Step 5: Commit 文件**

```bash
git add PLAN.md HANDOFF.md
git commit -m "PR 整合：更新 PLAN 與交接

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 6: 關掉測試 PR、合回 main**

先關測試 PR：`gh pr close <編號> -R Zuexx/kumiko`。等 user 確認觀感後，在 user 的工作目錄合併（不切分支：main 本來就是它的分支）：

```bash
git -C ~/Documents/labs/ai-projects/kumiko merge --no-ff feat/pr-integration -m "合併 feat/pr-integration

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

合併後提醒 user：Vite 若送舊模組，在 `kumiko` 執行 `find src -type f \( -name "*.ts" -o -name "*.tsx" -o -name "*.css" \) -exec touch {} +`；需要 `pnpm install`（新增了 marked、dompurify、jsdom）。推送與刪 worktree 要等 user 同意。
```
