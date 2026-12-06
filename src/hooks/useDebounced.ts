import { useEffect, useState } from "react";
import { useLoad, type Loaded } from "./useLoad";

export function useDebounced<T>(value: T, ms: number): T | undefined {
  const [settled, setSettled] = useState<{ value: T } | undefined>(undefined);
  useEffect(() => {
    const t = setTimeout(() => setSettled({ value }), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled?.value;
}

export function useDebouncedLoad<T>(key: string | null, ms: number, load: () => Promise<T>): Loaded<T> {
  const settled = useDebounced(key, ms);
  return useLoad(key !== null && settled === key ? key : null, load);
}
