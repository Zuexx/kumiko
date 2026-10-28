// 每個分頁一份：這個儲存庫在 GitHub 上的資訊與開啟中的 PR 清單，以及什麼時候重新查。

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText, type GhRepoResult, type PrSummary } from "./api";

/** 自動更新的最短間隔，避免撞到 GitHub 的次數上限 */
const MIN_GAP = 60_000;

export interface PullRequests {
  gh: GhRepoResult | null;
  prs: PrSummary[];
  /** 最近一次查詢失敗的訊息；舊資料保留 */
  error: string | null;
  /** force 為 false 時，距上次查詢不到 60 秒就不查 */
  refresh: (force?: boolean) => Promise<void>;
}

export function usePullRequests(root: string | null, active: boolean): PullRequests {
  const [gh, setGh] = useState<GhRepoResult | null>(null);
  const [prs, setPrs] = useState<PrSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const ghRef = useRef<GhRepoResult | null>(null);
  const last = useRef(0);
  // 請求編號：切換儲存庫或又發出新查詢後，舊的回應一律丟棄
  const seq = useRef(0);

  const refresh = useCallback(async (force = true) => {
    if (!root) return;
    if (!force && Date.now() - last.current < MIN_GAP) return;
    last.current = Date.now();
    const mine = ++seq.current;
    try {
      let g = ghRef.current;
      // 沒裝 gh、沒登入的狀態也要重查，使用者可能剛裝好
      if (!g || g.kind !== "ok") {
        g = await api.ghRepo(root);
        if (mine !== seq.current) return;
        ghRef.current = g;
        setGh(g);
      }
      if (g.kind !== "ok") { setPrs([]); setError(null); return; }
      const list = await api.prList(root);
      if (mine !== seq.current) return;
      setPrs(list);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(errText(e));
    }
  }, [root]);

  useEffect(() => {
    seq.current++;
    ghRef.current = null; last.current = 0;
    setGh(null); setPrs([]); setError(null);
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!active) return;
    const tick = () => { if (document.visibilityState === "visible") refresh(false); };
    const t = setInterval(tick, 15_000);
    window.addEventListener("focus", tick);
    return () => { clearInterval(t); window.removeEventListener("focus", tick); };
  }, [active, refresh]);

  return { gh, prs, error, refresh };
}
