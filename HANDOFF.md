# Kumiko 交接（2026-12-21）

先讀 PLAN.md（原則、開發規則、進度），再讀這份。

## 下一個 session（2026-12-23，模型：opus）
- 目標：等 user 回報 v0.1.0-beta.15 的兩項實測（同下一段 beta.14 的兩項，換成 beta.15），有問題就修。
- 現況：12-23 補上 #57 的事後獨立審查（`.decisions/audit-gitlab-subpath.md`）。一條發現：連線從 origin 根目錄往下試，PAT 先送到根目錄上的其他服務。user 選修，#61 已合：`gitlab_candidates` 改成從最長的路徑往上試。本機 GitLab 19.6 實測過：專案、群組路徑底下的 `/api/v4/user` 一律 302 到登入頁 → 繼續往上。#60 補回 12/08–12/17 的交接紀錄。沒有開著的分支或 PR。Rust lib 688 在 Mac 全過，`preview_stays_fast_with_many_commits` 在 Mac 沒超時。
- v0.1.0-beta.15 已發（user 2026-12-23 要發；PR #65，tag 在 `e828fba`；Releases 有 dmg、app.tar.gz、x64-setup.exe、簽章、`latest.json` 三種平台）。內容：#61，加上 #64 依賴更新（parse5 8.1.1、git2 0.22／libgit2 2.0.0，是第一次發版時 audit 擋下的兩條公告，#63 release PR 關掉重發）。這次在 Mac 跑 `pnpm release`，`preview_stays_fast_with_many_commits` 沒超時。macOS 打包也因 runner 排不到被取消一次，重跑才補上 Mac 檔。
- 等 user：在公司 Windows 筆電更新到 beta.15，再做下一段 beta.14 那兩項實測（更新、用子路徑網址連 GitLab 看 radix 的 MR）。
- 注意：
  - 本機 GitLab 實測 `local_gitlab_connect_list_clone_fetch_and_ssh_alias` 在第 67 行失敗：clone 成功但沒有 `README.md`。連線用的是根目錄網址，跟 #61 無關；像是本機 fixture 專案被寫入實測改過。下次開本機 GitLab 時查（看 `acme/platform/web` 的 main 還有沒有 README.md）。
  - GitHub macOS arm64 runner 12-23 嚴重排隊：job 等滿 15 分鐘「not acquired by Runner」被取消，連續 4 次，第 5 次才排到。annotation 寫明是 GitHub 容量問題。user 選等，不改 Intel runner（改了要改分支保護的檢查清單）。
- CI 的 macOS（2026-12-24，ci/macos-test-intel）：測試跑 `macos-26-intel`（Apple 晶片 `macos-latest` 12-22～24 約一半排不到 runner，每次被取消 user 就收到 PR failed 通知）。必過是把關 job `macos`：看 `test (macos-26-intel)`，通過就過；排不到（一步都沒跑）也過但留警告；失敗就擋。release 打包還是 `macos-latest`，被取消就 `gh run rerun --failed`。**2027 秋** GitHub 停掉 Intel macOS runner：改回 `macos-latest`（把關裡的 job 名稱一起改）。

## 2026-12-21 beta.14 發版後的交接（等 user 實測仍有效）
- 目標：等 user 回報 v0.1.0-beta.14 的兩項實測，有問題就修。
- 現況：GitLab 子路徑已合進 main（PR #57），v0.1.0-beta.14 已發（PR #58，tag 在 `b29b83b`，雲端打包成功，release 有 `latest.json`、dmg、app.tar.gz、x64-setup.exe 和簽章）。沒有開著的分支或 PR。CI（macOS、Windows、e2e-app）全過。
- 等 user（公司 Windows 筆電）：
  1. 開 Kumiko，工具列出現「新版 0.1.0-beta.14」後更新（開啟約 5 秒後自動檢查，之後每 6 小時；也可在設定 →「開啟關於視窗」→「檢查更新」）。要有能讀 Zuexx/kumiko 的 GitHub 帳號，否則自動檢查會靜靜失敗。
  2. 設定頁 GitLab 貼 `https://devops.lotuspharm.com/gitlab`（或權杖頁網址）＋ PAT（scope 只要 api）連線，開 radix 看 MR 列表。
- 注意：
  - 這次沒開獨立審查（動到認證）：當時 auto mode 不允許開子代理。user 要的話另開審查 session，範圍是 `gitlab.rs` 的 `is_under`／`parse_gitlab_remote`、`accounts.rs` 的 `normalize_gitlab_host`／`find_gitlab`、`git_auth.rs` 的帳號比對。
  - 發 beta.14 沒跑 `pnpm release`：公司電腦跑 `actions::tests::preview_stays_fast_with_many_commits` 會超過 1.5 秒門檻（1.502s，CI 上沒事），user 決定改照腳本步驟手動發、只靠 GitHub CI 把關，門檻沒改。之後在這台跑 `pnpm release` 會卡在本機測試。（2026-12-26 改掉：CI 的 Windows 也超過一次，1.589 秒。user 決定不量秒數，改成數預覽跑幾次 git，測試改名 `preview_runs_as_many_git_commands_for_many_commits_as_for_few`。）

## 12/21 GitLab 裝在子路徑時的紀錄（已合：#57；v0.1.0-beta.14：#58）
- 問題：公司 GitLab 在 `https://devops.lotuspharm.com/gitlab`，舊版只留 origin，API 打到 `/api/v4` → 找不到。
- 做法：帳號的 host（`Account.org`／`GlHost.base`）可帶路徑。`gitlab::is_under(url, base)` 判斷同 origin 且路徑在 base 底下（整段比對）；`authority`／`host_name` 不含路徑。https remote 去掉 base 路徑前綴才當專案路徑，SSH 不用。`normalize_gitlab_host`（Rust 與 `src/gitlab.ts`）保留路徑、去 `?#` 與結尾斜線、在 `/-/` 截斷（可貼權杖頁網址），每段只收 `[A-Za-z0-9._~-]`。連線時從 origin 起逐層試 `{前綴}/api/v4/user`，404／不是 GitLab／沒 username 才往下試。憑證與頭像改用 `is_under`（多個符合取 base 最長）。
- 測試：Rust、vitest 全過，`pnpm build`、`pnpm lint`、clippy 過。沒在真 app 對公司 GitLab 驗過：請 user 在設定頁貼 `https://devops.lotuspharm.com/gitlab`（或權杖頁網址）連線，再開 radix（SSH remote `ssh://git@devops.lotuspharm.com:2222/ra/radix.git`）看 MR。
- 注意：同一主機同時連根目錄與子路徑兩個帳號時，SSH remote 分不出來，取第一個；https 憑證以 origin 為目標，只會給其中一個。

## 2026-12-17 GitLab 收尾開工前（保留背景，已完成：#54 已合）
- 目標：kumiko 支援 GitLab（公司自架 19.6 CE，只能內網／VPN），做到跟 Azure DevOps 一樣完整。計畫的 4 個 PR 都已合（④ 是 #52）。這個 session：**做 GitLab 剩下的小項目**，一個 PR，CI 綠就合（`gh pr merge <n> --merge --repo Zuexx/kumiko` 單獨一條指令；`gh pr view <n> --json state` 確認 MERGED 再刪分支和 worktree）。
- 現況：main 在 `8844a9d`（#52 合併），沒有 worktree、沒有未提交的改動（這份 HANDOFF.md 不提交）。#52 合併時：vitest 614、Rust lib 673（＋3 個 `#[ignore]` 本機 GitLab 實測）、e2e 46 個流程全過，CI 全綠。PLAN.md 第 73 行 ④ 已標 #52 已合。
- 下一步（開 worktree `<kumiko>/.claude/worktrees/gitlab-polish`、分支 `feat/gitlab-polish`；每條先寫會失敗的測試）：
  1. GitLab 系統事件的文字是 Markdown（例如 `marked this merge request as **ready**`），事件列照原樣顯示 `**`：顯示前去掉粗體／程式碼標記（或簡單轉成純文字）。看 `src-tauri/src/gitlab_pr.rs` 怎麼把 system note 轉成事件、前端事件列在哪裡畫。
  2. 401 時把 GitLab 帳號標成已失效（③④ 都沒做；ADO／GitHub 怎麼做的照抄，看 `accounts.rs`）。注意：GitLab 對「已經核准過再核准」也回 401，#52 已經改成先讀 `/approvals` 不會送出這種請求，但其他端點若有類似情況不要誤標。
  3. SSH 遠端主機名稱沒對上帳號時，PR 區提示「在帳號填其他主機名稱」（② 交接列的）。
  4. `gitlab_pr::list_with` 任一筆 MR 讀取失敗整個清單失敗（③ 審查記下沒修）：改成那筆略過或標示，其餘照常。
  5. `pnpm check`、`pnpm test:rust`、`pnpm e2e:browser` 全綠；有畫面改動就截圖，PR 說明附上。
  6. 做完：PLAN.md 記一行、`/next-session`。下一步要做什麼先問 user（GitLab 剩 user 在公司 Windows 筆電驗收，驗收清單在 #52 說明裡）。
- 已定案（user 2026-12-16／17，不要再問）：
  - 只做 GitLab，Bitbucket 永遠不做。gitlab.com 順便支援。公司：19.6 CE、公開 CA 憑證（維持 rustls）、HTTPS 和 SSH 都有、SSH 可能非 22 埠、只能內網／VPN。
  - PAT（`api`），不做 OAuth；一台主機一個帳號；到期日從 API 讀；帳號有選填「其他主機名稱」。
  - 不做小樣。開發用 Mac 上的本機 GitLab CE（colima），最後 user 在公司 Windows 筆電驗。
  - user 2026-12-17：CI 全綠就合，不用再問。
- 注意：
  - 本機 GitLab **已關**（colima、`kumiko-gitlab`、`kumiko-gitlab-runner`）。要用：`colima start && docker start kumiko-gitlab kumiko-gitlab-runner`（網路相關指令要 `dangerouslyDisableSandbox`），`curl -H "PRIVATE-TOKEN: …" http://localhost:8929/api/v4/user` 回 200 就好（約 5 分鐘）。專案 id 6＝`acme/platform/web`。git 被拒 `remote: Invalid iat`：`colima ssh -- sudo date -u -s "$(date -u +'%Y-%m-%d %H:%M:%S')"`。權杖在 `~/.kumiko-gitlab/tokens.json`（alice、bob、root）。用完要關。
  - 本機實測：`cd src-tauri && cargo test --lib local_gitlab -- --ignored`；寫入流程每跑一次會在本機 GitLab main 留下測試檔並合併一個 MR。`capture.sh` 會重建整個專案並改掉所有 fixture，不要隨便跑。
  - **fixture 不能帶秘密**：repo 是公開的。提交前 grep `glpat-`／`glrt-`。
  - 本機 GitLab 19.6 實測過的 API 行為：重複核准回 401、沒核准時取消核准回 404、核准／合併的 sha 不符回 409；CE 預設作者可以核准自己的 MR。
  - CI 一輪約 15 分鐘（Windows 最慢）；macOS 常排不到 runner（job 顯示 cancelled、「not acquired by Runner」），`gh run rerun <id> --failed`。#52 的 CI 出過一次 e2e `history` 流程「Maximum call stack size exceeded」（只在 macOS、只一次，本機跑 5 次都過，原因沒查到）；再出現要存整段 log 查。`organize::tests::works_with_commit_signing` 的偶發失敗已在 #52 修掉（假 gpg 要先讀完 stdin）。
  - 偶發測試再失敗時，用 `pnpm test:rust 2>&1 | tee <scratchpad>/x.txt` 存整段輸出再查。
  - 新 worktree 第一次提交 pre-commit 會從頭編譯 Rust（超過 2 分鐘）。
  - 前端的中文要包 `tr()` 而且 `src/locales/en.ts` 要有英文；正規表示式裡的中文標點寫成 `\uFF0C` 這類跳脫。後端中文用 `tr!`。

## 2026-12-17 GitLab ④ 審查交接（保留背景，已完成：#52 已合）
- 人工審查 `dde8eeb..feat/gitlab-4-mr-write`，報告 `.decisions/audit-gitlab-4.md`；修三條（各有先失敗的測試）：核准帶畫面上看到的 head（`pr_review` 加 `expectHead`）、核准／取消核准前先讀 `/approvals`（重複核准的 401 不再顯示成權杖失效）、`diff.suppressBlankEmpty` 時空白前後文行也計行號。順便升 vite 8.4.4（GHSA-p4f5-76q4-ffq7，CI 的 pnpm audit 擋下）、修 organize 簽章測試的偶發失敗。截圖在 `.decisions/screenshots-gitlab-4/`。user 說全綠就合。

## 2026-12-17 GitLab ④ 實作交接（保留背景，已完成實作，等審查）
- 照 `docs/plans/2026-12-16-gitlab.md`「PR ④」1～10 項做完，細節見上面與 PLAN.md 第 73 行。③ 留給 ④ 的（寫入按鈕、`expectHead`、`need_rebase`→rebase、job id 重跑）都接上了。

## 2026-12-17 GitLab ③ 審查交接（保留背景，已完成：#50 已合）
- 人工審查 `41d0a2d..feat/gitlab-3-mr-read`，報告 `.decisions/audit-gitlab-3.md`；修兩條（各有先失敗的測試），vitest 613、Rust lib 643、e2e 45 全過，CI 全綠，user 看過截圖後合併。

## 2026-12-16 GitLab ③ 實作交接（保留背景，已完成實作）
- ③ 的實作 session 照 `docs/plans/2026-12-16-gitlab.md`「PR ③」1～7 項做完，細節見上面與 PLAN.md 第 72 行。
- ② 的截圖當時沒給 user 看到（worktree 刪掉時 `e2e/out-browser` 一起沒了）；要看在 main 跑 `pnpm e2e:browser`，看 `e2e/out-browser/gitlab-account/` 和 `remote-repos/03-GitLab 清單.png`。

## 2026-12-16 GitLab ② 交接（保留背景，已完成：#49 已合）
- 目標：kumiko 支援 GitLab（公司自架 19.6 CE，只能內網／VPN），做到跟 Azure DevOps 一樣完整。這個 session：**審查 PR ②（網址判斷、帳號、git 認證、clone 清單）**，修掉發現後推送、開 PR、CI 綠就合。
- 現況：
  - worktree `/Users/zuexx/Documents/labs/ai-projects/kumiko/.claude/worktrees/gitlab-2`，分支 `feat/gitlab-2-accounts`（從 main `4d97476` 切，沒有 upstream、**還沒推送**），3 個提交 `a32840c`、`b255ba9`、`4e6d839`，沒有未提交的改動。這份 HANDOFF.md 不提交。
  - 測試：vitest 592、Rust lib 616（＋1 個 `#[ignore]` 本機 GitLab 實測）＋整合測試全過、`pnpm check` 過、`pnpm e2e:browser` 44 個流程全過（新增 `gitlab-account`，`remote-repos` 加 GitLab 段）。
  - 本機 GitLab 實測已跑過且通過：`cd src-tauri && cargo test --lib gitlab_local -- --ignored`（權杖錯→`GL_AUTH`、連不上→`GL_UNREACHABLE`、連 alice、列出 acme/platform/web、帶權杖 http clone 私有專案、不帶權杖失敗、fetch、`ssh://git@localhost:2224/…` 與別名 `gitlab-work:` 都認得、SSH 不帶權杖）。colima 和容器 `kumiko-gitlab` 已停。
  - 植入錯誤本機證明（要寫進 PR 說明）：輸出在 `/private/tmp/claude-501/s/816450951761/scratchpad/planted.txt`（可能被清掉，以下是結果）。
    1. 帳密依「主機名稱」找帳號（其他連接埠／http 也拿到權杖）→ `git_auth_tests::gitlab_ssh_and_unconnected_hosts_get_nothing` 失敗。（只把 origin 比對改成比主機名稱、但仍用 origin 查帳號，測試不會失敗：查帳號那層也是完全比對，兩層都擋）
    2. 分頁不檢查同一台主機 → `gitlab_http::tests::get_all_follows_next_on_the_same_host_only` 失敗。
    3. 拿掉 `api` 權限檢查 → `gitlab_accounts_tests::connect_without_api_scope_is_refused_and_nothing_is_saved` 失敗。
    4. VPN 提示不看是否連不上 → `git_auth_tests::vpn_hint_only_for_connected_gitlab_when_unreachable` 失敗。
    5. 任何主機都當 GitLab → `gitlab::tests::host_not_connected_is_not_gitlab`、`github_and_ado_are_not_gitlab`、`pr::tests::route::forge_is_gitlab_only_for_connected_hosts_and_gitlab_com` 失敗。
    6. 前端同主機判斷不正規化 → `src/gitlab.test.ts`「同一台主機已經連過」失敗。
  - 截圖：`.claude/worktrees/gitlab-2/e2e/out-browser/gitlab-account/`（連接表單、連不上、已連接）、`e2e/out-browser/remote-repos/03-GitLab 清單.png`。PR 說明附上，最後給 user 看。
- 下一步：
  1. 在 worktree 審查 `git diff 4d97476..feat/gitlab-2-accounts`，報告寫 `/Users/zuexx/Documents/labs/ai-projects/kumiko/.decisions/audit-gitlab-2.md`，只報重跑得出來的發現。重點：`src-tauri/src/git_auth.rs`（GitLab 帳密只給和帳號主機完全相同的 origin、`with_vpn_hint` 接在 `git.rs` 的 `git_stdin`／`git_env`）、`accounts.rs` 的 GitLab 函式（`GL_ALREADY`、replace、正規化、鑰匙圈 key `gitlab:<主機網址>`）、`gitlab_http.rs`（錯誤字串不含網址／權杖）、`remote_repos.rs`（ADO 清單只拿 ADO 帳號）、`clone.rs` `check_https` 放行 `http://localhost`／`127.0.0.1`、前端 `GitlabCard.tsx`。
  2. 每條發現先寫會失敗的測試再修。`pnpm check`、`pnpm test:rust`、`pnpm e2e:browser` 全綠。
  3. `git push -u origin feat/gitlab-2-accounts`、`gh pr create`（內文：做了什麼、測試數字、植入錯誤、截圖、驗收清單「沒在真 app 驗過：Windows 認證管理員存權杖、公司 GitLab、沒開 VPN」）。CI 綠就合：`gh pr merge <n> --merge --repo Zuexx/kumiko` 單獨一條指令；先 `gh pr view <n> --json state` 確認 MERGED 才刪分支和 worktree。
  4. 更新 PLAN.md 第 71 行 ② 的「等獨立審查」為已合，再 `/next-session --repo kumiko --task impl` 做 ③（MR 讀取，見 `docs/plans/2026-12-16-gitlab.md`「PR ③」）。
- 已定案（user 2026-12-16，不要再問）：
  - 只做 GitLab，Bitbucket 永遠不做。gitlab.com 順便支援。公司：19.6 CE、公開 CA 憑證（維持 rustls）、HTTPS 和 SSH 都有、SSH 可能非 22 埠、只能內網／VPN。
  - PAT（`api`），不做 OAuth；一台主機一個帳號；到期日從 API 讀；帳號有選填「其他主機名稱」。
  - 不做小樣，做完截圖給 user。user 的 Mac 連不到公司：開發用 Mac 上的本機 GitLab CE（colima），最後 user 在公司 Windows 筆電驗。
- ② 裡我自己決定、user 還沒表示意見的（寫進 PR 說明）：
  - `gitlab_connect` 多一個 `replace` 參數：「連接」遇到已連過的主機回 `GL_ALREADY`，「換權杖」帶 `replace: true`。
  - clone 清單 GitLab 專案：粗體是專案名，下一行是群組路徑；「依擁有者分資料夾」時照群組路徑分（`<根>/acme/platform/web`）；略過 GitLab 19 的 `-deletion_scheduled-N` 專案。
  - ② 的 GitLab 儲存庫 PR 區照「不是 GitHub」藏起來（`ForgeResult::NotGithub`），PR 指令回「GitLab（主機）還不支援這個操作」，③ 再接上。
  - `GlId::api`／`web_url`／`enc` 因 clippy dead code 先拿掉，③ 加回。
  - 帳號列的別名改放在按鈕「其他主機名稱（2）」；帳號列和 ADO 列的按鈕間距偏寬是既有樣式，沒動。
- 注意：
  - 偶發測試又出現（12/16），這次是另一個：`actions::tests::preview_stays_fast_with_many_commits` 的 `git push -q -u origin main` 失敗：`error: Could not read 3e2624ac…` / `fatal: Failed to traverse parents of commit 37ac06bc…` / `remote unpack failed` / `[remote rejected] main -> main (unpacker error)`，暫存目錄 `kumiko-test-7606-16`。同一輪前一次失敗的是 `log_with_bigger_limit_keeps_the_same_order_for_loaded_rows`（commands_tests.rs:46 的 `sh()`）。看起來是本機儲存庫的物件在測試中途不見；查過沒有測試設 `GIT_DIR`／`GIT_OBJECT_DIRECTORY`、沒有測試刪 `kumiko-test-*`。還沒找到原因，重跑會過。
  - **fixture 不能帶秘密**：repo 是公開的。③ 加 runner／pipeline fixture 時先 grep `token`／`glrt-`／`glpat-` 再提交（`capture.sh` 的 `save()` 會把 `runners_token` 換成 `REDACTED`）。
  - colima 的網路要 `dangerouslyDisableSandbox`；起來後 `/-/readiness` 回 404 也沒關係，用 `curl -H "PRIVATE-TOKEN: …" http://localhost:8929/api/v4/user` 回 200 判斷好了沒（重開約 5 分鐘）。VM 的 IPv6 不通，拉映像檔逾時先 `colima ssh -- sudo sysctl -w net.ipv6.conf.all.disable_ipv6=1`。權杖在 `~/.kumiko-gitlab/tokens.json`。
  - 新 worktree 第一次提交 pre-commit 會從頭編譯 Rust（超過 2 分鐘）。CI 一輪約 15 分鐘（Windows 最慢）。
  - 前端的中文要包 `tr()` 而且 `src/locales/en.ts` 要有英文；正規表示式裡的中文標點要寫成 `\uFF0C` 這類跳脫，不然 i18n 檢查會抓。

## 2026-12-08 交接（保留背景）
- 12/08 更新：④ 遷移前手寫型別比對做完，0 個實際 bug（#43 已合，main `de62fa4`，細節在 PLAN「目前進度」和 #43 說明）。tauri-specta 下一版會拿掉 `#[specta::specta]`、要求 tauri ≥ 2.13，升版注意事項在範本 README「前後端型別」。還欠 user 在 Mac 實機檢查（關於視窗、clone 進度條、更新下載進度），見範本 HANDOFF。
- 目標：範本強化計畫（`tauri-template/docs/plans/2026-12-07-template-hardening.md`）八個 PR 全部完成。下一步在範本做（範本補 specta 寫法、比對 kumiko 舊手寫型別、查 tauri-specta issues、請 user Mac 實機檢查），見 `/Users/zuexx/Documents/labs/ai-projects/tauri-template/HANDOFF.md` 最上面。
- 現況：kumiko main `8beee06`（#40 tauri-specta、#41 輸入參數改 enum、#42 README 徽章與拖放說明，都已合）。Home `2a565cb`（#20：typecheck／test 涵蓋 e2e-harness 的測試檔，Home 裝了 vitest）。沒有開著的 worktree；這份 HANDOFF.md 不提交。
- #40 重點（細節在 PR 說明）：
  - 前端呼叫後端只透過產生的 `src/ipc/bindings.ts`；型別從 `src/ipc/types.ts` 用原名 import（specta 對有 `Option` 欄位的型別分成 `X_Serialize`／`X_Deserialize`，`disable_serde_phases` 會被 `GhAccount.gh_gone` 的 `skip_deserializing` 擋）。
  - 64 位元欄位：`#[specta(type = specta_typescript::Number)]`；指令參數用 `ipc::JsNumber`。不要用 `f64`（匯出成 `number | null`）。
  - 固定值的欄位和參數都是 Rust enum（`RefKind`、`DirState`、`CheckState`、`MergeWay`、`DiffMode`、`ReviewKind`…），`types.ts` 不手寫聯集。新的字串參數用 `str_enum!(Name { V = "text" })`（`src-tauri/src/str_enum.rs`，產生 serde 名稱和 `as_str()`）。
  - 指令參數名不能是 TS 保留字（已改 `new_name`、`is_private`）。
  - `errText`、`isMarkersErr`、`AUTO_STASH_MSG` 在 `src/backendText.ts`。
- 發版：v0.1.0-beta.11 其實 12/07 已經發了（GitHub pre-release）。user 12/08 說先不急著發下一版。
- 偶發測試 `log_with_bigger_limit_keeps_the_same_order_for_loaded_rows`：12/08 在本機整套跑時又失敗一次（`sh()` 裡某個 git 指令失敗，當時沒留完整訊息）。查過：整套 32 執行緒跑 6 次、單獨 4 個並行跑 160 次都沒重現；暫存資料夾不會撞名（pid＋計數）；測試裡沒有別處改環境變數；CI 舊 log 已過期。沒改程式。下次再失敗，存下完整的 panic 訊息（`git [...] 失敗：<錯誤>`）再查。

## 2026-12-08 範本強化 ④ kumiko 交接（保留背景，已完成）
- 目標：範本強化 ④ kumiko：照搬範本 PR #21（tauri-specta），前端指令和事件改用 Rust 產生的 `src/ipc/bindings.ts`，刪手寫的 `src/ipc/api.ts`。
- 現況：kumiko main `c5294aa`（#39 已合：同步 Home H④ 的 `invoke-only-in-generated`，kumiko 還沒有 bindings.ts 所以規則沒生效）。沒有開著的 worktree；這份 HANDOFF.md 不提交。範本 #21 已合（tauri-template main `3a452bd`），審查報告 `/Users/zuexx/Documents/labs/ai-projects/tauri-template/.decisions/audit-hardening-4.md`。`grep -rn "#\[tauri::command\]" src-tauri/src` 共 121 個。
- 下一步：
  1. 開 worktree `kumiko/.claude/worktrees/hardening-4-specta`（分支 `feat/hardening-4-specta`）。
  2. 照計畫 `/Users/zuexx/Documents/labs/ai-projects/tauri-template/docs/plans/2026-12-07-template-hardening.md`「④ kumiko」做：一個 PR、分模組各自提交（型別 `derive(specta::Type)`、指令 `#[specta::specta]`、呼叫端改 `commands.x`、刪 `api.ts` 對應函式），中間提交 `--no-verify`，最後一個提交刪 `api.ts` 且 `pnpm check` 全綠。
  3. 先 `grep -rn "u64\|i64\|usize" src-tauri/src` 列跨 IPC 的欄位，逐個決定 `#[specta(type = f64)]` 或改字串，寫進 PR 說明。
  4. 範本做法直接抄：`tauri-template/src-tauri/src/ipc.rs`（`SpectaRuntime` trait＋`specta_runtime!` 巨集＋`OnceLock`）、`src-tauri/src/events.rs`（`app_events![...]` 一份清單產生 `ALL` 和 `collect()`）、`src-tauri/tests/bindings.rs`（`bindings_are_fresh`／`#[ignore] write_bindings`）、`package.json` 的 `bindings` script、`lib.rs` 的 `invoke_handler`／`setup_with`（`mount_events`）、bridge 測試從 `ipc.rs` 的 `collect_commands![` 讀指令清單、README「前後端型別」。
  5. 植入錯誤三項（同範本）本機證明，寫進 PR 說明；推上去 CI 綠就自己審、自己合（`gh pr merge <n> --merge --repo Zuexx/kumiko` 單獨一條指令），更新 kumiko PLAN.md 進度和這份 HANDOFF。
- 已定案：一個缺口一個 PR、植入錯誤本機證明、自驗自合、opus、不派子代理、審查不用 `/code-review`（自己審）。
- 注意：
  - `collect_commands!` 不能用外層泛型 `R`，泛型指令寫 `cmd::<$runtime>`；edition 2024 的 `invoke_handler(&self)` 會借用 builder，要 `'static`（所以用 `OnceLock`）。
  - 用到 `Wry` builder 的測試要放整合測試（`tests/`），lib 單元測試在 Windows 會 exit `0xC0000139`（沒嵌 Common-Controls manifest）。
  - 後端的中文字串會被 `i18n.coverage` 測試抓，bindings 檔頭用英文。
  - `report_frontend_error` 在 `logging.rs`，前端呼叫在 `src/ipc/api.ts` 的 `api.reportFrontendError`。
  - npm script 在 Windows 跑 cmd，不能用 `VAR=1 cmd` 前綴。
  - 指令回傳 `Result<T, String>` 在 `ErrorHandlingMode::Throw` 下 TS 型別是 `T`、失敗 reject；確認呼叫端原本的錯誤處理（`api.ts` 若有包裝錯誤型別要對齊）。

## 2026-12-08 範本強化 ③ kumiko（保留背景，已完成）
- PR #38：照搬範本 #20，`lib.rs` 的 `setup_with(app, LogPlacement)` 掛 log、panic hook 再呼叫 `use_app_accounts_for_git`（改私有）；bridge 寫 `<HOME>/logs`；`report_frontend_error` 放在 `logging.rs`。
- e2e `log-no-token`：前端送權杖進 Rust 的只有 `account_connect`（ADO PAT，`native_only`）和 `clone_repo` 的網址（可帶 `https://<權杖>@…`，瀏覽器模式真的跑）。`account_connect` 裡面加 log 抓不到（bridge 不執行）。`openAccounts` 搬到 `e2e/fakes.ts`。
- 四項植入錯誤本機證明，輸出在 PR #38。本機 vitest 576、Rust 591、e2e:browser 43 個流程；CI 全綠含 e2e-app。

## 2026-12-08 修 e2e-app 偶發失敗（保留背景，已完成）
- kumiko #36、Home #16、tauri-template #19 已合。細節見上面「e2e-app 偶發『等不到 #root > *』已修」。

## 2026-12-08 e2e-app 偶發「等不到 #root > *」已修（觀察中）
- 根因：Windows runner 跑系統維護（TiWorker、某個 svchost 吃滿一核）時，app 冷啟動要等 4～14 秒才載入頁面；kumiko.exe 和 WebView2 是閒著在等系統，不是 app 的問題。Defender 開／關都一樣。證據：診斷 run 47971084309、47973038029（遠端分支 `diag/e2e-start`，不合併，`e2e/diag-start.ts` 可重用）。
- 修法（user 選的）：harness 等 app 起來另設期限 `startupMs`（預設 60 秒），逾時寫「app 在 N 秒內沒有起來」；流程內的 UI 等待維持 10 秒。Home #16、kumiko #36、tauri-template #19 已合併。
- 觀察：main 的 e2e-app 如果出現「app 在 60 秒內沒有起來」，代表卡得比量到的 14 秒還久，就要查那個 svchost 是哪個服務（`tasklist /svc`）。
- 順手發現：Home 的 `pnpm typecheck` 不檢查 `e2e-harness/ts/*.test.ts`，型別錯誤要到同步過去後的 pre-commit 才抓到。還沒修。
- 2026-12-06 那批的 e2e 失敗（palette element not interactable、welcome、tabs 拖曳）都在 ci/windows-webdriver-e2e 開發期間，之後沒再出現。

## 11/24 繼續路線修完時的紀錄
- 目標：等 user 決定要不要發 beta.11。
- 現況：main 已推送（11/26），分支 `feat/organize-commits` 已刪。CI（git 2.56.1）曾因 autostash 訊息措辭改了而失敗，已改成比對 `refs/stash` 判斷（commit「改用暫存清單判斷…」），CI macOS 501、Windows 488 全過；Windows 的 commentChar 控制字元也確認可用。測試：`pnpm build` 過、vitest 461 passed、Rust 501 passed。
- 審查報告 `.decisions/audit-organize-fixes.md` 三條都成立、都修了（先寫失敗測試）：
  1. `on_stop()`：沒有衝突檔案但有沒加入的已追蹤改動（git 拒絕繼續）→ 不 abort，停在原處，錯誤列出檔案。測試 `continue_refused_for_unstaged_edit_keeps_it`。順便：衝突沒解完按繼續，錯誤改用 git 在 stdout 的話（以前是空字串），測試 `continue_with_unresolved_conflict_says_why`。
  2. 繼續後被 hook 擋下：仍放棄（停著也只能放棄，hook 會再擋），但訊息明說「解好的衝突也一併放棄」。測試 `rejected_after_continue_says_resolution_is_discarded`。
  3. `reason()` 改吃整個 Output：逐行去掉進度、Could not apply、amend／continue 提示，保留每一段；stderr 空就用 stdout。測試 `hook_reason_keeps_every_paragraph`。
- 11/26 補（user 改成要擋下）：rebase 停下後有沒加入的已追蹤改動（不含衝突檔）時，「放棄／中止」被擋下：後端 `abort_operation` 回錯誤列出檔案（`organize::unstaged`），前端 `lostOnAbort`（`src/wip.ts`）顯示「還不能放棄」說明。實測只有 `rebase --abort` 會洗掉，合併、cherry-pick、revert 的中止會保留，所以只擋 rebase。測試 `abort_refused_while_unstaged_edits_exist`。沒在真 app 看過。i18n 檢查器在 `trf!(` 後換行會算錯行號，中文字串要放同一行。
- 注意：沒加入的「未追蹤」檔案不算（abort 不會刪未追蹤檔，但若同路徑在原分支被追蹤會被蓋掉，極少見，沒處理）。前端遇到繼續失敗而 rebase 還在的情況，沿用原本「衝突沒解完」那條路，沒在真 app 看過。其他沿用下面段落。

## 11/24 afa44ce 送審時
- 目標：afa44ce（修審查三條）送獨立審查中（user 11/24 核准），報告在 `.decisions/audit-organize-fixes.md`；審查完照報告修，再等 user 決定推送／發 beta.11。審查完成前不要推送 main。
- 現況：本機 main 在 8d0483c「合併：整理提交」，**還沒推送**；HANDOFF.md 這段改動沒提交。分支 `feat/organize-commits` 還在（合回後可刪，先問 user）。測試：`pnpm build` 過、vitest 459 passed、Rust 496 passed。
- 審查報告 `.decisions/audit-organize-commits.md` 3 條都成立、都修了（commit afa44ce），每條先寫失敗測試再修：
  1. `pending()` 對不上時不再刪 `<gitdir>/kumiko/organize/`（套用剛開始、記號還沒寫時被狀態輪詢刪掉）。測試 `status_polling_during_apply_does_not_break_it`。
  2. rebase 帶 `-c core.commentChar=\x01`，`#` 開頭的訊息行與內文保留；git 自己的註解用同一個字元照樣被刪。測試 `hash_lines_in_message_are_kept`、`hash_lines_survive_conflict_and_continue`。
  3. rebase 停下來但沒有衝突檔案（例如 commit-msg hook 擋下）：自動 `rebase --abort`、回到原樣、把 git 的原因（去掉進度與「git rebase --continue」提示）當錯誤回給前端；對話框保留改到一半的清單。測試 `rejected_message_restores_branch_and_reports_why`。user 選不再開審查、直接合回。
- 注意：
  - Windows 上 git 是否接受控制字元當 commentChar 沒驗，靠 CI 的 windows Rust 測試。
  - 繼續整理時若後面某筆被 hook 擋下，也會整個放棄（已解決的衝突要重做）。
  - 從終端機 `git rebase --continue` 完成整理時，`<gitdir>/kumiko/organize/` 會留著（無害，下次套用前清掉）。
  - 沿用上一段的偏離與未驗證：工具列按鈕被擋時不顯示（規格是灰掉）、C 版面不調暗範圍外、A 對話框有改動時點外面不關、e2e `e2e/flows/organize.ts` 沒在真 app 跑過。
  - Rust 測試 `commands::tests::log_with_bigger_limit_keeps_the_same_order_for_loaded_rows` 偶發失敗過，這次沒出現。
  - beta.10 更新與語法上色 user 還沒回報。README 拖放「變基」與版本徽章 beta.2 待修（user 沒要求）。
  - 新介面文字包 `tr` 並在 `src/locales/en.ts` 加英文；回覆 user 用繁體中文；不派子代理。

## 11/24 整理提交開工前
- 目標：照實作計畫做「整理提交」（互動式 rebase，介面不提 rebase）。
- 現況：分支 `feat/organize-commits`（從 main 切出），只有一筆提交：計畫檔 `docs/plans/2026-11-24-organize-commits.md`。還沒寫任何程式。main 上的測試數字：vitest 448 passed、Rust 469 passed。
- 下一步：`/pstack 實作 docs/plans/2026-11-24-organize-commits.md`（規格 `docs/specs/2026-11-23-organize-commits-design.md`）。在 `feat/organize-commits` 上照計畫的「工作單位」1→11 做，每個單位先寫失敗的測試。
- 已定案（不要再問 user）：
  - 做法：`git rebase -i --autostash --empty=drop`，`GIT_SEQUENCE_EDITOR` 換待辦、`GIT_EDITOR` 跑 `<gitdir>/kumiko/organize/editor.sh`。這個腳本讀 `rebase-merge/done` 最後一行的提交編號，去找 `msgs/<編號>`。合併成一筆＝第一筆 pick／reword，其餘 fixup。一定要帶 `-c rebase.updateRefs=false`。
  - 衝突後的繼續靠 `<gitdir>/kumiko/organize/state.json` 認出是整理提交；完成時記成 `Kind::Organize`。
  - 規格的其他決定都在規格檔裡，user 已確認。
- 注意：
  - 編輯器的做法已在 macOS 暫存儲存庫實測過：reword 正常、fixup 保留第一筆訊息、衝突停在 reword 那筆時繼續後新訊息有套上、衝突停在一般 pick 時繼續後訊息不變、autostash 正常。Windows 沒驗過，要靠 CI 的 windows Rust 測試確認。
  - beta.10 已打包上架（release 有 latest.json、dmg、app.tar.gz、exe 和簽章）。已請 user 在 beta.9 的 Mac 上試更新與語法上色，user 還沒回報。
  - Rust 測試 `commands::tests::log_with_bigger_limit_keeps_the_same_order_for_loaded_rows` 在 beta.10 發版時偶發失敗過一次，再出現就要查原因。
  - next-session 腳本已改成新分頁沿用目前的 cswitch 帳號（`CSWITCH_ACCOUNT`，commit 11b98f9，在 main）。
  - 新介面文字要包 `tr` 並在 `src/locales/en.ts` 加英文；`src/RepoView.tsx` 約 1358 行，新邏輯放新檔。
  - README 寫拖放可以「變基」但實際上停用、版本徽章停在 beta.2，之後順手修（user 還沒要求）。
  - 回覆 user 用繁體中文；不派子代理。

## 11/10 beta.9 發版（打包與自動更新還沒驗）
- 目標：確認 v0.1.0-beta.9 雲端打包成功，請 user 驗證 beta.8 → beta.9 的自動更新。
- 現況：main 已推送，tag `v0.1.0-beta.9` 已推（commit 63ef729「版本 0.1.0-beta.9」），雲端打包中：https://github.com/Zuexx/kumiko/actions 。工作目錄乾淨。測試：vitest 428 passed、Rust 469 passed。e2e（`e2e/flows/multi-delete.ts`、`worktree.ts`）這台 Mac 跑不了，沒在真 app 驗過。
- 下一步：
  1. `gh run list --repo Zuexx/kumiko --limit 3` 看打包有沒有成功；失敗就讀 log 修。
  2. 成功後確認 release 有 `latest.json` 和各平台安裝檔（`gh release view v0.1.0-beta.9 --repo Zuexx/kumiko`）。
  3. 只給 user 一個動作：「在裝了 beta.8 的 Mac 打開 Kumiko，看工具列有沒有『新版 0.1.0-beta.9』，點開更新，回報成不成功。」Windows 同理。
  4. 驗收中順便請 user 在側欄試多選刪除與工作樹（e2e 沒跑過）。
- 已定案（不要再問 user）：
  - 獨立審查的 F1（復原/重做不刪其他工作樹用的分支）、F3（子模組／separate-git-dir 分頁名稱）、F4（刪除紀錄只記成功的）都已修並補測試，已合回 main。
  - F2 不修（被忽略的檔跟著工作樹刪是對的）；`doDelete` 保留紅色 toast（已逐條列原因、失敗少見）；鎖住的工作樹英文訊息、復原後上游設定不見都不處理。
- 注意：
  - main 上有一筆 67716f6（標題與我的 704aa58 相近）我沒做過，來源不明；user 說程式碼和分支沒差別，只有 HANDOFF.md 不同。不用處理，除非 user 問。
  - 回覆 user 用繁體中文。

## 11/10 多選刪除與工作樹（規格 `docs/specs/2026-11-10-branches-worktrees-design.md`）
- 目標：實作「多選刪除分支＋工作樹」，做完發 v0.1.0-beta.9，讓 user 實測 beta.8 → beta.9 的自動更新。
- 已定案（不要再問 user）：
  - 多選 = A 側欄 ⌘／Ctrl＋點、Shift＋點（本機＋遠端分支）＋ C「整理分支」視窗；兩種都在，不加設定頁選項。
  - 確認窗：已合併預設勾、未合併預設不勾（勾了才 -D）、不能刪（目前分支／其他工作樹在用）灰掉寫原因；「一併刪除遠端」預設不勾。
  - 復原：本機一批算一步（新 `Kind::DeleteBranches`），遠端每個仍各自一步 `DeleteRemote`。
  - 工作樹 = A 側欄區塊（本機下方）：列出、＋新增、雙擊開新分頁、右鍵移除；有變更時紅色警告才 `--force`。預設資料夾 `<主工作樹>/.worktrees/<分支名 / 換 ->`，寫進 `.git/info/exclude`。
  - 雙擊被其他工作樹佔用的分支 → 直接開那個工作樹的分頁。
  - 標籤多選、lock／prune 不做。
- 發版：功能合回 main、e2e 過了之後發 beta.9（照之前的出版腳本）。user 會先在 Mac 和 Windows 裝好 beta.8；發完請 user 看工具列有沒有「新版 0.1.0-beta.9」、能不能更新成功（只給一兩個動作）。
- 注意：
  - 已實測：`git branch -d` 刪被工作樹用的分支會失敗（"used by worktree at"）；資料夾被手動刪掉的工作樹，一般 `git worktree remove` 就能清掉紀錄；連結工作樹的 `--absolute-git-dir` 是 `.git/worktrees/<名稱>`，復原紀錄各自一份。
  - 新介面文字一定要包 `tr` 並在 `src/locales/en.ts` 加英文，否則 `i18n.coverage.test.ts` 會失敗。
  - `src/RepoView.tsx` 已 1343 行，新邏輯盡量放新檔（例如 `src/branchSelect.ts`、`src/worktree.ts`、`components/WorktreeSection.tsx`）。

## 11/06 工作流程與其他
- 另開範本專案 `~/Documents/labs/ai-projects/tauri-template`（Kumiko 同技術棧的原型範本），跟 Kumiko 的程式無關。
- 工作流程改動（grill-me、pstack、next-session 技能；docs/specs、docs/plans 改名；.gitignore 改 `.decisions/`）已合回 main 並推送。
- user 說 Windows 上的 ADO 審查者與 beta.6 normalize_org 已驗過，沒問題。
- 剩下的待辦：`src/RepoView.tsx` 拆檔。新功能用 `/grill-me`。
- superpowers 外掛已從使用者層級移除，這個專案不再用 superpowers。
- 規劃用 Opus、實作用 Sonnet；實作要用 Opus 先申請。**永遠禁止派子代理**（全域規則在 `~/.claude/CLAUDE.md`）。階段完成用 `/next-session` 換 session。
- next-session 腳本只在 iTerm2 實測過開分頁／依 id 關分頁；herdr、Orca 只跑過 `--dry-run`，Windows Terminal 沒試過。關閉失敗的紀錄在系統暫存目錄 `next-session-close.log`。

## 11/03 自動更新與 CI 測試（做完，待合併／待驗）
- CI：`.github/workflows/test.yml`，推 main 或開 PR 時 windows＋macos 跑 `pnpm build`、`pnpm test`、`pnpm test:rust`（Rust 編譯需要 dist 存在，所以先 build）。分支 `feat/ci-tests`，PR #2。
- 自動更新（分支 `feat/auto-update`，user 選「用 GitHub 權杖抓私有 repo」、介面選小樣 A）：
  - `src-tauri/src/app_update.rs`：用使用中 GitHub 帳號權杖列 releases（含預覽版）挑新版 → 取 latest.json → 把下載網址換成 API 網址（私有 repo 的一般下載網址帶權杖也 404，已用 curl 實測）→ `restore_update` 交給 tauri-plugin-updater 驗簽章、下載、安裝；Mac 裝完 `app.restart()`，Windows 安裝程式自己關 app（passive）。
  - 前端 `src/components/Update.tsx`：開 app 5 秒後背景檢查、之後每 6 小時；有新版工具列（含歡迎頁）出現「新版 x.y.z」標籤，點開對話框（更新說明只取「這一版的變更」條列）；關於視窗有「檢查更新」，失敗原因只在手動檢查時顯示。
  - 簽章金鑰：私鑰 user 電腦 `~/.tauri/kumiko.key`（無密碼，要備份），已設 GitHub secret `TAURI_SIGNING_PRIVATE_KEY`；公鑰在 tauri.conf.json。
  - 同事要登入一個看得到 Zuexx/kumiko 的 GitHub 帳號才收得到更新。
  - **還沒實測**：beta.7 沒有更新功能，要先發 beta.8（含更新功能）再發 beta.9，才能在 beta.8 上看到更新流程。e2e 沒加（要有真的新版才會出現介面）。
- 其他（不急）：程式碼簽章（SmartScreen／Gatekeeper，要付費憑證）、`src/RepoView.tsx` 1341 行之後再拆。

## 11/03 AI 產生提交訊息：不做
- user 想要 AI 自動寫提交／PR 訊息。公司程式碼不能送雲端 AI。這台 Mac（Intel i5-1038NG7、16 GB、無 GPU）實測 Qwen2.5-Coder 1.5B（llama.cpp，CPU）：小提交 14–17 秒、14 個檔的提交 3 分半；品質差（簡繁混雜、不照格式、亂編理由）。結論不可行。
- 不靠 AI 的預填（帶入提交訊息、常用開頭）user 不要，覺得像罐頭訊息。
- 以後若公司電腦有獨立顯卡，可再評估 Ollama＋7B。

## 11/03 排版與審查者（beta.7，等 user 在 Windows 驗）
- user 回報：PR 說明表格欄寬被壓成一個字、合併示意圖分支標籤超出框、歡迎頁「已在分頁中」換行、選審查者說權杖過期但送 PR 正常。
- 審查者：vssps identities 需要 Identity（讀取），權杖缺這項回 401 → 被當成 ADO_AUTH。`ado_pr::people_from_prs` 改從儲存庫 PR 的作者／審查者找；找不到回 `ADO_IDENTITY_SCOPE`。尚未用真權杖確認（auto mode 不讓讀鑰匙圈）。
- 排版：`.md table` 樣式、`fitLabel`（MergeDiagram／ActionDiagram 截名稱＋SVG 可縮）、歡迎頁清單不換行、工具列按鈕 flex:none、PR 分頁標籤不換行、日期欄預設 100px。
- 這台 Mac 跑不了 e2e、Chrome 擴充未連，畫面都沒親眼看過。

## 11/02 待追：ADO 與 autofetch（beta.6）
- 公司 Windows 電腦（beta.5）：設定頁 ADO admin-eric 顯示已連接，但 repo（dev.azure.com/admin-eric/radix/_git/radix）PR 區未連接、擷取顯示「需要登入」、pull 跳 GCM 的 SSO 並在 ADO 多一組 PAT。
- 推測：組織存成 `admin-eric/`（ADO 對 `org/` 的 connectionData 也回 200）。v0.1.0-beta.6 加 `accounts::normalize_org`，舊帳號不用重連。尚未在 Windows 確認是不是這個原因。
- 這台 Mac 上同一組權杖 clone／fetch radix 都正常（Mac 沒裝 GCM）。
- user 最早回報「autofetch 後拉取按鈕數字沒更新」：git 層與前端邏輯都看不出問題，推測是 Windows 上擷取其實認證失敗。beta.6 後若還有，要問是哪個 repo。

## 現況
- 最新版本：v0.1.0-beta.2（10/31 發布，含 17 暫存區、19 檔案右鍵、20 定時擷取、22 分批載入、21 指令面板）；上一版 v0.1.0-beta.1（10/30，23 打包安裝檔＋程式圖示）。
- 12、13 標籤與分支 10/30 完成，user 實測正常，已合回 main。
- 14–16 查歷史 10/30 完成，user 實測正常，已合回 main（feat/history 分支已刪）。
- 18 後半「建立新儲存庫」10/30 完成，user 實測正常，已合回 main。
- 10/31 加自動化實測（`pnpm e2e`，見下方）；之後功能由我在真的 app 裡測過再合回，user 批次驗收。
- 17 暫存區管理 10/31 完成（e2e 通過），已合回 main，等 user 批次驗收。
- 19 檔案右鍵 10/31 完成（e2e 通過），已合回 main，等 user 批次驗收。
- 20 定時自動擷取 10/31 完成（e2e 通過），已合回 main，等 user 批次驗收。
- 22 捲動載入更多 10/31 完成（e2e 通過），已合回 main，等 user 批次驗收。
- 10/31 user：17／19／20／22 先不逐項驗收，使用中有問題再回報（驗收清單在對話裡給過）。
- 21 快捷鍵與指令面板 10/31 完成（e2e 通過），已合回 main。26 Bitbucket／GitLab user 決定不做。待辦清單已全部完成。（小樣照常先給 user 選），做完給 user 一張驗收清單；21 指令面板、26 Bitbucket／GitLab 之後再說。
- `kumiko-history` 裡的東西 10/30 已刪，只剩空資料夾（被別的程式佔用刪不掉，之後再刪）。
- 10/31 英文 README（`README.en.md`，兩份互相連結）與介面語言（中文／英文，e2e 通過）完成，已合回 main，等 user 驗收。
- 測試（Windows，main）：前端 vitest 378 項、後端 Rust 414 項全過。`pr_tests.rs` 用假 gh 的三個測試只在 Unix 跑。
- 實測用私有庫 `Zuexx/kumiko-pr-test`（10/30 建立：main 有一定失敗的檢查流程，`test-merge`／`test-squash`／`test-rebase` 三個分支各落後 main 一筆）。

## 介面語言（10/31 完成，等驗收）
- 小樣 `design/locale.html`，user 選 C：工具列右上角 🌐（跟系統／繁體中文／English），設定 →「外觀」也有同樣選項。存在 `kumiko.lang`（`system`／`zh`／`en`，預設跟系統：系統語言 zh 開頭用中文，其他英文）。換語言會重新載入畫面，開著的分頁不變。
- 前端：中文原文就是字典的鍵。`src/i18n.ts` 的 `tr("中文 {變數}", vars)` 查 `src/locales/en.ts`，查不到顯示中文；英文單複數寫「單數|複數」，看 `n`，沒有 `n` 就看第一個數字變數；同一個中文不同意思用 `"暫存@@stage"`（中文顯示時去掉 @@ 後面）。`trn` 變數可以是元素（`<b>`、`<kbd>`），`trParts` 給 Rich／Title 片段（`**粗體**`）。模組常數裡的字用 `trk` 標記、顯示時再 `tr`。
- 語言要在其他模組載入前決定（很多模組在載入時就把字翻好放進常數）：`src/localeInit.ts` 是 `main.tsx` 第一個 import，只依賴 i18n 和 invoke；它也呼叫後端 `set_locale`、設 `<html lang>`。`src/lang.ts`：選單選項、`switchLang`（實際語言變了才重新載入）。
- 後端：`src-tauri/src/i18n.rs` 的全域旗標＋`tr!("中文", "English")`（回 &'static str）、`trf!("中文 {x}", "English {x}", …)`（format!）。`#[macro_use] mod i18n` 必須在 `lib.rs` 最上面。測試不切全域語言（平行執行會互相影響），一律中文。
- 不能翻的（標 `// i18n-ok`）：寫進 git 的暫存訊息 `AUTO_STASH_MSG`／`ACTION_STASH_MSG`（前端靠它認出自己的暫存，顯示時才翻）、忽略清單範本代號「通用」（前端 `templateLabel` 顯示時翻）、語言名稱。`MARKERS_ERR` 改成 `markers_err()`，前端 `isMarkersErr` 中英開頭都認；`github_http.rs` 的 `transient` 中英「GitHub 回應 5xx」都認。
- 使用者自己寫的內容（提交訊息、分支名稱、作者）不翻；日期用 `dateLocale()`。
- `src/i18n.coverage.test.ts` 掃整個原始碼：前端沒包起來的中文、每句都有英文、英文表沒有多的、`{變數}` 兩邊一致；後端非測試部分沒有包起來的中文。**新增介面文字一定要包 `tr` 並在 en.ts 加英文，否則這個測試會失敗。**
- e2e：`e2e/flows/locale.ts`（🌐 切英文 → 工具列、設定頁、後端錯誤都是英文 → 設定頁切回中文）。`run.ts` 的 `open`／`reset` 一律設 `kumiko.lang=zh`，其他流程不受系統語言影響。

## 暫存區管理（17，10/31 完成，等批次驗收）
- 小樣 `design/stash.html`。user 選三種都留：A 右側詳情（預設）、B 圖上節點（暫存畫在存入時的提交上方，虛線方框）、C 側欄展開；設定 →「暫存區的版面」切換（`kumiko.stashView`）。刪除用確認窗。
- 後端 `src-tauri/src/stash.rs`（測試 `stash_tests.rs`）：一律用暫存的 sha 指定，不用 stash@{n}（避免編號在中間變動）。`stash_files`（含未追蹤檔，在第三個父提交）、`stash_apply(keep)`、`stash_abandon`（衝突時「先不取出」：先 read-tree 再還原取出前的快照）、`stash_drop`、`stash_rename`、`stash_branch`。
- 復原：刪除／取出的復原會把暫存放回原本的位置（`rewrite`／`insert_at` 把上面幾筆拿掉再依序 `git stash store` 回去）；改訊息可復原；從暫存建立分支不能自動復原。undo 的 `check_move`／`apply` 多了明確的方向參數（暫存操作前後狀態可能一樣）。
- 前端：`src/stash.ts`（純邏輯）、`components/StashPanel.tsx`（A／B 用 `StashDetail`、C 用 `StashInline`）、`RepoView.tsx` 的「暫存區」區塊（`applyStash`、`dropStash`、`stashMenu`；取出有衝突時記在 `stashPending`，衝突都解決後問要不要刪掉那筆暫存）。
- 右鍵選單：取出、套用但保留、看內容、從這筆建立分支…、改訊息…、複製訊息、刪除…。

## 檔案右鍵（19，10/31 完成，等批次驗收）
- 小樣 `design/file-menu.html`。user 選三種都留，差別只在「加入忽略清單」怎麼挑規則：A 子選單（一步完成；符合已追蹤檔時再問要不要停止追蹤）、B 對話框（預設，列出每條規則符合的檔案、可勾選一併停止追蹤）、C 檔案旁小卡片；設定 →「加入忽略清單的方式」（`kumiko.fileMenuView`）。
- 選單：用預設程式開啟、在檔案總管中顯示（狀態 D 時變灰）、加入忽略清單、檔案歷史、逐行追溯、複製路徑、複製完整路徑（Windows 用反斜線）。
- 規則由前端 `src/fileMenu.ts` 的 `ignoreRules` 產生：`/完整路徑`、`*.副檔名`（點開頭或沒副檔名就不列）、`/資料夾/`，特殊字元會跳脫。
- 後端 `src-tauri/src/files.rs`（測試 `files_tests.rs`）：`open_file`／`reveal_file`（Rust 端呼叫 tauri-plugin-opener，不用開權限範圍）、`ignore_preview`（`git ls-files --ignored --exclude=規則`）、`ignore_add`（寫根目錄 .gitignore，沿用原本的換行符號；重複規則會擋）。
- 復原：Kind::Ignore 記 .gitignore 前後全文與停止追蹤的檔案；復原寫回舊內容並 `git reset -- 檔案` 恢復追蹤。不用工作目錄快照，因為快照（`git add -A`）看不到被忽略的檔，重做時會把它們刪掉。
- `Menu` 支援子選單（`{ label, sub }`），右邊放不下就往左開。
- 開啟／在檔案總管中顯示會叫出外部程式，e2e 沒測，要靠 user 驗收。

## 定時自動擷取（20，10/31 完成，等批次驗收）
- 小樣 `design/auto-fetch.html`。user 選 A：擷取按鈕下方一行小字（擷取中…／剛剛／N 分鐘前；失敗時橘色「需要登入／連不上／擷取失敗」＋按鈕角落「!」）。設定 →「同步」→ 自動擷取間隔：關閉／5／10／30 分鐘（`kumiko.fetchInterval`，預設 10）。
- 純邏輯 `src/autoFetch.ts`（`fetchDue`、`fetchProblem` 用錯誤訊息分類、`fetchSub`）。後端 `commands::auto_fetch`：`fetch --all --prune --quiet`，和手動擷取走同一條路（同樣的帳號憑證），另外設 `GCM_INTERACTIVE=never`、`GIT_ASKPASS=`、`SSH_ASKPASS_REQUIRE=never`，絕不跳出密碼視窗；不記進復原日誌。
- `RepoView`：開啟 3 秒後先擷取一次，之後每 30 秒檢查是否到期；只有目前分頁、視窗可見、有遠端、沒有其他操作在跑時才擷取。需要登入時暫停自動擷取，直到手動擷取成功；連不上只等下一輪。成功後重讀參照、PR、遠端標籤。
- 工具列按鈕改成 `padding: 3px 10px 7px`（整排往上 2px），小字絕對定位在按鈕下緣，不撐高工具列。

## 提交圖分批載入（22，10/31 完成，等批次驗收）
- 小樣 `design/load-more.html`。user 選 B：捲到離底部不到 200 列時自動再載 5000 筆（最底下「載入更早的提交…」＋圖下方細進度條）；「提交訊息」欄標題右邊顯示「已載入 N / 總數 筆」與「全部載入」，全部載完變「共 N 筆」，最底下一行「這是最早的提交 · 共 N 筆」（超過 5000 筆才顯示）。
- 搜尋只找已載入的；還有沒載入的時，圖下方提示「已載入的 N 筆裡找到 M 筆；更早的還沒找。」＋「搜尋全部歷史」（＝全部載入）。
- 後端：`log` 與新的 `commit_count` 共用 `all_commits`（分支、遠端、標籤、HEAD），總數不排序直接數；`log` 的筆數變多時前面已載入的列順序不變（有測試）。
- 前端：純邏輯 `src/loadMore.ts`（`hasMore`、`wantMore`、`nextLimit`、`countText`、`searchHint`）；`RepoView` 的 `limit`／`limitRef`（載入前先改 ref，輪詢重讀用新筆數，不會蓋掉）；`CommitGraph` 多了 `headNote`、`tail`、`onNearEnd`。

## 指令面板與快捷鍵（21，10/31 完成）
- 小樣 `design/palette.html`。user 選 C：不另開視窗，Ctrl+P（或 Ctrl+F）讓工具列搜尋框變寬並在下方展開結果。直接打字照舊標示提交圖，同時列出動作／分支／提交／檔案；開頭 `>` 只找動作、`@` 分支與標籤、`#` 提交、`/` 進行中變更的檔案。沒打字時列「最近用過」（`kumiko.paletteRecent`，最多 8 筆）和全部動作。↑↓ 選、Enter 執行、Esc 先關面板再按一次清掉搜尋字；面板關著時 Enter 照舊跳下一個符合的提交。
- 選提交會保留搜尋字（提交圖繼續標示），其他項目執行後清掉。選分支＝切換（遠端分支沒有本機的就建立）；選目前分支或標籤＝跳到那個提交；選檔案＝打開差異。
- 新快捷鍵（`src/shortcuts.ts`，Mac 用 ⌘）：Ctrl+P 指令面板、Ctrl+/ 快捷鍵一覽、Ctrl+, 設定（App 處理，沒開儲存庫也能用）、F5 擷取（擋掉 WebView 重新載入）、Ctrl+Shift+L 拉取、Ctrl+Shift+P 推送、Ctrl+B 建立分支、Ctrl+Shift+S 暫存、Ctrl+F 搜尋。有對話框或操作進行中時不觸發。
- 純邏輯 `src/palette.ts`（`parseQuery`、`fuzzy`：連續字串優先、跳著打也算；提交只比對連續字，避免上萬筆雜訊）；元件 `components/Palette.tsx`（`PaletteList`、`ShortcutSheet`）；接線在 `RepoView` 的「指令面板」區塊（`acts` 是動作清單，快捷鍵也從這裡執行）。
- e2e 的 `wd.ts` 加了 F5 鍵碼；注意 WebDriver 的 clear 不會觸發 React onChange，要清搜尋框用 Ctrl+P 全選再打字。

## 自動化實測（10/31）
- `pnpm e2e [流程…]`（`--no-build` 跳過編譯）：用 `tauri.e2e.conf.json` 另編一份 identifier `dev.zuexx.kumiko.e2e` 的測試版到 `src-tauri/target/e2e`（設定、WebView 資料和平常用的完全分開，`pnpm tauri dev` 也不會蓋掉它），經 tauri-driver＋Edge WebDriver 開真的 app 照流程點。
- 需要：`cargo install tauri-driver --locked`；`e2e/.bin/msedgedriver.exe` 版本要和 WebView2 一樣（10/31 是 153.0.4234.48，WebView2 更新後到 `https://msedgedriver.microsoft.com/<版本>/edgedriver_win64.zip` 換）。`.bin`、`out` 不提交。
- 結構：`e2e/wd.ts` 自寫的最小 WebDriver 用戶端（find／wait／click／type／keys／rightClick／screenshot，不裝套件）；`e2e/repo.ts` 在 `%TEMP%\kumiko-e2e\` 建練習倉庫（`Repo.basic`：main 三筆＋feature 兩筆）；`e2e/flows/*.ts` 每個檔一個流程，`open(dir)` 寫 `kumiko.tabs` 再重新載入來開儲存庫（避開系統的資料夾對話框）；截圖與 log 在 `e2e/out/<流程>/`，失敗會多存一張「失敗」截圖。
- 目前流程：`auto-fetch`（本機 bare 遠端＋同事推兩筆，開啟後自動擷取看到落後 2、改成連不上的網址看提示、設定頁）、`load-more`（fast-import 建 12,345 筆：開啟顯示 5,000 / 12,345、捲到底載到 10,000、搜尋最早的提交 → 搜尋全部歷史、最底下標最早的提交）、`palette`（Ctrl+P 展開、> 建立分支、@ 切換分支、找提交跳過去、檔案、最近用過、Ctrl+/、Ctrl+B）、`smoke`（歡迎頁、提交圖）、`commit`（改檔 → 全部暫存 → 提交，用 git 確認）、`file-menu`（選單、B／A／C 加入忽略清單、停止追蹤、復原、已刪除檔變灰）、`stash`（看內容、套用但保留、刪除確認窗、復原放回原位、取出、衝突時先不取出／解決後問要不要刪、B／C 版面、設定頁）。
- `prefs({鍵: 值})` 改 localStorage 設定後重新載入（例如切版面）。練習倉庫設 `core.autocrlf false`。
- 注意：Node 直接跑 .ts（只去型別），不能用建構子參數屬性等需要轉譯的語法。

## 建立新儲存庫（18 後半，10/30 完成，user 實測正常）
- 小樣 `design/new-repo.html`：A 中央對話框、B 歡迎頁左欄就地展開（右欄淡掉）、C 分步驟（本機 → 雲端 → 確認），user 決定三種都留；預設 A（我的決定），設定頁「版面」可切（`kumiko.newRepoView`）。
- 後端 `src-tauri/src/new_repo.rs`（測試 `new_repo_tests.rs`）：`dir_info`（存在／已是儲存庫／檔案數，數到 10000）、`init_with`（`git init`＋`symbolic-ref` 設主要分支，相容舊版 git；忽略清單範本內嵌在 `TEMPLATES`；已存在的 README／.gitignore 不覆蓋；有檔案的資料夾不加 README，看「把現有檔案做成第一筆提交」；要提交前先用 `git var GIT_AUTHOR_IDENT` 檢查身分，沒設回 `NEW_REPO_NO_IDENTITY`，什麼都不動；失敗時收回：新建的資料夾整個刪，原有資料夾只刪 .git 與這次寫的檔案）、`publish`（設或改 origin，有提交才 `push -u`，權杖照 `git::run` 自動帶）、GitHub `owners`（自己＋`/user/orgs`）、`name_free`（`GET /repos/…` 404＝可用）、`create`（`/user/repos` 或 `/orgs/{o}/repos`，422 already exists → `NEW_REPO_TAKEN`）。`github_http` 的 `server_message`、`status_error` 改成 `pub(crate)`。
- 前端：純邏輯 `src/newRepo.ts`（設定、`localNameError`、`ghName`（照 GitHub 規則換成 -）、`suggestName`、`planLines` 白話說明、`willCommit`（和後端同規則）、`newRepoErr`）；`src/components/NewRepo.tsx` 的 `useNewRepo` 回傳 `button`、`layer`（A／C 的對話框）、`inline`（B）；歡迎頁接上，B 時左欄換成表單、右欄淡掉。樣式 `src/styles/newrepo.css`（欄位沿用下載對話框 `.clone-dlg`）。
- 流程：建立 → （GitHub）建立遠端 → 設 origin＋推送，逐步打勾；失敗停在那一步，可「再試一次」（從失敗那步接著做）或「開啟儲存庫」（本機已建好時）；全部成功就開新分頁。
- 沒登入 GitHub 時雲端那段只顯示「到設定 → 帳號登入」；Azure DevOps 先不支援（要選專案，之後再說）。
- 自查截圖（harness，已刪）看過 A 填寫／已有檔案／名稱被用／推送失敗、B、C 三步；沒在真的 app 裡點過。
- 已知限制（先不修）：GitHub 名稱查不到（網路錯）時先放行，建立時 GitHub 會擋；建立中不能取消；忽略清單範本只有內嵌的 9 種。

## 查歷史（14–16，10/30 完成，user 實測正常）
- 小樣 `design/history.html`；設計 `docs/specs/2026-10-30-history-design.md`；計畫 `docs/plans/2026-10-30-history.md`。
- 後端 `src-tauri/src/history.rs`（測試在 `history_tests.rs`）：`file_history`（`git log --follow -M --numstat -z`，上限 1000 筆，多抓一筆判斷 `more`）、`blame`（`git blame --porcelain`；二進位回 `BLAME_BINARY`、超過 20000 行回 `BLAME_TOO_BIG`；工作目錄裡還沒提交過的檔案整份當「尚未提交」）、`commit_info`。`commands::diff` 多 `ignore_ws`（`-w`）。
- 前端純邏輯：`src/history.ts`（版面設定存讀、`effectiveLayout`、`blameBlocks`、`ageLevels` 依名次分 6 級、`historyNote`、`gapsBetween`）、`src/wordDiff.ts`（字詞 LCS；行太長、組合太多或共同字詞不到 30% 就不標）、`src/splitDiff.ts`（並排的列配對）。
- 畫面：`DiffView` 重寫（單欄／並排切換、忽略空白、字詞標示、標題列分頁「差異｜逐行追溯｜檔案歷史」；忽略空白時不能逐行暫存；有逐行留言時固定單欄）；`components/FileHistory.tsx`（`useFileHistory`）、`components/Blame.tsx`（`useBlame`，可一路往回追，有「回到原本的版本」），都回傳 `{center, detail}` 由 `RepoView` 放；樣式 `src/styles/history.css`。
- 入口：檔案清單右鍵「檔案歷史／逐行追溯／複製路徑」（新檔案不能看歷史、提交裡被刪的檔案不能追溯）；差異標題列的分頁。差異版面改了用 `kumiko:diffLayout` 事件同步。
- 自查截圖（harness，已刪）看過歷史 A/B/C、追溯 A/B/C、並排與單欄差異；截圖後把年代色從時間比例改成名次（一個很舊的提交會把其他全擠成同色）。沒在真的 app 裡點過。

## 標籤與分支（12、13，10/30 完成，user 實測正常）
- 小樣 `design/tags-branches.html`；設計 `docs/specs/2026-10-30-tags-branches-design.md`；計畫 `docs/plans/2026-10-30-tags-branches.md`。
- 後端（`commands.rs` 的「標籤與分支」段）：`pick_remote`（有上游用上游的遠端，否則 origin，否則第一個；`push` 也改用它）、`check_ref_name`、`remote_tags`（`ls-remote --tags`，連不上回 None）、`create_tag`（有說明就 `-a -F -`）、`push_tag`（推 `refs/tags/<名稱>`）、`delete_tag`、`rename_branch`（`branch -m`；遠端一起改＝`push -u` 新名稱再 `--delete` 舊名稱，上游名稱必須和舊名相同）、`set_upstream`。推送那一步失敗不回 Err，回 `RemoteStep.error`／`RenameResult.pushError`、`deleteError`，前端照實寫到哪一步。`Ref` 多 `remoteHead`（遠端預設分支）。
- 復原：`Kind::RenameBranch`，`apply` 用 `branch -m` 改回去（上游設定跟著搬）；標籤、上游設定不進復原。
- 前端：純邏輯 `src/refEdit.ts`（`suggestTags`、`refNameError`、`upstreamChoices`、`renamePlan`、`cloudSlash`、設定 `kumiko.refEditView`／`kumiko.tagPush`）；`src/components/RefEdit.tsx` 的 `useRefEdit` 回傳 `start`、`graphSlot`（B 的虛線標籤，畫在 `CommitGraph` 那一列）、`sideSlot`（B 的側欄改名輸入框／上游小清單的錨點）、`layer`（對話框或小卡片）；小卡片找 `[data-inline-edit]` 定位。遠端標籤集合在 `RepoView`（開儲存庫、擷取、標籤操作後重查）。樣式 `src/styles/refedit.css`。
- 改名時有開著的 PR（同儲存庫、head 是這個分支）預設「只改本機」並紅字列出會關閉的 PR；遠端預設分支不能從這裡改遠端名稱。
- 自查截圖（harness，已刪）看過 A 三個對話框、刪除確認窗、B 的建立標籤與改名小卡片、上游小清單；沒在真的 app 裡點過。
- 已知限制（先不修）：B 樣式要加標籤的提交不在已載入的 5000 筆內時改用對話框；本機分支區收起時 B 改名會直接取消；名稱相同但指向不同提交的標籤當作已推送。

## 打包安裝檔＋程式圖示（10/30 完成）
- 設計 `docs/specs/2026-10-30-installers-design.md`，計畫 `docs/plans/2026-10-30-installers.md`。
- **出新版**：在 main（乾淨、和 origin 同步）執行 `pnpm release [minor|patch|major|X.Y.Z-beta.N]`，預設 beta 加一。腳本 `scripts/release.ts`（純函式在 `scripts/version.ts`，測試 `scripts/version.test.ts`）：檢查 → 跑全部測試 → 改 `package.json` 與 `src-tauri/Cargo.toml` 版號 → 提交「版本 X」→ 打 tag → `git push --atomic origin main <tag>`；中途失敗會印出補救指令。
- 版號唯一來源 `package.json`；`tauri.conf.json` 的 `version` 是 `"../package.json"`；前端用 `getVersion()`。
- 雲端打包：`.github/workflows/release.yml`，推 `v*` tag 觸發；Mac universal dmg、Windows x64 NSIS（`currentUser`，不需管理員；語言 English＋TradChinese，依系統語言自動選，其他語言用英文，和程式介面一致）；Releases 標 pre-release，說明開頭是 `docs/release-notes-header.md`＋上一個 tag 以來的提交標題。私有 repo 的 Mac 分鐘數算 10 倍。
- 圖示：母檔 `design/app-icon.svg`（小樣 A），`pnpm tauri icon design/app-icon.svg` 產生 `src-tauri/icons/`（刪掉 android／ios 資料夾）。
- 關於：`src/about.ts`（`osLabel`、`copyText`、`ABOUT_URL`）、`src/components/AboutDialog.tsx`（`useAboutInfo`、`AppIcon`、`CopyVersion`）；Mac 選單「關於 Kumiko」是自訂項目 id `about` → 事件 `show-about`；設定頁最後一個分類「關於」。後端 `platform_info`。
- 沒裝 Git：`git.rs` 的 `git_program()`（PATH＋`/opt/homebrew/bin`、`/usr/local/bin`、`/usr/bin`；Windows 加 Program Files 與 `%LOCALAPPDATA%\Programs\Git\cmd`；找到才記住）、`spawn_error_text`（NotFound → `GIT_MISSING`）、`check_with`（Mac 沒裝命令列工具的佔位 git 也算沒裝）；指令 `git_check`；前端頂端橫幅 `src/components/GitMissing.tsx`。
- 沒實際看過：沒裝 Git 的橫幅、關於視窗排版（我不能截圖）。
- Releases 多一個 `Kumiko_universal.app.tar.gz`（`app` 打包目標順帶上傳，不影響）；Actions 有 Node 20 停用的警告，之後可把 action 升到新主版本。
- 已知小問題（先不修）：從 Finder 打開時優先用 `/usr/bin/git` 而不是 Homebrew 的；手動指定比目前舊的版號也接受；第一版變更清單列出全部提交；雲端兩個打包工作同時建立 Release 偶爾可能衝突；`pnpm/action-setup` 版本沒鎖死；`scripts/` 不在 tsc 檢查範圍；關於圖示漸層 id 重複。
- 之後：開公開 repo（例如只放安裝檔的 `kumiko-releases`）後再做程式內檢查更新；付費簽章先不做。
- 已完成並經 user 確認：歡迎頁、拿掉水墨線條、分支聚焦修正、逐行暫存、衝突編輯器（含取消解決）、拖放合併、復原上一步、提交右鍵選單、設定頁、Azure DevOps、GitHub 帳號（登入、下載私有庫、拉取）。

## PR 不靠 gh（10/30 完成）
- 設計 `docs/specs/2026-10-30-pr-without-gh-design.md`，計畫 `docs/plans/2026-10-30-pr-without-gh.md`。
- 路線（`pr.rs` 的 `gh_route`／`route`，每次呼叫重新判斷、不快取）：主機是 github.com 且 Kumiko 有目前帳號 → API；有帳號但拿不到權杖或 401 → 請重新登入（`ghAuth`），**絕不改用 gh**；沒有帳號或 Enterprise → gh，和以前一樣。ssh 遠端的 github.com 也走 API。
- API 這條路：`src-tauri/src/gh_pr.rs`（`*_with(http, token, …)`，讀取沿用原本的 GraphQL 查詢與解析；寫入用 REST／GraphQL）；HTTP 在 `github_http.rs` 的 `call_json`／`graphql`／`status_error`。
- 錯誤碼：401 → `GH_AUTH_EXPIRED`；網路 → `GH_NET`；403／404 → `GH_NO_ACCESS`（流量限制的 403 改顯示 GitHub 原文）；409 → `GH_STALE`；拿不到權杖 → `GH_TOKEN_UNAVAILABLE:<login>`。白話在 `src/accounts.ts` 的 `adoErrText`，PR 清單提示在 `src/pr.ts` 的 `forgeHint`。
- 取出到本機（API）：先檢查分岔再切換；同 repo 追蹤 `refs/remotes/<remote>/<branch>`；fork 的 PR 建本機分支 `pr-<n>`、不設上游，前端提示推送不支援（`checkoutToast`）。
- 已知限制（先不修）：路線判斷失敗一律顯示「帳號失效」（含帳號設定檔壞掉，帳號名會是空的）；GraphQL 找不到也顯示「沒有權限」；GitHub 合併沒帶 `expectHead`，「PR 已更新」提示目前不會出現（gh 也一樣）；切換帳號後「我」的判斷要重新整理才更新。

## GitHub 帳號整合（10/29 完成）
- 設計 `docs/specs/2026-10-29-github-accounts-design.md`，計畫 `docs/plans/2026-10-29-github-accounts.md`，小樣 `design/github.html`（B1）。OAuth App Client ID `Ov23li173heSl5vuodER`（不是祕密，寫在 `github_http.rs` 的 `CLIENT_ID`），device flow，不需要 client secret，scope `repo read:org workflow`。
- 憑證：`src-tauri/src/git_auth.rs`。Kumiko 的網路 git 指令（`git.rs` 的 `run_env_with`）用 `GIT_CONFIG_COUNT`／`GIT_CONFIG_KEY_n`／`GIT_CONFIG_VALUE_n` 臨時設定：先把 `credential.<目標>.helper` 設空（只蓋掉 user 對這個目標的協助程式），再加一個讀 `$KUMIKO_CRED_USER_n`／`$KUMIKO_CRED_TOKEN_n` 的 shell 協助程式；dev.azure.com 依組織分目標並加 `useHttpPath=true`。ssh 遠端不處理。Kumiko 沒有帳號時不設任何環境變數（和以前一樣）；**有帳號但拿不到權杖時不讓 git 改用 user 自己存的密碼**（只設空 helper，git 直接失敗），避免用錯身分推送。判斷 GitHub 網址共用 `is_https_github`（https、主機剛好 github.com，可帶 :443）。
- 帳號：`src-tauri/src/gh_accounts.rs`，清單存 app 資料夾 `github-accounts.json`（讀改寫有鎖，先寫暫存檔再改名）。兩種來源：Kumiko 自己登入（權杖存鑰匙圈 service `dev.zuexx.kumiko`、account `gh:<login 小寫>`）、沿用 gh（不存權杖，每次 `gh auth token --hostname github.com --user <login>` 拿）。401 會標「已失效」，下次成功的呼叫會清掉；沿用 gh 的帳號按「重新登入」是重新沿用，不是改成 Kumiko 登入。
- HTTP：`github_http.rs`（`GhHttp` 介面＋reqwest，device flow 的 `device_start`／`poll_once`／`wait_token`，輪詢時連續 3 次以內的網路錯誤會重試）。
- 遠端清單：`remote_repos.rs`（GitHub 分頁最多 100 頁、Azure DevOps 每個組織一組，失敗的組織單獨一列錯誤；「已在電腦上」用 `remote_key` 比對，ssh／大小寫／結尾 .git 都算同一個）。
- 下載：`clone.rs`（只接受 https；進度事件 `clone-progress`；停止或失敗時刪掉這次建立的資料夾，包含新建的上層資料夾；錯誤訊息會去掉網址裡的帳密）。預設位置 `~/Documents/GitHub`，可依擁有者分資料夾（設定頁，`kumiko.cloneRoot`／`kumiko.cloneByOwner`）。
- 前端：`src/remoteRepos.ts`（純邏輯：分組、篩選、`cloneTarget`、`chipAccount`、`netToast`）、`src/components/RemoteRepos.tsx`（歡迎頁右欄，記住服務 `kumiko.remoteService`；設定頁關掉時會重抓）、`CloneDialog.tsx`（關掉視窗就停止下載）、`AccountChip.tsx`（工具列與歡迎頁共用）、`AccountsSection.tsx` 的 GitHub 卡片；錯誤碼白話在 `src/accounts.ts`（`GH_TOKEN_UNAVAILABLE`、`GH_AUTH_EXPIRED`、`GH_NO_ACCOUNT` 等）。
- 只有一個 GitHub 帳號時畫面和以前一樣：工具列沒有帳號標籤，推送訊息不寫帳號；兩個以上才顯示，且 origin 必須是 https://github.com。
- 沒實測：兩個帳號時的工具列標籤與「已用 X 推送」（user 沒有第二個帳號可測）；推送本身（user 不想亂提交，用拉取驗證了同一套憑證）。
- 已知限制（先不修）：有帳號但拿不到權杖時，推送／拉取顯示 git 的英文訊息；GitHub 伺服器訊息（例如流量限制）與 device flow 錯誤是英文；權杖環境變數會被 git hook 繼承；停止下載在少數情況可能卡住（`reader.join`）；設定檔壞掉時退回用 user 自己的密碼；以切換分頁離開設定頁時歡迎頁不會重抓。

## Azure DevOps（10/29 完成，已合併）
- 帳號：`src-tauri/src/accounts.rs`（`accounts.json` 只存組織、名稱、到期日；PAT 存鑰匙圈 service `dev.zuexx.kumiko`、account `ado:<組織>`）；前端 `src/accounts.ts`（到期狀態，14 天內算快到期）、`src/components/AccountsSection.tsx`（設定頁「帳號」）。PAT 由 user 自己貼進 App，絕不經過對話、記錄、錯誤訊息、git 參數或前端狀態。
- 後端：`ado.rs`（純函式：解析遠端網址 dev.azure.com／visualstudio.com、組 API 網址、頭像網址白名單）、`ado_http.rs`（`Http` 介面＋reqwest 實作，Basic 認證，REST 7.1，狀態碼轉錯誤碼，頭像限 1 MB 且必須是圖片）、`ado_pr.rs`（清單、詳情、討論串、投票、合併、開新 PR、草稿轉正式、取出、範本、搜尋人員、逐行留言、本機算檔案差異 `local_files`）。`pr.rs` 的 `forge()` 依遠端分流 GitHub／Azure DevOps，指令 `forge_repo` 回 `ok`／`notGithub`／`missing`／`auth`／`ado`／`adoNoAccount`／`adoAuth`。
- 錯誤碼：`ADO_NO_ACCOUNT`（沒連這個組織）、`ADO_AUTH`（PAT 失效／過期，含 203 登入頁）、`ADO_SCOPE`（權限不足）、`ADO_NOT_FOUND`、`ADO_NET`、`ADO_STALE`（PR 已更新或分支不在，例如 TF401192）、`KEYRING`。前端 `src/ado.ts` 轉成中文。
- 投票 10／5／0／−5／−10（`VOTES`）；合併方式對照 merge↔noFastForward、squash↔squash、rebase↔rebase、semilinear↔rebaseMerge，可用方式依分支原則（policy 讀不到時四種都給，交給伺服器擋）。
- 檔案差異：先 fetch 目標分支，再盡力 fetch 來源；提交不在時改抓 `refs/pull/<n>/merge`，仍沒有回 `ADO_STALE`。基點用 merge-base。參照名稱與 sha 都先驗證（`valid_ref`、`valid_sha`）。
- 逐行留言：`src/lineComments.ts`（anchorOf、placeThreads、threadCounts）、`src/components/LineThread.tsx`、`src/styles/linecomments.css`；DiffView 加 `inline` 模式。Markdown 共用 `src/components/Markdown.tsx`。頭像快取只在 `Avatar.tsx`（`ado:` 開頭）。
- Fixture：`src-tauri/tests/fixtures/ado/`，用 `capture.sh` 從測試組織 `zuexxstudio`（專案 `kumiko`、repo `kumiko`，PR 1 示範 PR、PR 2 草稿 PR）擷取；Live.com PUID 已換成假值。只准寫入這個測試組織。
- 測試用本機副本：`~/Documents/labs/kumiko-ado-test`（git 認證存在 macOS 鑰匙圈）。
- 已知限制（先不修）：檔案分頁的徽章也算了沒顯示的檔案層級討論串；iteration changes 沒分頁（超過 100 個檔案會少）；PrDetail 約 400 行該拆；「頭像檔案太大」不是錯誤碼；github.rs 與 ado_pr 互相引用；clippy collapsible-if 在 ado_pr.rs；選取跨左右兩側時按 ＋ 沒反應也沒提示；讀 iterations 失敗會讓整個 PR 詳情失敗；取出時本機分支已分岔，會先切過去才回錯誤。
- 討論串位置用 `$iteration=<最新>&$baseIteration=0`（0＝ADO 的共同基點，和本機 merge-base 差異一致）；在公司儲存庫試用時順便看留言位置對不對。fork 來的 PR 不支援在本機取出。
- 合併前：請 user 在公司儲存庫試 PR 清單與留言，確認後 `--no-ff` 合回 main。

## PR 整合（10/28 完成）
- 透過 gh：後端 `src-tauri/src/gh.rs`（找執行檔，PATH 沒有時補 `/opt/homebrew/bin`、`/usr/local/bin`；「沒裝」「沒登入」轉成 `GH_MISSING`／`GH_AUTH`）、`github.rs`（純函式：`parse_remote`、GraphQL 查詢與解析、寫入參數）、`pr.rs`（指令）。測試 `pr_tests.rs` 用假的 gh 腳本記錄參數與 stdin，fixture 在 `src-tauri/tests/fixtures/`。
- 讀取：`gh api graphql`；檔案差異 `gh api …/pulls/N/files --paginate --jq '.[]'`。寫入：`gh pr create／merge／review／comment／ready／update-branch／checkout`、`gh run rerun --failed`。長文字一律 stdin（`--body-file -`）。
- 合併後刪分支只刪遠端（沿用 `delete_remote_branch`），不要用 `gh pr merge --delete-branch`（會刪本機分支並切換）。
- 前端：純邏輯 `src/pr.ts`（`mergeState` 以 GitHub 的 mergeStateStatus 為準）；`src/hooks/usePullRequests.ts` 每個分頁一份，定時更新至少隔 60 秒、只在目前分頁；元件 `PrList`、`PrDetail`、`PrCreate`、`PrFrame`、`Avatar`；Markdown `src/markdown.ts`（marked＋DOMPurify，連結用 opener 開瀏覽器）。
- 版面 A／B／C（`kumiko.prView`），合併方式記在 `kumiko.prMergeWay`。
- 開新 PR 後清單還沒包含新編號時，`justCreated` 讓詳情先不關（RepoView）。
- 「在本機解決」＝ `gh pr checkout` 後把 `origin/<base>` 合併進來，有衝突就進衝突編輯器，解決後要自己推送。

## 多儲存庫分頁（10/28 完成）
- 分頁位置三種：A 頂部分頁列、B 工具列內、C 側欄上方清單（預設），「設定」→「儲存庫分頁的位置」可改（`kumiko.tabView`）。
- 純邏輯 `src/tabs.ts`（開啟、關閉、移動、切換、快捷鍵判斷、存讀 `kumiko.tabs`／`kumiko.activeTab`），測試 `src/tabs.test.ts`。同一個儲存庫（大小寫、結尾斜線不同也算）只開一個分頁。
- `src/App.tsx` 只剩外殼：全域設定、分頁狀態、快捷鍵。每個分頁一個 `src/RepoView.tsx`（原本 App 的儲存庫畫面），點開過的才建立，切走後用 `visibility: hidden` 藏起來、狀態保留。
- `active` 參數管住藏起來的分頁：鍵盤（Esc 等）、拖放合併、確認窗的點外面關閉、定時重新整理都只在目前分頁作用；藏起來的分頁另外設 `inert`（`pageAttrs`），焦點不會留在裡面。新增視窗層級的監聽時記得也要看 `active`。
- 分頁列元件 `src/components/RepoTabs.tsx`（含拖曳排序、`TabFrame`）；樣式 `src/styles/tabs.css`。
- 快捷鍵：⌘T／Ctrl+T 新分頁、⌘W／Ctrl+W 關分頁（最後一個會留一個空白分頁）、⌘O／Ctrl+O 開啟、⌘1–9／Ctrl+1–9 跳分頁、Ctrl+Tab 切換。
- 儲存庫資料夾不見了：該分頁顯示「找不到這個儲存庫」，可移除分頁或重試。

## 拖放合併（10/28 完成，user 確認）
- 來源：提交圖上的分支標籤、側欄的本機或遠端分支（`data-branch`）；目標只能是別的本機分支（`data-drop`，`canDrop` 判斷）。拖曳用 pointer 事件（`src/hooks/useBranchDrag.tsx`，移動 5px 才開始；放開後吃掉一次 click，避免變成點選）。
- 後端：`merge_preview`（kind：merge／ff／included，加上兩邊獨有提交數、要不要切換、有沒有已追蹤的未提交變更）；`merge(source, target, no_ff, stash)`：要切換且有變更時先 `stash push -m AUTO_STASH_MSG`，再切換、合併；失敗時取回暫存；衝突時停在合併中、不取回。
- 衝突時自動選「進行中的變更」並開第一個衝突檔；橫幅提醒變更在暫存區；按完成合併或中止後 `offerPop()` 會找含 `AUTO_STASH_MSG` 的暫存，問要不要取出。
- 純邏輯與說明文字 `src/merge.ts`（`mergeCopy`）；示意圖 `src/components/MergeDiagram.tsx`；確認窗 `src/components/MergeConfirm.tsx`（A／B／C）；樣式 `src/styles/merge.css`。
- Mac WebView 的 `user-select` 要加 `-webkit-` 前綴，不然拖曳時會反白文字。
- 練習倉庫：scratchpad 的 `合併練習工具/重來.sh` 可重建（快轉、一般、已包含、衝突、遠端各一條分支）；暫存目錄可能被清掉。

## 衝突編輯器（10/26 完成，user 確認）
- 版面：C 三欄並排（預設）、A 三窗格、B 單欄卡片，在編輯器標題列切換；工具列「設定」選單可改預設（`kumiko.conflictView`）。
- 純邏輯 `src/conflict.ts`（解析衝突標記含 diff3、保留 CRLF、逐行／整塊選擇、手動編輯）；畫面 `src/components/ConflictEditor.tsx`；樣式 `src/styles/conflict.css`；兩邊顏色 `--ours`／`--theirs` 在 themes.css。
- 後端：`conflict_file`、`resolve_conflict`、`resolve_side`（選刪除的那邊就 git rm）、`abort_operation`、`continue_operation`（合併用預設訊息；rebase 等不開編輯器）。
- 取消解決：狀態多回傳 `resolved`（`git ls-files --resolve-undo` 扣掉仍在衝突的），已暫存與未暫存區這些檔案滑過去有橘色「取消解決」按鈕，後端 `unresolve` 用 `update-index --unresolve` ＋ `checkout -m`（刪除衝突改放回存在的那邊）。
- 合併中的安全措施：不帶路徑的 `git reset` 會結束合併，所以操作中「全部取消」改成只重設已暫存的路徑；「全部暫存」跳過衝突檔（`add -A` 的 exclude 管不到衝突檔，改用 `--pathspec-from-file`）；提交前用 `diff --cached --check` 擋衝突標記，前端可選「仍要提交」。
- 右側「正在合併」橫幅有中止／完成合併（繼續 rebase）按鈕；解決一個檔案後自動開下一個衝突檔。
- 試驗儲存庫：`C:\Users\Zuexx\AppData\Local\Temp\claude\D--Labs-agent-projects\f4008d30-3e25-44ba-99c5-51af5ed7ef46\scratchpad\衝突試驗`（停在合併衝突，含一個刪除／修改衝突）。
- 截圖自查做法：在 worktree 暫放 harness.html＋harness.tsx 以假資料渲染元件，`npx vite --port 1430`，用 Edge headless `--screenshot`；用完刪掉不提交。

## 設定頁（10/29 完成，已合併）
- 小樣 `design/settings.html`（A 整頁／B 對話框／C 右側抽屜），user 選 A，只做 A。
- 純邏輯 `src/settings.ts`：`SECTIONS`（外觀、版面、編輯與確認、帳號＝預留）、`SETTING_DEFAULTS`（測試確保和各 load 函式的預設一致）、`LAYOUT_SETTINGS`（選項沿用各模組的 `*_VIEWS`，加上縮圖方塊座標）、`currentSection`（捲動時亮哪個分類）。
- 畫面 `src/components/SettingsPage.tsx`，樣式 `src/styles/settings.css`；主題縮圖用 `data-theme` 套該主題的 CSS 變數。
- 接線在 `App.tsx`：`settingsOpen` 時設定頁疊在 `.pages` 裡，所有分頁 `active=false`（藏起來、inert）；切換或新開分頁、Esc、「回到儲存庫」都會離開。RepoView 的 `settingsMenu` 改成 `onSettings`；歡迎頁右上角也有「設定」。
- 新增設定：在 `Settings` 型別、`SETTING_DEFAULTS`、`SECTIONS`、App 的 `setters` 各加一筆；版面類再加 `LAYOUT_SETTINGS`。

## 提交右鍵選單（10/29 完成，已合併）
- 計畫第 8–11 項：提交圖右鍵→「複製這個提交到 ○○」（cherry-pick）、「新增一個提交來抵消它」（revert）、「把 ○○ 退回／移到這裡…」（reset，保留檔案＝soft、完全丟棄＝hard）；推送被拒時改跳強制推送確認窗（`--force-with-lease=<分支>:<確認時看到的上游>`）或「先拉取合併」。
- 後端 `src-tauri/src/actions.rs`（`action_preview`、`cherry_pick`、`revert_commit`、`reset_to`、`push_rejection`、`force_push`），測試 `actions_tests.rs`。有已追蹤的未提交變更時先自動存入暫存區，訊息 `ACTION_STASH_MSG`＝「Kumiko：操作前自動存入」（前端 `src/commitActions.ts` 同名常數）；衝突時停在衝突狀態，完成或中止後 `offerPop()` 問要不要取出。
- 復原：新增 `Kind::CherryPick`、`Kind::Reset`；反轉沿用 `Kind::Revert`，和復原的「新增反轉提交」共用 `actions::revert_args`。有衝突的揀選／反轉在 `continue_operation` 完成時才記錄。
- 前端：純邏輯 `src/commitActions.ts`（停用原因、說明文字、`isPushRejected`、`autoStashOf`）；元件 `ActionConfirm.tsx`（含共用外框 `Frame`）、`ActionDiagram.tsx`、`PushRejected.tsx`，樣式 `src/styles/actions.css`；`MenuItem` 多了 `disabled`（附原因）與 `danger`。接線在 `RepoView`（`onContext`、`doAction`、`push`）。
- 練習倉庫：本次 scratchpad 的 `提交操作練習工具/重來.sh` 可重建（main 有已推送／未推送的提交與一個合併提交、feature/login 有可直接複製和會衝突的提交、遠端有同事的新提交所以推送會被拒）；暫存目錄可能被清掉。

## 復原上一步（10/28 完成，user 確認）
- 後端 `src-tauri/src/undo.rs`：Kumiko 自己的操作用 `track`／`track_if` 包起來（commands.rs），事前事後各記一次狀態（分支、HEAD，需要時加工作目錄快照）寫進日誌 `.git/kumiko/undo.json`，保留 50 步。時間軸＝日誌＋HEAD reflog 裡沒被日誌涵蓋的紀錄（標「Kumiko 外」），依 reflog 位置排序。
- 退回／重做：`plan` 算出從目前狀態走到目標要動哪些分支與 HEAD，工作目錄用快照放回；目前狀態和紀錄不符就擋下（`check_move`）。提交類用 soft，變更留在已暫存區。
- 快照是沒有參照指著的物件，`git gc` 約兩週後可能清掉；`objects_exist` 會檢查，不在就擋下並說明。
- 已推送：`undo_check` 回傳 `pushed`／`canRevert`，前端問「新增反轉提交（建議）」或「只在本機退回」；刪除遠端分支的復原會先確認再推回去。
- 前端：純邏輯 `src/undo.ts`（說明文字、退回範圍、`isTypingTarget`、`kumiko.undoView`）；`UndoHistory.tsx`（清單）、`UndoDialogs.tsx`（退回 N 步、已推送選擇）、樣式 `src/styles/undo.css`；接線在 `RepoView`（`undoSteps_`／`redoN` 一步一步做，輪詢時狀態或參照變了就重讀歷史）。成功提示帶「重做」按鈕（toast 的 `action` 參數）。
- ⌘Z／⇧⌘Z（Windows Ctrl）：焦點在輸入框時不攔，留給文字復原。Mac 選單仍用內建 Undo/Redo——前端 keydown 有 preventDefault 時選單不會再收到；若實測 ⌘Z 沒反應，改成自訂選單項目送事件給前端。
- 測試：後端 `src-tauri/src/undo_tests.rs`（真的儲存庫，含已推送、合併衝突不記錄、Kumiko 外的提交／重設／重定基底）；前端 `src/undo.test.ts`。

## 下一步
- 提交右鍵選單的小問題先不修：往前移時說明誤稱會丟提交、衝突後完成的反轉在復原清單名稱重複、可能抓到舊的自動暫存、確認窗開著時改檔會跳英文錯誤、揀選沒改動的訊息沒寫分支名。
- Azure DevOps 已合併回 main。設計 `docs/specs/2026-10-29-azure-devops-design.md`、計畫 `docs/plans/2026-10-29-azure-devops.md`。
- 之後：26 的 Bitbucket，需另開設計與計畫。
- 復原的小問題先不修（最終審查 M1–M9）：沒變更時「存入」也記一步、「只在本機退回」說明對合併不準、Mac 上 Ctrl+Z 也會復原等。
- PR 詳情的 B、C 版面還沒請 user 實際看過；有空可在「設定 → PR 詳情的位置」切換看看。
- rebase 類 user 很少用、不太懂概念，延後；做的話接在確認窗已預留、目前停用的「重定基底」分頁，用圖解說明結果。

## 程式地圖（重點檔案）
- `src-tauri/src/commands.rs`：所有後端指令；讀取走 git2，寫入走 git CLI。新指令要在 `lib.rs` 註冊。
- `src-tauri/src/commands_tests.rs`：後端測試，在暫存目錄建真的儲存庫。輔助函式 `Tmp`、`sh`、`init_repo`、`write`、`run`、`commit_file`、`head`、`with_remote`、`clone_of`。`isolate_git_config()` 隔離使用者的全域 git 設定。
- `src/ipc/`：前端呼叫後端的包裝（`api.ts`、`locale.ts`）；其他地方不准直接 invoke。
- `src/graph.ts`：提交圖車道配置、`focusBranch`（聚焦集合，含已合併分支找合併點）、`edgeLit`。
- `src/patch.ts`：逐行暫存的部分修補產生器 `buildPatch`；`patch.test.ts` 用真的 git apply 驗證。
- `src/diff.ts`、`src/filetree.ts`、`src/wip.ts`、`src/refs.ts`：從元件抽出的純邏輯，各有測試。
- `src/components/DiffView.tsx`：差異檢視＋選行（點行號、拖曳、按住上檔鍵延伸、Esc 先清選取再關閉）。
- `src/App.tsx`：外殼（全域設定、分頁、快捷鍵）。
- `src/tabs.ts`：分頁純邏輯；`src/components/RepoTabs.tsx`：分頁列三種版面。
- `src/RepoView.tsx`：單一儲存庫的畫面與狀態；`applyLines` 處理逐行暫存／取消暫存／捨棄（新檔先 `intent_to_add`）。

## 在 Mac 接手
- 遠端：`git clone git@github.com:Zuexx/kumiko.git`（私有；Windows 本機在 `D:\Labs\agent-projects\kumiko`）。
- 需要：Xcode 命令列工具（`xcode-select --install`）、Rust（rustup）、Node 22 以上（Windows 這邊用 25）、pnpm。
- `pnpm install` → `pnpm tauri dev` 啟動；`pnpm test` 前端測試；`pnpm test:rust` 後端測試。
- 兩台電腦都會改的話，開工前先拉取，收工前推送，避免分岔。
- 同時開兩份 Kumiko（user 的佔 1420）：`pnpm tauri dev --config '{"build":{"devUrl":"http://localhost:1440","beforeDevCommand":"pnpm vite --port 1440 --strictPort"}}'`。
- 10/28 Mac 已跑通（Rust 1.99.1、Node 24）：前端 95、後端 77 項全過，`pnpm tauri dev` 正常，user 確認畫面無誤。`src-tauri/src/git.rs` 的 `cfg(windows)` 隱藏視窗設定不影響 Mac。
- Mac 位置：`~/Documents/labs/ai-projects/kumiko`。

## 已知坑
- Mac 為了讓 ⌘W 只關分頁，`src-tauri/src/lib.rs` 的 `mac_menu` 自訂了選單，拿掉了「關閉視窗」；要關視窗用 ⌘Q 或紅色按鈕。
- 終端機跑 `pnpm tauri dev` 找不到 cargo：先 `export PATH="$HOME/.cargo/bin:$PATH"`。
- 回覆 user 一律繁體中文，術語也盡量中文（user 已多次抱怨）。
- 切換分支後 Vite 會送舊模組或舊樣式，畫面空白或跑版：`find src -type f \( -name "*.ts" -o -name "*.tsx" -o -name "*.css" \) -exec touch {} +`。
- 改支線時用 git worktree，不要切 user 工作目錄的分支（user 一直開著視窗看）。
- user 自己開著 Kumiko（佔 1420 埠、沒開除錯埠），我這邊無法另開一份截圖；需要看畫面就請 user 截圖。
- Python heredoc 寫中文會因 Windows 編碼亂掉：中文內容用 Edit 工具。
- macOS 暫存目錄 `/var` 是 `/private/var` 的捷徑，git 回傳解析後的路徑；測試比對路徑要用 `sameish`（會先解析捷徑），不要直接比字串。
- git apply 測試要加 `-c core.autocrlf=false`。
- 逐行操作只對「進行中的變更」有效，歷史提交的差異沒有按鈕（user 曾誤會）。
- 試驗用儲存庫（有未提交變更）：`C:\Users\Zuexx\AppData\Local\Temp\claude\D--Labs-agent-projects\7378c741-9306-4ca1-8c20-278eecf5bdcc\scratchpad\逐行暫存試驗`（暫存目錄，可能被清掉，需要時重建）。
