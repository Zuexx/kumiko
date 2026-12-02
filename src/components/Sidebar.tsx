import { useState, type MouseEvent, type ReactNode } from "react";
import type { Ref, Refs, Stash, Worktree } from "../ipc/api";
import { cloudSlash } from "../refEdit";
import { stashLabel } from "../stash";
import { relTime } from "../themes";
import { IcApply, IcCloudOff, IcEye, IcEyeOff, IcPop, IcStash, IcTrash } from "./icons";
import { isHidden, refFull } from "../hidden";
import { tr } from "../i18n";
import { refKey } from "../branchSelect";
import { rightText, rowLabel, samePath } from "../worktree";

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
  /** 不畫在提交圖上的分支（完整參照名稱）；眼睛切換，可一次給整組 */
  hidden: Set<string>;
  onToggleHidden: (names: string[]) => void;
  /** 多選：已選的 key（refKey）；⌘/Ctrl 或 Shift 點擊走 onMultiClick，order 是畫面上由上到下的 key */
  selected: ReadonlySet<string>;
  onMultiClick: (r: Ref, mod: { toggle?: boolean; range?: boolean }, order: string[]) => void;
  /** 分支名稱 → 正在使用它的其他工作樹路徑 */
  usedBy: ReadonlyMap<string, string>;
  /** 本機區塊下面的工作樹區 */
  worktrees: {
    list: Worktree[];
    current: string;
    onAdd: () => void;
    onOpen: (w: Worktree) => void;
    onMenu: (w: Worktree, x: number, y: number) => void;
  };
}

export function Sidebar({ refs, colorOf, focusTip, onClickRef, onCheckout, onBranchMenu, stash, top, extra, undoSlot, remoteTags, editing, hidden, onToggleHidden, selected, onMultiClick, usedBy, worktrees }: Props) {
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

  const order = [
    ...locals.map(refKey),
    ...[...byRemote.values()].flatMap((l) => [...l].sort((a, b) => a.name.localeCompare(b.name)).map(refKey)),
  ];
  const onRowClick = (r: Ref, e: MouseEvent) => {
    const toggle = e.metaKey || e.ctrlKey, range = e.shiftKey;
    if (r.kind !== "tag" && (toggle || range)) onMultiClick(r, { toggle: toggle && !range, range }, order);
    else onClickRef(r);
  };

  const item = (r: Ref, label: string, cls = "") => {
    const ed = r.kind === "local" && editing?.name === r.name ? editing : null;
    const full = refFull(r);
    const off = isHidden(r, hidden, refs.headBranch);
    // 目前分支一律畫在圖上，不給眼睛
    const canHide = !!full && !(r.kind === "local" && r.name === refs.headBranch);
    return (
    <div key={r.kind + r.name} className={`it ${cls}${focusTip === r.hash || ed ? " on" : ""}${selected.has(refKey(r)) ? " msel" : ""}${off ? " hid" : ""}`} title={r.name} data-inline-edit={ed ? "" : undefined}
      data-branch={r.kind === "tag" ? undefined : r.name} data-drop={r.kind === "local" ? r.name : undefined}
      onClick={(e) => onRowClick(r, e)}
      onDoubleClick={() => r.kind !== "tag" && onCheckout(r)}
      onContextMenu={(e) => { e.preventDefault(); onBranchMenu(r, e.clientX, e.clientY); }}>
      <span className="dot" style={{ background: colorOf(r.hash) }} />
      {ed?.node ?? <span className="nm">{label}</span>}
      {r.kind === "local" && usedBy.has(r.name) && <span className="wtm" title={tr("在工作樹 {path} 使用中", { path: usedBy.get(r.name) })}>⌂</span>}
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
      {canHide && (
        <span className={`eye${off ? " off" : ""}`} title={off ? tr("在提交圖上顯示") : tr("在提交圖上隱藏")}
          onClick={(e) => { e.stopPropagation(); onToggleHidden([full!]); }} onDoubleClick={(e) => e.stopPropagation()}>
          {off ? <IcEyeOff /> : <IcEye />}
        </span>
      )}
    </div>
    );
  };

  // 整組的眼睛：全都藏著才全部顯示，否則全部藏起來
  const groupEye = (list: Ref[]) => {
    const names = list.filter((r) => !(r.kind === "local" && r.name === refs.headBranch)).map(refFull).filter((x): x is string => !!x);
    if (!names.length) return null;
    const all = names.every((x) => hidden.has(x));
    return (
      <span className={`eye${all ? " off" : ""}`} title={all ? tr("整組在提交圖上顯示") : tr("整組在提交圖上隱藏")}
        onClick={(e) => { e.stopPropagation(); onToggleHidden(names); }}>
        {all ? <IcEyeOff /> : <IcEye />}
      </span>
    );
  };
  const head = (key: string, title: string, n: number, eye?: ReactNode) => (
    <h4 onClick={() => toggle(key)}><span>{closed.has(key) ? "▸" : "▾"} {title}</span><span className="hn">{eye}{n}</span></h4>
  );

  return (
    <div className="side">
      {top}
      {head("local", tr("本機"), locals.length, groupEye(locals))}
      {!closed.has("local") && (locals.length ? locals.map((r) => item(r, r.name, r.name === refs.headBranch ? "head" : "")) : <div className="empty">{tr("沒有分支")}</div>)}

      {head("worktrees", tr("工作樹"), worktrees.list.length,
        <span className="ib" title={tr("新增工作樹…")} onClick={(e) => { e.stopPropagation(); worktrees.onAdd(); }}>+</span>)}
      {!closed.has("worktrees") && worktrees.list.map((w) => (
        <div key={w.path} className={`it wt${samePath(w.path, worktrees.current) ? " head" : ""}`} title={w.path + (w.prunable ? "\n" + tr("資料夾不見了") : "")}
          onDoubleClick={() => worktrees.onOpen(w)} onContextMenu={(e) => { e.preventDefault(); worktrees.onMenu(w, e.clientX, e.clientY); }}>
          <span className="wtm">⌂</span><span className="nm">{rowLabel(w)}</span>
          {w.prunable ? <span className="dirty" title={tr("資料夾不見了")}>⚠</span> : w.dirty > 0 && <span className="dirty" title={tr("{n} 個檔案有變更", { n: w.dirty })}>●{w.dirty}</span>}
          <span className="path">{rightText(w, worktrees.current)}</span>
        </div>
      ))}

      {[...byRemote.entries()].map(([remote, list]) => (
        <div key={remote}>
          {head("r:" + remote, tr("遠端 · {remote}", { remote }), list.length, groupEye(list))}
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
