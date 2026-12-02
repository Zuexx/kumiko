// 參照相關的衍生資料：提交上的分支標籤、主幹位置、搜尋。

import type { Commit, Refs } from "./ipc/api";
import type { Pill } from "./components/CommitGraph";

/** 每個提交上的標籤；同一提交上同名的本機與 origin 分支合成一個 */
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
      // 只有遠端名稱是 origin 時才和本機同名分支合併，避免多個遠端擠在一起
      add(r.hash, r.remote === "origin" ? "b:" + short : "r:" + r.name, r.remote === "origin" ? short : r.name, (p) => { p.kinds.add("remote"); p.remote = r.name; });
    } else add(r.hash, "t:" + r.name, r.name, (p) => { p.kinds.add("tag"); p.tag = r.name; });
  }
  const rank = (p: Pill) => (p.kinds.has("head") ? 0 : p.kinds.has("local") ? 1 : p.kinds.has("remote") ? 2 : 3);
  for (const arr of m.values()) arr.sort((a, b) => rank(a) - rank(b));
  return m;
}

const BASE_NAMES = ["main", "master", "development", "develop", "trunk"];

/** 聚焦分支時拿來比較的主幹；找不到常見名稱就用 HEAD */
export function baseTip(refs: Refs | null): string | null {
  if (!refs) return null;
  for (const n of BASE_NAMES) {
    const r = refs.refs.find((x) => x.kind === "local" && x.name === n) ?? refs.refs.find((x) => x.kind === "remote" && x.name === `origin/${n}`);
    if (r) return r.hash;
  }
  return refs.headHash;
}

/** 依標題、作者或雜湊開頭搜尋；空查詢回傳 null 表示不篩選 */
export function searchCommits(commits: Commit[], query: string): Set<string> | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  return new Set(commits.filter((c) => c.subject.toLowerCase().includes(q) || c.author.toLowerCase().includes(q) || c.hash.startsWith(q)).map((c) => c.hash));
}
