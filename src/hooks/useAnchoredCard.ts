import { useEffectEvent, useLayoutEffect, useState, type RefObject } from "react";
import { useWindowEvent } from "./useWindowEvent";

const ANCHOR = "[data-inline-edit]";
const MAX_MISSES = 20;

export type CardPlace = "below" | "right";

export function useAnchoredCard(ref: RefObject<HTMLElement | null>, place: CardPlace, onCancel: () => void) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const cancel = useEffectEvent(onCancel);
  useLayoutEffect(() => {
    let raf = 0, misses = 0;
    const update = () => {
      const a = document.querySelector(ANCHOR);
      if (!a) { if (++misses > MAX_MISSES) cancel(); else raf = requestAnimationFrame(update); return; }
      misses = 0;
      const r = a.getBoundingClientRect();
      const w = ref.current?.offsetWidth ?? 300;
      const next = place === "below"
        ? { x: Math.max(8, Math.min(r.left - 8, window.innerWidth - w - 8)), y: r.bottom + 10 }
        : { x: Math.min(r.right + 12, window.innerWidth - w - 8), y: Math.max(8, r.top - 8) };
      setPos((p) => (p && p.x === next.x && p.y === next.y ? p : next));
    };
    const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", later, true);
    window.addEventListener("resize", later);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", later, true); window.removeEventListener("resize", later); };
  }, [place, ref]);
  useWindowEvent("mousedown", (e) => {
    const t = e.target as Node;
    if (ref.current?.contains(t) || document.querySelector(ANCHOR)?.contains(t)) return;
    onCancel();
  });
  useWindowEvent("keydown", (e) => { if (e.key === "Escape") onCancel(); });
  return pos;
}
