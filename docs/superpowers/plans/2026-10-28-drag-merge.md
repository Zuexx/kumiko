# 拖放合併 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把分支拖到另一個本機分支上放開，先以白話＋示意圖確認，再執行合併（含快轉、先切換、自動存入暫存區）。

**Architecture:** 後端新增 `merge_preview`（git2 算兩邊獨有提交）與 `merge`（git CLI：stash → switch → merge → stash pop）。前端純邏輯在 `src/merge.ts`（能否放下、說明文字、設定），畫面拆成示意圖 `MergeDiagram`、確認窗 `MergeConfirm`（A/B/C 三種外框）與拖曳 hook `useBranchDrag`，由 `App.tsx` 串起來。

**Tech Stack:** Tauri 2、Rust（git2 + git CLI）、React 19 + TypeScript、vitest。

**Spec:** `docs/superpowers/specs/2026-10-28-drag-merge-design.md`（小樣 `design/merge.html`）

## Global Constraints

- 工作目錄：`/Users/zuexx/Documents/labs/ai-projects/kumiko-drag-merge`（分支 `feat/drag-merge`）。不要動 `/Users/zuexx/Documents/labs/ai-projects/kumiko`（user 開著視窗）。
- 第一次在 worktree 跑前端測試前先 `pnpm install`。
- TDD：先寫會失敗的測試再實作。後端 `pnpm test:rust`，前端 `pnpm test`，型別 `pnpm exec tsc --noEmit`。
- 讀取走 git2，寫入走 git CLI（`crate::git::{git, run}`）。新指令要在 `src-tauri/src/lib.rs` 註冊。
- 介面文字一律繁體中文，術語盡量中文（分支、合併、快轉、暫存區）。
- 設定鍵名 `kumiko.mergeView`，值 `A`｜`B`｜`C`，預設 `A`；壞值退回 `A`。
- 自動存入暫存區的訊息固定為 `Kumiko：拖放合併前自動存入`（前後端共用此字串判斷）。
- 只有本機分支能當放下目標；來源可以是本機或遠端分支；自己拖到自己不能放。
- 只有「要切換分支」且「已追蹤檔案有變更」才觸發存入暫存區；未追蹤檔不算。
- macOS 測試比對路徑要先解析捷徑（本計畫的測試不比對路徑）。
- 提交訊息結尾加 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。

## Review Focus

1. 合併還沒開始就被 git 擋下（例如未追蹤檔會被覆蓋）且已經存入暫存區 → 回報錯誤，暫存區要放回工作目錄，不能讓變更「消失」在暫存區裡。（Task 2 測試 `merge_refused_before_start_restores_stash`）
2. 切換分支失敗（例如未追蹤檔擋住切換）且已存入暫存區 → 同上要放回。（Task 2 由同一段程式處理，測試 `merge_switch_failure_restores_stash`）
3. 合併衝突後使用者按「中止」或「完成合併」 → 要提示取出自動存入的暫存，不能默默留在清單裡被忘記。（Task 5 Step 6，手動驗證）
4. 拖曳結束後，被拖的分支標籤不應再觸發「點一下＝聚焦分支」。（Task 5 hook 的 click 攔截，手動驗證）
5. 遠端分支當來源（`origin/feature`）→ 預覽與合併都要能解析。（Task 1 測試 `merge_preview_accepts_remote_source`）

---

### Task 1: 後端 `merge_preview`

**Files:**
- Modify: `src-tauri/src/commands.rs`（檔案最後的 `#[cfg(test)]` 之前新增「合併」區段）
- Modify: `src-tauri/src/lib.rs`（註冊）
- Test: `src-tauri/src/commands_tests.rs`（檔尾新增「拖放合併」區段）

**Interfaces:**
- Produces: `merge_preview(repo: String, source: String, target: String) -> Result<MergePreview, String>`；JSON `{ kind: "merge"|"ff"|"included", sourceOnly: number, targetOnly: number, needSwitch: boolean, dirty: boolean }`
- Produces（後端內部）：`fn commit_of(r: &Repository, name: &str) -> Result<Oid, String>`、`fn current_branch(repo: &str) -> Option<String>`、`fn tracked_dirty(repo: &str) -> Result<bool, String>`

- [ ] **Step 1: 寫失敗的測試**（加在 `commands_tests.rs` 檔尾）

```rust
// ---------- 拖放合併 ----------

/// main 與 feat 各有一筆對方沒有的提交；old 停在初始提交（落後 main）。
fn diverged(dir: &str) -> String {
    let r = init_repo(dir);
    sh(&r, &["branch", "old"]);
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    write(&r, "feat.txt", "feat\n");
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "feat"]);
    sh(&r, &["checkout", "-q", "main"]);
    write(&r, "main.txt", "main\n");
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "main"]);
    r
}

fn preview(r: &str, s: &str, t: &str) -> MergePreview {
    run(merge_preview(r.into(), s.into(), t.into())).unwrap()
}

#[test]
fn merge_preview_reports_kinds() {
    let t = Tmp::new();
    let r = diverged(&t.path("r"));
    let p = preview(&r, "feat", "main");
    assert_eq!((p.kind, p.source_only, p.target_only, p.need_switch, p.dirty), ("merge", 1, 1, false, false));
    let p = preview(&r, "main", "feat");
    assert_eq!((p.kind, p.need_switch), ("merge", true));
    let p = preview(&r, "main", "old");
    assert_eq!((p.kind, p.source_only, p.target_only), ("ff", 1, 0));
    let p = preview(&r, "old", "main");
    assert_eq!((p.kind, p.source_only), ("included", 0));
}

#[test]
fn merge_preview_dirty_counts_tracked_changes_only() {
    let t = Tmp::new();
    let r = diverged(&t.path("r"));
    write(&r, "新檔.txt", "x\n");
    assert!(!preview(&r, "feat", "main").dirty, "未追蹤檔不算");
    write(&r, "README.md", "changed\n");
    assert!(preview(&r, "feat", "main").dirty);
}

#[test]
fn merge_preview_accepts_remote_source() {
    let t = Tmp::new();
    let r = diverged(&t.path("r"));
    let feat = sh(&r, &["rev-parse", "feat"]);
    sh(&r, &["update-ref", "refs/remotes/origin/feat", feat.trim()]);
    let p = preview(&r, "origin/feat", "main");
    assert_eq!((p.kind, p.source_only), ("merge", 1));
}

#[test]
fn merge_preview_rejects_non_local_target_and_missing_source() {
    let t = Tmp::new();
    let r = diverged(&t.path("r"));
    let feat = sh(&r, &["rev-parse", "feat"]);
    sh(&r, &["update-ref", "refs/remotes/origin/feat", feat.trim()]);
    assert!(run(merge_preview(r.clone(), "main".into(), "origin/feat".into())).is_err());
    assert!(run(merge_preview(r.clone(), "沒這個".into(), "main".into())).is_err());
}
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `pnpm test:rust merge_preview`
Expected: 編譯失敗，`cannot find function merge_preview` / `MergePreview`

- [ ] **Step 3: 實作**（`commands.rs`，放在 `#[cfg(test)]` 之前）

```rust
// ---------- 拖放合併 ----------

/// 前端靠這段訊息找出合併前自動存入的暫存。
pub const AUTO_STASH_MSG: &str = "Kumiko：拖放合併前自動存入";

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MergePreview {
    /// merge：兩邊都有新提交；ff：目標可以直接往前移；included：目標已包含來源
    kind: &'static str,
    source_only: u32,
    target_only: u32,
    /// 目標不是目前分支，要先切換
    need_switch: bool,
    /// 已追蹤的檔案有未提交的變更（未追蹤檔不算）
    dirty: bool,
}

/// 分支名（本機或遠端）→ 提交。
fn commit_of(r: &Repository, name: &str) -> Result<Oid, String> {
    r.revparse_single(name)
        .and_then(|o| o.peel_to_commit())
        .map(|c| c.id())
        .map_err(|_| format!("找不到分支 {name}"))
}

fn current_branch(repo: &str) -> Option<String> {
    git(repo, &["symbolic-ref", "-q", "--short", "HEAD"]).ok().map(|s| s.trim().to_string())
}

fn tracked_dirty(repo: &str) -> Result<bool, String> {
    Ok(!git(repo, &["status", "--porcelain", "--untracked-files=no"])?.trim().is_empty())
}

#[tauri::command]
pub async fn merge_preview(repo: String, source: String, target: String) -> Result<MergePreview, String> {
    blocking(move || {
        let r = Repository::open(&repo).map_err(e2s)?;
        r.find_branch(&target, BranchType::Local).map_err(|_| format!("只能合併進本機分支，{target} 不是本機分支"))?;
        let (s, t) = (commit_of(&r, &source)?, commit_of(&r, &target)?);
        let (so, to) = r.graph_ahead_behind(s, t).map_err(e2s)?;
        let kind = if so == 0 { "included" } else if to == 0 { "ff" } else { "merge" };
        Ok(MergePreview {
            kind,
            source_only: so as u32,
            target_only: to as u32,
            need_switch: current_branch(&repo).as_deref() != Some(target.as_str()),
            dirty: tracked_dirty(&repo)?,
        })
    })
    .await
}
```

`lib.rs`：在 `commands::continue_operation,` 之後加一行 `commands::merge_preview,`。

- [ ] **Step 4: 跑測試確認通過**

Run: `pnpm test:rust merge_preview`
Expected: 4 passed

- [ ] **Step 5: 提交**

```bash
git add src-tauri/src
git commit -m "拖放合併：後端 merge_preview

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: 後端 `merge` 與前端 api 包裝

**Files:**
- Modify: `src-tauri/src/commands.rs`（接在 Task 1 的區段後）
- Modify: `src-tauri/src/lib.rs`
- Modify: `src/api.ts`
- Test: `src-tauri/src/commands_tests.rs`

**Interfaces:**
- Consumes: Task 1 的 `current_branch`、`tracked_dirty`、`AUTO_STASH_MSG`、`diverged()` 測試輔助
- Produces: `merge(repo, source, target, no_ff: bool, stash: bool) -> Result<MergeOutcome, String>`；JSON `{ conflict: boolean, stashed: boolean, popFailed: boolean }`
- Produces（前端）：`api.mergePreview(repo, source, target): Promise<MergePreview>`、`api.merge(repo, source, target, noFf, stash): Promise<MergeOutcome>`、型別 `MergePreview`、`MergeOutcome`、常數 `AUTO_STASH_MSG`

- [ ] **Step 1: 寫失敗的測試**

```rust
fn parents(r: &str) -> usize {
    sh(r, &["rev-list", "--parents", "-n", "1", "HEAD"]).split_whitespace().count() - 1
}

fn stash_count(r: &str) -> usize {
    sh(r, &["stash", "list"]).lines().count()
}

fn do_merge(r: &str, s: &str, t: &str, no_ff: bool, stash: bool) -> Result<MergeOutcome, String> {
    run(merge(r.into(), s.into(), t.into(), no_ff, stash))
}

#[test]
fn merge_creates_merge_commit() {
    let t = Tmp::new();
    let r = diverged(&t.path("r"));
    let o = do_merge(&r, "feat", "main", false, false).unwrap();
    assert_eq!((o.conflict, o.stashed, o.pop_failed), (false, false, false));
    assert_eq!(parents(&r), 2);
    assert!(Path::new(&r).join("feat.txt").exists());
}

#[test]
fn merge_switches_then_fast_forwards() {
    let t = Tmp::new();
    let r = diverged(&t.path("r"));
    do_merge(&r, "main", "old", false, false).unwrap();
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "old");
    assert_eq!(sh(&r, &["rev-parse", "old"]), sh(&r, &["rev-parse", "main"]));
    assert_eq!(parents(&r), 1);
}

#[test]
fn merge_no_ff_creates_merge_commit_even_when_fast_forward_possible() {
    let t = Tmp::new();
    let r = diverged(&t.path("r"));
    do_merge(&r, "main", "old", true, false).unwrap();
    assert_eq!(parents(&r), 2);
}

#[test]
fn merge_stashes_switches_and_restores_changes() {
    let t = Tmp::new();
    let r = diverged(&t.path("r"));
    write(&r, "README.md", "改了\n");
    let o = do_merge(&r, "main", "feat", false, true).unwrap();
    assert_eq!((o.stashed, o.pop_failed, o.conflict), (true, false, false));
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "feat");
    assert_eq!(read(&r, "README.md"), "改了\n");
    assert_eq!(stash_count(&r), 0);
}

#[test]
fn merge_conflict_stops_in_merge_and_keeps_stash() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    write(&r, "f.txt", "a\nbase\nz\n");
    sh(&r, &["add", "-A"]);
    sh(&r, &["commit", "-q", "-m", "base"]);
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    write(&r, "f.txt", "a\ntheirs\nz\n");
    sh(&r, &["commit", "-q", "-am", "feat"]);
    sh(&r, &["checkout", "-q", "main"]);
    write(&r, "f.txt", "a\nours\nz\n");
    sh(&r, &["commit", "-q", "-am", "main"]);
    write(&r, "README.md", "改了\n");
    let o = do_merge(&r, "feat", "main", false, true).unwrap();
    assert_eq!((o.conflict, o.stashed), (true, true));
    assert!(merging(&r));
    assert_eq!(stash_count(&r), 1);
    assert!(sh(&r, &["stash", "list"]).contains(AUTO_STASH_MSG));
    assert_eq!(read(&r, "README.md"), "hello\n");
}

#[test]
fn merge_refused_before_start_restores_stash() {
    let t = Tmp::new();
    let r = diverged(&t.path("r"));
    // main 上有一個未追蹤的 feat.txt，合併 feat 會覆蓋它，git 直接拒絕
    write(&r, "feat.txt", "本機版本\n");
    write(&r, "README.md", "改了\n");
    let err = do_merge(&r, "feat", "main", false, true).unwrap_err();
    assert!(!err.is_empty());
    assert!(!merging(&r));
    assert_eq!(read(&r, "README.md"), "改了\n");
    assert_eq!(stash_count(&r), 0);
}

#[test]
fn merge_switch_failure_restores_stash() {
    let t = Tmp::new();
    let r = diverged(&t.path("r"));
    // 切到 feat 會覆蓋未追蹤的 feat.txt，切換失敗
    write(&r, "feat.txt", "本機版本\n");
    write(&r, "README.md", "改了\n");
    assert!(do_merge(&r, "main", "feat", false, true).is_err());
    assert_eq!(sh(&r, &["branch", "--show-current"]).trim(), "main");
    assert_eq!(read(&r, "README.md"), "改了\n");
    assert_eq!(stash_count(&r), 0);
}
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `pnpm test:rust merge_`
Expected: 編譯失敗，`cannot find function merge` / `MergeOutcome`

- [ ] **Step 3: 實作**（`commands.rs`，接在 `merge_preview` 之後）

```rust
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MergeOutcome {
    /// 停在合併中等使用者解決衝突
    conflict: bool,
    /// 合併前存入了暫存區
    stashed: bool,
    /// 合併成功但取出暫存時衝突，暫存還留著
    pop_failed: bool,
}

/// 把 source 合併進本機分支 target：需要時先存入暫存區、切換，合併成功再取出。
/// 衝突時停在合併中，暫存區不取出，留給使用者完成或中止合併後再處理。
#[tauri::command]
pub async fn merge(repo: String, source: String, target: String, no_ff: bool, stash: bool) -> Result<MergeOutcome, String> {
    blocking(move || {
        let stashed = stash && tracked_dirty(&repo)?;
        if stashed {
            git(&repo, &["stash", "push", "-m", AUTO_STASH_MSG])?;
        }
        // 合併沒開始就失敗：把暫存放回去再回報
        let bail = |e: String| -> Result<MergeOutcome, String> {
            if stashed {
                let _ = git(&repo, &["stash", "pop"]);
            }
            Err(e)
        };
        if current_branch(&repo).as_deref() != Some(target.as_str()) {
            if let Err(e) = git(&repo, &["switch", &target]) {
                return bail(e);
            }
        }
        let mut args = vec!["merge", "--no-edit"];
        if no_ff {
            args.push("--no-ff");
        }
        args.push(&source);
        let out = run(&repo, &args, None)?;
        if out.code != 0 {
            if operation_of(&repo)? == Some("merge") {
                return Ok(MergeOutcome { conflict: true, stashed, pop_failed: false });
            }
            let msg = out.stderr.trim();
            return bail(if msg.is_empty() { String::from_utf8_lossy(&out.stdout).trim().to_string() } else { msg.to_string() });
        }
        let pop_failed = stashed && git(&repo, &["stash", "pop"]).is_err();
        Ok(MergeOutcome { conflict: false, stashed, pop_failed })
    })
    .await
}
```

`lib.rs`：在 `commands::merge_preview,` 之後加 `commands::merge,`。

`src/api.ts`：在 `ConflictFile` 型別後加：

```ts
export interface MergePreview {
  kind: "merge" | "ff" | "included";
  sourceOnly: number;
  targetOnly: number;
  needSwitch: boolean;
  dirty: boolean;
}
export interface MergeOutcome { conflict: boolean; stashed: boolean; popFailed: boolean }
```

在 `api` 物件 `continueOperation` 之後加：

```ts
  mergePreview: (repo: string, source: string, target: string) => invoke<MergePreview>("merge_preview", { repo, source, target }),
  merge: (repo: string, source: string, target: string, noFf: boolean, stash: boolean) =>
    invoke<MergeOutcome>("merge", { repo, source, target, noFf, stash }),
```

在 `MARKERS_ERR` 之後加：

```ts
/** 後端 AUTO_STASH_MSG：拖放合併前自動存入的暫存訊息 */
export const AUTO_STASH_MSG = "Kumiko：拖放合併前自動存入";
```

- [ ] **Step 4: 跑測試確認通過**

Run: `pnpm test:rust` 與 `pnpm exec tsc --noEmit`
Expected: 全部通過（原 77 項 + Task 1 的 4 項 + 這裡 7 項 = 88 項）；tsc 無錯誤

- [ ] **Step 5: 提交**

```bash
git add src-tauri/src src/api.ts
git commit -m "拖放合併：後端 merge（自動存入暫存區、先切換、衝突停在合併中）

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: 前端純邏輯 `src/merge.ts`

**Files:**
- Create: `src/merge.ts`
- Test: `src/merge.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `MergePreview`、`Refs`（`src/api.ts`）
- Produces:
  - `type MergeView = "A" | "B" | "C"`、`MERGE_VIEWS: { id: MergeView; label: string }[]`
  - `loadMergeView(s?): MergeView`、`saveMergeView(v, s?)`
  - `canDrop(source: string, target: string | null, refs: Refs): boolean`
  - `type Rich = (string | { b: string })[]`
  - `mergeCopy(p: MergePreview, s: string, t: string, head: string | null, noff: boolean): MergeCopy`，其中
    `MergeCopy = { lead: Rich; steps: Rich[]; note: boolean; ok: string | null; stash: boolean; afterLabel: string }`

- [ ] **Step 1: 寫失敗的測試**（`src/merge.test.ts`）

```ts
import { describe, expect, it } from "vitest";
import type { MergePreview, Refs } from "./api";
import { canDrop, loadMergeView, mergeCopy, saveMergeView, type Rich } from "./merge";

const refs = {
  headBranch: "main", headHash: "a", remotes: ["origin"], stashes: [],
  refs: [
    { name: "main", kind: "local", remote: null, hash: "a", upstream: null, ahead: 0, behind: 0, gone: false },
    { name: "feat", kind: "local", remote: null, hash: "b", upstream: null, ahead: 0, behind: 0, gone: false },
    { name: "origin/feat", kind: "remote", remote: "origin", hash: "b", upstream: null, ahead: 0, behind: 0, gone: false },
    { name: "v1", kind: "tag", remote: null, hash: "a", upstream: null, ahead: 0, behind: 0, gone: false },
  ],
} as Refs;
const pv = (o: Partial<MergePreview>): MergePreview => ({ kind: "merge", sourceOnly: 2, targetOnly: 1, needSwitch: false, dirty: false, ...o });
const text = (r: Rich) => r.map((x) => (typeof x === "string" ? x : x.b)).join("");

describe("canDrop", () => {
  it("只能放到別的本機分支", () => {
    expect(canDrop("feat", "main", refs)).toBe(true);
    expect(canDrop("origin/feat", "main", refs)).toBe(true);
    expect(canDrop("main", "main", refs)).toBe(false);
    expect(canDrop("main", "origin/feat", refs)).toBe(false);
    expect(canDrop("main", "v1", refs)).toBe(false);
    expect(canDrop("main", null, refs)).toBe(false);
  });
});

describe("mergeCopy", () => {
  it("一般合併：說明、一步、附衝突提醒", () => {
    const c = mergeCopy(pv({}), "feat", "main", "main", false);
    expect(text(c.lead)).toContain("main 會多一筆合併提交，把 feat 的 2 筆提交帶進來");
    expect(c.steps.map(text)).toEqual(["把 feat 合併進 main"]);
    expect([c.note, c.ok, c.stash, c.afterLabel]).toEqual([true, "合併", false, "合併後"]);
  });
  it("快轉：按鈕是快轉、沒有衝突提醒；勾選後改回合併", () => {
    const c = mergeCopy(pv({ kind: "ff", targetOnly: 0 }), "main", "old", "old", false);
    expect(text(c.lead)).toContain("往前移");
    expect([c.note, c.ok, c.afterLabel]).toEqual([false, "快轉", "快轉後"]);
    expect(c.steps.map(text)).toEqual(["把 old 往前移到 main"]);
    const n = mergeCopy(pv({ kind: "ff", targetOnly: 0 }), "main", "old", "old", true);
    expect([n.note, n.ok, n.afterLabel]).toEqual([true, "合併", "合併後"]);
  });
  it("要先切換：多一步、按鈕改字", () => {
    const c = mergeCopy(pv({ needSwitch: true }), "main", "feat", "main", false);
    expect(c.steps.map(text)).toEqual(["先切換到 feat（目前在 main）", "把 main 合併進 feat"]);
    expect([c.ok, c.stash]).toEqual(["切換並合併", false]);
  });
  it("要切換又有未提交變更：存入暫存區", () => {
    const c = mergeCopy(pv({ needSwitch: true, dirty: true }), "main", "feat", "main", false);
    expect([c.ok, c.stash]).toEqual(["存入暫存區並合併", true]);
  });
  it("有變更但不用切換：不存入暫存區", () => {
    expect(mergeCopy(pv({ dirty: true }), "feat", "main", "main", false).stash).toBe(false);
  });
  it("已包含：沒有步驟也沒有執行按鈕", () => {
    const c = mergeCopy(pv({ kind: "included", sourceOnly: 0 }), "old", "main", "main", false);
    expect(text(c.lead)).toContain("已經包含");
    expect([c.steps.length, c.ok, c.note, c.stash]).toEqual([0, null, false, false]);
  });
  it("分離 HEAD 時切換步驟寫明", () => {
    const c = mergeCopy(pv({ needSwitch: true }), "main", "feat", null, false);
    expect(text(c.steps[0])).toBe("先切換到 feat（目前不在任何分支上）");
  });
});

describe("確認方式設定", () => {
  it("預設 A，存了讀回，亂值退回 A", () => {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadMergeView(s)).toBe("A");
    saveMergeView("C", s);
    expect(loadMergeView(s)).toBe("C");
    m.set("kumiko.mergeView", "Z");
    expect(loadMergeView(s)).toBe("A");
    expect(loadMergeView(undefined)).toBe("A");
  });
});
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `pnpm test src/merge.test.ts`
Expected: FAIL，`Failed to resolve import "./merge"`

- [ ] **Step 3: 實作**（`src/merge.ts`）

```ts
// 拖放合併的純邏輯：能不能放下、確認窗的說明文字、確認方式設定。

import type { MergePreview, Refs } from "./api";

export type MergeView = "A" | "B" | "C";
export const MERGE_VIEWS: { id: MergeView; label: string }[] = [
  { id: "A", label: "中央對話框" },
  { id: "B", label: "就地展開" },
  { id: "C", label: "側邊面板" },
];

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadMergeView(s: KV | undefined = ls()): MergeView {
  try {
    const v = s?.getItem("kumiko.mergeView");
    if (v === "A" || v === "B" || v === "C") return v;
  } catch { /* 無法存取時用預設 */ }
  return "A";
}

export function saveMergeView(v: MergeView, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.mergeView", v); } catch { /* 忽略 */ }
}

/** 只能放到別的本機分支上 */
export function canDrop(source: string, target: string | null, refs: Refs): boolean {
  return !!target && target !== source && refs.refs.some((r) => r.kind === "local" && r.name === target);
}

/** 帶粗體片段的文字 */
export type Rich = (string | { b: string })[];

export interface MergeCopy {
  lead: Rich;
  steps: Rich[];
  /** 附「兩邊改到同一段會開衝突編輯器」 */
  note: boolean;
  /** 執行按鈕文字；null 表示不需要執行（只顯示「知道了」） */
  ok: string | null;
  /** 要先存入暫存區 */
  stash: boolean;
  afterLabel: string;
}

export function mergeCopy(p: MergePreview, s: string, t: string, head: string | null, noff: boolean): MergeCopy {
  if (p.kind === "included") {
    return { lead: [{ b: t }, ` 已經包含 ${s} 的所有提交，不需要合併。`], steps: [], note: false, ok: null, stash: false, afterLabel: "" };
  }
  const ff = p.kind === "ff" && !noff;
  const lead: Rich = ff
    ? [{ b: t }, " 沒有自己的新提交，會直接", { b: "往前移" }, `到 ${s} 的位置（快轉），不產生合併提交。`]
    : p.kind === "ff"
      ? [{ b: t }, " 會多一筆", { b: "合併提交" }, `，把 ${s} 的 ${p.sourceOnly} 筆提交帶進來，歷史上看得出這裡曾經是一條分支。`]
      : [{ b: t }, " 會多一筆", { b: "合併提交" }, `，把 ${s} 的 ${p.sourceOnly} 筆提交帶進來。${s} 本身不會變。`];
  const steps: Rich[] = [];
  if (p.needSwitch) steps.push(["先切換到 ", { b: t }, head ? `（目前在 ${head}）` : "（目前不在任何分支上）"]);
  steps.push([ff ? `把 ${t} 往前移到 ${s}` : `把 ${s} 合併進 ${t}`]);
  const verb = ff ? "快轉" : "合併";
  const stash = p.needSwitch && p.dirty;
  return {
    lead, steps, note: !ff, stash,
    ok: stash ? `存入暫存區並${verb}` : p.needSwitch ? `切換並${verb}` : verb,
    afterLabel: ff ? "快轉後" : "合併後",
  };
}
```

- [ ] **Step 4: 跑測試確認通過**

Run: `pnpm test`
Expected: 全部通過（原 95 + 新 10）

- [ ] **Step 5: 提交**

```bash
git add src/merge.ts src/merge.test.ts
git commit -m "拖放合併：前端純邏輯（能否放下、說明文字、確認方式設定）

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: 示意圖與確認窗元件

**Files:**
- Create: `src/components/MergeDiagram.tsx`
- Create: `src/components/MergeConfirm.tsx`
- Create: `src/styles/merge.css`
- Modify: `src/main.tsx`（`import "./styles/merge.css";` 放在 conflict.css 之後）

**Interfaces:**
- Consumes: `MergePreview`（api.ts）、`mergeCopy`、`MergeView`、`Rich`（merge.ts）
- Produces:
  - `MergeDiagram({ p, s, t, sColor, tColor, after, noff }: { p: MergePreview; s: string; t: string; sColor: string; tColor: string; after: boolean; noff: boolean })`
  - `MergeConfirm(props: MergeConfirmProps)`，`MergeConfirmProps = { view: MergeView; source: string; target: string; preview: MergePreview; head: string | null; anchor: DOMRect | null; sColor: string; tColor: string; busy: boolean; onOk: (noff: boolean, stash: boolean) => void; onClose: () => void }`

這個任務是畫面，沒有單元測試；以 tsc 與截圖驗證。

- [ ] **Step 1: 示意圖**（`src/components/MergeDiagram.tsx`，移植自小樣 `design/merge.html` 的 `diagram()`）

```tsx
import type { MergePreview } from "../api";

interface Props { p: MergePreview; s: string; t: string; sColor: string; tColor: string; after: boolean; noff: boolean }

const G = 24, X0 = 100, X1 = 136, W = 250;

/** 「現在／合併後」示意圖：由下往上，底部是分岔點；目標分支標籤在車道左邊、來源在右邊。 */
export function MergeDiagram({ p, s, t, sColor: cs, tColor: ct, after, noff }: Props) {
  const n = Math.min(p.sourceOnly, 3), m = Math.min(p.targetOnly, 3);
  const els: JSX.Element[] = [];
  let minY = 0, k = 0;
  const node = (x: number, y: number, c: string, hl = false) => {
    minY = Math.min(minY, y);
    els.push(<circle key={k++} cx={x} cy={y} r={hl ? 6 : 4.5} fill={hl ? "var(--accent)" : "var(--bg)"} stroke={hl ? "var(--accent)" : c} strokeWidth={2} />);
  };
  const line = (d: string, c: string) => els.push(<path key={k++} d={d} stroke={c} strokeWidth={1.8} fill="none" />);
  // side -1：標籤在車道左邊；mode moved：移動後的位置加框，ghost：移動前的位置淡化虛線
  const label = (x: number, y: number, text: string, c: string, side: -1 | 1, mode?: "moved" | "ghost") => {
    const w = text.length * 6.6 + 14, rx = side < 0 ? x - 12 - w : x + 12;
    els.push(
      <g key={k++} opacity={mode === "ghost" ? 0.5 : 1}>
        <rect x={rx} y={y - 9} width={w} height={18} rx={5} fill={c}
          fillOpacity={mode === "moved" ? 0.3 : mode === "ghost" ? 0 : 0.15}
          stroke={mode ? c : "none"} strokeDasharray={mode === "ghost" ? "3 2" : undefined} />
        <text x={rx + 7} y={y + 4} fontSize={11} fontWeight={700} fill={c}>{text}</text>
      </g>,
    );
  };

  node(X0, 0, "var(--muted)");
  if (p.kind === "merge" || (p.kind === "ff" && after && noff)) {
    const tTop = -m * G, sTop = -n * G;
    if (m) line(`M${X0},0V${tTop}`, ct);
    line(`M${X0},0Q${X1},0 ${X1},-14V${sTop}`, cs);
    for (let i = 1; i <= m; i++) node(X0, -i * G, ct);
    for (let i = 1; i <= n; i++) node(X1, -i * G, cs);
    if (after) {
      const top = Math.min(tTop, sTop) - G;
      line(`M${X0},${tTop}V${top}`, ct);
      line(`M${X1},${sTop}V${top + 14}Q${X1},${top} ${X0},${top}`, cs);
      node(X0, top, ct, true);
      label(X0, top, t, ct, -1, "moved");
      label(X1, sTop, s, cs, 1);
      label(X0, tTop, t, ct, -1, "ghost");
    } else {
      label(X0, tTop, t, ct, -1);
      label(X1, sTop, s, cs, 1);
    }
  } else {
    // 快轉或已包含：一直線
    const ff = p.kind === "ff", ahead = ff ? n : Math.min(p.targetOnly, 3), tipY = -ahead * G, c = ff ? cs : ct;
    line(`M${X0},0V${tipY}`, c);
    for (let i = 1; i <= ahead; i++) node(X0, -i * G, c, ff && after && i === ahead);
    if (ff && after) { label(X0, tipY, t, ct, -1, "moved"); label(X0, tipY, s, cs, 1); label(X0, 0, t, ct, -1, "ghost"); }
    else if (ff) { label(X0, 0, t, ct, -1); label(X0, tipY, s, cs, 1); }
    else { label(X0, tipY, t, ct, -1); label(X0, 0, s, cs, 1); }
  }
  const top = minY - 16, h = 16 - top;
  return <svg width={W} height={h} viewBox={`0 ${top} ${W} ${h}`}>{els}</svg>;
}
```

註：`JSX.Element` 若 tsc 報找不到命名空間，改用 `import type { ReactElement } from "react"` 並把型別換成 `ReactElement`。

- [ ] **Step 2: 確認窗**（`src/components/MergeConfirm.tsx`）

```tsx
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MergePreview } from "../api";
import { mergeCopy, type MergeView, type Rich } from "../merge";
import { MergeDiagram } from "./MergeDiagram";

export interface MergeConfirmProps {
  view: MergeView;
  source: string;
  target: string;
  preview: MergePreview;
  head: string | null;
  /** 放下的目標位置；B 樣式靠它定位 */
  anchor: DOMRect | null;
  sColor: string;
  tColor: string;
  busy: boolean;
  onOk: (noff: boolean, stash: boolean) => void;
  onClose: () => void;
}

const rich = (r: Rich) => r.map((x, i) => (typeof x === "string" ? x : <b key={i}>{x.b}</b>));

export function MergeConfirm(props: MergeConfirmProps) {
  const { view, source: s, target: t, preview: p, sColor, tColor } = props;
  const [noff, setNoff] = useState(false);
  const c = mergeCopy(p, s, t, props.head, noff);
  const ok = () => { if (c.ok && !props.busy) props.onOk(noff, c.stash); };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
      if (e.key === "Enter") { e.preventDefault(); c.ok ? ok() : props.onClose(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const chip = (name: string, color: string) => (
    <span className="mchip" style={{ color, background: `color-mix(in srgb, ${color} 16%, transparent)` }}>{name}</span>
  );
  const dia = (
    <div className="mdia">
      <figure><figcaption>現在</figcaption><MergeDiagram p={p} s={s} t={t} sColor={sColor} tColor={tColor} after={false} noff={noff} /></figure>
      {p.kind !== "included" && <>
        <span className="arrow">→</span>
        <figure><figcaption>{c.afterLabel}</figcaption><MergeDiagram p={p} s={s} t={t} sColor={sColor} tColor={tColor} after noff={noff} /></figure>
      </>}
    </div>
  );
  const body = (
    <>
      <div className="mtitle">把 {chip(s, sColor)} 合併進 {chip(t, tColor)}</div>
      {view !== "B" && <div className="mmode"><span className="on">合併</span><span className="off" title="之後加入">重定基底（之後加入）</span></div>}
      <div className="mlead">{rich(c.lead)}</div>
      {view === "C" && <h5>會發生什麼</h5>}
      {dia}
      {c.steps.length > 0 && <>
        {view === "C" && <h5>步驟</h5>}
        <ol className="msteps">
          {c.steps.map((st, i) => <li key={i}><i>{i + 1}</i><span>{rich(st)}</span></li>)}
          {c.note && <li className="note"><i>!</i><span>如果兩邊改到同一段，會開啟衝突編輯器讓你決定</span></li>}
        </ol>
      </>}
      {p.kind === "ff" && (
        <label className="mopt"><input type="checkbox" checked={noff} onChange={(e) => setNoff(e.target.checked)} />
          <span>仍產生一筆合併提交<small>保留「這裡曾是分支」的痕跡，歷史比較好讀</small></span></label>
      )}
      {c.stash && <div className="mwarn">已追蹤的檔案有還沒提交的變更，要切換到 <b>{t}</b> 之前得先處理。<br />會先存入暫存區，合併完再自動取出。</div>}
      <div className="macts">
        {view !== "B" && <span className="kbd">Enter 確定　Esc 取消</span>}
        {c.ok ? <>
          <button className="btn" onClick={props.onClose}>取消</button>
          <button className="btn pri" disabled={props.busy} onClick={ok}>{c.ok}</button>
        </> : <button className="btn pri" onClick={props.onClose}>知道了</button>}
      </div>
    </>
  );

  if (view === "A") {
    return <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}><div className="mconfirm a">{body}</div></div>;
  }
  if (view === "C") return <div className="mconfirm c">{body}</div>;
  return <Popover anchor={props.anchor} onClose={props.onClose}>{body}</Popover>;
}

/** B：在放下的目標旁展開；上下都放不下就放右側。 */
function Popover({ anchor, onClose, children }: { anchor: DOMRect | null; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; place: "down" | "up" | "side"; arrow: number } | null>(null);
  useLayoutEffect(() => {
    const h = ref.current!.offsetHeight, w = ref.current!.offsetWidth;
    const r = anchor ?? new DOMRect(window.innerWidth / 2, 80, 0, 0);
    let left = Math.min(Math.max(10, r.left - 20), window.innerWidth - w - 10);
    let top = r.bottom + 10, place: "down" | "up" | "side" = "down";
    if (top + h > window.innerHeight - 10) { top = r.top - h - 10; place = "up"; }
    if (top < 10) { place = "side"; left = Math.min(r.right + 14, window.innerWidth - w - 10); top = Math.min(Math.max(10, r.top - 40), window.innerHeight - h - 10); }
    setPos({ top, left, place, arrow: place === "side" ? r.top + r.height / 2 - top - 5 : Math.max(16, r.left - left + 14) });
  }, [anchor]);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener("mousedown", away);
    return () => window.removeEventListener("mousedown", away);
  }, [onClose]);
  return (
    <div ref={ref} className={`mconfirm b ${pos?.place ?? ""}`}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? 0, ["--arrow" as string]: `${pos?.arrow ?? 20}px` }}>
      {children}
    </div>
  );
}
```

`React.ReactNode` 需要 `import type { ReactNode } from "react"` 並改用 `ReactNode`（照專案 `ui.tsx` 的寫法）。

- [ ] **Step 3: 樣式**（`src/styles/merge.css`；顏色全用 themes.css 的變數，四套主題都適用）

```css
/* 拖放合併：確認窗（A 中央對話框、B 就地展開、C 側邊面板）與拖曳中的提示。 */
.mconfirm { background: var(--panel); border: 1px solid var(--line); box-shadow: var(--shadow); display: flex; flex-direction: column; gap: 12px; color: var(--text); }
.mconfirm.a { width: 580px; max-width: calc(100% - 32px); border-radius: 14px; padding: 20px; animation: mpop .16s ease-out; }
.mconfirm.b { position: fixed; z-index: 60; width: 340px; border-radius: 12px; padding: 14px; gap: 10px; animation: mpop .14s ease-out; }
.mconfirm.b::before { content: ""; position: absolute; top: -6px; left: var(--arrow); width: 10px; height: 10px; background: var(--panel); border-left: 1px solid var(--line); border-top: 1px solid var(--line); transform: rotate(45deg); }
.mconfirm.b.up::before { top: auto; bottom: -6px; transform: rotate(225deg); }
.mconfirm.b.side::before { top: var(--arrow); left: -6px; transform: rotate(-45deg); }
.mconfirm.c { position: absolute; top: 0; right: 0; bottom: 0; width: 380px; z-index: 30; border-width: 0 0 0 1px; padding: 18px; gap: 14px; overflow: auto; animation: mslide .2s ease-out; }
.mconfirm.c .macts { margin-top: auto; }
.mconfirm h5 { margin: 0; font-size: 11px; letter-spacing: .06em; color: var(--muted); }
.mtitle { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 15px; font-weight: 700; }
.mconfirm.b .mtitle { font-size: 13.5px; }
.mchip { font-size: 11.5px; font-weight: 700; padding: 1px 8px; border-radius: 5px; }
.mmode { display: flex; gap: 2px; background: var(--bg); border-radius: 7px; padding: 2px; width: max-content; }
.mmode span { padding: 3px 10px; border-radius: 5px; font-size: 11.5px; color: var(--muted); }
.mmode .on { background: var(--panel2); color: var(--text); font-weight: 700; }
.mmode .off { opacity: .5; }
.mlead { line-height: 1.7; }
.mconfirm.b .mlead { font-size: 12.5px; }
.mdia { display: flex; align-items: center; justify-content: center; gap: 4px; background: var(--bg); border-radius: 8px; padding: 10px 6px; }
.mconfirm.b .mdia, .mconfirm.c .mdia { flex-direction: column; gap: 2px; }
.mconfirm.b .mdia .arrow, .mconfirm.c .mdia .arrow { transform: rotate(90deg); }
.mdia figure { margin: 0; text-align: center; }
.mdia figcaption { font-size: 11px; color: var(--muted); margin-bottom: 2px; }
.mdia .arrow { color: var(--muted); font-size: 18px; }
.msteps { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
.msteps li { display: flex; gap: 8px; align-items: flex-start; line-height: 1.5; }
.msteps li i { flex: none; width: 18px; height: 18px; border-radius: 50%; background: var(--panel2); border: 1px solid var(--line); font-style: normal; font-size: 10.5px; display: grid; place-items: center; color: var(--muted); margin-top: 1px; }
.msteps li.note { color: var(--muted); font-size: 12px; }
.msteps li.note i { border: 0; background: none; }
.mopt { display: flex; gap: 8px; align-items: flex-start; cursor: pointer; line-height: 1.5; }
.mopt input { margin-top: 3px; accent-color: var(--accent); }
.mopt small { display: block; color: var(--muted); }
.mwarn { border-radius: 8px; padding: 10px 12px; background: color-mix(in srgb, var(--conflict) 12%, transparent); color: var(--conflict); line-height: 1.6; }
.mwarn b { color: var(--text); }
.macts { display: flex; gap: 8px; justify-content: flex-end; align-items: center; }
.macts .kbd { margin-right: auto; color: var(--muted); font-size: 11px; }
.macts .btn { padding: 6px 14px; font-size: 12.5px; }

/* 拖曳中 */
body.branch-dragging, body.branch-dragging * { cursor: grabbing !important; user-select: none; }
body.branch-dragging [data-drop] { outline: 1px dashed color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 1px; }
.drop-hot { box-shadow: 0 0 0 2px var(--accent), 0 0 16px color-mix(in srgb, var(--accent) 45%, transparent) !important; }
.side .it.drop-hot { box-shadow: inset 0 0 0 2px var(--accent) !important; background: var(--sel); }
.drag-src { opacity: .4; }
.drag-ghost { position: fixed; z-index: 80; pointer-events: none; display: flex; flex-direction: column; gap: 6px; transform: translate(12px, 10px); }
.drag-ghost .tip { background: var(--panel); border: 1px solid var(--line); border-radius: 7px; padding: 5px 9px; font-size: 12px; color: var(--muted); box-shadow: var(--shadow); white-space: nowrap; }
.drag-ghost .tip b { color: var(--text); }

@keyframes mpop { from { opacity: 0; transform: scale(.96); } }
@keyframes mslide { from { opacity: 0; transform: translateX(40px); } }
```

- [ ] **Step 4: 型別檢查**

Run: `pnpm exec tsc --noEmit`
Expected: 無錯誤

- [ ] **Step 5: 截圖自查**（照 HANDOFF 的做法，用完刪掉不提交）

在 worktree 根目錄暫放 `harness.html`（`<div id="root"></div><script type="module" src="/harness.tsx"></script>`）與 `harness.tsx`：依網址 `#view=A&case=merge|ff|switch|dirty|included` 渲染 `<MergeConfirm>`，假 preview 分別為 `{kind:"merge",sourceOnly:2,targetOnly:1,needSwitch:false,dirty:false}`、`{kind:"ff",sourceOnly:1,targetOnly:0,needSwitch:true,dirty:false}`、`{...merge, needSwitch:true}`、`{...merge, needSwitch:true, dirty:true}`、`{kind:"included",sourceOnly:0,targetOnly:2,needSwitch:false,dirty:false}`；B 樣式的 anchor 用 `new DOMRect(400, 300, 80, 20)`；C 樣式包一層 `position:relative; height:100vh` 的容器。`harness.tsx` 開頭 import `./src/styles/themes.css`、`app.css`、`merge.css` 與兩種字重的思源。

```bash
npx vite --port 1430 &
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --hide-scrollbars --window-size=1280,760 --virtual-time-budget=3000 --screenshot=<scratchpad>/m-A-merge.png "http://localhost:1430/harness.html#view=A&case=merge"
```

每種樣式至少截 merge、ff、dirty 三張，用 Read 看圖：標籤不重疊、不超出框、B 不超出視窗。結束後 `kill %1`、`rm harness.html harness.tsx`。

- [ ] **Step 6: 提交**

```bash
git add src/components/MergeDiagram.tsx src/components/MergeConfirm.tsx src/styles/merge.css src/main.tsx
git commit -m "拖放合併：示意圖與三種確認窗

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: 拖曳與串接

**Files:**
- Create: `src/components/useBranchDrag.tsx`
- Modify: `src/components/CommitGraph.tsx`（`PillView` 的第一個標籤加 data 屬性）
- Modify: `src/components/Sidebar.tsx`（`item()` 加 data 屬性）
- Modify: `src/components/Detail.tsx`（`WipProps` 加 `note?: string`，顯示在 `opbanner`）
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `canDrop`、`MERGE_VIEWS`、`loadMergeView`、`saveMergeView`、`MergeView`（merge.ts）；`MergeConfirm`；`api.mergePreview`、`api.merge`、`AUTO_STASH_MSG`
- Produces: `useBranchDrag(opts: { canDrop: (s: string, t: string | null) => boolean; onDrop: (s: string, t: string, rect: DOMRect) => void }): ReactNode`（回傳拖曳中的游標提示，App 直接渲染）
- DOM 約定：可拖的元素有 `data-branch="<分支名>"`；可放的元素另有 `data-drop="<本機分支名>"`

- [ ] **Step 1: 拖曳 hook**（`src/components/useBranchDrag.tsx`）

```tsx
import { useEffect, useRef, useState, type ReactNode } from "react";

interface Opts {
  canDrop: (source: string, target: string | null) => boolean;
  onDrop: (source: string, target: string, rect: DOMRect) => void;
}

/**
 * 分支拖放：按住 [data-branch] 移動超過 5px 開始拖，放到 [data-drop] 上觸發 onDrop。
 * 用 pointer 事件而不是 HTML5 拖放，才能自訂游標旁的提示。回傳要渲染的提示。
 */
export function useBranchDrag(opts: Opts): ReactNode {
  const o = useRef(opts);
  o.current = opts;
  const [ghost, setGhost] = useState<{ x: number; y: number; source: string; target: string | null } | null>(null);

  useEffect(() => {
    let d: { source: string; el: HTMLElement; x: number; y: number; on: boolean; hot: HTMLElement | null } | null = null;
    const clear = () => document.querySelectorAll(".drop-hot").forEach((x) => x.classList.remove("drop-hot"));
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-branch]");
      if (el) d = { source: el.dataset.branch!, el, x: e.clientX, y: e.clientY, on: false, hot: null };
    };
    const move = (e: PointerEvent) => {
      if (!d) return;
      if (!d.on) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
        d.on = true;
        document.body.classList.add("branch-dragging");
        d.el.classList.add("drag-src");
      }
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-drop]") ?? null;
      const target = over?.dataset.drop ?? null;
      const ok = o.current.canDrop(d.source, target);
      clear();
      d.hot = ok ? over : null;
      d.hot?.classList.add("drop-hot");
      setGhost({ x: e.clientX, y: e.clientY, source: d.source, target: ok ? target : null });
    };
    const up = () => {
      if (!d) return;
      const x = d;
      d = null;
      if (!x.on) return;
      document.body.classList.remove("branch-dragging");
      x.el.classList.remove("drag-src");
      clear();
      setGhost(null);
      // 拖完放開時瀏覽器還會送一次 click，別讓它變成「點分支＝聚焦」
      window.addEventListener("click", (ev) => { ev.stopPropagation(); ev.preventDefault(); }, { capture: true, once: true });
      setTimeout(() => window.dispatchEvent(new Event("kumiko-drag-cleanup")), 0);
      if (x.hot) o.current.onDrop(x.source, x.hot.dataset.drop!, x.hot.getBoundingClientRect());
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, []);

  if (!ghost) return null;
  return (
    <div className="drag-ghost" style={{ left: ghost.x, top: ghost.y }}>
      <span className="mchip" style={{ color: "var(--text)", background: "var(--panel2)" }}>{ghost.source}</span>
      <div className="tip">{ghost.target ? <>放開：把 <b>{ghost.source}</b> 合併進 <b>{ghost.target}</b></> : "拖到要合併進去的本機分支上"}</div>
    </div>
  );
}
```

注意：`once` 的 click 攔截器若放開時沒有產生 click（例如放在別的視窗外），會留到下一次點擊才消失。為避免吃掉使用者下一次真正的點擊，把上面兩行換成：

```tsx
      const eat = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener("click", eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
```

（pointerup 之後的 click 在同一個事件迴圈內送出，`setTimeout 0` 之前就會被吃掉。）實作時直接用這個版本，不要 `kumiko-drag-cleanup` 那行。

- [ ] **Step 2: 標上可拖／可放**

`CommitGraph.tsx` 的 `PillView` 第一個 `<span className="pill" ...>` 加兩個屬性（標籤只有 tag 時不能拖）：

```tsx
      <span className="pill" style={style} title={p.name}
        data-branch={p.local ?? p.remote}
        data-drop={p.local}
```

`Sidebar.tsx` 的 `item()` 外層 div 加：

```tsx
      data-branch={r.kind === "tag" ? undefined : r.name}
      data-drop={r.kind === "local" ? r.name : undefined}
```

- [ ] **Step 3: 合併中提醒**（`Detail.tsx`）

`WipProps` 介面在 `onContinue: () => void;` 後加 `note?: string;`；`opbanner` 的文字後面（`<div className="acts">` 之前）加：

```tsx
          {p.note && <div className="opnote">{p.note}</div>}
```

`src/styles/app.css` 在 `.opbanner` 相關規則附近加：

```css
.opbanner .opnote { margin-top: 6px; font-size: 11.5px; opacity: .85; }
```

- [ ] **Step 4: App 串接**（`src/App.tsx`）

import 增加：

```tsx
import { api, AUTO_STASH_MSG, errText, MARKERS_ERR, type Commit, type DiffMode, type MergePreview, type Ref, type RepoInfo, type Refs, type Status } from "./api";
import { canDrop, MERGE_VIEWS, loadMergeView, saveMergeView, type MergeView } from "./merge";
import { MergeConfirm } from "./components/MergeConfirm";
import { useBranchDrag } from "./components/useBranchDrag";
```

狀態（放在 `conflictView` 那兩行之後）：

```tsx
  const [mergeView, setMergeViewState] = useState<MergeView>(loadMergeView);
  const setMergeView = (v: MergeView) => { setMergeViewState(v); saveMergeView(v); };
  const [merging, setMerging] = useState<{ source: string; target: string; preview: MergePreview; anchor: DOMRect } | null>(null);
```

動作（放在 `continueOp` 之後）：

```tsx
  // ---------- 拖放合併 ----------
  const autoStash = refs?.stashes.find((s) => s.message.includes(AUTO_STASH_MSG)) ?? null;
  const tipColor = (name: string) => {
    const r = refs?.refs.find((x) => x.kind !== "tag" && x.name === name);
    return r ? colorOf(r.hash) : "var(--muted)";
  };
  const dropBranch = (source: string, target: string, anchor: DOMRect) => {
    if (!repo || busy) return;
    api.mergePreview(repo.root, source, target)
      .then((preview) => setMerging({ source, target, preview, anchor }))
      .catch((e) => toast(errText(e), true));
  };
  const dragHint = useBranchDrag({ canDrop: (s, t) => !!refs && canDrop(s, t, refs), onDrop: dropBranch });
  const doMerge = (noff: boolean, stash: boolean) => {
    if (!repo || !merging) return;
    const { source, target, preview } = merging;
    setMerging(null);
    const ff = preview.kind === "ff" && !noff;
    run("merge", async () => {
      const o = await api.merge(repo.root, source, target, noff, stash);
      if (o.conflict) {
        toast(`合併 ${source} 時有衝突，解決後按「完成合併」${o.stashed ? "\n合併前的變更已存入暫存區，完成或中止後會問你要不要取出" : ""}`);
        const s = await api.status(repo.root);
        const first = s.entries.find((e) => e.conflicted);
        setSelected(WIP);
        if (first) openConflict(first.path);
      } else if (o.popFailed) {
        toast(`已${ff ? "快轉" : "合併"}，但取出暫存時有衝突，暫存還留在清單裡`, true);
      } else {
        toast(`已把 ${source} ${ff ? "快轉進" : "合併進"} ${target}`);
      }
    });
  };
  // 合併結束（完成或中止）後，提醒取出合併前自動存入的暫存
  const offerPop = () => {
    if (!repo) return;
    api.refs(repo.root).then((r) => {
      const s = r.stashes.find((x) => x.message.includes(AUTO_STASH_MSG));
      if (s) setDialog({
        kind: "confirm", title: "取出合併前存入的變更？", text: `${s.name}\n${s.message}`, ok: "取出",
        onOk: () => run("pop", () => api.stashPop(repo.root, s.name), "已取出"),
      });
    }).catch(() => {});
  };
```

把既有的 `abortOp` 與 `continueOp` 改成結束後呼叫 `offerPop`：

```tsx
  const abortOp = () => repo && status?.operation && setDialog({
    kind: "confirm", danger: true, ok: "中止",
    title: "中止這次操作？", text: "會回到開始之前的狀態，已經解決的衝突也會一起丟掉。",
    onOk: () => run("abort", () => api.abortOperation(repo.root), "已中止").then(() => { setDiffTarget(null); offerPop(); }),
  });
  const continueOp = () => repo && run("continue", () => api.continueOperation(repo.root), status?.operation === "merge" ? "合併完成" : "已繼續").then(offerPop);
```

注意：`useBranchDrag` 是 hook，必須在 `if (!repo) return ...` 這個提早 return **之前**呼叫（放在「拖放合併」區段即可，該區段在提早 return 之前）。`dropBranch` 透過 hook 內的 ref 每次取最新值，不需要 useCallback。

設定選單（`CONFLICT_VIEWS.map(...)` 那行之後）加：

```tsx
          { sep: true },
          { title: "拖放合併的確認方式" },
          ...MERGE_VIEWS.map((v) => ({ label: v.label, on: v.id === mergeView, onClick: () => setMergeView(v.id) })),
```

`WipDetail` 加 prop：

```tsx
              note={status.operation === "merge" && autoStash ? "合併前的變更存在暫存區，完成或中止合併後會問你要不要取出" : undefined}
```

渲染：C 樣式要蓋在提交圖區，放在 `<div className="center">` 裡面最後；A、B 放在 `{dialog && ...}` 之前。`.center` 需要 `position: relative`（若 app.css 裡沒有就在 merge.css 補 `.center { position: relative; }`）。

```tsx
          {merging && mergeView === "C" && (
            <MergeConfirm view="C" source={merging.source} target={merging.target} preview={merging.preview}
              head={refs?.headBranch ?? null} anchor={merging.anchor} sColor={tipColor(merging.source)} tColor={tipColor(merging.target)}
              busy={!!busy} onOk={doMerge} onClose={() => setMerging(null)} />
          )}
```

```tsx
      {merging && mergeView !== "C" && (
        <MergeConfirm view={mergeView} source={merging.source} target={merging.target} preview={merging.preview}
          head={refs?.headBranch ?? null} anchor={merging.anchor} sColor={tipColor(merging.source)} tColor={tipColor(merging.target)}
          busy={!!busy} onOk={doMerge} onClose={() => setMerging(null)} />
      )}
      {dragHint}
```

- [ ] **Step 5: 型別與測試**

Run: `pnpm exec tsc --noEmit && pnpm test && pnpm test:rust`
Expected: 全部通過

- [ ] **Step 6: 在真的 App 裡手動驗證**

user 自己的 Kumiko 佔著 1420 埠，不能另開。請 user 在**本 worktree** 執行（先關掉自己開的那份）：
`cd ~/Documents/labs/ai-projects/kumiko-drag-merge && pnpm tauri dev`，用一個試驗儲存庫（在 scratchpad 建：`diverged` 同樣的結構，再加一組會衝突的分支）照這張清單試：

1. 圖上標籤拖到側欄分支、側欄拖到圖上標籤，都會亮起並跳確認窗
2. 一般合併、快轉（含勾「仍產生一筆合併提交」）、已包含、要先切換
3. 有未提交變更＋要切換 → 存入暫存區並合併，完成後變更還在、暫存清單沒多東西
4. 合併衝突 → 自動開衝突編輯器、橫幅出現暫存提醒；按「完成合併」或「中止」後問要不要取出
5. 拖完放開後，被拖的標籤沒有被聚焦
6. 「設定」切 A／B／C 都正常；B 在畫面底部的分支上會往上或往旁邊展開
7. 四套主題下確認窗都看得清楚

請 user 截圖回報觀感。

- [ ] **Step 7: 提交**

```bash
git add src
git commit -m "拖放合併：拖曳、確認窗串接、設定與合併後取出暫存

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: 收尾

**Files:**
- Modify: `PLAN.md`（下一階段第 4 項標完成、目前進度加一行）
- Modify: `HANDOFF.md`（現況、測試數、拖放合併重點檔案）

- [ ] **Step 1:** user 確認觀感後更新 `PLAN.md`：第 4 項改為 `4. ~~拖放合併~~（10/28 完成；確認窗 A/B/C 可在「設定」切換，預設 A）；重定基底、互動式重定基底延後…`，「目前進度」加 `- 10/28 拖放合併：小樣 design/merge.html 三種確認窗全保留，預設 A 中央對話框`。
- [ ] **Step 2:** 更新 `HANDOFF.md` 的測試數與程式地圖（`src/merge.ts`、`MergeConfirm.tsx`、`MergeDiagram.tsx`、`useBranchDrag.tsx`、後端 `merge_preview`／`merge`）。
- [ ] **Step 3:** 提交後依 superpowers:finishing-a-development-branch 以 `--no-ff` 合回 main（合併前先問 user）。
