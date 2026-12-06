import { useCallback, useEffect, useState } from "react";
import { api, type GhState } from "../ipc/api";

const NO_ACCOUNTS: GhState = { active: null, accounts: [], ghLogins: [] };

export function useGhAccounts() {
  const [gh, setGh] = useState<GhState | null>(null);
  const reloadGh = useCallback(() => api.ghAccounts().then(setGh).catch(() => setGh((g) => g ?? NO_ACCOUNTS)), []);
  useEffect(() => { void reloadGh(); }, [reloadGh]);
  return { gh, reloadGh };
}
