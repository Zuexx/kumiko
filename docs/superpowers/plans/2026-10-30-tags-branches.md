# 標籤與分支 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Kumiko 裡建立／刪除／推送標籤、幫本機分支改名（可連遠端一起改）、設定或取消上游；側欄標出只在本機的標籤與沒有上游的分支；A 對話框／B 就地兩種樣式用設定切換。

**Architecture:** 後端在 `commands.rs` 加七個指令（寫入走 git CLI，網路指令經 `run`／`git` 自動帶帳號權杖）；`undo.rs` 加 `Kind::RenameBranch`。前端純邏輯放新檔 `src/refEdit.ts`，元件放 `src/components/RefEdit.tsx`，接進 `RepoView.tsx` 的右鍵選單、`Sidebar.tsx`、`CommitGraph.tsx`、設定頁。

**Tech Stack:** Tauri 2、Rust（git2、git CLI）、React＋TypeScript、vitest。

**Spec:** `docs/superpowers/specs/2026-10-30-tags-branches-design.md`　**小樣:** `design/tags-branches.html`

## Global Constraints

- 遠端選擇（spec「遠端」）：分支有上游用上游的遠端；否則 `origin`，沒有就第一個遠端。後端共用一個 `pick_remote(repo, branch: Option<&str>) -> Option<String>`，`push` 指令改用它（行為不變）。
- 推送／刪除遠端的指令要照實回報到哪一步：本機成功、遠端失敗時**不能**回 `Err`（那會讓前端以為整個沒做），要回 `Ok` 並帶遠端錯誤。
- 刪除遠端（標籤或分支）只在使用者明確勾選／選擇時才做；預設值依 spec（刪標籤「也從 origin 刪除」預設不勾；改名有開著的 PR 時預設「只改本機」）。
- 標籤參照一律寫全名 `refs/tags/<名稱>` 傳給 push，避免和同名分支混淆。
- 介面文字一律繁體中文；遠端名稱寫實際名稱，不寫死「origin」。
- 新設定：`kumiko.refEditView`（`"A" | "B"`，預設 `"A"`）、`kumiko.tagPush`（預設 `true`）。
- 從 main 切 `feat/tags-branches`，在 git worktree 開發（user 常開著主目錄的 Kumiko），完成後 `--no-ff` 合回。
- TDD：後端 `pnpm test:rust`（`commands_tests.rs`，用 `with_remote` 建裸儲存庫當遠端），前端 `pnpm test`。跑 cargo 前 `export PATH="$HOME/.cargo/bin:$PATH"`。
- 觀感改動完成後截圖給 user 確認（我不能截圖時，請 user 截）。

## Review Focus

1. 改名時遠端刪舊名稱失敗：本機已改、新名稱已推送，回報要寫清楚，不可顯示成功。（Task 3 `rename_remote_delete_fails_reports_step`）
2. 改名有開著的 PR：預設「只改本機」，選遠端時紅字列出會關閉的 PR。（Task 5 `renamePlan` 測試）
3. 刪標籤沒勾「也從遠端刪除」時遠端標籤必須還在。（Task 2 `delete_tag_local_only_keeps_remote`）
4. 遠端標籤查詢失敗 → 「不知道」，側欄不顯示雲朵斜線，刪除確認窗照樣給勾選。（Task 1、Task 5）
5. 復原改名後上游設定也回來。（Task 4 `undo_rename_restores_upstream`）

---

### Task 1: 後端：遠端選擇、名稱檢查、遠端標籤

**Files:** Modify `src-tauri/src/commands.rs`、`src-tauri/src/lib.rs`；Test `src-tauri/src/commands_tests.rs`

**Interfaces:**
- `fn pick_remote(repo: &str, branch: Option<&str>) -> Option<String>`（內部用，`push` 改用它）
- `#[tauri::command] check_ref_name(repo, kind: String /* "tag" | "branch" */, name: String) -> Result<Option<String>, String>`：空白 → 「請輸入名稱」；格式不合（`git check-ref-format refs/tags/<n>` 或 `--branch <n>`）→「名稱不能有空格、~ ^ : ? * [ \ 或 ..」；已存在 →「已經有叫 <n> 的標籤／分支」；沒問題 `None`。
- `#[tauri::command] remote_tags(repo) -> Result<Option<Vec<String>>, String>`：沒有遠端 → `Some(vec![])`；`git ls-remote --tags <遠端>` 失敗 → `None`；去掉 `^{}` 結尾、去重。

- [ ] **Step 1: 失敗的測試**：`pick_remote_prefers_upstream_then_origin`、`check_ref_name_cases`（空白、`a b`、`a..b`、已存在、OK）、`remote_tags_lists_pushed`（推一個附註標籤，回來的名稱沒有 `^{}`）、`remote_tags_none_when_unreachable`（遠端網址改成不存在的路徑）。
- [ ] **Step 2:** 實作，`lib.rs` 註冊；`push` 改用 `pick_remote`，現有 push 測試照樣通過。
- [ ] **Step 3: Commit** `標籤與分支：遠端選擇、名稱檢查、遠端標籤`

### Task 2: 後端：建立、推送、刪除標籤

**Files:** 同 Task 1

**Interfaces:**
- `#[derive(Serialize)] struct RemoteStep { remote: String, error: Option<String> }`
- `create_tag(repo, name, target, message: Option<String>, push: bool) -> Result<Option<RemoteStep>, String>`：先跑名稱檢查（有錯回 `Err`）；`message` 有字就 `git tag -a <n> -F - <target>`（stdin），否則 `git tag <n> <target>`；`push` 且有遠端時 `git push <遠端> refs/tags/<n>`，失敗放進 `RemoteStep.error`。
- `push_tag(repo, name) -> Result<String /* 遠端名 */, String>`
- `delete_tag(repo, name, remote: bool) -> Result<Option<RemoteStep>, String>`：`git tag -d`，`remote` 時 `git push <遠端> --delete refs/tags/<n>`。

- [ ] **Step 1: 失敗的測試**：`create_lightweight_tag`（`git cat-file -t` 是 commit）、`create_annotated_tag_with_message`（是 tag，訊息含中文）、`create_tag_and_push`（遠端有）、`create_tag_push_fails_keeps_local`（遠端路徑壞掉 → `Ok(Some(error))`、本機標籤在）、`create_tag_rejects_bad_name`、`delete_tag_local_only_keeps_remote`、`delete_tag_with_remote`、`push_tag_pushes_only_that_tag`（另一個本機標籤沒被推上去）。
- [ ] **Step 2:** 實作、註冊。
- [ ] **Step 3: Commit** `標籤：建立、推送、刪除`

### Task 3: 後端：分支改名、設定上游

**Files:** 同 Task 1

**Interfaces:**
- `rename_branch(repo, old, new, remote: bool) -> Result<RenameResult, String>`；`struct RenameResult { pushed: Option<Result<(), String>>, deleted_old: Option<Result<(), String>> }`（序列化成 `{ pushed: {ok}|{err}|null, … }`，形狀實作者定，但三種結果都要分得出來）。
  - 本機：`git branch -m <old> <new>`（包在 `track(Kind::RenameBranch, Detail{from: old, to: new})`，Task 4 補 Kind）。
  - `remote` 為真時：要求上游分支名＝`old`，否則 `Err("上游名稱和分支不同，只能改本機")`；`git push -u <遠端> <new>`，成功才 `git push <遠端> --delete <old>`。
- `set_upstream(repo, branch, upstream: Option<String>) -> Result<(), String>`：`Some` → `--set-upstream-to=<u> <branch>`；`None` → `--unset-upstream <branch>`。
- `Ref` 加 `remote_head: bool`（遠端分支是不是該遠端 `HEAD` 指向的），供前端判斷預設分支。

- [ ] **Step 1: 失敗的測試**：`rename_local_only_keeps_upstream`（仍追蹤 `origin/old`）、`rename_current_branch`（HEAD 跟著）、`rename_with_remote`（遠端有 new、沒有 old，上游是 `origin/new`）、`rename_remote_delete_fails_reports_step`（用 pre-receive hook 拒絕刪除 → `pushed` 成功、`deleted_old` 失敗、本機已改名）、`rename_refuses_remote_when_upstream_differs`、`set_and_unset_upstream`、`refs_marks_remote_head`。
- [ ] **Step 2:** 實作、註冊。
- [ ] **Step 3: Commit** `分支：改名、設定上游`

### Task 4: 復原：分支改名

**Files:** Modify `src-tauri/src/undo.rs`、`src/undo.ts`；Test `src-tauri/src/undo_tests.rs`、`src/undo.test.ts`

- [ ] **Step 1: 失敗的測試**：`undo_rename_restores_upstream`（改名後復原：名稱回來、上游設定回來、HEAD 若在該分支也回來）、`redo_rename`；前端 `stepText` 對 `renameBranch` 回「把分支 a 改名成 b」，遠端改過時效果說明含「遠端的名稱不會改回來」（Detail 用 `remote` 欄位記遠端名，有值代表遠端也改過）。
- [ ] **Step 2:** `Kind::RenameBranch`；`apply` 裡對它特別處理：`git branch -m <to> <from>`（重做反過來），不走 `plan`。
- [ ] **Step 3: Commit** `復原：分支改名`

### Task 5: 前端純邏輯 `src/refEdit.ts`

**Files:** Create `src/refEdit.ts`、`src/refEdit.test.ts`；Modify `src/api.ts`（新指令與 `Ref.remoteHead`）

**Interfaces:**
- `suggestTags(names: string[]): { fill: string; latest: string | null; others: string[] }`（規則見 spec「建立標籤」）
- `localTagName(name: string, existing: string[]): string | null`（前端即時檢查，同 `check_ref_name` 的文字；後端仍會再檢查）
- `upstreamChoices(branch: Ref, refs: Ref[], query: string): { name: string; same: boolean; current: boolean }[]`（同名第一、其餘依名稱；搜尋不分大小寫）
- `renamePlan(branch: Ref, refs: Ref[], openPrs: { number: number; head: string }[]): { ask: boolean; remote: string | null; disabled: string | null; closes: number[]; defaultRemote: boolean }`
- `cloudSlash(r: Ref, remotes: string[], remoteTags: Set<string> | null): boolean`
- `loadRefEditView`／`saveRefEditView`、`loadTagPush`／`saveTagPush`（照 `settings.ts` 的 try/catch 寫法）

- [ ] **Step 1: 失敗的測試**：每個函式的 spec 案例（`v0.1.0-beta.1` → fill `v0.1.0-beta.2`、others `[v0.1.0]`；`v0.1.0` → `v0.1.1`、`[v0.2.0, v1.0.0]`；沒有 `v` 的保留；沒有版號 → `v0.1.0`；建議已存在時跳過；`renamePlan` 的預設分支停用、開著 PR 時 `defaultRemote=false` 與 `closes`；`cloudSlash` 在 `remoteTags=null`、沒有遠端、`gone` 時都是 false）。
- [ ] **Step 2:** 實作。
- [ ] **Step 3: Commit** `標籤與分支：前端純邏輯`

### Task 6: 設定頁

**Files:** Modify `src/settings.ts`、`src/settings.test.ts`、`src/components/SettingsPage.tsx`、`src/App.tsx`（把設定傳進 `RepoView`）

- [ ] **Step 1: 失敗的測試**：`SETTING_DEFAULTS.refEditView === "A"`；「編輯與確認」分類含 `refEditView`；`LAYOUT_SETTINGS.refEditView` 有 A、B 兩個選項與縮圖。
- [ ] **Step 2:** 實作（標題「標籤與分支的編輯方式」，提示「建立標籤、改名、設定上游時用對話框還是就地編輯。」）。
- [ ] **Step 3: Commit** `設定頁：標籤與分支的編輯方式`

### Task 7: 樣式 A：對話框與右鍵選單

**Files:** Create `src/components/RefEdit.tsx`；Modify `src/RepoView.tsx`、`src/components/Sidebar.tsx`、樣式檔

- [ ] **Step 1:** 遠端標籤 hook：打開儲存庫、擷取、建立／推送／刪除標籤後呼叫 `remote_tags`，結果放 state（`null` 代表不知道）。
- [ ] **Step 2:** `TagDialog`、`DeleteTagDialog`、`RenameDialog`、`UpstreamDialog`（版面照小樣 A）；完成／部分失敗的訊息照 spec。
- [ ] **Step 3:** 右鍵選單：提交圖加「在這裡加標籤…」；分支加「在這裡加標籤…」「改名…」（本機）「設定上游…」（本機）；標籤選單改成 spec 的順序。
- [ ] **Step 4:** 側欄雲朵斜線（`cloudSlash`，滑過去說明）。
- [ ] **Step 5:** `pnpm test`、`pnpm test:rust`、`pnpm tsc --noEmit`（或專案現有的型別檢查）都過。
- [ ] **Step 6: Commit** `標籤與分支：對話框、右鍵選單、側欄標示`

### Task 8: 樣式 B：就地編輯

**Files:** Modify `src/components/RefEdit.tsx`、`Sidebar.tsx`、`CommitGraph.tsx`、`RepoView.tsx`

- [ ] **Step 1:** 提交圖該列的虛線標籤輸入框＋說明／推送小卡片（Enter 建立、Esc 或點外面取消）。
- [ ] **Step 2:** 側欄名稱就地改名（全選）＋問遠端的小卡片。
- [ ] **Step 3:** 設定上游的小清單（點一下就設定）。
- [ ] **Step 4:** 錯誤顯示在小卡片裡，不關卡片。
- [ ] **Step 5: Commit** `標籤與分支：就地編輯`

### Task 9: 文件與實測

- [ ] **Step 1:** `HANDOFF.md`：新增「標籤與分支」段（指令、檔案、已知限制）；現況與下一件事改成 14–16 查歷史。
- [ ] **Step 2:** `PLAN.md`：待辦 12、13 劃掉並寫完成日期；「目前進度」加一行。
- [ ] **Step 3: Commit** `交接：標籤與分支`
- [ ] **Step 4: user 實測**（用 `Zuexx/kumiko-pr-test`）：A、B 各做一次建標籤（輕量＋附註、勾／不勾推送）、刪標籤（勾／不勾遠端）、改名（只改本機／遠端一起改，含有開著 PR 的分支）、設定與取消上游；復原改名；截圖確認觀感。
- [ ] **Step 5:** user 確認後 `--no-ff` 合回 main。
