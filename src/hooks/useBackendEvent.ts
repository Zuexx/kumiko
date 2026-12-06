import { useEffect, useEffectEvent } from "react";
import { onEvent, type Events } from "../ipc/events";

export function useBackendEvent<K extends keyof Events>(name: K, handler: (payload: Events[K]) => void) {
  const on = useEffectEvent(handler);
  useEffect(() => {
    const un = onEvent(name, (p) => on(p));
    return () => { un.then((f) => f()).catch(() => {}); };
  }, [name]);
}
