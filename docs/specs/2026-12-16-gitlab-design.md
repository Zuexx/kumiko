# GitLab 帳號與 MR 設計

日期：2026-12-16　小樣：不做（沿用 `design/accounts.html` A、`design/line-comments.html` A 與現有 PR 元件，做完截圖確認）　計畫待辦：26

## 為什麼
公司正在架自己的 GitLab（user 是管理員），之後公司的程式碼與 code review 都會在那台上。現在 Kumiko 的 PR 只支援 GitHub 和 Azure DevOps，公司的 MR 得開瀏覽器。這次讓公司那台 GitLab 的整套 review 流程都能在 Kumiko 裡完成。

## 目標
- 設定頁「帳號」用個人存取權杖（PAT）連接 GitLab 主機，可以連多台主機（公司自架、gitlab.com）。
- git 擷取／推送／clone 自動帶入對應帳號。
- 「從遠端 clone」列出有權限的 GitLab 專案。
- MR：清單、內容與檔案差異、一般留言、逐行留言（解決／重開討論）、核准／取消核准、合併條件、合併（含 pipeline 成功後自動合併）、開新 MR（可選審查者）、pipeline 狀態與重跑失敗的。
- 畫面跟 GitHub、Azure DevOps 用同一套元件。

## 公司環境（user 2026-12-16）
- GitLab 19.6 **CE**（免費版：沒有強制的 approval rules，核准是選用的）。
- 憑證是公開 CA 簽的公司萬用憑證：維持現在的 rustls 內建根憑證，不讀系統憑證庫。
- 只能在內網或 VPN 連線。
- clone 用 HTTPS 和 SSH 都有可能，SSH 可能是非 22 連接埠。

## 不做
- Bitbucket（user 決定以後也不會用）：設定頁的 Bitbucket「之後做」卡片刪掉，GitLab 卡片換成真的。
- OAuth 瀏覽器登入、群組存取權杖、部署權杖。
- 讀系統憑證庫、自簽憑證。
- 一台主機連多個帳號。
- 自動從 `~/.ssh/config` 解析別名（改成讓 user 在帳號填「其他主機名稱」）。
- 已關閉或已合併的 MR、編輯 MR 標題／說明／審查者、建議修改（suggestion）、展開整個檔案、Issue、管理員功能。
- 小樣：沒有新畫面，做完截圖給 user 確認。

## 反目標（做出來但算失敗的情況）
- 權杖寫進一般設定檔、localStorage、log 或 git 指令的命令列參數。
- GitLab 的 MR 長得跟 GitHub／ADO 不一樣，或另開一套畫面。
- 沒開 VPN 時跳錯誤視窗、一直跳通知，或者背景輪詢不停重試。
- 沒連帳號的自架儲存庫被誤認成 GitLab 而出現錯誤；應該當作一般 git，PR 區藏起來。
- 為了 GitLab 把 GitHub／ADO 的行為或測試弄退步。

## user 決定
- 只做 GitLab，以公司自架為主；gitlab.com 順便支援（同一套程式，只差主機網址）。
- 認證只用 PAT，權限 `api`（`read_api` 不能留言、合併）。
- 一台主機只連一個帳號，換帳號用「換權杖」。權杖到期日由 Kumiko 用 API 讀取（`GET /personal_access_tokens/self` 的 `expires_at`），不讓 user 手填，到期前 14 天提醒。
- 合併條件以 GitLab 算好的為準（`detailed_merge_status`），不自己推算。
- 「pipeline 成功後自動合併」接到現有的自動合併開關，可以取消。
- 沒開 VPN：PR 區一行「連不上 <主機>（VPN 有開嗎？）」＋「重試」，不跳錯誤視窗或通知；背景更新連續失敗就拉長間隔，連上後恢復。
- 測試環境：user 的 Mac 連不到公司。開發時在 Mac 上用 colima 跑 `gitlab/gitlab-ce:19.6.4-ce.0`（與公司同版本、同為 CE），fixture 從那裡抓、整套流程在那裡跑（含 runner 跑 pipeline）。最後由 user 在公司的 Windows 筆電連公司 GitLab 照驗收清單驗。
- 本機測試的 GitLab 只有 HTTP：主機網址只接受 `https://`，例外是 `http://localhost`／`127.0.0.1`（只為本機測試，畫面不特別提）。

## 畫面

### 設定頁「帳號」
- 卡片依序：GitHub、Azure DevOps、GitLab。Bitbucket 卡片刪掉。
- GitLab 表單（照 ADO 卡片的樣式）：
  - 主機網址：預設 `https://gitlab.com`，可以改成公司網址。只接受 `https://`；結尾的 `/` 與路徑去掉。
  - 個人存取權杖：密碼框。
  - 其他主機名稱（選填，摺在「進階」裡）：SSH 用不同主機名稱（例如 `ssh.gitlab.公司`）或 `~/.ssh/config` 別名（例如 `gitlab-work`）時填，可填多個。遠端網址的主機名稱符合主機網址或任何一個其他主機名稱，都算這台 GitLab。
  - 說明框：開啟權杖頁面的連結（`<主機>/-/user_settings/personal_access_tokens`）、要勾 `api`、「權杖存在系統的鑰匙圈，不會寫進設定檔」。
  - 按「連接」：先用權杖讀一次自己的帳號資料（`GET /user`）和權杖資料驗證，成功才存；失敗用白話說明（權杖錯誤／權限不足〔沒勾 `api`〕／主機網址錯誤〔不是 GitLab〕／連不上〔VPN 提示〕）。
  - 同一台主機已經連過：「連接」改成提示「這台主機已經連接，要換帳號請按換權杖」。
- 已連接列：主機、名稱 · 使用者名稱、狀態標籤（已連接／即將到期／已失效）、到期日、「換權杖」（主機欄鎖定）、「移除」（確認後才刪）。

### PR 區（沿用現有的清單、詳情、三種位置 `kumiko.prView`）
- origin 是已連接的 GitLab 主機時，PR 區走 GitLab；標題旁標「GitLab」。編號顯示 `!123`。介面沿用「PR」一詞。
- **沒連接這台主機**：遠端主機名稱不是 gitlab.com、也不是已連接的主機時，Kumiko 認不出它是 GitLab，PR 區照現在「不是支援的服務」藏起來。是 gitlab.com 但沒連帳號：一行白話說明＋「到設定連接」。
- **權杖失效**：一行白話說明＋「到設定換權杖」，帳號標成已失效。
- **連不上**：見上面 VPN 的決定。
- **清單**：開啟中的 MR（含草稿）。每列：編號、標題、pipeline 狀態、審查狀態（已核准／等你審查〔你在審查者裡且還沒核准〕／等待審查）或「草稿」、作者頭像。
- **詳情分頁**：
  - 對話：MR 說明（Markdown）、一般留言、逐行留言討論串（顯示檔案與行號，點了跳到檔案分頁該行）、系統事件（例如「核准了」「推送了 N 個提交」）顯示成事件列，依時間排序。可以回覆任何討論串、解決／重開可以解決的討論串。
  - 提交：提交清單。
  - 檢查：MR 的最新 pipeline 與各 job 狀態；有網址就「在瀏覽器看記錄」；失敗的可以「重跑失敗的」（沿用 `pr_rerun_failed`）。
  - 檔案：檔案清單（標出有幾串留言）＋差異，逐行留言照 `line-comments.html` A（新增、刪除、前後文的行都能留言；選多行時「＋」在最後一行）。
- **審查區**：文字框＋「留言」。別人的 MR 有「核准」；已核准過的顯示選中狀態並有「取消核准」。自己的 MR 不顯示核准按鈕。GitLab 沒有「等作者修改」投票，不做。
- **合併區**：
  - 依 `detailed_merge_status` 逐項白話顯示擋住的原因：需要核准、pipeline 要成功、討論要全部解決、有衝突（＋「在瀏覽器開啟」）、草稿（＋「標成可審查」）、需要 rebase（＋「更新分支」，GitLab 的 rebase API）、pipeline 執行中、正在檢查能不能合併。
  - 可以合併時才能按「合併」。合併方式只列專案允許的：合併提交、半線性、fast-forward（依專案 `merge_method` 決定主要方式），加上「壓縮成一個提交」（依專案 `squash_option`：不允許就不列，必須壓縮就固定壓縮）。沿用 `kumiko.prMergeWay`。
  - pipeline 還在跑時，合併按鈕變成「pipeline 成功後合併」（auto-merge），設了之後可以取消（沿用 `pr_disable_auto`）。
  - 合併成功後沿用現有流程問要不要刪遠端分支（MR 有勾「合併後刪除來源分支」時直接照 GitLab 的設定，不再問），接著擷取一次。
- **開新 MR**：沿用 `PrCreate`，審查者欄位沿用 ADO 的搜尋（`pr_search_people`，GitLab 搜專案成員）。說明範本：`.gitlab/merge_request_templates/Default.md`，沒有再找現有的 `.github/`、根目錄、`docs/` 同名檔。可以存成草稿。
- **其他按鈕**：「在瀏覽器開啟 ↗」、「在本機取出」（擷取 `refs/merge-requests/<iid>/head`，有同名的來源分支就切換過去，沿用現有 `pr_checkout`）。
- **頭像**：GitLab 頭像網址公開的直接用；自架主機要認證的，由後端帶權杖取回（比照 `ado_avatar`）；取不到退回姓名縮寫。

### 從遠端 clone（`RemoteRepos`）
- 每台已連接的 GitLab 主機一組，列出 `membership=true` 的專案（分頁讀完），顯示 `group/sub/project`；本機已有的照現在標出來。
- 某台主機連不上（沒開 VPN）時，那一組顯示錯誤，其他組照常（沿用 `OrgError`）。

## 架構

### 遠端網址判斷
- GitLab 沒有固定主機名稱：主機名稱等於 `gitlab.com` 或某個已連接帳號的主機，才算 GitLab。判斷要讀帳號清單，所以跟 `parse_remote`（GitHub）、`parse_ado_remote` 不同，是帶帳號主機清單的函式。
- 要認得的寫法（專案路徑可以有多層子群組，結尾 `.git` 可有可無）：
  - `https://host/group/sub/proj.git`、`https://user@host/...`、`https://host:8443/...`
  - `git@host:group/sub/proj.git`
  - `ssh://git@host/group/sub/proj.git`、`ssh://git@host:2222/group/sub/proj.git`
- SSH 的主機名稱跟 HTTPS 一樣比對，也比對帳號的「其他主機名稱」；SSH 連接埠不影響判斷。
- 開了 PR 區卻認不出來的情況（遠端是 SSH、主機名稱沒有對上任何帳號，但有已連接的 GitLab 帳號）：PR 區不出錯，只多一行提示「如果這是公司 GitLab，到設定在帳號的『其他主機名稱』加上 `<主機名稱>`」。
- 專案以完整路徑（URL 編碼）呼叫 API，例如 `/projects/group%2Fsub%2Fproj`。

### 帳號層
- `accounts` 的 `Account` 加 GitLab（服務、主機、使用者名稱、顯示名稱、到期日、狀態）。權杖只存鑰匙圈，項目名稱以服務＋主機區分。
- `Forge`、`ForgeResult`、`RemoteService`、`RepoGroup`、`git_auth::CredSource` 從「GitHub／ADO 寫死」整理成能加 GitLab 的形狀，拆法由 builder 決定，現有 GitHub／ADO 測試不能退步。

### git 認證
- HTTPS 遠端是已連接的 GitLab 主機時，擷取／推送／clone 用「使用者名稱＋權杖」當認證，做法比照現在 GitHub、ADO 的 `git_auth::env_for`（不放進命令列參數、不寫進 log）。
- SSH 遠端沿用 user 自己的 SSH 設定，Kumiko 不碰。
- git 失敗且看起來是連不上主機時，錯誤後面加 VPN 提示。

### GitLab 用戶端（後端）
- REST API v4，`PRIVATE-TOKEN` 標頭（或 `Authorization: Bearer`），`reqwest`＋rustls。
- 比照 `github_http.rs`／`ado_pr.rs`：組網址與請求內容、解析回應都是純函式，用 fixture 測；實際送出請求集中一處，可換成假的。
- 檔案差異：用 MR 的 `diff_refs`（`base_sha`、`head_sha`、`start_sha`）在本機用 git 算（比照 ADO），避免 API 對大差異截斷；要先擷取 `refs/merge-requests/<iid>/head`。
- 逐行留言：新增討論串帶 `position`（`position_type=text`、`base_sha`／`start_sha`／`head_sha`、`new_path`／`old_path`、`new_line`／`old_line`；前後文的行兩個都帶；多行用 `line_range`）。顯示時以最新的 `diff_refs` 為準，位置對不上目前差異的只出現在對話分頁，標「這段程式已變更」。
- 錯誤一律轉成固定代碼（沒帳號、權杖失效、權限不足、找不到、連不上、網路錯誤），前端轉白話中文。「連不上」與「網路錯誤」分開，連不上（DNS 查不到、連線被拒、逾時）才加 VPN 提示。

### 前端
- 現有 PR 共用型別加 GitLab 的能力差異（沒有「等作者修改」、核准可以取消、合併條件來自 `detailed_merge_status`、討論串可解決）。拆法由 builder 決定。
- `usePullRequests.ts` 依服務選指令；更新時機沿用現有規則（只在目前分頁、至少隔 60 秒），連不上時連續失敗拉長間隔（上限由 builder 定），成功後恢復。
- `AccountsSection.tsx`：GitLab 卡片換成真的，刪 Bitbucket 卡片與相關 CSS（`lg-bb`）、`之後支援`／`之後做` 沒人用就一起刪。

## grill-me 額外分支（PLAN.md）
- **權杖失效**：API 回 401 → 帳號標成已失效、PR 區提示換權杖；git 擷取失敗照現有方式顯示 git 錯誤。
- **衝突中**：MR 有衝突只顯示說明和「在瀏覽器開啟」，不在 Kumiko 裡解（同 ADO）。本機正在合併／rebase 時，「在本機取出」沿用現有切換分支的保護。
- **空儲存庫**：沒有提交就沒有分支可開 MR，「開新 MR」沿用現有條件不顯示。
- **大儲存庫**：差異在本機算；MR 清單與討論串分頁讀完（每頁 100）。
- **git 狀態不能被弄壞**：取出 MR 只擷取 `refs/merge-requests/<iid>/head` 再切換，沿用現有切換分支的檢查（有未提交改動照現有流程處理），不自己動工作目錄。

## 測試
- 後端（`pnpm test:rust`）：
  - 遠端網址：上面所有寫法、多層子群組、自訂連接埠、`.git` 有無、沒連帳號的自架主機不算 GitLab、GitHub／ADO 網址不被誤認。
  - 用公司測試專案抓的真實回應（去掉公司資料）存 fixture：MR 清單、詳情、`detailed_merge_status` 各種值、討論串（一般、逐行、系統、可解決／已解決）、核准狀態、pipeline 與 job、專案合併設定、使用者與權杖資料、專案清單。
  - 請求內容：新增逐行討論串的 `position`（新增行、刪除行、前後文、多行）、核准／取消核准、合併（各方式、壓縮、auto-merge）、取消 auto-merge、建立 MR（審查者、草稿）、rebase、重跑 job。
  - 錯誤分類：401、403、404、連不上、網路錯誤；錯誤訊息不帶權杖或網址。
  - git 認證：GitLab HTTPS 遠端帶入正確帳號、SSH 不帶、沒連帳號的不帶。
  - 帳號：一台主機只能一個、換權杖、移除、主機網址正規化、到期日讀取。
  - 本機算差異、擷取 `refs/merge-requests/<iid>/head`：在暫存目錄建真儲存庫測。
- 前端（`pnpm test`）：共用 `pr.ts` 的純函式（GitLab 合併條件、審查狀態）、輪詢間隔拉長與恢復。
- e2e（`pnpm e2e:browser`）：用假的 GitLab 回應跑帳號連接、MR 清單／詳情、逐行留言、合併、連不上的提示。
- 本機 GitLab（Mac，agent 自己跑）：抓 fixture、在 `pnpm e2e:browser` 之外用真的本機 GitLab 跑整套流程（連接 → 開 MR → 逐行留言 → 核准 → auto-merge／合併 → 刪遠端分支 → 從遠端 clone），SSH 用 2224 連接埠與別名各試一次。觀感截圖給 user 確認。
- 等 user（公司 Windows 筆電）：照驗收清單在公司 GitLab 跑同一套流程，加上權杖存進 Windows 認證管理員、沒開 VPN、公司 SSH 主機名稱是否要填「其他主機名稱」。

## 留給 builder 決定
- `Forge`／帳號／`CredSource` 的抽象怎麼拆、前端型別怎麼拆。
- 各 API 的確切端點（對照 GitLab 19.x 文件）。
- 帳號 JSON 格式與遷移（現有 ADO 帳號要能照常讀）。
- 輪詢拉長的間隔與上限。
- PR 分幾個（建議：① 抽象整理、不改行為 ② 帳號＋git 認證＋clone 清單 ③ MR 讀取 ④ MR 寫入與合併）。
