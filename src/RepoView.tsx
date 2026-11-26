import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, errText, isMarkersErr, type GhState, type Commit, type DiffMode, type FileChange, type MergePreview, type ActionPreview, type Rejection, type Ref, type RepoInfo, type Refs, type Status, type Stash, type PrSummary, type UndoStep } from "./api";
import { focusBranch, layoutGraph } from "./graph";
import { relTime, type GraphTheme } from "./themes";
import { CommitGraph, type GraphCols, type GraphRowData, type Pill } from "./components/CommitGraph";
import { CommitDetail, WipDetail, type TreeMode, type WipFile } from "./components/Detail";
import { DiffView, type FileTab, type FileTabsProps, type LineOp } from "./components/DiffView";
import { useFileHistory } from "./components/FileHistory";
import { useBlame } from "./components/Blame";
import type { BlameView, HistoryView } from "./history";
import { stashLabel, withStashes, type StashView } from "./stash";
import { fullPath, ignoreRules, type FileMenuView } from "./fileMenu";
import { fetchDue, fetchProblem, fetchSub, type FetchInterval, type FetchState } from "./autoFetch";
import { StashDetail, StashInline, type StashFile } from "./components/StashPanel";
import { IgnoreCard, IgnoreDialog } from "./components/IgnorePanel";
import { ConflictEditor } from "./components/ConflictEditor";
import type { ConflictView } from "./conflict";
import { lostOnAbort, wipFiles } from "./wip";
import { firstParents, type OrganizeView } from "./organize";
import { useOrganize } from "./components/Organize";
import { canDrop, type MergeView } from "./merge";
import { MergeConfirm } from "./components/MergeConfirm";
import { ActionConfirm } from "./components/ActionConfirm";
import { PushRejected } from "./components/PushRejected";
import { PublishRepo } from "./components/PublishRepo";
import { ACTION_STASH_MSG, autoStashOf, isPushRejected, menuState, type ActionKind, type ResetMode } from "./commitActions";
import { useBranchDrag } from "./components/useBranchDrag";
import { Sidebar } from "./components/Sidebar";
import { baseTip as baseTipOf, groupPills, searchCommits } from "./refs";
import { loadHidden, saveHidden, toggleHidden, visibleRefs } from "./hidden";
import { Dialog, Menu, Resizer, type DialogSpec, type MenuItem } from "./components/ui";
import { TabFrame } from "./components/RepoTabs";
import { checkoutToast, prByBranch, prNum, type PrView } from "./pr";
import { adoErrText } from "./accounts";
import { chipAccount, netToast } from "./remoteRepos";
import { AccountChip } from "./components/AccountChip";
import type { SectionId } from "./settings";
import { connected, usePullRequests } from "./usePullRequests";
import { PrList, PrRows } from "./components/PrList";
import { PrDetail } from "./components/PrDetail";
import { PrFrame } from "./components/PrFrame";
import { PrCreate } from "./components/PrCreate";
import { isMac, type TabView } from "./tabs";
import { IcBranch, IcFetch, IcGlobe, IcHistory, IcPalette, IcPop, IcOrganize, IcPull, IcPush, IcRedo, IcSearch, IcStash, IcUndo } from "./components/icons";
import { afterPick, backRange, isTypingTarget, remoteConfirm, stepPlain, type UndoView } from "./undo";
import { UndoHistory } from "./components/UndoHistory";
import { useBranchOps } from "./components/useBranchOps";
import { BackConfirm, PushedChoice } from "./components/UndoDialogs";
import type { ToastAction } from "./components/ui";
import { useRefEdit } from "./components/RefEdit";
import type { RefEditView } from "./refEdit";
import { countText, hasMore, nextLimit, PAGE, searchHint, wantMore } from "./loadMore";
import { loadRecent, paletteResults, parseQuery, pushRecent, saveRecent, type PalHit, type PalItem } from "./palette";
import { matchShortcut, SHORTCUTS } from "./shortcuts";
import { PaletteList, ShortcutSheet } from "./components/Palette";
import { loadLang, tr } from "./i18n";
import { LANG_ORDER, langLabel, localeShort, switchLang, sysLang } from "./lang";
import { UpdatePill } from "./components/Update";

const WIP = "WIP";

/** status：檔案在提交或暫存區的狀態字母（A 新增、D 刪除…），決定能不能看歷史與追溯 */
interface DiffTarget { key: string; mode: DiffMode; path: string; origPath: string | null; hash?: string; label: string; ops?: "unstaged" | "staged" | "untracked"; status?: string }

/** 檔案歷史或逐行追溯；rev 是起點（null＝HEAD／工作目錄） */
interface FileView { kind: "history" | "blame"; path: string; rev: string | null }

const commitTarget = (f: { path: string; origPath: string | null; status?: string }, hash: string): DiffTarget =>
  ({ key: f.path, path: f.path, origPath: f.origPath, mode: "commit", hash, label: hash.slice(0, 7), status: f.status });
const wipTarget = (f: WipFile): DiffTarget => ({
  key: f.key, path: f.path, origPath: f.origPath ?? null,
  mode: f.kind === "staged" ? "staged" : f.untracked ? "untracked" : "unstaged",
  label: f.kind === "staged" ? tr("已暫存") : f.untracked ? tr("新檔案") : tr("未暫存"),
  ops: f.kind === "staged" ? "staged" : f.untracked ? "untracked" : "unstaged",
  status: f.untracked ? "A" : f.status,
});
/** 這個檔案能不能看歷史／追溯，不能的話原因 */
function fileLimits(t: DiffTarget): Partial<Record<FileTab, string>> {
  const wip = t.mode !== "commit";
  return {
    history: wip && t.status === "A" ? tr("這個檔案還沒有提交過") : undefined,
    blame: !wip && t.status === "D" ? tr("這個提交把檔案刪掉了") : undefined,
  };
}
/** 從這個差異切到歷史或追溯時的起點：提交裡刪掉的檔案從父提交往回找 */
function fileViewOf(t: DiffTarget, kind: FileView["kind"]): FileView {
  if (t.mode !== "commit") return { kind, path: t.path, rev: null };
  return { kind, path: t.path, rev: kind === "history" && t.status === "D" ? `${t.hash}^` : t.hash! };
}

export type Panes = { side: number; detail: number };

/** 分頁上要顯示的名稱、分支、有沒有未提交變更 */
export interface TabMeta { name: string; branch: string | null; wip: boolean }

export interface RepoViewProps {
  root: string;
  T: GraphTheme;
  panes: Panes; setPanes: (p: Panes) => void;
  cols: GraphCols; setCols: (c: GraphCols) => void;
  conflictView: ConflictView; mergeView: MergeView; refEditView: RefEditView; prView: PrView; undoView: UndoView;
  historyView: HistoryView; blameView: BlameView; stashView: StashView; fileMenuView: FileMenuView; organizeView: OrganizeView; fetchInterval: FetchInterval;
  treeMode: TreeMode; setTreeMode: (m: TreeMode) => void;
  toast: (text: string, err?: boolean, action?: ToastAction) => void;
  /** 工具列「儲存庫」區塊的選單 */
  repoMenu: MenuItem[];
  /** 工具列「設定」按鈕：打開設定頁；section 指定捲到哪一區 */
  onSettings: (section?: SectionId) => void;
  /** 是不是目前分頁 */
  active: boolean;
  tabView: TabView;
  /** 分頁元件；A 版由外殼畫在上方，這裡收到 null */
  tabs: ReactNode;
  /** 分頁上要顯示的名稱、分支、有沒有未提交變更 */
  onMeta: (m: TabMeta) => void;
  /** 關掉這個分頁 */
  onClose: () => void;
  /** 開（或切到）某個路徑的分頁／關掉開著某個路徑的分頁；工作樹用 */
  onOpenPath: (path: string) => Promise<boolean>;
  onCloseRoot: (path: string) => void;
  /** GitHub 帳號狀態與重讀；兩個以上帳號時工具列顯示目前帳號 */
  gh: GhState | null; reloadGh: () => void | Promise<void>;
}

const NO_REFS: Refs = { headBranch: null, headHash: null, refs: [], remotes: [], stashes: [] };

/** 一個分頁裡的儲存庫：提交圖、側欄、詳細資料、差異檢視、衝突編輯器、合併確認窗 */
export function RepoView({ root, T, panes, setPanes, cols, setCols, conflictView, mergeView, refEditView, historyView, blameView, stashView, fileMenuView, organizeView, fetchInterval, prView, undoView, treeMode, setTreeMode, toast, repoMenu, onSettings, active, tabView, tabs, onMeta, onClose, onOpenPath, onCloseRoot, gh, reloadGh }: RepoViewProps) {
  const [repo, setRepo] = useState<RepoInfo | null>(null);
  const [commits, setCommits] = useState<Commit[]>([]);
  const [refs, setRefs] = useState<Refs | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [focusTip, setFocusTip] = useState<string | null>(null);
  // 側欄眼睛關掉的分支（完整參照名稱），不畫在提交圖上；讀取用 ref，輪詢時拿到最新的
  const [hidden, setHidden] = useState(() => loadHidden(root));
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const hid = () => [...hiddenRef.current].sort();
  const [diffTarget, setDiffTarget] = useState<DiffTarget | null>(null);
  const [diffVer, setDiffVer] = useState(0);
  const [fileView, setFileView] = useState<FileView | null>(null);
  const [merging, setMerging] = useState<{ source: string; target: string; preview: MergePreview; anchor: DOMRect } | null>(null);
  const [acting, setActing] = useState<{ kind: ActionKind; sha: string; preview: ActionPreview; mode: ResetMode; anchor: DOMRect } | null>(null);
  const [rejected, setRejected] = useState<Rejection | null>(null);
  // 按推送時沒有任何遠端：問要推到哪（在 GitHub 建立或填網址）
  const [publishing, setPublishing] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogSpec | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [scrollTo, setScrollTo] = useState<{ hash: string; n: number } | null>(null);
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [amend, setAmend] = useState(false);
  const sig = useRef("");
  // 分批載入：limit 是目前要幾筆，捲到接近底部再加一批
  const [limit, setLimit] = useState(PAGE);
  const limitRef = useRef(PAGE);
  const [total, setTotal] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingRef = useRef(false);
  const statusSig = useRef("");
  const prs = usePullRequests(repo?.root ?? null, active);
  // Azure DevOps 的錯誤是錯誤碼，顯示前轉成白話
  const [prOpen, setPrOpen] = useState<{ kind: "detail"; number: number } | { kind: "create"; head: string | null } | null>(null);
  const [undoSteps, setUndoSteps] = useState<UndoStep[]>([]);
  // A 下拉、C 面板是否打開；B 側欄是否顯示全部
  const [undoOpen, setUndoOpen] = useState(false);
  const [undoAll, setUndoAll] = useState(false);
  const [undoAsk, setUndoAsk] = useState<
    | { kind: "back"; steps: UndoStep[] }
    | { kind: "pushed"; step: UndoStep; canRevert: boolean; rest: number }
    | null>(null);
  const undoRef = useRef<HTMLDivElement>(null);
  // 遠端有哪些標籤；null＝還不知道（還沒查完或連不上）
  const [remoteTags, setRemoteTags] = useState<Set<string> | null>(null);
  const loadRemoteTags = useCallback((root: string) => {
    api.remoteTags(root).then((t) => setRemoteTags(t ? new Set(t) : null)).catch(() => setRemoteTags(null));
  }, []);

  const jump = useCallback((hash: string) => { setSelected(hash); setScrollTo({ hash, n: Date.now() }); }, []);

  // ---------- 讀取 ----------
  const refresh = useCallback(async (root: string) => {
    api.commitCount(root, hid()).then(setTotal).catch(() => setTotal(null));
    const [c, r, s] = await Promise.all([api.log(root, limitRef.current, hid()), api.refs(root), api.status(root)]);
    sig.current = JSON.stringify([r.headHash, r.refs.map((x) => x.name + x.hash), r.stashes.length]);
    setCommits(c); setRefs(r); setStatus(s);
    api.undoHistory(root).then(setUndoSteps).catch(() => {});
  }, []);

  // 輪詢：狀態每 4 秒；參照變了（外部提交、切換分支）才重讀提交記錄
  const poll = useCallback(async (root: string) => {
    const [r, s] = await Promise.all([api.refs(root), api.status(root)]);
    const st = JSON.stringify(s);
    let changed = st !== statusSig.current;
    statusSig.current = st;
    setStatus((old) => (JSON.stringify(old) === st ? old : s));
    const ns = JSON.stringify([r.headHash, r.refs.map((x) => x.name + x.hash), r.stashes.length]);
    if (ns !== sig.current) {
      sig.current = ns;
      changed = true;
      setRefs(r);
      api.commitCount(root, hid()).then(setTotal).catch(() => setTotal(null));
      setCommits(await api.log(root, limitRef.current, hid()));
    }
    // 外部操作（終端機提交、重設）也要進歷史清單
    if (changed) api.undoHistory(root).then(setUndoSteps).catch(() => {});
  }, []);

  useEffect(() => {
    if (!repo || !active) return;
    let stop = false;
    const tick = () => { if (!stop && document.visibilityState === "visible") poll(repo.root).catch(() => {}); };
    const t = setInterval(tick, 4000);
    window.addEventListener("focus", tick);
    return () => { stop = true; clearInterval(t); window.removeEventListener("focus", tick); };
  }, [repo, poll, active]);
  // 切到這個分頁時立刻更新一次（剛建立時已經讀過，不用）
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current && repo) poll(repo.root).catch(() => {});
    wasActive.current = active;
  }, [active, repo, poll]);
  // 切走時關掉右鍵選單（它聽 window 的 mousedown／Esc）
  useEffect(() => { if (!active) setMenu(null); }, [active]);

  const [missing, setMissing] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // origin 是 https://github.com 才用 Kumiko 的 GitHub 帳號；和 gh 能不能用無關
  const [ghOrigin, setGhOrigin] = useState(false);
  useEffect(() => {
    let live = true;
    api.originIsGithub(root).then((b) => live && setGhOrigin(b)).catch(() => live && setGhOrigin(false));
    return () => { live = false; };
  }, [root, prs.forge, refs?.remotes.join(" ")]);
  useEffect(() => {
    let live = true;
    setMissing(null);
    api.openRepo(root)
      .then((info) => {
        if (!live) return;
        setRepo(info);
        refresh(info.root).catch((e) => toast(errText(e), true));
        loadRemoteTags(info.root);
      })
      .catch((e) => live && setMissing(errText(e)));
    return () => { live = false; };
  }, [root, refresh, toast, attempt, loadRemoteTags]);

  // ---------- 衍生資料 ----------
  const wipCount = status ? new Set(status.entries.map((e) => e.path)).size : 0;
  const rows: GraphRowData[] = useMemo(() => {
    const list: GraphRowData[] = commits.map((c) => ({ hash: c.hash, parents: c.parents, commit: c }));
    if (wipCount > 0 || commits.length === 0) {
      const head = refs?.headHash;
      list.unshift({ hash: WIP, parents: head ? [head] : [], wip: true });
    }
    return stashView === "B" && refs ? withStashes(list, refs.stashes) : list;
  }, [commits, wipCount > 0, refs?.headHash, stashView === "B" && refs?.stashes]); // eslint-disable-line react-hooks/exhaustive-deps
  const graph = useMemo(() => layoutGraph(rows), [rows]);
  const parentsOf = useMemo(() => new Map(commits.map((c) => [c.hash, c.parents])), [commits]);
  const byHash = useMemo(() => new Map(commits.map((c) => [c.hash, c])), [commits]);
  const refEdit = useRefEdit({
    repo: repo?.root ?? "", refs: refs ?? NO_REFS, view: refEditView, remoteTags, openPrs: prs.prs,
    inGraph: (h) => byHash.has(h), jump, toast,
    changed: (tags) => {
      if (!repo) return;
      refresh(repo.root).catch((e) => toast(errText(e), true));
      if (tags) loadRemoteTags(repo.root);
    },
  });
  const colOf = useMemo(() => new Map(rows.map((r, i) => [r.hash, graph.rows[i].col])), [rows, graph]);
  const colorOf = useCallback((h: string) => { const c = colOf.get(h); return c === undefined ? "var(--muted)" : T.palette[c % T.palette.length]; }, [colOf, T]);

  const pills = useMemo(() => groupPills(visibleRefs(refs, hidden)), [refs, hidden]);
  const hiddenFirst = useRef(true);
  useEffect(() => {
    if (hiddenFirst.current) { hiddenFirst.current = false; return; }
    saveHidden(root, hidden);
    if (!repo) return;
    const r = repo.root;
    api.commitCount(r, hid()).then(setTotal).catch(() => setTotal(null));
    api.log(r, limitRef.current, hid()).then(setCommits).catch((e) => toast(errText(e), true));
  }, [hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  const baseTip = useMemo(() => baseTipOf(refs), [refs]);
  const focus = useMemo(() => (focusTip ? focusBranch(focusTip, focusTip === baseTip ? null : baseTip, parentsOf) : null), [focusTip, baseTip, parentsOf]);

  // 開頭打 > @ / 是指令面板的其他分類，不拿來標提交圖
  const pq = parseQuery(query);
  const graphQuery = pq.mode === "all" || pq.mode === "commit" ? pq.text : "";
  const matches = useMemo(() => searchCommits(commits, graphQuery), [graphQuery, commits]);
  const more = hasMore(commits.length, limit, total);
  const loadMore = useCallback(async (all: boolean) => {
    if (!repo || loadingRef.current) return;
    const old = limitRef.current;
    const n = nextLimit(old, total, all);
    // 先改 limitRef，載入期間輪詢重讀也用新的筆數，不會把剛載入的蓋掉
    limitRef.current = n;
    loadingRef.current = true;
    setLoadingMore(true);
    try {
      setCommits(await api.log(repo.root, n, hid()));
      setLimit(n);
    } catch (e) {
      limitRef.current = old;
      toast(errText(e), true);
    } finally {
      loadingRef.current = false;
      setLoadingMore(false);
    }
  }, [repo, total, toast]);
  const loadNote = useMemo(() => (total !== null || more ? (
    <span className="load-count">{countText(commits.length, total)}{more && !loadingMore && <a onClick={() => loadMore(true)}>{tr("全部載入")}</a>}</span>
  ) : null), [commits.length, total, more, loadingMore, loadMore]);
  const loadTail = useMemo(() => (loadingMore ? <div className="load-tail"><span className="spin" />{tr("載入更早的提交…")}</div>
    : !more && commits.length >= PAGE ? <div className="load-tail">{tr("● 這是最早的提交 · 共 {n} 筆", { n: commits.length.toLocaleString("en-US") })}</div> : null), [loadingMore, more, commits.length]);
  const onNearEnd = useCallback((rowsLeft: number) => {
    if (wantMore({ rowsLeft, loaded: commits.length, limit, total, loading: loadingRef.current })) loadMore(false);
  }, [commits.length, limit, total, loadMore]);
  const prMap = useMemo(() => prByBranch(prs.prs), [prs.prs]);
  const prOf = useCallback((p: Pill) =>
    (p.local ? prMap.get(p.local) : undefined) ?? (p.remote ? prMap.get(p.remote.slice(p.remote.indexOf("/") + 1)) : undefined), [prMap]);
  const openPr = useCallback((n: number) => setPrOpen({ kind: "detail", number: n }), []);
  // PR 在別處被合併或關閉後就從清單消失，詳情跟著關
  // 剛建立的 PR 要等清單第一次包含它，之前不關
  const justCreated = useRef<number | null>(null);
  useEffect(() => {
    if (prOpen?.kind !== "detail" || !connected(prs.forge)) return;
    const found = prs.prs.some((p) => p.number === prOpen.number);
    if (found) { if (justCreated.current === prOpen.number) justCreated.current = null; return; }
    if (justCreated.current !== prOpen.number) setPrOpen(null);
  }, [prs.prs, prs.forge, prOpen]);

  // ---------- 動作 ----------
  const run = useCallback(async (label: string, fn: () => Promise<unknown>, ok?: string): Promise<boolean> => {
    if (!repo) return false;
    setBusy(label);
    try {
      await fn();
      if (ok) toast(ok);
      return true;
    } catch (e) {
      toast(adoErrText(errText(e)), true);
      return false;
    } finally {
      setBusy(null);
      refresh(repo.root).catch((e) => toast(errText(e), true));
      if (label === "fetch" || label === "pull" || label === "push" || label.startsWith("pr-")) prs.refresh();
      if (label === "fetch" || label === "tag") loadRemoteTags(repo.root);
    }
  }, [repo, refresh, toast, prs.refresh, loadRemoteTags]); // eslint-disable-line react-hooks/exhaustive-deps

  const org = useOrganize({ root: repo?.root ?? null, view: organizeView, active, busy: !!busy, headHash: refs?.headHash ?? null,
    stamp: `${status?.operation}|${refs?.headBranch}|${refs?.refs.map((r) => r.hash).join()}`, run, toast, onSelect: jump });
  const ops = useBranchOps({ root, refs, busy: !!busy, run, toast, onOpenPath, onCloseRoot, onToggleHidden: (names) => setHidden((h) => toggleHidden(h, names)) });

  const checkoutRef = (r: Ref) => {
    if (!repo || !refs) return;
    // 分支已在別的工作樹裡，切換不了：改開那個工作樹的分頁
    const shortName = r.kind === "remote" && r.remote ? r.name.slice(r.remote.length + 1) : r.name;
    if (r.kind !== "tag" && ops.openIfUsed(shortName)) return;
    if (r.kind === "local") return run("checkout", () => api.checkout(repo.root, r.name), tr("已切換到 {name}", { name: r.name }));
    if (r.kind === "remote") {
      const short = r.remote ? r.name.slice(r.remote.length + 1) : r.name;
      const local = refs.refs.find((x) => x.kind === "local" && x.name === short);
      return local
        ? run("checkout", () => api.checkout(repo.root, short), tr("已切換到 {short}", { short }))
        : run("checkout", () => api.checkoutRemote(repo.root, r.name), tr("已建立並切換到 {short}", { short }));
    }
  };

  const newBranch = (start: string | null) => setDialog({
    kind: "prompt", title: tr("建立分支"), text: start ? tr("從 {v} 建立並切換過去", { v: start.slice(0, 7) }) : tr("從目前位置建立並切換過去"),
    placeholder: tr("分支名稱"), ok: tr("建立"),
    onOk: (name) => repo && run("branch", () => api.createBranch(repo.root, name, start, true), tr("已建立 {name}", { name })),
  });

  const deleteRef = (r: Ref) => {
    if (!repo || !refs) return;
    if (r.kind === "local") {
      setDialog({
        kind: "confirm", danger: true, ok: tr("刪除"),
        title: tr("刪除分支 {name}？", { name: r.name }), text: tr("只刪本機分支，遠端不受影響。"),
        onOk: () => run("delete", async () => {
          try {
            await api.deleteBranch(repo.root, r.name, false);
          } catch (e) {
            if (!errText(e).includes("not fully merged")) throw e;
            setDialog({
              kind: "confirm", danger: true, ok: tr("強制刪除"),
              title: tr("{name} 還沒合併", { name: r.name }), text: tr("這個分支有別的分支沒有的提交，強制刪除後只能從 reflog 找回。"),
              onOk: () => run("delete", () => api.deleteBranch(repo.root, r.name, true), tr("已刪除 {name}", { name: r.name })),
            });
            return;
          }
          toast(tr("已刪除 {name}", { name: r.name }));
        }),
      });
    } else if (r.kind === "remote") {
      const branch = r.remote ? r.name.slice(r.remote.length + 1) : r.name;
      setDialog({
        kind: "confirm", danger: true, ok: tr("刪除遠端分支"),
        title: tr("從 {remote} 刪除 {branch}？", { remote: r.remote, branch }), text: tr("會直接刪掉遠端上的分支，其他人也會看不到。"),
        onOk: () => run("delete", () => api.deleteRemoteBranch(repo.root, r.remote!, branch), tr("已從 {remote} 刪除 {branch}", { remote: r.remote, branch })),
      });
    }
  };

  const selectRow = useCallback((h: string) => {
    setSelected(h);
    setDiffTarget(null);
    setPrOpen(null);
  }, []);
  const move = useCallback((d: number) => {
    const i = rows.findIndex((r) => r.hash === selected);
    const n = Math.max(0, Math.min(rows.length - 1, (i < 0 ? 0 : i) + d));
    if (rows[n]) { selectRow(rows[n].hash); setScrollTo({ hash: rows[n].hash, n: Date.now() }); }
  }, [rows, selected, selectRow]);

  const onPill = useCallback((p: Pill, dbl: boolean) => {
    if (!refs) return;
    const r = refs.refs.find((x) => (p.local && x.kind === "local" && x.name === p.local) || (p.remote && x.kind === "remote" && x.name === p.remote) || (p.tag && x.kind === "tag" && x.name === p.tag));
    if (!r) return;
    if (dbl) { if (r.kind !== "tag") checkoutRef(p.local ? refs.refs.find((x) => x.kind === "local" && x.name === p.local)! : r); return; }
    setFocusTip((f) => (f === r.hash ? null : r.hash));
    selectRow(r.hash);
  }, [refs, selectRow]); // eslint-disable-line react-hooks/exhaustive-deps

  const onContext = useCallback((hash: string, x: number, y: number) => {
    if (!repo) return;
    const st = refs?.stashes.find((s) => s.hash === hash);
    if (st) return stashMenu(st, x, y);
    const c = byHash.get(hash);
    const anchor = new DOMRect(x, y, 0, 0);
    // 預覽失敗時仍開選單，只是少了三個操作
    const open = (p: ActionPreview | null) => {
      const m = p && menuState(p);
      const act = (kind: ActionKind) => () => p && setActing({ kind, sha: hash, preview: p, mode: p.inHead ? "soft" : "hard", anchor });
      setMenu({ x, y, items: [
        { label: tr("在這裡建立分支…"), onClick: () => newBranch(hash) },
        { label: tr("在這裡加標籤…"), onClick: () => refEdit.start({ kind: "tag", target: hash, title: hash.slice(0, 7), subject: c?.subject }) },
        { label: tr("切換到這個提交（分離 HEAD）"), onClick: () => run("checkout", () => api.checkout(repo.root, hash), tr("已切換到 {v}", { v: hash.slice(0, 7) })) },
        ...(p && m ? [
          { sep: true as const },
          { label: tr("複製這個提交到 {v}", { v: p.branch ?? tr("目前的 HEAD") }), onClick: act("pick"), disabled: m.pick ?? undefined },
          { label: tr("新增一個提交來抵消它"), onClick: act("revert"), disabled: m.revert ?? undefined },
          { label: m.resetLabel, onClick: act("reset"), disabled: m.reset ?? undefined, danger: m.resetDanger },
        ] : []),
        ...(refs?.headBranch && org.count && firstParents(refs.headHash, org.count, (h) => byHash.get(h)?.parents[0]).has(hash)
          ? [{ sep: true as const }, { label: tr("從這裡開始整理提交…"), onClick: () => org.open(hash) }] : []),
        { sep: true },
        { label: tr("複製提交編號"), onClick: () => copy(hash) },
        ...(c ? [{ label: tr("複製摘要"), onClick: () => copy(c.subject) }] : []),
      ] });
    };
    api.actionPreview(repo.root, hash).then(open).catch(() => open(null));
  }, [byHash, repo, refs, org.count, org.open]); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = (t: string) => navigator.clipboard.writeText(t).then(() => toast(tr("已複製"))).catch(() => {});

  const doCommit = () => {
    if (!repo || !status) return;
    const msg = description.trim() ? `${summary.trim()}\n\n${description.trim()}` : summary.trim();
    const stagedCount = status.entries.filter((e) => !e.conflicted && e.index !== ".").length;
    const done = () => { setSummary(""); setDescription(""); setAmend(false); toast(tr("已提交")); };
    run("commit", async () => {
      if (stagedCount === 0 && !amend) await api.stage(repo.root, []);
      try {
        await api.commit(repo.root, msg, amend);
      } catch (e) {
        if (!isMarkersErr(errText(e))) throw e;
        // 衝突標記多半是沒解決完，但也可能是檔案本來就該有，讓使用者決定
        setDialog({
          kind: "confirm", danger: true, ok: tr("仍要提交"),
          title: tr("檔案裡還有衝突標記"), text: tr("{v}\n\n通常代表衝突還沒解決完。確定要照樣提交嗎？", { v: errText(e) }),
          onOk: () => run("commit", () => api.commit(repo.root, msg, amend, true).then(done)),
        });
        return;
      }
      done();
    });
  };

  const discard = (files: WipFile[]) => setDialog({
    kind: "confirm", danger: true, ok: tr("捨棄"),
    title: files.length === 1 ? tr("捨棄這個檔案的變更？") : tr("捨棄 {length} 個檔案的變更？", { length: files.length }),
    text: (files.length <= 6 ? files.map((f) => f.path).join("\n") + "\n\n" : "") + tr("這個動作無法復原。新增的檔案會被刪除。"),
    onOk: () => repo && run("discard", () => api.discard(repo.root, files.filter((f) => !f.untracked).map((f) => f.path), files.filter((f) => f.untracked).map((f) => f.path)), tr("已捨棄變更")),
  });

  const diffLoad = useCallback((ignoreWs: boolean) => {
    const d = diffTarget!;
    return api.diff(repo!.root, d.mode, d.path, d.origPath, d.hash, ignoreWs);
  }, [diffTarget, repo, diffVer]); // eslint-disable-line react-hooks/exhaustive-deps

  // 逐行暫存／取消暫存／捨棄；捨棄無法復原所以先確認
  const applyLines = (patch: string, op: LineOp, n: number) => {
    if (!repo) return;
    const t = diffTarget;
    // 新檔案先標成「打算加入」，部分暫存後改看一般的未暫存差異
    const fresh = t?.mode === "untracked";
    const go = () => run(op, async () => {
      if (fresh) await api.intentToAdd(repo.root, [t!.path]);
      await api.applyPatch(repo.root, patch, op !== "discard", op !== "stage");
      if (fresh) setDiffTarget((d) => (d?.key === t!.key ? { ...d, mode: "unstaged", label: tr("未暫存"), ops: "unstaged" } : d));
    }, op === "discard" ? tr("已捨棄所選的變更") : undefined).then(() => setDiffVer((v) => v + 1));
    if (op !== "discard") return go();
    setDialog({
      kind: "confirm", danger: true, ok: tr("捨棄"),
      title: n === 1 ? tr("捨棄這一行的變更？") : tr("捨棄 {n} 行的變更？", { n }),
      text: tr("會直接從工作目錄的檔案移除，這個動作無法復原。"),
      onOk: go,
    });
  };

  // ---------- 衝突 ----------
  const conflictLoad = useCallback(() => api.conflictFile(repo!.root, diffTarget!.path), [diffTarget, repo]); // eslint-disable-line react-hooks/exhaustive-deps
  const openConflict = (path: string) => setDiffTarget({ key: "c:" + path, path, origPath: null, mode: "unstaged", label: tr("衝突") });
  // 解決一個檔案後直接打開下一個衝突檔；都解決了就關掉編輯器
  const resolved = (fn: () => Promise<unknown>) => {
    if (!repo || !diffTarget || !status) return;
    const path = diffTarget.path;
    const next = wipFiles(status).conflicts.find((f) => f.path !== path);
    run("resolve", fn, next ? tr("已解決 {path}", { path }) : tr("衝突都解決了")).then(() => (next ? openConflict(next.path) : setDiffTarget(null)));
  };
  const abortOp = () => {
    if (!repo || !status?.operation) return;
    const lost = lostOnAbort(status);
    if (lost.length) return setDialog({
      kind: "confirm", ok: tr("知道了"), title: status.organize ? tr("還不能放棄整理") : tr("還不能中止"),
      text: tr("這些改動還沒加入，放棄會讓它們不見：{files}。要留下就先加入，不要就先還原，再放棄。", { files: lost.join(", ") }),
      onOk: () => {},
    });
    setDialog({
      kind: "confirm", danger: true, ok: status.organize ? tr("放棄整理") : tr("中止"),
      title: status.organize ? tr("放棄這次整理？") : tr("中止這次操作？"),
      text: status.organize ? tr("提交和未提交的改動都會回到整理之前的樣子，已經解決的衝突也會一起丟掉。") : tr("會回到開始之前的狀態，已經解決的衝突也會一起丟掉。"),
      onOk: () => run("abort", () => api.abortOperation(repo.root), tr("已中止")).then(() => { setDiffTarget(null); offerPop(); }),
    });
  };
  const continueOp = () => repo && run("continue", () => api.continueOperation(repo.root), status?.operation === "merge" ? tr("合併完成") : tr("已繼續")).then(offerPop);

  // ---------- 拖放合併 ----------
  const autoStash = refs ? autoStashOf(refs.stashes) : null;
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
  const dragHint = useBranchDrag({ canDrop: (s, t) => !!refs && canDrop(s, t, refs), onDrop: dropBranch, active });
  const doMerge = (noff: boolean, stash: boolean, message: string | null) => {
    if (!repo || !merging) return;
    const { source, target, preview } = merging;
    setMerging(null);
    const ff = preview.kind === "ff" && !noff;
    run("merge", async () => {
      const o = await api.merge(repo.root, source, target, noff, stash, message);
      if (o.conflict) {
        toast(tr("合併 {source} 時有衝突，解決後按「完成合併」{v}", { source, v: o.stashed ? tr("\n合併前的變更已存入暫存區，完成或中止後會問你要不要取出") : "" }));
        const s = await api.status(repo.root);
        const first = s.entries.find((e) => e.conflicted);
        setSelected(WIP);
        if (first) openConflict(first.path);
      } else if (o.popFailed) {
        toast(tr("已{v}，但取出暫存時有衝突，暫存還留在清單裡", { v: ff ? tr("快轉") : tr("合併") }), true);
      } else {
        toast(tr("已把 {source} {v} {target}", { source, v: ff ? tr("快轉進") : tr("合併進"), target }));
      }
    });
  };
  // ---------- 提交右鍵操作 ----------
  const doAction = () => {
    if (!repo || !acting) return;
    const { kind, sha, preview: p, mode } = acting;
    setActing(null);
    const stash = p.dirtyFiles.length > 0;
    const name = kind === "pick" ? tr("揀選") : tr("反轉");
    const branch = p.branch ?? tr("目前的 HEAD");
    run(kind, async () => {
      const o = kind === "pick" ? await api.cherryPick(repo.root, sha, stash)
        : kind === "revert" ? await api.revertCommit(repo.root, sha, stash)
        : await api.resetTo(repo.root, sha, mode === "hard");
      const ok = kind === "pick" ? tr("已複製到 {branch}", { branch }) : kind === "revert" ? tr("已新增抵消提交")
        : mode === "soft" ? tr("已退回，內容在已暫存區") : tr("已{v} {branch}", { v: p.inHead ? tr("退回") : tr("移動"), branch });
      if (o.conflict) {
        toast(tr("{name}時有衝突，解決後按「完成」{v}", { name, v: o.stashed ? tr("\n操作前的變更已存入暫存區，完成或中止後會問你要不要取出") : "" }));
        const s = await api.status(repo.root);
        const first = s.entries.find((e) => e.conflicted);
        setSelected(WIP);
        if (first) openConflict(first.path);
      } else if (o.popFailed) {
        toast(tr("{ok}，但取出暫存時有衝突，暫存還留在清單裡", { ok }), true);
      } else {
        toast(ok);
      }
    });
  };
  // 兩個以上 GitHub 帳號且 origin 是 https://github.com 時，訊息才寫出用哪個帳號；目標是上游，沒有上游就用分支名
  const netLogin = ghOrigin ? chipAccount(gh)?.login ?? null : null;
  const pushTarget = refs?.refs.find((x) => x.kind === "local" && x.name === refs.headBranch)?.upstream ?? refs?.headBranch ?? "";
  // 推送被拒（遠端有本機沒有的提交）就跳強制推送確認窗，其他錯誤照舊顯示
  const push = async () => {
    if (!repo) return;
    if (refs && !refs.remotes.length) { setPublishing(true); return; }
    setBusy("push");
    try {
      await api.push(repo.root);
      toast(netToast("push", pushTarget, netLogin));
    } catch (e) {
      const msg = errText(e);
      const r = isPushRejected(msg) ? await api.pushRejection(repo.root).catch(() => null) : null;
      if (r) setRejected(r); else toast(msg, true);
    } finally {
      setBusy(null);
      refresh(repo.root).catch((e) => toast(errText(e), true));
      prs.refresh();
    }
  };
  const forcePush = () => {
    if (!repo || !rejected) return;
    const r = rejected;
    setRejected(null);
    run("push", () => api.forcePush(repo.root, r.lease), netToast("force", r.upstream, netLogin));
  };
  const pullInstead = () => {
    if (!repo) return;
    setRejected(null);
    run("pull", () => api.pull(repo.root), netToast("pull", pushTarget, netLogin));
  };

  // 合併或提交操作結束（完成或中止）後，提醒取出操作前自動存入的暫存
  function offerPop() {
    if (!repo) return;
    api.refs(repo.root).then((r) => {
      const s = autoStashOf(r.stashes);
      if (s) setDialog({
        kind: "confirm", title: s.message.includes(ACTION_STASH_MSG) ? tr("取出操作前存入的變更？") : tr("取出合併前存入的變更？"), text: `${s.name}\n${s.message}`, ok: tr("取出"),
        onOk: () => run("pop", () => api.stashPop(repo.root, s.name), tr("已取出")),
      });
    }).catch(() => {});
  }

  // ---------- 暫存區 ----------
  const stashText = (s: Stash) => stashLabel(s.message).text;
  // 取出有衝突時記著是哪一筆：衝突都解決後問要不要刪掉（seen＝已經看到衝突，免得狀態還沒刷新就問）
  const stashPending = useRef<{ sha: string; text: string; seen: boolean } | null>(null);
  function applyStash(s: Stash, keep: boolean) {
    if (!repo) return;
    const verb = keep ? tr("套用") : tr("取出");
    run(keep ? "apply" : "pop", async () => {
      const o = await api.stashApply(repo.root, s.hash, keep);
      if (!o.conflict) {
        toast(keep ? tr("已套用「{s}」，暫存保留著", { s: stashText(s) }) : tr("已取出「{s}」", { s: stashText(s) }));
        return;
      }
      stashPending.current = keep ? null : { sha: s.hash, text: stashText(s), seen: false };
      setDialog({
        kind: "confirm", title: keep ? tr("套用時有衝突") : tr("取出時有衝突"), ok: tr("解決衝突"), cancel: keep ? tr("先不套用") : tr("先不取出"),
        text: tr("「{v}」裡的變更和目前的檔案改到同一段。\n暫存還留著，沒有遺失。", { v: stashText(s) }),
        onOk: () => {
          setSelected(WIP);
          api.status(repo.root).then((st) => { const f = wipFiles(st).conflicts[0]; if (f) openConflict(f.path); }).catch(() => {});
        },
        onCancel: () => {
          stashPending.current = null;
          if (o.backup) run("abandon", () => api.stashAbandon(repo.root, o.backup!), tr("已還原成{verb}前的樣子", { verb }));
        },
      });
    });
  }
  useEffect(() => {
    const p = stashPending.current;
    if (!p || !status || !repo) return;
    const n = wipFiles(status).conflicts.length;
    if (n > 0) { p.seen = true; return; }
    if (!p.seen) return;
    stashPending.current = null;
    if (refs?.stashes.some((s) => s.hash === p.sha)) setDialog({
      kind: "confirm", title: tr("衝突都解決了，刪掉這筆暫存？"), text: tr("「{text}」的變更已經在工作目錄裡。\n刪錯了可以按工具列的「復原」找回。", { text: p.text }), ok: tr("刪除"),
      onOk: () => run("drop", () => api.stashDrop(repo.root, p.sha), tr("已刪除暫存")),
    });
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  const dropStash = (s: Stash) => repo && setDialog({
    kind: "confirm", danger: true, ok: tr("刪除"),
    title: tr("刪除暫存「{v}」？", { v: stashText(s) }), text: tr("這筆暫存的變更會從暫存區移除，工作目錄不受影響。\n刪錯了可以按工具列的「復原」找回。"),
    onOk: () => run("drop", () => api.stashDrop(repo.root, s.hash), tr("已刪除暫存")),
  });
  const stashActs = { onPop: (s: Stash) => applyStash(s, false), onApply: (s: Stash) => applyStash(s, true), onDrop: dropStash };
  const stashTarget = (f: StashFile): DiffTarget => ({ key: f.key, path: f.path, origPath: f.origPath, mode: "commit", hash: f.hash, label: tr("暫存"), status: f.status });
  function stashMenu(s: Stash, x: number, y: number) {
    if (!repo) return;
    setMenu({ x, y, items: [
      { label: tr("取出"), onClick: () => applyStash(s, false) },
      { label: tr("套用但保留"), onClick: () => applyStash(s, true) },
      { label: tr("看內容"), onClick: () => selectRow(s.hash) },
      { sep: true },
      { label: tr("從這筆建立分支…"), onClick: () => setDialog({
        kind: "prompt", title: tr("從暫存建立分支"), placeholder: tr("分支名稱"), ok: tr("建立"),
        text: tr("從存入時的提交{base}建立新分支、切過去並套用這筆暫存；成功後暫存會刪掉。", { base: s.base ? " " + s.base.slice(0, 7) : "" }),
        onOk: (name) => run("branch", () => api.stashBranch(repo.root, s.hash, name), tr("已建立 {name} 並套用暫存", { name })),
      }) },
      { label: tr("改訊息…"), onClick: () => setDialog({
        kind: "prompt", title: tr("改暫存的訊息"), initial: stashLabel(s.message).named ? stashText(s) : "", placeholder: tr("訊息"), ok: tr("儲存"),
        onOk: (m) => run("rename", () => api.stashRename(repo.root, s.hash, m), tr("已改訊息")),
      }) },
      { label: tr("複製訊息"), onClick: () => copy(stashText(s)) },
      { sep: true },
      { label: tr("刪除…"), onClick: () => dropStash(s), danger: true },
    ] });
  }

  const metaRef = useRef(onMeta);
  metaRef.current = onMeta;
  const metaBranch = refs ? refs.headBranch ?? (refs.headHash ? refs.headHash.slice(0, 7) : null) : null;
  useEffect(() => {
    if (repo) metaRef.current({ name: repo.name, branch: metaBranch, wip: wipCount > 0 });
  }, [repo, metaBranch, wipCount > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- 復原／重做 ----------
  const nextUndo = undoSteps.find((s) => !s.undone) ?? null;
  const nextRedo = [...undoSteps].reverse().find((s) => s.undone) ?? null;
  // 確認窗包成 Promise：按確定是 true，取消或點外面是 false
  const dialogDone = useRef<((ok: boolean) => void) | null>(null);
  const confirmAsync = (title: string, text: string, ok: string) => new Promise<boolean>((res) => {
    dialogDone.current = res;
    setDialog({ kind: "confirm", title, text, ok, onOk: () => { dialogDone.current = null; res(true); } });
  });
  const closeDialog = () => { setDialog(null); dialogDone.current?.(false); dialogDone.current = null; };

  // 復原／重做一次只跑一輪（busy 只在 run 裡才設，問確認的空檔要靠這個擋連按）
  const undoing = useRef(false);
  const exclusive = async (f: () => Promise<void>) => {
    if (undoing.current) return;
    undoing.current = true;
    try { await f(); } finally { undoing.current = false; }
  };
  /** 退回 n 步：一步一步做，遇到已推送的停下來問 */
  const undoSteps_ = (n: number) => exclusive(async () => {
    if (!repo) return;
    let done = 0, last: UndoStep | null = null;
    for (let k = 0; k < n; k++) {
      let c;
      try { c = await api.undoCheck(repo.root); } catch (e) { toast(errText(e), true); break; }
      if (c.blocked) { toast(c.blocked, true); break; }
      if (c.pushed && c.step) { setUndoAsk({ kind: "pushed", step: c.step, canRevert: c.canRevert, rest: n - k - 1 }); break; }
      const s = c.step, ask = s && remoteConfirm(s, false);
      if (ask && !(await confirmAsync(ask.title, ask.text, ask.ok))) break;
      if (!(await run("undo", async () => { last = await api.undo(repo.root, "local", s?.id); }))) break;
      done++;
    }
    const redo = { label: tr("重做"), onClick: () => redoN(done) };
    if (done === 1 && last) toast(tr("已復原：{v}", { v: stepPlain(last) }), false, redo);
    else if (done > 1) toast(tr("已退回 {done} 步", { done }), false, redo);
  });
  const redoN = (n: number) => exclusive(async () => {
    if (!repo) return;
    let done = 0, last: UndoStep | null = null;
    for (let k = 0; k < n; k++) {
      // 下一個要重做的：已復原的步驟裡最下面那個（清單每步做完會重新載入，這裡直接再讀一次）
      const s = [...(await api.undoHistory(repo.root).catch(() => []))].reverse().find((x) => x.undone);
      if (!s) break;
      const ask = remoteConfirm(s, true);
      if (ask && !(await confirmAsync(ask.title, ask.text, ask.ok))) break;
      if (!(await run("redo", async () => { last = await api.redo(repo.root, s.id); }))) break;
      done++;
    }
    if (done === 1 && last) toast(tr("已重做：{v}", { v: stepPlain(last) }));
    else if (done > 1) toast(tr("已重做 {done} 步", { done }));
  });
  const onBack = (i: number) => {
    const steps = backRange(undoSteps, i);
    if (steps.length === 1) undoSteps_(1);
    else if (steps.length > 1) setUndoAsk({ kind: "back", steps });
  };
  // 從第 i 步到「目前狀態」之間已復原的步驟都重做
  const onRedoTo = (i: number) => redoN(undoSteps.slice(i).filter((s) => s.undone).length);
  const pickWay = (way: "local" | "revert") => {
    if (!repo || undoAsk?.kind !== "pushed") return;
    const { rest, step } = undoAsk;
    setUndoAsk(null);
    const more = afterPick(way, rest);
    run("undo", () => api.undo(repo.root, way, step.id), way === "revert" ? tr("已新增反轉提交") : tr("已在本機退回，要讓 GitHub 一致請強制推送"))
      .then((ok) => { if (ok && more > 0) undoSteps_(more); });
  };

  // ⌘Z 復原、⇧⌘Z 重做；焦點在輸入框時留給文字復原
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" || e.altKey) return;
      if (isTypingTarget(document.activeElement) || busy || undoAsk || dialog || merging || acting || rejected || org.opened) return;
      e.preventDefault();
      if (e.shiftKey) { if (nextRedo) redoN(1); } else if (nextUndo) undoSteps_(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  // A 下拉：點外面關閉；切走分頁時也關
  useEffect(() => {
    if (!undoOpen || undoView !== "A" || !active) return;
    const away = (e: MouseEvent) => { if (!undoRef.current?.contains(e.target as Node)) setUndoOpen(false); };
    window.addEventListener("mousedown", away);
    return () => window.removeEventListener("mousedown", away);
  }, [undoOpen, undoView, active]);

  // ---------- PR ----------
  const forge = connected(prs.forge);
  const openedPr = prOpen?.kind === "detail" ? prs.prs.find((p) => p.number === prOpen.number) : undefined;
  const closePr = useCallback(() => setPrOpen(null), []);
  const prCheckout = (p: PrSummary, then?: () => void) => {
    if (!repo) return;
    const go = () => run("pr-checkout", () => api.prCheckout(repo.root, p.number), checkoutToast(p)).then((ok) => { if (ok) then?.(); });
    if (!wipCount) return go();
    setDialog({
      kind: "confirm", title: tr("有未提交的變更"), ok: tr("存入暫存區後繼續"),
      text: tr("取出 PR 會切換分支。先把目前的變更存入暫存區，之後可以從側欄的「暫存」取回。"),
      onOk: () => run("stash", () => api.stashPush(repo.root, tr("Kumiko：取出 {v} 前自動存入", { v: prNum(p.number, !!p.ado) }))).then((ok) => { if (ok) go(); }),
    });
  };
  const prResolve = (p: PrSummary) => prCheckout(p, () => repo && run("merge", async () => {
    await api.fetch(repo.root);
    const r = await api.refs(repo.root);
    if (!r.headBranch) throw tr("取出後不在任何分支上");
    const remote = r.remotes.includes("origin") ? "origin" : r.remotes[0];
    const o = await api.merge(repo.root, `${remote}/${p.base}`, r.headBranch, false, false);
    if (o.conflict) {
      toast(tr("和 {base} 有衝突。解決後按「完成合併」，再推送，PR 就會更新", { base: p.base }));
      const s = await api.status(repo.root);
      const first = s.entries.find((e) => e.conflicted);
      setPrOpen(null);
      setSelected(WIP);
      if (first) openConflict(first.path);
    } else {
      toast(tr("已把 {base} 合併進來，推送後 PR 就會更新", { base: p.base }));
    }
  }));
  const prMerged = (p: PrSummary) => {
    if (!repo) return;
    const remote = refs?.remotes.includes("origin") ? "origin" : refs?.remotes[0];
    run("fetch", () => api.fetch(repo.root));
    if (p.crossRepo || !remote) return;
    setDialog({
      kind: "confirm", danger: true, ok: tr("刪除遠端分支"),
      title: tr("要刪除遠端分支 {head} 嗎？", { head: p.head }), text: tr("PR 已經合併。只刪 {host} 上的分支，本機分支不受影響。", { host: p.ado ? "Azure DevOps" : "GitHub" }),
      onOk: () => run("delete", () => api.deleteRemoteBranch(repo.root, remote, p.head), tr("已刪除 {remote}/{head}", { remote, head: p.head })),
    });
  };
  const prPane = !forge || !repo ? null
    : prOpen?.kind === "create" && refs ? (
      <PrCreate root={repo.root} forge={forge} refs={refs} initialHead={prOpen.head} existing={(h) => prMap.get(h)}
        busy={!!busy} run={run} onCancel={closePr}
        onCreated={(n) => { toast(tr("已建立 {v}", { v: prNum(n, forge.kind === "ado") })); justCreated.current = n; setPrOpen({ kind: "detail", number: n }); }} />
    ) : openedPr ? (
      <PrDetail root={repo.root} forge={forge} pr={openedPr} layout={prView} active={active} busy={!!busy} run={run}
        onChanged={() => prs.refresh()} onCheckout={() => prCheckout(openedPr)} onResolve={() => prResolve(openedPr)}
        onMerged={() => prMerged(openedPr)} />
    ) : null;
  const prList = forge ? <PrRows prs={prs.prs} viewer={forge.repo.viewer} selected={openedPr?.number ?? null} onOpen={openPr} /> : null;

  // ---------- 檔案歷史、逐行追溯 ----------
  // 換了別的檔案的差異（或關掉）就離開歷史／追溯
  useEffect(() => {
    setFileView((v) => (v && diffTarget?.path === v.path ? v : null));
  }, [diffTarget?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const closeFile = useCallback(() => { setFileView(null); setDiffTarget(null); }, []);
  const graphHashes = useMemo(() => commits.map((c) => c.hash), [commits]);
  const fileTabs: FileTabsProps | undefined = diffTarget && !diffTarget.key.startsWith("c:") ? {
    on: fileView?.kind ?? "diff",
    disabled: fileLimits(diffTarget),
    onTab: (t) => setFileView(t === "diff" ? null : fileViewOf(diffTarget, t)),
  } : undefined;
  const openCommitFile = (f: { path: string; origPath: string | null }, hash: string) => {
    setFileView(null);
    setDiffTarget(commitTarget(f, hash));
    if (byHash.has(hash)) jump(hash);
  };
  const showInGraph = (hash: string) => {
    closeFile();
    if (byHash.has(hash)) jump(hash);
    else toast(tr("這個提交不在目前載入的範圍內"), true);
  };
  const renderCommit = (c: Commit, path: string, extra?: ReactNode) => (
    <CommitDetail repo={repo!.root} commit={c} treeMode={treeMode} setTreeMode={setTreeMode} selectedKey={path}
      onFile={(f) => openCommitFile(f, c.hash)} onJump={jump} onCopy={copy} extra={extra} />
  );
  const history = useFileHistory(fileView?.kind === "history" && repo && fileTabs ? {
    repo: repo.root, view: historyView, path: fileView.path, rev: fileView.rev, active, graph: graphHashes, tabs: fileTabs,
    onClose: closeFile, onOpenDiff: (e) => openCommitFile(e, e.commit.hash),
    onBlame: (rev, path) => setFileView({ kind: "blame", path, rev }),
    renderCommit,
  } : null);
  const blame = useBlame(fileView?.kind === "blame" && repo && fileTabs ? {
    repo: repo.root, view: blameView, path: fileView.path, rev: fileView.rev, active, tabs: fileTabs,
    onClose: closeFile, onShow: showInGraph, onDiff: (hash, path) => openCommitFile({ path, origPath: null }, hash),
    renderCommit,
  } : null);
  const fileOverlay = history ?? blame;
  // ---------- 擷取（手動＋定時） ----------
  const [fetchSt, setFetchSt] = useState<FetchState>({ busy: false, last: null, problem: null });
  // 需要登入時暫停自動擷取，手動擷取成功一次才恢復
  const fetchPaused = useRef(false);
  const [, setClock] = useState(0);
  const fetched = (problem: FetchState["problem"]) => setFetchSt({ busy: false, last: Date.now(), problem });
  const manualFetch = () => repo && run("fetch", async () => {
    try {
      await api.fetch(repo.root);
      fetchPaused.current = false;
      fetched(null);
    } catch (e) {
      fetched(fetchProblem(errText(e)));
      throw e;
    }
  }, tr("已擷取所有遠端"));
  const autoFetch = useRef(() => {});
  autoFetch.current = () => {
    if (!repo || !active || busy || fetchSt.busy || !refs?.remotes.length || document.visibilityState !== "visible") return;
    if (!fetchDue({ now: Date.now(), last: fetchSt.last, minutes: fetchInterval, paused: fetchPaused.current })) return;
    const root = repo.root;
    setFetchSt((s) => ({ ...s, busy: true }));
    api.autoFetch(root).then(() => {
      fetched(null);
      refresh(root).catch(() => {});
      prs.refresh();
      loadRemoteTags(root);
    }).catch((e) => {
      const p = fetchProblem(errText(e));
      if (p === "auth") fetchPaused.current = true;
      fetched(p);
    });
  };
  useEffect(() => {
    const first = setTimeout(() => autoFetch.current(), 3000);
    const t = setInterval(() => { autoFetch.current(); setClock((n) => n + 1); }, 30_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);
  useEffect(() => { if (active) autoFetch.current(); }, [active, fetchInterval]);

  // ---------- 檔案右鍵 ----------
  const [ignoreUI, setIgnoreUI] = useState<{ path: string; x: number; y: number } | null>(null);
  const closeIgnore = useCallback(() => setIgnoreUI(null), []);
  const addIgnore = (pattern: string, untrack: boolean) => repo && run("ignore", async () => {
    await api.ignoreAdd(repo.root, pattern, untrack);
    toast(tr("已把 {pattern} 加入 .gitignore", { pattern }), false, { label: tr("復原"), onClick: () => undoSteps_(1) });
  });
  // A 版沒有預覽：規則符合已追蹤的檔案時再問要不要一併停止追蹤
  const addIgnoreAsk = (pattern: string) => repo && api.ignorePreview(repo.root, [pattern]).then(([h]) => {
    if (!h.tracked.length) return addIgnore(pattern, false);
    setDialog({
      kind: "confirm", title: tr("{pattern} 符合已追蹤的檔案", { pattern }), ok: tr("一併停止追蹤"), cancel: tr("只加規則"),
      text: tr("其中 {n} 個已在版本控制裡（{files}），只加規則不會讓它們消失。\n停止追蹤後檔案仍留在磁碟上。", { n: h.tracked.length, files: h.tracked.slice(0, 3).join(tr("、")) + (h.tracked.length > 3 ? "…" : "") }),
      onOk: () => addIgnore(pattern, true), onCancel: () => addIgnore(pattern, false),
    });
  }).catch((e) => toast(errText(e), true));
  // 先打開這個檔案的差異，再切到歷史或追溯
  const fileMenu = (t: DiffTarget, x: number, y: number) => {
    if (!repo) return;
    const lim = fileLimits(t);
    const go = (kind: FileView["kind"]) => { setDiffTarget(t); setFileView(fileViewOf(t, kind)); };
    const gone = t.status === "D" ? tr("檔案已刪除") : undefined;
    const fail = (e: unknown) => toast(errText(e), true);
    const rules = ignoreRules(t.path);
    setMenu({ x, y, items: [
      { label: tr("用預設程式開啟"), onClick: () => api.openFile(repo.root, t.path).catch(fail), disabled: gone },
      { label: tr("在檔案總管中顯示"), onClick: () => api.revealFile(repo.root, t.path).catch(fail), disabled: gone },
      { sep: true },
      fileMenuView === "A"
        ? { label: tr("加入忽略清單"), sub: rules.map((r) => ({ label: <><code>{r.pattern}</code><span className="hint">{r.label}</span></>, onClick: () => addIgnoreAsk(r.pattern) })) }
        : { label: tr("加入忽略清單…"), onClick: () => setIgnoreUI({ path: t.path, x, y }) },
      { label: tr("檔案歷史"), onClick: () => go("history"), disabled: lim.history },
      { label: tr("逐行追溯"), onClick: () => go("blame"), disabled: lim.blame },
      { sep: true },
      { label: tr("複製路徑"), onClick: () => copy(t.path) },
      { label: tr("複製完整路徑"), onClick: () => copy(fullPath(repo.root, t.path)) },
    ] });
  };

  // ---------- 指令面板（C：工具列搜尋框展開）與快捷鍵 ----------
  const searchRef = useRef<HTMLInputElement>(null);
  const [palOpen, setPalOpen] = useState(false);
  const [palSel, setPalSel] = useState(0);
  const [recent, setRecent] = useState(loadRecent);
  const [sheet, setSheet] = useState(false);
  const mac = isMac();
  const pullNow = () => repo && run("pull", () => api.pull(repo.root), netToast("pull", pushTarget, netLogin));
  const stashAsk = () => repo && setDialog({
    kind: "prompt", title: tr("暫存目前的變更"), text: tr("包含未追蹤的檔案。可以留空。"), placeholder: tr("說明（選填）"), ok: tr("暫存"), optional: true,
    onOk: (m) => run("stash", () => api.stashPush(repo.root, m.trim() || null), tr("已暫存")),
  });
  const startCommit = () => {
    setSelected(WIP);
    setTimeout(() => document.querySelector<HTMLInputElement>(".commitbox input")?.focus(), 50);
  };
  const headUp = refs?.refs.find((r) => r.kind === "local" && r.name === refs.headBranch)?.upstream;
  type Act = { id: string; label: string; keys?: string; run: () => void; off?: boolean };
  const acts: Act[] = [
    { id: "fetch", label: tr("擷取"), keys: SHORTCUTS.fetch, run: manualFetch, off: !refs?.remotes.length },
    { id: "pull", label: tr("拉取"), keys: SHORTCUTS.pull, run: pullNow, off: !headUp },
    { id: "push", label: tr("推送"), keys: SHORTCUTS.push, run: push, off: !refs?.headBranch },
    { id: "commit", label: tr("提交…"), run: startCommit, off: wipCount === 0 },
    { id: "branch", label: tr("建立分支…"), keys: SHORTCUTS.branch, run: () => newBranch(selected && selected !== WIP ? selected : null) },
    { id: "tidy", label: tr("整理分支…"), run: ops.openTidy, off: !refs },
    { id: "organize", label: tr("整理提交…"), run: () => org.open(), off: !org.count },
    { id: "worktree", label: tr("新增工作樹…"), run: ops.openAdd, off: !refs },
    { id: "stash", label: tr("暫存目前的變更…"), keys: SHORTCUTS.stash, run: stashAsk, off: wipCount === 0 },
    { id: "pop", label: tr("取出最新的暫存"), run: () => refs?.stashes[0] && applyStash(refs.stashes[0], false), off: !refs?.stashes.length },
    { id: "undo", label: tr("復原上一步"), keys: "Ctrl+Z", run: () => undoSteps_(1), off: !nextUndo },
    { id: "redo", label: tr("重做"), keys: "Ctrl+Shift+Z", run: () => redoN(1), off: !nextRedo },
    { id: "search", label: tr("搜尋提交"), keys: SHORTCUTS.search, run: () => searchRef.current?.focus() },
    { id: "settings", label: tr("開啟設定"), keys: SHORTCUTS.settings, run: () => onSettings() },
    { id: "shortcuts", label: tr("快捷鍵一覽"), keys: SHORTCUTS.shortcuts, run: () => setSheet(true) },
  ];
  const commitItems = useMemo(() => commits.map((c): PalItem => (
    { id: "c:" + c.hash, group: "commit", label: c.subject, sub: `${c.hash.slice(0, 7)} · ${relTime(c.time)}`, hay: `${c.hash} ${c.author}` })), [commits]);
  const palItems: PalItem[] = [];
  const palRuns = new Map<string, () => void>();
  if (palOpen) {
    for (const a of acts) if (!a.off) { palItems.push({ id: "act:" + a.id, group: "act", label: a.label, keys: a.keys }); palRuns.set("act:" + a.id, a.run); }
    for (const r of refs?.refs ?? []) {
      if (r.kind === "remote" && r.remoteHead) continue;
      const id = `br:${r.kind}:${r.name}`;
      const cur = r.kind === "local" && r.name === refs?.headBranch;
      const ab = [r.ahead ? tr("領先 {n}", { n: r.ahead }) : "", r.behind ? tr("落後 {n}", { n: r.behind }) : ""].filter(Boolean).join(" ");
      palItems.push({ id, group: "branch", label: r.name,
        sub: r.kind === "tag" ? tr("標籤") : r.kind === "remote" ? tr("遠端") : cur ? tr("目前分支") : [tr("本機"), ab].filter(Boolean).join(" · ") });
      palRuns.set(id, r.kind === "tag" || cur ? () => jump(r.hash) : () => checkoutRef(r));
    }
    palItems.push(...commitItems);
    if (status) {
      const w = wipFiles(status);
      for (const f of [...w.conflicts, ...w.unstaged, ...w.staged]) {
        const id = "f:" + f.key;
        palItems.push({ id, group: "file", label: f.path, sub: f.kind === "conflict" ? tr("衝突") : f.kind === "staged" ? tr("已暫存") : f.untracked ? tr("新檔案") : tr("已修改") });
        palRuns.set(id, () => { setSelected(WIP); if (f.kind === "conflict") openConflict(f.path); else setDiffTarget(wipTarget(f)); });
      }
    }
  }
  const palGroups = palOpen ? paletteResults(palItems, query, recent) : [];
  const palFlat = palGroups.flatMap((g) => g.items);
  const closePal = () => { setPalOpen(false); searchRef.current?.blur(); };
  const palPick = (h: PalHit) => {
    const id = h.item.id;
    const go = id.startsWith("c:") ? () => jump(id.slice(2)) : palRuns.get(id);
    const next = pushRecent(recent, id);
    setRecent(next);
    saveRecent(next);
    // 選提交時保留搜尋字（提交圖繼續標示）；其他的清掉
    if (!id.startsWith("c:")) setQuery("");
    closePal();
    go?.();
  };
  useEffect(() => { setPalSel(0); }, [query]);
  // 選到的那一列捲進畫面
  useEffect(() => { document.querySelector(".palette [data-sel]")?.scrollIntoView({ block: "nearest" }); }, [palSel]);
  const openPal = () => {
    const el = searchRef.current;
    if (!el) return;
    el.focus();
    el.select();
    setPalOpen(true);
  };
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const id = matchShortcut(e, mac);
      if (!id || id === "settings") return; // 設定由 App 處理，沒開儲存庫時也能用
      e.preventDefault(); // F5 不要重新載入畫面
      if (id === "palette" || id === "search") return openPal();
      if (id === "shortcuts") return setSheet((v) => !v);
      if (busy || dialog || merging || acting || rejected || undoAsk || sheet || org.opened) return;
      const a = acts.find((x) => x.id === id);
      if (a && !a.off) a.run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ---------- 畫面 ----------
  if (missing !== null) return (
    <TabFrame view={tabView} tabs={tabs} side={panes.side}>
      <div className="missing-repo">
        <h3>{tr("找不到這個儲存庫")}</h3>
        <div className="path">{root}</div>
        <div className="why">{missing}</div>
        <div className="acts">
          <button className="btn" onClick={onClose}>{tr("移除分頁")}</button>
          <button className="btn pri" onClick={() => setAttempt((n) => n + 1)}>{tr("重試")}</button>
        </div>
      </div>
    </TabFrame>
  );
  if (!repo) return <TabFrame view={tabView} tabs={tabs} side={panes.side}><div className="loading">{tr("讀取中…")}</div></TabFrame>;

  const selCommit = selected && selected !== WIP ? byHash.get(selected) : undefined;
  const selStash = selected ? refs?.stashes.find((s) => s.hash === selected) : undefined;

  const headRef = refs?.refs.find((r) => r.kind === "local" && r.name === refs.headBranch);
  const undoKey = isMac() ? "⌘" : "Ctrl+";
  const undoHist = (compact: boolean, detail?: boolean) => (
    <UndoHistory steps={compact && !undoAll ? undoSteps.slice(0, 8) : undoSteps} compact={compact} detail={detail} busy={!!busy}
      onBack={onBack} onRedoTo={onRedoTo} />
  );
  const undoPanel = undoView === "C" && undoOpen;
  const tbBtn = (key: string, label: string, Icon: typeof IcPull, onClick: () => void, badge?: number | string, disabled?: boolean, x?: { sub?: string; warn?: boolean; spin?: boolean; title?: string }) => (
    <button className={`tb${busy === key || x?.spin ? " busy" : ""}`} onClick={onClick} disabled={!!busy || disabled} title={x?.title}>
      <Icon />{label}{x?.sub !== undefined && <span className={`sub${x.warn ? " warn" : ""}`}>{x.sub || " "}</span>}
      {badge ? <span className={`badge${x?.warn ? " warn" : ""}`}>{badge}</span> : null}
    </button>
  );

  return (
    <div className="shell">
      <div className="toolbar">
        {tabView === "B" ? tabs : (
          <div className="tb-group" onClick={(e) => setMenu({ x: e.clientX, y: e.clientY + 12, items: repoMenu })}>
            <small>{tr("儲存庫")}</small><span>{repo.name}</span>
          </div>
        )}
        <div className="tb-group" onClick={(e) => refs && setMenu({ x: e.clientX, y: e.clientY + 12, items: [
          { title: tr("切換分支") },
          ...refs.refs.filter((r) => r.kind === "local").map((r) => ({ label: r.name, on: r.name === refs.headBranch, onClick: () => r.name !== refs.headBranch && checkoutRef(r) })),
          { sep: true },
          { label: tr("建立分支…"), onClick: () => newBranch(null) },
        ] })}>
          <small>{tr("分支")}</small><span>{refs?.headBranch ?? (refs?.headHash ? tr("分離於 {v}", { v: refs.headHash.slice(0, 7) }) : "—")}</span>
        </div>
        <div className="undo-split" ref={undoRef}>
          <button className={`tb${busy === "undo" ? " busy" : ""}`} disabled={!nextUndo || !!busy} title={nextUndo ? tr("復原：{step}（{key}Z）", { step: stepPlain(nextUndo), key: undoKey }) : tr("沒有可以復原的步驟")}
            onClick={() => undoSteps_(1)}><IcUndo />{tr("復原")}</button>
          {undoView === "A" && <span className={`dd${undoOpen ? " on" : ""}`} title={tr("操作歷史")} onClick={() => setUndoOpen(!undoOpen)}>▾</span>}
          {undoView === "A" && undoOpen && (
            <div className="undo-drop">
              <div className="hd">{tr("操作歷史")}<span className="r">{tr("滑過一步可以退回到它之前")}</span></div>
              {undoHist(false)}
            </div>
          )}
        </div>
        <button className={`tb${busy === "redo" ? " busy" : ""}`} disabled={!nextRedo || !!busy} title={nextRedo ? tr("重做：{step}（⇧{key}Z）", { step: stepPlain(nextRedo), key: undoKey }) : tr("沒有可以重做的步驟")}
          onClick={() => redoN(1)}><IcRedo />{tr("重做")}</button>
        {undoView === "C" && <button className={`tb${undoOpen ? " on" : ""}`} onClick={() => setUndoOpen(!undoOpen)}><IcHistory />{tr("歷史")}</button>}
        <span className="vsep" />
        {tbBtn("fetch", tr("擷取"), IcFetch, manualFetch, fetchSt.problem ? "!" : undefined, false, {
          sub: fetchSub(fetchSt, Date.now()), warn: !!fetchSt.problem, spin: fetchSt.busy,
          title: fetchSt.problem === "auth" ? tr("自動擷取需要登入，已暫停；按一下手動擷取") : fetchSt.problem ? tr("上次擷取失敗；按一下再試") : fetchInterval ? tr("每 {fetchInterval} 分鐘自動擷取", { fetchInterval }) : tr("自動擷取已關閉（可在設定 → 同步開啟）"),
        })}
        {tbBtn("pull", tr("拉取"), IcPull, pullNow, status?.behind || headRef?.behind, !headRef?.upstream)}
        {tbBtn("push", tr("推送"), IcPush, push, status?.ahead || headRef?.ahead, !refs?.headBranch)}
        {org.count > 0 && tbBtn("organize", tr("整理提交"), IcOrganize, () => org.open(), org.count, org.opened, { title: tr("合併、改訊息、調順序或丟掉還沒推送的提交") })}
        {ghOrigin && <AccountChip gh={gh} onChanged={reloadGh} toast={toast} />}
        {tbBtn("branch", tr("分支"), IcBranch, () => newBranch(selCommit ? selCommit.hash : null))}
        {tbBtn("stash", tr("暫存"), IcStash, stashAsk, undefined, wipCount === 0)}
        {tbBtn("pop", tr("取出"), IcPop, () => refs?.stashes[0] && applyStash(refs.stashes[0], false), undefined, !refs?.stashes.length)}
        <div className="spacer" />
        <div className={`search${palOpen ? " open" : ""}`}>
          <IcSearch width={14} height={14} />
          <input ref={searchRef} placeholder={palOpen ? tr("搜尋提交，或打 > 執行動作、@ 找分支") : tr("搜尋提交訊息、作者、編號")} value={query} spellCheck={false}
            onChange={(e) => { setQuery(e.target.value); setPalOpen(true); }}
            onFocus={() => setPalOpen(true)} onBlur={() => setPalOpen(false)}
            onKeyDown={(e) => {
              if (e.key === "Escape") { if (palOpen) closePal(); else setQuery(""); return; }
              if (palOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                e.preventDefault();
                const n = palFlat.length;
                if (n) setPalSel((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                return;
              }
              if (e.key !== "Enter") return;
              if (palOpen && palFlat[palSel]) return palPick(palFlat[palSel]);
              // 面板關著時 Enter 照舊跳到下一個符合的提交
              if (matches?.size) {
                const i = rows.findIndex((r) => r.hash === selected);
                const next = rows.find((r, k) => k > i && matches.has(r.hash)) ?? rows.find((r) => matches.has(r.hash));
                if (next) jump(next.hash);
              }
            }} />
          {matches && <span className="count">{tr("{size} 筆", { size: matches.size })}</span>}
          {!palOpen && !query && <span className="key-hint"><kbd>{mac ? "⌘" : "Ctrl"}</kbd><kbd>P</kbd></span>}
          {palOpen && <PaletteList groups={palGroups} sel={palSel} mac={mac} empty={!query.trim()} onPick={palPick} onHover={setPalSel} />}
        </div>
        <button className="tb tb-lang" title={tr("介面語言")} onClick={(e) => setMenu({ x: e.clientX, y: e.clientY + 12, items: [
          { title: tr("介面語言") },
          ...LANG_ORDER.map((l) => ({ label: langLabel(l, sysLang()), on: loadLang() === l, onClick: () => switchLang(l) })),
        ] })}><IcGlobe />{localeShort()}</button>
        <UpdatePill />
        <button className="tb" title={tr("設定")} onClick={() => onSettings()}><IcPalette />{tr("設定")}</button>
      </div>

      <div className="main" style={{ gridTemplateColumns: `${panes.side}px minmax(0, 1fr) ${panes.detail}px${undoPanel ? " 380px" : ""}` }}>
        <Resizer style={{ left: panes.side }} value={panes.side} min={160} max={480}
          onChange={(v) => setPanes({ ...panes, side: v })} onReset={() => setPanes({ ...panes, side: 230 })} />
        <Resizer style={{ left: `calc(100% - ${panes.detail + (undoPanel ? 380 : 0)}px)` }} dir={-1} value={panes.detail} min={280} max={760}
          onChange={(v) => setPanes({ ...panes, detail: v })} onReset={() => setPanes({ ...panes, detail: 360 })} />
        {refs ? (
          <Sidebar top={tabView === "C" ? tabs : null} refs={refs} colorOf={colorOf} focusTip={focusTip}
            selected={ops.selected} onMultiClick={ops.multiClick} usedBy={ops.usedBy}
            worktrees={{ ...ops.worktreeProps, onMenu: (w, x, y) => setMenu(ops.worktreeProps.onMenu(w, x, y)) }}
            onClickRef={(r) => { ops.plainClick(r); setFocusTip((f) => (f === r.hash ? null : r.hash)); jump(r.hash); setDiffTarget(null); }}
            onCheckout={checkoutRef} remoteTags={remoteTags} editing={refEdit.sideSlot}
            hidden={hidden} onToggleHidden={(names) => setHidden((h) => toggleHidden(h, names))}
            onBranchMenu={(r, x, y) => setMenu({ x, y, items: ops.multiMenu(r) ?? (r.kind === "tag" ? [
              { label: tr("切換到這個標籤（分離 HEAD）"), onClick: () => run("checkout", () => api.checkout(repo!.root, r.hash), tr("已切換到 {name}", { name: r.name })) },
              { label: tr("從這裡建立分支…"), onClick: () => newBranch(r.hash) },
              { sep: true },
              ...(refs.remotes.length && !remoteTags?.has(r.name)
                ? [{ label: tr("推送到 {v}", { v: refs.remotes.includes("origin") ? "origin" : refs.remotes[0] }), onClick: () => run("tag", async () => {
                    const rm = await api.pushTag(repo!.root, r.name);
                    toast(tr("已把 {name} 推送到 {rm}", { name: r.name, rm }));
                  }) }] : []),
              { label: tr("複製名稱"), onClick: () => copy(r.name) },
              { sep: true },
              { label: tr("刪除標籤…"), onClick: () => refEdit.start({ kind: "deleteTag", ref: r }), danger: true },
            ] : [
              { label: tr("切換到這個分支"), onClick: () => checkoutRef(r) },
              { label: tr("從這裡建立分支…"), onClick: () => newBranch(r.hash) },
              { label: tr("在這裡加標籤…"), onClick: () => refEdit.start({ kind: "tag", target: r.hash, title: r.name, subject: byHash.get(r.hash)?.subject }) },
              ...(r.kind === "local" && connected(prs.forge) ? [{ label: tr("為這個分支開 PR…"), onClick: () => setPrOpen({ kind: "create", head: r.name }) }] : []),
              { sep: true },
              ...(r.kind === "local" ? [
                { label: tr("改名…"), onClick: () => refEdit.start({ kind: "rename", ref: r }) },
                refs.refs.some((x) => x.kind === "remote")
                  ? { label: tr("設定上游…"), onClick: () => refEdit.start({ kind: "upstream", ref: r }) }
                  : { label: tr("設定上游…"), onClick: () => {}, disabled: tr("還沒有遠端分支，先推送一次") },
              ] : []),
              { label: tr("複製名稱"), onClick: () => copy(r.name) },
              ...(r.kind === "remote" || (r.kind === "local" && r.name !== refs.headBranch)
                ? [{ sep: true } as MenuItem, { label: tr("刪除分支…"), onClick: () => deleteRef(r) }] : []),
              ...ops.extraBranchItems(r),
            ]) })}
            undoSlot={undoView === "B" ? { count: undoSteps.length, body: <>
              {undoHist(true)}
              {undoSteps.length > 8 && <div className="undo-more" onClick={() => setUndoAll(!undoAll)}>{undoAll ? tr("收起") : tr("顯示全部（最多 50 步）")}</div>}
            </> } : undefined}
            extra={<PrList state={prs} selected={prOpen?.kind === "detail" ? prOpen.number : null} onOpen={openPr} onNew={() => setPrOpen({ kind: "create", head: null })} onSettings={() => onSettings("acct")} />}
            stash={{
              selected: selStash?.hash ?? null,
              onSelect: (s) => { selectRow(s.hash); if (stashView === "B") setScrollTo({ hash: s.hash, n: Date.now() }); },
              onPop: (s) => applyStash(s, false),
              onMenu: stashMenu,
              acts: stashView === "A" ? { onApply: (s) => applyStash(s, true), onDrop: dropStash } : undefined,
              inline: stashView === "C" && selStash ? (
                <StashInline repo={repo.root} stash={selStash} selectedKey={diffTarget?.key ?? null} busy={!!busy} acts={stashActs}
                  onFile={(f) => setDiffTarget(stashTarget(f))} />
              ) : undefined,
            }} />
        ) : <div className="side">{tabView === "C" ? tabs : null}</div>}

        <div className={`center${org.center ? " org-dim" : ""}`}>
          {org.center}
          {refs && status ? (
            <CommitGraph rows={rows} layout={graph.rows} maxLanes={graph.maxLanes} theme={T} pills={pills}
              selected={selected} focus={focus} matches={matches} wipText={tr("{wipCount} 個檔案已變更", { wipCount })} scrollTo={scrollTo}
              onSelect={selectRow} onMove={move} onPill={onPill} onContext={onContext} prOf={prOf} onPr={openPr}
              cols={cols} onCols={setCols} slot={refEdit.graphSlot} onNearEnd={onNearEnd}
              headNote={loadNote} tail={loadTail} />
          ) : <div className="loading">{tr("讀取中…")}</div>}
          {matches && more && (
            <div className="load-hint"><span>{searchHint(matches.size, commits.length)}</span>
              <button className="btn pri" disabled={loadingMore} onClick={() => loadMore(true)}>{loadingMore ? tr("載入中…") : tr("搜尋全部歷史")}</button></div>
          )}
          {loadingMore && <div className="load-bar" />}
          {diffTarget?.key.startsWith("c:") ? (
            <ConflictEditor active={active} path={diffTarget.path} load={conflictLoad} operation={status?.operation ?? null} headBranch={refs?.headBranch ?? null}
              defaultView={conflictView} busy={!!busy} onClose={() => setDiffTarget(null)}
              onSave={(text) => resolved(() => api.resolveConflict(repo.root, diffTarget.path, text))}
              onSide={(side) => resolved(() => api.resolveSide(repo.root, diffTarget.path, side))} />
          ) : fileOverlay ? fileOverlay.center : diffTarget && (
            <DiffView active={active} path={diffTarget.path} label={diffTarget.label} load={diffLoad} canIgnoreWs ops={diffTarget.ops} busy={!!busy} onApply={applyLines} onClose={() => setDiffTarget(null)} tabs={fileTabs} />
          )}
          {acting && mergeView === "C" && (
            <ActionConfirm active={active} view={mergeView} kind={acting.kind} preview={acting.preview} sha={acting.sha} mode={acting.mode}
              dirty={acting.preview.dirtyFiles.length > 0} anchor={acting.anchor} color={refs?.headBranch ? tipColor(refs.headBranch) : "var(--muted)"}
              busy={!!busy} onMode={(mode) => setActing({ ...acting, mode })} onOk={doAction} onClose={() => setActing(null)} />
          )}
          {rejected && mergeView === "C" && (
            <PushRejected active={active} view={mergeView} rejection={rejected} busy={!!busy}
              onForce={forcePush} onPull={pullInstead} onClose={() => setRejected(null)} />
          )}
          {merging && mergeView === "C" && (
            <MergeConfirm active={active} view="C" source={merging.source} target={merging.target} preview={merging.preview}
              head={refs?.headBranch ?? null} anchor={merging.anchor} sColor={tipColor(merging.source)} tColor={tipColor(merging.target)}
              busy={!!busy} onOk={doMerge} onClose={() => setMerging(null)}
              remote={!!refs?.refs.some((r) => r.kind === "remote" && r.name === merging.source)} />
          )}
          {prView === "B" && prPane && <PrFrame view="B" active={active} onClose={closePr}>{prPane}</PrFrame>}
        </div>

        <div className="detail">
          {org.detail ? org.detail : prView === "A" && prPane ? <PrFrame view="A" active={active} onClose={closePr}>{prPane}</PrFrame> : (
            <>
          {fileOverlay?.detail ? fileOverlay.detail : selected === WIP && status ? (
            <WipDetail status={status} headBranch={refs?.headBranch ?? null} treeMode={treeMode} setTreeMode={setTreeMode}
              selectedKey={diffTarget?.key ?? null} busy={!!busy}
              summary={summary} setSummary={setSummary} description={description} setDescription={setDescription} amend={amend} setAmend={setAmend}
              onAbort={abortOp} onContinue={continueOp}
              note={status.operation && autoStash ? (autoStash.message.includes(ACTION_STASH_MSG) ? tr("操作前的變更存在暫存區，完成或中止後會問你要不要取出") : tr("合併前的變更存在暫存區，完成或中止合併後會問你要不要取出")) : undefined}
              onFile={(f) => f.kind === "conflict" ? openConflict(f.path) : setDiffTarget(wipTarget(f))}
              onFileMenu={(f, x, y) => f.kind !== "conflict" && fileMenu(wipTarget(f), x, y)}
              onStage={(p) => run("stage", () => api.stage(repo.root, p))}
              onUnstage={(p) => run("unstage", () => api.unstage(repo.root, p))}
              onUnresolve={(p) => run("unresolve", () => api.unresolve(repo.root, [p]), tr("{p} 已回到衝突，點它重新解決", { p }))}
              onDiscard={discard} onCommit={doCommit} />
          ) : selStash && stashView !== "C" ? (
            <StashDetail repo={repo.root} stash={selStash} treeMode={treeMode} selectedKey={diffTarget?.key ?? null} busy={!!busy} acts={stashActs}
              onFile={(f) => setDiffTarget(stashTarget(f))} onJump={jump} onCopy={copy} />
          ) : selStash ? (
            <div className="empty" style={{ padding: 24 }}>{tr("暫存的內容在左側展開，點檔案看差異")}</div>
          ) : selCommit ? (
            <CommitDetail repo={repo.root} commit={selCommit} treeMode={treeMode} setTreeMode={setTreeMode}
              selectedKey={diffTarget?.key ?? null}
              onFile={(f) => setDiffTarget(commitTarget(f, selCommit.hash))}
              onFileMenu={(f: FileChange, x, y) => fileMenu(commitTarget(f, selCommit.hash), x, y)}
              onJump={jump} onCopy={copy} />
          ) : (
            <div className="empty" style={{ padding: 24 }}>{tr("選一個提交查看內容")}{wipCount > 0 ? tr("，或點最上面的「進行中的變更」") : ""}</div>
          )}
            </>
          )}
        </div>
        {undoPanel && (
          <div className="undo-panel">
            <div className="ph"><IcHistory width={16} height={16} /><b>{tr("操作歷史")}</b><span className="x" onClick={() => setUndoOpen(false)}>✕</span></div>
            <div className="pb">{undoHist(false, true)}</div>
          </div>
        )}
      </div>

      {acting && mergeView !== "C" && (
        <ActionConfirm active={active} view={mergeView} kind={acting.kind} preview={acting.preview} sha={acting.sha} mode={acting.mode}
          dirty={acting.preview.dirtyFiles.length > 0} anchor={acting.anchor} color={refs?.headBranch ? tipColor(refs.headBranch) : "var(--muted)"}
          busy={!!busy} onMode={(mode) => setActing({ ...acting, mode })} onOk={doAction} onClose={() => setActing(null)} />
      )}
      {rejected && mergeView !== "C" && (
        <PushRejected active={active} view={mergeView} rejection={rejected} busy={!!busy}
          onForce={forcePush} onPull={pullInstead} onClose={() => setRejected(null)} />
      )}
      {merging && mergeView !== "C" && (
        <MergeConfirm active={active} view={mergeView} source={merging.source} target={merging.target} preview={merging.preview}
              head={refs?.headBranch ?? null} anchor={merging.anchor} sColor={tipColor(merging.source)} tColor={tipColor(merging.target)}
              busy={!!busy} onOk={doMerge} onClose={() => setMerging(null)}
              remote={!!refs?.refs.some((r) => r.kind === "remote" && r.name === merging.source)} />
      )}
      {prView === "C" && prPane && <PrFrame view="C" active={active} onClose={closePr} list={prOpen?.kind === "create" ? undefined : prList}>{prPane}</PrFrame>}
      {dragHint}
      {undoAsk?.kind === "back" && (
        <BackConfirm active={active} steps={undoAsk.steps} onCancel={() => setUndoAsk(null)}
          onOk={() => { const n = undoAsk.steps.length; setUndoAsk(null); undoSteps_(n); }} />
      )}
      {undoAsk?.kind === "pushed" && (
        <PushedChoice active={active} step={undoAsk.step} canRevert={undoAsk.canRevert} onPick={pickWay} onCancel={() => setUndoAsk(null)} />
      )}
      {publishing && repo && refs?.headBranch && (
        <PublishRepo root={repo.root} branch={refs.headBranch} hasCommits={!!refs.headHash} gh={gh} active={active}
          onClose={() => setPublishing(false)} onSettings={() => onSettings("acct")}
          onDone={(msg) => {
            setPublishing(false);
            toast(msg);
            refresh(repo.root).catch((e) => toast(errText(e), true));
            prs.refresh();
          }} />
      )}
      {org.overlay}
      {dialog && <Dialog spec={dialog} onClose={closeDialog} />}
      {ops.nodes}
      {sheet && <ShortcutSheet mac={mac} onClose={() => setSheet(false)} />}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      {ignoreUI && repo && (fileMenuView === "C"
        ? <IgnoreCard repo={repo.root} rules={ignoreRules(ignoreUI.path)} x={ignoreUI.x} y={ignoreUI.y} onAdd={addIgnore} onClose={closeIgnore} />
        : <IgnoreDialog repo={repo.root} rules={ignoreRules(ignoreUI.path)} onAdd={addIgnore} onClose={closeIgnore} />)}
      {refEdit.layer}
    </div>
  );
}
