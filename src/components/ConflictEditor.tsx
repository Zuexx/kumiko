import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { errText, type ConflictFile } from "../ipc/api";
import {
  CONFLICT_VIEWS, buildText, emptyPick, isResolved, modeOf, parseConflicts, pickMode, resultOf, sideDoc, toggleLine,
  type BlockMode, type ConflictSeg, type ConflictView, type ParsedConflicts, type Pick, type ResultLine,
} from "../conflict";
import { IcClose } from "./icons";
import { tr } from "../i18n";
import { langOf, type Tok } from "../syntax";
import { useLineTokens } from "../hooks/useSyntax";
import { Code } from "./Code";

interface Props {
  path: string;
  load: () => Promise<ConflictFile>;
  /** 進行中的操作（merge、rebase…），決定兩邊怎麼稱呼 */
  operation: string | null;
  headBranch: string | null;
  defaultView: ConflictView;
  busy?: boolean;
  onSave: (content: string) => void;
  onSide: (side: "ours" | "theirs") => void;
  onClose: () => void;
  /** 所在分頁是不是目前分頁；不是就不聽鍵盤 */
  active?: boolean;
}

/** 共同段落超過這麼多行就折起來，只留衝突前後各 CTX 行 */
const FOLD = 10, CTX = 3;

const BLOCK_MODES: [BlockMode, string][] = [["o", tr("用目前的")], ["t", tr("用合併進來的")], ["ot", tr("兩邊都要（目前在前）")], ["to", tr("兩邊都要（合併在前）")]];

export function ConflictEditor({ path, load, operation, headBranch, defaultView, busy, onSave, onSide, onClose, active = true }: Props) {
  const [file, setFile] = useState<ConflictFile | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [view, setView] = useState<ConflictView>(defaultView);
  const [editing, setEditing] = useState<{ n: number; text: string } | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [cur, setCur] = useState(0);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setFile(null); setErr(null); setEditing(null); setOpen(new Set()); setCur(0);
    load().then((f) => {
      if (!live) return;
      setFile(f);
      setPicks(Array.from({ length: f.text ? parseConflicts(f.text).conflicts : 0 }, emptyPick));
    }).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [load, path]);

  const parsed = useMemo(() => (file?.text != null ? parseConflicts(file.text) : null), [file]);
  const confs = useMemo(() => (parsed ? parsed.segs.filter((s): s is ConflictSeg => s.kind === "conf") : []), [parsed]);
  const left = picks.filter((p) => !isResolved(p)).length;
  const output = parsed && confs.length ? buildText(parsed, picks) : null;

  // 上色：我方、他方、結果各自接成一份文件整段上色（手改的文字框不上色）
  const lang = useMemo(() => langOf(path), [path]);
  const oDoc = useMemo(() => (parsed ? sideDoc(parsed, (c) => c.ours) : null), [parsed]);
  const tDoc = useMemo(() => (parsed ? sideDoc(parsed, (c) => c.theirs) : null), [parsed]);
  const rDoc = useMemo(() => (parsed ? sideDoc(parsed, (c, n) => (resultOf(c, picks[n] ?? emptyPick()) ?? []).map((l) => l.text)) : null), [parsed, picks]);
  const oTok = useLineTokens(oDoc?.lines ?? null, lang);
  const tTok = useLineTokens(tDoc?.lines ?? null, lang);
  const rTok = useLineTokens(rDoc?.lines ?? null, lang);
  const tk = (side: "o" | "t" | "r", si: number, k: number): Tok[] | undefined => {
    const [doc, toks] = side === "o" ? [oDoc, oTok] : side === "t" ? [tDoc, tTok] : [rDoc, rTok];
    return doc && toks ? toks[doc.start[si] + k] : undefined;
  };

  const rebase = operation === "rebase";
  const oursName = rebase ? tr("基底") : tr("目前{v}", { v: headBranch ? " " + headBranch : "" });
  const theirsLabel = parsed?.theirsLabel?.replace(/^[0-9a-f]{7,40}\s*/, "") || null;
  const tl = theirsLabel ? " " + theirsLabel : "";
  const theirsName = rebase ? tr("要套用的提交{tl}", { tl }) : tr("合併進來{tl}", { tl });

  const setPick = (n: number, p: Pick) => setPicks((l) => l.map((x, i) => (i === n ? p : x)));
  const goto = (n: number) => {
    if (!confs.length) return;
    const k = (n + confs.length) % confs.length;
    setCur(k);
    root.current?.querySelectorAll(`[data-c="${k}"]`).forEach((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  };
  const nextOpen = (from: number) => {
    for (let d = 1; d <= picks.length; d++) { const k = (from + d) % picks.length; if (!isResolved(picks[k])) return k; }
    return -1;
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!active) return;
      if (e.key === "Escape" && !editing) onClose();
      if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); goto(cur + (e.key === "ArrowDown" ? 1 : -1)); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  // ---------- 共用片段 ----------
  const code = (t: string, toks?: Tok[]) => <span className="code"><Code text={t} toks={toks} /></span>;
  const tag = (s: "o" | "t") => <span className={`ctag ${s}`}>{s === "o" ? oursName : theirsName}</span>;

  /** 依折疊狀態列出共同段落要顯示的行；null 代表折起來的那一列 */
  const ctxRows = (si: number, lines: string[], first: boolean, last: boolean): (number | null)[] => {
    if (lines.length <= FOLD || open.has(si)) return lines.map((_, k) => k);
    const head = first ? 0 : CTX, tail = last ? 0 : CTX;
    return [...Array.from({ length: head }, (_, k) => k), null, ...Array.from({ length: tail }, (_, k) => lines.length - tail + k)];
  };
  const fold = (si: number, n: number, cls = "fold") => (
    <div className={cls} onClick={() => setOpen((s) => new Set(s).add(si))}>{tr("⋯ {n} 行相同，點開顯示 ⋯", { n })}</div>
  );

  const editBox = (n: number) => editing && editing.n === n && (
    <div className="cedit">
      <textarea autoFocus spellCheck={false} value={editing.text} rows={Math.max(3, editing.text.split("\n").length + 1)}
        onChange={(e) => setEditing({ n, text: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.stopPropagation(); setEditing(null); }
          if (e.key === "Enter" && e.ctrlKey) finishEdit();
        }} />
      <div className="ceacts">
        <span className="diffhint">{tr("Ctrl+Enter 完成、Esc 取消")}</span>
        <button className="btn" onClick={() => setEditing(null)}>{tr("取消")}</button>
        <button className="btn pri" onClick={finishEdit}>{tr("完成")}</button>
      </div>
    </div>
  );
  const startEdit = (n: number) => {
    const r = resultOf(confs[n], picks[n]) ?? [...confs[n].ours.map((text) => ({ text })), ...confs[n].theirs.map((text) => ({ text }))];
    setEditing({ n, text: r.map((l) => l.text).join("\n") });
  };
  function finishEdit() {
    if (!editing) return;
    setPick(editing.n, { ...picks[editing.n], edit: editing.text === "" ? [] : editing.text.split("\n") });
    setEditing(null);
  }
  const resLines = (rl: ResultLine[], ln: () => number, si: number) => rl.map((l, k) => (
    <div key={k} className={`cr ${l.from}`}><span className="ln">{ln()}</span><span className="bar" />{code(l.text, tk("r", si, k))}</div>
  ));

  // ---------- 三種版面 ----------
  const renderC = (p: ParsedConflicts) => {
    let on = 0, tn = 0, rn = 0, n = -1;
    return (
      <div className="cc">
        <div className="cc-head"><div>{tag("o")}</div><div /><div><b>{tr("結果")}</b><span className="diffhint">{tr("可按「編輯」直接改")}</span></div><div /><div>{tag("t")}</div></div>
        {p.segs.map((s, si) => {
          if (s.kind === "ctx") {
            return ctxRows(si, s.lines, si === 0, si === p.segs.length - 1).map((k, j) => {
              if (k === null) { const hidden = s.lines.length - ctxRows(si, s.lines, si === 0, si === p.segs.length - 1).length + 1; on += hidden; tn += hidden; rn += hidden; return <Fragment key={`${si}f`}>{fold(si, hidden, "fold cc-fold")}</Fragment>; }
              on++; tn++; rn++;
              const t = s.lines[k];
              return <div key={`${si}-${j}`} className="cc-row"><div className="cl"><span className="ln">{on}</span>{code(t, tk("o", si, k))}</div><div className="cg" /><div className="cl"><span className="ln">{rn}</span>{code(t, tk("r", si, k))}</div><div className="cg" /><div className="cl"><span className="ln">{tn}</span>{code(t, tk("t", si, k))}</div></div>;
            });
          }
          const c = s, i = ++n, pk = picks[i] ?? emptyPick(), rl = resultOf(c, pk);
          const used = (side: "o" | "t") => pk.edit == null && pk[side].length > 0;
          const push = (side: "o" | "t") => {
            if (used(side)) return setPick(i, { ...pk, [side]: [], edit: null });
            const all = Array.from({ length: side === "o" ? c.ours.length : c.theirs.length }, (_, k) => k);
            const fresh = pk.edit != null ? emptyPick() : pk;
            if (!all.length) return setPick(i, pickMode(c, side));
            setPick(i, { ...fresh, [side]: all, first: !fresh.o.length && !fresh.t.length ? side : fresh.first, edit: null });
          };
          return (
            <div key={si} className={`cc-row conf${i === cur ? " cur" : ""}`} data-c={i} onClick={() => setCur(i)}>
              <div className={`side o${used("o") ? " used" : ""}`}>{c.ours.length ? c.ours.map((l, k) => <div key={k} className="cl"><span className="ln">{++on}</span>{code(l, tk("o", si, k))}</div>) : <div className="none">{tr("（這邊沒有內容）")}</div>}</div>
              <div className="cg"><button className={`arw o${used("o") ? " x" : ""}`} title={used("o") ? tr("撤回") : tr("推入結果")} onClick={() => push("o")}>{used("o") ? "✕" : "»"}</button></div>
              <div className={`mid${rl ? " done" : ""}`}>
                {editing?.n === i ? editBox(i) : rl ? (
                  <>
                    {resLines(rl, () => ++rn, si)}
                    {!rl.length && <div className="none">{tr("（這塊刪除）")}</div>}
                    <div className="mid-acts"><button className="btn sm" onClick={() => startEdit(i)}>{tr("編輯")}</button><button className="btn sm" onClick={() => setPick(i, emptyPick())}>{tr("復原")}</button></div>
                  </>
                ) : (
                  <div className="hole">{tr("← 從左或右推入 →")}<button className="btn sm" onClick={() => startEdit(i)}>{tr("手動編輯")}</button></div>
                )}
              </div>
              <div className="cg"><button className={`arw t${used("t") ? " x" : ""}`} title={used("t") ? tr("撤回") : tr("推入結果")} onClick={() => push("t")}>{used("t") ? "✕" : "«"}</button></div>
              <div className={`side t${used("t") ? " used" : ""}`}>{c.theirs.length ? c.theirs.map((l, k) => <div key={k} className="cl"><span className="ln">{++tn}</span>{code(l, tk("t", si, k))}</div>) : <div className="none">{tr("（這邊沒有內容）")}</div>}</div>
            </div>
          );
        })}
      </div>
    );
  };

  const renderA = (p: ParsedConflicts) => {
    const pane = (side: "o" | "t") => {
      let ln = 0, n = -1;
      return p.segs.map((s, si) => {
        if (s.kind === "ctx") {
          const rows = ctxRows(si, s.lines, si === 0, si === p.segs.length - 1);
          return rows.map((k) => {
            if (k === null) { const hidden = s.lines.length - rows.length + 1; ln += hidden; return <Fragment key={`${si}f`}>{fold(si, hidden)}</Fragment>; }
            return <div key={`${si}-${k}`} className="al dim"><span /><span className="ln">{++ln}</span>{code(s.lines[k], tk(side, si, k))}</div>;
          });
        }
        const i = ++n, pk = picks[i] ?? emptyPick(), lines = side === "o" ? s.ours : s.theirs;
        return (
          <div key={si} className={`ablk${i === cur ? " cur" : ""}`} data-c={i}>
            <div className="hk">{tr("衝突 {n}", { n: i + 1 })}{pk.edit != null && <span>{tr("（已手動編輯）")}</span>}</div>
            {lines.length ? lines.map((l, k) => (
              <div key={k} className={`al c ${side}`} onClick={() => { setCur(i); setPick(i, toggleLine(pk.edit != null ? emptyPick() : pk, side, k)); }}>
                <span className={`pick-ck${pk.edit == null && pk[side].includes(k) ? " on" : ""}`} /><span className="ln">{++ln}</span>{code(l, tk(side, si, k))}
              </div>
            )) : <div className="none">{tr("（這邊沒有內容）")}</div>}
          </div>
        );
      });
    };
    let rn = 0, n = -1;
    const allSide = (side: "o" | "t") => setPicks(confs.map((c) => pickMode(c, side)));
    return (
      <div className="ca">
        <div className="ca-top">
          <div className="ca-pane"><div className="ph">{tag("o")}<span className="diffhint">{tr("點行勾選要保留的")}</span><span className="spacer" /><button className="btn sm" onClick={() => allSide("o")}>{tr("全部用這邊")}</button></div><div className="pb">{pane("o")}</div></div>
          <div className="ca-pane"><div className="ph">{tag("t")}<span className="spacer" /><button className="btn sm" onClick={() => allSide("t")}>{tr("全部用這邊")}</button></div><div className="pb">{pane("t")}</div></div>
        </div>
        <div className="ca-pane bottom">
          <div className="ph"><b>{tr("結果")}</b><span className="diffhint">{tr("色條標出每行來自哪邊")}</span><span className="spacer" /><button className="btn sm" onClick={() => setPicks(confs.map(emptyPick))}>{tr("全部重設")}</button></div>
          <div className="pb">
            {p.segs.map((s, si) => {
              if (s.kind === "ctx") {
                const rows = ctxRows(si, s.lines, si === 0, si === p.segs.length - 1);
                return rows.map((k) => {
                  if (k === null) { const hidden = s.lines.length - rows.length + 1; rn += hidden; return <Fragment key={`${si}f`}>{fold(si, hidden)}</Fragment>; }
                  return <div key={`${si}-${k}`} className="cr"><span className="ln">{++rn}</span><span className="bar" />{code(s.lines[k], tk("r", si, k))}</div>;
                });
              }
              const i = ++n, rl = resultOf(s, picks[i] ?? emptyPick());
              return (
                <div key={si} className={`rblk${i === cur ? " cur" : ""}`} data-c={i}>
                  {editing?.n === i ? editBox(i) : rl ? (
                    <>{resLines(rl, () => ++rn, si)}{!rl.length && <div className="none">{tr("（衝突 {n} 這塊刪除）", { n: i + 1 })}</div>}<button className="btn sm redit" onClick={() => startEdit(i)}>{tr("編輯")}</button></>
                  ) : <div className="hole">{tr("衝突 {n}：在上方勾選要保留的行", { n: i + 1 })}<button className="btn sm" onClick={() => startEdit(i)}>{tr("手動編輯")}</button></div>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const renderB = (p: ParsedConflicts) => {
    let ln = 0, n = -1;
    return (
      <div className="cb">
        {p.segs.map((s, si) => {
          if (s.kind === "ctx") {
            const rows = ctxRows(si, s.lines, si === 0, si === p.segs.length - 1);
            return rows.map((k) => {
              if (k === null) { const hidden = s.lines.length - rows.length + 1; ln += hidden; return <Fragment key={`${si}f`}>{fold(si, hidden)}</Fragment>; }
              return <div key={`${si}-${k}`} className="bl"><span className="ln">{++ln}</span>{code(s.lines[k], tk("o", si, k))}</div>;
            });
          }
          const i = ++n, pk = picks[i] ?? emptyPick(), md = modeOf(s, pk), rl = resultOf(s, pk);
          const side = (x: "o" | "t", lines: string[]) => (
            <div className={`sd ${x}`}><div className="cap">{tag(x)}</div>{lines.length ? lines.map((l, k) => <div key={k} className="bl"><span className="ln" />{code(l, tk(x, si, k))}</div>) : <div className="none">{tr("（這邊沒有內容）")}</div>}</div>
          );
          return (
            <div key={si} className={`blk${rl ? " done" : ""}${i === cur ? " cur" : ""}`} data-c={i} onClick={() => setCur(i)}>
              <div className="bh">
                <span className="lbl">{(rl ? "✓ " : "") + tr("衝突 {n}", { n: i + 1 })}</span>
                {BLOCK_MODES.map(([m, t]) => <button key={m} className={`chip${md === m ? " on" : ""}`} onClick={() => setPick(i, md === m ? emptyPick() : pickMode(s, m))}>{t}</button>)}
                <span className="spacer" />
                <button className={`chip${md === "mix" ? " on" : ""}`} onClick={() => startEdit(i)}>{tr("手動編輯")}</button>
                {rl && <button className="chip" onClick={() => setPick(i, emptyPick())}>{tr("復原")}</button>}
              </div>
              {editing?.n === i ? editBox(i) : rl ? (
                <div className="res">{resLines(rl, () => ++ln, si)}{!rl.length && <div className="none">{tr("（這塊刪除）")}</div>}</div>
              ) : <div className="side2">{side("o", s.ours)}{side("t", s.theirs)}</div>}
            </div>
          );
        })}
      </div>
    );
  };

  // ---------- 外框 ----------
  let body: ReactNode;
  if (err) body = <div className="diffnote">{err}</div>;
  else if (!file) body = <div className="diffnote">{tr("載入中…")}</div>;
  else if (!parsed || !confs.length) {
    const why = file.binary ? tr("這是二進位檔案，無法逐行合併。")
      : !file.ours || !file.theirs ? tr("{v}刪除了這個檔案，另一邊則有修改。", { v: !file.ours ? oursName : theirsName })
      : tr("檔案裡已經沒有衝突標記。");
    body = (
      <div className="cside">
        <p>{tr("{why}選一邊整個採用：", { why })}</p>
        <div className="acts">
          <button className="btn" disabled={busy} onClick={() => onSide("ours")}>{tr("用{name}", { name: oursName })}{!file.ours ? tr("（刪除檔案）") : ""}</button>
          <button className="btn" disabled={busy} onClick={() => onSide("theirs")}>{tr("用{name}", { name: theirsName })}{!file.theirs ? tr("（刪除檔案）") : ""}</button>
          {file.text != null && file.ours && file.theirs && <button className="btn pri" disabled={busy} onClick={() => onSave(file.text!)}>{tr("保留目前內容並標記為已解決")}</button>}
        </div>
      </div>
    );
  } else body = view === "A" ? renderA(parsed) : view === "B" ? renderB(parsed) : renderC(parsed);

  return (
    <div className="diffview conflictview" ref={root}>
      <div className="diffhead">
        <div className="path">{path}<small>{tr("衝突")}</small></div>
        {parsed && confs.length > 0 && (
          <>
            <span className="ccount">{left ? tr("還有 {left} 處衝突", { left }) : tr("衝突都處理完了")}</span>
            <button className="btn sm" title={tr("上一處（Alt+↑）")} onClick={() => goto(cur - 1)}>↑</button>
            <button className="btn sm" title={tr("下一處（Alt+↓）")} onClick={() => goto(left ? Math.max(0, nextOpen(cur)) : cur + 1)}>↓</button>
          </>
        )}
        <div className="spacer" />
        {parsed && confs.length > 0 && (
          <>
            <div className="seg">{CONFLICT_VIEWS.map((v) => <span key={v.id} className={view === v.id ? "on" : ""} onClick={() => setView(v.id)}>{v.label}</span>)}</div>
            <button className="btn" disabled={busy} title={tr("不看內容，整個檔案採用目前這邊")} onClick={() => onSide("ours")}>{tr("全用目前的")}</button>
            <button className="btn" disabled={busy} title={tr("不看內容，整個檔案採用合併進來的")} onClick={() => onSide("theirs")}>{tr("全用合併進來的")}</button>
            <button className="btn pri" disabled={busy || output === null} onClick={() => output !== null && onSave(output)}>{tr("儲存並標記為已解決")}</button>
          </>
        )}
        <button className="icobtn" onClick={onClose} title={tr("關閉（Esc）")}><IcClose /></button>
      </div>
      <div className="cbody">{body}</div>
    </div>
  );
}
