import { useEffect, useEffectEvent, type RefObject } from "react";

export interface ScrollRequest { hash: string; n: number }

export function useRevealRow(ref: RefObject<HTMLElement | null>, request: ScrollRequest | null, indexOf: (hash: string) => number, rowH: number) {
  const reveal = useEffectEvent((req: ScrollRequest) => {
    const i = indexOf(req.hash);
    const el = ref.current;
    if (i < 0 || !el) return;
    const y = i * rowH;
    if (y >= el.scrollTop && y + rowH <= el.scrollTop + el.clientHeight) return;
    el.scrollTop = Math.abs(y - el.scrollTop) > el.clientHeight * 2 ? y - el.clientHeight / 3 : y < el.scrollTop ? y : y + rowH - el.clientHeight;
  });
  useEffect(() => { if (request) reveal(request); }, [request]);
}

export function useNearEnd(rowCount: number, lastShown: number, onNearEnd: ((rowsLeft: number) => void) | undefined) {
  useEffect(() => { onNearEnd?.(rowCount - 1 - lastShown); }, [rowCount, lastShown, onNearEnd]);
}
