import { useEffect, useEffectEvent } from "react";
import { events } from "../ipc/bindings";

type Events = typeof events;
type Payload<K extends keyof Events> = Parameters<Parameters<Events[K]["listen"]>[0]>[0]["payload"];
type Listen<K extends keyof Events> = (cb: (e: { payload: Payload<K> }) => void) => Promise<() => void>;

export function useBackendEvent<K extends keyof Events>(name: K, handler: (payload: Payload<K>) => void) {
  const on = useEffectEvent(handler);
  useEffect(() => {
    const listen: Listen<K> = events[name].listen;
    const un = listen((e) => on(e.payload));
    return () => { un.then((f) => f()).catch(() => {}); };
  }, [name]);
}
