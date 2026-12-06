# 後端的幾個核心做法

`src-tauri/src/` 不寫註解，行為規則都在旁邊的 `*_tests.rs`，測試名稱就是規則。這裡只記從單一檔案看不出來的整體做法。

## git 一律呼叫命令列（`git.rs`）
- 所有 git 操作都交給使用者裝的 `git`（和 GitHub Desktop 一樣），hooks、憑證、設定的行為就和終端機一致。
- 網路指令用 App 裡選的 GitHub／Azure DevOps 帳號：啟動時 `use_app_accounts_for_git` 設好憑證來源，`git::run_env_with` 依網址帶上對應帳號的環境變數（`git_auth.rs`）。

## 後端訊息的語言（`i18n.rs`）
- 前端開啟時呼叫 `set_locale`，預設中文。`tr!("中文", "English")` 回 `&'static str`；`trf!` 兩邊各自 `format!`（可以直接寫 `{變數}`），回 `String`。
- 不能翻的中文（寫進 git 的暫存訊息、要和前端比對的範本代號、兩種語言都要認的錯誤開頭）包在 `verbatim!("…")`，對應前端的 `verbatim("…")`。`i18n.coverage.test.ts` 會擋沒包起來的中文；只略過 `#[cfg(test)]` 後面的那一個項目，不是整個檔案剩下的部分。
- 測試不切換全域語言：測試平行執行，切了會影響別的測試。

## 原生選單（`lib.rs`）
- macOS 選單照預設，但拿掉「關閉視窗」，⌘W 讓給前端關分頁。
- 「關於 Kumiko」是自訂項目，送事件給前端開 Kumiko 自己的關於視窗，兩個平台長得一樣。
- 選單在前端呼叫 `set_locale` 之前就建好，`tr!` 拿不到語言，所以「關於 Kumiko」固定中文，包在 `verbatim!`。

## 忽略清單（`files.rs`）
- 規則（只有這個檔、同副檔名、整個資料夾）由前端產生；後端只負責預覽符合的檔案和寫入 `.gitignore`，寫入可以復原。

## 復原／重做（`undo.rs`）
- Kumiko 自己的操作記在日誌 `.git/kumiko/undo.json`（每個工作樹各一份），只留最近 50 步。日誌再和 HEAD 的 reflog 合成一條時間軸，所以在終端機做的提交、reset、切換、rebase 也能退。
- 每筆紀錄存著操作前後 reflog 最上面那筆（`Mark`）。兩個 mark 之間的 reflog 是 Kumiko 做的，不會再出現成「Kumiko 外」的步驟；復原／重做自己產生的 reflog、停在衝突的操作、中止合併也一樣記成涵蓋範圍，不記成步驟。
- 復原時只動這一步碰過的分支和 HEAD；碰過的東西之後又被改過就擋下來，不硬蓋。工作目錄的內容用快照（未追蹤檔一起存、忽略檔不管）放回，快照用另一份索引檔，不動使用者的暫存區。
- 日誌的寫入都在同一把鎖裡（同一個程序內）；讀取（顯示時間軸）不拿鎖。記錄失敗不影響操作本身。

## 暫存區（`stash.rs`）
- 前端用提交編號指定哪一筆暫存，`stash@{n}` 會隨增刪變動，後端每次再換成目前的位置。
- 改訊息、復原刪除或取出時，只重寫從最上面到第一筆不同的位置，下面沒變的暫存保持原樣。

## 整理提交（`organize.rs`）
- 介面不提 rebase，實際是 `git rebase -i`，待辦清單和新訊息由 Kumiko 先寫好：`GIT_SEQUENCE_EDITOR` 換掉待辦，`GIT_EDITOR` 跑 `<gitdir>/kumiko/organize/editor.sh`，它看 `rebase-merge/done` 最後一行的提交編號，有 `msgs/<編號>` 就換上那則訊息。
- 範圍只到「沒推送、不在主幹上、最近一個合併提交之後」；主幹名單和前端 `src/refs.ts` 的 `BASE_NAMES` 共用（`sharedStrings.test.ts` 比對）。
- 停在衝突時，`<gitdir>/kumiko/organize/state.json` 記著開始前的狀態，`rebase-merge/` 裡另放一個記號檔。兩個都在、`orig-head` 也對得上，才當成 Kumiko 的整理提交；記號跟著 `rebase-merge/` 被 git 刪掉，所以終端機放棄後別人開始的 rebase 不會被認錯。對不上時不刪狀態檔：剛開始套用、記號還沒寫下時，狀態輪詢也會走到這裡。
- rebase 停下來：有衝突就等使用者解決；有沒加入的改動（git 拒絕繼續）就停在原處；其他原因（例如 hook 擋下新訊息）繼續下去新訊息會默默不見，所以放棄整理、回到原樣，把 git 的話給使用者。
- 自動收起的改動放不回去時，用暫存清單最上面那筆有沒有變來判斷，不讀 git 的訊息（各版本措辭不同）。
