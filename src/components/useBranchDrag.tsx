import { useEffect, useRef, useState, type ReactNode } from "react";
import { tr, trn } from "../i18n";

interface Opts {
  canDrop: (source: string, target: string | null) => boolean;
  onDrop: (source: string, target: string, rect: DOMRect) => void;
  /** 所在分頁是不是目前分頁；每個分頁都掛一份，不擋的話兩個分頁會同時觸發 onDrop */
  active: boolean;
}

/**
 * 分支拖放：按住 [data-branch] 移動超過 5px 開始拖，放到 [data-drop] 上觸發 onDrop。
 * 用 pointer 事件而不是 HTML5 拖放，才能自訂游標旁的提示。回傳要渲染的提示。
 */
export function useBranchDrag(opts: Opts): ReactNode {
  const o = useRef(opts);
  o.current = opts;
  const [ghost, setGhost] = useState<{ x: number; y: number; source: string; target: string | null } | null>(null);

  useEffect(() => {
    let d: { source: string; el: HTMLElement; x: number; y: number; on: boolean; hot: HTMLElement | null } | null = null;
    const clear = () => document.querySelectorAll(".drop-hot").forEach((x) => x.classList.remove("drop-hot"));
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !o.current.active) return;
      // 就地改名的輸入框裡拖曳是選字，不是拖分支
      if ((e.target as HTMLElement).closest("input, textarea")) return;
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-branch]");
      if (el) d = { source: el.dataset.branch!, el, x: e.clientX, y: e.clientY, on: false, hot: null };
    };
    const move = (e: PointerEvent) => {
      if (!d) return;
      if (!d.on) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
        d.on = true;
        document.body.classList.add("branch-dragging");
        d.el.classList.add("drag-src");
      }
      window.getSelection()?.removeAllRanges();
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-drop]") ?? null;
      const target = over?.dataset.drop ?? null;
      const ok = o.current.canDrop(d.source, target);
      clear();
      d.hot = ok ? over : null;
      d.hot?.classList.add("drop-hot");
      setGhost({ x: e.clientX, y: e.clientY, source: d.source, target: ok ? target : null });
    };
    const up = () => {
      if (!d) return;
      const x = d;
      d = null;
      if (!x.on) return;
      document.body.classList.remove("branch-dragging");
      x.el.classList.remove("drag-src");
      clear();
      setGhost(null);
      // 拖完放開時瀏覽器還會送一次 click，別讓它變成「點分支＝聚焦」；沒送就在下一輪拿掉，不吃掉之後真的點擊
      const eat = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener("click", eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
      if (x.hot) o.current.onDrop(x.source, x.hot.dataset.drop!, x.hot.getBoundingClientRect());
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, []);

  if (!ghost) return null;
  return (
    <div className="drag-ghost" style={{ left: ghost.x, top: ghost.y }}>
      <span className="mchip" style={{ color: "var(--text)", background: "var(--panel2)" }}>{ghost.source}</span>
      <div className="tip">{ghost.target ? <>{trn("放開：把 {s} 合併進 {t}", { s: <b>{ghost.source}</b>, t: <b>{ghost.target}</b> })}</> : tr("拖到要合併進去的本機分支上")}</div>
    </div>
  );
}
