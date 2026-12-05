import { invoke } from "@tauri-apps/api/core";
import type { Group, OrgCommit } from "../organize";
import { verbatim } from "../i18n";

export interface RepoInfo { root: string; name: string }
export interface RepoSummary { exists: boolean; branch: string | null; changes: number; lastSubject: string | null; lastTime: number | null }

export interface Commit {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  avatar: string;
  time: number;
  subject: string;
  body: string;
}

export type RefKind = "local" | "remote" | "tag";
export interface Ref {
  name: string;
  kind: RefKind;
  remote: string | null;
  hash: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  gone: boolean;
  /** 遠端分支是該遠端的預設分支 */
  remoteHead: boolean;
}
export interface Stash { name: string; hash: string; message: string; time: number; base: string | null }
export interface StashFiles { base: string; tracked: FileChange[]; untracked: string[]; untrackedHash: string | null }
export interface IgnoreHit { matched: string[]; tracked: string[] }
export interface StashOutcome { conflict: boolean; backup: { work: string; index: string } | null }
export interface Refs {
  headBranch: string | null;
  headHash: string | null;
  refs: Ref[];
  remotes: string[];
  stashes: Stash[];
}

export interface StatusEntry {
  path: string;
  origPath: string | null;
  index: string;
  worktree: string;
  untracked: boolean;
  conflicted: boolean;
}
export interface Status {
  entries: StatusEntry[];
  ahead: number;
  behind: number;
  upstream: string | null;
  operation: string | null;
  /** 這次操作中已解決、可以取消解決的檔案 */
  resolved: string[];
  /** 整理提交停在衝突時的進度（第幾筆、共幾筆） */
  organize?: [number, number] | null;
}

export interface OrgLocked { sha: string; subject: string; reason: "pushed" | "base" | "merge" }
export interface OrgRange {
  branch: string; head: string; base: string | null; baseLabel: string;
  commits: OrgCommit[]; older: number; locked: OrgLocked[]; shared: [string, number][]; blocked: string | null;
}
export interface OrgResult { before: number; after: number; emptied: number; stopped: boolean; stashKept: boolean }

export interface BranchStatus { name: string; kind: RefKind; merged: boolean; unique: number; time: number }
export interface BranchDeletion { name: string; force: boolean }
export interface BranchDeleteOutcome { name: string; error: string | null }
export interface Worktree { path: string; branch: string | null; head: string; isMain: boolean; prunable: boolean; dirty: number }
export interface WorktreeAdd { path: string; mode: "existing" | "new" | "remote"; branch: string; start: string | null }
export interface WorktreeChanges { count: number; files: string[]; operation: string | null }
export type DirState = "missing" | "empty" | "occupied";

export interface FileChange { status: string; path: string; origPath: string | null }
export interface Diff { text: string; binary: boolean; truncated: boolean }

/** 改過某個檔案的一個提交；path 是這個提交裡的檔名，origPath 是改名前的檔名 */
export interface HistoryEntry { commit: Commit; path: string; origPath: string | null; adds: number | null; dels: number | null }
export interface FileHistory { entries: HistoryEntry[]; more: boolean }
export interface BlameCommit {
  hash: string; author: string; email: string; avatar: string; time: number; summary: string;
  prevHash: string | null; prevPath: string | null; uncommitted: boolean;
}
export interface Blame { lines: { text: string; c: number }[]; commits: BlameCommit[] }
export interface ConflictFile { text: string | null; binary: boolean; ours: boolean; theirs: boolean }
export interface MergePreview {
  kind: "merge" | "ff" | "included";
  sourceOnly: number;
  targetOnly: number;
  needSwitch: boolean;
  dirty: boolean;
}
export interface MergeOutcome { conflict: boolean; stashed: boolean; popFailed: boolean }
export interface CommitLine { sha: string; subject: string; pushed: boolean }
export interface ActionPreview {
  branch: string | null;
  operation: string | null;
  isHead: boolean;
  inHead: boolean;
  isMerge: boolean;
  subject: string;
  dirtyFiles: string[];
  /** 未追蹤、但目標提交裡有同名檔案：完全丟棄時會被蓋掉 */
  replacedFiles: string[];
  leave: CommitLine[];
  join: CommitLine[];
}
export type ActionOutcome = MergeOutcome;
/** 遠端那一步的結果；error 為 null 表示成功 */
export interface RemoteStep { remote: string; error: string | null }
export interface RenameResult { remote: string | null; pushError: string | null; deleteError: string | null }
export interface RemoteLine { sha: string; subject: string; author: string; when: number }
export interface Rejection { branch: string; upstream: string; remoteOnly: RemoteLine[]; lease: string }
export interface UndoDetail {
  branch: string | null; from: string | null; to: string | null; subject: string | null;
  source: string | null; remote: string | null; sha: string | null; files: string[];
  /** 暫存在清單裡的位置 */
  index?: number | null;
}
export interface UndoStep { id: string; kind: string; time: number; external: boolean; undone: boolean; detail: UndoDetail; message: string | null }
export interface UndoCheck { blocked: string | null; pushed: boolean; canRevert: boolean; step: UndoStep | null }
export type DiffMode = "commit" | "staged" | "unstaged" | "untracked";
export type CheckState = "ok" | "bad" | "run" | "skip";
export type MergeWay = "merge" | "squash" | "rebase" | "semilinear";
export type ReviewKind = "approve" | "request-changes" | "comment";
export interface Person { login: string; avatar: string }
export interface GhRepo { host: string; owner: string; name: string; defaultBranch: string; mergeWays: MergeWay[]; autoMerge: boolean; viewer: string }
export interface GhAccount { login: string; avatar: string; source: "kumiko" | "gh"; invalid: boolean; ghGone: boolean }
export interface GhState { active: string | null; accounts: GhAccount[]; ghLogins: string[] }
export interface RemoteRepo {
  service: "github" | "ado"; key: string; owner: string; name: string; project: string | null;
  group: "mine" | "org" | "collab" | "ado"; private: boolean; description: string | null; language: string | null;
  pushedAt: string | null; cloneUrl: string; localPath: string | null;
}
export interface RemoteList { repos: RemoteRepo[]; errors: { org: string; code: string }[]; login: string | null }
export interface DirInfo { exists: boolean; isRepo: boolean; files: number }
export interface InitOpts { path: string; name: string; branch: string; gitignore: string | null; readme: boolean; commitExisting: boolean }
export interface CloneProgress { job: string; phase: "receiving" | "resolving"; percent: number }
export interface UpdateProgress { done: number; total: number | null }
export interface LoginCode { flow: string; userCode: string; verificationUri: string; expiresIn: number }

export interface AdoRepo {
  org: string; project: string; name: string; repoId: string; projectId: string; defaultBranch: string;
  /** 自己的 id */
  viewer: string; viewerName: string; webUrl: string; expires: string | null;
}
export type ForgeResult =
  | { kind: "ok"; repo: GhRepo }
  | { kind: "notGithub" }
  | { kind: "missing" }
  | { kind: "auth"; host: string }
  | { kind: "ghNoAccount" }
  | { kind: "ghAuth"; login: string }
  | { kind: "ado"; repo: AdoRepo }
  | { kind: "adoNoAccount"; org: string }
  | { kind: "adoAuth"; org: string };
export interface AdoVote { person: Person; id: string; vote: number; required: boolean }
export interface AdoPolicy {
  name: string;
  kind: "reviewers" | "build" | "other";
  state: "ok" | "run" | "bad" | "na";
  blocking: boolean;
  url: string | null;
}
export interface AdoPrInfo {
  votes: AdoVote[]; myVote: number; policies: AdoPolicy[]; mergeWays: MergeWay[]; conflicts: boolean; sourceCommit: string;
}
export interface ThreadComment { id: number; author: Person; body: string; at: string }
export interface PrThread {
  id: number;
  status: "active" | "resolved" | string;
  system: boolean;
  path: string | null;
  side: "new" | "old" | null;
  start: number | null;
  end: number | null;
  comments: ThreadComment[];
}
export interface PersonHit { id: string; name: string; email: string }
export interface PrSummary {
  number: number; title: string; url: string; isDraft: boolean; updatedAt: string; author: Person;
  head: string; base: string;
  /** 來自分叉：head 分支不在這個儲存庫 */
  crossRepo: boolean;
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  requested: string[];
  mergeable: string;
  /** GitHub 的 mergeStateStatus */
  mergeState: string;
  autoMerge: boolean; viewerIsAuthor: boolean; checks: CheckState[];
  /** Azure DevOps 專屬資料；GitHub 沒有這個欄位 */
  ado?: AdoPrInfo;
}
export interface PrComment { author: Person; body: string; at: string; path: string | null; line: number | null }
export interface PrReview { author: Person; state: string; body: string; at: string; comments: PrComment[] }
export interface PrCommit { oid: string; headline: string; author: Person }
export interface PrCheck { name: string; state: CheckState; startedAt: string | null; completedAt: string | null; url: string | null; runId: number | null }
export interface PrDetail { body: string; createdAt: string; comments: PrComment[]; reviews: PrReview[]; commits: PrCommit[]; checks: PrCheck[]; threads: PrThread[] }
export interface PrFile { path: string; status: string; additions: number; deletions: number; patch: string | null }
export interface LocalCommit { hash: string; subject: string }

/** Azure DevOps 帳號（不含權杖）；missing＝鑰匙圈裡找不到權杖 */
export interface Account {
  service: string; org: string; id: string; name: string; email: string; expires: string | null; missing: boolean;
}

/** 檢查到的新版（app_update.rs） */
export interface UpdateInfo { current: string; version: string; notes: string | null }

export const api = {
  gitCheck: () => invoke<boolean>("git_check"),
  platformInfo: () => invoke<{ os: string; arch: string }>("platform_info"),
  updateCheck: () => invoke<UpdateInfo | null>("update_check"),
  updateInstall: () => invoke<void>("update_install"),
  openRepo: (path: string) => invoke<RepoInfo>("open_repo", { path }),
  repoSummary: (root: string) => invoke<RepoSummary>("repo_summary", { root }),
  log: (repo: string, limit: number, hidden: string[] = []) => invoke<Commit[]>("log", { repo, limit, hidden }),
  commitCount: (repo: string, hidden: string[] = []) => invoke<number | null>("commit_count", { repo, hidden }),
  refs: (repo: string) => invoke<Refs>("refs", { repo }),
  status: (repo: string) => invoke<Status>("status", { repo }),
  commitFiles: (repo: string, hash: string) => invoke<FileChange[]>("commit_files", { repo, hash }),
  diff: (repo: string, mode: DiffMode, path: string, origPath: string | null, hash?: string, ignoreWs = false) =>
    invoke<Diff>("diff", { repo, mode, path, origPath, hash: hash ?? null, ignoreWs }),
  fileHistory: (repo: string, path: string, rev: string | null, limit: number) =>
    invoke<FileHistory>("file_history", { repo, path, rev, limit }),
  blame: (repo: string, path: string, rev: string | null) => invoke<Blame>("blame", { repo, path, rev }),
  commitInfo: (repo: string, hash: string) => invoke<Commit>("commit_info", { repo, hash }),
  stage: (repo: string, paths: string[]) => invoke<void>("stage", { repo, paths }),
  unstage: (repo: string, paths: string[]) => invoke<void>("unstage", { repo, paths }),
  discard: (repo: string, tracked: string[], untracked: string[]) => invoke<void>("discard", { repo, tracked, untracked }),
  intentToAdd: (repo: string, paths: string[]) => invoke<void>("intent_to_add", { repo, paths }),
  applyPatch: (repo: string, patch: string, cached: boolean, reverse: boolean) =>
    invoke<void>("apply_patch", { repo, patch, cached, reverse }),
  commit: (repo: string, message: string, amend: boolean, allowMarkers = false) =>
    invoke<void>("commit", { repo, message, amend, allowMarkers }),
  checkout: (repo: string, branch: string) => invoke<void>("checkout", { repo, branch }),
  checkoutRemote: (repo: string, remoteBranch: string) => invoke<void>("checkout_remote", { repo, remoteBranch }),
  createBranch: (repo: string, name: string, start: string | null, checkout: boolean) =>
    invoke<void>("create_branch", { repo, name, start, checkout }),
  deleteBranch: (repo: string, name: string, force: boolean) => invoke<void>("delete_branch", { repo, name, force }),
  checkRefName: (repo: string, kind: "tag" | "branch", name: string) => invoke<string | null>("check_ref_name", { repo, kind, name }),
  remoteTags: (repo: string) => invoke<string[] | null>("remote_tags", { repo }),
  createTag: (repo: string, name: string, target: string, message: string | null, push: boolean) =>
    invoke<RemoteStep | null>("create_tag", { repo, name, target, message, push }),
  pushTag: (repo: string, name: string) => invoke<string>("push_tag", { repo, name }),
  deleteTag: (repo: string, name: string, remote: boolean) => invoke<RemoteStep | null>("delete_tag", { repo, name, remote }),
  renameBranch: (repo: string, old: string, newName: string, remote: boolean) =>
    invoke<RenameResult>("rename_branch", { repo, old, new: newName, remote }),
  setUpstream: (repo: string, branch: string, upstream: string | null) => invoke<void>("set_upstream", { repo, branch, upstream }),
  branchStatus: (repo: string) => invoke<BranchStatus[]>("branch_status", { repo }),
  deleteBranches: (repo: string, items: BranchDeletion[]) => invoke<BranchDeleteOutcome[]>("delete_branches", { repo, items }),
  worktreeList: (repo: string) => invoke<Worktree[]>("worktree_list", { repo }),
  worktreeAdd: (repo: string, a: WorktreeAdd) => invoke<void>("worktree_add", { repo, a }),
  worktreeRemove: (repo: string, path: string, force: boolean) => invoke<void>("worktree_remove", { repo, path, force }),
  worktreeChanges: (path: string) => invoke<WorktreeChanges>("worktree_changes", { path }),
  dirState: (path: string) => invoke<DirState>("dir_state", { path }),
  deleteRemoteBranch: (repo: string, remote: string, branch: string) =>
    invoke<void>("delete_remote_branch", { repo, remote, branch }),
  fetch: (repo: string) => invoke<void>("fetch", { repo }),
  pull: (repo: string) => invoke<void>("pull", { repo }),
  push: (repo: string) => invoke<string>("push", { repo }),
  stashPush: (repo: string, message: string | null) => invoke<void>("stash_push", { repo, message }),
  stashPop: (repo: string, name: string | null) => invoke<void>("stash_pop", { repo, name }),
  stashFiles: (repo: string, sha: string) => invoke<StashFiles>("stash_files", { repo, sha }),
  /** keep＝套用但保留；否則取出 */
  stashApply: (repo: string, sha: string, keep: boolean) => invoke<StashOutcome>("stash_apply", { repo, sha, keep }),
  stashAbandon: (repo: string, backup: { work: string; index: string }) => invoke<void>("stash_abandon", { repo, backup }),
  stashDrop: (repo: string, sha: string) => invoke<void>("stash_drop", { repo, sha }),
  stashRename: (repo: string, sha: string, message: string) => invoke<void>("stash_rename", { repo, sha, message }),
  stashBranch: (repo: string, sha: string, branch: string) => invoke<void>("stash_branch", { repo, sha, branch }),
  autoFetch: (repo: string) => invoke<void>("auto_fetch", { repo }),
  openFile: (repo: string, path: string) => invoke<void>("open_file", { repo, path }),
  revealFile: (repo: string, path: string) => invoke<void>("reveal_file", { repo, path }),
  ignorePreview: (repo: string, patterns: string[]) => invoke<IgnoreHit[]>("ignore_preview", { repo, patterns }),
  ignoreAdd: (repo: string, pattern: string, untrack: boolean) => invoke<void>("ignore_add", { repo, pattern, untrack }),
  conflictFile: (repo: string, path: string) => invoke<ConflictFile>("conflict_file", { repo, path }),
  resolveConflict: (repo: string, path: string, content: string) => invoke<void>("resolve_conflict", { repo, path, content }),
  resolveSide: (repo: string, path: string, side: "ours" | "theirs") => invoke<void>("resolve_side", { repo, path, side }),
  unresolve: (repo: string, paths: string[]) => invoke<void>("unresolve", { repo, paths }),
  organizeRange: (repo: string) => invoke<OrgRange>("organize_range", { repo }),
  organizeCount: (repo: string) => invoke<number>("organize_count", { repo }),
  organizeCommits: (repo: string, head: string, base: string | null, groups: Group[]) => invoke<OrgResult>("organize_commits", { repo, head, base, groups }),
  abortOperation: (repo: string) => invoke<void>("abort_operation", { repo }),
  continueOperation: (repo: string) => invoke<void>("continue_operation", { repo }),
  mergePreview: (repo: string, source: string, target: string) => invoke<MergePreview>("merge_preview", { repo, source, target }),
  merge: (repo: string, source: string, target: string, noFf: boolean, stash: boolean, message: string | null = null) =>
    invoke<MergeOutcome>("merge", { repo, source, target, noFf, stash, message }),
  actionPreview: (repo: string, sha: string) => invoke<ActionPreview>("action_preview", { repo, sha }),
  cherryPick: (repo: string, sha: string, stash: boolean) => invoke<ActionOutcome>("cherry_pick", { repo, sha, stash }),
  revertCommit: (repo: string, sha: string, stash: boolean) => invoke<ActionOutcome>("revert_commit", { repo, sha, stash }),
  resetTo: (repo: string, sha: string, hard: boolean) => invoke<ActionOutcome>("reset_to", { repo, sha, hard }),
  pushRejection: (repo: string) => invoke<Rejection | null>("push_rejection", { repo }),
  forcePush: (repo: string, lease: string) => invoke<void>("force_push", { repo, lease }),
  accountsList: () => invoke<Account[]>("accounts_list"),
  accountConnect: (org: string, token: string, expires: string | null) => invoke<Account>("account_connect", { org, token, expires }),
  accountRemove: (org: string) => invoke<void>("account_remove", { org }),
  originIsGithub: (repo: string) => invoke<boolean>("origin_is_github", { repo }),
  forgeRepo: (repo: string) => invoke<ForgeResult>("forge_repo", { repo }),
  prList: (repo: string) => invoke<PrSummary[]>("pr_list", { repo }),
  prDetail: (repo: string, number: number) => invoke<PrDetail>("pr_detail", { repo, number }),
  prFiles: (repo: string, number: number) => invoke<PrFile[]>("pr_files", { repo, number }),
  prTemplate: (repo: string) => invoke<string | null>("pr_template", { repo }),
  prCommitsLocal: (repo: string, base: string, head: string) => invoke<LocalCommit[]>("pr_commits_local", { repo, base, head }),
  prCreate: (repo: string, head: string, base: string, title: string, body: string, draft: boolean, push: boolean, reviewers: string[]) =>
    invoke<number>("pr_create", { repo, head, base, title, body, draft, push, reviewers }),
  prMerge: (repo: string, number: number, way: MergeWay, auto: boolean, expectHead?: string) =>
    invoke<void>("pr_merge", { repo, number, way, auto, expectHead: expectHead ?? null }),
  prDisableAuto: (repo: string, number: number) => invoke<void>("pr_disable_auto", { repo, number }),
  prReview: (repo: string, number: number, kind: ReviewKind, body: string) => invoke<void>("pr_review", { repo, number, kind, body }),
  prComment: (repo: string, number: number, body: string) => invoke<void>("pr_comment", { repo, number, body }),
  prReady: (repo: string, number: number) => invoke<void>("pr_ready", { repo, number }),
  prUpdateBranch: (repo: string, number: number) => invoke<void>("pr_update_branch", { repo, number }),
  prRerunFailed: (repo: string, runIds: number[]) => invoke<void>("pr_rerun_failed", { repo, runIds }),
  prVote: (repo: string, number: number, vote: number) => invoke<void>("pr_vote", { repo, number, vote }),
  prThreadReply: (repo: string, number: number, thread: number, body: string) =>
    invoke<void>("pr_thread_reply", { repo, number, thread, body }),
  prThreadStatus: (repo: string, number: number, thread: number, resolved: boolean) =>
    invoke<void>("pr_thread_status", { repo, number, thread, resolved }),
  prLineComment: (repo: string, number: number, path: string, side: "new" | "old", start: number, end: number, body: string) =>
    invoke<void>("pr_line_comment", { repo, number, path, side, start, end, body }),
  prSearchPeople: (repo: string, query: string) => invoke<PersonHit[]>("pr_search_people", { repo, query }),
  ghAccounts: () => invoke<GhState>("gh_accounts"),
  ghLoginStart: () => invoke<LoginCode>("gh_login_start"),
  ghLoginWait: (flow: string) => invoke<GhAccount>("gh_login_wait", { flow }),
  ghLoginCancel: (flow: string) => invoke<void>("gh_login_cancel", { flow }),
  ghAdopt: (login: string) => invoke<GhAccount>("gh_adopt", { login }),
  ghAccountUse: (login: string) => invoke<void>("gh_account_use", { login }),
  ghAccountRemove: (login: string) => invoke<void>("gh_account_remove", { login }),
  adoAvatar: (url: string) => invoke<string>("ado_avatar", { url }),
  remoteRepos: (service: "github" | "ado", candidates: string[], cloneRoot: string) =>
    invoke<RemoteList>("remote_repos", { service, candidates, cloneRoot }),
  cloneRepo: (job: string, url: string, dest: string) => invoke<string>("clone_repo", { job, url, dest }),
  cloneCancel: (job: string) => invoke<void>("clone_cancel", { job }),
  newRepoDir: (path: string) => invoke<DirInfo>("new_repo_dir", { path }),
  gitignoreTemplates: () => invoke<string[]>("gitignore_templates"),
  newRepoInit: (opts: InitOpts) => invoke<{ path: string; committed: boolean }>("new_repo_init", { opts }),
  newRepoPublish: (repo: string, url: string, branch: string) => invoke<void>("new_repo_publish", { repo, url, branch }),
  ghNewRepoOwners: () => invoke<{ login: string; owners: string[] }>("gh_new_repo_owners"),
  ghRepoNameFree: (owner: string, name: string) => invoke<boolean>("gh_repo_name_free", { owner, name }),
  ghCreateRepo: (owner: string, name: string, priv: boolean, description: string) =>
    invoke<string>("gh_create_repo", { owner, name, private: priv, description }),
  prCheckout: (repo: string, number: number) => invoke<void>("pr_checkout", { repo, number }),
  undoHistory: (repo: string) => invoke<UndoStep[]>("undo_history", { repo }),
  undoCheck: (repo: string) => invoke<UndoCheck>("undo_check", { repo }),
  /** expect 是畫面上以為的下一步；對不上（連按、或中間又有新操作）就不做 */
  undo: (repo: string, way: "local" | "revert", expect?: string) => invoke<UndoStep>("undo", { repo, way, expect: expect ?? null }),
  redo: (repo: string, expect?: string) => invoke<UndoStep>("redo", { repo, expect: expect ?? null }),
};

/** 後端 MARKERS_ERR（中英兩種）：暫存內容還有衝突標記，提交被擋下 */
export const isMarkersErr = (s: string) => s.startsWith(verbatim("暫存的檔案裡還有衝突標記")) || s.startsWith("Staged files still contain conflict markers");
/** 後端 AUTO_STASH_MSG：拖放合併前自動存入的暫存訊息 */
export const AUTO_STASH_MSG = verbatim("Kumiko：拖放合併前自動存入");

export const errText =(e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));
