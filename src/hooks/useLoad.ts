import { useEffect, useEffectEvent, useState } from "react";
import { errText } from "../backendText";

export interface Loaded<T> {
  data: T | null;
  err: string | null;
  loading: boolean;
  reload: () => void;
}

interface Settled<T> { key: unknown; gen: number; data: T | null; err: string | null }

export function useLoad<T>(key: unknown, load: () => Promise<T>, { refresh }: { refresh?: unknown } = {}): Loaded<T> {
  const [gen, setGen] = useState(0);
  const [got, setGot] = useState<Settled<T> | null>(null);
  const [current, setCurrent] = useState({ key, refresh });
  if (!Object.is(current.key, key)) {
    setCurrent({ key, refresh });
    setGot(null);
  } else if (!Object.is(current.refresh, refresh)) {
    setCurrent({ key, refresh });
    setGen((g) => g + 1);
    setGot((g) => g && { ...g, err: null });
  }
  const run = useEffectEvent(load);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    run().then(
      (data) => { if (live) setGot({ key, gen, data, err: null }); },
      (e: unknown) => { if (live) setGot((g) => ({ key, gen, data: g && Object.is(g.key, key) ? g.data : null, err: errText(e) })); },
    );
    return () => { live = false; };
  }, [key, gen]);
  const mine = got !== null && key !== null && Object.is(got.key, key) ? got : null;
  return {
    data: mine?.data ?? null,
    err: mine?.err ?? null,
    loading: key !== null && mine?.gen !== gen,
    reload: () => setGen((g) => g + 1),
  };
}
