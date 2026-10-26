import { useEffect, useMemo, useState } from "react";
import { errText, type Diff } from "../api";
import { IcClose } from "./icons";

interface Line { kind: "ctx" | "add" | "del" | "hunk" | "note"; text: string; o?: number; n?: number }

function parse(text: string): Line[] {
  const out: Line[] = [];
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

interface Props {
  path: string;
  label: string;
  load: () => Promise<Diff>;
  onClose: () => void;
}

export function DiffView({ path, label, load, onClose }: Props) {
  const [diff, setDiff] = useState<Diff | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setDiff(null); setErr(null);
    load().then((d) => live && setDiff(d)).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [load]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const lines = useMemo(() => (diff && !diff.binary ? parse(diff.text) : []), [diff]);
  const adds = lines.filter((l) => l.kind === "add").length;
  const dels = lines.filter((l) => l.kind === "del").length;

  return (
    <div className="diffview">
      <div className="diffhead">
        <div className="path">{path}<small>{label}</small></div>
        {diff && !diff.binary && <span style={{ fontSize: 12 }}><span style={{ color: "var(--add)" }}>+{adds}</span> <span style={{ color: "var(--del)" }}>−{dels}</span></span>}
        <div className="spacer" />
        <button className="icobtn" onClick={onClose} title="關閉（Esc）"><IcClose /></button>
      </div>
      <div className="diffbody">
        {err ? <div className="diffnote">{err}</div>
          : !diff ? <div className="diffnote">載入中…</div>
          : diff.binary ? <div className="diffnote">二進位檔案，無法顯示差異</div>
          : !lines.length ? <div className="diffnote">沒有內容差異（可能只改了檔案權限）</div>
          : lines.map((l, i) =>
              l.kind === "hunk" ? <div key={i} className="hunk">{l.text}</div>
              : l.kind === "note" ? <div key={i} className="dl"><span className="ln" /><span className="ln" /><span className="sg" /><span style={{ color: "var(--muted)" }}>{l.text}</span></div>
              : <div key={i} className={`dl ${l.kind}`}>
                  <span className="ln">{l.o ?? ""}</span><span className="ln">{l.n ?? ""}</span>
                  <span className="sg">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</span>
                  <span>{l.text || " "}</span>
                </div>,
            )}
        {diff?.truncated && <div className="diffnote">差異過大，只顯示前 2MB</div>}
      </div>
    </div>
  );
}
