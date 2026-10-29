# 提交右鍵選單（揀選、反轉、重設）＋危險操作說明 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 提交圖右鍵多三個白話操作（複製到目前分支、新增抵消提交、把分支退回／移到這裡），每個先有附圖的確認窗；完全丟棄與強制推送用紅色警告窗；全部接上復原上一步。

**Architecture:** 後端 `src-tauri/src/actions.rs` 放新指令（預覽、揀選、反轉、重設、推送被拒檢查、強制推送），寫入走 git CLI、用 `undo::track`／`track_if` 記錄。前端純邏輯（停用原因、說明文字）放 `src/commitActions.ts`；確認窗 `ActionConfirm.tsx` 沿用 `MergeConfirm` 的 A／B／C 外框與 `kumiko.mergeView` 設定；`RepoView` 接線。

**Tech Stack:** Tauri 2、Rust（git CLI＋git2）、React＋TypeScript、vitest。

**Spec:** `docs/superpowers/specs/2026-10-29-commit-actions-design.md`；小樣 `design/commit-actions.html`（user 10/29 看過，說「看起來很好」）——文字、版面、停用原因照小樣。

## Global Constraints

- 介面文字一律繁體中文白話，照小樣用詞：「複製這個提交到 <分支>」「新增一個提交來抵消它」「把 <分支> 退回到這裡…」／「把 <分支> 移到這裡…」「保留檔案」「完全丟棄」「強制推送」「先拉取合併」。
- 對象永遠是目前分支（分離 HEAD 時是 HEAD）。
- 有進行中的合併／rebase／揀選／反轉時三個選項都停用，原因「先完成或中止進行中的<操作名>」（`operation_name`）。
- 「保留檔案」只在目標是 HEAD 的祖先時提供；完全丟棄要勾「我了解…」才能按；未追蹤檔案不受影響要寫出來。
- 強制推送用 `--force-with-lease=<遠端分支名>:<確認窗看到的上游提交>`；只處理有上游的分支。
- 從 main 切 `feat/commit-actions`，在 git worktree 開發（不要切 user 工作目錄的分支），完成後 `--no-ff` 合回。
- TDD：後端 `pnpm test:rust`，前端 `pnpm test`。跑 cargo 前 `export PATH="$HOME/.cargo/bin:$PATH"`。

## Review Focus

1. 揀選一個內容 main 早就有的提交（不是祖先，但改動相同）→ 不能卡在「揀選中」，要清掉並說「main 已經有這個提交的改動，不需要複製」。（Task 2 測試）
2. 完全丟棄時有未追蹤的新檔案 → 檔案還在；有已追蹤的未提交變更 → 復原上一步能放回來。（Task 1 測試）
3. 確認窗開著時別人又推送了 → 強制推送失敗，訊息說「遠端在你確認之後又有新提交，請重新推送一次」，不會蓋掉沒看過的提交。（Task 3 測試）
4. 分離 HEAD 時右鍵 → 揀選、反轉可用（說明用「目前的 HEAD」），重設停用「目前不在分支上」。（Task 4 測試）
5. 退回跨過很多提交 → 清單只列 5 筆加「還有 N 筆」。（Task 4 測試）

---

### Task 1: 後端預覽與重設

**Files:**
- Create: `src-tauri/src/actions.rs`、`src-tauri/src/actions_tests.rs`
- Modify: `src-tauri/src/lib.rs`（`mod actions;` 與註冊指令）、`src-tauri/src/undo.rs:50-63`（`Kind` 加 `CherryPick`、`Reset`）、`src-tauri/src/commands.rs`（`tracked_dirty`、`current_branch`、`operation_name` 若不是 `pub(crate)` 就改成 `pub(crate)`）

**Interfaces:**
- Produces:
  - `#[serde(rename_all="camelCase")] pub struct CommitLine { sha: String, subject: String, pushed: bool }`
  - `pub struct ActionPreview { branch: Option<String>, operation: Option<String>, is_head: bool, in_head: bool, is_merge: bool, subject: String, dirty_files: Vec<String>, leave: Vec<CommitLine>, join: Vec<CommitLine> }`（`branch` = 目前分支，分離時 None；`operation` = `operation_name`；`in_head` = 提交是 HEAD 的祖先或就是 HEAD；`dirty_files` = 已追蹤且有未提交變更的路徑；`leave` = `rev-list <sha>..HEAD`，`join` = `rev-list HEAD..<sha>`，都由新到舊、不截斷；`pushed` = 是 `@{upstream}` 的祖先，沒上游一律 false）
  - `#[tauri::command] pub async fn action_preview(repo: String, sha: String) -> Result<ActionPreview, String>`
  - `#[tauri::command] pub async fn reset_to(repo: String, sha: String, hard: bool) -> Result<ActionOutcome, String>`
  - `pub struct ActionOutcome { conflict: bool, stashed: bool, pop_failed: bool }`（欄位意義同 `MergeOutcome`）
  - `pub const ACTION_STASH_MSG: &str = "Kumiko：操作前自動存入";`

- [ ] **Step 1: 寫失敗的測試**（`actions_tests.rs`，沿用 `commands_tests` 的 `Tmp`、`init_repo`、`commit_file`、`write`、`sh`、`head`、`with_remote`、`run`）
  - `preview_lists_leave_and_join`：main 有 a→b→c，feature 從 a 分出 f；對 a 預覽 → `in_head`、`leave` 的 subject 為 `["c","b"]`、`join` 空；對 f 預覽 → `!in_head`、`leave` 為 `["c","b"]`、`join` 為 `["f"]`。
  - `preview_marks_pushed_and_dirty`：推送到 b 後再提交 c；預覽 a → `leave` 的 pushed 為 `[false, true]`；改一個已追蹤檔加一個新檔 → `dirty_files` 只有已追蹤那個。
  - `preview_reports_operation_and_detached`：分離 HEAD → `branch` None；合併衝突中 → `operation == Some("合併")`。
  - `reset_soft_keeps_changes_staged`：c 改了 x.txt；`reset_to(a, hard=false)` → HEAD 是 a、`git diff --cached --name-only` 含 x.txt。
  - `reset_soft_stashes_and_restores_existing_changes`：有已追蹤變更時 soft 重設 → `stashed == true`、`pop_failed == false`、變更還在工作目錄、暫存清單是空的。
  - `reset_hard_discards_but_keeps_untracked`：有已追蹤變更與未追蹤 new.txt；`reset_to(a, hard=true)` → 已追蹤變更沒了、new.txt 還在。
  - `reset_hard_is_undoable_with_changes`：同上後呼叫 `undo::undo_one(&r, "local", None)` → HEAD 回到 c、已追蹤變更回來。
  - `reset_soft_refuses_non_ancestor`：對 f 呼叫 soft → `Err` 含「只能往回退」。
  - `reset_refuses_during_operation_and_detached`：合併中 → `Err` 含「先完成或中止進行中的合併」；分離 HEAD → `Err` 含「目前不在分支上」。

- [ ] **Step 2: 跑測試確認失敗**
  Run: `pnpm test:rust actions`　Expected: 編譯失敗（找不到 `actions`）

- [ ] **Step 3: 實作**
  - `Kind` 加 `CherryPick`、`Reset`（序列化為 `cherryPick`、`reset`，前端 `undo.ts` 已有這兩個字樣）；`undo.rs` 的 `pushed()` 與 `can_revert()` 的 `Source::Entry` 分支把 `Kind::CherryPick` 加進新提交類。
  - `reset_to`：先擋操作中、分離 HEAD、soft 且非祖先；soft 時有已追蹤變更就 `stash push -m ACTION_STASH_MSG` → `reset --soft` → `stash pop`（失敗設 `pop_failed`、暫存留著）；hard 用 `reset --hard`。用 `track(&repo, Kind::Reset, Detail{ branch, from: 舊 HEAD 短碼, to: 目標短碼, subject: 目標摘要 }, true, …)` 包（`wip=true` 記快照，復原時放回未提交的變更）。

- [ ] **Step 4: 跑測試確認通過**
  Run: `pnpm test:rust`　Expected: 全部通過（含原本 163 項）

- [ ] **Step 5: Commit** `git commit -m "提交操作：後端預覽與重設"`

### Task 2: 後端揀選、反轉與繼續

**Files:**
- Modify: `src-tauri/src/actions.rs`、`src-tauri/src/actions_tests.rs`、`src-tauri/src/undo.rs:939-955`（反轉參數改用共用函式）、`src-tauri/src/commands.rs:938-950`（`continue_operation`）、`src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: Task 1 的 `ActionOutcome`、`ACTION_STASH_MSG`
- Produces:
  - `pub(crate) fn revert_args(repo: &str, sha: &str) -> Result<Vec<String>, String>`（`["revert","--no-edit"]`，合併提交加 `"-m","1"`，最後是 sha）——`undo_one` 的反轉改呼叫它
  - `#[tauri::command] pub async fn cherry_pick(repo: String, sha: String, stash: bool) -> Result<ActionOutcome, String>`
  - `#[tauri::command] pub async fn revert_commit(repo: String, sha: String, stash: bool) -> Result<ActionOutcome, String>`

- [ ] **Step 1: 寫失敗的測試**
  - `cherry_pick_copies_commit`：f 加了 f.txt；在 main 揀選 f → main 多一筆、主旨同 f、f.txt 存在、f 分支不變。
  - `cherry_pick_already_applied_is_cleaned_up`：main 已有和 f 一樣的改動（不同提交）；揀選 f → `Err` 含「已經有這個提交的改動」，且 `operation_of` 為 None。
  - `cherry_pick_conflict_stops_and_keeps_stash`：兩邊改同一行、main 另有已追蹤變更、`stash=true` → `conflict && stashed`、正在揀選、暫存清單含 `ACTION_STASH_MSG`。
  - `cherry_pick_refuses_merge_commit_and_ancestor`：合併提交 → `Err` 含「合併提交不能複製」；HEAD 祖先 → `Err` 含「已經在」。
  - `revert_commit_undoes_changes`：反轉 b → 多一筆「Revert "b"」、b 的改動消失。
  - `revert_merge_commit_uses_mainline`：反轉合併提交 → 成功、合併帶進來的檔案消失。
  - `revert_refuses_non_ancestor`：反轉 f → `Err` 含「不在目前分支上」。
  - `continue_records_cherry_pick_and_revert`：衝突解決後 `continue_operation` → `undo::history` 最上面一步的 kind 是 `CherryPick`／`Revert`。
  - `cherry_pick_is_undoable`：揀選後 `undo_one(&r,"local",None)` → HEAD 回到揀選前。

- [ ] **Step 2: 跑測試確認失敗**　Run: `pnpm test:rust actions`　Expected: 找不到 `cherry_pick` 等

- [ ] **Step 3: 實作**
  - 兩者流程同 `merge_now`：擋操作中與上面的停用條件 → 需要時 `stash push -m ACTION_STASH_MSG` → 執行 → 失敗時若 `operation_of` 是 cherry-pick／revert 且有衝突檔就回 `conflict: true`（不取出暫存）；沒有衝突檔（空揀選）就 `--abort`、取回暫存、回上面那句錯誤 → 成功就 `stash pop`。用 `track_if(…, |o| !o.conflict)`，Detail 帶 `branch`、`subject`（原提交摘要）、`sha`。
  - `continue_operation`：op 是 `cherry-pick`／`revert` 時用 `track(&repo, Kind::CherryPick 或 Kind::Revert, Detail{branch, subject: 讀 .git/MERGE_MSG 第一行}, false, …)` 包住原本的 `--continue`。

- [ ] **Step 4: 跑測試確認通過**　Run: `pnpm test:rust`　Expected: 全部通過

- [ ] **Step 5: Commit** `git commit -m "提交操作：後端揀選與反轉"`

### Task 3: 後端推送被拒與強制推送

**Files:**
- Modify: `src-tauri/src/actions.rs`、`src-tauri/src/actions_tests.rs`、`src-tauri/src/lib.rs`

**Interfaces:**
- Produces:
  - `pub struct Rejection { branch: String, upstream: String, remote_only: Vec<RemoteLine>, lease: String }`；`pub struct RemoteLine { sha: String, subject: String, author: String, when: i64 }`（`lease` = 擷取後上游的完整 sha）
  - `#[tauri::command] pub async fn push_rejection(repo: String) -> Result<Option<Rejection>, String>`：沒上游或遠端沒有本機沒有的提交回 `None`；先 `git fetch <遠端> <遠端分支>`，再列 `HEAD..@{u}`
  - `#[tauri::command] pub async fn force_push(repo: String, lease: String) -> Result<(), String>`：`git push --force-with-lease=<遠端分支>:<lease> <遠端> HEAD:<遠端分支>`，lease 失敗時錯誤改成「遠端在你確認之後又有新提交，請重新推送一次」

- [ ] **Step 1: 寫失敗的測試**（`with_remote`、`clone_of` 做出兩份工作目錄）
  - `rejection_lists_remote_only_commits`：A 推送 x；B（另一份）hard 重設到上一筆再提交 y → `push_rejection(B)` 的 `remote_only` 主旨為 `["x"]`、`lease` 等於遠端 main。
  - `rejection_none_without_upstream_or_when_ahead`：沒上游 → None；只是領先 → None。
  - `force_push_replaces_remote`：接第一個測試 → `force_push(B, lease)` 後遠端 main 等於 B 的 HEAD。
  - `force_push_fails_when_remote_moved`：拿到 lease 後 A 又推送 z → `force_push` `Err` 含「請重新推送一次」，遠端 main 還是 z。

- [ ] **Step 2: 跑測試確認失敗**　Run: `pnpm test:rust actions`

- [ ] **Step 3: 實作**（強制推送不記入復原；`untracked` 包住以免遠端追蹤參照變動被當成 Kumiko 外的步驟）

- [ ] **Step 4: 跑測試確認通過**　Run: `pnpm test:rust`

- [ ] **Step 5: Commit** `git commit -m "提交操作：推送被拒說明與強制推送"`

### Task 4: 前端純邏輯與 API

**Files:**
- Create: `src/commitActions.ts`、`src/commitActions.test.ts`
- Modify: `src/api.ts`（型別與呼叫）

**Interfaces:**
- Consumes: Task 1–3 的指令與欄位（camelCase）
- Produces（`src/commitActions.ts`）：
  - `export type ActionKind = "pick" | "revert" | "reset"`；`export type ResetMode = "soft" | "hard"`
  - `export function menuState(p: ActionPreview): { pick: string | null; revert: string | null; reset: string | null; resetLabel: string; resetDanger: boolean }`——值是停用原因、null 表示可用；`resetLabel` 為「把 <分支> 退回到這裡…」（`inHead`）或「把 <分支> 移到這裡…」
  - `export function actionCopy(kind: ActionKind, p: ActionPreview, sha: string, mode: ResetMode, dirty: boolean): ActionCopy`
  - `export interface ActionCopy { title: Rich; lead: Rich; steps: Rich[]; note: string | null; danger: boolean; confirm: string | null; leave: { shown: CommitLine[]; more: number } ; warnPushed: number; safe: string; ok: string; canSoft: boolean }`（`Rich` 從 `merge.ts` 匯入；`confirm` 是勾選框文字，null 表示不用勾）
  - `export function isPushRejected(msg: string): boolean`（含 `rejected` 且含 `non-fast-forward` 或 `fetch first`）
  - `export function autoStashOf(stashes: Stash[]): Stash | null`（訊息含 `AUTO_STASH_MSG` 或 `ACTION_STASH_MSG`）
  - `export const ACTION_STASH_MSG = "Kumiko：操作前自動存入"`
  - `api.ts`：`actionPreview(repo, sha)`、`cherryPick(repo, sha, stash)`、`revertCommit(repo, sha, stash)`、`resetTo(repo, sha, hard)`、`pushRejection(repo)`、`forcePush(repo, lease)`

- [ ] **Step 1: 寫失敗的測試**（`commitActions.test.ts`，用假的 `ActionPreview`）
  - `menuState`：`inHead` → `pick === "已經在 main 上了"`；`isMerge && !inHead` → `pick === "合併提交不能複製"`；`!inHead` → `revert === "不在目前分支 main 上"`；`isHead` → `reset === "main 已經在這裡了"`；`branch: null` → `reset === "目前不在分支上"`、`pick === null`；`operation: "合併"` → 三個都是「先完成或中止進行中的合併」；`!inHead` → `resetLabel === "把 main 移到這裡…"`、`resetDanger`。
  - `actionCopy("reset", 非祖先, …, "soft")` → `canSoft === false` 且結果按 hard 產生（`danger`）。
  - `actionCopy("reset", …, "hard")` → `confirm === "我了解上面紅字列出的會被丟掉"`、`ok === "丟掉並退回"`；soft → `confirm === null`、`ok === "退回"`。
  - 離開 8 筆 → `leave.shown.length === 5`、`leave.more === 3`；其中 2 筆 pushed → `warnPushed === 2`。
  - `dirty` 為 true 時揀選、反轉、soft 的 `steps[0]` 含「自動存入暫存區」；hard 不含。
  - 分離 HEAD 時揀選的 lead 用「目前的 HEAD」代替分支名。
  - `isPushRejected("! [rejected] main -> main (non-fast-forward)") === true`；`isPushRejected("Permission denied") === false`。
  - `autoStashOf` 找得到兩種訊息、其他回 null。

- [ ] **Step 2: 跑測試確認失敗**　Run: `pnpm test commitActions`

- [ ] **Step 3: 實作**——說明文字照 `design/commit-actions.html` 的 `spec()`、`resetBody()`、`pushBody()` 逐字搬（把 `<b>` 改成 `Rich` 的 `{ b }`）。

- [ ] **Step 4: 跑測試確認通過**　Run: `pnpm test`　Expected: 全部通過

- [ ] **Step 5: Commit** `git commit -m "提交操作：前端說明文字與停用判斷"`

### Task 5: 選單停用項目、確認窗與示意圖

**Files:**
- Modify: `src/components/ui.tsx:41-73`（`MenuItem` 加 `disabled?: string`、`danger?: boolean`）、`src/styles/app.css:213-216`
- Create: `src/components/ActionConfirm.tsx`、`src/components/ActionDiagram.tsx`、`src/components/PushRejected.tsx`、`src/styles/actions.css`

**Interfaces:**
- Consumes: Task 4 的 `actionCopy`、`ActionCopy`、`Rejection`
- Produces:
  - `MenuItem` 一般項目加 `disabled?: string`（有值時灰色、不可點，下面一行小字顯示原因）、`danger?: boolean`（紅字）
  - `<ActionConfirm view kind preview sha mode dirty anchor busy active onMode(mode) onOk() onClose() />`——外框、鍵盤（Esc 取消；不需勾選時 Enter 確定）、點外面關閉，照 `MergeConfirm` 的 A／B／C；B 的錨點是右鍵那一列的 `DOMRect`
  - `<ActionDiagram kind mode leave join after />`——示意圖，風格同 `MergeDiagram`（新節點用 accent 實心，揀選加虛線連回原提交；soft 拿掉的節點虛線灰圈、hard 紅叉）
  - `<PushRejected view rejection busy active onForce() onPull() onClose() />`

- [ ] **Step 1: 實作元件與樣式**，對照小樣三種版面、紅色上框（`.danger`）、勾選框才啟用紅色按鈕。
- [ ] **Step 2: 型別檢查**　Run: `pnpm tsc --noEmit`（或專案的 build 指令）　Expected: 無錯誤
- [ ] **Step 3: 自查畫面**：照 HANDOFF「截圖自查做法」在 worktree 暫放 harness 以假資料渲染 A／B／C 與紅色窗，`npx vite --port 1430` 看過後刪掉 harness（Mac 用 Chrome／Safari headless 或 `screencapture` 皆可，看不到就跳過並在交接註明）。
- [ ] **Step 4: Commit** `git commit -m "提交操作：確認窗、示意圖與選單停用項目"`

### Task 6: RepoView 接線

**Files:**
- Modify: `src/RepoView.tsx:279-288`（`onContext`）、`:360-410`（中止／繼續後的 `offerPop`）、`:620`（推送按鈕）、`:688-737`（確認窗掛載處）

**Interfaces:**
- Consumes: Task 4 的 api 與 `menuState`、`autoStashOf`；Task 5 的元件

- [ ] **Step 1: 右鍵**：`onContext` 先 `api.actionPreview(repo.root, hash)`，再開選單；在「切換到這個提交」與分隔線之後插入三項（`menuState` 的停用原因與 `resetLabel`、`resetDanger`），點了把 `{kind, sha, preview, mode, anchor}` 放進新的 state `acting`（重設時 `mode` 預設 `inHead ? "soft" : "hard"`）。
- [ ] **Step 2: 執行**：`doAction()` 照 `doMerge`：揀選／反轉傳 `stash = preview.dirtyFiles.length > 0`；重設傳 `hard`；衝突時 toast「…有衝突，解決後按『完成』」並開第一個衝突檔；`popFailed` 報錯；成功 toast 照小樣文字。`offerPop` 改用 `autoStashOf`，標題「取出操作前存入的變更？」（合併的暫存仍用原標題）。
- [ ] **Step 3: 推送被拒**：推送按鈕的 `run("push", …)` 失敗且 `isPushRejected(errText(e))` 時改呼叫 `api.pushRejection`，有結果就開 `PushRejected`（不顯示原錯誤 toast）；強制推送走 `run("push", () => api.forcePush(root, lease), "已強制推送到 <上游>")`；「先拉取合併」走現有的拉取。
- [ ] **Step 4: 驗證**　Run: `pnpm test && pnpm test:rust`　Expected: 全部通過；`pnpm tauri dev --config '{"build":{"devUrl":"http://localhost:1440","beforeDevCommand":"pnpm vite --port 1440 --strictPort"}}'` 能啟動。
- [ ] **Step 5: 練習儲存庫**：在 scratchpad 寫 `提交操作練習/重來.sh`，建出小樣的情境（main 有已推送與未推送的提交、feature/login、一個合併提交、一個會衝突的揀選、一個推送會被拒的狀況）。
- [ ] **Step 6: Commit** `git commit -m "提交操作：接上提交圖右鍵與推送被拒"`

### Task 7: 文件與交接

**Files:**
- Modify: `PLAN.md`（8–11 打勾、進度加一行）、`HANDOFF.md`（新增「提交右鍵選單」段落：檔案位置、`ACTION_STASH_MSG`、練習儲存庫腳本位置；「下一步」改成 25 設定頁面）

- [ ] **Step 1: 更新文件**
- [ ] **Step 2: Commit** `git commit -m "交接：提交右鍵選單"`
- [ ] **Step 3: 請 user 實測**：只給一兩個動作（例如「在練習儲存庫對 feature/login 的提交按右鍵→複製到 main」「把 main 退回兩筆再推送，看紅色警告」），user 確認後 `--no-ff` 合回 main。
