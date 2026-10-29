import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { errText, type Diff } from "../api";
import { parseDiff, type DiffLine } from "../diff";
import { anchorOf } from "../lineComments";
import { buildPatch, changeIndices, rangeIndices } from "../patch";
import { IcClose } from "./icons";

export type LineOp = "stage" | "unstage" | "discard";

interface Props {
  path: string;
  label: string;
  load: () => Promise<Diff>;
  /** 可逐行操作時給：未暫存的差異能暫存／捨棄，已暫存的能取消暫存，新檔案只能暫存 */
  ops?: "unstaged" | "staged" | "untracked";
  busy?: boolean;
  onApply?: (patch: string, op: LineOp, lines: number) => void;
  onClose: () => void;
  /** 所在分頁是不是目前分頁；不是就不聽鍵盤 */
  active?: boolean;
  /** 逐行留言：可留言的列滑過會出現「＋」，rows 的節點插在該列下方（key 是列索引） */
  inline?: { rows: Map<number, ReactNode>; onPlus: (rows: number[]) => void };
}

export function DiffView({ path, label, load, ops, busy, onApply, onClose, active = true, inline }: Props) {
  const [diff, setDiff] = useState<Diff | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const anchor = useRef<number | null>(null);
  const drag = useRef<{ start: number; add: boolean; base: Set<number> } | null>(null);
  const shownPath = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    // 同一個檔案重新讀取（例如剛暫存了幾行）時保留舊內容，避免閃爍與捲動跳回頂端
    if (shownPath.current !== path) setDiff(null);
    setErr(null);
    load().then((d) => {
      if (!live) return;
      shownPath.current = path;
      setDiff(d); setSel(new Set()); anchor.current = null;
    }).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [load, path]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !active) return;
      if (sel.size) setSel(new Set());
      else onClose();
    };
    const up = () => { drag.current = null; };
    window.addEventListener("keydown", esc);
    window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("keydown", esc); window.removeEventListener("mouseup", up); };
  }, [onClose, sel, active]);

  const lines = useMemo(() => (diff && !diff.binary ? parseDiff(diff.text) : []), [diff]);
  const adds = lines.filter((l) => l.kind === "add").length;
  const dels = lines.filter((l) => l.kind === "del").length;
  const lineOps = !!ops && !!onApply && !!diff && !diff.binary && !diff.truncated;

  // 逐行暫存只選變更行；只有留言時，任何有行號的列（含情境行）都能選
  const keep = inline && !lineOps ? (l: DiffLine) => anchorOf(l) !== null : undefined;

  const apply = (op: LineOp, ix: Iterable<number>) => {
    const set = new Set(ix);
    const p = diff && buildPatch(diff.text, set, op !== "stage");
    if (p) onApply!(p, op, set.size);
  };

  // 在行號／符號欄按下開始選取；拖曳延伸範圍；Shift 從上次的點延伸
  const onGutterDown = (i: number, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (e.shiftKey && anchor.current !== null) {
      setSel(new Set([...sel, ...rangeIndices(lines, anchor.current, i, keep)]));
      return;
    }
    const add = !sel.has(i);
    drag.current = { start: i, add, base: new Set(sel) };
    anchor.current = i;
    extend(i);
  };
  const extend = (i: number) => {
    const d = drag.current;
    if (!d) return;
    const n = new Set(d.base);
    for (const j of rangeIndices(lines, d.start, i, keep)) d.add ? n.add(j) : n.delete(j);
    setSel(n);
  };

  let hunkNo = -1;
  return (
    <div className="diffview">
      <div className="diffhead">
        <div className="path">{path}<small>{label}</small></div>
        {diff && !diff.binary && <span style={{ fontSize: 12 }}><span style={{ color: "var(--add)" }}>+{adds}</span> <span style={{ color: "var(--del)" }}>−{dels}</span></span>}
        <div className="spacer" />
        {lineOps && lines.length > 0 && <span className="diffhint">點行號選取要{ops === "staged" ? "取消暫存" : "暫存"}的行，可拖曳或按住 Shift</span>}
        <button className="icobtn" onClick={onClose} title="關閉（Esc）"><IcClose /></button>
      </div>
      <div className={`diffbody${lineOps ? " ops" : ""}${inline ? " lc" : ""}`}>
        {err ? <div className="diffnote">{err}</div>
          : !diff ? <div className="diffnote">載入中…</div>
          : diff.binary ? <div className="diffnote">二進位檔案，無法顯示差異</div>
          : !lines.length ? <div className="diffnote">{ops ? `這個檔案已經沒有${ops === "staged" ? "已暫存" : "未暫存"}的變更` : "沒有內容差異（可能只改了檔案權限）"}</div>
          : lines.map((l, i) => {
              if (l.kind === "hunk") {
                const h = ++hunkNo;
                return (
                  <div key={i} className="hunk">
                    <span className="ht">{l.text}</span>
                    {lineOps && (
                      <span className="hacts">
                        {ops === "unstaged" && <button className="btn danger" disabled={busy} onClick={() => apply("discard", changeIndices(lines, h))}>捨棄區塊</button>}
                        {ops !== "staged"
                          ? <button className="btn" disabled={busy} onClick={() => apply("stage", changeIndices(lines, h))}>暫存區塊</button>
                          : <button className="btn" disabled={busy} onClick={() => apply("unstage", changeIndices(lines, h))}>取消暫存區塊</button>}
                      </span>
                    )}
                  </div>
                );
              }
              if (l.kind === "note") return <div key={i} className="dl"><span className="ln" /><span className="ln" /><span className="sg" /><span style={{ color: "var(--muted)" }}>{l.text}</span></div>;
              const pickable = lineOps ? l.kind !== "ctx" : !!inline && anchorOf(l) !== null;
              const gut = pickable ? { onMouseDown: (e: React.MouseEvent) => onGutterDown(i, e) } : {};
              const below = inline?.rows.get(i);
              return (
                <Fragment key={i}>
                  <div className={`dl ${l.kind}${sel.has(i) ? " sel" : ""}${inline && pickable ? " pk" : ""}`} onMouseEnter={pickable ? () => extend(i) : undefined}>
                    {inline && pickable && (
                      <span className="lc-plus" title="在這一行留言"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={() => inline.onPlus(sel.has(i) ? [...sel].sort((a, b) => a - b) : [i])}>＋</span>
                    )}
                    <span className="ln" {...gut}>{l.o ?? ""}</span><span className="ln" {...gut}>{l.n ?? ""}</span>
                    <span className="sg" {...gut}>{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</span>
                    <span>{l.text || " "}</span>
                  </div>
                  {below && <div className="inl">{below}</div>}
                </Fragment>
              );
            })}
        {diff?.truncated && <div className="diffnote">差異過大，只顯示前 2MB</div>}
      </div>
      {lineOps && sel.size > 0 && (
        <div className="selbar">
          <span>已選 {sel.size} 行</span>
          {ops === "unstaged" && <button className="btn danger" disabled={busy} onClick={() => apply("discard", sel)}>捨棄</button>}
          {ops !== "staged"
            ? <button className="btn pri" disabled={busy} onClick={() => apply("stage", sel)}>暫存所選行</button>
            : <button className="btn pri" disabled={busy} onClick={() => apply("unstage", sel)}>取消暫存所選行</button>}
          <button className="btn" onClick={() => setSel(new Set())}>取消選取<kbd>Esc</kbd></button>
        </div>
      )}
    </div>
  );
}
