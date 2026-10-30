import { useState, type ReactNode } from "react";
import type { Ref, Refs, Stash } from "../api";
import { cloudSlash } from "../refEdit";
import { IcCloudOff } from "./icons";

interface Props {
  refs: Refs;
  colorOf: (hash: string) => string;
  focusTip: string | null;
  onClickRef: (r: Ref) => void;
  onCheckout: (r: Ref) => void;
  onBranchMenu: (r: Ref, x: number, y: number) => void;
  onStashPop: (s: Stash) => void;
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

export function Sidebar({ refs, colorOf, focusTip, onClickRef, onCheckout, onBranchMenu, onStashPop, top, extra, undoSlot, remoteTags, editing }: Props) {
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
        <span className="loc" title={r.kind === "tag" ? "只在本機，還沒推送" : "沒有上游，推送時會建立"}><IcCloudOff /></span>
      )}
      {r.kind === "local" && (r.ahead > 0 || r.behind > 0 || r.gone) && (
        <span className="ab">
          {r.gone ? <span title="上游分支已刪除">⊘</span> : null}
          {r.ahead > 0 && <span title={`領先 ${r.upstream} ${r.ahead} 個提交`}>↑{r.ahead}</span>}
          {r.behind > 0 && <span title={`落後 ${r.upstream} ${r.behind} 個提交`}>↓{r.behind}</span>}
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
      {head("local", "本機", locals.length)}
      {!closed.has("local") && (locals.length ? locals.map((r) => item(r, r.name, r.name === refs.headBranch ? "head" : "")) : <div className="empty">沒有分支</div>)}

      {[...byRemote.entries()].map(([remote, list]) => (
        <div key={remote}>
          {head("r:" + remote, `遠端 · ${remote}`, list.length)}
          {!closed.has("r:" + remote) && list.sort((a, b) => a.name.localeCompare(b.name)).map((r) => item(r, r.name.slice(remote.length + 1)))}
        </div>
      ))}

      {extra}
      {undoSlot && <>
        {head("undo", "最近操作", undoSlot.count)}
        {!closed.has("undo") && undoSlot.body}
      </>}

      {head("tags", "標籤", tags.length)}
      {!closed.has("tags") && tags.map((r) => item(r, r.name))}

      {head("stash", "暫存", refs.stashes.length)}
      {!closed.has("stash") && (refs.stashes.length
        ? refs.stashes.map((s) => (
            <div key={s.name} className="it" title={`${s.name}\n雙擊取出`} onDoubleClick={() => onStashPop(s)}>
              <span className="dot" style={{ background: "var(--muted)" }} />
              <span className="nm">{s.message}</span>
            </div>
          ))
        : <div className="empty">沒有暫存</div>)}
    </div>
  );
}
