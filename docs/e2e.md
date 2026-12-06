# 實測（e2e）

同一份流程（`e2e/flows/*.ts`）有兩種跑法：

| | `pnpm e2e:browser [流程…]` | `pnpm e2e [--no-build] [流程…]` |
|---|---|---|
| 平台 | Mac、Windows、CI | 只有 Windows（`tauri-driver` 要 WebDriver，macOS 的 WKWebView 沒有）；CI 的 `e2e-app` job 每次都跑 |
| 前端 | `vite build` 的正式 bundle，在 Chromium 裡跑 | 真的 Kumiko 視窗（WebView2） |
| 後端 | `bridge`：用 Tauri mock runtime 跑真的 command，127.0.0.1 HTTP＋SSE | 真的 app |
| 截圖 | `e2e/out-browser/<流程>/` | `e2e/out/<流程>/` |
| 算驗過的 | 前端行為、git 結果 | 再加上原生的部分 |

## WebDriver 模式（Windows）
- `run.ts` 編譯前從 `src-tauri/tauri.conf.json` 產生 `src-tauri/target/e2e/tauri.e2e.conf.json`（`e2e/tauri-config.ts`）：identifier 換成 e2e 的，每個視窗的 `additionalBrowserArgs` 加上 `--remote-debugging-port=0`。msedgedriver 用環境變數 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` 傳這個參數，但 wry 一定會設 `AdditionalBrowserArguments`，環境變數就被蓋掉，WebView2 不開 DevTools 埠，開 session 會失敗：`DevToolsActivePort file doesn't exist`。
- CI 的 `e2e-app` job 用 `msedgedriver-tool` 抓和 runner 上 WebView2 同版本的 msedgedriver；本機照做：在 `e2e/.bin/` 跑 `msedgedriver-tool`。

## 瀏覽器模式
- `run-browser.ts`：`vite build` → `cargo build --features bridge --bin bridge` → 啟動 bridge → Playwright 開頁面並注入 `e2e/browser/shim.ts`。加 `--no-build` 跳過編譯。
- Chromium：預設用 `playwright-core` 對應的版本（`pnpm exec playwright-core install chromium-headless-shell`）。已裝的版本對不上時，用 `KUMIKO_CHROMIUM=<執行檔>` 指定。
- bridge 的資料和平常用的分開：`--home` 指到暫存目錄（`HOME`、`USERPROFILE`、`XDG_*` 都換掉；先建好 `AppData\Roaming`、`AppData\Local`，Windows 的 known folder 找不到資料夾會失敗），設 `GIT_CONFIG_NOSYSTEM=1`，移除繼承來的 `GH_*`、`GITHUB_TOKEN`、`GIT_CONFIG*`、`GCM_*`、askpass、SSH agent 等變數，所以 git 不會問到系統或使用者的憑證協助程式（例如鑰匙圈）。identifier 是 `dev.zuexx.kumiko.bridge`。release build 編不進 bridge（`compile_error!`）。
- bridge 自己處理 HTTP（`std::net`），一條連線一條執行緒，每個回應都帶 `Connection: close` 並關掉連線，只有 `/events` 保持開著。原本用 tiny_http 0.12：它的執行緒池在新連線湧入時，可能把連線丟進沒有執行緒會去拿的佇列，直到別的連線關掉才處理；Windows 執行緒喚醒比較慢，所以 Windows CI 偶爾開 repo 卡在「讀取中」。
- 設 `KUMIKO_BRIDGE_TRACE=1` 時，bridge 在 stderr 記下每個 `/invoke`、`/emit`、`/events` 的開始（`->`）和結束（`<-` 加毫秒），超過 5 秒沒回應的每 5 秒列一次（`still waiting`）。CI 有開。
- 替身（`shim.ts`）不做的事：檔案對話框一律回「取消」；外部連結只記到 `window.__e2eOpened`，不開。
- bridge 直接拒絕、不執行的 command（會碰作業系統或鑰匙圈）：`open_file`、`reveal_file`、`update_install`、`account_connect`、`account_remove`、`gh_login_*`、`gh_adopt`、`gh_account_use`、`gh_account_remove`。這些行為照樣列進驗收清單，寫「沒在真 app 驗過」。
- Mac 選單的「關於」：`POST /emit/show-about` 模擬。

## 寫流程
- 流程拿到 `Ctx`：`s`（`Driver`）、`mode`、`open`、`prefs`、`reset`、`shot`、`log`、`skip(原因)`、`fake(command, 值)`。
- 要用原生功能的流程，在瀏覽器模式呼叫 `skip("原因")`；結果表列成「跳過」，不算通過也不算失敗。
- 要網路或帳號的 command，用 `fake(command, 值)` 在 IPC 層給固定資料；只在瀏覽器模式有效，真 app 會自動跳過。
- 假資料的特殊值（`e2e/fakes.ts`）：`reject(code)` 讓 command 失敗；`HOLD` 讓它一直不回來（下載中、等登入）；`fake(cmd, undefined)` 取消假資料，改走真後端。替身把假 command 收到的參數記在 `window.__e2eFaked`，用 `fakedCalls(s, cmd)` 讀（檢查送出的參數、防抖只呼叫一次、clone 的 job id）。後端事件用 `emit(s, 事件, 內容)` 送。
- 切換 GitHub 帳號：`switchGhAccount(s, fake, 新帳號, 全部帳號, 新帳號的擁有者)` 換掉假資料、用 ⌘,／Ctrl+, 打開設定、按「切換成這個」再回來，對話框保持開著。
- `s.find` 找不到只回 `null`，不會失敗。要確認「按了 Esc 還開著」用 `stillThere(s, css, 說明)`；`s.find` 的結果丟掉（單獨一行 `await s.find(...)`）什麼都沒驗到，lint（`niwa/no-unused-find`）會擋。
- `s.find`／`wait`／`click` 的文字比對是「包含」：「極簡」也會比對到「石墨極簡」。selector 要限定在那一區（例如 `.settings-opt:has(.syn-thumb)`、`.lang-seg button:nth-child(2)`）。
- 等狀態，不要等時間：操作完先等畫面上看得到的結果（例如側欄的分支消失、「已復原」的 toast、按鈕變成可以按），再用 git 檢查。瀏覽器模式比 WebDriver 快很多，靠時間差的流程會在這裡失敗。
- 用 `s.exec` 直接呼叫 DOM 的 `.click()` 時，不會等按鈕可以按；按鈕在 `busy` 時是 `disabled`，點了沒反應。非得這樣點，先 `s.wait("… .btn:not(:disabled)", …)`。
- 切到還沒開過的分頁後，先等那頁讀完（例如 `.page:not(.hidden) .rows .row`）再拖曳或量位置：讀完工具列才出現，整個版面往下移，拖曳會用到舊座標（`tabs` 在 Windows CI 踩過）。
- WebDriver 的 `clear` 不會觸發 React 的 `onChange`，所以 `wd.ts` 的 `type` 用 Ctrl+A 全選再打字（空字串就按 Backspace），`type(css, "")` 可以清空輸入框。
- WebDriver 版的 `click` 和 Playwright 一樣，等元素不是 `disabled` 才點；`drag` 開始前就算好起點、終點的座標，拖到一半目標換位置也不會跟著跑。
- `keys("Control", …)` 在瀏覽器模式是「主要修飾鍵」：Mac 上按 ⌘，Windows 上按 Ctrl。

## 流程
| 流程 | 涵蓋 |
|---|---|
| `smoke` | 啟動、歡迎頁、開啟儲存庫看到提交圖 |
| `commit` | 改檔 → 進行中的變更 → 全部暫存 → 打摘要 → 提交，最後用 git 確認 |
| `auto-fetch` | 開啟後自動擷取，看到遠端新提交（拉取按鈕標數字、擷取下方「剛剛」）；連不上時顯示原因；設定頁的間隔；背景分頁不擷取、切過去馬上擷取；設定裡打開自動擷取後馬上擷取 |
| `hide-branch` | 側欄眼睛：藏起分支 → 提交圖不畫它獨有的提交 → 重新載入還記得 → 再按一次顯示；整組的眼睛不藏目前分支 |
| `file-menu` | 檔案右鍵：選單內容、加入忽略清單（B 對話框／A 子選單／C 小卡片）、停止追蹤、復原；已刪除的檔案開啟變灰 |
| `locale` | 介面語言（工具列 🌐）：切成英文後工具列、設定頁、後端錯誤都是英文；從設定頁切回中文 |
| `multi-delete` | 整理分支：篩出已合併的分支 → 勾選 → 確認窗（未合併的不預設勾）→ 刪除 → 一步復原全部回來 |
| `load-more` | 超過 5000 筆提交：標題顯示已載入／總筆數、捲到底載下一批、搜尋全部歷史、最底下標出最早的提交 |
| `keys-and-drag` | 介面規則（`docs/ui.md` 標「e2e」的那幾條）：分支拖曳超過 5px 才開始、放開後的 click 不會聚焦分支、別的分頁按 Esc 不關這個分頁的確認窗、合併訊息 Enter 換行／Ctrl+Enter 送出 |
| `merge-message` | 拖放合併時改合併訊息：預填 git 預設 → 改字 → 合併 → 用 git 確認；快轉時不顯示訊息框 |
| `organize` | 整理提交：Esc 關、Ctrl+Z 退回上一步；勾兩筆合併 → 套用 → 選到新的 HEAD、按鈕數字更新 → 一步復原；B、C 版面 |
| `stash` | 暫存區：看內容、套用但保留、刪除（確認窗）、復原放回原位、取出、衝突時先不取出／解決衝突；B、C 版面 |
| `worktree` | 用指令面板新增工作樹 → 資料夾在 `.worktrees/` → git 認得 → 側欄列出、分支旁標 ⌂；移除：列出未提交的檔案、Esc 取消、丟掉變更並移除（分支留著） |
| `actions` | 提交右鍵：複製（Esc 取消、Enter 確定）、抵消、退回（完全丟棄要勾確認，換模式勾選重設；保留檔案退回）；都能復原；B 點外面關、C 側邊 |
| `conflict` | 合併衝突自動開衝突編輯器 → Alt+↑／↓ 循環 → 三窗格「全部用這邊」→ Esc 關 → 換檔案重新載入 → 儲存後跳下一個 → 完成合併 |
| `push-rejected` | 本機 bare 遠端：推送被拒列出遠端多的提交，Esc 取消，勾確認後強制推送 |
| `about` | 用替身送 `show-about` 事件開關於視窗：版本、複製版本資訊（「已複製」會變回來）、GitHub 連結、Esc／點外面關 |
| `tabs` | 分頁：點選、Ctrl+數字、拖曳排序（放開的 click 不切換）、× 關閉、重新載入記住分頁和目前分頁、Ctrl+T／Ctrl+W、設定頁開著時切分頁會關掉；瀏覽器模式 `fake` `plugin:window\|set_title` 驗視窗標題；A、B 版面 |
| `theme` | 設定頁換主題：立即套用到 `data-theme`、記住、重新載入後還在 |
| `background-tab` | 分頁跟著儲存庫顯示目前分支和未提交標記；背景分頁不輪詢、切回來立刻讀一次；切走時右鍵選單關掉 |
| `missing-repo` | 儲存庫搬走後顯示「找不到這個儲存庫」，搬回來按重試重新讀取 |
| `account-chip` | 瀏覽器模式 `fake` `origin_is_github`、兩個 GitHub 帳號：origin 是 GitHub 才有帳號標籤，加／拿掉 origin 後跟著出現／消失；forge 是 `ghAuth` 時 origin 改成 HTTPS（遠端名稱、forge 結果都不變），F5 擷取後重讀、標籤出現 |
| `drop` | 用替身送 `tauri://drag-*` 事件：拖進來出現放開提示、拖出去消失、放開資料夾開成分頁（只在瀏覽器模式） |
| `avatar` | `fake` PR 清單：Azure DevOps 頭像經後端取回、圖片載入失敗顯示縮寫、沒頭像顯示縮寫 |
| `git-missing` | `fake` 讓 `git_check` 回 false 顯示提示，改回 true 按「重新檢查」消失（真的拿掉 git 列進驗收） |
| `undo-steps` | 歷史下拉「退回到這一步之前」：退回兩步確認窗，Esc 取消、Enter 確定；點下拉外面關掉 |
| `ref-inline` | 標籤 B 就地：小卡片貼在輸入框下面、Esc／點外面取消、Enter 建立 |
| `esc-layers` | 右鍵選單、忽略對話框（檔案選單 B）、忽略小卡（檔案選單 C）開在差異檢視上：第一次 Esc 只關最上層、差異留著，第二次才關差異；整理提交和差異、逐行追溯、檔案歷史疊在一起時，B 版面先關檔案、A 版面先關整理對話框；PR（B 版面，`fake`）上開合併方式選單，第一次 Esc 只關選單；重複多次結果相同 |
| `palette` | 指令面板與快捷鍵：Ctrl+P、`>` 動作、`@` 切換分支、找提交、最近用過、方向鍵選到清單外會捲過去、改搜尋字選回第一項、`>提交` 把游標放進摘要、Ctrl+/、Ctrl+B |
| `syntax` | 語法上色：差異依副檔名上色；設定頁切 A／B／C／關閉；上色後逐行暫存只暫存選到的行 |
| `history` | 檔案歷史 A（列表、點選、Esc）、B（中間沒改的提交數、小差異、逐行追溯這一版）、C（前一版、時間軸）；逐行追溯 A（點行看提交、追溯之前的版本、回到原本、切分頁回來重設）、B（游標停 300ms 才跳小卡、在提交圖中顯示）；檔案歷史開著時從搜尋框開別的檔案，換成那個檔案的差異 |
| `diff` | 行內差異開關、切換檔案、Esc 先取消選取再關、拖曳選行（放開後不再延伸）、Shift 範圍、暫存所選行後重新載入並清掉選取、並排／單欄（設定頁跟著顯示、從設定頁切也記住）、忽略空白、超過 2MB 的大檔 |
| `welcome` | 歡迎頁：最近開啟讀出分支／變更數／最後提交、篩選後游標回到第一個、方向鍵；設定頁 Esc 關、從「到設定」開捲到帳號段落 |
| `update` | `fake` 更新檢查：開啟約 5 秒自動檢查、關於視窗手動檢查、新版按鈕開對話框、Esc 關；安裝失敗顯示重試；下載進度跟著事件、下載中 Esc 不關 |
| `accounts` | `fake` 帳號：設定頁讀 GitHub 帳號與 Azure DevOps 組織、連接失敗／成功重新讀清單、GitHub 裝置登入代碼與複製、離開設定取消等待中的登入、代碼過期 |
| `remote-repos` | `fake` 遠端清單：GitHub、關設定後重讀帳號出現 Azure DevOps 切換、讀不到的組織、失敗重試、篩選、已在電腦上直接開啟 |
| `clone` | 下載對話框：預設位置、Esc 關；進度只看這次的 job；下載中關掉會取消；後端拒絕非 https 顯示原因；完成後開啟 |
| `new-repo` | 建立新儲存庫：讀範本和擁有者、GitHub 名稱被用走的建議、換擁有者重新檢查、資料夾已是儲存庫、Esc 與重開清空、建立失敗列出步驟、建立並推到本機 bare；B 版面 Esc |
| `publish` | 沒有遠端按推送：讀擁有者、名稱檢查、Esc；GitHub 建立失敗回去修改；建立並推送設好 origin |
| `pr-create` | 開新 PR：範本預填、換來源分支重算提交與標題、改過標題不覆蓋、送出參數；剛建立的 PR 還沒出現在清單時不關、出現後顯示詳細頁；Azure DevOps 審查者防抖搜尋、找不到、失敗、Esc 只清搜尋 |
| `pr-list-detail` | PR 詳細：分頁、檔案分頁才讀檔案、換 PR 重設、留言後重讀、讀取失敗；B（輸入框和差異裡的 Esc）、C（Esc、點外面）、A Esc 不關；開著的 PR 從清單消失就關掉、回到清單也不自己打開；Azure DevOps 一開就讀檔案、跳到留言串、換檔案收起新留言 |
