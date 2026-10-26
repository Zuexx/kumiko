# Gitlane

自用 Git 圖形工具，目標是 GitKraken 的觀感，取代漲價後的 GitKraken。

## 最高原則
UI 效果優先於功能數量。每個畫面先出小樣讓 user 選，再實作。

## 開發規則
- TDD：先寫會失敗的測試，再實作到通過。後端指令用 `pnpm test:rust`（src-tauri/src/commands_tests.rs，在暫存目錄建真的 git 儲存庫）；前端純邏輯用 `pnpm test`（vitest，`*.test.ts`）
- 每個功能從 main 切 `feat/<名稱>`，完成後 `--no-ff` 合回 main
- 觀感相關的改動仍要截圖給 user 確認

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
- 10/26 user 覺得水墨線條沒用，整個拿掉（開關、濾鏡、gitlane.ink 設定）
- 10/26 補測試、修分支聚焦（含已合併分支）、逐行暫存完成；交接見 HANDOFF.md
- 10/26 衝突編輯器：小樣 design/conflict.html 的三種版面 user 決定全保留，預設 C 三欄並排，「設定」選單可改預設；編輯器內可隨時切換
- 啟動：在本目錄 `pnpm tauri dev`

## 下一階段
1. ~~欄寬可拖曳~~、~~刪除分支~~、~~歡迎頁美化~~（10/26 完成）
2. ~~逐行暫存~~（10/26 完成，user 實測正常）
3. ~~衝突編輯器~~（10/26 完成，user 實測正常；含取消解決與合併中安全措施）
4. 拖放合併／重定基底、互動式重定基底
5. 多儲存庫分頁
6. PR 整合（GitHub）
