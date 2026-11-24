# 整理提交 Implementation Plan

**Goal:** 不提 rebase 的「整理提交」：把目前分支上還沒推送的提交合併、改訊息、調順序、丟掉，套用前看得到前後圖解，衝突進現有衝突編輯器，套用後「復原上一步」一次退回。

**Spec:** `docs/specs/2026-11-23-organize-commits-design.md`（user 已確認）　**小樣:** `design/organize.html`（A／B／C 都留，預設 A）

**Architecture:** 後端新檔 `src-tauri/src/organize.rs`（範圍、套用、繼續時的標記），`undo.rs` 加 `Kind::Organize`，`commands.rs` 的 `continue_operation`／`abort_operation`／`status` 各接一個鉤子。前端純邏輯 `src/organize.ts`，元件 `src/components/Organize.tsx`（清單、工具、摘要、圖解共用，外面包 A／B／C），接進 `RepoView.tsx`（盡量只加幾行）、`CommitGraph` 右鍵、指令面板、設定頁。

## 做法比較（跨函式邊界，先比再選）

| | A. `git rebase -i` ＋ Kumiko 準備待辦與訊息（**選這個**） | B. 自己用 git2 一筆筆重建提交再 `update-ref` | C. `rebase -i` 但訊息用 `exec git commit --amend -F` |
|---|---|---|---|
| 衝突 | git 停在 rebase，現有衝突編輯器、`continue_operation`、`abort_operation` 直接能用 | 要自己做一套停下／繼續／放棄，關 app 再開也要能接 | 同 A |
| hooks、簽章 | 跟命令列 `rebase -i` 一樣 | 都不會跑 | `commit --amend` 會多跑 pre-commit |
| autostash | `--autostash`，放回衝突時 git 自己存進 stash 清單 | 自己做 | 同 A |
| 風險 | 編輯器要在 Windows 的 git 附的 sh 裡跑 | 程式量最大 | 待辦清單多一倍行數；衝突停在 exec 前後比較難懂 |

選 A（修根因／偷懶守則：重用 git 本來的停下、繼續、放棄，不自己做一套）。B 和規格「衝突進衝突編輯器、關 app 再開看得到」衝突；C 留作 Windows 不穩時的備案（規格已允許，改的話要在規格補 hooks 差異）。

### 已實測的前提（11/24，暫存目錄真的儲存庫，macOS git）
- `GIT_SEQUENCE_EDITOR="cat '<todo>' >"` 能把待辦整個換掉。
- 訊息編輯器讀 `$(git rev-parse --git-path rebase-merge)/done` 最後一行的提交編號，找 `kumiko/organize/msgs/<編號>`，有就寫進 `$1`，沒有就不動（等於保留 git 準備好的訊息）。
  - `reword` 正常；`pick X` ＋ `fixup Y` 保留 X 的訊息、不開編輯器。
  - 衝突停在 `reword` 那筆 → 解決後 `rebase --continue`（帶同樣的 `GIT_EDITOR`）→ 新訊息有套上。
  - 衝突停在一般 `pick` → 繼續後訊息不變（編輯器找不到檔案，不動）。
  - `--autostash` 做完改動放回來。
- **還沒驗**：Windows（git 附的 sh 跑 `editor.sh`、路徑有空格／反斜線）。實作時 Rust 測試在 Windows CI 上會跑到，CI 過才算數。

## 資料形狀

### 後端（`organize.rs`）
```rust
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct OrgCommit { sha: String, subject: String, body: String, files: Vec<String> /* 前 3 個 */, more_files: u32 }

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct Locked { sha: String, subject: String, reason: &'static str /* "pushed" | "merge" */ }

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct OrgRange {
    branch: String,           // 目前分支
    head: String,             // 打開時的 HEAD，套用時比對
    base: Option<String>,     // 最舊那筆的父提交；None＝到根提交（--root）
    base_label: String,       // 圖解底部的字：上游名稱、主幹名稱或範圍起點的短編號
    commits: Vec<OrgCommit>,  // 新的在前，最多 100
    older: u32,               // 超過 100 筆、這次不能整理的筆數
    locked: Vec<Locked>,      // 最多 3 筆
    shared: Vec<(String, u32)>, // 其他本機分支也包含其中幾筆
    blocked: Option<String>,  // 不能打開的原因（分離 HEAD、進行中的操作、沒有可整理的）
}

#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct Group { shas: Vec<String> /* 由舊到新 */, message: Option<String> /* 完整新訊息；None＝不改 */, drop: bool }
```
- `organize_range(repo) -> OrgRange`；`organize_count(repo) -> u32`（工具列按鈕用，只算筆數，同一套範圍）。
- `organize_commits(repo, head, base, groups: Vec<Group> /* 新順序，由舊到新 */) -> OrgResult { before: u32, after: u32, emptied: u32, stopped: bool }`。
- 範圍規則（規格「未推送的範圍」）：`rev-list --first-parent HEAD --not --remotes` 再加 `--not` 主幹（`main/master/development/develop/trunk` 的本機或 `origin/` 版本，跟 `src/refs.ts` `BASE_NAMES` 同一份名單）與主幹的上游；**目前分支自己是主幹時不排除它**（否則在沒遠端的 main 上永遠是 0 筆）。從新到舊走，遇到第一個合併提交就停，它和之後最多 2 筆放 `locked`。
- 待辦轉換（Group → todo 行）：
  - `drop` → `drop <sha>`（每筆）
  - 一筆、`message` 為 None → `pick`；有 → `reword`（寫 `msgs/<sha>`）
  - 多筆 → 第一筆 `pick`／`reword`（訊息寫在第一筆的 sha 上），其餘 `fixup`。前端給的訊息是最早那筆的（或改過的），所以 fixup 保留第一筆訊息就是要的結果，不用 squash 編輯器。
- 指令：`git -c rebase.updateRefs=false -c rebase.autoSquash=false -c rebase.missingCommitsCheck=ignore -c rebase.abbreviateCommands=false rebase -i --autostash --empty=drop <base|--root>`，env `GIT_SEQUENCE_EDITOR`、`GIT_EDITOR` 指向 `<gitdir>/kumiko/organize/` 裡的兩個腳本（路徑用 `/`、單引號包）。`updateRefs=false` 一定要：規格說其他分支不跟著改。

### 標記檔 `<gitdir>/kumiko/organize/`
```
todo          待辦清單
editor.sh     訊息編輯器（上面實測的版本）
msgs/<sha>    要換上的訊息
state.json    { orig_head, branch, before: undo::State, m0: Option<Mark>, detail: Detail }
```
- 套用前寫好；rebase 完成 → `undo` 記一筆 `Organize`、刪整個資料夾；停在衝突 → 留著，並 `cover` 這段 reflog（跟 `track_if` keep=false 一樣）。
- `continue_operation` 的 rebase 分支：`organize::pending(repo)` 找到 state.json 且 `rebase-merge/orig-head` 等於 `orig_head` → 用同一組 env 跑 `rebase --continue`；跑完 rebase 不在了就用 state.json 的 `before`、`m0` 記成 `Organize` 並刪資料夾；又停下就只 cover。對不上（使用者在終端機自己放棄過）→ 刪掉舊標記，照原本流程。
- `abort_operation`：rebase 放棄後刪標記。
- `undo.rs` 需要一個 `pub fn record_from(repo, kind, detail, before: State, m0: Option<Mark>)`（現在的 `record` 是私有、before 要現抓），`track_with` 改成呼叫它（行為不變）。

### 進度
`Status` 加 `organize: Option<(u32, u32)>`（`msgnum`、`end`），只有標記對得上時才有；前端 `Detail.tsx` 的進行中區塊顯示「整理提交中：第 3／5 筆」、按鈕寫「繼續整理」「放棄整理」。

### 復原
`Kind::Organize`（不是 soft）：`plan()` 會對目前分支做 `reset --keep`，跟「把分支退回這裡」一樣保護未提交的改動，不用另外寫。`Detail.subject` 放「6 → 4」，時間軸顯示「整理提交（6 → 4）」（`src/undo.ts` 的標籤表加一項，含英文）。

### 前端（`src/organize.ts`，純函式、不可變）
```ts
export interface OrgItem { ids: string[] /* 由舊到新，ids[0] 是最早那筆，當 key */; msg: string /* 第一行 */; body: string; orig: string; drop: boolean; files: string[] }
export interface OrgState { items: OrgItem[] /* 新的在前 */; past: OrgItem[][] /* 視窗內 ⌘Z */ }
init(commits): OrgState
squash(s, keys)    // 2 筆以上、不用相鄰；放到最早那筆的位置；訊息用最早那筆
unsquash(s, key)   // 拆回原本的幾筆，依原本順序放在同一個位置
move(s, key, dir)  // 上移／下移；moveTo(s, key, toIndex) 給拖曳用
toggleDrop(s, keys); reword(s, key, msg); reset(s); undo(s)
chip(item, origOrder)        // "keep" | "squash" | "reword" | "move" | "drop"
summary(s, origOrder)        // { before, after, groups, rewords, drops, moved, changed }，文字在元件裡用 tr 組
toGroups(s, commits)         // 反轉成由舊到新、轉成後端的 Group[]；message：改過或合併時給「msg + 原本 body」，沒變給 null
```
- 「換位置」判斷：去掉丟掉的之後，留下的 key 順序跟原本不一樣。
- 改訊息只改第一行，內文保留（規格）。

## 工作單位（每個先寫失敗的測試 → 實作 → 提交）

1. **Rust 範圍**：`organize_tests.rs`：有遠端只列未推送；沒遠端不含主幹；在主幹上沒遠端時列主幹自己的；遇合併提交停；>100 的 `older`；`shared`；`blocked`（分離 HEAD、進行中的 rebase）。
2. **Rust 套用**：合併相鄰／不相鄰、改舊訊息（內文保留）、調順序、丟掉、變空的丟掉（`emptied`）、有未提交改動做完還在、HEAD 變了拒絕、使用者設定不影響（`core.editor=false`、`sequence.editor=false`、`rebase.updateRefs=true` 時其他分支不動、`commit.gpgsign=true`＋`gpg.program` 指向會成功的假腳本）。
3. **Rust 衝突與復原**：調順序造成衝突 → `stopped`、`status.organize` 有進度；`continue_operation` 完成後時間軸有一筆 `Organize`；`abort_operation` 後分支、工作目錄、stash 跟原本一模一樣、標記刪掉；autostash 放回衝突時改動在 stash 清單；復原／重做 `Organize`；終端機自己放棄後的舊標記不影響下一次 `continue_operation`。
4. **前端純邏輯**：`organize.test.ts` 照上面函式清單逐一測（使用者看得到的結果：順序、chip、摘要數字、toGroups 輸出）。
5. **設定**：`kumiko.organizeView`（`"A"|"B"|"C"`，預設 A），`settings.ts` 的「版面」加一列與三張縮圖（照 `mergeView` 的寫法）；`settings.test.ts` 補預設值。
6. **元件** `Organize.tsx`：清單（拖曳 ⋮⋮、勾選、點／⌘點、雙擊改訊息、Enter／Esc）、工具列、摘要（紅字丟掉、衝突提醒、固定的復原提示）、前後圖解、鎖住區、⌘Z。A 用現有對話框外殼；B 放在提交圖區上方、圖變淡；C 放右欄（取代提交詳情）。照小樣的樣式寫進 `src/styles`。
7. **接線**：工具列「整理提交 N」放推送旁（N 來自 `organize_count`，refs／status 更新時重抓，0 筆不顯示）；提交圖右鍵「從這裡開始整理提交…」（只在範圍內的提交出現，打開時先選好那筆）；指令面板「整理提交…」；不能打開時停用並在 title 寫原因。套用成功 toast「已整理：6 筆 → 4 筆」（有 emptied 加一句），提交圖選到新的最新一筆；停在衝突就關視窗、照現有流程顯示衝突。
8. **i18n**：所有新字包 `tr`，`src/locales/en.ts` 加英文（“Clean up commits”）；`i18n.coverage.test.ts` 要過。後端訊息用 `tr!`。
9. **e2e**：`e2e/flows/organize.ts`（4 筆未推送 → 合併兩筆、改一則 → 套用 → 檢查 → 復原 → 檢查；A／B／C 各截一張）。這台 Mac 跑不了，寫好列進驗收清單。
10. **審查**：動到 git 操作與復原 → 必須開獨立審查 session（`/next-session` 審查模式，先向 user 申請）。
11. `pnpm build && pnpm test && pnpm test:rust` 全過 → `--no-ff` 合回 main → 更新 PLAN.md、HANDOFF.md。

## Review Focus
1. 任何路徑都不能丟改動：放棄後跟原本一模一樣；autostash 衝突時改動在 stash 清單（單位 3）。
2. 其他分支不跟著動（`rebase.updateRefs=true` 的使用者，單位 2）。
3. 關 app 再開、或在終端機自己繼續／放棄之後，標記不會讓下一次操作做錯事（單位 3）。
4. 範圍不會碰到已推送或主幹上的提交（單位 1）。
5. Windows：`editor.sh` 在 git 附的 sh 裡跑得動（CI 的 windows 跑 Rust 測試）。
