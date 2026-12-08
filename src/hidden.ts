import type { Ref, Refs } from "./ipc/types";

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };
const KEY = "kumiko.hidden";

export function refFull(r: Ref): string | null {
  return r.kind === "local" ? "refs/heads/" + r.name : r.kind === "remote" ? "refs/remotes/" + r.name : null;
}

function readAll(s: KV | undefined): Record<string, string[]> {
  try {
    const v = JSON.parse(s?.getItem(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

export function loadHidden(root: string, s: KV | undefined = ls()): Set<string> {
  const v = readAll(s)[root];
  return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
}

export function saveHidden(root: string, hidden: Set<string>, s: KV | undefined = ls()) {
  const all = readAll(s);
  if (hidden.size) all[root] = [...hidden].sort();
  else delete all[root];
  try { s?.setItem(KEY, JSON.stringify(all)); } catch {}
}

export function isHidden(r: Ref, hidden: Set<string>, headBranch: string | null): boolean {
  const f = refFull(r);
  return !!f && hidden.has(f) && !(r.kind === "local" && r.name === headBranch);
}

export function visibleRefs(refs: Refs | null, hidden: Set<string>): Refs | null {
  if (!refs || !hidden.size) return refs;
  return { ...refs, refs: refs.refs.filter((r) => !isHidden(r, hidden, refs.headBranch)) };
}

export function toggleHidden(hidden: Set<string>, names: string[]): Set<string> {
  const n = new Set(hidden);
  const allHidden = names.length > 0 && names.every((x) => n.has(x));
  for (const x of names) allHidden ? n.delete(x) : n.add(x);
  return n;
}
