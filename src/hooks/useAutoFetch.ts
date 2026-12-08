import { useEffect, useEffectEvent, useRef, useState } from "react";
import { commands } from "../ipc/bindings";
import { errText } from "../backendText";
import { fetchDue, fetchProblem, type FetchInterval, type FetchState } from "../autoFetch";
import { usePeriodic } from "./usePeriodic";

const FIRST = 3000;
const EVERY = 30_000;

export function useAutoFetch({ root, active, ready, minutes, onFetched }: {
  root: string | null;
  active: boolean;
  ready: boolean;
  minutes: FetchInterval;
  onFetched: (root: string) => void;
}) {
  const [state, setState] = useState<FetchState>({ busy: false, last: null, problem: null });
  const paused = useRef(false);
  const [, setClock] = useState(0);
  const settle = (problem: FetchState["problem"]) => setState({ busy: false, last: Date.now(), problem });
  const tick = () => {
    if (root === null || !active || !ready || state.busy || document.visibilityState !== "visible") return;
    if (!fetchDue({ now: Date.now(), last: state.last, minutes, paused: paused.current })) return;
    setState((s) => ({ ...s, busy: true }));
    commands.autoFetch(root).then(() => {
      settle(null);
      onFetched(root);
    }).catch((e: unknown) => {
      const p = fetchProblem(errText(e));
      if (p === "auth") paused.current = true;
      settle(p);
    });
  };
  usePeriodic(() => { tick(); setClock((n) => n + 1); }, FIRST, EVERY);
  const onActive = useEffectEvent(tick);
  useEffect(() => { if (active) onActive(); }, [active, minutes]);
  return {
    state,
    succeeded: () => { paused.current = false; settle(null); },
    failed: (e: unknown) => settle(fetchProblem(errText(e))),
  };
}
