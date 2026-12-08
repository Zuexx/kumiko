import type { Commit, Refs } from "./ipc/types";
import type { Pill } from "./components/CommitGraph";

export function groupPills(refs: Refs | null): Map<string, Pill[]> {
  const m = new Map<string, Pill[]>();
  if (!refs) return m;
  const add = (hash: string, key: string, name: string, f: (p: Pill) => void) => {
    if (!m.has(hash)) m.set(hash, []);
    const arr = m.get(hash)!;
    let p = arr.find((x) => x.key === key);
    if (!p) { p = { key, name, kinds: new Set() }; arr.push(p); }
    f(p);
  };
  for (const r of refs.refs) {
    if (r.kind === "local") add(r.hash, "b:" + r.name, r.name, (p) => { p.kinds.add(r.name === refs.headBranch ? "head" : "local"); p.local = r.name; });
    else if (r.kind === "remote") {
      const short = r.remote ? r.name.slice(r.remote.length + 1) : r.name;
      add(r.hash, r.remote === "origin" ? "b:" + short : "r:" + r.name, r.remote === "origin" ? short : r.name, (p) => { p.kinds.add("remote"); p.remote = r.name; });
    } else add(r.hash, "t:" + r.name, r.name, (p) => { p.kinds.add("tag"); p.tag = r.name; });
  }
  const rank = (p: Pill) => (p.kinds.has("head") ? 0 : p.kinds.has("local") ? 1 : p.kinds.has("remote") ? 2 : 3);
  for (const arr of m.values()) arr.sort((a, b) => rank(a) - rank(b));
  return m;
}

export const BASE_NAMES = ["main", "master", "development", "develop", "trunk"];

export function baseTip(refs: Refs | null): string | null {
  if (!refs) return null;
  for (const n of BASE_NAMES) {
    const r = refs.refs.find((x) => x.kind === "local" && x.name === n) ?? refs.refs.find((x) => x.kind === "remote" && x.name === `origin/${n}`);
    if (r) return r.hash;
  }
  return refs.headHash;
}

export function searchCommits(commits: Commit[], query: string): Set<string> | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  return new Set(commits.filter((c) => c.subject.toLowerCase().includes(q) || c.author.toLowerCase().includes(q) || c.hash.startsWith(q)).map((c) => c.hash));
}
