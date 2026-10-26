# Gitlane 交接（2026-10-26）

先讀 PLAN.md（原則、開發規則、進度），再讀這份。

## 現況
- main 最新：合併逐行暫存（c9eaca3）。工作目錄乾淨。
- 測試：前端 vitest 76 項、後端 Rust 62 項全過。
- 已完成並經 user 確認：歡迎頁、拿掉水墨線條、分支聚焦修正（非聚焦分支的線不再亮）、逐行暫存。

## 下一步：衝突編輯器（PLAN 第 3 項）
- 從 main 切 `feat/conflict-editor`，先寫失敗測試再實作，完成後 `--no-ff` 合回 main。
- 觀感先出小樣讓 user 選，再寫正式畫面。
- 目前衝突檔在 `App.tsx` 的 `onFile` 裡 `ops` 是 undefined（不能逐行操作），衝突編輯器從這裡接。
- 之後：拖放合併／重定基底、互動式重定基底、多儲存庫分頁、PR 整合。

## 程式地圖（重點檔案）
- `src-tauri/src/commands.rs`：所有後端指令；讀取走 git2，寫入走 git CLI。新指令要在 `lib.rs` 註冊。
- `src-tauri/src/commands_tests.rs`：後端測試，在暫存目錄建真的儲存庫。輔助函式 `Tmp`、`sh`、`init_repo`、`write`、`run`、`commit_file`、`head`、`with_remote`、`clone_of`。`isolate_git_config()` 隔離使用者的全域 git 設定。
- `src/api.ts`：前端呼叫後端的包裝。
- `src/graph.ts`：提交圖車道配置、`focusBranch`（聚焦集合，含已合併分支找合併點）、`edgeLit`。
- `src/patch.ts`：逐行暫存的部分修補產生器 `buildPatch`；`patch.test.ts` 用真的 git apply 驗證。
- `src/diff.ts`、`src/filetree.ts`、`src/wip.ts`、`src/refs.ts`：從元件抽出的純邏輯，各有測試。
- `src/components/DiffView.tsx`：差異檢視＋選行（點行號、拖曳、按住上檔鍵延伸、Esc 先清選取再關閉）。
- `src/App.tsx`：主狀態；`applyLines` 處理逐行暫存／取消暫存／捨棄（新檔先 `intent_to_add`）。

## 已知坑
- 回覆 user 一律繁體中文，術語也盡量中文（user 已多次抱怨）。
- 切換分支後 Vite 會送舊模組或舊樣式，畫面空白或跑版：`find src -type f \( -name "*.ts" -o -name "*.tsx" -o -name "*.css" \) -exec touch {} +`。
- 改支線時用 git worktree，不要切 user 工作目錄的分支（user 一直開著視窗看）。
- user 自己開著 Gitlane（佔 1420 埠、沒開除錯埠），我這邊無法另開一份截圖；需要看畫面就請 user 截圖。
- Python heredoc 寫中文會因 Windows 編碼亂掉：中文內容用 Edit 工具。
- git apply 測試要加 `-c core.autocrlf=false`。
- 逐行操作只對「進行中的變更」有效，歷史提交的差異沒有按鈕（user 曾誤會）。
- 試驗用儲存庫（有未提交變更）：`C:\Users\Zuexx\AppData\Local\Temp\claude\D--Labs-agent-projects\7378c741-9306-4ca1-8c20-278eecf5bdcc\scratchpad\逐行暫存試驗`（暫存目錄，可能被清掉，需要時重建）。
