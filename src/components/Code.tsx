// 一行程式碼：語法上色＋字詞標示。片段串起來跟 text 不同時（不該發生）只畫原文，確保顯示與複製的字一字不差。
import { pieces, type Tok } from "../syntax";
import type { Seg } from "../wordDiff";

export function Code({ text, toks, segs, side = "b" }: { text: string; toks?: Tok[]; segs?: Seg[]; side?: "a" | "b" }) {
  const ok = !!toks && toks.map((t) => t.t).join("") === text;
  if (!ok && !segs) return <>{text || " "}</>;
  const ps = ok ? pieces(toks!, segs) : segs!.map((s) => ({ t: s.t, c: null, ch: s.ch }));
  if (!ps.length) return <> </>;
  const wd = side === "a" ? "wd" : "wa";
  return <>{ps.map((p, i) => {
    const cls = [p.ch ? wd : "", p.c ? `t-${p.c}` : ""].filter(Boolean).join(" ");
    return cls ? <span key={i} className={cls}>{p.t}</span> : p.t;
  })}</>;
}
