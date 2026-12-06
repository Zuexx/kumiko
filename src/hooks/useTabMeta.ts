import { useEffect, useEffectEvent } from "react";
import type { TabMeta } from "../RepoView";

export function useTabMeta(meta: TabMeta | null, onMeta: (m: TabMeta) => void) {
  const report = useEffectEvent(onMeta);
  const name = meta?.name ?? null;
  const branch = meta?.branch ?? null;
  const wip = meta?.wip ?? false;
  useEffect(() => {
    if (name !== null) report({ name, branch, wip });
  }, [name, branch, wip]);
}
