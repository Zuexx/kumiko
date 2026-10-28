# Kumiko 交接（2026-10-28）

先讀 PLAN.md（原則、開發規則、進度），再讀這份。

## 現況
- main 最新：PR 整合已合併（10/28 用 Kumiko 自己開 PR #1、在 Kumiko 裡合併，開新 PR、推送、合併都實測過）。
- 測試：前端 vitest 158 項、後端 Rust 120 項全過。
- 已完成並經 user 確認：歡迎頁、拿掉水墨線條、分支聚焦修正（非聚焦分支的線不再亮）、逐行暫存、衝突編輯器（含取消解決）、拖放合併。

## PR 整合（10/28 完成）
- 透過 gh：後端 `src-tauri/src/gh.rs`（找執行檔，PATH 沒有時補 `/opt/homebrew/bin`、`/usr/local/bin`；「沒裝」「沒登入」轉成 `GH_MISSING`／`GH_AUTH`）、`github.rs`（純函式：`parse_remote`、GraphQL 查詢與解析、寫入參數）、`pr.rs`（指令）。測試 `pr_tests.rs` 用假的 gh 腳本記錄參數與 stdin，fixture 在 `src-tauri/tests/fixtures/`。
- 讀取：`gh api graphql`；檔案差異 `gh api …/pulls/N/files --paginate --jq '.[]'`。寫入：`gh pr create／merge／review／comment／ready／update-branch／checkout`、`gh run rerun --failed`。長文字一律 stdin（`--body-file -`）。
- 合併後刪分支只刪遠端（沿用 `delete_remote_branch`），不要用 `gh pr merge --delete-branch`（會刪本機分支並切換）。
- 前端：純邏輯 `src/pr.ts`（`mergeState` 以 GitHub 的 mergeStateStatus 為準）；`src/usePullRequests.ts` 每個分頁一份，定時更新至少隔 60 秒、只在目前分頁；元件 `PrList`、`PrDetail`、`PrCreate`、`PrFrame`、`Avatar`；Markdown `src/markdown.ts`（marked＋DOMPurify，連結用 opener 開瀏覽器）。
- 版面 A／B／C（`kumiko.prView`），合併方式記在 `kumiko.prMergeWay`。
- 開新 PR 後清單還沒包含新編號時，`justCreated` 讓詳情先不關（RepoView）。
- 「在本機解決」＝ `gh pr checkout` 後把 `origin/<base>` 合併進來，有衝突就進衝突編輯器，解決後要自己推送。

## 多儲存庫分頁（10/28 完成）
- 分頁位置三種：A 頂部分頁列、B 工具列內、C 側欄上方清單（預設），「設定」→「儲存庫分頁的位置」可改（`kumiko.tabView`）。
- 純邏輯 `src/tabs.ts`（開啟、關閉、移動、切換、快捷鍵判斷、存讀 `kumiko.tabs`／`kumiko.activeTab`），測試 `src/tabs.test.ts`。同一個儲存庫（大小寫、結尾斜線不同也算）只開一個分頁。
- `src/App.tsx` 只剩外殼：全域設定、分頁狀態、快捷鍵。每個分頁一個 `src/RepoView.tsx`（原本 App 的儲存庫畫面），點開過的才建立，切走後用 `visibility: hidden` 藏起來、狀態保留。
- `active` 參數管住藏起來的分頁：鍵盤（Esc 等）、拖放合併、確認窗的點外面關閉、定時重新整理都只在目前分頁作用；藏起來的分頁另外設 `inert`（`pageAttrs`），焦點不會留在裡面。新增視窗層級的監聽時記得也要看 `active`。
- 分頁列元件 `src/components/RepoTabs.tsx`（含拖曳排序、`TabFrame`）；樣式 `src/styles/tabs.css`。
- 快捷鍵：⌘T／Ctrl+T 新分頁、⌘W／Ctrl+W 關分頁（最後一個會留一個空白分頁）、⌘O／Ctrl+O 開啟、⌘1–9／Ctrl+1–9 跳分頁、Ctrl+Tab 切換。
- 儲存庫資料夾不見了：該分頁顯示「找不到這個儲存庫」，可移除分頁或重試。

## 拖放合併（10/28 完成，user 確認）
- 來源：提交圖上的分支標籤、側欄的本機或遠端分支（`data-branch`）；目標只能是別的本機分支（`data-drop`，`canDrop` 判斷）。拖曳用 pointer 事件（`src/components/useBranchDrag.tsx`，移動 5px 才開始；放開後吃掉一次 click，避免變成點選）。
- 後端：`merge_preview`（kind：merge／ff／included，加上兩邊獨有提交數、要不要切換、有沒有已追蹤的未提交變更）；`merge(source, target, no_ff, stash)`：要切換且有變更時先 `stash push -m AUTO_STASH_MSG`，再切換、合併；失敗時取回暫存；衝突時停在合併中、不取回。
- 衝突時自動選「進行中的變更」並開第一個衝突檔；橫幅提醒變更在暫存區；按完成合併或中止後 `offerPop()` 會找含 `AUTO_STASH_MSG` 的暫存，問要不要取出。
- 純邏輯與說明文字 `src/merge.ts`（`mergeCopy`）；示意圖 `src/components/MergeDiagram.tsx`；確認窗 `src/components/MergeConfirm.tsx`（A／B／C）；樣式 `src/styles/merge.css`。
- Mac WebView 的 `user-select` 要加 `-webkit-` 前綴，不然拖曳時會反白文字。
- 練習倉庫：scratchpad 的 `合併練習工具/重來.sh` 可重建（快轉、一般、已包含、衝突、遠端各一條分支）；暫存目錄可能被清掉。

## 衝突編輯器（10/26 完成，user 確認）
- 版面：C 三欄並排（預設）、A 三窗格、B 單欄卡片，在編輯器標題列切換；工具列「設定」選單可改預設（`kumiko.conflictView`）。
- 純邏輯 `src/conflict.ts`（解析衝突標記含 diff3、保留 CRLF、逐行／整塊選擇、手動編輯）；畫面 `src/components/ConflictEditor.tsx`；樣式 `src/styles/conflict.css`；兩邊顏色 `--ours`／`--theirs` 在 themes.css。
- 後端：`conflict_file`、`resolve_conflict`、`resolve_side`（選刪除的那邊就 git rm）、`abort_operation`、`continue_operation`（合併用預設訊息；rebase 等不開編輯器）。
- 取消解決：狀態多回傳 `resolved`（`git ls-files --resolve-undo` 扣掉仍在衝突的），已暫存與未暫存區這些檔案滑過去有橘色「取消解決」按鈕，後端 `unresolve` 用 `update-index --unresolve` ＋ `checkout -m`（刪除衝突改放回存在的那邊）。
- 合併中的安全措施：不帶路徑的 `git reset` 會結束合併，所以操作中「全部取消」改成只重設已暫存的路徑；「全部暫存」跳過衝突檔（`add -A` 的 exclude 管不到衝突檔，改用 `--pathspec-from-file`）；提交前用 `diff --cached --check` 擋衝突標記，前端可選「仍要提交」。
- 右側「正在合併」橫幅有中止／完成合併（繼續 rebase）按鈕；解決一個檔案後自動開下一個衝突檔。
- 試驗儲存庫：`C:\Users\Zuexx\AppData\Local\Temp\claude\D--Labs-agent-projects\f4008d30-3e25-44ba-99c5-51af5ed7ef46\scratchpad\衝突試驗`（停在合併衝突，含一個刪除／修改衝突）。
- 截圖自查做法：在 worktree 暫放 harness.html＋harness.tsx 以假資料渲染元件，`npx vite --port 1430`，用 Edge headless `--screenshot`；用完刪掉不提交。

## 進行中：★ 7 復原上一步（10/28 設計中，尚未寫程式）
- 已定（user 同意）：
  - 範圍＝兩者合併：Kumiko 自己的操作事前記一筆（說明精準、捨棄前備份檔案可救回）＋ git 移動紀錄（HEAD reflog）裡 Kumiko 外的操作（終端機或 Claude 下的提交、切換、重設、合併）也列出、可退回，標「Kumiko 外」。user 特別在意終端機這塊（他常用終端機／Claude 操作 git）。
  - 功能：復原＋重做＋歷史清單（點某一步＝依序退回它之後的全部，先列出會退哪幾步）。
  - 可復原：提交／修改上一筆（reset --soft，變更留已暫存）、合併／拉取（退回，保留未提交變更，衝突就擋）、切換分支、建立／刪除分支、刪除遠端分支（推回去，先確認）、捨棄（從備份放回）、暫存區存入／取出。不列入：暫存／取消暫存、推送、擷取、PR、衝突解決過程。
  - 只能從最新往回退；紀錄存在各儲存庫 `.git` 內、保留 50 步；復原後做新操作就清掉重做紀錄。
  - 已推送的提交：跳窗讓 user 選「新增反轉提交（建議）」或「只在本機退回（之後要強制推送）」，每個選項配 GitHub／本機小圖，說明要白話清楚。
- 小樣 `design/undo.html`（網址可加 `#s=A&open=1`、`#dlg=pushed`、`#dlg=back`）：歷史清單位置 A 工具列下拉、B 側欄區塊、C 右側面板（可展開細節）。**還沒給 user 看**，下一步請 user 開來選版面；小圖「只在本機退回」的「C 拿掉」標籤位置略偏，可再修。
- 之後：寫設計文件 `docs/superpowers/specs/2026-10-28-undo-design.md` → user 看過 → writing-plans → 切 `feat/undo` 實作（TDD）。

## 下一步
- 先把上面的復原做完。
- PR 詳情的 B、C 版面還沒請 user 實際看過；有空可在「設定 → PR 詳情的位置」切換看看。
- 之後從 PLAN 待辦清單挑：★ 9–11 提交右鍵選單（揀選、反轉、重設）；反轉可和復原的「新增反轉提交」共用。
- rebase 類 user 很少用、不太懂概念，延後；做的話接在確認窗已預留、目前停用的「重定基底」分頁，用圖解說明結果。

## 程式地圖（重點檔案）
- `src-tauri/src/commands.rs`：所有後端指令；讀取走 git2，寫入走 git CLI。新指令要在 `lib.rs` 註冊。
- `src-tauri/src/commands_tests.rs`：後端測試，在暫存目錄建真的儲存庫。輔助函式 `Tmp`、`sh`、`init_repo`、`write`、`run`、`commit_file`、`head`、`with_remote`、`clone_of`。`isolate_git_config()` 隔離使用者的全域 git 設定。
- `src/api.ts`：前端呼叫後端的包裝。
- `src/graph.ts`：提交圖車道配置、`focusBranch`（聚焦集合，含已合併分支找合併點）、`edgeLit`。
- `src/patch.ts`：逐行暫存的部分修補產生器 `buildPatch`；`patch.test.ts` 用真的 git apply 驗證。
- `src/diff.ts`、`src/filetree.ts`、`src/wip.ts`、`src/refs.ts`：從元件抽出的純邏輯，各有測試。
- `src/components/DiffView.tsx`：差異檢視＋選行（點行號、拖曳、按住上檔鍵延伸、Esc 先清選取再關閉）。
- `src/App.tsx`：外殼（全域設定、分頁、快捷鍵）。
- `src/tabs.ts`：分頁純邏輯；`src/components/RepoTabs.tsx`：分頁列三種版面。
- `src/RepoView.tsx`：單一儲存庫的畫面與狀態；`applyLines` 處理逐行暫存／取消暫存／捨棄（新檔先 `intent_to_add`）。

## 在 Mac 接手
- 遠端：`git clone git@github.com:Zuexx/kumiko.git`（私有；Windows 本機在 `D:\Labs\agent-projects\kumiko`）。
- 需要：Xcode 命令列工具（`xcode-select --install`）、Rust（rustup）、Node 22 以上（Windows 這邊用 25）、pnpm。
- `pnpm install` → `pnpm tauri dev` 啟動；`pnpm test` 前端測試；`pnpm test:rust` 後端測試。
- 兩台電腦都會改的話，開工前先拉取，收工前推送，避免分岔。
- 同時開兩份 Kumiko（user 的佔 1420）：`pnpm tauri dev --config '{"build":{"devUrl":"http://localhost:1440","beforeDevCommand":"pnpm vite --port 1440 --strictPort"}}'`。
- 10/28 Mac 已跑通（Rust 1.99.1、Node 24）：前端 95、後端 77 項全過，`pnpm tauri dev` 正常，user 確認畫面無誤。`src-tauri/src/git.rs` 的 `cfg(windows)` 隱藏視窗設定不影響 Mac。
- Mac 位置：`~/Documents/labs/ai-projects/kumiko`。

## 已知坑
- Mac 為了讓 ⌘W 只關分頁，`src-tauri/src/lib.rs` 的 `mac_menu` 自訂了選單，拿掉了「關閉視窗」；要關視窗用 ⌘Q 或紅色按鈕。
- 終端機跑 `pnpm tauri dev` 找不到 cargo：先 `export PATH="$HOME/.cargo/bin:$PATH"`。
- 回覆 user 一律繁體中文，術語也盡量中文（user 已多次抱怨）。
- 切換分支後 Vite 會送舊模組或舊樣式，畫面空白或跑版：`find src -type f \( -name "*.ts" -o -name "*.tsx" -o -name "*.css" \) -exec touch {} +`。
- 改支線時用 git worktree，不要切 user 工作目錄的分支（user 一直開著視窗看）。
- user 自己開著 Kumiko（佔 1420 埠、沒開除錯埠），我這邊無法另開一份截圖；需要看畫面就請 user 截圖。
- Python heredoc 寫中文會因 Windows 編碼亂掉：中文內容用 Edit 工具。
- macOS 暫存目錄 `/var` 是 `/private/var` 的捷徑，git 回傳解析後的路徑；測試比對路徑要用 `sameish`（會先解析捷徑），不要直接比字串。
- git apply 測試要加 `-c core.autocrlf=false`。
- 逐行操作只對「進行中的變更」有效，歷史提交的差異沒有按鈕（user 曾誤會）。
- 試驗用儲存庫（有未提交變更）：`C:\Users\Zuexx\AppData\Local\Temp\claude\D--Labs-agent-projects\7378c741-9306-4ca1-8c20-278eecf5bdcc\scratchpad\逐行暫存試驗`（暫存目錄，可能被清掉，需要時重建）。
