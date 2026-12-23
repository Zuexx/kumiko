# Kumiko

自用 Git 圖形工具，目標是 GitKraken 的觀感，取代漲價後的 GitKraken。

## 開發規則
共用的流程與規則（最高原則、grill-me → pstack、TDD、worktree、PR、實測、不寫註解）見 Home（`../`）的 `docs/workflow.md` 和 `docs/coding-standards.md`。skills 在 Home 的 `.claude/skills/`，session 從 Home 開。這裡只寫本專案專屬的：
- 測試：後端 `pnpm test:rust`（src-tauri/src/commands_tests.rs，在暫存目錄建真的 git 儲存庫）；前端純邏輯 `pnpm test`（vitest，`*.test.ts`）
- 實測：`pnpm e2e:browser`（Mac、Windows、CI：瀏覽器＋bridge 跑真的後端，見 `docs/e2e.md`）；真 app 的 `pnpm e2e` 只能在 Windows 跑
- 發版：`pnpm release [beta|patch|minor|major|X.Y.Z-beta.N]`（省略＝beta 加一），一定先問 user。流程：檢查 → 跑測試 → 在 `release/vX` 分支改版號、提交 → 開 PR、等 CI 全過、合併 → 在合併後的提交打 tag、只推 tag（main 有分支保護，不能直接推；推 tag 會觸發雲端打包）
- grill-me 額外分支：權杖失效、衝突中、空儲存庫、大儲存庫；git 狀態絕對不能被弄壞
- 拷問改動：動到 git 操作或復原邏輯的改動，一律開獨立審查 session

## 技術路線
- Tauri 2（Rust 後端）＋ React + TypeScript 前端
- Git 操作：讀取走 gix/git2（快），寫入走 git CLI（行為與使用者熟悉的一致）
- 參考：GitHub Desktop（MIT），原始碼在 `../_ref/desktop`，只參考架構與流程，不搬 Electron 專屬部分

## 核心畫面
1. 提交圖：分支切點要一眼看懂（色彩車道、分支標籤連線、點分支高亮獨有提交＋標分岔點）
2. 變更檔案樹：未暫存／已暫存，路徑與樹狀切換
3. 側欄：本機、遠端、標籤、暫存

## 功能範圍（user 全部都用）
拖放合併／rebase、互動式 rebase、衝突編輯器、逐行暫存、stash 管理、pull request 整合、多儲存庫分頁

## 目前進度
- design/mockup.html：五種視覺方案，資料取自 GitHub Desktop 真實歷史（網址可加 `#theme=D&focus=分支名&sel=列號`）
- 10/26 user 選 B 石墨極簡；另要求看水墨（D）與 Lofi（E）；再要求水墨深色版＋提交人頭像 → 加 F 墨夜，D/F 節點改頭像（墨筆框、降飽和），待 user 定案
- 頭像：小樣用 design/avatars 的 GitHub 公開頭像；正式版依提交者 email 查 GitHub／Gravatar，查不到顯示姓名縮寫
- 10/26 定案：預設 B，A/C/E 可切換（工具列「主題」）；讀取改用 git2（libgit2），狀態與寫入走 git CLI
- 10/26 v1 完成並實測：提交圖（5000 筆 <1 秒）、分支聚焦＋分岔點、提交詳情與差異、檔案樹、暫存／取消暫存／捨棄、提交（含修改上一筆）、切換分支（含遠端）、建分支、擷取／拉取／推送（無上游自動 -u）、暫存區存入／取出、搜尋、六主題
- 10/26 字型統一：全介面思源黑體 Noto Sans TC，內文中黑 500、粗體 700，差異內容也用思源
- 10/26 水墨改為開關：「主題」選單的「水墨線條」只換 A/B/C 的提交圖線條與節點質感，配色不變（E 不提供）；原 D 水墨、F 墨夜兩套主題已刪（比較圖 design/ink_lines_BAC.png）
- 10/26 user 覺得水墨線條沒用，整個拿掉（開關、濾鏡、kumiko.ink 設定）
- 10/26 補測試、修分支聚焦（含已合併分支）、逐行暫存完成；交接見 HANDOFF.md
- 10/26 衝突編輯器：小樣 design/conflict.html 的三種版面 user 決定全保留，預設 C 三欄並排，「設定」選單可改預設；編輯器內可隨時切換
- 10/28 拖放合併：小樣 design/merge.html，確認方式三種全保留（A 中央對話框預設、B 就地展開、C 側邊面板），「設定」選單可改（`kumiko.mergeView`）；user 用練習倉庫 7 關實測全部正常
- 10/28 多儲存庫分頁：分頁位置三種全保留（A 頂部分頁列、B 工具列內、C 側欄上方清單預設），「設定」選單可改（`kumiko.tabView`）；開過的分頁保留狀態，重開程式恢復分頁
- 10/28 PR 整合：小樣 design/pr.html，三種位置全保留（A 右側面板預設、B 主區域整頁、C 大型浮動視窗），「設定」選單可改（`kumiko.prView`）；透過 gh 讀寫，含開新 PR、審查、合併（記住合併方式）、自動合併、更新分支、在本機解決衝突、取出 PR
- 10/28 復原上一步：小樣 design/undo.html，歷史清單三種位置全保留（A 工具列下拉預設、B 側欄區塊、C 右側面板），「設定」選單可改（`kumiko.undoView`）；Kumiko 內外的操作都能退
- 10/29 提交右鍵選單：小樣 design/commit-actions.html，提交圖右鍵多「複製到目前分支」「新增提交來抵消」「把分支退回／移到這裡」，確認窗沿用拖放合併的三種樣式（`kumiko.mergeView`）；完全丟棄與推送被拒（強制推送）用紅色警告窗；都能用復原退回
- 10/29 設定頁：小樣 design/settings.html，user 選 A 整頁（另有 B 對話框、C 右側抽屜沒做）；工具列「設定」與歡迎頁右上角都能打開，分類：外觀、版面、編輯與確認、帳號（預留給 26）
- 10/29 Azure DevOps：小樣 design/accounts.html（A）、design/line-comments.html（A）；設定頁「帳號」用 PAT 連組織（存鑰匙圈），PR 清單／詳情／開新 PR／審查投票／合併／逐行留言都支援 Azure DevOps；檔案差異在本機用 git 算；user 在測試組織實測逐行留言正常
- 10/29 GitHub 帳號整合：小樣 design/github.html（B1）；設定頁可用 Kumiko 自己登入（device flow）或沿用 gh 的帳號，多個帳號可切換；歡迎頁右欄列出 GitHub／Azure DevOps 的遠端儲存庫，點了下載並開啟；Kumiko 的推送、拉取、擷取用目前帳號的權杖；兩個以上帳號時工具列顯示目前帳號、推送訊息寫出帳號；user 實測登入、下載私有庫、拉取正常
- 10/30 PR 不靠 gh：有 Kumiko GitHub 帳號時 PR 全部功能（清單、詳情、開新、審查、留言、合併、取出、重跑檢查）直接呼叫 GitHub API，不需要 gh；帳號失效時請 user 重新登入、不改用 gh；沒帳號照舊用 gh
- 10/30 標籤與分支（12、13）小樣 design/tags-branches.html：A 中央對話框、B 就地編輯，user 決定兩種都留，設定頁可切換（預設 A，我的決定）
- 10/30 標籤與分支完成，user 實測正常：建立（輕量／附註、建議下一個版號、可順便推送）、刪除（可順便刪遠端）、推送標籤；分支改名（可連遠端一起改，有開著的 PR 時預設只改本機）、設定上游；側欄雲朵斜線標出只在本機的標籤與沒有上游的分支；設定頁「編輯與確認」可切 A 對話框／B 就地；改名能用復原退回
- 10/30 查歷史（14–16）小樣 design/history.html：檔案歷史 A 中央整頁／B 提交圖篩選／C 右欄時間軸、逐行追溯 A 左側註記／B 年代色條／C 行尾淡字、差異 自動／並排／單欄，user 決定全部都留，預設由我決定（歷史 A、追溯 A、差異自動：寬 900px 以上並排；字詞標示開、忽略空白關），設定頁「版面」可切換
- 10/30 user 指定「建立新儲存庫」要做（18 的後半），排在 14–16 之後
- 10/30 建立新儲存庫小樣 design/new-repo.html：A 中央對話框、B 歡迎頁就地展開、C 分步驟，user 決定三種都留，預設 A（我的決定），設定頁「版面」可切換（`kumiko.newRepoView`）
- 10/31 英文 README（README.en.md）；介面語言小樣 design/locale.html，user 選 C：工具列 🌐 切換＋設定頁選項（跟系統／繁體中文／English），前端與後端訊息都有英文
- 11/10 多選刪除分支＋工作樹：小樣 design/branches-worktrees.html，user 選多選 A 側欄（⌘／Ctrl、Shift）＋C 整理分支視窗、工作樹 A 側欄區塊（預設放 .worktrees/）；規格 docs/specs/2026-11-10-branches-worktrees-design.md，user 已確認；做完發 beta.9 實測自動更新；進度：後端＋前端已在 feat/branches-worktrees 完成，單元測試全過，e2e 流程 multi-delete、worktree 已寫但這台 Mac 沒跑過；獨立審查（.decisions/audit-branches-worktrees.md）的 F1/F3/F4 已修並補測試（F2 user 定案不修；刪除失敗保留紅色 toast，因為已逐條列出原因、失敗很少見）；已合回 main，待發 beta.9
- 11/23 語法上色：小樣 design/highlight.html，user 選 A 柔和／B 鮮明／C 極簡三種都留、預設 A，另有關閉（設定頁「外觀」，`kumiko.syntax`）；套用到所有唯讀程式碼畫面；規格 docs/specs/2026-11-23-syntax-highlight-design.md，user 已確認；先做這個、單獨發一版
- 11/24 語法上色：實作完成、獨立審查 3 條（超長行、同步門檻、並排左欄）都修了，已合回 main（本機，尚未推送／發版；e2e 沒在真 app 跑過）
- 11/23 整理提交（互動式 rebase）：小樣 design/organize.html，user 選 A 中央對話框／B 提交圖就地／C 右側面板三種都留、預設 A（`kumiko.organizeView`）；只整理未推送、合併提交之後的；合併／改訊息／調順序／丟掉；autostash；衝突進衝突編輯器；合併訊息預設用最早那筆；規格 docs/specs/2026-11-23-organize-commits-design.md，user 已確認；接在語法上色之後
- 11/24 整理提交：實作計畫 docs/plans/2026-11-24-organize-commits.md（用 git rebase -i＋Kumiko 準備的待辦與訊息，編輯器做法已在 macOS 實測），分支 feat/organize-commits
- 11/24 整理提交完成：獨立審查 3 條發現都修了並補測試（套用時遇到狀態輪詢會壞、`#` 開頭的行被刪、hook 擋下訊息被說成衝突），已合回本機 main（8d0483c，未推送）。vitest 459、Rust 496 全過；e2e 沒在真 app 跑過、Windows 靠 CI
- 12/06 Phase 3 程式清理（計畫在 Home 的 `docs/plans/2026-12-02-phase3-cleanup.md`）：PR ①～④a 已合併（瀏覽器 e2e、lint 規則、TS 註解清理、對話框與小元件的 effect）；#12（欄頭拖曳把手）已合併。PR ④b（#13，檢視元件）已合併。PR ④c（#14，網路元件）已合併。PR ④d（#16，`App.tsx`）已合併；#17 修好 main 上只在 CI 出現的兩個 e2e 失敗；repo 已改成公開。PR ④e（#18，`RepoView.tsx` 的 effect 17／timer 4／exhaustive-deps 13 歸 0，凍結檔清空；新 hook `useRepoPoll`、`useAutoFetch`、`useTabMeta`、`useScrollIntoView`、`useStableCallback`；新流程 background-tab、missing-repo、account-chip，palette、undo-steps、history、pr-create、pr-list-detail、auto-fetch 補檢查）已合併；審查 1 項發現（帳號標籤在 forge 內容不變時不重讀）已修並補進 account-chip 流程。Phase 3 PR ④ 全部完成。Windows 驗收清單貼在 PR #7 留言，等 user
- 12/06 Phase 3 PR ⑤ Rust 註解（792 處／49 檔）照模組切四個：⑤a 其餘小檔（git、worktree、clone、files、new_repo、branch_status、i18n、lib、main）→ ⑤b 復原／歷史／暫存 → ⑤c 指令／整理／動作 → ⑤d 遠端服務（user 12/06 選）。⑤a 完成：凍結數字 792 → 689；`// i18n-ok` 改成 `verbatim!("…")` 巨集；後端整體做法寫進 `docs/backend.md`；補測試：新建儲存庫失敗時收回（兩條）、新增工作樹不會在主儲存庫多出外部步驟。⑤a（#19）已合併；審查 3 項發現都修了：clone 進度依 \r 切行補測試、後端中文檢查不再從第一個 `#[cfg(test)]` 剝到檔尾（抓到「關於 Kumiko」，包 `verbatim!`）、檔案數上限前後端比對。⑤b（#20）已合併；審查 2 項發現已修（改名誤改了英文字串、文件對鎖的說法太寬）。⑤c（#21）已合併；審查 1 項發現已修（`MergeKind`、`LockReason` 的 JSON 值補測試鎖住）。⑤d（#22，遠端服務，22 檔 274 處）已合併；審查發現已修（ADO 原則 na 的對應補測試、「優先用 origin」等四個測試補上能抓到改壞的輸入）。Phase 3 程式清理全部完成：凍結檔都是 0、Rust 凍結檔已刪；剩 Windows 驗收（清單在 PR #7 留言）和要不要發版，等 user。⑤d 內容：凍結檔清空並刪除，Rust 註解全部清完；`docs/backend.md` 加「遠端服務」；ADO 原則與討論串、GitHub 帳號來源、遠端清單的服務與分組改成 enum，各有序列化測試鎖住前端比對的字串；補測試：網路錯誤不帶網址或權杖（ADO、GitHub）、頭像不是圖片當權杖失效、改名檔案舊側留言用原路徑、路徑段只保留 -._~、空路徑段不算 ADO、gh 來源帳號狀態不寫回檔案、push 前擋 `-` 開頭的分支名、gh 合併不帶 --delete-branch，每條都做過改壞檢查
- 12/06 小修（user 12/06 選）：重做時「已暫存內容變了」的中英文訊息原本寫成 stash（中文「暫存區」在本 app 指 stash）；`worktree_add` 拿掉沒有作用的 `untracked`（主儲存庫 HEAD 不會動，現有測試 add_new_branch_adds_no_external_undo_step_to_main_repo 守著）；setTitle 被 ACL 擋已在 6688d0d 修好。Windows 驗收過就發版（user 12/06）；Mac 驗證搬進 tauri-template 放 Phase 4
- 12/07 #25 已合併：CI 新 job `e2e-app` 在 Windows 跑真 app 的 `pnpm e2e`（修 WebView2 的 `--remote-debugging-port` 被 wry 蓋掉、WebDriver harness 和 Playwright 不一致），驗收清單的 #1 改由它守；順帶修兩個 UI bug：歡迎頁方向鍵選取被沒動的滑鼠搶走（改 `onMouseMove`）、`scrollIntoView` 連 overflow:hidden 的外框一起捲（新增 `src/scroll.ts` `revealInScroller`，Home lint `niwa/no-scroll-into-view` 擋住再用）。發 v0.1.0-beta.11（預覽版，user 12/07 定：先發再用它驗 Windows）；PR #7 留言的 #2–#9 等 user 用 beta.11 在 Windows 實測，#7 先裝 beta.10 再更新
- 12/07 Phase 4（規格、計畫在 Home 的 `docs/specs/2026-12-07-phase4-e2e-harness-design.md`、`docs/plans/2026-12-07-phase4-e2e-harness.md`）定案：e2e 等 git 一律用 `ctx.untilGit(probe, { css, text }, why)`，`ui` 必填，要等「這次 git 變化之後才會出現」的畫面；Home lint `niwa/e2e-no-hand-poll` 擋 `e2e/flows/**` 手寫輪詢（`new Promise(setTimeout)`、條件呼叫 `.git(` 又有 `await` 的迴圈、迴圈裡 `await sleep` 等函式結果的，等畫面也算），單獨的 `sleep` 不擋；`wd.ts` 遇到 stale element 不自動重試；harness 之後以 Home 為準 sync 進來（PR ②）。PR ①：19 處等 git 換成 `untilGit`，`avatar` 改 `s.wait`，`stash` 改用 `driver.ts` 的 `sleep`。審查後（#29）：`untilGit` 的 probe 丟錯改報「檢查 git 時出錯」，失敗訊息接上 cause；`organize` 等按鈕數字改用 `poll`。（原本記的「`e2e/` 不在 `tsc` 範圍」不成立：`pnpm build` 一直有跑 `tsc -p e2e`，也開了 `erasableSyntaxOnly`，12/07 實測參數屬性會被擋。）
- 12/07 Phase 4 PR ②：e2e harness 改以 Home 為準。共用的 `driver`、`wd`、`pw`、`browser/shim`、`harness`、`expect`、`run`、`run-browser`、`tauri-config` 和它們的測試，以及 `src-tauri/src/bin/bridge/server.rs`，都由 Home 的 `node lint/sync.ts` 複製進來（有 `@generated` 檔頭，**不要在這裡改**，改 Home 的 `e2e-harness/` 再 sync）。kumiko 自己的部分：`e2e/app.ts`（名稱、localStorage 鍵、`open`／`prefs`）、`bridge/main.rs`（識別碼、`NATIVE_ONLY`、事件、`.gitconfig`）、`fakes.ts`、`repo.ts`、`flows/`。`KUMIKO_CHROMIUM` 改名 `E2E_CHROMIUM`。
- 12/07 範本強化 ①（#33）：cargo-deny（`deny` 必要檢查、`pnpm deny`，webpki 兩個套件的 CDLA-Permissive-2.0 單一例外）和依賴漏洞排程（`audit.yml`）；順便修掉 main 上的漏洞（dompurify 3.5.1、libz-sys、url、cookie、serde_json、minimatch）
- 12/08 範本強化 ③：tauri-plugin-log（開發 debug 到終端機、正式版 info 到系統 log 資料夾，5 MB、留 2 個舊檔；bridge 寫 `<home>/logs`），panic 先寫 log，前端沒接住的錯誤經 `report_frontend_error` 寫進同一個 log；e2e `log-no-token` 守住假權杖（ADO PAT、帶權杖的 clone 網址）不進 log
- 12/08 範本強化 ④（#40）：tauri-specta，121 個指令和 3 個事件的前端型別由 Rust 產生到 `src/ipc/bindings.ts`（`pnpm bindings`，`bindings_are_fresh` 擋過期），刪手寫的 `api.ts`；固定值的欄位改 Rust enum（`RefKind`、`DirState`、`CheckState`、`MergeWay`），u64 欄位以 `number` 匯出、參數用 `ipc::JsNumber`
- 12/08 ④ 遷移前手寫型別比對（`c5294aa:src/ipc/api.ts` 對 `bindings.ts`，用 tsc 逐型別、逐指令比）：找到 0 個實際 bug。120 個指令名稱、參數鍵全同（只有改名的 `new`→`newName`、`private`→`isPrivate`）；49 個指令手寫 `void`、Rust 回 `null`（無害）；`PrSummary.reviewDecision` 手寫成三值聯集、Rust 是 `Option<String>` 原樣轉送 GitHub 的值，GitHub 這個 enum 剛好就這三個值，前端用 `===` 比對，沒對上就不顯示標籤；輸入型別（`WorktreeAdd`、`InitOpts`、`BranchDeletion`）手寫的都能被 Rust 接受。結論：④ 的價值在之後改 Rust 時擋住不一致，不是修了既有錯誤
- 啟動：在本目錄 `pnpm tauri dev`
- 12/16 GitLab：user 決定做（公司自架 GitLab 19.6 CE，只能內網／VPN；user 的 Mac 連不到公司，最後在公司 Windows 筆電驗收）。Bitbucket 永遠不做。規格、計畫、本機 GitLab CE 19.6.4（colima＋Docker）測試環境與 fixture 在 feat/gitlab；分四個 PR 做
- 12/16 GitLab PR ①（抽象整理，行為不變）：帳號 `AccountService` enum、`pr_thread.rs`（`PrThread.id` 改字串）、`ForgeCalls`、前端 `src/prCaps.ts`；`forge(dir, repo)` 延到 ②（① 沒有地方用到 dir）
- 12/16 GitLab PR ②（#49 已合）：`forge(dir, repo)` 讀帳號的主機與其他主機名稱（ADO → GitLab → GitHub）；`gitlab.rs` 網址判斷、`gitlab_http.rs`（`PRIVATE-TOKEN`、`GL_*` 錯誤代碼、分頁只跟同一台主機）；帳號 `gitlab_connect`／`gitlab_set_aliases`、`account_remove` 帶 service；git 認證只給和帳號主機完全相同的 origin（含連接埠、scheme），SSH 不帶，連不上加 VPN 提示；clone 清單 GitLab 分組（略過 `-deletion_scheduled-N`）；`http://localhost`／`127.0.0.1` 可以 clone（只為本機測試 GitLab）。本機 GitLab 實測寫成 `#[ignore]` 測試 `gitlab_local_tests.rs`（`cargo test --lib gitlab_local -- --ignored`，要先起 colima 與容器）。審查（`.decisions/audit-gitlab-2.md`）修兩處：GitLab HTTP 重新導向只跟同一個來源（reqwest 換主機不會拿掉 `PRIVATE-TOKEN`），其他 3xx 回 `GL_NOT_GITLAB`；clone 對話框標題用 `cloneTitle`（GitLab 顯示群組路徑）
- 12/16 GitLab PR ③（#50 已合；審查修兩條：改名檔案的逐行留言一律用 `new_path`、`pr.ts` `filesRefresh` 在 `diff_refs` 算好後重讀檔案）：`gitlab_pr.rs`：forge 回 `gitlab`／`gitlabNoAccount`／`gitlabAuth`／`gitlabUnreachable`；清單每筆讀單一 MR（有 `head_pipeline`、`diff_refs`）＋核准（8 個並行，最多 50 筆）；詳情的討論串轉 `PrThread`（前後文的行算新版、多行用 `line_range`，`PrThread.resolvable` 新欄位）、checks＝最新 pipeline 的 job（`runId`＝job id，給 ④ 重跑）；檔案用 `diff_refs.base_sha..head_sha` 在本機算（提交不在本機才擷取 `+refs/merge-requests/<iid>/head:refs/kumiko/mr/<iid>`）；自架主機 `/uploads/` 頭像帶 `gl:` 前綴、後端只送權杖給同一個來源；`.gitlab/merge_request_templates/Default.md`。前端合併區照 `detailed_merge_status`（新動作 `browser`＝在瀏覽器開啟），連不上一行提示＋重試，輪詢間隔加倍（60 秒起、上限 10 分鐘）。寫入類（留言、核准、合併…）仍回「還不支援」，④ 接。fixture 加 runner（`up.sh` 起 `kumiko-gitlab-runner`，shell executor）與 `jobs.json`；`gitlab_local_tests.rs` 多一個 MR 讀取實測。容器時鐘比主機快幾秒時 git 會被拒（`remote: Invalid iat`），先 `colima ssh -- sudo date -u -s "$(date -u +'%Y-%m-%d %H:%M:%S')"`
- 12/17 GitLab PR ④（#52 已合；審查修三條：核准帶畫面上看到的 head〔`pr_review` 加 `expectHead`〕、核准／取消核准前先讀 `/approvals`〔重複核准 GitLab 回 401 不再當成權杖失效、沒核准時取消不報 404〕、`diff.suppressBlankEmpty` 時空白前後文行也計行號；報告 `.decisions/audit-gitlab-4.md`）：MR 寫入與合併。`gitlab_write.rs`：留言、回覆、解決／重開（討論串 id 只收十六進位）；逐行留言在本機用 `diff_refs` 算差異，組 `position`（新增行只帶 `new_line`、刪除行只帶 `old_line`、前後文兩個都帶；多行 `line_range` 的 `line_code`＝`sha1(new_path)_舊行_新行`；改名檔案的 `old_path` 用 `git diff -M` 找；`diff_refs` 還沒好重試 5 次）；核准帶 `sha`（409＝MR 有新提交，白話提示）、新指令 `pr_unapprove`；合併 `PUT merge`（`squash`、`sha`、`should_remove_source_branch` 照 MR 的 `force_remove_source_branch`、`auto_merge`），取消用 `cancel_merge_when_pipeline_succeeds`；標成可審查＝改標題去掉 `Draft:`／`[Draft]`／`(draft)`；更新分支＝`PUT rebase`；重跑＝`POST jobs/<id>/retry`；建立 MR（草稿用 `Draft:` 前綴、`remove_source_branch` 照專案預設）；審查者搜尋用 `/members/all?query=`（`/users?search=` 要 3 個字以上，fixture 改成 `members-search.json`）；在本機取出擷取來源分支後沿用 ADO 的切換流程（抽成 `ado_pr::fetch_and_switch`），分叉來的 MR 擋下。前端：已核准時有「取消核准」；MR 勾了刪除來源分支，合併後不再問要不要刪遠端分支。本機 GitLab 實測 `local_gitlab_mr_write_flow`（`#[ignore]`，可重跑，會在 main 留下測試檔）
- 12/17 GitLab 收尾（PR 號碼見 git log）：系統事件的 Markdown／HTML 轉純文字（`system_text`）；權杖被拒時帳號標「已失效」（`accounts::gitlab_http` 包一層，401 後再問 `/user` 也 401 才標，2xx 清掉；換權杖也清掉）；SSH 遠端主機沒對上任何 GitLab 帳號（且至少連了一台）時 forge 回 `gitlabUnmatchedHost`，PR 區提示到帳號填其他主機名稱；MR 清單單筆讀取失敗略過（401、連不上、網路錯仍整個失敗；全部失敗才回錯）

## 下一階段
1. ~~欄寬可拖曳~~、~~刪除分支~~、~~歡迎頁美化~~（10/26 完成）
2. ~~逐行暫存~~（10/26 完成，user 實測正常）
3. ~~衝突編輯器~~（10/26 完成，user 實測正常；含取消解決與合併中安全措施）
4. ~~拖放合併~~（10/28 完成，user 實測正常）；重定基底、互動式重定基底延後——user 10/26 說很少用 rebase、不太懂概念，做的話介面要用圖解說明會發生什麼
5. ~~多儲存庫分頁~~（10/28 完成）
6. ~~PR 整合（GitHub）~~（10/28 完成）
7. e2e 清理 `sleep`（Phase 4 留下，`e2e/flows` 約 41 處）：能等畫面的改 `s.wait`／`untilGit`；等「沒發生」的（`auto-fetch`、`background-tab` 確認背景分頁不擷取）要另外想法子，例如等一個保證之後才會出現的訊號再斷言

## 待辦清單（10/26 user 要全部列入，先不做；我建議先做的標 ★）
防呆
7. ~~★ 復原上一步~~（10/28 完成）
8. ~~危險操作（強制推送、重設）前用白話說明結果~~（10/29 完成）

提交右鍵選單
9. ~~★ 揀選提交（cherry-pick）到目前分支~~（10/29 完成）
10. ~~★ 反轉提交（revert）~~（10/29 完成）
11. ~~★ 重設分支到某提交（保留檔案／完全丟棄，後者要確認）~~（10/29 完成）
12. ~~標籤：建立、刪除、推送~~（10/30 完成，user 實測正常）
13. ~~分支：改名、設定上游~~（10/30 完成，user 實測正常）

查歷史
14. ~~檔案歷史~~（10/30 完成，user 實測正常）
15. ~~逐行追溯（blame）~~（10/30 完成，user 實測正常）
16. ~~差異檢視：左右並排、忽略空白、行內字詞標示~~（10/30 完成，user 實測正常）

日常順手
17. ~~暫存區（stash）管理補齊：套用但保留、刪除、先看內容~~（10/31 完成，A／B／C 三種版面可在設定切換；e2e 通過，等 user 批次驗收）
18. 歡迎頁：~~複製遠端儲存庫~~（10/29 完成，GitHub／Azure DevOps）、~~建立新儲存庫~~（10/30 完成，user 實測正常；可同時在 GitHub 建立並推送）
19. ~~檔案右鍵：在檔案總管／編輯器開啟、加入忽略清單~~（10/31 完成，加入忽略清單有 A 子選單／B 對話框／C 小卡片三種，設定切換；e2e 通過，等 user 批次驗收）
20. ~~定時自動擷取~~（10/31 完成，A：擷取按鈕下方顯示上次擷取時間／失敗原因；設定可選關閉／5／10／30 分鐘；e2e 通過，等 user 批次驗收）
21. ~~快捷鍵與指令面板（Ctrl+P）~~（10/31 完成，C：工具列搜尋框展開成指令面板；新快捷鍵與 Ctrl+/ 一覽；e2e 通過）
22. ~~提交超過 5000 筆往下捲自動載入~~（10/31 完成，B：自動續載＋欄位標題顯示已載入／總筆數、可全部載入；搜尋時可搜尋全部歷史；e2e 通過，等 user 批次驗收）

設定與帳號（10/29 user 提出）
25. ~~獨立的設定頁面~~（10/29 完成）
26. Git 帳號整合：~~GitHub~~（10/29 完成帳號；10/30 PR 改用 Kumiko 帳號直接呼叫 API，gh 只當沒有帳號時的備用）、~~Azure DevOps~~（10/29 完成）、~~GitLab~~（12/16 user 改成要做：公司自架 19.6 CE；規格 docs/specs/2026-12-16-gitlab-design.md、計畫 docs/plans/2026-12-16-gitlab.md；12/17 四個 PR 做完，等 user 在公司 Windows 筆電照驗收清單驗；12/21 支援 GitLab 裝在子路徑（公司 https://devops.lotuspharm.com/gitlab），#57 已合、v0.1.0-beta.14 已發；12/23 事後審查：連線改成從貼上的那層往上找 API，權杖不再先送到根目錄上的其他服務）、~~Bitbucket~~（12/16 user 決定永遠不做）

上線
23. ~~★ 打包安裝檔、程式圖示（Windows 與 macOS）~~（10/30 完成，第一版 v0.1.0-beta.1）
24. ~~改名 Kumiko~~（10/26 完成：文件、視窗標題、歡迎頁、productName／identifier（dev.zuexx.kumiko）、Cargo 與 package.json；舊的 `gitlane.*` 設定啟動時自動搬到 `kumiko.*`，見 src/storage.ts）

已知問題（12/06 ④c 審查發現，舊程式也一樣）
28. PR（B 版面）開著差異時，切走分頁再切回來，按一次 Esc 會連 PR 一起關掉（應該只關差異）。推論：切回分頁時 DiffView 的 keydown 監聽比 PrFrame 先掛，DiffView 先關差異，PrFrame 檢查時已找不到 `.diffview`。重現流程在 ④c worktree 的 `.decisions/audit-pr4c-flows/zz-audit-prtab.ts`（已複製到主 checkout 的 `.decisions/`）。

## 正式名稱
**Kumiko（組子）**：10/26 user 選定。取自日本組子木工，細木條交織成格紋，對應提交圖一條條車道。遠端儲存庫 github.com/Zuexx/kumiko（私有）。開發代號原為 Gitlane，10/26 全面改名，本機目錄 `D:\Labs\agent-projects\kumiko`。
