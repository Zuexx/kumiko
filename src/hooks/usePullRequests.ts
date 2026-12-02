// 每個分頁一份：這個儲存庫在 GitHub／Azure DevOps 上的資訊與開啟中的 PR 清單，以及什麼時候重新查。

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText, type ForgeResult, type PrSummary } from "../ipc/api";
import { adoErrText } from "../accounts";

/** 自動更新的最短間隔，避免撞到 GitHub 的次數上限 */
const MIN_GAP = 60_000;

/** 連得上、可以列 PR 的服務 */
export type Connected = Extract<ForgeResult, { kind: "ok" | "ado" }>;
export const connected = (f: ForgeResult | null): Connected | null => (f?.kind === "ok" || f?.kind === "ado" ? f : null);
const adoKind = (f: ForgeResult | null) => f?.kind === "ado" || f?.kind === "adoNoAccount" || f?.kind === "adoAuth";

/** 從設定頁回來要馬上重查的狀態：使用者可能剛連好帳號 */
export const needsRecheck = (f: ForgeResult | null) => !connected(f) && (adoKind(f) || f?.kind === "ghNoAccount" || f?.kind === "ghAuth");

/** 這個錯誤代表帳號狀態變了：要丟掉快取的服務資訊，下次重查才會顯示對的提示 */
export const dropsForge = (code: string) =>
  code === "ADO_AUTH" || code === "GH_AUTH_EXPIRED" || code === "GH_MISSING" || code.startsWith("GH_TOKEN_UNAVAILABLE:");

export interface PullRequests {
  forge: ForgeResult | null;
  prs: PrSummary[];
  /** 最近一次查詢失敗的訊息；舊資料保留 */
  error: string | null;
  /** force 為 false 時，距上次查詢不到 60 秒就不查 */
  refresh: (force?: boolean) => Promise<void>;
}

export function usePullRequests(root: string | null, active: boolean): PullRequests {
  const [forge, setForge] = useState<ForgeResult | null>(null);
  const [prs, setPrs] = useState<PrSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const forgeRef = useRef<ForgeResult | null>(null);
  const last = useRef(0);
  // 請求編號：切換儲存庫或又發出新查詢後，舊的回應一律丟棄
  const seq = useRef(0);

  const refresh = useCallback(async (force = true) => {
    if (!root) return;
    if (!force && Date.now() - last.current < MIN_GAP) return;
    last.current = Date.now();
    const mine = ++seq.current;
    let g = forgeRef.current;
    try {
      // 沒裝 gh、沒登入、沒連接 Azure DevOps 帳號或權杖失效的狀態也要重查，使用者可能剛弄好
      if (!connected(g)) {
        g = await api.forgeRepo(root);
        if (mine !== seq.current) return;
        forgeRef.current = g;
        setForge(g);
      }
      if (!connected(g)) { setPrs([]); setError(null); return; }
      const list = await api.prList(root);
      if (mine !== seq.current) return;
      setPrs(list);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      // adoErrText 遇到不是錯誤碼的文字原樣傳回
      const code = errText(e);
      setError(adoErrText(code));
      // 帳號中途失效或登出：下次重查服務，側欄改顯示對的提示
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
    // 從設定頁回來：剛連好帳號就馬上重查，不等 60 秒
    if (needsRecheck(forgeRef.current)) refresh();
    const tick = () => { if (document.visibilityState === "visible") refresh(false); };
    const t = setInterval(tick, 15_000);
    window.addEventListener("focus", tick);
    return () => { clearInterval(t); window.removeEventListener("focus", tick); };
  }, [active, refresh]);

  return { forge, prs, error, refresh };
}
