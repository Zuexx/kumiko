import { useEffect, useState } from "react";
import { commands } from "../ipc/bindings";
import type { RepoSummary } from "../ipc/types";

export function useRepoSummaries(repos: readonly { root: string }[]) {
  const [sums, setSums] = useState<Record<string, RepoSummary>>({});
  useEffect(() => {
    let alive = true;
    for (const r of repos) {
      commands.repoSummary(r.root).then((s) => alive && setSums((m) => ({ ...m, [r.root]: s }))).catch(() => {});
    }
    return () => { alive = false; };
  }, [repos]);
  return sums;
}
