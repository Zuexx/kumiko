import { useEffectEvent, useLayoutEffect, type RefObject } from "react";

export function useResizeObserver<E extends HTMLElement>(ref: RefObject<E | null>, onResize: (el: E) => void) {
  const on = useEffectEvent(onResize);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    on(el);
    const ro = new ResizeObserver(() => on(el));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
}
