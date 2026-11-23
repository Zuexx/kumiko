// 上色的 React 掛鉤：小段直接算；大段交給背景執行緒，先顯示純文字、算好再補上顏色。
// 新結果回來前沿用舊的（畫面不閃）；畫的時候 Code 會檢查片段跟文字一致，對不上的那行就不上色。
import { useEffect, useMemo, useState } from "react";
import { diffTokens, highlightLines, type Lang, type Tok } from "./syntax";
import type { DiffLine } from "./diff";
import type { SyntaxReq } from "./syntax.worker";

/** 不超過這麼多行就同步算（這台 Intel i5 上 300 行約 20 毫秒） */
const SYNC_LINES = 300;

type Job = SyntaxReq;
let worker: Worker | null | undefined;
let seq = 0;
const waiting = new Map<number, (r: unknown) => void>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL("./syntax.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; r: unknown }>) => {
      waiting.get(e.data.id)?.(e.data.r);
      waiting.delete(e.data.id);
    };
    worker.onerror = () => { waiting.clear(); };
  } catch { worker = null; }
  return worker;
}

const run = (j: Job) => (j.kind === "diff" ? diffTokens(j.lines, j.lang) : highlightLines(j.lines, j.lang));

function useJob<T>(job: Job | null, size: number, empty: T): T {
  const sync = !!job && size <= SYNC_LINES;
  const now = useMemo(() => (job && sync ? (run(job) as T) : null), [job, sync]);
  const [later, setLater] = useState<T>(empty);
  useEffect(() => {
    if (!job || sync) return;
    const w = getWorker();
    if (!w) { setLater(run(job) as T); return; }
    const id = ++seq;
    let live = true;
    waiting.set(id, (r) => { if (live) setLater(r as T); });
    w.postMessage({ ...job, id });
    return () => { live = false; waiting.delete(id); };
  }, [job, sync]);
  if (!job) return empty;
  return sync ? (now ?? empty) : later;
}

const NO_MAP = new Map<number, Tok[]>();

/** 差異每列的上色片段；lang 為 null（認不得的檔案）時是空的 */
export function useDiffTokens(lines: DiffLine[], lang: Lang | null): Map<number, Tok[]> {
  const job = useMemo<Job | null>(() => (lang && lines.length ? { kind: "diff", lang, lines } : null), [lines, lang]);
  return useJob(job, lines.length, NO_MAP);
}

/** 一整段（整個檔案、衝突的一欄）每行的上色片段；null＝不上色 */
export function useLineTokens(lines: string[] | null, lang: Lang | null): Tok[][] | null {
  const job = useMemo<Job | null>(() => (lang && lines?.length ? { kind: "lines", lang, lines } : null), [lines, lang]);
  return useJob<Tok[][] | null>(job, lines?.length ?? 0, null);
}
