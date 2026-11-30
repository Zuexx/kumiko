import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { errText, type Diff } from "../ipc/api";
import { parseDiff, type DiffLine } from "../diff";
import {
  DIFF_LAYOUT_EVENT, effectiveLayout, loadDiffIgnoreWs, loadDiffLayout, loadDiffWords, saveDiffIgnoreWs, saveDiffLayout, saveDiffWords,
  type DiffLayout,
} from "../history";
import { anchorOf } from "../lineComments";
import { buildPatch, changeIndices, rangeIndices } from "../patch";
import { pairs, splitRows } from "../splitDiff";
import { wordDiff, type Seg } from "../wordDiff";
import { langOf, tokAt } from "../syntax";
import { useDiffTokens } from "../hooks/useSyntax";
import { Code } from "./Code";
import { IcClose } from "./icons";
import { tr } from "../i18n";

export type LineOp = "stage" | "unstage" | "discard";
export type FileTab = "diff" | "blame" | "history";

interface Props {
  path: string;
  label: string;
  /** ignoreWs：忽略空白（只有 canIgnoreWs 時才會是 true） */
  load: (ignoreWs: boolean) => Promise<Diff>;
  /** 讀取端支援忽略空白時才顯示這個開關（PR 的差異來自伺服器，不支援） */
  canIgnoreWs?: boolean;
  /** 可逐行操作時給：未暫存的差異能暫存／捨棄，已暫存的能取消暫存，新檔案只能暫存 */
  ops?: "unstaged" | "staged" | "untracked";
  busy?: boolean;
  onApply?: (patch: string, op: LineOp, lines: number) => void;
  /** 沒給就不顯示關閉鈕（嵌在檔案歷史裡時） */
  onClose?: () => void;
  /** 所在分頁是不是目前分頁；不是就不聽鍵盤 */
  active?: boolean;
  /** 逐行留言：可留言的列滑過會出現「＋」，rows 的節點插在該列下方（key 是列索引） */
  inline?: { rows: Map<number, ReactNode>; onPlus: (rows: number[]) => void };
  /** 標題列的「差異｜逐行追溯｜檔案歷史」分頁 */
  tabs?: FileTabsProps;
  /** 標題列額外的按鈕（例如前一版／後一版） */
  extra?: ReactNode;
}

export interface FileTabsProps { on: FileTab; onTab: (t: FileTab) => void; disabled?: Partial<Record<FileTab, string>> }

export function FileTabs({ on, onTab, disabled }: FileTabsProps) {
  const items: [FileTab, string][] = [["diff", tr("差異")], ["blame", tr("逐行追溯")], ["history", tr("檔案歷史")]];
  return (
    <span className="ftabs">
      {items.map(([k, t]) => (
        <button key={k} className={on === k ? "on" : ""} disabled={!!disabled?.[k]} title={disabled?.[k]} onClick={() => on !== k && onTab(k)}>{t}</button>
      ))}
    </span>
  );
}

export function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button className={`dtgl${on ? " on" : ""}`} onClick={onClick}><span className="sw" />{children}</button>;
}

export function DiffView({ path, label, load, canIgnoreWs, ops, busy, onApply, onClose, active = true, inline, tabs, extra }: Props) {
  const [diff, setDiff] = useState<Diff | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [layout, setLayout_] = useState<DiffLayout>(loadDiffLayout);
  const [wsPref, setWsPref] = useState(loadDiffIgnoreWs);
  const [words, setWords] = useState(loadDiffWords);
  const [width, setWidth] = useState(0);
  const anchor = useRef<number | null>(null);
  const drag = useRef<{ start: number; add: boolean; base: Set<number> } | null>(null);
  const shown = useRef<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const ignoreWs = !!canIgnoreWs && wsPref && ops !== "untracked";

  useEffect(() => {
    let live = true;
    // 同一個檔案重新讀取（例如剛暫存了幾行）時保留舊內容，避免閃爍與捲動跳回頂端
    const key = `${path}\n${ignoreWs}`;
    if (shown.current !== key) setDiff(null);
    setErr(null);
    load(ignoreWs).then((d) => {
      if (!live) return;
      shown.current = key;
      setDiff(d); setSel(new Set()); anchor.current = null;
    }).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [load, path, ignoreWs]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !active) return;
      if (sel.size) setSel(new Set());
      else onClose?.();
    };
    const up = () => { drag.current = null; };
    window.addEventListener("keydown", esc);
    window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("keydown", esc); window.removeEventListener("mouseup", up); };
  }, [onClose, sel, active]);

  // 別處（設定頁、另一個差異）改了版面就跟著換
  useEffect(() => {
    const on = (e: Event) => setLayout_((e as CustomEvent<DiffLayout>).detail);
    window.addEventListener(DIFF_LAYOUT_EVENT, on);
    return () => window.removeEventListener(DIFF_LAYOUT_EVENT, on);
  }, []);

  // 自動版面看差異區的寬度
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const lines = useMemo(() => (diff && !diff.binary ? parseDiff(diff.text) : []), [diff]);
  const adds = lines.filter((l) => l.kind === "add").length;
  const dels = lines.filter((l) => l.kind === "del").length;
  const lineOps = !!ops && !!onApply && !!diff && !diff.binary && !diff.truncated && !ignoreWs;
  const mode = effectiveLayout(layout, width, !!inline);

  // 有配對的刪除／新增行的字詞片段
  const segs = useMemo(() => {
    const m = new Map<number, Seg[]>();
    if (!words) return m;
    for (const [d, a] of pairs(lines)) {
      if (lines[d].kind !== "del") continue;
      const w = wordDiff(lines[d].text, lines[a].text);
      if (w) { m.set(d, w.a); m.set(a, w.b); }
    }
    return m;
  }, [lines, words]);
  const rows = useMemo(() => (mode === "split" ? splitRows(lines) : []), [lines, mode]);
  const lang = useMemo(() => langOf(path), [path]);
  const toks = useDiffTokens(lines, lang);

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

  const setLayout = (v: DiffLayout) => saveDiffLayout(v);
  const toggleWs = () => { setWsPref(!wsPref); saveDiffIgnoreWs(!wsPref); };
  const toggleWords = () => { setWords(!words); saveDiffWords(!words); };

  const hunkRow = (i: number, h: number, key: number) => (
    <div key={key} className="hunk">
      <span className="ht">{lines[i].text}</span>
      {lineOps && (
        <span className="hacts">
          {ops === "unstaged" && <button className="btn danger" disabled={busy} onClick={() => apply("discard", changeIndices(lines, h))}>{tr("捨棄區塊")}</button>}
          {ops !== "staged"
            ? <button className="btn" disabled={busy} onClick={() => apply("stage", changeIndices(lines, h))}>{tr("暫存區塊")}</button>
            : <button className="btn" disabled={busy} onClick={() => apply("unstage", changeIndices(lines, h))}>{tr("取消暫存區塊")}</button>}
        </span>
      )}
    </div>
  );

  const unified = () => {
    let hunkNo = -1;
    return lines.map((l, i) => {
      if (l.kind === "hunk") return hunkRow(i, ++hunkNo, i);
      if (l.kind === "note") return <div key={i} className="dl"><span className="ln" /><span className="ln" /><span className="sg" /><span style={{ color: "var(--muted)" }}>{l.text}</span></div>;
      const pickable = lineOps ? l.kind !== "ctx" : !!inline && anchorOf(l) !== null;
      const gut = pickable ? { onMouseDown: (e: React.MouseEvent) => onGutterDown(i, e) } : {};
      const below = inline?.rows.get(i);
      return (
        <Fragment key={i}>
          <div className={`dl ${l.kind}${sel.has(i) ? " sel" : ""}${inline && pickable ? " pk" : ""}`} onMouseEnter={pickable ? () => extend(i) : undefined}>
            {inline && pickable && (
              <span className="lc-plus" title={tr("在這一行留言")}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => inline.onPlus(sel.has(i) ? [...sel].sort((a, b) => a - b) : [i])}>{tr("＋")}</span>
            )}
            <span className="ln" {...gut}>{l.o ?? ""}</span><span className="ln" {...gut}>{l.n ?? ""}</span>
            <span className="sg" {...gut}>{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</span>
            <span><Code toks={toks.get(i)} segs={segs.get(i)} text={l.text} side={l.kind === "del" ? "a" : "b"} /></span>
          </div>
          {below && <div className="inl">{below}</div>}
        </Fragment>
      );
    });
  };

  // 並排：左舊右新；逐行暫存時左欄點刪除行、右欄點新增行
  const cell = (i: number | null, side: "a" | "b") => {
    if (i === null) return <div className="sc pad"><span className="ln" /><span /></div>;
    const l = lines[i];
    const pickable = lineOps && l.kind !== "ctx";
    const gut = pickable ? { onMouseDown: (e: React.MouseEvent) => onGutterDown(i, e) } : {};
    return (
      <div className={`sc ${l.kind}${sel.has(i) ? " sel" : ""}`} onMouseEnter={pickable ? () => extend(i) : undefined}>
        <span className="ln" {...gut}>{side === "a" ? l.o : l.n}</span>
        <span className="tx"><Code toks={tokAt(toks, i, l.kind, side)} segs={segs.get(i)} text={l.text} side={side} /></span>
      </div>
    );
  };
  const split = () => {
    let hunkNo = -1;
    return rows.map((r, k) => {
      if ("hunk" in r) return hunkRow(r.hunk, ++hunkNo, k);
      if ("note" in r) return <div key={k} className="sr note"><span className="ln" /><span>{lines[r.note].text}</span></div>;
      return <div key={k} className="sr">{cell(r.l, "a")}{cell(r.r, "b")}</div>;
    });
  };

  const empty = ignoreWs ? tr("只有空白的變更（已忽略）")
    : ops ? (ops === "staged" ? tr("這個檔案已經沒有已暫存的變更") : tr("這個檔案已經沒有未暫存的變更")) : tr("沒有內容差異（可能只改了檔案權限）");
  const hint = lineOps && lines.length > 0 ? (ops === "staged" ? tr("點行號選取要取消暫存的行，可拖曳或按住 Shift") : tr("點行號選取要暫存的行，可拖曳或按住 Shift"))
    : ops && ignoreWs ? tr("關掉忽略空白才能逐行暫存") : null;

  return (
    <div className="diffview">
      <div className="diffhead">
        <div className="path">{path}<small>{label}</small></div>
        {tabs && <FileTabs {...tabs} />}
        {diff && !diff.binary && <span className="dcount"><span style={{ color: "var(--add)" }}>+{adds}</span> <span style={{ color: "var(--del)" }}>−{dels}</span></span>}
        <div className="spacer" />
        {hint && <span className="diffhint">{hint}</span>}
        {extra}
        <span className="dseg" title={inline ? tr("有留言時只能用單欄") : undefined}>
          <button className={mode === "unified" ? "on" : ""} onClick={() => setLayout("unified")} disabled={!!inline}>{tr("單欄")}</button>
          <button className={mode === "split" ? "on" : ""} onClick={() => setLayout("split")} disabled={!!inline}>{tr("並排")}</button>
        </span>
        {canIgnoreWs && ops !== "untracked" && <Toggle on={wsPref} onClick={toggleWs}>{tr("忽略空白")}</Toggle>}
        <Toggle on={words} onClick={toggleWords}>{tr("字詞標示")}</Toggle>
        {onClose && <button className="icobtn" onClick={onClose} title={tr("關閉（Esc）")}><IcClose /></button>}
      </div>
      <div ref={bodyRef} className={`diffbody${lineOps ? " ops" : ""}${inline ? " lc" : ""}${mode === "split" ? " split" : ""}`}>
        {err ? <div className="diffnote">{err}</div>
          : !diff ? <div className="diffnote">{tr("載入中…")}</div>
          : diff.binary ? <div className="diffnote">{tr("二進位檔案，無法顯示差異")}</div>
          : !lines.length ? <div className="diffnote">{empty}</div>
          : mode === "split" ? split() : unified()}
        {diff?.truncated && <div className="diffnote">{tr("差異過大，只顯示前 2MB")}</div>}
      </div>
      {lineOps && sel.size > 0 && (
        <div className="selbar">
          <span>{tr("已選 {size} 行", { size: sel.size })}</span>
          {ops === "unstaged" && <button className="btn danger" disabled={busy} onClick={() => apply("discard", sel)}>{tr("捨棄")}</button>}
          {ops !== "staged"
            ? <button className="btn pri" disabled={busy} onClick={() => apply("stage", sel)}>{tr("暫存所選行")}</button>
            : <button className="btn pri" disabled={busy} onClick={() => apply("unstage", sel)}>{tr("取消暫存所選行")}</button>}
          <button className="btn" onClick={() => setSel(new Set())}>{tr("取消選取")}<kbd>Esc</kbd></button>
        </div>
      )}
    </div>
  );
}
