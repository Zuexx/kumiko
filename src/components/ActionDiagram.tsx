import type { ReactElement } from "react";
import type { ActionKind, ResetMode } from "../commitActions";

interface Props {
  kind: ActionKind;
  mode: ResetMode;
  /** 會離開／加入目前分支的提交數 */
  leave: number;
  join: number;
  after: boolean;
  branch: string;
  /** 目前分支的顏色 */
  color: string;
}

const G = 30, Y0 = 58, Y1 = 30, X = 16;
const textW = (s: string) => [...s].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? 10.5 : 6.2), 0);

/** 「現在／之後」示意圖：由左到右是舊到新，目前分支在下排，別條分支在上排。 */
export function ActionDiagram({ kind, mode, leave, join, after, branch, color }: Props) {
  const els: ReactElement[] = [];
  let k = 0, maxX = 0;
  const other = "var(--muted)";
  const seg = (x1: number, y1: number, x2: number, y2: number, c: string, dash?: string) => els.push(
    y1 === y2 || dash
      ? <path key={k++} d={`M${x1},${y1}L${x2},${y2}`} stroke={c} strokeWidth={2} strokeDasharray={dash} fill="none" />
      : <path key={k++} d={`M${x1},${y1}Q${x1},${y2} ${x2},${y2}`} stroke={c} strokeWidth={2} fill="none" />,
  );
  const node = (x: number, y: number, c: string, st: "n" | "hi" | "gone" | "kept" | "new" = "n", ch = "") => {
    maxX = Math.max(maxX, x);
    if (st === "gone") {
      els.push(<g key={k++}><circle cx={x} cy={y} r={7} fill="none" stroke="var(--del)" strokeWidth={2} strokeDasharray="3 2" />
        <path d={`M${x - 4},${y - 4}L${x + 4},${y + 4}M${x + 4},${y - 4}L${x - 4},${y + 4}`} stroke="var(--del)" strokeWidth={2} /></g>);
    } else if (st === "kept") {
      els.push(<circle key={k++} cx={x} cy={y} r={7} fill="none" stroke={other} strokeWidth={2} strokeDasharray="3 2" />);
    } else if (st === "new") {
      els.push(<g key={k++}><circle cx={x} cy={y} r={7} fill="var(--accent)" />
        <text x={x} y={y + 3.5} textAnchor="middle" fontSize={9} fontWeight={700} fill="var(--accent-fg)">{ch}</text></g>);
    } else {
      els.push(<circle key={k++} cx={x} cy={y} r={7} fill={c} stroke={c} strokeWidth={2} />);
      if (st === "hi") els.push(<circle key={k++} cx={x} cy={y} r={11} fill="none" stroke="var(--accent)" strokeWidth={2} />);
    }
  };
  // 下排的標籤放在節點下方，上排的放在上方，才不會蓋到另一排
  const label = (x: number, y: number) => {
    const w = textW(branch) + 12, top = y === Y1 ? y - 28 : y + 12;
    els.push(<g key={k++}><rect x={x - w / 2} y={top} width={w} height={16} rx={4} fill={color} fillOpacity={0.2} />
      <text x={x} y={top + 12} textAnchor="middle" fontSize={10.5} fontWeight={700} fill={color}>{branch}</text></g>);
  };
  const at = (i: number) => X + i * G;

  if (kind === "pick" || kind === "revert") {
    // 下排三個提交；揀選的對象在上排，反轉的對象是下排中間那個
    seg(at(0), Y0, at(2), Y0, color);
    if (kind === "pick") seg(at(0), Y0, at(1), Y1, other);
    [0, 1, 2].forEach((i) => node(at(i), Y0, color, kind === "revert" && i === 1 ? "hi" : "n"));
    if (kind === "pick") node(at(1), Y1, other, "hi");
    if (after) {
      seg(at(2), Y0, at(3), Y0, color);
      if (kind === "pick") seg(at(1), Y1, at(3), Y0, "var(--accent)", "3 3");
      node(at(3), Y0, color, "new", kind === "pick" ? "+" : "↺");
      label(at(3), Y0);
    } else label(at(2), Y0);
  } else {
    // 退回：目標之後的 leave 個提交離開；往旁邊移：目標在上排 join 個提交的最末端
    const L = Math.max(1, Math.min(leave, 3)), J = Math.min(join, 3);
    const back = J === 0;
    const start = back ? 1 : 0;
    seg(at(0), Y0, at(start + L), Y0, after ? (mode === "hard" ? "var(--del)" : other) : color);
    if (back) seg(at(0), Y0, at(1), Y0, color);
    if (!back) seg(at(0), Y0, at(J), Y1, other);
    node(at(0), Y0, color);
    if (back) node(at(1), Y0, color, "hi");
    for (let i = 1; i <= J; i++) node(at(i), Y1, other, i === J ? "hi" : "n");
    for (let i = 1; i <= L; i++) node(at(start + i), Y0, color, after ? (mode === "hard" ? "gone" : "kept") : "n");
    if (after) label(back ? at(1) : at(J), back ? Y0 : Y1);
    else label(at(start + L), Y0);
  }
  const W = maxX + 30, H = Y0 + 32;
  return <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>{els}</svg>;
}
