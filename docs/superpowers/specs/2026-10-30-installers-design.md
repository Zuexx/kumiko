# 23 打包安裝檔＋程式圖示 設計

日期：2026-10-30

## 為什麼

Kumiko 目前只能用 `pnpm tauri dev` 跑。user 要裝到自己的另一台電腦，也要給公司同事用，之後可能公開。同事回報問題時要能一眼看出用的是哪一版，所以要有版號。

成功的樣子：user 說「出新版」，幾分鐘後 GitHub Releases 上就有 Mac 和 Windows 的安裝檔；同事照說明裝好，打開能看到 Kumiko 自己的圖示，「關於」裡有版號可以複製。

## 目標

1. **程式圖示**：用歡迎頁的標誌（`src/components/Welcome.tsx` 的 `Logo`，兩條車道分岔再合流），user 選了小樣 **A：深色底＋紫**。
2. **版號**：自動往上加，現階段一律是 beta。顯示在設定頁和「關於」視窗。
3. **安裝檔**：Mac 一個 `.dmg`（Apple 晶片和 Intel 都能跑），Windows 一個 64 位元 `.exe` 安裝程式。
4. **在雲端打包**：推上 GitHub 後由 GitHub Actions 同時做出兩個安裝檔，放上私有 repo `Zuexx/kumiko` 的 Releases，標成「預覽版」（pre-release）。
5. **第一次打開的說明**：因為不簽章，Mac 和 Windows 都會跳警告，每一版的 Releases 說明最上面附上步驟。

## 不做（這次）

- 程式內檢查新版、自動更新：私有 repo 讀不到 Releases，等之後開了公開 repo（例如只放安裝檔的 `kumiko-releases`）再做。user 明確說先不做。
- 付費簽章（Apple 開發者帳號、Windows 簽章服務）：user 選擇先不付費，讓同事照說明多按幾下。
- 公開 repo、Linux 版、Windows ARM 版、32 位元。
- Mac App Store／Microsoft Store。

## 不能變成這樣（失敗）

- 版號在不同地方不一致（設定頁、關於、安裝檔檔名、Releases 標題各說各的）。
- 出一版要 user 自己記一串步驟、手動改好幾個檔案的版號。
- 測試沒過也能出版。
- 同事拿到安裝檔卻打不開，又沒有任何說明。
- Windows 安裝要系統管理員權限（公司電腦常沒有）。

## user 決定的事

- 對象：自己另一台電腦、公司同事；不排除之後公開。
- 版號顯示在設定頁和「關於」視窗；自動加；目前都標 beta。
- 圖示：歡迎頁標誌，小樣 A（深色底 `#141417`→`#1f1f25` 漸層、紫色 `#a78bfa` 主線與圓點、淺色 `#e4e4e7` 分支線半透明），圓角方形底板。小樣原始碼在 `.superpowers/brainstorm/17799-1793341359/content/icon.html`（未提交，可參考座標）。
- 發布：放私有 repo 的 GitHub Releases。同事會被 user 加進 repo（協作者），用自己的 GitHub 帳號登入後到 Releases 下載。
- 同事電腦要先裝 Git：說明裡加一步，Kumiko 找不到 Git 時也要顯示白話提示（user 同意）。gh 不是必要的（PR 已不靠 gh；沒有 Kumiko 帳號時才會用到）。
- 不付費簽章，附說明。
- 程式內提醒更新：等公開 repo 再做。
- 打包在雲端（GitHub Actions），user 預期不會太頻繁。
- Mac：不確定同事有沒有 Mac，所以做兩種晶片都能跑的版本；Windows 只做 64 位元。

## 我（Claude）決定的事，user 可推翻

- **版號格式**：semver 預覽版 `0.1.0-beta.N`，第一版是 `0.1.0-beta.1`。「出新版」預設只把 N 加一；要改成 `0.2.0-beta.1` 之類由 user 說，指令接受參數。
- **版號只有一個來源**：`package.json` 的 `version`。`tauri.conf.json` 的 `version` 改成指向 `../package.json`；`Cargo.toml` 的版號由出版指令一起改（保持一致，避免混淆）。前端用 `@tauri-apps/api/app` 的 `getVersion()` 讀，不要寫死。
- **出版指令**：一個腳本（例如 `pnpm release`，可帶 `minor`／`major`／明確版號）：
  1. 確認在 main、工作目錄乾淨、已和 origin 同步；
  2. 跑 `pnpm test` 與 `pnpm test:rust`，失敗就停；
  3. 改版號、提交「版本 0.1.0-beta.N」、打 tag `v0.1.0-beta.N`；
  4. 推送提交與 tag。
  推 tag 才觸發雲端打包，平常推送不會打包。
- **雲端打包**：GitHub Actions，tag `v*` 觸發；兩個工作同時跑：`macos-latest` 做 universal（`--target universal-apple-darwin`，需要裝兩個 Rust target），`windows-latest` 做 x64。可以用官方 `tauri-apps/tauri-action`。做完建立（或更新）同一個 Release，標 pre-release，附上兩個安裝檔。雲端不重跑測試（出版指令已在本機跑過），省 Mac 額度。
- **安裝檔格式**：`bundle.targets` 只留 Mac 的 `app`／`dmg` 與 Windows 的 `nsis`。不做 MSI（MSI 不接受 `-beta` 這種版號，也需要管理員權限）。NSIS 設成 `installMode: "currentUser"`，裝在使用者自己的資料夾。安裝程式語言用繁體中文（若 NSIS 有提供）。
- **Releases 說明**：最上面是「第一次打開」步驟（見下），下面自動列出上一個 tag 到這一版之間的提交標題。user 可事後到 GitHub 上改。
- **第一次打開的說明**（放進每版說明的固定開頭，存在 repo 裡一個範本檔）：
  - 前置：用自己的 GitHub 帳號登入，打開 repo 的 Releases 頁下載對應的檔案；電腦要先裝 Git（Windows：git-scm.com 下載；Mac：終端機執行 `xcode-select --install` 或裝 git-scm 版），附連結。
  - Mac：打開 dmg、把 Kumiko 拖到「應用程式」；第一次打開被擋時，到「系統設定 → 隱私權與安全性」，往下找到 Kumiko，按「仍要打開」。
  - Windows：執行 `.exe`，出現「Windows 已保護您的電腦」時按「其他資訊 → 仍要執行」。
  - 註明：這是因為還沒付費簽章，不是病毒。
- **關於視窗**：Kumiko 自己畫的小視窗（沿用現有確認窗的外框樣式），內容：圖示、「Kumiko」、版號（含 beta）、一句簡介、GitHub 頁面連結。版號旁有「複製」按鈕，複製的文字包含版號與作業系統（例如 `Kumiko 0.1.0-beta.2（macOS arm64）`），方便同事貼給 user。
  - Mac：選單的「關於 Kumiko」（`lib.rs` 的 `mac_menu` 目前用內建 `about`）改成自訂項目，送事件給前端開這個視窗，讓兩個平台長一樣。
  - Windows／所有平台：設定頁最後加一個「關於」分類（`src/settings.ts` 的 `SECTIONS`），內容同上，並有按鈕開關於視窗。
- **圖示檔**：先做一張 1024×1024 的 PNG 母圖（從 SVG 轉，紫色、深色底），再用 `pnpm tauri icon <母圖>` 產生 `src-tauri/icons/` 下所有尺寸，取代現在的預設圖。SVG 母檔也放進 repo（例如 `design/app-icon.svg`），之後要改才有來源。Mac 圖示依 Apple 慣例四周留白（小樣的 88% 底板＋圓角）。

- **找不到 Git 的提示**：後端執行 `git` 時若是「找不到執行檔」（`std::io::ErrorKind::NotFound`），回錯誤碼 `GIT_MISSING`；前端轉成白話「這台電腦還沒裝 Git，Kumiko 需要它才能運作」，附 git-scm.com 下載連結（用 opener 開瀏覽器）。最好在打開儲存庫或歡迎頁時就能看到，不要等到某個操作失敗才出現。Mac 上 PATH 可能不含 Homebrew 路徑（Finder 啟動的程式 PATH 很短），找 git 時比照 `gh.rs` 補 `/opt/homebrew/bin`、`/usr/local/bin`。
- **關於視窗的 GitHub 連結**：指向 `https://github.com/Zuexx/kumiko`，同事是協作者看得到。

## 留給實作者決定

- 出版腳本用什麼寫（Node 腳本或 shell），只要 Mac 和 Windows 都能跑。
- 自動列提交的方式（tauri-action 的設定、`gh`、或 Actions 裡的 git log）。
- 關於視窗的細部排版。
- 小尺寸（16、32px）若線條糊掉，可以加粗線條或拿掉中間的圓點，但整體要看得出是小樣 A。

## 怎麼驗證

- 前端：版號讀取與複製文字的組法有測試（純邏輯）；設定頁新分類照現有測試慣例（`SETTING_DEFAULTS` 等）。
- 出版腳本：至少驗證「工作目錄不乾淨／測試失敗時會停」和「版號加一」的計算。
- 端到端：推第一個 tag `v0.1.0-beta.1`，確認 Actions 兩個工作都成功、Releases 有兩個檔案且標預覽版。之後請 user 在 Mac 下載安裝一次，只看兩件事：Dock 圖示是不是小樣 A、關於裡的版號對不對。Windows 那台有空再裝。

## 注意

- 私有 repo 的 Actions 有免費額度，Mac 的分鐘數算 10 倍，一個月大約能出十來版；user 已知道並接受。
- 第一次在雲端打包可能要調設定（例如 Rust target、NSIS 語言），失敗時看 Actions 記錄修，不要改成在本機打包。
- 回覆 user、說明文字、提交訊息一律繁體中文。
