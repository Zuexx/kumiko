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
