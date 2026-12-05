# 樣式（CSS）

樣式在 `src/styles/`，不寫註解（`lint/niwa/css-comments.ts` 會擋）。從樣式本身看不出來的規則記在這裡。

## 不能隨手改的寫法
- 沒在看的分頁用 `.page.hidden { visibility: hidden; }` 疊在同一個位置藏起來，不用 `display: none`：Mac 的 WebView（WebKit）會把藏起來那頁的捲動位置歸零。瀏覽器 e2e 跑的是 Chromium，改成 `display: none` 照樣會過（2026-12-05 實測），只有在 Mac 真 app 上看得出來。
- 拖曳分支時用到的 `user-select: none`（`merge.css` 的 `[data-branch]`、`body.branch-dragging`）同時寫 `-webkit-user-select: none`，原本的理由是 Mac 的 WebView 不加前綴會在拖曳時選到字。其他地方（包括 `body`）只寫了不帶前綴的；哪個說法對，還沒在 Mac 真 app 驗證。
- PR 內文的表格（`pr.css` 的 `.md table`）儲存格只在空白處換行（`overflow-wrap: normal`），不用 `anywhere`：`anywhere` 會把欄寬壓到一個字。表格太寬就左右捲動。
- 欄頭（`.colhead`）用 `isolation: isolate` 把裡面的拖曳把手（`.resizer`，`z-index: 6`）關在欄頭內。拿掉的話，把手會浮到蓋在列表上的差異檢視、衝突編輯器（`.diffview`，`z-index: 5`）上面，擋住右上角的按鈕（e2e：`conflict` 在 1440 寬點「儲存並標記為已解決」「全用合併進來的」）。
- 歡迎頁主按鈕上的快捷鍵（`.welcome .btn.pri kbd`）沿用按鈕字色，不用全域 `kbd` 的灰字灰框：在紫色底上看不清楚。

## 類別名稱的範圍
- 設定頁「帳號」的類別全部限定在 `.accts` 底下，避免和其他畫面的 `.form`、`.tag` 撞名。
- Azure DevOps 的 PR 畫面，類別都帶 `pr-`、`prs-`、`pc-` 前綴，或限定在 PR 畫面底下。
- 逐行留言（差異檢視的「＋」和行內留言串）全部掛在 `.lc` 底下。

## 共用的外框（改一處，好幾個畫面跟著變）
- `.mconfirm.a`（定義在 `merge.css`）是確認對話框共用的外框，用在 `MergeConfirm`、`ActionConfirm`、`UndoDialogs`、`AboutDialog`、`Update`。改 `merge.css` 的外框時，這五個都要看。
- `.clone-dlg`（定義在 `remote.css`）是下載對話框的表單樣式，`CloneDialog` 以外，`NewRepo`、`PublishRepo` 也用它的欄位樣式。

## 語法上色（`syntax.css`、`themes.css`）
- 顏色變數在 `themes.css`（`--syn-*`），方案由 `data-syntax` 切換：A 柔和（預設）、B 鮮明、C 極簡、`off` 關閉。
- 方案只設定 `--sk-*` 變數，最近的 `data-syntax` 生效，所以設定頁的縮圖可以各自帶一個方案。
- 只改字的顏色，字詞標示（`.wa`／`.wd`）的底色照樣看得到。
- A 柔和：顏色和內文混一半，不搶差異的紅綠；屬性維持內文色。C 極簡：只有關鍵字（加粗）、字串、註解跟一般文字不同。
