import type { ReactElement } from "react";
import type { MergePreview } from "../ipc/api";

interface Props { p: MergePreview; s: string; t: string; sColor: string; tColor: string; after: boolean; noff: boolean }

const G = 24, LANE = 36;
/** 11px 粗體的大約字寬：全形字約 11px，其餘約 6.4px */
const textW = (s: string) => [...s].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? 11 : 6.4), 0);
const boxW = (s: string) => textW(s) + 14;
/** 標籤文字最寬約 120px，長分支名稱截成「開頭…」，示意圖才不會撐出對話框 */
const LABEL_MAX = 120;
export function fitLabel(s: string, max = LABEL_MAX): string {
  if (textW(s) <= max) return s;
  const chars = [...s];
  let w = textW("…"), i = 0;
  while (i < chars.length && w + textW(chars[i]) <= max) w += textW(chars[i++]);
  return chars.slice(0, i).join("") + "…";
}

/** 「現在／合併後」示意圖：由下往上，底部是分岔點；目標分支標籤在車道左邊、來源在右邊。 */
export function MergeDiagram({ p, s: sFull, t: tFull, sColor: cs, tColor: ct, after, noff }: Props) {
  const s = fitLabel(sFull), t = fitLabel(tFull);
  const n = Math.min(p.sourceOnly, 3), m = Math.min(p.targetOnly, 3);
  // 左邊放目標標籤、右邊放來源標籤，寬度跟著名稱走才不會被切掉
  const X0 = boxW(t) + 16, X1 = X0 + LANE, W = X1 + 12 + boxW(s) + 4;
  const els: ReactElement[] = [];
  let minY = 0, k = 0;
  const node = (x: number, y: number, c: string, hl = false) => {
    minY = Math.min(minY, y);
    els.push(<circle key={k++} cx={x} cy={y} r={hl ? 6 : 4.5} fill={hl ? "var(--accent)" : "var(--bg)"} stroke={hl ? "var(--accent)" : c} strokeWidth={2} />);
  };
  const line = (d: string, c: string) => els.push(<path key={k++} d={d} stroke={c} strokeWidth={1.8} fill="none" />);
  // side -1：標籤在車道左邊；moved：移動後的位置加框；ghost：移動前的位置淡化虛線
  const label = (x: number, y: number, text: string, c: string, side: -1 | 1, mode?: "moved" | "ghost") => {
    const w = boxW(text), rx = side < 0 ? x - 12 - w : x + 12;
    els.push(
      <g key={k++} opacity={mode === "ghost" ? 0.5 : 1}>
        <rect x={rx} y={y - 9} width={w} height={18} rx={5} fill={c}
          fillOpacity={mode === "moved" ? 0.3 : mode === "ghost" ? 0 : 0.15}
          stroke={mode ? c : "none"} strokeDasharray={mode === "ghost" ? "3 2" : undefined} />
        <title>{text === s ? sFull : tFull}</title>
        <text x={rx + 7} y={y + 4} fontSize={11} fontWeight={700} fill={c}>{text}</text>
      </g>,
    );
  };

  if (p.kind === "merge" || (p.kind === "ff" && after && noff)) {
    const tTop = -m * G, sTop = -n * G;
    if (m) line(`M${X0},0V${tTop}`, ct);
    line(`M${X0},0Q${X1},0 ${X1},-14V${sTop}`, cs);
    node(X0, 0, "var(--muted)");
    for (let i = 1; i <= m; i++) node(X0, -i * G, ct);
    for (let i = 1; i <= n; i++) node(X1, -i * G, cs);
    if (after) {
      const top = Math.min(tTop, sTop) - G;
      line(`M${X0},${tTop}V${top}`, ct);
      line(`M${X1},${sTop}V${top + 14}Q${X1},${top} ${X0},${top}`, cs);
      node(X0, top, ct, true);
      label(X0, top, t, ct, -1, "moved");
      label(X1, sTop, s, cs, 1);
      label(X0, tTop, t, ct, -1, "ghost");
    } else {
      label(X0, tTop, t, ct, -1);
      label(X1, sTop, s, cs, 1);
    }
  } else {
    // 快轉或已包含：一直線
    const ff = p.kind === "ff", ahead = ff ? n : m, tipY = -ahead * G, c = ff ? cs : ct;
    if (ahead) line(`M${X0},0V${tipY}`, c);
    node(X0, 0, "var(--muted)");
    for (let i = 1; i <= ahead; i++) node(X0, -i * G, c, ff && after && i === ahead);
    if (ff && after) { label(X0, tipY, t, ct, -1, "moved"); label(X0, tipY, s, cs, 1); label(X0, 0, t, ct, -1, "ghost"); }
    else if (ff) { label(X0, 0, t, ct, -1); label(X0, tipY, s, cs, 1); }
    else { label(X0, tipY, t, ct, -1); label(X0, 0, s, cs, 1); }
  }
  const top = minY - 16, h = 16 - top;
  return <svg width={W} height={h} viewBox={`0 ${top} ${W} ${h}`} style={{ maxWidth: "100%", height: "auto" }}>{els}</svg>;
}
