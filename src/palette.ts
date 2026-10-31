// 指令面板（C：工具列搜尋框展開）的純邏輯：前綴、模糊比對、分組排序、最近用過。

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export type PalMode = "all" | "act" | "branch" | "commit" | "file";
export type PalGroup = "recent" | "act" | "branch" | "commit" | "file";

export interface PalItem {
  id: string;
  group: Exclude<PalGroup, "recent">;
  label: string;
  /** 右邊的灰字 */
  sub?: string;
  /** 快捷鍵（SHORTCUTS 的格式） */
  keys?: string;
  /** 不顯示但可以搜尋的字（提交編號、作者） */
  hay?: string;
}
export interface PalHit { item: PalItem; hits: number[] }

const PREFIX: Record<string, PalMode> = { ">": "act", "@": "branch", "#": "commit", "/": "file" };

export function parseQuery(q: string): { mode: PalMode; text: string } {
  const t = q.trim();
  const mode = PREFIX[t[0]];
  return mode ? { mode, text: t.slice(1).trim() } : { mode: "all", text: t };
}

/** 連續出現最好（越前面越好），跳著出現也算但分數低；找不到回 null */
export function fuzzy(q: string, s: string): { score: number; hits: number[] } | null {
  const a = q.toLowerCase(), b = s.toLowerCase();
  if (!a) return { score: 0, hits: [] };
  const i = b.indexOf(a);
  if (i >= 0) return { score: 1000 - i - b.length / 100, hits: Array.from(a, (_, k) => i + k) };
  const hits: number[] = [];
  let j = 0;
  for (const ch of a) {
    j = b.indexOf(ch, j);
    if (j < 0) return null;
    hits.push(j++);
  }
  return { score: 500 - (hits[hits.length - 1] - hits[0]) - b.length / 100, hits };
}

/** 提交只算連續的字（訊息、編號、作者），不然一萬筆裡到處都是雜訊 */
function exact(q: string, it: PalItem): PalHit | null {
  const a = q.toLowerCase();
  const i = it.label.toLowerCase().indexOf(a);
  if (i >= 0) return { item: it, hits: Array.from(a, (_, k) => i + k) };
  return it.hay?.toLowerCase().includes(a) ? { item: it, hits: [] } : null;
}

const ORDER: Exclude<PalGroup, "recent">[] = ["act", "branch", "commit", "file"];

export function paletteResults(items: PalItem[], query: string, recent: string[], limit = 8): { group: PalGroup; items: PalHit[] }[] {
  const { mode, text } = parseQuery(query);
  const groups = mode === "all" ? ORDER : [mode];
  if (!text && mode === "all") {
    const byId = new Map(items.map((it) => [it.id, it]));
    const rec = recent.map((id) => byId.get(id)).filter((x): x is PalItem => !!x).slice(0, 5);
    const seen = new Set(rec.map((x) => x.id));
    const acts = items.filter((it) => it.group === "act" && !seen.has(it.id));
    return [
      { group: "recent" as const, items: rec.map((item) => ({ item, hits: [] })) },
      { group: "act" as const, items: acts.map((item) => ({ item, hits: [] })) },
    ].filter((g) => g.items.length);
  }
  return groups.map((g) => {
    const pool = items.filter((it) => it.group === g);
    let hits: PalHit[];
    if (!text) hits = pool.slice(0, limit).map((item) => ({ item, hits: [] }));
    else if (g === "commit") {
      hits = [];
      for (const it of pool) {
        const h = exact(text, it);
        if (h && hits.push(h) >= limit) break;
      }
    } else {
      hits = pool.map((item) => ({ item, m: fuzzy(text, item.label) }))
        .filter((x): x is { item: PalItem; m: { score: number; hits: number[] } } => !!x.m)
        .sort((x, y) => y.m.score - x.m.score)
        .slice(0, limit)
        .map((x) => ({ item: x.item, hits: x.m.hits }));
    }
    return { group: g as PalGroup, items: hits };
  }).filter((g) => g.items.length);
}

const KEY = "kumiko.paletteRecent";

export function pushRecent(list: string[], id: string): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, 8);
}
export function loadRecent(s: KV | undefined = ls()): string[] {
  try {
    const v = JSON.parse(s?.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch { return []; }
}
export function saveRecent(list: string[], s: KV | undefined = ls()) {
  try { s?.setItem(KEY, JSON.stringify(list)); } catch { /* 忽略 */ }
}
