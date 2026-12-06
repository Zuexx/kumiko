import { useEffect, useEffectEvent, useRef } from "react";

const EVERY = 4000;

export function useRepoPoll(root: string | null, active: boolean, poll: (root: string) => Promise<void>) {
  const run = useEffectEvent((visibleOnly: boolean) => {
    if (root === null || (visibleOnly && document.visibilityState !== "visible")) return;
    poll(root).catch(() => {});
  });
  const on = root !== null && active;
  useEffect(() => {
    if (!on) return;
    const tick = () => run(true);
    const t = setInterval(tick, EVERY);
    window.addEventListener("focus", tick);
    return () => { clearInterval(t); window.removeEventListener("focus", tick); };
  }, [on, root]);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) run(false);
    wasActive.current = active;
  }, [active]);
}
