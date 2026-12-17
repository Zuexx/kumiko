import { useCallback, useEffect, useRef, useState } from "react";
import { commands } from "../ipc/bindings";
import { errText } from "../backendText";
import type { ForgeResult, PrSummary } from "../ipc/types";
import { adoErrText } from "../accounts";

const MIN_GAP = 60_000;
const MAX_GAP = 10 * 60_000;

export const nextPollDelay = (fails: number) => Math.min(MIN_GAP * 2 ** Math.max(0, fails), MAX_GAP);

export type Connected = Extract<ForgeResult, { kind: "ok" | "ado" | "gitlab" }>;
export const connected = (f: ForgeResult | null): Connected | null => (f?.kind === "ok" || f?.kind === "ado" || f?.kind === "gitlab" ? f : null);

const RECHECK: ForgeResult["kind"][] = ["adoNoAccount", "adoAuth", "ghNoAccount", "ghAuth", "gitlabNoAccount", "gitlabAuth", "gitlabUnmatchedHost"];
export const needsRecheck = (f: ForgeResult | null) => !!f && RECHECK.includes(f.kind);

export const dropsForge = (code: string) =>
  code === "ADO_AUTH" || code === "GL_AUTH" || code === "GL_UNREACHABLE" || code === "GH_AUTH_EXPIRED" || code === "GH_MISSING" || code.startsWith("GH_TOKEN_UNAVAILABLE:");

export function unreachableAfter(f: ForgeResult | null, code: string): ForgeResult | null {
  return code === "GL_UNREACHABLE" && f?.kind === "gitlab" ? { kind: "gitlabUnreachable", host: f.repo.host } : null;
}

export const unreachable = (f: ForgeResult | null) => f?.kind === "gitlabUnreachable";

export interface PullRequests {
  forge: ForgeResult | null;
  prs: PrSummary[];
  error: string | null;
  refresh: (force?: boolean) => Promise<void>;
}

export function usePullRequests(root: string | null, active: boolean): PullRequests {
  const [forge, setForge] = useState<ForgeResult | null>(null);
  const [prs, setPrs] = useState<PrSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const forgeRef = useRef<ForgeResult | null>(null);
  const last = useRef(0);
  const fails = useRef(0);
  const seq = useRef(0);

  const refresh = useCallback(async (force = true) => {
    if (!root) return;
    if (force) fails.current = 0;
    else if (Date.now() - last.current < nextPollDelay(fails.current)) return;
    last.current = Date.now();
    const mine = ++seq.current;
    let g = forgeRef.current;
    try {
      if (!connected(g)) {
        g = await commands.forgeRepo(root);
        if (mine !== seq.current) return;
        forgeRef.current = g;
        setForge(g);
      }
      if (!connected(g)) {
        fails.current = unreachable(g) ? fails.current + 1 : 0;
        setPrs([]); setError(null); return;
      }
      const list = await commands.prList(root);
      if (mine !== seq.current) return;
      fails.current = 0;
      setPrs(list);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      const code = errText(e);
      const down = unreachableAfter(forgeRef.current, code);
      if (dropsForge(code)) forgeRef.current = null;
      if (down) {
        fails.current += 1;
        setForge(down); setPrs([]); setError(null);
        return;
      }
      setError(adoErrText(code));
    }
  }, [root]);

  useEffect(() => {
    seq.current++;
    forgeRef.current = null; last.current = 0; fails.current = 0;
    setForge(null); setPrs([]); setError(null);
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!active) return;
    if (needsRecheck(forgeRef.current)) refresh();
    const tick = () => { if (document.visibilityState === "visible") refresh(false); };
    const t = setInterval(tick, 15_000);
    window.addEventListener("focus", tick);
    return () => { clearInterval(t); window.removeEventListener("focus", tick); };
  }, [active, refresh]);

  return { forge, prs, error, refresh };
}
