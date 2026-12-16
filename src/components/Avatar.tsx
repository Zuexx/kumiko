import { useState } from "react";
import { useLoad } from "../hooks/useLoad";
import { commands } from "../ipc/bindings";
import type { Person } from "../ipc/types";
import { hue, initials } from "../themes";

const sized = (url: string, px: number) => url + (url.includes("?") ? "&" : "?") + "s=" + px;

const cache = new Map<string, Promise<string>>();
function backendAvatar(avatar: string): Promise<string> {
  let p = cache.get(avatar);
  if (!p) {
    p = avatar.startsWith("gl:") ? commands.gitlabAvatar(avatar) : commands.adoAvatar(avatar.slice(4));
    cache.set(avatar, p);
    p.catch(() => cache.delete(avatar));
  }
  return p;
}

const viaBackend = (avatar: string) => avatar.startsWith("ado:") || avatar.startsWith("gl:");

export function Avatar({ p, size = 16 }: { p: Person; size?: number }) {
  const [badSrc, setBadSrc] = useState<string | null>(null);
  const backend = viaBackend(p.avatar) ? p.avatar : null;
  const { data } = useLoad(backend && backend !== "ado:" ? backend : null, () => backendAvatar(backend!));
  const loaded = backend !== null ? data : p.avatar ? sized(p.avatar, size * 2) : null;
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
