import { useEffect, useEffectEvent, useRef } from "react";

export function useFollowHead(headHash: string | null, onSelect: (hash: string) => void) {
  const from = useRef<string | null>(null);
  const select = useEffectEvent(onSelect);
  useEffect(() => {
    if (!from.current || !headHash || headHash === from.current) return;
    from.current = null;
    select(headHash);
  }, [headHash]);
  return (oldHead: string) => { from.current = oldHead; };
}
