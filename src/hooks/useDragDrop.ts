import { useEffect, useEffectEvent } from "react";
import { onDragDrop, type DragDropEvent } from "../ipc/native";

export function useDragDrop(handler: (e: DragDropEvent) => void) {
  const on = useEffectEvent(handler);
  useEffect(() => {
    const un = onDragDrop((e) => on(e));
    return () => { un.then((f) => f()).catch(() => {}); };
  }, []);
}
