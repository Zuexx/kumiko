import { useCallback, useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api, errText } from "./api";
import { THEMES, THEME_ORDER, loadTheme, saveTheme, type ThemeId } from "./themes";
import { DEFAULT_COLS, type GraphCols } from "./components/CommitGraph";
import type { TreeMode } from "./components/Detail";
import { CONFLICT_VIEWS, loadConflictView, saveConflictView, type ConflictView } from "./conflict";
import { MERGE_VIEWS, loadMergeView, saveMergeView, type MergeView } from "./merge";
import { Welcome } from "./components/Welcome";
import { addRecent, removeRecent, sameRoot, type RecentRepo } from "./recent";
import { Toasts, type MenuItem, type Toast } from "./components/ui";
import { RepoView, type Panes } from "./RepoView";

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
  const [root, setRoot] = useState<string | null>(null);
  const [panes, setPanesState] = useState<Panes>(() => ({ side: 230, detail: 360, ...store<Partial<Panes>>("kumiko.panes", {}) }));
  const setPanes = (p: Panes) => { setPanesState(p); save("kumiko.panes", p); };
  const [cols, setColsState] = useState<GraphCols>(() => ({ ...DEFAULT_COLS, ...store<Partial<GraphCols>>("kumiko.cols", {}) }));
  const setCols = useCallback((c: GraphCols) => { setColsState(c); save("kumiko.cols", c); }, []);
  const [conflictView, setConflictViewState] = useState<ConflictView>(loadConflictView);
  const setConflictView = (v: ConflictView) => { setConflictViewState(v); saveConflictView(v); };
  const [mergeView, setMergeViewState] = useState<MergeView>(loadMergeView);
  const setMergeView = (v: MergeView) => { setMergeViewState(v); saveMergeView(v); };
  const [treeMode, setTreeModeState] = useState<TreeMode>(() => store("kumiko.treeMode", "tree"));
  const setTreeMode = (m: TreeMode) => { setTreeModeState(m); save("kumiko.treeMode", m); };
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toast = useCallback((text: string, err = false) => {
    const id = Date.now() + Math.random();
    setToasts((l) => [...l, { id, text, err }]);
    setTimeout(() => setToasts((l) => l.filter((t) => t.id !== id)), err ? 9000 : 3500);
  }, []);

  const openRepo = useCallback(async (path: string) => {
    try {
      const info = await api.openRepo(path);
      setRoot(info.root);
      setRecent((l) => addRecent(l, info, Date.now()));
      getCurrentWindow().setTitle(`${info.name} — Kumiko`).catch(() => {});
    } catch (e) {
      toast(errText(e), true);
    }
  }, [toast]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const settingsMenu: MenuItem[] = [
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
  ];
  const others = recent.filter((r) => !root || !sameRoot(r.root, root));
  const repoMenu: MenuItem[] = [
    { label: "開啟其他儲存庫…", onClick: pickRepo },
    ...(others.length ? [{ sep: true } as MenuItem, { title: "最近開啟" } as MenuItem] : []),
    ...others.map((r) => ({ label: r.name, onClick: () => openRepo(r.root) })),
    { sep: true },
    { label: "關閉儲存庫", onClick: () => { setRoot(null); getCurrentWindow().setTitle("Kumiko").catch(() => {}); } },
  ];

  return (
    <>
      {root ? (
        <RepoView key={root} root={root} active T={T} panes={panes} setPanes={setPanes} cols={cols} setCols={setCols}
          conflictView={conflictView} mergeView={mergeView} treeMode={treeMode} setTreeMode={setTreeMode}
          toast={toast} repoMenu={repoMenu} settingsMenu={settingsMenu} />
      ) : (
        <Welcome recent={recent} dragging={dragging} onOpen={openRepo} onPick={pickRepo}
          onRemove={(root) => setRecent((l) => removeRecent(l, root))} />
      )}
      <Toasts list={toasts} onDismiss={(id) => setToasts((l) => l.filter((t) => t.id !== id))} />
    </>
  );
}
