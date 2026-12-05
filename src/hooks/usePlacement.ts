import { useEffectEvent, useLayoutEffect, useState, type RefObject } from "react";

export function usePlacement<P>(ref: RefObject<HTMLElement | null>, key: unknown, place: (el: HTMLElement) => P): P | null {
  const [pos, setPos] = useState<P | null>(null);
  const measure = useEffectEvent(() => { if (ref.current) setPos(place(ref.current)); });
  useLayoutEffect(() => { measure(); }, [key]);
  return pos;
}

export const clampToViewport = (el: HTMLElement, x: number, y: number, min = -Infinity) => {
  const r = el.getBoundingClientRect();
  return {
    x: Math.max(min, Math.min(x, window.innerWidth - r.width - 8)),
    y: Math.max(min, Math.min(y, window.innerHeight - r.height - 8)),
  };
};
