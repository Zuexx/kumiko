export interface Seg { t: string; ch: boolean }

const MAX_LINE = 500;
const MAX_CELLS = 40000;

export function tokens(s: string): string[] {
  return s.match(/[A-Za-z0-9_]+|\s+|[\s\S]/gu) ?? [];
}

function push(out: Seg[], t: string, ch: boolean) {
  const last = out[out.length - 1];
  if (last && last.ch === ch) last.t += t;
  else out.push({ t, ch });
}

export function wordDiff(a: string, b: string): { a: Seg[]; b: Seg[] } | null {
  if (a.length > MAX_LINE || b.length > MAX_LINE || !a.trim() || !b.trim()) return null;
  const A = tokens(a), B = tokens(b);
  if (A.length * B.length > MAX_CELLS) return null;
  const w = B.length + 1;
  const L = new Uint16Array((A.length + 1) * w);
  for (let i = A.length - 1; i >= 0; i--)
    for (let j = B.length - 1; j >= 0; j--)
      L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  const oa: Seg[] = [], ob: Seg[] = [];
  let i = 0, j = 0, same = 0;
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) {
      if (A[i].trim()) same++;
      push(oa, A[i++], false); push(ob, B[j++], false);
    } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) push(oa, A[i++], true);
    else push(ob, B[j++], true);
  }
  while (i < A.length) push(oa, A[i++], true);
  while (j < B.length) push(ob, B[j++], true);
  const words = Math.max(A.filter((t) => t.trim()).length, B.filter((t) => t.trim()).length);
  if (same < words * 0.3) return null;
  return { a: bridge(oa), b: bridge(ob) };
}

function bridge(segs: Seg[]): Seg[] {
  const out: Seg[] = [];
  segs.forEach((s, k) => {
    const gap = !s.ch && !s.t.trim() && segs[k - 1]?.ch && segs[k + 1]?.ch;
    push(out, s.t, s.ch || !!gap);
  });
  return out;
}
