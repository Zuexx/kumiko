import { useEffect, useEffectEvent } from "react";

export function useWindowEvent<K extends keyof WindowEventMap>(
  type: K,
  handler: (e: WindowEventMap[K]) => void,
  { enabled = true, capture = false }: { enabled?: boolean; capture?: boolean } = {},
) {
  const on = useEffectEvent(handler);
  useEffect(() => {
    if (!enabled) return;
    const listener = (e: WindowEventMap[K]) => on(e);
    window.addEventListener(type, listener, capture);
    return () => window.removeEventListener(type, listener, capture);
  }, [type, enabled, capture]);
}
