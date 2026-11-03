import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Commit, PrSummary, Stash } from "../api";
import { stashLabel } from "../stash";
import { checkSummary, CK_ICON, prNum } from "../pr";
import { edgeLit, type RowLayout } from "../graph";
import { alpha, hue, initials, relTime, type GraphTheme } from "../themes";
import { IcHead, IcLocal, IcRemote, IcTag } from "./icons";
import { Resizer } from "./ui";
import { dateLocale, tr } from "../i18n";

export interface GraphRowData {
  hash: string;
  parents: string[];
  commit?: Commit;
  wip?: boolean;
  /** 畫在提交圖上的暫存（B 版） */
  stash?: Stash;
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
  /** 分支標籤對應的 PR（同儲存庫的 head 分支） */
  prOf?: (p: Pill) => PrSummary | undefined;
  onPr?: (n: number) => void;
  cols: GraphCols;
  onCols: (c: GraphCols) => void;
  /** 就地加標籤：畫在那一列分支標籤的最前面 */
  slot?: { hash: string; node: ReactNode } | null;
  /** 提交訊息欄標題右邊（載入筆數） */
  headNote?: ReactNode;
  /** 接在最後一列下面，跟著捲動 */
  tail?: ReactNode;
  /** 捲動時回報離底部還剩幾列 */
  onNearEnd?: (rowsLeft: number) => void;
}

/** 欄寬；graph 為 null 時依車道數自動 */
export interface GraphCols { refs: number; graph: number | null; author: number; time: number }
export const DEFAULT_COLS: GraphCols = { refs: 170, graph: null, author: 128, time: 100 };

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
  const { onNearEnd } = props;
  useEffect(() => { onNearEnd?.(rows.length - 1 - last); }, [last, rows.length, onNearEnd]);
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

    // ---- 線段：每段依它連接的兩個提交決定亮暗，不看所在列 ----
    const lit: string[] = [], dark: string[] = [];
    const P = (d: string, col: number, from: string | null, to: string | null, dash = false) =>
      (edgeLit(from, to, c.hash, focus, matches) ? lit : dark).push(`<path d="${d}" stroke="${color(col)}"${dash ? ' stroke-dasharray="3 3"' : ""}/>`);
    l.before.forEach((h, k) => {
      if (h === null) return;
      const dash = !!prevWip && k === layout[i - 1].col;
      if (h === c.hash) P(curve(X(k), y0, X(l.col), yc, false), k, l.beforeFrom[k], h, dash);
      else P(`M${X(k)} ${y0}V${yc}`, k, l.beforeFrom[k], h, dash);
    });
    l.after.forEach((h, k) => {
      if (h === null) return;
      if (k === l.col) P(`M${X(k)} ${yc}V${y1}`, k, c.hash, h, !!c.wip || !!c.stash);
      else if (l.extra.includes(k) && l.before[k] !== h) P(curve(X(l.col), yc, X(k), y1, true), k, c.hash, h);
      else P(`M${X(k)} ${yc}V${y1}`, k, l.afterFrom[k], h);
    });
    l.extra.forEach((k) => {
      if (k !== l.col && l.before[k] === l.after[k]) P(curve(X(l.col), yc, X(k), y1, true), k, c.hash, l.after[k]);
    });
    const rp = pills.get(c.hash);
    if (rp?.length) lit.push(`<path d="M${REFW - 4} ${yc}H${X(l.col)}" stroke="${lc}" stroke-width="1.2" opacity="${dim ? 0.12 : 0.55}"/>`);
    if (dark.length) segs.push(<g key={c.hash + ":d"} opacity={0.18} dangerouslySetInnerHTML={{ __html: dark.join("") }} />);
    segs.push(<g key={c.hash} dangerouslySetInnerHTML={{ __html: lit.join("") }} />);

    // ---- 節點 ----
    const x = X(l.col);
    const op = dim ? 0.22 : 1;
    const merge = c.parents.length > 1;
    const cm = c.commit;
    if (c.stash) {
      const r = 5.5;
      nodes.push(<rect key={c.hash} x={x - r} y={yc - r} width={2 * r} height={2 * r} rx={2.5} fill="var(--bg)" stroke="var(--accent)" strokeWidth={1.8} strokeDasharray="3 2" opacity={op} />);
    } else if (c.wip) {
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
          <circle cx={x} cy={yc} r={r} fill={lc} />
          {img}
        </g>,
      );
    } else if (T.node === "avatar") {
      nodes.push(<circle key={c.hash} cx={x} cy={yc} r={5} fill={lc} opacity={op} stroke="var(--bg)" strokeWidth={2} />);
    } else {
      nodes.push(<circle key={c.hash} cx={x} cy={yc} r={merge ? 3.2 : T.nodeR} fill={merge ? lc : "var(--bg)"} stroke={lc} strokeWidth={2} opacity={op} />);
    }
    if (sel && !c.wip && !c.stash) nodes.push(<circle key={c.hash + "-sel"} cx={x} cy={yc} r={(T.node === "ring" ? T.nodeR : merge ? 5 : T.nodeR) + 4} fill="none" stroke={lc} strokeWidth={1.5} opacity={0.7} />);
    if (focus?.fork.has(c.hash)) forks.push({ x, y: yc });

    // ---- 文字列 ----
    const band = sel ? { background: `linear-gradient(90deg,${alpha(lc, T.bandAlpha + 0.08)},${alpha(lc, T.bandAlpha)} 40%,var(--sel))` } : undefined;
    rowEls.push(
      <div key={c.hash} className={`row${sel ? " sel" : ""}${dim ? " dim" : ""}${c.wip ? " wip" : ""}${c.stash ? " stash" : ""}`}
        style={{ top: y0, height: R, gridTemplateColumns: tpl, ...band }}
        onMouseDown={() => props.onSelect(c.hash)}
        onContextMenu={(e) => { e.preventDefault(); props.onSelect(c.hash); if (!c.wip) props.onContext(c.hash, e.clientX, e.clientY); }}>
        <div className="refs">
          {props.slot?.hash === c.hash && props.slot.node}
          {rp?.length ? <PillView pills={rp} color={lc} T={T} onPill={props.onPill} /> : null}
          {(() => {
            const pr = rp && props.prOf ? rp.map(props.prOf).find(Boolean) : undefined;
            if (!pr) return null;
            const st = checkSummary(pr.checks).state;
            return (
              <span className={`prbadge ${st}`} title={`${prNum(pr.number, !!pr.ado)} ${pr.title}`}
                onMouseDown={(e) => e.stopPropagation()} onClick={() => props.onPr?.(pr.number)}>
                {prNum(pr.number, !!pr.ado)}{st !== "none" && <i>{CK_ICON[st]}</i>}
              </span>
            );
          })()}
        </div>
        <div />
        <div className="msg">{focus?.fork.has(c.hash) && <span className="forktag">{tr("分岔點")}</span>}{c.wip ? <><b>{tr("// 進行中的變更")}</b>{"\u3000"}{props.wipText}</>
          : c.stash ? <><span className="stashpill">{c.stash.name}</span>{"\u3000"}{stashLabel(c.stash.message).text}</> : cm?.subject}</div>
        <div className="au">{cm?.author}</div>
        <div className="dt" title={cm ? new Date(cm.time * 1000).toLocaleString(dateLocale()) : undefined}>{cm ? relTime(cm.time) : c.stash ? relTime(c.stash.time) : ""}</div>
      </div>,
    );
  }
  for (const f of forks) nodes.push(<circle key={"fork" + f.y} cx={f.x} cy={f.y} r={T.nodeR + 6} fill="none" stroke="var(--text)" strokeWidth={2} strokeDasharray="4 3" />);

  const H = rows.length * R;
  return (
    <>
      <div className="colhead" style={{ gridTemplateColumns: tpl }}>
        <div style={{ justifyContent: "flex-end" }}>{tr("分支／標籤")}
          <Resizer style={{ left: "100%" }} value={REFW} min={60} max={360} onChange={(v) => onCols({ ...cols, refs: v })} onReset={() => onCols({ ...cols, refs: DEFAULT_COLS.refs })} />
        </div>
        <div>{tr("圖")}
          <Resizer style={{ left: "100%" }} value={gw} min={W * 2} max={W * 40} onChange={(v) => onCols({ ...cols, graph: v })} onReset={() => onCols({ ...cols, graph: null })} />
        </div>
        <div>{tr("提交訊息")}{props.headNote}</div>
        <div>{tr("作者")}
          <Resizer style={{ left: 0 }} dir={-1} value={cols.author} min={60} max={300} onChange={(v) => onCols({ ...cols, author: v })} onReset={() => onCols({ ...cols, author: DEFAULT_COLS.author })} />
        </div>
        <div>{tr("時間")}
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
          <svg className="graph" width={REFW + gw} height={H} fill="none" strokeWidth={T.lineW} strokeLinecap="round">
            <defs>
              <clipPath id="avclip" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5" /></clipPath>
              <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="3" result="b" />
                <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
            </defs>
            <g filter={T.glow ? "url(#glow)" : undefined} opacity={T.glow ? 0.95 : 1}>{segs}</g>
            <g filter={T.glow ? "url(#glow)" : undefined}>{nodes}</g>
          </svg>
        </div>
        {props.tail}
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
        data-branch={p.local ?? p.remote} data-drop={p.local}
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
