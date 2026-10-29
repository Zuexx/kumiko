# Azure DevOps 帳號與 PR Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 設定頁用 PAT 連接 Azure DevOps 組織；公司儲存庫的 PR 在 Kumiko 裡完成清單、內容、一般與逐行留言、核准／等作者修改、合併條件、合併、開新 PR（選審查者）。

**Architecture:** 後端新增 `accounts.rs`（帳號清單 JSON＋鑰匙圈）、`ado.rs`（純函式：網址、請求內容、回應解析）、`ado_http.rs`（`Http` 介面＋reqwest 實作＋錯誤代碼）、`ado_pr.rs`（各項 PR 操作）。現有 `pr.rs` 的指令依 origin 分流：GitHub 照舊、Azure DevOps 走 `ado_pr`；只有 Azure DevOps 才有的操作（投票、留言串回覆／狀態、逐行留言、搜尋審查者、頭像）另開指令。前端 PR 型別加上明確的 `ado` 欄位與共用的 `threads`，同一套 `PrList`／`PrDetail`／`PrCreate` 依服務顯示；逐行留言做成跟服務無關的 `LineThread` 元件，接在 `DiffView`。

**Tech Stack:** Tauri 2、Rust（reqwest blocking＋rustls、keyring、git CLI＋git2）、React＋TypeScript、vitest。

**Spec:** `docs/superpowers/specs/2026-10-29-azure-devops-design.md`；小樣 `design/accounts.html`（A）、`design/line-comments.html`（A）——文字、版面照小樣。

## Global Constraints

- 只支援雲端 `dev.azure.com/<組織>`（含舊網址 `<組織>.visualstudio.com`）；認證只有 PAT，HTTP Basic（帳號空字串、密碼＝PAT）；API 版本固定 `7.1`（預覽端點用 `7.1-preview.1`）。
- 權杖只存系統鑰匙圈（`keyring` crate，服務名 `dev.zuexx.kumiko`，帳號名 `ado:<組織小寫>`）；帳號清單（不含權杖）存 app 資料目錄 `accounts.json`。權杖不得出現在 log、錯誤訊息、git 指令參數、前端狀態。
- 擷取／取出走 git CLI，沿用 user 現有 git 認證，不注入 PAT。
- 錯誤代碼固定字串：`ADO_NO_ACCOUNT`、`ADO_AUTH`、`ADO_SCOPE`、`ADO_NOT_FOUND`、`ADO_NET`、`ADO_STALE`、`KEYRING`；前端一律轉白話中文，不顯示英文原文。
- 畫面文字繁體中文白話，照小樣用詞：「連接」「換權杖」「移除」「再連一個組織」「之後做」「核准」「等作者修改」「更多」「核准但有建議」「拒絕」「取消投票」「進行中」「已解決」「到設定連接」「在瀏覽器開啟 ↗」「在本機取出」。PR 編號顯示 `!<編號>`。
- 投票值：核准 10、核准但有建議 5、取消投票 0、等作者修改 −5、拒絕 −10。
- 合併方式對應：`merge`↔`noFastForward`、`squash`↔`squash`、`rebase`↔`rebase`、`semilinear`↔`rebaseMerge`。
- 到期提醒：到期日前 14 天內為「即將到期」。
- GitHub 現有行為與測試不能退步。
- 從 main 切 `feat/azure-devops`，在 git worktree 開發（不要切 user 工作目錄的分支），完成後 `--no-ff` 合回。
- TDD：後端 `pnpm test:rust`，前端 `pnpm test`。跑 cargo 前 `export PATH="$HOME/.cargo/bin:$PATH"`。
- 不做：Bitbucket／GitLab、瀏覽器登入、az 登入、自動完成、在本機解決衝突、重跑建置、工作項目、編輯 PR、已關閉的 PR、GitHub 逐行留言、展開整個檔案、團隊審查者。

## Review Focus

1. 權杖錯誤或過期時，Azure DevOps 常回 **203＋HTML 登入頁**而不是 401 → 必須轉成 `ADO_AUTH`，不能變成「JSON 解析失敗」。（Task 2 測試）
2. 專案／儲存庫名稱有空白或中文（遠端網址裡是 `%20`、`%E5…`）→ 顯示用解碼後的名稱，API 網址重新正確編碼。（Task 1、Task 5 測試）
3. 留言串掛在刪除的行（舊檔那側），或對應的行已不在目前差異中 → 前者顯示在舊行底下；後者只出現在對話分頁並標「這段程式已變更」。（Task 8 測試）
4. 詳情載入後來源分支又被推了新提交 → 合併時 Azure DevOps 拒絕（`lastMergeSourceCommit` 不符）→ 轉成 `ADO_STALE`，顯示「PR 有新的提交，請重新整理後再合併」。（Task 7 測試）
5. 鑰匙圈拒絕存取，或 `accounts.json` 有帳號但鑰匙圈裡沒權杖 → 不當機；帳號狀態顯示「已失效」並請 user 換權杖。（Task 2 測試）

---

### Task 1: 判斷 Azure DevOps 遠端網址

**Files:**
- Create: `src-tauri/src/ado.rs`（這個 task 只放網址部分）
- Create: `src-tauri/src/ado_tests.rs`
- Modify: `src-tauri/src/lib.rs`（`mod ado;`，測試模組 `#[cfg(test)] mod ado_tests;` 比照現有）

**Interfaces:**
- Produces: `pub struct AdoId { pub org: String, pub project: String, pub repo: String }`（皆為解碼後的名稱；`org` 轉小寫）、`pub fn parse_ado_remote(url: &str) -> Option<AdoId>`、`impl AdoId { pub fn api(&self, path: &str) -> String }`（回傳 `https://dev.azure.com/<org>/<project 編碼>/_apis/git/repositories/<repo 編碼>/<path>`，path 不含 `api-version`）、`pub fn org_url(org: &str, path: &str) -> String`（`https://dev.azure.com/<org>/_apis/<path>`）、`pub fn web_pr_url(id: &AdoId, number: u64) -> String`（`https://dev.azure.com/<org>/<project>/_git/<repo>/pullrequest/<n>`）。

- [ ] **Step 1: 寫失敗的測試 `ado_remote_formats`**：以下輸入都得到 `AdoId { org: "contoso", project: "Shop Web", repo: "web" }`：
  - `https://dev.azure.com/contoso/Shop%20Web/_git/web`
  - `https://contoso@dev.azure.com/contoso/Shop%20Web/_git/web`
  - `git@ssh.dev.azure.com:v3/contoso/Shop%20Web/web`
  - `https://contoso.visualstudio.com/Shop%20Web/_git/web`
  - `https://contoso.visualstudio.com/DefaultCollection/Shop%20Web/_git/web`
  - `https://Contoso@dev.azure.com/Contoso/Shop%20Web/_git/web.git/`（大小寫、`.git`、結尾斜線）
  
  另測 `parse_ado_remote("git@github.com:o/r.git") == None`、`parse_ado_remote("https://dev.azure.com/contoso") == None`；`ado_api_encodes` 測 `AdoId{project:"商店 Web",..}.api("pullrequests")` 含 `%E5%95%86%E5%BA%97%20Web`。
- [ ] **Step 2: 跑 `pnpm test:rust ado_` 確認失敗（找不到函式）**
- [ ] **Step 3: 實作**。百分比解碼／編碼用 `percent-encoding` crate（加進 Cargo.toml）；路徑段編碼用 `NON_ALPHANUMERIC` 去掉 `-._~`。
- [ ] **Step 4: 跑測試確認通過，`pnpm test:rust` 全部通過**
- [ ] **Step 5: Commit** `Azure DevOps：判斷遠端網址`

### Task 2: 帳號層後端（鑰匙圈、HTTP、連接驗證）

**Files:**
- Create: `src-tauri/src/accounts.rs`、`src-tauri/src/ado_http.rs`、`src-tauri/src/accounts_tests.rs`
- Modify: `src-tauri/src/ado.rs`（`parse_connection`）、`src-tauri/Cargo.toml`、`src-tauri/src/lib.rs`（註冊指令與 `mod`）

**Interfaces:**
- Produces（`ado_http.rs`）：
  - `pub trait Http: Send + Sync { fn send(&self, method: &str, url: &str, body: Option<&serde_json::Value>) -> Result<(u16, String), String>; fn bytes(&self, url: &str) -> Result<(String, Vec<u8>), String>; }`（`bytes` 回傳 content-type 與內容，給頭像用）
  - `pub struct Reqwest { token: String }`，`impl Reqwest { pub fn new(token: String) -> Self }`，`impl Http for Reqwest`（reqwest blocking，逾時 20 秒；Basic 認證；JSON body 帶 `Content-Type: application/json`；`PATCH` 也走這裡）
  - `pub fn call(http: &dyn Http, method: &str, url: &str, body: Option<&Value>) -> Result<Value, String>`：自動加 `api-version`（url 已含 `api-version` 則不加）；狀態對應：200–299 且內容是 JSON → Ok；203、401 或內容以 `<` 開頭 → `ADO_AUTH`；403 → `ADO_SCOPE`；404 → `ADO_NOT_FOUND`；409 或 400 且訊息含 `lastMergeSourceCommit`／`TF401192` → `ADO_STALE`；連線失敗 → `ADO_NET`；其他 → 回傳伺服器的 `message` 欄位。204 回 `Value::Null`。
- Produces（`accounts.rs`）：
  - `#[derive(Serialize, Deserialize, Clone)] #[serde(rename_all="camelCase")] pub struct Account { pub service: String /* "ado" */, pub org: String, pub id: String, pub name: String, pub email: String, pub expires: Option<String> /* YYYY-MM-DD */, #[serde(default)] pub missing: bool /* 鑰匙圈沒有權杖，序列化給前端，不寫回檔案 */ }`
  - `pub trait Secrets: Send + Sync { fn get(&self, key: &str) -> Result<Option<String>, String>; fn set(&self, key: &str, v: &str) -> Result<(), String>; fn delete(&self, key: &str) -> Result<(), String>; }`；`pub struct Keyring;`（`keyring` crate，錯誤回 `KEYRING`）；測試用的 `MemSecrets` 放在 `accounts_tests.rs`。
  - `pub fn list(dir: &Path, s: &dyn Secrets) -> Result<Vec<Account>, String>`（讀檔、補 `missing`）
  - `pub fn connect(dir: &Path, s: &dyn Secrets, http: &dyn Http, org: &str, token: &str, expires: Option<String>) -> Result<Account, String>`：先 `GET org_url(org, "connectionData")` 驗證，成功才存權杖與帳號（同組織覆蓋＝換權杖）。
  - `pub fn remove(dir: &Path, s: &dyn Secrets, org: &str) -> Result<(), String>`
  - `pub fn token_for(dir: &Path, s: &dyn Secrets, org: &str) -> Result<String, String>`（沒帳號或沒權杖 → `ADO_NO_ACCOUNT`）
  - `pub fn account_for(dir: &Path, org: &str) -> Option<Account>`
  - 指令：`accounts_list() -> Vec<Account>`、`account_connect(org, token, expires: Option<String>) -> Account`、`account_remove(org)`；資料目錄由 `tauri::AppHandle` 的 `path().app_data_dir()` 取得（指令參數加 `app: tauri::AppHandle`）。
- Produces（`ado.rs`）：`pub fn parse_connection(v: &Value) -> Option<(String, String, String)>`（`authenticatedUser.id`、`providerDisplayName`、`properties.Account.$value` 當 email）。
- Cargo：`reqwest = { version = "0.12", default-features = false, features = ["blocking", "json", "rustls-tls"] }`、`keyring = { version = "3", features = ["apple-native", "windows-native"] }`、`base64 = "0.22"`。

- [ ] **Step 1: 寫失敗的測試**（`accounts_tests.rs`，`FakeHttp` 依網址子字串回傳預設的 `(狀態, 內容)` 並記錄請求）：
  - `call_maps_203_html_to_auth`：`(203, "<html>…")` → `Err("ADO_AUTH")`；`(401, "")` → `ADO_AUTH`；`(403, "{}")` → `ADO_SCOPE`；`(404, "{}")` → `ADO_NOT_FOUND`；`(400, r#"{"message":"TF401192: …"}"#)` → `ADO_STALE`；`(500, r#"{"message":"壞了"}"#)` → `Err("壞了")`。
  - `call_adds_api_version`：記錄到的網址以 `api-version=7.1` 結尾；已有 `?a=1` 時用 `&`。
  - `connect_saves_after_validation`：connectionData 回傳 id／名稱／email → `list` 有一筆 `org:"contoso"`、`missing:false`；`MemSecrets` 有 `ado:contoso`；`accounts.json` 內容不含權杖字串。
  - `connect_failure_saves_nothing`：connectionData 回 203 → `Err("ADO_AUTH")`，`list` 為空、`MemSecrets` 為空。
  - `connect_same_org_replaces`：連兩次 → `list` 只有一筆，權杖是第二次的。
  - `missing_secret_marks_account`：寫入帳號後刪掉鑰匙圈項目 → `list()[0].missing == true`；`token_for` → `ADO_NO_ACCOUNT`。
  - `keyring_error_is_reported`：`Secrets::set` 回 `Err("KEYRING")` 時 `connect` 回 `Err("KEYRING")`，`accounts.json` 未寫入。
  - `remove_deletes_both`。
- [ ] **Step 2: 跑 `pnpm test:rust accounts` 確認失敗**
- [ ] **Step 3: 實作上列介面，在 `lib.rs` 註冊三個指令**
- [ ] **Step 4: 跑 `pnpm test:rust` 全部通過；`cargo build` 在 Mac 通過**
- [ ] **Step 5: Commit** `帳號層：鑰匙圈、Azure DevOps 連線、連接驗證`

### Task 3: 設定頁「帳號」畫面

**Files:**
- Create: `src/accounts.ts`、`src/accounts.test.ts`、`src/components/AccountsSection.tsx`
- Modify: `src/api.ts`（`Account` 型別與三個呼叫）、`src/settings.ts`（`acct` 拿掉 `later`，`lead` 填說明）、`src/components/SettingsPage.tsx`（帳號區換成 `AccountsSection`；新增 `section?: SectionId` prop，打開時捲到該區）、`src/App.tsx`（`openSettings(section?: SectionId)`）、`src/styles/settings.css`

**Interfaces:**
- Consumes: Task 2 的指令 `accounts_list`、`account_connect`、`account_remove`。
- Produces（`src/accounts.ts`）：
  - `export type ExpiryState = "ok" | "soon" | "expired" | "unknown"`；`export function expiryState(expires: string | null, now: Date): ExpiryState`（`null` → unknown；到期日當天算 expired 之前的最後一天＝soon）
  - `export function adoErrText(code: string): string`：`ADO_NO_ACCOUNT`「還沒連接這個組織」、`ADO_AUTH`「權杖錯誤或已過期，請換一組新的」、`ADO_SCOPE`「權杖的權限不夠，請確認有勾選 Code（讀取與寫入）、Build（讀取）、Identity（讀取）」、`ADO_NOT_FOUND`「找不到這個組織或儲存庫，請確認名稱」、`ADO_NET`「連不上 Azure DevOps，請檢查網路」、`ADO_STALE`「PR 有新的提交，請重新整理後再合併」、`KEYRING`「無法存取系統鑰匙圈，請確認 Kumiko 有權限」；其他字串原樣回傳。
  - `export function tokenPageUrl(org: string): string` → `https://dev.azure.com/<org>/_usersSettings/tokens`
  - `api.accountsList()`、`api.accountConnect(org, token, expires)`、`api.accountRemove(org)`
- 畫面照 `design/accounts.html` A：GitHub 卡片（借用 `api.ghRepo` 以外的方式取得登入狀態不必新增；這張卡只寫「透過 gh 指令列工具」＋說明文字，不查狀態）、Azure DevOps 卡片（未連接→「連接」展開表單；已連接列：組織、名稱 · email、狀態標籤〔已連接／即將到期／已失效（`missing` 或 expired）〕、到期日、「換權杖」（展開同一表單，組織欄鎖定）、「移除」（`confirm` 二次確認）；「＋ 再連一個組織」）、Bitbucket／GitLab 變淡「之後做」。表單多一欄「到期日（選填）」`<input type="date">`。連接中按鈕停用顯示「連接中…」；失敗在表單內紅字顯示 `adoErrText`。

- [ ] **Step 1: 寫失敗的測試 `src/accounts.test.ts`**：`expiryState("2026-11-20", new Date("2026-10-29"))` → `"ok"`；`"2026-11-12"`（14 天內）→ `"soon"`；`"2026-10-28"` → `"expired"`；`null` → `"unknown"`；`adoErrText("ADO_AUTH")` 等於上列文字；`adoErrText("壞了") === "壞了"`；`tokenPageUrl("contoso")`。
- [ ] **Step 2: 跑 `pnpm test accounts` 確認失敗**
- [ ] **Step 3: 實作 `accounts.ts`、`AccountsSection.tsx`、設定頁接線**
- [ ] **Step 4: `pnpm test` 全過；`pnpm tsc --noEmit` 無錯**
- [ ] **Step 5: Commit** `設定頁：帳號（Azure DevOps 用 PAT 連接）`
- [ ] **Step 6: user 檢查點**：請 user 在 dev 版的設定頁連接自己的測試組織（自己貼 PAT，不要貼在對話裡），回報看到「已連接」即可。

### Task 4: 在測試組織建資料並擷取真實回應

**Files:**
- Create: `src-tauri/tests/fixtures/ado/capture.sh`、`src-tauri/tests/fixtures/ado/*.json`

- [ ] **Step 1: 寫 `capture.sh <組織>`**：用 `security find-generic-password -s dev.zuexx.kumiko -a ado:<組織> -w` 讀權杖放進變數（**不 echo**，curl 用 `-u ":$PAT"`）。若測試組織沒有專案就建立專案 `kumiko-test`、儲存庫 `web`；推一條 `feature/demo` 分支（含新增、修改、刪除、改名的檔案）；建立 PR（標題「示範 PR」）、一般留言、新檔側逐行留言、舊檔側逐行留言、一串標成已解決、對自己投「等作者修改」再改「核准」；另開一個草稿 PR。然後把以下回應存成 fixture：`connection.json`、`pr-list.json`（`pullrequests?searchCriteria.status=active`）、`pr.json`、`threads.json`（`threads?$iteration=<最新>&$baseIteration=0`）、`iterations.json`、`changes.json`（最新 iteration 的 changes）、`policies.json`（`policy/evaluations?artifactId=…`）、`identities.json`（搜尋自己的名字）。最後用 `sed` 把真實姓名、email、組織名換成「陳小華」「hua.chen@contoso.com」「contoso」。
- [ ] **Step 2: 執行並檢查 fixture**：每個檔案是合法 JSON（`python3 -I -m json.tool`）、`grep` 不到真實 email 與組織名、不含權杖。
- [ ] **Step 3: 補手寫 fixture `policies-build.json`**：測試組織沒有建置管線，照官方文件格式手寫一份含「Minimum number of reviewers」（approved、blocking）、「Build」（running、blocking）、「Comment requirements」（rejected、非 blocking）、「Require a merge strategy」（settings 只允許 `allowSquash`、`allowNoFastForward`）的評估結果。
- [ ] **Step 4: Commit** `Azure DevOps：測試用回應`

### Task 5: 讀取（儲存庫資訊、清單、詳情、頭像）

**Files:**
- Create: `src-tauri/src/ado_pr.rs`
- Modify: `src-tauri/src/ado.rs`（解析函式）、`src-tauri/src/pr.rs`（分流、`forge_repo`）、`src-tauri/src/github.rs`（`PrSummary`／`PrDetail` 加欄位）、`src-tauri/src/lib.rs`、`src-tauri/src/ado_tests.rs`、`src-tauri/src/pr_tests.rs`（GitHub 的新欄位預設值）

**Interfaces:**
- Consumes: `AdoId`、`call`、`Http`、`token_for`、`account_for`。
- Produces（後端型別，前端在 Task 8 對應）：
  - `pr.rs`：`#[serde(tag="kind")] pub enum ForgeResult { Ok{repo: GhRepo}, NotGithub, Missing, Auth{host}, Ado{repo: AdoRepo}, AdoNoAccount{org}, AdoAuth{org} }`（原 `GhRepoResult` 改名並擴充；指令 `gh_repo` 改名 `forge_repo`）。`pub enum Forge { Github(RepoId), Ado(AdoId), None }`；`pub(crate) fn forge(repo: &str) -> Forge`。
  - `AdoRepo { org, project, name, repoId, projectId, defaultBranch, viewer /* 自己的 id */, viewerName, webUrl, expires: Option<String> }`（camelCase）
  - `PrSummary` 新增 `ado: Option<AdoPrInfo>`（GitHub 為 `None`，序列化時省略）；`AdoPrInfo { votes: Vec<AdoVote>, myVote: i32, policies: Vec<AdoPolicy>, mergeWays: Vec<String>, conflicts: bool, sourceCommit: String }`；`AdoVote { person: Person, id: String, vote: i32, required: bool }`；`AdoPolicy { name: String, kind: String /* reviewers|build|other */, state: String /* ok|run|bad|na */, blocking: bool, url: Option<String> }`。
  - ADO 的 `PrSummary` 共用欄位：`number`、`title`、`url`＝`web_pr_url`、`isDraft`、`updatedAt`（最後一次更新時間；沒有就 creationDate）、`author`（`login`＝displayName，`avatar`＝`"ado:" + imageUrl`）、`head`／`base`（去掉 `refs/heads/`）、`crossRepo:false`、`reviewDecision:null`、`requested`＝投票為 0 的審查者 id、`mergeable`＝`conflicts ? "CONFLICTING" : "MERGEABLE"`、`mergeState:""`、`autoMerge:false`、`viewerIsAuthor`、`checks`＝build 類原則的狀態（ok／bad／run）。
  - `PrDetail` 新增 `threads: Vec<PrThread>`（GitHub 為空）；`PrThread { id: u64, status: String /* active|resolved */, system: bool, path: Option<String>, side: Option<String> /* new|old */, start: Option<u32>, end: Option<u32>, comments: Vec<ThreadComment> }`；`ThreadComment { id: u64, author: Person, body: String, at: String }`。ADO 的 `comments`、`reviews` 為空，`checks` 由原則評估轉成 `PrCheck`（`runId: None`）。
  - 狀態對應：`active`／`pending` → active；`fixed`／`closed`／`wontFix`／`byDesign` → resolved；`commentType == "system"` 或第一則留言 `commentType` 為 system → `system: true`；`isDeleted` 的留言略過。原則：`approved`→ok、`running`／`queued`→run、`rejected`／`broken`→bad、`notApplicable`→na；kind 依 `configuration.type.id`（最少審查者 `fa4e907d-c16b-4a4c-9dfa-4906e5d171dd`、建置 `0609b952-1397-4640-95ec-e00a01b2c241`，builder 對照文件確認），name 用 `configuration.type.displayName`；`mergeWays` 取「Require a merge strategy」設定，沒有這條原則時四種全給。
  - 指令：`forge_repo(repo)`；`pr_list`、`pr_detail` 內部 `match forge(&repo)` 分流到 `ado_pr::list_with(http, dir, id)`、`ado_pr::detail_with(...)`（清單一次取原則評估，每個 PR 一次請求，上限 50 個 PR）；新增 `ado_avatar(url: String) -> String`（依網址中的組織取權杖，回傳 `data:<type>;base64,...`）。
  - `ado_pr` 的函式一律收 `http: &dyn Http`，正式指令用 `Reqwest::new(token_for(...)?)` 建立。

- [ ] **Step 1: 寫失敗的測試**（`ado_tests.rs`，用 Task 4 的 fixture）：
  - `parse_list_fixture`：兩筆；草稿那筆 `isDraft`；示範 PR 的 `head == "feature/demo"`、`base == "main"`、`author.avatar` 以 `ado:` 開頭、`ado.myVote == 10`。
  - `parse_threads_fixture`：系統留言串 `system == true`；已解決那串 `status == "resolved"`；新檔側逐行留言 `side == Some("new")` 且 `start`／`end` 有值、`path` 以 `/` 開頭的原值去掉開頭斜線；舊檔側 `side == Some("old")`。
  - `parse_policies_build`：用 `policies-build.json` → 四筆，build 為 `run`、blocking；留言要求 `blocking == false`、`bad`；`mergeWays == ["squash","merge"]`（照 settings 順序換成 Kumiko 名稱）；`policies.json`（沒有合併方式原則）→ `mergeWays` 四種。
  - `forge_repo_no_account`：origin 設為 Azure DevOps 網址、沒有帳號 → `AdoNoAccount{org:"contoso"}`；帳號存在但 connectionData 回 203 → `AdoAuth`。
  - `ado_project_with_space`：origin `https://dev.azure.com/contoso/Shop%20Web/_git/web`，`FakeHttp` 記錄的清單網址含 `/contoso/Shop%20Web/_apis/git/repositories/web/pullrequests`。
  - `pr_tests.rs` 既有測試全部仍通過（GitHub 的 `ado` 省略、`threads` 為空）。
- [ ] **Step 2: 跑 `pnpm test:rust` 確認新測試失敗**
- [ ] **Step 3: 實作解析、分流、`forge_repo`、`ado_avatar`，在 `lib.rs` 註冊**
- [ ] **Step 4: `pnpm test:rust` 全部通過**
- [ ] **Step 5: Commit** `Azure DevOps：讀取 PR 清單與詳情`

### Task 6: PR 檔案差異（本機算）

**Files:**
- Modify: `src-tauri/src/ado_pr.rs`、`src-tauri/src/pr.rs`（`pr_files` 分流）、`src-tauri/src/ado_tests.rs`

**Interfaces:**
- Consumes: PR 回應的 `lastMergeSourceCommit.commitId`、`lastMergeTargetCommit.commitId`、`sourceRefName`、`targetRefName`。
- Produces: `pub(crate) fn local_files(repo: &str, remote: &str, number: u64, source: &str, target: &str, source_sha: &str, target_sha: &str) -> Result<Vec<PrFile>, String>`：`git fetch <remote> <target> <source>`；`source_sha` 不在本機時再 `git fetch <remote> +refs/pull/<n>/merge:refs/kumiko/pr/<n>`；仍沒有 → `ADO_STALE`。基點＝`git merge-base target_sha source_sha`；`git diff --no-color --no-ext-diff -M <基點> <source_sha>` 依檔案切開；`status` 用 GitHub 相同字樣（`added`／`modified`／`removed`／`renamed`）；行數用 `--numstat`；二進位 `patch: None`。改名的 `path` 用新路徑。

- [ ] **Step 1: 寫失敗的測試 `ado_local_files`**（暫存目錄用 `commands_tests.rs` 的 `Tmp`／`init_repo`／`with_remote`／`clone_of` 建一個裸遠端與兩個副本）：在副本 A 的 `feature/demo` 新增 `a.txt`、修改 `b.txt`、刪除 `c.txt`、把 `d.txt` 改名為 `e.txt` 並推送；副本 B 從沒擷取過 → `local_files` 回四個檔案，狀態依序符合、`b.txt` 的 patch 含 `@@`；main 之後又有新提交不影響結果（基點正確）。`ado_local_files_stale`：給一個不存在的 `source_sha` → `Err("ADO_STALE")`。
- [ ] **Step 2: 跑測試確認失敗**
- [ ] **Step 3: 實作，`pr_files` 對 ADO 先取 PR 再呼叫 `local_files`**
- [ ] **Step 4: `pnpm test:rust` 全部通過**
- [ ] **Step 5: Commit** `Azure DevOps：PR 檔案差異在本機計算`

### Task 7: 寫入操作

**Files:**
- Modify: `src-tauri/src/ado.rs`（請求內容）、`src-tauri/src/ado_pr.rs`、`src-tauri/src/pr.rs`（既有指令分流＋新指令）、`src-tauri/src/lib.rs`、`src-tauri/src/ado_tests.rs`

**Interfaces:**
- 既有指令對 ADO 的行為：
  - `pr_comment(repo, number, body)` → `POST threads` `{comments:[{parentCommentId:0, content, commentType:1}], status:"active"}`
  - `pr_merge(repo, number, way, auto)` → `PATCH pullrequests/<n>` `{status:"completed", lastMergeSourceCommit:{commitId}, completionOptions:{mergeStrategy, deleteSourceBranch:false}}`；`auto == true` 回錯「Azure DevOps 的自動完成還不支援」；`commitId` 從新取的 PR 拿（不信任前端），但若前端傳入的不同則回 `ADO_STALE`——指令新增選填參數 `expectHead: Option<String>`（GitHub 忽略）。
  - `pr_ready` → `PATCH {isDraft:false}`
  - `pr_create(repo, head, base, title, body, draft, push)` 新增參數 `reviewers: Vec<String>`（id；GitHub 忽略）→ `POST pullrequests` `{sourceRefName:"refs/heads/<head>", targetRefName, title, description, isDraft, reviewers:[{id}]}` → 回傳 `pullRequestId`。
  - `pr_checkout` → `git fetch <remote> <source>` 後沿用現有切換遠端分支的邏輯。
  - `pr_template` 先找 `.azuredevops/pull_request_template.md`（不分大小寫），再走既有順序。
  - `pr_update_branch`、`pr_rerun_failed`、`pr_disable_auto`、`pr_review` 對 ADO 回錯「Azure DevOps 不支援這個操作」（前端不會顯示這些按鈕）。
- 新指令：
  - `pr_vote(repo, number, vote: i32)` → `PUT pullRequests/<n>/reviewers/<viewer id>` `{vote}`
  - `pr_thread_reply(repo, number, thread: u64, body)` → `POST threads/<t>/comments` `{content, parentCommentId:1, commentType:1}`
  - `pr_thread_status(repo, number, thread: u64, resolved: bool)` → `PATCH threads/<t>` `{status: resolved ? "fixed" : "active"}`
  - `pr_line_comment(repo, number, path, side: String /* new|old */, start: u32, end: u32, body)`：先取最新 iteration 與其 changes，找出 `path` 的 `changeTrackingId`；`POST threads` `{comments:[…], status:"active", threadContext:{filePath:"/"+path, rightFileStart/End 或 leftFileStart/End:{line, offset:1}}, pullRequestThreadContext:{changeTrackingId, iterationContext:{firstComparingIteration:1, secondComparingIteration:<最新>}}}`（`end` 的 offset 用 1，Azure DevOps 網頁會整行標示；builder 對照文件確認）。
  - `pr_search_people(repo, query) -> Vec<PersonHit>`；`PersonHit { id, name, email }`；`GET https://vssps.dev.azure.com/<org>/_apis/identities?searchFilter=General&filterValue=<q>&queryMembership=None`，只留使用者（排除群組）。

- [ ] **Step 1: 寫失敗的測試**（`FakeHttp` 記錄方法、網址、body）：
  - `vote_request`：`pr_vote(…, -5)` → `PUT …/pullRequests/7/reviewers/<connection fixture 的 id>`，body `{"vote":-5}`。
  - `merge_request_and_stale`：way `semilinear` → body `completionOptions.mergeStrategy == "rebaseMerge"`、`lastMergeSourceCommit.commitId` 是 PR 的；`expectHead` 不同 → `Err("ADO_STALE")` 且沒有送出 PATCH；伺服器回 TF401192 也是 `ADO_STALE`。
  - `line_comment_new_and_old`：`side:"new", start:13, end:15` → `threadContext.rightFileStart.line == 13`、`rightFileEnd.line == 15`、沒有 `leftFileStart`、`changeTrackingId` 取自 `changes.json` 中該路徑、`secondComparingIteration` 是 `iterations.json` 最大的 id；`side:"old"` 用 `leftFile*`。
  - `thread_status_and_reply`、`create_with_reviewers`（body `reviewers == [{"id":"a"},{"id":"b"}]`、`sourceRefName == "refs/heads/feature/demo"`）、`search_people_users_only`（`identities.json` 加一個群組項目 → 結果不含它）。
  - `template_azuredevops_first`：暫存目錄同時有 `.azuredevops/PULL_REQUEST_TEMPLATE.md` 與 `.github/pull_request_template.md` → 回傳前者內容。
- [ ] **Step 2: 跑測試確認失敗**
- [ ] **Step 3: 實作並在 `lib.rs` 註冊新指令**
- [ ] **Step 4: `pnpm test:rust` 全部通過**
- [ ] **Step 5: Commit** `Azure DevOps：留言、逐行留言、投票、合併、開 PR`

### Task 8: 前端共用型別與純邏輯

**Files:**
- Create: `src/ado.ts`、`src/ado.test.ts`、`src/lineComments.ts`、`src/lineComments.test.ts`
- Modify: `src/api.ts`、`src/pr.ts`、`src/pr.test.ts`、所有用到 `ghRepo`／`GhRepoResult` 的地方（`grep -rn "ghRepo\|GhRepoResult" src`）

**Interfaces:**
- Consumes: Task 5、7 的後端型別與指令。
- Produces（`api.ts`）：`ForgeResult`（對應後端，含 `ado`／`adoNoAccount`／`adoAuth`）、`AdoRepo`、`AdoPrInfo`、`AdoVote`、`AdoPolicy`、`PrThread`、`ThreadComment`、`PersonHit`；`PrSummary.ado?: AdoPrInfo`；`PrDetail.threads: PrThread[]`；`MergeWay` 加 `"semilinear"`；`api.forgeRepo`、`api.prVote`、`api.prThreadReply`、`api.prThreadStatus`、`api.prLineComment`、`api.prSearchPeople`、`api.adoAvatar`；`prMerge` 加 `expectHead?: string`、`prCreate` 加 `reviewers: string[]`。
- Produces（`src/ado.ts`）：
  - `export const VOTES = { approve: 10, suggest: 5, none: 0, wait: -5, reject: -10 } as const`
  - `export function adoReviewLabel(pr: PrSummary, viewer: string): { cls: "ok" | "chg" | "ask" | "wait"; text: string } | null`：草稿 null；有人 −10 →「已拒絕」chg；有人 −5 →「等作者修改」chg；自己在 `requested` →「等你審查」ask；有人 ≥5 →「已核准」ok；其他「等待審查」wait。
  - `export function adoMergeState(pr: PrSummary): MergeState & { warn: string | null; items: { text: string; state: "ok" | "run" | "bad"; optional: boolean }[] }`：草稿 → 不可合併「這是草稿，標成可審查後才能合併」，actions `["ready"]`；`conflicts` →「和 <base> 有衝突，請在瀏覽器或本機解決」，actions `[]`；任一 blocking 原則 bad →「有必要條件沒通過」；任一 blocking run →「等建置跑完」；都 ok →「可以合併」actions `["merge"]`。`items` 每條原則一行：最少審查者寫「核准 <≥5 的票數>／<需求數，從原則 name 無法取得時省略>」、建置寫「建置 通過／執行中／失敗」、其他用原則名稱；`optional = !blocking`；`na` 不列。`warn`：可合併但有人投 −5 或 −10 時「<名字> 投了等作者修改」（多人用「、」連）。
- Produces（`src/pr.ts`）：`reviewLabel`、`mergeState` 在 `pr.ado` 存在時改呼叫 ado 版；`mergeState(pr, repo: { autoMerge: boolean })`；`MERGE_WAYS` 加 `{ id: "semilinear", label: "半線性合併", hint: "先重定基底，再加一個合併點" }`；`TimelineItem` 加 `{ kind: "thread"; at: string; t: PrThread }` 與 `{ kind: "event"; at: string; t: PrThread }`（system），`timeline` 把 `threads` 也排進去（`at` 取第一則留言時間）。
- Produces（`src/lineComments.ts`，跟服務無關）：
  - `export type Side = "new" | "old"`；`export function anchorOf(l: DiffLine): { side: Side; line: number } | null`（add／ctx → new＋n；del → old＋o；hunk／note → null）
  - `export function rangeOf(lines: DiffLine[]): { side: Side; start: number; end: number } | null`：取最後一行的 side，只用同 side 的行算 start／end；全部 null → null
  - `export function placeThreads(lines: DiffLine[], threads: PrThread[], path: string): { at: Map<number, PrThread[]>; unplaced: PrThread[] }`：只看 `path` 相符且非 system 的串；掛在 side 相符、行號等於 `end` 的那一列（列索引）；找不到 → `unplaced`。
  - `export function threadCounts(threads: PrThread[]): Map<string, number>`（路徑 → 非 system 串數，給檔案清單的數字）

- [ ] **Step 1: 寫失敗的測試**：
  - `ado.test.ts`：`adoReviewLabel` 五種情況；`adoMergeState`：用 `policies-build.json` 對應的資料（建置 run）→ `ok:false`、title「等建置跑完」、items 含「建置 執行中」且留言要求那條 `optional:true`；全部 ok 且有人 −5 → `ok:true`、`warn` 含「投了等作者修改」；草稿 → actions `["ready"]`；衝突。
  - `pr.test.ts`：既有 GitHub 測試全過；`timeline` 排入一般留言串與 system 事件；`MERGE_WAYS` 有 semilinear。
  - `lineComments.test.ts`：`anchorOf` 三種行；`rangeOf` 跨 add／del 混合時只取最後一行的 side；`placeThreads`：新檔 13–15 行的串掛在 n==15 那列、舊檔第 13 行的串掛在 o==13 的 del 列、第 99 行的串進 `unplaced`、別的檔案的串不出現；`threadCounts`。
- [ ] **Step 2: 跑 `pnpm test` 確認失敗**
- [ ] **Step 3: 實作；把前端 `ghRepo` 改名 `forgeRepo` 並修正所有引用**
- [ ] **Step 4: `pnpm test` 全過、`pnpm tsc --noEmit` 無錯**
- [ ] **Step 5: Commit** `前端：PR 共用型別、Azure DevOps 審查與合併邏輯、逐行留言定位`

### Task 9: 逐行留言元件與差異檢視

**Files:**
- Create: `src/components/LineThread.tsx`、`src/styles/linecomments.css`
- Modify: `src/components/DiffView.tsx`

**Interfaces:**
- Consumes: `anchorOf`、`rangeOf`、`placeThreads`（Task 8）。
- Produces:
  - `DiffView` 新增選填 prop `inline?: { rows: Map<number, ReactNode>; onPlus: (rows: number[]) => void }`：有給時，滑過可留言的列（`anchorOf` 非 null）行號左邊顯示「＋」（照小樣 A）；點「＋」時若目前有選取列且包含這列，傳整個選取，否則只傳這一列；`rows` 中的節點插在該列下方（縮排同小樣 `.inl`）。沒給 `inline` 時 DiffView 行為完全不變（現有逐行暫存不受影響）。PR 差異（沒有 `ops`）在有 `inline` 時也要能拖曳／上檔鍵選取。
  - `LineThread({ thread, onReply, onToggle, busy })`：小樣 A 的留言串卡片（頭像、名字、時間、Markdown 內文、「進行中／已解決」可點標籤、「回覆…」展開文字框）。
  - `LineCompose({ label, onSubmit, onCancel, busy })`：新留言框，標題「新留言 · 第 <start>–<end> 行」（單行只寫一個數字），Esc 取消（先於 DiffView 的 Esc 關閉，`stopPropagation`）。

- [ ] **Step 1: 實作元件與 DiffView 的 `inline` prop**（UI 元件，不寫單元測試；邏輯都在 Task 8 的純函式）
- [ ] **Step 2: `pnpm test` 全過、`pnpm tsc --noEmit` 無錯；手動確認工作目錄的逐行暫存仍正常（選行、暫存）**
- [ ] **Step 3: Commit** `逐行留言：留言串元件與差異檢視「＋」`

### Task 10: PR 畫面接線

**Files:**
- Modify: `src/usePullRequests.ts`、`src/components/PrList.tsx`、`src/components/PrDetail.tsx`、`src/components/PrCreate.tsx`、`src/components/Avatar.tsx`、`src/RepoView.tsx`（`onSettings("acct")`）、`src/styles/pr.css`

**Interfaces:**
- Consumes: Task 8 的 `api.*`、`adoMergeState`、`adoReviewLabel`、`placeThreads`、`threadCounts`；Task 9 的 `inline`、`LineThread`、`LineCompose`；Task 3 的 `adoErrText`、`expiryState`。
- 行為：
  - `usePullRequests`：`gh` 改名 `forge`（型別 `ForgeResult`）；`adoNoAccount`／`adoAuth` 也要每次重查（user 可能剛連好）。
  - `PrList`：ADO 時標題旁「Azure DevOps」小標籤、編號 `!n`；`adoNoAccount`／`adoAuth` 顯示白話一行＋「到設定連接」（呼叫 `onSettings("acct")`）；權杖 `soon` 時標題旁黃色小提示「權杖 <N> 天後到期」。錯誤一律經 `adoErrText`。
  - `PrDetail`（ADO）：對話分頁顯示 `threads`（非 system 用 `LineThread`，逐行的加「在 <檔案> 第 <行> 行」並可點跳到檔案分頁；`placeThreads` 放不進目前差異的標「這段程式已變更」；system 用事件列）；一般留言送出走 `prComment`；審查區（非自己的 PR）：「核准」「等作者修改」按鈕＋「更多」選單（核准但有建議、拒絕、取消投票），自己目前的票呈選中；檢查分頁列 `items`；合併區顯示 `items`、`warn`（黃字）、合併方式選單只列 `pr.ado.mergeWays`，合併時帶 `expectHead = pr.ado.sourceCommit`，成功後沿用現有刪遠端分支流程；檔案分頁：清單每檔顯示 `threadCounts` 數字，差異接 `inline`（`rows` 由 `placeThreads` 產生 `LineThread`，正在新增的列放 `LineCompose`），送出呼叫 `prLineComment(path, rangeOf(...))`；「在瀏覽器開啟 ↗」用 `pr.url`；「在本機取出」照舊。GitHub 的畫面不變。
  - `PrCreate`（ADO）：「審查者」欄位，輸入 300ms 去抖動後 `prSearchPeople`，下拉選人，選中以小標籤顯示可移除；送出帶 `reviewers`。
  - `Avatar`：`p.avatar` 以 `ado:` 開頭時用 `api.adoAvatar(url)` 取 data URL（模組層 `Map<string, Promise<string>>` 快取），取不到退回縮寫。

- [ ] **Step 1: 實作上列接線**
- [ ] **Step 2: `pnpm test` 全過、`pnpm tsc --noEmit` 無錯、`pnpm test:rust` 全過**
- [ ] **Step 3: 自己用測試組織走一遍**：`pnpm tauri dev`（用 1440 埠，見 HANDOFF），clone 測試組織的 `web` 儲存庫並開啟 → 看到 Task 4 建的 PR；逐行留言（新檔、舊檔各一）、回覆、切換已解決、核准、合併、刪遠端分支、開新 PR 選自己當審查者；每一步在 Azure DevOps 網頁上確認結果一致（用 `curl` 讀 API 對照）。
- [ ] **Step 4: Commit** `PR 畫面：接上 Azure DevOps`
- [ ] **Step 5: user 檢查點**：請 user 用自己的 Kumiko 打開測試組織的儲存庫，看一個 PR 的檔案分頁、在某一行留言，回報畫面是否和小樣 A 一樣。

### Task 11: 收尾

**Files:**
- Modify: `PLAN.md`（26 標註 Azure DevOps 完成、Bitbucket 待規劃；目前進度加一行）、`HANDOFF.md`（新模組地圖、錯誤代碼、fixture 擷取方式、已知限制）

- [ ] **Step 1: 更新文件**
- [ ] **Step 2: `pnpm test`、`pnpm test:rust` 全過，記下項數**
- [ ] **Step 3: Commit** `交接：Azure DevOps`；合併前請 user 在公司儲存庫試看 PR 清單與留言，確認後 `--no-ff` 合回 main
