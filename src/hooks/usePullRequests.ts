import { useCallback, useEffect, useRef, useState } from "react";
import { commands } from "../ipc/bindings";
import { errText } from "../backendText";
import type { ForgeResult, PrSummary } from "../ipc/types";
import { adoErrText } from "../accounts";

const MIN_GAP = 60_000;

export type Connected = Extract<ForgeResult, { kind: "ok" | "ado" }>;
export const connected = (f: ForgeResult | null): Connected | null => (f?.kind === "ok" || f?.kind === "ado" ? f : null);
const adoKind = (f: ForgeResult | null) => f?.kind === "ado" || f?.kind === "adoNoAccount" || f?.kind === "adoAuth";

export const needsRecheck = (f: ForgeResult | null) => !connected(f) && (adoKind(f) || f?.kind === "ghNoAccount" || f?.kind === "ghAuth");

export const dropsForge = (code: string) =>
  code === "ADO_AUTH" || code === "GH_AUTH_EXPIRED" || code === "GH_MISSING" || code.startsWith("GH_TOKEN_UNAVAILABLE:");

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
  const seq = useRef(0);

  const refresh = useCallback(async (force = true) => {
    if (!root) return;
    if (!force && Date.now() - last.current < MIN_GAP) return;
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
      if (!connected(g)) { setPrs([]); setError(null); return; }
      const list = await commands.prList(root);
      if (mine !== seq.current) return;
      setPrs(list);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      const code = errText(e);
      setError(adoErrText(code));
      if (dropsForge(code)) forgeRef.current = null;
    }
  }, [root]);

  useEffect(() => {
    seq.current++;
    forgeRef.current = null; last.current = 0;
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
