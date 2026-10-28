import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api, AUTO_STASH_MSG, errText, MARKERS_ERR, type Commit, type DiffMode, type MergePreview, type Ref, type RepoInfo, type Refs, type Status } from "./api";
import { focusBranch, layoutGraph } from "./graph";
import { THEMES, THEME_ORDER, loadTheme, saveTheme, type ThemeId } from "./themes";
import { CommitGraph, DEFAULT_COLS, type GraphCols, type GraphRowData, type Pill } from "./components/CommitGraph";
import { CommitDetail, WipDetail, type TreeMode, type WipFile } from "./components/Detail";
import { DiffView, type LineOp } from "./components/DiffView";
import { ConflictEditor } from "./components/ConflictEditor";
import { CONFLICT_VIEWS, loadConflictView, saveConflictView, type ConflictView } from "./conflict";
import { wipFiles } from "./wip";
import { canDrop, MERGE_VIEWS, loadMergeView, saveMergeView, type MergeView } from "./merge";
import { MergeConfirm } from "./components/MergeConfirm";
import { useBranchDrag } from "./components/useBranchDrag";
import { Sidebar } from "./components/Sidebar";
import { Welcome } from "./components/Welcome";
import { addRecent, removeRecent, sameRoot, type RecentRepo } from "./recent";
import { baseTip as baseTipOf, groupPills, searchCommits } from "./refs";
import { Dialog, Menu, Resizer, Toasts, type DialogSpec, type MenuItem, type Toast } from "./components/ui";
import { IcBranch, IcFetch, IcPalette, IcPop, IcPull, IcPush, IcSearch, IcStash } from "./components/icons";

const LIMIT = 5000;
const WIP = "WIP";

interface DiffTarget { key: string; mode: DiffMode; path: string; origPath: string | null; hash?: string; label: string; ops?: "unstaged" | "staged" | "untracked" }

function store<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function save(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* 忽略 */ }
}

export default function App() {
  const [themeId, setThemeId] = useState<ThemeId>(loadTheme);
  const T = THEMES[themeId];
  useEffect(() => {
    document.documentElement.dataset.theme = themeId;
    saveTheme(themeId);
  }, [themeId]);

  const [recent, setRecentState] = useState<RecentRepo[]>(() => store("kumiko.recent", []));
  const setRecent = (f: (l: RecentRepo[]) => RecentRepo[]) => setRecentState((l) => { const n = f(l); save("kumiko.recent", n); return n; });
  const [dragging, setDragging] = useState(false);
  const [repo, setRepo] = useState<RepoInfo | null>(null);
  const [commits, setCommits] = useState<Commit[]>([]);
  const [refs, setRefs] = useState<Refs | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [focusTip, setFocusTip] = useState<string | null>(null);
  const [diffTarget, setDiffTarget] = useState<DiffTarget | null>(null);
  const [diffVer, setDiffVer] = useState(0);
  const [panes, setPanesState] = useState(() => ({ side: 230, detail: 360, ...store<Partial<{ side: number; detail: number }>>("kumiko.panes", {}) }));
  const setPanes = (p: { side: number; detail: number }) => { setPanesState(p); save("kumiko.panes", p); };
  const [cols, setColsState] = useState<GraphCols>(() => ({ ...DEFAULT_COLS, ...store<Partial<GraphCols>>("kumiko.cols", {}) }));
  const setCols = useCallback((c: GraphCols) => { setColsState(c); save("kumiko.cols", c); }, []);
  const [conflictView, setConflictViewState] = useState<ConflictView>(loadConflictView);
  const setConflictView = (v: ConflictView) => { setConflictViewState(v); saveConflictView(v); };
  const [mergeView, setMergeViewState] = useState<MergeView>(loadMergeView);
  const setMergeView = (v: MergeView) => { setMergeViewState(v); saveMergeView(v); };
  const [merging, setMerging] = useState<{ source: string; target: string; preview: MergePreview; anchor: DOMRect } | null>(null);
  const [treeMode, setTreeModeState] = useState<TreeMode>(() => store("kumiko.treeMode", "tree"));
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dialog, setDialog] = useState<DialogSpec | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [scrollTo, setScrollTo] = useState<{ hash: string; n: number } | null>(null);
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [amend, setAmend] = useState(false);
  const sig = useRef("");

  const setTreeMode = (m: TreeMode) => { setTreeModeState(m); save("kumiko.treeMode", m); };
  const toast = useCallback((text: string, err = false) => {
    const id = Date.now() + Math.random();
    setToasts((l) => [...l, { id, text, err }]);
    setTimeout(() => setToasts((l) => l.filter((t) => t.id !== id)), err ? 9000 : 3500);
  }, []);
  const jump = useCallback((hash: string) => { setSelected(hash); setScrollTo({ hash, n: Date.now() }); }, []);

  // ---------- 讀取 ----------
  const refresh = useCallback(async (root: string) => {
    const [c, r, s] = await Promise.all([api.log(root, LIMIT), api.refs(root), api.status(root)]);
    sig.current = JSON.stringify([r.headHash, r.refs.map((x) => x.name + x.hash), r.stashes.length]);
    setCommits(c); setRefs(r); setStatus(s);
  }, []);

  // 輪詢：狀態每 4 秒；參照變了（外部提交、切換分支）才重讀提交記錄
  const poll = useCallback(async (root: string) => {
    const [r, s] = await Promise.all([api.refs(root), api.status(root)]);
    setStatus((old) => (JSON.stringify(old) === JSON.stringify(s) ? old : s));
    const ns = JSON.stringify([r.headHash, r.refs.map((x) => x.name + x.hash), r.stashes.length]);
    if (ns !== sig.current) {
      sig.current = ns;
      setRefs(r);
      setCommits(await api.log(root, LIMIT));
    }
  }, []);

  useEffect(() => {
    if (!repo) return;
    let stop = false;
    const tick = () => { if (!stop && document.visibilityState === "visible") poll(repo.root).catch(() => {}); };
    const t = setInterval(tick, 4000);
    window.addEventListener("focus", tick);
    return () => { stop = true; clearInterval(t); window.removeEventListener("focus", tick); };
  }, [repo, poll]);

  const openRepo = useCallback(async (path: string) => {
    try {
      const info = await api.openRepo(path);
      setRepo(info);
      setSelected(null); setFocusTip(null); setDiffTarget(null); setQuery("");
      setCommits([]); setRefs(null); setStatus(null);
      setRecent((l) => addRecent(l, info, Date.now()));
      getCurrentWindow().setTitle(`${info.name} — Kumiko`).catch(() => {});
      await refresh(info.root);
    } catch (e) {
      toast(errText(e), true);
    }
  }, [refresh, toast]);

  // 拖資料夾進視窗就開啟；Ctrl+O 開啟對話框
  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent((e) => {
      const p = e.payload;
      if (p.type === "enter" || p.type === "over") setDragging(true);
      else if (p.type === "leave") setDragging(false);
      else if (p.type === "drop") { setDragging(false); if (p.paths[0]) openRepo(p.paths[0]); }
    });
    return () => { un.then((f) => f()).catch(() => {}); };
  }, [openRepo]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "o") { e.preventDefault(); pickRepo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const pickRepo = async () => {
    const dir = await open({ directory: true, title: "選擇 git 儲存庫資料夾" });
    if (typeof dir === "string") openRepo(dir);
  };

  // ---------- 衍生資料 ----------
  const wipCount = status ? new Set(status.entries.map((e) => e.path)).size : 0;
  const rows: GraphRowData[] = useMemo(() => {
    const list: GraphRowData[] = commits.map((c) => ({ hash: c.hash, parents: c.parents, commit: c }));
    if (wipCount > 0 || commits.length === 0) {
      const head = refs?.headHash;
      list.unshift({ hash: WIP, parents: head ? [head] : [], wip: true });
    }
    return list;
  }, [commits, wipCount > 0, refs?.headHash]); // eslint-disable-line react-hooks/exhaustive-deps
  const graph = useMemo(() => layoutGraph(rows), [rows]);
  const parentsOf = useMemo(() => new Map(commits.map((c) => [c.hash, c.parents])), [commits]);
  const byHash = useMemo(() => new Map(commits.map((c) => [c.hash, c])), [commits]);
  const colOf = useMemo(() => new Map(rows.map((r, i) => [r.hash, graph.rows[i].col])), [rows, graph]);
  const colorOf = useCallback((h: string) => { const c = colOf.get(h); return c === undefined ? "var(--muted)" : T.palette[c % T.palette.length]; }, [colOf, T]);

  const pills = useMemo(() => groupPills(refs), [refs]);
  const baseTip = useMemo(() => baseTipOf(refs), [refs]);
  const focus = useMemo(() => (focusTip ? focusBranch(focusTip, focusTip === baseTip ? null : baseTip, parentsOf) : null), [focusTip, baseTip, parentsOf]);

  const matches = useMemo(() => searchCommits(commits, query), [query, commits]);

  // ---------- 動作 ----------
  const run = useCallback(async (label: string, fn: () => Promise<unknown>, ok?: string) => {
    if (!repo) return;
    setBusy(label);
    try {
      await fn();
      if (ok) toast(ok);
    } catch (e) {
      toast(errText(e), true);
    } finally {
      setBusy(null);
      refresh(repo.root).catch((e) => toast(errText(e), true));
    }
  }, [repo, refresh, toast]);

  const checkoutRef = (r: Ref) => {
    if (!repo || !refs) return;
    if (r.kind === "local") return run("checkout", () => api.checkout(repo.root, r.name), `已切換到 ${r.name}`);
    if (r.kind === "remote") {
      const short = r.remote ? r.name.slice(r.remote.length + 1) : r.name;
      const local = refs.refs.find((x) => x.kind === "local" && x.name === short);
      return local
        ? run("checkout", () => api.checkout(repo.root, short), `已切換到 ${short}`)
        : run("checkout", () => api.checkoutRemote(repo.root, r.name), `已建立並切換到 ${short}`);
    }
  };

  const newBranch = (start: string | null) => setDialog({
    kind: "prompt", title: "建立分支", text: start ? `從 ${start.slice(0, 7)} 建立並切換過去` : "從目前位置建立並切換過去",
    placeholder: "分支名稱", ok: "建立",
    onOk: (name) => repo && run("branch", () => api.createBranch(repo.root, name, start, true), `已建立 ${name}`),
  });

  const deleteRef = (r: Ref) => {
    if (!repo || !refs) return;
    if (r.kind === "local") {
      setDialog({
        kind: "confirm", danger: true, ok: "刪除",
        title: `刪除分支 ${r.name}？`, text: "只刪本機分支，遠端不受影響。",
        onOk: () => run("delete", async () => {
          try {
            await api.deleteBranch(repo.root, r.name, false);
          } catch (e) {
            if (!errText(e).includes("not fully merged")) throw e;
            setDialog({
              kind: "confirm", danger: true, ok: "強制刪除",
              title: `${r.name} 還沒合併`, text: "這個分支有別的分支沒有的提交，強制刪除後只能從 reflog 找回。",
              onOk: () => run("delete", () => api.deleteBranch(repo.root, r.name, true), `已刪除 ${r.name}`),
            });
            return;
          }
          toast(`已刪除 ${r.name}`);
        }),
      });
    } else if (r.kind === "remote") {
      const branch = r.remote ? r.name.slice(r.remote.length + 1) : r.name;
      setDialog({
        kind: "confirm", danger: true, ok: "刪除遠端分支",
        title: `從 ${r.remote} 刪除 ${branch}？`, text: "會直接刪掉遠端上的分支，其他人也會看不到。",
        onOk: () => run("delete", () => api.deleteRemoteBranch(repo.root, r.remote!, branch), `已從 ${r.remote} 刪除 ${branch}`),
      });
    }
  };

  const selectRow = useCallback((h: string) => {
    setSelected(h);
    setDiffTarget(null);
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
    const c = byHash.get(hash);
    setMenu({ x, y, items: [
      { label: "在這裡建立分支…", onClick: () => newBranch(hash) },
      { label: "切換到這個提交（分離 HEAD）", onClick: () => repo && run("checkout", () => api.checkout(repo.root, hash), `已切換到 ${hash.slice(0, 7)}`) },
      { sep: true },
      { label: "複製提交編號", onClick: () => copy(hash) },
      ...(c ? [{ label: "複製摘要", onClick: () => copy(c.subject) }] : []),
    ] });
  }, [byHash, repo]); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = (t: string) => navigator.clipboard.writeText(t).then(() => toast("已複製")).catch(() => {});

  const doCommit = () => {
    if (!repo || !status) return;
    const msg = description.trim() ? `${summary.trim()}\n\n${description.trim()}` : summary.trim();
    const stagedCount = status.entries.filter((e) => !e.conflicted && e.index !== ".").length;
    const done = () => { setSummary(""); setDescription(""); setAmend(false); toast("已提交"); };
    run("commit", async () => {
      if (stagedCount === 0 && !amend) await api.stage(repo.root, []);
      try {
        await api.commit(repo.root, msg, amend);
      } catch (e) {
        if (!errText(e).startsWith(MARKERS_ERR)) throw e;
        // 衝突標記多半是沒解決完，但也可能是檔案本來就該有，讓使用者決定
        setDialog({
          kind: "confirm", danger: true, ok: "仍要提交",
          title: "檔案裡還有衝突標記", text: `${errText(e)}\n\n通常代表衝突還沒解決完。確定要照樣提交嗎？`,
          onOk: () => run("commit", () => api.commit(repo.root, msg, amend, true).then(done)),
        });
        return;
      }
      done();
    });
  };

  const discard = (files: WipFile[]) => setDialog({
    kind: "confirm", danger: true, ok: "捨棄",
    title: files.length === 1 ? "捨棄這個檔案的變更？" : `捨棄 ${files.length} 個檔案的變更？`,
    text: (files.length <= 6 ? files.map((f) => f.path).join("\n") + "\n\n" : "") + "這個動作無法復原。新增的檔案會被刪除。",
    onOk: () => repo && run("discard", () => api.discard(repo.root, files.filter((f) => !f.untracked).map((f) => f.path), files.filter((f) => f.untracked).map((f) => f.path)), "已捨棄變更"),
  });

  const diffLoad = useCallback(() => {
    const d = diffTarget!;
    return api.diff(repo!.root, d.mode, d.path, d.origPath, d.hash);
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
      if (fresh) setDiffTarget((d) => (d?.key === t!.key ? { ...d, mode: "unstaged", label: "未暫存", ops: "unstaged" } : d));
    }, op === "discard" ? "已捨棄所選的變更" : undefined).then(() => setDiffVer((v) => v + 1));
    if (op !== "discard") return go();
    setDialog({
      kind: "confirm", danger: true, ok: "捨棄",
      title: n === 1 ? "捨棄這一行的變更？" : `捨棄 ${n} 行的變更？`,
      text: "會直接從工作目錄的檔案移除，這個動作無法復原。",
      onOk: go,
    });
  };

  // ---------- 衝突 ----------
  const conflictLoad = useCallback(() => api.conflictFile(repo!.root, diffTarget!.path), [diffTarget, repo]); // eslint-disable-line react-hooks/exhaustive-deps
  const openConflict = (path: string) => setDiffTarget({ key: "c:" + path, path, origPath: null, mode: "unstaged", label: "衝突" });
  // 解決一個檔案後直接打開下一個衝突檔；都解決了就關掉編輯器
  const resolved = (fn: () => Promise<unknown>) => {
    if (!repo || !diffTarget || !status) return;
    const path = diffTarget.path;
    const next = wipFiles(status).conflicts.find((f) => f.path !== path);
    run("resolve", fn, next ? `已解決 ${path}` : "衝突都解決了").then(() => (next ? openConflict(next.path) : setDiffTarget(null)));
  };
  const abortOp = () => repo && status?.operation && setDialog({
    kind: "confirm", danger: true, ok: "中止",
    title: "中止這次操作？", text: "會回到開始之前的狀態，已經解決的衝突也會一起丟掉。",
    onOk: () => run("abort", () => api.abortOperation(repo.root), "已中止").then(() => { setDiffTarget(null); offerPop(); }),
  });
  const continueOp = () => repo && run("continue", () => api.continueOperation(repo.root), status?.operation === "merge" ? "合併完成" : "已繼續").then(offerPop);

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
  function offerPop() {
    if (!repo) return;
    api.refs(repo.root).then((r) => {
      const s = r.stashes.find((x) => x.message.includes(AUTO_STASH_MSG));
      if (s) setDialog({
        kind: "confirm", title: "取出合併前存入的變更？", text: `${s.name}\n${s.message}`, ok: "取出",
        onOk: () => run("pop", () => api.stashPop(repo.root, s.name), "已取出"),
      });
    }).catch(() => {});
  }

  // ---------- 畫面 ----------
  if (!repo) {
    return (
      <>
        <Welcome recent={recent} dragging={dragging} onOpen={openRepo} onPick={pickRepo}
          onRemove={(root) => setRecent((l) => removeRecent(l, root))} />
        <Toasts list={toasts} onDismiss={(id) => setToasts((l) => l.filter((t) => t.id !== id))} />
      </>
    );
  }

  const selCommit = selected && selected !== WIP ? byHash.get(selected) : undefined;
  const headRef = refs?.refs.find((r) => r.kind === "local" && r.name === refs.headBranch);
  const tbBtn = (key: string, label: string, Icon: typeof IcPull, onClick: () => void, badge?: number, disabled?: boolean) => (
    <button className={`tb${busy === key ? " busy" : ""}`} onClick={onClick} disabled={!!busy || disabled}>
      <Icon />{label}{badge ? <span className="badge">{badge}</span> : null}
    </button>
  );

  return (
    <div className="shell">
      <div className="toolbar">
        <div className="tb-group" onClick={(e) => setMenu({ x: e.clientX, y: e.clientY + 12, items: [
          { label: "開啟其他儲存庫…", onClick: pickRepo },
          ...(recent.filter((r) => !sameRoot(r.root, repo.root)).length ? [{ sep: true } as MenuItem, { title: "最近開啟" } as MenuItem] : []),
          ...recent.filter((r) => !sameRoot(r.root, repo.root)).map((r) => ({ label: r.name, onClick: () => openRepo(r.root) })),
          { sep: true },
          { label: "關閉儲存庫", onClick: () => { setRepo(null); getCurrentWindow().setTitle("Kumiko").catch(() => {}); } },
        ] })}>
          <small>儲存庫</small><span>{repo.name}</span>
        </div>
        <div className="tb-group" onClick={(e) => refs && setMenu({ x: e.clientX, y: e.clientY + 12, items: [
          { title: "切換分支" },
          ...refs.refs.filter((r) => r.kind === "local").map((r) => ({ label: r.name, on: r.name === refs.headBranch, onClick: () => r.name !== refs.headBranch && checkoutRef(r) })),
          { sep: true },
          { label: "建立分支…", onClick: () => newBranch(null) },
        ] })}>
          <small>分支</small><span>{refs?.headBranch ?? (refs?.headHash ? `分離於 ${refs.headHash.slice(0, 7)}` : "—")}</span>
        </div>
        {tbBtn("fetch", "擷取", IcFetch, () => run("fetch", () => api.fetch(repo.root), "已擷取所有遠端"))}
        {tbBtn("pull", "拉取", IcPull, () => run("pull", () => api.pull(repo.root), "已拉取"), status?.behind || headRef?.behind, !headRef?.upstream)}
        {tbBtn("push", "推送", IcPush, () => run("push", () => api.push(repo.root), "已推送"), status?.ahead || headRef?.ahead, !refs?.headBranch)}
        {tbBtn("branch", "分支", IcBranch, () => newBranch(selCommit ? selCommit.hash : null))}
        {tbBtn("stash", "暫存", IcStash, () => setDialog({
          kind: "prompt", title: "暫存目前的變更", text: "包含未追蹤的檔案。可以留空。", placeholder: "說明（選填）", ok: "暫存", optional: true,
          onOk: (m) => run("stash", () => api.stashPush(repo.root, m.trim() || null), "已暫存"),
        }), undefined, wipCount === 0)}
        {tbBtn("pop", "取出", IcPop, () => run("pop", () => api.stashPop(repo.root, null), "已取出最新的暫存"), undefined, !refs?.stashes.length)}
        <div className="spacer" />
        <div className="search">
          <IcSearch width={14} height={14} />
          <input placeholder="搜尋提交訊息、作者、編號" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
              if (e.key === "Enter" && matches?.size) {
                const i = rows.findIndex((r) => r.hash === selected);
                const next = rows.find((r, k) => k > i && matches.has(r.hash)) ?? rows.find((r) => matches.has(r.hash));
                if (next) jump(next.hash);
              }
            }} />
          {matches && <span className="count">{matches.size} 筆</span>}
        </div>
        <button className="tb" title="設定" onClick={(e) => setMenu({ x: e.clientX - 180, y: e.clientY + 12, items: [
          { title: "主題" },
          ...THEME_ORDER.map((id) => ({
            on: id === themeId, onClick: () => setThemeId(id),
            label: <><span className="swatch">{THEMES[id].palette.slice(0, 4).map((c) => <i key={c} style={{ background: c }} />)}</span>{THEMES[id].label}</>,
          })),
          { sep: true },
          { title: "衝突編輯器預設版面" },
          ...CONFLICT_VIEWS.map((v) => ({ label: v.label, on: v.id === conflictView, onClick: () => setConflictView(v.id) })),
          { sep: true },
          { title: "拖放合併的確認方式" },
          ...MERGE_VIEWS.map((v) => ({ label: v.label, on: v.id === mergeView, onClick: () => setMergeView(v.id) })),
        ] })}><IcPalette />設定</button>
      </div>

      <div className="main" style={{ gridTemplateColumns: `${panes.side}px minmax(0, 1fr) ${panes.detail}px` }}>
        <Resizer style={{ left: panes.side }} value={panes.side} min={160} max={480}
          onChange={(v) => setPanes({ ...panes, side: v })} onReset={() => setPanes({ ...panes, side: 230 })} />
        <Resizer style={{ left: `calc(100% - ${panes.detail}px)` }} dir={-1} value={panes.detail} min={280} max={760}
          onChange={(v) => setPanes({ ...panes, detail: v })} onReset={() => setPanes({ ...panes, detail: 360 })} />
        {refs ? (
          <Sidebar refs={refs} colorOf={colorOf} focusTip={focusTip}
            onClickRef={(r) => { setFocusTip((f) => (f === r.hash ? null : r.hash)); jump(r.hash); setDiffTarget(null); }}
            onCheckout={checkoutRef}
            onBranchMenu={(r, x, y) => setMenu({ x, y, items: [
              ...(r.kind !== "tag" ? [{ label: "切換到這個分支", onClick: () => checkoutRef(r) }] : []),
              { label: "從這裡建立分支…", onClick: () => newBranch(r.hash) },
              { sep: true },
              { label: "複製名稱", onClick: () => copy(r.name) },
              ...(r.kind === "remote" || (r.kind === "local" && r.name !== refs.headBranch)
                ? [{ sep: true } as MenuItem, { label: "刪除分支…", onClick: () => deleteRef(r) }] : []),
            ] })}
            onStashPop={(s) => setDialog({
              kind: "confirm", title: "取出這個暫存？", text: `${s.name}\n${s.message}`, ok: "取出",
              onOk: () => run("pop", () => api.stashPop(repo.root, s.name), "已取出"),
            })} />
        ) : <div className="side" />}

        <div className="center">
          {refs && status ? (
            <CommitGraph rows={rows} layout={graph.rows} maxLanes={graph.maxLanes} theme={T} pills={pills}
              selected={selected} focus={focus} matches={matches} wipText={`${wipCount} 個檔案已變更`} scrollTo={scrollTo}
              onSelect={selectRow} onMove={move} onPill={onPill} onContext={onContext}
              cols={cols} onCols={setCols} />
          ) : <div className="loading">讀取中…</div>}
          {diffTarget?.key.startsWith("c:") ? (
            <ConflictEditor path={diffTarget.path} load={conflictLoad} operation={status?.operation ?? null} headBranch={refs?.headBranch ?? null}
              defaultView={conflictView} busy={!!busy} onClose={() => setDiffTarget(null)}
              onSave={(text) => resolved(() => api.resolveConflict(repo.root, diffTarget.path, text))}
              onSide={(side) => resolved(() => api.resolveSide(repo.root, diffTarget.path, side))} />
          ) : diffTarget && (
            <DiffView path={diffTarget.path} label={diffTarget.label} load={diffLoad} ops={diffTarget.ops} busy={!!busy} onApply={applyLines} onClose={() => setDiffTarget(null)} />
          )}
          {merging && mergeView === "C" && (
            <MergeConfirm view="C" source={merging.source} target={merging.target} preview={merging.preview}
              head={refs?.headBranch ?? null} anchor={merging.anchor} sColor={tipColor(merging.source)} tColor={tipColor(merging.target)}
              busy={!!busy} onOk={doMerge} onClose={() => setMerging(null)} />
          )}
        </div>

        <div className="detail">
          {selected === WIP && status ? (
            <WipDetail status={status} headBranch={refs?.headBranch ?? null} treeMode={treeMode} setTreeMode={setTreeMode}
              selectedKey={diffTarget?.key ?? null} busy={!!busy}
              summary={summary} setSummary={setSummary} description={description} setDescription={setDescription} amend={amend} setAmend={setAmend}
              onAbort={abortOp} onContinue={continueOp}
              note={status.operation === "merge" && autoStash ? "合併前的變更存在暫存區，完成或中止合併後會問你要不要取出" : undefined}
              onFile={(f) => f.kind === "conflict" ? openConflict(f.path) : setDiffTarget({
                key: f.key, path: f.path, origPath: f.origPath ?? null,
                mode: f.kind === "staged" ? "staged" : f.untracked ? "untracked" : "unstaged",
                label: f.kind === "staged" ? "已暫存" : f.untracked ? "新檔案" : "未暫存",
                ops: f.kind === "staged" ? "staged" : f.untracked ? "untracked" : "unstaged",
              })}
              onStage={(p) => run("stage", () => api.stage(repo.root, p))}
              onUnstage={(p) => run("unstage", () => api.unstage(repo.root, p))}
              onUnresolve={(p) => run("unresolve", () => api.unresolve(repo.root, [p]), `${p} 已回到衝突，點它重新解決`)}
              onDiscard={discard} onCommit={doCommit} />
          ) : selCommit ? (
            <CommitDetail repo={repo.root} commit={selCommit} treeMode={treeMode} setTreeMode={setTreeMode}
              selectedKey={diffTarget?.key ?? null}
              onFile={(f) => setDiffTarget({ key: f.path, path: f.path, origPath: f.origPath, mode: "commit", hash: selCommit.hash, label: selCommit.hash.slice(0, 7) })}
              onJump={jump} onCopy={copy} />
          ) : (
            <div className="empty" style={{ padding: 24 }}>選一個提交查看內容{wipCount > 0 ? "，或點最上面的「進行中的變更」" : ""}</div>
          )}
        </div>
      </div>

      {merging && mergeView !== "C" && (
        <MergeConfirm view={mergeView} source={merging.source} target={merging.target} preview={merging.preview}
              head={refs?.headBranch ?? null} anchor={merging.anchor} sColor={tipColor(merging.source)} tColor={tipColor(merging.target)}
              busy={!!busy} onOk={doMerge} onClose={() => setMerging(null)} />
      )}
      {dragHint}
      {dialog && <Dialog spec={dialog} onClose={() => setDialog(null)} />}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      <Toasts list={toasts} onDismiss={(id) => setToasts((l) => l.filter((t) => t.id !== id))} />
    </div>
  );
}
