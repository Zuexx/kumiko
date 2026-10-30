# PR 不靠 gh 設計

日期：2026-10-30　計畫待辦：26（GitHub 部分的後半）　前一段：`2026-10-29-github-accounts-design.md`

## 為什麼
GitHub 的 PR 功能目前全部透過 gh 指令（`src-tauri/src/gh.rs`、`github.rs`、`pr.rs`）。不是每個人都會裝 gh，沒裝的人 PR 頁只會看到「需要 GitHub CLI」。上一段已經做好 Kumiko 自己的 GitHub 帳號（登入、權杖、HTTP），這次讓 PR 功能改用 Kumiko 帳號的權杖直接呼叫 GitHub，gh 只當沒有帳號時的備用。

## 目標
- 有 Kumiko GitHub 帳號時，PR 的全部功能都不需要 gh。
- 功能和現在完全一樣：清單、詳情、檔案差異、開新 PR（含先推送）、審查（核准／要求修改／留言）、留言、合併（三種方式、自動合併、取消自動合併）、草稿轉正式、更新分支、取出到本機（含「在本機解決」）、重跑失敗的檢查。
- 用哪個身分操作 PR，和推送／拉取用的一樣：Kumiko 的「目前帳號」。

## 不做
- 新功能（逐行留言、回覆討論串等 GitHub 版本）：另外再說。
- GitHub Enterprise：Kumiko 帳號只支援 github.com，Enterprise 照舊走 gh。
- 依儲存庫自動換帳號。
- 畫面改版：只改「沒有帳號」時的提示文字。

## 反目標
- 用錯身分操作 PR。Kumiko 帳號失效時**不可以**偷偷改用 gh（gh 登入的帳號不一定是 user 想用的）。
- 權杖出現在參數、網址、錯誤訊息、記錄或前端狀態（沿用上一段的規則）。
- 改完後有 gh 的人反而變差：現有行為、錯誤處理、測試都要保留。

## user 決定
- 保留 gh 當備用；沒裝 gh 的人用 API。
- Kumiko 帳號失效時，PR 頁停下來請 user 重新登入，不改用 gh。
- ssh 遠端的 github.com 儲存庫也用 Kumiko 帳號，和其他儲存庫一樣。

## 走哪一條路（決定規則）
對一個 GitHub 儲存庫（`parse_remote` 認得的遠端）：

1. 遠端主機是 `github.com`，而且 Kumiko 有「目前帳號」（`gh_accounts::active_cred` 回 `Ok(Some)`）→ **API**。
2. 有目前帳號但拿不到權杖（`active_cred` 回 Err），或 API 回 401 → **請重新登入**，不走 gh。401 時照上一段的做法 `mark_invalid`；成功的呼叫 `mark_valid`。
3. Kumiko 沒有任何 GitHub 帳號（`Ok(None)`），或主機不是 github.com → **gh**，和現在一模一樣（含 `missing`／`auth` 狀態）。

遠端是 ssh（`git@github.com:…`、`ssh://…github.com/…`）也算 github.com，一樣走 API（user 決定）。這種儲存庫的推送／拉取用 user 的 ssh 金鑰，可能和 Kumiko 帳號不是同一個 GitHub 使用者；現在透過 gh 也是這樣，所以不另外處理。開新 PR 前的 `git push`、取出時的 `git fetch` 照舊用 ssh。

「沿用 gh 的帳號」也算 Kumiko 帳號，走 API（權杖向 gh 拿，但請求由 Kumiko 自己發）。

路線在每次呼叫時判斷（同 `forge()` 現在的做法），不快取：user 在設定頁登入、登出、切換帳號後，下一次呼叫就生效。

## 前端看到的狀態
`forge_repo` 的結果多兩種，其他照舊：
- `ok`：不變，GitHub 走 API 或 gh 對前端都一樣。
- `ghNoAccount`：沒有 Kumiko 帳號，**也**沒有 gh（gh 回 `GH_MISSING`）。PR 清單提示改成「登入 GitHub 才能看 PR」＋「到設定」按鈕（取代原本叫人裝 gh 的文字）。
- `ghAuth { login }`：有 Kumiko 帳號但失效／拿不到權杖。提示「GitHub 帳號 ○○ 已失效，請重新登入」＋「到設定」。文字沿用 `src/accounts.ts` 現有的白話（`GH_AUTH_EXPIRED`、`GH_TOKEN_UNAVAILABLE`）。
- 原本的 `missing` 只留給「主機不是 github.com（Enterprise）又沒裝 gh」：這時 Kumiko 帳號幫不上忙，照舊提示安裝 gh（我的判斷）。github.com 的儲存庫沒帳號又沒 gh 一律回 `ghNoAccount`；`auth`（gh 沒登入）保留，但文字前面加一個「登入 GitHub」的選項，讓沒用 gh 的人知道可以在 Kumiko 裡登入。

PR 詳情、寫入動作在途中遇到失效（401／拿不到權杖），錯誤碼用現有的 `GH_AUTH_EXPIRED`／`GH_TOKEN_UNAVAILABLE:<login>`，前端顯示既有的白話並附「到設定」。

## 各功能怎麼對應（API 這條路）
讀取沿用現在的 GraphQL 查詢與解析函式（`REPO_Q`、`list_query`、`detail_query`、`parse_repo`、`parse_list`、`parse_detail`），只是改成 Kumiko 自己 POST 到 `https://api.github.com/graphql`，不經 gh。這樣畫面資料保證和現在一樣。

| 功能 | gh（現在，保留當備用） | API |
|---|---|---|
| 儲存庫資訊、清單、詳情 | `gh api graphql` | POST `/graphql`，同一組查詢 |
| 檔案差異 | `gh api …/pulls/N/files --paginate` | GET `/repos/{o}/{r}/pulls/{n}/files`，照 Link 標頭分頁（`parse_next`） |
| 開新 PR | `gh pr create` | 需要時先 `git push -u`（同 ADO 做法），再 POST `/repos/{o}/{r}/pulls`（draft 參數） |
| 合併 | `gh pr merge --merge/--squash/--rebase` | PUT `/pulls/{n}/merge`，`merge_method`；有 `expect_head` 就帶 `sha`，PR 已更新時回 409 → 白話「PR 已更新，請重新整理」 |
| 自動合併／取消 | `gh pr merge --auto`／`--disable-auto` | GraphQL `enablePullRequestAutoMerge`／`disablePullRequestAutoMerge`（需要 PR 的 node id） |
| 審查 | `gh pr review` | POST `/pulls/{n}/reviews`，event＝APPROVE／REQUEST_CHANGES／COMMENT |
| 留言 | `gh pr comment` | POST `/issues/{n}/comments` |
| 草稿轉正式 | `gh pr ready` | GraphQL `markPullRequestReadyForReview` |
| 更新分支 | `gh pr update-branch` | PUT `/pulls/{n}/update-branch` |
| 取出到本機 | `gh pr checkout` | 用 git（見下） |
| 重跑失敗的檢查 | `gh run rerun --failed` | POST `/actions/runs/{id}/rerun-failed-jobs`，同一個 run 只打一次（同現在的去重） |

### 取出到本機（API 這條路）
gh 不在時不能用 `gh pr checkout`，改用 git，透過 `run_env_with` 走目前帳號的憑證：
- 同一個儲存庫的 PR（head 和 base 同 repo）：`git fetch <remote> <headRef>`，本機有同名分支就切過去並快轉（分岔則回錯誤、不動工作目錄——**先檢查再切換**，避免 ADO 那邊「先切過去才回錯誤」的已知問題），沒有就建立並追蹤 `<remote>/<headRef>`。
- fork 來的 PR：`git fetch <remote> pull/<n>/head`，建立本機分支（名稱由實作決定，避免和既有分支相撞），不設上游。前端用 PR 資料已有的 `crossRepo` 判斷是不是 fork，取出成功後提示（`pr_checkout` 的回傳不變；gh 路線也一樣顯示，兩條路行為一致——我的判斷）。提示文字「這是 fork 的 PR，推送要推到對方的儲存庫，Kumiko 目前不支援」。和 ADO 現在「fork 不支援」相比這是放寬，可接受。
- 分支名稱、sha 照 ADO 的做法先驗證（`valid_ref`、`valid_sha`）。
- 「在本機解決」流程不變：取出後合併 `origin/<base>`，有衝突進衝突編輯器。

## HTTP 層
- `github_http.rs` 的 `GhHttp` 目前只有 GET 與表單 POST，需要加上帶權杖的 JSON 請求（POST／PUT，必要時 DELETE），讓 GraphQL 與 REST 寫入共用。
- 錯誤碼：401 → `GH_AUTH_EXPIRED`；網路 → `GH_NET`；其他狀態用 GitHub 回的 `message`（沿用 `server_message`）。GraphQL 回 200 但有 `errors` 時，取第一個 message 當錯誤。
- 權限不足（403／404，例如權杖沒有 `workflow` 或對方組織沒授權 OAuth App）：用白話「這個帳號沒有權限，可能要到 GitHub 授權 Kumiko 存取這個組織」。確切的判斷交給實作，但要有測試。

## 程式結構（建議，實作可調整）
- 新模組（例如 `gh_pr.rs`）放 API 這條路，形狀仿 `ado_pr.rs`：每個功能一個 `*_with(http, token, id, …)`，方便用假的 `GhHttp` 測試。
- `pr.rs` 的分流從「ADO 或 gh」變成「ADO、GitHub API、gh」三條。現在的 `ado_write` 包裝可一般化，避免每個指令再寫一次三分支。
- `gh.rs`、`github.rs` 的 gh 參數函式保留（備用路線）。

## 測試
- 照開發規則 TDD。
- 後端：用假的 `GhHttp` 記錄每個請求（方法、網址、JSON 內容）並回傳 fixture；每個功能至少一個成功、一個 401、一個伺服器錯誤。fixture 放 `src-tauri/tests/fixtures/github/`；GraphQL 的回應可沿用現有 fixture。
- 路線判斷：沒帳號＋有 gh → gh；沒帳號＋沒 gh → `ghNoAccount`；有帳號 → API（不呼叫 gh）；有帳號但權杖拿不到 → `ghAuth`（不呼叫 gh）；Enterprise 主機 → gh。
- 取出到本機用真的儲存庫（`commands_tests.rs` 的輔助函式），含同 repo、fork、本機分支已分岔。
- 現有 `pr_tests.rs`（假的 gh 腳本）全部保留並通過。
- 前端：`ghNoAccount`、`ghAuth` 的提示文字與「到設定」按鈕。

## 實測（請 user）
- 用 Kumiko 帳號在自己的儲存庫看 PR 清單與詳情、留一則留言。
- 在 Kumiko 裡登出所有 GitHub 帳號 → PR 頁照舊透過 gh 運作。
- 寫入實測只在 user 指定的測試儲存庫做。

## 交給實作決定
- 新模組名稱與檔案切法、分流包裝的寫法。
- fork PR 的本機分支命名。
- 403／404 的細部對應與白話措辭（要符合「術語盡量中文」）。
- GraphQL 自動合併需要的 node id 從哪裡拿（詳情查詢加欄位，或另查一次）。
