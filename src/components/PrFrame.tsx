import { useEffect, useRef, type ReactNode } from "react";
import type { PrView } from "../pr";
import { IcClose } from "./icons";
import { tr } from "../i18n";

export function PrFrame({ view, active, onClose, list, children }: {
  view: PrView; active: boolean; onClose: () => void;
  list?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active || view === "A") return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if ((e.target as HTMLElement).closest?.("textarea, input, select")) return;
      if (ref.current?.querySelector(".diffview")) return;
      onClose();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [active, view, onClose]);

  const x = <button className="pr-x" title={tr("關閉")} onClick={onClose}><IcClose /></button>;
  if (view === "A") return <div className="prframe prframe-a" ref={ref}>{x}{children}</div>;
  if (view === "B") return (
    <div className="prframe prframe-b" ref={ref}>
      <div className="prframe-bar"><span className="crumb" onClick={onClose}>{tr("← 回提交圖")}</span></div>
      {children}
    </div>
  );
  return (
    <div className="pr-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`prframe prframe-c${list ? "" : " form-only"}`} ref={ref}>
        {list && <div className="prframe-list"><h4>{tr("拉取要求")}</h4>{list}</div>}
        <div className="prframe-main">{x}{children}</div>
      </div>
    </div>
  );
}
