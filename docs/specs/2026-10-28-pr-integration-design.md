# PR 整合（GitHub）設計

日期：2026-10-28　小樣：`design/pr.html`

## 目標
在 Kumiko 裡完成 PR 的日常操作，不用開瀏覽器：看清單、看內容與狀態、開新 PR、審查、合併。功能範圍以 GitKraken 為標竿。

## user 決定
- 範圍：看清單、開新 PR、看內容與狀態、合併／審查，全要。
- 補充：本機取出 PR、衝突／落後處理、Markdown 排版、開新 PR 預設內容、自動合併、PR 清單頭像，全要。
- 權限：借用 `gh` 的登入（不做程式內登入）。
- 版面：小樣 A／B／C 全保留，「設定」選單可改（`kumiko.prView`），預設 A。
  - A 右側面板：提交圖留在左邊，PR 詳情在右側（取代提交詳情的位置）。
  - B 主區域整頁：PR 佔滿主區域，左上「← 回提交圖」，合併與審查放右欄。
  - C 大型浮動視窗：蓋在提交圖上，左邊是 PR 清單可直接換；Esc 或點外面關閉。

## 畫面
- **側欄「拉取要求」區**（遠端之後）：標題旁顯示數量與「＋」（開新 PR）。每列：`#編號`、標題、檢查狀態（✓ 通過／✕ 失敗／● 執行中＋通過數）、審查狀態（已核准／要求修改／等你審查）或「草稿」、作者頭像。只列開啟中的 PR，依更新時間排序。
- **提交圖 PR 標記**：PR 的來源分支（同儲存庫）在圖上有分支標籤時，標籤旁加 `#編號 ✓` 小標記，點了開該 PR。
- **PR 詳情**：標題＋編號、狀態（開啟中／草稿）、「作者 想把 head 合併到 base」；四個分頁：
  - 對話：PR 說明、一般留言、審查（含意見）、行內留言（顯示檔案與行號），依時間排；Markdown 排版。
  - 提交：提交清單（頭像、訊息、短雜湊）。
  - 檢查：每項名稱、結果、耗時；「記錄」在瀏覽器開該檢查的網址；有失敗時「重新執行失敗的檢查」。
  - 檔案：檔案清單（+/− 行數），點檔案用現有差異檢視顯示。
- **合併區**（A、C 在詳情底部；B 在右欄）：
  - 白話狀態：可以合併／有檢查失敗／有人要求修改／這是草稿／有衝突／落後目標分支／被保護規則擋住（需要審查等）。
  - 合併按鈕＋方式選單：合併提交（預設）／壓縮成一個提交／重定基底後合併；選過的方式記在 `kumiko.prMergeWay`。只列儲存庫有開的方式。
  - 不能合併時按鈕停用；若儲存庫允許自動合併，改顯示「檢查通過後自動合併」（已開啟則顯示「取消自動合併」）。
  - 草稿：「標成可審查」。
  - 落後：「更新分支」（GitHub 端把 base 合進 head）。
  - 有衝突：「在本機解決」→ 取出 PR 分支、合併 base，有衝突就進現有衝突編輯器；解決並提交後提示推送。
  - 合併成功後提示「要刪除遠端分支嗎？」，只刪遠端分支；接著自動擷取一次。
- **審查區**：文字框＋「留言」；別人的 PR 另有「要求修改」「核准」；自己的 PR 不顯示這兩個（GitHub 不允許）。
- **其他按鈕**：「在本機取出」（`gh pr checkout`，有未提交變更時先確認）、「在 GitHub 開啟 ↗」。
- **開新 PR 表單**（A 在右側面板、B 在主區域、C 在浮動視窗）：
  - 來源分支（預設目前分支）→ 目標分支（預設儲存庫的預設分支），可改。
  - 分支沒推送或落後遠端時，黃字提醒「建立時會先推送」。
  - 標題：只有一個提交時用它的訊息，否則用分支名稱轉成可讀文字。
  - 說明：儲存庫有 `.github/pull_request_template.md`（或根目錄、`docs/` 下同名檔，不分大小寫）時帶入。
  - 「建成草稿」勾選框；「會包含的提交」在本機算（base..head）。
  - 按「推送並建立 PR」：需要就先推送（現有推送，自動 `-u`），再建立；完成後開啟新 PR 的詳情。
- **沒裝 gh／沒登入**：「拉取要求」區顯示一行說明與要執行的指令（`brew install gh`／`winget install GitHub.cli`、`gh auth login`），其他功能照常。
- **origin 不是 GitHub**：整區藏起來。

## 架構

### 後端（Rust）
- `src-tauri/src/gh.rs`：呼叫 `gh`，比照 `git.rs`（同樣的 `cfg(windows)` 隱藏主控台視窗、`GH_PROMPT_DISABLED=1`、`NO_COLOR=1`），非零結束碼回傳 stderr。找不到執行檔回傳固定錯誤 `GH_MISSING`；`gh auth status` 失敗回傳 `GH_AUTH`。
- `src-tauri/src/github.rs`：純函式，可單獨測試：
  - `parse_remote(url) -> Option<(host, owner, name)>`：支援 https、ssh（`git@host:o/r.git`）、`ssh://`，去掉 `.git`。
  - GraphQL 查詢字串與回應解析成結構（`PrSummary`、`PrDetail`、`Check`、`TimelineItem`、`PrFile`）。
  - 組寫入指令的參數（create／merge／review／comment／ready／checkout／update-branch／rerun）。
- `src-tauri/src/commands.rs` 新增指令（在 `lib.rs` 註冊）：
  - `gh_repo(repo)`：從 origin 判斷 GitHub 儲存庫；回傳 `{host, owner, name, defaultBranch, mergeWays, autoMerge, viewer}` 或「不是 GitHub」或錯誤代碼。
  - `pr_list(repo)`：一次 GraphQL 取開啟中 PR（上限 50）：編號、標題、作者（登入名、頭像網址）、head／base 分支名與 head 所屬儲存庫、草稿、更新時間、`reviewDecision`、檢查彙總（`statusCheckRollup`）、`mergeable`、`mergeStateStatus`、自動合併是否開啟。
  - `pr_detail(repo, number)`：說明、留言、審查、審查串行內留言、提交、各項檢查（名稱、結論、耗時、網址、所屬工作流程執行 id）。
  - `pr_files(repo, number)`：`gh api repos/o/r/pulls/N/files --paginate`，回傳每檔的狀態、行數與 patch（前端用 `parseDiff` 解析；patch 缺少時標示「檔案太大，請在 GitHub 看」）。
  - `pr_create(repo, head, base, title, body, draft)` → 新 PR 編號。
  - `pr_merge(repo, number, way, auto)`、`pr_disable_auto(repo, number)`。
  - `pr_review(repo, number, kind, body)`（approve／request-changes／comment）、`pr_comment(repo, number, body)`、`pr_ready(repo, number)`。
  - `pr_update_branch(repo, number)`、`pr_rerun_failed(repo, runIds)`、`pr_checkout(repo, number)`。
  - `pr_delete_remote_branch(repo, branch)`：`gh api -X DELETE repos/o/r/git/refs/heads/<branch>`。
  - `pr_template(repo)`、`pr_commits_local(repo, base, head)`（git2 算 base..head）。
- 所有 gh 呼叫都帶 `-R host/owner/name`（或 `gh api` 帶 `--hostname`），不依賴 gh 自己猜遠端。

### 前端
- `src/pr.ts`（純邏輯，vitest）：
  - `checkSummary(rollup)` → ok／bad／run／none 與「通過數/總數」。
  - `reviewLabel(decision, isMine, requestedMe)`、`mergeBlock(pr)` → 白話原因與可用動作（合併／自動合併／更新分支／在本機解決／標成可審查）。
  - `prByBranch(prs, owner)`：同儲存庫 PR 的 head 分支 → PR，給提交圖標記用。
  - `defaultTitle(commits, branch)`、`loadPrView`／`savePrView`、`loadMergeWay`／`saveMergeWay`。
  - `timeline(detail)`：合併並排序留言、審查、行內留言。
- `src/usePullRequests.ts`：每個 `RepoView` 一份；管 `gh_repo` 結果、清單、目前選的 PR 與詳情快取、更新時機。不塞進 `RepoView.tsx`（已 519 行）。
- 元件：`src/components/PrList.tsx`（側欄區）、`PrDetail.tsx`（四分頁＋合併區＋審查區，接收 `layout` 決定合併區位置）、`PrCreate.tsx`、`PrFrame.tsx`（依 A／B／C 把詳情或表單放到右側面板、主區域或浮動視窗）、`Markdown.tsx`；樣式 `src/styles/pr.css`。
- Markdown：`marked` 轉 HTML，`DOMPurify` 過濾；連結一律用 opener 在瀏覽器開，不在程式內導覽。圖片照原網址載入。
- 頭像：用 API 回傳的 `avatarUrl`（加 `?s=40`），載入失敗退回姓名縮寫。

### 更新時機
- 打開分頁時、擷取／拉取／推送後、任何 PR 操作後立刻更新清單（與目前詳情）。
- 定時：只在 `active` 分頁、距上次更新至少 60 秒才查；視窗取得焦點時也查（同樣受 60 秒限制）。
- 查詢失敗不清掉舊資料，側欄標題旁顯示小警示，滑過看錯誤。

### 錯誤處理
- `GH_MISSING`／`GH_AUTH`：側欄區顯示安裝或登入說明，不跳提示框。
- 寫入失敗：用現有 toast 顯示 gh 的錯誤訊息；按鈕在執行中停用並顯示進行中。
- 取出 PR／在本機解決前若有未提交變更：確認窗說明會失敗或需要先存入暫存區，提供「存入暫存區後繼續」。

## 測試
- 後端（`pnpm test:rust`）：`parse_remote` 各種網址；把真實 gh 回應存成 `src-tauri/tests/fixtures/*.json`，測解析（含檢查彙總各種狀態、fork PR、缺 patch 的檔案）；寫入指令的參數組合；`pr_template` 與 `pr_commits_local` 在暫存目錄建真儲存庫測。不連 GitHub。
- 前端（`pnpm test`）：`src/pr.test.ts` 測上面所有純函式。
- 手動：用 `Zuexx/kumiko` 開一個測試 PR，跑完建立→審查留言→檢查→合併→刪遠端分支；觀感截圖給 user 確認三種版面。

## 不做（這次）
已關閉／已合併的 PR、在差異上新增行內留言、編輯 PR 標題／審查者／標籤、程式內登入、GitLab 等其他平台、提交圖的提交者頭像。
