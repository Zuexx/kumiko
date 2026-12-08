import { useState } from "react";
import { useLoad } from "../hooks/useLoad";
import { commands } from "../ipc/bindings";
import type { Person } from "../ipc/types";
import { hue, initials } from "../themes";

const sized = (url: string, px: number) => url + (url.includes("?") ? "&" : "?") + "s=" + px;

const adoCache = new Map<string, Promise<string>>();
function adoAvatar(url: string): Promise<string> {
  let p = adoCache.get(url);
  if (!p) {
    p = commands.adoAvatar(url);
    adoCache.set(url, p);
    p.catch(() => adoCache.delete(url));
  }
  return p;
}

export function Avatar({ p, size = 16 }: { p: Person; size?: number }) {
  const [badSrc, setBadSrc] = useState<string | null>(null);
  const ado = p.avatar.startsWith("ado:") ? p.avatar.slice(4) : null;
  const { data } = useLoad(ado || null, () => adoAvatar(ado!));
  const loaded = ado !== null ? data : p.avatar ? sized(p.avatar, size * 2) : null;
  const src = loaded === badSrc ? null : loaded;
  if (src) {
    return <img className="av" src={src} width={size} height={size} style={{ width: size, height: size }} alt="" title={p.login} onError={() => setBadSrc(src)} />;
  }
  return (
    <span className="av" title={p.login}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.55), background: `hsl(${hue(p.login)} 45% 45%)` }}>
      {initials(p.login)}
    </span>
  );
}
