# 23 打包安裝檔＋程式圖示 實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 一個指令出新版：自動加 beta 版號、推 tag，GitHub Actions 做出 Mac（universal）與 Windows（x64）安裝檔放上 Releases；程式有自己的圖示、關於視窗、找不到 Git 的白話提示。

**Architecture:** 版號只存在 `package.json`（Tauri 指過去讀，Cargo.toml 由出版腳本同步）。出版腳本在本機跑測試、改版號、打 tag；tag 觸發 Actions 用 `tauri-apps/tauri-action` 打包並建立 pre-release。前端用 `getVersion()` 讀版號，後端多一個 `platform_info` 與 `git_check` 指令。

**Tech Stack:** Tauri 2、Rust、React 19、vitest、Node 24（腳本用原生 TypeScript 執行）、GitHub Actions。

**Spec:** `docs/superpowers/specs/2026-10-30-installers-design.md`

## Global Constraints

- 版號格式 semver 預覽版 `X.Y.Z-beta.N`；第一個發布的版本是 `0.1.0-beta.1`；tag 名稱 `v<版號>`。
- 版號唯一來源 `package.json` 的 `version`；`tauri.conf.json` 的 `version` 為 `"../package.json"`；`src-tauri/Cargo.toml` 的 `version` 由出版腳本同步改成同一個值。
- `bundle.targets` 只有 `["app", "dmg", "nsis"]`；不做 MSI；NSIS `installMode: "currentUser"`。
- Mac 打包 `--target universal-apple-darwin`；Windows 打包 x64。
- Releases 一律標 pre-release；放在私有 repo `Zuexx/kumiko`。
- 不付費簽章、不做程式內更新。
- 圖示：小樣 A——底板漸層 `#141417`→`#1f1f25`、主線與圓點紫 `#a78bfa`、分支線淺色 `#e4e4e7`（不透明度 .55，圓點描邊 .75）、圓點填色 `#141417`；底板 88% 大小、圓角。
- 關於視窗的 GitHub 連結：`https://github.com/Zuexx/kumiko`。
- 找不到 Git 的錯誤碼：`GIT_MISSING`；下載連結 `https://git-scm.com/downloads`。
- 所有介面文字、說明、提交訊息用繁體中文。
- 改支線用 git worktree，不切 user 工作目錄的分支（HANDOFF 已知坑）。

## Review Focus

- 工作目錄有未提交變更、不在 main、或落後 origin 時執行出版腳本 → 必須停下並說明原因，不改任何檔案（Task 3 測試）。
- 目前版號不是 beta（例如 `0.1.0`）或格式壞掉時要加一 → `nextVersion` 要回清楚的錯誤，不能產生 `0.1.0-beta.NaN`（Task 3 測試）。
- 從 Finder／Dock 啟動的 Mac 版 PATH 只有 `/usr/bin:/bin:/usr/sbin:/sbin` → 仍要找到 git（`/usr/bin/git` 或 Homebrew），不能誤報 `GIT_MISSING`（Task 4 測試 `locate` 的額外目錄）。
- `git` 存在但執行失敗（例如結束碼非 0）→ 不是 `GIT_MISSING`，照原本錯誤處理（Task 4 測試）。
- 複製版號的文字在未知作業系統／架構時 → 仍要有版號，不能變成 `undefined`（Task 5 測試）。

---

### Task 1: 程式圖示

**Files:**
- Create: `design/app-icon.svg`
- Modify: `src-tauri/icons/*`（由 `pnpm tauri icon` 產生覆蓋）

**Interfaces:**
- Produces: `design/app-icon.svg`（1024×1024 viewBox `0 0 100 100`），Task 5 的關於視窗可沿用同樣的 SVG 形狀畫小圖示。

- [ ] **Step 1: 寫 `design/app-icon.svg`**：照小樣 `icon.html` 的 `icon()`（底板 `rect x=6 y=6 w=88 h=88 rx=21` 漸層；標誌 `translate(24 18) scale(1.33)`、線寬 3.6，路徑與圓點座標同 `Welcome.tsx` 的 `Logo`），顏色用 Global Constraints 的值，`width="1024" height="1024"`。小樣檔若已被清掉，就以這兩處座標為準。
- [ ] **Step 2: 產生圖示**：`pnpm tauri icon design/app-icon.svg`。Expected：`src-tauri/icons/` 下 `icon.icns`、`icon.ico`、`32x32.png`、`128x128.png`、`128x128@2x.png` 等更新，沒有錯誤。產生的 Android／iOS 資料夾若出現就刪掉（不用）。
- [ ] **Step 3: 看一眼**：用 `Read` 打開 `src-tauri/icons/128x128.png` 和 `32x32.png`，確認是深底紫線的標誌、32px 仍看得出分岔。若 32px 糊掉，可只為小尺寸加粗線條（spec 允許）。
- [ ] **Step 4: Commit**：`git add design/app-icon.svg src-tauri/icons && git commit -m "程式圖示：歡迎頁標誌（深色底＋紫）"`

### Task 2: 版號單一來源與打包設定

**Files:**
- Modify: `package.json`（`version` → `0.1.0-beta.0`，加 script `"release": "node scripts/release.ts"`）
- Modify: `src-tauri/tauri.conf.json`（`version` → `"../package.json"`；`bundle.targets`；`bundle.windows.nsis`；`bundle.macOS.minimumSystemVersion` 不動預設）
- Modify: `src-tauri/Cargo.toml`（`version` → `0.1.0-beta.0`）

`0.1.0-beta.0` 是「還沒發布過」的起點，第一次 `pnpm release` 會變成 `0.1.0-beta.1`。

- [ ] **Step 1: 改三個檔案**。`tauri.conf.json` 的 bundle 加：
  ```json
  "targets": ["app", "dmg", "nsis"],
  "windows": { "nsis": { "installMode": "currentUser", "languages": ["TradChinese"] } }
  ```
  `TradChinese` 若 Tauri 拒絕，改用它錯誤訊息列出的繁中名稱；都沒有就拿掉 `languages`。
- [ ] **Step 2: 本機試打包（只驗證設定，不發布）**：`pnpm tauri build --bundles app`。Expected：成功，`src-tauri/target/release/bundle/macos/Kumiko.app` 存在；`defaults read "$(pwd)/src-tauri/target/release/bundle/macos/Kumiko.app/Contents/Info" CFBundleShortVersionString` 印出 `0.1.0-beta.0`（若 Tauri 拒絕 prerelease 版號，記下錯誤，改用 `bundle.macOS.bundleVersion` 等 Tauri 文件提供的方式，讓顯示版號仍含 beta）。
- [ ] **Step 3: 跑全部測試**：`pnpm test && pnpm test:rust`，Expected：全過（版號改了不影響測試）。
- [ ] **Step 4: Commit**：`git commit -am "版號改由 package.json 管理，打包只做 dmg 與 nsis"`

### Task 3: 出版腳本

**Files:**
- Create: `scripts/version.ts`（純函式）
- Create: `scripts/version.test.ts`
- Create: `scripts/release.ts`（執行流程）

**Interfaces:**
- Produces: `nextVersion(current: string, bump?: "beta" | "patch" | "minor" | "major" | string): string`；`checkClean(state: RepoState): string | null`，`RepoState = { branch: string; dirty: boolean; behind: number; ahead: number }`，回傳 `null` 表示可以出版，否則回中文原因。

- [ ] **Step 1: 寫失敗的測試 `scripts/version.test.ts`**
  ```ts
  import { describe, it, expect } from "vitest";
  import { nextVersion, checkClean } from "./version";
  describe("nextVersion", () => {
    it("預設把 beta 加一", () => {
      expect(nextVersion("0.1.0-beta.0")).toBe("0.1.0-beta.1");
      expect(nextVersion("0.1.0-beta.9")).toBe("0.1.0-beta.10");
    });
    it("patch／minor／major 會進位並從 beta.1 開始", () => {
      expect(nextVersion("0.1.0-beta.4", "patch")).toBe("0.1.1-beta.1");
      expect(nextVersion("0.1.3-beta.4", "minor")).toBe("0.2.0-beta.1");
      expect(nextVersion("0.2.3-beta.4", "major")).toBe("1.0.0-beta.1");
    });
    it("可直接指定版號，但必須是 X.Y.Z-beta.N", () => {
      expect(nextVersion("0.1.0-beta.4", "0.3.0-beta.1")).toBe("0.3.0-beta.1");
      expect(() => nextVersion("0.1.0-beta.4", "0.3.0")).toThrow(/beta/);
    });
    it("目前版號不是 beta 或格式壞掉就報錯", () => {
      expect(() => nextVersion("0.1.0")).toThrow(/beta/);
      expect(() => nextVersion("abc")).toThrow();
    });
  });
  describe("checkClean", () => {
    const ok = { branch: "main", dirty: false, behind: 0, ahead: 0 };
    it("乾淨的 main 可以出版", () => expect(checkClean(ok)).toBeNull());
    it("不在 main、有未提交變更、落後或領先 origin 都要停", () => {
      expect(checkClean({ ...ok, branch: "feat/x" })).toMatch(/main/);
      expect(checkClean({ ...ok, dirty: true })).toMatch(/未提交/);
      expect(checkClean({ ...ok, behind: 2 })).toMatch(/拉取/);
      expect(checkClean({ ...ok, ahead: 1 })).toMatch(/推送/);
    });
  });
  ```
- [ ] **Step 2: 跑測試確認失敗**：`pnpm vitest run scripts/version.test.ts`，Expected：FAIL（找不到模組）。
- [ ] **Step 3: 實作 `scripts/version.ts`**。錯誤訊息用中文並含「beta」字樣。
- [ ] **Step 4: 跑測試確認通過**：同上，Expected：PASS。
- [ ] **Step 5: 寫 `scripts/release.ts`**（`node scripts/release.ts [bump]`），依序：
  1. `git fetch origin main`，讀出 `RepoState`（`git rev-parse --abbrev-ref HEAD`、`git status --porcelain`、`git rev-list --left-right --count origin/main...HEAD`），`checkClean` 不是 null 就印出原因、結束碼 1；
  2. 跑 `pnpm test`、`pnpm test:rust`，任一失敗就停（不改檔案）；
  3. 算新版號，寫回 `package.json` 的 `version`、`src-tauri/Cargo.toml` 的 `[package]` `version`（只改那一行），執行 `cargo update -p kumiko --manifest-path src-tauri/Cargo.toml` 讓 `Cargo.lock` 跟上；
  4. `git commit -am "版本 <新版號>"`、`git tag v<新版號>`、`git push origin main v<新版號>`；
  5. 印出「已推送 v<新版號>，雲端打包中：https://github.com/Zuexx/kumiko/actions」。
  用 `node:child_process` 的 `execFileSync`（`stdio: "inherit"` 給測試），Windows 上 `pnpm` 要用 `pnpm.cmd` 或 `shell: true`。
- [ ] **Step 6: 乾跑檢查**：在有未提交變更的狀態下執行 `pnpm release`，Expected：印出「未提交」的原因並結束，`git status` 顯示沒有多改任何檔案。
- [ ] **Step 7: Commit**：`git add scripts package.json && git commit -m "出版腳本：檢查、跑測試、加版號、推 tag"`

### Task 4: 找不到 Git 的提示

**Files:**
- Modify: `src-tauri/src/git.rs`（`git_program()`、`GIT_MISSING`、`run_env_with` 的 spawn 錯誤）
- Modify: `src-tauri/src/clone.rs:125`（改用 `git_program()`，spawn NotFound 回 `GIT_MISSING`）
- Modify: `src-tauri/src/commands.rs`、`src-tauri/src/lib.rs`（新指令 `git_check`）
- Modify: `src/api.ts`、`src/accounts.ts`（`ERR_TEXT` 加 `GIT_MISSING`）
- Create: `src/components/GitMissing.tsx`；Modify: `src/App.tsx`
- Test: `src-tauri/src/commands_tests.rs`（或 git.rs 同檔測試）、`src/accounts.test.ts`

**Interfaces:**
- Produces（Rust）：`pub const GIT_MISSING: &str = "GIT_MISSING";`；`pub fn git_program() -> PathBuf`（`OnceLock` 快取：`gh::locate(std::env::var_os("PATH"), GIT_DIRS)` 找 `git`／`git.exe`，找不到回 `PathBuf::from("git")`；`GIT_DIRS = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]`，Windows 加 `C:\Program Files\Git\cmd`）；`#[tauri::command] fn git_check() -> bool`（執行 `git --version`，spawn 時 NotFound 回 false，其他情況 true）。
- Produces（前端）：`api.gitCheck(): Promise<boolean>`；`adoErrText("GIT_MISSING")` → `"這台電腦還沒裝 Git，Kumiko 需要它才能運作"`。

`gh::locate` 若要給 git 用，把 exe 名稱變成參數（`locate_exe(name, path_env, extra)`），`locate` 保留原介面呼叫它。

- [ ] **Step 1: 寫失敗的 Rust 測試**：
  - `locate_exe("git", Some("/nonexistent".into()), &[<暫存目錄，內放可執行的 git 檔>])` 回傳該路徑；額外目錄也沒有時回 None。
  - `spawn_error_text(io::Error::from(ErrorKind::NotFound))` 回 `GIT_MISSING`；`ErrorKind::PermissionDenied` 回含「無法執行 git」的原本訊息（把 git.rs 現有的 `format!("無法執行 git：{e}")` 抽成這個函式）。
- [ ] **Step 2: 跑測試確認失敗**：`pnpm test:rust -- locate_exe spawn_error_text`，Expected：編譯失敗／找不到函式。
- [ ] **Step 3: 實作**：`git.rs` 與 `clone.rs` 的 `Command::new("git")` 改成 `Command::new(git_program())`，spawn 錯誤都走 `spawn_error_text`；加 `git_check` 指令並在 `lib.rs` 註冊。
- [ ] **Step 4: 跑全部後端測試**：`pnpm test:rust`，Expected：全過。
- [ ] **Step 5: 前端測試**：`src/accounts.test.ts` 加 `expect(adoErrText("GIT_MISSING")).toBe("這台電腦還沒裝 Git，Kumiko 需要它才能運作")`；跑 `pnpm test` 確認先失敗、加 `ERR_TEXT` 後通過。
- [ ] **Step 6: 畫面**：`GitMissing.tsx` 是固定在視窗頂端的橫幅（不擋操作），文字用上面的白話＋「下載 Git ↗」按鈕（`openUrl("https://git-scm.com/downloads")`）＋「重新檢查」按鈕（再呼叫 `gitCheck`，成功就消失）。`App.tsx` 啟動時呼叫一次 `gitCheck()`，false 才顯示。樣式沿用現有橫幅或 toast 的 CSS 變數。
- [ ] **Step 7: 驗證畫面**：`pnpm tauri dev` 在 1440 埠（HANDOFF「同時開兩份」那行），暫時把 `git_check` 改成回 false，看橫幅出現且按鈕可點，改回來。
- [ ] **Step 8: Commit**：`git commit -am "找不到 Git 時顯示白話提示與下載連結"`

### Task 5: 關於視窗與設定頁「關於」

**Files:**
- Create: `src/about.ts`、`src/about.test.ts`、`src/components/AboutDialog.tsx`
- Modify: `src/settings.ts`（`SectionId` 加 `"about"`，`SECTIONS` 最後加一筆）、`src/components/SettingsPage.tsx`（`SEC_ICON` 加圖示、`about` 段落的內容）
- Modify: `src-tauri/src/commands.rs`、`lib.rs`（`platform_info` 指令；`mac_menu` 的 about 改自訂項目）
- Modify: `src/api.ts`、`src/App.tsx`

**Interfaces:**
- Consumes: `design/app-icon.svg` 的形狀（Task 1），版號來自 Task 2 的 `getVersion()`。
- Produces（Rust）：`#[tauri::command] fn platform_info() -> PlatformInfo { os: std::env::consts::OS, arch: std::env::consts::ARCH }`（serde camelCase）；選單項目 id `"about"`，點了 `app.emit("show-about", ())`。
- Produces（前端）：`osLabel(os: string, arch: string): string`；`copyText(version: string, os: string, arch: string): string`；`ABOUT_URL = "https://github.com/Zuexx/kumiko"`；`<AboutDialog open onClose />`。

- [ ] **Step 1: 寫失敗的測試 `src/about.test.ts`**
  ```ts
  expect(osLabel("macos", "aarch64")).toBe("macOS arm64");
  expect(osLabel("macos", "x86_64")).toBe("macOS x64");
  expect(osLabel("windows", "x86_64")).toBe("Windows x64");
  expect(osLabel("", "")).toBe("");
  expect(copyText("0.1.0-beta.2", "macos", "aarch64")).toBe("Kumiko 0.1.0-beta.2（macOS arm64）");
  expect(copyText("0.1.0-beta.2", "", "")).toBe("Kumiko 0.1.0-beta.2");
  ```
  其他 os 值原樣顯示（例如 `osLabel("linux","x86_64")` → `"linux x64"`）。`settings.test.ts` 現有「每個設定都排進某個分類」仍要過（about 的 `keys` 是空陣列）。
- [ ] **Step 2: 跑測試確認失敗**：`pnpm vitest run src/about.test.ts`，Expected：FAIL。
- [ ] **Step 3: 實作 `src/about.ts`**，跑測試確認 PASS。
- [ ] **Step 4: 後端**：`platform_info` 指令；`mac_menu` 把 `P::about` 換成 `MenuItem::with_id(app, "about", "關於 Kumiko", true, None::<&str>)`，`Builder` 加 `.on_menu_event(|app, e| if e.id() == "about" { let _ = app.emit("show-about", ()); })`。`pnpm test:rust` 全過。
- [ ] **Step 5: 前端**：`AboutDialog` 用現有對話框外框（`ActionConfirm.tsx` 的 `Frame` 用 view `"A"`，或同樣的 `.overlay` 結構），內容：64px 圖示（同 Task 1 的 SVG）、「Kumiko」、版號（`getVersion()`）、一句簡介「看得懂的 Git 圖形介面」（可依 README 調整）、「複製版本資訊」按鈕（`navigator.clipboard.writeText(copyText(...))`，成功顯示「已複製」）、「GitHub 頁面 ↗」（`openUrl(ABOUT_URL)`）。Esc 與點外面關閉。`App.tsx` 用 `listen("show-about")` 開啟，並傳給設定頁一個 `onAbout`。
- [ ] **Step 6: 設定頁**：`SECTIONS` 加 `{ id: "about", label: "關於", lead: "版本與回報問題時要附上的資訊。", keys: [] }`；段落顯示版號、作業系統、「複製版本資訊」與「開啟關於視窗」按鈕。
- [ ] **Step 7: 跑全部測試**：`pnpm test && pnpm test:rust`，Expected：全過。
- [ ] **Step 8: 驗證畫面**：1440 埠的 dev 版，Mac 選單「關於 Kumiko」開出自訂視窗；設定頁最下面有「關於」，版號顯示 `0.1.0-beta.0`。
- [ ] **Step 9: Commit**：`git commit -am "關於視窗與設定頁的關於：版號、複製版本資訊"`

### Task 6: 雲端打包與 Releases 說明

**Files:**
- Create: `.github/workflows/release.yml`
- Create: `docs/release-notes-header.md`

**Interfaces:**
- Consumes: Task 2 的打包設定、Task 3 推出的 tag `v*`。

- [ ] **Step 1: 寫 `docs/release-notes-header.md`**：spec「第一次打開的說明」三段（前置：登入 GitHub 到 Releases 下載、先裝 Git 附 `https://git-scm.com/downloads` 與 Mac 的 `xcode-select --install`；Mac：拖到應用程式、被擋時「系統設定 → 隱私權與安全性 → 仍要打開」；Windows：「其他資訊 → 仍要執行」；最後一句：還沒付費簽章所以會跳警告，不是病毒）。
- [ ] **Step 2: 寫 `release.yml`**：
  - `on: push: tags: ["v*"]`；`permissions: contents: write`。
  - 第一個 job `notes`（ubuntu）：checkout `fetch-depth: 0`，組說明＝header 檔內容＋「## 這一版的變更」＋`git log --pretty='- %s' <上一個 v* tag>..<這個 tag>`（沒有上一個 tag 時列全部、排除「版本 …」提交），存成 output。
  - 第二個 job `build`，`needs: notes`，matrix：`{ os: macos-latest, args: "--target universal-apple-darwin", rust_targets: "aarch64-apple-darwin,x86_64-apple-darwin" }` 與 `{ os: windows-latest, args: "", rust_targets: "" }`。步驟：checkout、`pnpm/action-setup`、`actions/setup-node`（node 24、cache pnpm）、`dtolnay/rust-toolchain@stable`（`targets: ${{ matrix.rust_targets }}`）、`Swatinem/rust-cache`（workspaces `src-tauri`）、`pnpm install --frozen-lockfile`、`tauri-apps/tauri-action`（`tagName: ${{ github.ref_name }}`、`releaseName: "Kumiko ${{ github.ref_name }}"`、`releaseBody: ${{ needs.notes.outputs.body }}`、`prerelease: true`、`releaseDraft: false`、`args: ${{ matrix.args }}`）。
  - 所有 action 釘在目前的主版本號（例如 `@v4`），不用 `@main`。
- [ ] **Step 3: 檢查語法**：若有 `actionlint` 就跑；沒有就用 `node -e` 以 YAML 解析器讀一遍（或至少 `python3 -c "import yaml,sys;yaml.safe_load(open('.github/workflows/release.yml'))"`），Expected：沒有錯誤。
- [ ] **Step 4: Commit**：`git add .github docs/release-notes-header.md && git commit -m "雲端打包：推 tag 時做出 Mac 與 Windows 安裝檔"`

### Task 7: 第一次發布與 user 驗證

這一步會推送到 GitHub、建立 Release，屬於對外動作：**先問 user 可以了才做**。分支要先合回 main（user 確認後 `--no-ff`），出版腳本只在 main 上跑。

- [ ] **Step 1: 請 user 確認**可以合回 main 並發布 `0.1.0-beta.1`。
- [ ] **Step 2: 合併並發布**：在 main 執行 `pnpm release`，Expected：測試全過、推送 `v0.1.0-beta.1`。
- [ ] **Step 3: 看雲端結果**：`gh run watch`（或 `gh run list --workflow release.yml`）。失敗就看記錄修正（spec：不要改成在本機打包），修好後用新 beta 號重新出版，不要重用 tag。
- [ ] **Step 4: 確認 Release**：`gh release view v0.1.0-beta.1`，Expected：標 pre-release、有一個 `.dmg` 和一個 `-setup.exe`、說明開頭是第一次打開的步驟。
- [ ] **Step 5: 請 user 驗證**（只給兩個動作）：在 Mac 下載 dmg 裝起來，看 Dock 圖示是不是深色底紫線、「關於 Kumiko」的版號是不是 `0.1.0-beta.1`。
- [ ] **Step 6: 更新 `HANDOFF.md` 與 `PLAN.md` 進度**（23 完成；怎麼出新版：`pnpm release [minor|patch|major|版號]`；之後開公開 repo 再做更新檢查），commit 並推送。
