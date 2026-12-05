import { useEffect, useState } from "react";
import { api, type RepoSummary } from "../ipc/api";

export function useRepoSummaries(repos: readonly { root: string }[]) {
  const [sums, setSums] = useState<Record<string, RepoSummary>>({});
  useEffect(() => {
    let alive = true;
    for (const r of repos) {
      api.repoSummary(r.root).then((s) => alive && setSums((m) => ({ ...m, [r.root]: s }))).catch(() => {});
    }
    return () => { alive = false; };
  }, [repos]);
  return sums;
}
