import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { homeDir } from "@tauri-apps/api/path";
import { api, type Account, type GhState, type RemoteList, type RemoteRepo } from "../api";
import { chipAccount, cloneTarget, connectedServices, defaultCloneRoot, filterRepos, groupRepos, listErrText, pickService, type Service } from "../remoteRepos";
import { errWithAccount } from "../accounts";
import { hue, relTime } from "../themes";
import { Avatar } from "./Avatar";
import { CloneDialog, SvcLogo } from "./CloneDialog";
import { IcSearch } from "./icons";
import { Menu } from "./ui";

interface Props {
  gh: GhState | null;
  reloadGh: () => Promise<void> | void;
  /** 最近開啟＋分頁的資料夾，用來認「已在電腦上」 */
  candidates: string[];
  cloneRoot: string;
  cloneByOwner: boolean;
  /** 回傳是否成功開啟 */
  onOpen: (root: string) => Promise<boolean> | boolean;
  onSettings: () => void;
  toast: (text: string, err?: boolean) => void;
  /** 設定關掉時加一，用來重抓 Azure DevOps 帳號與清單 */
  rev: number;
}

// 關掉程式就沒了；先顯示上次的結果，背景再抓
const cache = new Map<string, RemoteList>();
const SVC_KEY = "kumiko.remoteService";
const NAMES: Record<Service, string> = { github: "GitHub", ado: "Azure DevOps" };
const LANG: Record<string, string> = {
  TypeScript: "#3178c6", JavaScript: "#f1e05a", Rust: "#dea584", Python: "#3572A5", Go: "#00ADD8", Shell: "#89e051",
  CSS: "#663399", HTML: "#e34c26", Swift: "#F05138", Kotlin: "#A97BFF", Java: "#b07219", "C#": "#178600", "C++": "#f34b7d", C: "#555555",
};
const loadSvc = () => { try { return localStorage.getItem(SVC_KEY); } catch { return null; } };
const saveSvc = (s: Service) => { try { localStorage.setItem(SVC_KEY, s); } catch { /* 忽略 */ } };

type Load = { state: "loading" } | { state: "ok"; list: RemoteList } | { state: "err"; code: string };

export function RemoteRepos({ gh, reloadGh, candidates, cloneRoot, cloneByOwner, onOpen, onSettings, toast, rev }: Props) {
  const [ado, setAdo] = useState<Account[] | null>(null);
  useEffect(() => { api.accountsList().then(setAdo).catch(() => setAdo([])); }, [rev]);
  const [home, setHome] = useState("");
  useEffect(() => { homeDir().then(setHome).catch(() => {}); }, []);
  const windows = home.includes("\\");

  const services = useMemo(() => connectedServices(gh, ado ?? []), [gh, ado]);
  const [saved, setSaved] = useState(loadSvc);
  const svc = pickService(saved, services);
  const chip = svc === "github" ? chipAccount(gh) : null;
  const key = svc === "github" ? `github:${gh?.active ?? ""}` : "ado";

  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [q, setQ] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [clone, setClone] = useState<RemoteRepo | null>(null);
  const cand = useRef(candidates);
  cand.current = candidates;
  const seq = useRef(0);

  const loaded = ado !== null;
  const fetchList = useCallback(() => {
    if (!svc || !loaded) return;
    const n = ++seq.current;
    const have = cache.get(key);
    setLoad(have ? { state: "ok", list: have } : { state: "loading" });
    api.remoteRepos(svc, cand.current, cloneRoot)
      .then((list) => { cache.set(key, list); if (n === seq.current) setLoad({ state: "ok", list }); })
      .catch((e) => { if (n === seq.current) setLoad({ state: "err", code: String(e) }); });
  }, [svc, key, cloneRoot, loaded, rev]);
  useEffect(fetchList, [fetchList]);

  const choose = (s: Service) => { setSaved(s); saveSvc(s); setQ(""); };
  const switchAccount = async (login: string) => {
    try { await api.ghAccountUse(login); await reloadGh(); } catch (e) { toast(errWithAccount(String(e), login), true); }
  };
  const closeMenu = useCallback(() => setMenu(null), []);

  const root = cloneRoot || (home ? defaultCloneRoot(home, windows) : "");
  const done = async (repo: RemoteRepo, dest: string) => {
    setClone(null);
    // 下載好的這列馬上標成已在電腦上
    const cur = cache.get(key);
    if (cur) {
      const list = { ...cur, repos: cur.repos.map((r) => (r.key === repo.key ? { ...r, localPath: dest } : r)) };
      cache.set(key, list);
      setLoad({ state: "ok", list });
    }
    if (await onOpen(dest)) toast(`已下載並開啟 ${repo.name}`);
  };

  const ready = gh !== null && ado !== null;
  let body: React.ReactNode;
  if (!ready) body = <Skeleton />;
  else if (!svc) {
    body = (
      <div className="rmsg">
        <span>連接 GitHub 或 Azure DevOps，就能在這裡直接開啟你的儲存庫</span>
        <button className="btn" onClick={onSettings}>到設定</button>
      </div>
    );
  } else if (load.state === "loading") body = <Skeleton />;
  else if (load.state === "err") {
    const e = listErrText(load.code, svc === "github" ? gh?.active ?? null : null);
    body = (
      <div className="rmsg">
        <span>{e.text}</span>
        <div className="row2">
          <button className="btn" onClick={fetchList}>重試</button>
          {e.settings && <button className="btn" onClick={onSettings}>到設定</button>}
        </div>
      </div>
    );
  } else {
    const groups = groupRepos(filterRepos(load.list.repos, q));
    const errs = q.trim() ? [] : load.list.errors;
    body = (
      <>
        {groups.map((g) => (
          <div key={g.id}>
            <div className="grp">
              {svc === "ado" ? <SvcLogo service="ado" size={16} /> : <span className="gav" style={{ background: `hsl(${hue(g.repos[0].owner)} 45% 60%)` }} />}
              {g.title}<span className="n">{g.repos.length}</span>
            </div>
            {g.repos.map((r) => (
              <Row key={r.key} r={r} onClick={() => (r.localPath ? void onOpen(r.localPath) : root ? setClone(r) : toast("還在找下載資料夾，請稍後再試", true))} />
            ))}
          </div>
        ))}
        {errs.map((e) => {
          const t = listErrText(e.code, null);
          return (
            <div key={e.org}>
              <div className="grp"><SvcLogo service="ado" size={16} />{e.org}</div>
              <div className="rerr">
                <span>{t.text}</span>
                <button className="btn ghost" onClick={fetchList}>重試</button>
                {t.settings && <button className="btn ghost" onClick={onSettings}>到設定</button>}
              </div>
            </div>
          );
        })}
        {groups.length === 0 && errs.length === 0 && <div className="empty">{q.trim() ? "沒有符合的儲存庫" : "還沒有儲存庫"}</div>}
      </>
    );
  }

  return (
    // 方向鍵與 Enter 留給這裡的輸入框，不要讓左欄「最近開啟」接到
    <div className="remote" onKeyDown={(e) => { if (["ArrowUp", "ArrowDown", "Enter"].includes(e.key)) e.stopPropagation(); }}>
      <div className="rhead">
        {services.length > 1 ? (
          <div className="rseg">
            {services.map((s) => <button key={s} className={s === svc ? "on" : ""} onClick={() => choose(s)}>{NAMES[s]}</button>)}
          </div>
        ) : <h4>{svc ? NAMES[svc] : "遠端儲存庫"}</h4>}
        {chip && (
          <button className="rchip" title="切換 GitHub 帳號" onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu({ x: b.left, y: b.bottom + 4 }); }}>
            <Avatar p={chip} size={18} />{chip.login}<span className="caret">▾</span>
          </button>
        )}
        {svc && (
          <label className="rfilter"><IcSearch />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="篩選" spellCheck={false} />
          </label>
        )}
      </div>
      <div className="rlist">{body}</div>
      {menu && gh && (
        <Menu x={menu.x} y={menu.y} onClose={closeMenu}
          items={gh.accounts.map((a) => ({ label: a.login, on: a.login === gh.active, disabled: a.invalid ? "已失效" : undefined, onClick: () => void switchAccount(a.login) }))} />
      )}
      {clone && (
        <CloneDialog repo={clone} dest={cloneTarget(root, clone, cloneByOwner, windows)} windows={windows} login={chip?.login ?? null}
          onClose={() => setClone(null)} onDone={(d) => done(clone, d)} />
      )}
    </div>
  );
}

function Row({ r, onClick }: { r: RemoteRepo; onClick: () => void }) {
  const t = r.pushedAt ? Date.parse(r.pushedAt) : NaN;
  const sub = [r.service === "ado" ? `專案 ${r.project ?? ""}` : r.description, Number.isNaN(t) ? null : `${relTime(t / 1000)}更新`].filter(Boolean).join(" · ");
  return (
    <div className="r" onClick={onClick}>
      <div className="m">
        <div className="l1">
          <b>{r.name}</b>
          {r.private && <span className="lock">私有</span>}
          {r.language && <span className="lang"><i style={{ background: LANG[r.language] ?? `hsl(${hue(r.language)} 50% 55%)` }} />{r.language}</span>}
        </div>
        {sub && <div className="l2">{sub}</div>}
        {r.localPath && <div className="l3" title={r.localPath}>{r.localPath}</div>}
      </div>
      <div className="rend">{r.localPath ? <span className="rtag">已在電腦上</span> : <span className="btn act">下載並開啟</span>}</div>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="skel" aria-label="載入中">
      {[62, 44, 70, 50, 58].map((w, i) => (
        <div key={i} className="r"><div className="m"><i style={{ width: `${w * 0.5}%` }} /><i className="s" style={{ width: `${w}%` }} /></div></div>
      ))}
    </div>
  );
}
