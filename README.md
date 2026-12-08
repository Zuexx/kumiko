<div align="center">

# Kumiko

**看得懂的 Git 桌面工具**

提交圖、逐行暫存、衝突編輯、拖放合併、PR 審查，一個視窗就能做完。

![版本](https://img.shields.io/github/v/release/Zuexx/kumiko?include_prereleases&label=版本&color=6f42c1)
![平台](https://img.shields.io/badge/平台-macOS%20%7C%20Windows-444)
![Tauri](https://img.shields.io/badge/Tauri-2-24c8db)
![React](https://img.shields.io/badge/React-19-61dafb)

[下載](../../releases/latest) · [安裝](#安裝) · [功能](#功能) · [開發](#開發)

繁體中文 · [English](README.en.md)

</div>

![提交圖與提交詳情](docs/images/graph.png)

## 功能

### 看歷史
- **提交圖**：每條分支一條車道，合併線一目了然。點分支可以只看它那條線（已合併的分支會找回合併點）。
- **大型儲存庫**：一次先載入 5,000 筆，捲到底自動載入更多，也可以一次載入全部歷史。
- **查歷史**：看單一檔案的修改歷程、逐行追溯（blame），在提交之間搜尋訊息、編號與作者。

### 改程式碼
- **逐行暫存**：差異檢視裡點行號或拖曳選取，暫存、取消暫存或捨棄單獨幾行，新檔案也可以。
- **並排與逐字差異**：左右並排比對，改動的字會標出來。
- **暫存區（stash）**：存起來、套用、刪除，看得到裡面每個檔案。
- **檔案右鍵**：開啟檔案、在檔案總管中顯示、複製路徑、看檔案歷史、加入忽略清單、捨棄改動。

### 分支與合併
- **拖放合併**：把分支拖到另一條上合併；能快轉就直接快轉，也可以勾選「仍產生一筆合併提交」。重定基底還沒做。
- **衝突編輯器**：左右兩邊加結果三欄，一塊一塊選要哪一邊，也可以直接手改。
- **分支與標籤**：建立、改名、刪除、推送；提交右鍵可以挑揀（cherry-pick）、還原、重設。
- **復原上一步**：合併、重設、刪分支等動作都能按一下復原。

### 跟遠端同步
- **GitHub 與 Azure DevOps**：登入多個帳號、瀏覽遠端儲存庫、直接複製下來。
- **Pull Request**：列表、檢查狀態、檔案差異、逐行留言、核准與合併，不需要另外裝 `gh`。
- **定時自動擷取**：背景定時抓遠端更新，工具列會告訴你多久前擷取過。

### 用起來順手
- **多儲存庫分頁**：同時開好幾個儲存庫，分頁列有三種排法。
- **指令面板**：`Ctrl+P` 搜尋框展開成指令面板。`>` 找動作、`@` 找分支、`#` 找提交、`/` 找檔案，還會記得最近用過的項目。
- **快捷鍵**：擷取、拉取、推送、建分支、暫存都有快捷鍵，`Ctrl+/` 列出全部。
- **主題與設定**：四款提交圖主題，各項介面版面可以自己挑，自動擷取間隔與下載位置也可以調。
- **介面語言**：繁體中文與英文，工具列 🌐 一鍵切換，預設跟著系統語言。

![指令面板](docs/images/palette.png)

## 安裝

到 [Releases](../../releases/latest) 下載對應的檔案：

| 平台 | 檔案 |
| --- | --- |
| macOS（Apple 晶片／Intel 通用） | `Kumiko_<版本>_universal.dmg` |
| Windows 10／11 | `Kumiko_<版本>_x64-setup.exe` |

**事前準備：** 電腦要先裝 [Git](https://git-scm.com/downloads)。Mac 也可以用 `xcode-select --install` 安裝。

**macOS**
1. 打開 `.dmg`，把 Kumiko 拖到「應用程式」。
2. 第一次打開被擋下時，到「系統設定 → 隱私權與安全性」，找到 Kumiko，按「仍要打開」。

**Windows**
1. 執行 `-setup.exe`（不需要系統管理員權限）。
2. 出現「Windows 已保護您的電腦」時，按「其他資訊 → 仍要執行」。

> 會出現警告是因為安裝檔還沒有付費簽章。

### 快捷鍵

| 動作 | Windows | macOS |
| --- | --- | --- |
| 指令面板 | `Ctrl+P` | `⌘P` |
| 搜尋提交 | `Ctrl+F` | `⌘F` |
| 擷取 | `F5` | `F5` |
| 拉取 | `Ctrl+Shift+L` | `⇧⌘L` |
| 推送 | `Ctrl+Shift+P` | `⇧⌘P` |
| 建立分支 | `Ctrl+B` | `⌘B` |
| 暫存改動（stash） | `Ctrl+Shift+S` | `⇧⌘S` |
| 設定 | `Ctrl+,` | `⌘,` |
| 快捷鍵一覽 | `Ctrl+/` | `⌘/` |

## 開發

### 需要
- [Node.js](https://nodejs.org/) 22 以上與 [pnpm](https://pnpm.io/)
- [Rust](https://rustup.rs/)（stable）
- Git
- macOS：Xcode 命令列工具；Windows：Microsoft C++ Build Tools 與 WebView2（Windows 11 已內建）

### 啟動

```bash
pnpm install
pnpm tauri dev
```

### 常用指令

| 指令 | 用途 |
| --- | --- |
| `pnpm tauri dev` | 開發模式啟動（前端熱更新） |
| `pnpm tauri build` | 在本機打包安裝檔 |
| `pnpm test` | 前端單元測試（vitest） |
| `pnpm test:rust` | 後端測試（在暫存目錄建真的儲存庫來測），含 `bindings_are_fresh`：`src/ipc/bindings.ts` 和 Rust 對不上就失敗 |
| `pnpm bindings` | 改了 Rust 指令或事件後重新產生 `src/ipc/bindings.ts`（見「前後端型別」） |
| `pnpm e2e [流程] [--no-build]` | 在真的 app 裡跑自動化流程（Windows，tauri-driver ＋ Edge WebDriver） |
| `pnpm deny` | cargo-deny 檢查 Rust 套件的授權、禁用套件、來源（設定在 `src-tauri/deny.toml`；要先 `cargo install cargo-deny --locked`） |
| `pnpm release` | 發布新版（見下方） |

### 架構

```
src/                 前端：React 19 + TypeScript
  RepoView.tsx       單一儲存庫的畫面與狀態
  components/        提交圖、差異檢視、衝突編輯器、PR、指令面板…
  ipc/bindings.ts    tauri-specta 產生的指令和事件（pnpm bindings 重新產生，不要手改）
  ipc/types.ts       前端用的型別名稱（指向 bindings.ts 的型別）
  ipc/               其他碰 Tauri API 的地方（@tauri-apps/* 只能在這裡 import）
  *.ts / *.test.ts   從元件抽出的純邏輯，各自有測試
src-tauri/src/       後端：Rust
  commands.rs        後端指令（讀取走 git2，寫入走 git CLI）
  events.rs          後端送給前端的事件
  ipc.rs             tauri-specta：註冊指令和事件、bindings.ts 的產生設定
  logging.rs         log 設定和 panic hook（見「log」）
  *_tests.rs         後端測試
e2e/                 端對端測試：run.ts 執行器，flows/ 每個功能一個流程
design/              介面小樣（HTML）
scripts/release.ts   發布腳本
```

讀取（提交圖、差異、狀態）用 [git2](https://github.com/rust-lang/git2-rs) 直接讀，速度快；寫入（提交、合併、推送）交給系統的 `git`，行為跟命令列完全一樣，也沿用使用者自己的設定與認證。

### 前後端型別

前端呼叫的指令和收的事件，型別由 [tauri-specta](https://github.com/specta-rs/tauri-specta) 從 Rust 產生到 `src/ipc/bindings.ts`，不手寫 `invoke`。

- 新增指令：函式加 `#[tauri::command]` 和 `#[specta::specta]`，放進 `src-tauri/src/ipc.rs` 的 `collect_commands!`（有 `R: Runtime` 參數的寫 `name::<$runtime>`），跑 `pnpm bindings`，前端用 `commands.<名稱>(...)`。參數和回傳的型別要 `derive(specta::Type)`；參數名不能是 TS 保留字（`new`、`private`…）。
- 新增事件：`#[derive(Serialize, Deserialize, Clone, specta::Type, tauri_specta::Event)]` 的 struct，加進 `events.rs` 的 `app_events![...]`（同時註冊給 tauri-specta 和 e2e bridge），後端 `MyEvent { .. }.emit(&app)`，前端 `useBackendEvent("myEvent", ...)`。
- 指令失敗時 promise 會 reject（`ErrorHandlingMode::Throw`），回傳型別就是成功的值，錯誤用 `errText` 轉成字串。
- 前端只有固定幾個值的欄位（例如 `CheckState`、`MergeWay`、`RefKind`）在 Rust 寫成 enum，TS 才會是字面值聯集。
- 同時有 `Option` 欄位的型別，specta 會分成 `X_Serialize`（後端送出）和 `X_Deserialize`（後端收到）；前端從 `src/ipc/types.ts` 用原本的名稱 import。
- `u64`／`i64`／`usize` 預設不能跨 IPC（JS 的 number 放不下）：欄位數值不會超過 2^53 就加 `#[specta(type = specta_typescript::Number)]`；指令參數用 `ipc::JsNumber`。不能用 `f64`（會匯出成 `number | null`）。
- `bindings.ts` 和 Rust 對不上時 `pnpm test:rust` 失敗，提示跑 `pnpm bindings`。lint 擋 `bindings.ts` 以外的 `invoke`（`niwa/invoke-only-in-generated`）。

### 套件檢查

CI 的 `deny` job 跑 `pnpm deny` 同樣的檢查，是 PR 的必要檢查。`webpki-roots`、`webpki-root-certs` 是 CDLA-Permissive-2.0（Mozilla 憑證清單的資料授權，寬鬆型），只對這兩個套件放行。`.github/workflows/audit.yml` 檢查漏洞（`cargo deny check advisories`、`pnpm audit`）：每週一排程、lock 檔改動時跑，不是必要檢查；排程、main、手動觸發的失敗會開 `dependency-audit` issue，已有開著的就在那個 issue 留言。

### CSP

`src-tauri/tauri.conf.json` 的 `app.security.csp` 只放行 app 自己的來源和 Tauri 的 IPC，沒有 `unsafe-inline`、`unsafe-eval`。外部網址只有 `img-src` 的頭像：`https://avatars.githubusercontent.com`（GitHub）、`https://github.com`（noreply email 沒有數字 id 時用 `github.com/<login>.png`，會轉址到前者）、`https://www.gravatar.com`（用 email 找頭像）；Azure DevOps 的頭像由 Rust 端取回再轉成 `data:` URL，所以 `img-src` 放行 `data:`。`vite.config.ts` 的 `assetsInlineLimit: 0` 讓打包出的小檔案不變成 `data:`，`font-src` 不用放行它。

- 要加外部資源時，只把那個網域加進對應的指令，不要放寬成整個 `https:`。Rust 端（reqwest）發的請求不受 CSP 管。
- PR 說明、留言的 Markdown 裡的外部圖片會被擋、不顯示（連結照樣能點）。
- `pnpm e2e:browser` 的 bridge 把同一份 CSP 帶在 `index.html` 上，流程跑完頁面有任何違規就判失敗。Tauri 打包時會替 `index.html` 裡寫死的 inline `<script>`、`<style>` 算雜湊放行，所以這類錯只有 `e2e:browser` 擋得到。
- 桌面版 `pnpm tauri dev` 直接載入 Vite 的開發伺服器，開發模式**沒有** CSP（Tauri 的 `devCsp` 只在手機版生效，不設）。

### log

`src-tauri/src/logging.rs` 用 tauri-plugin-log，在 `setup_with` 裡掛上：

| 情境 | 等級 | 寫到哪裡 |
|---|---|---|
| 開發（`pnpm tauri dev`） | debug 以上 | 終端機 |
| 正式版 | info 以上 | macOS `~/Library/Logs/dev.zuexx.kumiko/Kumiko.log`、Windows `%LOCALAPPDATA%\dev.zuexx.kumiko\logs\Kumiko.log` |
| `e2e:browser` 的 bridge、測試 | debug 以上 | `<--home>/logs/`，不碰真的資料夾 |

- 單一檔案最多 5 MB，滿了改名封存，最多留 2 個舊檔。
- panic 時先把訊息和 backtrace 寫進 log，程式才結束（release 仍是 `panic = "abort"`）。
- 前端沒接住的錯誤（`error`、`unhandledrejection`）由 `src/main.tsx` 經 `report_frontend_error` 寫進同一個 log，target 是 `frontend`。Promise 拒絕的值是一般物件（不是 `Error`）時只記類型，不記內容。
- log 一律英文，不經過 `tr!`。**不要記權杖、網址（可能帶 `https://<權杖>@…`）或整個指令的參數**。`e2e/flows/log-no-token.ts` 把假權杖送進 Azure DevOps PAT 表單和 `clone_repo` 的網址，再確認 bridge 的 log 裡沒有它。

### 發布

```bash
git push origin main
pnpm release
```

`pnpm release` 會先跑全部測試，再在 `release/vX` 分支更新 `package.json` 與 `Cargo.toml` 的版本並提交，開 PR 到 main、等 CI 全過後合併，最後在合併後的提交打標籤並推送標籤（main 有分支保護，不能直接推）。標籤推上去後，GitHub Actions（`.github/workflows/release.yml`）會打包 macOS 通用版 `.dmg` 與 Windows `-setup.exe`，附到同一個 Release 上。
