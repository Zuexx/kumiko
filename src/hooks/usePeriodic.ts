import { useEffect, useEffectEvent } from "react";

export function usePeriodic(run: () => void, first: number, every: number) {
  const tick = useEffectEvent(run);
  useEffect(() => {
    const once = setTimeout(() => tick(), first);
    const repeat = setInterval(() => tick(), every);
    return () => { clearTimeout(once); clearInterval(repeat); };
  }, [first, every]);
}
