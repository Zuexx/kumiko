import { useState, type ReactNode } from "react";
import { useWindowEvent } from "../hooks/useWindowEvent";
import type { ActionPreview } from "../ipc/types";
import { actionCopy, type ActionKind, type ResetMode } from "../commitActions";
import type { MergeView } from "../merge";
import { ActionDiagram } from "./ActionDiagram";
import { Popover, rich } from "./MergeConfirm";
import { tr, trParts } from "../i18n";

export interface ActionConfirmProps {
  view: MergeView;
  kind: ActionKind;
  preview: ActionPreview;
  sha: string;
  mode: ResetMode;
  dirty: boolean;
  anchor: DOMRect | null;
  color: string;
  busy: boolean;
  active?: boolean;
  onMode: (m: ResetMode) => void;
  onOk: () => void;
  onClose: () => void;
}

const ICON: Record<string, string> = { pick: "⧉", revert: "↺", soft: "⤺", hard: "⚠" };

export function ActionConfirm(props: ActionConfirmProps) {
  const { view, kind, preview: p, mode } = props;
  const c = actionCopy(kind, p, props.sha, mode, props.dirty);
  const ackKey = `${kind}|${mode}|${props.sha}`;
  const [ack, setAck] = useState(false);
  const [ackFor, setAckFor] = useState(ackKey);
  if (ackFor !== ackKey) { setAckFor(ackKey); setAck(false); }
  const can = !props.busy && (!c.confirm || ack);
  const ok = () => { if (can) props.onOk(); };

  useWindowEvent("keydown", (e) => {
    if (e.key === "Escape") props.onClose();
    if (e.key === "Enter" && !c.confirm) { e.preventDefault(); ok(); }
  }, { enabled: props.active !== false });

  const soft = kind === "reset" && c.canSoft && mode === "soft";
  const icon = kind === "reset" ? (soft ? ICON.soft : ICON.hard) : ICON[kind];
  const t = p.branch ?? tr("目前的 HEAD");
  const dia = (after: boolean) => (
    <ActionDiagram kind={kind} mode={soft ? "soft" : "hard"} leave={p.leave.length} join={p.join.length} after={after} branch={t} color={props.color} />
  );
  const row = (x: { sha: string; subject: string; pushed: boolean }) => (
    <div key={x.sha}><code>{x.sha.slice(0, 7)}</code><span className="subj">{x.subject}</span>{x.pushed && <span className="tag pushed">{tr("已推送")}</span>}</div>
  );
  const lostFiles = !soft && kind === "reset" && p.dirtyFiles.length > 0;
  const replaced = !soft && kind === "reset" && p.replacedFiles.length > 0;
  const files = (fs: string[]) => <div className="files">{tr("{n} 個檔案：", { n: fs.length })}{fs.slice(0, 3).map((f, i) => <span key={f}>{i > 0 && tr("、")}<code>{f}</code></span>)}{fs.length > 3 && "…"}</div>;
  const body = (
    <>
      <div className={`mtitle${c.danger ? " danger" : ""}`}><span className="ic">{icon}</span>{rich(c.title)}</div>
      {kind === "reset" && <>
        <div className="amode">
          <button className={soft ? "on" : ""} disabled={!c.canSoft} title={c.canSoft ? undefined : tr("往前或往旁邊移時無法保留檔案")} onClick={() => props.onMode("soft")}>{tr("保留檔案")}</button>
          <button className={soft ? "" : "on red"} onClick={() => props.onMode("hard")}>{tr("完全丟棄")}</button>
        </div>
        {!c.canSoft && <div className="anote">{tr("往旁邊移時沒有「保留檔案」：那樣會把另一條分支的內容反過來放進已暫存區，容易搞混。")}</div>}
      </>}
      <div className="mlead">{rich(c.lead)}</div>
      {view === "C" && <h5>{tr("會發生什麼")}</h5>}
      <div className="mdia">
        <figure><figcaption>{tr("現在")}</figcaption>{dia(false)}</figure>
        <span className="arrow">→</span>
        <figure><figcaption>{tr("之後")}</figcaption>{dia(true)}</figure>
      </div>
      {kind === "reset" && c.leave.shown.length > 0 && (
        <div className={`alist${soft ? "" : " red"}`}>
          <h6>{soft ? tr("從 {t} 拿掉（內容留在已暫存區）", { t }) : tr("會被丟掉的提交")}</h6>
          {c.leave.shown.map(row)}
          {c.leave.more > 0 && <div className="more">{tr("還有 {more} 筆", { more: c.leave.more })}</div>}
        </div>
      )}
      {c.join.length > 0 && <div className="alist"><h6>{tr("會加入 {t} 的提交", { t })}</h6>{c.join.slice(0, 5).map(row)}{c.join.length > 5 && <div className="more">{tr("還有 {n} 筆", { n: c.join.length - 5 })}</div>}</div>}
      {lostFiles && (
        <div className="alist red"><h6>{tr("未提交的變更（會被丟掉）")}</h6>{files(p.dirtyFiles)}</div>
      )}
      {replaced && <div className="alist red"><h6>{tr("未追蹤的檔案（會被提交裡的同名檔案蓋掉）")}</h6>{files(p.replacedFiles)}</div>}
      {kind !== "reset" || soft ? <>
        {view === "C" && <h5>{tr("步驟")}</h5>}
        <ol className="msteps">
          {c.steps.map((st, i) => <li key={i}><i>{i + 1}</i><span>{rich(st)}</span></li>)}
          {c.note && <li className="note"><i>!</i><span>{c.note}</span></li>}
        </ol>
      </> : null}
      {c.warnPushed > 0 && <div className="mwarn">{trParts("其中 **{n} 筆已經推送**到遠端。之後推送時會被拒絕，需要**強制推送**，會影響已經拉取的人。", { n: c.warnPushed }, (s) => <b key={s}>{s}</b>)}</div>}
      <div className={`asafe${c.danger ? " caution" : ""}`}>{c.safe}</div>
      {c.confirm && <label className="aack"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /><span>{c.confirm}</span></label>}
      <div className="macts">
        {view !== "B" && <span className="kbd">{c.confirm ? tr("Esc 取消") : tr("Enter 確定　Esc 取消")}</span>}
        <button className="btn" onClick={props.onClose}>{tr("取消")}</button>
        <button className={`btn ${c.danger ? "red" : "pri"}`} disabled={!can} onClick={ok}>{c.ok}</button>
      </div>
    </>
  );
  return <Frame view={view} danger={c.danger} anchor={props.anchor} active={props.active !== false} onClose={props.onClose}>{body}</Frame>;
}

export function Frame({ view, danger, anchor, active, onClose, children }: {
  view: MergeView; danger: boolean; anchor: DOMRect | null; active: boolean; onClose: () => void; children: ReactNode;
}) {
  const cls = `mconfirm aconfirm${danger ? " danger" : ""}`;
  if (view === "A") {
    return <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className={`${cls} a`}>{children}</div></div>;
  }
  if (view === "C") return <div className={`${cls} c`}>{children}</div>;
  return <Popover anchor={anchor} active={active} onClose={onClose} className={cls}>{children}</Popover>;
}
