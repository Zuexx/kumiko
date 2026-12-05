import { useEffect, useRef } from "react";

export function useTimeout() {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const stop = () => clearTimeout(timer.current);
  const start = (fn: () => void, ms: number) => {
    stop();
    timer.current = setTimeout(fn, ms);
  };
  return { start, stop };
}
