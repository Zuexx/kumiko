// 提交圖的畫法參數；顏色以外的介面配色在 styles/themes.css。

import { tr } from "./i18n";

export type ThemeId = "A" | "B" | "C" | "E";

export interface GraphTheme {
  label: string;
  rowH: number;
  laneW: number;
  lineW: number;
  /** avatar：頭像；ring：空心圓 */
  node: "avatar" | "ring";
  nodeR: number;
  curve: "bezier" | "elbow";
  elbowR?: number;
  bandAlpha: number;
  light?: boolean;
  glow?: boolean;
  palette: string[];
}

export const THEMES: Record<ThemeId, GraphTheme> = {
  B: {
    label: tr("石墨極簡"), rowH: 28, laneW: 16, lineW: 1.6, node: "ring", nodeR: 4.5, curve: "elbow", bandAlpha: 0.1,
    palette: ["#7aa2f7", "#bb9af7", "#e0af68", "#9ece6a", "#f7768e", "#7dcfff", "#ff9e64", "#73daca"],
  },
  A: {
    label: tr("暗夜霓彩"), rowH: 32, laneW: 18, lineW: 2.2, node: "avatar", nodeR: 11, curve: "bezier", bandAlpha: 0.16,
    palette: ["#2bb3ff", "#ff5ca8", "#ffb020", "#4ade80", "#a78bfa", "#ff7a45", "#22d3ee", "#f472b6", "#facc15", "#34d399"],
  },
  C: {
    label: tr("晨光淺色"), rowH: 30, laneW: 18, lineW: 2, node: "avatar", nodeR: 10, curve: "bezier", bandAlpha: 0.12, light: true,
    palette: ["#2563eb", "#db2777", "#d97706", "#059669", "#7c3aed", "#ea580c", "#0891b2", "#be123c"],
  },
  E: {
    label: tr("Lofi 黃昏"), rowH: 30, laneW: 17, lineW: 2, node: "ring", nodeR: 5, curve: "elbow", elbowR: 9, bandAlpha: 0.14, glow: true,
    palette: ["#f2a07b", "#9ccfd8", "#c4a7e7", "#f6c177", "#eb6f92", "#a3be8c", "#e8b4a0", "#7fb4ca"],
  },
};

export const THEME_ORDER: ThemeId[] = ["B", "A", "C", "E"];

export function loadTheme(): ThemeId {
  try {
    const t = localStorage.getItem("kumiko.theme") as ThemeId | null;
    if (t && t in THEMES) return t;
  } catch { /* 無法存取時用預設 */ }
  return "B";
}

export function saveTheme(t: ThemeId) {
  try { localStorage.setItem("kumiko.theme", t); } catch { /* 忽略 */ }
}

export function alpha(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

export const hue = (s: string) => {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
};

export const initials = (n: string) => {
  const p = n.replace(/\[bot\]/, "").split(/[\s\-_.]+/).filter(Boolean);
  return ((p[0] ?? "?")[0] + (p[1] ? p[1][0] : "")).toUpperCase();
};

export function relTime(t: number) {
  const d = Math.max(0, Date.now() / 1000 - t);
  if (d < 60) return tr("剛剛");
  if (d < 3600) return tr("{v} 分鐘前", { v: Math.round(d / 60) });
  if (d < 86400) return tr("{v} 小時前", { v: Math.round(d / 3600) });
  if (d < 86400 * 30) return tr("{v} 天前", { v: Math.round(d / 86400) });
  if (d < 86400 * 365) return tr("{v} 個月前", { v: Math.round(d / 86400 / 30) });
  return tr("{v} 年前", { v: Math.round(d / 86400 / 365) });
}
