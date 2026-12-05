import { parseDiff, type DiffLine } from "./diff";

const isChange = (l: DiffLine) => l.kind === "add" || l.kind === "del";

export function changeIndices(lines: DiffLine[], hunk?: number): number[] {
  const out: number[] = [];
  let h = -1;
  lines.forEach((l, i) => {
    if (l.kind === "hunk") h++;
    else if (isChange(l) && (hunk === undefined || h === hunk)) out.push(i);
  });
  return out;
}

export function rangeIndices(lines: DiffLine[], a: number, b: number, keep: (l: DiffLine) => boolean = isChange): number[] {
  const out: number[] = [];
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (keep(lines[i])) out.push(i);
  return out;
}

export function buildPatch(text: string, selected: Set<number>, reverse: boolean): string | null {
  const lines = parseDiff(text);
  const raw = text.split("\n");
  const header = raw.slice(0, raw.findIndex((l) => l.startsWith("@@ "))).join("\n") + "\n";

  const hunks: { head: string; items: number[] }[] = [];
  lines.forEach((l, i) => {
    if (l.kind === "hunk") hunks.push({ head: l.text, items: [] });
    else hunks[hunks.length - 1]?.items.push(i);
  });

  let body = "";
  let shift = 0;
  for (const h of hunks) {
    if (!h.items.some((i) => selected.has(i) && isChange(lines[i]))) continue;
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(h.head)!;
    const out: string[] = [];
    let oldN = 0, newN = 0, kept = false;
    for (const i of h.items) {
      const l = lines[i];
      const sel = selected.has(i);
      const keepAs = (sign: string) => { out.push(sign + l.text); kept = true; };
      if (l.kind === "note") { if (kept) out.push("\\ " + l.text); continue; }
      kept = false;
      if (l.kind === "ctx") { keepAs(" "); oldN++; newN++; }
      else if (l.kind === "del") {
        if (sel) { keepAs("-"); oldN++; }
        else if (!reverse) { keepAs(" "); oldN++; newN++; }
      } else if (l.kind === "add") {
        if (sel) { keepAs("+"); newN++; }
        else if (reverse) { keepAs(" "); oldN++; newN++; }
      }
    }
    const oldStart = reverse ? +m[2] - shift : +m[1];
    const newStart = reverse ? +m[2] : +m[1] + shift;
    shift += newN - oldN;
    body += `@@ -${oldStart},${oldN} +${newStart},${newN} @@${m[3]}\n` + out.map((x) => x + "\n").join("");
  }
  return body ? header + body : null;
}
