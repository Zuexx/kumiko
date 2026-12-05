export interface GraphRow {
  hash: string;
  parents: string[];
}

export interface RowLayout {
  col: number;
  before: (string | null)[];
  after: (string | null)[];
  extra: number[];
  beforeFrom: (string | null)[];
  afterFrom: (string | null)[];
}

export function layoutGraph(rows: GraphRow[]): { rows: RowLayout[]; maxLanes: number } {
  let lanes: (string | null)[] = [];
  let froms: (string | null)[] = [];
  const out: RowLayout[] = [];
  let maxLanes = 1;
  for (const c of rows) {
    const before = lanes.slice();
    let col = before.indexOf(c.hash);
    if (col < 0) {
      col = before.indexOf(null);
      if (col < 0) col = before.length;
    }
    const beforeFrom = froms.slice();
    const after = before.slice();
    const afterFrom = beforeFrom.slice();
    while (after.length <= col) { after.push(null); afterFrom.push(null); }
    before.forEach((h, i) => {
      if (h === c.hash && i !== col) { after[i] = null; afterFrom[i] = null; }
    });
    after[col] = c.parents[0] ?? null;
    afterFrom[col] = c.parents.length ? c.hash : null;
    const extra: number[] = [];
    for (const p of c.parents.slice(1)) {
      let j = after.indexOf(p);
      if (j < 0) {
        j = after.indexOf(null);
        if (j < 0) {
          j = after.length;
          after.push(null);
          afterFrom.push(null);
        }
        after[j] = p;
        afterFrom[j] = c.hash;
      }
      extra.push(j);
    }
    while (after.length && after[after.length - 1] === null) { after.pop(); afterFrom.pop(); }
    out.push({ col, before, after, extra, beforeFrom, afterFrom });
    maxLanes = Math.max(maxLanes, before.length, after.length, col + 1);
    lanes = after;
    froms = afterFrom;
  }
  return { rows: out, maxLanes };
}

export function ancestors(start: string, parentsOf: Map<string, string[]>): Set<string> {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const h = stack.pop()!;
    if (seen.has(h)) continue;
    const ps = parentsOf.get(h);
    if (!ps) continue;
    seen.add(h);
    for (const p of ps) stack.push(p);
  }
  return seen;
}

export function focusBranch(tip: string, base: string | null, parentsOf: Map<string, string[]>) {
  const anc = ancestors(tip, parentsOf);
  let stop = base ? ancestors(base, parentsOf) : new Set<string>();
  let uniq = [...anc].filter((h) => !stop.has(h));
  let mergedAt: string | null = null;
  if (!uniq.length && base) {
    for (let h: string | undefined = base; h && h !== tip && parentsOf.has(h); h = parentsOf.get(h)![0]) {
      const ps = parentsOf.get(h)!;
      if (ps.length < 2) continue;
      const main = ancestors(ps[0], parentsOf);
      if (main.has(tip)) continue;
      stop = main;
      uniq = [...anc].filter((x) => !main.has(x));
      mergedAt = h;
      break;
    }
  }
  const fork = new Set<string>();
  for (const u of uniq) for (const p of parentsOf.get(u) ?? []) if (stop.has(p)) fork.add(p);
  if (!uniq.length) {
    let h: string | undefined = tip;
    for (let k = 0; k < 40 && h && parentsOf.has(h); k++) {
      uniq.push(h);
      h = parentsOf.get(h)![0];
    }
  }
  return { set: new Set([...uniq, ...fork, ...(mergedAt ? [mergedAt] : [])]), fork };
}

export function edgeLit(
  from: string | null,
  to: string | null,
  row: string,
  focus: { set: Set<string> } | null,
  matches: Set<string> | null,
): boolean {
  if (focus) return !!from && !!to && focus.set.has(from) && focus.set.has(to);
  if (matches) return matches.has(row);
  return true;
}
