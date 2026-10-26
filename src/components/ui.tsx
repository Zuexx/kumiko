import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

// ---------- 對話框 ----------

export type DialogSpec =
  | { kind: "confirm"; title: string; text: string; ok: string; danger?: boolean; onOk: () => void }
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
          <button className="btn" onClick={onClose}>取消</button>
          <button ref={okRef} className={`btn ${spec.kind === "confirm" && spec.danger ? "danger" : "pri"}`} onClick={submit}>{spec.ok}</button>
        </div>
      </div>
    </div>
  );
}

// ---------- 選單 ----------

export type MenuItem =
  | { label: ReactNode; onClick: () => void; on?: boolean }
  | { sep: true }
  | { title: string };

export function Menu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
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
        <div key={i} className={`mi${it.on ? " on" : ""}`} onClick={() => { onClose(); it.onClick(); }}>{it.label}</div>
      )}
    </div>
  );
}

// ---------- 通知 ----------

export interface Toast { id: number; text: string; err?: boolean }

export function Toasts({ list, onDismiss }: { list: Toast[]; onDismiss: (id: number) => void }) {
  return (
    <div className="toasts">
      {list.map((t) => (
        <div key={t.id} className={`toast${t.err ? " err" : ""}`} onClick={() => onDismiss(t.id)}>{t.text}</div>
      ))}
    </div>
  );
}
