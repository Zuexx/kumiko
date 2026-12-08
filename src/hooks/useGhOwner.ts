import { useState } from "react";
import { useLoad } from "./useLoad";
import { commands } from "../ipc/bindings";

interface Pick { login: string; owner: string }

export function useGhOwner(login: string | null, enabled = true) {
  const loaded = useLoad(enabled ? login : null, commands.ghNewRepoOwners).data;
  const owners = loaded?.owners ?? (login ? [login] : []);
  const [picked, setPicked] = useState<Pick | null>(null);
  const mine = picked !== null && picked.login === login ? picked.owner : null;
  return {
    owners,
    owner: mine ?? loaded?.login ?? login ?? "",
    pick: (owner: string) => { if (login) setPicked({ login, owner }); },
    reset: () => setPicked(null),
  };
}
