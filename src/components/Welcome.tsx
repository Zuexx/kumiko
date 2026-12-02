import { useEffect, useMemo, useRef, useState } from "react";
import { api, type RepoSummary } from "../ipc/api";
import type { RecentRepo } from "../recent";
import { relTime } from "../themes";
import { IcBranch, IcClose, IcFolder, IcPalette, IcSearch } from "./icons";
import { RemoteRepos } from "./RemoteRepos";
import { useNewRepo, type NewRepoProps } from "./NewRepo";
import { tr } from "../i18n";
import { UpdatePill } from "./Update";

interface Props {
  recent: RecentRepo[];
  dragging: boolean;
  onOpen: (root: string) => void;
  onPick: () => void;
  onRemove: (root: string) => void;
  /** 已經開在某個分頁裡 */
  isOpen: (root: string) => boolean;
  mac: boolean;
  /** 打開設定頁 */
  onSettings: () => void;
  /** 右欄「遠端儲存庫」 */
  remote: React.ComponentProps<typeof RemoteRepos>;
  newRepo: NewRepoProps;
}

/** 清單超過這個數量才出現篩選框 */
const FILTER_AT = 6;

export function Welcome({ recent, dragging, onOpen, onPick, onRemove, isOpen, mac, onSettings, remote, newRepo }: Props) {
  const nr = useNewRepo(newRepo);
  const [sums, setSums] = useState<Record<string, RepoSummary>>({});
  const [q, setQ] = useState("");
  const [cur, setCur] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    for (const r of recent) {
      api.repoSummary(r.root).then((s) => alive && setSums((m) => ({ ...m, [r.root]: s }))).catch(() => {});
    }
    return () => { alive = false; };
  }, [recent]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? recent.filter((r) => r.name.toLowerCase().includes(t) || r.root.toLowerCase().includes(t)) : recent;
  }, [recent, q]);
  useEffect(() => setCur(0), [q]);

  const onKey = (e: React.KeyboardEvent) => {
    // 建立新儲存庫的表單裡打字不要動到清單
    if (nr.shown || (e.target as HTMLElement).closest("input, select, textarea")) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = Math.max(0, Math.min(shown.length - 1, cur + (e.key === "ArrowDown" ? 1 : -1)));
      setCur(n);
      listRef.current?.children[n]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && shown[cur]) {
      onOpen(shown[cur].root);
    }
  };

  return (
    <div className={`welcome${dragging ? " dragging" : ""}`} onKeyDown={onKey}>
      <div className="welcome-settings">
        <UpdatePill />
        <button className="tb" title={tr("設定")} onClick={onSettings}><IcPalette />{tr("設定")}</button>
      </div>
      <div className="card wide">
        <div className="brand">
          <Logo />
          <div>
            <h1>Kumiko</h1>
            <div className="sub">{tr("開啟一個 git 儲存庫開始")}</div>
          </div>
        </div>

        <div className="acts">
          <button className="btn pri" onClick={onPick}><IcFolder />{tr("開啟儲存庫…")}<kbd>{mac ? "⌘O" : "Ctrl O"}</kbd></button>
          {nr.button}
          <span className="hint">{tr("或把資料夾拖進視窗")}</span>
        </div>

        <div className="cols">
          {nr.inline ? (
            <div className="col">
              <div className="rhead"><h4>{tr("建立新儲存庫")}</h4></div>
              {nr.inline}
            </div>
          ) : <div className="col">
            <div className="rhead">
              <h4>{tr("最近開啟")}</h4>
              {recent.length >= FILTER_AT && (
                <label className="rfilter"><IcSearch />
                  <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("篩選")} spellCheck={false} />
                </label>
              )}
            </div>
            <div className="recent" ref={listRef}>
              {shown.map((r, i) => {
                const s = sums[r.root];
                const missing = s && !s.exists;
                return (
                  <div key={r.root} className={`r${i === cur ? " cur" : ""}${missing ? " missing" : ""}`}
                    onMouseEnter={() => setCur(i)} onClick={() => !missing && onOpen(r.root)}>
                    <div className="rmain">
                      <div className="l1">
                        <b>{r.name}</b>{isOpen(r.root) && <span className="rin">{tr("已在分頁中")}</span>}
                        {s?.exists && (s.branch
                          ? <span className="rb" title={s.branch}><IcBranch /><span>{s.branch}</span></span>
                          : <span className="rb detached">{tr("分離 HEAD")}</span>)}
                        {s?.exists && s.changes > 0 && <span className="rc">{tr("{changes} 個變更", { changes: s.changes })}</span>}
                      </div>
                      <div className="l2">
                        {missing ? tr("找不到這個資料夾") : s?.lastSubject
                          ? <>{s.lastSubject}<span className="t"> · {relTime(s.lastTime!)}</span></>
                          : s ? tr("還沒有提交") : " "}
                      </div>
                      <div className="l3">{r.root}</div>
                    </div>
                    <div className="rside">
                      {r.openedAt > 0 && <span className="opened">{tr("{time}開啟", { time: relTime(r.openedAt / 1000) })}</span>}
                      <button className="icobtn x" title={tr("從清單移除")} onClick={(e) => { e.stopPropagation(); onRemove(r.root); }}><IcClose /></button>
                    </div>
                  </div>
                );
              })}
              {shown.length === 0 && <div className="empty" style={{ padding: 16 }}>{recent.length ? tr("沒有符合的儲存庫") : tr("開過的儲存庫會列在這裡")}</div>}
            </div>
          </div>}
          <div className={nr.inline ? "nr-dim" : "nr-right"}><RemoteRepos {...remote} /></div>
        </div>
      </div>
      {nr.layer}
      {dragging && <div className="dropzone"><IcFolder />{tr("放開以開啟這個儲存庫")}</div>}
    </div>
  );
}

/** 標誌：兩條車道分岔再合流 */
function Logo() {
  return (
    <svg className="logo" viewBox="0 0 48 48" fill="none" strokeWidth={3.2} strokeLinecap="round">
      <path d="M16 6V42" stroke="var(--accent)" />
      <path d="M16 13C16 21 32 17 32 25V27C32 35 16 31 16 37" stroke="var(--text)" opacity=".55" />
      <circle cx="16" cy="13" r="4.5" fill="var(--bg)" stroke="var(--accent)" />
      <circle cx="32" cy="26" r="4.5" fill="var(--bg)" stroke="var(--text)" strokeOpacity=".7" />
      <circle cx="16" cy="37" r="4.5" fill="var(--accent)" stroke="var(--accent)" />
    </svg>
  );
}
