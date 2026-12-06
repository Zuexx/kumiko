import { useCallback, useState } from "react";
import type { Toast, ToastAction } from "../components/ui";

export const TOAST_MS = { err: 9000, action: 6000, plain: 3500 } as const;

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setToasts((l) => l.filter((t) => t.id !== id)), []);
  const toast = useCallback((text: string, err = false, action?: ToastAction) => {
    const id = Date.now() + Math.random();
    setToasts((l) => [...l, { id, text, err, action }]);
    setTimeout(() => dismiss(id), err ? TOAST_MS.err : action ? TOAST_MS.action : TOAST_MS.plain);
  }, [dismiss]);
  return { toasts, toast, dismiss };
}
