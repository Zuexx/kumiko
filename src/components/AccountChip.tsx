import { useCallback, useState } from "react";
import { commands } from "../ipc/bindings";
import type { GhState } from "../ipc/types";
import { errWithAccount } from "../accounts";
import { chipAccount } from "../remoteRepos";
import { Avatar } from "./Avatar";
import { Menu } from "./ui";
import { tr } from "../i18n";

export function AccountChip({ gh, onChanged, toast }: { gh: GhState | null; onChanged: () => void | Promise<void>; toast: (text: string, err?: boolean) => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const chip = chipAccount(gh);
  if (!gh || !chip) return null;
  const switchAccount = async (login: string) => {
    try { await commands.ghAccountUse(login); } catch (e) { toast(errWithAccount(String(e), login), true); return; }
    toast(tr("之後的推送、擷取用 {login}", { login }));
    await onChanged();
  };
  return (
    <>
      <button className="acct-chip" title={tr("切換 GitHub 帳號")} onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu({ x: b.left, y: b.bottom + 4 }); }}>
        <Avatar p={chip} size={18} /><span className="login">{chip.login}</span><span className="caret">▾</span>
      </button>
      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={closeMenu}
          items={gh.accounts.map((a) => ({ label: a.login, on: a.login === gh.active, disabled: a.invalid ? tr("已失效") : undefined, onClick: () => void switchAccount(a.login) }))} />
      )}
    </>
  );
}
