import { useMemo, useState, type ReactNode } from "react";
import { commands } from "../ipc/bindings";
import type { BlameCommit, Commit } from "../ipc/types";
import { ageLevels, blameBlocks, type BlameView } from "../history";
import { relTime } from "../themes";
import { CommitAvatar } from "./Detail";
import { FileTabs, type FileTabsProps } from "./DiffView";
import { IcClose } from "./icons";
import { dateLocale, tr } from "../i18n";
import { langOf } from "../syntax";
import { useLineTokens } from "../hooks/useSyntax";
import { useLoad } from "../hooks/useLoad";
import { useTimeout } from "../hooks/useTimeout";
import { useWindowEvent } from "../hooks/useWindowEvent";
import { Code } from "./Code";

export interface BlameProps {
  repo: string;
  view: BlameView;
  path: string;
  rev: string | null;
  active: boolean;
  tabs: FileTabsProps;
  onClose: () => void;
  onShow: (hash: string) => void;
  onDiff: (hash: string, path: string) => void;
  renderCommit: (c: Commit, path: string, extra?: ReactNode) => ReactNode;
}

const ERRS: Record<string, string> = {
  BLAME_BINARY: tr("二進位檔案，無法逐行追溯"),
  BLAME_TOO_BIG: tr("檔案超過 20000 行，無法逐行追溯"),
};
const UNCOMMITTED = tr("尚未提交");
const POP_DELAY = 300;

const age = (lv: number) => (lv < 0 ? "var(--accent)" : `var(--age${lv})`);
const who = (c: BlameCommit) => (c.uncommitted ? UNCOMMITTED : c.author);

interface Frame { rev: string | null; path: string; label?: string }

export function useBlame(p: BlameProps | null): { center: ReactNode; detail: ReactNode } | null {
  const base = p ? `${p.rev ?? ""}\n${p.path}` : null;
  const [trail, setTrail] = useState<{ base: string | null; stack: Frame[] }>({ base: null, stack: [] });
  if (trail.base !== base) setTrail({ base, stack: p ? [{ rev: p.rev, path: p.path }] : [] });
  const stack = trail.stack;
  const setStack = (s: Frame[]) => setTrail({ base, stack: s });
  const top = stack[stack.length - 1];

  const [pick, setPick] = useState<number | null>(null);
  const [hov, setHov] = useState<number | null>(null);
  const [pop, setPop] = useState<{ line: number; top: number } | null>(null);
  const [shownTop, setShownTop] = useState(top);
  if (shownTop !== top) { setShownTop(top); setPick(null); setPop(null); }
  const popTimer = useTimeout();
  const repo = p?.repo;

  const loaded = useLoad(repo && top ? top : null, () => commands.blame(repo!, top.path, top.rev));
  const data = loaded.data;
  const err = loaded.err && (ERRS[loaded.err] ?? loaded.err);

  const firsts = useMemo(() => (data ? blameBlocks(data.lines) : []), [data]);
  const levels = useMemo(() => (data ? ageLevels(data.commits) : []), [data]);
  const texts = useMemo(() => (data ? data.lines.map((l) => l.text) : null), [data]);
  const toks = useLineTokens(texts, useMemo(() => (top ? langOf(top.path) : null), [top]));
  const cur = data && data.lines.length ? data.commits[data.lines[pick ?? 0].c] : null;
  const curHash = cur && !cur.uncommitted ? cur.hash : null;
  const info = useLoad(curHash ? repo : null, () => commands.commitInfo(repo!, curHash!).catch(() => null), { refresh: curHash }).data;

  useWindowEvent("keydown", (e) => { if (e.key === "Escape") p?.onClose(); }, { enabled: !!p?.active });

  if (!p || !top) return null;

  const before = (c: BlameCommit) => {
    if (!c.prevHash || !c.prevPath) return;
    setStack([...stack, { rev: c.prevHash, path: c.prevPath, label: c.hash.slice(0, 7) }]);
  };
  const hovC = hov !== null && data ? data.lines[hov].c : null;

  const enter = (i: number, el: HTMLElement) => {
    setHov(i);
    if (p.view !== "B") return;
    const t = el.offsetTop;
    popTimer.start(() => setPop({ line: i, top: t }), POP_DELAY);
  };
  const leaveBody = () => { setHov(null); popTimer.stop(); };

  const row = (l: { text: string; c: number }, i: number) => {
    const c = data!.commits[l.c];
    const lv = levels[l.c];
    const hl = p.view !== "C" && hovC === l.c ? " hov" : "";
    const on = pick === i ? " cur" : "";
    const common = {
      onMouseEnter: (e: React.MouseEvent<HTMLDivElement>) => enter(i, e.currentTarget),
      onClick: () => setPick(i),
    };
    const text = <span className="tx"><Code toks={toks?.[i]} text={l.text} />{p.view === "C" && pick === i && (
      <span className="ghost">{!c.uncommitted && <CommitAvatar name={c.author} avatar={c.avatar} size={14} />}{who(c)}{!c.uncommitted && ` · ${relTime(c.time)} · ${c.summary}`}</span>
    )}</span>;
    if (p.view === "A") {
      return (
        <div key={i} {...common} className={`bl blA${firsts[i] ? " first" : ""}${hl}${on}`}>
          <span className="heat" style={{ background: age(lv) }} />
          <span className="ann">{firsts[i] && <>
            {!c.uncommitted && <CommitAvatar name={c.author} avatar={c.avatar} size={16} />}
            <span className="am">{c.uncommitted ? UNCOMMITTED : c.summary}</span>
            {!c.uncommitted && <span className="ag">{relTime(c.time)}</span>}
          </>}</span>
          <span className="ln">{i + 1}</span>{text}
        </div>
      );
    }
    if (p.view === "B") {
      return (
        <div key={i} {...common} className={`bl blB${firsts[i] ? " first" : ""}${hl}${on}`}>
          <span className="heat" style={{ background: age(lv) }} /><span className="ln">{i + 1}</span>{text}
        </div>
      );
    }
    return <div key={i} {...common} className={`bl blC${on}`}><span className="ln">{i + 1}</span>{text}</div>;
  };

  const popC = pop && data ? data.commits[data.lines[pop.line].c] : null;
  const popCard = popC && (
    <div className="bpop" style={{ top: pop!.top + 22 }} onMouseEnter={popTimer.stop} onMouseLeave={() => setPop(null)}>
      {popC.uncommitted ? <div className="ph"><b>{UNCOMMITTED}</b></div> : <>
        <div className="ph"><CommitAvatar name={popC.author} avatar={popC.avatar} size={20} /><b>{popC.author}</b><span>{new Date(popC.time * 1000).toLocaleString(dateLocale())}</span></div>
        <div className="pm">{popC.summary}</div>
        <div className="ps">{popC.hash.slice(0, 7)} · {tr("這段共 {n} 行", { n: data!.lines.filter((x) => data!.commits[x.c] === popC).length })}</div>
        <div className="fh-acts">
          <button className="btn" onClick={() => p.onShow(popC.hash)}>{tr("在提交圖中顯示")}</button>
          <button className="btn" onClick={() => p.onDiff(popC.hash, top.path)}>{tr("看這個提交的差異")}</button>
          <button className="btn" disabled={!popC.prevHash} onClick={() => before(popC)}>{tr("這一行之前的樣子")}</button>
        </div>
      </>}
    </div>
  );

  const label = top.label ? tr("於 {label} 之前", { label: top.label }) : top.rev ? tr("{rev} 的版本", { rev: top.rev.slice(0, 7) }) : tr("目前版本");
  const center = (
    <div className="diffview">
      <div className="diffhead">
        <div className="path">{top.path}<small>{tr("逐行追溯 · {label}", { label })}</small></div>
        <FileTabs {...p.tabs} />
        <div className="spacer" />
        {stack.length > 1 && <button className="btn" onClick={() => setStack(stack.slice(0, 1))}>{tr("回到原本的版本")}</button>}
        {p.view === "B" && <span className="blegend">{tr("新")}<span className="g" />{tr("舊")}</span>}
        <button className="icobtn" onClick={p.onClose} title={tr("關閉（Esc）")}><IcClose /></button>
      </div>
      <div className="diffbody blame" onMouseLeave={leaveBody}>
        {err ? <div className="diffnote">{err}</div>
          : !data ? <div className="diffnote">{tr("載入中…")}</div>
          : !data.lines.length ? <div className="diffnote">{tr("空檔案")}</div>
          : <>{data.lines.map(row)}{popCard}</>}
      </div>
    </div>
  );

  const acts = cur && !cur.uncommitted && (
    <div className="fh-extra">
      <div className="fh-acts">
        <button className="btn" onClick={() => p.onShow(cur.hash)}>{tr("在提交圖中顯示")}</button>
        <button className="btn" disabled={!cur.prevHash} title={cur.prevHash ? undefined : tr("這是第一個提交，沒有更早的版本")} onClick={() => before(cur)}>{tr("追溯這個提交之前的版本")}</button>
      </div>
    </div>
  );
  const detail = !cur ? null
    : cur.uncommitted ? <div className="empty" style={{ padding: 24 }}>{tr("這一行尚未提交，還在進行中的變更裡")}</div>
    : info ? p.renderCommit(info, top.path, acts)
    : <div className="empty" style={{ padding: 24 }}>{tr("載入中…")}</div>;
  return { center, detail };
}
