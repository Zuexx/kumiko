import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Commit } from "../api";
import type { RowLayout } from "../graph";
import { alpha, hue, initials, relTime, type GraphTheme } from "../themes";
import { IcHead, IcLocal, IcRemote, IcTag } from "./icons";
import { Resizer } from "./ui";

export interface GraphRowData {
  hash: string;
  parents: string[];
  commit?: Commit;
  wip?: boolean;
}

export type PillKind = "head" | "local" | "remote" | "tag";
/** 同一個提交上同名的本機與遠端分支合成一個標籤 */
export interface Pill {
  key: string;
  name: string;
  kinds: Set<PillKind>;
  local?: string;
  remote?: string;
  tag?: string;
}

interface Props {
  rows: GraphRowData[];
  layout: RowLayout[];
  maxLanes: number;
  theme: GraphTheme;
  pills: Map<string, Pill[]>;
  selected: string | null;
  focus: { set: Set<string>; fork: Set<string> } | null;
  matches: Set<string> | null;
  wipText: string;
  scrollTo: { hash: string; n: number } | null;
  onSelect: (hash: string) => void;
  onMove: (delta: number) => void;
  onPill: (p: Pill, dbl: boolean) => void;
  onContext: (hash: string, x: number, y: number) => void;
  cols: GraphCols;
  onCols: (c: GraphCols) => void;
}

/** 欄寬；graph 為 null 時依車道數自動 */
export interface GraphCols { refs: number; graph: number | null; author: number; time: number }
export const DEFAULT_COLS: GraphCols = { refs: 170, graph: null, author: 128, time: 84 };

const OVERSCAN = 12;
const failedAvatars = new Set<string>();

export const CommitGraph = memo(function CommitGraph(props: Props) {
  const { rows, layout, maxLanes, theme: T, pills, selected, focus, matches, cols, onCols } = props;
  const sc = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, h: 800 });
  const [, bump] = useState(0);

  const R = T.rowH, W = T.laneW;
  const REFW = cols.refs;
  const autoGw = Math.min(maxLanes, 9) * W + W;
  const gw = cols.graph ?? autoGw;
  const tpl = `${REFW}px ${gw}px minmax(160px,1fr) ${cols.author}px ${cols.time}px`;
  const X = (c: number) => REFW + W * 0.9 + c * W;
  const color = (i: number) => T.palette[i % T.palette.length];

  useLayoutEffect(() => {
    const el = sc.current!;
    const ro = new ResizeObserver(() => setView({ top: el.scrollTop, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 外部要求捲到某列（側欄點選、方向鍵）
  useEffect(() => {
    if (!props.scrollTo) return;
    const i = rows.findIndex((r) => r.hash === props.scrollTo!.hash);
    const el = sc.current;
    if (i < 0 || !el) return;
    const y = i * R;
    if (y < el.scrollTop || y + R > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.abs(y - el.scrollTop) > el.clientHeight * 2 ? y - el.clientHeight / 3 : y < el.scrollTop ? y : y + R - el.clientHeight;
    }
  }, [props.scrollTo]); // eslint-disable-line react-hooks/exhaustive-deps

  const first = Math.max(0, Math.floor(view.top / R) - OVERSCAN);
  const last = Math.min(rows.length - 1, Math.ceil((view.top + view.h) / R) + OVERSCAN);
  const dimmed = (h: string) => (focus ? !focus.set.has(h) : matches ? !matches.has(h) : false);

  const curve = (xa: number, ya: number, xb: number, yb: number, down: boolean) => {
    if (xa === xb) return `M${xa} ${ya}V${yb}`;
    if (T.curve === "bezier") return `M${xa} ${ya}C${xa} ${yb} ${xb} ${ya} ${xb} ${yb}`;
    const r = Math.min(T.elbowR ?? 6, Math.abs(xb - xa), Math.abs(yb - ya));
    const s = Math.sign(xb - xa);
    return down
      ? `M${xa} ${ya}H${xb - s * r}Q${xb} ${ya} ${xb} ${ya + r}V${yb}` // 節點 → 下方車道
      : `M${xa} ${ya}V${yb - r}Q${xa} ${yb} ${xa + s * r} ${yb}H${xb}`; // 上方車道 → 節點
  };

  const inkF = T.ink ? "url(#inkdot)" : undefined;
  const rowEls = [];
  const segs = [];
  const nodes = [];
  const forks: { x: number; y: number }[] = [];
  for (let i = first; i <= last; i++) {
    const c = rows[i], l = layout[i];
    const y0 = i * R, yc = y0 + R / 2, y1 = y0 + R;
    const dim = dimmed(c.hash);
    const sel = c.hash === selected;
    const lc = color(l.col);
    const prevWip = rows[i - 1]?.wip;

    // ---- 線段 ----
    const parts: string[] = [];
    const P = (d: string, col: number, dash = false) =>
      parts.push(`<path d="${d}" stroke="${color(col)}"${dash ? ' stroke-dasharray="3 3"' : ""}/>`);
    l.before.forEach((h, k) => {
      if (h === null) return;
      const dash = !!prevWip && k === layout[i - 1].col;
      if (h === c.hash) P(curve(X(k), y0, X(l.col), yc, false), k, dash);
      else P(`M${X(k)} ${y0}V${yc}`, k, dash);
    });
    l.after.forEach((h, k) => {
      if (h === null) return;
      if (k === l.col) P(`M${X(k)} ${yc}V${y1}`, k, !!c.wip);
      else if (l.extra.includes(k) && l.before[k] !== h) P(curve(X(l.col), yc, X(k), y1, true), k);
      else P(`M${X(k)} ${yc}V${y1}`, k);
    });
    l.extra.forEach((k) => {
      if (k !== l.col && l.before[k] === l.after[k]) P(curve(X(l.col), yc, X(k), y1, true), k);
    });
    const rp = pills.get(c.hash);
    if (rp?.length) parts.push(`<path d="M${REFW - 4} ${yc}H${X(l.col)}" stroke="${lc}" stroke-width="1.2" opacity="${dim ? 0.12 : 0.55}"/>`);
    segs.push(<g key={c.hash} opacity={dim ? 0.18 : 1} dangerouslySetInnerHTML={{ __html: parts.join("") }} />);

    // ---- 節點 ----
    const x = X(l.col);
    const op = dim ? 0.22 : 1;
    const merge = c.parents.length > 1;
    const cm = c.commit;
    if (c.wip) {
      nodes.push(<circle key={c.hash} cx={x} cy={yc} r={T.node === "ring" ? 6 : T.nodeR - 1} fill="var(--bg)" stroke={lc} strokeWidth={2} strokeDasharray="3 2.5" />);
    } else if (T.node !== "ring" && !merge && cm) {
      const r = T.nodeR;
      const showImg = cm.avatar && !failedAvatars.has(cm.avatar);
      const inset = 2.2;
      const img = showImg ? (
        <image href={cm.avatar} x={x - r + inset} y={yc - r + inset} width={2 * r - 2 * inset} height={2 * r - 2 * inset}
          clipPath="url(#avclip)" preserveAspectRatio="xMidYMid slice"
          onError={() => { failedAvatars.add(cm.avatar); bump((n) => n + 1); }} />
      ) : (
        <>
          <circle cx={x} cy={yc} r={r - 2.2} fill={`hsl(${hue(cm.author)} 45% ${T.light ? 55 : 38}%)`} />
          <text x={x} y={yc + 3.6} textAnchor="middle" fontSize={r * 0.82} fontWeight={700} fill="#fff" fontFamily="Noto Sans TC, sans-serif">{initials(cm.author)}</text>
        </>
      );
      nodes.push(
        <g key={c.hash} opacity={op}>
          <circle cx={x} cy={yc} r={r} fill={lc} filter={inkF} />
          {img}
        </g>,
      );
    } else if (T.node === "avatar") {
      nodes.push(<circle key={c.hash} cx={x} cy={yc} r={5} fill={lc} opacity={op} stroke="var(--bg)" strokeWidth={2} filter={inkF} />);
    } else {
      nodes.push(<circle key={c.hash} cx={x} cy={yc} r={merge ? 3.2 : T.nodeR} fill={merge ? lc : "var(--bg)"} stroke={lc} strokeWidth={T.ink ? 2.4 : 2} opacity={op} filter={inkF} />);
    }
    if (sel && !c.wip) nodes.push(<circle key={c.hash + "-sel"} cx={x} cy={yc} r={(T.node === "ring" ? T.nodeR : merge ? 5 : T.nodeR) + 4} fill="none" stroke={lc} strokeWidth={1.5} opacity={0.7} />);
    if (focus?.fork.has(c.hash)) forks.push({ x, y: yc });

    // ---- 文字列 ----
    const band = sel ? { background: `linear-gradient(90deg,${alpha(lc, T.bandAlpha + 0.08)},${alpha(lc, T.bandAlpha)} 40%,var(--sel))` } : undefined;
    rowEls.push(
      <div key={c.hash} className={`row${sel ? " sel" : ""}${dim ? " dim" : ""}${c.wip ? " wip" : ""}`}
        style={{ top: y0, height: R, gridTemplateColumns: tpl, ...band }}
        onMouseDown={() => props.onSelect(c.hash)}
        onContextMenu={(e) => { e.preventDefault(); props.onSelect(c.hash); if (!c.wip) props.onContext(c.hash, e.clientX, e.clientY); }}>
        <div className="refs">{rp?.length ? <PillView pills={rp} color={lc} T={T} onPill={props.onPill} /> : null}</div>
        <div />
        <div className="msg">{focus?.fork.has(c.hash) && <span className="forktag">分岔點</span>}{c.wip ? <><b>// 進行中的變更</b>　{props.wipText}</> : cm?.subject}</div>
        <div className="au">{cm?.author}</div>
        <div className="dt" title={cm ? new Date(cm.time * 1000).toLocaleString("zh-TW") : undefined}>{cm ? relTime(cm.time) : ""}</div>
      </div>,
    );
  }
  for (const f of forks) nodes.push(<circle key={"fork" + f.y} cx={f.x} cy={f.y} r={T.nodeR + 6} fill="none" stroke="var(--text)" strokeWidth={2} strokeDasharray="4 3" />);

  const H = rows.length * R;
  return (
    <>
      <div className="colhead" style={{ gridTemplateColumns: tpl }}>
        <div style={{ justifyContent: "flex-end" }}>分支／標籤
          <Resizer style={{ left: "100%" }} value={REFW} min={60} max={360} onChange={(v) => onCols({ ...cols, refs: v })} onReset={() => onCols({ ...cols, refs: DEFAULT_COLS.refs })} />
        </div>
        <div>圖
          <Resizer style={{ left: "100%" }} value={gw} min={W * 2} max={W * 40} onChange={(v) => onCols({ ...cols, graph: v })} onReset={() => onCols({ ...cols, graph: null })} />
        </div>
        <div>提交訊息</div>
        <div>作者
          <Resizer style={{ left: 0 }} dir={-1} value={cols.author} min={60} max={300} onChange={(v) => onCols({ ...cols, author: v })} onReset={() => onCols({ ...cols, author: DEFAULT_COLS.author })} />
        </div>
        <div>時間
          <Resizer style={{ left: 0 }} dir={-1} value={cols.time} min={56} max={200} onChange={(v) => onCols({ ...cols, time: v })} onReset={() => onCols({ ...cols, time: DEFAULT_COLS.time })} />
        </div>
      </div>
      <div className="scroller" ref={sc} tabIndex={0}
        onScroll={(e) => setView({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); props.onMove(e.key === "ArrowDown" ? 1 : -1); }
          if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); props.onMove((e.key === "PageDown" ? 1 : -1) * Math.floor(view.h / R)); }
        }}>
        <div className="rows" style={{ height: H }}>
          {rowEls}
          <svg className="graph" width={REFW + gw} height={H} fill="none" strokeWidth={T.ink ? T.lineW * 1.35 : T.lineW} strokeLinecap="round">
            <defs>
              <clipPath id="avclip" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5" /></clipPath>
              <filter id="ink" x="-5%" y="-5%" width="110%" height="110%">
                {/* 慢速擺動（筆勢）＋細微毛邊＋外暈（墨滲） */}
                <feTurbulence type="fractalNoise" baseFrequency=".018 .035" numOctaves={1} seed={3} result="n1" />
                <feDisplacementMap in="SourceGraphic" in2="n1" scale={2.6} result="w" />
                <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves={1} seed={9} result="n2" />
                <feDisplacementMap in="w" in2="n2" scale={0.9} result="r" />
                <feGaussianBlur in="r" stdDeviation=".55" result="d" />
                <feGaussianBlur in="r" stdDeviation="1.8" result="b" />
                <feComponentTransfer in="b" result="halo"><feFuncA type="linear" slope=".38" /></feComponentTransfer>
                <feMerge><feMergeNode in="halo" /><feMergeNode in="d" /></feMerge>
              </filter>
              <filter id="inkdot" x="-50%" y="-50%" width="200%" height="200%">
                <feTurbulence type="fractalNoise" baseFrequency=".25" numOctaves={2} seed={7} result="n" />
                <feDisplacementMap in="SourceGraphic" in2="n" scale={2} result="d" />
                <feGaussianBlur in="d" stdDeviation="1.5" result="b" />
                <feComponentTransfer in="b" result="halo"><feFuncA type="linear" slope=".4" /></feComponentTransfer>
                <feMerge><feMergeNode in="halo" /><feMergeNode in="d" /></feMerge>
              </filter>
              <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="3" result="b" />
                <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
            </defs>
            <g filter={T.ink ? "url(#ink)" : T.glow ? "url(#glow)" : undefined} opacity={T.ink ? 0.9 : T.glow ? 0.95 : 1}>{segs}</g>
            <g filter={T.glow ? "url(#glow)" : undefined}>{nodes}</g>
          </svg>
        </div>
      </div>
    </>
  );
});

function PillView({ pills, color, T, onPill }: { pills: Pill[]; color: string; T: GraphTheme; onPill: Props["onPill"] }) {
  const p = pills[0];
  const head = p.kinds.has("head");
  const style = { background: head ? color : alpha(color, T.light ? 0.12 : 0.18), borderColor: alpha(color, 0.6), color: head ? (T.light ? "#fff" : "#0b0f17") : color };
  return (
    <>
      <span className="pill" style={style} title={p.name}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => onPill(p, false)} onDoubleClick={() => onPill(p, true)}>
        {p.kinds.has("head") && <IcHead />}
        {p.kinds.has("local") && !head && <IcLocal />}
        {p.kinds.has("remote") && <IcRemote />}
        {p.kinds.has("tag") && <IcTag />}
        <span>{p.name}</span>
      </span>
      {pills.length > 1 && (
        <span className="pill" style={{ borderColor: alpha(color, 0.4), color, background: "transparent" }}
          title={pills.slice(1).map((x) => x.name).join("\n")}>+{pills.length - 1}</span>
      )}
    </>
  );
}
