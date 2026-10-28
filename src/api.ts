import { invoke } from "@tauri-apps/api/core";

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
}
export interface Stash { name: string; hash: string; message: string; time: number }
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
}

export interface FileChange { status: string; path: string; origPath: string | null }
export interface Diff { text: string; binary: boolean; truncated: boolean }
export interface ConflictFile { text: string | null; binary: boolean; ours: boolean; theirs: boolean }
export interface MergePreview {
  kind: "merge" | "ff" | "included";
  sourceOnly: number;
  targetOnly: number;
  needSwitch: boolean;
  dirty: boolean;
}
export interface MergeOutcome { conflict: boolean; stashed: boolean; popFailed: boolean }
export type DiffMode = "commit" | "staged" | "unstaged" | "untracked";

export const api = {
  openRepo: (path: string) => invoke<RepoInfo>("open_repo", { path }),
  repoSummary: (root: string) => invoke<RepoSummary>("repo_summary", { root }),
  log: (repo: string, limit: number) => invoke<Commit[]>("log", { repo, limit }),
  refs: (repo: string) => invoke<Refs>("refs", { repo }),
  status: (repo: string) => invoke<Status>("status", { repo }),
  commitFiles: (repo: string, hash: string) => invoke<FileChange[]>("commit_files", { repo, hash }),
  diff: (repo: string, mode: DiffMode, path: string, origPath: string | null, hash?: string) =>
    invoke<Diff>("diff", { repo, mode, path, origPath, hash: hash ?? null }),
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
  deleteRemoteBranch: (repo: string, remote: string, branch: string) =>
    invoke<void>("delete_remote_branch", { repo, remote, branch }),
  fetch: (repo: string) => invoke<void>("fetch", { repo }),
  pull: (repo: string) => invoke<void>("pull", { repo }),
  push: (repo: string) => invoke<string>("push", { repo }),
  stashPush: (repo: string, message: string | null) => invoke<void>("stash_push", { repo, message }),
  stashPop: (repo: string, name: string | null) => invoke<void>("stash_pop", { repo, name }),
  conflictFile: (repo: string, path: string) => invoke<ConflictFile>("conflict_file", { repo, path }),
  resolveConflict: (repo: string, path: string, content: string) => invoke<void>("resolve_conflict", { repo, path, content }),
  resolveSide: (repo: string, path: string, side: "ours" | "theirs") => invoke<void>("resolve_side", { repo, path, side }),
  unresolve: (repo: string, paths: string[]) => invoke<void>("unresolve", { repo, paths }),
  abortOperation: (repo: string) => invoke<void>("abort_operation", { repo }),
  continueOperation: (repo: string) => invoke<void>("continue_operation", { repo }),
  mergePreview: (repo: string, source: string, target: string) => invoke<MergePreview>("merge_preview", { repo, source, target }),
  merge: (repo: string, source: string, target: string, noFf: boolean, stash: boolean) =>
    invoke<MergeOutcome>("merge", { repo, source, target, noFf, stash }),
};

/** 後端 MARKERS_ERR：暫存內容還有衝突標記，提交被擋下 */
export const MARKERS_ERR = "暫存的檔案裡還有衝突標記";
/** 後端 AUTO_STASH_MSG：拖放合併前自動存入的暫存訊息 */
export const AUTO_STASH_MSG = "Kumiko：拖放合併前自動存入";

export const errText =(e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));
