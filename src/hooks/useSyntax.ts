import { useEffect, useMemo, useState } from "react";
import { diffTokens, highlightLines, syncOk, type Lang, type Tok } from "../syntax";
import type { DiffLine } from "../diff";
import type { SyntaxReq } from "../syntax.worker";

type Job = SyntaxReq;
let worker: Worker | null | undefined;
let seq = 0;
const waiting = new Map<number, (r: unknown) => void>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL("../syntax.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; r: unknown }>) => {
      waiting.get(e.data.id)?.(e.data.r);
      waiting.delete(e.data.id);
    };
    worker.onerror = () => { waiting.clear(); };
  } catch { worker = null; }
  return worker;
}

const run = (j: Job) => (j.kind === "diff" ? diffTokens(j.lines, j.lang) : highlightLines(j.lines, j.lang));

function useJob<T>(job: Job | null, empty: T): T {
  const sync = useMemo(() => !!job && syncOk(job.kind === "diff" ? job.lines.map((l) => l.text) : job.lines), [job]);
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

export function useDiffTokens(lines: DiffLine[], lang: Lang | null): Map<number, Tok[]> {
  const job = useMemo<Job | null>(() => (lang && lines.length ? { kind: "diff", lang, lines } : null), [lines, lang]);
  return useJob(job, NO_MAP);
}

export function useLineTokens(lines: string[] | null, lang: Lang | null): Tok[][] | null {
  const job = useMemo<Job | null>(() => (lang && lines?.length ? { kind: "lines", lang, lines } : null), [lines, lang]);
  return useJob<Tok[][] | null>(job, null);
}
