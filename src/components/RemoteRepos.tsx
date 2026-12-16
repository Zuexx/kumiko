import { useMemo, useState } from "react";
import { useHomeDir } from "../hooks/useHomeDir";
import { useLoad } from "../hooks/useLoad";
import { commands } from "../ipc/bindings";
import type { Account, GhState, RemoteList, RemoteRepo } from "../ipc/types";
import { chipAccount, cloneTarget, connectedServices, defaultCloneRoot, filterRepos, groupRepos, listErrText, pickService, type Service } from "../remoteRepos";
import { hue, relTime } from "../themes";
import { AccountChip } from "./AccountChip";
import { CloneDialog, SvcLogo } from "./CloneDialog";
import { IcSearch } from "./icons";
import { tr } from "../i18n";

interface Props {
  gh: GhState | null;
  reloadGh: () => Promise<void> | void;
  candidates: string[];
  cloneRoot: string;
  cloneByOwner: boolean;
  onOpen: (root: string) => Promise<boolean> | boolean;
  onSettings: () => void;
  toast: (text: string, err?: boolean) => void;
  rev: number;
}

const cache = new Map<string, RemoteList>();
const SVC_KEY = "kumiko.remoteService";
const NAMES: Record<Service, string> = { github: "GitHub", ado: "Azure DevOps", gitlab: "GitLab" };
const LANG: Record<string, string> = {
  TypeScript: "#3178c6", JavaScript: "#f1e05a", Rust: "#dea584", Python: "#3572A5", Go: "#00ADD8", Shell: "#89e051",
  CSS: "#663399", HTML: "#e34c26", Swift: "#F05138", Kotlin: "#A97BFF", Java: "#b07219", "C#": "#178600", "C++": "#f34b7d", C: "#555555",
};
const ACCOUNTS = { list: "accounts" };
const NO_ACCOUNTS: Account[] = [];
const loadSvc = () => { try { return localStorage.getItem(SVC_KEY); } catch { return null; } };
const saveSvc = (s: Service) => { try { localStorage.setItem(SVC_KEY, s); } catch {} };

type Load = { state: "loading" } | { state: "ok"; list: RemoteList } | { state: "err"; code: string };

export function RemoteRepos({ gh, reloadGh, candidates, cloneRoot, cloneByOwner, onOpen, onSettings, toast, rev }: Props) {
  const accounts = useLoad(ACCOUNTS, commands.accountsList, { refresh: rev });
  const ado = accounts.err !== null ? NO_ACCOUNTS : accounts.data;
  const home = useHomeDir();
  const windows = home.includes("\\");

  const services = useMemo(() => connectedServices(gh, ado ?? []), [gh, ado]);
  const [saved, setSaved] = useState(loadSvc);
  const svc = pickService(saved, services);
  const chip = svc === "github" ? chipAccount(gh) : null;
  const key = svc === "github" ? `github:${gh?.active ?? ""}` : svc ?? "";

  const [q, setQ] = useState("");
  const [clone, setClone] = useState<RemoteRepo | null>(null);
  const [retries, setRetries] = useState(0);
  const [cloned, setCloned] = useState<Record<string, string>>({});

  const list = useLoad(svc && ado !== null ? `${key}\n${cloneRoot}` : null, async () => {
    const got = await commands.remoteRepos(svc!, candidates, cloneRoot);
    cache.set(key, got);
    return got;
  }, { refresh: `${rev}\n${retries}` });
  const shownList = list.data ?? cache.get(key);
  const load: Load = list.err !== null ? { state: "err", code: list.err }
    : shownList ? { state: "ok", list: withLocal(shownList, cloned) }
    : { state: "loading" };
  const fetchList = () => setRetries((n) => n + 1);

  const choose = (s: Service) => { setSaved(s); saveSvc(s); setQ(""); };

  const root = cloneRoot || (home ? defaultCloneRoot(home, windows) : "");
  const done = async (repo: RemoteRepo, dest: string) => {
    setClone(null);
    const cur = cache.get(key);
    if (cur) cache.set(key, withLocal(cur, { [repo.key]: dest }));
    setCloned((c) => ({ ...c, [repo.key]: dest }));
    if (await onOpen(dest)) toast(tr("已下載並開啟 {name}", { name: repo.name }));
  };

  const ready = gh !== null && ado !== null;
  let body: React.ReactNode;
  if (!ready) body = <Skeleton />;
  else if (!svc) {
    body = (
      <div className="rmsg">
        <span>{tr("連接 GitHub、Azure DevOps 或 GitLab，就能在這裡直接開啟你的儲存庫")}</span>
        <button className="btn" onClick={onSettings}>{tr("到設定")}</button>
      </div>
    );
  } else if (load.state === "loading") body = <Skeleton />;
  else if (load.state === "err") {
    const e = listErrText(load.code, svc === "github" ? gh?.active ?? null : null);
    body = (
      <div className="rmsg">
        <span>{e.text}</span>
        <div className="row2">
          <button className="btn" onClick={fetchList}>{tr("重試")}</button>
          {e.settings && <button className="btn" onClick={onSettings}>{tr("到設定")}</button>}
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
              {svc !== "github" ? <SvcLogo service={svc} size={16} /> : <span className="gav" style={{ background: `hsl(${hue(g.repos[0].owner)} 45% 60%)` }} />}
              {g.title}<span className="n">{g.repos.length}</span>
            </div>
            {g.repos.map((r) => (
              <Row key={r.key} r={r} onClick={() => (r.localPath ? void onOpen(r.localPath) : root ? setClone(r) : toast(tr("還在找下載資料夾，請稍後再試"), true))} />
            ))}
          </div>
        ))}
        {errs.map((e) => {
          const t = listErrText(e.code, null);
          return (
            <div key={e.org}>
              <div className="grp"><SvcLogo service={svc} size={16} />{e.org}</div>
              <div className="rerr">
                <span>{t.text}</span>
                <button className="btn ghost" onClick={fetchList}>{tr("重試")}</button>
                {t.settings && <button className="btn ghost" onClick={onSettings}>{tr("到設定")}</button>}
              </div>
            </div>
          );
        })}
        {groups.length === 0 && errs.length === 0 && <div className="empty">{q.trim() ? tr("沒有符合的儲存庫") : tr("還沒有儲存庫")}</div>}
      </>
    );
  }

  return (
    <div className="remote" onKeyDown={(e) => { if (["ArrowUp", "ArrowDown", "Enter"].includes(e.key)) e.stopPropagation(); }}>
      <div className="rhead">
        {services.length > 1 ? (
          <div className="rseg">
            {services.map((s) => <button key={s} className={s === svc ? "on" : ""} onClick={() => choose(s)}>{NAMES[s]}</button>)}
          </div>
        ) : <h4>{svc ? NAMES[svc] : tr("遠端儲存庫")}</h4>}
        {chip && <AccountChip gh={gh} onChanged={reloadGh} toast={toast} />}
        {svc && (
          <label className="rfilter"><IcSearch />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("篩選")} spellCheck={false} />
          </label>
        )}
      </div>
      <div className="rlist">{body}</div>
      {clone && (
        <CloneDialog repo={clone} dest={cloneTarget(root, clone, cloneByOwner, windows)} windows={windows} login={chip?.login ?? null}
          onClose={() => setClone(null)} onDone={(d) => done(clone, d)} />
      )}
    </div>
  );
}

const withLocal = (list: RemoteList, local: Record<string, string>): RemoteList =>
  Object.keys(local).length === 0 ? list : { ...list, repos: list.repos.map((r) => (local[r.key] ? { ...r, localPath: local[r.key] } : r)) };

function Row({ r, onClick }: { r: RemoteRepo; onClick: () => void }) {
  const t = r.pushedAt ? Date.parse(r.pushedAt) : NaN;
  const sub = [r.service === "ado" ? tr("專案 {project}", { project: r.project }) : r.service === "gitlab" ? r.project : r.description, Number.isNaN(t) ? null : tr("{time}更新", { time: relTime(t / 1000) })].filter(Boolean).join(" · ");
  return (
    <div className="r" onClick={onClick}>
      <div className="m">
        <div className="l1">
          <b>{r.name}</b>
          {r.private && <span className="lock">{tr("私有")}</span>}
          {r.language && <span className="lang"><i style={{ background: LANG[r.language] ?? `hsl(${hue(r.language)} 50% 55%)` }} />{r.language}</span>}
        </div>
        {sub && <div className="l2">{sub}</div>}
        {r.localPath && <div className="l3" title={r.localPath}>{r.localPath}</div>}
      </div>
      <div className="rend">{r.localPath ? <span className="rtag">{tr("已在電腦上")}</span> : <span className="btn act">{tr("下載並開啟")}</span>}</div>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="skel" aria-label={tr("載入中")}>
      {[62, 44, 70, 50, 58].map((w, i) => (
        <div key={i} className="r"><div className="m"><i style={{ width: `${w * 0.5}%` }} /><i className="s" style={{ width: `${w}%` }} /></div></div>
      ))}
    </div>
  );
}
