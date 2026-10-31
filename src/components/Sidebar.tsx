import { useState, type MouseEvent, type ReactNode } from "react";
import type { Ref, Refs, Stash } from "../api";
import { cloudSlash } from "../refEdit";
import { stashLabel } from "../stash";
import { relTime } from "../themes";
import { IcApply, IcCloudOff, IcPop, IcStash, IcTrash } from "./icons";
import { tr } from "../i18n";

interface Props {
  refs: Refs;
  colorOf: (hash: string) => string;
  focusTip: string | null;
  onClickRef: (r: Ref) => void;
  onCheckout: (r: Ref) => void;
  onBranchMenu: (r: Ref, x: number, y: number) => void;
  /** 暫存：點一下選取、雙擊取出、右鍵選單；acts 給了就在滑過時顯示小按鈕（A 版） */
  stash: {
    selected: string | null;
    onSelect: (s: Stash) => void;
    onPop: (s: Stash) => void;
    onMenu: (s: Stash, x: number, y: number) => void;
    acts?: { onApply: (s: Stash) => void; onDrop: (s: Stash) => void };
    /** C 版：畫在選取的暫存下面 */
    inline?: ReactNode;
  };
  /** 畫在最上方的內容（C 版的儲存庫清單） */
  top?: ReactNode;
  /** 畫在遠端之後、標籤之前（拉取要求區） */
  extra?: ReactNode;
  /** 畫在拉取要求區之後、標籤之前（最近操作） */
  undoSlot?: { count: number; body: ReactNode };
  /** 遠端有哪些標籤；null＝還不知道 */
  remoteTags: Set<string> | null;
  /** 就地編輯中的本機分支：node 取代名稱（改名的輸入框），null 時只當小卡片的錨點 */
  editing?: { name: string; node: ReactNode | null } | null;
}

export function Sidebar({ refs, colorOf, focusTip, onClickRef, onCheckout, onBranchMenu, stash, top, extra, undoSlot, remoteTags, editing }: Props) {
  const [closed, setClosed] = useState<Set<string>>(new Set(["tags"]));
  const toggle = (k: string) => setClosed((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const locals = refs.refs.filter((r) => r.kind === "local").sort((a, b) => a.name.localeCompare(b.name));
  const tags = refs.refs.filter((r) => r.kind === "tag").sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }));
  const byRemote = new Map<string, Ref[]>();
  for (const r of refs.refs.filter((r) => r.kind === "remote")) {
    const k = r.remote ?? "?";
    if (!byRemote.has(k)) byRemote.set(k, []);
    byRemote.get(k)!.push(r);
  }

  const item = (r: Ref, label: string, cls = "") => {
    const ed = r.kind === "local" && editing?.name === r.name ? editing : null;
    return (
    <div key={r.kind + r.name} className={`it ${cls}${focusTip === r.hash || ed ? " on" : ""}`} title={r.name} data-inline-edit={ed ? "" : undefined}
      data-branch={r.kind === "tag" ? undefined : r.name} data-drop={r.kind === "local" ? r.name : undefined}
      onClick={() => onClickRef(r)}
      onDoubleClick={() => r.kind !== "tag" && onCheckout(r)}
      onContextMenu={(e) => { e.preventDefault(); onBranchMenu(r, e.clientX, e.clientY); }}>
      <span className="dot" style={{ background: colorOf(r.hash) }} />
      {ed?.node ?? <span className="nm">{label}</span>}
      {cloudSlash(r, refs.remotes, remoteTags) && (
        <span className="loc" title={r.kind === "tag" ? tr("只在本機，還沒推送") : tr("沒有上游，推送時會建立")}><IcCloudOff /></span>
      )}
      {r.kind === "local" && (r.ahead > 0 || r.behind > 0 || r.gone) && (
        <span className="ab">
          {r.gone ? <span title={tr("上游分支已刪除")}>⊘</span> : null}
          {r.ahead > 0 && <span title={tr("領先 {upstream} {ahead} 個提交", { upstream: r.upstream, ahead: r.ahead })}>↑{r.ahead}</span>}
          {r.behind > 0 && <span title={tr("落後 {upstream} {behind} 個提交", { upstream: r.upstream, behind: r.behind })}>↓{r.behind}</span>}
        </span>
      )}
    </div>
    );
  };

  const head = (key: string, title: string, n: number) => (
    <h4 onClick={() => toggle(key)}><span>{closed.has(key) ? "▸" : "▾"} {title}</span><span>{n}</span></h4>
  );

  return (
    <div className="side">
      {top}
      {head("local", tr("本機"), locals.length)}
      {!closed.has("local") && (locals.length ? locals.map((r) => item(r, r.name, r.name === refs.headBranch ? "head" : "")) : <div className="empty">{tr("沒有分支")}</div>)}

      {[...byRemote.entries()].map(([remote, list]) => (
        <div key={remote}>
          {head("r:" + remote, tr("遠端 · {remote}", { remote }), list.length)}
          {!closed.has("r:" + remote) && list.sort((a, b) => a.name.localeCompare(b.name)).map((r) => item(r, r.name.slice(remote.length + 1)))}
        </div>
      ))}

      {extra}
      {undoSlot && <>
        {head("undo", tr("最近操作"), undoSlot.count)}
        {!closed.has("undo") && undoSlot.body}
      </>}

      {head("tags", tr("標籤"), tags.length)}
      {!closed.has("tags") && tags.map((r) => item(r, r.name))}

      {head("stash", tr("暫存"), refs.stashes.length)}
      {!closed.has("stash") && (refs.stashes.length
        ? refs.stashes.map((s) => {
            const on = stash.selected === s.hash;
            const act = (f: (s: Stash) => void) => (e: MouseEvent) => { e.stopPropagation(); f(s); };
            return (
              <div key={s.hash}>
                <div className={`it stash${on ? " on" : ""}${stash.acts ? " hovacts" : ""}`} title={`${s.name}\n${s.message}\n` + tr("雙擊取出")}
                  onClick={() => stash.onSelect(s)} onDoubleClick={() => stash.onPop(s)}
                  onContextMenu={(e) => { e.preventDefault(); stash.onSelect(s); stash.onMenu(s, e.clientX, e.clientY); }}>
                  <span className="ic"><IcStash width={13} height={13} /></span>
                  <span className="nm">{stashLabel(s.message).text}</span>
                  <span className="tm">{relTime(s.time)}</span>
                  {stash.acts && (
                    <span className="sacts" onDoubleClick={(e) => e.stopPropagation()}>
                      <span title={tr("取出")} onClick={act(stash.onPop)}><IcPop width={13} height={13} /></span>
                      <span title={tr("套用但保留")} onClick={act(stash.acts.onApply)}><IcApply width={13} height={13} /></span>
                      <span className="dg" title={tr("刪除")} onClick={act(stash.acts.onDrop)}><IcTrash width={13} height={13} /></span>
                    </span>
                  )}
                </div>
                {on && stash.inline}
              </div>
            );
          })
        : <div className="empty">{tr("沒有暫存")}</div>)}
    </div>
  );
}
