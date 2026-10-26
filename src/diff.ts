// 把 unified diff 文字拆成可顯示的行，並算出新舊行號。

export interface DiffLine { kind: "ctx" | "add" | "del" | "hunk" | "note"; text: string; o?: number; n?: number }

export function parseDiff(text: string): DiffLine[] {
  const out: DiffLine[] = [];
  let o = 0, n = 0, inHunk = false;
  for (const raw of text.split("\n")) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (m) {
      o = +m[1]; n = +m[2]; inHunk = true;
      out.push({ kind: "hunk", text: raw });
      continue;
    }
    if (!inHunk) continue; // 檔頭（diff --git、index、---、+++）
    if (raw.startsWith("diff --git")) { inHunk = false; continue; }
    const c = raw[0];
    if (c === "+") out.push({ kind: "add", text: raw.slice(1), n: n++ });
    else if (c === "-") out.push({ kind: "del", text: raw.slice(1), o: o++ });
    else if (c === "\\") out.push({ kind: "note", text: raw.slice(2) });
    else if (c === " " || raw === "") out.push({ kind: "ctx", text: raw.slice(1), o: o++, n: n++ });
  }
  // 最後一行空字串是 split 產生的，不是內容
  while (out.length && out[out.length - 1].kind === "ctx" && out[out.length - 1].text === "") out.pop();
  return out;
}
