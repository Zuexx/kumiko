// 檔案歷史：A 中央整頁、B 提交圖篩選、C 右欄時間軸。回傳中央與右欄兩塊，由 RepoView 放到各自的位置。
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, errText, type Commit, type FileHistory as History, type HistoryEntry } from "../ipc/api";
import { parseDiff } from "../diff";
import { gapsBetween, historyNote, type HistoryView } from "../history";
import { relTime } from "../themes";
import { CommitAvatar } from "./Detail";
import { DiffView, FileTabs, type FileTabsProps } from "./DiffView";
import { IcClose } from "./icons";
import { tr } from "../i18n";
import { langOf } from "../syntax";
import { useDiffTokens } from "../hooks/useSyntax";
import { Code } from "./Code";

const LIMIT = 1000;
const MINI_LINES = 40;

export interface FileHistoryProps {
  repo: string;
  view: HistoryView;
  path: string;
  /** 從哪個提交往回找；null＝HEAD */
  rev: string | null;
  active: boolean;
  /** 提交圖目前載入的提交（B 用來算中間隔了幾個） */
  graph: string[];
  tabs: FileTabsProps;
  onClose: () => void;
  /** 開啟某一筆的完整差異（離開檔案歷史） */
  onOpenDiff: (e: HistoryEntry) => void;
  onBlame: (rev: string, path: string) => void;
  /** 右欄的提交詳情；extra 放在檔案清單下方 */
  renderCommit: (c: Commit, path: string, extra?: ReactNode) => ReactNode;
}

function Stat({ e }: { e: HistoryEntry }) {
  if (e.origPath && !e.adds && !e.dels) return <span className="ren">{tr("改名")}</span>;
  if (e.adds === null) return <span className="muted">{tr("二進位")}</span>;
  return <><span className="add-c">+{e.adds}</span> <span className="del-c">−{e.dels}</span></>;
}

function MiniDiff({ path, load }: { path: string; load: () => Promise<{ text: string; binary: boolean }> }) {
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setText(null); setErr(null);
    load().then((d) => live && setText(d.binary ? "" : d.text)).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [load]);
  const lines = useMemo(() => (text ? parseDiff(text) : []), [text]);
  const shown = useMemo(() => lines.slice(0, MINI_LINES), [lines]);
  const toks = useDiffTokens(shown, useMemo(() => langOf(path), [path]));
  if (err) return <div className="empty">{err}</div>;
  if (text === null) return <div className="empty">{tr("載入中…")}</div>;
  if (!lines.length) return <div className="empty">{tr("沒有內容差異")}</div>;
  return (
    <div className="fh-mini">
      {shown.map((l, i) => l.kind === "hunk"
        ? <div key={i} className="hunk"><span className="ht">{l.text}</span></div>
        : <div key={i} className={`dl ${l.kind}`}><span className="ln">{l.o ?? ""}</span><span className="ln">{l.n ?? ""}</span><span className="sg">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</span><span><Code toks={toks.get(i)} text={l.text} /></span></div>)}
      {lines.length > MINI_LINES && <div className="fh-more">{tr("還有 {n} 行", { n: lines.length - MINI_LINES })}</div>}
    </div>
  );
}

export function useFileHistory(p: FileHistoryProps | null): { center: ReactNode; detail: ReactNode } | null {
  const [data, setData] = useState<History | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState(0);
  const repo = p?.repo, path = p?.path, rev = p?.rev;

  useEffect(() => {
    if (!repo || !path) return;
    let live = true;
    setData(null); setErr(null); setSel(0);
    api.fileHistory(repo, path, rev ?? null, LIMIT).then((d) => live && setData(d)).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [repo, path, rev]);

  const entry = data?.entries[sel];
  const load = useCallback((ws: boolean) => api.diff(repo!, "commit", entry!.path, entry!.origPath, entry!.commit.hash, ws),
    [repo, entry]);
  const loadMini = useCallback(() => load(false), [load]);
  const gaps = useMemo(() => (data && p?.view === "B" ? gapsBetween(data.entries.map((e) => e.commit.hash), p.graph) : []),
    [data, p?.view, p?.graph]);

  // Esc 關閉（C 的差異自己處理 Esc）
  const onClose = p?.onClose;
  const listensEsc = !!p && p.active && p.view !== "C";
  useEffect(() => {
    if (!listensEsc) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [listensEsc, onClose]);

  if (!p) return null;
  const n = data?.entries.length ?? 0;
  const status = err ? <div className="diffnote">{err}</div>
    : !data ? <div className="diffnote">{tr("載入中…")}</div>
    : !n ? <div className="diffnote">{tr("找不到改過這個檔案的提交")}</div> : null;
  const note = data && n > 0 && <div className="fh-note">── {historyNote(data.entries, data.more)}</div>;
  const close = <button className="icobtn" onClick={p.onClose} title={tr("關閉（Esc）")}><IcClose /></button>;
  const avatar = (c: Commit, size: number) => <CommitAvatar name={c.author} avatar={c.avatar} size={size} />;

  if (p.view === "A") {
    const list = data?.entries.map((e, i) => (
      <div key={e.commit.hash} className={`fh-row${i === sel ? " on" : ""}`} onClick={() => setSel(i)}>
        {avatar(e.commit, 22)}
        <span className="m">{e.commit.subject}</span>
        <span className="st"><Stat e={e} /></span>
        <span className="s"><span>{e.commit.author}</span><span>{relTime(e.commit.time)}</span><span>{e.commit.hash.slice(0, 7)}</span></span>
      </div>
    ));
    return {
      center: (
        <div className="fh">
          <div className="diffhead">
            <div className="path">{p.path}<small>{tr("檔案歷史")}{n ? tr(" · {n} 個提交", { n }) : ""}</small></div>
            <FileTabs {...p.tabs} />
            <div className="spacer" />
            <button className="btn" onClick={p.onClose}>{tr("回到提交圖")}</button>
            {close}
          </div>
          {status ?? (
            <div className="fh-body">
              <div className="fh-list">{list}{note}</div>
              <div className="fh-diff">
                <DiffView path={entry!.commit.subject} label={`${entry!.commit.hash.slice(0, 7)} · ${entry!.commit.author} · ${relTime(entry!.commit.time)}`}
                  load={load} canIgnoreWs active={p.active} />
              </div>
            </div>
          )}
        </div>
      ),
      detail: entry ? p.renderCommit(entry.commit, entry.path) : null,
    };
  }

  if (p.view === "B") {
    const rows = data?.entries.map((e, i) => (
      <div key={e.commit.hash}>
        <div className={`fhb-row${i === sel ? " on" : ""}`} onClick={() => setSel(i)}>
          <i className="dot" />
          <span className="sha">{e.commit.hash.slice(0, 7)}</span>
          <span className="m">{e.commit.subject}</span>
          <span className="st"><Stat e={e} /></span>
          <span className="who">{e.commit.author}</span>
        </div>
        {!!gaps[i] && <div className="fhb-gap"><span className="rail" />{tr("{n} 個提交沒有改這個檔案", { n: gaps[i] })}</div>}
      </div>
    ));
    return {
      center: (
        <div className="fhb">
          <div className="fhb-bar">
            <span className="fchip">{tr("只看改過 {path} 的提交", { path: p.path })}{n ? tr(" · {n} 筆", { n }) : ""}<button onClick={p.onClose} title={tr("取消篩選（Esc）")}><IcClose /></button></span>
            <div className="spacer" />
            <FileTabs {...p.tabs} />
          </div>
          {status ?? <div className="fhb-rows">{rows}{note}</div>}
        </div>
      ),
      detail: entry ? p.renderCommit(entry.commit, entry.path, (
        <div className="fh-extra">
          <div className="grp">{tr("{path} 在這個提交的變更", { path: entry.path })}</div>
          <MiniDiff path={entry.path} load={loadMini} />
          <div className="fh-acts">
            <button className="btn" onClick={() => p.onOpenDiff(entry)}>{tr("開啟完整差異")}</button>
            <button className="btn" onClick={() => p.onBlame(entry.commit.hash, entry.path)}>{tr("逐行追溯這一版")}</button>
          </div>
        </div>
      )) : null,
    };
  }

  // C：中央差異，右欄時間軸
  const max = Math.max(1, ...(data?.entries.map((e) => (e.adds ?? 0) + (e.dels ?? 0)) ?? [1]));
  return {
    center: status && !entry ? (
      <div className="diffview">
        <div className="diffhead"><div className="path">{p.path}<small>{tr("檔案歷史")}</small></div><FileTabs {...p.tabs} /><div className="spacer" />{close}</div>
        {status}
      </div>
    ) : (
      <DiffView path={p.path} label={`${entry!.commit.hash.slice(0, 7)} · ${entry!.commit.subject}`} load={load} canIgnoreWs active={p.active}
        tabs={p.tabs} onClose={p.onClose}
        extra={<>
          <button className="btn" disabled={sel >= n - 1} onClick={() => setSel(sel + 1)}>{tr("‹ 前一版")}</button>
          <button className="btn" disabled={sel <= 0} onClick={() => setSel(sel - 1)}>{tr("後一版 ›")}</button>
        </>} />
    ),
    detail: (
      <div className="fh-tl">
        <div className="fh-tlh"><b>{tr("檔案歷史")}</b><span>{p.path}{n ? tr(" · {n} 個提交", { n }) : ""}</span></div>
        {data?.entries.map((e, i) => (
          <div key={e.commit.hash} className={`tli${i === sel ? " on" : ""}`} onClick={() => setSel(i)}>
            <div className="rail"><i /></div>
            <div className="c">
              <div className="m">{e.commit.subject}</div>
              <div className="s">
                {avatar(e.commit, 16)}<span>{e.commit.author}</span><span>{relTime(e.commit.time)}</span>
                {e.origPath ? <span className="ren">{tr("從 {origPath} 改名", { origPath: e.origPath })}</span>
                  : e.adds !== null && <span className="bar"><span className="a" style={{ width: `${(e.adds / max) * 100}%` }} /><span className="d" style={{ width: `${((e.dels ?? 0) / max) * 100}%` }} /></span>}
              </div>
            </div>
          </div>
        ))}
        {note}
      </div>
    ),
  };
}
