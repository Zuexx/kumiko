# PR 不靠 gh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 有 Kumiko GitHub 帳號時，GitHub PR 的全部功能直接呼叫 GitHub API，不需要 gh；沒有帳號時照舊走 gh；帳號失效時請 user 重新登入，不改用 gh。

**Architecture:** `github_http.rs` 加上帶權杖的 JSON 請求與 GraphQL 呼叫；新模組 `gh_pr.rs`（形狀仿 `ado_pr.rs`）實作 API 這條路的讀取、寫入與 git 取出；`pr.rs` 新增路線判斷 `gh_route`，所有 PR 指令分成 ADO／GitHub API／gh 三條。前端只多兩種 forge 狀態（`ghNoAccount`、`ghAuth`）、GitHub 錯誤碼轉白話、fork PR 取出後的提示。

**Tech Stack:** Tauri 2、Rust（reqwest blocking、serde_json、git CLI）、React＋TypeScript、vitest。

**Spec:** `docs/superpowers/specs/2026-10-30-pr-without-gh-design.md`

## Global Constraints

- 路線規則（spec「走哪一條路」）：`parse_remote` 的主機剛好是 `github.com`（https 或 ssh 都算）且 `gh_accounts::active_cred` 回 `Ok(Some)` → API；回 `Err` → 錯誤，**不走 gh**；回 `Ok(None)` 或主機不是 github.com → gh，行為和現在一模一樣。每次呼叫重新判斷，不快取。
- API 基底 `https://api.github.com`，GraphQL `POST https://api.github.com/graphql`；每個請求帶 `Authorization: Bearer`、`Accept: application/vnd.github+json`、`X-GitHub-Api-Version: 2022-11-28`、`User-Agent: Kumiko`。
- 錯誤碼：401 → `GH_AUTH_EXPIRED`（並 `mark_invalid`）；連線失敗 → `GH_NET`；403／404（REST）或 GraphQL `errors[0].type` 為 `FORBIDDEN`／`NOT_FOUND` → `GH_NO_ACCESS`；合併時 409 → `GH_STALE`；其他用 GitHub 回的 `message`。API 呼叫成功時 `mark_valid`。
- 權杖不得出現在參數、網址、錯誤訊息、記錄或前端狀態。
- 介面文字一律繁體中文，術語盡量中文。新增白話：`GH_NO_ACCESS`「這個帳號沒有權限，可能要到 GitHub 授權 Kumiko 存取這個組織」、`GH_STALE`「PR 有新的提交，請重新整理後再合併」。
- 現有 `pr_tests.rs`（假的 gh 腳本）與 ADO 測試全部保留並通過；gh 參數函式（`github.rs` 的 `*_args`）不刪。
- 從 main 切 `feat/pr-without-gh`，在 git worktree 開發（user 一直開著主目錄的 Kumiko），完成後 `--no-ff` 合回。
- TDD：後端 `pnpm test:rust`，前端 `pnpm test`。跑 cargo 前 `export PATH="$HOME/.cargo/bin:$PATH"`。
- 不做：GitHub 版逐行留言／討論串、Enterprise 走 API、依儲存庫換帳號、畫面改版。

## Review Focus

1. user 在設定頁切換或登出帳號後，下一次 PR 呼叫就要換身分／換路線，不能沿用舊的。（Task 4 `route_follows_account_changes`）
2. 合併時 PR 已經有新的提交（帶 `sha` 被 GitHub 回 409）→ 白話「PR 有新的提交」，不是英文。（Task 3 `merge_stale_head_is_gh_stale`）
3. 組織沒授權 Kumiko 的 OAuth App：GraphQL 回 200 但 `errors[0].type == "FORBIDDEN"` 或 REST 403 → `GH_NO_ACCESS`，不是空清單。（Task 1 `graphql_forbidden_is_no_access`、Task 2 `list_forbidden`）
4. PR 超過 100 個檔案：要照 `Link` 標頭取完所有頁。（Task 2 `files_follow_pages`）
5. 取出 PR 時本機同名分支已分岔 → 回錯誤且**不切換**分支、工作目錄不動。（Task 3 `checkout_diverged_does_not_switch`）

---

### Task 1: HTTP 層：帶權杖的 JSON 請求與 GraphQL

**Files:**
- Modify: `src-tauri/src/github_http.rs`
- Test: `src-tauri/src/github_http_tests.rs`

**Interfaces:**
- Produces:
  - `GhHttp::send(&self, method: &str, url: &str, token: &str, body: Option<&Value>) -> Result<Res, String>`——trait 新方法，**預設實作回 `Err("GH_NET")`**，現有三個測試用 `FakeGh` 不用改；`Reqwest` 實作 GET／POST／PUT／DELETE，標頭同 `get`，有 body 時送 JSON。
  - `pub const API: &str`（改成 pub）。
  - `pub fn call_json(http: &dyn GhHttp, method: &str, url: &str, token: &str, body: Option<&Value>) -> Result<(Value, Option<String>), String>`：狀態對應見 Global Constraints（409 回 `GH_STALE`）；回應空字串（204）時回 `Value::Null`。
  - `pub fn graphql(http: &dyn GhHttp, token: &str, query: &str, vars: Value) -> Result<Value, String>`：POST `{API}/graphql`，body `{"query":…, "variables":…}`；狀態對應同 `call_json`；200 時 `errors[0].type` 為 `FORBIDDEN`／`NOT_FOUND` → `GH_NO_ACCESS`，其他錯誤交給 `crate::github::data`（回 `data` 欄位）。

- [ ] **Step 1: 寫會失敗的測試**（在 `github_http_tests.rs` 加一個記錄請求的假 http：`struct Rec { calls: Mutex<Vec<(String, String, Option<Value>)>>, res: Res }`，實作 `send`）

```rust
#[test] fn call_json_maps_status() {
    // 401 → "GH_AUTH_EXPIRED"；403、404 → "GH_NO_ACCESS"；409 → "GH_STALE"；
    // 422 body {"message":"Validation Failed"} → "Validation Failed"；204 空 body → Ok((Value::Null, None))
}
#[test] fn graphql_sends_query_and_vars() {
    // 呼叫後 Rec 記到 ("POST", "https://api.github.com/graphql", Some(json!({"query":"q","variables":{"a":1}})))
    // 回 {"data":{"x":1}} → Ok(json!({"x":1}))
}
#[test] fn graphql_forbidden_is_no_access() {
    // 200 + {"errors":[{"type":"FORBIDDEN","message":"..."}]} → Err("GH_NO_ACCESS")；type NOT_FOUND 同
    // 200 + {"errors":[{"message":"boom"}]} → Err("boom")
}
#[test] fn graphql_401_is_expired() { /* → Err("GH_AUTH_EXPIRED") */ }
```

- [ ] **Step 2: 跑測試確認失敗**　Run: `pnpm test:rust github_http`　Expected: 編譯失敗（`send`／`call_json`／`graphql` 不存在）
- [ ] **Step 3: 實作上面三個函式與 `Reqwest::send`**
- [ ] **Step 4: 跑測試確認通過**　Run: `pnpm test:rust`　Expected: 全部 PASS
- [ ] **Step 5: Commit**　`git commit -m "GitHub HTTP：JSON 請求與 GraphQL"`

---

### Task 2: `gh_pr.rs` 讀取（儲存庫資訊、清單、詳情、檔案差異）

**Files:**
- Create: `src-tauri/src/gh_pr.rs`、`src-tauri/src/gh_pr_tests.rs`
- Modify: `src-tauri/src/lib.rs`（`mod gh_pr;`、`#[cfg(test)] mod gh_pr_tests;`）、`src-tauri/src/github.rs`（抽出 `pub fn parse_file(v: &Value) -> PrFile`，`parse_files` 改用它）

**Interfaces:**
- Consumes: Task 1 的 `graphql`、`call_json`、`API`；`github.rs` 的 `REPO_Q`、`list_query`、`detail_query`、`parse_repo`、`parse_list`、`parse_detail`、`parse_file`、`RepoId`。
- Produces（全部在 `gh_pr.rs`，`http: &dyn GhHttp, token: &str, id: &RepoId` 開頭）：
  - `pub fn repo_with(http, token, id) -> Result<GhRepo, String>`
  - `pub fn list_with(http, token, id) -> Result<Vec<PrSummary>, String>`
  - `pub fn detail_with(http, token, id, number: u64) -> Result<PrDetail, String>`
  - `pub fn files_with(http, token, id, number: u64) -> Result<Vec<PrFile>, String>`：GET `{API}/repos/{owner}/{name}/pulls/{n}/files?per_page=100`，照 `Res.next` 一直取到沒有下一頁。
  - GraphQL 變數：`{"owner", "name"}`，詳情多 `"number"`（數字）。

- [ ] **Step 1: 寫會失敗的測試**（假 http 依網址／query 回 fixture；GraphQL fixture 沿用 `tests/fixtures/repo.json`、`list.json`、`detail.json`——它們就是 GraphQL 的完整回應）

```rust
#[test] fn repo_list_detail_match_gh_parsers() {
    // repo_with == parse_repo(&id, &data(REPO_JSON)?)；list_with、detail_with 同理（比 Debug 字串或欄位）
    // 詳情的 variables 含 "number": 7
}
#[test] fn files_follow_pages() {
    // 第一頁 Res.next = Some(".../files?per_page=100&page=2")，兩頁各 1 個檔案 → 回 2 個，路徑依序
}
#[test] fn list_forbidden() { /* graphql 回 FORBIDDEN → Err("GH_NO_ACCESS") */ }
#[test] fn files_401() { /* → Err("GH_AUTH_EXPIRED") */ }
```

- [ ] **Step 2: 跑測試確認失敗**　Run: `pnpm test:rust gh_pr`　Expected: 編譯失敗
- [ ] **Step 3: 實作四個函式與 `parse_file`**
- [ ] **Step 4: 跑測試確認通過**　Run: `pnpm test:rust`　Expected: 全部 PASS（含原本 `parse_files` 的測試）
- [ ] **Step 5: Commit**　`git commit -m "PR 走 API：讀取"`

---

### Task 3: `gh_pr.rs` 寫入與取出到本機

**Files:**
- Modify: `src-tauri/src/gh_pr.rs`、`src-tauri/src/gh_pr_tests.rs`；`src-tauri/src/ado_pr.rs`（`valid_ref`、`valid_sha` 改 `pub(crate)` 共用）

**Interfaces:**
- Consumes: Task 1、2。
- Produces（都在 `gh_pr.rs`）：

| 函式 | 請求 |
|---|---|
| `create_with(http, token, id, head: &str, base: &str, title: &str, body: &str, draft: bool) -> Result<u64, String>` | POST `/repos/{o}/{r}/pulls` `{head, base, title, body, draft}`，回 `number` |
| `merge_with(http, token, id, n: u64, way: &str, auto: bool, expect_head: Option<&str>) -> Result<(), String>` | `auto=false`：PUT `/pulls/{n}/merge` `{merge_method: way}`，有 `expect_head` 加 `sha`；`auto=true`：GraphQL `enablePullRequestAutoMerge(input:{pullRequestId, mergeMethod: MERGE/SQUASH/REBASE})`。`way` 不是 merge／squash／rebase 回 `不認得的合併方式：{way}`（同 `merge_args`） |
| `disable_auto_with(http, token, id, n) -> Result<(), String>` | GraphQL `disablePullRequestAutoMerge` |
| `review_with(http, token, id, n, kind: &str, body: &str) -> Result<(), String>` | POST `/pulls/{n}/reviews` `{event, body}`；kind approve／request-changes／comment → APPROVE／REQUEST_CHANGES／COMMENT，其他回 `不認得的審查類型：{kind}` |
| `comment_with(http, token, id, n, body: &str)` | POST `/issues/{n}/comments` `{body}` |
| `ready_with(http, token, id, n)` | GraphQL `markPullRequestReadyForReview` |
| `update_branch_with(http, token, id, n)` | PUT `/pulls/{n}/update-branch` |
| `rerun_with(http, token, id, run_ids: &[u64])` | 去重排序後每個 POST `/actions/runs/{id}/rerun-failed-jobs` |
| `checkout_with(http, token, repo: &str, remote: &str, id, n) -> Result<(), String>` | 見下 |

- GraphQL mutation 要的 PR node id：私有函式 `pr_node_id(http, token, id, n) -> Result<String, String>` 另查 `repository{pullRequest(number){id}}`。
- `checkout_with`：GET `/pulls/{n}`，讀 `head.ref`、`head.sha`、`head.repo.full_name`、`base.repo.full_name`（`head.repo` 為 null＝fork 已刪，當 fork）。分支名稱照 `valid_ref(&format!("refs/heads/{ref}"))` 且不以 `-` 開頭、`valid_sha(sha)`，不符回「GitHub 回傳的分支名稱不正確」。
  - 同 repo：fetch `+refs/heads/{ref}:refs/remotes/{remote}/{ref}`；本機分支 `{ref}` 存在時**先**判斷：已包含 → 切過去；可快轉 → 切過去並 `merge --ff-only`；分岔 → 回 `本機的 {ref} 有自己的提交，和 PR 不同步，沒有切換`，不動 HEAD。不存在 → `checkout -b {ref} --track {remote}/{ref}`。
  - fork：本機分支名 `pr-{n}`（我的決定），fetch `+refs/pull/{n}/head:refs/remotes/{remote}/pr/{n}`；同樣先判斷再切換，新建時不設上游（`checkout -b pr-{n} {remote}/pr/{n}`）。
  - 所有 git 走 `crate::git::git`（自動帶目前帳號的憑證，ssh 遠端用 user 的金鑰）。

- [ ] **Step 1: 寫會失敗的測試**

```rust
#[test] fn writes_send_expected_requests() {
    // 逐一呼叫，Rec 記到的 (method, url, body) 符合上表；例：
    // review_with(.., 7, "request-changes", "請改") → ("POST", ".../repos/Zuexx/kumiko/pulls/7/reviews", {"event":"REQUEST_CHANGES","body":"請改"})
    // merge_with(.., 7, "squash", false, Some(SHA)) → PUT .../pulls/7/merge {"merge_method":"squash","sha":SHA}
    // rerun_with(.., &[5, 3, 5]) → 兩次 POST，依序 runs/3、runs/5
    // create_with 回 {"number":12} → Ok(12)
}
#[test] fn auto_merge_uses_node_id() { /* 先查 id "PR_x"，mutation 的 variables 含 "PR_x" 與 "SQUASH" */ }
#[test] fn merge_stale_head_is_gh_stale() { /* PUT 回 409 → Err("GH_STALE") */ }
#[test] fn bad_way_and_kind_rejected() { /* 不發請求，回指定中文錯誤 */ }
// 以下用 commands::tests 的 init_repo／commit_file／with_remote 建真的儲存庫，遠端是本機裸庫，
// 預先在遠端放 refs/heads/feat 與 refs/pull/9/head
#[test] fn checkout_same_repo_creates_tracking_branch() { /* HEAD = feat，上游 origin/feat */ }
#[test] fn checkout_same_repo_fast_forwards() { /* 本機 feat 落後 → 切過去並快轉到遠端 sha */ }
#[test] fn checkout_diverged_does_not_switch() { /* 本機 feat 分岔 → Err 含「沒有切換」，HEAD 仍是原分支 */ }
#[test] fn checkout_fork_uses_pull_ref() { /* head.repo.full_name 不同 → HEAD = pr-9，沒有上游 */ }
#[test] fn checkout_rejects_bad_ref() { /* head.ref = "-x" 或 "a..b" → Err，不執行 git */ }
```

- [ ] **Step 2: 跑測試確認失敗**　Run: `pnpm test:rust gh_pr`　Expected: 編譯失敗
- [ ] **Step 3: 實作上表函式**
- [ ] **Step 4: 跑測試確認通過**　Run: `pnpm test:rust`　Expected: 全部 PASS
- [ ] **Step 5: Commit**　`git commit -m "PR 走 API：寫入與取出"`

---

### Task 4: 路線判斷與 `forge_repo`

**Files:**
- Modify: `src-tauri/src/pr.rs`、`src-tauri/src/gh_accounts.rs`、`src-tauri/src/pr_tests.rs`

**Interfaces:**
- Consumes: Task 2 的 `gh_pr::repo_with`；`gh_accounts::{active_cred, mark_invalid, mark_valid, GhCli, RealGhCli}`；測試用 `accounts_tests::{tmp, MemSecrets}`、`gh_accounts_tests::FakeCli`。
- Produces:
  - `gh_accounts::active_login(dir: &Path) -> Option<String>`：目前帳號的 login（不碰權杖）。
  - `pr.rs`：`pub(crate) enum GhRoute { Api { token: String, login: String, id: RepoId }, Cli }`
  - `pub(crate) fn gh_route(dir: &Path, s: &dyn Secrets, cli: &dyn GhCli, repo: &str) -> Result<GhRoute, String>`：規則見 Global Constraints；`active_cred` 的 Err 原樣回傳（`GH_AUTH_EXPIRED` 或 `GH_TOKEN_UNAVAILABLE:<login>`）。
  - `pub(crate) fn api_call<T>(dir: &Path, login: &str, r: Result<T, String>) -> Result<T, String>`：`GH_AUTH_EXPIRED` → `mark_invalid`；Ok → `mark_valid`；原樣回傳。
  - `ForgeResult` 新增 `GhNoAccount`、`GhAuth { login: String }`（serde 名稱 `ghNoAccount`、`ghAuth`）。
  - `forge_repo_with(gh: &Gh, repo: &str, dir: &Path, secrets: &dyn Secrets, mk: MakeHttp, cli: &dyn GhCli, ghttp: &dyn GhHttp) -> Result<ForgeResult, String>`（多兩個參數）：ADO 照舊；`gh_route` 回 Err → `GhAuth { login: active_login(dir) 或 "" }`；Api → `repo_with`，`GH_AUTH_EXPIRED` → `GhAuth`，成功 → `Ok`；Cli → `gh_repo_with`，其中 `Missing` 在主機是 github.com 時改回 `GhNoAccount`，Enterprise 維持 `Missing`。

- [ ] **Step 1: 寫會失敗的測試**（在 `pr_tests.rs`；儲存庫用 `init_repo` 後 `git remote add origin <網址>`；有帳號＝在暫存資料夾寫 `github-accounts.json` 並在 `MemSecrets` 放權杖）

```rust
#[test] fn route_api_when_account()  { /* https 與 git@github.com: 兩種遠端都回 GhRoute::Api，token 是存的那個 */ }
#[test] fn route_cli_when_no_account() { /* Ok(GhRoute::Cli) */ }
#[test] fn route_enterprise_is_cli() { /* git@github.mycorp.com:… 有帳號也回 Cli */ }
#[test] fn route_expired_is_error() { /* 有帳號但鑰匙圈沒權杖 → Err("GH_AUTH_EXPIRED")；gh 來源拿不到 → Err 以 "GH_TOKEN_UNAVAILABLE:" 開頭 */ }
#[test] fn route_follows_account_changes() { /* 第一次 Api(login a)；改 active 成 b → 第二次 token 是 b 的；刪掉帳號 → Cli */ }
#[test] fn forge_api_does_not_call_gh() { /* gh 用 fake_gh 且 code=1，結果仍是 Ok{repo}，args.txt 不存在 */ }
#[test] fn forge_no_account_no_gh() { /* gh 程式路徑不存在 → GhNoAccount；Enterprise 遠端 → Missing */ }
#[test] fn forge_expired_is_gh_auth() { /* repo_with 回 401 → GhAuth{login:"a"}，帳號被標 invalid；不呼叫 gh */ }
```

- [ ] **Step 2: 跑測試確認失敗**　Run: `pnpm test:rust pr_tests`　Expected: 編譯失敗
- [ ] **Step 3: 實作**；`forge_repo` 指令傳 `&RealGhCli` 與 `&github_http::Reqwest`。`ado_tests.rs` 三處 `forge_repo_with` 呼叫補上 空的 `FakeCli`（沒有 logins、tokens）與不會被呼叫的假 `GhHttp`。
- [ ] **Step 4: 跑測試確認通過**　Run: `pnpm test:rust`　Expected: 全部 PASS（原本的 `forge`／`gh_repo_with` 測試照過）
- [ ] **Step 5: Commit**　`git commit -m "PR 路線判斷：Kumiko 帳號優先，沒有才用 gh"`

---

### Task 5: 所有 PR 指令接上三條路線

**Files:**
- Modify: `src-tauri/src/pr.rs`、`src-tauri/src/pr_tests.rs`

**Interfaces:**
- Consumes: Task 2–4。
- Produces:
  - 取代 `ado_write`：`pub(crate) fn route<T>(dir: &Path, s: &dyn Secrets, cli: &dyn GhCli, http: &dyn GhHttp, repo: &str, ado: impl FnOnce(&AdoId) -> Result<T, String>, api: impl FnOnce(&dyn GhHttp, &str /*token*/, &RepoId) -> Result<T, String>, gh: impl FnOnce() -> Result<T, String>) -> Result<T, String>`——`forge(repo)` 是 ADO 走 `ado`；否則看 `gh_route`：Api → `api_call(dir, login, api(...))`，Cli → `gh()`，Err → 原樣回傳。async 指令用一個薄包裝 `async fn routed(app, repo, ado, api, gh)` 帶入 `Keyring`、`RealGhCli`、`github_http::Reqwest`。ADO 那一支現在拿 `&Reqwest`（ado_http）的寫法保留在 `ado` closure 裡。
  - 指令簽名不變，只有 `pr_rerun_failed` 多 `app: tauri::AppHandle`（前端呼叫不用改）。
  - API 這支對應：`pr_list`→`list_with`、`pr_detail`→`detail_with`、`pr_files`→`files_with`、`pr_create`→（`push` 時先 `git push -u <remote> -- <head>`，head 以 `-` 開頭先擋）`create_with`、`pr_merge`→`merge_with`、`pr_disable_auto`→`disable_auto_with`、`pr_review`→`review_with`、`pr_comment`→`comment_with`、`pr_ready`→`ready_with`、`pr_update_branch`→`update_branch_with`、`pr_checkout`→`checkout_with`（remote 用 `remote_name`）、`pr_rerun_failed`→`rerun_with`。ADO 專用指令（vote、thread、line comment、search people）不變。

- [ ] **Step 1: 寫會失敗的測試**

```rust
#[test] fn route_picks_api_with_account() { /* api closure 被呼叫、gh closure 沒有；api 回 Err("GH_AUTH_EXPIRED") → 帳號被標 invalid */ }
#[test] fn route_picks_gh_without_account() { /* gh closure 被呼叫 */ }
#[test] fn route_expired_skips_both() { /* gh_route Err → 兩個 closure 都沒被呼叫，回同一個錯誤碼 */ }
#[test] fn route_ado_unchanged() { /* dev.azure.com 遠端 → ado closure */ }
```

- [ ] **Step 2: 跑測試確認失敗**　Run: `pnpm test:rust pr_tests`　Expected: 編譯失敗
- [ ] **Step 3: 實作 `route`／`routed`，逐一改寫上列指令**
- [ ] **Step 4: 跑測試與 clippy**　Run: `pnpm test:rust && (cd src-tauri && cargo clippy --all-targets)`　Expected: 測試全過；clippy 沒有新警告
- [ ] **Step 5: Commit**　`git commit -m "PR 指令改走三條路線"`

---

### Task 6: 前端：新狀態、錯誤白話、fork 提示

**Files:**
- Modify: `src/api.ts`、`src/accounts.ts`、`src/pr.ts`、`src/pr.test.ts`、`src/accounts.test.ts`、`src/components/PrList.tsx`、`src/RepoView.tsx`

**Interfaces:**
- Consumes: Task 4 的 `ghNoAccount`、`ghAuth { login }`。
- Produces:
  - `ForgeResult` 加 `| { kind: "ghNoAccount" } | { kind: "ghAuth"; login: string }`。
  - `accounts.ts` 的 `ERR_TEXT` 加 `GH_NO_ACCESS`、`GH_STALE`（文字見 Global Constraints）。
  - `pr.ts`：`export function forgeHint(f: ForgeResult, mac: boolean): { text: string; code?: string[]; settings?: string } | null`——`ok`／`ado`／`notGithub` 回 null；
    - `ghNoAccount` → `{ text: "登入 GitHub 才能看 PR", settings: "到設定登入" }`
    - `ghAuth` → `{ text: "GitHub 帳號 {login} 已失效，請重新登入", settings: "到設定" }`
    - `missing`（只剩 Enterprise）→ 現有文字，`code` 放兩行指令
    - `auth` → `{ text: "gh 還沒登入 {host}：在終端機執行 gh auth login，或在 Kumiko 登入 GitHub", code: ["gh auth login"], settings: "到設定登入" }`
    - `adoNoAccount`／`adoAuth` → 現有文字（`adoErrText` ＋（組織））、`settings: "到設定連接"`
  - `pr.ts`：`export function checkoutToast(p: PrSummary): string`——GitHub 且 `crossRepo` → `已取出 #{n}（這是 fork 的 PR，推送要推到對方的儲存庫，Kumiko 目前不支援）`；其他 → 現有的 `已取出 {prNum}`。
- `PrList` 改用 `forgeHint` 畫提示；`RepoView` 的 `run` 失敗時一律經 `adoErrText`（現在只在 ADO 時轉，GitHub 會露出 `GH_AUTH_EXPIRED` 原碼）；`prCheckout` 成功文字改用 `checkoutToast`。

- [ ] **Step 1: 寫會失敗的測試**

```ts
test("forgeHint", () => {
  expect(forgeHint({ kind: "ghNoAccount" }, true)).toEqual({ text: "登入 GitHub 才能看 PR", settings: "到設定登入" });
  expect(forgeHint({ kind: "ghAuth", login: "Zuexx" }, true)?.text).toBe("GitHub 帳號 Zuexx 已失效，請重新登入");
  expect(forgeHint({ kind: "auth", host: "github.com" }, true)?.settings).toBe("到設定登入");
  expect(forgeHint({ kind: "notGithub" }, true)).toBeNull();
});
test("checkoutToast fork", () => {
  expect(checkoutToast({ ...pr, number: 9, crossRepo: true })).toContain("fork");
  expect(checkoutToast({ ...pr, number: 9, crossRepo: false })).not.toContain("fork");
});
test("GH_NO_ACCESS / GH_STALE 白話", () => { expect(adoErrText("GH_STALE")).toBe("PR 有新的提交，請重新整理後再合併"); });
```

- [ ] **Step 2: 跑測試確認失敗**　Run: `pnpm test`　Expected: FAIL（`forgeHint` 不存在）
- [ ] **Step 3: 實作並接到 `PrList`、`RepoView`**
- [ ] **Step 4: 跑測試與型別檢查**　Run: `pnpm test && pnpm exec tsc --noEmit`　Expected: 全過、無型別錯誤
- [ ] **Step 5: Commit**　`git commit -m "PR 頁：沒帳號／失效提示、GitHub 錯誤白話、fork 提示"`

---

### Task 7: 實測、交接、合併

**Files:**
- Modify: `HANDOFF.md`、`PLAN.md`

- [ ] **Step 1: 全部測試**　Run: `pnpm test && pnpm test:rust`　Expected: 全過，記下數量
- [ ] **Step 2: 請 user 實測**（只給兩個動作）：①用 Kumiko 帳號開 kumiko 儲存庫看 PR 清單與詳情；②設定頁登出 GitHub 帳號後，PR 頁照舊透過 gh 運作。寫入只在 user 指定的測試儲存庫做。
- [ ] **Step 3: 更新 `HANDOFF.md`**（新增「PR 不靠 gh」段落：路線規則、`gh_pr.rs`、錯誤碼、fork 分支 `pr-<n>`、已知限制；「下一件事」改成 23 打包安裝檔＋圖示）與 `PLAN.md` 第 26 項
- [ ] **Step 4: Commit 並在 user 確認後 `--no-ff` 合回 main**
