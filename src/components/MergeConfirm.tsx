import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { MergePreview } from "../ipc/api";
import { defaultMergeMsg, makesCommit, mergeCopy, mergeMessageArg, type MergeView, type Rich } from "../merge";
import { MergeDiagram } from "./MergeDiagram";
import { tr, trn } from "../i18n";

export interface MergeConfirmProps {
  view: MergeView;
  source: string;
  target: string;
  preview: MergePreview;
  head: string | null;
  /** 放下的目標位置；B 樣式靠它定位 */
  anchor: DOMRect | null;
  sColor: string;
  tColor: string;
  busy: boolean;
  /** source 是遠端分支（預設訊息寫法不同） */
  remote?: boolean;
  /** message：使用者改過的合併提交訊息；null＝用 git 預設 */
  onOk: (noff: boolean, stash: boolean, message: string | null) => void;
  onClose: () => void;
  /** 所在分頁是不是目前分頁；不是就不聽鍵盤與外部點擊 */
  active?: boolean;
}

export const rich = (r: Rich) => r.map((x, i) => (typeof x === "string" ? x : <b key={i}>{x.b}</b>));

export function MergeConfirm(props: MergeConfirmProps) {
  const { view, source: s, target: t, preview: p, sColor, tColor } = props;
  const [noff, setNoff] = useState(false);
  const c = mergeCopy(p, s, t, props.head, noff);
  const def = defaultMergeMsg(s, t, !!props.remote);
  const [msg, setMsg] = useState(def);
  const needMsg = makesCommit(p, noff);
  const ok = () => { if (c.ok && !props.busy) props.onOk(noff, c.stash, needMsg ? mergeMessageArg(msg, def) : null); };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (props.active === false) return;
      if (e.key === "Escape") props.onClose();
      // 訊息框裡 Enter 換行，Ctrl+Enter 才送出
      if (e.key === "Enter" && e.target instanceof HTMLTextAreaElement && !(e.ctrlKey || e.metaKey)) return;
      if (e.key === "Enter") { e.preventDefault(); if (c.ok) ok(); else props.onClose(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const chip = (name: string, color: string) => (
    <span className="mchip" style={{ color, background: `color-mix(in srgb, ${color} 16%, transparent)` }}>{name}</span>
  );
  const dia = (after: boolean) => <MergeDiagram p={p} s={s} t={t} sColor={sColor} tColor={tColor} after={after} noff={noff} />;
  const body = (
    <>
      <div className="mtitle">{trn("把 {s} 合併進 {t}", { s: chip(s, sColor), t: chip(t, tColor) })}</div>
      {view !== "B" && <div className="mmode"><span className="on">{tr("合併")}</span><span className="off" title={tr("之後加入")}>{tr("重定基底（之後加入）")}</span></div>}
      <div className="mlead">{rich(c.lead)}</div>
      {view === "C" && <h5>{tr("會發生什麼")}</h5>}
      <div className="mdia">
        <figure><figcaption>{tr("現在")}</figcaption>{dia(false)}</figure>
        {p.kind !== "included" && <>
          <span className="arrow">→</span>
          <figure><figcaption>{c.afterLabel}</figcaption>{dia(true)}</figure>
        </>}
      </div>
      {c.steps.length > 0 && <>
        {view === "C" && <h5>{tr("步驟")}</h5>}
        <ol className="msteps">
          {c.steps.map((st, i) => <li key={i}><i>{i + 1}</i><span>{rich(st)}</span></li>)}
          {c.note && <li className="note"><i>!</i><span>{tr("如果兩邊改到同一段，會開啟衝突編輯器讓你決定")}</span></li>}
        </ol>
      </>}
      {p.kind === "ff" && (
        <label className="mopt"><input type="checkbox" checked={noff} onChange={(e) => setNoff(e.target.checked)} />
          <span>{tr("仍產生一筆合併提交")}<small>{tr("保留「這裡曾是分支」的痕跡，歷史比較好讀")}</small></span></label>
      )}
      {needMsg && (
        <label className="mmsg"><span>{tr("合併提交的訊息")}</span>
          <textarea value={msg} rows={view === "B" ? 2 : 3} spellCheck={false} onChange={(e) => setMsg(e.target.value)} />
          {msg.trim() !== def && <a onClick={() => setMsg(def)}>{tr("還原成預設")}</a>}
        </label>
      )}
      {c.stash && <div className="mwarn">{trn("已追蹤的檔案有還沒提交的變更，要切換到 {t} 之前得先處理。", { t: <b>{t}</b> })}<br />{tr("會先存入暫存區，合併完再自動取出。")}</div>}
      <div className="macts">
        {view !== "B" && <span className="kbd">{needMsg ? tr("Ctrl+Enter 確定　Esc 取消") : tr("Enter 確定　Esc 取消")}</span>}
        {c.ok ? <>
          <button className="btn" onClick={props.onClose}>{tr("取消")}</button>
          <button className="btn pri" disabled={props.busy} onClick={ok}>{c.ok}</button>
        </> : <button className="btn pri" onClick={props.onClose}>{tr("知道了")}</button>}
      </div>
    </>
  );

  if (view === "A") {
    return <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}><div className="mconfirm a">{body}</div></div>;
  }
  if (view === "C") return <div className="mconfirm c">{body}</div>;
  return <Popover anchor={props.anchor} active={props.active !== false} onClose={props.onClose}>{body}</Popover>;
}

/** B：在放下的目標旁展開；上下都放不下就放右側。 */
export function Popover({ anchor, active, onClose, children, className = "mconfirm" }: { anchor: DOMRect | null; active: boolean; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; place: "down" | "up" | "side"; arrow: number } | null>(null);
  useLayoutEffect(() => {
    const h = ref.current!.offsetHeight, w = ref.current!.offsetWidth;
    const r = anchor ?? new DOMRect(window.innerWidth / 2, 80, 0, 0);
    let left = Math.min(Math.max(10, r.left - 20), window.innerWidth - w - 10);
    let top = r.bottom + 10, place: "down" | "up" | "side" = "down";
    if (top + h > window.innerHeight - 10) { top = r.top - h - 10; place = "up"; }
    if (top < 10) {
      place = "side";
      left = Math.min(r.right + 14, window.innerWidth - w - 10);
      top = Math.min(Math.max(10, r.top - 40), window.innerHeight - h - 10);
    }
    setPos({ top, left, place, arrow: place === "side" ? r.top + r.height / 2 - top - 5 : Math.max(16, r.left - left + 14) });
  }, [anchor]);
  useEffect(() => {
    if (!active) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener("mousedown", away);
    return () => window.removeEventListener("mousedown", away);
  }, [onClose, active]);
  return (
    <div ref={ref} className={`${className} b ${pos?.place ?? ""}`}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? 0, ["--arrow" as string]: `${pos?.arrow ?? 20}px` }}>
      {children}
    </div>
  );
}
