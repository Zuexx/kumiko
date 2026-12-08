import { useCallback, useEffect, useState } from "react";
import { commands } from "../ipc/bindings";
import type { GhState } from "../ipc/types";

const NO_ACCOUNTS: GhState = { active: null, accounts: [], ghLogins: [] };

export function useGhAccounts() {
  const [gh, setGh] = useState<GhState | null>(null);
  const reloadGh = useCallback(() => commands.ghAccounts().then(setGh).catch(() => setGh((g) => g ?? NO_ACCOUNTS)), []);
  useEffect(() => { void reloadGh(); }, [reloadGh]);
  return { gh, reloadGh };
}
