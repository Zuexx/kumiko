# GitHub 帳號與遠端儲存庫清單 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** GitHub 能在 Kumiko 裡登入（device flow）或沿用 gh 的帳號，支援多帳號並顯示目前帳號；歡迎頁右欄列出 GitHub／Azure DevOps 遠端儲存庫，點了就開或下載後開；Kumiko 自己的網路 git 指令改用 Kumiko 選定的帳號。

**Architecture:** 後端新增 `git_auth.rs`（依遠端網址組出只對那一次 git 有效的 `GIT_CONFIG_*` 環境變數，掛在 `git::run_env` 上，所有 clone／fetch／pull／push 自動套用）、`github_http.rs`（GitHub 的 HTTP 介面、device flow 輪詢）、`gh_accounts.rs`（帳號清單、兩種來源、使用中帳號）、`remote_repos.rs`（列儲存庫、網址正規化、找本機副本）、`clone.rs`（下載、進度事件、停止與清理）。前端新增 `remoteRepos.ts`（分組、篩選、目標路徑、帳號標籤規則）與元件 `RemoteRepos.tsx`、`CloneDialog.tsx`、`AccountChip.tsx`，擴充 `AccountsSection.tsx`、`Welcome.tsx`、`settings.ts`、`RepoView.tsx`。

**Tech Stack:** Tauri 2、Rust（reqwest blocking＋rustls、keyring、git2、git CLI）、React＋TypeScript、vitest。

**Spec:** `docs/superpowers/specs/2026-10-29-github-accounts-design.md`；小樣 `design/github.html`（B1）——文字、版面照小樣，小樣的 GitHub 卡片是舊版，卡片內容照 spec。

## Global Constraints

- 只支援 github.com（不做 Enterprise）；API 基底 `https://api.github.com`，每個請求帶 `Accept: application/vnd.github+json`、`X-GitHub-Api-Version: 2022-11-28`、`User-Agent: Kumiko`（沒有 User-Agent 會被 GitHub 拒絕）。
- device flow：`POST https://github.com/login/device/code`（`client_id`、`scope=repo read:org workflow`），輪詢 `POST https://github.com/login/oauth/access_token`（`grant_type=urn:ietf:params:oauth:grant-type:device_code`），都帶 `Accept: application/json`；不用 client secret。`client_id` 是 `github_http.rs` 的常數 `CLIENT_ID`，Task 4 由 user 註冊後填入。
- 權杖：Kumiko 登入的存鑰匙圈 service `dev.zuexx.kumiko`、account `gh:<login 小寫>`；沿用 gh 的每次用 `gh auth token --hostname github.com --user <login>` 取，不另存。權杖不得出現在 git 參數、網址、錯誤訊息、記錄、localStorage、前端狀態、`GIT_CONFIG_VALUE_*`。
- GitHub 帳號清單存 app 資料目錄 `github-accounts.json`：`{ "active": "<login>"|null, "accounts": [{ "login", "avatar", "source": "kumiko"|"gh", "invalid": bool }] }`。（spec 寫「存在 accounts.json」；現有 `accounts.json` 是 Azure DevOps 的陣列，改格式會牽動已上線的程式，所以另開檔案，意思相同：後端可直接讀、不含權杖。）
- 不改 gh 的目前帳號、全域 `~/.gitconfig`、鑰匙圈裡 git 原本存的密碼。
- 錯誤碼固定字串：`GH_AUTH_EXPIRED`、`GH_NET`、`GH_DEVICE_EXPIRED`、`GH_DEVICE_DENIED`、`CLONE_EXISTS`、`CLONE_AUTH`、`CLONE_NET`、`CLONE_FAILED:<最後一行>`，沿用 `ADO_*`、`KEYRING`。前端一律轉白話（文字照 spec「錯誤碼與白話」）。
- 新設定：`kumiko.cloneRoot`（字串，空字串＝預設 `<家目錄>/Documents/GitHub`）、`kumiko.cloneByOwner`（布林，預設 true）、`kumiko.remoteService`（`"github"|"ado"`）。
- 帳號標籤、toast 裡的帳號名、下載視窗的「用 X 下載」只在 GitHub 帳號 ≥ 2 個時出現；只有一個時畫面跟現在一樣。
- PR 功能照舊走 gh，`GH_MISSING`／`GH_AUTH` 行為與現有測試不能退步；Azure DevOps 現有行為不能退步。
- 從 main 切 `feat/github-accounts`，在 git worktree 開發，完成後 `--no-ff` 合回。
- TDD：後端 `pnpm test:rust`，前端 `pnpm test`。跑 cargo 前 `export PATH="$HOME/.cargo/bin:$PATH"`。
- 不做：PR 改成不靠 gh、依儲存庫自動換帳號、儲存庫畫面內的遠端清單對話框、建立遠端儲存庫、fork、讓終端機 git 用 Kumiko 帳號、Bitbucket、GitLab。

## Review Focus

1. user 的 git 原本就有憑證協助程式（macOS osxkeychain 存了舊的、錯的密碼）→ Kumiko 有帳號時，git 只能拿到 Kumiko 給的帳密，不能先用舊密碼失敗。（Task 1 `ignores_user_helper`）
2. 一個儲存庫有多個遠端（origin 是 fork、upstream 是別的主機或另一個 Azure DevOps 組織）→ `fetch --all` 對每個 https 主機／組織各自帶對的帳號，ssh 遠端不動。（Task 1 `env_per_remote`）
3. 下載目標是已存在的空資料夾 → 允許下載；停止或失敗後，那個資料夾留著（因為不是這次建的），只清掉裡面的東西。（Task 6 `cancel_keeps_preexisting_empty_dir`）
4. 錯誤訊息裡的網址帶帳密（`https://user:token@github.com/...`）→ `CLONE_FAILED` 顯示的最後一行要先濾掉帳密。（Task 6 `failed_strips_credentials`）
5. 本機副本的遠端網址是 ssh、大小寫不同、`.git` 結尾，或在 Windows 路徑底下 → 仍認成「已在電腦上」。（Task 5 `remote_key_forms`、Task 7 `cloneTarget` Windows 測試）

---

### Task 1: git 指令帶 Kumiko 的帳號（`git_auth.rs`）

**Files:**
- Create: `src-tauri/src/git_auth.rs`、`src-tauri/src/git_auth_tests.rs`
- Modify: `src-tauri/src/git.rs`（`run_env` 改走 `run_env_with`）、`src-tauri/src/lib.rs`（`mod git_auth;`、測試模組）

**Interfaces:**
- Produces:
  - `pub struct Cred { pub user: String, pub token: String }`
  - `pub trait CredSource: Send + Sync { fn github(&self) -> Option<Cred>; fn ado(&self, org: &str) -> Option<Cred>; }`
  - `pub fn set_source(src: Box<dyn CredSource>)`（`OnceLock`；沒設時一律不帶）、`pub fn source() -> Option<&'static dyn CredSource>`
  - `pub fn env_for(urls: &[String], src: &dyn CredSource) -> Vec<(String, String)>`：每個不同的 https 目標一組；GitHub 目標 `https://github.com`，Azure DevOps 用 `ado::parse_ado_remote` 得到組織後目標 `https://dev.azure.com/<org>`（visualstudio.com 遠端用 `https://<org>.visualstudio.com`）。第 n 組寫兩筆 config：`credential.<目標>.helper` = `""`，再一筆 = 協助程式字串；帳密放 `KUMIKO_CRED_USER_<n>`、`KUMIKO_CRED_TOKEN_<n>`。有任何一組時加 `GIT_CONFIG_COUNT`、`GIT_TERMINAL_PROMPT=0`，Windows 加 `GCM_INTERACTIVE=never`。沒對應帳號、ssh、非 https → 不產生。
  - 協助程式字串（不含權杖，只引用環境變數）：`!f() { test "$1" = get || exit 0; printf 'username=%s\npassword=%s\n' "$KUMIKO_CRED_USER_<n>" "$KUMIKO_CRED_TOKEN_<n>"; }; f`
  - `pub fn net_urls(repo: &str, args: &[&str]) -> Option<Vec<String>>`：`args[0]` 是 `fetch`／`pull`／`push`／`ls-remote` 時用 git2 讀所有遠端的 `url` 與 `pushurl`；其他指令回 None。
- `git.rs`：`pub(crate) fn run_env_with(src: Option<&dyn CredSource>, repo, args, stdin, env)`；`run_env` 呼叫它並傳 `git_auth::source()`。`net_urls` 有值時把 `env_for` 的結果接在 `env` 前面（呼叫端自己的 env 優先）。

- [ ] **Step 1: 寫失敗的測試**（`git_auth_tests.rs`，`FakeSource` 回固定帳密；在暫存目錄建真的儲存庫，`HOME`／`XDG_CONFIG_HOME` 不用改，因為測試只看 repo 層設定）：
  - `fills_from_kumiko`：`env_for(["https://github.com/o/r.git"], &fake)` 傳給 `git::run_env(repo, ["credential","fill"], stdin="protocol=https\nhost=github.com\npath=o/r.git\n\n", env)` → stdout 含 `username=kumiko-user`、`password=tok-123`。
  - `ignores_user_helper`：repo 先 `git config credential.helper "!f() { echo username=old; echo password=wrong; }; f"`，同上 → 仍是 Kumiko 的帳密，stdout 不含 `wrong`。
  - `env_per_remote`：`env_for(["https://github.com/a/b", "https://dev.azure.com/org1/p/_git/r", "https://org2@dev.azure.com/org2/p/_git/r", "git@github.com:a/b.git"], …)` → 恰好三組，`credential fill` 用 `host=dev.azure.com`、`path=org2/p/_git/r` 拿到 org2 的權杖；`host=github.com` 拿到 GitHub 的。若 git 不把 path 用在 config 比對，該組另加 `credential.<目標>.useHttpPath=true`，測試照樣要過。
  - `no_account_no_env`：`FakeSource` 回 None → `env_for` 為空。
  - `token_not_in_config_values`：所有 `GIT_CONFIG_VALUE_*` 與 `GIT_CONFIG_KEY_*` 都不含 `tok-123`。
  - `net_urls_only_for_network`：有 origin（https）＋ upstream（ssh）的儲存庫，`net_urls(repo, ["push"])` 回兩個網址，`["status"]` 回 None。
- [ ] **Step 2: 跑 `pnpm test:rust git_auth` 確認失敗**
- [ ] **Step 3: 實作上列介面與 `git.rs` 掛鉤**
- [ ] **Step 4: `pnpm test:rust` 全部通過（現有測試沒設 source，行為不變）**
- [ ] **Step 5: Commit** `git 指令帶 Kumiko 的帳號：只對那一次有效的憑證協助程式`

### Task 2: GitHub HTTP 與 device flow（`github_http.rs`）

**Files:**
- Create: `src-tauri/src/github_http.rs`、`src-tauri/src/github_http_tests.rs`、`src-tauri/tests/fixtures/gh_user.json`
- Modify: `src-tauri/src/lib.rs`

**Interfaces:**
- Produces:
  - `pub const CLIENT_ID: &str = "TODO_CLIENT_ID";`（Task 4 換成 user 給的值）、`pub const SCOPE: &str = "repo read:org workflow";`
  - `pub struct Res { pub status: u16, pub body: String, pub next: Option<String> }`（`next` 來自 `Link` 標頭的 `rel="next"`）
  - `pub trait GhHttp: Send + Sync { fn get(&self, url: &str, token: &str) -> Result<Res, String>; fn post_form(&self, url: &str, form: &[(&str, &str)]) -> Result<Res, String>; }`；`pub struct Reqwest;` 實作（逾時 20 秒、Bearer、上列標頭；連線失敗回 `GH_NET`，不帶原始錯誤）
  - `pub fn parse_next(link: &str) -> Option<String>`
  - `pub fn get_json(http: &dyn GhHttp, url: &str, token: &str) -> Result<(Value, Option<String>), String>`：401 → `GH_AUTH_EXPIRED`；其他非 2xx → 伺服器 `message` 或「GitHub 回應 <狀態>」。
  - `pub struct User { pub login: String, pub avatar: String }`；`pub fn me(http, token) -> Result<User, String>`（`GET /user`）
  - `#[serde(rename_all="camelCase")] pub struct DeviceCode { pub device_code: String /* 不送前端 */, pub user_code: String, pub verification_uri: String, pub expires_in: u64, pub interval: u64 }`；`pub fn device_start(http) -> Result<DeviceCode, String>`
  - `pub enum Poll { Pending, SlowDown, Token(String), Expired, Denied }`；`pub fn poll_once(http, device_code: &str) -> Result<Poll, String>`（依回應 `error` 欄：`authorization_pending`、`slow_down`、`expired_token`、`access_denied`）
  - `pub fn wait_token(http, code: &DeviceCode, sleep: &dyn Fn(u64), cancelled: &dyn Fn() -> bool, now: &dyn Fn() -> u64) -> Result<String, String>`：每次先 `sleep(interval)` 再輪詢；`SlowDown` 讓 interval ＋5；超過 `expires_in` 或 `Expired` → `GH_DEVICE_EXPIRED`；`Denied` → `GH_DEVICE_DENIED`；`cancelled()` → `CANCELLED`。

- [ ] **Step 1: 寫失敗的測試**（`FakeGh` 依網址子字串依序回傳預設回應並記錄請求）：
  - `parse_next_link`：`<https://api.github.com/user/repos?page=2>; rel="next", <…page=5>; rel="last"` → page=2；只有 `rel="last"` → None。
  - `get_json_maps_401`：401 → `Err("GH_AUTH_EXPIRED")`；連線錯 → `GH_NET`。
  - `me_parses_user`：fixture `gh_user.json` → `login:"zuexx"`、avatar 為 `avatar_url`。
  - `device_start_sends_scope`：記錄的表單含 `client_id=CLIENT_ID`、`scope=repo read:org workflow`。
  - `wait_pending_then_token`：pending、pending、token → `Ok("gho_x")`，`sleep` 收到 `[5,5,5]`（interval 5）。
  - `wait_slow_down_lengthens`：slow_down、token → `sleep` 收到 `[5,10]`。
  - `wait_expired`／`wait_denied`／`wait_cancelled`：對應錯誤碼；`now` 超過 `expires_in` 時不再輪詢、回 `GH_DEVICE_EXPIRED`。
- [ ] **Step 2: 跑 `pnpm test:rust github_http` 確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: `pnpm test:rust` 全部通過**
- [ ] **Step 5: Commit** `GitHub：HTTP 層與 device flow 輪詢`

### Task 3: GitHub 帳號層（`gh_accounts.rs`）

**Files:**
- Create: `src-tauri/src/gh_accounts.rs`、`src-tauri/src/gh_accounts_tests.rs`、fixtures `gh_auth_status.json`、`gh_auth_status.txt`
- Modify: `src-tauri/src/lib.rs`（註冊指令；`.setup` 裡 `git_auth::set_source(Box::new(AppCreds { dir }))`）、`src-tauri/src/accounts.rs`（`Secrets`、`Keyring`、`data_dir` 改 `pub(crate)` 供共用，若尚未）

**Interfaces:**
- Consumes: Task 1 `CredSource`、`Cred`；Task 2 `GhHttp`、`me`、`device_start`、`wait_token`；`accounts::{Secrets, Keyring, token_for, data_dir}`。
- Produces:
  - `#[serde(rename_all="camelCase")] pub struct GhAccount { pub login: String, pub avatar: String, pub source: String /* "kumiko"|"gh" */, #[serde(default)] pub invalid: bool, #[serde(default, skip_deserializing)] pub gh_gone: bool }`
  - `#[serde(rename_all="camelCase")] pub struct GhState { pub active: Option<String>, pub accounts: Vec<GhAccount>, pub gh_logins: Vec<String> /* gh 已登入、還沒沿用的 */ }`
  - `pub trait GhCli: Send + Sync { fn logins(&self) -> Result<Vec<String>, String>; fn token(&self, login: &str) -> Result<Option<String>, String>; }`；`pub struct RealGhCli;`（`gh auth status --json hosts` 解析 github.com 的帳號；失敗時改解析文字輸出 `Logged in to github.com account <login>`；沒裝 gh 回空清單；`token` 用 `gh auth token --hostname github.com --user <login>`，失敗回 None）
  - `pub fn parse_status_json(s: &str) -> Vec<String>`、`pub fn parse_status_text(s: &str) -> Vec<String>`
  - `pub fn state(dir, s: &dyn Secrets, cli: &dyn GhCli) -> Result<GhState, String>`：補 `gh_gone`（gh 來源但 `cli.token` 為 None）、`invalid` 也在鑰匙圈沒權杖時為 true。
  - `pub fn add_token(dir, s, http, token: &str, source: &str) -> Result<GhAccount, String>`：`me()` 驗證後存；`source=="kumiko"` 存鑰匙圈並取代同 login 的 gh 來源；`source=="gh"` 而同 login 已有 kumiko 來源 → 不變、回現有的；新增後若沒有使用中帳號就設成它；重新登入會清掉 `invalid`。
  - `pub fn adopt(dir, s, http, cli, login) -> Result<GhAccount, String>`（取 gh 權杖後走 `add_token(…,"gh")`）
  - `pub fn use_account(dir, login) -> Result<(), String>`、`pub fn remove(dir, s, login) -> Result<(), String>`（kumiko 來源刪鑰匙圈；被移除的是使用中帳號 → 改用剩下第一個，沒有就 null）
  - `pub fn active_cred(dir, s, cli) -> Option<Cred>`、`pub fn mark_invalid(dir, login)`
  - `pub struct AppCreds { pub dir: PathBuf }`；`impl CredSource`：`github()` ＝ `active_cred`；`ado(org)` ＝ `accounts::token_for` 成功時 `Cred { user: org, token }`。
  - 指令：`gh_accounts() -> GhState`、`gh_login_start() -> LoginCode { flow: String, userCode, verificationUri, expiresIn }`（`device_code` 存在後端 `Mutex<HashMap<flow, (DeviceCode, Arc<AtomicBool>)>>`）、`gh_login_wait(flow) -> GhAccount`（`wait_token` 後 `add_token(…,"kumiko")`）、`gh_login_cancel(flow)`、`gh_adopt(login) -> GhAccount`、`gh_account_use(login)`、`gh_account_remove(login)`。

- [ ] **Step 1: 寫失敗的測試**（`MemSecrets` 沿用 `accounts_tests.rs` 的寫法、`FakeGh`、`FakeCli`）：
  - `parse_gh_status`：json 與文字兩份 fixture（一個 host 兩個帳號）都回 `["zuexx","work-bot"]`。
  - `add_first_becomes_active`：`add_token` 後 `state().active == Some("zuexx")`，鑰匙圈有 `gh:zuexx`，`github-accounts.json` 不含權杖。
  - `kumiko_replaces_gh_source`／`gh_does_not_replace_kumiko`。
  - `remove_active_falls_back`：兩個帳號、移除使用中的 → active 變剩下的；再移除 → None；kumiko 來源的鑰匙圈項目已刪，gh 來源不呼叫 `cli` 的任何寫入。
  - `gh_gone_flag`：gh 來源、`cli.token` 回 None → `gh_gone:true`；`active_cred` 回 None。
  - `add_invalid_token`：`me()` 401 → `Err("GH_AUTH_EXPIRED")`，什麼都沒存。
  - `app_creds`：`AppCreds.github()` 回使用中帳號的 login 與權杖；`ado("org")` 沒帳號時 None。
- [ ] **Step 2: 跑 `pnpm test:rust gh_accounts` 確認失敗**
- [ ] **Step 3: 實作並在 `lib.rs` 註冊指令與 `set_source`**
- [ ] **Step 4: `pnpm test:rust` 全部通過；`cargo build` 通過**
- [ ] **Step 5: Commit** `GitHub 帳號層：兩種來源、多帳號、使用中帳號`

### Task 4: 設定頁 GitHub 卡片與下載位置

**Files:**
- Modify: `src/api.ts`（`GhAccount`、`GhState`、`LoginCode` 型別與七個呼叫）、`src/accounts.ts`（錯誤文字）、`src/accounts.test.ts`、`src/components/AccountsSection.tsx`（GitHub 卡片）、`src/settings.ts`、`src/settings.test.ts`、`src/components/SettingsPage.tsx`（下載位置區塊）、`src/App.tsx`（`setters`、GitHub 狀態）、`src/styles/settings.css`、`src-tauri/src/github_http.rs`（`CLIENT_ID`）

**Interfaces:**
- Consumes: Task 3 的指令。
- Produces:
  - `accounts.ts`：`ERR_TEXT` 加 `GH_AUTH_EXPIRED`「GitHub 帳號已失效，請重新登入」、`GH_NET`「連不上 GitHub，請檢查網路」、`GH_DEVICE_EXPIRED`「代碼過期了」、`GH_DEVICE_DENIED`「你在瀏覽器拒絕了授權」、`CLONE_EXISTS`「這個位置已經有東西」、`CLONE_AUTH`「沒有權限下載這個儲存庫」、`CLONE_NET`「連不上，請檢查網路」；`CLONE_FAILED:<x>` → `下載失敗：<x>`。`export function errWithAccount(code: string, login: string | null): string`：`GH_AUTH_EXPIRED` → `GitHub 帳號 <login> 已失效，請重新登入`；`CLONE_AUTH` → `沒有權限下載這個儲存庫（用 <login>）`；其他同 `adoErrText`。
  - `settings.ts`：`Settings` 加 `cloneRoot: string`（預設 `""`）、`cloneByOwner: boolean`（預設 `true`）；兩個鍵放進 `acct` 分類的 `keys`（`LayoutKey` 改成排除這兩個與 `theme`）；`acct` 的 `lead` 改成「連接 Git 服務後，就能在 Kumiko 裡開啟遠端儲存庫、看 PR。」。
  - `App.tsx` 持有 `gh: GhState | null` 與 `reloadGh()`，傳給設定頁、歡迎頁、RepoView（Task 7、8 用）。
- 畫面照 spec「設定頁『帳號』→ GitHub 卡片」三種狀態：沒有帳號／登入中（大字代碼＋「複製」、`openUrl(verificationUri)`、「重新打開瀏覽器」「取消」→ `gh_login_cancel`、過期顯示「代碼過期了」＋「重新取得代碼」）／已登入（每列頭像、login、來源「Kumiko 登入」或「沿用 gh」、狀態「使用中」「已失效」「gh 已登出這個帳號」、「切換成這個」、「登出」要確認；右上「＋ 再加一個帳號」選 Kumiko 登入或沿用 gh；失效列有「重新登入」）。下載位置：路徑框顯示實際路徑（空字串時顯示預設）、「變更…」用 dialog 選資料夾、勾選「依擁有者分資料夾（例如 ~/Documents/GitHub/zuexxstudio/api）」。

- [ ] **Step 1: 寫失敗的測試**：`accounts.test.ts` 測新錯誤文字、`CLONE_FAILED:fatal: x` → `下載失敗：fatal: x`、`errWithAccount("GH_AUTH_EXPIRED","zuexx")`；`settings.test.ts` 的預設值一致性測試涵蓋 `cloneRoot`、`cloneByOwner`。
- [ ] **Step 2: 跑 `pnpm test` 確認失敗**
- [ ] **Step 3: 實作畫面與接線**
- [ ] **Step 4: `pnpm test` 全過；`pnpm tsc --noEmit` 無錯**
- [ ] **Step 5: user 檢查點：註冊 OAuth App**。請 user 到 https://github.com/settings/applications/new 填：名稱 `Kumiko`、Homepage `https://github.com/Zuexx/kumiko`、Callback `http://127.0.0.1`，建立後勾「Enable Device Flow」並存檔，把 **Client ID** 貼回對話（Client ID 不是密碼，可以貼；不要產生 client secret）。拿到後填進 `CLIENT_ID`。
- [ ] **Step 6: Commit** `設定頁：GitHub 登入、沿用 gh、多帳號、下載位置`
- [ ] **Step 7: user 檢查點**：請 user 在 dev 版設定頁按「用 GitHub 登入」完成一次，回報看到自己的帳號即可。

### Task 5: 遠端儲存庫清單與本機副本（`remote_repos.rs`）

**Files:**
- Create: `src-tauri/src/remote_repos.rs`、`src-tauri/src/remote_repos_tests.rs`、fixtures `gh_repos_p1.json`、`gh_repos_p2.json`、`ado_repos.json`（從測試組織 `zuexxstudio` 擷取後去掉不需要的欄位）
- Modify: `src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: Task 2 `get_json`、Task 3 `active_cred`／`mark_invalid`、`ado_http::call`、`ado::parse_ado_remote`、`github::parse_remote`、`accounts::list`。
- Produces:
  - `#[serde(rename_all="camelCase")] pub struct RemoteRepo { pub service: String /* "github"|"ado" */, pub key: String, pub owner: String /* GitHub 擁有者或 ADO 組織 */, pub name: String, pub project: Option<String>, pub group: String /* "mine"|"org"|"collab"|"ado" */, pub private: bool, pub description: Option<String>, pub language: Option<String>, pub pushed_at: Option<String>, pub clone_url: String, pub local_path: Option<String> }`
  - `#[serde(rename_all="camelCase")] pub struct RemoteList { pub repos: Vec<RemoteRepo>, pub errors: Vec<OrgError> /* { org, code } */, pub login: Option<String> }`
  - `pub fn remote_key(url: &str) -> Option<String>`：GitHub → `github.com/<owner>/<name>`；Azure DevOps → `ado/<org>/<project>/<repo>`；全部小寫、去 `.git`、帳密、結尾斜線；https、`ssh://`、scp 形式視為相同。
  - `pub fn parse_gh_repos(v: &Value, me: &str) -> Vec<RemoteRepo>`（`group`：擁有者＝me（不分大小寫）→ mine；`owner.type=="Organization"` → org；其他 → collab）
  - `pub fn list_github(http: &dyn GhHttp, token: &str, me: &str) -> Result<Vec<RemoteRepo>, String>`：起始網址 `https://api.github.com/user/repos?affiliation=owner,collaborator,organization_member&sort=pushed&per_page=100`，跟著 `next` 換頁。
  - `pub fn parse_ado_repos(v: &Value, org: &str) -> Vec<RemoteRepo>`（`isDisabled` 的不列；`pushed_at` 為 None）
  - `pub fn find_local(candidates: &[String], clone_root: &Path) -> HashMap<String, String>`：候選＝傳入的資料夾＋`clone_root` 往下最多三層、內含 `.git` 的資料夾（找到 `.git` 就不再往下；略過以 `.` 開頭的資料夾與 `node_modules`）；讀每個的所有遠端網址算 `remote_key`，key → 該資料夾路徑。不走網路。
  - 指令 `remote_repos(app, service: String, candidates: Vec<String>, clone_root: String) -> RemoteList`：github 沒帳號回 `Err("GH_NO_ACCOUNT")`，401 時 `mark_invalid` 後回 `GH_AUTH_EXPIRED`；ado 每個組織各自呼叫 `org_url(org, "git/repositories")`，失敗的組織記進 `errors`、不影響其他組織。`clone_root` 空字串時用預設（家目錄 `Documents/GitHub`）。
  - 前端 `accounts.ts` 的 `ERR_TEXT` 補 `GH_NO_ACCOUNT`「還沒登入 GitHub」（在本 task 一併加，附測試一行）。

- [ ] **Step 1: 寫失敗的測試**：
  - `remote_key_forms`：`https://github.com/Zuexx/Kumiko.git`、`git@github.com:zuexx/kumiko`、`ssh://git@github.com/zuexx/kumiko/`、`https://user:pw@github.com/zuexx/kumiko` 全部 → `github.com/zuexx/kumiko`；`https://zuexxstudio@dev.azure.com/zuexxstudio/kumiko/_git/kumiko` 與 `https://zuexxstudio.visualstudio.com/kumiko/_git/kumiko` → `ado/zuexxstudio/kumiko/kumiko`；`https://gitlab.com/a/b` → None。
  - `gh_repos_paging_and_groups`：`FakeGh` 第一頁帶 `next`、第二頁沒有 → 合併後數量正確，`me="zuexx"` 時 owner `Zuexx` 是 mine、Organization 是 org、其他 User 是 collab。
  - `ado_repos_skip_disabled`：fixture 裡停用的那個不在結果中，`project`、`clone_url` 正確。
  - `find_local_scans`：暫存目錄建 `root/zuexx/kumiko`（origin ssh）、`root/one`（origin https 大寫）、`root/a/b/c/d`（第四層，不該找到）、`root/.hidden/x`；外加候選清單裡的一個資料夾（有 upstream 指向另一個儲存庫）→ 前三種與 upstream 的 key 都對到；第四層與隱藏資料夾沒有。
- [ ] **Step 2: 跑 `pnpm test:rust remote_repos` 確認失敗**
- [ ] **Step 3: 實作並註冊指令**
- [ ] **Step 4: `pnpm test:rust` 全部通過**
- [ ] **Step 5: Commit** `遠端儲存庫清單：GitHub、Azure DevOps、找本機副本`

### Task 6: 下載（`clone.rs`）

**Files:**
- Create: `src-tauri/src/clone.rs`、`src-tauri/src/clone_tests.rs`
- Modify: `src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: Task 1 `env_for`、`source()`。
- Produces:
  - `pub enum Phase { Receiving, Resolving }`；`pub fn parse_progress(line: &str) -> Option<(Phase, u8)>`（`Receiving objects:  45% (…)`、`Resolving deltas: 100% (…)`；stderr 以 `\r` 或 `\n` 切行）
  - `pub fn prepare_dest(dest: &Path) -> Result<bool, String>`：不存在 → 建上層資料夾、回 `true`（這次建的）；存在且是空資料夾 → `false`；其他 → `CLONE_EXISTS`
  - `pub fn classify_error(stderr: &str) -> String`：含 `Authentication failed`、`could not read Username`、`Repository not found`、`returned error: 403` → `CLONE_AUTH`；含 `Could not resolve host`、`Failed to connect`、`timed out` → `CLONE_NET`；其他 → `CLONE_FAILED:<最後一行非空>`，用 `strip_userinfo` 把 `scheme://user:pw@` 換成 `scheme://`。
  - `pub fn clone_with(url: &str, dest: &Path, env: &[(String, String)], on_progress: &dyn Fn(Phase, u8), cancelled: &dyn Fn() -> bool) -> Result<(), String>`：`git clone --progress -- <url> <dest>`（cwd＝dest 的上層），每 100ms 檢查 `cancelled`，是就 kill；停止回 `CANCELLED`。停止或失敗時：`prepare_dest` 回 true → 刪整個 dest；false → 只刪 dest 裡的內容。
  - 指令 `clone_repo(app, job: String, url: String, dest: String) -> Result<String /* dest */, String>`：只接受 `https://` 網址；送事件 `clone-progress` `{ job, phase: "receiving"|"resolving", percent }`；`clone_cancel(job: String)`（全域 `Mutex<HashMap<String, Arc<AtomicBool>>>`）。

- [ ] **Step 1: 寫失敗的測試**（在暫存目錄建 bare 儲存庫，用 `file://` 網址 clone；`clone_with` 不檢查 https，那是指令層的事）：
  - `clone_local_bare`：成功、dest 裡有 `.git`，`on_progress` 至少收到一次（file:// 加 `--progress` 仍會輸出 Receiving；若沒有，改測 `parse_progress` 即可並在這裡只驗成功）。
  - `exists_nonempty_blocks`：dest 有一個檔案 → `Err("CLONE_EXISTS")`，檔案還在。
  - `cancel_removes_created_dir`：`cancelled` 一開始就 true → `Err("CANCELLED")`，dest 不存在。
  - `cancel_keeps_preexisting_empty_dir`：dest 是事先建好的空資料夾 → 停止後 dest 仍存在且是空的。
  - `parse_progress_lines`：`Receiving objects:  45% (9/20)` → `(Receiving, 45)`；`Resolving deltas: 100% (3/3), done.` → `(Resolving, 100)`；`remote: Counting objects` → None。
  - `failed_strips_credentials`：`classify_error("fatal: unable to access 'https://u:tok@github.com/o/r/': The requested URL returned error: 500")` → `CLONE_FAILED:` 開頭且不含 `tok`；`Authentication failed` → `CLONE_AUTH`；`Could not resolve host: github.com` → `CLONE_NET`。
- [ ] **Step 2: 跑 `pnpm test:rust clone` 確認失敗**
- [ ] **Step 3: 實作並註冊指令**
- [ ] **Step 4: `pnpm test:rust` 全部通過**
- [ ] **Step 5: Commit** `下載遠端儲存庫：進度、停止、清理`

### Task 7: 歡迎頁 B1、遠端清單、下載視窗

**Files:**
- Create: `src/remoteRepos.ts`、`src/remoteRepos.test.ts`、`src/components/RemoteRepos.tsx`、`src/components/CloneDialog.tsx`、`src/styles/remote.css`
- Modify: `src/api.ts`（`RemoteRepo`、`RemoteList`、`remoteRepos`、`cloneRepo`、`cloneCancel`）、`src/components/Welcome.tsx`（兩欄，寬約 1060px，窄視窗改上下排）、`src/App.tsx`（傳 `gh`、`openRepo`、候選資料夾＝最近開啟＋分頁的 root、`cloneRoot`／`cloneByOwner`、「到設定」打開 `acct` 分類）

**Interfaces:**
- Consumes: Task 4 的 `gh`、`errWithAccount`；Task 5 `remote_repos`；Task 6 `clone_repo`、`clone_cancel`、`clone-progress` 事件。
- Produces（`remoteRepos.ts`）：
  - `export interface RepoGroup { id: string; title: string; repos: RemoteRepo[] }`；`export function groupRepos(repos: RemoteRepo[]): RepoGroup[]`：GitHub 順序「我的」→ 各組織 `組織 · <名稱>`（名稱不分大小寫排序）→ 協作 `協作 · <擁有者>`（同樣排序）；Azure DevOps 每個組織一組，標題是組織名；組內維持後端順序。
  - `export function filterRepos(repos: RemoteRepo[], q: string): RemoteRepo[]`（比對 name、owner、description，不分大小寫，空白字串全回）
  - `export function defaultCloneRoot(home: string, windows: boolean): string`（`~/Documents/GitHub`／`%USERPROFILE%\Documents\GitHub` 的實際路徑）
  - `export function cloneTarget(root: string, repo: RemoteRepo, byOwner: boolean, windows: boolean): string`：去掉 root 結尾分隔符；byOwner 時 GitHub `root/<owner>/<name>`、Azure DevOps `root/<org>/<project>/<name>`；否則 `root/<name>`；Windows 用 `\`。
  - `export function chipAccount(gh: GhState | null): GhAccount | null`：帳號 ≥ 2 時回使用中的，否則 null。
  - `export function connectedServices(gh: GhState | null, ado: Account[]): ("github" | "ado")[]`。
  - 前端記憶體快取：`RemoteRepos.tsx` 模組層 `Map<string, RemoteList>`（鍵 `github:<login>` 或 `ado`），先顯示快取再背景重抓。
- 畫面照 spec「歡迎頁（小樣 B1）」與「下載視窗」：服務切換（只一家時只顯示名稱）、`chipAccount` 有值時標題列顯示帳號可切換（呼叫 `gh_account_use` 後重抓）、篩選框、黏頂的組標題含數量、每列名稱／私有／語言／說明／相對時間（`relTime`，Azure DevOps 沒有就不顯示；Azure DevOps 每列副標顯示專案）、「已在電腦上」＋路徑或滑過「下載並開啟」、骨架列、錯誤用白話＋「重試」（帳號失效類另附「到設定」）、ADO 單一組織錯誤只顯示一列、都沒連時顯示「連接 GitHub 或 Azure DevOps，就能在這裡直接開啟你的儲存庫」＋「到設定」。記住 `kumiko.remoteService`。點已在電腦上 → `openRepo(localPath)`（已開分頁會切過去，沿用現有邏輯）；點沒下載 → `CloneDialog`。下載視窗：「下載 owner/name」、「放在」完整路徑＋「選別的位置…」（選了提示「只有這次放在這裡；預設位置不變」，目標＝選的資料夾／name）、進度條＋百分比、按鈕變「停止」、完成後 `openRepo(dest)` 並 toast「已下載並開啟 name」、左下 GitHub 帳號 ≥ 2 時「用 login 下載」、Azure DevOps「用 org 的權杖下載」。清單載入不擋左欄。

- [ ] **Step 1: 寫失敗的測試 `src/remoteRepos.test.ts`**：
  - `groupRepos`：混合 mine／兩個 org（`beta`、`Alpha`）／collab → 標題依序 `我的`、`組織 · Alpha`、`組織 · beta`、`協作 · …`；ADO 兩個組織兩組。
  - `filterRepos`：`"API"` 找到 name `api`、description 含 `api` 的；owner 比對；空字串回全部。
  - `cloneTarget`：mac `"/Users/z/Documents/GitHub/"` ＋ github `zuexxstudio/api` byOwner → `/Users/z/Documents/GitHub/zuexxstudio/api`；不分 → `/Users/z/Documents/GitHub/api`；Windows `C:\Users\Z\Documents\GitHub` ＋ ado `zuexxstudio/kumiko/kumiko` → `C:\Users\Z\Documents\GitHub\zuexxstudio\kumiko\kumiko`。
  - `defaultCloneRoot("/Users/z", false)`、`defaultCloneRoot("C:\\Users\\Z", true)`。
  - `chipAccount`：一個帳號 → null；兩個 → 使用中的那個；null → null。
- [ ] **Step 2: 跑 `pnpm test remoteRepos` 確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: `pnpm test` 全過；`pnpm tsc --noEmit` 無錯**
- [ ] **Step 5: 截圖自查**：照 HANDOFF 的做法（暫時的 harness＋假資料、`npx vite --port 1430`、headless 截圖，用完刪掉），看寬版與窄版、載入中、錯誤、下載中四種狀態，和小樣 B1 對照。
- [ ] **Step 6: Commit** `歡迎頁：遠端儲存庫清單與下載`
- [ ] **Step 7: user 檢查點**：請 user 在 dev 版歡迎頁下載一個 GitHub 私有儲存庫，看到它開成新分頁即可。

### Task 8: 目前帳號標籤與 toast

**Files:**
- Create: `src/components/AccountChip.tsx`
- Modify: `src/remoteRepos.ts`（`netToast`）、`src/remoteRepos.test.ts`、`src/RepoView.tsx`（工具列、推送／強制推送／拉取的 toast）、`src/styles/remote.css`

**Interfaces:**
- Consumes: Task 4 `gh`、`reloadGh`；Task 7 `chipAccount`；`api.forgeRepo` 已回的 `kind`（只有 GitHub 遠端顯示）。
- Produces:
  - `export function netToast(kind: "push" | "force" | "pull", target: string, login: string | null): string`：login 為 null → 現有文字（`已推送`／`已強制推送到 <target>`／`已拉取`）；有 login → `已用 <login> 推送到 <target>`、`已用 <login> 強制推送到 <target>`、`已用 <login> 拉取 <target>`。`target` 是上游（例如 `origin/main`），沒有上游時用分支名。
  - `AccountChip({ gh, onChanged })`：頭像＋login，點開下拉列出帳號，選了呼叫 `gh_account_use`，toast「之後的推送、擷取用 <login>」，再 `onChanged()`。
- 只在 `chipAccount(gh)` 有值且 origin 是 github.com 時，放在推送／拉取按鈕旁；login 傳給 `netToast` 的條件相同。

- [ ] **Step 1: 寫失敗的測試**：`netToast("push","origin/main",null) === "已推送"`、`netToast("push","origin/main","zuexx") === "已用 zuexx 推送到 origin/main"`、force／pull 各一。
- [ ] **Step 2: 跑 `pnpm test remoteRepos` 確認失敗**
- [ ] **Step 3: 實作並接到 RepoView**
- [ ] **Step 4: `pnpm test` 全過；`pnpm tsc --noEmit` 無錯；截圖自查一個帳號（沒有標籤）與兩個帳號（有標籤）**
- [ ] **Step 5: Commit** `工具列顯示目前 GitHub 帳號，推送訊息寫出帳號`

### Task 9: 收尾驗證與交接

**Files:**
- Modify: `HANDOFF.md`、`PLAN.md`（進度、待辦 18 與 26 的 GitHub 部分劃掉）

- [ ] **Step 1: `pnpm test`、`pnpm test:rust`、`pnpm tsc --noEmit` 全過，記下項數**
- [ ] **Step 2: user 檢查點（一次只請一件）**：
  1. 沿用 gh：設定頁「＋ 再加一個帳號」→「沿用 gh 的帳號」。spec 想用「同一帳號的另一種來源」模擬第二個帳號，但同名帳號只能有一個來源，所以這樣不會出現帳號標籤；要看標籤需要第二個真的 GitHub 帳號，請 user 決定要不要測。
  2. 歡迎頁切到 Azure DevOps，下載 `zuexxstudio/kumiko`。
  3. 在 Kumiko 推送一次。
- [ ] **Step 3: 更新 HANDOFF.md 與 PLAN.md，Commit** `交接：GitHub 帳號整合`
- [ ] **Step 4: 用 superpowers:finishing-a-development-branch 收尾**（user 確認後 `--no-ff` 合回 main）
