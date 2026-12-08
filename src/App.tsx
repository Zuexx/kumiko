import { useCallback, useRef, useState } from "react";
import { pickFolder } from "./ipc/native";
import { commands } from "./ipc/bindings";
import { errText } from "./backendText";
import { THEMES, loadTheme, saveTheme, type ThemeId } from "./themes";
import { loadSyntax, saveSyntax, type SyntaxScheme } from "./syntaxScheme";
import { DEFAULT_COLS, type GraphCols } from "./components/CommitGraph";
import type { TreeMode } from "./components/Detail";
import { loadConflictView, saveConflictView, type ConflictView } from "./conflict";
import { loadPrView, savePrView, type PrView } from "./pr";
import { loadMergeView, saveMergeView, type MergeView } from "./merge";
import { loadRefEditView, saveRefEditView, type RefEditView } from "./refEdit";
import { loadUndoView, saveUndoView, type UndoView } from "./undo";
import { loadNewRepoView, saveNewRepoView, type NewRepoView } from "./newRepo";
import { loadOrganizeView, saveOrganizeView, type OrganizeView } from "./organize";
import { loadStashView, saveStashView, type StashView } from "./stash";
import { loadFileMenuView, saveFileMenuView, type FileMenuView } from "./fileMenu";
import { loadFetchInterval, saveFetchInterval, type FetchInterval } from "./autoFetch";
import {
  DIFF_LAYOUT_EVENT, loadBlameView, loadDiffLayout, loadHistoryView, saveBlameView, saveDiffLayout, saveHistoryView,
  type BlameView, type DiffLayout, type HistoryView,
} from "./history";
import { Welcome } from "./components/Welcome";
import { addRecent, removeRecent, sameRoot, type RecentRepo } from "./recent";
import { Menu, Toasts, type MenuItem } from "./components/ui";
import { matchShortcut } from "./shortcuts";
import { activate, activeTab, closeByRoot, closeTab, cycle, isMac, isOpen, jumpTo, keyAction, loadTabView, loadTabs, moveTab, newTab, openRoot, pageAttrs, saveTabView, saveTabs, tabName, type Tab, type TabState, type TabView } from "./tabs";
import { RepoTabs, TabFrame, type TabItem } from "./components/RepoTabs";
import { RepoView, type Panes, type TabMeta } from "./RepoView";
import { SettingsPage } from "./components/SettingsPage";
import { GitMissing } from "./components/GitMissing";
import { AboutDialog } from "./components/AboutDialog";
import { loadCloneByOwner, loadCloneRoot, saveCloneByOwner, saveCloneRoot, type SectionId, type SettingKey, type Settings } from "./settings";
import { tr } from "./i18n";
import { UpdateProvider } from "./components/Update";
import { useRootDataset } from "./hooks/useRootDataset";
import { useWindowEvent } from "./hooks/useWindowEvent";
import { useWindowTitle } from "./hooks/useWindowTitle";
import { useDragDrop } from "./hooks/useDragDrop";
import { useGhAccounts } from "./hooks/useGhAccounts";
import { useToasts } from "./hooks/useToasts";
import { useBackendEvent } from "./hooks/useBackendEvent";

function store<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function save(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch {}
}

const MAC = isMac();
let seq = 0;
const newId = () => `t${++seq}`;

export default function App() {
  const [themeId, setThemeIdState] = useState<ThemeId>(loadTheme);
  const setThemeId = (v: ThemeId) => { setThemeIdState(v); saveTheme(v); };
  const T = THEMES[themeId];
  useRootDataset("theme", themeId);
  const [syntax, setSyntaxState] = useState<SyntaxScheme>(loadSyntax);
  const setSyntax = (v: SyntaxScheme) => { setSyntaxState(v); saveSyntax(v); };
  useRootDataset("syntax", syntax);

  const [recent, setRecentState] = useState<RecentRepo[]>(() => store("kumiko.recent", []));
  const setRecent = (f: (l: RecentRepo[]) => RecentRepo[]) => setRecentState((l) => { const n = f(l); save("kumiko.recent", n); return n; });
  const [dragging, setDragging] = useState(false);
  const [panes, setPanesState] = useState<Panes>(() => ({ side: 230, detail: 360, ...store<Partial<Panes>>("kumiko.panes", {}) }));
  const setPanes = (p: Panes) => { setPanesState(p); save("kumiko.panes", p); };
  const [cols, setColsState] = useState<GraphCols>(() => ({ ...DEFAULT_COLS, ...store<Partial<GraphCols>>("kumiko.cols", {}) }));
  const setCols = useCallback((c: GraphCols) => { setColsState(c); save("kumiko.cols", c); }, []);
  const [conflictView, setConflictViewState] = useState<ConflictView>(loadConflictView);
  const setConflictView = (v: ConflictView) => { setConflictViewState(v); saveConflictView(v); };
  const [mergeView, setMergeViewState] = useState<MergeView>(loadMergeView);
  const setMergeView = (v: MergeView) => { setMergeViewState(v); saveMergeView(v); };
  const [refEditView, setRefEditViewState] = useState<RefEditView>(loadRefEditView);
  const setRefEditView = (v: RefEditView) => { setRefEditViewState(v); saveRefEditView(v); };
  const [historyView, setHistoryViewState] = useState<HistoryView>(loadHistoryView);
  const setHistoryView = (v: HistoryView) => { setHistoryViewState(v); saveHistoryView(v); };
  const [blameView, setBlameViewState] = useState<BlameView>(loadBlameView);
  const setBlameView = (v: BlameView) => { setBlameViewState(v); saveBlameView(v); };
  const [diffLayout, setDiffLayoutState] = useState<DiffLayout>(loadDiffLayout);
  useWindowEvent(DIFF_LAYOUT_EVENT, (e) => setDiffLayoutState(e.detail));
  const [undoView, setUndoViewState] = useState<UndoView>(loadUndoView);
  const setUndoView = (v: UndoView) => { setUndoViewState(v); saveUndoView(v); };
  const [prView, setPrViewState] = useState<PrView>(loadPrView);
  const [newRepoView, setNewRepoViewState] = useState<NewRepoView>(loadNewRepoView);
  const setNewRepoView = (v: NewRepoView) => { setNewRepoViewState(v); saveNewRepoView(v); };
  const [stashView, setStashViewState] = useState<StashView>(loadStashView);
  const setStashView = (v: StashView) => { setStashViewState(v); saveStashView(v); };
  const [fileMenuView, setFileMenuViewState] = useState<FileMenuView>(loadFileMenuView);
  const setFileMenuView = (v: FileMenuView) => { setFileMenuViewState(v); saveFileMenuView(v); };
  const [organizeView, setOrganizeViewState] = useState<OrganizeView>(loadOrganizeView);
  const setOrganizeView = (v: OrganizeView) => { setOrganizeViewState(v); saveOrganizeView(v); };
  const [fetchInterval, setFetchIntervalState] = useState<FetchInterval>(loadFetchInterval);
  const setFetchInterval = (v: FetchInterval) => { setFetchIntervalState(v); saveFetchInterval(v); };
  const setPrView = (v: PrView) => { setPrViewState(v); savePrView(v); };
  const [treeMode, setTreeModeState] = useState<TreeMode>(() => store("kumiko.treeMode", "tree"));
  const setTreeMode = (m: TreeMode) => { setTreeModeState(m); save("kumiko.treeMode", m); };
  const { toasts, toast, dismiss } = useToasts();

  const [tabView, setTabViewState] = useState<TabView>(loadTabView);
  const setTabView = (v: TabView) => { setTabViewState(v); saveTabView(v); };
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [tabs, setTabsState] = useState<TabState>(() => loadTabs(newId));
  const setTabs = (f: (s: TabState) => TabState) => setTabsState((s) => { const n = f(s); saveTabs(n); return n; });
  const [meta, setMeta] = useState<Record<string, TabMeta>>({});
  const seen = useRef(new Set<string>());
  seen.current.add(tabs.active);
  const cur = activeTab(tabs);
  const curName = cur.root ? meta[cur.id]?.name ?? tabName(cur.root) : null;
  useWindowTitle(curName ? `${curName} — Kumiko` : "Kumiko");
  const close = (id: string) => setTabs((s) => closeTab(s, id, newId()));

  const closeRoot = (root: string) => setTabs((s) => closeByRoot(s, root, newId()));

  const openRepo = useCallback(async (path: string) => {
    try {
      const info = await commands.openRepo(path);
      setTabs((s) => openRoot(s, info.root, newId()));
      setRecent((l) => addRecent(l, info, Date.now()));
      return true;
    } catch (e) {
      toast(errText(e), true);
      return false;
    }
  }, [toast]);

  useDragDrop((p) => {
    if (p.type === "enter" || p.type === "over") setDragging(true);
    else if (p.type === "leave") setDragging(false);
    else if (p.type === "drop") { setDragging(false); if (p.paths[0]) openRepo(p.paths[0]); }
  });
  useWindowEvent("keydown", (e) => {
    if (matchShortcut(e, MAC) === "settings") { e.preventDefault(); openSettings(); return; }
    const a = keyAction(e, MAC);
    if (!a) return;
    e.preventDefault();
    if (a.kind === "open") pickRepo();
    else setTabs((s) =>
      a.kind === "new" ? newTab(s, newId()) :
      a.kind === "close" ? closeTab(s, s.active, newId()) :
      a.kind === "jump" ? jumpTo(s, a.n) : cycle(s, a.d));
  });

  const pickRepo = async () => {
    const dir = await pickFolder({ title: tr("選擇 git 儲存庫資料夾") });
    if (dir !== null) openRepo(dir);
  };

  const [cloneRoot, setCloneRootState] = useState(loadCloneRoot);
  const setCloneRoot = (v: string) => { setCloneRootState(v); saveCloneRoot(v); };
  const [cloneByOwner, setCloneByOwnerState] = useState(loadCloneByOwner);
  const setCloneByOwner = (v: boolean) => { setCloneByOwnerState(v); saveCloneByOwner(v); };
  const { gh, reloadGh } = useGhAccounts();

  const settings: Settings = { theme: themeId, syntax, tabView, undoView, prView, conflictView, mergeView, refEditView, historyView, blameView, diffLayout, newRepoView, stashView, fileMenuView, organizeView, fetchInterval, cloneRoot, cloneByOwner };
  const setters: { [K in SettingKey]: (v: Settings[K]) => void } = {
    theme: setThemeId, syntax: setSyntax, tabView: setTabView, undoView: setUndoView, prView: setPrView, conflictView: setConflictView, mergeView: setMergeView, refEditView: setRefEditView,
    historyView: setHistoryView, blameView: setBlameView, diffLayout: saveDiffLayout, newRepoView: setNewRepoView, stashView: setStashView, fileMenuView: setFileMenuView, organizeView: setOrganizeView, fetchInterval: setFetchInterval,
    cloneRoot: setCloneRoot, cloneByOwner: setCloneByOwner,
  };
  const changeSetting = <K extends SettingKey>(k: K, v: Settings[K]) => setters[k](v);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SectionId | undefined>();
  const [aboutOpen, setAboutOpen] = useState(false);
  const closeAbout = useCallback(() => setAboutOpen(false), []);
  useBackendEvent("showAbout", () => setAboutOpen(true));
  const openSettings = useCallback((section?: SectionId) => { setSettingsSection(section); setSettingsOpen(true); }, []);
  const [settingsRev, setSettingsRev] = useState(0);
  const closeSettings = useCallback(() => { setSettingsOpen(false); setSettingsRev((n) => n + 1); }, []);
  const [settingsTab, setSettingsTab] = useState(tabs.active);
  if (settingsTab !== tabs.active) {
    setSettingsTab(tabs.active);
    setSettingsOpen(false);
  }
  const repoMenu = (t: Tab): MenuItem[] => {
    const others = recent.filter((r) => !t.root || !sameRoot(r.root, t.root));
    return [
      { label: tr("開啟其他儲存庫…"), onClick: pickRepo },
      ...(others.length ? [{ sep: true } as MenuItem, { title: tr("最近開啟") } as MenuItem] : []),
      ...others.map((r) => ({ label: r.name, onClick: () => openRepo(r.root) })),
      { sep: true },
      { label: t.root ? tr("關閉儲存庫") : tr("關閉分頁"), onClick: () => close(t.id) },
    ];
  };

  const items: TabItem[] = tabs.list.map((t) => {
    const m = meta[t.id];
    return t.root === null
      ? { id: t.id, name: tr("新分頁"), branch: null, wip: false, blank: true }
      : { id: t.id, name: m?.name ?? tabName(t.root), branch: m?.branch ?? null, wip: !!m?.wip, blank: false };
  });
  const tabBar = (view: TabView) => (
    <RepoTabs view={view} items={items} active={tabs.active} palette={T.palette} mac={MAC}
      onSelect={(id) => setTabs((s) => activate(s, id))} onClose={close}
      onNew={() => setTabs((s) => newTab(s, newId()))}
      onMove={(id, to) => setTabs((s) => moveTab(s, id, to))}
      onContext={(id, x, y) => { const t = tabs.list.find((t) => t.id === id); if (t) setMenu({ x, y, items: repoMenu(t) }); }} />
  );
  const inner = tabView === "A" ? null : tabBar(tabView);
  const candidates = [...new Set([...recent.map((r) => r.root), ...tabs.list.flatMap((t) => (t.root ? [t.root] : []))])];

  return (
    <UpdateProvider>
    <div className="app">
      <GitMissing />
      {tabView === "A" && tabBar("A")}
      <div className="pages">
        {tabs.list.filter((t) => seen.current.has(t.id)).map((t) => {
          const on = t.id === tabs.active && !settingsOpen;
          return (
            <div key={t.id} {...pageAttrs(on)}>
              {t.root ? (
                <RepoView key={t.root} root={t.root} active={on} T={T} panes={panes} setPanes={setPanes} cols={cols} setCols={setCols}
                  conflictView={conflictView} mergeView={mergeView} refEditView={refEditView} historyView={historyView} blameView={blameView} stashView={stashView} fileMenuView={fileMenuView} organizeView={organizeView} fetchInterval={fetchInterval} prView={prView} undoView={undoView} treeMode={treeMode} setTreeMode={setTreeMode}
                  toast={toast} repoMenu={repoMenu(t)} onSettings={openSettings}
                  tabView={tabView} tabs={inner} onClose={() => close(t.id)} onOpenPath={openRepo} onCloseRoot={closeRoot} gh={gh} reloadGh={reloadGh}
                  onMeta={(m) => setMeta((x) => ({ ...x, [t.id]: m }))} />
              ) : (
                <TabFrame view={tabView} tabs={inner} side={panes.side}>
                  <Welcome recent={recent} dragging={dragging && on} onOpen={openRepo} onPick={pickRepo} mac={MAC}
                    isOpen={(r) => isOpen(tabs, r)} onSettings={() => openSettings()} onRemove={(root) => setRecent((l) => removeRecent(l, root))}
                    remote={{ gh, reloadGh, candidates, cloneRoot, cloneByOwner, onOpen: openRepo, onSettings: () => openSettings("acct"), toast, rev: settingsRev }}
                    newRepo={{ view: newRepoView, gh, cloneRoot, onOpen: openRepo, onSettings: () => openSettings("acct") }} />
                </TabFrame>
              )}
            </div>
          );
        })}
        {settingsOpen && <div className="page"><SettingsPage values={settings} onChange={changeSetting} section={settingsSection} gh={gh} reloadGh={reloadGh} onClose={closeSettings} onAbout={() => setAboutOpen(true)} /></div>}
      </div>
      <AboutDialog open={aboutOpen} onClose={closeAbout} />
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      <Toasts list={toasts} onDismiss={dismiss} />
    </div>
    </UpdateProvider>
  );
}
