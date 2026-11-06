# GitHub 帳號與遠端儲存庫清單設計

日期：2026-10-29　小樣：`design/github.html`（選 B1）　計畫待辦：26（GitHub 部分）、18（複製遠端儲存庫）

## 為什麼
user 想在 Kumiko 裡直接打開自己的儲存庫，不用先到終端機 `git clone`，再用「開啟儲存庫…」找資料夾。要列的範圍包含自己的、組織的、受邀協作的儲存庫，以及已經連接的 Azure DevOps 組織裡的儲存庫。

user 自己有裝 gh，但其他人可能不想裝。所以 GitHub 要能在 Kumiko 裡直接登入，gh 只是「權杖來源」之一。Kumiko 自己用 HTTP 呼叫 GitHub，做法和 Azure DevOps 一樣；權杖不管從哪裡來，後面的程式都同一套。

## 分段
- **這次**：GitHub 帳號層（兩種來源、多帳號）、目前帳號的顯示、歡迎頁遠端清單、下載、Kumiko 的網路 git 指令用選定的帳號。
- **下一次（另開設計）**：PR 功能從 gh 指令改成直接呼叫 GitHub。做完後沒有 gh 也能用全部功能。這段期間 PR 照舊透過 gh。

## 目標
- 設定頁「帳號」的 GitHub 卡片：可以「用 GitHub 登入」（Kumiko 自己的瀏覽器登入），或「沿用 gh 的帳號」；可以登入多個帳號、切換、登出。
- 隨時看得到 Kumiko 目前用哪個帳號，避免用錯帳號推送。
- 歡迎頁列出遠端儲存庫（GitHub 加上已連接的 Azure DevOps 組織），點了就開：電腦裡已經有就開分頁，沒有就先下載再開。
- 設定頁新增「下載位置」。
- Kumiko 的下載、擷取、拉取、推送都用 Kumiko 選定的帳號。

## 不做（這次）
- PR 功能改成不需要 gh：下一次做。
- 依儲存庫自動換帳號：同一時間只用一個帳號。
- 在儲存庫畫面裡叫出遠端清單（小樣 C 的對話框），以及歡迎頁 A／B2／B3 版面。
- 建立新的遠端儲存庫、fork、GitHub Enterprise（只支援 github.com）。
- 讓終端機的 git 也能用 Kumiko 的帳號。
- Bitbucket、GitLab。

## 反目標
- 改到終端機 gh 的目前帳號、全域 `~/.gitconfig`，或鑰匙圈裡 git 原本存的密碼。
- 權杖出現在 git 參數、網址、錯誤訊息、記錄、localStorage 或前端狀態。
- 有多個帳號時，看不出 Kumiko 正在用哪個帳號就推送了。
- 沒登入、網路斷了時，歡迎頁整個壞掉或顯示英文錯誤；應該只在右欄用白話說明，並附「到設定」。
- 清單載入慢到擋住左欄「最近開啟」或「開啟儲存庫…」。

## user 決定
- GitHub 兩種登入方式並存：在 Kumiko 裡登入，或沿用 gh。
- 歡迎頁版面用小樣 B1：歡迎頁變寬，左欄「最近開啟」，右欄遠端儲存庫；右欄上方切換「GitHub／Azure DevOps」，一次看一家。
- 清單包含自己的、組織的、協作的儲存庫。
- 下載位置：有一個預設資料夾（設定頁可改），下載時預先帶入，可以「選別的位置…」只改這一次。
- 要支援多帳號（目前只有一個帳號，但功能要有）。有多個帳號時，要有地方顯示目前用哪一個，免得用錯帳號去改東西。
- 以下第 1–15 條原本是我的判斷，user 10/29 已全部同意，在下文標「（已同意）」。

## 帳號

### 來源（已同意 1–3）
- **Kumiko 登入**：用 GitHub OAuth 的 device flow。Kumiko 向 `https://github.com/login/device/code` 要一組代碼，顯示給 user 並開瀏覽器到 `https://github.com/login/device`，接著輪詢 `https://github.com/login/oauth/access_token`，直到成功、被拒絕或過期；輪詢間隔照 GitHub 回傳的 `interval`，收到 `slow_down` 就加長。
  - OAuth App 由 user 在 GitHub 註冊（一次性，計畫裡要有帶 user 註冊的步驟），並啟用 Device Flow。client id 寫在程式裡（device flow 不需要 client secret）。
  - 權限範圍：`repo read:org workflow`（`workflow` 是為了下一次 PR 功能要推送含 workflow 檔的分支）。
  - 權杖存在鑰匙圈：service `dev.zuexx.kumiko`、account `gh:<帳號名稱>`，和 Azure DevOps 的 `ado:<組織>` 並列。`accounts.json` 只存帳號名稱、頭像網址、來源，不存權杖。
- **沿用 gh**：電腦上有 gh 時，卡片列出 gh 已登入的帳號（`gh auth status --json` 或解析 `gh auth status` 的輸出），每個帳號都可以「沿用」。權杖每次用到時才用 `gh auth token --user <帳號>` 取，不另外存一份。gh 那邊登出了，就顯示「gh 已登出這個帳號」。
- 同一個帳號名稱只能有一個來源；兩個來源都有時，以 Kumiko 登入的為準。
- 新增帳號時，先用權杖呼叫 `GET https://api.github.com/user` 驗證，取得帳號名稱與頭像。
- 登出：Kumiko 登入的帳號刪掉鑰匙圈裡的權杖（不呼叫 GitHub 撤銷）；沿用 gh 的只從 Kumiko 移除，不動 gh。
- 權杖失效（401）：該帳號標「已失效」，提供「重新登入」。

### 多帳號（已同意 4–6）
- Kumiko 自己記「使用中的 GitHub 帳號」，存在 `accounts.json`，讓後端可以直接讀，不必每次由前端傳。只有一個帳號時，自動用那個。使用中的帳號被移除時，改用剩下的第一個。
- 切換不會改到 gh 的目前帳號。
- 同一時間只用一個帳號，不依儲存庫自動換。

### 目前帳號的顯示（user 要求）
有兩個以上 GitHub 帳號時才顯示：
- **儲存庫畫面的工具列**：origin 是 github.com 的儲存庫，在推送／拉取按鈕旁顯示一個小標籤（頭像＋帳號名稱），點了下拉選單可以切換帳號。切換後馬上生效，toast 顯示「之後的推送、擷取用 帳號」。
- **推送、強制推送、拉取的確認或結果訊息**：toast 寫出用的帳號，例如「已用 zuexx 推送到 origin/main」。
- **歡迎頁右欄** GitHub 標題列（下述）。
- **下載視窗**左下角。
只有一個帳號時，這些地方都不顯示帳號，跟現在一樣。

## 畫面

### 設定頁「帳號」→ GitHub 卡片（小樣「設定 → 帳號」，內容改成下列）
- **沒有帳號**：主按鈕「用 GitHub 登入」；有 gh 而且 gh 已登入時，另外顯示「沿用 gh 的帳號（zuexx）」。
- **登入中**：大字顯示一次性代碼，附「複製」；說明「已幫你打開 github.com/login/device，貼上這組代碼並按 Authorize」；轉圈顯示「等你在瀏覽器完成…」；另有「重新打開瀏覽器」「取消」。完成後自動變成已登入，不用按任何東西。代碼過期時顯示「代碼過期了」與「重新取得代碼」。
- **已登入**：每個帳號一列，內容有頭像、帳號名稱、來源（「Kumiko 登入」或「沿用 gh」）、狀態（使用中／已失效）、「切換成這個」、「登出」（要確認）。卡片右上有「＋ 再加一個帳號」，可以選 Kumiko 登入或沿用 gh。
- gh 的狀態不再是卡片的主角，只出現在「沿用 gh」的選項裡；沒裝 gh 時不提示安裝，因為 PR 功能下一次會改掉。這段期間 PR 區沿用現有的 `GH_MISSING` 說明。

### 設定頁「下載位置」（放在「帳號」分類，排在兩張帳號卡片之後）（已同意 9）
- 路徑框，附「變更…」（選資料夾）。預設 `~/Documents/GitHub`，Windows 是 `%USERPROFILE%\Documents\GitHub`。
- 勾選「依擁有者分資料夾（例如 ~/Documents/GitHub/zuexxstudio/api）」，預設勾。GitHub 分成「擁有者／名稱」兩層；Azure DevOps 分成「組織／專案／儲存庫」三層。
- 存在設定（`kumiko.cloneRoot`、`kumiko.cloneByOwner`），照 `settings.ts` 的新增設定流程。

### 歡迎頁（小樣 B1）
- 卡片變寬（約 1060px）；視窗不夠寬時，左右欄改成上下排。上方的品牌與「開啟儲存庫…」不變。
- **左欄「最近開啟」**：沿用現在的清單與功能。
- **右欄「遠端儲存庫」**：
  - 標題列：服務切換（GitHub／Azure DevOps）。只連了一家時不顯示切換，只顯示那一家的名稱；GitHub 有多個帳號時，標題列顯示目前帳號，可以點開切換，切換後清單換成那個帳號的。最右邊是篩選框。
  - 一家都沒連時，右欄顯示「連接 GitHub 或 Azure DevOps，就能在這裡直接開啟你的儲存庫」，附「到設定」。
  - 依擁有者分組，組標題顯示數量並固定在頂端。GitHub 的順序是「我的」、各組織（「組織 · 名稱」）、協作（「協作 · 擁有者」）；Azure DevOps 依組織分組，每列的副標顯示專案。
  - 每列顯示：名稱、「私有」標記、主要語言（GitHub）、說明、最後更新時間（Azure DevOps 沒有就不顯示）。電腦裡已經有時，標「已在電腦上」並顯示本機路徑；沒有時，滑過出現「下載並開啟」。
  - 篩選比對名稱、擁有者、說明。
  - 載入中顯示骨架列。失敗時在右欄用白話說明並附「重試」，例如「連不上 GitHub」「GitHub 帳號已失效」「Azure DevOps 權杖失效」；後兩種另附「到設定」。一個 Azure DevOps 組織失敗不影響其他組織，該組顯示一列錯誤。
  - 記住上次選的服務（`kumiko.remoteService`）。（已同意 8）
- 點已在電腦上的那列：等同開啟那個資料夾；已經開在分頁的話，就切到那個分頁。
- 點沒下載的那列：開下載視窗。

### 下載視窗
- 標題：服務圖示，加上「下載 擁有者/名稱」。
- 「放在」：顯示完整目標路徑（預設位置＋擁有者層＋名稱），附「選別的位置…」。選了別的位置後，提示「只有這次放在這裡；預設位置不變」，目標改成「選的資料夾／名稱」。
- 目標已經存在、而且不是空資料夾：擋下，提示「這個位置已經有東西」，請 user 選別的位置。（已同意 10）
- 按「下載並開啟」後顯示進度條與百分比，按鈕變成「停止」。停止或失敗時，刪掉這次建立的資料夾。（已同意 11）
- 完成後自動開新分頁並加入最近開啟，toast 顯示「已下載並開啟 名稱」。
- 左下角顯示用哪個身分下載：GitHub 有多個帳號時顯示「用 帳號 下載」，Azure DevOps 顯示「用 組織 的權杖下載」。

## 行為

### 列出儲存庫
- GitHub：`GET https://api.github.com/user/repos?affiliation=owner,collaborator,organization_member&sort=pushed&per_page=100`，依 `Link` 標頭換頁。HTTP 介面照 `ado_http.rs` 的 `Http` 寫一份 GitHub 版，帶 `Authorization: Bearer`。解析的欄位有名稱、擁有者、擁有者類型、私有、說明、語言、`pushed_at`、`clone_url`。分組規則：擁有者是自己就是「我的」；擁有者類型是 Organization 就歸到該組織；其他歸到協作。
- Azure DevOps：每個已連接的組織呼叫 `GET https://dev.azure.com/<組織>/_apis/git/repositories?api-version=7.1`，一次列出所有專案，沿用 `ado_http.rs`。取名稱、專案、`remoteUrl`、`isDisabled`；停用的不列。
- 快取：每次打開歡迎頁就在背景重新抓，抓到之前先顯示上次的結果。快取放在前端記憶體，關掉程式就沒了也沒關係。

### 「已在電腦上」怎麼認（已同意 7）
- 候選資料夾有三種：最近開啟的儲存庫、開著的分頁、下載位置底下內含 `.git` 的資料夾。下載位置往下找兩層，依擁有者分時三層，Azure DevOps 三層。
- 讀每個候選的所有遠端網址，正規化後比對：去掉 `.git` 結尾、帳密、結尾斜線，不分大小寫；`git@github.com:o/n`、`ssh://git@github.com/o/n` 與 `https://github.com/o/n` 視為相同。Azure DevOps 沿用 `ado.rs` 解析出的（組織、專案、儲存庫），`visualstudio.com` 也算。
- 只看本機，不呼叫網路；結果跟清單一起送給前端。

### Kumiko 的網路 git 指令怎麼帶帳號（已同意 12–14）
- 適用範圍：Kumiko 自己執行的 clone、fetch、pull、push（含強制推送與刪除遠端分支），以及 PR 的「在本機解決」、「取出」裡由 Kumiko 直接執行的 git。由 gh 執行的那部分不在範圍內，下一次改。
- 做法：只對那一次指令，用環境變數 `GIT_CONFIG_COUNT`／`GIT_CONFIG_KEY_n`／`GIT_CONFIG_VALUE_n` 設定。
  - 先把 `credential.https://github.com.helper`（或 `credential.https://dev.azure.com/<組織>.helper`）設成空字串，清掉原本的憑證協助程式，再設成 Kumiko 自己的協助程式。
  - Kumiko 的協助程式就是 Kumiko 執行檔本身，加上一個特殊參數；也可以用一支小腳本呼叫回 Kumiko，交給 builder 決定。它回答 git 的 `get`，帳號用使用中的帳號名稱，密碼用權杖；權杖用一次性的方式交給它，例如只對子程序有效的環境變數，或 Kumiko 開的本機管道。`store`／`erase` 一律不做事。
  - 另外設 `GIT_TERMINAL_PROMPT=0`；Windows 加 `GCM_INTERACTIVE=never`。
- 只套用在 https 遠端。遠端是 ssh 時不處理，走 user 自己的 ssh 金鑰。
- 遠端是 github.com 時用 GitHub 使用中的帳號；是 Azure DevOps 時用那個組織的權杖；Kumiko 沒有對應帳號時，不設這些環境變數，行為跟現在一樣，用 user 自己的設定。
- 不動全域 git 設定和鑰匙圈裡 git 原本存的密碼；git 存的舊密碼錯了，也不影響 Kumiko。
- 結果：從 Kumiko 下載的儲存庫，用終端機推送時用的是終端機自己的設定，Kumiko 不幫忙。

### 下載
- `git clone --progress <https 網址> <目標>`，帳號照上一節的做法帶。
- 進度：解析 git stderr 的 `Receiving objects: NN%` 與 `Resolving deltas: NN%`，以事件送給前端。
- 停止：結束 git 程序，刪掉目標資料夾，只刪這次建立的。
- 目標的上層資料夾不存在就建立。

## 錯誤碼與白話
沿用 `ADO_*`、`KEYRING`。新增：
- `GH_AUTH_EXPIRED`：「GitHub 帳號 帳號 已失效，請重新登入」（401）。
- `GH_NET`：「連不上 GitHub，請檢查網路」。
- `GH_DEVICE_EXPIRED`／`GH_DEVICE_DENIED`：「代碼過期了」／「你在瀏覽器拒絕了授權」。
- `CLONE_EXISTS`：「這個位置已經有東西」。
- `CLONE_AUTH`：「沒有權限下載這個儲存庫」，附帳號名稱。
- `CLONE_NET`：「連不上，請檢查網路」。
- `CLONE_FAILED`：其他錯誤，顯示 git 輸出的最後一行（先濾掉網址裡的帳密）。

## 測試
- 後端：
  - device flow 的請求與輪詢，包含 `authorization_pending`、`slow_down`、過期、拒絕（假的 `Http`）。
  - `user/repos` 的解析、換頁與分組（fixture）。
  - Azure DevOps 儲存庫清單的解析（從測試組織 `zuexxstudio` 擷取 fixture）。
  - 遠端網址正規化與比對（各種寫法）。
  - 「已在電腦上」的掃描（在暫存目錄建真的儲存庫）。
  - 帳號的新增、切換、移除與退回規則。
  - 憑證協助程式的環境變數真的生效：用本機 http 伺服器或假的協助程式驗證 git 拿到的是 Kumiko 給的帳密，而且沒有讀到使用者原本的協助程式。
  - 權杖沒有出現在參數裡。
  - clone 到本機的 bare 儲存庫，包含停止後清掉資料夾、目標已存在時擋下；進度解析。
- 前端：分組、篩選、下載目標路徑計算（含 Windows 路徑）、帳號標籤何時顯示（一個帳號不顯示、兩個顯示）。
- 手動：
  - user 註冊 OAuth App 後實際登入。
  - 沿用 gh。
  - 加第二個帳號（可以用同一個帳號的另一種來源模擬）並看到帳號標籤。
  - 下載一個 GitHub 私有儲存庫，以及 `zuexxstudio/kumiko` 的 Azure DevOps 儲存庫。
  - 在 Kumiko 推送一次。

## 留給 builder
- 檔案怎麼拆。建議：後端 `github_http.rs`、`gh_accounts.rs`（或擴充 `accounts.rs`）、`remote_repos.rs`、`clone.rs`、`git_auth.rs`；前端 `remoteRepos.ts`、元件 `RemoteRepos.tsx`、`CloneDialog.tsx`、`AccountChip.tsx`，並擴充 `AccountsSection.tsx`。
- 憑證協助程式怎麼傳權杖最安全。
- 骨架列、錯誤列、窄視窗的細部樣式：照小樣與現有樣式。小樣的 GitHub 卡片是舊版（只有 gh），實作照本文。
