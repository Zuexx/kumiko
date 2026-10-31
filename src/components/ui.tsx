import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { tr } from "../i18n";

// ---------- 對話框 ----------

export type DialogSpec =
  | { kind: "confirm"; title: string; text: string; ok: string; danger?: boolean; onOk: () => void; cancel?: string; onCancel?: () => void }
  | { kind: "prompt"; title: string; text?: string; placeholder?: string; initial?: string; optional?: boolean; ok: string; onOk: (v: string) => void };

export function Dialog({ spec, onClose }: { spec: DialogSpec; onClose: () => void }) {
  const [v, setV] = useState(spec.kind === "prompt" ? spec.initial ?? "" : "");
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (spec.kind === "confirm") okRef.current?.focus();
  }, [spec]);
  const submit = () => {
    if (spec.kind === "prompt") {
      if (!v.trim() && !spec.optional) return;
      spec.onOk(v.trim());
    } else spec.onOk();
    onClose();
  };
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" onKeyDown={(e) => { if (e.key === "Escape") onClose(); if (e.key === "Enter") submit(); }}>
        <h3>{spec.title}</h3>
        {spec.text && <p>{spec.text}</p>}
        {spec.kind === "prompt" && (
          <input autoFocus value={v} placeholder={spec.placeholder} onChange={(e) => setV(e.target.value)} spellCheck={false} />
        )}
        <div className="acts">
          <button className="btn" onClick={() => { if (spec.kind === "confirm") spec.onCancel?.(); onClose(); }}>{spec.kind === "confirm" && spec.cancel ? spec.cancel : tr("取消")}</button>
          <button ref={okRef} className={`btn ${spec.kind === "confirm" && spec.danger ? "danger" : "pri"}`} onClick={submit}>{spec.ok}</button>
        </div>
      </div>
    </div>
  );
}

// ---------- 選單 ----------

export type MenuItem =
  | { label: ReactNode; onClick: () => void; on?: boolean; disabled?: string; danger?: boolean }
  | { label: ReactNode; sub: MenuItem[] }
  | { sep: true }
  | { title: string };

export function Menu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [open, setOpen] = useState<number | null>(null);
  // 子選單放右邊；右邊放不下就放左邊
  const flip = pos.x + 2 * (ref.current?.offsetWidth ?? 220) > window.innerWidth - 8;
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.min(x, window.innerWidth - r.width - 8), y: Math.min(y, window.innerHeight - r.height - 8) });
  }, [x, y]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);
  return (
    <div className="menu" ref={ref} style={{ left: pos.x, top: pos.y }}>
      {items.map((it, i) =>
        "sep" in it ? <div key={i} className="sep" /> :
        "title" in it ? <div key={i} className="lbl">{it.title}</div> :
        "sub" in it ? (
          <div key={i} className={`mi has-sub${open === i ? " hl" : ""}`} onMouseEnter={() => setOpen(i)} onClick={() => setOpen(i)}>
            {it.label}<span className="arr">{flip ? "◂" : "▸"}</span>
            {open === i && (
              <div className={`menu sub${flip ? " left" : ""}`} onMouseDown={(e) => e.stopPropagation()}>
                {it.sub.map((s, j) => "label" in s && "onClick" in s
                  ? <div key={j} className="mi" onClick={(e) => { e.stopPropagation(); onClose(); s.onClick(); }}>{s.label}</div>
                  : "sep" in s ? <div key={j} className="sep" /> : null)}
              </div>
            )}
          </div>
        ) :
        it.disabled ? <div key={i} className="mi off"><span>{it.label}<small>{it.disabled}</small></span></div> :
        <div key={i} className={`mi${it.on ? " on" : ""}${it.danger ? " danger" : ""}`} onMouseEnter={() => setOpen(null)} onClick={() => { onClose(); it.onClick(); }}>{it.label}</div>
      )}
    </div>
  );
}

// ---------- 通知 ----------

export interface ToastAction { label: string; onClick: () => void }
export interface Toast { id: number; text: string; err?: boolean; action?: ToastAction }

export function Toasts({ list, onDismiss }: { list: Toast[]; onDismiss: (id: number) => void }) {
  return (
    <div className="toasts">
      {list.map((t) => (
        <div key={t.id} className={`toast${t.err ? " err" : ""}`} onClick={() => onDismiss(t.id)}>
          {t.text}
          {t.action && <button className="btn sm act" onClick={(e) => { e.stopPropagation(); onDismiss(t.id); t.action!.onClick(); }}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  );
}

// ---------- 拖曳調整寬度 ----------

/** 拖曳把手：dir 為 1 表示往右拖變寬，-1 表示往左拖變寬；雙擊還原預設。 */
export function Resizer({ value, min, max, dir = 1, onChange, onReset, className, style }: {
  value: number; min: number; max: number; dir?: 1 | -1;
  onChange: (v: number) => void; onReset?: () => void;
  className?: string; style?: CSSProperties;
}) {
  return (
    <div className={`resizer${className ? " " + className : ""}`} style={style} title={tr("拖曳調整寬度，雙擊還原")}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={onReset}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = e.currentTarget, x0 = e.clientX, v0 = value;
        el.setPointerCapture(e.pointerId);
        el.classList.add("active");
        document.body.classList.add("resizing");
        const move = (ev: PointerEvent) => onChange(Math.round(Math.max(min, Math.min(max, v0 + dir * (ev.clientX - x0)))));
        const up = () => {
          el.removeEventListener("pointermove", move);
          el.removeEventListener("pointerup", up);
          el.classList.remove("active");
          document.body.classList.remove("resizing");
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerup", up);
      }} />
  );
}
