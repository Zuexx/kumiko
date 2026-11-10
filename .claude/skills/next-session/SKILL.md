---
name: next-session
description: 階段完成時換新的 session 接手，省 token：寫好 HANDOFF.md 的「下一個 session」段落，在同一個終端機（iTerm2、Windows Terminal、herdr、Orca）開新分頁跑 claude 接手，再關掉目前的 session。user 說「下一個 session」「換 session」「交接」，或一個階段做完、user 沒有要接著討論時用。
---

# next-session：交接後換新的 session

Claude 不能自己下 `/clear`，所以改成：寫交接 → 開新 session → 關掉舊的。

## 1. 選下一個 session 的模型
- **規劃**（`/grill-me`、寫規格、調查、做小樣讓 user 選）→ `opus`
- **實作**（`/pstack` 照規格寫程式、修錯、跑測試）→ `sonnet`
- 實作需要 Opus（跨很多模組的設計、難纏的並行或 git 狀態問題、Sonnet 已經失敗兩次）→ **先停下來向 user 申請**，講清楚原因，user 核准才用 `opus`。

## 2. 寫交接
在 HANDOFF.md 最上面（`# Kumiko 交接` 標題下）維持**唯一一段** `## 下一個 session`，有舊的就整段換掉。舊段落裡還有用的內容，先併進下面的日期段落再換。格式：

```markdown
## 下一個 session（YYYY-MM-DD，模型：sonnet）
- 目標：user 要的是什麼（一句話）
- 現況：分支、有沒有沒提交的改動、測試結果（數字）
- 下一步：要跑的指令，例如 `/pstack 實作 docs/specs/2026-11-06-xxx-design.md`
- 已定案：這次和 user 定下的決定（下一個 session 不能再問）
- 注意：做到一半的地方、踩過的坑、還沒驗證的事
```

新 session 只看得到檔案，看不到這次的對話。要它知道的事全部寫進去，路徑要寫完整。

## 3. 先存好再換
- 交接和改動要存到磁碟上。提交與否照平常的規則（user 沒說要提交就不提交，交接裡寫明「有沒提交的改動」）。
- 告訴 user 一句：「交接寫好了，開新的 <模型> session 接手，這個 session 會關掉。」

## 4. 開新 session、關掉這個
在專案根目錄執行：

```bash
node .claude/skills/next-session/scripts/next-session.mjs --model <opus|sonnet>
```

- 依環境變數認出終端機，順序：herdr（`HERDR_ENV`）→ Orca（`ORCA_TERMINAL_HANDLE`）→ iTerm2（`ITERM_SESSION_ID`）→ Windows Terminal（`WT_SESSION`）。
- 新分頁執行 `claude --model <模型> "讀 HANDOFF.md 最上面的「下一個 session」段落，照著做。"`
- 開成功才會關掉這個 session：約 4 秒後結束 claude（對話紀錄會留著，可用 `claude --resume` 找回），再關掉原本的分頁或窗格。Windows Terminal 會結束外層的 shell，分頁可能留下「程序已結束」的字樣。
- 開失敗或認不出終端機時，目前的 session **不會關**，腳本會印出指令，把它給 user 自己貼。
- 只想開新的、不關舊的：加 `--no-close`。想先看會做什麼：加 `--dry-run`。

執行完這一步就結束回覆，不要再做別的事。

## 審查模式（給 /pstack 的獨立審查）
實作 session 做完、合回 main 之前，開一個**沒看過實作過程**的新 session 當審查者。實作者交棒後**照常關掉**（不用等報告）；審查完由審查者交棒給新的實作 session 去修。

1. 審查用 `opus`（和實作的 sonnet 不同模型），**先向 user 申請**並說明原因，核准才開。
2. 寫審查交接檔 `.decisions/audit-<任務>-handoff.md`（已被 gitignore），只放：user 的目標、規格路徑、分支名稱與比較基準（`main..<分支>`）、怎麼跑測試、報告要寫到哪（`.decisions/audit-<任務>.md`）、審查規則（照 pstack SKILL.md「拷問改動」）。**不放**實作者的推論、擔心、「我覺得哪裡有風險」，避免先入為主。同時把實作者自己的狀況（分支、測試數字、沒提交的改動）寫進 HANDOFF.md 的「下一個 session」，供交棒用。
3. 執行：

```bash
node .claude/skills/next-session/scripts/next-session.mjs --model opus --audit .decisions/audit-<任務>-handoff.md
```

4. 告訴 user：「審查 session 已開，這個 session 會關掉；審查者寫完報告會開新的 sonnet session 接手修。」然後結束回覆。

**審查者**：只寫報告檔，**不改程式、測試或其他檔案**。報告寫完後，把「讀報告、逐條判斷、修站得住的並補測試、跑全部測試、合回 main」寫進 HANDOFF.md 的「下一個 session」，用 `--model sonnet` 交棒（一般模式，關掉自己）。

**新的實作 session**：逐條照 pstack 的判斷標準處理報告。
