# 拖放合併設計（2026-10-28）

小樣：`design/merge.html`（網址可加 `#style=A&demo=feature/login,main&dirty=1&noff=1`）。

## 目標
把一個分支拖到另一個本機分支上放開，就能合併；放下後先用白話和示意圖說明會發生什麼，確認後才執行。user 對 git 概念不熟，說明要一眼看懂。

## 拖放規則
- 可拖：提交圖上的分支標籤、側欄的本機與遠端分支，兩邊可混用。
- 可放：本機分支（圖上標籤或側欄項目）。遠端分支、自己拖到自己都不能放。
- 拖曳中：可放的目標有虛線外框，滑到上方時亮起；游標旁顯示「放開：把 X 合併進 Y」。
- 不做：一次拖多個分支、放到遠端分支。

## 三種情況（以「來源 S 合併進目標 T」稱呼）
- **一般合併**：兩邊都有對方沒有的提交。T 多一筆合併提交。
- **快轉**：T 沒有自己的提交。T 直接往前移到 S；可勾「仍產生一筆合併提交」（`--no-ff`）。
- **已包含**：S 的提交 T 都有。只說明不需要合併，只有「知道了」按鈕。
- T 不是目前分支時，步驟多一步「先切換到 T」，按鈕文字改為「切換並合併／切換並快轉」。
- 要切換且有未提交變更時，顯示提醒，按鈕改為「存入暫存區並合併」。
- 會合併的情況都附註「如果兩邊改到同一段，會開啟衝突編輯器讓你決定」。

## 確認畫面
- 三種樣式都保留：A 中央對話框（預設）、B 就地展開（在放下的目標旁）、C 側邊面板。
- 工具列「設定」選單新增「拖放合併的確認方式」，存在 `kumiko.mergeView`，做法同 `kumiko.conflictView`。確認窗內不放切換。
- 三種樣式共用內容：標題（把 S 合併進 T）、預留的「合併｜重定基底（之後加入）」切換（後者停用）、白話說明、「現在 → 合併後」示意圖、步驟、快轉選項、未提交提醒、按鈕。
- 示意圖：由下往上，底部是分岔點；目標分支標籤在車道左邊、來源在右邊；新合併提交用強調色實心點；分支移動前的位置用虛線框。每邊最多畫 3 個提交。
- 鍵盤：Enter 確定、Esc 取消。

## 後端（`src-tauri/src/commands.rs`，在 `lib.rs` 註冊）
- `merge_preview(repo, source, target) -> MergePreview`
  - `kind`: `"merge" | "ff" | "included"`（git2 算 merge base 與兩邊獨有提交數）
  - `source_only`、`target_only`：獨有提交數
  - `need_switch`：T 不是目前分支
  - `dirty`：有未提交的追蹤檔變更（未追蹤檔不擋切換，git 自己會擋衝突的情況）
- `merge(repo, source, target, no_ff, stash) -> MergeOutcome`
  1. `stash` 為真：`git stash push`（訊息註明為拖放合併自動存入）
  2. 需要時 `git switch T`
  3. `git merge [--no-ff] [--ff-only 不用] S`，合併訊息用 git 預設
  4. 成功且有存入暫存區：`git stash pop`；取出時衝突則回傳讓前端提示
  5. 合併衝突：停在合併中，回傳 `conflict: true` 與 `stashed: bool`；暫存區不取出，前端在「正在合併」橫幅提醒完成後取出
- 失敗（例如切換被未追蹤檔擋住）回傳 git 的錯誤訊息，畫面照現有方式顯示。

## 前端
- 純邏輯 `src/merge.ts`：`canDrop(source, target, refs)`、依 `MergePreview` 產生說明文字／步驟／按鈕文字、`loadMergeView`／`saveMergeView`；`merge.test.ts`。
- 示意圖元件 `src/components/MergeDiagram.tsx`；確認窗 `src/components/MergeConfirm.tsx`（依樣式換外框）；樣式 `src/styles/merge.css`。
- 拖曳：用 pointer 事件（不用 HTML5 拖放），由 `App.tsx` 統一處理；`CommitGraph.tsx` 的分支標籤與 `Sidebar.tsx` 的分支項目加上 `data-branch`、`data-drop` 屬性。
- 合併完成後重新整理狀態與提交圖；衝突時沿用現有衝突流程（自動開第一個衝突檔）。

## 測試
- 後端（`commands_tests.rs`，真的儲存庫）：預覽三種情況與 `need_switch`／`dirty`；一般合併；快轉；`--no-ff`；已包含；切換後合併；有變更時存入、合併、取出；合併衝突時停在合併中且暫存區保留。
- 前端（vitest）：`canDrop`、說明與步驟產生、設定讀寫（含壞值回預設）。
- 完成後截圖給 user 確認三種樣式。
